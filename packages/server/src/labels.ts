/** Labels: data from the packing record, output as PDF, ZPL or straight to a printer. */
import { connect } from 'node:net';
import { allUnits, singlesOf } from '@webedi/core';
import type { HandlingUnit, Lang, Shipment } from '@webedi/core';
import { buildLabel, defaultSheet, labelTemplates, renderZpl, sheetLayouts } from '@webedi/label';
import type { LabelData, LabelDoc, PlateParts, PrinterDpi, TemplateId } from '@webedi/label';
import { renderPdf } from '@webedi/label/node';
import { audit, company, getSetting, stamp } from './context.ts';
import type { Actor, Company, Ctx } from './context.ts';
import { findPart, findPlant, needRow, rowsOf } from './master.ts';
import type { Packaging, Partner } from './master.ts';
import { shipmentRow, tidy } from './shipments.ts';
import { UserError, textError } from './texts.ts';

export interface LabelJobItem { template: TemplateId; data: LabelData; serial?: string }
export interface ShipmentLabel extends LabelJobItem { serial: string; kind: HandlingUnit['kind']; printed: number; depth: number }

const addressLines = (p: { street?: string | undefined; zip?: string | undefined; city?: string | undefined; country?: string | undefined }): string[] =>
  [p.street, [p.country && p.zip ? `${p.country}-${p.zip}` : p.zip, p.city].filter(Boolean).join(' ')].filter((x): x is string => Boolean(x));

export function plateParts(c: Company, kind: PlateParts['kind'], serial: string): PlateParts | undefined {
  const companyId = c.labelCompanyId ?? c.duns;
  return companyId ? { kind, iac: c.labelAgency ?? 'UN', companyId, serial } : undefined;
}

function dataFor(c: Company, partner: Partner, s: Shipment, u: HandlingUnit, extra: { plant?: string; changeLevel(part: string): string | undefined }): LabelData {
  const singles = u.kind === 'single' ? [u] : singlesOf(u.children);
  const items = [...new Set(singles.map((x) => x.item ?? -1))].map((i) => s.items[i]).filter((x) => x !== undefined);
  const parts = new Set(items.map((i) => i.customerPart));
  const item = parts.size === 1 ? items[0] : undefined;
  const plate = plateParts(c, u.kind, u.serial);
  const batches = new Set(singles.map((x) => x.batch ?? s.items[x.item ?? -1]?.batch).filter(Boolean));
  return tidy({
    shipFrom: tidy({ name: c.name ?? '', lines: addressLines(c), country: c.country }), shipFromId: s.shipFrom.duns ?? c.duns ?? s.supplier.id,
    shipTo: tidy({ name: s.shipTo.name ?? partner.name, lines: addressLines(s.shipTo), country: s.shipTo.country }), shipToId: s.shipTo.duns ?? s.shipTo.id,
    plant: extra.plant ?? s.plant, unloadingPoint: s.unloadingPoint, supplierNo: s.supplier.id, deliveryNoteNo: item?.deliveryNoteNo ?? s.items[0]?.deliveryNoteNo, despatchDate: s.despatchDate,
    eta: s.arrivalDate ? `${s.arrivalDate}${s.arrivalTime ? `T${s.arrivalTime}` : ''}` : undefined, etaQualifier: '132' as const,
    grossWeightKg: u.grossKg, netWeightKg: u.netKg, packageType: u.packagingCustomer, supplierPackageType: u.packagingSupplier, boxCount: allUnits(s.packages).length,
    ...(u.kind === 'single' ? {} : { innerPackCount: singles.length }),
    ...(item ? {
      customerPartNo: item.customerPart, supplierPartNo: item.supplierPart, description: item.description, quantity: Math.round(singles.reduce((n, x) => n + (x.quantity ?? 0), 0) * 1000) / 1000, unit: item.unit,
      originCountry: item.originCountry, pointOfUse: item.pointOfUse, internalDestination: item.storageLocation, engineeringChange: extra.changeLevel(item.customerPart),
    } : {}),
    ...(batches.size === 1 ? { batch: [...batches][0] } : {}), ...(plate ? { plate } : {}), serial: u.serial, serialKind: u.kind,
  }) as LabelData;
}

/** Every label of a shipment, pallets followed by their boxes. */
export function shipmentLabels(ctx: Ctx, id: number): ShipmentLabel[] {
  const row = shipmentRow(ctx, id); const s = JSON.parse(row.data) as Shipment; const partner = needRow(ctx, 'partners', row.partner_id); const c = company(ctx);
  const printed = new Map(ctx.db.all<{ serial: string; printed: number }>('SELECT serial, printed FROM serials WHERE shipment_id = ?', id).map((r) => [r.serial, r.printed]));
  const types = new Map(rowsOf(ctx, 'packagings').map((p) => [p.data.customerCode, p.data.type]));
  const large = (t: Packaging['type'] | undefined): boolean => t === 'pallet' || t === 'rack';
  const plant = findPlant(ctx, partner.id, s.plant)?.data;
  const changeLevel = (part: string): string | undefined => findPart(ctx, partner.id, part, s.plant)?.data.changeLevel;
  const list = (units: readonly HandlingUnit[], depth: number): ShipmentLabel[] => units.flatMap((u) => {
    const template = (u.kind !== 'single' || large(types.get(u.packagingCustomer ?? '')) ? partner.data.palletTemplate ?? 'gtl-a5' : partner.data.boxTemplate ?? 'gtl-slc1') as TemplateId;
    return [{ template, serial: u.serial, kind: u.kind, depth, printed: printed.get(u.serial) ?? 0, data: dataFor(c, partner.data, s, u, { changeLevel, ...(plant ? { plant: plant.code } : {}) }) }, ...list(u.children, depth + 1)];
  });
  return list(s.packages, 0);
}

export interface Printer { name: string; host: string; port: number; dpi: string; rotate?: boolean }
export const printers = (ctx: Ctx): Printer[] => getSetting<{ printers?: Printer[] }>(ctx, 'print').printers ?? [];

export interface PrintOptions { target: 'pdf' | 'zpl' | 'printer'; printer?: string; dpi?: number; rotate?: boolean; lang?: Lang; /** One label per page instead of A4 sheets. */ single?: boolean; skip?: number; shipmentId?: number }
export interface PrintResult { type: 'application/pdf' | 'application/zpl' | 'application/json'; body: Buffer; name: string }

export async function printLabels(ctx: Ctx, actor: Actor, items: readonly LabelJobItem[], o: PrintOptions): Promise<PrintResult> {
  if (items.length === 0) throw new UserError('nothing-chosen');
  const lang = o.lang ?? getSetting<{ documentLang: Lang }>(ctx, 'general').documentLang;
  const printer = o.target === 'printer' ? printers(ctx).find((p) => p.name === o.printer) ?? printers(ctx)[0] : undefined;
  if (o.target === 'printer' && !printer) throw new UserError('not-found', {}, 404);
  const dpi = Number(printer?.dpi ?? o.dpi ?? 203) as PrinterDpi;
  const docs = items.map((i): LabelDoc => {
    if (!labelTemplates[i.template]) throw new UserError('bad-request', { detail: 'template' });
    return buildLabel(i.template, i.data, { lang, ...(o.target === 'pdf' ? {} : { dpi }) });
  });
  const bad = docs.flatMap((d) => d.issues).filter((x) => x.severity === 'error');
  if (bad[0]) throw textError('label', bad[0].message);
  let body: Buffer; let type: PrintResult['type'];
  if (o.target === 'pdf') { body = await pdfOf(docs, items, o); type = 'application/pdf'; }
  else {
    body = Buffer.from(docs.map((d) => renderZpl(d, { dpi, ...(printer?.rotate ?? o.rotate ? { rotate: true } : {}) }).zpl).join('\n'), 'utf8'); type = 'application/zpl';
    if (printer) { await sendToPrinter(printer, body); body = Buffer.from(JSON.stringify({ printed: docs.length })); type = 'application/json'; }
  }
  remember(ctx, actor, items, o);
  return { type, body, name: `labels-${stamp(ctx).slice(0, 16).replace(/[-:]/g, '').replace('T', '-')}.${o.target === 'pdf' ? 'pdf' : 'zpl'}` };
}

/** A sheet has labels of one size. Mixed sizes become one label per page. */
async function pdfOf(docs: LabelDoc[], items: readonly LabelJobItem[], o: PrintOptions): Promise<Buffer> {
  const template = items[0]!.template; const sheet = sheetLayouts[defaultSheet[template]];
  const same = docs.every((d) => d.template === template);
  return renderPdf(docs, { title: 'Labels', ...(same && !o.single ? { sheet, ...(o.skip ? { skip: o.skip } : {}) } : {}) });
}
function sendToPrinter(p: Printer, body: Buffer): Promise<void> {
  return new Promise((ok, no) => {
    const fail = (detail: string): void => { socket.destroy(); no(new UserError('printer', { host: p.host, port: p.port, detail }, 502)); };
    const socket = connect({ host: p.host, port: p.port, timeout: 10_000 });
    socket.on('error', (e) => fail(e.message)).on('timeout', () => fail('timeout')).on('connect', () => socket.end(body)).on('close', (bad) => { if (!bad) ok(); });
    socket.resume();
  });
}
function remember(ctx: Ctx, actor: Actor, items: readonly LabelJobItem[], o: PrintOptions): void {
  ctx.db.tx(() => {
    const serials = items.map((i) => i.serial ?? i.data.plate?.serial ?? i.data.serial).filter((x) => x !== undefined);
    let again = 0;
    for (const s of serials) {
      again += ctx.db.get<{ printed: number }>('SELECT printed FROM serials WHERE serial = ?', s)?.printed ? 1 : 0;
      ctx.db.run('INSERT INTO serials (serial, shipment_id, created_at, printed) VALUES (?, ?, ?, 1) ON CONFLICT (serial) DO UPDATE SET printed = serials.printed + 1', s, o.shipmentId, stamp(ctx));
    }
    const id = ctx.db.insert('label_jobs', { at: stamp(ctx), user_name: actor.name, template: [...new Set(items.map((i) => i.template))].join(', '), target: o.target === 'printer' ? `printer ${o.printer ?? ''}`.trim() : o.target, labels: items.length, shipment_id: o.shipmentId, reprint: again, data: JSON.stringify({ serials }) });
    audit(ctx, actor, again > 0 ? 'reprint' : 'print', 'label', id, `${items.length}`);
  });
}

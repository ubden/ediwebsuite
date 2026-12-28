/** Shipments: from the call-off to the packed truck and the despatch advice. */
import { addDays, allUnits, checkShipment, itemKey, singlesOf } from '@webedi/core';
import type { HandlingUnit, Issue, Party, ScheduleItem, Shipment, ShipmentItem, ShipmentProfile } from '@webedi/core';
import { buildPlate } from '@webedi/label';
import { z } from 'zod';
import { bookShipment, openPositions } from './callOffs.ts';
import { audit, company, localNow, stamp, takeNumbers } from './context.ts';
import type { Actor, Company, Ctx } from './context.ts';
import { findPart, findPlant, needRow, rowOf, rowsOf } from './master.ts';
import type { Packaging, Part, Partner, Stored } from './master.ts';
import { createOutgoing } from './messages.ts';
import { buildAsn } from './outgoing.ts';
import type { Built } from './outgoing.ts';
import { queueWebhooks } from './queue.ts';
import { UserError } from './texts.ts';

export interface ShipmentRow { id: number; partner_id: number; shipment_no: string; status: 'draft' | 'sent' | 'cancelled'; data: string; message_id: number | null; created_at: string; updated_at: string; sent_at: string | null; user_name: string | null }

// ------------------------------------------------------------ what the browser may send

const text = z.string().max(500).optional();
const party = z.object({ id: text, duns: text, vatId: text, name: text, street: text, city: text, zip: text, country: text });
const owner = z.enum(['customer', 'supplier', 'third', 'one-way']);
const kg = z.number().min(0).max(1_000_000).optional();
const unitSchema: z.ZodType<HandlingUnit> = z.lazy(() => z.object({
  kind: z.enum(['single', 'mixed', 'master']), serial: z.string().max(20), licencePlate: text, packagingCustomer: text, packagingSupplier: text, owner: owner.optional(), grossKg: kg, netKg: kg,
  lengthMm: z.number().optional(), widthMm: z.number().optional(), heightMm: z.number().optional(), item: z.number().int().min(0).optional(), quantity: z.number().min(0).optional(), batch: text,
  auxiliary: z.array(z.object({ customer: text, supplier: text, count: z.number().int().min(0), owner: owner.optional() })).max(20), children: z.array(unitSchema).max(5000),
})) as z.ZodType<HandlingUnit>;
const itemSchema = z.object({
  deliveryNoteNo: z.string().max(35), itemNo: z.number().int().min(1), customerPart: z.string().max(35), supplierPart: text, description: text, quantity: z.number().min(0), unit: z.string().max(3), originCountry: text, orderNo: text, orderItem: text,
  callOffNo: text, batch: text, pointOfUse: text, storageLocation: text, usage: text, preference: text, text,
});
export const shipmentSchema = z.object({
  kind: z.literal('shipment'), shipmentNo: z.string().max(35), documentNo: text, documentFunction: text, documentDate: z.string(), documentTime: z.string(), despatchDate: z.string(), despatchTime: z.string(), arrivalDate: text, arrivalTime: text,
  customer: party, supplier: party, shipFrom: party, shipTo: party, plant: text, unloadingPoint: text, carrier: party, meansKey: text, truckPlate: text, trailerPlate: text, incoterm: text, freightTerms: text, despatchType: text, transportOrderNo: text,
  grossKg: kg, netKg: kg, items: z.array(itemSchema).max(9999), packages: z.array(unitSchema).max(9999),
});

/** Drops undefined and empty text, so that stored documents look like freshly read ones. */
export const tidy = <T>(v: T): T => {
  if (Array.isArray(v)) return v.map(tidy) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== null && x !== '').map(([k, x]) => [k, tidy(x)])) as T;
  return v;
};

// ------------------------------------------------------------ build

export const ownParty = (c: Company, id?: string): Party => tidy({ id, duns: c.duns, vatId: c.vatId, name: c.name, street: c.street, city: c.city, zip: c.zip, country: c.country });
export const partnerParty = (p: Partner): Party => tidy({ id: p.customerId, duns: p.duns, vatId: p.vatId, name: p.name, street: p.street, city: p.city, zip: p.zip, country: p.country });

export interface ShipmentLine { itemId: number; quantity: number }
/** One shipment for each plant and unloading point. */
export function createShipments(ctx: Ctx, actor: Actor, lines: readonly ShipmentLine[]): number[] {
  const own = company(ctx);
  if (!own.name) throw new UserError('no-company', {}, 409);
  const wanted = lines.filter((l) => l.quantity > 0);
  if (wanted.length === 0) throw new UserError('nothing-chosen');
  const rows = wanted.map((l) => {
    const r = ctx.db.get<{ partner_id: number; data: string; call_off_no: string | null }>('SELECT partner_id, data, call_off_no FROM call_off_items WHERE id = ?', l.itemId);
    if (!r) throw new UserError('not-found', {}, 404);
    return { ...l, partnerId: r.partner_id, callOffNo: r.call_off_no ?? undefined, item: JSON.parse(r.data) as ScheduleItem };
  });
  const byPlace = Map.groupBy(rows, (r) => `${r.partnerId}|${r.item.plant ?? ''}|${r.item.unloadingPoint ?? ''}`);
  return ctx.db.tx(() => [...byPlace.values()].map((group) => {
    const partner = needRow(ctx, 'partners', group[0]!.partnerId);
    const [noteNo] = takeNumbers(ctx, 'deliveryNote');
    const items = group.map((g, i): ShipmentItem => {
      const part = findPart(ctx, partner.id, g.item.customerPart, g.item.plant)?.data;
      return tidy({
        deliveryNoteNo: noteNo!, itemNo: i + 1, customerPart: g.item.customerPart, supplierPart: part?.supplierPart ?? g.item.supplierPart, description: part?.description ?? g.item.description, quantity: g.quantity, unit: part?.unit ?? g.item.unit,
        originCountry: part?.originCountry ?? own.country, orderNo: part?.orderNo ?? g.item.orderNo, orderItem: g.item.orderItem, callOffNo: g.callOffNo, pointOfUse: g.item.pointOfUse, storageLocation: g.item.storageLocation, usage: 'S', preference: 'X',
      });
    });
    return newDraft(ctx, actor, partner, { plant: group[0]!.item.plant, unloadingPoint: group[0]!.item.unloadingPoint }, items);
  }));
}
/** An empty shipment, for parts without a call-off. */
export function createEmptyShipment(ctx: Ctx, actor: Actor, partnerId: number, plant?: string): number {
  if (!company(ctx).name) throw new UserError('no-company', {}, 409);
  const partner = needRow(ctx, 'partners', partnerId);
  return ctx.db.tx(() => newDraft(ctx, actor, partner, { plant, unloadingPoint: undefined }, []));
}

function newDraft(ctx: Ctx, actor: Actor, partner: Stored<Partner>, place: { plant: string | undefined; unloadingPoint: string | undefined }, items: ShipmentItem[]): number {
  const own = company(ctx); const plant = findPlant(ctx, partner.id, place.plant)?.data; const carrier = rowOf(ctx, 'partners', plant?.carrierId)?.data;
  const { date, time } = localNow(ctx);
  const transit = plant?.transitHours ?? 24;
  const arrivalMinutes = Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) + transit * 60;
  const hhmm = (m: number): string => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const [no] = takeNumbers(ctx, 'shipment');
  const s: Shipment = tidy({
    kind: 'shipment' as const, shipmentNo: no!, documentDate: date, documentTime: time, despatchDate: date, despatchTime: time, arrivalDate: addDays(date, Math.floor(arrivalMinutes / 1440)), arrivalTime: hhmm(arrivalMinutes),
    customer: partnerParty(partner.data), supplier: ownParty(own, plant?.supplierNo ?? partner.data.supplierNo), shipFrom: ownParty(own),
    shipTo: plant ? { id: plant.shipToId ?? plant.code, name: plant.name, street: plant.street, city: plant.city, zip: plant.zip, country: plant.country } : { ...partnerParty(partner.data), id: place.plant },
    plant: place.plant, unloadingPoint: place.unloadingPoint ?? plant?.unloadingPoints?.[0], carrier: carrier ? { id: carrier.customerId, name: carrier.name, duns: carrier.duns } : {}, meansKey: '01', despatchType: '03',
    incoterm: plant?.incoterm, freightTerms: plant?.freightTerms, items, packages: [],
  });
  const id = ctx.db.insert('shipments', { partner_id: partner.id, shipment_no: s.shipmentNo, status: 'draft', data: '{}', created_at: stamp(ctx), updated_at: stamp(ctx), user_name: actor.name });
  store(ctx, id, items.length > 0 ? packed(ctx, id, partner, s) : s);
  audit(ctx, actor, 'create', 'shipment', id, s.shipmentNo);
  return id;
}

// ------------------------------------------------------------ packing

/** Numbers for new labels. Numbers of this shipment that were never printed are used first. */
function serialSource(ctx: Ctx, shipmentId: number, count: number): () => string {
  const free = ctx.db.all<{ serial: string }>('SELECT serial FROM serials WHERE shipment_id = ? AND printed = 0 ORDER BY serial', shipmentId).map((r) => r.serial).slice(0, count);
  const fresh = count > free.length ? takeNumbers(ctx, 'serial', count - free.length) : [];
  for (const serial of fresh) ctx.db.insert('serials', { serial, shipment_id: shipmentId, created_at: stamp(ctx) });
  const all = [...free, ...fresh];
  return () => all.shift()!;
}
export function plateOf(c: Company, kind: HandlingUnit['kind'], serial: string): string | undefined {
  const companyId = c.labelCompanyId ?? c.duns;
  if (!companyId) return undefined;
  return buildPlate({ kind, iac: c.labelAgency ?? 'UN', companyId, serial }).data;
}

interface Kit { part: Part | undefined; box: Packaging | undefined; pallet: Packaging | undefined; lid: Packaging | undefined }
/** Proposes boxes and pallets from the packing instruction of each part. */
function packed(ctx: Ctx, id: number, partner: Stored<Partner>, s: Shipment, mixRest = false): Shipment {
  const own = company(ctx);
  const kits = s.items.map((i): Kit => {
    const part = findPart(ctx, partner.id, i.customerPart, s.plant)?.data;
    return { part, box: rowOf(ctx, 'packagings', part?.boxId)?.data, pallet: rowOf(ctx, 'packagings', part?.palletId)?.data, lid: rowOf(ctx, 'packagings', part?.lidId)?.data };
  });
  const code = (p: Packaging | undefined): Pick<HandlingUnit, 'packagingCustomer' | 'packagingSupplier' | 'owner' | 'lengthMm' | 'widthMm' | 'heightMm'> =>
    (p ? tidy({ packagingCustomer: p.customerCode, packagingSupplier: p.supplierCode, owner: p.owner ?? 'customer', lengthMm: p.lengthMm, widthMm: p.widthMm, heightMm: p.heightMm }) : {});
  const base = (kind: HandlingUnit['kind'], p: Packaging | undefined): HandlingUnit => ({ kind, serial: '', ...code(p), auxiliary: [], children: [] });
  const pallets: HandlingUnit[] = []; const loose: HandlingUnit[] = []; const rest = new Map<string, { kit: Kit; boxes: HandlingUnit[] }>();
  s.items.forEach((item, k) => {
    const kit = kits[k]!; const per = kit.part?.perBox ?? 0;
    const boxes: HandlingUnit[] = [];
    for (let left = item.quantity; left > 0.0005; left -= per || left) boxes.push({ ...base('single', kit.box), item: k, quantity: Math.round(Math.min(left, per || left) * 1000) / 1000, ...(item.batch ? { batch: item.batch } : {}) });
    if (!kit.pallet || !kit.part?.boxesPerPallet) { loose.push(...boxes); return; }
    const make = (children: HandlingUnit[]): HandlingUnit => ({ ...base('master', kit.pallet), auxiliary: kit.lid ? [tidy({ customer: kit.lid.customerCode, supplier: kit.lid.supplierCode, count: 1, owner: kit.lid.owner ?? 'customer' })] : [], children });
    while (boxes.length >= kit.part.boxesPerPallet) pallets.push(make(boxes.splice(0, kit.part.boxesPerPallet)));
    if (boxes.length === 0) return;
    if (!mixRest) { pallets.push(make(boxes)); return; }
    const same = rest.get(kit.pallet.customerCode);
    if (same) same.boxes.push(...boxes); else rest.set(kit.pallet.customerCode, { kit, boxes });
  });
  for (const { kit, boxes } of rest.values()) {
    const size = kit.part!.boxesPerPallet!;
    while (boxes.length > 0) {
      const children = boxes.splice(0, size);
      pallets.push({ ...base(new Set(children.map((c) => c.item)).size > 1 ? 'mixed' : 'master', kit.pallet), auxiliary: kit.lid ? [tidy({ customer: kit.lid.customerCode, supplier: kit.lid.supplierCode, count: 1, owner: kit.lid.owner ?? 'customer' })] : [], children });
    }
  }
  const packages = [...pallets, ...loose];
  const serial = serialSource(ctx, id, allUnits(packages).length);
  for (const u of allUnits(packages)) { u.serial = serial(); const plate = plateOf(own, u.kind, u.serial); if (plate) u.licencePlate = plate; }
  return weighed(ctx, partner.id, { ...s, packages });
}
/** Weights from part weights and empty packaging, on every package and in total. */
export function weighed(ctx: Ctx, partnerId: number, s: Shipment): Shipment {
  const packs = new Map(rowsOf(ctx, 'packagings').filter((p) => !p.data.partnerId || p.data.partnerId === partnerId).map((p) => [p.data.customerCode, p.data.tareKg ?? 0]));
  const perUnit = s.items.map((i) => (findPart(ctx, partnerId, i.customerPart, s.plant)?.data.netWeightG ?? 0) / 1000);
  const round = (n: number): number => Math.round(n * 1000) / 1000;
  const weigh = (u: HandlingUnit): HandlingUnit => {
    const children = u.children.map(weigh);
    const net = u.kind === 'single' ? (perUnit[u.item ?? -1] ?? 0) * (u.quantity ?? 0) : children.reduce((n, c) => n + (c.netKg ?? 0), 0);
    const tare = (packs.get(u.packagingCustomer ?? '') ?? 0) + u.auxiliary.reduce((n, a) => n + a.count * (packs.get(a.customer ?? '') ?? 0), 0);
    const gross = tare + (u.kind === 'single' ? net : children.reduce((n, c) => n + (c.grossKg ?? 0), 0));
    return { ...u, children, ...(net > 0 ? { netKg: round(net) } : {}), ...(gross > 0 ? { grossKg: round(gross) } : {}) };
  };
  const packages = s.packages.map(weigh);
  const total = (k: 'netKg' | 'grossKg'): number => round(packages.reduce((n, u) => n + (u[k] ?? 0), 0));
  return { ...s, packages, ...(total('netKg') > 0 ? { netKg: total('netKg') } : {}), ...(total('grossKg') > 0 ? { grossKg: total('grossKg') } : {}) };
}

// ------------------------------------------------------------ store and check

function store(ctx: Ctx, id: number, s: Shipment): void {
  if (ctx.db.get('SELECT 1 FROM shipments WHERE partner_id = (SELECT partner_id FROM shipments WHERE id = ?) AND shipment_no = ? AND id <> ?', id, s.shipmentNo, id)) {
    throw new UserError('exists', {}, 409, { shipmentNo: { tr: 'Bu sevkiyat numarası kullanılmış.', en: 'This shipment number was used before.', de: 'Diese Sendungsnummer wurde bereits verwendet.' } });
  }
  ctx.db.update('shipments', id, { data: JSON.stringify(s), shipment_no: s.shipmentNo, updated_at: stamp(ctx) });
  ctx.bus.emit('live', { type: 'shipment', id });
}
export function shipmentRow(ctx: Ctx, id: number): ShipmentRow {
  const r = ctx.db.get<ShipmentRow>('SELECT * FROM shipments WHERE id = ?', id);
  if (!r) throw new UserError('not-found', {}, 404);
  return r;
}
function draft(ctx: Ctx, id: number): ShipmentRow {
  const r = shipmentRow(ctx, id);
  if (r.status !== 'draft') throw new UserError('not-draft', {}, 409);
  return r;
}
export function saveShipment(ctx: Ctx, actor: Actor, id: number, input: unknown, pack?: { mixRest: boolean }): void {
  const row = draft(ctx, id); const partner = needRow(ctx, 'partners', row.partner_id);
  const old = JSON.parse(row.data) as Shipment;
  // A changed amount of trailing blanks in a part number would be a different part: part numbers stay as they are.
  const next = tidyShipment(shipmentSchema.parse(input) as Shipment);
  ctx.db.tx(() => {
    if (pack) store(ctx, id, packed(ctx, id, partner, next, pack.mixRest));
    else {
      const c = company(ctx);
      for (const u of allUnits(next.packages)) { const plate = plateOf(c, u.kind, u.serial); if (plate) u.licencePlate = plate; else delete u.licencePlate; ctx.db.run('UPDATE serials SET shipment_id = ? WHERE serial = ? AND shipment_id IS NULL', id, u.serial); }
      // Weights typed by hand stay until something in the packing changes.
      const shape = (s: Shipment): string => JSON.stringify([s.items.map((i) => i.customerPart), allUnits(s.packages).map((u) => [u.kind, u.item, u.quantity, u.packagingCustomer, u.auxiliary, u.children.length])]);
      store(ctx, id, shape(old) === shape(next) ? next : weighed(ctx, partner.id, next));
    }
    audit(ctx, actor, pack ? 'pack' : 'change', 'shipment', id, old.shipmentNo === next.shipmentNo ? undefined : `${old.shipmentNo} -> ${next.shipmentNo}`);
  });
}
const tidyShipment = (s: Shipment): Shipment => ({ ...tidy(s), items: s.items.map((i) => ({ ...tidy(i), deliveryNoteNo: i.deliveryNoteNo })), packages: s.packages.map(function fix(u): HandlingUnit { return { ...tidy(u), serial: u.serial, auxiliary: tidy(u.auxiliary), children: u.children.map(fix) }; }) });

export function deleteDraft(ctx: Ctx, actor: Actor, id: number): void {
  const row = draft(ctx, id);
  ctx.db.tx(() => {
    ctx.db.run('DELETE FROM shipments WHERE id = ?', id);
    audit(ctx, actor, 'delete', 'shipment', id, row.shipment_no);
  });
  ctx.bus.emit('live', { type: 'shipment', id });
}

export const profileOf = (ctx: Ctx, p: Stored<Partner>): ShipmentProfile => tidy({
  format: p.data.asnFormat === '4913' ? 'vda4913' : p.data.asnFormat === 'x12-856' ? 'x12' : 'desadv', needsTruckPlate: p.data.needsTruckPlate, needsTrailerPlate: p.data.needsTrailerPlate, needsCarrierId: p.data.needsCarrierId, needsUnloadingPoint: p.data.needsUnloadingPoint,
  needsOrderNo: p.data.needsOrderNo, needsLicencePlate: p.data.needsLicencePlate, supplierNoLength: p.data.supplierNoLength, shipmentNoLength: p.data.shipmentNoLength, deliveryNoteNoLength: p.data.deliveryNoteNoLength,
  ...(p.data.knownPackagingOnly ? { packagingCodes: rowsOf(ctx, 'packagings').filter((x) => !x.data.partnerId || x.data.partnerId === p.id).map((x) => x.data.customerCode) } : {}),
});

/** Everything that would be wrong if the shipment were sent now. */
export function shipmentIssues(ctx: Ctx, id: number): Issue[] {
  const row = shipmentRow(ctx, id); const partner = needRow(ctx, 'partners', row.partner_id); const s = JSON.parse(row.data) as Shipment;
  const { date, time } = localNow(ctx);
  const callOffs = new Map(openPositions(ctx, { partnerId: partner.id }).filter((p) => p.plant === (s.plant ?? '') && p.unloadingPoint === (s.unloadingPoint ?? '')).map((p) => {
    const item = JSON.parse(ctx.db.get<{ data: string }>('SELECT data FROM call_off_items WHERE id = ?', p.itemId)!.data) as ScheduleItem;
    return [p.customerPart, { orderNos: item.orderNo ? [item.orderNo] : [], open: p.openTotal }];
  }));
  const issues = checkShipment(s, profileOf(ctx, partner), { now: `${date}T${time}`, ...(callOffs.size > 0 ? { callOffs } : {}) });
  if (partner.data.asnFormat && partner.data.asnFormat !== 'none') issues.push(...buildAsn(ctx, partner, s, false).issues);
  return issues;
}
export function previewAsn(ctx: Ctx, id: number): Built {
  const row = shipmentRow(ctx, id);
  return buildAsn(ctx, needRow(ctx, 'partners', row.partner_id), JSON.parse(row.data) as Shipment, false);
}

// ------------------------------------------------------------ send and cancel

export function sendShipment(ctx: Ctx, actor: Actor, id: number): { messageId?: number } {
  const row = draft(ctx, id); const partner = needRow(ctx, 'partners', row.partner_id);
  const errors = shipmentIssues(ctx, id).filter((i) => i.severity === 'error');
  if (errors.length > 0) throw new UserError('has-errors', { count: errors.length }, 409);
  const s = JSON.parse(row.data) as Shipment;
  const messageId = ctx.db.tx(() => {
    let out: number | undefined;
    if (partner.data.asnFormat && partner.data.asnFormat !== 'none') {
      const b = buildAsn(ctx, partner, s);
      out = createOutgoing(ctx, actor, { partner, bytes: b.bytes, type: b.type, title: b.title, ref: b.ref, format: b.format, issues: b.issues, ...(b.interchangeRef ? { interchangeRef: b.interchangeRef } : {}) }).id;
    }
    for (const i of s.items) bookShipment(ctx, actor, partner.id, itemKey(tidy({ plant: s.plant, unloadingPoint: s.unloadingPoint, customerPart: i.customerPart })), i.quantity, id, i.deliveryNoteNo);
    ctx.db.update('shipments', id, { status: 'sent', sent_at: stamp(ctx), message_id: out });
    audit(ctx, actor, 'send', 'shipment', id, row.shipment_no);
    return out;
  });
  ctx.bus.emit('live', { type: 'shipment', id });
  ctx.bus.emit('live', { type: 'call-off', partnerId: partner.id });
  queueWebhooks(ctx, 'shipment.sent', id);
  return messageId === undefined ? {} : { messageId };
}
/** DESADV and 856 have a cancellation, VDA 4913 has none. */
export const canCancelAsn = (format: string | undefined): boolean => format !== undefined && /^(desadv|x12)-/.test(format);
/** Takes a sent shipment back. */
export function cancelShipment(ctx: Ctx, actor: Actor, id: number, notify: boolean): { messageId?: number } {
  const row = shipmentRow(ctx, id);
  if (row.status !== 'sent') throw new UserError('not-found', {}, 409);
  const partner = needRow(ctx, 'partners', row.partner_id); const s = JSON.parse(row.data) as Shipment;
  const messageId = ctx.db.tx(() => {
    let out: number | undefined;
    if (notify && canCancelAsn(partner.data.asnFormat)) {
      const b = buildAsn(ctx, partner, { ...s, documentFunction: '1' });
      out = createOutgoing(ctx, actor, { partner, bytes: b.bytes, type: b.type, title: b.title, ref: b.ref, format: b.format, ...(b.interchangeRef ? { interchangeRef: b.interchangeRef } : {}), ...(row.message_id ? { relatedId: row.message_id } : {}) }).id;
    }
    for (const i of s.items) bookShipment(ctx, actor, partner.id, itemKey(tidy({ plant: s.plant, unloadingPoint: s.unloadingPoint, customerPart: i.customerPart })), -i.quantity, id, i.deliveryNoteNo);
    ctx.db.update('shipments', id, { status: 'cancelled', updated_at: stamp(ctx) });
    audit(ctx, actor, 'cancel', 'shipment', id, row.shipment_no);
    return out;
  });
  ctx.bus.emit('live', { type: 'shipment', id });
  ctx.bus.emit('live', { type: 'call-off', partnerId: partner.id });
  return messageId === undefined ? {} : { messageId };
}
export const boxCount = (s: Shipment): number => singlesOf(s.packages).length;

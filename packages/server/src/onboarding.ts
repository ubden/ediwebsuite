/** A new partner in one go: what a sample file tells about it, saving everything together, and what is still missing until it works. */
import { readMessage } from '@webedi/core';
import type { FormValues, L10n, Party } from '@webedi/core';
import { company } from './context.ts';
import type { Actor, Ctx } from './context.ts';
import { needRow, rowOf, rowsOf, saveRow } from './master.ts';
import type { MasterTable } from './master.ts';
import { assignWaiting, messageBytes, messageRow } from './messages.ts';
import { UserError } from './texts.ts';

const clean = (o: FormValues): FormValues => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0)));

/** `boxCode` and `palletCode` of a part point to a `customerCode` in `packagings`. */
export interface PartnerDraft { source: string; partner: FormValues; plants: FormValues[]; parts: FormValues[]; packagings: FormValues[]; own: { supplierNo?: string; ediId?: string }; knownAs?: { id: number; name: string } }

/** Everything a received file says about its sender. */
export function draftFromMessage(ctx: Ctx, messageId: number): PartnerDraft {
  const m = messageRow(ctx, messageId); const result = readMessage(messageBytes(ctx, m));
  const doc = result.documents[0]; const all = result.documents.flatMap((d) => d.business);
  if (!doc) throw new UserError('nothing-inside', {}, 422);
  // Who writes: usually the customer, but a transport status comes from a carrier and the answer to an order from a supplier.
  const role = all.length > 0 && all.every((b) => b.kind === 'status') ? 'carrier' : all.length > 0 && all.every((b) => b.kind === 'order' && b.step === 'answer') ? 'supplier' : 'customer';
  const customer: Party = Object.assign({}, ...all.map((b) => (role === 'carrier' && b.kind === 'status' ? b.carrier : role === 'supplier' ? b.supplier : b.customer)).reverse()) as Party; const supplier: Party = Object.assign({}, ...all.map((b) => b.supplier).reverse()) as Party;
  // UNB and ISA name both sides in the same way.
  const x12 = result.x12[0]; const unb = result.interchanges[0] ?? x12; const own = company(ctx); const group = x12?.groups[0];
  const known = (id: string | undefined): boolean => id !== undefined && [own.duns, own.ediId, own.odetteId].includes(id);
  const usual = x12 ? x12.recipient.id === own.duns && x12.recipient.qualifier === '01' : unb?.recipient.id === own.ediId;
  const id = customer.id && !known(customer.id) ? customer.id : doc.sender;
  const older = doc.type === 'DELFOR' && /9\d[AB]$/.test(doc.release ?? '');
  const partner = clean({
    name: customer.name ?? id ?? '', role, street: customer.street, zip: customer.zip, city: customer.city, country: customer.country, vatId: customer.vatId,
    customerId: id, supplierNo: role === 'customer' ? supplier.id : undefined, duns: /^\d{9}$/.test(customer.duns ?? '') ? customer.duns : undefined,
    ediIds: [...new Set([unb?.sender.id, doc.sender].filter((x): x is string => x !== undefined && x !== '' && x !== id))],
    partnerEdiId: unb?.sender.id, partnerEdiQualifier: unb?.sender.qualifier,
    // Only when the file calls us something else than the company settings do.
    ownEdiId: unb && !usual ? unb.recipient.id : undefined, ownEdiQualifier: unb && !usual ? unb.recipient.qualifier : undefined,
    ...(group ? { x12Version: /^00[4-9]0[1-9]0/.test(group.version) ? group.version : undefined, x12OwnGroupId: group.recipient !== x12.recipient.id ? group.recipient : undefined, x12PartnerGroupId: group.sender !== x12.sender.id ? group.sender : undefined } : {}),
    ...(role === 'customer' ? { asnFormat: result.format === 'vda' ? '4913' : result.format === 'x12' ? 'x12-856' : older ? 'desadv-96A' : doc.subset ? 'desadv-20B' : 'desadv-07A', invoiceFormat: 'none' } : {}), test: doc.test || undefined,
    ...(result.format === 'vda' ? { boxTemplate: 'otl3-klt', palletTemplate: 'vda4902-a5' } : {}),
    charset: ['iso-8859-1', 'us-ascii', 'utf-8', 'iso-8859-9', 'cp273', 'cp500', 'cp1141'].includes(result.charset) ? (result.charset === 'us-ascii' ? 'iso-8859-1' : result.charset) : undefined,
  });
  const plants = new Map<string, { name?: string; party?: Party; points: Set<string> }>(); const parts = new Map<string, FormValues>(); const packs = new Map<string, FormValues>();
  for (const b of all) {
    if (b.kind === 'order' && role === 'customer') {
      if (b.shipTo?.id) plants.set(b.shipTo.id, plants.get(b.shipTo.id) ?? { points: new Set<string>() });
      for (const x of b.lines) if (x.customerPart && x.action !== '2' && !parts.has(x.customerPart)) parts.set(x.customerPart, clean({ customerPart: x.customerPart, supplierPart: x.supplierPart, description: x.description?.slice(0, 35), unit: x.unit, orderNo: b.orderNo, price: x.price, priceBasis: x.priceBasis, currency: x.price === undefined ? undefined : b.currency }));
    }
    if (b.kind !== 'schedule') continue;
    for (const i of b.items) {
      if (i.plant) { const p = plants.get(i.plant) ?? { points: new Set<string>() }; if (i.unloadingPoint) p.points.add(i.unloadingPoint); plants.set(i.plant, p); }
      // The smallest one is the box. A bigger one that holds a whole number of boxes is the pallet.
      const sizes = i.packaging.filter((p) => p.customer && p.capacity).sort((a, b) => a.capacity! - b.capacity!); const [box, ...more] = sizes; const pallet = more.find((p) => p.capacity! % box!.capacity! === 0);
      for (const [p, type] of [[box, 'box'], [pallet, 'pallet']] as const) if (p && !packs.has(p.customer!)) packs.set(p.customer!, clean({ name: p.customer, type, customerCode: p.customer, supplierCode: p.supplier }));
      if (!parts.has(i.customerPart)) {
        parts.set(i.customerPart, clean({
          customerPart: i.customerPart, supplierPart: i.supplierPart, description: i.description?.slice(0, 35), unit: i.unit, orderNo: i.orderNo,
          ...(box ? { boxCode: box.customer, perBox: box.capacity } : i.packaging[0]?.capacity ? { perBox: i.packaging[0].capacity } : {}), ...(box && pallet ? { palletCode: pallet.customer, boxesPerPallet: pallet.capacity! / box.capacity! } : {}),
        }));
      }
    }
  }
  const twin = rowsOf(ctx, 'partners').find((p) => p.data.customerId === id || (partner.duns !== undefined && p.data.duns === partner.duns));
  return {
    source: [doc.subset, doc.type, doc.release].filter(Boolean).join(' '), partner, parts: [...parts.values()], packagings: [...packs.values()], own: clean({ supplierNo: role === 'customer' ? supplier.id : undefined, ediId: unb?.recipient.id }) as PartnerDraft['own'],
    plants: [...plants].map(([code, p]) => ({ code, unloadingPoints: [...p.points] })), ...(twin ? { knownAs: { id: twin.id, name: twin.data.name } } : {}),
  };
}

export interface PartnerSetup { partner: FormValues; plants: FormValues[]; parts: FormValues[]; packagings?: FormValues[] | undefined; connection?: FormValues | undefined }
/** All or nothing. A complaint about a field says which part of the wizard it belongs to: `partner.name`, `connection.host`. */
export async function createPartner(ctx: Ctx, actor: Actor, s: PartnerSetup): Promise<{ partnerId: number; connectionId?: number; assigned: number }> {
  if (s.connection) { if (actor.role !== 'admin') throw new UserError('no-right', {}, 403); await ctx.secrets.ready; }
  const save = (part: string, table: MasterTable, id: number | undefined, values: FormValues): number => {
    try { return saveRow(ctx, actor, table, id, values).id; } catch (e) {
      if (e instanceof UserError && e.fields) throw new UserError(e.code, e.params, e.status, Object.fromEntries(Object.entries(e.fields).map(([k, v]): [string, L10n] => [`${part}.${k}`, v])));
      throw e;
    }
  };
  const made = ctx.db.tx(() => {
    const partnerId = save('partner', 'partners', undefined, s.partner);
    s.plants.forEach((p, i) => save(`plants.${i}`, 'plants', undefined, { name: `${String(s.partner.name ?? '').slice(0, 24).trim()} ${String(p.code ?? '')}`.trim().slice(0, 35), ...p, partnerId }));
    const boxes = new Map<unknown, number>();
    s.packagings?.forEach((p, i) => {
      const known = rowsOf(ctx, 'packagings').find((x) => x.data.customerCode === p.customerCode && (x.data.partnerId ?? partnerId) === partnerId);
      boxes.set(p.customerCode, known?.id ?? save(`packagings.${i}`, 'packagings', undefined, { ...p, partnerId }));
    });
    s.parts.forEach(({ boxCode, palletCode, ...p }, i) => save(`parts.${i}`, 'parts', undefined, { ...p, partnerId, ...(boxes.has(boxCode) ? { boxId: boxes.get(boxCode) } : {}), ...(boxes.has(palletCode) ? { palletId: boxes.get(palletCode) } : {}) }));
    if (!s.connection) return { partnerId };
    const connectionId = save('connection', 'connections', undefined, { ...s.connection, partnerId });
    save('partner', 'partners', partnerId, { ...s.partner, connectionId });
    return { partnerId, connectionId };
  });
  return { ...made, assigned: assignWaiting(ctx, actor) };
}

export interface ProgressStep { id: 'company' | 'ids' | 'plants' | 'parts' | 'connection' | 'tested' | 'received' | 'sent' | 'live'; done: boolean; /** Nice to have, does not stop the go-live. */ optional?: boolean; to: string; count?: number }
/** The way to go-live, read from the data. Nobody has to tick anything. */
export function progress(ctx: Ctx, partnerId: number): ProgressStep[] {
  const p = needRow(ctx, 'partners', partnerId).data; const own = company(ctx); const connection = rowOf(ctx, 'connections', p.connectionId)?.data;
  const count = (sql: string): number => ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${sql}`, partnerId)!.n;
  const sends = p.role === 'customer' && p.asnFormat !== undefined && p.asnFormat !== 'none';
  const plants = count('plants WHERE partner_id = ?'); const parts = count('parts WHERE partner_id = ?'); const received = count("messages WHERE direction = 'in' AND partner_id = ?");
  const sent = count("messages WHERE direction = 'out' AND status IN ('sent', 'delivered', 'accepted') AND partner_id = ?");
  const state = connection ? ctx.db.get<{ state: string }>('SELECT state FROM connections WHERE id = ?', p.connectionId)?.state : undefined;
  const steps: ProgressStep[] = [
    { id: 'company', done: Boolean(own.name && own.city && own.country && (own.duns || own.ediId || own.odetteId)), to: '/settings/company' },
    { id: 'ids', done: Boolean((p.customerId || p.partnerEdiId || p.duns) && (p.role !== 'customer' || p.supplierNo)), to: `/partners/${partnerId}?tab=settings` },
  ];
  if (p.role === 'customer') steps.push({ id: 'plants', done: plants > 0, count: plants, to: `/master/plants?partner=${partnerId}` }, { id: 'parts', done: parts > 0, count: parts, to: `/master/parts?partner=${partnerId}` });
  steps.push({ id: 'connection', done: connection !== undefined && connection.active !== false, to: connection ? `/connection/${p.connectionId}` : `/partners/${partnerId}?tab=settings` }, { id: 'tested', done: state === 'ok', to: connection ? `/connection/${p.connectionId}` : '/connections' });
  if (p.role === 'customer') steps.push({ id: 'received', done: received > 0, count: received, to: `/messages?direction=in&partner=${partnerId}` });
  if (sends) steps.push({ id: 'sent', done: sent > 0, count: sent, to: `/shipments?partner=${partnerId}` });
  steps.push({ id: 'live', done: p.test !== true, to: `/partners/${partnerId}?tab=settings` });
  return steps;
}

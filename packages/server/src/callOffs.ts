/** Call-offs: which one counts, what changed, and how much is still to be shipped. */
import { addDays, compareSchedules, cumulativePosition, demandZone, itemKey, overlayDemands } from '@webedi/core';
import type { DemandSchedule, Issue, ItemComparison, PositionRow, ScheduleItem, Zone } from '@webedi/core';
import { audit, localNow, stamp } from './context.ts';
import type { Actor, Ctx } from './context.ts';
import { findPart, findPlant, needRow, rowsOf } from './master.ts';
import type { Part } from './master.ts';
import { stockOf } from './reports.ts';
import type { ReportedStock } from './reports.ts';
import { UserError } from './texts.ts';

interface ItemRow {
  id: number; call_off_id: number; partner_id: number; scope: string; item_key: string; plant: string; unloading_point: string; customer_part: string;
  call_off_no: string | null; call_off_date: string | null; current: number; previous_id: number | null; data: string;
}

/** The same part twice in one file is one item with all demands. */
function mergeItems(items: readonly ScheduleItem[]): ScheduleItem[] {
  const byKey = new Map<string, ScheduleItem>();
  for (const i of items) {
    const key = itemKey(i); const seen = byKey.get(key);
    if (seen) byKey.set(key, { ...seen, demands: [...seen.demands, ...i.demands], receipts: [...seen.receipts, ...i.receipts], texts: [...seen.texts, ...i.texts] });
    else byKey.set(key, i);
  }
  return [...byKey.values()];
}
const single = (s: { date?: string }, item: ScheduleItem): DemandSchedule =>
  ({ kind: 'schedule', source: '', scope: 'long-term', replaces: 'period', customer: {}, supplier: {}, items: [item], ...(s.date ? { date: s.date } : {}) });

/** Stores a call-off and returns what the user should know about it. Call it inside of a transaction. */
export function storeSchedule(ctx: Ctx, partnerId: number, messageId: number | undefined, documentId: number | undefined, s: DemandSchedule): Issue[] {
  const issues: Issue[] = [];
  if (s.transmissionNo && s.transmissionNoOld) {
    const last = ctx.db.get<{ transmission_no: string }>('SELECT transmission_no FROM call_offs WHERE partner_id = ? AND source = ? AND transmission_no IS NOT NULL ORDER BY id DESC LIMIT 1', partnerId, s.source);
    if (last && Number(last.transmission_no) !== Number(s.transmissionNoOld) && Number(last.transmission_no) !== Number(s.transmissionNo)) {
      issues.push({ severity: 'warning', code: 'doc.transmission-gap', params: { expected: last.transmission_no, found: s.transmissionNoOld } });
    }
  }
  const callOffId = ctx.db.insert('call_offs', {
    document_id: documentId, message_id: messageId, partner_id: partnerId, source: s.source, scope: s.scope, replaces: s.replaces, document_no: s.documentNo, transmission_no: s.transmissionNo, doc_date: s.date, created_at: stamp(ctx),
  });
  const parts = new Set(rowsOf(ctx, 'parts', 'partner_id = ?', partnerId).map((p) => p.data.customerPart));
  let older = false;
  for (const item of mergeItems(s.items)) {
    const key = itemKey(item); const date = item.callOffDate ?? s.date ?? '';
    const previous = s.scope === 'sequence' ? undefined : ctx.db.get<ItemRow>('SELECT * FROM call_off_items WHERE partner_id = ? AND scope = ? AND item_key = ? AND current = 1 ORDER BY id DESC LIMIT 1', partnerId, s.scope, key);
    const isOlder = previous !== undefined && date !== '' && (previous.call_off_date ?? '') > date;
    older ||= isOlder;
    if (previous && !isOlder) {
      ctx.db.run('UPDATE call_off_items SET current = 0 WHERE partner_id = ? AND scope = ? AND item_key = ? AND current = 1', partnerId, s.scope, key);
      const [c] = compareSchedules(single({ ...(previous.call_off_date ? { date: previous.call_off_date } : {}) }, JSON.parse(previous.data) as ScheduleItem), single({ date }, item));
      if (c?.counterReset) issues.push({ severity: 'warning', code: 'doc.counter-reset', params: { part: item.customerPart, old: c.old?.cumReceived ?? 0, new: item.cumReceived ?? 0 } });
    }
    ctx.db.insert('call_off_items', {
      call_off_id: callOffId, partner_id: partnerId, scope: s.scope, item_key: key, plant: item.plant ?? '', unloading_point: item.unloadingPoint ?? '', customer_part: item.customerPart,
      call_off_no: item.callOffNo ?? s.documentNo, call_off_date: date || undefined, current: !isOlder, previous_id: previous?.id, data: JSON.stringify(item),
    });
    if (!parts.has(item.customerPart)) { parts.add(item.customerPart); issues.push({ severity: 'info', code: 'doc.unknown-part', params: { part: item.customerPart } }); }
  }
  if (older) issues.push({ severity: 'warning', code: 'doc.older' });
  ctx.bus.emit('live', { type: 'call-off', partnerId });
  return issues;
}

// ------------------------------------------------------------ shipped counter

export interface LedgerRow { id: number; at: string; kind: 'opening' | 'shipment' | 'cancellation' | 'correction' | 'reset'; quantity: number; shipment_id: number | null; delivery_note_no: string | null; note: string | null; user_name: string | null }
export const ledgerOf = (ctx: Ctx, partnerId: number, key: string): LedgerRow[] =>
  ctx.db.all<LedgerRow>('SELECT id, at, kind, quantity, shipment_id, delivery_note_no, note, user_name FROM ledger WHERE partner_id = ? AND item_key = ? ORDER BY id DESC', partnerId, key);
/** Undefined until something was shipped or entered. */
export function shippedQuantity(ctx: Ctx, partnerId: number, key: string): number | undefined {
  const r = ctx.db.get<{ n: number; total: number | null }>('SELECT count(*) AS n, sum(quantity) AS total FROM ledger WHERE partner_id = ? AND item_key = ?', partnerId, key)!;
  return r.n === 0 ? undefined : Math.round((r.total ?? 0) * 1000) / 1000;
}
const currentItem = (ctx: Ctx, partnerId: number, key: string): ItemRow | undefined =>
  ctx.db.get<ItemRow>("SELECT * FROM call_off_items WHERE partner_id = ? AND item_key = ? AND current = 1 AND scope <> 'sequence' ORDER BY scope = 'long-term' DESC, id DESC LIMIT 1", partnerId, key);

/** Shipped so far, before the next booking. Without a counter of our own it is what the customer has booked. */
export const shippedSoFar = (ctx: Ctx, partnerId: number, key: string): number | undefined => {
  const own = shippedQuantity(ctx, partnerId, key); const item = own === undefined ? currentItem(ctx, partnerId, key) : undefined;
  return own ?? (item && (JSON.parse(item.data) as ScheduleItem).cumReceived);
};

/** Books a shipped quantity. The first booking starts with the received quantity of the customer. */
export function bookShipment(ctx: Ctx, actor: Actor, partnerId: number, key: string, quantity: number, shipmentId: number, deliveryNoteNo: string): void {
  if (shippedQuantity(ctx, partnerId, key) === undefined) {
    const item = currentItem(ctx, partnerId, key);
    ctx.db.insert('ledger', { partner_id: partnerId, item_key: key, at: stamp(ctx), kind: 'opening', quantity: item ? (JSON.parse(item.data) as ScheduleItem).cumReceived ?? 0 : 0, user_name: actor.name });
  }
  ctx.db.insert('ledger', { partner_id: partnerId, item_key: key, at: stamp(ctx), kind: quantity < 0 ? 'cancellation' : 'shipment', quantity, shipment_id: shipmentId, delivery_note_no: deliveryNoteNo, user_name: actor.name });
}
/** Sets the shipped counter to a counted value. */
export function correctShipped(ctx: Ctx, actor: Actor, partnerId: number, key: string, target: number, note: string): void {
  ctx.db.tx(() => {
    const now = shippedQuantity(ctx, partnerId, key);
    ctx.db.insert('ledger', { partner_id: partnerId, item_key: key, at: stamp(ctx), kind: now === undefined ? 'opening' : 'correction', quantity: target - (now ?? 0), note, user_name: actor.name });
    audit(ctx, actor, 'correct-counter', 'call-off', key, `${now ?? '-'} -> ${target}. ${note}`);
  });
  ctx.bus.emit('live', { type: 'call-off', partnerId });
}
/** Follows the customer who set the counter back, usually at the turn of the year. */
export function resetShipped(ctx: Ctx, actor: Actor, partnerId: number, key: string, minus: number): void {
  ctx.db.tx(() => {
    ctx.db.insert('ledger', { partner_id: partnerId, item_key: key, at: stamp(ctx), kind: 'reset', quantity: -minus, user_name: actor.name });
    audit(ctx, actor, 'reset-counter', 'call-off', key, `-${minus}`);
  });
  ctx.bus.emit('live', { type: 'call-off', partnerId });
}

// ------------------------------------------------------------ position

export interface OpenPosition {
  itemId: number; partnerId: number; partnerName: string; key: string; plant: string; unloadingPoint: string; customerPart: string; supplierPart?: string; description?: string; unit: string;
  source: string; callOffNo?: string; callOffDate?: string; messageId?: number; cumReceived: number; shipped?: number; inTransit: number; dueNow: number; openTotal: number;
  /** Last day to load the next open quantity. */
  nextDate?: string; nextQuantity?: number; hasShortTerm: boolean; hasMaster: boolean; canPack: boolean;
  /** Quantity taken off when the user follows the reset of the customer. */
  resetBy?: number;
  /** Total of the change against the call-off before. */
  delta?: number; status?: ItemComparison['status'];
  /** Days between despatch and arrival, taken off when the call-off names arrival dates. */
  transitDays: number;
  rows: (PositionRow & { zone: Zone; /** Last day to load the truck. */ shipBy?: string })[];
}
type JoinedRow = ItemRow & { source: string; message_id: number | null; doc_date: string | null; created_at: string; partner_name: string };
const joined = `SELECT i.*, c.source, c.message_id, c.doc_date, c.created_at, p.name AS partner_name FROM call_off_items i JOIN call_offs c ON c.id = i.call_off_id JOIN partners p ON p.id = i.partner_id`;

function position(ctx: Ctx, r: JoinedRow, short: ItemRow | undefined, today: string, partner: { firmDays?: number; materialDays?: number }, part: Part | undefined, transitHours: number): OpenPosition {
  const item = JSON.parse(r.data) as ScheduleItem;
  const shortItem = short && (JSON.parse(short.data) as ScheduleItem);
  const demands = shortItem ? overlayDemands(item.demands, shortItem.demands, shortItem.horizonEnd) : item.demands;
  // The newer message knows more about what has arrived.
  const received = shortItem?.cumReceived !== undefined && (short!.call_off_date ?? '') >= (r.call_off_date ?? '') ? shortItem.cumReceived : item.cumReceived ?? 0;
  const shipped = shippedQuantity(ctx, r.partner_id, r.item_key);
  const transitDays = item.dateBasis === 'despatch' ? 0 : Math.ceil(transitHours / 24);
  // Due is what has to leave today to arrive in time.
  const p = cumulativePosition({ cumReceived: received, demands }, shipped, addDays(today, transitDays));
  const before = r.previous_id === null ? undefined : ctx.db.get<ItemRow>('SELECT * FROM call_off_items WHERE id = ?', r.previous_id);
  const c = before && compareSchedules(single(before.call_off_date ? { date: before.call_off_date } : {}, JSON.parse(before.data) as ScheduleItem), single(r.call_off_date ? { date: r.call_off_date } : {}, item))[0];
  const minus = c?.counterReset ? item.cumAtReset ?? c.old?.cumReceived ?? 0 : 0;
  const followed = minus > 0 && ctx.db.get("SELECT 1 FROM ledger WHERE partner_id = ? AND item_key = ? AND kind = 'reset' AND at >= ?", r.partner_id, r.item_key, r.created_at) !== undefined;
  const nextDate = p.next?.demand.from && addDays(p.next.demand.from, -transitDays);
  return {
    itemId: r.id, partnerId: r.partner_id, partnerName: r.partner_name, key: r.item_key, plant: r.plant, unloadingPoint: r.unloading_point, customerPart: r.customer_part, unit: item.unit, source: r.source,
    cumReceived: received, inTransit: p.inTransit, dueNow: p.dueNow, openTotal: p.openTotal, hasShortTerm: shortItem !== undefined, hasMaster: part !== undefined, canPack: Boolean(part?.boxId && part.perBox), transitDays,
    rows: p.rows.map((x) => ({ ...x, zone: demandZone(x.demand, item, today, partner), ...(x.demand.from ? { shipBy: addDays(x.demand.from, -transitDays) } : {}) })),
    ...(item.supplierPart ?? part?.supplierPart ? { supplierPart: part?.supplierPart ?? item.supplierPart! } : {}), ...(item.description ?? part?.description ? { description: part?.description ?? item.description! } : {}),
    ...(r.call_off_no ? { callOffNo: r.call_off_no } : {}), ...(r.call_off_date ? { callOffDate: r.call_off_date } : {}), ...(r.message_id ? { messageId: r.message_id } : {}), ...(shipped === undefined ? {} : { shipped }),
    ...(p.next ? { nextQuantity: p.next.open } : {}), ...(nextDate ? { nextDate } : {}), ...(c ? { delta: c.delta, status: c.status } : {}), ...(minus > 0 && !followed && shipped !== undefined && shipped > received ? { resetBy: minus } : {}),
  };
}

export function openPositions(ctx: Ctx, filter: { partnerId?: number; itemId?: number } = {}): OpenPosition[] {
  const today = localNow(ctx).date;
  const where = [filter.partnerId ? 'i.partner_id = ?' : '', filter.itemId ? 'i.id = ?' : ''].filter(Boolean); const params = [filter.partnerId, filter.itemId].filter((x) => x !== undefined);
  const rows = ctx.db.all<JoinedRow>(`${joined} WHERE i.current = 1 AND i.scope <> 'sequence' ${where.map((w) => `AND ${w}`).join(' ')} ORDER BY lower(p.name), i.plant, i.customer_part, i.unloading_point`, ...params);
  const long = new Set(rows.filter((r) => r.scope === 'long-term').map((r) => `${r.partner_id}|${r.item_key}`));
  const partners = new Map(rowsOf(ctx, 'partners').map((p) => [p.id, p.data]));
  const transit = new Map(rowsOf(ctx, 'plants').map((p) => [`${p.data.partnerId}|${p.data.code}`, p.data.transitHours ?? 0]));
  const parts = new Map(rowsOf(ctx, 'parts').map((p) => [`${p.data.partnerId}|${p.data.plant ?? ''}|${p.data.customerPart}`, p.data]));
  return rows.filter((r) => r.scope === 'long-term' || !long.has(`${r.partner_id}|${r.item_key}`)).map((r) => {
    const short = r.scope === 'short-term' ? undefined : ctx.db.get<ItemRow>("SELECT * FROM call_off_items WHERE partner_id = ? AND scope = 'short-term' AND item_key = ? AND current = 1 ORDER BY id DESC LIMIT 1", r.partner_id, r.item_key);
    const part = parts.get(`${r.partner_id}|${r.plant}|${r.customer_part}`) ?? parts.get(`${r.partner_id}||${r.customer_part}`);
    return position(ctx, r, short, today, partners.get(r.partner_id) ?? {}, part, transit.get(`${r.partner_id}|${r.plant}`) ?? 0);
  });
}

export interface CallOffDetail {
  position: OpenPosition; item: ScheduleItem; comparison?: ItemComparison; ledger: LedgerRow[]; part?: Part & { id: number }; /** What the customer or the warehouse has of the part. */ stock: ReportedStock[];
  history: { itemId: number; messageId?: number; callOffNo?: string; callOffDate?: string; source: string; current: boolean; item: ScheduleItem }[];
}
export function callOffDetail(ctx: Ctx, itemId: number): CallOffDetail {
  const r = ctx.db.get<JoinedRow>(`${joined} WHERE i.id = ?`, itemId);
  if (!r) throw new UserError('not-found', {}, 404);
  const partner = needRow(ctx, 'partners', r.partner_id).data; const part = findPart(ctx, r.partner_id, r.customer_part, r.plant);
  const short = r.scope === 'short-term' ? undefined : ctx.db.get<ItemRow>("SELECT * FROM call_off_items WHERE partner_id = ? AND scope = 'short-term' AND item_key = ? AND current = 1 ORDER BY id DESC LIMIT 1", r.partner_id, r.item_key);
  const item = JSON.parse(r.data) as ScheduleItem;
  const before = r.previous_id === null ? undefined : ctx.db.get<ItemRow>('SELECT * FROM call_off_items WHERE id = ?', r.previous_id);
  const comparison = before && compareSchedules(single(before.call_off_date ? { date: before.call_off_date } : {}, JSON.parse(before.data) as ScheduleItem), single(r.call_off_date ? { date: r.call_off_date } : {}, item))[0];
  const history = ctx.db.all<JoinedRow>(`${joined} WHERE i.partner_id = ? AND i.item_key = ? AND i.scope = ? ORDER BY i.id DESC LIMIT 12`, r.partner_id, r.item_key, r.scope).map((h) => ({
    itemId: h.id, source: h.source, current: h.current === 1, item: JSON.parse(h.data) as ScheduleItem,
    ...(h.message_id ? { messageId: h.message_id } : {}), ...(h.call_off_no ? { callOffNo: h.call_off_no } : {}), ...(h.call_off_date ? { callOffDate: h.call_off_date } : {}),
  }));
  return { position: position(ctx, r, short, localNow(ctx).date, partner, part?.data, findPlant(ctx, r.partner_id, r.plant)?.data.transitHours ?? 0), item, ledger: ledgerOf(ctx, r.partner_id, r.item_key), history, stock: stockOf(ctx, r.partner_id, r.customer_part), ...(comparison ? { comparison } : {}), ...(part ? { part: { ...part.data, id: part.id } } : {}) };
}
/** Takes a part off the list, for example after its last call-off. */
export function retireItem(ctx: Ctx, actor: Actor, itemId: number): void {
  const r = ctx.db.get<ItemRow>('SELECT * FROM call_off_items WHERE id = ?', itemId);
  if (!r) throw new UserError('not-found', {}, 404);
  ctx.db.run('UPDATE call_off_items SET current = 0 WHERE partner_id = ? AND item_key = ?', r.partner_id, r.item_key);
  audit(ctx, actor, 'retire', 'call-off', itemId, r.item_key);
  ctx.bus.emit('live', { type: 'call-off', partnerId: r.partner_id });
}

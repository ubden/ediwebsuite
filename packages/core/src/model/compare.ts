/** Compares two call-offs and works out what is still open. */
import { addDays, round3 } from '../common.ts';
import type { Demand, DemandSchedule, ScheduleItem } from './types.ts';

/** A call-off line is identified by plant, unloading point and part. */
export const itemKey = (i: Pick<ScheduleItem, 'plant' | 'unloadingPoint' | 'customerPart'>): string => [i.plant ?? '', i.unloadingPoint ?? '', i.customerPart].join('|');

export interface CompareRow {
  /** Both absent = overdue or due at once. */
  from?: string;
  to?: string;
  old: number;
  new: number;
  delta: number;
  /** After the last date of the old call-off, so it is news but not a change. */
  beyond?: boolean;
}
export interface ItemComparison {
  key: string;
  status: 'new' | 'removed' | 'changed' | 'same';
  old?: ScheduleItem;
  new?: ScheduleItem;
  /** Quantity the customer booked between the two call-offs. The old demands are reduced by it first. */
  receivedBetween: number;
  /** The customer set the cumulative quantity back. */
  counterReset: boolean;
  rows: CompareRow[];
  /** Sum of the changes inside the common horizon. */
  delta: number;
}

interface Slice { from?: string; to?: string; quantity: number }

const order = (d: Demand): string => (d.type === 'backlog' ? '0' : d.type === 'immediate' ? '1' : d.from ? `2${d.from}${d.time ?? ''}` : '9');
export const sortDemands = (d: readonly Demand[]): Demand[] => [...d].sort((a, b) => order(a).localeCompare(order(b)));

function consume(demands: Demand[], quantity: number): Slice[] {
  let left = quantity;
  return sortDemands(demands).map((d) => {
    const used = Math.min(left, d.quantity);
    left -= used;
    return { quantity: round3(d.quantity - used), ...(d.from ? { from: d.from } : {}), ...(d.to ? { to: d.to } : {}) };
  });
}

function compareItem(oldItem: ScheduleItem | undefined, newItem: ScheduleItem | undefined, asOf: string): Omit<ItemComparison, 'key'> {
  const a = oldItem?.cumReceived; const b = newItem?.cumReceived;
  let receivedBetween = 0; let counterReset = false;
  if (a !== undefined && b !== undefined) {
    if (b >= a) receivedBetween = b - a;
    else { counterReset = true; receivedBetween = newItem?.cumAtReset !== undefined && newItem.cumAtReset >= a ? newItem.cumAtReset - a + b : 0; }
  }
  const before = oldItem ? consume(oldItem.demands, receivedBetween) : [];
  const after: Slice[] = newItem ? newItem.demands.map((d) => ({ quantity: d.quantity, ...(d.from ? { from: d.from } : {}), ...(d.to ? { to: d.to } : {}) })) : [];
  const head = (s: Slice): boolean => !s.to || s.to < asOf;
  const sum = (list: Slice[]): number => round3(list.reduce((n, s) => n + s.quantity, 0));
  const rows: CompareRow[] = [];
  const row = (o: number, n: number, extra: Partial<CompareRow>): void => { if (o !== 0 || n !== 0) rows.push({ old: o, new: n, delta: round3(n - o), ...extra }); };
  row(sum(before.filter(head)), sum(after.filter(head)), {});
  const x = before.filter((s) => !head(s)); const y = after.filter((s) => !head(s));
  const all = [...x, ...y];
  const lastOld = x.reduce((m, s) => (s.to! > m ? s.to! : m), '');
  // A date splits the horizon only where no period of either call-off runs across it. Weeks and days stay comparable that way.
  const cuts = [...new Set(all.map((s) => s.to!))].sort().filter((d) => !all.some((s) => s.from! <= d && d < s.to!));
  let start = '';
  for (const cut of cuts) {
    const inside = (s: Slice): boolean => s.to! > start && s.to! <= cut;
    const from = all.filter(inside).reduce((m, s) => (s.from! < m ? s.from! : m), cut);
    row(sum(x.filter(inside)), sum(y.filter(inside)), { from, to: cut, ...(oldItem && lastOld !== '' && from > lastOld ? { beyond: true } : {}) });
    start = cut;
  }
  const changes = rows.filter((r) => !r.beyond && r.delta !== 0);
  return {
    status: !oldItem ? 'new' : !newItem ? 'removed' : changes.length > 0 ? 'changed' : 'same', receivedBetween: round3(receivedBetween), counterReset, rows,
    delta: round3(changes.reduce((n, r) => n + r.delta, 0)), ...(oldItem ? { old: oldItem } : {}), ...(newItem ? { new: newItem } : {}),
  };
}

export function compareSchedules(previous: DemandSchedule | undefined, next: DemandSchedule): ItemComparison[] {
  const asOf = next.date ?? '';
  const old = new Map((previous?.items ?? []).map((i) => [itemKey(i), i]));
  const out: ItemComparison[] = next.items.map((i) => {
    const key = itemKey(i);
    const before = old.get(key);
    old.delete(key);
    return { key, ...compareItem(before, i, asOf) };
  });
  // Only a full call-off voids the parts it does not mention.
  if (next.replaces === 'all') for (const [key, i] of old) out.push({ key, ...compareItem(i, undefined, asOf) });
  return out;
}

/** Short-term call-off on top of the long-term one: it rules inside its horizon, the long-term one after it. */
export function overlayDemands(long: readonly Demand[], short: readonly Demand[], horizonEnd?: string): Demand[] {
  if (short.length === 0) return [...long];
  const end = [horizonEnd ?? '', ...short.map((d) => d.to ?? '')].sort().at(-1)!;
  const later = long.flatMap((d): Demand[] => {
    if (!d.from || !d.to) return [];
    if (d.from > end) return [d];
    if (d.to <= end) return [];
    // A week that is only partly covered keeps what the short-term call-off did not take from it.
    const taken = short.filter((s) => s.from && s.from >= d.from! && s.from <= d.to!).reduce((n, s) => n + s.quantity, 0);
    const quantity = Math.max(0, d.quantity - taken);
    return quantity > 0 ? [{ ...d, from: addDays(end, 1), quantity }] : [];
  });
  return sortDemands([...short, ...later]);
}

export interface PositionRow { demand: Demand; /** Cumulative quantity needed after this demand. */ required: number; /** Not yet shipped part of this demand. */ open: number }
export interface Position { inTransit: number; rows: PositionRow[]; /** Open quantity that is due up to the given day. */ dueNow: number; next?: PositionRow; openTotal: number }

/** Own shipped cumulative against the received cumulative of the customer. */
export function cumulativePosition(item: Pick<ScheduleItem, 'cumReceived' | 'demands'>, shipped: number | undefined, today: string): Position {
  const received = item.cumReceived ?? 0;
  const sent = Math.max(shipped ?? received, received);
  let required = received;
  const rows = sortDemands(item.demands).map((demand): PositionRow => {
    const before = Math.max(required, sent);
    required = round3(required + demand.quantity);
    return { demand, required, open: round3(Math.max(0, required - before)) };
  });
  const due = (r: PositionRow): boolean => !r.demand.from || r.demand.from <= today;
  const next = rows.find((r) => r.open > 0);
  return {
    inTransit: round3((shipped ?? received) - received), rows, dueNow: round3(rows.filter((r) => due(r) && r.demand.type !== 'rest').reduce((n, r) => n + r.open, 0)),
    openTotal: round3(rows.reduce((n, r) => n + r.open, 0)), ...(next ? { next } : {}),
  };
}

export type Zone = 'overdue' | 'firm' | 'material' | 'planning';
/** Commitment zone of a demand: message first, then the release dates in the message, then the agreed number of days. */
export function demandZone(d: Demand, item: Pick<ScheduleItem, 'releases'>, base: string, agreed: { firmDays?: number; materialDays?: number } = {}): Zone {
  if (d.type === 'backlog' || d.type === 'immediate') return 'overdue';
  if (d.type === 'rest' || !d.from) return 'planning';
  if (d.from < base) return 'overdue';
  if (d.type === 'firm') return 'firm';
  if (d.type === 'production') return 'firm';
  if (d.type === 'material') return 'material';
  if (d.type === 'planning') return 'planning';
  const until = (kind: 'production' | 'material', days: number | undefined): string | undefined => item.releases.find((r) => r.kind === kind)?.to ?? (days ? addDays(base, days) : undefined);
  const firm = until('production', agreed.firmDays); const material = until('material', agreed.materialDays);
  if (firm && d.from <= firm) return 'firm';
  if (material && d.from <= material) return 'material';
  return 'planning';
}

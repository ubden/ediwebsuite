/** Call-offs in X12: 830 (planning schedule) and 862 (shipping schedule) to DemandSchedule. */
import { addDays, monthRange, round3 } from '../common.ts';
import type { Issue } from '../common.ts';
import { ediNumber, groups, isGroup, seg, segs, val } from '../edifact/index.ts';
import type { Group, Segment } from '../edifact/index.ts';
import { x12Codes } from '../x12/codes.ts';
import type { X12Message } from '../x12/engine.ts';
import { x12Time } from '../x12/syntax.ts';
import { unitFromX12 } from '../x12/units.ts';
import { pick } from './edi-helpers.ts';
import type { Demand, DemandSchedule, DemandType, ScheduleItem } from './types.ts';
import { customerPartOf, dateAt, descriptionOf, numberAt, partyFromN1, partyGroup, products, refOf, sides, supplierPartOf, trimmed } from './x12-helpers.ts';

/** Quantities of these kinds are goods to deliver. Capacities, averages and reserves are not, they go to the texts of the item. */
const demandType: Record<string, DemandType> = { A: 'immediate', C: 'firm', H: 'firm', Q: 'firm', D: 'planning', B: 'agreement', P: 'agreement', L: 'agreement', X: 'agreement', Z: 'agreement' };

interface Line { fst: Segment; sdq: Segment[]; jit: Segment[]; dtm: Segment[] }
interface Slot { line: Line; kind: string; from: string; to: string; period: Demand['period']; quantity: number }

export function scheduleFromX12(m: X12Message, issues?: Issue[]): DemandSchedule | undefined {
  const { set, root } = m;
  if (set.type !== '830' && set.type !== '862') return undefined;
  const long = set.type === '830'; const head = seg(root, long ? 'BFR' : 'BSS');
  const at = long ? { release: 3, basis: 4, quantities: 5, from: 6, to: 7, date: 8, contract: 10, order: 11 } : { release: 7, basis: 4, quantities: 11, from: 5, to: 6, date: 3, contract: 9, order: 10 };
  const purpose = trimmed(head, 1); const line = set.segments[0]!.no;
  if (purpose === '01' || purpose === '03') { issues?.push({ severity: 'warning', code: 'doc.cancellation', line, params: { ref: trimmed(head, 2) || trimmed(head, at.release) } }); return undefined; }
  const release = trimmed(head, at.release) || trimmed(head, 2);
  const schedule: DemandSchedule = {
    kind: 'schedule', source: `X12 ${set.type} ${set.version}`, scope: long ? 'long-term' : 'short-term', replaces: long && !['02', '04'].includes(purpose) && trimmed(head, at.quantities) !== 'D' ? 'all' : 'period', ...sides(m, [root], true),
    ...pick({ documentNo: trimmed(head, 2) || release, transmissionNo: release, date: dateAt(head, at.date) ?? m.group.date ?? m.interchange.date, horizonFrom: dateAt(head, at.from), horizonTo: dateAt(head, at.to) }), items: [],
  };
  const context = {
    schedule, root, cumulative: trimmed(head, at.quantities) === 'C', netKinds: /FORD/i.test(set.version) ? ['C', 'S'] : [], despatch: ['SH', 'AS', 'PS'].includes(trimmed(head, at.basis)), order: trimmed(head, at.order) || refOf(root, 'PO') || trimmed(head, at.contract), release,
  };
  let blind = 0;
  for (const g of groups(root, 'LIN')) {
    // A line that cannot be read would be a silent hole in the call-off. The codes name the element for the 997.
    const part = customerPartOf(products(seg(g, 'LIN'), 2));
    for (const { fst, sdq, dtm } of linesOf(g)) {
      const at = sdq.length === 0 && numberAt(fst, 1) === undefined ? 1 : dateAt(fst, 4) === undefined && !dtm.some((d) => dateAt(d, 2)) ? 4 : 0; const value = trimmed(fst, at);
      if (at > 0) issues?.push({ severity: 'error', code: 'doc.demand-lost', line: fst.no, params: { part: part.trim(), segment: 'FST', at, field: at === 1 ? '380' : '373', ak4: value === '' ? '1' : at === 1 ? '6' : '8', value } });
    } const r = readItem(g, context); schedule.items.push(...r.items); if (r.blind) blind++; }
  if (blind > 0) issues?.push({ severity: 'warning', code: 'doc.no-cumulative', line, params: { count: blind } });
  return schedule;
}

const linesOf = (g: Group): Line[] => g.children.flatMap((x): Line[] => {
  if (!isGroup(x)) return [];
  if (x.tag === 'FST') return [{ fst: seg(x, 'FST')!, sdq: segs(x, 'SDQ'), jit: groups(x, 'JIT').map((j) => seg(j, 'JIT')!), dtm: segs(x, 'DTM') }];
  return x.tag === 'SDP' ? segs(x, 'FST').map((fst) => ({ fst, sdq: [], jit: [], dtm: [] })) : [];
});

function readItem(g: Group, c: { schedule: DemandSchedule; root: Group; cumulative: boolean; netKinds: string[]; despatch: boolean; order: string | undefined; release: string }): { items: ScheduleItem[]; blind: boolean } {
  const lin = seg(g, 'LIN'); const ids = products(lin, 2); const shipTo = partyGroup([g, c.root], 'ST', 'CN', 'MA'); const po4 = segs(g, 'PO4')[0];
  const ref = (q: string): string | undefined => refOf(g, q) ?? refOf(shipTo, q) ?? refOf(c.root, q);
  const texts = [...segs(g, 'NTE').map((s) => trimmed(s, 2)), ...segs(g, 'PRS').map((s) => trimmed(s, 2) || (x12Codes['682']?.[trimmed(s, 1)]?.en ?? '')), ids.EC ? `EC ${ids.EC.trim()}` : ''].filter(Boolean);
  const item: ScheduleItem = {
    customerPart: customerPartOf(ids), unit: unitFromX12(trimmed(seg(g, 'UIT') ?? seg(g, 'UNT'), 1)), receipts: [], releases: [], packaging: [], texts, demands: [], dateBasis: c.despatch ? 'despatch' : 'delivery',
    ...pick({
      plant: partyFromN1(shipTo).id, unloadingPoint: ref('DK'), pointOfUse: ref('LF'), storageLocation: ref('RL'), supplierPart: supplierPartOf(ids), description: descriptionOf(g), orderNo: ids.PO?.trim() || refOf(g, 'PO') || c.order, orderItem: ids.PL?.trim(),
      callOffNo: ids.RN?.trim() || refOf(g, 'RE') || c.release, callOffDate: c.schedule.date,
    }),
  };
  const pack = pick({ customer: trimmed(po4, 4), capacity: numberAt(po4, 1) });
  if (Object.keys(pack).length > 0) item.packaging.push(pack);

  // What the customer has booked: SHP 01 is one receipt, SHP 02 the counter. A counter of receipts is worth more than one of shipments.
  let rank = 0;
  for (const s of groups(g, 'SHP')) {
    const shp = seg(s, 'SHP'); const quantity = numberAt(shp, 2); const kind = trimmed(shp, 1); const when = trimmed(shp, 3); const day = dateAt(shp, 4); const end = dateAt(shp, 6);
    if (quantity === undefined) continue;
    if (kind === '02') {
      const mine = when === '050' || when === '051' ? 2 : 1;
      if (mine > rank) { rank = mine; item.cumReceived = quantity; const start = when === '051' || end ? day : undefined; if (start) item.cumResetDate = start; }
    } else if (['01', '87', '39', '12'].includes(kind)) item.receipts.push({ quantity, ...pick({ date: day, deliveryNoteNo: refOf(s, 'PK', 'SI', 'MA', 'BM') }) });
  }
  const until: Partial<Record<'FI' | 'MT', string>> = {}; let prior: number | undefined;
  for (const a of segs(g, 'ATH')) {
    const what = trimmed(a, 1); const to = dateAt(a, 2); const cumulative = numberAt(a, 3); const from = dateAt(a, 5);
    if (what === 'PQ') prior = cumulative;
    if (what !== 'FI' && what !== 'MT') continue;
    if (to) until[what] = to;
    item.releases.push({ kind: what === 'FI' ? 'production' : 'material', ...pick({ from, to, cumulative }) });
    if (from) item.cumResetDate ??= from;
  }

  const lines = linesOf(g);
  // SDQ spreads one quantity over several plants. Each of them becomes an item of its own.
  const places = [...new Set(lines.flatMap((x) => x.sdq.flatMap(destinations).map(([id]) => id)))];
  if (places.length === 0) return { items: [withDemands(item, lines, undefined)], blind: c.cumulative && lines.length > 0 && item.cumReceived === undefined && prior === undefined };
  return { items: places.map((plant) => withDemands({ ...structuredClone(item), plant }, lines, plant)), blind: false };

  function withDemands(target: ScheduleItem, list: Line[], place: string | undefined): ScheduleItem {
    const slots: Slot[] = [];
    for (const x of list) {
      const start = dateAt(x.fst, 4) ?? x.dtm.map((d) => dateAt(d, 2)).find(Boolean); const kind = trimmed(x.fst, 2);
      const quantity = place === undefined ? numberAt(x.fst, 1) : x.sdq.flatMap(destinations).filter(([id]) => id === place).reduce((n, [, q]) => n + q, 0);
      if (start === undefined || quantity === undefined) continue;
      const span = periodOf(trimmed(x.fst, 3), start, dateAt(x.fst, 5));
      if (demandType[kind] === undefined && kind !== '') { target.texts.push(`FST ${kind} ${quantity} (${span.from}${span.to === span.from ? '' : ` - ${span.to}`})`); continue; }
      slots.push({ line: x, kind, quantity, ...span });
    }
    slots.sort((a, b) => a.to.localeCompare(b.to) || a.from.localeCompare(b.from));
    // Counters are per part, so they do not help once the quantity is spread over plants.
    const cumulative = c.cumulative && place === undefined;
    const received = target.cumReceived ?? prior ?? 0; let reached = received; let before = '';
    const overdue = place === undefined && prior !== undefined && target.cumReceived !== undefined ? round3(prior - target.cumReceived) : 0;
    if (overdue > 0 && !slots.some((s) => c.schedule.date !== undefined && s.to < c.schedule.date)) { target.demands.push({ type: 'backlog', period: 'none', quantity: overdue }); reached = prior!; }
    for (const s of slots) {
      let { quantity, from, period } = s;
      if (cumulative && !c.netKinds.includes(s.kind)) { quantity = Math.max(0, round3(s.quantity - reached)); reached = Math.max(reached, s.quantity); } else if (cumulative) reached = round3(reached + quantity);
      // Cumulative periods may all start on the first day of the counter.
      if (trimmed(s.line.fst, 3) === 'F' && before !== '' && from <= before && s.to > before) { from = addDays(before, 1); period = periodName(from, s.to); }
      if (s.to > before) before = s.to;
      let type = demandType[s.kind] ?? 'agreement';
      if (type === 'planning' && until.FI && from <= until.FI) type = 'production';
      else if (type === 'planning' && until.MT && from <= until.MT) type = 'material';
      const base: Demand = { type, quantity, from, to: s.to, period, ...pick({ time: x12Time(trimmed(s.line.fst, 7)) ?? s.line.dtm.map((d) => x12Time(trimmed(d, 3))).find(Boolean), ref: trimmed(s.line.fst, 9) }) };
      const hours = s.line.jit.map((j) => ({ quantity: numberAt(j, 1) ?? 0, time: x12Time(trimmed(j, 2)) }));
      if (!cumulative && place === undefined && hours.length > 0 && round3(hours.reduce((n, h) => n + h.quantity, 0)) === quantity) for (const h of hours) target.demands.push({ ...base, quantity: h.quantity, ...pick({ time: h.time }) });
      else target.demands.push(base);
    }
    const last = slots.at(-1)?.to ?? c.schedule.horizonTo;
    if (last) target.horizonEnd = c.schedule.horizonTo && c.schedule.horizonTo > last ? c.schedule.horizonTo : last;
    return target;
  }
}

/** SDQ holds pairs of plant and quantity from the third position on. */
const destinations = (s: Segment): [string, number][] => Array.from({ length: 10 }, (_, i): [string, number] => [trimmed(s, 3 + i * 2), ediNumber(val(s, 4 + i * 2)) ?? 0]).filter(([id]) => id !== '');

const periodName = (from: string, to: string): Demand['period'] => {
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  return days === 1 ? 'day' : days === 7 ? 'week' : days >= 28 && days <= 31 && from.endsWith('-01') ? 'month' : 'range';
};
function periodOf(code: string, from: string, end: string | undefined): { from: string; to: string; period: Demand['period'] } {
  const months = { M: 1, Q: 3, S: 6, A: 12 }[code]; let to = from;
  if (code === 'W' || code === 'X') to = addDays(from, 6);
  else if (code === 'T') to = addDays(from, 27);
  else if (months !== undefined) {
    const index = Number(from.slice(0, 4)) * 12 + Number(from.slice(5, 7)) - 1 + months - 1;
    // From the first of a month it is calendar months, otherwise up to the day before the next start.
    to = from.endsWith('-01') ? monthRange(Math.floor(index / 12), (index % 12) + 1)!.to : addDays(from, Math.round(months * 30.4375) - 1);
  }
  if (end !== undefined && end >= from && code !== 'D' && code !== 'C') to = end;
  return { from, to, period: periodName(from, to) };
}

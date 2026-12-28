/** Orders for a single delivery: the order (ORDERS), its change (ORDCHG) and the answer to it (ORDRSP). */
import type { Issue } from '../common.ts';
import { ediNumber, groups, isGroup, seg, segs, val } from '../edifact/index.ts';
import type { EdifactResult, Group, Segment } from '../edifact/index.ts';
import { dateOf, description, freeTexts, partNumbers, partyOf, pick, placeOf, referenceList, reportHead } from './edi-helpers.ts';
import type { Order, OrderDelivery, OrderLine } from './types.ts';

const steps: Record<string, Order['step']> = { ORDERS: 'order', ORDCHG: 'change', ORDRSP: 'answer' };
const WANTED = ['2', '35', '69', '67', '17', '63', '64', '10', '11']; const bare = (code: string): string => code.replace(/^0+(?=.)/, '');

export function orderFromEdifact(m: EdifactResult['messages'][number], issues?: Issue[]): Order | undefined {
  const { message, root } = m; const step = steps[message.type];
  if (!step) return undefined;
  const number = (s: Segment | undefined, at: number, part: string): number | undefined => {
    const raw = val(s, 1, at); const v = ediNumber(raw);
    if (raw !== '' && v === undefined) issues?.push({ severity: 'error', code: 'doc.order-lost', line: s!.no, params: { part: part.trim(), value: raw, dec: '37' } });
    return v;
  };
  const bgm = seg(root, 'BGM'); const refs = referenceList(root); const dates = segs(root, 'DTM'); const head = reportHead(m, ['BY', 'OB', 'IV'], ['SE', 'SU'], step === 'answer'); const uns = root.children.findIndex((c) => !isGroup(c) && c.tag === 'UNS');
  const lines = groups(root, 'LIN').map((g): OrderLine => {
    const lin = seg(g, 'LIN'); const parts = partNumbers(lin, segs(g, 'PIA')); const customerPart = parts.customer ?? parts.supplier ?? ''; const own = referenceList(g);
    const qty = (...codes: string[]): Segment | undefined => codes.map((c) => segs(g, 'QTY', c)[0]).find((x) => x !== undefined);
    const main = qty('21', '1', '47') ?? (step === 'answer' ? undefined : seg(g, 'QTY')); const answer = step === 'answer' ? qty('113', '194', '12') : undefined;
    const pri = groups(g, 'PRI').map((x) => seg(x, 'PRI')).find((x) => x !== undefined); const money = segs(g, 'MOA').find((x) => ['203', '38', '66'].includes(val(x, 1, 1)));
    const one = (q: Segment | undefined, when: Segment[], place?: string): OrderDelivery => pick({ quantity: number(q, 2, customerPart), date: dateOf(when, ...WANTED)?.from, place });
    const planned: OrderDelivery[] = [
      ...groups(g, 'SCC').flatMap((s) => groups(s, 'QTY')).map((x) => one(seg(x, 'QTY'), segs(x, 'DTM'))),
      ...groups(g, 'LOC').filter((x) => seg(x, 'QTY')).map((x) => one(seg(x, 'QTY'), segs(x, 'DTM'), placeOf(seg(x, 'LOC')))),
    ];
    const quantity = number(main, 2, customerPart); const date = dateOf(segs(g, 'DTM'), ...WANTED)?.from ?? dateOf(dates, ...WANTED.slice(0, -2))?.from; const action = bare(val(lin, 2)); const shipTo = groups(g, 'NAD').find((x) => ['ST', 'DP', 'CN', 'UC'].includes(val(seg(x, 'NAD'), 1))) as Group | undefined;
    return {
      no: val(lin, 1), ...pick({ action }), customerPart, ...pick({ supplierPart: parts.supplier, description: description(g), quantity, confirmed: number(answer, 2, customerPart) }), unit: val(main ?? answer, 1, 3) || val(pri, 1, 6) || 'PCE',
      deliveries: planned.length > 0 ? planned : date ? [pick({ quantity, date })] : [], ...pick({ price: number(pri, 2, customerPart), priceBasis: ediNumber(val(pri, 1, 5)), amount: number(money, 2, customerPart), shipTo: shipTo && (val(seg(shipTo, 'NAD'), 2, 1) || val(seg(shipTo, 'NAD'), 4, 1)) }), refs: own, notes: freeTexts(g),
    };
  });
  const orderNo = refs.find((r) => r.type === 'ON')?.no ?? (step === 'answer' ? refs.find((r) => r.type === 'CR')?.no : undefined) ?? head.no; const code = bare(val(bgm, 3));
  if (step === 'change') issues?.push({ severity: 'warning', code: code === '1' ? 'doc.order-cancelled' : 'doc.order-change', line: bgm?.no ?? 1, params: { ref: orderNo, count: lines.length } });
  const total = root.children.slice(Math.max(uns, 0)).find((c): c is Segment => !isGroup(c) && c.tag === 'MOA' && ['86', '39', '79', '128'].includes(val(c, 1, 1)));
  return {
    kind: 'order', step, ...head, orderNo, ...pick({ function: code, orderDate: dateOf(dates, '4')?.from, currency: groups(root, 'CUX').map((g) => val(seg(g, 'CUX'), 1, 2)).find(Boolean), shipTo: partyOf(root, 'ST', 'DP', 'CN'), total: number(total, 2, orderNo) }), lines, notes: freeTexts(root),
  };
}

/** The same line in two messages of an order: by its number, or by the part when the sender writes no numbers. */
export const sameLine = (a: OrderLine, b: OrderLine): boolean => (a.no !== '' && b.no !== '' ? bare(a.no) === bare(b.no) : a.customerPart === b.customerPart);

/** How the order stands after these messages, oldest first. Answers of the supplier change nothing. */
export function orderState(messages: readonly Order[]): OrderLine[] {
  let lines: OrderLine[] = [];
  for (const o of messages) {
    if (o.step === 'answer') continue;
    if (o.function === '1' && o.step === 'change') { lines = []; continue; }
    if (o.step === 'order' || o.function === '5') { lines = o.lines.filter((x) => x.action !== '2'); continue; }
    for (const x of o.lines) {
      const at = lines.findIndex((y) => sameLine(x, y));
      if (x.action === '2') { if (at >= 0) lines = lines.toSpliced(at, 1); } else if (at < 0) lines = [...lines, x];
      else lines = lines.with(at, { ...lines[at]!, ...x, deliveries: x.deliveries.length > 0 ? x.deliveries : lines[at]!.deliveries });
    }
  }
  return lines;
}

export interface OrderDifference { line: OrderLine; before?: OrderLine; status: 'added' | 'deleted' | 'changed' | 'same' | 'unknown' }
const key = (x: OrderLine): string => JSON.stringify([x.quantity, x.price, x.priceBasis ?? 1, x.shipTo, x.deliveries.map((d) => [d.quantity ?? x.quantity, d.date, d.place])]);
/** What a change does to the order as it stood before. */
export function orderDifferences(before: readonly OrderLine[], change: Order): OrderDifference[] {
  const seen = change.lines.map((line): OrderDifference => {
    const old = before.find((x) => sameLine(x, line)); const merged = old && { ...old, ...line, deliveries: line.deliveries.length > 0 ? line.deliveries : old.deliveries };
    const status = line.action === '2' || change.function === '1' ? 'deleted' : old ? (key(old) === key(merged!) ? 'same' : 'changed') : before.length > 0 || line.action === '1' ? 'added' : 'unknown';
    return { line: merged ?? line, ...(old ? { before: old } : {}), status };
  });
  // A replacement or a cancellation without lines means every line it does not name.
  const gone = change.function === '5' || change.function === '1' ? before.filter((x) => !change.lines.some((y) => sameLine(x, y))) : [];
  return [...seen, ...gone.map((x): OrderDifference => ({ line: x, before: x, status: 'deleted' }))];
}

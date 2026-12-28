/** Stock reports (INVRPT): what a warehouse or the customer has of our parts, and what came in or went out. */
import type { Issue } from '../common.ts';
import { ediNumber, groups, seg, segs, statusMeaning, statusRule, val } from '../edifact/index.ts';
import type { EdifactResult, Group, StatusRule } from '../edifact/index.ts';
import { dateOf, description, freeTexts, partNumbers, partyOf, pick, placeOf, referenceList, reportHead } from './edi-helpers.ts';
import type { StockItem, StockReport, StockRow } from './types.ts';

const PREVIOUS = '18'; const MOVEMENT = '156';

/** One group of a stock line. Up to D.96A it starts with the quantity, later with INV and may hold several quantities. */
function readRow(g: Group, part: string, unit: string | undefined, rule: StatusRule, issues: Issue[] | undefined): { row?: StockRow; previous?: { quantity: number; date?: string } } {
  const inv = seg(g, 'INV'); const dates = segs(g, 'DTM');
  const read = segs(g, 'QTY').flatMap((q) => {
    const quantity = ediNumber(val(q, 1, 2));
    if (quantity === undefined) issues?.push({ severity: 'error', code: 'doc.stock-lost', line: q.no, params: { part: part.trim(), value: val(q, 1, 2), dec: '37' } });
    return quantity === undefined ? [] : [{ what: val(q, 1, 1), quantity, unit: val(q, 1, 3) || unit || 'PCE' }];
  });
  const before = read.find((q) => q.what === PREVIOUS); const main = read.find((q) => q.what !== PREVIOUS); const previousDate = dateOf(dates, '127')?.from;
  const previous = before && { quantity: before.quantity, ...pick({ date: previousDate }) };
  if (!main) return previous ? { previous } : {};
  const direction = ({ 1: 'out', 2: 'in' } as const)[val(inv, 1)]; const at = dateOf(dates, '179', '334', '50', '137', '7', '171', '366');
  const states = segs(g, 'STS').map((s) => val(s, 2, 4) || statusMeaning('9011', s.elements[1] ?? [], rule)?.en || val(s, 2, 1)).filter(Boolean);
  return {
    row: {
      kind: direction || main.what === MOVEMENT ? 'movement' : 'balance', ...main, ...pick({ previous: before?.quantity, previousDate: before && previousDate, direction, stockType: val(inv, 2), reason: val(inv, 3) }),
      ...pick({ date: at?.from, time: at?.time, place: placeOf(seg(g, 'LOC')) }), refs: referenceList(g), notes: [...states, ...freeTexts(g)],
    },
  };
}

export function stockFromEdifact(m: EdifactResult['messages'][number], issues?: Issue[]): StockReport | undefined {
  const { message, root } = m;
  if (message.type !== 'INVRPT') return undefined;
  const rule = statusRule(message.type, message.release); const dates = segs(root, 'DTM'); const first = groups(root, 'LIN')[0]; const inside = first && [...groups(first, 'QTY'), ...groups(first, 'INV')][0];
  const head = reportHead(m, ['BY', 'GM'], ['SE', 'SU', 'SF']);
  // D.96A may name buyer and seller with every quantity instead of in the head.
  const customer = partyOf(root, 'BY') ?? (inside && partyOf(inside, 'BY')) ?? head.customer; const supplier = partyOf(root, 'SE', 'SU') ?? (inside && partyOf(inside, 'SE', 'SU')) ?? head.supplier;
  const items = groups(root, 'LIN').map((lin): StockItem => {
    const parts = partNumbers(seg(lin, 'LIN'), segs(lin, 'PIA')); const customerPart = parts.customer ?? parts.supplier ?? ''; const refs = referenceList(lin);
    const place = placeOf(seg(lin, 'LOC')); const at = dateOf(segs(lin, 'DTM'), '179', '137', '7', '366');
    const rows: StockRow[] = [];
    for (const g of [...groups(lin, 'QTY'), ...groups(lin, 'INV')]) {
      const { row, previous } = readRow(g, customerPart, undefined, rule, issues);
      if (row) rows.push({ ...pick({ date: at?.from, time: at?.time, place }), ...row });
      // The balance before may stand in a group of its own.
      else if (previous) { const last = rows.findLast((r) => r.kind === 'balance' && r.previous === undefined); if (last) Object.assign(last, pick({ previous: previous.quantity, previousDate: previous.date })); }
    }
    return { customerPart, ...pick({ supplierPart: parts.supplier, description: description(lin), orderNo: refs.find((r) => r.type === 'ON')?.no }), rows };
  });
  // Load carriers are counted by their type, without a part number.
  const packaging = groups(root, 'CPS').flatMap((cps) => groups(cps, 'PAC')).flatMap((pac): StockItem[] => {
    const type = seg(pac, 'PAC'); const customerPart = val(type, 3, 1) || val(type, 3, 4); const rows = groups(pac, 'QTY').flatMap((g) => readRow(g, customerPart, undefined, rule, issues).row ?? []);
    return rows.length > 0 ? [{ customerPart, ...pick({ description: val(type, 3, 4) }), packaging: true, rows }] : [];
  });
  return { ...head, kind: 'stock', customer, supplier, ...pick({ previousDate: dateOf(dates, '127')?.from, warehouse: partyOf(root, 'WH', 'WD') }), items: [...items, ...packaging] };
}

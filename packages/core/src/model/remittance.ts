/** Payment advice (REMADV): which invoices a payment covers and what was deducted. */
import { round2 } from '../common.ts';
import type { Issue } from '../common.ts';
import { ediNumber, groups, isGroup, seg, segs, val } from '../edifact/index.ts';
import type { EdifactResult, Group, Segment } from '../edifact/index.ts';
import { dateOf, freeTexts, partNumbers, pick, referenceList, reportHead } from './edi-helpers.ts';
import type { Remittance, RemittanceDeduction, RemittanceDocument } from './types.ts';

export function remittanceFromEdifact(m: EdifactResult['messages'][number], issues?: Issue[]): Remittance | undefined {
  const { message, root } = m;
  if (message.type !== 'REMADV') return undefined;
  const dates = segs(root, 'DTM'); const uns = root.children.findIndex((c) => !isGroup(c) && c.tag === 'UNS'); const no = val(seg(root, 'BGM'), 2);
  const amounts = (list: readonly Segment[], ref: string): ((...codes: string[]) => number | undefined) => {
    const values = new Map<string, number>();
    for (const s of list) {
      const v = ediNumber(val(s, 1, 2));
      if (v === undefined) issues?.push({ severity: 'error', code: 'doc.amount-lost', line: s.no, params: { ref, value: val(s, 1, 2), dec: '37' } });
      else if (!values.has(val(s, 1, 1))) values.set(val(s, 1, 1), v);
    }
    return (...codes) => codes.map((c) => values.get(c)).find((v) => v !== undefined);
  };
  const deductions = (g: Group, ref: string): RemittanceDeduction[] => groups(g, 'AJT').map((a) => {
    const moa = segs(a, 'MOA'); const get = amounts(moa, ref);
    return pick({ code: val(seg(a, 'AJT'), 1), amount: get(...moa.map((s) => val(s, 1, 1))), ref: referenceList(a)[0]?.no, text: freeTexts(a).join(' ') });
  });
  const documents = groups(root, 'DOC').map((g): RemittanceDocument => {
    const doc = seg(g, 'DOC'); const own = val(doc, 2, 1); const refs = referenceList(g); const invoiceNo = refs.find((r) => r.type === 'IV')?.no; const get = amounts(segs(g, 'MOA'), invoiceNo ?? own);
    const original = get('339', '98', '39', '77', '38'); const discount = get('109', '52'); const paid = get('12', '11', '9');
    return {
      type: val(doc, 1, 1), no: own, ...pick({ invoiceNo, date: dateOf(segs(g, 'DTM'), '137', '171', '3')?.from, original, discount }), paid: paid ?? round2((original ?? 0) - (discount ?? 0)),
      deductions: [...deductions(g, invoiceNo ?? own), ...groups(g, 'DLI').flatMap((x) => { const line = val(seg(x, 'DLI'), 2) || val(seg(x, 'DLI'), 1); const part = partNumbers(undefined, segs(x, 'PIA')); return deductions(x, invoiceNo ?? own).map((d) => ({ ...d, ...pick({ line, part: part.customer ?? part.supplier }) })); })],
      refs: refs.filter((r) => r.type !== 'IV'), notes: freeTexts(g),
    };
  });
  const total = amounts(root.children.slice(Math.max(uns, 0)).filter((c): c is Segment => !isGroup(c) && c.tag === 'MOA'), no); const stated = total('12', '139', '11', '9', '128');
  const sum = (): number => round2(documents.reduce((n, d) => n + d.paid, 0));
  if (stated !== undefined && sum() !== stated) {
    // Some payers write credit notes without the minus sign. Then the total is right only with it.
    const credits = documents.filter((d) => d.type === '381' && d.paid > 0); const turned = round2(sum() - 2 * credits.reduce((n, d) => n + d.paid, 0));
    if (credits.length > 0 && turned === stated) for (const d of credits) { d.paid = -d.paid; if (d.original !== undefined) d.original = -d.original; if (d.discount !== undefined) d.discount = -d.discount; }
    else issues?.push({ severity: 'warning', code: 'doc.remittance-sum', params: { stated: String(stated), counted: String(sum()) } });
  }
  const reduced = documents.filter((d) => d.deductions.length > 0 || d.type === '383');
  if (reduced.length > 0) issues?.push({ severity: 'warning', code: 'doc.remittance-deduction', params: { list: `${reduced.slice(0, 5).map((d) => d.invoiceNo ?? d.no).join(', ')}${reduced.length > 5 ? ', …' : ''}` } });
  const fii = segs(root, 'FII', 'RH')[0] ?? segs(root, 'FII', 'BF')[0]; const refs = referenceList(root);
  return {
    kind: 'remittance', ...reportHead(m, ['BY', 'PR', 'IV'], ['SE', 'PE', 'SU']), currency: groups(root, 'CUX').map((g) => val(seg(g, 'CUX'), 1, 2)).find(Boolean) || groups(root, 'DOC').map((g) => val(seg(g, 'MOA'), 1, 3)).find(Boolean) || 'EUR',
    ...pick({ valueDate: dateOf(dates, '138', '209', '203')?.from, paymentRef: ['PQ', 'CK', 'AEK', 'TN'].map((t) => refs.find((r) => r.type === t)?.no).find(Boolean), account: val(fii, 2, 1), bank: val(fii, 3, 7) || val(fii, 3, 4), original: total('98', '39'), discount: total('138', '52') }),
    paid: stated ?? sum(), documents, notes: freeTexts(root),
  };
}

export interface PaymentState {
  /** What arrived on the account. */
  paid: number;
  discount: number;
  /** Taken off with a reason. */
  deducted: number;
  /** Neither paid nor explained. */
  rest: number;
  state: 'paid' | 'reduced' | 'partial' | 'over';
}
/** What the payments leave of an invoice. The amounts of a credit note are compared the other way round. */
export function paymentState(invoice: { type: string; gross: number }, documents: readonly RemittanceDocument[]): PaymentState {
  const sign = invoice.type === '381' ? -1 : 1; let paid = 0; let discount = 0; let deducted = 0;
  for (const d of documents) {
    const amount = d.paid * sign; paid += amount; discount += Math.abs(d.discount ?? 0);
    // A debit note against the invoice is a deduction as well.
    deducted += amount < 0 ? -amount : Math.abs(d.deductions.reduce((n, x) => n + (x.amount ?? 0), 0));
  }
  const rest = round2(Math.abs(invoice.gross) - paid - discount - deducted);
  return { paid: round2(paid), discount: round2(discount), deducted: round2(deducted), rest, state: rest < 0 ? 'over' : rest > 0 ? 'partial' : deducted > 0 ? 'reduced' : 'paid' };
}

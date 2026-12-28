/** Invoice 810 in both directions. */
import { addDays, round2 } from '../common.ts';
import { groups, isGroup, seg, segs } from '../edifact/index.ts';
import type { Group, Segment, SegmentInput } from '../edifact/index.ts';
import type { X12Message } from '../x12/engine.ts';
import { unitFromX12, unitToX12 } from '../x12/units.ts';
import type { X12SetInput } from '../x12/write.ts';
import { pick } from './edi-helpers.ts';
import { invoiceTotals, lineAmount } from './invoice.ts';
import type { Invoice, InvoiceCharge, InvoiceLine, InvoiceTax } from './types.ts';
import { customerPartOf, dateAt, descriptionOf, n1, numberAt, partyFromN1, partyGroup, products, refOf, sides, supplierPartOf, trimmed, x12Day } from './x12-helpers.ts';

const typeOf: Record<string, string> = { 380: 'DI', 381: 'CR', 383: 'DR' };
const basisCode: Record<number, string> = { 1: 'PE', 100: 'HP', 1000: 'TP', 100000: 'HT' };
const basisOf: Record<string, number> = { HP: 100, TP: 1000, HT: 100_000 };
const chargeCode: Record<string, string> = { FC: 'D240', PC: 'F155' };
const chargeOf: Record<string, string> = { D240: 'FC', G821: 'FC', F155: 'PC', R060: 'PC' };
const cents = (n: number): string => String(Math.round(n * 100));

export function invoiceTo810(i: Invoice, o: { piece?: 'PC' | 'EA' } = {}): X12SetInput {
  const orders = [...new Set(i.lines.map((l) => l.orderNo).filter(Boolean))];
  const out: SegmentInput[] = [['BIG', x12Day(i.date), i.no, undefined, orders.length === 1 ? orders[0] : undefined, undefined, undefined, typeOf[i.type] ?? 'DI']];
  for (const t of i.texts) out.push(['NTE', 'GEN', t.slice(0, 80)]);
  out.push(['CUR', 'SE', i.currency]);
  const vat = (id: string | undefined): SegmentInput[] => (id ? [['REF', 'VX', id]] : []);
  out.push(...n1('SU', i.supplier), ...vat(i.supplier.vatId), ...n1('BY', i.customer), ...vat(i.customer.vatId));
  if (i.shipTo && (i.shipTo.id || i.shipTo.name)) out.push(...n1('ST', i.shipTo));
  const due = i.dueDate ?? (i.paymentDays === undefined ? undefined : addDays(i.date, i.paymentDays));
  if (due) out.push(['ITD', '01', '3', undefined, undefined, undefined, x12Day(due), i.paymentDays]);
  // The rate is a decimal number: 0.2 is 20 percent.
  const tax = (amount: number, rate: number, base?: number): SegmentInput => ['TXI', 'VA', amount, Math.round(rate * 10_000) / 1_000_000, undefined, undefined, undefined, undefined, base];
  for (const l of i.lines) {
    const basis = basisCode[l.priceBasis]; const order = l.orderNo ? ['PO', l.orderNo, ...(l.orderItem ? ['PL', l.orderItem] : [])] : [];
    out.push(['IT1', String(l.no), l.quantity, unitToX12(l.unit, o.piece), basis ? l.unitPrice : Math.round((l.unitPrice / (l.priceBasis || 1)) * 1e6) / 1e6, basis ?? 'PE', 'BP', l.customerPart, ...(l.supplierPart ? ['VP', l.supplierPart] : []), ...order,
      ...(l.hsCode ? ['HD', l.hsCode] : []), ...(l.originCountry ? ['CH', l.originCountry] : [])]);
    out.push(tax(round2((l.amount * l.taxRate) / 100), l.taxRate));
    // There is no element for the amount of a line, so it is only named when quantity times price does not give it.
    if (lineAmount(l) !== l.amount) out.push(['PAM', undefined, undefined, undefined, '1', l.amount]);
    if (l.description) out.push(['PID', 'F', undefined, undefined, undefined, l.description.slice(0, 80)]);
    if (l.deliveryNoteNo) out.push(['REF', 'PK', l.deliveryNoteNo]);
    if (l.deliveryNoteDate) out.push(['DTM', '011', x12Day(l.deliveryNoteDate)]);
    if (l.plant && l.plant !== i.shipTo?.id) out.push(['N1', 'ST', undefined, '92', l.plant]);
  }
  out.push(['TDS', cents(i.gross)]);
  for (const t of i.taxes) out.push(tax(t.amount, t.rate, t.base));
  for (const c of i.charges) out.push(['SAC', c.deduction ? 'A' : 'C', chargeCode[c.code] ?? (c.deduction ? 'C310' : 'F050'), undefined, undefined, cents(c.amount)], tax(round2((c.amount * c.taxRate) / 100), c.taxRate));
  out.push(['CTT', i.lines.length]);
  return { type: '810', segments: out };
}

const percent = (s: Segment | undefined): number | undefined => { const p = numberAt(s, 3); return p === undefined ? undefined : Math.round((p < 1 ? p * 100 : p) * 1000) / 1000; };
const twoDecimals = (s: Segment | undefined, position: number): number | undefined => { const n = numberAt(s, position); return n === undefined ? undefined : round2(trimmed(s, position).includes('.') ? n : n / 100); };
const category = (rate: number): string => (rate > 0 ? 'S' : 'Z');

export function invoiceFromX12(m: X12Message): Invoice | undefined {
  const { set, root } = m;
  if (set.type !== '810') return undefined;
  const big = seg(root, 'BIG'); const cut = root.children.findIndex((c) => !isGroup(c) && c.tag === 'TDS');
  const tail: Group = { tag: 'TDS', path: '', children: cut < 0 ? [] : root.children.slice(cut) };
  const stated = segs(tail, 'TXI').map((s): InvoiceTax => { const rate = percent(s) ?? 0; const amount = numberAt(s, 2) ?? 0; return { rate, category: category(rate), amount, base: numberAt(s, 8) ?? (rate > 0 ? round2((amount / rate) * 100) : 0) }; });
  const general = stated.length === 1 ? stated[0]!.rate : 0;
  const taxRate = (list: Segment[], amount: number): number => {
    const own = list.map(percent).filter((p) => p !== undefined);
    if (own.length > 0) return round2(own.reduce((n, p) => n + p, 0));
    const money = list.reduce((n, s) => n + (numberAt(s, 2) ?? 0), 0);
    return money > 0 && amount > 0 ? round2((money / amount) * 100) : general;
  };
  const header = (...q: string[]): string | undefined => refOf(root, ...q);
  const lines = groups(root, 'IT1').map((g, k): InvoiceLine => {
    const it1 = seg(g, 'IT1'); const ids = products(it1, 6); const quantity = numberAt(it1, 2) ?? 0; const unitPrice = numberAt(it1, 4) ?? 0; const priceBasis = basisOf[trimmed(it1, 5)] ?? 1;
    const total = segs(g, 'PAM').find((s) => trimmed(s, 4) === '1'); const amount = numberAt(total, 5) ?? lineAmount({ quantity, unitPrice, priceBasis }); const rate = taxRate(segs(g, 'TXI'), amount);
    return {
      no: Number(trimmed(it1, 1)) || k + 1, customerPart: customerPartOf(ids), quantity, unit: unitFromX12(trimmed(it1, 3)), unitPrice, priceBasis, amount, taxRate: rate, taxCategory: category(rate),
      ...pick({
        supplierPart: supplierPartOf(ids), description: descriptionOf(g), hsCode: ids.HD?.trim(), originCountry: ids.CH?.trim(), orderNo: ids.PO?.trim() || refOf(g, 'PO') || trimmed(big, 4), orderItem: ids.PL?.trim(), deliveryNoteNo: refOf(g, 'PK', 'SI', 'MA', 'BM') ?? header('PK', 'SI', 'MA', 'BM'),
        deliveryNoteDate: segs(g, 'DTM').filter((s) => trimmed(s, 1) === '011').map((s) => dateAt(s, 2)).find(Boolean), plant: partyFromN1(partyGroup([g], 'ST')).id,
      }),
    };
  });
  const charge = (g: Group): InvoiceCharge => {
    const sac = seg(g, 'SAC'); const code = trimmed(sac, 2); const amount = twoDecimals(sac, 5) ?? 0; const rate = taxRate(segs(g, 'TXI'), amount);
    return { code: chargeOf[code] ?? 'ABK', amount, taxRate: rate, taxCategory: category(rate), ...(trimmed(sac, 1) === 'A' ? { deduction: true } : {}) };
  };
  const charges = [...groups(root, 'IT1').flatMap((g) => groups(g, 'SAC')), ...groups(tail, 'SAC')].map(charge).filter((c) => c.amount !== 0);
  const computed = invoiceTotals({ lines, charges }); const tax = stated.length > 0 ? round2(stated.reduce((n, t) => n + t.amount, 0)) : computed.tax; const gross = twoDecimals(seg(root, 'TDS'), 1) ?? round2(computed.net + tax);
  const itd = segs(root, 'ITD')[0]; const kind = trimmed(big, 7); const shipTo = partyFromN1(partyGroup([root], 'ST'));
  return {
    kind: 'invoice', source: `X12 810 ${set.version}`, type: ['CR', 'CN'].includes(kind) ? '381' : kind === 'DR' ? '383' : '380', no: trimmed(big, 2), date: dateAt(big, 1) ?? m.interchange.date ?? '', currency: trimmed(seg(root, 'CUR'), 2) || 'USD', selfBilled: false, ...sides(m, [root], false),
    ...pick({ shipTo: shipTo.id || shipTo.name ? shipTo : undefined, dueDate: dateAt(itd, 6), paymentDays: numberAt(itd, 7) }), lines, charges, taxes: stated.length > 0 ? stated : computed.taxes, net: round2(gross - tax), tax, gross,
    texts: [...segs(root, 'NTE').map((s) => trimmed(s, 2)), ...groups(root, 'N9').flatMap((g) => segs(g, 'MSG').map((s) => trimmed(s, 1)))].filter(Boolean),
  };
}

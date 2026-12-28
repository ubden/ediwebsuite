/** Checks for invoices, both our own and self-billed ones from the customer. */
import type { Issue, Severity } from '../common.ts';
import { invoiceTotals, lineAmount } from '../model/invoice.ts';
import type { Invoice } from '../model/types.ts';

const differs = (a: number, b: number, tolerance: number): boolean => Math.abs(a - b) > tolerance + 1e-9;

/** An X12 810 has no place that must hold a VAT number. It is only missed there when the invoice charges tax. */
export function checkInvoice(i: Invoice, profile: { format?: 'x12' } = {}): Issue[] {
  const out: Issue[] = [];
  const add = (severity: Severity, code: string, params?: Issue['params'], field?: string): void => { out.push({ severity, code, ...(params ? { params } : {}), ...(field ? { field } : {}) }); };
  if (!i.no) add('error', 'inv.no-number', undefined, 'no');
  if (i.lines.length === 0) add('error', 'inv.no-lines');
  if (!i.customer.id && !i.customer.name) add('error', 'inv.no-customer');
  const x12 = profile.format === 'x12';
  if (!i.supplier.vatId && !(x12 && i.tax === 0)) add(i.selfBilled || x12 ? 'warning' : 'error', 'inv.no-vat-id', { party: i.supplier.name ?? i.supplier.id ?? '' }, 'supplier.vatId');
  for (const l of i.lines) {
    if (l.customerPart.trim() === '') add('error', 'inv.no-part', { line: l.no });
    if (l.quantity === 0) add('error', 'inv.no-quantity', { line: l.no });
    if (l.unitPrice <= 0) add('warning', 'inv.no-price', { line: l.no, part: l.customerPart });
    if (!l.deliveryNoteNo) add('warning', 'inv.no-note', { line: l.no, part: l.customerPart });
    const expected = lineAmount({ ...l, quantity: Math.abs(l.quantity) });
    if (l.unitPrice > 0 && differs(Math.abs(l.amount), expected, 0.01)) add('error', 'inv.line-amount', { line: l.no, amount: l.amount, expected });
  }
  const t = invoiceTotals(i);
  const cents = 0.01 * Math.max(1, t.taxes.length);
  if (i.lines.length > 0 && differs(t.net, i.net, 0.01)) add('error', 'inv.net', { stated: i.net, expected: t.net });
  if (i.lines.length > 0 && differs(t.tax, i.tax, cents)) add('error', 'inv.tax', { stated: i.tax, expected: t.tax });
  if (differs(i.net + i.tax, i.gross, 0.005)) add('error', 'inv.gross', { stated: i.gross, expected: Math.round((i.net + i.tax) * 100) / 100 });
  if (i.taxes.some((x) => x.rate === 0 && x.category === 'S')) add('warning', 'inv.zero-standard');
  return out;
}

export interface MatchLine { status: 'ok' | 'quantity' | 'price' | 'missing-shipment' | 'missing-note'; line: Invoice['lines'][number]; shippedQuantity?: number; agreedPrice?: number; difference: number }
/** Compares a self-billed invoice with what we shipped and the agreed prices. */
export function matchSelfBilling(i: Invoice, shipped: ReadonlyMap<string, number>, prices: ReadonlyMap<string, { price: number; basis: number }>): MatchLine[] {
  return i.lines.map((line): MatchLine => {
    const agreed = prices.get(line.customerPart);
    const quantity = line.deliveryNoteNo ? shipped.get(`${line.deliveryNoteNo.replace(/^0+/, '')}|${line.customerPart}`) : undefined;
    const base = { line, ...(quantity === undefined ? {} : { shippedQuantity: quantity }), ...(agreed ? { agreedPrice: agreed.price / agreed.basis } : {}) };
    if (!line.deliveryNoteNo) return { ...base, status: 'missing-note', difference: 0 };
    if (quantity === undefined) return { ...base, status: 'missing-shipment', difference: line.amount };
    const price = agreed ? agreed.price / agreed.basis : line.unitPrice / line.priceBasis;
    const difference = Math.round((line.amount - quantity * price) * 100) / 100;
    if (Math.abs(line.quantity - quantity) > 0.0005) return { ...base, status: 'quantity', difference };
    if (agreed && Math.abs(line.unitPrice / line.priceBasis - price) > 0.00005) return { ...base, status: 'price', difference };
    return { ...base, status: 'ok', difference: 0 };
  });
}

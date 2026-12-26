/** Invoices: totals, INVOIC in both directions, and VDA 4906 / 4908 for reading. */
import { addDays, round2 } from '../common.ts';
import type { Party } from '../common.ts';
import { ediNumber, groups, isGroup, seg, segs, val } from '../edifact/index.ts';
import type { EdifactResult, Group, MessageInput, SegmentInput } from '../edifact/index.ts';
import { vdaCountryToIso } from '../vda/codes.ts';
import { fieldDate, fieldNumber, fieldText } from '../vda/engine.ts';
import type { VdaRecord, VdaTransmission } from '../vda/types.ts';
import { dateOf, day, description, freeText, nad, partNumbers, partyFromNad, pick, references } from './edi-helpers.ts';
import type { Invoice, InvoiceCharge, InvoiceLine, InvoiceTax } from './types.ts';
import { unitFromVda } from './units.ts';

export const lineAmount = (l: Pick<InvoiceLine, 'quantity' | 'unitPrice' | 'priceBasis'>): number => round2((l.quantity * l.unitPrice) / (l.priceBasis || 1));

/** Tax is rounded once per rate, not per line. */
export function invoiceTotals(i: Pick<Invoice, 'lines' | 'charges'>): Pick<Invoice, 'taxes' | 'net' | 'tax' | 'gross'> {
  const taxes = new Map<string, InvoiceTax>();
  const add = (rate: number, category: string, amount: number): void => {
    const key = `${category}|${rate}`;
    const t = taxes.get(key) ?? { rate, category, base: 0, amount: 0 };
    t.base = round2(t.base + amount);
    taxes.set(key, t);
  };
  for (const l of i.lines) add(l.taxRate, l.taxCategory, l.amount);
  for (const c of i.charges) add(c.taxRate, c.taxCategory, c.deduction ? -c.amount : c.amount);
  const list = [...taxes.values()].sort((a, b) => b.rate - a.rate).map((t) => ({ ...t, amount: round2((t.base * t.rate) / 100) }));
  const net = round2(list.reduce((n, t) => n + t.base, 0)); const tax = round2(list.reduce((n, t) => n + t.amount, 0));
  return { taxes: list, net, tax, gross: round2(net + tax) };
}

export type InvoicRelease = '96A' | '07A';
export interface InvoicOptions { release: InvoicRelease; association?: string; agency?: string }

export function invoiceToInvoic(i: Invoice, o: InvoicOptions): MessageInput {
  const agency = o.agency ?? '92';
  const old = o.release === '96A';
  const out: SegmentInput[] = [['BGM', i.type, i.no, '9'], day('137', i.date)];
  for (const t of i.texts) out.push(['FTX', 'AAI', undefined, undefined, freeText(t)]);
  const party = (role: string, p: Party | undefined): void => {
    if (!p) return;
    out.push(nad(role, p, agency));
    if (p.vatId) out.push(['RFF', ['VA', p.vatId]]);
  };
  party('BY', i.customer); party('ST', i.shipTo); party('SE', i.supplier);
  out.push(['CUX', ['2', i.currency, '4']]);
  const due = i.dueDate ?? (i.paymentDays === undefined ? undefined : addDays(i.date, i.paymentDays));
  if (due) {
    out.push(old ? ['PAT', '1', undefined, i.paymentDays === undefined ? undefined : ['5', '3', 'D', String(i.paymentDays)]] : ['PYT', '1', undefined, ...(i.paymentDays === undefined ? [] : ['5', '3', 'D', String(i.paymentDays)])], day('140', due));
  }
  const taxSeg = (rate: number, category: string): SegmentInput => ['TAX', '7', 'VAT', undefined, undefined, [undefined, undefined, undefined, String(rate)], category];
  for (const c of i.charges) {
    out.push(['ALC', c.deduction ? 'A' : 'C', undefined, undefined, undefined, c.code], ['MOA', ['8', c.amount, i.currency]], taxSeg(c.taxRate, c.taxCategory));
  }
  for (const x of i.lines) {
    out.push(['LIN', String(x.no), undefined, [x.customerPart, 'IN']]);
    const pia = [x.supplierPart ? [x.supplierPart, 'SA'] : undefined, x.hsCode ? [x.hsCode, 'HS'] : undefined].filter((p) => p !== undefined);
    if (pia.length > 0) out.push(['PIA', '1', ...pia]);
    if (x.description) out.push(['IMD', 'F', undefined, [undefined, undefined, undefined, x.description.slice(0, 35)]]);
    out.push(['QTY', ['47', x.quantity, x.unit]]);
    if (x.originCountry) out.push(['ALI', x.originCountry]);
    out.push(['MOA', ['203', x.amount, i.currency]], ['PRI', ['AAA', x.unitPrice, undefined, 'CON', x.priceBasis, x.unit]]);
    if (x.orderNo) out.push(['RFF', ['ON', x.orderNo, x.orderItem]]);
    if (x.deliveryNoteNo) { out.push(['RFF', ['AAU', x.deliveryNoteNo, x.deliveryNoteItem]]); if (x.deliveryNoteDate) out.push(day('171', x.deliveryNoteDate)); }
    out.push(taxSeg(x.taxRate, x.taxCategory));
    if (x.plant && x.plant !== i.shipTo?.id) out.push(['NAD', 'ST', [x.plant, undefined, agency]]);
  }
  const totalLines = round2(i.lines.reduce((n, x) => n + x.amount, 0));
  const taxable = round2(i.taxes.filter((t) => t.rate > 0).reduce((n, t) => n + t.base, 0));
  const money = (code: string, amount: number): SegmentInput => ['MOA', [code, amount, i.currency]];
  out.push(['UNS', 'S'], ['CNT', ['2', i.lines.length]], money('77', i.gross), money('389', i.net), money('125', taxable), money('176', i.tax), money('79', totalLines), money('139', i.gross));
  for (const t of i.taxes) out.push(taxSeg(t.rate, t.category), money('124', t.amount), money('125', t.base));
  const association = o.association ?? (old ? undefined : 'GAVA31');
  return { type: 'INVOIC', release: o.release, segments: out, ...(association ? { association } : {}) };
}

const money = (g: Group, code: string): number | undefined => {
  const s = [...segs(g, 'MOA', code), ...groups(g, 'MOA', code).map((x) => seg(x, 'MOA')!)][0];
  return s && ediNumber(val(s, 1, 2));
};

export function invoiceFromEdifact(m: EdifactResult['messages'][number]): Invoice | undefined {
  const { message, root, interchange } = m;
  if (message.type !== 'INVOIC') return undefined;
  const party = (...roles: string[]): Party | undefined => {
    for (const r of roles) { const g = groups(root, 'NAD', r)[0]; if (g) return partyFromNad(g); }
    return undefined;
  };
  const taxOf = (g: Group): { rate: number; category: string } | undefined => {
    const t = groups(g, 'TAX').map((x) => seg(x, 'TAX')!).find((x) => val(x, 1) === '7');
    return t && { rate: ediNumber(val(t, 5, 4)) ?? 0, category: val(t, 6) || 'S' };
  };
  const type = val(seg(root, 'BGM'), 1);
  const summary = root.children.findIndex((c) => !isGroup(c) && c.tag === 'UNS');
  const tail: Group = { tag: 'UNS', path: '', children: summary < 0 ? root.children : root.children.slice(summary) };
  const taxes = groups(tail, 'TAX').map((g): InvoiceTax => {
    const t = seg(g, 'TAX');
    return { rate: ediNumber(val(t, 5, 4)) ?? 0, category: val(t, 6) || 'S', amount: money(g, '124') ?? 0, base: money(g, '125') ?? 0 };
  });
  const general = taxOf(root) ?? (taxes.length === 1 ? taxes[0]! : { rate: 0, category: 'S' });
  const dates = segs(root, 'DTM');
  const terms = [...groups(root, 'PYT'), ...groups(root, 'PAT')];
  const pay = terms.map((g) => dateOf(segs(g, 'DTM'), '140', '13', '209')?.from).find(Boolean);
  const pyt = terms[0] && seg(terms[0], 'PYT'); const pat = terms[0] && seg(terms[0], 'PAT');
  const lines = groups(root, 'LIN').map((g, k): InvoiceLine => {
    const parts = partNumbers(seg(g, 'LIN'), segs(g, 'PIA'));
    const r = references(g);
    const q = segs(g, 'QTY').find((x) => ['47', '12', '48', '1'].includes(val(x, 1))) ?? segs(g, 'QTY')[0];
    const pri = groups(g, 'PRI').map((x) => seg(x, 'PRI')!);
    const price = pri.find((x) => ['AAA', 'INV'].includes(val(x, 1))) ?? pri[0];
    const quantity = ediNumber(val(q, 1, 2)) ?? 0; const unitPrice = ediNumber(val(price, 1, 2)) ?? 0; const priceBasis = ediNumber(val(price, 1, 5)) || 1;
    const tax = taxOf(g) ?? general;
    const note = r.AAU ?? r.DQ ?? r.AAK;
    return {
      no: Number(val(seg(g, 'LIN'), 1)) || k + 1, customerPart: parts.customer ?? '', quantity, unit: val(q, 1, 3) || 'PCE', unitPrice, priceBasis,
      amount: money(g, '203') ?? money(g, '38') ?? money(g, '66') ?? lineAmount({ quantity, unitPrice, priceBasis }), taxRate: tax.rate, taxCategory: tax.category,
      ...pick({
        supplierPart: parts.supplier, hsCode: parts.hs, description: description(g), deliveryNoteNo: note?.no, deliveryNoteItem: note?.line, deliveryNoteDate: note && dateOf(note.dates, '171', '11')?.from,
        orderNo: r.ON?.no, orderItem: r.ON?.line, originCountry: val(seg(g, 'ALI'), 1), plant: val(groups(g, 'NAD', 'ST')[0] && seg(groups(g, 'NAD', 'ST')[0]!, 'NAD'), 2, 1),
      }),
    };
  });
  const charges = root.children.slice(0, summary < 0 ? undefined : summary).filter((c): c is Group => isGroup(c) && c.tag === 'ALC').map((g): InvoiceCharge => {
    const a = seg(g, 'ALC'); const tax = taxOf(g) ?? general;
    return { code: val(a, 5, 1) || 'ABK', amount: money(g, '8') ?? money(g, '23') ?? money(g, '204') ?? 0, taxRate: tax.rate, taxCategory: tax.category, ...(val(a, 1) === 'A' ? { deduction: true } : {}) };
  });
  const computed = invoiceTotals({ lines, charges });
  const net = money(tail, '389') ?? (money(tail, '125') !== undefined && taxes.length <= 1 ? money(tail, '125')! : computed.net);
  const tax = money(tail, '176') ?? money(tail, '150') ?? money(tail, '124') ?? (taxes.length > 0 ? round2(taxes.reduce((n, t) => n + t.amount, 0)) : computed.tax);
  return {
    kind: 'invoice', source: `INVOIC ${message.version}.${message.release}`, type, no: val(seg(root, 'BGM'), 2), date: dateOf(dates, '137', '3')?.from ?? interchange.date ?? '',
    currency: groups(root, 'CUX').map((g) => val(seg(g, 'CUX'), 1, 2)).find(Boolean) ?? 'EUR', selfBilled: ['389', '402', '403', '407'].includes(type), customer: party('BY', 'IV') ?? {}, supplier: party('SE', 'SU', 'II') ?? {},
    ...pick({ shipTo: party('ST'), dueDate: pay, paymentDays: ediNumber(val(pyt, 6) || val(pat, 3, 4)) }), lines, charges, taxes: taxes.length > 0 ? taxes : computed.taxes, net, tax,
    gross: money(tail, '77') ?? money(tail, '39') ?? money(tail, '86') ?? money(tail, '139') ?? money(tail, '9') ?? round2(net + tax), texts: segs(root, 'FTX').map((f) => [1, 2, 3, 4, 5].map((n) => val(f, 4, n)).join(' ').trim()).filter(Boolean),
  };
}

const basisOf: Record<string, number> = { '01': 1, '02': 100, '03': 1000 };
const numericCurrency: Record<string, string> = { '978': 'EUR', '840': 'USD', '826': 'GBP', '949': 'TRY', '756': 'CHF', '203': 'CZK', '985': 'PLN', '348': 'HUF' };

export function invoicesFromVda(t: VdaTransmission): Invoice[] {
  const s = (r: VdaRecord | undefined, key: string): string | undefined => (r ? fieldText(r, key)?.trim() || undefined : undefined);
  const n = (r: VdaRecord, key: string, sign?: string): number => (fieldNumber(r, key) ?? 0) * (sign && r.values[sign] === '2' ? -1 : 1);
  const h = t.header;
  const customer: Party = pick({ id: s(h, 'customerNo'), vatId: s(h, 'customerVatId') }); const supplier: Party = pick({ id: s(h, 'supplierNo'), vatId: s(h, 'supplierVatId') });
  const kids = (r: VdaRecord, id: string): VdaRecord[] => r.children.filter((c) => c.id === id);
  const finish = (i: Omit<Invoice, 'taxes'>): Invoice => ({ ...i, taxes: invoiceTotals(i).taxes });
  if (t.message === '4906') {
    return t.body.filter((r) => r.id === '812').map((r) => {
      const rate = n(r, 'vatRate');
      let no = 0;
      const lines = kids(r, '813').flatMap((d) => kids(d, '814').map((p): InvoiceLine => ({
        no: ++no, customerPart: fieldText(p, 'customerPart') ?? '', quantity: n(p, 'quantity'), unit: 'PCE', unitPrice: n(p, 'unitPrice'), priceBasis: basisOf[p.values.priceUnit ?? ''] ?? 1, amount: n(p, 'lineAmount'), taxRate: rate, taxCategory: rate > 0 ? 'S' : 'Z',
        ...pick({ supplierPart: s(p, 'supplierPart'), originCountry: vdaCountryToIso[p.values.originCountry ?? ''], deliveryNoteNo: s(d, 'deliveryNoteNo'), deliveryNoteDate: fieldDate(d, 'despatchDate'), orderNo: s(d, 'orderNo') }),
      })));
      const charges = kids(r, '813').flatMap((d) => [['FC', n(d, 'freightCost')], ['PC', n(d, 'packagingCost')]] as const).filter(([, a]) => a !== 0).map(([code, amount]): InvoiceCharge => ({ code, amount, taxRate: rate, taxCategory: rate > 0 ? 'S' : 'Z' }));
      const gross = n(r, 'grossAmount'); const tax = n(r, 'vatAmount');
      return finish({
        kind: 'invoice', source: 'VDA 4906', type: '380', no: s(r, 'invoiceNo') ?? '', date: fieldDate(r, 'invoiceDate') ?? '', currency: numericCurrency[r.values.currencyNum ?? ''] ?? 'EUR', selfBilled: false, customer, supplier,
        ...pick({ shipTo: r.values.plant ? { id: r.values.plant } : undefined }), lines, charges, net: round2(gross - tax), tax, gross, texts: [],
      });
    });
  }
  if (t.message !== '4908') return [];
  return t.body.filter((r) => r.id === '822').map((r) => {
    let no = 0;
    const lines = kids(r, '823').flatMap((d) => kids(d, '824').map((p): InvoiceLine => ({
      no: ++no, customerPart: fieldText(p, 'customerPart') ?? '', quantity: n(p, 'quantity') * (p.values.lineSign === '2' ? -1 : 1), unit: unitFromVda(p.values.unit), unitPrice: n(p, 'unitPrice'), priceBasis: basisOf[p.values.priceUnit ?? ''] ?? 1,
      amount: n(p, 'lineAmount', 'lineSign'), taxRate: n(p, 'vatRate'), taxCategory: n(p, 'vatRate') > 0 ? 'S' : 'Z',
      ...pick({ deliveryNoteNo: s(d, 'deliveryNoteNo'), deliveryNoteDate: fieldDate(d, 'despatchDate'), orderNo: s(d, 'orderNo'), plant: s(d, 'plant') }),
    })));
    const gross = n(r, 'grossAmount', 'grossSign'); const tax = n(r, 'vatAmount', 'grossSign');
    return finish({
      kind: 'invoice', source: 'VDA 4908', type: gross < 0 ? '381' : '389', no: s(r, 'creditNo') ?? '', date: fieldDate(r, 'creditDate') ?? '', currency: s(r, 'currency') ?? 'EUR', selfBilled: true, customer, supplier,
      ...pick({ dueDate: fieldDate(r, 'dueDate') }), lines, charges: [], net: round2(gross - tax), tax, gross, texts: kids(r, '827').flatMap((c) => ['text1', 'text2', 'text3'].map((k) => fieldText(c, k)?.trim() ?? '')).filter(Boolean),
    });
  });
}

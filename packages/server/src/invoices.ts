/** Own invoices from shipments, and self-billed invoices from the customer. */
import { addDays, checkInvoice, invoiceTotals, lineAmount, matchSelfBilling } from '@webedi/core';
import type { Invoice, InvoiceLine, Issue, MatchLine, Shipment } from '@webedi/core';
import { z } from 'zod';
import { audit, company, localNow, stamp, takeNumbers } from './context.ts';
import type { Actor, Ctx } from './context.ts';
import { findPart, needRow, rowOf, rowsOf } from './master.ts';
import { createOutgoing } from './messages.ts';
import { buildInvoice } from './outgoing.ts';
import { ownParty, partnerParty, shipmentRow, tidy } from './shipments.ts';
import { UserError } from './texts.ts';

export interface InvoiceRow { id: number; partner_id: number | null; direction: 'in' | 'out'; invoice_no: string; status: string; data: string; message_id: number | null; created_at: string; updated_at: string; user_name: string | null }

const text = z.string().max(500).optional();
const party = z.object({ id: text, duns: text, vatId: text, name: text, street: text, city: text, zip: text, country: text });
export const invoiceSchema = z.object({
  kind: z.literal('invoice'), type: z.enum(['380', '381', '383', '389']), no: z.string().min(1).max(35), date: z.string(), dueDate: text, paymentDays: z.number().int().min(0).max(720).optional(), currency: z.string().length(3), selfBilled: z.boolean(),
  customer: party, supplier: party, shipTo: party.optional(), texts: z.array(z.string().max(350)).max(20),
  lines: z.array(z.object({
    no: z.number().int(), customerPart: z.string().max(35), supplierPart: text, description: text, quantity: z.number(), unit: z.string().max(3), unitPrice: z.number().min(0), priceBasis: z.number().positive(), amount: z.number(), taxRate: z.number().min(0).max(100),
    taxCategory: z.string().max(3), deliveryNoteNo: text, deliveryNoteItem: text, deliveryNoteDate: text, orderNo: text, orderItem: text, originCountry: text, hsCode: text, plant: text,
  })).max(9999),
  charges: z.array(z.object({ code: z.string().max(3), amount: z.number().min(0), taxRate: z.number().min(0).max(100), taxCategory: z.string().max(3), deduction: z.boolean().optional() })).max(50),
});

export function storeIncomingInvoice(ctx: Ctx, partnerId: number, messageId: number, i: Invoice): void {
  ctx.db.run('DELETE FROM invoices WHERE direction = ? AND partner_id = ? AND invoice_no = ?', 'in', partnerId, i.no);
  const id = ctx.db.insert('invoices', { partner_id: partnerId, direction: 'in', invoice_no: i.no, status: 'open', data: JSON.stringify(i), message_id: messageId, created_at: stamp(ctx), updated_at: stamp(ctx) });
  ctx.bus.emit('live', { type: 'invoice', id });
}

/** One invoice for shipments of the same customer. */
export function createInvoice(ctx: Ctx, actor: Actor, shipmentIds: readonly number[]): number {
  const rows = shipmentIds.map((id) => shipmentRow(ctx, id));
  if (rows.length === 0) throw new UserError('nothing-chosen');
  if (new Set(rows.map((r) => r.partner_id)).size > 1 || rows.some((r) => r.status !== 'sent')) throw new UserError('bad-request', { detail: 'shipments' });
  const partner = needRow(ctx, 'partners', rows[0]!.partner_id); const shipments = rows.map((r) => JSON.parse(r.data) as Shipment);
  let currency = 'EUR';
  const lines = shipments.flatMap((s) => s.items.map((i): InvoiceLine => {
    const part = findPart(ctx, partner.id, i.customerPart, s.plant)?.data;
    currency = part?.currency ?? currency;
    const line = { quantity: i.quantity, unitPrice: part?.price ?? 0, priceBasis: part?.priceBasis ?? 1 };
    return tidy({
      no: 0, customerPart: i.customerPart, supplierPart: i.supplierPart, description: i.description, ...line, unit: i.unit, amount: lineAmount(line), taxRate: part?.taxRate ?? 0, taxCategory: part?.taxCategory ?? 'G', deliveryNoteNo: i.deliveryNoteNo,
      deliveryNoteItem: String(i.itemNo), deliveryNoteDate: s.despatchDate, orderNo: i.orderNo, orderItem: i.orderItem, originCountry: i.originCountry, hsCode: part?.hsCode, plant: s.plant,
    });
  })).map((x, k) => ({ ...x, no: k + 1 }));
  return ctx.db.tx(() => {
    const [no] = takeNumbers(ctx, 'invoice'); const { date } = localNow(ctx);
    const base = { kind: 'invoice' as const, type: '380', no: no!, date, paymentDays: 30, dueDate: addDays(date, 30), currency, selfBilled: false, customer: partnerParty(partner.data), supplier: ownParty(company(ctx), partner.data.supplierNo), shipTo: shipments[0]!.shipTo, lines, charges: [], texts: [] };
    const id = ctx.db.insert('invoices', { partner_id: partner.id, direction: 'out', invoice_no: no!, status: 'draft', data: JSON.stringify({ ...base, ...invoiceTotals(base) }), created_at: stamp(ctx), updated_at: stamp(ctx), user_name: actor.name });
    for (const s of shipmentIds) ctx.db.insert('invoice_shipments', { invoice_id: id, shipment_id: s });
    audit(ctx, actor, 'create', 'invoice', id, no!);
    ctx.bus.emit('live', { type: 'invoice', id });
    return id;
  });
}
export function invoiceRow(ctx: Ctx, id: number): InvoiceRow {
  const r = ctx.db.get<InvoiceRow>('SELECT * FROM invoices WHERE id = ?', id);
  if (!r) throw new UserError('not-found', {}, 404);
  return r;
}
export function saveInvoice(ctx: Ctx, actor: Actor, id: number, input: unknown): void {
  const row = invoiceRow(ctx, id);
  if (row.direction !== 'out' || row.status !== 'draft') throw new UserError('not-draft', {}, 409);
  const v = tidyInvoice(invoiceSchema.parse(input));
  if (ctx.db.get("SELECT 1 FROM invoices WHERE direction = 'out' AND partner_id = ? AND invoice_no = ? AND id <> ?", row.partner_id, v.no, id)) throw new UserError('exists', {}, 409);
  ctx.db.update('invoices', id, { data: JSON.stringify({ ...v, ...invoiceTotals(v) }), invoice_no: v.no, updated_at: stamp(ctx) });
  audit(ctx, actor, 'change', 'invoice', id, v.no);
  ctx.bus.emit('live', { type: 'invoice', id });
}
const tidyInvoice = (v: z.infer<typeof invoiceSchema>): Omit<Invoice, 'taxes' | 'net' | 'tax' | 'gross'> => ({ ...tidy(v), lines: v.lines.map((x) => ({ ...tidy(x), amount: lineAmount(x) })), charges: v.charges.map((c) => tidy(c)) }) as Omit<Invoice, 'taxes' | 'net' | 'tax' | 'gross'>;

export function invoiceIssues(ctx: Ctx, id: number): Issue[] {
  const row = invoiceRow(ctx, id); const i = JSON.parse(row.data) as Invoice; const partner = rowOf(ctx, 'partners', row.partner_id ?? undefined);
  const issues = checkInvoice(i, partner?.data.invoiceFormat === 'x12-810' ? { format: 'x12' } : {});
  if (row.direction === 'out' && partner?.data.invoiceFormat && partner.data.invoiceFormat !== 'none') issues.push(...buildInvoice(ctx, partner, i, false).issues);
  return issues;
}
export function sendInvoice(ctx: Ctx, actor: Actor, id: number): { messageId: number } {
  const row = invoiceRow(ctx, id);
  if (row.direction !== 'out' || row.status !== 'draft') throw new UserError('not-draft', {}, 409);
  const errors = invoiceIssues(ctx, id).filter((x) => x.severity === 'error');
  if (errors.length > 0) throw new UserError('has-errors', { count: errors.length }, 409);
  const partner = needRow(ctx, 'partners', row.partner_id ?? undefined);
  const messageId = ctx.db.tx(() => {
    const b = buildInvoice(ctx, partner, JSON.parse(row.data) as Invoice);
    const m = createOutgoing(ctx, actor, { partner, bytes: b.bytes, type: b.type, title: b.title, ref: b.ref, format: b.format, issues: b.issues, ...(b.interchangeRef ? { interchangeRef: b.interchangeRef } : {}) });
    ctx.db.update('invoices', id, { status: 'sent', message_id: m.id, updated_at: stamp(ctx) });
    audit(ctx, actor, 'send', 'invoice', id, row.invoice_no);
    return m.id;
  });
  ctx.bus.emit('live', { type: 'invoice', id });
  return { messageId };
}
export function deleteInvoice(ctx: Ctx, actor: Actor, id: number): void {
  const row = invoiceRow(ctx, id);
  if (row.direction !== 'out' || row.status !== 'draft') throw new UserError('not-draft', {}, 409);
  ctx.db.run('DELETE FROM invoices WHERE id = ?', id);
  audit(ctx, actor, 'delete', 'invoice', id, row.invoice_no);
  ctx.bus.emit('live', { type: 'invoice', id });
}
/** Self-billing: what we shipped and agreed against what the customer pays. */
export function matchInvoice(ctx: Ctx, id: number): MatchLine[] {
  const row = invoiceRow(ctx, id); const i = JSON.parse(row.data) as Invoice;
  if (row.partner_id === null) return [];
  const shipped = new Map<string, number>();
  for (const r of ctx.db.all<{ data: string }>("SELECT data FROM shipments WHERE partner_id = ? AND status = 'sent'", row.partner_id)) {
    for (const x of (JSON.parse(r.data) as Shipment).items) { const key = `${x.deliveryNoteNo.replace(/^0+/, '')}|${x.customerPart}`; shipped.set(key, (shipped.get(key) ?? 0) + x.quantity); }
  }
  const prices = new Map(rowsOf(ctx, 'parts', 'partner_id = ?', row.partner_id).filter((p) => p.data.price !== undefined).map((p) => [p.data.customerPart, { price: p.data.price!, basis: p.data.priceBasis ?? 1 }]));
  return matchSelfBilling(i, shipped, prices);
}

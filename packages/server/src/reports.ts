/** Reports of the partners: stock, transport status, payments and orders. They change nothing by themselves, they are shown where they belong. */
import { orderState, paymentState } from '@webedi/core';
import type { Issue, Order, OrderLine, PaymentState, Remittance, RemittanceDocument, StatusEvent, StockItem, StockReport, TransportStatus } from '@webedi/core';
import type { Ctx } from './context.ts';
import { findPartner } from './master.ts';
import type { Partner, Stored } from './master.ts';

type Report = StockReport | TransportStatus | Remittance | Order;
type NumberKind = 'part' | 'shipment' | 'invoice' | 'document' | 'order';
interface StockData { no: string; source: string; warehouse: string; item: StockItem }
interface StatusData { no: string; source: string; carrier: string; event: StatusEvent }
interface PaymentData { no: string; source: string; currency: string; date?: string; valueDate?: string; paymentRef?: string; document: RemittanceDocument }

/** The same number is written with zeros in front by one program and without them by another. */
export const bareNo = (no: string): string => no.replace(/\s+/g, '').replace(/^0+(?=.)/, '').toUpperCase();
const bareSql = (column: string): string => `upper(ltrim(replace(${column}, ' ', ''), '0'))`;
const marks = (list: readonly unknown[]): string => list.map(() => '?').join(', ');

// ------------------------------------------------------------ finding

interface Row { id: number; document_id: number; partner_id: number | null; at: string; data: string; message_id: number; no: string }
function find(ctx: Ctx, kind: NumberKind, numbers: readonly string[], partnerId?: number): Row[] {
  const list = [...new Set(numbers)]; const out: Row[] = [];
  for (let i = 0; i < list.length; i += 400) {
    const some = list.slice(i, i + 400);
    out.push(...ctx.db.all<Row>(`SELECT r.id, r.document_id, r.partner_id, r.at, r.data, d.message_id, n.no FROM report_numbers n JOIN reports r ON r.id = n.report_id JOIN documents d ON d.id = r.document_id WHERE n.kind = ? AND n.no IN (${marks(some)})${partnerId === undefined ? '' : ' AND r.partner_id = ?'}`, kind, ...some, ...(partnerId === undefined ? [] : [partnerId])));
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id - b.id));
}
interface Found { id: number; partner_id: number; shipment_no: string; no: string }
/** Shipments on their way with this number, or with a delivery note of this number. */
function shipmentsWith(ctx: Ctx, numbers: readonly string[]): Found[] {
  const list = [...new Set(numbers)].slice(0, 400);
  return list.length === 0 ? [] : ctx.db.all<Found>(`SELECT s.id, s.partner_id, s.shipment_no, ${bareSql('s.shipment_no')} AS no FROM shipments s WHERE s.status <> 'draft' AND ${bareSql('s.shipment_no')} IN (${marks(list)})
    UNION SELECT s.id, s.partner_id, s.shipment_no, ${bareSql('l.delivery_note_no')} FROM ledger l JOIN shipments s ON s.id = l.shipment_id WHERE s.status <> 'draft' AND ${bareSql('l.delivery_note_no')} IN (${marks(list)}) ORDER BY 1`, ...list, ...list);
}
/** A carrier may not name the customer. Then the number decides, as long as only one customer has it. */
const belongs = (found: readonly Found[], partnerId: number | null): Found[] => (partnerId !== null ? found.filter((s) => s.partner_id === partnerId) : new Set(found.map((s) => s.partner_id)).size === 1 ? [...found] : []);

// ------------------------------------------------------------ storing

/** Makes the content of a document findable and says what does not fit. Call it inside of a transaction. */
export function storeReport(ctx: Ctx, sender: Stored<Partner> | undefined, documentId: number, b: Report): Issue[] {
  const today = b.date ?? ctx.now().toISOString().slice(0, 10); const named = findPartner(ctx, [b.customer.id, b.customer.duns]);
  // A carrier or a warehouse can report about the goods of a customer.
  const owner = named ?? (b.kind === 'status' && sender?.data.role !== 'customer' ? undefined : sender);
  const add = (at: string | undefined, numbers: [NumberKind, string | undefined][], data: unknown): void => {
    const id = ctx.db.insert('reports', { document_id: documentId, partner_id: owner?.id, kind: b.kind, at: at ?? today, data: JSON.stringify(data) });
    for (const key of new Set(numbers.filter(([, no]) => no?.trim()).map(([kind, no]) => `${kind}|${bareNo(no!)}`))) { const cut = key.indexOf('|'); ctx.db.insert('report_numbers', { report_id: id, kind: key.slice(0, cut), no: key.slice(cut + 1) }); }
  };
  const head = { no: b.no, source: b.source };
  if (b.kind === 'stock') {
    for (const item of b.items) {
      const newest = item.rows.filter((r) => r.kind === 'balance').map((r) => `${r.date ?? today}${r.time ? `T${r.time}` : ''}`).sort().at(-1);
      if (item.customerPart.trim()) add(newest, [['part', item.customerPart]], { ...head, warehouse: b.warehouse?.name ?? b.warehouse?.id ?? '', item } satisfies StockData);
    }
    if (owner) ctx.bus.emit('live', { type: 'call-off', partnerId: owner.id });
    return [];
  }
  if (b.kind === 'status') {
    const numbers = new Set<string>();
    for (const event of b.events) {
      const own = [...event.refs, ...b.refs].map((r) => r.no).concat(event.consignment ?? []).filter((no) => no.trim().length > 2); own.forEach((no) => numbers.add(no));
      add(event.date && `${event.date}${event.time ? `T${event.time}` : ''}`, own.map((no) => ['shipment', no]), { ...head, carrier: b.carrier.name ?? b.carrier.id ?? '', event } satisfies StatusData);
    }
    const found = belongs(shipmentsWith(ctx, [...numbers].map(bareNo)), owner?.id ?? null);
    for (const id of new Set(found.map((s) => s.id))) ctx.bus.emit('live', { type: 'shipment', id });
    return numbers.size > 0 && found.length === 0 ? [{ severity: 'info', code: 'doc.unknown-shipment', params: { ref: [...numbers].slice(0, 3).join(', ') } }] : [];
  }
  if (b.kind === 'remittance') {
    for (const document of b.documents) {
      add(b.date, [['invoice', document.invoiceNo ?? document.no], ['document', document.no]], { ...head, currency: b.currency, ...(b.date ? { date: b.date } : {}), ...(b.valueDate ? { valueDate: b.valueDate } : {}), ...(b.paymentRef ? { paymentRef: b.paymentRef } : {}), document } satisfies PaymentData);
    }
    const known = invoicesOf(ctx, owner?.id, b.documents); const missing = b.documents.filter((d) => !known.some((x) => x.document === d)).map((d) => d.invoiceNo ?? d.no);
    for (const { id } of known) ctx.bus.emit('live', { type: 'invoice', id });
    return missing.length > 0 ? [{ severity: 'info', code: 'doc.unknown-invoice', params: { list: `${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ', …' : ''}` } }] : [];
  }
  const before = owner ? thread(ctx, owner.id, b) : { no: b.orderNo, rows: [] };
  add(b.date, [['order', before.no]], b);
  return b.step === 'change' && !before.rows.some((r) => (JSON.parse(r.data) as Order).step === 'order') ? [{ severity: 'info', code: 'doc.unknown-order', params: { ref: b.orderNo } }] : [];
}

// ------------------------------------------------------------ stock

export interface ReportedStock extends StockData { messageId: number; at: string }
/** The newest balance of a part, once for every warehouse that reports. */
export function stockOf(ctx: Ctx, partnerId: number, customerPart: string): ReportedStock[] {
  const seen = new Set<string>();
  return find(ctx, 'part', [bareNo(customerPart)], partnerId).reverse().map((r): ReportedStock => ({ ...(JSON.parse(r.data) as StockData), messageId: r.message_id, at: r.at }))
    .filter((s) => { const counts = s.item.rows.some((x) => x.kind === 'balance') && !seen.has(s.warehouse); if (counts) seen.add(s.warehouse); return counts; });
}

// ------------------------------------------------------------ transport

export interface ShipmentEvent extends StatusData { messageId: number; at: string }
export interface ShipmentKey { id: number; partnerId: number; shipmentNo: string; deliveryNotes: readonly string[] }
/** What carriers reported about these shipments, oldest first. */
export function eventsOf(ctx: Ctx, shipments: readonly ShipmentKey[]): Map<number, ShipmentEvent[]> {
  const byNo = new Map<string, ShipmentKey[]>();
  for (const s of shipments) for (const no of new Set([s.shipmentNo, ...s.deliveryNotes].map(bareNo))) byNo.set(no, [...(byNo.get(no) ?? []), s]);
  const rows = find(ctx, 'shipment', [...byNo.keys()]); const open = shipmentsWith(ctx, rows.filter((r) => r.partner_id === null).map((r) => r.no)); const out = new Map<number, ShipmentEvent[]>(); const seen = new Set<string>();
  for (const r of rows) {
    const data = JSON.parse(r.data) as StatusData; const e = data.event; const allowed = r.partner_id === null ? new Set(belongs(open.filter((s) => s.no === r.no), null).map((s) => s.id)) : undefined;
    for (const s of byNo.get(r.no) ?? []) {
      // Carriers repeat what they have reported before.
      const same = JSON.stringify([s.id, e.code, e.text, r.at, e.place, e.equipment, e.times]);
      if ((allowed ? !allowed.has(s.id) : r.partner_id !== s.partnerId) || seen.has(same)) continue;
      seen.add(same); out.set(s.id, [...(out.get(s.id) ?? []), { ...data, messageId: r.message_id, at: r.at }]);
    }
  }
  return out;
}

// ------------------------------------------------------------ payments

export interface InvoiceKey { id: number; partnerId: number | null; direction: 'in' | 'out'; invoiceNo: string; type: string; gross: number; currency: string }
export interface InvoicePayment extends PaymentData { messageId: number }
export interface InvoicePayments extends PaymentState { payments: InvoicePayment[] }
export function paymentsOf(ctx: Ctx, invoices: readonly InvoiceKey[]): Map<number, InvoicePayments> {
  const out = new Map<number, InvoicePayments>();
  for (const [direction, kind] of [['out', 'invoice'], ['in', 'document']] as const) {
    const some = invoices.filter((i) => i.direction === direction && i.partnerId !== null); const rows = find(ctx, kind, some.map((i) => bareNo(i.invoiceNo))).map((r) => ({ ...r, data: JSON.parse(r.data) as PaymentData }));
    // A payment advice that was sent again replaces the one before.
    const newest = new Map<string, number>(); const key = (r: (typeof rows)[number]): string => `${r.partner_id}|${r.data.no}`;
    for (const r of rows) newest.set(key(r), Math.max(newest.get(key(r)) ?? 0, r.document_id));
    for (const i of some) {
      const payments = rows.filter((r) => r.no === bareNo(i.invoiceNo) && r.partner_id === i.partnerId && newest.get(key(r)) === r.document_id).map((r): InvoicePayment => ({ ...r.data, messageId: r.message_id }));
      if (payments.length > 0) out.set(i.id, { ...paymentState(i, payments.filter((p) => p.currency === i.currency).map((p) => p.document)), payments });
    }
  }
  return out;
}
/** Our invoices, or the ones the customer wrote for us, that a payment names. */
function invoicesOf(ctx: Ctx, partnerId: number | undefined, documents: readonly RemittanceDocument[]): { id: number; no: string; document: RemittanceDocument }[] {
  if (partnerId === undefined || documents.length === 0) return [];
  const all = [...new Set(documents.flatMap((d) => [d.no, d.invoiceNo ?? '']).filter(Boolean).map(bareNo))]; const rows: { id: number; direction: string; invoice_no: string; no: string }[] = [];
  for (let i = 0; i < all.length; i += 400) { const some = all.slice(i, i + 400); rows.push(...ctx.db.all<(typeof rows)[number]>(`SELECT id, direction, invoice_no, ${bareSql('invoice_no')} AS no FROM invoices WHERE partner_id = ? AND status <> 'draft' AND ${bareSql('invoice_no')} IN (${marks(some)})`, partnerId, ...some)); }
  return documents.flatMap((document) => rows.filter((r) => r.no === bareNo(r.direction === 'out' ? document.invoiceNo ?? document.no : document.no)).map((r) => ({ id: r.id, no: r.invoice_no, document })));
}

// ------------------------------------------------------------ orders

/** Everything about an order that came before. Some customers add the number of the change to the number of the order. */
function thread(ctx: Ctx, partnerId: number, o: Order): { no: string; rows: Row[] } {
  const rows = find(ctx, 'order', [bareNo(o.orderNo)], partnerId); const base = /^(.+)-\d{1,3}$/.exec(o.orderNo)?.[1];
  if (rows.length > 0 || o.step !== 'change' || !base) return { no: o.orderNo, rows };
  const first = find(ctx, 'order', [bareNo(base)], partnerId);
  return first.length > 0 ? { no: base, rows: first } : { no: o.orderNo, rows };
}
export interface OrderHistory { orderNo: string; /** How the order stood before this message. */ before: OrderLine[]; messages: { messageId: number; step: Order['step']; no: string; function?: string; date: string }[] }
function ordersOf(ctx: Ctx, messageId: number): OrderHistory[] {
  return ctx.db.all<{ id: number; no: string; partner_id: number | null; data: string }>("SELECT r.id, n.no, r.partner_id, r.data FROM reports r JOIN documents d ON d.id = r.document_id JOIN report_numbers n ON n.report_id = r.id WHERE d.message_id = ? AND r.kind = 'order' ORDER BY r.id", messageId).filter((r) => r.partner_id !== null).map((r) => {
    const rows = find(ctx, 'order', [r.no], r.partner_id!).map((x) => ({ x, order: JSON.parse(x.data) as Order })); const at = rows.findIndex(({ x }) => x.id === r.id);
    return { orderNo: (JSON.parse(r.data) as Order).orderNo, before: orderState(rows.slice(0, at).map((m) => m.order)), messages: rows.map(({ x, order: o }) => ({ messageId: x.message_id, step: o.step, no: o.no, date: x.at, ...(o.function ? { function: o.function } : {}) })) };
  });
}

// ------------------------------------------------------------ for the page of a message

export interface ReportLink { kind: 'shipment' | 'invoice' | 'call-off' | 'message'; id: number; text: string; /** The number in the file, when it is another one. */ no?: string }
export function reportsOf(ctx: Ctx, messageId: number): { links: ReportLink[]; orders: OrderHistory[] } {
  const rows = ctx.db.all<{ kind: string; partner_id: number | null; data: string; no: string; number: string }>("SELECT r.kind, r.partner_id, r.data, n.kind AS number, n.no FROM reports r JOIN documents d ON d.id = r.document_id JOIN report_numbers n ON n.report_id = r.id WHERE d.message_id = ? AND r.kind IN ('stock', 'status', 'remittance') ORDER BY r.id", messageId);
  const links = new Map<string, ReportLink>(); const add = (l: ReportLink): void => { links.set(`${l.kind}${l.id}${l.no ?? ''}`, l); };
  const status = rows.filter((r) => r.kind === 'status'); const found = shipmentsWith(ctx, status.map((r) => r.no));
  for (const r of status) for (const s of belongs(found.filter((x) => x.no === r.no), r.partner_id)) add({ kind: 'shipment', id: s.id, text: s.shipment_no });
  const paid = rows.filter((r) => r.kind === 'remittance' && r.number === 'document');
  for (const [partnerId, list] of Map.groupBy(paid, (r) => r.partner_id)) for (const i of invoicesOf(ctx, partnerId ?? undefined, list.map((r) => (JSON.parse(r.data) as PaymentData).document))) add({ kind: 'invoice', id: i.id, text: i.no, no: i.document.invoiceNo ?? i.document.no });
  const stock = rows.filter((r) => r.kind === 'stock'); const partner = stock[0]?.partner_id;
  if (partner) {
    const parts = new Map(stock.map((r) => [r.no, (JSON.parse(r.data) as StockData).item.customerPart]));
    for (const c of ctx.db.all<{ id: number; customer_part: string }>("SELECT max(id) AS id, customer_part FROM call_off_items WHERE partner_id = ? AND current = 1 AND scope <> 'sequence' GROUP BY customer_part", partner)) { const no = parts.get(bareNo(c.customer_part)); if (no !== undefined) add({ kind: 'call-off', id: c.id, text: no }); }
  }
  const orders = ordersOf(ctx, messageId);
  for (const o of orders) for (const m of o.messages) if (m.messageId !== messageId) add({ kind: 'message', id: m.messageId, text: `${{ order: 'ORDERS', change: 'ORDCHG', answer: 'ORDRSP' }[m.step]} ${m.no}` });
  return { links: [...links.values()], orders };
}

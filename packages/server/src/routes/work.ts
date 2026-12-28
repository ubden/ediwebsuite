/** Call-offs, shipments, labels, invoices and the start page. */
import type { Invoice, Issue, Lang, MatchLine, Shipment } from '@webedi/core';
import type { LabelData, TemplateId } from '@webedi/label';
import { z } from 'zod';
import { callOffDetail, correctShipped, openPositions, resetShipped, retireItem } from '../callOffs.ts';
import { company, getSetting, localNow, takeNumbers } from '../context.ts';
import type { Ctx } from '../context.ts';
import { shipmentPdf } from '../documents.ts';
import { idOf, nothing } from '../router.ts';
import type { Call, Router } from '../router.ts';
import { createInvoice, deleteInvoice, invoiceIssues, invoiceRow, matchInvoice, saveInvoice, sendInvoice } from '../invoices.ts';
import type { InvoiceRow } from '../invoices.ts';
import { printLabels, printers, shipmentLabels } from '../labels.ts';
import { overdueReceipts } from '../messages.ts';
import { needRow } from '../master.ts';
import { buildInvoice } from '../outgoing.ts';
import { boxCount, canCancelAsn, cancelShipment, createEmptyShipment, createShipments, deleteDraft, previewAsn, saveShipment, sendShipment, shipmentIssues, shipmentRow } from '../shipments.ts';
import type { ShipmentRow } from '../shipments.ts';
import { eventsOf, paymentsOf } from '../reports.ts';
import type { InvoiceKey, InvoicePayments, ShipmentEvent } from '../reports.ts';
import { UserError } from '../texts.ts';
import { activeConnection, failure } from './connections.ts';
import type { Failure } from './connections.ts';
import { listItem } from './messages.ts';
import type { MessageListItem } from './messages.ts';

export interface ShipmentListItem { id: number; shipmentNo: string; partnerId: number; partnerName: string; plant: string; unloadingPoint: string; status: ShipmentRow['status']; despatch: string; arrival: string; parts: number; boxes: number; packages: number; grossKg: number; messageId: number | null; messageStatus: string | null; invoiced: boolean; deliveryNotes: string[]; /** What the carrier reported last. */ lastEvent?: ShipmentEvent }
export interface ShipmentDetail extends ShipmentListItem { data: Shipment; issues: Issue[]; asnFormat: string; canNotifyCancel: boolean; sentAt: string | null; events: ShipmentEvent[] }
export interface InvoiceListItem { id: number; direction: 'in' | 'out'; invoiceNo: string; partnerId: number | null; partnerName: string | null; status: string; date: string; dueDate: string | null; currency: string; net: number; gross: number; lines: number; messageId: number | null; messageStatus: string | null; type: string; /** What the payment advices of the customer say. */ payment?: InvoicePayments }
export interface InvoiceDetail extends InvoiceListItem { data: Invoice; issues: Issue[]; match: MatchLine[]; shipments: { id: number; shipmentNo: string }[]; invoiceFormat: string }
export interface Today {
  callOffs: { itemId: number; partnerName: string; customerPart: string; delta: number | null; status: string; at: string }[];
  due: { partnerId: number; partnerName: string; plant: string; parts: number; quantity: number; overdue: number }[];
  week: { date: string; parts: number; quantity: number }[];
  drafts: ShipmentListItem[]; problems: MessageListItem[]; waiting: MessageListItem[]; connections: { id: number; name: string; kind: string; state: string; error: Failure | null }[];
  counts: { messagesToday: number; sentToday: number; labelsToday: number; partners: number; parts: number; connections: number; messages: number };
  setup: { company: boolean; duns: boolean; partner: boolean; connection: boolean; callOff: boolean; parts: boolean };
}

const shipmentSql = `SELECT s.*, p.name AS partner_name, m.status AS message_status, EXISTS (SELECT 1 FROM invoice_shipments i WHERE i.shipment_id = s.id) AS invoiced FROM shipments s JOIN partners p ON p.id = s.partner_id LEFT JOIN messages m ON m.id = s.message_id`;
type ShipmentJoin = ShipmentRow & { partner_name: string; message_status: string | null; invoiced: number };
const count = (u: Shipment['packages']): number => u.reduce((n, x) => n + 1 + count(x.children), 0);
const shipmentItem = (r: ShipmentJoin): ShipmentListItem => {
  const s = JSON.parse(r.data) as Shipment;
  return {
    id: r.id, shipmentNo: r.shipment_no, partnerId: r.partner_id, partnerName: r.partner_name, plant: s.plant ?? '', unloadingPoint: s.unloadingPoint ?? '', status: r.status, despatch: `${s.despatchDate}T${s.despatchTime}`, arrival: s.arrivalDate ? `${s.arrivalDate}T${s.arrivalTime ?? ''}` : '',
    parts: s.items.length, boxes: boxCount(s), packages: count(s.packages), grossKg: s.grossKg ?? 0, messageId: r.message_id, messageStatus: r.message_status, invoiced: r.invoiced === 1, deliveryNotes: [...new Set(s.items.map((i) => i.deliveryNoteNo))],
  };
};
const withEvents = (ctx: Ctx, list: ShipmentListItem[]): ShipmentListItem[] => { const events = eventsOf(ctx, list.filter((s) => s.status !== 'draft')); return list.map((s) => { const lastEvent = events.get(s.id)?.at(-1); return lastEvent ? { ...s, lastEvent } : s; }); };
function shipmentDetail(ctx: Ctx, id: number): ShipmentDetail {
  const r = ctx.db.get<ShipmentJoin>(`${shipmentSql} WHERE s.id = ?`, id);
  if (!r) throw new UserError('not-found', {}, 404);
  const format = ctx.db.get<{ f: string | null }>("SELECT data ->> 'asnFormat' AS f FROM partners WHERE id = ?", r.partner_id)?.f ?? 'none';
  const item = shipmentItem(r); const events = r.status === 'draft' ? [] : eventsOf(ctx, [item]).get(id) ?? [];
  return { ...item, data: JSON.parse(r.data) as Shipment, issues: r.status === 'draft' ? shipmentIssues(ctx, id) : [], asnFormat: format, canNotifyCancel: canCancelAsn(format), sentAt: r.sent_at, events };
}

const invoiceSql = `SELECT i.*, p.name AS partner_name, m.status AS message_status FROM invoices i LEFT JOIN partners p ON p.id = i.partner_id LEFT JOIN messages m ON m.id = i.message_id`;
type InvoiceJoin = InvoiceRow & { partner_name: string | null; message_status: string | null };
const invoiceItem = (r: InvoiceJoin): InvoiceListItem => {
  const i = JSON.parse(r.data) as Invoice;
  return { id: r.id, direction: r.direction, invoiceNo: r.invoice_no, partnerId: r.partner_id, partnerName: r.partner_name, status: r.status, date: i.date, dueDate: i.dueDate ?? null, currency: i.currency, net: i.net, gross: i.gross, lines: i.lines.length, messageId: r.message_id, messageStatus: r.direction === 'out' ? r.message_status : null, type: i.type };
};
const withPayments = (ctx: Ctx, list: InvoiceListItem[]): InvoiceListItem[] => { const paid = paymentsOf(ctx, list.filter((i): i is InvoiceListItem & InvoiceKey => i.status !== 'draft')); return list.map((i) => { const payment = paid.get(i.id); return payment ? { ...i, payment } : i; }); };
function invoiceDetail(ctx: Ctx, id: number): InvoiceDetail {
  const r = ctx.db.get<InvoiceJoin>(`${invoiceSql} WHERE i.id = ?`, id);
  if (!r) throw new UserError('not-found', {}, 404);
  return {
    ...withPayments(ctx, [invoiceItem(r)])[0]!, data: JSON.parse(r.data) as Invoice, issues: r.status === 'sent' ? [] : invoiceIssues(ctx, id), match: r.direction === 'in' ? matchInvoice(ctx, id) : [],
    shipments: ctx.db.all<{ id: number; shipmentNo: string }>('SELECT s.id, s.shipment_no AS "shipmentNo" FROM invoice_shipments i JOIN shipments s ON s.id = i.shipment_id WHERE i.invoice_id = ?', id),
    invoiceFormat: ctx.db.get<{ f: string | null }>("SELECT data ->> 'invoiceFormat' AS f FROM partners WHERE id = ?", r.partner_id)?.f ?? 'none',
  };
}

function today(ctx: Ctx): Today {
  const { date } = localNow(ctx); const start = new Date(`${date}T00:00:00`).toISOString();
  const positions = openPositions(ctx);
  const due = Object.values(Object.groupBy(positions.filter((p) => p.dueNow > 0), (p) => `${p.partnerId}|${p.plant}`)).filter((g) => g !== undefined).map((g) => ({
    partnerId: g[0]!.partnerId, partnerName: g[0]!.partnerName, plant: g[0]!.plant, parts: g.length, quantity: g.reduce((n, p) => n + p.dueNow, 0), overdue: g.filter((p) => p.rows.some((x) => x.open > 0 && x.demand.type !== 'rest' && (x.zone === 'overdue' || (x.shipBy !== undefined && x.shipBy < date)))).length,
  }));
  const week = Array.from({ length: 10 }, (_, i) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10); }).map((day) => {
    const rows = positions.flatMap((p) => p.rows.filter((x) => x.open > 0 && x.demand.period === 'day' && x.shipBy === day).map((x) => ({ key: p.itemId, open: x.open })));
    return { date: day, parts: new Set(rows.map((x) => x.key)).size, quantity: rows.reduce((n, x) => n + x.open, 0) };
  });
  const n = (sql: string, ...p: string[]): number => ctx.db.get<{ n: number }>(sql, ...p)!.n;
  const recent = new Date(ctx.now().getTime() - 3 * 86_400_000).toISOString();
  const itemTimes = new Map(ctx.db.all<{ id: number; at: string }>('SELECT i.id, c.created_at AS at FROM call_off_items i JOIN call_offs c ON c.id = i.call_off_id WHERE i.current = 1 AND c.created_at > ?', recent).map((r) => [r.id, r.at]));
  const own = getSetting<{ name?: string; duns?: string; labelCompanyId?: string }>(ctx, 'company');
  const list = (where: string, limit = 8): MessageListItem[] => ctx.db.all<{ id: number }>(`SELECT id FROM messages WHERE archived = 0 AND ${where} ORDER BY id DESC LIMIT ${limit}`).map((m) => listItem(ctx, m.id));
  return {
    callOffs: positions.filter((p) => itemTimes.has(p.itemId)).map((p) => ({ itemId: p.itemId, partnerName: p.partnerName, customerPart: p.customerPart, delta: p.delta ?? null, status: p.status ?? 'new', at: itemTimes.get(p.itemId)! })).sort((a, b) => b.at.localeCompare(a.at) || Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0)).slice(0, 12),
    due, week, drafts: ctx.db.all<ShipmentJoin>(`${shipmentSql} WHERE s.status = 'draft' ORDER BY s.despatch_date NULLS FIRST, s.id LIMIT 8`).map(shipmentItem),
    problems: list("(status IN ('failed', 'rejected') OR (direction = 'in' AND status = 'attention'))"), waiting: overdueReceipts(ctx).slice(0, 8).map((m) => listItem(ctx, m.id)),
    connections: ctx.db.all<{ id: number; name: string; kind: string; state: string; last_error: string | null }>(`SELECT id, name, kind, state, last_error FROM connections WHERE ${activeConnection('data')} ORDER BY state = 'error' DESC, name`).map((c) => ({ id: c.id, name: c.name, kind: c.kind, state: c.state, error: failure(c.last_error) })),
    counts: {
      messagesToday: n("SELECT count(*) AS n FROM messages WHERE direction = 'in' AND created_at >= ?", start), sentToday: n("SELECT count(*) AS n FROM messages WHERE direction = 'out' AND created_at >= ?", start), labelsToday: n('SELECT coalesce(sum(labels), 0) AS n FROM label_jobs WHERE at >= ?', start),
      partners: n("SELECT count(*) AS n FROM partners WHERE role = 'customer'"), parts: n('SELECT count(*) AS n FROM parts'), connections: n('SELECT count(*) AS n FROM connections'), messages: n('SELECT count(*) AS n FROM messages'),
    },
    setup: { company: Boolean(own.name), duns: Boolean(own.duns ?? own.labelCompanyId), partner: n("SELECT count(*) AS n FROM partners WHERE role = 'customer'") > 0, connection: n('SELECT count(*) AS n FROM connections') > 0, callOff: n('SELECT count(*) AS n FROM call_offs') > 0, parts: n('SELECT count(*) AS n FROM parts') > 0 },
  };
}

const pdf = (c: Call, body: Buffer, name: string): Buffer => { c.reply.header('content-type', 'application/pdf').header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(name)}`); return body; };
const lang = z.enum(['tr', 'en', 'de']);

export function workRoutes(r: Router): void {
  r.get('/api/today', 'viewer', ({ ctx }) => today(ctx));

  // -------------------------------------------------------- call-offs
  r.get('/api/call-offs', 'viewer', ({ ctx, query }) => openPositions(ctx, query.partner ? { partnerId: Number(query.partner) } : {}));
  r.get('/api/call-offs/:id', 'viewer', ({ ctx, params }) => callOffDetail(ctx, idOf(params.id)));
  const itemOf = (ctx: Ctx, id: string | undefined): { partner_id: number; item_key: string } => { const x = ctx.db.get<{ partner_id: number; item_key: string }>('SELECT partner_id, item_key FROM call_off_items WHERE id = ?', idOf(id)); if (!x) throw new UserError('not-found', {}, 404); return x; };
  r.post('/api/call-offs/:id/shipped', 'operator', z.object({ quantity: z.number().min(0), note: z.string().max(300) }), ({ ctx, actor, params, body }) => { const i = itemOf(ctx, params.id); correctShipped(ctx, actor, i.partner_id, i.item_key, body.quantity, body.note); return callOffDetail(ctx, idOf(params.id)); });
  r.post('/api/call-offs/:id/reset', 'operator', z.object({ minus: z.number().positive() }), ({ ctx, actor, params, body }) => { const i = itemOf(ctx, params.id); resetShipped(ctx, actor, i.partner_id, i.item_key, body.minus); return callOffDetail(ctx, idOf(params.id)); });
  r.delete('/api/call-offs/:id', 'operator', ({ ctx, actor, params }) => retireItem(ctx, actor, idOf(params.id)));

  // -------------------------------------------------------- shipments
  r.get('/api/shipments', 'viewer', ({ ctx, query }) => {
    const where: string[] = ['1 = 1']; const p: (string | number)[] = [];
    if (query.status) { where.push('s.status = ?'); p.push(query.status); }
    if (query.partner) { where.push('s.partner_id = ?'); p.push(Number(query.partner)); }
    if (query.q) { where.push('(s.shipment_no LIKE ? OR CAST(s.data AS TEXT) LIKE ? OR p.name LIKE ?)'); p.push(...Array.from({ length: 3 }, () => `%${query.q}%`)); }
    return withEvents(ctx, ctx.db.all<ShipmentJoin>(`${shipmentSql} WHERE ${where.join(' AND ')} ORDER BY s.status = 'draft' DESC, s.id DESC LIMIT 300`, ...p).map(shipmentItem));
  });
  r.post('/api/shipments', 'operator', z.union([z.object({ lines: z.array(z.object({ itemId: z.number().int(), quantity: z.number().min(0) })).max(999) }), z.object({ partnerId: z.number().int(), plant: z.string().max(17).optional() })]),
    ({ ctx, actor, body }) => ({ ids: 'lines' in body ? createShipments(ctx, actor, body.lines) : [createEmptyShipment(ctx, actor, body.partnerId, body.plant)] }));
  r.get('/api/shipments/:id', 'viewer', ({ ctx, params }) => shipmentDetail(ctx, idOf(params.id)));
  r.put('/api/shipments/:id', 'operator', nothing, ({ ctx, actor, params, body }) => { const id = idOf(params.id); saveShipment(ctx, actor, id, body); return shipmentDetail(ctx, id); });
  r.post('/api/shipments/:id/pack', 'operator', z.object({ data: z.unknown(), mixRest: z.boolean() }), ({ ctx, actor, params, body }) => { const id = idOf(params.id); saveShipment(ctx, actor, id, body.data, { mixRest: body.mixRest }); return shipmentDetail(ctx, id); });
  r.delete('/api/shipments/:id', 'operator', ({ ctx, actor, params }) => deleteDraft(ctx, actor, idOf(params.id)));
  r.post('/api/shipments/:id/send', 'operator', nothing, ({ ctx, actor, params }) => sendShipment(ctx, actor, idOf(params.id)));
  r.post('/api/shipments/:id/cancel', 'operator', z.object({ notify: z.boolean() }), ({ ctx, actor, params, body }) => cancelShipment(ctx, actor, idOf(params.id), body.notify));
  r.get('/api/shipments/:id/asn', 'viewer', ({ ctx, params }) => { const b = previewAsn(ctx, idOf(params.id)); return { type: b.type, title: b.title, text: b.text, issues: b.issues }; });
  r.get('/api/shipments/:id/labels', 'viewer', ({ ctx, params }) => shipmentLabels(ctx, idOf(params.id)));
  r.get('/api/shipments/:id/pdf/:kind', 'viewer', async (c) => {
    const { ctx, params, query } = c; const row = shipmentRow(ctx, idOf(params.id)); const kind = params.kind === 'transport' ? 'transport' as const : 'delivery-note' as const;
    const l = lang.safeParse(query.lang).data ?? getSetting<{ documentLang: Lang }>(ctx, 'general').documentLang;
    return pdf(c, await shipmentPdf(ctx, JSON.parse(row.data) as Shipment, kind, l, row.status === 'draft'), `${kind}-${row.shipment_no}.pdf`);
  });

  // -------------------------------------------------------- labels
  const printBody = z.object({
    target: z.enum(['pdf', 'zpl', 'printer']), printer: z.string().optional(), dpi: z.number().optional(), rotate: z.boolean().optional(), lang: lang.optional(), single: z.boolean().optional(), skip: z.number().int().min(0).max(20).optional(),
    shipmentId: z.number().int().optional(), serials: z.array(z.string()).max(20_000).optional(), items: z.array(z.object({ template: z.string(), data: z.record(z.string(), z.unknown()) })).max(2000).optional(),
  });
  r.post('/api/labels/print', 'operator', printBody, async (c) => {
    const { ctx, actor, body, reply } = c; const { serials, items, ...options } = body;
    const wanted = serials && new Set(serials);
    const list = options.shipmentId ? shipmentLabels(ctx, options.shipmentId).filter((x) => !wanted || wanted.has(x.serial)) : (items ?? []).map((i) => ({ template: i.template as TemplateId, data: i.data as unknown as LabelData }));
    const out = await printLabels(ctx, actor, list, options as Parameters<typeof printLabels>[3]);
    reply.header('content-type', out.type).header('content-disposition', `${options.target === 'pdf' ? 'inline' : 'attachment'}; filename="${out.name}"`);
    return out.body;
  });
  r.get('/api/labels/jobs', 'viewer', ({ ctx }) => ctx.db.all('SELECT j.id, j.at, j.user_name, j.template, j.target, j.labels, j.shipment_id, j.reprint, s.shipment_no FROM label_jobs j LEFT JOIN shipments s ON s.id = j.shipment_id ORDER BY j.id DESC LIMIT 100'));
  r.get('/api/labels/printers', 'viewer', ({ ctx }) => printers(ctx));
  r.post('/api/labels/serials', 'operator', z.object({ count: z.number().int().min(1).max(2000) }), ({ ctx, body }) => ctx.db.tx(() => { const list = takeNumbers(ctx, 'serial', body.count); const at = ctx.now().toISOString(); for (const serial of list) ctx.db.insert('serials', { serial, created_at: at }); return list; }));

  r.get('/api/labels/serials/:serial', 'viewer', ({ ctx, params }) => {
    const own = company(ctx); const row = ctx.db.get<{ serial: string; printed: number; created_at: string; shipment_id: number | null; shipment_no: string | null; status: string | null; partner_name: string | null }>(
      'SELECT x.serial, x.printed, x.created_at, x.shipment_id, s.shipment_no, s.status, p.name AS partner_name FROM serials x LEFT JOIN shipments s ON s.id = x.shipment_id LEFT JOIN partners p ON p.id = s.partner_id WHERE x.serial = ?', params.serial ?? '');
    return { ownIds: [own.labelCompanyId, own.duns].filter(Boolean), found: row ?? null };
  });

  // -------------------------------------------------------- invoices
  r.get('/api/invoices', 'viewer', ({ ctx, query }) => {
    const where = ['1 = 1']; const p: (string | number)[] = [];
    if (query.direction) { where.push('i.direction = ?'); p.push(query.direction); }
    if (query.q) { where.push('(i.invoice_no LIKE ? OR CAST(i.data AS TEXT) LIKE ? OR p.name LIKE ?)'); p.push(...Array.from({ length: 3 }, () => `%${query.q}%`)); }
    return withPayments(ctx, ctx.db.all<InvoiceJoin>(`${invoiceSql} WHERE ${where.join(' AND ')} ORDER BY i.status = 'draft' DESC, i.id DESC LIMIT 300`, ...p).map(invoiceItem));
  });
  r.post('/api/invoices', 'operator', z.object({ shipmentIds: z.array(z.number().int()).min(1).max(500) }), ({ ctx, actor, body }) => ({ id: createInvoice(ctx, actor, body.shipmentIds) }));
  r.get('/api/invoices/:id', 'viewer', ({ ctx, params }) => invoiceDetail(ctx, idOf(params.id)));
  r.get('/api/invoices/:id/edi', 'viewer', ({ ctx, params }) => {
    const row = invoiceRow(ctx, idOf(params.id)); const partner = needRow(ctx, 'partners', row.partner_id ?? undefined); const b = buildInvoice(ctx, partner, JSON.parse(row.data) as Invoice, false);
    return { type: b.type, title: b.title, text: b.text, issues: b.issues };
  });
  r.put('/api/invoices/:id', 'operator', nothing, ({ ctx, actor, params, body }) => { const id = idOf(params.id); saveInvoice(ctx, actor, id, body); return invoiceDetail(ctx, id); });
  r.delete('/api/invoices/:id', 'operator', ({ ctx, actor, params }) => deleteInvoice(ctx, actor, idOf(params.id)));
  r.post('/api/invoices/:id/send', 'operator', nothing, ({ ctx, actor, params }) => sendInvoice(ctx, actor, idOf(params.id)));
  r.post('/api/invoices/:id/checked', 'operator', z.object({ checked: z.boolean() }), ({ ctx, params, body }) => { const id = idOf(params.id); if (invoiceRow(ctx, id).direction === 'in') ctx.db.update('invoices', id, { status: body.checked ? 'checked' : 'open' }); ctx.bus.emit('live', { type: 'invoice', id }); return invoiceDetail(ctx, id); });
}

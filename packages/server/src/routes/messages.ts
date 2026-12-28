/** Inbox and outbox. */
import { z } from 'zod';
import { audit, stamp } from '../context.ts';
import type { Ctx } from '../context.ts';
import { idOf, nothing } from '../router.ts';
import type { Router } from '../router.ts';
import { rowOf } from '../master.ts';
import { messageBytes, messageRow, readOptions, receiveFile, reprocess, sendAgain } from '../messages.ts';
import type { MessageReceipt, MessageRow } from '../messages.ts';
import type { JobRow } from '../transport/driver.ts';
import { reportsOf } from '../reports.ts';
import type { OrderHistory, ReportLink } from '../reports.ts';
import { UserError } from '../texts.ts';
import { failure } from './connections.ts';
import type { Failure } from './connections.ts';
import type { Issue } from '@webedi/core';

export interface MessageListItem {
  id: number; direction: 'in' | 'out'; createdAt: string; source: string; partnerId: number | null; partnerName: string | null; connectionId: number | null; connectionName: string | null; fileName: string; size: number;
  format: string; types: string; title: string; ref: string | null; status: string; test: boolean; unread: boolean; archived: boolean; errors: number; warnings: number;
}
export interface MessageDetail extends MessageListItem {
  charset: string | null; interchangeRef: string | null; sender: string | null; recipient: string | null; issues: Issue[]; receipts: MessageReceipt[]; relatedId: number | null;
  documents: { id: number; type: string; ref: string | null; kind: string; data: unknown }[]; readOptions: object; links: ReportLink[]; /** For orders and their changes. */ orders: OrderHistory[];
  job: { status: string; attempts: number; runAt: string; error: Failure | null } | null;
}
const listed = `SELECT m.*, p.name AS partner_name, c.name AS connection_name FROM messages m LEFT JOIN partners p ON p.id = m.partner_id LEFT JOIN connections c ON c.id = m.connection_id`;
type Listed = MessageRow & { partner_name: string | null; connection_name: string | null };
const item = (m: Listed): MessageListItem => {
  const issues = JSON.parse(m.issues) as Issue[];
  return {
    id: m.id, direction: m.direction, createdAt: m.created_at, source: m.source, partnerId: m.partner_id, partnerName: m.partner_name, connectionId: m.connection_id, connectionName: m.connection_name, fileName: m.file_name, size: m.size, format: m.format, types: m.types,
    title: m.title, ref: m.ref, status: m.status, test: m.test === 1, unread: m.direction === 'in' && m.read_at === null, archived: m.archived === 1, errors: issues.filter((i) => i.severity === 'error').length, warnings: issues.filter((i) => i.severity === 'warning').length,
  };
};
export const listItem = (ctx: Ctx, id: number): MessageListItem => item(ctx.db.get<Listed>(`${listed} WHERE m.id = ?`, id)!);

export function messageRoutes(r: Router): void {
  r.get('/api/messages', 'viewer', ({ ctx, query }) => {
    const where: string[] = []; const params: (string | number)[] = [];
    const add = (sql: string, ...v: (string | number)[]): void => { where.push(sql); params.push(...v); };
    if (query.direction === 'in' || query.direction === 'out') add('m.direction = ?', query.direction);
    if (query.partner) add('m.partner_id = ?', Number(query.partner));
    if (query.status) { const list = query.status.split(','); add(`m.status IN (${list.map(() => '?').join(', ')})`, ...list); }
    if (query.type) add("(', ' || m.types || ',') LIKE ?", `%, ${query.type},%`);
    if (query.q) { const q = `%${query.q}%`; add('(m.ref LIKE ? OR m.file_name LIKE ? OR m.interchange_ref LIKE ? OR m.types LIKE ? OR p.name LIKE ? OR m.id IN (SELECT d.message_id FROM documents d WHERE CAST(d.data AS TEXT) LIKE ?))', q, q, q, q, q, q); }
    add('m.archived = ?', query.archived === '1' ? 1 : 0);
    const size = 50; const page = Math.max(0, Number(query.page) || 0); const cond = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const total = ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM messages m LEFT JOIN partners p ON p.id = m.partner_id ${cond}`, ...params)!.n;
    return { total, pageSize: size, items: ctx.db.all<Listed>(`${listed} ${cond} ORDER BY m.id DESC LIMIT ? OFFSET ?`, ...params, size, page * size).map(item) };
  });

  r.get('/api/messages/:id', 'viewer', ({ ctx, params, user }) => {
    const id = idOf(params.id); const m = messageRow(ctx, id);
    if (m.direction === 'in' && m.read_at === null && user) { ctx.db.update('messages', id, { read_at: stamp(ctx) }); ctx.bus.emit('live', { type: 'message', id }); }
    const reports = reportsOf(ctx, id);
    const links: MessageDetail['links'] = [
      ...reports.links,
      ...ctx.db.all<{ id: number; t: string }>('SELECT id, shipment_no AS t FROM shipments WHERE message_id = ?', id).map((x) => ({ kind: 'shipment' as const, id: x.id, text: x.t })),
      ...ctx.db.all<{ id: number; t: string }>('SELECT id, invoice_no AS t FROM invoices WHERE message_id = ?', id).map((x) => ({ kind: 'invoice' as const, id: x.id, text: x.t })),
      ...ctx.db.all<{ id: number; t: string }>('SELECT i.id, i.customer_part AS t FROM call_off_items i JOIN call_offs c ON c.id = i.call_off_id WHERE c.message_id = ? ORDER BY i.id LIMIT 200', id).map((x) => ({ kind: 'call-off' as const, id: x.id, text: x.t })),
      ...ctx.db.all<{ id: number; t: string }>('SELECT id, types AS t FROM messages WHERE id = ? OR related_id = ?', m.related_id ?? 0, id).map((x) => ({ kind: 'message' as const, id: x.id, text: x.t })),
    ];
    const job = ctx.db.get<JobRow>("SELECT * FROM jobs WHERE message_id = ? AND kind = 'send' ORDER BY id DESC LIMIT 1", id);
    return {
      ...listItem(ctx, id), charset: m.charset, interchangeRef: m.interchange_ref, sender: m.sender, recipient: m.recipient, issues: JSON.parse(m.issues), receipts: JSON.parse(m.receipts), relatedId: m.related_id, links, orders: reports.orders,
      documents: ctx.db.all<{ id: number; type: string; ref: string | null; kind: string; data: string }>('SELECT id, type, ref, kind, data FROM documents WHERE message_id = ? ORDER BY seq, id', id).map((d) => ({ ...d, data: JSON.parse(d.data) as unknown })),
      readOptions: { ...readOptions(rowOf(ctx, 'partners', m.partner_id ?? undefined)?.data), ...(m.charset && m.direction === 'out' ? { charset: m.charset } : {}) },
      job: job ? { status: job.status, attempts: job.attempts, runAt: job.run_at, error: failure(job.last_error) } : null,
    } satisfies MessageDetail;
  });
  r.get('/api/messages/:id/content', 'viewer', ({ ctx, params, query, reply }) => {
    const m = messageRow(ctx, idOf(params.id));
    // Always as a download type: a file from outside must never run as a page of this program.
    reply.header('content-type', 'application/octet-stream').header('content-disposition', `${query.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(m.file_name)}`);
    return messageBytes(ctx, m);
  });

  /** Files as multipart form data, or one file as the body with its name in the query. */
  r.app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: 500 * 1024 * 1024 }, (_req, body, done) => { done(null, body); });
  r.post('/api/messages', 'operator', nothing, async ({ ctx, actor, req, query, user }) => {
    const source = user ? 'upload' : 'api'; const partner = query.partner ? { partnerId: Number(query.partner) } : {}; const results = [];
    if (req.isMultipart()) {
      for await (const part of req.files()) {
        const bytes = await part.toBuffer();
        if (bytes.length > 0) results.push({ fileName: part.filename, ...receiveFile(ctx, actor, { bytes, fileName: part.filename, source, ...partner }) });
      }
    } else if (Buffer.isBuffer(req.body) && req.body.length > 0) results.push({ fileName: query.name ?? 'upload.edi', ...receiveFile(ctx, actor, { bytes: req.body, fileName: query.name ?? 'upload.edi', source, ...partner }) });
    if (results.length === 0) throw new UserError('no-file');
    return results;
  });
  r.post('/api/messages/:id/reprocess', 'operator', z.object({ partnerId: z.number().int().optional() }), ({ ctx, actor, params, body }) => listItem(ctx, reprocess(ctx, actor, idOf(params.id), body.partnerId).id));
  r.post('/api/messages/:id/send', 'operator', nothing, ({ ctx, actor, params }) => listItem(ctx, sendAgain(ctx, actor, idOf(params.id)).id));
  r.post('/api/messages/:id/hold', 'operator', nothing, ({ ctx, actor, params }) => {
    const id = idOf(params.id);
    if (ctx.db.run("UPDATE jobs SET status = 'held' WHERE message_id = ? AND kind = 'send' AND status = 'waiting'", id) > 0) { ctx.db.update('messages', id, { status: 'held' }); audit(ctx, actor, 'hold', 'message', id); ctx.bus.emit('live', { type: 'message', id }); }
    return listItem(ctx, id);
  });
  r.post('/api/messages/archive', 'operator', z.object({ ids: z.array(z.number().int()).max(1000), archived: z.boolean() }), ({ ctx, actor, body }) => {
    ctx.db.tx(() => { for (const id of body.ids) { ctx.db.update('messages', id, { archived: body.archived, ...(body.archived ? { read_at: stamp(ctx) } : {}) }); audit(ctx, actor, body.archived ? 'archive' : 'unarchive', 'message', id); } });
    ctx.bus.emit('live', { type: 'message', id: body.ids[0] ?? 0 });
  });
}

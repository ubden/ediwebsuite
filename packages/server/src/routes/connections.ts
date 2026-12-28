/** Connections, certificates, background jobs and live events. */
import { z } from 'zod';
import { audit, stamp } from '../context.ts';
import { deleteCertificate, exportCertificate, generateOwnCertificate, importCertificate, listCertificates, renameCertificate } from '../certificates.ts';
import { idOf, nothing } from '../router.ts';
import type { Router } from '../router.ts';
import { needRow, saveRow, shown } from '../master.ts';
import { parameterSheet } from '../sheet.ts';
import { certificateId } from '@webedi/protocols';
import { netText, stepText } from '../netTexts.ts';
import { pollNow, signInRefused, testConnection, wakeQueue } from '../queue.ts';
import type { L10n } from '@webedi/core';

/** A failure with its explanation. */
/** In SQL. The one database gives 0 for a switch that is off, the other one `false`. */
export const activeConnection = (data: string): string => `coalesce(CAST(${data} ->> 'active' AS TEXT), '1') NOT IN ('0', 'false')`;

export interface Failure { code: string; detail: string; text: L10n }
export const failure = (json: unknown): Failure | null => { if (typeof json !== 'string' || json === '') return null; const e = JSON.parse(json) as { code: string; detail: string }; return { ...e, text: netText(e.code, { detail: e.detail }) }; };
export interface LogLine { id: number; at: string; session: string | null; level: string; step: string; code: string; detail: string | null; stepText: L10n; text: L10n }
export interface ConnectionState { id: number; name: string; kind: string; partnerId: number | null; partnerName: string | null; active: boolean; state: 'unknown' | 'ok' | 'error'; lastOkAt: string | null; lastErrorAt: string | null; lastError: Failure | null; nextPollAt: string | null; /** Nothing is fetched until somebody corrects the sign-in. */ paused: boolean; waiting: number; failed: number }
export interface JobItem { id: number; kind: string; connectionId: number; connectionName: string; messageId: number | null; messageTitle: string | null; status: string; attempts: number; runAt: string; createdAt: string; lastError: Failure | null }

export function connectionRoutes(r: Router): void {
  r.get('/api/connections', 'viewer', ({ ctx }) => ctx.db.all<Record<string, string | number | null>>(`SELECT c.id, c.name, c.kind, c.state, c.last_ok_at, c.last_error_at, c.last_error, c.next_poll_at, c.data ->> 'partnerId' AS partner_id, ${activeConnection('c.data')} AS active, p.name AS partner_name,
    (SELECT count(*) FROM jobs j WHERE j.connection_id = c.id AND j.status IN ('waiting', 'running')) AS waiting, (SELECT count(*) FROM jobs j WHERE j.connection_id = c.id AND j.status = 'failed') AS failed
    FROM connections c LEFT JOIN partners p ON p.id = CAST(c.data ->> 'partnerId' AS INTEGER) ORDER BY lower(c.name)`).map((c) => ({
    id: c.id, name: c.name, kind: c.kind, partnerId: c.partner_id === null ? null : Number(c.partner_id), partnerName: c.partner_name, active: Number(c.active) !== 0, state: c.state, lastOkAt: c.last_ok_at, lastErrorAt: c.last_error_at,
    lastError: failure(c.last_error), nextPollAt: c.next_poll_at, paused: signInRefused(ctx, c.id as number), waiting: c.waiting, failed: c.failed,
  })));
  r.get('/api/listeners', 'viewer', ({ ctx }) => (ctx.listeners?.() ?? []).map((x) => ({ ...x, ...(x.strangers ? { strangers: x.strangers.map((s) => ({ ...s, text: netText(s.code, { detail: s.detail }) })) } : {}), ...(x.error ? { error: { ...x.error, text: netText(x.error.code, { detail: x.error.detail }) } } : {}) })));
  r.get('/api/connections/:id/log', 'viewer', ({ ctx, params, query }) => ctx.db.all('SELECT id, at, session, level, step, code, detail FROM connection_log WHERE connection_id = ? AND id < ? ORDER BY id DESC LIMIT 200', idOf(params.id), Number(query.before) || Number.MAX_SAFE_INTEGER).map((r) => { const x = r as { step: string; code: string }; return { ...x, stepText: stepText(x.step), text: netText(x.code) }; }));
  r.post('/api/connections/:id/test', 'operator', nothing, ({ ctx, actor, params }) => { const id = idOf(params.id); needRow(ctx, 'connections', id); audit(ctx, actor, 'test', 'connections', id); return testConnection(ctx, id).then((steps) => steps.map((s) => ({ ...s, stepText: stepText(s.step), text: netText(s.code) }))); });
  r.get('/api/connections/:id/sheet', 'viewer', ({ ctx, params }) => parameterSheet(ctx, idOf(params.id)));
  // The test has shown a server or a certificate nobody knew. An administrator has compared it and accepts it.
  r.post('/api/connections/:id/accept', 'admin', z.object({ field: z.enum(['hostKey', 'peerCertificate']), value: z.string().min(1).max(20_000) }), async ({ ctx, actor, params, body }) => {
    const id = idOf(params.id); await ctx.secrets.ready; const old = shown('connections', needRow(ctx, 'connections', id)).data;
    if (body.field === 'hostKey') { saveRow(ctx, actor, 'connections', id, { ...old, hostKey: body.value }); return; }
    const der = new Uint8Array(Buffer.from(body.value, 'base64')); const known = ctx.db.get<{ id: number }>("SELECT id FROM certificates WHERE kind <> 'own' AND sha256 = ?", certificateId(der));
    const certificate = known ?? await importCertificate(ctx, actor, { name: `${old.name} TLS`.slice(0, 60), kind: 'partner', partnerId: old.partnerId as number | undefined, file: body.value });
    saveRow(ctx, actor, 'connections', id, 'serverCertificateIds' in old || old.kind === 'oftp2' ? { ...old, serverCertificateIds: [...new Set([...((old.serverCertificateIds as number[] | undefined) ?? []), certificate.id])] } : { ...old, serverCertificateId: certificate.id });
  });
  r.post('/api/connections/:id/poll', 'operator', nothing, ({ ctx, params }) => { needRow(ctx, 'connections', idOf(params.id)); pollNow(ctx, idOf(params.id)); });

  r.get('/api/jobs', 'viewer', ({ ctx, query }) => ctx.db.all<Record<string, string | number | null>>(`SELECT j.*, c.name AS connection_name, m.types || ' ' || coalesce(m.ref, '') AS message_title FROM jobs j JOIN connections c ON c.id = j.connection_id LEFT JOIN messages m ON m.id = j.message_id
    WHERE j.status ${query.all ? "IN ('waiting', 'running', 'failed', 'held', 'done')" : "IN ('waiting', 'running', 'failed', 'held')"} ORDER BY j.id DESC LIMIT 200`).map((j) => ({
    id: j.id, kind: j.kind, connectionId: j.connection_id, connectionName: j.connection_name, messageId: j.message_id, messageTitle: j.message_title, status: j.status, attempts: j.attempts, runAt: j.run_at, createdAt: j.created_at, lastError: failure(j.last_error),
  })));
  r.post('/api/jobs/:id/retry', 'operator', nothing, ({ ctx, actor, params }) => {
    const id = idOf(params.id);
    if (ctx.db.run("UPDATE jobs SET status = 'waiting', run_at = ?, attempts = 0, done_at = NULL WHERE id = ? AND status IN ('failed', 'held', 'waiting')", stamp(ctx), id) > 0) {
      ctx.db.run("UPDATE messages SET status = 'queued' WHERE id = (SELECT message_id FROM jobs WHERE id = ? AND kind = 'send')", id);
      audit(ctx, actor, 'retry', 'job', id); ctx.bus.emit('live', { type: 'job' }); wakeQueue(ctx);
    }
  });
  r.delete('/api/jobs/:id', 'operator', ({ ctx, actor, params }) => {
    const id = idOf(params.id);
    ctx.db.run("UPDATE messages SET status = 'failed' WHERE id = (SELECT message_id FROM jobs WHERE id = ? AND kind = 'send') AND status = 'queued'", id);
    ctx.db.run("DELETE FROM jobs WHERE id = ? AND status <> 'running'", id);
    audit(ctx, actor, 'delete', 'job', id); ctx.bus.emit('live', { type: 'job' });
  });

  // -------------------------------------------------------- certificates
  r.get('/api/certificates', 'viewer', ({ ctx }) => listCertificates(ctx));
  r.post('/api/certificates/generate', 'admin', z.object({ name: z.string().min(1).max(60), commonName: z.string().min(1).max(64), years: z.number().int().min(1).max(10), dnsNames: z.array(z.string().max(200)).max(20), keyBits: z.union([z.literal(2048), z.literal(3072), z.literal(4096)]) }), ({ ctx, actor, body }) => generateOwnCertificate(ctx, actor, body));
  r.post('/api/certificates/import', 'admin', z.object({ name: z.string().min(1).max(60), kind: z.enum(['own', 'partner', 'ca']), partnerId: z.number().int().optional(), file: z.string().max(2_000_000), key: z.string().max(200_000).optional(), password: z.string().max(200).optional() }), ({ ctx, actor, body }) => importCertificate(ctx, actor, body));
  r.put('/api/certificates/:id', 'admin', z.object({ name: z.string().min(1).max(60), partnerId: z.number().int().nullable() }), ({ ctx, actor, params, body }) => renameCertificate(ctx, actor, idOf(params.id), body));
  r.get('/api/certificates/:id/file', 'viewer', ({ ctx, params, query, reply }) => {
    const f = exportCertificate(ctx, idOf(params.id), query.form === 'csr' ? 'csr' : query.form === 'der' ? 'der' : 'pem');
    reply.header('content-type', 'application/octet-stream').header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    return f.body;
  });
  r.delete('/api/certificates/:id', 'admin', ({ ctx, actor, params }) => deleteCertificate(ctx, actor, idOf(params.id)));

  // -------------------------------------------------------- live events
  r.get('/api/events', 'viewer', ({ ctx, req, reply }) => {
    reply.hijack();
    const { raw } = reply;
    raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    raw.write('retry: 3000\n\n');
    const send = (e: unknown): void => { raw.write(`data: ${JSON.stringify(e)}\n\n`); };
    const beat = setInterval(() => { raw.write(': beat\n\n'); }, 25_000);
    ctx.bus.on('live', send);
    req.raw.on('close', () => { clearInterval(beat); ctx.bus.off('live', send); });
  });
}

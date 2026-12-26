/** Tells another program what happened, or hands it the EDI files, with a plain POST. */
import { createHmac, randomUUID } from 'node:crypto';
import { request as plain } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { request as secure } from 'node:https';
import type { Ctx } from '../context.ts';
import { rowOf } from '../master.ts';
import { messageBytes, messageRow } from '../messages.ts';
import type { MessageRow } from '../messages.ts';
import { TransportError } from './driver.ts';
import type { Driver, JobRow, Open, Outcome } from './driver.ts';
import { failed, fixed, reach, reportError, tlsOptions, withoutSecrets } from './remote.ts';

function address(c: Open): URL {
  try { const u = new URL(String(c.config.url)); if (/^https?:$/.test(u.protocol)) return u; } catch { /* the same as a wrong protocol */ }
  throw new TransportError('as2.url-invalid', c.name, false);
}
const portOf = (u: URL): number => Number(u.port || (u.protocol === 'https:' ? 443 : 80));
const hostOf = (u: URL): string => u.hostname.replace(/^\[|\]$/g, '');
/** Header fields can only hold plain characters. */
const plainText = (s: string): string => s.toWellFormed().replace(/[^\x20-\x7e]+/gu, encodeURIComponent);

interface Answer { status: number; text: string }
function post(ctx: Ctx, c: Open, body: Uint8Array, headers: Record<string, string>): Promise<Answer> {
  const url = address(c); const at = String(Math.floor(ctx.now().getTime() / 1000)); const secret = c.config.signSecret as string | undefined; const { auth, user, password } = c.config;
  const all: Record<string, string> = {
    'User-Agent': 'WebEDI-Suite', Accept: '*/*', 'Content-Length': String(body.length), ...headers, 'X-WebEDI-Timestamp': at,
    ...(auth === 'basic' ? { Authorization: `Basic ${Buffer.from(`${String(user ?? '')}:${String(password ?? '')}`).toString('base64')}` } : auth === 'bearer' ? { Authorization: `Bearer ${String(password ?? '')}` } : {}),
    ...(secret ? { 'X-WebEDI-Signature': `sha256=${createHmac('sha256', secret).update(`${at}.`).update(body).digest('hex')}` } : {}),
  };
  return new Promise<Answer>((yes, no) => {
    const options = { method: 'POST', headers: all, agent: false as const };
    const answered = (r: IncomingMessage): void => {
      const parts: Buffer[] = []; let size = 0;
      const finish = (): void => { clearTimeout(timer); yes({ status: r.statusCode ?? 0, text: Buffer.concat(parts).toString('utf8') }); req.destroy(); };
      r.on('data', (b: Buffer) => { parts.push(b.subarray(0, 8192 - size)); size += b.length; if (size >= 8192) finish(); }).on('end', finish).on('error', finish);
    };
    const req = url.protocol === 'https:' ? secure(url, { ...tlsOptions(ctx, c, hostOf(url)), ...options }, answered) : plain(url, options, answered);
    const timer = setTimeout(() => { req.destroy(new TransportError('net.timeout', 'no answer within 30 s')); }, 30_000);
    req.on('error', (e) => { clearTimeout(timer); no(e); });
    req.end(body);
  });
}
function outcome(c: Open, a: Answer): Outcome {
  // Shortened last: half a password would not be recognised as one.
  const detail = withoutSecrets(c, `HTTP ${a.status} ${a.text}`).slice(0, 300);
  if (a.status >= 200 && a.status < 300) return { ok: true, state: 'sent', text: `HTTP ${a.status}` };
  if ([408, 425, 429].includes(a.status) || a.status >= 500) return { ok: false, code: 'net.http-busy', detail, retry: true };
  return { ok: false, code: a.status < 400 ? 'net.http-redirect' : a.status === 401 || a.status === 403 ? 'net.sign-in' : a.status === 404 || a.status === 410 ? 'net.http-not-found' : 'net.http-refused', detail, retry: false };
}

// ------------------------------------------------------------ content

function messageInfo(ctx: Ctx, m: MessageRow): Record<string, unknown> {
  const partner = m.partner_id ? rowOf(ctx, 'partners', m.partner_id) : undefined;
  return { id: m.id, direction: m.direction, fileName: m.file_name, format: m.format, types: m.types, ref: m.ref, partner: partner ? { id: partner.id, name: partner.data.name } : null, status: m.status, issues: JSON.parse(m.issues) as unknown };
}
function payload(ctx: Ctx, job: JobRow): { event: string; body: Uint8Array } {
  const { event, id } = JSON.parse(job.data) as { event: string; id: number }; const common = { event, id, at: job.created_at };
  let content: Record<string, unknown>;
  if (event === 'shipment.sent') {
    const s = ctx.db.get<{ data: string; message_id: number | null }>('SELECT data, message_id FROM shipments WHERE id = ?', id);
    if (!s) throw new TransportError('net.failed', `shipment ${id} does not exist any more`, false);
    content = { shipment: { ...(JSON.parse(s.data) as object), id, messageId: s.message_id } };
  } else {
    if (!ctx.db.get('SELECT 1 FROM messages WHERE id = ?', id)) throw new TransportError('net.failed', `message ${id} does not exist any more`, false);
    const m = messageRow(ctx, id);
    content = event === 'message.status' ? { message: { ...messageInfo(ctx, m), receipts: JSON.parse(m.receipts) as unknown } } : {
      message: messageInfo(ctx, m),
      documents: ctx.db.all<{ type: string; ref: string | null; kind: string; data: string }>('SELECT type, ref, kind, data FROM documents WHERE message_id = ? ORDER BY seq, id', id).map((d) => ({ ...d, data: JSON.parse(d.data) as unknown })),
    };
  }
  return { event, body: Buffer.from(JSON.stringify({ ...common, ...content })) };
}

/** The other side does not answer at all: the next event would only wait for the same time. */
const unreachable = /^net\.(dns|refused|timeout|certificate.*|tls)$/;
export const webhook: Driver = {
  async send(ctx, c, jobs) {
    const out = new Map<number, Outcome>();
    for (const { job, message } of jobs) {
      let o: Outcome;
      try {
        const isFile = job.kind === 'send'; const p = isFile ? { event: 'file', body: messageBytes(ctx, message) } : payload(ctx, job);
        o = outcome(c, await post(ctx, c, p.body, {
          'Content-Type': isFile ? 'application/octet-stream' : 'application/json; charset=utf-8', 'X-WebEDI-Event': p.event, 'X-WebEDI-Delivery': fixed(ctx, job, 'delivery', randomUUID),
          ...(isFile ? { 'X-WebEDI-File-Name': encodeURIComponent(message.file_name.toWellFormed()), 'X-WebEDI-Type': plainText(message.types), 'X-WebEDI-Ref': plainText(message.ref ?? '') } : {}),
        }));
        if (o.ok) o.text = `${p.event} ${isFile ? message.file_name : String((JSON.parse(job.data) as { id: number }).id)}, ${o.text ?? ''}`;
      } catch (e) { o = failed(c, e); }
      out.set(job.id, o);
      if (!o.ok && unreachable.test(o.code)) { for (const j of jobs) if (!out.has(j.job.id)) out.set(j.job.id, o); break; }
    }
    return out;
  },
  async test(ctx, c, report) {
    let url: URL;
    try { url = address(c); } catch (e) { reportError(c, report, 'config', e); return; }
    const socket = await reach(c, hostOf(url), portOf(url), report);
    if (!socket) return;
    socket.destroy();
    try {
      const o = outcome(c, await post(ctx, c, Buffer.from(JSON.stringify({ event: 'ping', at: ctx.now().toISOString() })), { 'Content-Type': 'application/json; charset=utf-8', 'X-WebEDI-Event': 'ping', 'X-WebEDI-Delivery': randomUUID() }));
      report(url.protocol === 'https:' ? { step: 'tls', state: 'ok', code: 'tls-ok' } : { step: 'tls', state: 'warning', code: 'net.not-encrypted' });
      report(o.ok ? { step: 'answer', state: 'ok', code: 'event-accepted', detail: o.text ?? '' } : { step: 'answer', state: 'error', code: o.code, detail: o.detail });
    } catch (e) { const t = failed(c, e); if (!t.ok) report({ step: /tls|certificate/.test(t.code) ? 'tls' : 'answer', state: 'error', code: t.code, detail: t.detail }); }
  },
};

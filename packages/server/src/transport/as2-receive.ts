/** The AS2 port: takes messages and late receipts (MDN) of partners. A receipt goes out only after the file is stored. */
import { randomUUID } from 'node:crypto';
import * as http from 'node:http';
import * as https from 'node:https';
import type { Socket } from 'node:net';
import { As2Error, buildMdn, kindOfAs2, parseAs2Message, parseMdn, readAs2Envelope, readRequestBody, toPem } from '@webedi/protocols';
import type { As2Envelope, As2Problem, As2Received, Identity, Mdn } from '@webedi/protocols';
import { certificatesOf, ownIdentity } from '../certificates.ts';
import { stamp, system } from '../context.ts';
import type { Ctx } from '../context.ts';
import { rowsOf } from '../master.ts';
import { addReceipt, messageRow, receiveFile } from '../messages.ts';
import { connectionState, finishJob } from '../queue.ts';
import { bareId, judgeMdn, readMdn, sendMdn } from './as2.ts';
import type { As2Settings, AsyncMdn, SentAs2 } from './as2.ts';
import { guarded } from './as2-guard.ts';
import { findTransfer, maxBytes, noteStranger, otherIdentities, seldom, settingsOf, settleJobs, signerValidity } from './as2-oftp2-common.ts';
import { logStep, openConnection } from './driver.ts';
import type { JobRow, LogEntry, Open } from './driver.ts';

type Headers = http.IncomingHttpHeaders;
interface Answer { status: number; headers?: Record<string, string>; body?: Buffer | string; /** To do when the answer is on its way. */ after?: () => Promise<void> }
interface StoredMdn { headers: Record<string, string>; body: string; asyncUrl?: string }

const text = (status: number, body: string): Answer => ({ status, headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: `${body}\n` });
const nothing: Answer = { status: 200 };

/** Identifiers are compared exactly, only blanks around them do not count. */
function connectionFor(ctx: Ctx, e: As2Envelope): Open | undefined {
  const row = rowsOf(ctx, 'connections').sort((a, b) => a.id - b.id).find((c) => c.data.kind === 'as2' && c.data.active !== false && String(c.data.localId).trim() === e.to.trim() && String(c.data.remoteId).trim() === e.from.trim());
  return row && openConnection(ctx, row);
}

/** The MDN for this request. Without a certificate of ours it goes out unsigned, which is better than none. */
function answerFor(ctx: Ctx, c: Open, log: (e: LogEntry) => void, r: As2Received, own: (Identity & { chain: Uint8Array[] }) | undefined): StoredMdn | undefined {
  if (!r.mdnRequest.requested) return undefined;
  if (r.mdnRequest.signed && !own) log({ level: 'warning', step: 'receipt', code: 'as2.mdn-identity-missing' });
  const mdn: Mdn = buildMdn({ request: r, signed: r.mdnRequest.signed && own !== undefined, ...(own ? { identity: own, chain: own.chain } : {}) });
  return { headers: mdn.headers, body: mdn.body.toString('base64'), ...(mdn.asyncUrl ? { asyncUrl: mdn.asyncUrl } : {}) };
}
/** Hands the MDN over: as the answer, or in the background to the address the sender has named. */
function deliver(ctx: Ctx, c: Open, log: (e: LogEntry) => void, mdn: StoredMdn, messageId: number | undefined): Answer {
  if (!mdn.asyncUrl) { log({ level: 'info', step: 'receipt', code: 'as2.mdn-sent', detail: 'HTTP' }); return { status: 200, headers: mdn.headers, body: Buffer.from(mdn.body, 'base64') }; }
  try { guarded(new URL(mdn.asyncUrl), settingsOf<As2Settings>(c).url); } catch (e) { log({ level: 'error', step: 'receipt', code: 'as2.async-url-refused', detail: `${mdn.asyncUrl.slice(0, 200)}: ${(e as Error).message}` }); return nothing; }
  const data: AsyncMdn = { mdn: { url: mdn.asyncUrl, headers: mdn.headers, body: mdn.body } };
  // The first try is ours. If it fails, or the program ends, the queue goes on with it.
  const id = ctx.db.insert('jobs', { kind: 'receipt', connection_id: c.id, message_id: messageId, status: 'running', run_at: stamp(ctx), created_at: stamp(ctx), data: JSON.stringify(data) });
  return { ...nothing, after: async () => { const job = ctx.db.get<JobRow>('SELECT * FROM jobs WHERE id = ?', id); if (job) finishJob(ctx, job, await sendMdn(ctx, c, job)); } };
}

function takeMessage(ctx: Ctx, c: Open, log: (e: LogEntry) => void, e: As2Envelope, headers: Headers, body: Buffer): Answer {
  const s = settingsOf<As2Settings>(c);
  const known = e.messageId ? ctx.db.get<{ message_id: number | null; data: string }>('SELECT message_id, data FROM seen WHERE connection_id = ? AND key = ?', c.id, e.dedupKey) : undefined;
  if (known) {
    log({ level: 'info', step: 'file', code: 'duplicate', detail: e.messageId });
    const { mdn } = JSON.parse(known.data) as { mdn?: StoredMdn };
    return mdn ? ctx.db.tx(() => deliver(ctx, c, log, mdn, known.message_id ?? undefined)) : nothing;
  }
  const own = ownIdentity(ctx, s.ownCertificateId); const trusted = certificatesOf(ctx, s.partnerCertificateIds);
  const parse = (identities: Identity[]): As2Received => parseAs2Message(headers, body, { identities, trusted, requireSigned: s.requireSigned, requireEncrypted: s.requireEncrypted, maxBytes: maxBytes(ctx) });
  let r = parse(own ? [own] : []);
  if (r.error?.code === 'decryption-failed' || r.error?.code === 'no-recipient') {
    const again = parse(otherIdentities(ctx, s.ownCertificateId));
    if (again.error?.code !== r.error.code) { r = again; log({ level: 'warning', step: 'file', code: 'as2.old-certificate' }); }
  }
  const validity = r.error ? undefined : signerValidity(ctx, r.signer, s.partnerCertificateIds);
  if (validity?.refuse) r = { ...r, error: { code: 'signer-expired', detail: validity.detail, disposition: { status: 'processed', modifier: 'error', text: 'authentication-failed' } } };
  else if (validity) log({ level: 'warning', step: 'file', code: 'partner-certificate-expired', detail: validity.detail });
  if (!r.error && r.payload!.length === 0) r = { ...r, error: { code: 'message-malformed', detail: 'The message is empty', disposition: { status: 'processed', modifier: 'error', text: 'unexpected-processing-error' } } };

  if (r.error) return refuse(ctx, c, log, r, r.error, own);
  const answer = ctx.db.tx(() => {
    const got = receiveFile(ctx, system, { bytes: r.payload!, fileName: r.filename ?? 'message.edi', source: 'as2', connectionId: c.id, ...(c.partnerId ? { partnerId: c.partnerId } : {}) });
    const mdn = answerFor(ctx, c, log, r, own);
    ctx.db.insert('seen', { connection_id: c.id, key: r.dedupKey, at: stamp(ctx), message_id: got.id, data: JSON.stringify(mdn ? { mdn } : {}) });
    const how = [r.signed && 'signed', r.encrypted && 'encrypted', r.compressed && 'compressed'].filter(Boolean).join(', ') || 'plain';
    log({ level: 'info', step: 'file', code: got.duplicate ? 'duplicate' : 'received', detail: `${r.filename ?? r.messageId} (${how})` });
    if (r.attachments.length > 0) log({ level: 'warning', step: 'file', code: 'as2.attachments', detail: r.attachments.map((a) => a.filename ?? a.contentType).join(', ') });
    return mdn ? deliver(ctx, c, log, mdn, got.id) : nothing;
  });
  connectionState(ctx, c.id);
  return answer;
}
/** Not remembered as received: after a correction on either side the same message may come again. */
function refuse(ctx: Ctx, c: Open, log: (e: LogEntry) => void, r: As2Received, error: As2Problem, own: (Identity & { chain: Uint8Array[] }) | undefined): Answer {
  const code = error.code === 'signer-expired' ? 'partner-certificate-expired' : `as2.${error.code}`;
  log({ level: 'error', step: 'file', code, detail: error.detail });
  connectionState(ctx, c.id, { code, detail: error.detail });
  const mdn = answerFor(ctx, c, log, r, own);
  // Without a receipt the status is the only way to tell the sender.
  return mdn ? deliver(ctx, c, log, mdn, undefined) : text(400, 'The message could not be processed.');
}

function takeMdn(ctx: Ctx, c: Open, log: (e: LogEntry) => void, headers: Headers, body: Buffer): Answer {
  const s = settingsOf<As2Settings>(c);
  const first = parseMdn(headers, body, { trusted: certificatesOf(ctx, s.partnerCertificateIds) });
  const t = first.originalMessageId ? findTransfer<SentAs2>(ctx, c.id, bareId(first.originalMessageId)) : undefined;
  if (!t) {
    log({ level: 'warning', step: 'receipt', code: first.originalMessageId || !first.error ? 'as2.mdn-unknown' : `as2.${first.error.code}`, detail: first.originalMessageId ?? first.error?.detail ?? first.messageId });
    return nothing;
  }
  // Sent twice by the partner, for example because our answer was lost.
  if (t.closed_at) return nothing;
  ctx.db.tx(() => {
    const o = judgeMdn(ctx, t, readMdn(ctx, s, t, headers, body)); const name = messageRow(ctx, t.message_id).file_name;
    if (o.ok) {
      addReceipt(ctx, t.message_id, { at: stamp(ctx), kind: 'transport', status: 'accepted', ...(o.text ? { text: o.text } : {}) });
      settleJobs(ctx, t);
      log({ level: 'info', step: 'receipt', code: 'as2.mdn-received', detail: name });
    } else {
      if (messageRow(ctx, t.message_id).status === 'rejected') settleJobs(ctx, t, { code: o.code, detail: o.detail });
      log({ level: 'error', step: 'receipt', code: o.code, detail: `${name}: ${o.detail}` });
    }
  });
  return nothing;
}

/** Reads what a stranger sends, up to a small limit: some programs do not look at the answer before they have sent everything. */
const drain = (req: http.IncomingMessage): Promise<unknown> => readRequestBody(req, 1024 * 1024).catch(() => undefined);
async function takeStranger(ctx: Ctx, req: http.IncomingMessage, e: As2Envelope): Promise<Answer> {
  noteStranger(ctx, 'as2.unknown-partner', `${e.from} -> ${e.to}`);
  await drain(req);
  // An asynchronous MDN is refused: anybody could make us call any address with it.
  if (!e.mdnRequest.requested || e.mdnRequest.asyncUrl) return text(403, 'Unknown AS2 identifiers.');
  const mdn = buildMdn({ request: e, signed: false, disposition: { status: 'processed', modifier: 'error', text: 'authentication-failed' } });
  return { status: 200, headers: mdn.headers, body: mdn.body };
}

async function handle(ctx: Ctx, req: http.IncomingMessage): Promise<Answer> {
  if (req.method === 'GET' || req.method === 'HEAD') return text(200, 'This address takes AS2 messages.');
  if (req.method !== 'POST') return { ...text(405, 'Only POST is possible here.'), headers: { Allow: 'POST' } };
  const e = readAs2Envelope(req.headers);
  if (!e.from.trim() || !e.to.trim()) { await drain(req); return text(400, 'The headers AS2-From and AS2-To are missing.'); }
  await ctx.secrets.ready;
  const c = connectionFor(ctx, e);
  if (!c) return takeStranger(ctx, req, e);
  const session = randomUUID(); const log = (x: LogEntry): void => logStep(ctx, c.id, { session, ...x });
  let body: Buffer;
  // Base64 makes a file a third larger, signature and headers add a little.
  try { body = await readRequestBody(req, Math.ceil(maxBytes(ctx) * 1.4) + 65_536); }
  catch (x) {
    const a = x as As2Error; log({ level: 'error', step: 'file', code: `as2.${a.code}`, detail: a.message });
    return a.code === 'request-too-large' ? text(413, 'The message is too large.') : text(400, 'The message is incomplete.');
  }
  // From here to the answer nothing waits, so the same message cannot be taken twice at the same time.
  return kindOfAs2(req.headers, body) === 'mdn' ? takeMdn(ctx, c, log, req.headers, body) : takeMessage(ctx, c, log, e, req.headers, body);
}

const maxPerAddress = 20;
export interface As2Server { close(): Promise<void> }
/** Rejects when the port cannot be opened. */
export async function startAs2(ctx: Ctx, o: { port: number; tls?: Identity & { chain: Uint8Array[] } }): Promise<As2Server> {
  const work = new Set<Promise<void>>(); const perAddress = new Map<string, number>();
  const listener: http.RequestListener = (req, res) => {
    const job = handle(ctx, req).catch((e: unknown): Answer => { ctx.log.error(e, 'AS2'); return text(500, 'The message could not be stored. Please send it again later.'); }).then(async (a) => {
      // What was not read yet will not be read any more.
      const headers = { ...a.headers, 'Content-Length': String(Buffer.byteLength(a.body ?? '')), ...(req.complete ? {} : { Connection: 'close' }) };
      if (!res.destroyed) {
        const gone = new Promise<unknown>((r) => { res.once('finish', r).once('close', r); });
        res.writeHead(a.status, headers).end(req.method === 'HEAD' ? undefined : a.body);
        await gone;
        if (!req.complete) setTimeout(() => req.destroy(), 500).unref();
      }
      await a.after?.();
    }).catch((e: unknown) => ctx.log.error(e, 'AS2')).finally(() => work.delete(job));
    work.add(job);
  };
  const limits: http.ServerOptions = { headersTimeout: 30_000, requestTimeout: 900_000, keepAliveTimeout: 5_000, connectionsCheckingInterval: 5_000 };
  const server = o.tls
    ? https.createServer({ ...limits, minVersion: 'TLSv1.2', handshakeTimeout: 20_000, key: o.tls.key.export({ type: 'pkcs8', format: 'pem' }), cert: [o.tls.cert, ...o.tls.chain].map((x) => toPem(x)).join('') }, listener)
    : http.createServer(limits, listener);
  server.maxConnections = 100;
  // Silence on a connection. The limit for a whole request is above.
  server.timeout = 120_000;
  server.on('connection', (socket: Socket) => {
    const from = socket.remoteAddress ?? ''; const n = (perAddress.get(from) ?? 0) + 1;
    if (n > maxPerAddress) { socket.destroy(); return; }
    perAddress.set(from, n);
    socket.once('close', () => { const left = perAddress.get(from)! - 1; if (left > 0) perAddress.set(from, left); else perAddress.delete(from); });
  });
  server.on('tlsClientError', (e: Error) => { if (seldom(ctx, 'as2 tls')) ctx.log.warn({ detail: e.message }, 'AS2: a TLS connection failed'); });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(o.port, () => { server.off('error', reject); resolve(); }); });
  server.on('error', (e) => ctx.log.error(e, 'AS2'));
  return {
    async close() {
      const closed = new Promise<void>((r) => { server.close(() => r()); });
      server.closeIdleConnections();
      // Messages that are just being stored get their answer, everybody else has to come again.
      const late = setTimeout(() => server.closeAllConnections(), 2000);
      await Promise.allSettled(work); server.closeAllConnections();
      await closed; clearTimeout(late);
    },
  };
}

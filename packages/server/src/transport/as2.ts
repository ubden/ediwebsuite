/** AS2: sends messages, reads their receipts (MDN) and returns our own. What comes in is in as2-receive.ts. */
import { lookup } from 'node:dns/promises';
import { readFile } from 'node:fs/promises';
import { connect, isIP } from 'node:net';
import { As2Error, buildAs2Message, checkAsyncUrl, kindOfAs2, parseMdn, pingAs2, sendAs2, sendAsyncMdn } from '@webedi/protocols';
import type { ContentCipher, DigestName, HttpSettings, MdnMode, MdnResult, Mic } from '@webedi/protocols';
import { certificatesOf, isValidNow } from '../certificates.ts';
import { getSetting, ownAs2Url, stamp } from '../context.ts';
import type { Ctx } from '../context.ts';
import { addReceipt, messageBytes } from '../messages.ts';
import type { MessageRow } from '../messages.ts';
import { finishJob } from '../queue.ts';
import { guarded, sameHost } from './as2-guard.ts';
import { bodyPath, certificateFindings, closeTransfer, encryptionCertificate, fillSubject, isReceipt, markSent, newTransfer, openTransfer, ownCertificate, protocolError, saveTransferData, say, settingsOf, stopSignal } from './as2-oftp2-common.ts';
import type { Transfer } from './as2-oftp2-common.ts';
import { TransportError, logStep } from './driver.ts';
import type { Driver, JobRow, Open, Outcome } from './driver.ts';

export interface As2Settings {
  localId: string; remoteId: string; subject: string; contentType: string; url?: string; basicUser?: string; basicPassword?: string; clientCertificateId?: number; serverCertificateId?: number;
  ownCertificateId?: number; partnerCertificateIds?: number[]; sign: 'none' | DigestName; encrypt: 'none' | 'des-ede3-cbc' | ContentCipher; compress: boolean;
  mdn: MdnMode; asyncUrl?: string; signedMdn: boolean; requireSigned: boolean; requireEncrypted: boolean;
}
export interface SentAs2 { settings: string; headers: Record<string, string>; mics: Mic[]; mode: MdnMode; signedMdn: boolean; /** Tries so far. */ tries: number }
/** An MDN that goes out in a connection of its own. */
export interface AsyncMdn { mdn: { url: string; headers: Record<string, string>; body: string } }

export const bareId = (id: string): string => id.trim().replace(/^<|>$/g, '');

/** The message as it was built for the first try, or a new one. */
async function prepare(ctx: Ctx, c: Open, s: As2Settings, m: MessageRow): Promise<Transfer<SentAs2>> {
  const settings = JSON.stringify([s.localId, s.remoteId, s.subject, s.contentType, s.sign, s.encrypt, s.compress, s.mdn, s.asyncUrl, s.signedMdn, s.ownCertificateId, s.partnerCertificateIds]);
  const kept = openTransfer<SentAs2>(ctx, c.id, m.id, settings);
  const asyncUrl = s.asyncUrl || ownAs2Url(ctx);
  if (s.mdn === 'async' && !asyncUrl) throw new TransportError('as2.no-async-url', '', false);
  if (kept) return kept;
  const own = s.sign === 'none' ? undefined : ownCertificate(ctx, s.ownCertificateId);
  if (own && !isValidNow(ctx, own.cert)) logStep(ctx, c.id, { level: 'warning', step: 'file', code: 'as2.own-certificate-expired' });
  const built = buildAs2Message({
    from: s.localId, to: s.remoteId, payload: messageBytes(ctx, m), filename: m.file_name, contentType: m.format === 'x12' && /^application\/edifact$/i.test(s.contentType) ? 'application/edi-x12' : s.contentType, subject: fillSubject(s.subject, m),
    ...(own ? { sign: { identity: own, digest: s.sign as DigestName, chain: own.chain } } : {}),
    ...(s.encrypt === 'none' ? {} : { encrypt: { recipients: [encryptionCertificate(ctx, s.partnerCertificateIds)], cipher: s.encrypt === 'des-ede3-cbc' ? '3des-cbc' as const : s.encrypt } }),
    ...(s.compress ? { compress: 'before-signing' as const } : {}),
    ...(s.mdn === 'none' ? {} : { mdn: { signed: s.signedMdn, ...(s.mdn === 'async' ? { asyncUrl: asyncUrl! } : {}) } }),
  });
  return newTransfer<SentAs2>(ctx, c.id, m.id, bareId(built.messageId), built.body, { settings, headers: built.headers, mics: built.mics, mode: built.mdnMode, signedMdn: s.mdn !== 'none' && s.signedMdn, tries: 0 });
}

/** `known`: it is the server of the partner. Nobody else gets the password and the client certificate. */
function http(ctx: Ctx, s: As2Settings, known = true): HttpSettings {
  const client = !known || s.clientCertificateId === undefined ? undefined : ownCertificate(ctx, s.clientCertificateId);
  // Added to the usual authorities, so it may be the certificate of the server itself or an authority such as the Odette CA.
  const ca = certificatesOf(ctx, s.serverCertificateId);
  return {
    signal: stopSignal(ctx), ...(known && s.basicUser ? { auth: { user: s.basicUser, password: s.basicPassword ?? '' } } : {}),
    tls: { ...(client ? { identity: client, chain: client.chain } : {}), ...(ca.length > 0 ? { ca } : {}) },
  };
}

/** What the partner says about our message. Used for the answer in the same connection and for one that comes later. */
export function judgeMdn(ctx: Ctx, t: Transfer<SentAs2>, mdn: MdnResult): Outcome {
  const text = mdn.dispositionText?.split(';').at(-1)?.trim() ?? '';
  // On a repetition "duplicate" means that the first try had arrived. Some products report it as an error.
  const duplicate = mdn.error?.code === 'mdn-negative' && t.data.tries > 1 && /duplicate/i.test(text);
  if (mdn.ok || duplicate) { closeTransfer(ctx, t); return { ok: true, state: 'delivered', text: `MDN: ${text}` }; }
  const code = `as2.${mdn.error?.code ?? 'mdn-malformed'}`; const detail = [mdn.error?.detail, mdn.text].filter(Boolean).join(' - ').slice(0, 1000);
  if (code === 'as2.mdn-negative' || code === 'as2.mdn-mic-mismatch') {
    addReceipt(ctx, t.message_id, { at: stamp(ctx), kind: 'transport', status: 'rejected', text: `${say(ctx, code)} ${detail}` });
    // Sent again by the user it becomes a new message, the partner would take this one for a duplicate.
    closeTransfer(ctx, t);
  }
  // Everything else is a receipt that proves nothing. The transfer stays open: a repetition brings the receipt once more.
  return { ok: false, code, detail, retry: false };
}
export const readMdn = (ctx: Ctx, s: As2Settings, t: Transfer<SentAs2>, headers: Record<string, string | string[] | undefined>, body: Uint8Array): MdnResult =>
  parseMdn(headers, body, { expected: { messageId: t.key, mics: t.data.mics }, trusted: certificatesOf(ctx, s.partnerCertificateIds), requireSigned: t.data.signedMdn });

async function sendMessage(ctx: Ctx, c: Open, s: As2Settings, job: JobRow, m: MessageRow): Promise<Outcome> {
  if (!s.url) throw new TransportError('net.no-address', c.name, false);
  const t = await prepare(ctx, c, s, m);
  t.data.tries++; saveTransferData(ctx, t);
  const reply = await sendAs2({ headers: t.data.headers, body: await readFile(bodyPath(ctx, t)), messageId: t.key, mics: t.data.mics, mdnMode: t.data.mode }, { ...http(ctx, s), url: s.url, trusted: certificatesOf(ctx, s.partnerCertificateIds), requireSignedMdn: t.data.signedMdn });
  // Together with the job: if the program ended in between, the message would go out once more with a new identity.
  return ctx.db.tx(() => { const o = result(); finishJob(ctx, job, o); return o; });

  function result(): Outcome {
    const text = `${m.file_name} (HTTP ${reply.status})`;
    if (t.data.mode === 'none') { closeTransfer(ctx, t); return { ok: true, state: 'sent', text }; }
    // Some servers answer at once although the MDN was to come later.
    const mdn = reply.mdn ?? (kindOfAs2(reply.headers, reply.body) === 'mdn' ? readMdn(ctx, s, t, reply.headers, reply.body) : undefined);
    if (mdn) return judgeMdn(ctx, t, mdn);
    markSent(ctx, t);
    return { ok: true, state: 'waiting', text };
  }
}

export async function sendMdn(ctx: Ctx, c: Open, job: JobRow): Promise<Outcome> {
  const s = settingsOf<As2Settings>(c); const { mdn } = JSON.parse(job.data) as AsyncMdn;
  try {
    const url = checkAsyncUrl(mdn.url);
    await sendAsyncMdn({ headers: mdn.headers, body: Buffer.from(mdn.body, 'base64'), asyncUrl: mdn.url }, { ...http(ctx, s, sameHost(url, s.url)), ...guarded(url, s.url), idleTimeoutMs: 60_000, totalTimeoutMs: 120_000 });
    return { ok: true, state: 'sent', text: `MDN -> ${url.host}` };
  } catch (e) { return failed(e); }
}

/** Nobody is there, or it is the wrong server: the other messages need not try. */
const hopeless = /^as2\.(dns-failed|connection-refused|connect-timeout|connection-failed|url-invalid|aborted|tls-.*)$/;
function failed(e: unknown): Outcome & { ok: false } {
  const t = protocolError('as2', e);
  // The end of our program is no fault of the message.
  return { ok: false, code: t.code, detail: t.message, retry: e instanceof As2Error ? e.retryable || e.code === 'aborted' : t.retry };
}

export const as2: Driver = {
  async send(ctx, c, jobs) {
    const s = settingsOf<As2Settings>(c); const out = new Map<number, Outcome>(); let stop: Outcome | undefined;
    for (const { job, message } of jobs) {
      if (isReceipt(job)) { out.set(job.id, await sendMdn(ctx, c, job)); continue; }
      const o = stop ?? await sendMessage(ctx, c, s, job, message).catch(failed);
      if (!o.ok && hopeless.test(o.code)) stop = o;
      out.set(job.id, o);
    }
    return out;
  },

  /** No EDI file is sent: whether identifiers, certificates and receipt fit together shows only the first real message. */
  async test(ctx, c, report) {
    const s = settingsOf<As2Settings>(c);
    const findings = certificateFindings(ctx, { own: s.sign !== 'none' || s.requireEncrypted, partner: s.encrypt !== 'none', ownId: s.ownCertificateId, partnerIds: s.partnerCertificateIds });
    if (s.requireSigned && certificatesOf(ctx, s.partnerCertificateIds).length === 0 && !findings.some((f) => f.code === 'no-partner-certificate')) findings.push({ state: 'error', code: 'no-partner-certificate', detail: '' });
    if ((!s.url || s.mdn === 'async') && !getSetting<{ as2Listen: boolean }>(ctx, 'network').as2Listen) findings.push({ state: 'warning', code: 'as2.listener-off', detail: '' });
    for (const f of findings) report({ step: 'config', state: f.state, code: f.code, ...(f.detail ? { detail: f.detail } : {}) });
    if (findings.length === 0) report({ step: 'config', state: 'ok', code: 'settings-ok', detail: `${s.localId} -> ${s.remoteId}` });
    if (!s.url) return report({ step: 'dns', state: 'ok', code: 'net.no-address' });
    const url = new URL(s.url); const host = url.hostname.replace(/^\[|\]$/g, ''); const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
    let step = 'dns';
    try {
      const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
      report({ step, state: 'ok', code: 'oftp.dns-resolved', detail: addresses.join(', ') });
      step = 'tcp';
      await new Promise<void>((resolve, reject) => {
        const socket = connect({ host, port, timeout: 15_000 }, () => { socket.destroy(); resolve(); });
        socket.on('error', reject).on('timeout', () => { socket.destroy(); reject(new As2Error('connect-timeout', `${host}:${port}`)); });
      });
      report({ step, state: 'ok', code: 'reachable', detail: `${host}:${port}` });
      step = 'tls';
      const reply = await pingAs2(s.url, { ...http(ctx, s), connectTimeoutMs: 15_000, idleTimeoutMs: 20_000 }).catch((e: unknown) => {
        // The connection was fine, only the answer to this unusual question is missing.
        if (e instanceof As2Error && /^(connection-lost|answer-timeout|response-too-large)$/.test(e.code)) return e;
        throw e;
      });
      const tls = reply instanceof As2Error ? undefined : reply.tlsVersion;
      report({ step: 'tls', state: 'ok', code: url.protocol === 'https:' ? 'tls-ok' : 'not-set', ...(tls ? { detail: tls } : {}) });
      report(reply instanceof As2Error ? { step: 'answer', state: 'warning', code: 'as2.no-answer', detail: reply.detail } : { step: 'answer', state: 'ok', code: 'as2.answered', detail: `HTTP ${reply.status}` });
    } catch (e) { const t = failed(e); report({ step, state: 'error', code: t.code, detail: t.detail }); }
  },
};

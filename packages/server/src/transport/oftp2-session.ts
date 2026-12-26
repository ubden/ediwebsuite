/** OFTP2: runs the sessions we start, listens for those of partners, and writes both to the log of the connection. */
import { randomUUID } from 'node:crypto';
import { OftpListener, readCertificate, runOftpClient, sessionReasonKey } from '@webedi/protocols';
import type { Identity, OftpClientOptions, OftpSessionResult, OftpTlsClientOptions, OftpTraceEvent } from '@webedi/protocols';
import { certificatesOf } from '../certificates.ts';
import type { Ctx } from '../context.ts';
import { connectionState, wakeQueue } from '../queue.ts';
import { ownCertificate, say, seldom, stopSignal } from './as2-oftp2-common.ts';
import { logStep } from './driver.ts';
import type { JobRow, Open, Outcome } from './driver.ts';
import { endSession, linkOf, oftpStore } from './oftp2-store.ts';
import type { Link } from './oftp2-store.ts';
import type { OftpSettings } from './oftp2-files.ts';

/** Said by the store with the real file name, or of no use to anybody who did not write the program. */
const silent = new Set(['progress', 'file-received', 'description-dropped']);
/** Writes one event to the log of the connection. The module has masked passwords and challenges already. */
export function traceTo(ctx: Ctx, connectionId: number, e: OftpTraceEvent, commands = false): void {
  if (silent.has(e.code) || (e.code === 'command' && !commands)) return;
  const fields = Object.entries(e.fields ?? {}).map(([k, v]) => `${k}=${v}`).join(' ');
  const arrow = e.direction === 'out' ? '> ' : e.direction === 'in' ? '< ' : '';
  logStep(ctx, connectionId, { session: e.sessionId, level: e.level, step: e.step, code: `oftp.${e.code}`, detail: [`${arrow}${e.command ?? ''}`.trim(), fields, e.detail].filter(Boolean).join(' ') });
}

/** Another try changes nothing: somebody has to correct a setting first. */
const hopeless = new Set(['config-invalid', 'wrong-password', 'unknown-partner', 'incompatible', 'authentication-mismatch', 'authentication-failed', 'authentication-replay', 'tls-binding', 'tls-untrusted', 'tls-expired', 'tls-host-name', 'tls-client-certificate']);
/** The same, said by the partner in its ESID: SSID or password not known there, modes or authentication do not fit. */
const refusals = new Set([3, 4, 10, 11, 12]);
export function failureOf(ctx: Ctx, r: OftpSessionResult): Outcome & { ok: false } {
  const reason = r.reason !== null && r.reason !== 0 ? `${r.reason} ${say(ctx, `reason.${sessionReasonKey(r.reason)}`)}` : '';
  return { ok: false, code: `oftp.${r.code}`, detail: [reason, r.detail].filter(Boolean).join(' - '), retry: !hopeless.has(r.code) && !(r.origin === 'peer' && r.reason !== null && refusals.has(r.reason)) };
}

export function clientOptions(ctx: Ctx, c: Open, s: OftpSettings): Pick<OftpClientOptions, 'host' | 'port' | 'tls' | 'signal'> {
  const pinned = certificatesOf(ctx, s.serverCertificateIds); const client = s.clientCertificateId === undefined ? undefined : ownCertificate(ctx, s.clientCertificateId);
  // An authority, such as the Odette CA, vouches for the certificates that it has issued: chain, validity and host name are checked then.
  // It also stays in the list of exact ones, because many self-signed server certificates carry the mark of an authority.
  const ca = pinned.filter((x) => readCertificate(x).ca);
  const tls: OftpTlsClientOptions = { minVersion: `TLSv${s.minTls}`, ...(pinned.length > 0 ? { pinned } : {}), ...(ca.length > 0 ? { ca, builtInCa: true } : {}), ...(client ? { identity: { key: client.key, chain: [client.cert, ...client.chain] } } : {}) };
  return { host: s.host ?? '', port: s.port, signal: stopSignal(ctx), ...(s.tls ? { tls } : {}) };
}
/** What the session compares once more with the certificate of the server. With an authority the check of the chain was enough. */
export const boundTo = (tls: OftpClientOptions['tls']): Uint8Array[] | undefined => (tls?.ca ? undefined : tls?.pinned);

/** Calls the partner: sends the given jobs and all receipts, and takes what the partner has for us. */
export async function callPartner(ctx: Ctx, c: Open, s: OftpSettings, jobs: JobRow[]): Promise<{ result: OftpSessionResult; outcomes: Map<number, Outcome> }> {
  const options = clientOptions(ctx, c, s); const link = linkOf(ctx, c, randomUUID(), jobs, boundTo(options.tls));
  const result = await runOftpClient({ ...options, partner: link, store: oftpStore(ctx), sessionId: link.sid, onTrace: (e) => traceTo(ctx, c.id, e) });
  endSession(ctx, link);
  const missing: Outcome = result.ok ? { ok: false, code: 'oftp.file-not-sent', detail: '', retry: true } : failureOf(ctx, result);
  return { result, outcomes: new Map(jobs.map((j) => [j.id, link.outcomes.get(j.id) ?? missing])) };
}

/** Rejects when the port cannot be opened. */
export async function startOftp(ctx: Ctx, o: { port: number; tls?: Identity & { chain: Uint8Array[] } }): Promise<OftpListener> {
  const links = new Map<string, Link>();
  /** Until the SSID has come, nobody knows whose log an event belongs to. */
  const early = new Map<string, OftpTraceEvent[]>();
  const listener = new OftpListener({
    port: o.port, ...(o.tls ? { tls: { identity: { key: o.tls.key, chain: [o.tls.cert, ...o.tls.chain] }, clientCertificate: 'optional' as const } } : {}),
    store: oftpStore(ctx, (l) => links.set(l.sid, l)),
    // Only for reading the first SSID, see `linkOf`.
    defaults: { relaxedText: true },
    onTrace(e) {
      if (e.partnerId !== null) {
        for (const x of early.get(e.sessionId) ?? []) traceTo(ctx, Number(e.partnerId), x);
        early.delete(e.sessionId);
        traceTo(ctx, Number(e.partnerId), e);
      } else if (e.level === 'info' && (e.step === 'tcp' || e.step === 'tls')) early.set(e.sessionId, [...(early.get(e.sessionId) ?? []), e]);
      else if (e.code !== 'command' && seldom(ctx, `oftp ${e.code}`)) ctx.log.warn({ code: `oftp.${e.code}`, detail: e.detail, ...e.fields }, 'OFTP2');
    },
    onSessionEnd(r) {
      early.delete(r.sessionId);
      const l = links.get(r.sessionId); links.delete(r.sessionId);
      if (!l || !ctx.db.get('SELECT 1 FROM connections WHERE id = ?', l.c.id)) return;
      endSession(ctx, l);
      const bad = r.ok || r.step === 'end' ? undefined : failureOf(ctx, r);
      connectionState(ctx, l.c.id, bad);
      wakeQueue(ctx);
    },
    onError: (e) => ctx.log.error(e, 'OFTP2'),
  });
  await listener.listen();
  return listener;
}
export const subjectOf = (der: Uint8Array): string => { const x = readCertificate(der); return `${x.subject}, SHA-256 ${x.sha256}`; };

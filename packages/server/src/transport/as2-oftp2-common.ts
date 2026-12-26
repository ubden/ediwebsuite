/** What AS2 and OFTP2 have in common: a transfer that can be repeated exactly, certificates, and callers nobody knows. */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { formDefaults } from '@webedi/core';
import { As2Error, CmsError, OftpSecurityError, checkCertificate, readCertificate } from '@webedi/protocols';
import type { Identity } from '@webedi/protocols';
import { certificatesOf, isValidNow, ownIdentity } from '../certificates.ts';
import { getSetting, stamp } from '../context.ts';
import type { Ctx } from '../context.ts';
import { connectionForms } from '../forms/index.ts';
import { fillName } from '../messages.ts';
import type { MessageRow } from '../messages.ts';
import { netText } from '../netTexts.ts';
import { TransportError, asTransportError, logStep } from './driver.ts';
import type { JobRow, Open } from './driver.ts';

/** The settings of a connection, with the defaults of the form where a field was not sent. */
export const settingsOf = <T>(c: Open): T => ({ ...formDefaults(connectionForms[c.kind]), ...c.config }) as T;
/** A text for a place that has room for one language only. */
export const say = (ctx: Ctx, code: string): string => netText(code)[getSetting<{ defaultLang: 'tr' | 'en' | 'de' }>(ctx, 'general').defaultLang];
export const maxBytes = (ctx: Ctx): number => getSetting<{ maxFileMb: number }>(ctx, 'general').maxFileMb * 1024 * 1024;
/** `queue.ts` hands receipts over like messages. They are jobs of a kind of their own. */
export const isReceipt = (job: JobRow): boolean => (job.kind as string) === 'receipt';
export const nameValues = (m: MessageRow): Record<string, string> => ({ type: m.types, ref: m.ref ?? '', number: String(m.id).padStart(5, '0') });
export const fillSubject = (pattern: string, m: MessageRow): string => fillName(pattern, nameValues(m)).trim();

/** Errors of the protocol modules keep their code. What is wrong with a file or a setting does not heal by waiting. */
export function protocolError(prefix: 'as2' | 'oftp', e: unknown): TransportError {
  if (e instanceof As2Error || e instanceof CmsError || e instanceof OftpSecurityError) return new TransportError(`${prefix}.${e.code}`, e.message, false);
  return asTransportError(e);
}

// ------------------------------------------------------------ end of the program

const stops = new WeakMap<Ctx, AbortController>();
const controller = (ctx: Ctx): AbortController => { let c = stops.get(ctx); if (!c) stops.set(ctx, (c = new AbortController())); return c; };
/** Fires when the program ends: a partner that takes minutes to answer must not hold it up. */
export const stopSignal = (ctx: Ctx): AbortSignal => controller(ctx).signal;
export const stopTransfers = (ctx: Ctx): void => controller(ctx).abort();

// ------------------------------------------------------------ callers nobody knows

/** Where partners reach our AS2 port, as far as the settings tell. */
export function ownAs2Url(ctx: Ctx): string | undefined {
  const n = getSetting<{ publicHost?: string; as2Listen?: boolean; as2Port: number; as2Tls?: boolean }>(ctx, 'network');
  return n.as2Listen && n.publicHost ? `${n.as2Tls ? 'https' : 'http'}://${n.publicHost}:${n.as2Port}/as2` : undefined;
}

export interface Stranger { at: string; code: string; detail: string }
const hour = 3_600_000; const seen = new WeakMap<Ctx, Map<string, number>>(); const strangers = new WeakMap<Ctx, Stranger[]>();
/** True once per hour and key. Somebody who invents keys gets at most 200 lines per hour. */
export function seldom(ctx: Ctx, key: string): boolean {
  let map = seen.get(ctx); if (!map) seen.set(ctx, (map = new Map()));
  const now = ctx.now().getTime();
  for (const [k, at] of map) if (now - at >= hour) map.delete(k);
  if (map.has(key) || map.size >= 200) return false;
  map.set(key, now);
  return true;
}
/** There is no connection whose log could take this, so it goes to the server log and to the state of the ports. */
export function noteStranger(ctx: Ctx, code: string, detail: string): void {
  if (!seldom(ctx, `${code} ${detail}`)) return;
  ctx.log.warn({ code, detail }, netText(code).en);
  strangers.set(ctx, [{ at: stamp(ctx), code, detail }, ...(strangers.get(ctx) ?? [])].slice(0, 10));
}
export const strangersOf = (ctx: Ctx, prefix: string): Stranger[] => (strangers.get(ctx) ?? []).filter((s) => s.code.startsWith(prefix));

// ------------------------------------------------------------ certificates

/** The certificate to encrypt with: valid now, and of those the one that is valid longest. */
export function encryptionCertificate(ctx: Ctx, ids: unknown): Uint8Array {
  const all = certificatesOf(ctx, ids); const valid = all.find((c) => isValidNow(ctx, c));
  if (valid) return valid;
  throw all.length > 0 ? new TransportError('partner-certificate-expired', all.map((c) => readCertificate(c).subject).join('; '), false) : new TransportError('no-partner-certificate', '', false);
}
export function ownCertificate(ctx: Ctx, id: unknown): Identity & { chain: Uint8Array[] } {
  const own = ownIdentity(ctx, id as number | undefined);
  if (!own) throw new TransportError('no-certificate', '', false);
  return own;
}
/** Our other certificates: right after a change partners still encrypt for the old one. */
export const otherIdentities = (ctx: Ctx, id: unknown): Identity[] =>
  ctx.db.all<{ id: number }>("SELECT id FROM certificates WHERE kind = 'own' ORDER BY valid_to DESC").filter((r) => r.id !== id).map((r) => ownIdentity(ctx, r.id)).filter((x) => x !== undefined);
/**
 * A signature made with a certificate that has expired, or is not valid yet. While another certificate of the partner is valid, this is
 * the overlap of a change and only worth a warning. Without one nobody has renewed anything: then the certificate does not count any more.
 */
export function signerValidity(ctx: Ctx, signer: Uint8Array | undefined, ids: unknown): { refuse: boolean; detail: string } | undefined {
  if (!signer) return undefined;
  const problem = checkCertificate(signer, { now: ctx.now() }).find((x) => x.code === 'expired' || x.code === 'not-yet-valid');
  return problem && { refuse: !certificatesOf(ctx, ids).some((c) => isValidNow(ctx, c)), detail: `${readCertificate(signer).subject}: ${problem.detail}` };
}
export interface Finding { state: 'warning' | 'error'; code: string; detail: string }
/** For the connection test: is everything there that the settings ask for? */
export function certificateFindings(ctx: Ctx, need: { own: boolean; partner: boolean; ownId: unknown; partnerIds: unknown }): Finding[] {
  const out: Finding[] = [];
  const own = ownIdentity(ctx, need.ownId as number | undefined);
  if (need.own && !own) out.push({ state: 'error', code: 'no-certificate', detail: '' });
  if (own && !isValidNow(ctx, own.cert)) out.push({ state: 'warning', code: 'as2.own-certificate-expired', detail: readCertificate(own.cert).subject });
  if (need.partner) try { encryptionCertificate(ctx, need.partnerIds); } catch (e) { const t = asTransportError(e); out.push({ state: 'error', code: t.code, detail: t.message }); }
  return out;
}

// ------------------------------------------------------------ transfers

const folder = 'transfer';
export interface Transfer<T> { id: number; connection_id: number; message_id: number; key: string; created_at: string; body_path: string | null; sent_at: string | null; closed_at: string | null; late_at: string | null; data: T }
type Raw = Omit<Transfer<unknown>, 'data'> & { data: string };
const parsed = <T>(r: Raw | undefined): Transfer<T> | undefined => r && { ...r, data: JSON.parse(r.data) as T };

export const transferFolder = (ctx: Ctx): string => { const dir = join(ctx.dataDir, folder); mkdirSync(dir, { recursive: true }); return dir; };
export const bodyPath = (ctx: Ctx, t: { body_path: string | null }): string => join(ctx.dataDir, t.body_path!);
/** The transfer that has to be repeated for this message. After a change of the settings a new one begins. */
export function openTransfer<T extends { settings: string }>(ctx: Ctx, connectionId: number, messageId: number, settings: string): Transfer<T> | undefined {
  const t = parsed<T>(ctx.db.get<Raw>('SELECT * FROM transfers WHERE connection_id = ? AND message_id = ? AND body_path IS NOT NULL AND closed_at IS NULL ORDER BY id DESC LIMIT 1', connectionId, messageId));
  // The file can be missing after a backup was restored.
  return t && t.data.settings === settings && existsSync(bodyPath(ctx, t)) ? t : undefined;
}
/** Stores what will be sent, before anybody sees it. Earlier transfers of the message are not repeated any more. */
export async function newTransfer<T extends { settings: string }>(ctx: Ctx, connectionId: number, messageId: number, key: string, body: Uint8Array, data: T): Promise<Transfer<T>> {
  const path = `${folder}/${randomUUID()}.body`; transferFolder(ctx);
  const f = await open(join(ctx.dataDir, path), 'wx', 0o600);
  try { await f.writeFile(body); await f.sync(); } finally { await f.close(); }
  const id = ctx.db.tx(() => {
    for (const old of ctx.db.all<Raw>('SELECT * FROM transfers WHERE message_id = ? AND body_path IS NOT NULL', messageId)) dropBody(ctx, old);
    return ctx.db.insert('transfers', { connection_id: connectionId, message_id: messageId, key, created_at: stamp(ctx), body_path: path, data: JSON.stringify(data) });
  });
  return parsed<T>(ctx.db.get<Raw>('SELECT * FROM transfers WHERE id = ?', id))!;
}
export const findTransfer = <T>(ctx: Ctx, connectionId: number, key: string): Transfer<T> | undefined => parsed<T>(ctx.db.get<Raw>('SELECT * FROM transfers WHERE connection_id = ? AND key = ?', connectionId, key));
export const saveTransferData = <T>(ctx: Ctx, t: Transfer<T>): void => { ctx.db.update('transfers', t.id, { data: JSON.stringify(t.data) }); };
export function dropBody(ctx: Ctx, t: { id: number; body_path: string | null }): void {
  if (!t.body_path) return;
  ctx.db.update('transfers', t.id, { body_path: null });
  // Somebody may still be reading it. What stays behind is removed at the next start.
  try { rmSync(bodyPath(ctx, t), { force: true }); } catch { /* see above */ }
}
/** The partner has the file, its receipt is still to come. */
export const markSent = (ctx: Ctx, t: { id: number }): void => { ctx.db.run('UPDATE transfers SET sent_at = coalesce(sent_at, ?) WHERE id = ?', stamp(ctx), t.id); };
/** The partner has answered for good, or will not answer at all. */
export function closeTransfer(ctx: Ctx, t: { id: number; body_path: string | null }): void {
  ctx.db.run('UPDATE transfers SET closed_at = coalesce(closed_at, ?) WHERE id = ?', stamp(ctx), t.id);
  dropBody(ctx, t);
}
/** A receipt can arrive although our own try looked like a failure. Then the message must not be sent again. */
export function settleJobs(ctx: Ctx, t: { connection_id: number; message_id: number }, error?: { code: string; detail: string }): void {
  ctx.db.run("UPDATE jobs SET status = ?, done_at = ?, last_error = ? WHERE connection_id = ? AND message_id = ? AND kind = 'send' AND status IN ('waiting', 'failed')",
    error ? 'failed' : 'done', stamp(ctx), error ? JSON.stringify(error) : null, t.connection_id, t.message_id);
  ctx.bus.emit('live', { type: 'job' });
}

/** Says once in the log that a receipt is missing. The list of overdue receipts shows the message all the time. */
export function checkLate(ctx: Ctx): void {
  const before = new Date(ctx.now().getTime() - getSetting<{ ackWarnMinutes: number }>(ctx, 'general').ackWarnMinutes * 60_000).toISOString();
  for (const t of ctx.db.all<{ id: number; connection_id: number; kind: string; file_name: string; key: string }>(`SELECT t.id, t.connection_id, t.key, c.kind, m.file_name FROM transfers t JOIN connections c ON c.id = t.connection_id JOIN messages m ON m.id = t.message_id
    WHERE t.closed_at IS NULL AND t.late_at IS NULL AND t.sent_at < ?`, before)) ctx.db.tx(() => {
    ctx.db.update('transfers', t.id, { late_at: stamp(ctx) });
    logStep(ctx, t.connection_id, { level: 'warning', step: 'receipt', code: t.kind === 'as2' ? 'as2.mdn-late' : 'oftp.eerp-late', detail: `${t.file_name} (${t.key.split('\n')[0]})` });
  });
}
/** At the start of the program, when nobody uses the folder: removes what no transfer needs. */
export function tidyTransfers(ctx: Ctx): void {
  const monthAgo = new Date(ctx.now().getTime() - 30 * 24 * hour);
  for (const t of ctx.db.all<Raw>(`SELECT * FROM transfers t WHERE body_path IS NOT NULL AND created_at < ?
    AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.message_id = t.message_id AND j.kind = 'send' AND j.status IN ('waiting', 'running'))`, monthAgo.toISOString())) dropBody(ctx, t);
  const used = new Set(ctx.db.all<{ body_path: string }>('SELECT body_path FROM transfers WHERE body_path IS NOT NULL').map((r) => r.body_path));
  for (const name of readdirSync(transferFolder(ctx))) {
    const path = join(ctx.dataDir, folder, name);
    // `.keep` is the beginning of an incoming file whose sender may go on where it stopped.
    if (used.has(`${folder}/${name}`) || (name.endsWith('.keep') && statSync(path).mtime > monthAgo)) continue;
    rmSync(path, { force: true });
  }
}

/** What the connections to other servers have in common: no file is lost, shown half, or taken twice. */
import { lookup } from 'node:dns/promises';
import { connect, isIP } from 'node:net';
import type { Socket } from 'node:net';
import { checkServerIdentity } from 'node:tls';
import type { ConnectionOptions } from 'node:tls';
import { toPem } from '@webedi/protocols';
import { certificatesOf } from '../certificates.ts';
import { getSetting, stamp, system } from '../context.ts';
import type { Ctx } from '../context.ts';
import { connectionForms } from '../forms/index.ts';
import { messageBytes, receiveFile, safeFileName } from '../messages.ts';
import type { MessageRow } from '../messages.ts';
import { TransportError, asTransportError, logStep, matcher } from './driver.ts';
import type { JobRow, Open, Outcome, Report } from './driver.ts';

export const quiet = (): void => undefined;
export const pause = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
export const maxBytes = (ctx: Ctx): number => getSetting<{ maxFileMb: number }>(ctx, 'general').maxFileMb * 1024 * 1024;
/** Time for a file: a slow line may take long, a dead one may not. */
export const patience = (bytes: number): number => 60_000 + bytes / 5;

/** Ends what hangs. `stop` has to close the connection, nobody waits for the promise any more. */
export async function within<T>(ms: number, work: Promise<T>, stop: () => void): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  work.catch(quiet);
  try { return await Promise.race([work, new Promise<never>((_, no) => { timer = setTimeout(() => { stop(); no(new TransportError('net.timeout', `no answer within ${Math.round(ms / 1000)} s`)); }, ms); })]); } finally { clearTimeout(timer); }
}

// ------------------------------------------------------------ errors without secrets

/** Servers like to repeat what they were sent, so passwords are taken out of everything that is shown or stored. */
export function withoutSecrets(c: Open, text: string): string {
  const secrets = connectionForms[c.kind].fields.filter((f) => f.kind.startsWith('secret')).map((f) => c.config[f.name]).filter((v): v is string => typeof v === 'string' && v !== '');
  const users = [c.config.user, c.config.smtpUser, c.config.imapUser].filter((v) => typeof v === 'string');
  const forms = secrets.flatMap((s) => [s, encodeURIComponent(s), ...[s, ...users.flatMap((u) => [`${u}:${s}`, `\0${u}\0${s}`])].map((x) => Buffer.from(x).toString('base64'))]);
  // Hiding every "b" of a text would tell that the password is "b".
  return [...new Set(forms)].filter((s) => s.length > 3).sort((a, b) => b.length - a.length).reduce((t, s) => t.replaceAll(s, '•••'), text).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
}
export function failure(c: Open, e: unknown): TransportError {
  const t = asTransportError(e);
  return new TransportError(t.code, withoutSecrets(c, t.message), t.retry);
}
export const failed = (c: Open, e: unknown): Outcome => { const t = failure(c, e); return { ok: false, code: t.code, detail: t.message, retry: t.retry }; };
export function reportError(c: Open, report: Report, step: string, e: unknown): void { const t = failure(c, e); report({ step, state: 'error', code: t.code, detail: t.message }); }

// ------------------------------------------------------------ reaching a server

/** A chosen certificate is the only one that counts. The very same certificate is also fine under another host name. */
export function tlsOptions(ctx: Ctx, c: Open, host: string): ConnectionOptions {
  const pinned = certificatesOf(ctx, c.config.serverCertificateId);
  return {
    host, ...(isIP(host) ? {} : { servername: host }),
    ...(pinned.length === 0 ? {} : {
      ca: pinned.map((der) => toPem(der)), allowPartialTrustChain: true,
      checkServerIdentity: (name, cert) => (pinned.some((der) => cert.raw.equals(der)) ? undefined : checkServerIdentity(name, cert)),
    }),
  };
}

export function openSocket(host: string, port: number): Promise<Socket> {
  const socket = connect({ host, port });
  return within(20_000, new Promise<Socket>((yes, no) => { socket.once('connect', () => { socket.off('error', no); socket.on('error', quiet); yes(socket); }).once('error', no); }), () => socket.destroy());
}
/** The first two steps of every test. Returns the open connection, or nothing after it has reported why. */
export async function reach(c: Open, host: string, port: number, report: Report): Promise<Socket | undefined> {
  let step = 'dns';
  try {
    if (!isIP(host)) report({ step, state: 'ok', code: 'resolved', detail: `${host} → ${(await within(15_000, lookup(host), quiet)).address}` });
    step = 'tcp';
    const socket = await openSocket(host, port);
    report({ step, state: 'ok', code: 'reachable', detail: `${host}:${port}` });
    return socket;
  } catch (e) { reportError(c, report, step, e); return undefined; }
}

// ------------------------------------------------------------ memory

/** Files that stay on the server and mails that stay unread must not be taken, or complained about, again and again. */
export const isSeen = (ctx: Ctx, c: Open, key: string): boolean => ctx.db.get('SELECT 1 FROM seen WHERE connection_id = ? AND key = ?', c.id, key) !== undefined;
export function markSeen(ctx: Ctx, c: Open, key: string, messageId?: number): void {
  ctx.db.run('INSERT INTO seen (connection_id, key, at, message_id) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING', c.id, key, stamp(ctx), messageId ?? null);
}
/** Forgets what has been gone from the server for a while. Not at once: a listing may be incomplete for a moment. */
export function pruneSeen(ctx: Ctx, c: Open, isThere: (key: string) => boolean): void {
  const before = new Date(ctx.now().getTime() - 7 * 86_400_000).toISOString();
  for (const { key } of ctx.db.all<{ key: string }>('SELECT key FROM seen WHERE connection_id = ? AND at < ?', c.id, before)) if (!isThere(key)) ctx.db.run('DELETE FROM seen WHERE connection_id = ? AND key = ?', c.id, key);
}
/** Values that must stay the same when the job runs again. */
export const jobData = (ctx: Ctx, job: JobRow): Record<string, unknown> => JSON.parse(ctx.db.get<{ data: string }>('SELECT data FROM jobs WHERE id = ?', job.id)?.data ?? '{}') as Record<string, unknown>;
export function setJobData(ctx: Ctx, job: JobRow, change: Record<string, unknown>): void { ctx.db.update('jobs', job.id, { data: JSON.stringify({ ...jobData(ctx, job), ...change }) }); }
export function fixed(ctx: Ctx, job: JobRow, name: string, make: () => string): string {
  const old = jobData(ctx, job)[name];
  if (typeof old === 'string') return old;
  const value = make(); setJobData(ctx, job, { [name]: value });
  return value;
}

// ------------------------------------------------------------ folders on a server

export interface RemoteFile { name: string; size: number; /** Changes when the file changes. */ stamp: string }
/** SFTP and FTP behind one face. */
export interface Remote {
  /** Regular files only. */
  list(dir: string): Promise<RemoteFile[]>;
  /** Undefined when there is no such file, or when the server does not tell. */
  size(path: string): Promise<number | undefined>;
  /** Stops soon after `limit` bytes. */
  read(path: string, limit: number): Promise<Uint8Array>;
  write(path: string, bytes: Uint8Array): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  makeDir(dir: string): Promise<void>;
  /** For servers whose listing has no exact dates. */
  exactStamp?(path: string): Promise<string | undefined>;
  alive(): boolean;
}

export const join = (dir: string, name: string): string => (dir.endsWith('/') ? dir : `${dir}/`) + name;
const sameDir = (a: string, b: string): boolean => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');
const numbered = (name: string, n: number): string => { const dot = name.lastIndexOf('.'); return n === 0 ? name : dot > 0 ? `${name.slice(0, dot)}_${n}${name.slice(dot)}` : `${name}_${n}`; };
async function freeName(remote: Remote, dir: string, wanted: string): Promise<string> { for (let n = 0; ; n++) { const to = join(dir, numbered(wanted, n)); if (await remote.size(to) === undefined) return to; } }
/** Renames without ever replacing a file that is there already. `before` hears the name that is tried next. */
async function renameFree(remote: Remote, from: string, dir: string, wanted: string, before: (path: string) => void = quiet): Promise<string> {
  for (let n = 0; ; n++) {
    const to = join(dir, numbered(wanted, n));
    if (await remote.size(to) !== undefined) continue;
    before(to);
    try { await remote.rename(from, to); return to; } catch (e) {
      // Somebody else was faster.
      if (n < 1000 && remote.alive() && await remote.size(to) !== undefined && await remote.size(from) !== undefined) continue;
      throw e;
    }
  }
}

const usable = (name: string): boolean => name !== '' && !name.startsWith('.') && !/[/\\\u0000-\u001f]/.test(name);

export async function pollFiles(ctx: Ctx, c: Open, remote: Remote): Promise<void> {
  const dir = String(c.config.inDir); const suffix = String(c.config.tmpSuffix || '.tmp').toLowerCase(); const wanted = matcher(c.config.inPattern);
  const after = c.config.afterRead ?? 'delete'; const archive = String(c.config.archiveDir ?? '');
  if (after === 'move' && (archive === '' || sameDir(archive, dir))) throw new TransportError('net.same-folder', archive, false);
  const key = (f: RemoteFile, kind = 'file'): string => `${kind}:${join(dir, f.name)}|${f.size}|${f.stamp}`;
  const all = await remote.list(dir); const limit = maxBytes(ctx); const big = `big${limit}`;
  const there = new Set(all.flatMap((f) => [key(f), key(f, big)])); const names = new Set(all.map((f) => join(dir, f.name)));
  pruneSeen(ctx, c, (k) => there.has(k) || (k.startsWith('exact:') && names.has(k.slice(6, k.lastIndexOf('|', k.lastIndexOf('|') - 1)))));
  const files = all.filter((f) => usable(f.name) && f.size > 0 && wanted(f.name) && !f.name.toLowerCase().endsWith(suffix) && !isSeen(ctx, c, key(f, big)) && !(after === 'keep' && isSeen(ctx, c, key(f)))).sort((a, b) => (a.name < b.name ? -1 : 1));
  if (files.length === 0) return;
  // The partner may still be writing: such a file looks different a moment later.
  await pause(1000);
  const later = new Map((await remote.list(dir)).map((f) => [f.name, key(f)]));
  let problem: TransportError | undefined;
  for (const f of files) {
    if (later.get(f.name) !== key(f)) continue;
    const path = join(dir, f.name);
    try {
      if (f.size > limit) { markSeen(ctx, c, key(f, big)); throw new TransportError('net.too-big', `${f.name}, ${(f.size / 1024 / 1024).toFixed(1)} MB`, false); }
      let exact: string | undefined;
      if (after === 'keep' && remote.exactStamp) {
        const at = await remote.exactStamp(path);
        if (at) exact = key({ ...f, stamp: at }, 'exact');
        // The listing shows minutes only. Its date is good enough as soon as that minute is over.
        const settled = !at || ctx.now().getTime() - Date.parse(at) > 90_000;
        if (exact && isSeen(ctx, c, exact)) { if (settled) markSeen(ctx, c, key(f)); continue; }
        if (settled) exact = undefined;
      }
      const bytes = await remote.read(path, limit);
      if (bytes.length !== f.size && bytes.length !== await remote.size(path)) throw new TransportError('net.incomplete', `${f.name}, ${bytes.length} / ${f.size}`);
      const r = store(ctx, c, bytes, f.name);
      if (after === 'delete') await remote.remove(path);
      else if (after === 'move') { await remote.makeDir(archive); await renameFree(remote, path, archive, f.name); }
      else markSeen(ctx, c, exact ?? key(f), r);
    } catch (e) {
      const t = failure(c, e);
      if (!remote.alive()) throw t;
      logStep(ctx, c.id, { level: t.code === 'net.too-big' ? 'warning' : 'error', step: 'file', code: t.code, detail: t.message.includes(f.name) ? t.message : `${f.name}: ${t.message}` });
      if (t.code !== 'net.too-big') problem ??= t;
    }
  }
  if (problem) throw problem;
}

/** Only after this returned may anything on the other side be deleted, moved or marked. */
export function store(ctx: Ctx, c: Open, bytes: Uint8Array, name: string): number {
  let r;
  try { r = receiveFile(ctx, system, { bytes, fileName: name, source: c.kind, connectionId: c.id, ...(c.partnerId ? { partnerId: c.partnerId } : {}) }); }
  catch (e) { ctx.log.error(e, `connection ${c.name}`); throw new TransportError('net.storage', `${name}: ${e instanceof Error ? e.message : String(e)}`); }
  logStep(ctx, c.id, { level: 'info', step: 'file', code: r.duplicate ? 'duplicate' : 'received', detail: name });
  return r.id;
}

async function sendFile(ctx: Ctx, c: Open, remote: Remote, job: JobRow, m: MessageRow): Promise<string> {
  const dir = c.config.outDir as string | undefined;
  if (!dir) throw new TransportError('net.no-out-folder', c.name, false);
  const bytes = messageBytes(ctx, m); const name = safeFileName(m.file_name); const temporary = join(dir, name + String(c.config.tmpSuffix || '.tmp'));
  // The connection was lost during the renaming the last time: the file may have got its name nevertheless.
  const last = jobData(ctx, job).target;
  if (typeof last === 'string' && await remote.size(temporary) === undefined && await remote.size(last) === bytes.length) { setJobData(ctx, job, { target: undefined }); return last; }
  if (c.config.directName === true) {
    // A file that broke off keeps its name for the next try, otherwise the partner would find both.
    if (typeof last === 'string' && await remote.size(last) === bytes.length) { setJobData(ctx, job, { target: undefined }); return last; }
    const target = typeof last === 'string' ? last : await freeName(remote, dir, name);
    setJobData(ctx, job, { target });
    await remote.write(target, bytes);
    const size = await remote.size(target);
    if (size !== undefined && size !== bytes.length) throw new TransportError('net.incomplete', `${name}, ${size} / ${bytes.length}`);
    setJobData(ctx, job, { target: undefined });
    return target;
  }
  try {
    await remote.write(temporary, bytes);
    const arrived = await remote.size(temporary);
    if (arrived !== undefined && arrived !== bytes.length) throw new TransportError('net.incomplete', `${name}, ${arrived} / ${bytes.length}`);
    const target = await renameFree(remote, temporary, dir, name, (to) => { setJobData(ctx, job, { target: to }); });
    setJobData(ctx, job, { target: undefined });
    return target;
  } catch (e) {
    if (remote.alive()) await remote.remove(temporary).catch(quiet);
    throw e;
  }
}
export async function sendFiles(ctx: Ctx, c: Open, remote: Remote, jobs: { job: JobRow; message: MessageRow }[]): Promise<Map<number, Outcome>> {
  const out = new Map<number, Outcome>();
  for (const { job, message } of jobs) {
    try { out.set(job.id, { ok: true, state: 'sent', text: await sendFile(ctx, c, remote, job, message) }); } catch (e) {
      out.set(job.id, failed(c, e));
      if (!remote.alive()) { for (const j of jobs) if (!out.has(j.job.id)) out.set(j.job.id, failed(c, e)); break; }
    }
  }
  return out;
}
/** Runs the jobs in one session. When there is no session, all of them share the reason. */
export async function inSession<T>(c: Open, jobs: { job: JobRow }[], open: () => Promise<T>, use: (s: T) => Promise<Map<number, Outcome>>): Promise<Map<number, Outcome>> {
  let s: T;
  try { s = await open(); } catch (e) { const o = failed(c, e); return new Map(jobs.map(({ job }) => [job.id, o])); }
  return use(s);
}

export async function testFolders(c: Open, check: (dir: string, step: 'receive' | 'send') => Promise<void>, report: Report): Promise<void> {
  for (const [step, dir] of [['receive', c.config.inDir], ['send', c.config.outDir]] as const) {
    if (!dir) { report({ step, state: 'ok', code: 'not-set' }); continue; }
    try { await check(String(dir), step); report({ step, state: 'ok', code: 'folder-ok', detail: String(dir) }); } catch (e) { const t = failure(c, e); report({ step, state: 'error', code: t.code, detail: `${String(dir)}: ${t.message}` }); }
  }
  const { afterRead, archiveDir, inDir } = c.config;
  if (inDir && afterRead === 'move' && (!archiveDir || sameDir(String(archiveDir), String(inDir)))) report({ step: 'receive', state: 'error', code: 'net.same-folder', detail: String(archiveDir ?? '') });
}

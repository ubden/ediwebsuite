/** Backup and restore of the whole installation, and the nightly clean-up. */
import { randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as sqlite from 'node:sqlite';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { audit, getSetting, stamp } from './context.ts';
import type { Actor, Ctx } from './context.ts';
import { SqliteDb } from './db.ts';
import { Secrets } from './secrets.ts';
import { tarEnd, tarHeader, tarPadding, unpackTar } from './tar.ts';
import { UserError } from './texts.ts';
import { version } from './version.ts';

const dbName = 'webedi.db'; const manifestName = 'manifest.json'; const incomingDir = 'restore-ready';
/** Not part of a backup: made again by the program, or belongs to this computer only. */
const skipped = (name: string): boolean => /^(backups|logs|tmp|restore-.*|before-restore-.*|backup-.*)$/.test(name);
const allowed = /^(manifest\.json|webedi\.db|[a-z0-9-]+(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)+)$/;
interface Manifest { app: 'webedi'; version: string; createdAt: string; key: { salt: string; key: string } }

function* filesBelow(dir: string, prefix: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) yield* filesBelow(join(dir, e.name), `${prefix}${e.name}/`);
    else if (e.isFile()) yield prefix + e.name;
  }
}

/** The backup as a stream (.tar.gz). Passwords and private keys inside are encrypted with `password`. */
export async function createBackup(ctx: Ctx, actor: Actor, password: string): Promise<Readable> {
  await ctx.secrets.ready;
  const copy = join(ctx.dataDir, `backup-${randomBytes(6).toString('hex')}.db`); const now = ctx.now();
  await ctx.db.snapshot(copy);
  const manifest: Manifest = { app: 'webedi', version, createdAt: stamp(ctx), key: ctx.secrets.exportKey(password) };
  audit(ctx, actor, 'backup', 'settings');
  async function* parts(): AsyncGenerator<Buffer> {
    try {
      const text = Buffer.from(JSON.stringify(manifest));
      yield tarHeader(manifestName, text.length, now); yield text; yield tarPadding(text.length);
      const entries: [string, string][] = [[dbName, copy]];
      for (const e of readdirSync(ctx.dataDir, { withFileTypes: true })) if (e.isDirectory() && !skipped(e.name)) for (const f of filesBelow(join(ctx.dataDir, e.name), `${e.name}/`)) entries.push([f, join(ctx.dataDir, f)]);
      for (const [name, path] of entries) {
        const { size } = statSync(path, { throwIfNoEntry: false }) ?? {};
        if (size === undefined) continue;
        yield tarHeader(name, size, now);
        if (size > 0) yield* createReadStream(path, { end: size - 1 }) as AsyncIterable<Buffer>;
        yield tarPadding(size);
      }
      yield tarEnd();
    } finally { rmSync(copy, { force: true }); }
  }
  const zip = createGzip({ level: 6 });
  void pipeline(Readable.from(parts()), zip).catch((e: unknown) => { ctx.log.error(e, 'backup'); zip.destroy(e as Error); });
  return zip;
}

/** Only names a backup of this program can contain are accepted. */
const unpack = (file: string, target: string): Promise<void> => unpackTar(file, target, { place: (name) => (allowed.test(name) ? name : undefined), wrong: () => new UserError('backup-file', {}, 422) });

/** Checks an uploaded backup and lays it ready. It takes effect at the next start, so that nothing changes under a running program. */
export async function prepareRestore(ctx: Ctx, actor: Actor, upload: Readable, password: string): Promise<{ createdAt: string; version: string }> {
  const work = join(ctx.dataDir, `restore-${randomBytes(6).toString('hex')}`); mkdirSync(work);
  try {
    const packed = join(work, 'upload'); const target = join(work, 'data'); mkdirSync(target);
    await pipeline(upload, createWriteStream(packed));
    await unpack(packed, target);
    if (!existsSync(join(target, manifestName)) || !existsSync(join(target, dbName))) throw new UserError('backup-file', {}, 422);
    const manifest = JSON.parse(readFileSync(join(target, manifestName), 'utf8')) as Manifest;
    let key: Buffer;
    try { key = Secrets.openKey(manifest.key, password); } catch { throw new UserError('backup-password', {}, 422); }
    let db: SqliteDb;
    try {
      const probe = new sqlite.DatabaseSync(join(target, dbName));
      const ok = (probe.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check === 'ok'; const theirs = Number((probe.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
      probe.close();
      if (!ok) throw new UserError('backup-file', {}, 422);
      if (theirs > ctx.db.version) throw new UserError('backup-newer', { version: manifest.version }, 422);
      db = new SqliteDb(join(target, dbName));
    } catch (e) { throw e instanceof UserError ? e : new UserError('backup-file', {}, 422); }
    // What was waiting when the backup was made may have been sent since. A person decides about it.
    db.run("UPDATE jobs SET status = 'held' WHERE status IN ('waiting', 'running')");
    db.run('DELETE FROM sessions');
    db.insert('audit', { at: stamp(ctx), user_name: actor.name, action: 'restore', object: 'settings', detail: manifest.createdAt });
    db.close();
    const secrets = new Secrets(target); await secrets.ready; await secrets.importKey(key);
    const ready = join(ctx.dataDir, incomingDir); rmSync(ready, { recursive: true, force: true });
    renameSync(target, ready);
    return { createdAt: manifest.createdAt, version: manifest.version };
  } finally { rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
}

/** Where the start looks for a database that takes the place of the one in PostgreSQL. */
export const replacement = 'restore.db';
/** Runs before the database is opened. The old state is moved aside, never deleted. */
export function applyRestore(dataDir: string, now = new Date(), postgres = false): string | undefined {
  const ready = join(dataDir, incomingDir);
  if (!existsSync(join(ready, dbName))) return undefined;
  const aside = join(dataDir, `before-restore-${now.toISOString().slice(0, 19).replace(/[:T]/g, '-')}`); mkdirSync(aside, { recursive: true });
  for (const e of readdirSync(dataDir, { withFileTypes: true })) if (!(e.isDirectory() && skipped(e.name))) renameSync(join(dataDir, e.name), join(aside, e.name));
  for (const name of readdirSync(ready)) if (name !== manifestName) renameSync(join(ready, name), join(dataDir, postgres && name === dbName ? replacement : name));
  rmSync(ready, { recursive: true, force: true });
  return aside;
}

// ------------------------------------------------------------ every night

const keepCopies = 7;
/** A copy of the database per day, and the removal of what is no longer needed. */
export async function nightly(ctx: Ctx): Promise<void> {
  const now = stamp(ctx); const before = (days: number): string => new Date(ctx.now().getTime() - days * 86_400_000).toISOString();
  ctx.db.run('DELETE FROM sessions WHERE expires_at < ?', now);
  const dir = join(ctx.dataDir, 'backups'); const today = join(dir, `webedi-${now.slice(0, 10)}.db`);
  if (existsSync(today)) return;
  mkdirSync(dir, { recursive: true });
  await ctx.db.snapshot(`${today}.part`); renameSync(`${today}.part`, today);
  for (const old of readdirSync(dir).filter((f) => /^webedi-\d{4}-\d\d-\d\d\.db$/.test(f)).sort().slice(0, -keepCopies)) rmSync(join(dir, old));
  ctx.db.run('DELETE FROM connection_log WHERE at < ?', before(90));
  ctx.db.run("DELETE FROM jobs WHERE status = 'done' AND done_at < ?", before(90));

  const { keepMonths } = getSetting<{ keepMonths?: number }>(ctx, 'general');
  if (!keepMonths) return;
  const limit = ctx.now(); limit.setMonth(limit.getMonth() - keepMonths);
  // Files that still count stay: open jobs, and call-offs that nothing newer has replaced.
  const old = ctx.db.all<{ id: number; file_path: string }>(`SELECT m.id, m.file_path FROM messages m WHERE m.created_at < ?
    AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.message_id = m.id AND j.status <> 'done') AND NOT EXISTS (SELECT 1 FROM transfers t WHERE t.message_id = m.id AND t.closed_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM call_offs c JOIN call_off_items i ON i.call_off_id = c.id WHERE c.message_id = m.id AND i.current = 1) LIMIT 5000`, limit.toISOString());
  ctx.db.tx(() => { for (const m of old) ctx.db.run('DELETE FROM messages WHERE id = ?', m.id); });
  for (const m of old) if (!ctx.db.get('SELECT 1 FROM messages WHERE file_path = ?', m.file_path)) rmSync(join(ctx.dataDir, m.file_path), { force: true });
  if (old.length > 0) audit(ctx, { name: 'system', role: 'admin' }, 'clean-up', 'message', undefined, `${old.length} < ${limit.toISOString().slice(0, 10)}`);
}

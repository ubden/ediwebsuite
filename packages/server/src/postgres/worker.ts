/** Holds the connection. The server waits for each answer, see `index.ts`. */
import { existsSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import type { MessagePort } from 'node:worker_threads';
import type pg from 'pg';
import { SqliteDb, migrations } from '../db.ts';
import { connect, migrate, passing, takeLock, versionOf } from './connect.ts';
import { fromSqlite, toSqlite } from './copy.ts';

export interface Start {
  url: string; port: MessagePort; signal: Int32Array<SharedArrayBuffer>; patience: number;
  /** A SQLite file that takes the place of everything in the database. What was there is written to `keep` first. */
  replace?: { file: string; keep: string };
  /** The state before an update that failed. It is only needed when the new version has changed the database already. */
  rollback?: string;
  /** Where to write a copy before a new version changes the tables. */
  before: string;
  /** A SQLite file whose content is taken over when the database is still empty. */
  fill?: string;
}
export type Request = { do: 'query'; sql: string; params: unknown[] } | { do: 'exec'; sql: string } | { do: 'close' };
export interface Failure { message: string; code?: string | undefined; away?: boolean }
export type Reply = { rows: Record<string, unknown>[]; count: number } | { error: Failure };
export type Opened = { version: number; filled: boolean; tables: string[] } | { note: string } | { error: Failure };

const o = workerData as Start;
const pause = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
const limit = 30_000;
const failure = (e: unknown, away = false): { error: Failure } => { const x = e as Error & { code?: string }; return { error: { message: x.message || x.code || String(e), code: x.code, ...(away ? { away } : {}) } }; };

let client: pg.Client | undefined; let pid = 0; let names = new Map<string, string>();
/** `broken`: the connection was lost in the middle of a transaction. Nothing may run until the server has given it up. */
let work: 'none' | 'open' | 'broken' = 'none';
let failedAt = 0;

function use(c: pg.Client): void {
  client = c; pid = (c as unknown as { processID: number }).processID; names = new Map();
  c.on('error', () => { gone(c); }); c.on('end', () => { gone(c); });
}
function gone(c: pg.Client): void {
  if (client !== c) return;
  client = undefined; if (work === 'open') work = 'broken';
  (c as unknown as { connection: { stream: { destroy(): void } } }).connection.stream.destroy();
}
async function again(): Promise<pg.Client> {
  // Whoever asks is waiting, and with it everybody else. So one failure counts for a moment.
  if (Date.now() - failedAt < 1000) throw new Error('The database cannot be reached');
  const c = await connect(o.url, 'webedi').catch((e: unknown) => { failedAt = Date.now(); throw e; });
  let free = await takeLock(c);
  // The other end may not have noticed that the old connection is dead. It is ours, so it can go.
  if (!free && pid) { await c.query('SELECT pg_terminate_backend($1) FROM pg_stat_activity WHERE pid = $1 AND application_name = $2', [pid, 'webedi']).catch(() => undefined); for (let i = 0; i < 10 && !free; i++) { await pause(100); free = await takeLock(c); } }
  if (!free) { failedAt = Date.now(); void c.end().catch(() => undefined); throw new Error('Another WebEDI server uses the database'); }
  use(c); return c;
}

async function answer(r: Request): Promise<Reply> {
  if (r.do === 'close') { const c = client; client = undefined; await c?.end().catch(() => undefined); return { rows: [], count: 0 }; }
  const plain = r.do === 'exec' ? r.sql : '';
  if (work === 'broken') { if (plain !== 'ROLLBACK') return failure(new Error('The connection to the database was lost'), true); work = 'none'; return { rows: [], count: 0 }; }
  let c = client;
  if (!c) { if (plain === 'ROLLBACK') return { rows: [], count: 0 }; try { c = await again(); } catch (e) { return failure(e, true); } }
  try {
    let late: ReturnType<typeof setTimeout> | undefined;
    const slow = new Promise<never>((_, no) => { late = setTimeout(() => { no(Object.assign(new Error('The database does not answer'), { code: 'ETIMEDOUT' })); }, limit); });
    let name = r.do === 'query' ? names.get(r.sql) : undefined; if (r.do === 'query' && !name) names.set(r.sql, (name = `q${names.size}`));
    const result = await Promise.race([r.do === 'exec' ? c.query(r.sql) : c.query({ name: name!, text: r.sql, values: r.params }), slow]).finally(() => { clearTimeout(late); });
    if (r.do === 'exec') {
      // After a failed statement PostgreSQL turns COMMIT into ROLLBACK without a complaint.
      if (plain === 'COMMIT' && result.command !== 'COMMIT') { work = 'none'; return failure(new Error('The transaction had failed and was undone')); }
      work = plain === 'BEGIN' ? 'open' : plain === 'COMMIT' || plain === 'ROLLBACK' ? 'none' : work;
      return { rows: [], count: 0 };
    }
    return { rows: result.rows as Record<string, unknown>[], count: result.rowCount ?? 0 };
  } catch (e) {
    const lost = client !== c || passing(e); if (lost) gone(c);
    return failure(e, lost);
  }
}

async function open(): Promise<void> {
  const until = Date.now() + o.patience; let said = '';
  const note = (text: string): void => { if (text !== said) parentPort!.postMessage({ note: said = text } satisfies Opened); };
  let c: pg.Client;
  for (;;) {
    try {
      c = await connect(o.url, 'webedi');
      if (await takeLock(c)) break;
      void c.end().catch(() => undefined); note('Another WebEDI server uses the database, waiting for it to end');
      if (Date.now() > until) throw Object.assign(new Error('Another WebEDI server uses the database'), { final: true });
    } catch (e) {
      if (!passing(e) || Date.now() > until) throw e;
      note(`Waiting for the database: ${(e as Error).message || (e as { code?: string }).code}`);
    }
    await pause(1000);
  }
  use(c);
  let version = 0; let filled = false;
  const theirs = await versionOf(c); const own = migrations().at(-1)!.version; const newer = theirs > own;
  if (newer && !o.rollback && !o.replace) throw Object.assign(new Error('The database was changed by a newer version of WebEDI Suite'), { final: true });
  if (theirs > 0 && theirs < own && !o.replace) await toSqlite(c, o.before);
  if (!newer) version = await inside(c, () => migrate(c));
  const inUse = async (): Promise<boolean> => (await c.query('SELECT 1 FROM users LIMIT 1')).rowCount !== 0;
  if (newer && !o.replace) version = await fromSqlite(c, o.rollback!);
  else if (o.replace) {
    if (!newer && await inUse()) await toSqlite(c, o.replace.keep);
    version = await fromSqlite(c, o.replace.file); filled = true;
  } else if (o.fill && existsSync(o.fill) && !(await inUse())) {
    const db = new SqliteDb(o.fill); const worth = db.get('SELECT 1 FROM users LIMIT 1') !== undefined; db.close();
    if (worth) { version = await fromSqlite(c, o.fill); filled = true; }
  }
  const tables = (await c.query<{ name: string }>("SELECT table_name AS name FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'id'")).rows.map((r) => r.name);
  parentPort!.postMessage({ version, filled, tables } satisfies Opened);
}
async function inside<T>(c: pg.Client, fn: () => Promise<T>): Promise<T> {
  await c.query('BEGIN');
  try { const r = await fn(); await c.query('COMMIT'); return r; } catch (e) { await c.query('ROLLBACK').catch(() => undefined); throw e; }
}

try {
  await open();
  o.port.on('message', (r: Request) => {
    void answer(r).catch((e: unknown) => failure(e)).then((reply) => { o.port.postMessage(reply); Atomics.store(o.signal, 0, 1); Atomics.notify(o.signal, 0); if (r.do === 'close') o.port.close(); });
  });
} catch (e) { parentPort!.postMessage(failure(e) satisfies Opened); void client?.end().catch(() => undefined); o.port.close(); }

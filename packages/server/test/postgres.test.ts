/** PostgreSQL in place of the file. The statements are always checked, the rest needs a server: see `database.ts`. */
import { copyFileSync, existsSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, test } from 'vitest';
import { startApp } from '../src/app.ts';
import type { App } from '../src/app.ts';
import { SqliteDb, migrations } from '../src/db.ts';
import { openPostgres } from '../src/postgres/index.ts';
import type { PostgresDb } from '../src/postgres/index.ts';
import { schema, statement } from '../src/postgres/sql.ts';
import { silentLog } from '../src/context.ts';
import { wakeQueue } from '../src/queue.ts';
import { command, databaseFor, dropDatabase, onPostgres } from './database.ts';
import { client, discard, open, password, temporary, world } from './helpers.ts';
import type { World } from './helpers.ts';

test('statements are numbered outside of texts, and search like SQLite', () => {
  expect(statement("SELECT '?', x FROM t WHERE a = ? AND (', ' || b || ',') LIKE ? AND c = 'it''s ?' LIMIT ?")).toBe(`SELECT '?', x FROM t WHERE a = $1 AND (', ' || b || ',') COLLATE "C" ILIKE $2 ESCAPE '' AND c = 'it''s ?' LIMIT $3`);
  expect(statement('SELECT 1 FROM t WHERE lower(a) = lower(?)')).toBe('SELECT 1 FROM t WHERE lower(a) = lower($1 COLLATE "C")');
});
test('nothing of SQLite is left in the schema', () => {
  for (const m of migrations()) expect(schema(m.sql()), m.file).not.toMatch(/STRICT|ROWID|VIRTUAL|NOCASE|json_valid|\bTEXT\b|\bINTEGER\b|\bBLOB\b|\bREAL\b|--/);
});

const quiet = { log: silentLog, patience: 1500, before: 'not-used' }; const at = '2026-01-02T03:04:05.000Z';
const row = (name: string): { data: string; created_at: string; updated_at: string } => ({ data: JSON.stringify({ name, role: 'customer' }), created_at: at, updated_at: at });

describe.runIf(onPostgres)('the database', () => {
  const dir = temporary(); let url = ''; let db: PostgresDb;
  beforeAll(async () => { url = (await databaseFor(dir)).database!; db = await openPostgres(url, quiet); });
  afterAll(async () => { db.close(); await discard(dir); });
  const cut = async (): Promise<void> => { await command(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${new URL(url).pathname.slice(1)}'`); await new Promise((r) => { setTimeout(r, 100); }); };

  it('has the same tables, columns and rules as SQLite', () => {
    const lite = new SqliteDb(':memory:'); expect(db.version).toBe(lite.version);
    const names = lite.all<{ name: string }>("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").map((t) => t.name);
    expect(db.all<{ name: string }>("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'webedi' AND table_name <> 'schema_version'").map((t) => t.name).sort()).toEqual(names.sort());
    for (const t of names) {
      const a = lite.all<{ name: string; notnull: number; hidden: number; pk: number }>(`SELECT name, "notnull", hidden, pk FROM pragma_table_xinfo('${t}')`).map((c) => [c.name, c.notnull || c.pk ? 1 : 0, c.hidden ? 1 : 0]);
      const b = db.all<{ name: string; required: number; made: number }>("SELECT column_name AS name, is_nullable = 'NO' AS required, is_generated = 'ALWAYS' AS made FROM information_schema.columns WHERE table_schema = 'webedi' AND table_name = ? ORDER BY ordinal_position", t).map((c) => [c.name, c.required, c.made]);
      expect(b, t).toEqual(a);
      const links = lite.all<{ from: string; table: string; on_delete: string }>(`SELECT "from", "table", on_delete FROM pragma_foreign_key_list('${t}')`).map((f) => `${f.from} ${f.table} ${f.on_delete}`).sort();
      const action = { a: 'NO ACTION', c: 'CASCADE', n: 'SET NULL' } as Record<string, string>;
      expect(db.all<{ c: string; r: string; d: string }>("SELECT a.attname AS c, f.relname AS r, k.confdeltype AS d FROM pg_constraint k JOIN pg_class s ON s.oid = k.conrelid JOIN pg_class f ON f.oid = k.confrelid JOIN pg_attribute a ON a.attrelid = s.oid AND a.attnum = k.conkey[1] WHERE k.contype = 'f' AND s.relname = ?", t).map((x) => `${x.c} ${x.r} ${action[x.d]}`).sort(), t).toEqual(links);
      const unique = lite.all<{ u: number }>(`SELECT "unique" AS u FROM pragma_index_list('${t}') WHERE origin <> 'pk'`);
      expect(db.get<{ all: number; one: number }>("SELECT count(*) AS all, count(*) FILTER (WHERE i.indisunique) AS one FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid WHERE c.relname = ? AND NOT i.indisprimary", t), t).toEqual({ all: unique.length, one: unique.filter((x) => x.u).length });
    }
    lite.close();
  });
  it('gives the same kinds of values', () => {
    const id = db.insert('partners', { ...row('Ünal') }); expect(id).toBe(1);
    expect(db.get('SELECT * FROM partners')).toEqual({ id: 1, data: row('Ünal').data, created_at: at, updated_at: at, name: 'Ünal', role: 'customer' });
    db.insert('certificates', { name: 'c', kind: 'ca', der: new Uint8Array([0, 1, 255]), sha256: 'x', valid_from: at, valid_to: at, created_at: at }); expect(Buffer.from(db.get<{ der: Uint8Array }>('SELECT der FROM certificates')!.der)).toEqual(Buffer.from([0, 1, 255]));
    db.insert('ledger', { partner_id: 1, item_key: 'k', at, kind: 'opening', quantity: 0.1 }); db.insert('ledger', { partner_id: 1, item_key: 'k', at, kind: 'shipment', quantity: 1200 });
    expect(db.get("SELECT sum(quantity) AS q, count(*) AS n, count(*) = 2 AS yes, max(id) AS top, coalesce(sum(shipment_id), 0) AS s FROM ledger")).toEqual({ q: 1200.1, n: 2, yes: 1, top: 2, s: 0 });
  });
  it('replaces the character 0, which it cannot store', () => {
    const id = db.insert('partners', row('Zero \0 \\u0000')); expect(db.get('SELECT name FROM partners WHERE id = ?', id)).toEqual({ name: 'Zero \uFFFD \\u0000' });
    db.insert('audit', { at, user_name: 'a\0b', action: 'x' }); expect(db.get('SELECT user_name AS n FROM audit')).toEqual({ n: 'a\uFFFDb' });
  });
  it('undoes everything or one step, and says so when a failure was overlooked', () => {
    const count = (): number => db.get<{ n: number }>('SELECT count(*) AS n FROM partners')!.n; const start = count();
    expect(() => db.tx(() => { db.insert('partners', row('A')); throw new Error('own'); })).toThrow('own'); expect(count()).toBe(start);
    db.tx(() => { db.insert('partners', row('A')); expect(() => db.tx(() => db.insert('partners', row('a')))).toThrow('UNIQUE'); db.insert('partners', row('B')); }); expect(count()).toBe(start + 2);
    expect(() => db.tx(() => { db.insert('partners', row('C')); try { db.insert('partners', row('c')); } catch { /* overlooked */ } })).toThrow('undone'); expect(count()).toBe(start + 2);
  });
  it('comes back after a lost connection, but never in the middle of a transaction', async () => {
    await cut(); expect(db.get('SELECT 1 AS x')).toEqual({ x: 1 });
    const pid = db.get<{ pid: number }>('SELECT pg_backend_pid() AS pid')!.pid;
    expect(() => db.tx(() => { db.insert('partners', row('Lost')); try { db.all(`SELECT pg_terminate_backend(${pid})`); } catch { /* the connection ends here */ } db.insert('partners', row('Must not stay')); })).toThrow();
    expect(db.all("SELECT 1 FROM partners WHERE name IN ('Lost', 'Must not stay')")).toEqual([]);
  });
  it('is for one server at a time', async () => {
    const notes: string[] = [];
    await expect(openPostgres(url, { ...quiet, log: { ...silentLog, warn: (m) => { notes.push(String(m)); } } })).rejects.toThrow('Another WebEDI server'); expect(notes.join()).toContain('waiting');
  });
  it('is not touched by an older program', async () => {
    db.run('UPDATE schema_version SET version = 999'); db.close();
    await expect(openPostgres(url, quiet)).rejects.toThrow('newer version');
    const c = new pg.Client(url); await c.connect(); await c.query('UPDATE webedi.schema_version SET version = $1', [migrations().at(-1)!.version]); await c.end(); db = await openPostgres(url, quiet);
  });
  it('writes a copy before a new version changes the tables', async () => {
    const before = join(dir, 'before.db'); for (const t of ['report_numbers', 'reports', 'transfers']) db.run(`DROP TABLE ${t}`); db.run('UPDATE schema_version SET version = 1'); const rows = db.all('SELECT * FROM partners ORDER BY id'); db.close();
    db = await openPostgres(url, { ...quiet, before }); expect(db.version).toBe(migrations().at(-1)!.version); for (const t of ['transfers', 'reports']) expect(db.all(`SELECT * FROM ${t}`)).toEqual([]);
    const copy = new SqliteDb(before, 1); expect(copy.version).toBe(1); expect(copy.all('SELECT * FROM partners ORDER BY id')).toEqual(rows); copy.close();
  });
  it('says what is wrong with the address', async () => {
    await expect(openPostgres('postgres://127.0.0.1:1/x', quiet)).rejects.toThrow(/ECONNREFUSED/);
    const u = new URL(url); u.pathname = '/not_there'; await expect(openPostgres(u.href, quiet)).rejects.toThrow('not_there');
  });
});

/** What a user sees, without what differs from start to start. */
const picture = async (app: App): Promise<unknown> => {
  const c = client(app); await c.send('POST', '/api/login', { login: 'ADMIN', password }); const [first] = (await c.get('/api/messages')).items; const one = await c.get(`/api/messages/${first.id}`);
  return { one, list: await c.get('/api/messages'), call: await c.get('/api/call-offs'), shipments: await c.get('/api/shipments'), invoices: await c.get('/api/invoices'), partners: await c.get('/api/master/partners'), found: (await c.get('/api/messages?q=desadv')).total };
};
describe.runIf(onPostgres)('moving between SQLite and PostgreSQL', () => {
  let w: World; const dirs: string[] = []; const apps: App[] = [];
  const start = async (o: Parameters<typeof startApp>[0]): Promise<App> => { const a = await startApp({ port: 0, dpapi: false, queue: false, ...o }); apps.push(a); return a; };
  const end = async (a: App): Promise<void> => { apps.splice(apps.indexOf(a), 1); await a.close(); };
  afterAll(async () => { for (const a of apps) await a.close(); await w.stop(); for (const d of dirs) await discard(d); });

  it('takes over the file of an installation that used SQLite', async () => {
    const dir = temporary(); dirs.push(dir); const { database } = await databaseFor(dir);
    const lite = await start({ dataDir: dir }); await client(lite).send('POST', '/api/setup', { user: { login: 'admin', name: 'A', password, lang: 'tr' }, company: { name: 'Firma' }, demo: true });
    const before = await picture(lite); await end(lite);
    const moved = await start({ dataDir: dir, database: database! }); expect(moved.ctx.db.kind).toBe('postgres'); expect(await picture(moved)).toEqual(before);
    expect(existsSync(join(dir, 'webedi.db'))).toBe(false); expect(readdirSync(join(dir, 'backups')).some((f) => f.startsWith('before-postgres-'))).toBe(true);
    // New rows go on where the old ones ended.
    const top = moved.ctx.db.get<{ n: number }>('SELECT max(id) AS n FROM partners')!.n; expect(moved.ctx.db.insert('partners', row('Next'))).toBe(top + 1); await end(moved);
    // A second start leaves everything as it is, also when somebody puts a file there.
    const other = new SqliteDb(join(dir, 'webedi.db')); other.close(); const again = await start({ dataDir: dir, database: database! }); expect(again.ctx.db.get('SELECT 1 FROM partners WHERE name = ?', 'Next')).toBeDefined(); await end(again);
  });
  it('restores a backup in both directions and keeps what was there', async () => {
    w = await world({ demo: true, queue: false }); const secret = 'a-long-backup-password'; const before = await picture(w.app);
    const bytes = Buffer.from(await (await w.admin.raw('/api/backup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: secret }) })).arrayBuffer());
    for (const target of ['postgres', 'sqlite']) {
      const dir = temporary(); dirs.push(dir); const database = target === 'postgres' ? await databaseFor(dir) : {};
      const a = await start({ dataDir: dir, ...database }); const c = client(a); await c.send('POST', '/api/setup', { user: { login: 'other', name: 'Other', password, lang: 'tr' }, company: { name: 'Before' }, demo: false });
      const f = new FormData(); f.append('password', secret); f.append('file', new Blob([bytes]), 'x.webedi'); expect((await c.raw('/api/restore', { method: 'POST', body: f })).status).toBe(200); await end(a);
      const b = await start({ dataDir: dir, ...database }); expect(b.ctx.db.kind).toBe(target); expect(await picture(b), target).toEqual(before);
      const aside = readdirSync(dir).find((x) => x.startsWith('before-restore-'))!; const old = new SqliteDb(join(dir, aside, 'webedi.db')); expect(old.all('SELECT login FROM users')).toEqual([{ login: 'other' }]); old.close();
      expect(existsSync(join(dir, 'restore.db'))).toBe(false); await end(b);
    }
  });
  it('goes back to the copy when an update has failed', async () => {
    const dir = temporary(); dirs.push(dir); const database = await databaseFor(dir); const a = await start({ dataDir: dir, ...database }); const { db } = a.ctx;
    db.insert('partners', row('Kept')); await db.snapshot(join(dir, 'copy.db')); copyFileSync(join(dir, 'copy.db'), join(dir, 'rollback.db')); db.insert('partners', row('Later')); await end(a);
    // The new version did not change the database: nothing is lost.
    const b = await start({ dataDir: dir, ...database }); expect(b.ctx.db.all('SELECT name FROM partners ORDER BY id')).toEqual([{ name: 'Kept' }, { name: 'Later' }]); expect(existsSync(join(dir, 'rollback.db'))).toBe(false);
    b.ctx.db.run('UPDATE schema_version SET version = 999'); copyFileSync(join(dir, 'copy.db'), join(dir, 'rollback.db')); await end(b);
    const c = await start({ dataDir: dir, ...database }); expect(c.ctx.db.all('SELECT name FROM partners')).toEqual([{ name: 'Kept' }]); await end(c);
  });
});
test.runIf(onPostgres)('a database that is away for a while stops nothing for good', async () => {
  const dir = temporary(); const { database } = await databaseFor(dir); const name = new URL(database!).pathname.slice(1); const app = await open({ dataDir: dir, port: 0, dpapi: false });
  const calls: string[] = []; const hook = createServer((q, r) => { calls.push(q.url!); q.resume(); r.end('ok'); }); await new Promise<void>((r) => { hook.listen(0, '127.0.0.1', r); });
  const state = async (): Promise<number> => (await fetch(`${app.url}/api/state`)).status;
  try {
    const { ctx } = app; await ctx.secrets.ready; expect(await state()).toBe(200);
    const c = ctx.db.insert('connections', { data: JSON.stringify({ kind: 'webhook', name: 'ERP', url: `http://127.0.0.1:${(hook.address() as AddressInfo).port}/x`, auth: 'none', events: ['message.received'], active: true }), created_at: at, updated_at: at });
    ctx.db.insert('messages', { direction: 'in', created_at: at, source: 'upload', file_name: 'a', file_path: 'files/a', size: 1, sha256: 'x', format: 'vda', status: 'processed' });
    // As if the connection had been lost before the result could be written.
    ctx.db.insert('jobs', { kind: 'webhook', connection_id: c, message_id: 1, status: 'running', run_at: at, created_at: at, data: JSON.stringify({ event: 'message.received' }) });
    await command(`ALTER DATABASE ${name} WITH ALLOW_CONNECTIONS false`); await command(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${name}'`);
    await expect.poll(state).toBe(503); wakeQueue(ctx); await new Promise((r) => { setTimeout(r, 200); });
    await command(`ALTER DATABASE ${name} WITH ALLOW_CONNECTIONS true`); await expect.poll(state, { timeout: 5000 }).toBe(200);
    wakeQueue(ctx); await expect.poll(() => ctx.db.get<{ status: string }>('SELECT status FROM jobs')!.status, { timeout: 5000 }).not.toBe('running');
  } finally { await app.close(); hook.close(); await discard(dir); }
});
test.runIf(onPostgres)('the program itself runs on it', async () => {
  const dir = temporary(); const app = await open({ dataDir: dir, port: 0, dpapi: false });
  try { expect(app.ctx.db.kind).toBe('postgres'); expect((await (await fetch(`${app.url}/api/state`)).json() as { setUp: boolean }).setUp).toBe(false); } finally { await app.close(); await dropDatabase(dir); await discard(dir); }
});

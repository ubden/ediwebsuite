/** The whole database between PostgreSQL and a file of SQLite. So a backup fits every installation, and one can move from the one to the other. */
import { rmSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import type pg from 'pg';
import { SqliteDb } from '../db.ts';
import type { Param, Row } from '../db.ts';
import { connect, home, migrate, versionOf } from './connect.ts';

/** The tables in the order in which they were made, so that a row never comes before the one it belongs to. Without columns the database fills itself. */
const tables = (db: SqliteDb): { name: string; columns: string[] }[] =>
  db.all<{ name: string }>("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid").map(({ name }) => ({
    name, columns: db.all<{ name: string }>(`SELECT name FROM pragma_table_xinfo('${name}') WHERE hidden = 0`).map((c) => c.name),
  }));
/** PostgreSQL cannot store the character 0, and cannot read it from JSON. A damaged file can contain it. */
export const clean = (v: unknown): unknown => {
  if (typeof v !== 'string') return v;
  const s = v.includes('\0') ? v.replaceAll('\0', '\uFFFD') : v;
  return /^[[{]/.test(s) && s.includes('\\u0000') ? s.replace(/(?<!\\)((?:\\\\)*)\\u0000/g, '$1\\ufffd') : s;
};

export async function toSqlite(client: pg.Client, file: string): Promise<void> {
  rmSync(file, { force: true });
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const db = new SqliteDb(file, await versionOf(client));
  try {
    for (const { name, columns } of tables(db)) {
      const add = `INSERT INTO ${name} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;
      await client.query(`DECLARE c NO SCROLL CURSOR FOR SELECT ${columns.join(', ')} FROM ${name}`);
      for (;;) {
        const { rows } = await client.query<Row>('FETCH 500 FROM c');
        if (rows.length === 0) break;
        db.tx(() => { for (const r of rows) db.run(add, ...columns.map((c) => r[c] as Param)); });
      }
      await client.query('CLOSE c');
    }
    db.close();
  } catch (e) { db.close(); rmSync(file, { force: true }); throw e; } finally { await client.query('ROLLBACK').catch(() => undefined); }
}

/** Replaces everything in PostgreSQL. All or nothing. */
export async function fromSqlite(client: pg.Client, file: string): Promise<number> {
  const db = new SqliteDb(file);
  try {
    await client.query('BEGIN');
    await client.query(`DROP SCHEMA IF EXISTS ${home} CASCADE`);
    const version = await migrate(client);
    for (const { name, columns } of tables(db)) {
      let values: unknown[] = []; let size = 0;
      const send = async (): Promise<void> => {
        if (values.length === 0) return;
        const rows = Array.from({ length: values.length / columns.length }, (_, r) => `(${columns.map((_c, i) => `$${r * columns.length + i + 1}`).join(', ')})`);
        await client.query(`INSERT INTO ${name} (${columns.join(', ')}) VALUES ${rows.join(', ')}`, values); values = []; size = 0;
      };
      for (const row of db.each(`SELECT ${columns.join(', ')} FROM ${name}`)) {
        for (const c of columns) { const v = clean(row[c]); values.push(v); size += typeof v === 'string' ? v.length : 8; }
        if (values.length >= 5000 || size > 4_000_000) await send();
      }
      await send();
      if (columns.includes('id')) await client.query(`SELECT setval(pg_get_serial_sequence('${name}', 'id'), greatest(1, (SELECT max(id) FROM ${name})), EXISTS (SELECT 1 FROM ${name}))`);
    }
    await client.query('COMMIT');
    return version;
  } catch (e) { await client.query('ROLLBACK').catch(() => undefined); throw e; } finally { db.close(); }
}

// As a worker: a copy beside the running work.
const job = workerData as { copy?: { url: string; file: string } } | null;
if (job?.copy && parentPort) {
  const client = await connect(job.copy.url, 'webedi-copy');
  try { await toSqlite(client, job.copy.file); } finally { await client.end().catch(() => undefined); }
}

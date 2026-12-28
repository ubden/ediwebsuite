/**
 * The tests use SQLite. With WEBEDI_TEST_DATABASE=postgres://user:password@127.0.0.1/postgres the same tests run on PostgreSQL:
 * every installation gets an own database on that server, which is removed at the end.
 */
import pg from 'pg';
import type { Ctx } from '../src/context.ts';

const server = process.env.WEBEDI_TEST_DATABASE;
export const onPostgres = Boolean(server);
const made = new Map<string, string>(); let n = 0;
export async function command(sql: string): Promise<void> { const c = new pg.Client(server); await c.connect(); try { await c.query(sql); } finally { await c.end(); } }
export const urlOf = (name: string): string => { const u = new URL(server!); u.pathname = `/${name}`; return u.href; };

/** The same folder gets the same database, so an installation can be started again. */
export async function databaseFor(dir: string): Promise<{ database?: string }> {
  if (!server) return {};
  let name = made.get(dir);
  if (!name) { name = `webedi_test_${process.pid}_${Date.now().toString(36)}_${++n}`; await command(`CREATE DATABASE ${name}`); made.set(dir, name); }
  return { database: urlOf(name) };
}
export async function dropDatabase(dir: string): Promise<void> { const name = made.get(dir); if (name) { made.delete(dir); await command(`DROP DATABASE ${name} WITH (FORCE)`); } }

/** Changes fields inside of the JSON of a row. */
export function patch(ctx: Ctx, table: string, key: { id: number } | { name: string }, change: Record<string, unknown>): void {
  const [column, value] = Object.entries(key)[0]! as [string, string | number];
  const { data } = ctx.db.get<{ data: string }>(`SELECT data FROM ${table} WHERE ${column} = ?`, value)!;
  ctx.db.run(`UPDATE ${table} SET data = ? WHERE ${column} = ?`, JSON.stringify({ ...JSON.parse(data), ...change }), value);
}

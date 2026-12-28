/** A connection to PostgreSQL that gives the same kinds of values as SQLite. */
import pg from 'pg';
import { migrations } from '../db.ts';
import { schema } from './sql.ts';

/** Everything is below an own schema, so that a database shared with another program stays in order. */
export const home = 'webedi';
/** One server per database, as with the file of SQLite. */
const lock = 4_170_202_612;

/** 1 and 0 for yes and no, numbers for large integers and sums, JSON as the text it was stored as. */
const readers: Record<number, (v: string) => unknown> = { 16: (v) => (v === 't' ? 1 : 0), 20: Number, 1700: Number, 114: String, 3802: String };

export async function connect(url: string, name: string): Promise<pg.Client> {
  const client = new pg.Client({
    connectionString: url, application_name: name, connectionTimeoutMillis: 4000, keepAlive: true,
    types: { getTypeParser: ((oid: number, format: 'text') => readers[oid] ?? pg.types.getTypeParser(oid, format)) as typeof pg.types.getTypeParser },
  });
  // Whoever uses the connection hears of the loss with the next statement.
  client.on('error', () => undefined);
  try {
    await client.connect();
    const { encoding } = (await client.query<{ encoding: string }>("SELECT current_setting('server_encoding') AS encoding")).rows[0]!;
    if (encoding !== 'UTF8') throw Object.assign(new Error(`The database must use the encoding UTF8, not ${encoding}`), { final: true });
    // A server that vanished without a word gives its place free after a minute.
    await client.query('SET tcp_keepalives_idle = 30').catch(() => undefined); await client.query('SET tcp_keepalives_interval = 10').catch(() => undefined);
    await client.query(`SET search_path TO ${home}`);
    return client;
  } catch (e) { void client.end().catch(() => undefined); throw e; }
}
/** Worth another try: the server is starting, or cannot be reached at the moment. */
export const passing = (e: unknown): boolean => { const x = e as { code?: string; final?: boolean; message?: string }; return !x.final && (/^(ECONN\w+|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE|57P0[123]|08\w{3}|53300)$/.test(x.code ?? '') || /timeout|terminated unexpectedly/i.test(x.message ?? '')); };

export const takeLock = async (client: pg.Client): Promise<boolean> => (await client.query<{ got: number }>(`SELECT pg_try_advisory_lock(${lock}) AS got`)).rows[0]!.got === 1;

/** The number of the last migration, 0 for an empty database. */
export async function versionOf(client: pg.Client): Promise<number> {
  const known = (await client.query(`SELECT 1 FROM information_schema.tables WHERE table_schema = '${home}' AND table_name = 'schema_version'`)).rowCount;
  return known ? (await client.query<{ version: number }>(`SELECT version FROM ${home}.schema_version`)).rows[0]!.version : 0;
}
/** Call it inside of a transaction. */
export async function migrate(client: pg.Client): Promise<number> {
  await client.query(`CREATE SCHEMA IF NOT EXISTS ${home}`);
  let version = await versionOf(client);
  if (version === 0) await client.query('CREATE TABLE schema_version (version integer NOT NULL); INSERT INTO schema_version VALUES (0)');
  for (const m of migrations()) {
    if (m.version <= version) continue;
    try { await client.query(schema(m.sql())); } catch (e) { throw new Error(`Migration ${m.file} failed: ${(e as Error).message}`, { cause: e }); }
    version = m.version;
  }
  await client.query('UPDATE schema_version SET version = $1', [version]);
  return version;
}

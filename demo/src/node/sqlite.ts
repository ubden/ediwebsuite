/** The part of node:sqlite that the server uses, on SQLite for WebAssembly. The database is in the memory of the tab. */
import start from '@sqlite.org/sqlite-wasm';
import type { Database, PreparedStatement, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { notHere } from '../instead/not-here.ts';

type Value = string | number | bigint | null | Uint8Array;
let sqlite: Sqlite3Static;
export async function loadSqlite(): Promise<void> { sqlite = await start(); }

class StatementSync {
  readonly #db: Database; readonly #s: PreparedStatement;
  constructor(db: Database, sql: string) { this.#db = db; this.#s = db.prepare(sql); }
  #rows(values: Value[], only?: 1): Record<string, Value>[] {
    const s = this.#s; const rows: Record<string, Value>[] = [];
    try { if (values.length > 0) s.bind(values as never); while (s.step()) { rows.push(s.get({}) as Record<string, Value>); if (only) break; } } finally { s.reset(true); }
    return rows;
  }
  all(...values: Value[]): Record<string, Value>[] { return this.#rows(values); }
  get(...values: Value[]): Record<string, Value> | undefined { return this.#rows(values, 1)[0]; }
  run(...values: Value[]): { changes: number; lastInsertRowid: number } {
    const before = Number(this.#db.changes(true)); this.#rows(values);
    // Like Node: a statement that changes nothing reports 0, not the number of the statement before it.
    return { changes: Number(this.#db.changes(true)) === before ? 0 : Number(this.#db.changes()), lastInsertRowid: Number(sqlite.capi.sqlite3_last_insert_rowid(this.#db)) };
  }
}
class DatabaseSync {
  readonly #db: Database;
  constructor() { this.#db = new sqlite.oo1.DB(':memory:'); }
  exec(sql: string): void { this.#db.exec(sql); }
  prepare(sql: string): StatementSync { return new StatementSync(this.#db, sql); }
  close(): void { this.#db.close(); }
}
/** There is no backup in the demo, and no file to write it to. */
export const backup = (): Promise<never> => Promise.reject(notHere());
/** Node 26 calls it Database. */
export { DatabaseSync, DatabaseSync as Database };

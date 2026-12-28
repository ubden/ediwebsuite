/** All SQL goes through here. SQLite is built into Node and the standard. PostgreSQL (`postgres/`) can take its place, chosen at the start. */
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import * as sqlite from 'node:sqlite';

export type Param = string | number | bigint | boolean | null | undefined | Uint8Array;
export type Row = Record<string, unknown>;

const migrationsDir = new URL('../migrations/', import.meta.url);
/** The steps from an empty database to the present one. They are written for SQLite. */
export const migrations = (): { version: number; file: string; sql: () => string }[] =>
  readdirSync(migrationsDir).filter((f) => /^\d{3}-.*\.sql$/.test(f)).sort().map((file) => ({ version: Number(file.slice(0, 3)), file, sql: () => readFileSync(new URL(file, migrationsDir), 'utf8') }));

/** The database is away, the request was not wrong. */
export const isAway = (e: unknown): boolean => (e as { away?: boolean } | undefined)?.away === true;

/** What the server needs of a database. A call waits for its result, so a transaction is never mixed with the work of another request. */
export abstract class Db {
  #depth = 0;
  abstract readonly kind: 'sqlite' | 'postgres';
  /** Number of the last migration. */
  abstract readonly version: number;
  protected abstract readonly begin: string;
  protected abstract exec(sql: string): void;

  abstract all<T = Row>(sql: string, ...params: Param[]): T[];
  abstract get<T = Row>(sql: string, ...params: Param[]): T | undefined;
  /** Returns the number of changed rows. */
  abstract run(sql: string, ...params: Param[]): number;
  /** Inserts a row and returns its id. */
  abstract insert(table: string, row: Record<string, Param>): number;
  /** Writes everything into a new SQLite file, while the work goes on. */
  abstract snapshot(file: string): Promise<void>;
  abstract close(): void;

  update(table: string, id: number, row: Record<string, Param>): number {
    const names = Object.keys(row);
    return this.run(`UPDATE ${table} SET ${names.map((n) => `${n} = ?`).join(', ')} WHERE id = ?`, ...Object.values(row), id);
  }
  /** Everything inside happens or nothing does. May be nested. `fn` must not be async. */
  tx<T>(fn: () => T): T {
    const depth = this.#depth; const name = `s${depth}`;
    this.exec(depth === 0 ? this.begin : `SAVEPOINT ${name}`);
    this.#depth = depth + 1;
    try {
      const result = fn();
      this.exec(depth === 0 ? 'COMMIT' : `RELEASE ${name}`);
      return result;
    } catch (e) {
      // The first failure is the one to report. It may have ended the transaction already.
      try { this.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${name}; RELEASE ${name}`); } catch { /* nothing left to undo */ }
      throw e;
    } finally { this.#depth = depth; }
  }
}

/** Node 26 renames DatabaseSync. */
const Database = ((sqlite as unknown as { Database?: typeof sqlite.DatabaseSync }).Database ?? sqlite.DatabaseSync);
const bind = (p: Param): string | number | bigint | null | Uint8Array => (p === undefined ? null : typeof p === 'boolean' ? Number(p) : p);

export class SqliteDb extends Db {
  readonly kind = 'sqlite'; protected readonly begin = 'BEGIN IMMEDIATE';
  readonly #raw: InstanceType<typeof Database>; readonly #file: string;
  #statements = new Map<string, sqlite.StatementSync>();

  /** `upTo` stops at an earlier version, for a copy of a database that is not changed yet. */
  constructor(file: string, upTo = Infinity) {
    super(); this.#file = file;
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.#raw = new Database(file);
    this.#raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    const current = this.version;
    for (const m of migrations()) {
      if (m.version <= current || m.version > upTo) continue;
      this.#raw.exec('BEGIN');
      try {
        this.#raw.exec(m.sql());
        this.#raw.exec(`PRAGMA user_version = ${m.version}; COMMIT`);
      } catch (e) { this.#raw.exec('ROLLBACK'); throw new Error(`Migration ${m.file} failed`, { cause: e }); }
    }
  }
  get version(): number { return Number((this.#raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version); }
  protected exec(sql: string): void { this.#raw.exec(sql); }

  #prepare(sql: string): sqlite.StatementSync {
    let s = this.#statements.get(sql);
    if (!s) this.#statements.set(sql, (s = this.#raw.prepare(sql)));
    return s;
  }
  all<T = Row>(sql: string, ...params: Param[]): T[] { return this.#prepare(sql).all(...params.map(bind)).map((r) => ({ ...r })) as T[]; }
  get<T = Row>(sql: string, ...params: Param[]): T | undefined { const r = this.#prepare(sql).get(...params.map(bind)); return r && ({ ...r } as T); }
  run(sql: string, ...params: Param[]): number { return Number(this.#prepare(sql).run(...params.map(bind)).changes); }
  insert(table: string, row: Record<string, Param>): number {
    const names = Object.keys(row);
    return Number(this.#prepare(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...Object.values(row).map(bind)).lastInsertRowid);
  }
  /** Row by row, for large tables. */
  each(sql: string): Iterable<Row> { return this.#raw.prepare(sql).iterate() as Iterable<Row>; }
  /**
   * With a connection of its own: over the one the program works with, the copy fails when it meets an open transaction.
   * All pages in one step, because a copy in several steps starts again after every change. It does not hold up the program.
   */
  async snapshot(file: string): Promise<void> {
    const from = new Database(this.#file, { readOnly: true });
    try { from.exec('PRAGMA busy_timeout = 5000'); await sqlite.backup(from, file, { rate: 2 ** 31 - 1 }); } finally { from.close(); }
  }
  close(): void { this.#statements.clear(); this.#raw.close(); }
}

/** Thin layer over node:sqlite. All SQL goes through here, so another driver can take its place. */
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import * as sqlite from 'node:sqlite';

type Param = string | number | bigint | boolean | null | undefined | Uint8Array;
export type Row = Record<string, unknown>;

const migrationsDir = new URL('../migrations/', import.meta.url);
/** Node 26 renames DatabaseSync. */
const Database = ((sqlite as unknown as { Database?: typeof sqlite.DatabaseSync }).Database ?? sqlite.DatabaseSync);
const bind = (p: Param): string | number | bigint | null | Uint8Array => (p === undefined ? null : typeof p === 'boolean' ? Number(p) : p);

export class Db {
  readonly raw: InstanceType<typeof Database>;
  #statements = new Map<string, sqlite.StatementSync>();
  #depth = 0;

  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.raw = new Database(file);
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    this.#migrate();
  }

  #migrate(): void {
    const current = Number((this.raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
    const files = readdirSync(migrationsDir).filter((f) => /^\d{3}-.*\.sql$/.test(f)).sort();
    for (const file of files) {
      const version = Number(file.slice(0, 3));
      if (version <= current) continue;
      this.raw.exec('BEGIN');
      try {
        this.raw.exec(readFileSync(new URL(file, migrationsDir), 'utf8'));
        this.raw.exec(`PRAGMA user_version = ${version}; COMMIT`);
      } catch (e) { this.raw.exec('ROLLBACK'); throw new Error(`Migration ${file} failed`, { cause: e }); }
    }
  }

  #prepare(sql: string): sqlite.StatementSync {
    let s = this.#statements.get(sql);
    if (!s) this.#statements.set(sql, (s = this.raw.prepare(sql)));
    return s;
  }

  all<T = Row>(sql: string, ...params: Param[]): T[] { return this.#prepare(sql).all(...params.map(bind)).map((r) => ({ ...r })) as T[]; }
  get<T = Row>(sql: string, ...params: Param[]): T | undefined { const r = this.#prepare(sql).get(...params.map(bind)); return r && ({ ...r } as T); }
  /** Returns the number of changed rows. */
  run(sql: string, ...params: Param[]): number { return Number(this.#prepare(sql).run(...params.map(bind)).changes); }
  /** Inserts a row and returns its id. */
  insert(table: string, row: Record<string, Param>): number {
    const names = Object.keys(row);
    return Number(this.#prepare(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...Object.values(row).map(bind)).lastInsertRowid);
  }
  update(table: string, id: number, row: Record<string, Param>): number {
    const names = Object.keys(row);
    return this.run(`UPDATE ${table} SET ${names.map((n) => `${n} = ?`).join(', ')} WHERE id = ?`, ...Object.values(row), id);
  }

  /** Everything inside happens or nothing does. May be nested. `fn` must not be async. */
  tx<T>(fn: () => T): T {
    const name = `s${this.#depth}`;
    this.raw.exec(this.#depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${name}`);
    this.#depth++;
    try {
      const result = fn();
      this.#depth--;
      this.raw.exec(this.#depth === 0 ? 'COMMIT' : `RELEASE ${name}`);
      return result;
    } catch (e) {
      this.#depth--;
      this.raw.exec(this.#depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${name}; RELEASE ${name}`);
      throw e;
    }
  }
  close(): void { this.#statements.clear(); this.raw.close(); }
}

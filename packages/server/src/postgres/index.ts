/**
 * PostgreSQL behind the same calls as SQLite. A worker holds the one connection, and the server waits for each answer. That keeps the rules simple:
 * a transaction belongs to one piece of work, as with SQLite. The database should therefore be near the server, best on the same computer or in the same network.
 */
import { MessageChannel, Worker, receiveMessageOnPort } from 'node:worker_threads';
import type { MessagePort } from 'node:worker_threads';
import { Db } from '../db.ts';
import type { Param, Row } from '../db.ts';
import type { Log } from '../context.ts';
import { clean } from './copy.ts';
import { statement } from './sql.ts';
import type { Failure, Opened, Reply, Request, Start } from './worker.ts';

const bind = (p: Param): unknown => (p === undefined ? null : typeof p === 'boolean' ? Number(p) : clean(p));
/** Callers look for the word that SQLite uses. */
const problem = (f: Failure, sql?: string): Error => Object.assign(new Error(f.code === '23505' ? `UNIQUE constraint failed: ${f.message}` : f.message, sql ? { cause: sql } : {}), { code: f.code, ...(f.away ? { away: true } : {}) });

export interface PostgresOptions extends Pick<Start, 'replace' | 'rollback' | 'fill' | 'before'> { log: Log; /** How long to wait for the database at the start, in milliseconds. */ patience?: number }
export async function openPostgres(url: string, options: PostgresOptions): Promise<PostgresDb> {
  const { port1, port2 } = new MessageChannel(); const signal = new Int32Array(new SharedArrayBuffer(4));
  const { log, patience = 60_000, ...files } = options;
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { workerData: { url, port: port2, signal, patience, ...files } satisfies Start, transferList: [port2] });
  try {
    const opened = await new Promise<Exclude<Opened, { note: string }>>((yes, no) => {
      worker.on('message', (m: Opened) => { if ('note' in m) log.warn(m.note); else yes(m); }).once('error', no).once('exit', (code) => { no(new Error(`The database worker ended with ${code}`)); });
    });
    if ('error' in opened) throw problem(opened.error);
    worker.removeAllListeners('exit'); worker.on('error', (e) => log.error(e, 'database'));
    return new PostgresDb(url, worker, port1, signal, opened);
  } catch (e) { port1.close(); void worker.terminate(); throw e; }
}

export class PostgresDb extends Db {
  readonly kind = 'postgres'; readonly version: number; /** The content of a SQLite file was taken over at the start. */ readonly filled: boolean;
  protected readonly begin = 'BEGIN';
  readonly #url: string; readonly #worker: Worker; readonly #port: MessagePort; readonly #signal: Int32Array<SharedArrayBuffer>; readonly #withId: Set<string>; readonly #sql = new Map<string, string>();
  #closed = false;
  constructor(url: string, worker: Worker, port: MessagePort, signal: Int32Array<SharedArrayBuffer>, opened: { version: number; filled: boolean; tables: string[] }) {
    super();
    this.#url = url; this.#worker = worker; this.#port = port; this.#signal = signal; this.version = opened.version; this.filled = opened.filled; this.#withId = new Set(opened.tables);
  }
  #ask(r: Request, wait = 60_000): { rows: Row[]; count: number } {
    if (this.#closed) throw problem({ message: 'The database is closed', away: true });
    Atomics.store(this.#signal, 0, 0); this.#port.postMessage(r);
    Atomics.wait(this.#signal, 0, 0, wait);
    const reply = (receiveMessageOnPort(this.#port) as { message: Reply } | undefined)?.message;
    if (!reply) { this.#closed = true; void this.#worker.terminate(); throw problem({ message: 'The database does not answer', away: true }); }
    if ('error' in reply) throw problem(reply.error, r.do === 'close' ? undefined : r.sql);
    return reply;
  }
  #query(sql: string, params: Param[]): { rows: Row[]; count: number } {
    let own = this.#sql.get(sql); if (!own) this.#sql.set(sql, (own = statement(sql)));
    return this.#ask({ do: 'query', sql: own, params: params.map(bind) });
  }
  protected exec(sql: string): void { this.#ask({ do: 'exec', sql }); }
  all<T = Row>(sql: string, ...params: Param[]): T[] { return this.#query(sql, params).rows as T[]; }
  get<T = Row>(sql: string, ...params: Param[]): T | undefined { return this.#query(sql, params).rows[0] as T | undefined; }
  run(sql: string, ...params: Param[]): number { return this.#query(sql, params).count; }
  insert(table: string, row: Record<string, Param>): number {
    const names = Object.keys(row);
    const { rows } = this.#query(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})${this.#withId.has(table) ? ' RETURNING id' : ''}`, Object.values(row));
    return Number(rows[0]?.id ?? 0);
  }
  async snapshot(file: string): Promise<void> {
    await new Promise<void>((yes, no) => { new Worker(new URL('./copy.ts', import.meta.url), { workerData: { copy: { url: this.#url, file } } }).once('error', no).once('exit', (code) => { if (code === 0) yes(); else no(new Error(`The copy ended with ${code}`)); }); });
  }
  close(): void { if (this.#closed) return; try { this.#ask({ do: 'close' }, 5000); } catch { /* it is gone already */ } this.#closed = true; this.#port.close(); void this.#worker.terminate(); }
}

/** Two or more complete installations that are partners of each other. */
import { createServer, connect } from 'node:net';
import type { AddressInfo, Socket } from 'node:net';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { generateIdentity, toPem } from '@webedi/protocols';
import type { Identity } from '@webedi/protocols';
import { startApp } from '../src/app.ts';
import type { App, AppOptions } from '../src/app.ts';
import { importCertificate } from '../src/certificates.ts';
import { createContext, hideSecrets, setSetting, system } from '../src/context.ts';
import type { Ctx, Log } from '../src/context.ts';
import type { FormValues } from '@webedi/core';
import { connectionForms } from '../src/forms/index.ts';
import { rowOf, saveRow } from '../src/master.ts';
import { createOutgoing, sendAgain } from '../src/messages.ts';
import type { MessageRow } from '../src/messages.ts';
import { wakeQueue } from '../src/queue.ts';
import { client, collected, password, temporary } from './helpers.ts';
import type { Client } from './helpers.ts';

export const sample = (name: string): Buffer => readFileSync(join(import.meta.dirname, '../../../samples', name));
export const callOff = sample('vda/4905-call-off.vda');
/** Different bytes every time, because the same ones would be a duplicate. */
let n = 0; export const fresh = (size = 200): Buffer => Buffer.from(`UNA:+.? '\r\nUNB+UNOC:3+TEST+${process.pid}+${++n}'\r\n`.padEnd(size, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ '), 'latin1');

const log: Log = { info: () => undefined, warn: () => undefined, error: (o, m) => { collected.push(`${m ?? ''} ${o instanceof Error ? o.stack : JSON.stringify(o)}`); } };

export async function freePorts(count: number): Promise<number[]> {
  const servers = await Promise.all(Array.from({ length: count }, () => new Promise<ReturnType<typeof createServer>>((r) => { const s = createServer().listen(0, '127.0.0.1', () => r(s)); })));
  const ports = servers.map((s) => (s.address() as AddressInfo).port);
  await Promise.all(servers.map((s) => new Promise((r) => { s.close(r); })));
  return ports;
}
export async function until(ready: () => boolean, what: string | (() => unknown) = 'state', ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > end) throw new Error(`Not reached: ${typeof what === 'string' ? what : JSON.stringify(what(), null, 1)}\n${collected.join('\n')}`);
    await new Promise((r) => { setTimeout(r, 10); });
  }
}
export const newIdentity = (cn: string, more: { validFrom?: Date; validTo?: Date } = {}): Promise<Identity> => generateIdentity({ subject: { cn }, keyBits: 2048, validDays: 400, dnsNames: ['localhost'], ipAddresses: ['127.0.0.1'], ...more });

export interface Job { id: number; kind: string; status: string; attempts: number; run_at: string; error?: { code: string; detail: string }; data: any }
export interface Line { session: string | null; level: string; step: string; code: string; detail: string | null }
export interface Site {
  app: App; dir: string; admin: Client; readonly ctx: Ctx;
  start(): Promise<void>; close(): Promise<void>; restart(): Promise<void>; stop(): Promise<void>;
  own(id: Identity, name?: string): Promise<number>; partner(cert: Uint8Array, name?: string): Promise<number>;
  connect(values: FormValues): number; change(id: number, values: FormValues): void;
  queue(connection: number, bytes: Uint8Array, more?: { fileName?: string; type?: string; ref?: string }): MessageRow;
  send(connection: number, bytes: Uint8Array, more?: { fileName?: string; type?: string; ref?: string }): Promise<MessageRow>;
  again(): Promise<void>; repeat(message: number): Promise<void>;
  message(id: number): MessageRow & { list: { kind: string; status: string; text?: string }[] }; job(message: number): Job; jobs(connection: number, kind?: string): Job[];
  inbox(connection: number): MessageRow[]; bytes(m: MessageRow): Buffer; log(connection: number): Line[]; codes(connection: number): string[]; transfers(): Record<string, any>[]; state(connection: number): { state: string; last_error: string | null };
  leaks(secrets: string[]): string[];
}

/** `prepare` runs before the ports are opened, for the certificate of the server. */
export async function site(network: FormValues | ((ctx: Ctx) => Promise<FormValues>) = {}, options: Partial<AppOptions> = {}): Promise<Site> {
  const dir = temporary();
  const before = createContext({ dataDir: dir, dpapi: false }); await before.secrets.ready;
  setSetting(before, 'network', typeof network === 'function' ? await network(before) : network); before.db.close();
  const list = <T>(sql: string, ...p: (string | number)[]): T[] => s.ctx.db.all<T>(sql, ...p);
  const jobOf = (j: any): Job => ({ ...j, error: j.last_error ? JSON.parse(j.last_error) : undefined, data: JSON.parse(j.data) });
  let cookie = '';
  const s: Site = {
    app: undefined as never, admin: undefined as never, dir, get ctx() { return s.app.ctx; },
    async start() { s.app = await startApp({ dataDir: dir, port: 0, dpapi: false, log, ...options }); s.admin = client(s.app); /* The name of the cookie contains the port, which is another one after a restart here. */ s.admin.cookie = cookie.replace(/^webedi-\d+/, `webedi-${new URL(s.app.url).port}`); },
    async close() { cookie = s.admin.cookie; await s.app.close(); },
    async restart() { await s.close(); await s.start(); },
    async stop() { await s.app.close().catch(() => undefined); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); },
    own: async (id, name = `own ${++n}`) => (await importCertificate(s.ctx, system, ownFile(id, name))).id,
    partner: async (cert, name = `partner ${++n}`) => (await importCertificate(s.ctx, system, { name, kind: 'partner', file: Buffer.from(cert).toString('base64') })).id,
    connect: (values) => saveRow(s.ctx, system, 'connections', undefined, { name: `connection ${++n}`, active: true, ...values }).id,
    change: (id, values) => { const old = rowOf(s.ctx, 'connections', id)!.data; saveRow(s.ctx, system, 'connections', id, { ...hideSecrets(connectionForms[old.kind], old), ...values }); },
    queue: (connectionId, bytes, more = {}) => createOutgoing(s.ctx, system, { partner: undefined, connectionId, bytes, fileName: more.fileName ?? 'file.edi', type: more.type ?? 'DELFOR', title: 'test', ref: more.ref ?? '4711' }),
    async send(connection, bytes, more) { const m = s.queue(connection, bytes, more); await s.app.idle(); return m; },
    async again() { s.ctx.db.run("UPDATE jobs SET run_at = ? WHERE status = 'waiting'", new Date(0).toISOString()); wakeQueue(s.ctx); await s.app.idle(); },
    async repeat(message) { sendAgain(s.ctx, system, message); await s.app.idle(); },
    message: (id) => { const m = list<MessageRow>('SELECT * FROM messages WHERE id = ?', id)[0]!; return { ...m, list: JSON.parse(m.receipts) }; },
    job: (message) => jobOf(list("SELECT * FROM jobs WHERE message_id = ? AND kind = 'send'", message)[0]),
    jobs: (connection, kind = 'receipt') => list('SELECT * FROM jobs WHERE connection_id = ? AND kind = ? ORDER BY id', connection, kind).map(jobOf),
    inbox: (connection) => list("SELECT * FROM messages WHERE direction = 'in' AND connection_id = ? ORDER BY id", connection),
    bytes: (m) => readFileSync(join(dir, m.file_path)),
    log: (connection) => list('SELECT session, level, step, code, detail FROM connection_log WHERE connection_id = ? ORDER BY id', connection),
    codes: (connection) => s.log(connection).map((x) => x.code),
    transfers: () => list<Record<string, any>>('SELECT * FROM transfers ORDER BY id').map((t) => ({ ...t, data: JSON.parse(t.data) })),
    state: (connection) => list<{ state: string; last_error: string | null }>('SELECT state, last_error FROM connections WHERE id = ?', connection)[0]!,
    leaks(secrets) {
      const all = JSON.stringify(['connection_log', 'jobs', 'audit', 'connections', 'transfers', 'settings'].map((t) => list(`SELECT * FROM ${t}`)));
      return secrets.flatMap((x) => [x, Buffer.from(x).toString('base64')]).filter((x) => all.includes(x));
    },
  };
  await s.start();
  await s.admin.send('POST', '/api/setup', { user: { login: 'admin', name: 'Test Admin', password, lang: 'en' }, company: { name: 'Test Metal', city: 'Bursa', country: 'TR', duns: '123456789', ediId: 'TESTSUP' }, demo: false });
  return s;
}
export const ownFile = (id: Identity, name: string) => ({ name, kind: 'own' as const, file: Buffer.from(toPem(id.cert)).toString('base64'), key: Buffer.from(id.key.export({ type: 'pkcs8', format: 'pem' })).toString('base64') });

/** A line that breaks after `limit` octets in one direction. With `limit` Infinity it only watches. */
export async function line(port: number, o: { limit?: number; direction?: 'up' | 'down' } = {}) {
  const sockets = new Set<Socket>(); const seen: Buffer[][] = []; const rules: { limit: number; direction: 'up' | 'down'; /** Breaks the line instead of handing over such a piece. */ stop?: ((piece: Buffer, way: 'up' | 'down') => boolean) | undefined } = { limit: o.limit ?? Infinity, direction: o.direction ?? 'up' };
  const server = createServer((a) => {
    const b = connect(port, '127.0.0.1'); const up: Buffer[] = []; seen.push(up); let count = 0;
    const end = (): void => { a.destroy(); b.destroy(); sockets.delete(a); sockets.delete(b); };
    for (const x of [a, b]) { sockets.add(x); x.on('error', end).on('close', end); }
    const pipe = (from: Socket, to: Socket, way: 'up' | 'down'): void => {
      from.on('data', (chunk: Buffer) => {
        if (rules.stop?.(chunk, way)) { end(); return; }
        if (way === 'up') up.push(chunk);
        if (way === rules.direction) { count += chunk.length; if (count > rules.limit) { const rest = chunk.length - (count - rules.limit); if (rest > 0) to.write(chunk.subarray(0, rest), end); else end(); from.pause(); return; } }
        to.write(chunk);
      });
      from.on('end', () => to.end());
    };
    pipe(a, b, 'up'); pipe(b, a, 'down');
  });
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
  return { port: (server.address() as AddressInfo).port, rules, /** What each connection has sent to the server. */ seen: () => seen.map((x) => Buffer.concat(x)), close: async () => { for (const x of sockets) x.destroy(); await new Promise((r) => { server.close(r); }); } };
}

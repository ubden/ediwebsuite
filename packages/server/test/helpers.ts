import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../src/app.ts';
import type { App, AppOptions } from '../src/app.ts';
import type { Log } from '../src/context.ts';
import { databaseFor, dropDatabase } from './database.ts';

/** Errors of the server are part of the test result. */
export const collected: string[] = [];
const log: Log = { info: () => undefined, warn: () => undefined, error: (o, m) => { collected.push(`${m ?? ''} ${o instanceof Error ? o.stack : JSON.stringify(o)}`); } };
export const temporary = (): string => mkdtempSync(join(tmpdir(), 'webedi-test-'));
/** The real start, on the database that is being tested. */
export const open = async (options: AppOptions): Promise<App> => startApp({ ...(await databaseFor(options.dataDir)), ...options });
export const discard = async (dir: string): Promise<void> => { await dropDatabase(dir); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); };

export interface Client { get<T = any>(url: string, status?: number): Promise<T>; send<T = any>(method: string, url: string, body?: unknown, status?: number): Promise<T>; upload<T = any>(files: { name: string; bytes: Uint8Array }[]): Promise<T>; raw(url: string, init?: RequestInit): Promise<Response>; cookie: string }
export function client(app: App): Client {
  const c: Client = {
    cookie: '',
    raw: async (url, init = {}) => {
      const r = await fetch(app.url + url, { ...init, headers: { ...(c.cookie ? { cookie: c.cookie } : {}), ...(init.headers as Record<string, string> | undefined) } });
      const set = r.headers.getSetCookie()[0];
      if (set) c.cookie = set.split(';')[0]!;
      return r;
    },
    get: async (url, status = 200) => answer(await c.raw(url), status, `GET ${url}`),
    send: async (method, url, body, status) => answer(await c.raw(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }), status, `${method} ${url}`),
    upload: async (files) => { const f = new FormData(); for (const x of files) f.append('file', new Blob([Buffer.from(x.bytes)]), x.name); return answer(await c.raw('/api/messages', { method: 'POST', body: f }), 200, 'upload'); },
  };
  return c;
}
async function answer(r: Response, status: number | undefined, what: string): Promise<any> {
  const text = await r.text();
  if (status === undefined ? !r.ok : r.status !== status) throw new Error(`${what}: ${r.status} ${text.slice(0, 600)}\n${collected.join('\n')}`);
  try { return JSON.parse(text) as unknown; } catch { return text; }
}

export interface World { app: App; dir: string; admin: Client; stop(): Promise<void> }
export const password = 'only-for-this-test';
export async function world(options: Partial<AppOptions> & { demo?: boolean } = {}): Promise<World> {
  const { demo, ...rest } = options; const dir = temporary();
  const app = await open({ dataDir: dir, port: 0, dpapi: false, log, ...rest });
  const admin = client(app);
  await admin.send('POST', '/api/setup', { user: { login: 'admin', name: 'Test Admin', password, lang: 'en' }, company: { name: 'Test Metal', city: 'Bursa', country: 'TR', duns: '123456789', ediId: 'TESTSUP' }, demo: demo ?? false });
  return { app, dir, admin, stop: async () => { await app.close(); await discard(dir); } };
}

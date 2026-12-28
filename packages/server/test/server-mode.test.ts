/** The program on a server, in a container for example: other addresses, something in front that takes care of https, and a code for the first account. */
import { request } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { App } from '../src/app.ts';
import { discard, open, password, temporary } from './helpers.ts';

const dir = temporary(); let app: App; const notes: string[] = [];
beforeAll(async () => {
  app = await open({ dataDir: dir, port: 0, dpapi: false, queue: false, updates: { root: dir, container: true }, log: { info: (m) => { notes.push(String(m)); }, warn: () => undefined, error: (e) => { throw e; } },
    server: { host: '0.0.0.0', addresses: [new URL('https://edi.example.com'), new URL('http://10.1.2.3:8080')], setupCode: 'ABCD-2345' } });
});
afterAll(async () => { await app.close(); await discard(dir); });

interface Answer { status: number; cookie: string; body: any }
const call = (path: string, o: { host?: string; method?: string; headers?: Record<string, string>; body?: unknown } = {}): Promise<Answer> => new Promise((done, no) => {
  const q = request(app.url + path, { method: o.method ?? 'GET', headers: { host: o.host ?? 'edi.example.com', ...(o.body ? { 'content-type': 'application/json' } : {}), ...o.headers } }, (r) => {
    let text = ''; r.on('data', (d: Buffer) => { text += d; }).on('end', () => { let body: unknown = text; try { body = JSON.parse(text); } catch { /* not JSON */ } done({ status: r.statusCode!, cookie: String(r.headers['set-cookie'] ?? ''), body }); });
  }).on('error', no); q.end(o.body ? JSON.stringify(o.body) : undefined);
});
const setup = (setupCode: string | undefined, headers: Record<string, string> = {}): Promise<Answer> => call('/api/setup', { method: 'POST', headers, body: { user: { login: 'admin', name: 'A', password, lang: 'tr' }, company: { name: 'Firma' }, demo: false, ...(setupCode === undefined ? {} : { setupCode }) } });

describe('on a server', () => {
  it('answers to its own addresses only', async () => {
    for (const host of ['edi.example.com', '10.1.2.3:8080', 'localhost:4170', '127.0.0.1']) expect((await call('/api/state', { host })).status, host).toBe(200);
    for (const host of ['evil.example', '10.1.2.4', 'edi.example.com.evil.example']) expect((await call('/api/state', { host })).status, host).toBe(421);
  });
  it('wants the code from the log before the first account is made', async () => {
    expect(notes.join('\n')).toContain('ABCD-2345'); const first = await call('/api/state'); expect(first.body).toMatchObject({ setUp: false, hosted: true }); expect(JSON.stringify(first.body)).not.toContain('2345');
    for (const code of [undefined, '', 'ABCD-2346', 'x'.repeat(50)]) { const r = await setup(code, { 'x-forwarded-for': '203.0.113.1' }); expect(r.status).toBe(422); expect(Object.keys(r.body.fields)).toEqual(['setupCode']); }
    // The one who guesses has to wait, others do not.
    expect((await setup('ABCD-2347', { 'x-forwarded-for': '203.0.113.1' })).status).toBe(422); expect((await setup('ABCD-2345', { 'x-forwarded-for': '203.0.113.1' })).status).toBe(429);
    const ok = await setup(' abcd2345 ', { 'x-forwarded-for': '203.0.113.2', 'x-forwarded-proto': 'https', origin: 'https://edi.example.com' }); expect(ok.status, JSON.stringify(ok.body)).toBe(200); expect(ok.cookie).toMatch(/; Secure/i);
    expect((await setup('ABCD-2345')).status).toBe(409);
  });
  it('knows the caller behind the proxy, and not what the caller claims', async () => {
    const enter = (forwarded: string): Promise<Answer> => call('/api/login', { method: 'POST', headers: { 'x-forwarded-for': forwarded, 'x-forwarded-proto': 'https' }, body: { login: 'admin', password } });
    const r = await enter('198.51.100.9, 203.0.113.7'); expect(r.status).toBe(200);
    expect(app.ctx.db.all<{ ip: string }>('SELECT ip FROM sessions').map((s) => s.ip)).toContain('203.0.113.7');
    const cookie = r.cookie.split(';')[0]!; expect((await call('/api/update', { headers: { cookie } })).body).toMatchObject({ by: 'docker' });
    expect((await call('/api/devices', { headers: { cookie } })).body).toEqual({ urls: ['https://edi.example.com'], certificate: false }); expect((await call('/api/devices/certificate')).status).toBe(404);
    expect((await call('/api/update/install', { method: 'POST', headers: { cookie }, body: {} })).body).toMatchObject({ code: 'update-docker' });
    expect((await call('/api/update/check', { method: 'POST', headers: { cookie, origin: 'https://evil.example' }, body: {} })).status).toBe(403);
  });
  it('leaves the port of the office network alone, whatever a restored setting says', async () => {
    app.ctx.db.run("INSERT INTO settings (name, data, updated_at) VALUES ('network', ?, 'x') ON CONFLICT (name) DO UPDATE SET data = excluded.data", JSON.stringify({ lan: true, httpsPort: 1, port: 1 }));
    await app.close(); app = await open({ dataDir: dir, port: 0, dpapi: false, queue: false, server: { host: '0.0.0.0', addresses: [], setupCode: 'x' }, log: { info: () => undefined, warn: () => undefined, error: (e) => { throw e; } } });
    expect(app.lanUrls).toEqual([]); expect((await call('/api/state', { host: 'localhost' })).status).toBe(200); expect((await call('/api/state')).status).toBe(421);
  });
});

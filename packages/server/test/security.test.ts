import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp } from '../src/app.ts';
import { client, collected, password, temporary, world } from './helpers.ts';
import type { Client, World } from './helpers.ts';

let w: World; let operator: Client; let viewer: Client;
beforeAll(async () => {
  w = await world();
  for (const [login, role] of [['olga', 'operator'], ['viktor', 'viewer']] as const) await w.admin.send('POST', '/api/users', { login, name: login, role, lang: 'de', password, active: true });
  operator = client(w.app); viewer = client(w.app);
  await operator.send('POST', '/api/login', { login: 'olga', password }); await viewer.send('POST', '/api/login', { login: 'VIKTOR', password });
}, 60_000);
afterAll(async () => { await w.stop(); });

const status = async (c: Client, method: string, url: string, body: unknown = {}, headers: Record<string, string> = {}): Promise<number> =>
  (await c.raw(url, method === 'GET' ? { headers } : { method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })).status;
/** fetch does not let us set Host. */
const withHost = (host: string): Promise<number> => new Promise((ok, no) => { const u = new URL(w.app.url); request({ host: '127.0.0.1', port: u.port, path: '/api/state', headers: { host } }, (r) => { r.resume(); ok(r.statusCode!); }).on('error', no).end(); });

describe('sign-in', () => {
  it('needs a session for everything but the first screen', async () => {
    const nobody = client(w.app);
    expect(await nobody.get('/api/state')).toMatchObject({ setUp: true, user: null, company: null });
    for (const url of ['/api/today', '/api/messages', '/api/master/partners', '/api/users', '/api/events', '/api/audit', '/api/settings/company']) expect(await status(nobody, 'GET', url)).toBe(401);
    expect(await status(nobody, 'POST', '/api/setup', { user: { login: 'x', name: 'x', password, lang: 'en' }, company: { name: 'x' }, demo: false })).toBe(409);
  });
  it('ends the session at sign-out', async () => {
    const c = client(w.app); await c.send('POST', '/api/login', { login: 'olga', password }); const { cookie } = c;
    await c.send('POST', '/api/logout'); c.cookie = cookie;
    expect(await status(c, 'GET', '/api/today')).toBe(401);
  });
  it('sets a cookie that scripts and other sites cannot use', async () => {
    const r = await client(w.app).raw('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: 'olga', password }) });
    expect(r.headers.get('set-cookie')).toMatch(/HttpOnly/i); expect(r.headers.get('set-cookie')).toMatch(/SameSite=Strict/i);
  });
});

describe('roles', () => {
  it('lets viewers look and operators work, but only administrators change the system', async () => {
    expect(await status(viewer, 'GET', '/api/today')).toBe(200);
    for (const [m, u] of [['POST', '/api/master/partners'], ['POST', '/api/shipments'], ['POST', '/api/messages/archive'], ['POST', '/api/labels/print']] as const) expect(await status(viewer, m, u)).toBe(403);
    expect(await status(operator, 'POST', '/api/master/partners', { name: 'P1', role: 'customer' })).toBe(200);
    for (const [m, u, b] of [['PUT', '/api/settings/company', { name: 'x' }], ['GET', '/api/users', {}], ['POST', '/api/tokens', { name: 'x', role: 'operator' }], ['POST', '/api/master/connections', { kind: 'folder', name: 'c' }], ['GET', '/api/audit', {}]] as const) expect(await status(operator, m, u, b)).toBe(403);
  });
  it('keeps the last administrator', async () => {
    const me = (await w.admin.get('/api/users')).find((u: any) => u.login === 'admin');
    expect((await w.admin.send('PUT', `/api/users/${me.id}`, { ...me, role: 'viewer', active: true }, 409)).code).toBe('last-admin');
  });
  it('gives API tokens only their role', async () => {
    const t = await w.admin.send('POST', '/api/tokens', { name: 'erp', role: 'viewer' });
    const c = client(w.app); const auth = { authorization: `Bearer ${t.token}` };
    expect(await status(c, 'GET', '/api/messages', {}, auth)).toBe(200);
    expect(await status(c, 'POST', '/api/master/partners', { name: 'P2', role: 'customer' }, auth)).toBe(403);
    expect(JSON.stringify(await w.admin.get('/api/tokens'))).not.toContain(t.token);
    await w.admin.send('DELETE', `/api/tokens/${t.id}`);
    expect(await status(c, 'GET', '/api/messages', {}, auth)).toBe(401);
  });
});

describe('requests from elsewhere', () => {
  it('refuses other origins and foreign host names', async () => {
    expect(await status(w.admin, 'POST', '/api/logout', {}, { origin: 'https://evil.example' })).toBe(403);
    expect(await status(w.admin, 'POST', '/api/logout', {}, { 'sec-fetch-site': 'cross-site' })).toBe(403);
    expect(await withHost('evil.example')).toBe(421); expect(await withHost(new URL(w.app.url).host)).toBe(200);
    expect(await status(w.admin, 'GET', '/api/today')).toBe(200);
  });
  it('sends protective headers and never lets a received file run as a page', async () => {
    const r = await w.admin.raw('/api/state');
    expect(r.headers.get('content-security-policy')).toContain("default-src 'self'"); expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    const [m] = await w.admin.upload([{ name: '..\\..\\evil.html', bytes: Buffer.from('<script>alert(1)</script>') }]);
    const f = await w.admin.raw(`/api/messages/${m.id}/content`);
    expect(f.headers.get('content-type')).toBe('application/octet-stream');
    expect((await w.admin.get(`/api/messages/${m.id}`)).fileName).toBe('evil.html');
  });
});

describe('secrets', () => {
  it('stores them encrypted, shows dots and keeps them when the dots come back', async () => {
    const values = { kind: 'sftp', name: 'S', host: 'sftp.example.com', user: 'u', auth: 'password', password: 'geheim-1234', active: false };
    const c = await w.admin.send('POST', '/api/master/connections', values);
    expect(c.data.password).toBe('••••••••');
    await w.admin.send('PUT', `/api/master/connections/${c.id}`, { ...c.data, host: 'other.example.com' });
    const raw = w.app.ctx.db.get<{ data: string }>('SELECT data FROM connections WHERE id = ?', c.id)!.data;
    expect(raw).not.toContain('geheim'); expect(w.app.ctx.secrets.decrypt((JSON.parse(raw) as { password: string }).password)).toBe('geheim-1234');
    expect(JSON.stringify(await w.admin.get('/api/audit'))).not.toContain('geheim');
  });
  it('writes no password to the data folder', async () => {
    const files = readdirSync(w.dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name));
    for (const f of files) { let text = ''; try { text = readFileSync(f, 'latin1'); } catch { continue; } expect(text.includes(password) || text.includes('geheim-1234'), f).toBe(false); }
  });
  it('reads them again after a restart', async () => {
    const dataDir = temporary(); const a = await startApp({ dataDir, port: 0, dpapi: false }); await a.ctx.secrets.ready; const sealed = a.ctx.secrets.encrypt('x'); await a.close();
    const b = await startApp({ dataDir, port: 0, dpapi: false }); await b.ctx.secrets.ready; expect(b.ctx.secrets.decrypt(sealed)).toBe('x'); await b.close(); rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
});

// Last, because it blocks this address for a while.
describe('guessing passwords', () => {
  it('slows down guessing and says the same for wrong names and wrong passwords', async () => {
    const c = client(w.app); const answers: string[] = [];
    for (const login of ['admin', 'nobody-here']) { const r = await c.send('POST', '/api/login', { login, password: 'wrong-password' }, 401); answers.push(JSON.stringify(r)); }
    expect(answers[0]).toBe(answers[1]);
    let last = 0; for (let i = 0; i < 12 && last !== 429; i++) last = await status(c, 'POST', '/api/login', { login: 'nobody-here', password: 'wrong-password' });
    expect(last).toBe(429);
  });
});

it('logs no unexpected errors', () => { expect(collected).toEqual([]); });

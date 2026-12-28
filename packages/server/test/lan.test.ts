/** The office network mode must stay an office network, also on a computer with a public address. */
import { X509Certificate } from 'node:crypto';
import { request } from 'node:https';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { expect, test } from 'vitest';
import { getSetting, setSetting } from '../src/context.ts';
import { officeNetwork, parseNetwork } from '../src/lan.ts';
import { createHttp } from '../src/http.ts';
import { open, password, world } from './helpers.ts';

test('only private addresses belong to the office', () => {
  const ok = officeNetwork();
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.254', '192.168.178.20', '::ffff:192.168.1.5', '::1', 'fe80::1%eth0', 'fd12::1']) expect([ip, ok(ip)]).toEqual([ip, true]);
  for (const ip of ['8.8.8.8', '172.32.0.1', '172.15.0.1', '192.169.0.1', '100.64.0.1', '::ffff:8.8.8.8', '2001:db8::1', '', undefined, 'x']) expect([ip, ok(ip)]).toEqual([ip, false]);
  const more = officeNetwork(['100.64.0.0/10', '203.0.113.7', 'nonsense']);
  expect([more('100.100.1.1'), more('203.0.113.7'), more('203.0.113.8')]).toEqual([true, true, false]);
  expect(['0.0.0.0/0', '1.2.3.4/33', '1.2.3', '1.2.3.4/8/8', '1.2.3.4/-1', '::/0'].map(parseNetwork)).toEqual(Array(6).fill(undefined));
});

test('the office port speaks HTTPS, keeps the certificate and refuses strange names', async () => {
  const w = await world();
  const port = await new Promise<number>((done) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as AddressInfo).port; s.close(() => done(p)); }); });
  const bad = await w.admin.send('PUT', '/api/settings/network', { ...(await w.admin.get('/api/settings/network')), lan: true, allowFrom: ['0.0.0.0/0'] }, 422);
  expect(Object.keys(bad.fields)).toEqual(['allowFrom']);
  setSetting(w.app.ctx, 'network', { ...getSetting<Record<string, unknown>>(w.app.ctx, 'network'), lan: true, httpsPort: port, hostNames: ['edi.test', '192.168.77.7'] } as never);
  await w.app.close();
  const start = () => open({ dataDir: w.dir, port: 0, dpapi: false, queue: false, log: { info: () => undefined, warn: () => undefined, error: (o) => { throw o; } } });
  let app = await start();
  const kept = (): { cert: string; root: string } => JSON.parse(app.ctx.db.get<{ data: string }>("SELECT data FROM settings WHERE name = 'lan-certificate'")!.data);
  const { cert, root } = kept();
  const call = (host: string, o: { path: string; method?: string; headers?: Record<string, string>; body?: string }) => new Promise<{ status: number; cookie: string }>((done, fail) => {
    const q = request({ host: '127.0.0.1', port, servername: 'edi.test', ca: root, agent: false, path: o.path, method: o.method ?? 'GET', headers: { host: `${host}:${port}`, ...o.headers } }, (r) => { r.resume(); r.on('end', () => done({ status: r.statusCode!, cookie: String(r.headers['set-cookie'] ?? '') })); });
    q.on('error', fail); q.end(o.body);
  });
  try {
    expect((await call('edi.test', { path: '/api/state' })).status).toBe(200); expect((await call('192.168.77.7', { path: '/api/state' })).status).toBe(200);
    expect((await call('evil.example', { path: '/api/state' })).status).toBe(421); expect((await call('edi.test', { path: '/api/messages' })).status).toBe(401);
    const login = (origin: string) => call('edi.test', { path: '/api/login', method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ login: 'admin', password }) });
    expect((await login('https://evil.example')).status).toBe(403);
    const inside = await login(`https://edi.test:${port}`);
    expect(inside.status).toBeLessThan(300); expect(inside.cookie).toMatch(/HttpOnly/); expect(inside.cookie).toMatch(/Secure/); expect(inside.cookie).toMatch(/SameSite=Strict/);
    // What a phone needs: an issuer to trust, which can sign nothing else, and at most 825 days.
    const issuer = new X509Certificate(root); const own = new X509Certificate(cert); expect([issuer.ca, own.ca]).toEqual([true, false]); expect(own.verify(issuer.publicKey)).toBe(true);
    expect((Date.parse(own.validTo) - Date.parse(own.validFrom)) / 86_400_000).toBeLessThan(825); expect(app.ctx.devices).toMatchObject({ urls: expect.arrayContaining([`https://edi.test:${port}`]), root });
    const load = await fetch(`${app.url}/api/devices/certificate`); expect(load.headers.get('content-type')).toBe('application/x-x509-ca-cert'); expect(new X509Certificate(Buffer.from(await load.arrayBuffer())).fingerprint256).toBe(issuer.fingerprint256);
    await app.close(); app = await start(); expect(kept().cert).toBe(cert);
    // The certificate of version 2.0 had no issuer.
    app.ctx.db.run("UPDATE settings SET data = ? WHERE name = 'lan-certificate'", JSON.stringify({ ...kept(), root: undefined })); await app.close(); app = await start(); expect(kept().root).not.toBe(root);
    // The same server, but this computer counts as a stranger.
    const c = JSON.parse(app.ctx.db.get<{ data: string }>("SELECT data FROM settings WHERE name = 'lan-certificate'")!.data) as { key: string; cert: string }; let asked = 0;
    const closed = await createHttp(app.ctx, { lan: () => { asked += 1; return false; }, https: { key: app.ctx.secrets.decrypt(c.key), cert: c.cert } });
    await closed.listen({ host: '127.0.0.1', port: 0 }); const at = (closed.server.address() as AddressInfo).port;
    for (let i = 0; i < 3; i++) await expect(new Promise((done, fail) => request({ host: '127.0.0.1', port: at, servername: 'edi.test', ca: kept().root, agent: false, path: '/api/state' }, done).on('error', fail).end())).rejects.toThrow(/ECONNRESET|hang up|disconnected/);
    expect(asked).toBe(3); await closed.close();
  } finally { await app.close(); await w.stop().catch(() => undefined); }
});

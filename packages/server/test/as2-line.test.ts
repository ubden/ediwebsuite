/** AS2 when things go wrong on the way: servers that are down, lost answers, restarts, strangers and forged messages. */
import { createServer, request } from 'node:http';
import { createServer as secure } from 'node:https';
import type { AddressInfo } from 'node:net';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildAs2Message, buildMdn, kindOfAs2, parseAs2Message, readAs2Envelope, sendAs2, toPem } from '@webedi/protocols';
import type { Identity } from '@webedi/protocols';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { importCertificate } from '../src/certificates.ts';
import { system } from '../src/context.ts';
import { isInternal } from '../src/transport/as2-guard.ts';
import { collected } from './helpers.ts';
import { ISSUING_CA, LEAF, LEAF_KEY, ROOT_CA } from '../../protocols/test/oftp2/tls-chain.ts';
import { freePorts, fresh, line, newIdentity, ownFile, site, until } from './links.ts';
import type { Site } from './links.ts';

let a: Site; let b: Site; let ports: number[]; let idA: Identity; let idB: Identity; let idTls: Identity;
const c = { ownA: 0, ownB: 0, atA: 0, atB: 0, tlsAtA: 0 }; const secret = 'http-secret-9';
let n = 0;
function pair(settings: Record<string, unknown> = {}, other: Record<string, unknown> = {}): { a: number; b: number; us: string; them: string } {
  const k = ++n; const base = { kind: 'as2', requireSigned: false }; const us = `SUPPLIER ${k}`; const them = `CUSTOMER ${k}`;
  return {
    us, them,
    a: a.connect({ ...base, localId: us, remoteId: them, url: `https://127.0.0.1:${ports[1]}/as2`, serverCertificateId: c.tlsAtA, basicUser: 'edi', basicPassword: secret, ownCertificateId: c.ownA, partnerCertificateIds: [c.atA], ...settings }),
    b: b.connect({ ...base, localId: them, remoteId: us, ownCertificateId: c.ownB, partnerCertificateIds: [c.atB], ...other }),
  };
}
/** The message as a program of somebody else would send it. */
const direct = (p: { us: string; them: string }, o: Partial<Parameters<typeof buildAs2Message>[0]> = {}) => buildAs2Message({ from: p.us, to: p.them, payload: fresh(), filename: 'x.edi', contentType: 'application/edifact', sign: { identity: idA, digest: 'sha256' }, mdn: { signed: true }, ...o });
const post = (m: { headers: Record<string, string>; body: Buffer; messageId?: string; mics?: any[]; mdnMode?: any }) => sendAs2({ messageId: '', mics: [], mdnMode: 'none', ...m }, { url: `https://127.0.0.1:${ports[1]}/x`, tls: { ca: [idTls.cert] }, trusted: [idB.cert] });
const bodies = (s: Site): string[] => readdirSync(join(s.dir, 'transfer'));

beforeAll(async () => {
  ports = await freePorts(2); [idA, idB, idTls] = await Promise.all([newIdentity('a'), newIdentity('b'), newIdentity('tls')]) as [Identity, Identity, Identity];
  [a, b] = await Promise.all([
    site({ as2Listen: true, as2Port: ports[0]! }),
    site(async (ctx) => ({ as2Listen: true, as2Tls: true, as2Port: ports[1]!, certificateId: (await importCertificate(ctx, system, ownFile(idTls, 'tls'))).id })),
  ]);
  c.ownA = await a.own(idA); c.ownB = await b.own(idB); c.atA = await a.partner(idB.cert); c.atB = await b.partner(idA.cert); c.tlsAtA = await a.partner(idTls.cert);
}, 60_000);
afterAll(async () => { await Promise.all([a.stop(), b.stop()]); });
afterEach(() => { expect(collected.splice(0)).toEqual([]); expect(a.leaks([secret, 'PRIVATE KEY'])).toEqual([]); });

describe('repetitions', () => {
  it('sends the same bytes with the same Message-ID after the server was down, also after a restart', async () => {
    const got: { id: string; headers: Record<string, unknown>; body: Buffer }[] = []; let answer = 503; const [port] = await freePorts(1);
    const p = pair({ url: `http://127.0.0.1:${port}/as2`, mdn: 'none' }); const m = await a.send(p.a, fresh(5000));
    expect([a.job(m.id).status, a.job(m.id).error!.code, a.message(m.id).status, a.state(p.a).state]).toEqual(['waiting', 'as2.connection-refused', 'queued', 'error']);
    const [first] = a.transfers().filter((t) => t.message_id === m.id); expect(existsSync(join(a.dir, first!.body_path))).toBe(true);
    const server = createServer((q, r) => { const x: Buffer[] = []; q.on('data', (d: Buffer) => x.push(d)).on('end', () => { got.push({ id: String(q.headers['message-id']), headers: { ...q.headers }, body: Buffer.concat(x) }); r.writeHead(answer).end(); }); });
    await new Promise<void>((r) => { server.listen(port, '127.0.0.1', r); });
    await a.again(); expect(a.job(m.id)).toMatchObject({ status: 'waiting', attempts: 2, error: { code: 'as2.http-status' } });
    await a.restart(); answer = 200;
    await a.again(); expect([a.message(m.id).status, a.job(m.id).attempts]).toEqual(['sent', 3]);
    expect(got).toHaveLength(2); expect(got[0]!.id).toBe(`<${first!.key}>`); expect(got[1]!.id).toBe(got[0]!.id);
    expect(got[1]!.body.equals(got[0]!.body)).toBe(true); expect(got[1]!.headers).toEqual(got[0]!.headers); expect(existsSync(join(a.dir, first!.body_path))).toBe(false);
    server.close(); server.closeAllConnections();
  });

  it('gets the original receipt when only the answer was lost, and the file is not imported again', async () => {
    const l = await line(ports[1]!, { limit: 4000, direction: 'down' }); const p = pair({ url: `https://127.0.0.1:${l.port}/as2` });
    // The handshake passes, the answer does not.
    l.rules.limit = Infinity; const probe = await a.send(p.a, fresh()); expect(a.message(probe.id).status).toBe('delivered');
    const stop = l.rules; let m; stop.limit = 2500; m = await a.send(p.a, fresh());
    expect([a.message(m.id).status, a.job(m.id).error!.code]).toEqual(['queued', 'as2.connection-lost']);
    expect(b.inbox(p.b)).toHaveLength(2); stop.limit = Infinity; await a.again();
    expect(a.message(m.id).status).toBe('delivered'); expect(b.inbox(p.b)).toHaveLength(2); expect(b.codes(p.b).filter((x) => x === 'duplicate')).toHaveLength(1);
    await l.close();
  });

  it('a change of the settings makes a new message', async () => {
    const [port] = await freePorts(1); const p = pair({ url: `http://127.0.0.1:${port}/`, sign: 'none' }); const m = await a.send(p.a, fresh()); const before = a.transfers().filter((t) => t.message_id === m.id);
    a.change(p.a, { url: `https://127.0.0.1:${ports[1]}/as2`, sign: 'sha256' }); await a.again();
    const after = a.transfers().filter((t) => t.message_id === m.id); expect(after).toHaveLength(2); expect(after[1]!.key).not.toBe(before[0]!.key); expect(a.message(m.id).status).toBe('delivered');
    expect(bodies(a)).toEqual([]);
  });

  it('a receipt that is faster than the answer settles the message, even when the answer never comes', async () => {
    let calls = 0; const p = pair({ mdn: 'async', asyncUrl: `http://127.0.0.1:${ports[0]}/` });
    const server = createServer((q, r) => { const x: Buffer[] = []; q.on('data', (d: Buffer) => x.push(d)).on('end', async () => {
      calls++; const body = Buffer.concat(x); expect(kindOfAs2(q.headers, body)).toBe('message');
      const mdn = buildMdn({ request: parseAs2Message(q.headers, body, { identities: [idB], trusted: [idA.cert] }), signed: true, identity: idB });
      await fetch(`http://127.0.0.1:${ports[0]}/`, { method: 'POST', headers: mdn.headers, body: new Uint8Array(mdn.body) }); r.destroy();
    }); });
    await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); }); a.change(p.a, { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` });
    const m = await a.send(p.a, fresh()); await a.again();
    expect([a.message(m.id).status, a.job(m.id).status, calls]).toEqual(['delivered', 'done', 1]); server.close();
  });

  it('a result is stored at once, not when the last message of the round is through', async () => {
    let calls = 0; const server = createServer((_q, r) => { if (++calls === 1) r.end(); }); await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
    const p = pair({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, mdn: 'none' }); const [one, two] = [a.queue(p.a, fresh()), a.queue(p.a, fresh())];
    await until(() => calls === 2); expect([a.job(one.id).status, a.job(two.id).status]).toEqual(['done', 'running']);
    await a.restart(); expect(a.job(one.id).status).toBe('done'); server.closeAllConnections(); server.close(); a.change(p.a, { active: false });
  });

  it('a message that waits for a silent server does not hold up the end of the program', async () => {
    const server = createServer(() => undefined); await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
    const p = pair({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` }); const m = a.queue(p.a, fresh());
    await until(() => a.job(m.id).status === 'running' && a.transfers().some((t) => t.message_id === m.id && t.data.tries === 1)); const start = Date.now();
    await a.restart(); expect(Date.now() - start).toBeLessThan(4000); server.closeAllConnections(); server.close();
    a.change(p.a, { url: `https://127.0.0.1:${ports[1]}/as2` }); await a.again();
    expect(a.message(m.id).status).toBe('delivered'); expect(a.transfers().filter((t) => t.message_id === m.id)).toHaveLength(1);
  });
});

describe('what others send us', () => {
  it('a duplicate gets the same receipt byte by byte', async () => {
    const p = pair(); const m = direct(p); const one = await post(m); const two = await post(m);
    expect(one.mdn!.ok).toBe(true); expect(Buffer.from(two.body).equals(Buffer.from(one.body))).toBe(true); expect(b.inbox(p.b)).toHaveLength(1);
    // The same content under a new Message-ID is answered on its own, and it is not imported twice either.
    const again = await post({ ...direct(p, { payload: b.bytes(b.inbox(p.b)[0]!) }) }); expect(again.mdn!.ok).toBe(true); expect(b.inbox(p.b)).toHaveLength(1);
  });

  it('a changed body is refused, and the right one is taken afterwards', async () => {
    const p = pair(); const m = direct(p); const bad = Buffer.from(m.body); bad[bad.indexOf('ABCDEF')] = 0x58;
    const r = await post({ ...m, body: bad }); expect(r.mdn!.ok).toBe(false); expect(r.mdn!.dispositionText).toContain('integrity-check-failed');
    expect(b.inbox(p.b)).toEqual([]); expect(b.codes(p.b)).toContain('as2.digest-mismatch');
    expect((await post(m)).mdn!.ok).toBe(true); expect(b.inbox(p.b)).toHaveLength(1);
  });

  it('tells strangers only that it does not know them', async () => {
    const who = { us: 'STRANGER', them: 'CUSTOMER 1' };
    const r = await post(direct(who)); expect(r.status).toBe(200); expect(r.mdn!.dispositionText).toContain('authentication-failed'); await post(direct(who));
    await expect(post(direct(who, { mdn: undefined as never }))).rejects.toMatchObject({ code: 'http-status', status: 403 });
    // Nobody is called on behalf of a stranger.
    let called = 0; const server = createServer((_q, s) => { called++; s.end(); }); await new Promise<void>((x) => { server.listen(0, '127.0.0.1', x); });
    await expect(post(direct(who, { mdn: { signed: false, asyncUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` } }))).rejects.toMatchObject({ status: 403 });
    expect(called).toBe(0); server.close();
    const list = b.app.listeners(); expect(list).toMatchObject([{ kind: 'as2', ok: true, tls: true, strangers: [{ code: 'as2.unknown-partner', detail: 'STRANGER -> CUSTOMER 1' }] }]);
    expect((await b.admin.get('/api/listeners'))[0].strangers).toHaveLength(1);
  });

  it('does not call addresses inside of the own network, except the partner itself', async () => {
    const p = pair(); const [port] = await freePorts(1);
    const r = await post({ ...direct(p, { mdn: { signed: true, asyncUrl: `http://127.0.0.1:${port}/` } }) }); expect(r.status).toBe(200);
    expect(b.inbox(p.b)).toHaveLength(1); expect(b.jobs(p.b)).toEqual([]); expect(b.codes(p.b)).toContain('as2.async-url-refused');
    const q = pair({}, { url: 'http://localhost:1/' }); await post({ ...direct(q, { mdn: { signed: true, asyncUrl: `http://localhost:${port}/` } }) });
    await until(() => b.jobs(q.b)[0]?.status === 'waiting'); expect(b.jobs(q.b)[0]!.error!.code).toBe('as2.connection-refused');
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '64:ff9b::7f00:1', 'no-ip']) expect([ip, isInternal(ip)]).toEqual([ip, true]);
    for (const ip of ['93.184.216.34', '172.32.0.1', '2606:2800:220:1::1', '::ffff:93.184.216.34']) expect([ip, isInternal(ip)]).toEqual([ip, false]);
    // A name that leads inside is found out while connecting.
    const s = pair(); await post({ ...direct(s, { mdn: { signed: true, asyncUrl: `http://localhost:${port}/` } }) });
    await until(() => b.jobs(s.b)[0]?.status === 'failed'); expect(b.jobs(s.b)[0]!.error!.code).toBe('as2.async-url-refused');
  });

  it('a receipt with a wrong check value rejects the message, a foreign one changes nothing', async () => {
    const p = pair({ mdn: 'async', asyncUrl: `http://127.0.0.1:${ports[0]}/`, url: `https://127.0.0.1:${ports[1]}/x` }); b.change(p.b, { active: false });
    // Our own server stands in for the partner: it takes the message and says nothing yet.
    let taken: { headers: any; body: Buffer } | undefined; const server = createServer((q, r) => { const x: Buffer[] = []; q.on('data', (d: Buffer) => x.push(d)).on('end', () => { taken = { headers: q.headers, body: Buffer.concat(x) }; r.end(); }); });
    await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); }); a.change(p.a, { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` });
    const m = await a.send(p.a, fresh()); expect(a.message(m.id).status).toBe('sent');
    const back = async (o: { identity: Identity; mic?: string; id?: string }): Promise<void> => {
      const e = readAs2Envelope({ ...taken!.headers, ...(o.id ? { 'message-id': o.id } : {}) }); const mdn = buildMdn({ request: { ...e, mic: { digest: 'sha256', value: o.mic ?? '' } } as never, signed: true, identity: o.identity });
      await fetch(`http://127.0.0.1:${ports[0]}/`, { method: 'POST', headers: mdn.headers, body: new Uint8Array(mdn.body) });
    };
    const wrong = Buffer.alloc(32, 7).toString('base64');
    await back({ identity: idB, mic: wrong, id: '<somebody@else>' }); expect(a.codes(p.a)).toContain('as2.mdn-unknown');
    await back({ identity: idA, mic: wrong }); expect(a.codes(p.a)).toContain('as2.mdn-signer-untrusted'); expect(a.message(m.id).status).toBe('sent');
    await back({ identity: idB, mic: wrong }); expect(a.message(m.id)).toMatchObject({ status: 'rejected', list: [{ status: 'rejected' }] }); expect(a.codes(p.a)).toContain('as2.mdn-mic-mismatch');
    await back({ identity: idB, mic: wrong }); expect(a.message(m.id).list).toHaveLength(1);
    server.close(); server.closeAllConnections();
  });
});

describe('the port', () => {
  const plain = (o: { method: string; headers?: Record<string, string>; body?: Buffer; path?: string }): Promise<{ status: number; body: string; headers: any }> => new Promise((resolve, reject) => {
    const q = request({ host: '127.0.0.1', port: ports[0], method: o.method, path: o.path ?? '/', headers: o.headers }, (r) => { let t = ''; r.on('data', (d) => { t += d; }).on('end', () => resolve({ status: r.statusCode!, body: t, headers: r.headers })); });
    q.on('error', reject); q.end(o.body);
  });
  it('answers only POST and says nothing about the program', async () => {
    const r = await plain({ method: 'GET' }); expect([r.status, r.body]).toEqual([200, 'This address takes AS2 messages.\n']); expect(JSON.stringify(r.headers)).not.toMatch(/webedi|node|server/i);
    expect((await plain({ method: 'PUT', body: Buffer.from('x') })).status).toBe(405); expect((await plain({ method: 'POST', body: Buffer.from('x') })).status).toBe(400);
  });
  it('refuses what is larger than allowed', async () => {
    await a.admin.send('PUT', '/api/settings/general', { ...(await a.admin.get('/api/settings/general')).data, maxFileMb: 1 });
    const p = pair(); const m = buildAs2Message({ from: p.them, to: p.us, payload: Buffer.alloc(2_000_000, 'A'), filename: 'x', contentType: 'text/plain' });
    const r = await plain({ method: 'POST', headers: m.headers, body: Buffer.from(m.body) }).catch((e: NodeJS.ErrnoException) => ({ status: e.code === 'ECONNRESET' || e.code === 'EPIPE' ? 413 : 0 }));
    expect(r.status).toBe(413); expect(a.codes(p.a)).toContain('as2.request-too-large'); expect(a.inbox(p.a)).toEqual([]);
  });
  it('a port in use and a missing certificate are a state, not a crash', async () => {
    const s = await site({ as2Listen: true, as2Port: ports[0]!, oftpListen: true, oftpTlsPort: 1 });
    expect(s.app.listeners()).toMatchObject([{ kind: 'as2', ok: false, error: { code: 'listen-failed' } }, { kind: 'oftp2', ok: false, error: { code: 'no-certificate' } }]);
    await s.stop(); expect(collected.splice(0)).toEqual([]);
  });
});

it('signs in with user, password and client certificate', async () => {
  const seen: string[] = []; const pem = { key: idTls.key.export({ type: 'pkcs8', format: 'pem' }), cert: toPem(idTls.cert) };
  const server = secure({ ...pem, requestCert: true, rejectUnauthorized: true, ca: [toPem(idA.cert)] }, (q, r) => { seen.push(String(q.headers.authorization)); q.resume().on('end', () => r.end()); });
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); }); const url = `https://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const p = pair({ url, mdn: 'none', clientCertificateId: c.ownA }); const m = await a.send(p.a, fresh());
  expect(a.message(m.id).status).toBe('sent'); expect(seen).toEqual([`Basic ${Buffer.from(`edi:${secret}`).toString('base64')}`]);
  const q = pair({ url, mdn: 'none' }); const x = await a.send(q.a, fresh()); expect([a.job(x.id).status, a.job(x.id).error!.code, seen.length]).toEqual(['failed', 'as2.tls-client-refused', 1]);
  server.close(); server.closeAllConnections();
});

it('an authority can be chosen instead of the certificate of the server', async () => {
  let seen = 0; const server = secure({ key: LEAF_KEY.export({ type: 'pkcs8', format: 'pem' }), cert: toPem(LEAF) + toPem(ISSUING_CA) }, (q, r) => { seen++; q.resume().on('end', () => r.end()); });
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); }); const url = `https://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const root = (await importCertificate(a.ctx, system, { name: 'authority', kind: 'ca', file: Buffer.from(ROOT_CA).toString('base64') })).id;
  const m = await a.send(pair({ url, mdn: 'none', serverCertificateId: root }).a, fresh()); expect([a.message(m.id).status, seen]).toEqual(['sent', 1]);
  const x = await a.send(pair({ url, mdn: 'none' }).a, fresh()); expect([a.job(x.id).error!.code, seen]).toEqual(['as2.tls-untrusted', 1]);
  server.close(); server.closeAllConnections();
});

it('the certificate of the server is checked', async () => {
  const p = pair({ serverCertificateId: undefined }); const m = await a.send(p.a, fresh());
  expect([a.job(m.id).status, a.job(m.id).error!.code]).toEqual(['failed', 'as2.tls-untrusted']); expect(b.inbox(p.b)).toEqual([]);
  const steps = await a.admin.send('POST', `/api/connections/${p.a}/test`, {}); expect(steps.at(-1)).toMatchObject({ step: 'tls', state: 'error', code: 'as2.tls-untrusted' });
});

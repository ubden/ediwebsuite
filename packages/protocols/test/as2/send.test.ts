import { once } from 'node:events';
import * as http from 'node:http';
import * as https from 'node:https';
import * as net from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { As2Error, buildAs2Message, buildMdn, parseAs2Message, pingAs2, readRequestBody, sendAs2, sendAsyncMdn, type SendOptions } from '../../src/as2/index.ts';
import { generateIdentity, toPem } from '../../src/cert/index.ts';
import type { Identity } from '../../src/cms/types.ts';

let serverId: Identity;
let clientId: Identity;
let expiredId: Identity;
beforeAll(async () => {
  [serverId, clientId, expiredId] = await Promise.all([
    generateIdentity({ subject: { cn: 'as2.example.com' }, dnsNames: ['as2.example.com', 'localhost'], keyBits: 2048 }),
    generateIdentity({ subject: { cn: 'client' }, keyBits: 2048 }),
    generateIdentity({ subject: { cn: 'localhost' }, dnsNames: ['localhost'], keyBits: 2048, validFrom: new Date('2020-01-01'), validTo: new Date('2021-01-01') }),
  ]);
});

const open: net.Server[] = [];
afterEach(() => { for (const s of open.splice(0)) { s.close(); if (s instanceof http.Server || s instanceof https.Server) s.closeAllConnections(); } });
afterAll(() => { for (const s of open) s.close(); });

async function listen(server: net.Server): Promise<number> {
  open.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as net.AddressInfo).port;
}
const plain = async (handler: http.RequestListener): Promise<string> => `http://127.0.0.1:${await listen(http.createServer(handler))}/as2`;
const pem = (i: Identity) => ({ cert: toPem(i.cert), key: i.key.export({ format: 'pem', type: 'pkcs8' }) });
const secure = async (options: https.ServerOptions, handler: http.RequestListener = (_, res) => { res.end(); }): Promise<string> =>
  `https://localhost:${await listen(https.createServer(options, handler))}/as2`;

const message = buildAs2Message({ from: 'a', to: 'b', payload: Buffer.from('x') });
const withMdn = buildAs2Message({ from: 'a', to: 'b', payload: Buffer.from('x'), mdn: {} });
const attempt = async (options: SendOptions): Promise<As2Error> => {
  try { await sendAs2(message, options); } catch (e) { expect(e).toBeInstanceOf(As2Error); return e as As2Error; }
  throw new Error('no error');
};

describe('plain HTTP', () => {
  it('sends length, authentication and exact bytes', async () => {
    let seen: http.IncomingMessage | undefined;
    let body: Buffer | undefined;
    const url = await plain(async (req, res) => { seen = req; body = await readRequestBody(req, 1000); res.end('thanks'); });
    const reply = await sendAs2(message, { url, auth: { user: 'web', password: 'geheim:ü' } });
    expect(reply).toMatchObject({ status: 200 });
    expect(reply.mdn).toBeUndefined();
    expect(seen!.method).toBe('POST');
    expect(seen!.headers).toMatchObject({ 'content-length': '1', authorization: `Basic ${Buffer.from('web:geheim:ü').toString('base64')}`, 'as2-from': 'a' });
    expect(seen!.headers['transfer-encoding']).toBeUndefined();
    expect(body!.toString()).toBe('x');
  });

  it('says that an MDN is missing', async () => {
    const url = await plain((req, res) => { req.resume(); res.end('<html>ok</html>'); });
    expect((await sendAs2(withMdn, { url })).mdn).toMatchObject({ ok: false, error: { code: 'mdn-missing' } });
  });

  it('reads a negative MDN that comes with an error status', async () => {
    const url = await plain((req, res) => {
      req.resume();
      const mdn = buildMdn({ request: parseAs2Message(req.headers, new Uint8Array(0)), disposition: { status: 'processed', modifier: 'error', text: 'decryption-failed' } });
      res.writeHead(500, mdn.headers).end(mdn.body);
    });
    expect(await sendAs2(withMdn, { url })).toMatchObject({ status: 500, mdn: { ok: false, error: { code: 'mdn-negative' }, disposition: { text: 'decryption-failed' } } });
  });

  it.each([[401, false], [404, false], [413, false], [429, true], [500, true], [503, true]])('status %i, retryable %s', async (status, retryable) => {
    const url = await plain((req, res) => { req.resume(); res.writeHead(status).end('<h1>No\r\nway</h1>'); });
    const e = await attempt({ url });
    expect(e).toMatchObject({ code: 'http-status', status, retryable });
    expect(e.detail).toBe(`The server answered with HTTP status ${status}: No way`);
  });

  it('does not follow redirects', async () => {
    const url = await plain((req, res) => { req.resume(); res.writeHead(302, { location: 'http://elsewhere.example/' }).end(); });
    expect(await attempt({ url })).toMatchObject({ code: 'http-redirect', status: 302 });
  });

  it('limits the answer', async () => {
    const url = await plain((req, res) => { req.resume(); res.write(Buffer.alloc(3000)); res.end(Buffer.alloc(3000)); });
    expect(await attempt({ url, maxResponseBytes: 5000 })).toMatchObject({ code: 'response-too-large' });
    await expect(sendAs2(message, { url, maxResponseBytes: 6000 })).resolves.toMatchObject({ status: 200 });
  });

  it('gives up after a silence, after the total time, and on request', async () => {
    const silent = await plain((req) => { req.resume(); });
    expect(await attempt({ url: silent, idleTimeoutMs: 100 })).toMatchObject({ code: 'answer-timeout', retryable: true });
    const drip = await plain((req, res) => { req.resume(); const t = setInterval(() => res.write('.'), 20); res.on('close', () => clearInterval(t)); });
    expect(await attempt({ url: drip, totalTimeoutMs: 200 })).toMatchObject({ code: 'total-timeout' });
    expect(await attempt({ url: silent, signal: AbortSignal.timeout(100) })).toMatchObject({ code: 'aborted' });
    expect(await attempt({ url: silent, signal: AbortSignal.abort() })).toMatchObject({ code: 'aborted' });
  });

  it('gives up when the TLS handshake never comes', async () => {
    const port = await listen(net.createServer(() => {}));
    expect(await attempt({ url: `https://localhost:${port}/`, connectTimeoutMs: 100 })).toMatchObject({ code: 'connect-timeout', retryable: true });
  });

  it('names connection problems', async () => {
    const port = await listen(net.createServer((s) => { s.destroy(); }));
    expect(await attempt({ url: `http://127.0.0.1:${port}/` })).toMatchObject({ code: 'connection-lost', retryable: true });
    const closed = net.createServer();
    const free = await listen(closed);
    closed.close();
    expect(await attempt({ url: `http://127.0.0.1:${free}/` })).toMatchObject({ code: 'connection-refused', retryable: true });
    const half = await listen(net.createServer((s) => { s.on('error', () => {}); s.once('data', () => s.end('HTTP/1.1 200 OK\r\nContent-Length: 50\r\n\r\nabc')); }));
    expect(await attempt({ url: `http://127.0.0.1:${half}/` })).toMatchObject({ code: 'connection-lost' });
  });

  it('refuses addresses that are none', async () => {
    for (const url of ['', 'example.com', 'ftp://example.com/', 'http://user:pw@example.com/']) expect(await attempt({ url })).toMatchObject({ code: 'url-invalid' });
    expect(await attempt({ url: 'http://127.0.0.1:1/', auth: { user: 'a:b', password: '' } })).toMatchObject({ code: 'auth-invalid' });
  });
});

describe('TLS', () => {
  it('refuses unknown, foreign and expired certificates, also when the environment says otherwise', async () => {
    const before = process.env['NODE_TLS_REJECT_UNAUTHORIZED'];
    process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '0';
    try {
      const url = await secure(pem(serverId));
      expect(await attempt({ url })).toMatchObject({ code: 'tls-untrusted', retryable: false });
      expect(await attempt({ url, tls: { ca: [clientId.cert] } })).toMatchObject({ code: 'tls-untrusted' });
      expect(await attempt({ url, tls: { onlyCa: true } })).toMatchObject({ code: 'tls-untrusted' });
      expect(await attempt({ url: url.replace('localhost', '127.0.0.1'), tls: { ca: [serverId.cert] } })).toMatchObject({ code: 'tls-host-mismatch' });
      expect(await attempt({ url: await secure(pem(expiredId)), tls: { ca: [expiredId.cert] } })).toMatchObject({ code: 'tls-expired' });
    } finally {
      if (before === undefined) delete process.env['NODE_TLS_REJECT_UNAUTHORIZED'];
      else process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = before;
    }
  });

  it('trusts the certificate of the partner, also under another name', async () => {
    const url = await secure(pem(serverId));
    for (const onlyCa of [false, true]) {
      expect(await sendAs2(message, { url, tls: { ca: [serverId.cert], onlyCa } })).toMatchObject({ status: 200, tlsVersion: 'TLSv1.3' });
    }
    expect(await sendAs2(message, { url: url.replace('localhost', '127.0.0.1'), tls: { ca: [serverId.cert], servername: 'as2.example.com' } })).toMatchObject({ status: 200 });
  });

  it('presents a client certificate', async () => {
    const url = await secure({ ...pem(serverId), ca: toPem(clientId.cert), requestCert: true, rejectUnauthorized: true });
    expect(await sendAs2(message, { url, tls: { ca: [serverId.cert], identity: clientId } })).toMatchObject({ status: 200 });
    // The alert of TLS 1.3 can get lost on the way, the text then mentions the client certificate.
    const without = await attempt({ url, tls: { ca: [serverId.cert] } });
    expect(['tls-client-refused', 'connection-lost']).toContain(without.code);
    expect(without.detail).toContain('client certificate');
    const old = await secure({ ...pem(serverId), ca: toPem(clientId.cert), requestCert: true, rejectUnauthorized: true, maxVersion: 'TLSv1.2' });
    expect(await attempt({ url: old, tls: { ca: [serverId.cert] } })).toMatchObject({ code: 'tls-client-refused', retryable: false });
  });
});

describe('asynchronous MDN', () => {
  const mdn = (asyncUrl: string) => buildMdn({ request: { from: 'a', to: 'b', messageId: '<1@x>', mdnRequest: { requested: true, signed: false, digests: [], asyncUrl } } });

  it('goes to the address of the request', async () => {
    let type: string | undefined;
    const url = await plain((req, res) => { type = req.headers['content-type']; req.resume(); res.writeHead(204).end(); });
    expect(await sendAsyncMdn(mdn(url))).toMatchObject({ status: 204 });
    expect(type).toMatch(/^multipart\/report; report-type=disposition-notification;/);
  });

  it('refuses other addresses', async () => {
    for (const url of ['mailto:a@b', 'file:///c:/x', '']) await expect(sendAsyncMdn(mdn(url))).rejects.toMatchObject({ code: 'async-url-refused' });
    await expect(sendAsyncMdn(mdn('http://127.0.0.1:1/'), { allowUrl: () => false })).rejects.toMatchObject({ code: 'async-url-refused' });
    // The name is looked up by the application, which can refuse the address at the last moment.
    const refuse = new As2Error('async-url-refused', 'internal');
    await expect(sendAsyncMdn(mdn('http://localhost:1/'), { lookup: (_host, _options, done) => { done(refuse, ''); } })).rejects.toBe(refuse);
  });
});

describe('connection test', () => {
  it('asks with HEAD, takes any status and checks TLS like a transfer', async () => {
    let seen: http.IncomingMessage | undefined;
    const url = await plain((req, res) => { seen = req; res.writeHead(405).end(); });
    expect(await pingAs2(url, { auth: { user: 'a', password: 'b' } })).toMatchObject({ status: 405 });
    expect(seen!.method).toBe('HEAD');
    expect(seen!.headers['content-length']).toBeUndefined();
    expect(seen!.headers.authorization).toBeDefined();
    const safe = await secure(pem(serverId));
    await expect(pingAs2(safe)).rejects.toMatchObject({ code: 'tls-untrusted' });
    expect(await pingAs2(safe, { tls: { ca: [serverId.cert] } })).toMatchObject({ status: 200, tlsVersion: 'TLSv1.3' });
    await expect(pingAs2('nonsense')).rejects.toMatchObject({ code: 'url-invalid' });
  });
});

describe('reading a request', () => {
  it('stops at the limit, and the server can still answer', async () => {
    const codes: string[] = [];
    const url = await plain((req, res) => {
      readRequestBody(req, 1000).then(() => res.end(), (e: As2Error) => { codes.push(e.code); res.writeHead(413, { connection: 'close' }).end(); });
    });
    const big = buildAs2Message({ from: 'a', to: 'b', payload: Buffer.alloc(5000) });
    await expect(sendAs2(big, { url })).rejects.toMatchObject({ code: 'http-status', status: 413 });
    const chunked = http.request(url, { method: 'POST' });
    chunked.write(Buffer.alloc(800));
    chunked.end(Buffer.alloc(800));
    const [response] = await once(chunked, 'response') as [http.IncomingMessage];
    expect(response.statusCode).toBe(413);
    response.resume();
    expect(codes).toEqual(['request-too-large', 'request-too-large']);
  });

  it('notices a lost connection', async () => {
    const failure = new Promise<As2Error>((resolve) => {
      void plain((req) => { readRequestBody(req, 1000).catch(resolve); }).then((url) => {
        const { port } = new URL(url);
        const socket = net.connect(Number(port), '127.0.0.1', () => { socket.write('POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 100\r\n\r\nabc'); setTimeout(() => socket.destroy(), 50); });
      });
    });
    expect(await failure).toMatchObject({ code: 'connection-lost' });
  });
});

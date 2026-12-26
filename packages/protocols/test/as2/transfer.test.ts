/** Two identities, a real HTTP server, every combination of security and receipt. */
import { createHash, randomBytes } from 'node:crypto';
import * as http from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildAs2Message, buildMdn, kindOfAs2, parseAs2Message, parseMdn, readAs2Envelope, readRequestBody, sendAs2, sendAsyncMdn,
  type As2MessageInput, type As2Received, type MdnResult, type Mic,
} from '../../src/as2/index.ts';
import { generateIdentity } from '../../src/cert/index.ts';
import type { Identity } from '../../src/cms/types.ts';

/** Looks like EDIFACT, but has everything that breaks text handling: both line ends, high bytes, zeros, something like a boundary. */
const payload = Buffer.concat([
  Buffer.from("UNB+UNOC:3+A+B+261226:1200+1'\nUNH+1+DELFOR:D:04A:UN'\r\n--not-a-boundary\r\nContent-Type: x\r\n\r\n"), randomBytes(3000), Buffer.from([0, 255, 13, 10, 10]),
]);

let supplier: Identity;
let customer: Identity;
let server: http.Server;
let base: string;
const inbox: As2Received[] = [];
const expectations = new Map<string, Mic[]>();
const asyncMdns = new Map<string, (r: MdnResult) => void>();

async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const body = await readRequestBody(req, 10_000_000);
  if (kindOfAs2(req.headers, body) === 'mdn') {
    // The supplier's side: an asynchronous MDN comes in.
    const mdn = parseMdn(req.headers, body, { trusted: [customer.cert] });
    const id = mdn.originalMessageId ?? '';
    const checked = parseMdn(req.headers, body, { trusted: [customer.cert], expected: { messageId: id, mics: expectations.get(id) ?? [] } });
    res.writeHead(200).end();
    asyncMdns.get(id)?.(checked);
    return;
  }
  expect(readAs2Envelope(req.headers).from).toBe('WEBEDI SUPPLIER');
  expect(req.headers['transfer-encoding']).toBeUndefined();
  expect(Number(req.headers['content-length'])).toBe(body.length);
  const message = parseAs2Message(req.headers, body, { identities: [customer], trusted: [supplier.cert] });
  inbox.push(message);
  if (!message.mdnRequest.requested) { res.writeHead(200).end(); return; }
  const mdn = buildMdn({ request: message, identity: customer });
  if (!mdn.asyncUrl) { res.writeHead(200, mdn.headers).end(mdn.body); return; }
  res.writeHead(204).end();
  await sendAsyncMdn(mdn, { allowUrl: (url) => url.hostname === '127.0.0.1' });
}

beforeAll(async () => {
  [supplier, customer] = await Promise.all([
    generateIdentity({ subject: { cn: 'Supplier' }, keyBits: 2048 }), generateIdentity({ subject: { cn: 'Customer' }, keyBits: 2048 }),
  ]);
  server = http.createServer((req, res) => { handle(req, res).catch((e) => { res.writeHead(500).end(String(e)); }); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server?.close());

type Security = Pick<As2MessageInput, 'sign' | 'encrypt' | 'compress'>;
const SECURITY: Record<string, () => Security> = {
  plain: () => ({}),
  compressed: () => ({ compress: 'before-signing' }),
  signed: () => ({ sign: { identity: supplier, digest: 'sha256' } }),
  encrypted: () => ({ encrypt: { recipients: [customer.cert], cipher: 'aes256-cbc' } }),
  'compressed + encrypted': () => ({ compress: 'before-signing', encrypt: { recipients: [customer.cert], cipher: 'aes128-cbc' } }),
  'signed + encrypted': () => ({ sign: { identity: supplier, digest: 'sha1' }, encrypt: { recipients: [customer.cert], cipher: '3des-cbc' } }),
  'compressed, then signed': () => ({ compress: 'before-signing', sign: { identity: supplier, digest: 'sha512' } }),
  'signed, then compressed': () => ({ compress: 'after-signing', sign: { identity: supplier, digest: 'sha256' } }),
  'compressed, signed, encrypted': () => ({ compress: 'before-signing', sign: { identity: supplier, digest: 'sha256' }, encrypt: { recipients: [customer.cert], cipher: 'aes256-cbc' } }),
  'signed, compressed, encrypted': () => ({ compress: 'after-signing', sign: { identity: supplier, digest: 'sha384' }, encrypt: { recipients: [customer.cert], cipher: 'aes192-cbc' } }),
};
const RECEIPTS = ['no MDN', 'unsigned sync', 'signed sync', 'unsigned async', 'signed async'] as const;

describe.each(Object.keys(SECURITY))('%s', (name) => {
  it.each(RECEIPTS)('%s', async (receipt) => {
    const wantsSigned = receipt.startsWith('signed');
    const security = SECURITY[name]!();
    const message = buildAs2Message({
      from: 'WEBEDI SUPPLIER', to: 'customer', payload, filename: 'Lieferabruf_ğüş.edi', subject: 'Teslimat çağrısı', ...security,
      ...(receipt !== 'no MDN' && { mdn: { signed: wantsSigned, ...(receipt.endsWith('async') && { asyncUrl: `${base}/mdn` }) } }),
    });
    expectations.set(message.messageId, message.mics);
    const later = new Promise<MdnResult>((resolve) => asyncMdns.set(message.messageId, resolve));
    const result = await sendAs2(message, { url: `${base}/as2`, trusted: [customer.cert] });

    const received = inbox.find((m) => m.messageId === message.messageId)!;
    expect(received.error).toBeUndefined();
    expect(received).toMatchObject({
      from: 'WEBEDI SUPPLIER', to: 'customer', subject: 'Teslimat çağrısı', filename: 'Lieferabruf_ğüş.edi', contentType: 'application/edifact',
      signed: name.includes('signed'), encrypted: name.includes('encrypted'), compressed: name.includes('compressed'), attachments: [],
    });
    expect(Buffer.compare(received.payload!, payload)).toBe(0);
    if (security.sign) {
      expect(Buffer.compare(received.signer!, supplier.cert)).toBe(0);
      expect(received.mic).toEqual(message.mic);
      expect(received.mic!.digest).toBe(security.sign.digest);
    }

    if (receipt === 'no MDN') { expect(result.mdn).toBeUndefined(); return; }
    const mdn = receipt.endsWith('async') ? await later : result.mdn!;
    expect(mdn.error).toBeUndefined();
    expect(mdn).toMatchObject({
      ok: true, micMatch: 'match', signed: wantsSigned, originalMessageId: message.messageId,
      disposition: { status: 'processed' }, from: 'customer', to: 'WEBEDI SUPPLIER', reportingUa: 'WebEDI Suite',
    });
    if (wantsSigned) expect(Buffer.compare(mdn.signer!, customer.cert)).toBe(0);
  });
});

describe('MIC, calculated here a second time', () => {
  const sha = (data: Uint8Array): string => createHash('sha256').update(data).digest('base64');
  const mimeHeaders = 'Content-Type: application/EDIFACT\r\nContent-Transfer-Encoding: binary\r\n\r\n';
  const receive = (input: Security) => {
    const message = buildAs2Message({ from: 'a', to: 'b', payload, mdn: { signed: true, digests: ['sha256'] }, ...input });
    return { message, received: parseAs2Message(message.headers, message.body, { identities: [customer], trusted: [supplier.cert] }) };
  };

  it.each([
    ['plain: content without headers', () => ({}), () => payload],
    ['encrypted: headers and content', () => ({ encrypt: { recipients: [customer.cert], cipher: 'aes256-cbc' } }), () => Buffer.concat([Buffer.from(mimeHeaders), payload])],
    ['compressed: headers and uncompressed content', () => ({ compress: 'before-signing' }), () => Buffer.concat([Buffer.from(mimeHeaders), payload])],
    ['signed, then compressed: what was signed', () => ({ compress: 'after-signing', sign: { identity: supplier, digest: 'sha256' } }), () => Buffer.concat([Buffer.from(mimeHeaders), payload])],
  ] as [string, () => Security, () => Buffer][])('%s', (_, security, expected) => {
    const { message, received } = receive(security());
    expect(message.mic).toEqual({ digest: 'sha256', value: sha(expected()) });
    expect(received.mic).toEqual(message.mic);
  });

  it('compressed, then signed: the compressed part, because that is what was signed', () => {
    const { message, received } = receive({ compress: 'before-signing', sign: { identity: supplier, digest: 'sha256' } });
    const boundary = /boundary="([^"]+)"/.exec(message.headers['Content-Type']!)![1]!;
    const start = message.body.indexOf(`--${boundary}\r\n`) + boundary.length + 4;
    const signedPart = message.body.subarray(start, message.body.indexOf(`\r\n--${boundary}\r\n`, start));
    expect(signedPart.toString('latin1')).toMatch(/^Content-Type: application\/pkcs7-mime; smime-type=compressed-data/);
    expect(message.mic.value).toBe(sha(signedPart));
    expect(received.mic).toEqual(message.mic);
  });
});

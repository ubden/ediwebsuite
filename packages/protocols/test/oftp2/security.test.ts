import { beforeAll, describe, expect, it } from 'vitest';
import { generateIdentity } from '../../src/cert/index.ts';
import { cms } from '../../src/cms/index.ts';
import type { Identity } from '../../src/cms/types.ts';
import {
  ChallengeRegistry, checkFilePolicy, createReceipt, hashTransmittedFile, openFile, receiptSignedOctets, sealFile, verifyReceipt,
  type FilePolicy, type OftpPartnerConfig, type OftpReceipt, type VirtualFileInfo,
} from '../../src/oftp2/index.ts';
import { pattern, vRecords } from './helpers.ts';
import { failure, fileInfo, HERE, RawPeer, ssid, startPair, THERE, until, type PairOptions } from './net-helpers.ts';

let client: Identity;
let server: Identity;
let stranger: Identity;
beforeAll(async () => {
  [client, server, stranger] = await Promise.all(['client', 'server', 'stranger'].map((cn) => generateIdentity({ subject: { cn }, keyBits: 2048 }))) as [Identity, Identity, Identity];
});

const SUITES = [1, 2, 3, 4, 5, 6];
const STEPS = [
  { sign: true, compress: false, encrypt: false }, { sign: false, compress: false, encrypt: true }, { sign: true, compress: true, encrypt: false },
  { sign: false, compress: true, encrypt: true }, { sign: true, compress: false, encrypt: true }, { sign: true, compress: true, encrypt: true },
  { sign: false, compress: true, encrypt: false },
];

function sealed(plain: Buffer, cipherSuite: number, steps: { sign: boolean; compress: boolean; encrypt: boolean }, more: Partial<VirtualFileInfo> = {}) {
  const s = sealFile(cms, plain, {
    cipherSuite, compress: steps.compress, ...(steps.sign && { sign: client }), ...(steps.encrypt && { encryptFor: [server.cert] }),
  });
  return { content: s.content, file: { ...fileInfo(plain), ...s.attributes, ...more } };
}

describe('file security, transferred over a socket', () => {
  it.each(SUITES.flatMap((suite) => STEPS.map((steps) => ({ suite, ...steps }))))('suite $suite: sign $sign, compress $compress, encrypt $encrypt', async ({ suite, ...steps }) => {
    const pair = await startPair();
    const plain = pattern(30_000, suite);
    const { content, file } = sealed(plain, suite, steps);
    pair.client.sendFile('server', file, content);
    expect(await pair.run()).toMatchObject({ ok: true, filesSent: 1 });
    const got = pair.server.received[0]!;
    expect(got.file).toEqual(file);
    expect(got.file).toMatchObject({ security: (steps.encrypt ? 1 : 0) + (steps.sign ? 2 : 0), cipherSuite: suite, compressed: steps.compress, enveloped: true, originalSize: 30 });
    const opened = openFile(cms, got.content, got.file, { own: [server], trusted: [client.cert] });
    expect(opened).toMatchObject({ ok: true });
    if (opened.ok) {
      expect(Buffer.compare(opened.content, plain)).toBe(0);
      expect(opened.signer !== undefined).toBe(steps.sign);
    }
  });

  it('a secured V file keeps its record lengths inside and travels as a stream', async () => {
    const plain = vRecords([10, 0, 300, 4]);
    const pair = await startPair({ both: { bufferSize: 128 } });
    const { content, file } = sealed(plain, 4, { sign: true, compress: true, encrypt: true }, { format: 'V', recordLength: 300 });
    pair.client.sendFile('server', file, content);
    expect(await pair.run()).toMatchObject({ ok: true, filesSent: 1 });
    const got = pair.server.received[0]!;
    expect(openFile(cms, got.content, got.file, { own: [server], trusted: [client.cert] })).toMatchObject({ ok: true, content: new Uint8Array(plain) });
  });

  it('explains what went wrong when a file cannot be opened', () => {
    const { content, file } = sealed(pattern(5000), 4, { sign: true, compress: true, encrypt: true });
    const open = (own: Identity, trusted: Identity, c = content, f = file, maxBytes?: number) =>
      openFile(cms, c, f, { own: [own], trusted: [trusted.cert], ...(maxBytes !== undefined && { maxBytes }) });
    expect(open(stranger, client)).toMatchObject({ ok: false, step: 'decrypt', fileReason: 22, nerpReason: 33 });
    expect(open(server, stranger)).toMatchObject({ ok: false, step: 'verify', fileReason: 21, nerpReason: 31, code: 'signer-untrusted' });
    expect(open(server, client, content, file, 1000)).toMatchObject({ ok: false, step: 'decompress', fileReason: 23, nerpReason: 32, code: 'size-limit' });
    // SFID promises a signature that is not there.
    const unsigned = sealed(pattern(5000), 4, { sign: false, compress: true, encrypt: true });
    expect(open(server, client, unsigned.content, { ...unsigned.file, security: 3 })).toMatchObject({ ok: false, step: 'verify' });
    expect(open(server, client, pattern(500))).toMatchObject({ ok: false, step: 'decrypt' });
  });

  it.each([
    [{ encryption: 'require' }, { security: 2, cipherSuite: 4 }, 17], [{ encryption: 'no' }, { security: 1, cipherSuite: 4 }, 16],
    [{ signature: 'require' }, { security: 1, cipherSuite: 4 }, 20], [{ signature: 'no' }, { security: 2, cipherSuite: 4 }, 19],
    [{ compression: 'no' }, { compressed: true }, 18], [{}, { security: 3, cipherSuite: 7 }, 15], [{}, { security: 3, cipherSuite: 0 }, 15],
    [{ cipherSuites: [4, 6] }, { security: 3, cipherSuite: 1 }, 15], [{ encryption: 'require', signature: 'require' }, { security: 3, cipherSuite: 4 }, null],
    [{}, {}, null],
  ] as [FilePolicy, Partial<VirtualFileInfo>, number | null][])('policy %o, file %o: %s', (policy, file, reason) => {
    expect(checkFilePolicy({ ...fileInfo(pattern(1)), ...file }, policy)?.reason ?? null).toBe(reason);
  });

  it('refuses unknown suites when sending', () => {
    expect(() => sealFile(cms, pattern(1), { cipherSuite: 7, sign: client })).toThrow(/not supported/);
    expect(() => sealFile(cms, pattern(1), { cipherSuite: 4 })).toThrow(/Neither/);
  });
});

describe('signed receipts', () => {
  const plain = pattern(3000);
  const sender = (file: VirtualFileInfo, hash: Uint8Array) => (receipt: OftpReceipt, trusted = server) => verifyReceipt(cms, receipt, { file, hash, trusted: [trusted.cert] });

  it.each(SUITES)('EERP and NERP over a socket with suite %i, valid and forged', async (suite) => {
    for (const failureOf of [undefined, { reason: 34, text: 'Inhalt unlesbar' }]) {
      const pair = await startPair({
        serverStore: {
          receiptFor: async ({ file, content }) =>
            createReceipt({ file, ...(failureOf && { failure: failureOf }), signer: { cms, identity: server, hash: await hashTransmittedFile(file, content) } }),
        },
      });
      const { content, file } = sealed(plain, suite, { sign: true, compress: true, encrypt: true }, { signedReceipt: true });
      pair.client.sendFile('server', file, content);
      expect(await pair.run()).toMatchObject({ ok: true, receiptsReceived: 1 });
      const { receipt } = pair.client.receipts[0]!;
      const check = sender(file, await hashTransmittedFile(file, content));
      expect(check(receipt)).toMatchObject({ ok: true, signed: true, signer: expect.any(Uint8Array) });

      expect(check(receipt, stranger)).toMatchObject({ ok: false, code: 'signer-untrusted' });
      expect(check({ ...receipt, file: { ...receipt.file, time: '0000000001' } })).toMatchObject({ ok: false, code: 'wrong-file' });
      expect(check({ ...receipt, hash: new Uint8Array(receipt.hash.length) })).toMatchObject({ ok: false, code: 'content-mismatch' });
      expect(check({ ...receipt, signature: receipt.signature.slice(0, -5) })).toMatchObject({ ok: false });
      expect(check({ ...receipt, signature: new Uint8Array(0) })).toMatchObject({ ok: false, code: 'unsigned' });
      if (receipt.kind === 'NERP') expect(check({ ...receipt, creator: 'O0177OTHER' })).toMatchObject({ ok: false, code: 'content-mismatch' });
      // The partner signed what it got, but that is not what we sent.
      expect(sender(file, await hashTransmittedFile(file, pattern(9)))(receipt)).toMatchObject({ ok: false, code: 'hash-mismatch' });
    }
  });

  it('signs exactly the octets of RFC 5024 section 5.3.13', () => {
    const file: VirtualFileInfo = { ...fileInfo(plain, { name: 'ENGDAT001', date: '20260131', time: '1015300001' }), cipherSuite: 2, signedReceipt: true };
    const hash = Uint8Array.from({ length: 20 }, (_, i) => i);
    const eerp = createReceipt({ file, signer: { cms, identity: server, hash } });
    const expected = `${'ENGDAT001'.padEnd(26)}202601311015300001${HERE.padEnd(25)}${THERE.padEnd(25)}`;
    expect(expected).toHaveLength(26 + 8 + 10 + 25 + 25);
    expect(Buffer.from(receiptSignedOctets(eerp))).toEqual(Buffer.concat([Buffer.from(expected), hash]));
    expect(Buffer.from(cms.verify(eerp.signature, { trusted: [server.cert] }).content!)).toEqual(Buffer.concat([Buffer.from(expected), hash]));
    const nerp = createReceipt({ file, failure: { reason: 3, text: 'x' }, signer: { cms, identity: server, hash } });
    expect(Buffer.from(receiptSignedOctets(nerp))).toEqual(Buffer.concat([Buffer.from(expected + THERE.padEnd(25)), hash]));
  });

  it('hashes what was transmitted: V records without their lengths, in any chunks', async () => {
    const content = vRecords([5, 0, 300, 70]);
    const file: VirtualFileInfo = { ...fileInfo(content, { format: 'V', recordLength: 300 }), cipherSuite: 4 };
    const { createHash } = await import('node:crypto');
    const user = Buffer.concat([content.subarray(2, 7), content.subarray(11, 311), content.subarray(313, 383)]);
    const expected = new Uint8Array(createHash('sha256').update(user).digest());
    expect(await hashTransmittedFile(file, content)).toEqual(expected);
    for (const size of [1, 3, 100]) {
      const chunks = Array.from({ length: Math.ceil(content.length / size) }, (_, i) => content.subarray(i * size, (i + 1) * size));
      expect(await hashTransmittedFile(file, chunks)).toEqual(expected);
    }
  });

  it('stays unsigned when nobody asked, or when the suite is unknown', () => {
    const hash = new Uint8Array(20);
    for (const more of [{ cipherSuite: 2 }, { cipherSuite: 9, signedReceipt: true }]) {
      expect(createReceipt({ file: { ...fileInfo(plain), ...more }, signer: { cms, identity: server, hash } }).signature).toHaveLength(0);
    }
    const file = fileInfo(plain);
    expect(verifyReceipt(cms, createReceipt({ file }), { file, trusted: [] })).toEqual({ ok: true, signed: false });
  });
});

describe('session authentication', () => {
  const both = (): PairOptions => ({
    clientPartner: { authentication: { own: [client], peerCertificate: server.cert } }, serverPartner: { authentication: { own: [server], peerCertificate: client.cert } },
  });
  const auth = (own: Identity, peer: Identity): Partial<OftpPartnerConfig> => ({ authentication: { own: [own], peerCertificate: peer.cert } });

  it('both sides prove their keys', async () => {
    const pair = await startPair(both());
    const c = pattern(100);
    pair.client.sendFile('server', fileInfo(c), c);
    expect(await pair.run()).toMatchObject({ ok: true, filesSent: 1, agreed: { authentication: true } });
    const commands = pair.clientTrace.filter((e) => e.step === 'auth' && e.code === 'command').map((e) => `${e.direction} ${e.command}`);
    expect(commands).toEqual(['out SECD', 'in AUCH', 'out AURP', 'in SECD', 'out AUCH', 'in AURP']);
    expect(pair.clientTrace.some((e) => e.code === 'auth-not-bound-to-tls')).toBe(true);
    // The response is a secret until the challenge is settled, so it is masked.
    expect(JSON.stringify(pair.clientTrace.filter((e) => e.command === 'AURP'))).toContain('***');
  });

  it('accepts the old and the new own certificate', async () => {
    const pair = await startPair({ ...both(), serverPartner: { authentication: { own: [stranger, server], peerCertificate: client.cert } } });
    expect(await pair.run()).toMatchObject({ ok: true });
  });

  it('fails when the server does not have the key', async () => {
    const pair = await startPair({ ...both(), clientPartner: auth(client, stranger) });
    expect(failure(await pair.run())).toMatchObject({ ok: false, step: 'auth', reason: 11 });
    expect(failure(pair.ended[0]!)).toMatchObject({ ok: false, step: 'auth', reason: 11 });
  });

  it('fails when the client does not have the key', async () => {
    const pair = await startPair({ ...both(), clientPartner: auth(stranger, server) });
    expect(failure(await pair.run())).toMatchObject({ ok: false, step: 'auth', code: 'authentication-failed', reason: 11 });
    expect(failure(pair.ended[0]!)).toMatchObject({ ok: false, step: 'auth', code: 'peer-ended', reason: 11 });
  });

  it('must be configured on both sides', async () => {
    for (const o of [{ clientPartner: both().clientPartner! }, { serverPartner: both().serverPartner! }]) {
      const pair = await startPair(o);
      expect(failure(await pair.run())).toMatchObject({ code: 'peer-ended', step: 'auth', reason: 12 });
      expect(failure(pair.ended[0]!)).toMatchObject({ code: 'authentication-mismatch', step: 'auth', reason: 12 });
    }
  });

  it('needs the TLS certificate of the partner when the settings say so', async () => {
    const pair = await startPair({ ...both(), serverPartner: { authentication: { own: [server], peerCertificate: client.cert, requireTlsBinding: true } } });
    expect(failure(await pair.run())).toMatchObject({ reason: 12 });
    expect(failure(pair.ended[0]!)).toMatchObject({ code: 'tls-binding' });
  });

  it('is refused at once when a response has the wrong content', async () => {
    const pair = await startPair(both());
    const p = await RawPeer.connect(pair.port);
    await p.expect('SSRM');
    p.send(ssid({ authentication: true }));
    await p.expect('SSID');
    p.send({ cmd: 'SECD' });
    await p.expect('AUCH');
    p.send({ cmd: 'AURP', response: new Uint8Array(20) });
    expect(await p.expect('ESID')).toMatchObject({ reason: 11 });
  });

  /**
   * RFC 5024 erratum 9305, with two stations in one process: the attacker logs in to the listener as the client and
   * gets a challenge that only the client can decrypt. Then the client calls the attacker, who presents it there.
   */
  it('does not answer a challenge that was sent on another connection', async () => {
    const pair = await startPair(both());
    const victim = await RawPeer.connect(pair.port);
    await victim.expect('SSRM');
    victim.send(ssid({ authentication: true }));
    await victim.expect('SSID');
    victim.send({ cmd: 'SECD' });
    const { challenge } = await victim.expect('AUCH');

    // The real client calls the attacker, who hands over the challenge of the listener.
    const { port, peer } = await RawPeer.listen();
    const running = pair.run({ port });
    const attacker = await peer;
    attacker.send({ cmd: 'SSRM' });
    await attacker.expect('SSID');
    attacker.send(ssid({ code: THERE, password: 'SERVERPW', authentication: true }));
    await attacker.expect('SECD');
    attacker.send({ cmd: 'AUCH', challenge });
    expect(await attacker.expect('ESID')).toMatchObject({ reason: 11, text: 'Challenge not accepted' });
    expect(failure(await running)).toMatchObject({ code: 'authentication-replay', step: 'auth' });
  });

  it('the registry recognises a challenge that was encrypted again, and forgets settled ones', () => {
    const registry = new ChallengeRegistry();
    const c = registry.create(cms, client.cert);
    const secret = cms.decrypt(c.envelope, [client]).content;
    const again = cms.encrypt(secret, [server.cert], 'aes256-cbc');
    expect(registry.answer(cms, c.envelope, [client])).toMatchObject({ ok: false, code: 'replay' });
    expect(registry.answer(cms, again, [server])).toMatchObject({ ok: false, code: 'replay' });
    // TLS has proved the peer, so nobody can stand in between.
    expect(registry.answer(cms, c.envelope, [client], { bound: true })).toMatchObject({ ok: true });
    expect(c.matches(new Uint8Array(20))).toBe(false);
    expect(c.matches(secret)).toBe(true);
    c.settle();
    c.settle();
    expect(c.matches(secret)).toBe(false);
    expect(registry.size).toBe(0);
    expect(registry.answer(cms, again, [server])).toMatchObject({ ok: true, response: secret });
    // Not a general decryption service: only 20 octets are a challenge.
    expect(registry.answer(cms, cms.encrypt(pattern(32), [server.cert], 'aes256-cbc'), [server])).toMatchObject({ ok: false, code: 'failed' });
    expect(registry.answer(cms, pattern(300), [server])).toMatchObject({ ok: false, code: 'failed' });
  });

  it('answers a challenge of this process only at the other end of the same connection', () => {
    const registry = new ChallengeRegistry();
    const [a, b, x] = ['192.0.2.1:6619', '192.0.2.2:50000', '192.0.2.66:50000'];
    const c = registry.create(cms, client.cert, { connection: { local: a, remote: b } });
    const at = (local: string, remote: string) => registry.answer(cms, c.envelope, [client], { connection: { local, remote } }).ok;
    expect(at(b, a)).toBe(true);
    expect([at(b, x), at(x, a), at(a, b)]).toEqual([false, false, false]);
  });

  it('leaves no open challenge behind when a session breaks off', async () => {
    const challenges = new ChallengeRegistry();
    const pair = await startPair({ ...both(), listener: { challenges } });
    const p = await RawPeer.connect(pair.port);
    await p.expect('SSRM');
    p.send(ssid({ authentication: true }));
    await p.expect('SSID');
    p.send({ cmd: 'SECD' });
    await p.expect('AUCH');
    expect(challenges.size).toBe(1);
    p.socket.destroy();
    await until(() => pair.ended.length === 1);
    expect(challenges.size).toBe(0);
  });
});

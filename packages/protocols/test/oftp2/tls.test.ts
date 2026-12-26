import { beforeAll, describe, expect, it } from 'vitest';
import { generateIdentity } from '../../src/cert/index.ts';
import type { Identity } from '../../src/cms/types.ts';
import { MemoryOftpStore, type CallingPeer, type OftpPartnerConfig, type OftpTlsClientOptions, type OftpTlsServerOptions, type TlsIdentity } from '../../src/oftp2/index.ts';
import { pattern } from './helpers.ts';
import { clientPartner, failure, fileInfo, RawPeer, startPair, TIMERS, until, type PairOptions } from './net-helpers.ts';
import { ISSUING_CA, LEAF, LEAF_KEY, ROOT_CA } from './tls-chain.ts';

const chained: TlsIdentity = { key: LEAF_KEY, chain: [LEAF, ISSUING_CA] };
const tlsOf = (i: Identity): TlsIdentity => ({ key: i.key, chain: [i.cert] });
let server: Identity;
let client: Identity;
let stranger: Identity;
let expired: Identity;
beforeAll(async () => {
  const day = 86_400_000;
  [server, client, stranger, expired] = await Promise.all([
    generateIdentity({ subject: { cn: 'server' }, ipAddresses: ['127.0.0.1'], keyBits: 2048 }),
    generateIdentity({ subject: { cn: 'client' }, keyBits: 2048 }),
    generateIdentity({ subject: { cn: 'stranger' }, dnsNames: ['other.example'], keyBits: 2048 }),
    generateIdentity({ subject: { cn: 'old' }, ipAddresses: ['127.0.0.1'], keyBits: 2048, validFrom: new Date(Date.now() - 9 * day), validTo: new Date(Date.now() - day) }),
  ]);
});

/** One file with its EERP over TLS. */
async function overTls(listener: OftpTlsServerOptions, tls: OftpTlsClientOptions, more: PairOptions = {}) {
  const pair = await startPair({ ...more, listener: { tls: listener, ...more.listener }, client: { tls, ...more.client } });
  const c = pattern(200_000);
  pair.client.sendFile('server', fileInfo(c), c);
  const result = await pair.run();
  const codes = pair.clientTrace.filter((e) => e.step === 'tls').map((e) => `${e.level} ${e.code}`);
  return { pair, result, codes };
}
const GOOD = { ok: true, filesSent: 1, receiptsReceived: 1 };

describe('certificate of the server', () => {
  it('is trusted through a CA of the user, with an intermediate certificate', async () => {
    const { result, codes } = await overTls({ identity: chained }, { ca: [ROOT_CA] });
    expect(result).toMatchObject(GOOD);
    expect(result.peerCertificate).toEqual(LEAF);
    expect(codes).toEqual(['info tls-connected', 'info tls-verified']);
  });

  it('is trusted when only the issuing CA is listed, or the self-signed certificate itself', async () => {
    expect((await overTls({ identity: chained }, { ca: [ISSUING_CA] })).result).toMatchObject(GOOD);
    expect((await overTls({ identity: tlsOf(server) }, { ca: [server.cert] })).result).toMatchObject(GOOD);
  });

  it('works by name, with SNI', async () => {
    expect((await overTls({ identity: chained }, { ca: [ROOT_CA] }, { client: { host: 'localhost' } })).result).toMatchObject(GOOD);
  });

  it('is refused when nobody trusts it, before anything is sent', async () => {
    for (const tls of [{}, { ca: [server.cert] }, { ca: [ROOT_CA], pinned: [server.cert] }, { ca: [] }]) {
      const { pair, result, codes } = await overTls({ identity: tlsOf(stranger) }, tls);
      expect(failure(result)).toEqual({ ok: false, code: 'tls-untrusted', origin: 'local', reason: null, step: 'tls' });
      // The certificate is still returned, so that a user can look at it.
      expect(result.peerCertificate).toEqual(new Uint8Array(stranger.cert));
      expect(codes).toEqual(['info tls-connected', 'error tls-untrusted']);
      // The server sees a broken handshake or a session that ends at once, depending on who is faster.
      await until(() => pair.ended.length === 1 || pair.serverTrace.some((e) => e.step === 'tls' && e.level === 'warning'));
      expect(pair.serverTrace.some((e) => e.command === 'SSID')).toBe(false);
    }
  });

  it('must be issued for the host, unless the check is switched off explicitly', async () => {
    expect(failure((await overTls({ identity: tlsOf(stranger) }, { ca: [stranger.cert] })).result)).toMatchObject({ code: 'tls-host-name', step: 'tls' });
    const loose = await overTls({ identity: tlsOf(stranger) }, { ca: [stranger.cert], checkHostName: false });
    expect(loose.result).toMatchObject(GOOD);
    expect(loose.codes).toContain('warning tls-host-name-ignored');
    // The switch is only about the name.
    expect(failure((await overTls({ identity: tlsOf(stranger) }, { checkHostName: false })).result)).toMatchObject({ code: 'tls-untrusted' });
    const named = await overTls({ identity: tlsOf(stranger) }, { ca: [stranger.cert], serverName: 'other.example' });
    expect(named.result).toMatchObject(GOOD);
  });

  it('can be pinned, also while two certificates overlap', async () => {
    const { result, codes } = await overTls({ identity: tlsOf(stranger) }, { pinned: [server.cert, stranger.cert] });
    expect(result).toMatchObject(GOOD);
    expect(codes).toContain('info tls-pinned');
  });

  it('can be pinned or come from a CA, when both are given', async () => {
    const both: OftpTlsClientOptions = { pinned: [ROOT_CA, stranger.cert], ca: [ROOT_CA], builtInCa: true };
    const known = await overTls({ identity: chained }, both); expect(known.result).toMatchObject(GOOD); expect(known.codes).toContain('info tls-verified');
    const exact = await overTls({ identity: tlsOf(stranger) }, both); expect(exact.result).toMatchObject(GOOD); expect(exact.codes).toContain('info tls-pinned');
    // The name counts for a certificate of the CA, and nothing else gets in.
    expect(failure((await overTls({ identity: chained }, { ...both, serverName: 'other.example' })).result)).toMatchObject({ code: 'tls-host-name' });
    expect(failure((await overTls({ identity: tlsOf(server) }, both)).result)).toMatchObject({ code: 'tls-untrusted' });
    // Without the CA in `ca` an exact match is needed.
    expect(failure((await overTls({ identity: chained }, { pinned: [ROOT_CA] })).result)).toMatchObject({ code: 'tls-untrusted' });
  });

  it('is refused when it has expired, pinned or not', async () => {
    expect(failure((await overTls({ identity: tlsOf(expired) }, { ca: [expired.cert] })).result)).toMatchObject({ code: 'tls-expired' });
    expect(failure((await overTls({ identity: tlsOf(expired) }, { pinned: [expired.cert] })).result)).toMatchObject({ code: 'tls-expired' });
  });

  it('is not checked only when the settings say so, with a warning in every session', async () => {
    const { result, codes } = await overTls({ identity: tlsOf(stranger) }, { insecureAcceptAnyCertificate: true });
    expect(result).toMatchObject(GOOD);
    expect(codes).toContain('warning tls-not-verified');
  });
});

describe('mutual TLS', () => {
  const required = (): OftpTlsServerOptions => ({ identity: chained, clientCertificate: 'required', ca: [client.cert] });

  it('accepts the right client certificate', async () => {
    const { pair, result } = await overTls(required(), { ca: [ROOT_CA], identity: tlsOf(client) }, { serverPartner: { tlsCertificates: [client.cert] } });
    expect(result).toMatchObject(GOOD);
    expect(pair.ended[0]!.peerCertificate).toEqual(new Uint8Array(client.cert));
  });

  it.each(['TLSv1.2', 'TLSv1.3'] as const)('refuses a missing or a foreign one (%s)', async (minVersion) => {
    const listener = minVersion === 'TLSv1.3' ? { ...required(), minVersion } : { ...required(), ciphers: 'ECDHE-ECDSA-AES256-GCM-SHA384' };
    for (const identity of [undefined, tlsOf(stranger)]) {
      const { pair, result } = await overTls(listener, { ca: [ROOT_CA], ...(identity && { identity }) });
      expect(result.ok).toBe(false);
      // Whether the alert arrives before the connection breaks is up to the operating system.
      expect(['tls-client-certificate', 'connection-lost', 'tls-failed']).toContain(result.code);
      if (result.code === 'connection-lost') expect(result.detail).toContain('client certificate');
      await until(() => pair.serverTrace.some((e) => e.step === 'tls' && e.level === 'warning'));
      expect(pair.server.received).toHaveLength(0);
    }
  });

  it('binds the partner to its certificate when the listener only asks for one', async () => {
    const optional: OftpTlsServerOptions = { identity: chained, clientCertificate: 'optional' };
    const serverPartner = { tlsCertificates: [client.cert] };
    const run = async (identity?: TlsIdentity) => overTls(optional, { ca: [ROOT_CA], ...(identity && { identity }) }, { serverPartner });
    expect((await run(tlsOf(client))).result).toMatchObject(GOOD);
    for (const identity of [undefined, tlsOf(stranger)]) {
      const { pair, result } = await run(identity);
      expect(failure(result)).toMatchObject({ code: 'peer-ended', reason: 12 });
      expect(failure(pair.ended[0]!)).toMatchObject({ code: 'tls-binding', step: 'tls', reason: 12 });
    }
  });

  it('tells the store who calls, so that it can bind a partner only when there is a certificate', async () => {
    const calls: CallingPeer[] = [];
    class Asking extends MemoryOftpStore {
      override findPartner(ssid: string, peer?: CallingPeer): OftpPartnerConfig | null {
        calls.push(peer!);
        const found = super.findPartner(ssid);
        return found && peer?.certificate ? { ...found, tlsCertificates: [client.cert] } : found;
      }
    }
    const run = async (identity?: TlsIdentity) => {
      const store = new Asking({ partners: [clientPartner()] });
      return overTls({ identity: chained, clientCertificate: 'optional' }, { ca: [ROOT_CA], ...(identity && { identity }) }, { listener: { store } });
    };
    expect((await run()).result).toMatchObject(GOOD);
    expect((await run(tlsOf(client))).result).toMatchObject(GOOD);
    const { pair, result } = await run(tlsOf(stranger));
    expect(failure(result)).toMatchObject({ code: 'peer-ended', reason: 12 });
    expect(calls.map((c) => c.certificate)).toEqual([null, new Uint8Array(client.cert), new Uint8Array(stranger.cert)]);
    expect(calls[2]!.sessionId).toBe(pair.ended[0]!.sessionId);
  });

  it('does not take an expired certificate for the partner', async () => {
    const { pair } = await overTls({ identity: chained, clientCertificate: 'optional' }, { ca: [ROOT_CA], identity: tlsOf(expired) }, { serverPartner: { tlsCertificates: [expired.cert] } });
    expect(failure(pair.ended[0]!)).toMatchObject({ code: 'tls-expired', step: 'tls' });
  });

  it('"required" without trusted certificates is a mistake in the settings', async () => {
    await expect(startPair({ listener: { tls: { identity: chained, clientCertificate: 'required' } } })).rejects.toThrow(/needs the trusted certificates/);
  });
});

describe('wrong kind of port', () => {
  it('TLS to a port without TLS', async () => {
    const pair = await startPair();
    expect(failure(await pair.run({ tls: {} }))).toMatchObject({ code: 'tls-failed', step: 'tls' });
  });

  it('no TLS to a port with TLS', async () => {
    const pair = await startPair({ listener: { tls: { identity: chained }, timers: { ...TIMERS, tlsMs: 300 } } });
    const result = await pair.run({ timers: { ...TIMERS, inactivityMs: 1500 } });
    expect(result).toMatchObject({ ok: false, step: 'ssid' });
    await until(() => pair.serverTrace.some((e) => e.code === 'tls-timeout'));
  });

  it('a server that never answers the handshake', async () => {
    const pair = await startPair();
    const { port } = await RawPeer.listen();
    expect(failure(await pair.run({ port, tls: {}, timers: { ...TIMERS, tlsMs: 200 } }))).toMatchObject({ code: 'tls-timeout', step: 'tls' });
  });

  it('TLS 1.1 is not possible', async () => {
    const pair = await startPair({ listener: { tls: { identity: chained, minVersion: 'TLSv1.3' } } });
    const { connect } = await import('node:tls');
    const socket = connect({ port: pair.port, host: '127.0.0.1', rejectUnauthorized: false, minVersion: 'TLSv1.1', maxVersion: 'TLSv1.2' });
    const error = await new Promise<Error>((resolve) => socket.once('error', resolve));
    expect(String((error as { code?: string }).code)).toMatch(/VERSION|ECONNRESET/);
  });
});

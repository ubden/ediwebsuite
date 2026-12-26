import { beforeAll, describe, expect, it } from 'vitest';
import { generateIdentity } from '../../src/cert/index.ts';
import type { Identity } from '../../src/cms/types.ts';
import { checkPartner, createReceipt, probeOftp, type OftpProbeOptions, type OftpProbeResult } from '../../src/oftp2/index.ts';
import { pattern } from './helpers.ts';
import { fileInfo, RawPeer, serverPartner, startPair, TIMERS, type Pair } from './net-helpers.ts';

let identity: Identity;
let other: Identity;
beforeAll(async () => {
  [identity, other] = await Promise.all([
    generateIdentity({ subject: { cn: 'a' }, ipAddresses: ['127.0.0.1'], keyBits: 2048 }), generateIdentity({ subject: { cn: 'b' }, keyBits: 2048 }),
  ]);
});

const run = (pair: Pair, more: Partial<OftpProbeOptions> = {}): Promise<OftpProbeResult> =>
  probeOftp({ host: '127.0.0.1', port: pair.port, partner: serverPartner(), timers: TIMERS, ...more });
const summary = (r: OftpProbeResult): string => r.steps.map((s) => `${s.step}:${s.status}`).join(' ');
const failed = (r: OftpProbeResult) => r.steps.find((s) => s.status === 'failed');

describe('probeOftp', () => {
  it('reports each step of a good connection', async () => {
    const pair = await startPair();
    const r = await run(pair);
    expect(r.ok).toBe(true);
    expect(summary(r)).toBe('config:ok dns:ok tcp:ok tls:skipped ssid:ok auth:skipped file:skipped receipt:skipped');
    expect(r.session.agreed).toMatchObject({ level: 5 });
    expect(r.trace.some((e) => e.command === 'SSID')).toBe(true);
  });

  it('with TLS, authentication, test file and receipt', async () => {
    const authentication = { own: [identity], peerCertificate: identity.cert };
    const tls = { identity: { key: identity.key, chain: [identity.cert] }, clientCertificate: 'required' as const, ca: [identity.cert] };
    const pair = await startPair({ serverPartner: { authentication, tlsCertificates: [identity.cert] }, listener: { tls } });
    const content = pattern(100);
    const r = await run(pair, {
      partner: serverPartner({ authentication, tlsCertificates: [identity.cert] }), tls: { pinned: [identity.cert], identity: tls.identity }, testFile: { file: fileInfo(content), content },
    });
    expect(summary(r)).toBe('config:ok dns:ok tcp:ok tls:ok ssid:ok auth:ok file:ok receipt:ok');
    expect(pair.server.received).toHaveLength(1);
  });

  it('names the step that failed and does not go on', async () => {
    const pair = await startPair();
    const { port: silent } = await RawPeer.listen();
    const cases: [Partial<OftpProbeOptions>, string, string][] = [
      [{ partner: serverPartner({ localPassword: 'lower' }) }, 'config', 'config-invalid'],
      [{ host: 'no-such-host.invalid', timers: { ...TIMERS, connectMs: 8000 } }, 'dns', 'dns-failed'],
      [{ port: 1 }, 'tcp', 'tcp-refused'],
      [{ tls: {} }, 'tls', 'tls-failed'],
      [{ port: silent, timers: { ...TIMERS, inactivityMs: 200 } }, 'ssid', 'timeout'],
      [{ partner: serverPartner({ localPassword: 'WRONG' }) }, 'ssid', 'peer-ended'],
      [{ partner: serverPartner({ authentication: { own: [identity], peerCertificate: other.cert } }) }, 'auth', 'peer-ended'],
    ];
    for (const [more, step, code] of cases) {
      const r = await run(pair, more);
      expect(r.ok).toBe(false);
      expect(failed(r)).toMatchObject({ step, code });
      const at = r.steps.findIndex((s) => s.step === step);
      expect(r.steps.slice(at + 1).every((s) => s.status === 'skipped' && s.code === 'not-reached')).toBe(true);
    }
  });

  it('warns about a certificate that nobody checks', async () => {
    const pair = await startPair({ listener: { tls: { identity: { key: other.key, chain: [other.cert] } } } });
    const r = await run(pair, { tls: { insecureAcceptAnyCertificate: true } });
    expect(r.ok).toBe(true);
    expect(r.steps.find((s) => s.step === 'tls')).toMatchObject({ status: 'warning', code: 'tls-not-verified' });
  });

  it('shows why the test file was refused', async () => {
    const pair = await startPair({ serverPartner: { policy: { encryption: 'require' } } });
    const content = pattern(100);
    const r = await run(pair, { testFile: { file: fileInfo(content), content } });
    expect(failed(r)).toMatchObject({ step: 'file', code: 'file-refused', reason: 17 });
  });

  it('does not mistake a receipt that comes later for an error', async () => {
    const pair = await startPair({ serverStore: { receiptFor: () => null } });
    const content = pattern(100);
    const r = await run(pair, { testFile: { file: fileInfo(content), content } });
    expect(r.ok).toBe(true);
    expect(r.steps.at(-1)).toMatchObject({ step: 'receipt', status: 'warning', code: 'receipt-not-in-session' });
  });

  it('takes nothing away from the partner: files and receipts come again later', async () => {
    const pair = await startPair();
    const content = pattern(300);
    pair.server.sendFile('client', fileInfo(content, { reverse: true }), content);
    expect((await run(pair)).ok).toBe(true);
    expect(pair.server.waiting).toHaveLength(1);
    const sent = fileInfo(content);
    pair.server.sendReceipt('client', createReceipt({ file: sent }));
    const r = await run(pair);
    expect(r.ok).toBe(true);
    expect(pair.server.waiting).toHaveLength(2);
    expect(await pair.run()).toMatchObject({ ok: true, filesReceived: 1, receiptsReceived: 1 });
  });

  it('hands everything to the store of the application when there is one', async () => {
    const pair = await startPair();
    const content = pattern(300);
    pair.server.sendFile('client', fileInfo(content, { reverse: true }), content);
    pair.server.sendReceipt('client', createReceipt({ file: fileInfo(content) }));
    expect((await run(pair, { store: pair.client })).ok).toBe(true);
    expect(pair.client.received).toHaveLength(1);
    expect(pair.client.receipts).toHaveLength(1);
    expect(pair.server.waiting).toHaveLength(0);
  });
});

describe('checkPartner', () => {
  it('finds nothing wrong with good settings', () => {
    expect(checkPartner(serverPartner())).toEqual([]);
    expect(checkPartner(serverPartner({ localSsid: 'O0013000001VW      KOI', tlsCertificates: [identity.cert], session: { level: 4, credit: 1, bufferSize: 128 } }))).toEqual([]);
  });

  it('names the field of each mistake', () => {
    const issues = checkPartner(serverPartner({
      localSsid: '', remoteSsid: 'o0013', localPassword: 'TOO LONG PASSWORD', session: { bufferSize: 100, level: 4, minLevel: 5 },
      authentication: { own: [], peerCertificate: new Uint8Array(3), cipherSuite: 8 }, tlsCertificates: [new Uint8Array(5)],
    }));
    expect(issues.map((i) => `${i.field} ${i.code}`)).toEqual([
      'remoteSsid invalid', 'localSsid required', 'localPassword invalid', 'session invalid', 'session invalid', 'authentication required',
      'authentication certificate-unreadable', 'authentication cipher-suite', 'authentication needs-level-5', 'tlsCertificates certificate-unreadable',
    ]);
    expect(JSON.stringify(issues)).not.toContain('TOO LONG PASSWORD');
  });
});

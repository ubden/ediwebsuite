/** OFTP2 between two complete installations over real sockets: files of every kind, receipts and both directions in one session. */
import { MemoryOftpStore, OftpListener } from '@webedi/protocols';
import type { Identity } from '@webedi/protocols';
import { ISSUING_CA, LEAF, LEAF_KEY, ROOT_CA } from '../../protocols/test/oftp2/tls-chain.ts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { importCertificate } from '../src/certificates.ts';
import { system } from '../src/context.ts';
import { saveRow } from '../src/master.ts';
import { collected } from './helpers.ts';
import { callOff, freePorts, fresh, newIdentity, ownFile, site, until } from './links.ts';
import type { Site } from './links.ts';

/** `a` is the supplier and calls, `b` the customer and listens on both ports. */
let a: Site; let b: Site; let ports: number[]; let idA: Identity; let idB: Identity; let idTls: Identity; let idOther: Identity;
const c = { ownA: 0, ownB: 0, atA: 0, atB: 0, tls: 0 };
let n = 0;
interface Pair { a: number; b: number; ssidA: string; ssidB: string }
function pair(settings: Record<string, unknown> = {}, other: Record<string, unknown> = {}): Pair {
  const k = String(++n).padStart(3, '0'); const ssidA = `O0177SUPPLIER${k}`; const ssidB = `O0013CUSTOMER${k}`;
  return {
    ssidA, ssidB,
    a: a.connect({ kind: 'oftp2', localSsid: ssidA, localPassword: 'SECRETA', remoteSsid: ssidB, remotePassword: 'SECRETB', host: '127.0.0.1', port: ports[0]!, tls: true, serverCertificateIds: [c.tls], ownCertificateId: c.ownA, partnerCertificateIds: [c.atA], ...settings }),
    b: b.connect({ kind: 'oftp2', localSsid: ssidB, localPassword: 'SECRETB', remoteSsid: ssidA, remotePassword: 'SECRETA', tls: true, ownCertificateId: c.ownB, partnerCertificateIds: [c.atB], ...other }),
  };
}

beforeAll(async () => {
  ports = await freePorts(2); [idA, idB, idTls, idOther] = await Promise.all(['a', 'b', 'tls', 'other'].map((x) => newIdentity(x))) as [Identity, Identity, Identity, Identity];
  [a, b] = await Promise.all([site(), site(async (ctx) => ({ oftpListen: true, oftpTlsPort: ports[0]!, oftpPlainPort: ports[1]!, certificateId: (await importCertificate(ctx, system, ownFile(idTls, 'tls'))).id }))]);
  c.ownA = await a.own(idA); c.ownB = await b.own(idB); c.atA = await a.partner(idB.cert); c.atB = await b.partner(idA.cert); c.tls = await a.partner(idTls.cert);
}, 60_000);
afterAll(async () => { await Promise.all([a.stop(), b.stop()]); });
afterEach(() => { expect(collected.splice(0)).toEqual([]); for (const s of [a, b]) expect(s.leaks(['SECRETA', 'SECRETB', 'PRIVATE KEY'])).toEqual([]); });

describe('files of every kind', () => {
  const kinds: [string, Record<string, unknown>][] = [
    ['plain without TLS', { tls: false }], ['plain over TLS', {}], ['TLS 1.3 only', { minTls: '1.3' }], ['signed', { security: 'sign' }], ['encrypted', { security: 'encrypt', cipherSuite: '01' }],
    ['signed, encrypted and compressed with a signed EERP', { security: 'both', compress: true, signedReceipt: true }], ['compressed', { compress: true }], ['with buffer compression', { bufferCompression: true, bufferSize: 512, credit: 3 }],
    ['OFTP 1.4', { level: '4', tls: false }], ['text', { fileFormat: 'T' }],
  ];
  it.each(kinds)('%s', async (_n, settings) => {
    const p = pair({ ...settings, ...(settings.tls === false ? { port: ports[1] } : {}) }, 'bufferCompression' in settings ? { bufferCompression: true } : {});
    const bytes = fresh(9000); const m = await a.send(p.a, bytes, { fileName: 'delfor çağrı.edi' });
    const [got] = b.inbox(p.b); expect(b.bytes(got!).equals(bytes)).toBe(true); expect(got!.source).toBe('oftp2');
    if (settings.level !== '4') expect(got!.file_name).toBe('delfor çağrı.edi');
    // The EERP came back in the same session.
    expect([a.message(m.id).status, a.job(m.id).status, a.state(p.a).state]).toEqual(['delivered', 'done', 'ok']);
    expect(a.message(m.id).list).toMatchObject([{ kind: 'transport', status: 'accepted', text: settings.signedReceipt ? 'EERP (signed)' : 'EERP' }]);
    expect(b.jobs(p.b)).toMatchObject([{ status: 'done' }]); expect(a.transfers().at(-1)).toMatchObject({ body_path: null }); expect(a.transfers().at(-1)!.closed_at).toBeTruthy();
    expect(a.codes(p.a)).toEqual(expect.arrayContaining(['oftp.parameters-agreed', 'oftp.file-sent', 'oftp.eerp-received', 'sent'])); expect(a.codes(p.a)).not.toContain('oftp.command');
    expect(new Set(a.log(p.a).filter((x) => x.session).map((x) => x.session)).size).toBe(1);
    await until(() => b.codes(p.b).includes('oftp.session-ended'), () => b.log(p.b)); expect(b.state(p.b).state).toBe('ok'); expect([...a.log(p.a), ...b.log(p.b)].filter((x) => x.level === 'error')).toEqual([]);
  });

  it('a VDA call-off with fixed records becomes a call-off on the other side', async () => {
    const partnerId = saveRow(b.ctx, system, 'partners', undefined, { name: 'Sample Motors', role: 'customer' }).id;
    const p = pair({ fileFormat: 'F', recordLength: 128, security: 'both', signedReceipt: true }, { partnerId }); const m = await a.send(p.a, callOff, { fileName: '4905.vda', type: '4905' });
    expect(a.message(m.id).status).toBe('delivered');
    const [got] = b.inbox(p.b); expect(got).toMatchObject({ types: '4905', partner_id: partnerId }); expect(b.bytes(got!).toString('latin1')).toBe(callOff.toString('latin1').replaceAll('\r\n', '')); expect(got!.size % 128).toBe(0);
    expect((await b.admin.get('/api/call-offs')).length).toBeGreaterThan(0);
  });
  it('records of variable length become lines again', async () => {
    for (const security of ['none', 'both']) {
      const p = pair({ fileFormat: 'V', recordLength: 200, security }); const text = Buffer.from(`HEADER${++n}\r\n\r\nLINE TWO IS LONGER\r\nEND\r\n`); await a.send(p.a, text);
      expect(b.bytes(b.inbox(p.b)[0]!).toString()).toBe(text.toString());
    }
  });
  it('lines that do not fit the record length are not sent', async () => {
    for (const [fileFormat, bytes] of [['F', Buffer.from('SHORT\r\n')], ['F', Buffer.alloc(130, 'A')], ['V', Buffer.alloc(129, 'A')]] as const) {
      const p = pair({ fileFormat, recordLength: 128 }); const m = await a.send(p.a, bytes);
      expect([a.job(m.id).status, a.job(m.id).error!.code, a.message(m.id).status]).toEqual(['failed', 'oftp.record-length', 'failed']); expect(b.inbox(p.b)).toEqual([]);
    }
  });
  it('makes a virtual file name that every partner accepts', async () => {
    const p = pair({ vfn: '{type}.{ref} ğüşöçıİß_{number}' }); const m = await a.send(p.a, fresh(), { type: 'delfor', ref: '12/3' });
    expect(a.transfers().at(-1)!.data.file.name).toBe(`DELFOR.12/3GUSOCIISS${String(m.id).padStart(5, '0')}`.slice(0, 26));
  });
});

describe('sessions', () => {
  it('carry files in both directions', async () => {
    const p = pair(); const [toA1, toA2] = [fresh(3000), fresh()]; const back = [b.queue(p.b, toA1), b.queue(p.b, toA2)]; await b.app.idle();
    // Nobody can be called from here, so they wait without an error.
    expect(back.map((m) => [b.job(m.id).status, b.job(m.id).attempts, b.message(m.id).status])).toEqual([['waiting', 0, 'queued'], ['waiting', 0, 'queued']]);
    const m = a.queue(p.a, fresh()); const m2 = a.queue(p.a, fresh()); await a.app.idle();
    expect(b.inbox(p.b)).toHaveLength(2); expect(a.inbox(p.a).map((x) => a.bytes(x).toString())).toEqual([toA1.toString(), toA2.toString()]);
    expect([m, m2].map((x) => a.message(x.id).status)).toEqual(['delivered', 'delivered']); await until(() => back.every((x) => b.message(x.id).status === 'delivered'), () => [b.log(p.b), a.jobs(p.a)]);
    expect(b.codes(p.b).filter((x) => x === 'oftp.session-ended')).toHaveLength(1);
  });
  it('a call without own files fetches what is waiting', async () => {
    const p = pair(); const m = b.queue(p.b, fresh()); await a.admin.send('POST', `/api/connections/${p.a}/poll`, {}); await a.app.idle();
    expect(a.inbox(p.a)).toHaveLength(1); await until(() => b.message(m.id).status === 'delivered', () => b.log(p.b)); expect(a.state(p.a).state).toBe('ok');
  });
  it('with authentication by certificates', async () => {
    const p = pair({ authentication: true }, { authentication: true }); const m = await a.send(p.a, fresh());
    expect(a.message(m.id).status).toBe('delivered'); expect(a.codes(p.a)).toContain('oftp.authenticated');
    const q = pair({ authentication: true }); const x = await a.send(q.a, fresh()); expect([a.job(x.id).status, a.job(x.id).error!.code]).toEqual(['failed', 'oftp.peer-ended']); expect(a.job(x.id).error!.detail).toMatch(/^12 Different authentication settings/);
    await until(() => b.codes(q.b).includes('oftp.authentication-mismatch'));
    const wrong = pair({ authentication: true, ownCertificateId: await a.own(idOther) }, { authentication: true }); const y = await a.send(wrong.a, fresh()); expect(a.job(y.id).status).toBe('failed'); expect(b.inbox(wrong.b)).toEqual([]);
  });
  it('with passwords and settings that do not fit', async () => {
    const p = pair({ localPassword: 'WRONG' }); const m = await a.send(p.a, fresh());
    expect([a.job(m.id).status, a.message(m.id).status]).toEqual(['failed', 'failed']); expect(a.job(m.id).error!.code).toBe('oftp.peer-ended'); expect(a.job(m.id).error!.detail).toMatch(/^4 Wrong password/);
    await until(() => b.state(p.b).state === 'error'); expect(b.codes(p.b)).toContain('oftp.wrong-password');
    const q = pair({ remotePassword: 'WRONG' }); const x = await a.send(q.a, fresh()); expect([a.job(x.id).status, a.job(x.id).error!.code]).toEqual(['failed', 'oftp.wrong-password']);
    const r = pair({ localSsid: 'O0177NOBODY' }); const y = await a.send(r.a, fresh()); expect(a.job(y.id).status).toBe('failed');
    expect(b.app.listeners()[0]!.strangers).toMatchObject([{ code: 'oftp.unknown-partner', detail: 'O0177NOBODY' }]);
  });
  it('small letters in a password are sent as they were entered', async () => {
    const p = pair({ localPassword: 'geheim1' }, { remotePassword: 'geheim1' }); const m = await a.send(p.a, fresh()); expect(a.message(m.id).status).toBe('delivered'); expect(a.leaks(['geheim1'])).toEqual([]);
  });
  it('two connections with the same partner SSID', async () => {
    const p = pair(); const second = b.connect({ kind: 'oftp2', localSsid: p.ssidB, localPassword: 'SECRETB', remoteSsid: p.ssidA, remotePassword: 'SECRETA' });
    await a.send(p.a, fresh()); expect(b.inbox(p.b)).toHaveLength(1); expect(b.inbox(second)).toEqual([]); expect(b.codes(p.b)).toContain('oftp.ssid-twice');
  });
  it('an authority can be chosen instead of the certificate of the server', async () => {
    const authority = async (der: Uint8Array): Promise<number> => (await importCertificate(a.ctx, system, { name: `ca ${++n}`, kind: 'ca', file: Buffer.from(der).toString('base64') })).id;
    const [root, issuing, foreign] = [await authority(ROOT_CA), await authority(ISSUING_CA), c.tls]; const timers = { connectMs: 2000, inactivityMs: 4000, closeMs: 500 };
    const listen = async (p: Pair, chain: Uint8Array[], key = LEAF_KEY) => { const store = new MemoryOftpStore({ partners: [{ id: 'a', localSsid: p.ssidB, localPassword: 'SECRETB', remoteSsid: p.ssidA, remotePassword: 'SECRETA' }] }); const l = new OftpListener({ store, host: '127.0.0.1', port: 0, timers, tls: { identity: { key, chain } } }); a.change(p.a, { port: (await l.listen()).port }); return { l, store }; };
    const good: [number[], Uint8Array[]][] = [[[root], [LEAF, ISSUING_CA]], [[issuing], [LEAF]], [[foreign, root], [LEAF, ISSUING_CA]]];
    for (const [serverCertificateIds, chain] of good) { const p = pair({ serverCertificateIds }); const { l, store } = await listen(p, chain); const m = await a.send(p.a, fresh()); expect([a.message(m.id).status, store.received.length]).toEqual(['delivered', 1]); expect(a.codes(p.a)).toContain('oftp.tls-verified'); await l.close({ graceMs: 0 }); }
    // Another authority, an incomplete chain, and a server that the authority has not certified. Nothing is sent to any of them.
    const own = { chain: [new Uint8Array(idTls.cert)], key: idTls.key };
    for (const [serverCertificateIds, chain, key] of [[[c.atA], [LEAF, ISSUING_CA], LEAF_KEY], [[root], [LEAF], LEAF_KEY], [[root], own.chain, own.key]] as const) { const p = pair({ serverCertificateIds: [...serverCertificateIds] }); const { l, store } = await listen(p, [...chain], key); const m = await a.send(p.a, fresh()); expect([a.job(m.id).status, a.job(m.id).error!.code, store.received.length]).toEqual(['failed', 'oftp.tls-untrusted', 0]); await l.close({ graceMs: 0 }); }
  });
  it('a TLS certificate of the caller must be the known one', async () => {
    const other = await a.own(await newIdentity('client')); const p = pair({ clientCertificateId: c.ownA }, { serverCertificateIds: [c.atB] }); const m = await a.send(p.a, fresh()); expect(a.message(m.id).status).toBe('delivered');
    const q = pair({ clientCertificateId: other }, { serverCertificateIds: [c.atB] }); await a.send(q.a, fresh()); expect(b.inbox(q.b)).toEqual([]); expect(b.codes(q.b)).toContain('oftp.tls-binding');
  });
});

describe('files that cannot be opened', () => {
  it('a file for a key nobody has is answered with a NERP', async () => {
    const p = pair({ security: 'encrypt', partnerCertificateIds: [await a.partner(idOther.cert)] }); const m = await a.send(p.a, fresh());
    expect(b.inbox(p.b)).toEqual([]); expect(b.codes(p.b)).toContain('oftp.open-failed');
    expect(a.message(m.id)).toMatchObject({ status: 'rejected', list: [{ kind: 'transport', status: 'rejected' }] }); expect(a.message(m.id).list[0]!.text).toBe('NERP 33: Decryption failed');
  });
  it('an unknown signer and a missing protection too', async () => {
    const p = pair({ security: 'sign' }, { partnerCertificateIds: [await b.partner(idOther.cert)] }); const m = await a.send(p.a, fresh()); expect(a.message(m.id).status).toBe('rejected'); expect(b.inbox(p.b)).toEqual([]);
    const q = pair({}, { security: 'both', requireSecured: true }); const x = await a.send(q.a, fresh()); expect(b.inbox(q.b)).toEqual([]);
    expect([a.job(x.id).status, a.job(x.id).error!.code]).toEqual(['failed', 'oftp.file-refused-by-peer']); expect(a.message(x.id).status).toBe('failed');
  });
  it('files for somebody else are refused', async () => {
    const p = pair({ remoteSfid: 'O0099OTHER' }); const m = await a.send(p.a, fresh()); expect(a.job(m.id)).toMatchObject({ status: 'failed', error: { code: 'oftp.file-refused-by-peer' } }); expect(a.job(m.id).error!.detail).toContain('2 ');
  });
});

describe('the connection test', () => {
  const steps = (id: number): Promise<any[]> => a.admin.send('POST', `/api/connections/${id}/test`, {});
  const short = (list: any[]): string[] => list.map((s) => `${s.step} ${s.state} ${s.code}`);
  it('opens a real session and sends nothing', async () => {
    const p = pair(); const waiting = b.queue(p.b, fresh()); const list = await steps(p.a);
    expect(short(list)).toEqual(expect.arrayContaining(['config ok settings-ok', 'dns ok oftp.dns-resolved', 'tcp ok oftp.tcp-connected', 'tls ok oftp.tls-pinned', 'ssid ok oftp.parameters-agreed']));
    expect(list.every((s) => s.state === 'ok' && s.text.en && s.text.en !== s.code)).toBe(true);
    expect(b.inbox(p.b)).toEqual([]); expect(a.inbox(p.a)).toEqual([]); expect(b.message(waiting.id).status).not.toBe('failed'); expect(a.codes(p.a)).toContain('oftp.command');
    // The file that was put off comes with the next real session.
    await a.send(p.a, fresh()); await until(() => b.message(waiting.id).status === 'delivered', () => [b.job(waiting.id), b.log(p.b)]);
  });
  it('offers a certificate that is not trusted yet', async () => {
    const p = pair({ serverCertificateIds: [c.atA] }); const list = await steps(p.a); const tls = list.find((s) => s.step === 'tls');
    expect(tls).toMatchObject({ state: 'error', code: 'oftp.tls-untrusted', offer: { field: 'peerCertificate', value: Buffer.from(idTls.cert).toString('base64') } }); expect(tls.detail).toMatch(/CN=tls.*SHA-256 ([0-9A-F]{2}:){31}[0-9A-F]{2}/);
    expect(list.filter((s) => s.state === 'error')).toHaveLength(1); const m = await a.send(p.a, fresh()); expect(a.job(m.id)).toMatchObject({ status: 'failed', error: { code: 'oftp.tls-untrusted' } });
  });
  it('names what is missing', async () => {
    expect(short(await steps(pair({ security: 'both', ownCertificateId: undefined, partnerCertificateIds: [] }).a))).toEqual(['config error no-certificate', 'config error no-partner-certificate']);
    expect(short(await steps(pair({ host: undefined }).a))).toEqual(['config warning oftp.listener-off', 'tcp ok net.no-address']);
    const wrong = await steps(pair({ localPassword: 'WRONG' }).a); expect(short(wrong)).toContain('ssid error oftp.peer-ended'); expect(short(wrong).at(-1)).toMatch(/oftp\.(not-reached|not-configured)$/);
  });
});

/** AS2 between two complete installations over real sockets: every kind of message and receipt. */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Identity } from '@webedi/protocols';
import { system } from '../src/context.ts';
import { saveRow } from '../src/master.ts';
import { overdueReceipts } from '../src/messages.ts';
import { checkLate } from '../src/transport/as2-oftp2-common.ts';
import { collected } from './helpers.ts';
import { callOff, freePorts, fresh, line, newIdentity, site, until } from './links.ts';
import type { Site } from './links.ts';

/** `a` is the supplier, `b` the customer. Both can call each other. */
let a: Site; let b: Site; let ports: number[]; let idA: Identity; let idB: Identity; let idOther: Identity; let expired: Identity;
const c = { ownA: 0, ownB: 0, atA: 0, atB: 0 }; let clock = 0;
const urlOf = (i: number): string => `http://127.0.0.1:${ports[i]}/as2`;
let n = 0;
/** A connection on both sides, with identifiers of its own. */
function pair(settings: Record<string, unknown> = {}, other: Record<string, unknown> = {}): { a: number; b: number } {
  const k = ++n; const base = { kind: 'as2', requireSigned: false };
  return {
    a: a.connect({ ...base, localId: `SUPPLIER ${k}`, remoteId: `CUSTOMER ${k}`, url: urlOf(1), ownCertificateId: c.ownA, partnerCertificateIds: [c.atA], ...(settings.mdn === 'async' ? { asyncUrl: urlOf(0) } : {}), ...settings }),
    b: b.connect({ ...base, localId: `CUSTOMER ${k}`, remoteId: `SUPPLIER ${k}`, url: urlOf(0), ownCertificateId: c.ownB, partnerCertificateIds: [c.atB], ...other }),
  };
}

beforeAll(async () => {
  ports = await freePorts(2); const long = { validFrom: new Date('2020-01-01'), validTo: new Date('2021-01-01') };
  [idA, idB, idOther, expired] = await Promise.all([newIdentity('a'), newIdentity('b'), newIdentity('other', { validFrom: new Date('2020-01-01'), validTo: new Date('2050-01-01') }), newIdentity('expired', long)]) as [Identity, Identity, Identity, Identity];
  const now = (): Date => new Date(Date.now() + clock);
  [a, b] = await Promise.all([site({ as2Listen: true, as2Port: ports[0]! }, { now }), site({ as2Listen: true, as2Port: ports[1]! }, { now })]);
  c.ownA = await a.own(idA); c.ownB = await b.own(idB); c.atA = await a.partner(idB.cert); c.atB = await b.partner(idA.cert);
}, 60_000);
afterAll(async () => { await Promise.all([a.stop(), b.stop()]); });
afterEach(() => { expect(collected.splice(0)).toEqual([]); });

describe('messages of every kind', () => {
  const kinds: [string, Record<string, unknown>, string][] = [
    ['plain', { sign: 'none', encrypt: 'none', signedMdn: false }, 'plain'],
    ['plain with a signed MDN', { sign: 'none', encrypt: 'none' }, 'plain'],
    ['signed', { encrypt: 'none' }, 'signed'],
    ['signed with SHA-1', { sign: 'sha1', encrypt: 'none' }, 'signed'],
    ['encrypted', { sign: 'none' }, 'encrypted'],
    ['encrypted with 3DES', { sign: 'sha512', encrypt: 'des-ede3-cbc' }, 'signed, encrypted'],
    ['compressed, signed and encrypted', { compress: true }, 'signed, encrypted, compressed'],
    ['with the other methods', { encrypt: 'aes128-cbc', compress: true, sign: 'sha384' }, 'signed, encrypted, compressed'],
  ];
  it.each(kinds)('%s', async (_name, settings, how) => {
    const p = pair(settings); const bytes = fresh(); const m = await a.send(p.a, bytes, { fileName: 'Çağrı 1.edi' });
    const [got] = b.inbox(p.b);
    expect(b.bytes(got!).equals(bytes)).toBe(true); expect(got!.file_name).toBe('Çağrı 1.edi'); expect(got!.source).toBe('as2');
    expect(b.log(p.b).find((x) => x.code === 'received')!.detail).toContain(`(${how})`);
    expect([a.message(m.id).status, a.job(m.id).status, a.state(p.a).state, b.state(p.b).state]).toEqual(['delivered', 'done', 'ok', 'ok']);
    expect(a.message(m.id).list).toMatchObject([{ kind: 'transport', status: 'accepted', text: 'MDN: processed' }]);
    // The stored body is only for repetitions.
    expect(a.transfers().filter((t) => t.body_path)).toEqual([]);
  });

  it('without a receipt the message is only sent', async () => {
    const p = pair({ mdn: 'none' }); const m = await a.send(p.a, fresh());
    expect(b.inbox(p.b)).toHaveLength(1); expect([a.message(m.id).status, a.message(m.id).list]).toEqual(['sent', []]);
    expect(overdueReceipts(a.ctx)).toEqual([]);
  });

  it('a VDA call-off becomes a call-off on the other side', async () => {
    const partnerId = saveRow(b.ctx, system, 'partners', undefined, { name: 'Sample Motors', role: 'customer' }).id;
    const p = pair({}, { partnerId }); const m = await a.send(p.a, callOff, { fileName: '4905.vda', type: '4905' });
    expect(a.message(m.id).status).toBe('delivered');
    expect(b.inbox(p.b)).toMatchObject([{ types: '4905', partner_id: partnerId }]);
    expect((await b.admin.get('/api/call-offs')).length).toBeGreaterThan(0);
  });
});

describe('a receipt that comes later', () => {
  it('is signed, matched and stored', async () => {
    const p = pair({ mdn: 'async' }); const m = await a.send(p.a, fresh());
    await until(() => a.message(m.id).status === 'delivered' && b.jobs(p.b)[0]?.status === 'done', () => [a.log(p.a), b.log(p.b)]);
    expect(a.message(m.id).list).toMatchObject([{ kind: 'transport', status: 'accepted' }]);
    expect(a.codes(p.a)).toContain('as2.mdn-received'); expect(a.transfers().at(-1)).toMatchObject({ body_path: null, message_id: m.id });
    expect(a.transfers().at(-1)!.closed_at).toBeTruthy();
  });

  it('is written down once when it is missing, and repeated with the same identity', async () => {
    const p = pair({ mdn: 'async', asyncUrl: `http://127.0.0.1:${(await freePorts(1))[0]}/nobody` }); const m = await a.send(p.a, fresh());
    await until(() => b.jobs(p.b)[0]?.status === 'waiting', () => b.jobs(p.b));
    expect(b.jobs(p.b)[0]!.error!.code).toBe('as2.connection-refused'); expect(a.message(m.id).status).toBe('sent');
    checkLate(a.ctx); expect(a.codes(p.a)).not.toContain('as2.mdn-late');
    clock = 3 * 3_600_000;
    try {
      expect(overdueReceipts(a.ctx).map((x) => x.id)).toContain(m.id);
      checkLate(a.ctx); checkLate(a.ctx); expect(a.codes(p.a).filter((x) => x === 'as2.mdn-late')).toHaveLength(1);
    } finally { clock = 0; }
    // The user sends it again: the partner recognises it and answers once more, now to the right address.
    const [before] = a.transfers().filter((t) => t.message_id === m.id); const l = await line(ports[0]!);
    b.ctx.db.run("UPDATE jobs SET data = replace(data, ?, ?) WHERE kind = 'receipt' AND connection_id = ?", new URL(JSON.parse(b.ctx.db.get<{ data: string }>("SELECT data FROM jobs WHERE kind = 'receipt' AND connection_id = ?", p.b)!.data).mdn.url).host, `127.0.0.1:${l.port}`, p.b);
    await b.again(); await until(() => a.message(m.id).status === 'delivered', () => [a.log(p.a), b.jobs(p.b)]);
    expect(a.transfers().filter((t) => t.message_id === m.id)).toMatchObject([{ key: before!.key }]);
    await l.close();
  });
});

describe('what is wrong with a message is said in the receipt', () => {
  const refused = async (p: { a: number; b: number }, code: string): Promise<string> => {
    const m = await a.send(p.a, fresh());
    expect(b.inbox(p.b)).toEqual([]); expect(b.log(p.b).filter((x) => x.level === 'error').map((x) => x.code)).toEqual([code]);
    expect(b.state(p.b).state).toBe('error');
    expect([a.message(m.id).status, a.job(m.id).status, a.job(m.id).attempts, a.job(m.id).error!.code]).toEqual(['rejected', 'failed', 1, 'as2.mdn-negative']);
    expect(a.message(m.id).list).toMatchObject([{ kind: 'transport', status: 'rejected' }]);
    return a.message(m.id).list[0]!.text!;
  };
  it('an unknown signer', async () => {
    const stranger = await a.own(idOther); expect(await refused(pair({ ownCertificateId: stranger }), 'as2.signer-untrusted')).toContain('authentication-failed');
  });
  it('an unsigned or unencrypted message', async () => {
    await refused(pair({ sign: 'none', encrypt: 'none' }, { requireSigned: true }), 'as2.signature-required');
    await refused(pair({ encrypt: 'none' }, { requireEncrypted: true }), 'as2.encryption-required');
  });
  it('a certificate nobody has the key for', async () => { expect(await refused(pair({ partnerCertificateIds: [c.atA, await a.partner(idOther.cert)] }), 'as2.decryption-failed')).toContain('decryption-failed'); });
  it('a signer whose only certificate has expired', async () => {
    const own = await a.own(expired); const old = await b.partner(expired.cert);
    await refused(pair({ ownCertificateId: own }, { partnerCertificateIds: [old] }), 'partner-certificate-expired');
    // While the new certificate is known too, the old one only gives a warning.
    const p = pair({ ownCertificateId: own }, { partnerCertificateIds: [old, c.atB] }); const m = await a.send(p.a, fresh());
    expect(a.message(m.id).status).toBe('delivered'); expect(b.log(p.b)).toContainEqual(expect.objectContaining({ level: 'warning', code: 'partner-certificate-expired' }));
    expect(a.codes(p.a)).toContain('as2.own-certificate-expired');
  });
});

describe('certificates on our side', () => {
  it('an expired or missing certificate of the partner stops the message before it leaves', async () => {
    const old = await a.partner(expired.cert);
    for (const [ids, code] of [[[old], 'partner-certificate-expired'], [[], 'no-partner-certificate']] as const) {
      const p = pair({ partnerCertificateIds: ids }); const m = await a.send(p.a, fresh());
      expect([a.job(m.id).status, a.job(m.id).error!.code, a.message(m.id).status]).toEqual(['failed', code, 'failed']); expect(b.inbox(p.b)).toEqual([]);
    }
  });
  it('encrypts with the certificate that is valid longest, the partner may still use the old one of ours', async () => {
    const renewed = await newIdentity('b new', { validFrom: new Date(Date.now() - 3_600_000), validTo: new Date(Date.now() + 900 * 86_400_000) });
    const own = await b.own(renewed); const cert = await a.partner(renewed.cert);
    const p = pair({ partnerCertificateIds: [c.atA, cert] }, { ownCertificateId: own }); await a.send(p.a, fresh());
    expect(b.inbox(p.b)).toHaveLength(1); expect(b.codes(p.b)).not.toContain('as2.old-certificate');
    // The partner has not changed yet: it encrypts for the old one, which is still here.
    const q = pair({ partnerCertificateIds: [c.atA] }, { ownCertificateId: own }); const m = await a.send(q.a, fresh());
    expect(b.inbox(q.b)).toHaveLength(1); expect(b.codes(q.b)).toContain('as2.old-certificate');
    // Its answer carries the new signature, which `a` does not know there. The receipt proves nothing then.
    expect([a.message(m.id).status, a.job(m.id).error!.code]).toEqual(['failed', 'as2.mdn-signer-untrusted']);
    a.change(q.a, { partnerCertificateIds: [c.atA, cert] }); expect(a.transfers().at(-1)!.body_path).toBeTruthy();
  });
  it('a missing own certificate is said before sending', async () => {
    const p = pair({ ownCertificateId: undefined }); const m = await a.send(p.a, fresh());
    expect([a.job(m.id).status, a.job(m.id).error!.code]).toEqual(['failed', 'no-certificate']);
  });
});

describe('the connection test', () => {
  const steps = async (id: number): Promise<string[]> => (await a.admin.send('POST', `/api/connections/${id}/test`, {})).map((s: any) => `${s.step} ${s.state} ${s.code}`);
  it('goes through every step without sending a file', async () => {
    const p = pair();
    expect(await steps(p.a)).toEqual(['config ok settings-ok', 'dns ok oftp.dns-resolved', 'tcp ok reachable', 'tls ok not-set', 'answer ok as2.answered']);
    expect(b.inbox(p.b)).toEqual([]); expect(b.log(p.b)).toEqual([]);
  });
  it('names what is missing', async () => {
    expect(await steps(pair({ ownCertificateId: undefined, partnerCertificateIds: [] }).a)).toEqual(expect.arrayContaining(['config error no-certificate', 'config error no-partner-certificate']));
    expect((await steps(pair({ url: `http://127.0.0.1:${(await freePorts(1))[0]}/` }).a)).at(-1)).toBe('tcp error net.refused');
    expect(await steps(pair({ url: undefined }).a)).toEqual(['config ok settings-ok', 'dns ok net.no-address']);
  });
});

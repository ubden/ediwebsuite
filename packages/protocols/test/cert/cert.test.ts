import { createPublicKey, generateKeyPairSync, X509Certificate, type KeyObject } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import * as tls from 'node:tls';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CertError, certificateId, checkCertificate, createCsr, createSelfSigned, generateIdentity, generateRsaKey, generateTrustable, keyMatchesCertificate,
  parseCertificates, parsePfx, parsePrivateKey, readCertificate, toPem, type CheckOptions, type SelfSignedOptions,
} from '../../src/cert/index.ts';
import { sign, type Identity } from '../../src/cms/index.ts';
import { hasLegacyProvider, hasOpenssl, Sandbox } from '../cms/support.ts';

const codeOf = (fn: () => unknown): string => {
  try { fn(); } catch (e) { return e instanceof CertError ? e.code : `not a CertError: ${e}`; }
  return 'no error';
};
const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.compare(a, b) === 0;

let own: Identity;
let other: Identity;
beforeAll(async () => {
  [own, other] = await Promise.all([
    generateIdentity({ subject: { cn: 'edi.example.com', o: 'Çelik Döküm A.Ş.', c: 'tr' }, keyBits: 2048, validDays: 400 }),
    generateIdentity({ subject: { cn: 'Other' }, keyBits: 2048 }),
  ]);
});

describe('generating', () => {
  it('writes a certificate for signing, encryption and both sides of TLS', () => {
    const s = readCertificate(own.cert);
    expect(s).toMatchObject({
      subject: 'C=TR, O=Çelik Döküm A.Ş., CN=edi.example.com', name: 'edi.example.com', keyType: 'rsa', keyBits: 2048,
      eku: ['serverAuth', 'clientAuth'], keyUsage: ['digitalSignature', 'keyEncipherment'], altNames: 'DNS:edi.example.com',
      ca: false, selfSigned: true, signatureDigest: 'sha256',
    });
    expect(s.issuer).toBe(s.subject);
    expect(s.serial).toMatch(/^[0-9A-F]{32}$/);
    expect(s.sha1).toMatch(/^([0-9A-F]{2}:){19}[0-9A-F]{2}$/);
    expect(s.sha256.replaceAll(':', '').toLowerCase()).toBe(certificateId(own.cert));
    expect(Math.round((s.validTo.getTime() - Date.now()) / 86_400_000)).toBe(400);
    expect(s.validFrom.getTime()).toBeLessThan(Date.now());
    expect(checkCertificate(own.cert)).toEqual([]);
  });

  it.each([3072, 4096] as const)('makes keys of %i bits', async (bits) => {
    expect((await generateRsaKey(bits)).asymmetricKeyDetails?.modulusLength).toBe(bits);
  });

  it('uses GeneralizedTime from 2050 on', () => {
    const cert = createSelfSigned(own.key, { subject: { cn: 'Long' }, validTo: new Date('2051-06-01T12:00:00Z') });
    expect(readCertificate(cert).validTo.toISOString()).toBe('2051-06-01T12:00:00.000Z');
  });

  it('writes alternative names', () => {
    const cert = createSelfSigned(own.key, { subject: { cn: 'x' }, dnsNames: ['a.example.com', 'localhost'], ipAddresses: ['192.0.2.7', '2001:db8::1', '::'] });
    expect(readCertificate(cert).altNames)
      .toBe('DNS:a.example.com, DNS:localhost, IP Address:192.0.2.7, IP Address:2001:DB8:0:0:0:0:0:1, IP Address:0:0:0:0:0:0:0:0');
  });

  it('refuses wrong input', () => {
    const make = (o: SelfSignedOptions) => codeOf(() => createSelfSigned(own.key, o));
    expect(make({ subject: { cn: ' ' } })).toBe('subject-invalid');
    expect(make({ subject: { cn: 'x'.repeat(65) } })).toBe('subject-invalid');
    expect(make({ subject: { cn: 'x', c: 'TUR' } })).toBe('subject-invalid');
    expect(make({ subject: { cn: 'x' }, dnsNames: ['a b'] })).toBe('host-name-invalid');
    expect(make({ subject: { cn: 'x' }, ipAddresses: ['1.2.3'] })).toBe('ip-address-invalid');
    expect(make({ subject: { cn: 'x' }, validTo: new Date(0) })).toBe('validity-invalid');
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
    expect(codeOf(() => createSelfSigned(ec, { subject: { cn: 'x' } }))).toBe('key-unsupported');
  });

  it('works for mutual TLS as its own trust anchor', async () => {
    const pem = (i: Identity) => ({ cert: toPem(i.cert), key: i.key.export({ format: 'pem', type: 'pkcs8' }) });
    const server = tls.createServer({ ...pem(own), ca: toPem(other.cert), requestCert: true, rejectUnauthorized: true }, (s) => s.end('ok'));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const client = tls.connect({ port: (server.address() as AddressInfo).port, host: '127.0.0.1', servername: 'edi.example.com', ...pem(other), ca: toPem(own.cert) });
    client.setEncoding('utf8');
    expect((await once(client, 'data'))[0]).toBe('ok');
    expect(client.authorized).toBe(true);
    client.destroy();
    server.close();
  });
});

describe('reading files', () => {
  it('reads PEM, DER, bare base64 and P7B', () => {
    const p7b = sign(new Uint8Array(0), own, { digest: 'sha256', encapsulate: false, chain: [other.cert] });
    const b64 = Buffer.from(own.cert).toString('base64');
    for (const input of [toPem(own.cert), Buffer.from(toPem(own.cert).replaceAll('\n', '\r\n')), own.cert, Buffer.concat([own.cert, Buffer.from('\r\n')]), b64, `${b64}\n`]) {
      expect(parseCertificates(input).map((c) => same(c, own.cert))).toEqual([true]);
    }
    for (const input of [p7b, toPem(p7b, 'PKCS7'), Buffer.from(p7b).toString('base64')]) expect(parseCertificates(input)).toHaveLength(2);
    expect(parseCertificates(`Bag Attributes\n${toPem(own.cert)}${toPem(other.cert)}${toPem(own.cert)}`)).toHaveLength(2);
  });

  it('recognises other files', () => {
    const pkcs8 = own.key.export({ format: 'pem', type: 'pkcs8' }) as string;
    expect(codeOf(() => parseCertificates(pkcs8))).toBe('file-is-private-key');
    expect(codeOf(() => parseCertificates(own.key.export({ format: 'der', type: 'pkcs8' })))).toBe('file-is-private-key');
    expect(codeOf(() => parseCertificates(toPem(createCsr(own.key, { subject: { cn: 'x' } }), 'CERTIFICATE REQUEST')))).toBe('file-is-csr');
    expect(codeOf(() => parseCertificates('hello'))).toBe('certificate-unreadable');
    expect(codeOf(() => parseCertificates(new Uint8Array(0)))).toBe('certificate-unreadable');
    expect(codeOf(() => parseCertificates(own.cert.slice(0, 200)))).toBe('certificate-unreadable');
    expect(codeOf(() => parseCertificates(toPem(own.cert.slice(0, 200))))).toBe('certificate-unreadable');
  });

  it('reads private keys', () => {
    const fits = (key: KeyObject): boolean => keyMatchesCertificate(key, own.cert);
    expect(fits(parsePrivateKey(own.key.export({ format: 'pem', type: 'pkcs1' }) as string))).toBe(true);
    expect(fits(parsePrivateKey(own.key.export({ format: 'der', type: 'pkcs8' })))).toBe(true);
    const locked = own.key.export({ format: 'pem', type: 'pkcs8', cipher: 'aes-256-cbc', passphrase: 'geheim' }) as string;
    expect(fits(parsePrivateKey(locked, 'geheim'))).toBe(true);
    expect(codeOf(() => parsePrivateKey(locked))).toBe('key-password-required');
    expect(codeOf(() => parsePrivateKey(locked, 'falsch'))).toBe('key-password-wrong');
    expect(codeOf(() => parsePrivateKey('hello'))).toBe('key-unreadable');
    expect(codeOf(() => parsePrivateKey(toPem(own.cert)))).toBe('key-unreadable');
  });

  it('matches keys and certificates', () => {
    expect(keyMatchesCertificate(own.key, own.cert)).toBe(true);
    expect(keyMatchesCertificate(other.key, own.cert)).toBe(false);
    expect(keyMatchesCertificate(createPublicKey(own.key), own.cert)).toBe(false);
  });
});

describe('checks', () => {
  const codes = (cert: Uint8Array, options?: CheckOptions): string[] => checkCertificate(cert, options).map((i) => i.code);
  const at = (days: number): Date => new Date(Date.now() + days * 86_400_000);

  it('looks at the validity', () => {
    expect(codes(own.cert, { now: at(401) })).toEqual(['expired']);
    expect(codes(own.cert, { now: at(-1) })).toEqual(['not-yet-valid']);
    expect(checkCertificate(own.cert, { now: at(389.5) })).toMatchObject([{ code: 'expires-soon', daysLeft: 10, severity: 'warning' }]);
    expect(codes(own.cert, { now: at(389.5), warnDays: 7 })).toEqual([]);
  });

  it('looks at key length and purposes', () => {
    expect(codes(own.cert, { minKeyBits: 3072 })).toEqual(['key-too-short']);
    const s = readCertificate(own.cert);
    expect(checkCertificate({ ...s, eku: ['serverAuth'] }).map((i) => i.code)).toEqual(['eku-missing-client-auth']);
    expect(checkCertificate({ ...s, eku: ['clientAuth'] }).map((i) => i.code)).toEqual(['eku-missing-server-auth']);
    expect(checkCertificate({ ...s, eku: ['any'] })).toEqual([]);
    expect(checkCertificate({ ...s, keyUsage: ['keyCertSign'] }).map((i) => i.code)).toEqual(['key-usage-missing-signature', 'key-usage-missing-encipherment']);
    expect(checkCertificate({ ...s, selfSigned: false, signatureDigest: 'sha1' }).map((i) => i.code)).toEqual(['weak-signature']);
    const { eku: _, keyUsage: __, ...open } = s;
    expect(checkCertificate(open)).toEqual([]);
  });
});

describe.skipIf(!hasOpenssl)('against OpenSSL', () => {
  let box: Sandbox;
  beforeAll(() => {
    box = new Sandbox();
    box.write('own.pem', toPem(own.cert));
    box.write('own.key', own.key.export({ format: 'pem', type: 'pkcs8' }) as string);
    box.openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-subj', '/CN=Test CA', '-days', '30');
    box.openssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'leaf.key', '-out', 'leaf.csr', '-subj', '/CN=leaf');
    box.openssl('x509', '-req', '-in', 'leaf.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'leaf.pem', '-days', '30');
  });
  afterAll(() => box?.remove());

  it('accepts our certificate as strictly correct', () => {
    expect(box.openssl('verify', '-x509_strict', '-check_ss_sig', '-CAfile', 'own.pem', 'own.pem').toString()).toContain('OK');
    expect(box.openssl('x509', '-in', 'own.pem', '-noout', '-text').toString()).toContain('Digital Signature, Key Encipherment');
  });

  it('accepts our certificate request', () => {
    box.write('own.csr', toPem(createCsr(own.key, { subject: { cn: 'edi.example.com', o: 'Çelik', c: 'TR' } }), 'CERTIFICATE REQUEST'));
    const text = box.openssl('req', '-in', 'own.csr', '-verify', '-noout', '-text', '-nameopt', 'utf8').toString();
    expect(text).toContain('DNS:edi.example.com');
    expect(text).toContain('TLS Web Client Authentication');
    expect(text).toContain('Çelik');
    box.openssl('x509', '-req', '-in', 'own.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-copy_extensions', 'copyall', '-out', 'issued.pem');
    const [issued] = parseCertificates(box.read('issued.pem'));
    expect(keyMatchesCertificate(own.key, issued!)).toBe(true);
    expect(readCertificate(issued!)).toMatchObject({ issuer: 'CN=Test CA', selfSigned: false, eku: ['serverAuth', 'clientAuth'] });
  });

  it('reads P7B files', () => {
    for (const form of ['DER', 'PEM']) {
      box.openssl('crl2pkcs7', '-nocrl', '-certfile', 'leaf.pem', '-certfile', 'ca.pem', '-outform', form, '-out', 'all.p7b');
      expect(parseCertificates(box.read('all.p7b')).map((c) => readCertificate(c).name).sort()).toEqual(['Test CA', 'leaf']);
    }
  });

  describe('PKCS#12', () => {
    const make = (password: string, ...more: string[]): Buffer => {
      box.openssl('pkcs12', '-export', '-in', 'leaf.pem', '-inkey', 'leaf.key', '-certfile', 'ca.pem', '-name', 'Key 1',
        '-passout', `pass:${password}`, '-out', 'out.p12', ...more);
      return box.read('out.p12');
    };
    const check = (file: Uint8Array, password: string): void => {
      const { identities, certificates } = parsePfx(file, password);
      expect(certificates).toHaveLength(2);
      expect(identities).toHaveLength(1);
      expect(readCertificate(identities[0]!.cert).name).toBe('leaf');
      expect(identities[0]!.chain.map((c) => readCertificate(c).name)).toEqual(['Test CA']);
      expect(keyMatchesCertificate(identities[0]!.key, identities[0]!.cert)).toBe(true);
    };

    it.each([
      ['today\'s default (PBES2, AES-256)', []],
      ['AES-128 and SHA-512 MAC', ['-keypbe', 'AES-128-CBC', '-certpbe', 'AES-128-CBC', '-macalg', 'sha512']],
      ['3DES under PBES2', ['-keypbe', 'des-ede3-cbc', '-certpbe', 'des-ede3-cbc']],
      ['legacy 3DES', ['-keypbe', 'PBE-SHA1-3DES', '-certpbe', 'PBE-SHA1-3DES', '-macalg', 'sha1']],
      ['certificates in the clear', ['-certpbe', 'NONE']],
      ['nothing encrypted', ['-certpbe', 'NONE', '-keypbe', 'NONE']],
      ['no MAC', ['-nomac']],
      ['PBMAC1', ['-pbmac1_pbkdf2']],
    ])('reads %s', (_, flags) => check(make('gizli-1', ...flags), 'gizli-1'));

    it('reads the friendly name and an empty password', () => {
      const file = make('');
      check(file, '');
      expect(parsePfx(file).identities[0]!.friendlyName).toBe('Key 1');
    });

    it.skipIf(!hasLegacyProvider)('reads -legacy files with 3DES and names RC2-40 as the reason otherwise', () => {
      check(make('x', '-legacy', '-descert'), 'x');
      const rc2 = make('x', '-legacy');
      expect(codeOf(() => parsePfx(rc2, 'x'))).toBe('pfx-unsupported-encryption');
      expect(() => parsePfx(rc2, 'x')).toThrow(/RC2-40/);
      expect(codeOf(() => parsePfx(rc2, 'y'))).toBe('pfx-password-wrong');
    });

    it('reports a wrong password, a damaged file and a wrong file', () => {
      const file = make('right');
      expect(codeOf(() => parsePfx(file, 'wrong'))).toBe('pfx-password-wrong');
      expect(codeOf(() => parsePfx(file))).toBe('pfx-password-wrong');
      expect(codeOf(() => parsePfx(make('right', '-nomac'), 'wrong'))).toBe('pfx-password-wrong');
      expect(codeOf(() => parsePfx(file.subarray(0, 500), 'right'))).toBe('pfx-unreadable');
      expect(codeOf(() => parsePfx(own.cert, 'right'))).toBe('pfx-unreadable');
      expect(codeOf(() => parseCertificates(file))).toBe('file-is-pfx');
    });

    it('returns certificates of a file without key, and reports a key without certificate', () => {
      box.openssl('pkcs12', '-export', '-nokeys', '-in', 'ca.pem', '-passout', 'pass:x', '-out', 'certs.p12');
      expect(parsePfx(box.read('certs.p12'), 'x')).toMatchObject({ identities: [], certificates: [expect.anything()] });
      box.openssl('pkcs12', '-export', '-nocerts', '-inkey', 'leaf.key', '-passout', 'pass:x', '-out', 'key.p12');
      expect(codeOf(() => parsePfx(box.read('key.p12'), 'x'))).toBe('pfx-no-certificate');
    });
  });

  it('makes a certificate that a phone can trust through its issuer, and that OpenSSL accepts in strict mode', async () => {
    const { identity, root } = await generateTrustable({ issuer: { cn: 'WebEDI office 2026-01-02' }, subject: { cn: 'office' }, dnsNames: ['office', 'edi.firma.local'], ipAddresses: ['192.168.1.20'], validDays: 800, keyBits: 2048 });
    expect(keyMatchesCertificate(identity.key, identity.cert)).toBe(true); expect(keyMatchesCertificate(identity.key, root)).toBe(false);
    box.write('root.pem', toPem(root)); box.write('office.pem', toPem(identity.cert));
    expect(box.openssl('verify', '-x509_strict', '-purpose', 'sslserver', '-verify_hostname', 'edi.firma.local', '-CAfile', 'root.pem', 'office.pem').toString()).toContain('office.pem: OK');
    expect(box.openssl('verify', '-x509_strict', '-purpose', 'sslserver', '-verify_ip', '192.168.1.20', '-CAfile', 'root.pem', 'office.pem').toString()).toContain('OK');
    const text = box.openssl('x509', '-in', 'root.pem', '-noout', '-text').toString(); expect(text).toMatch(/CA:TRUE, pathlen:0/); expect(text).toMatch(/Key Usage: critical\s+Certificate Sign\s*\n/);
    // The issuer cannot be used as a server itself, and the certificate cannot sign others.
    expect([new X509Certificate(root).ca, new X509Certificate(identity.cert).ca]).toEqual([true, false]); expect(new X509Certificate(identity.cert).checkIssued(new X509Certificate(root))).toBe(true);
  });

  it('agrees with Node on the summary', () => {
    const [leaf] = parseCertificates(box.read('leaf.pem'));
    const node = new X509Certificate(leaf!);
    expect(readCertificate(leaf!)).toMatchObject({ serial: node.serialNumber.toUpperCase(), sha1: node.fingerprint, sha256: node.fingerprint256 });
  });
});

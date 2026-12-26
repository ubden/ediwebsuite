import { createPrivateKey, randomBytes, X509Certificate } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compress, decompress, decrypt, encrypt, sign, verify, type ContentCipher, type DigestName, type Identity } from '../../src/cms/index.ts';
import { hasOpenssl, hasOpensslZlib, Sandbox } from './support.ts';

const DIGESTS: DigestName[] = ['sha1', 'sha256', 'sha384', 'sha512'];
const CIPHERS: [ContentCipher, string][] = [
  ['3des-cbc', '-des3'], ['aes128-cbc', '-aes-128-cbc'], ['aes192-cbc', '-aes-192-cbc'], ['aes256-cbc', '-aes-256-cbc'],
];
/** Binary, with line ends of both kinds, larger than one piece of OpenSSL's streaming output. */
const content = Buffer.concat([Buffer.from("UNB+UNOC:3'\r\nUNH+1'\n"), randomBytes(70_000)]);

describe.skipIf(!hasOpenssl)('against OpenSSL', () => {
  let box: Sandbox;
  let rsa: Identity;
  let ca: Uint8Array;
  let leaf: Identity;
  let ec: Identity;
  const load = (name: string): Identity => ({
    cert: new X509Certificate(box.read(`${name}.pem`)).raw, key: createPrivateKey(box.read(`${name}.key`)),
  });

  beforeAll(() => {
    box = new Sandbox();
    box.write('content', content);
    box.openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'rsa.key', '-out', 'rsa.pem', '-subj', '/C=DE/O=Test/CN=rsa', '-days', '30');
    box.openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-subj', '/CN=ca', '-days', '30');
    box.openssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'leaf.key', '-out', 'leaf.csr', '-subj', '/CN=leaf');
    box.openssl('x509', '-req', '-in', 'leaf.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'leaf.pem', '-days', '30');
    box.openssl('req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-keyout', 'ec.key', '-out', 'ec.pem', '-subj', '/CN=ec', '-days', '30');
    [rsa, leaf, ec] = [load('rsa'), load('leaf'), load('ec')];
    ca = new X509Certificate(box.read('ca.pem')).raw;
  });
  afterAll(() => box?.remove());

  const opensslSign = (...more: string[]): Buffer => {
    box.openssl('cms', '-sign', '-binary', '-in', 'content', '-outform', 'DER', '-out', 'signed.der', ...more);
    return box.read('signed.der');
  };

  describe('we read what OpenSSL signs', () => {
    it.each(DIGESTS)('%s, detached and encapsulated', (digest) => {
      const who = ['-signer', 'rsa.pem', '-inkey', 'rsa.key', '-md', digest];
      expect(verify(opensslSign(...who), { trusted: [rsa.cert], content })).toMatchObject({ ok: true, digest });
      const result = verify(opensslSign(...who, '-nodetach'), { trusted: [rsa.cert] });
      expect(result).toMatchObject({ ok: true, digest });
      expect(Buffer.compare(result.content!, content)).toBe(0);
    });

    it.each([
      ['indefinite length, content in pieces', ['-nodetach', '-stream', '-indef']],
      ['subject key identifier', ['-nodetach', '-keyid']],
      ['no signed attributes', ['-nodetach', '-noattr']],
      ['no certificate in the message', ['-nodetach', '-nocerts']],
      ['RSA-PSS', ['-nodetach', '-keyopt', 'rsa_padding_mode:pss']],
    ])('%s', (_, flags) => {
      const result = verify(opensslSign('-signer', 'rsa.pem', '-inkey', 'rsa.key', '-md', 'sha256', ...flags), { trusted: [rsa.cert] });
      expect(result).toMatchObject({ ok: true, digest: 'sha256' });
      expect(Buffer.compare(result.content!, content)).toBe(0);
      expect(result.signer).toEqual(rsa.cert);
    });

    it('ECDSA', () => {
      expect(verify(opensslSign('-signer', 'ec.pem', '-inkey', 'ec.key', '-md', 'sha256'), { trusted: [ec.cert], content })).toMatchObject({ ok: true });
    });

    it('trusts an issuer, but not a certificate that is no CA', () => {
      const signed = opensslSign('-signer', 'leaf.pem', '-inkey', 'leaf.key');
      expect(verify(signed, { trusted: [ca], content })).toMatchObject({ ok: true, signer: leaf.cert });
      expect(verify(signed, { trusted: [rsa.cert], content })).toMatchObject({ ok: false, error: 'signer-untrusted', signer: leaf.cert });
    });

    it('reports a signer whose certificate is unknown', () => {
      const signed = opensslSign('-signer', 'leaf.pem', '-inkey', 'leaf.key', '-nocerts');
      expect(verify(signed, { trusted: [rsa.cert], content })).toMatchObject({ ok: false, error: 'signer-missing' });
    });

    it('accepts one good signature among several', () => {
      const signed = opensslSign('-signer', 'rsa.pem', '-inkey', 'rsa.key', '-signer', 'leaf.pem', '-inkey', 'leaf.key');
      expect(verify(signed, { trusted: [leaf.cert], content })).toMatchObject({ ok: true, signer: leaf.cert });
      expect(verify(signed, { trusted: [rsa.cert], content })).toMatchObject({ ok: true, signer: rsa.cert });
    });

    it('rejects a changed content', () => {
      const signed = opensslSign('-signer', 'rsa.pem', '-inkey', 'rsa.key', '-nodetach', '-stream');
      signed[signed.length >> 1]! ^= 1;
      expect(verify(signed, { trusted: [rsa.cert] })).toMatchObject({ ok: false, error: 'digest-mismatch' });
    });

    it('says so when the digest is not supported', () => {
      const signed = opensslSign('-signer', 'rsa.pem', '-inkey', 'rsa.key', '-md', 'sha224');
      expect(verify(signed, { trusted: [rsa.cert], content })).toMatchObject({ ok: false, error: 'unsupported-algorithm' });
    });
  });

  describe('OpenSSL reads what we sign', () => {
    const opensslVerify = (...more: string[]): Buffer => {
      box.openssl('cms', '-verify', '-binary', '-inform', 'DER', '-in', 'ours.der', '-out', 'verified', ...more);
      return box.read('verified');
    };

    it.each(DIGESTS)('%s, detached and encapsulated', (digest) => {
      box.write('ours.der', sign(content, rsa, { digest, encapsulate: false }));
      expect(Buffer.compare(opensslVerify('-content', 'content', '-CAfile', 'rsa.pem', '-purpose', 'any'), content)).toBe(0);
      box.write('ours.der', sign(content, rsa, { digest, encapsulate: true }));
      expect(Buffer.compare(opensslVerify('-CAfile', 'rsa.pem', '-purpose', 'any'), content)).toBe(0);
    });

    it('algorithm protection, chain and ECDSA', () => {
      box.write('ours.der', sign(content, leaf, { digest: 'sha256', encapsulate: true, algorithmProtection: true, chain: [ca] }));
      expect(Buffer.compare(opensslVerify('-CAfile', 'ca.pem', '-purpose', 'any'), content)).toBe(0);
      box.write('ours.der', sign(content, ec, { digest: 'sha384', encapsulate: true, algorithmProtection: true }));
      expect(Buffer.compare(opensslVerify('-CAfile', 'ec.pem', '-purpose', 'any'), content)).toBe(0);
    });

    it('rejects a changed content', () => {
      box.write('ours.der', sign(content, rsa, { digest: 'sha256', encapsulate: false }));
      box.write('changed', Buffer.concat([content, Buffer.from('x')]));
      expect(() => opensslVerify('-content', 'changed', '-CAfile', 'rsa.pem', '-purpose', 'any')).toThrow();
    });

    it('writes DER that OpenSSL writes back unchanged', () => {
      const ours = sign(content, rsa, { digest: 'sha256', encapsulate: true, chain: [ca] });
      box.write('ours.der', ours);
      box.openssl('cms', '-cmsout', '-inform', 'DER', '-in', 'ours.der', '-outform', 'DER', '-out', 'again.der');
      expect(Buffer.compare(box.read('again.der'), ours)).toBe(0);
    });
  });

  describe('encryption', () => {
    it.each(['128', '192', '256'])('reads AES-%s-GCM (AuthEnvelopedData)', (bits) => {
      box.openssl('cms', '-encrypt', '-binary', `-aes-${bits}-gcm`, '-in', 'content', '-outform', 'DER', '-out', 'theirs.der', 'rsa.pem');
      const plain = decrypt(box.read('theirs.der'), [rsa]); expect(plain.cipher).toBe(`aes${bits}-gcm`); expect(Buffer.compare(plain.content, content)).toBe(0);
    });

    it.each(CIPHERS)('%s in both directions', (cipher, flag) => {
      box.write('ours.der', encrypt(content, [leaf.cert, rsa.cert], cipher));
      box.openssl('cms', '-decrypt', '-binary', '-inform', 'DER', '-in', 'ours.der', '-recip', 'rsa.pem', '-inkey', 'rsa.key', '-out', 'plain');
      expect(Buffer.compare(box.read('plain'), content)).toBe(0);

      for (const more of [[], ['-stream', '-indef'], ['-keyid']]) {
        const recipient = more[0] === '-keyid' ? 'rsa.pem' : 'leaf.pem';
        box.openssl('cms', '-encrypt', '-binary', flag, '-in', 'content', '-outform', 'DER', '-out', 'theirs.der', ...more, recipient);
        const plain = decrypt(box.read('theirs.der'), [rsa, leaf]);
        expect(plain.cipher).toBe(cipher);
        expect(Buffer.compare(plain.content, content)).toBe(0);
      }
    });

    it('unwraps OAEP keys', () => {
      box.openssl('cms', '-encrypt', '-binary', '-aes-256-cbc', '-in', 'content', '-outform', 'DER', '-out', 'theirs.der',
        '-recip', 'rsa.pem', '-keyopt', 'rsa_padding_mode:oaep', '-keyopt', 'rsa_oaep_md:sha256', '-keyopt', 'rsa_mgf1_md:sha256');
      expect(Buffer.compare(decrypt(box.read('theirs.der'), [rsa]).content, content)).toBe(0);
    });

    it('names a cipher it does not know', () => {
      box.openssl('cms', '-encrypt', '-binary', '-camellia128', '-in', 'content', '-outform', 'DER', '-out', 'theirs.der', 'rsa.pem');
      expect(() => decrypt(box.read('theirs.der'), [rsa])).toThrow(expect.objectContaining({ code: 'unsupported-algorithm' }));
    });

    it('works with a private key only', () => {
      box.write('ours.der', encrypt(content, [rsa.cert], 'aes256-cbc'));
      expect(() => box.openssl('cms', '-decrypt', '-binary', '-inform', 'DER', '-in', 'ours.der', '-recip', 'leaf.pem', '-inkey', 'leaf.key', '-out', 'plain')).toThrow();
    });
  });

  it.skipIf(!hasOpensslZlib)('compression in both directions', () => {
    box.write('ours.der', compress(content));
    box.openssl('cms', '-uncompress', '-binary', '-inform', 'DER', '-in', 'ours.der', '-out', 'plain');
    expect(Buffer.compare(box.read('plain'), content)).toBe(0);
    for (const more of [[], ['-stream']]) {
      box.openssl('cms', '-compress', '-binary', '-in', 'content', '-outform', 'DER', '-out', 'theirs.der', ...more);
      expect(Buffer.compare(decompress(box.read('theirs.der')), content)).toBe(0);
    }
  });
});

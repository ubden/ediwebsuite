import { X509Certificate, createCipheriv, publicEncrypt, constants, randomBytes, sign as rsaSign } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSelfSigned, generateIdentity } from '../../src/cert/index.ts';
import * as asn1 from '../../src/cms/asn1.ts';
import {
  cms, CmsError, compress, decompress, decrypt, embeddedCertificates, encrypt, kindOf, recipientsOf, sign, verify,
  type ContentCipher, type DigestName, type Identity,
} from '../../src/cms/index.ts';

const DIGESTS: DigestName[] = ['sha1', 'sha256', 'sha384', 'sha512'];
const CIPHERS: ContentCipher[] = ['3des-cbc', 'aes128-cbc', 'aes192-cbc', 'aes256-cbc'];
const content = Buffer.from("UNB+UNOC:3+SENDER+RECEIVER+261226:1200+1'\r\nUNZ+0+1'\r\n");

let alice: Identity;
let bob: Identity;
beforeAll(async () => {
  [alice, bob] = await Promise.all([
    generateIdentity({ subject: { cn: 'Alice', o: 'Çelik Döküm A.Ş.', c: 'TR' }, keyBits: 2048 }),
    generateIdentity({ subject: { cn: 'Bob' }, keyBits: 2048 }),
  ]);
});

const codeOf = (fn: () => unknown): string => {
  try { fn(); } catch (e) { return e instanceof CmsError ? e.code : `not a CmsError: ${e}`; }
  return 'no error';
};

describe('signed data', () => {
  it.each(DIGESTS)('signs and verifies with %s, detached and encapsulated', (digest) => {
    for (const encapsulate of [true, false]) {
      const signed = cms.sign(content, alice, { digest, encapsulate });
      const result = cms.verify(signed, { trusted: [alice.cert], ...(!encapsulate && { content }) });
      expect(result).toMatchObject({ ok: true, digest });
      expect(Buffer.from(result.content!)).toEqual(content);
      expect(result.signer).toEqual(alice.cert);
      expect(Math.abs(result.signingTime!.getTime() - Date.now())).toBeLessThan(5000);
    }
  });

  it('reports what is wrong', () => {
    const signed = sign(content, alice, { digest: 'sha256', encapsulate: true });
    const detached = sign(content, alice, { digest: 'sha256', encapsulate: false });
    const changed = Buffer.from(signed);
    changed[changed.indexOf('SENDER')]! ^= 1;
    const badSignature = Buffer.from(signed);
    badSignature[badSignature.length - 1]! ^= 1;

    expect(verify(changed, { trusted: [alice.cert] })).toMatchObject({ ok: false, error: 'digest-mismatch' });
    expect(verify(detached, { trusted: [alice.cert], content: Buffer.from('other') })).toMatchObject({ ok: false, error: 'digest-mismatch' });
    expect(verify(badSignature, { trusted: [alice.cert] })).toMatchObject({ ok: false, error: 'signature-invalid' });
    expect(verify(signed, { trusted: [bob.cert] })).toMatchObject({ ok: false, error: 'signer-untrusted', signer: alice.cert });
    expect(verify(signed, { trusted: [] })).toMatchObject({ ok: false, error: 'signer-untrusted' });
    expect(verify(detached, { trusted: [alice.cert] })).toMatchObject({ ok: false, error: 'malformed' });
    expect(verify(Buffer.from('no cms'), { trusted: [alice.cert] })).toMatchObject({ ok: false, error: 'malformed' });
    expect(verify(signed.subarray(0, 300), { trusted: [alice.cert] })).toMatchObject({ ok: false, error: 'malformed' });
    expect(verify(encrypt(content, [bob.cert], 'aes128-cbc'), { trusted: [alice.cert] })).toMatchObject({ ok: false, error: 'malformed' });
  });

  it('prefers the content of the caller over the one inside the object', () => {
    const signed = sign(content, alice, { digest: 'sha256', encapsulate: true });
    expect(verify(signed, { trusted: [alice.cert], content: Buffer.from('forged') }).ok).toBe(false);
  });

  it('tells a renewed certificate with the same name and serial number from the old one', async () => {
    // Same key fields in the identifier, other key: the embedded certificate must not hide behind the trusted one.
    const mallory = await generateIdentity({ subject: { cn: 'Mallory' }, keyBits: 2048 });
    const fake: Identity = { key: mallory.key, cert: alice.cert };
    const signed = sign(content, fake, { digest: 'sha256', encapsulate: true });
    expect(verify(signed, { trusted: [alice.cert] })).toMatchObject({ ok: false, error: 'signature-invalid' });
  });

  it('refuses the signed attributes of another message as a content', () => {
    const real = sign(content, alice, { digest: 'sha256', encapsulate: false });
    const [, wrapped] = asn1.kids(asn1.parse(real));
    const info = asn1.kids(asn1.kids(asn1.kids(wrapped)[0]).at(-1))[0]!;
    const parts = asn1.kids(info);
    const attributes = Buffer.from(asn1.raw(parts[3]!));
    attributes[0] = 0x31;
    const forged = asn1.encode(asn1.seq(asn1.objectId('1.2.840.113549.1.7.2'), asn1.context(0, asn1.seq(
      asn1.integer(1), asn1.set(asn1.raw(parts[2]!)),
      asn1.seq(asn1.objectId('1.2.840.113549.1.7.1'), asn1.context(0, asn1.octetString(attributes))),
      asn1.set(asn1.seq(...[0, 1, 2, 4, 5].map((i) => asn1.raw(parts[i]!)))),
    ))));
    expect(verify(forged, { trusted: [alice.cert] })).toMatchObject({ ok: false, error: 'malformed' });
  });

  it('adds the RFC 6211 attribute only on request and checks it', () => {
    const oid = Buffer.from(asn1.encode(asn1.objectId('1.2.840.113549.1.9.52')));
    const plain = sign(content, alice, { digest: 'sha256', encapsulate: true });
    const guarded = sign(content, alice, { digest: 'sha256', encapsulate: true, algorithmProtection: true });
    expect(Buffer.from(plain).includes(oid)).toBe(false);
    expect(Buffer.from(guarded).includes(oid)).toBe(true);
    expect(verify(guarded, { trusted: [alice.cert] }).ok).toBe(true);
  });

  it('embeds the chain and lists embedded certificates', () => {
    const signed = sign(content, alice, { digest: 'sha256', encapsulate: false, chain: [bob.cert, alice.cert] });
    expect(embeddedCertificates(signed).map((c) => Buffer.from(c)).sort(Buffer.compare))
      .toEqual([alice.cert, bob.cert].map((c) => Buffer.from(c)).sort(Buffer.compare));
  });
});

describe('enveloped data', () => {
  it.each(CIPHERS)('encrypts and decrypts with %s for several recipients', (cipher) => {
    for (const size of [0, 1, 15, 16, 4096]) {
      const data = randomBytes(size);
      const encrypted = cms.encrypt(data, [alice.cert, bob.cert], cipher);
      for (const identity of [alice, bob]) {
        const plain = cms.decrypt(encrypted, [identity]);
        expect(plain.cipher).toBe(cipher);
        expect(Buffer.from(plain.content)).toEqual(data);
      }
    }
  });

  it('gives the same error for every kind of failure', async () => {
    const encrypted = Buffer.from(encrypt(content, [alice.cert], 'aes256-cbc'));
    const messages = new Set<string>();
    const attempt = (data: Uint8Array, identities: Identity[]): void => {
      try {
        const { content: plain } = decrypt(data, identities);
        // A changed block can keep a valid padding by chance, the content is then garbage.
        expect(Buffer.from(plain)).not.toEqual(content);
      } catch (e) {
        expect(e).toBeInstanceOf(CmsError);
        messages.add(`${(e as CmsError).code}|${(e as CmsError).message}`);
      }
    };
    attempt(encrypted, []);
    attempt(encrypted, [bob]);
    attempt(encrypted, [{ cert: alice.cert, key: bob.key }]);
    const lastBlock = Buffer.from(encrypted);
    lastBlock[lastBlock.length - 1]! ^= 0xff;
    attempt(lastBlock, [alice]);
    const { key } = findEncryptedKey(encrypted);
    const wrappedKey = Buffer.from(encrypted);
    wrappedKey[key + 10]! ^= 0xff;
    attempt(wrappedKey, [alice]);
    expect([...messages]).toHaveLength(1);
    expect([...messages][0]).toMatch(/^decryption-failed\|/);
  });

  it('tries the next identity', () => {
    const encrypted = encrypt(content, [bob.cert], 'aes256-cbc');
    expect(Buffer.from(decrypt(encrypted, [alice, { cert: bob.cert, key: alice.key }, bob]).content)).toEqual(content);
  });

  it('names the recipients for the own log', async () => {
    const { X509Certificate } = await import('node:crypto');
    const encrypted = encrypt(content, [bob.cert], 'aes256-cbc');
    expect(recipientsOf(encrypted)[0]!.serial).toBe(new X509Certificate(bob.cert).serialNumber.toUpperCase());
  });

  it.each([['aes128-gcm', 16, '2.16.840.1.101.3.4.1.6'], ['aes192-gcm', 24, '2.16.840.1.101.3.4.1.26'], ['aes256-gcm', 32, '2.16.840.1.101.3.4.1.46']] as const)('reads %s as RFC 5084 wants it, and as mendelson AS2 writes it', (cipher, size, oid) => {
    const { encode, seq, set, setOf, integer, objectId, nul, octetString, context, contextPrimitive, tlv, raw, kids, parse } = asn1; const key = randomBytes(size); const nonce = randomBytes(12);
    const recipient = (): asn1.Der => { const c = kids(kids(parse(Buffer.from(encrypt(content, [bob.cert], 'aes256-cbc'))))[1]!); const info = kids(kids(c[0]!)[1]!)[0]!; const [version, id] = kids(info);
      return seq(raw(version!), raw(id!), seq(objectId('1.2.840.113549.1.1.1'), nul()), octetString(publicEncrypt({ key: new X509Certificate(bob.cert).publicKey, padding: constants.RSA_PKCS1_PADDING }, key))); };
    const seal = (tagBytes: number, aad?: Uint8Array): { data: Buffer; tag: Buffer } => { const e = createCipheriv(`aes-${size * 8}-gcm` as 'aes-256-gcm', key, nonce, { authTagLength: tagBytes }); if (aad) e.setAAD(aad); const data = Buffer.concat([e.update(content), e.final()]); return { data, tag: e.getAuthTag() }; };
    const algorithm = (length?: number): asn1.Der => seq(objectId(oid), seq(octetString(nonce), ...(length ? [integer(length)] : [])));
    const info = (tag: asn1.Der, data: Uint8Array): asn1.Der => seq(objectId('1.2.840.113549.1.7.1'), tag, contextPrimitive(0, data));
    // The tag is behind the content, the type is that of CBC.
    const bare = seal(16); const theirs = encode(seq(objectId('1.2.840.113549.1.7.3'), context(0, seq(integer(0), set(recipient()), info(algorithm(16), Buffer.concat([bare.data, bare.tag]))))));
    // The standard: a field of its own for the tag, 12 octets unless told otherwise, and attributes that are protected as well.
    const attributes = [encode(seq(objectId('1.2.840.113549.1.9.3'), set(objectId('1.2.840.113549.1.7.1')))), encode(seq(objectId('1.2.840.113549.1.9.5'), set(tlv(0x17, Buffer.from('261226120000Z')))))];
    const short = seal(12, encode(setOf(...attributes))); const standard = encode(seq(objectId('1.2.840.113549.1.9.16.1.23'), context(0, seq(integer(0), set(recipient()), info(algorithm(), short.data), context(1, ...attributes), octetString(short.tag)))));
    for (const message of [theirs, standard]) {
      expect(kindOf(message)).toBe('enveloped'); const plain = decrypt(message, [alice, bob]); expect(plain.cipher).toBe(cipher); expect(Buffer.from(plain.content)).toEqual(content);
      const changed = Buffer.from(message); changed[changed.length - 1]! ^= 1; expect(codeOf(() => decrypt(changed, [bob]))).toBe('decryption-failed'); expect(codeOf(() => decrypt(message, [alice]))).toBe('decryption-failed');
    }
    // A tag of a few octets would be easy to guess.
    const weak = seal(16); expect(codeOf(() => decrypt(encode(seq(objectId('1.2.840.113549.1.7.3'), context(0, seq(integer(0), set(recipient()), info(algorithm(4), Buffer.concat([weak.data, weak.tag.subarray(0, 4)])))))), [bob]))).toBe('malformed');
  });

  it('refuses an empty list of recipients and damaged input', () => {
    expect(codeOf(() => encrypt(content, [], 'aes256-cbc'))).toBe('no-recipient');
    expect(codeOf(() => decrypt(Buffer.from('30800000', 'hex'), [alice]))).toBe('malformed');
    expect(codeOf(() => decrypt(sign(content, alice, { digest: 'sha256', encapsulate: true }), [alice]))).toBe('malformed');
  });
});

/** Offset of the encrypted key: the first OCTET STRING of 256 bytes. */
function findEncryptedKey(der: Buffer): { key: number } {
  return { key: der.indexOf(Buffer.from('04820100', 'hex')) + 4 };
}

describe('compressed data', () => {
  it('compresses and decompresses', () => {
    const data = Buffer.from('LIN+1++4711:IN\r\n'.repeat(5000));
    const packed = cms.compress(data);
    expect(packed.length).toBeLessThan(data.length / 20);
    expect(Buffer.from(cms.decompress(packed))).toEqual(data);
    expect(cms.decompress(cms.compress(new Uint8Array(0)))).toHaveLength(0);
  });

  it('stops a decompression bomb', () => {
    const bomb = compress(Buffer.alloc(20_000_000));
    expect(bomb.length).toBeLessThan(30_000);
    expect(codeOf(() => decompress(bomb, 1_000_000))).toBe('size-limit');
    expect(decompress(bomb, 20_000_000)).toHaveLength(20_000_000);
  });

  it('reports damage', () => {
    const packed = Buffer.from(compress(content));
    packed[packed.length - 12]! ^= 0xff;
    expect(codeOf(() => decompress(packed))).toBe('decompression-failed');
    expect(codeOf(() => decompress(Buffer.from('hello')))).toBe('malformed');
  });
});

describe('reading BER', () => {
  const INDEFINITE = (tag: number, ...parts: Uint8Array[]): Buffer => Buffer.concat([Uint8Array.of(tag, 0x80), ...parts, Uint8Array.of(0, 0)]);

  it('reads indefinite lengths and nested, cut octet strings', () => {
    const pieces = [content.subarray(0, 10), content.subarray(10, 11), content.subarray(11)].map((p) => asn1.encode(asn1.octetString(p)));
    const octets = INDEFINITE(0x24, pieces[0]!, INDEFINITE(0x24, pieces[1]!), pieces[2]!);
    const signed = sign(content, alice, { digest: 'sha256', encapsulate: false });
    const [, wrapped] = asn1.kids(asn1.parse(signed));
    const f = asn1.kids(asn1.kids(wrapped)[0]).map((n) => asn1.raw(n));
    const ber = INDEFINITE(0x30, asn1.encode(asn1.objectId('1.2.840.113549.1.7.2')), INDEFINITE(0xa0, INDEFINITE(0x30,
      f[0]!, f[1]!, INDEFINITE(0x30, asn1.encode(asn1.objectId('1.2.840.113549.1.7.1')), INDEFINITE(0xa0, octets)), f[3]!, f[4]!)));
    expect(kindOf(ber)).toBe('signed');
    const result = verify(ber, { trusted: [alice.cert] });
    expect(result).toMatchObject({ ok: true });
    expect(Buffer.from(result.content!)).toEqual(content);
  });

  /** Takes a message apart and lets the test exchange fields of the SignerInfo, none of which the signature covers as such. */
  function rebuild(change: (fields: Uint8Array[], signature: (data: Uint8Array) => Uint8Array) => Uint8Array[]): Uint8Array {
    const [, wrapped] = asn1.kids(asn1.parse(sign(content, alice, { digest: 'sha256', encapsulate: true })));
    const f = asn1.kids(asn1.kids(wrapped)[0]);
    const info = asn1.kids(asn1.kids(f[4])[0]).map(asn1.raw);
    const signer = asn1.seq(...change(info, (data) => asn1.encode(asn1.octetString(rsaSign('sha256', data, alice.key)))));
    return asn1.encode(asn1.seq(asn1.objectId('1.2.840.113549.1.7.2'), asn1.context(0, asn1.seq(...f.slice(0, 4).map(asn1.raw), asn1.set(signer)))));
  }

  it('reads sha256WithRSAEncryption as signature algorithm, as Java writes it', () => {
    const algorithm = asn1.encode(asn1.seq(asn1.objectId('1.2.840.113549.1.1.11'), asn1.nul()));
    expect(verify(rebuild((f) => [...f.slice(0, 4), algorithm, f[5]!]), { trusted: [alice.cert] })).toMatchObject({ ok: true, digest: 'sha256' });
    const wrong = asn1.encode(asn1.seq(asn1.objectId('1.2.840.113549.1.1.13'), asn1.nul()));
    expect(verify(rebuild((f) => [...f.slice(0, 4), wrong, f[5]!]), { trusted: [alice.cert] })).toMatchObject({ ok: false, error: 'signature-invalid' });
    const unknown = asn1.encode(asn1.seq(asn1.objectId('1.2.3.4'), asn1.nul()));
    expect(verify(rebuild((f) => [...f.slice(0, 4), unknown, f[5]!]), { trusted: [alice.cert] })).toMatchObject({ ok: false, error: 'unsupported-algorithm' });
  });

  it('accepts signed attributes in any order, signed as sent or as sorted', () => {
    for (const signSorted of [true, false]) {
      const cms = rebuild((f, signature) => {
        const sorted = asn1.kids(asn1.parse(f[3]!)).map(asn1.raw);
        const sent = [...sorted].reverse();
        return [f[0]!, f[1]!, f[2]!, asn1.encode(asn1.context(0, ...sent)), f[4]!, signature(asn1.encode(asn1.set(...(signSorted ? sorted : sent))))];
      });
      expect(verify(cms, { trusted: [alice.cert] })).toMatchObject({ ok: true });
    }
  });

  it('refuses a signed attribute that occurs twice', () => {
    const cms = rebuild((f, signature) => {
      const all = asn1.kids(asn1.parse(f[3]!)).map(asn1.raw);
      const twice = [...all, all.at(-1)!];
      return [f[0]!, f[1]!, f[2]!, asn1.encode(asn1.context(0, ...twice)), f[4]!, signature(asn1.encode(asn1.set(...twice)))];
    });
    expect(verify(cms, { trusted: [alice.cert] })).toMatchObject({ ok: false, error: 'malformed' });
  });

  it('finds the signer although the name is written with another string type', () => {
    const cms = rebuild((f) => {
      const id = Buffer.from(f[1]!);
      const at = id.indexOf(Buffer.from('0c05416c696365', 'hex'));
      expect(at).toBeGreaterThan(0);
      id[at] = 0x13;
      return [f[0]!, id, ...f.slice(2)];
    });
    expect(verify(cms, { trusted: [alice.cert] })).toMatchObject({ ok: true });
  });

  it('survives hostile structures quickly', () => {
    // Work that grows with the square of the size would take minutes. The limit leaves room for a busy computer.
    const deep = Buffer.concat([Buffer.from('3080'.repeat(100_000), 'hex')]);
    const wide = asn1.encode(asn1.seq(Buffer.from('0500'.repeat(2_000_000), 'hex')));
    for (const data of [deep, wide, Buffer.from('3084ffffffff', 'hex'), Buffer.from('30', 'hex'), new Uint8Array(0)]) {
      const start = performance.now();
      expect(verify(data, { trusted: [alice.cert] })).toMatchObject({ ok: false, error: 'malformed' });
      expect(codeOf(() => decrypt(data, [alice]))).toBe('malformed');
      expect(codeOf(() => decompress(data))).toBe('malformed');
      expect(performance.now() - start).toBeLessThan(10_000);
    }
  });

  it('never throws anything but CmsError on random damage', () => {
    const samples = [
      sign(content, alice, { digest: 'sha256', encapsulate: true }), encrypt(content, [alice.cert], 'aes128-cbc'), compress(content),
    ];
    for (const sample of samples) {
      for (let i = 0; i < 300; i++) {
        const damaged = Buffer.from(sample);
        damaged[Math.floor((i / 300) * damaged.length)]! ^= 1 + (i % 255);
        const result = verify(damaged, { trusted: [alice.cert] });
        if (result.ok) expect(Buffer.from(result.content!)).toEqual(content);
        for (const read of [() => decrypt(damaged, [alice]), () => decompress(damaged, 1e6)]) {
          expect(codeOf(read)).not.toMatch(/not a CmsError/);
        }
      }
    }
  });
});

describe('kindOf', () => {
  it('tells the types apart', () => {
    expect(kindOf(sign(content, alice, { digest: 'sha256', encapsulate: true }))).toBe('signed');
    expect(kindOf(encrypt(content, [alice.cert], 'aes128-cbc'))).toBe('enveloped');
    expect(kindOf(compress(content))).toBe('compressed');
    expect(kindOf(alice.cert)).toBe('unknown');
    expect(kindOf(content)).toBe('unknown');
  });
});

describe('large files', () => {
  it('handles 50 MB without quadratic behaviour', () => {
    const big = randomBytes(50 * 1024 * 1024);
    const start = performance.now();
    const encrypted = encrypt(sign(big, alice, { digest: 'sha256', encapsulate: true }), [bob.cert], 'aes256-cbc');
    const result = verify(decrypt(encrypted, [bob]).content, { trusted: [alice.cert] });
    expect(result.ok).toBe(true);
    expect(Buffer.compare(result.content!, big)).toBe(0);
    // About half a second here. The limit only has to catch a wrong order of growth on slow machines.
    expect(performance.now() - start).toBeLessThan(15_000);
  });
});

describe('certificates that expire', () => {
  it('leaves the validity to the caller', () => {
    const cert = createSelfSigned(alice.key, { subject: { cn: 'Old' }, validFrom: new Date('2020-01-01'), validTo: new Date('2021-01-01') });
    const signed = sign(content, { key: alice.key, cert }, { digest: 'sha256', encapsulate: true });
    expect(verify(signed, { trusted: [cert] }).ok).toBe(true);
  });
});

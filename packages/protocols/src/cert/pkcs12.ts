/** Import of PKCS#12 containers (RFC 7292, RFC 9579), the PFX and P12 files of Windows, Java and OpenSSL. */
import { createDecipheriv, createHmac, createPrivateKey, hash, pbkdf2Sync, timingSafeEqual, X509Certificate, type KeyObject } from 'node:crypto';
import { bytes, int, isContext, isSequence, isTag, kids, octets, oid, parse, type Node } from '../cms/asn1.ts';
import type { Identity } from '../cms/types.ts';
import { CertError } from './errors.ts';

export interface PfxIdentity extends Identity {
  /** Issuers of the certificate found in the file, nearest first. */
  chain: Uint8Array[];
  friendlyName?: string;
}

export interface PfxContent {
  /** Private keys with their certificates. Empty for a file that only holds certificates. */
  identities: PfxIdentity[];
  /** All certificates of the file. */
  certificates: Uint8Array[];
}

const HASHES: Record<string, { name: string; size: number; block: number }> = {
  '1.3.14.3.2.26': { name: 'sha1', size: 20, block: 64 },
  '2.16.840.1.101.3.4.2.4': { name: 'sha224', size: 28, block: 64 },
  '2.16.840.1.101.3.4.2.1': { name: 'sha256', size: 32, block: 64 },
  '2.16.840.1.101.3.4.2.2': { name: 'sha384', size: 48, block: 128 },
  '2.16.840.1.101.3.4.2.3': { name: 'sha512', size: 64, block: 128 },
};
const HMACS: Record<string, string> = {
  '1.2.840.113549.2.7': 'sha1', '1.2.840.113549.2.8': 'sha224', '1.2.840.113549.2.9': 'sha256', '1.2.840.113549.2.10': 'sha384', '1.2.840.113549.2.11': 'sha512',
};
const CIPHERS: Record<string, { node: string; key: number; iv: number }> = {
  '1.2.840.113549.3.7': { node: 'des-ede3-cbc', key: 24, iv: 8 },
  '2.16.840.1.101.3.4.1.2': { node: 'aes-128-cbc', key: 16, iv: 16 },
  '2.16.840.1.101.3.4.1.22': { node: 'aes-192-cbc', key: 24, iv: 16 },
  '2.16.840.1.101.3.4.1.42': { node: 'aes-256-cbc', key: 32, iv: 16 },
};
const PBES2 = '1.2.840.113549.1.5.13';
const PBKDF2 = '1.2.840.113549.1.5.12';
const PBMAC1 = '1.2.840.113549.1.5.14';
const PBE = '1.2.840.113549.1.12.1.';
const BAG = '1.2.840.113549.1.12.10.1.';

/** Far above everything real programs write. The file decides on the number, so it needs a limit. */
const MAX_ITERATIONS = { pbkdf2: 10_000_000, pkcs12: 1_000_000 };

const unsupported = (what: string): CertError => new CertError('pfx-unsupported-encryption', what);
const wrongPassword = (): CertError => new CertError('pfx-password-wrong', 'The password is wrong or the file is damaged');

export function parsePfx(input: Uint8Array, password = ''): PfxContent {
  try {
    return read(input, password);
  } catch (e) {
    if (e instanceof CertError) throw e;
    throw new CertError('pfx-unreadable', `The file is not a readable PKCS#12 container: ${(e as Error).message}`);
  }
}

function read(input: Uint8Array, password: string): PfxContent {
  const [version, authSafe, macData] = kids(parse(input, 'PKCS#12 container'));
  if (int(version) !== 3) throw new Error('unknown version');
  const [type, content] = kids(authSafe);
  if (oid(type) !== '1.2.840.113549.1.7.1') throw unsupported('Containers protected with a public key are not supported');
  const safe = octets(kids(content)[0]);
  // "No password" is written in two ways: as an empty text and as nothing at all.
  const secrets = password === '' ? [bmp(''), new Uint8Array(0)] : [bmp(password)];
  const secret = macData ? secrets.find((s) => macFits(macData, safe, s, password)) : secrets[0];
  if (!secret) throw wrongPassword();

  const bags: Bags = { keys: [], certificates: [] };
  for (const info of kids(parse(safe))) {
    const [kind, value] = kids(info);
    const wrapped = kids(value)[0];
    if (oid(kind) === '1.2.840.113549.1.7.1') readBags(parse(octets(wrapped)), secret, password, bags);
    else if (oid(kind) === '1.2.840.113549.1.7.6') {
      const [, algorithm, encrypted] = kids(kids(wrapped)[1]);
      readBags(decryptedNode(algorithm!, octets(encrypted), secret, password), secret, password, bags);
    } else throw unsupported('Containers protected with a public key are not supported');
  }
  return assemble(bags);
}

/** UTF-16BE with a terminating zero, the password form of PKCS#12's own key derivation. */
const bmp = (text: string): Uint8Array => Buffer.from(`${text}\0`, 'utf16le').swap16();

function macFits(macData: Node, content: Uint8Array, secret: Uint8Array, password: string): boolean {
  const [digestInfo, saltNode, iterationNode] = kids(macData);
  const [algorithm, expectedNode] = kids(digestInfo);
  const expected = octets(expectedNode);
  const id = oid(kids(algorithm)[0]);
  let actual: Buffer;
  if (id === PBMAC1) {
    const [derivation, scheme] = kids(kids(algorithm)[1]);
    const hmac = HMACS[oid(kids(scheme)[0])];
    if (!hmac) throw unsupported('The integrity check uses an unknown algorithm');
    actual = createHmac(hmac, derivePbkdf2(derivation!, password, undefined)).update(content).digest();
  } else {
    const info = HASHES[id];
    if (!info) throw unsupported(`The integrity check uses an unknown algorithm (${id})`);
    const key = derivePkcs12(info, secret, octets(saltNode), 3, iterationNode ? int(iterationNode) : 1, info.size);
    actual = createHmac(info.name, key).update(content).digest();
  }
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Key derivation of RFC 7292 appendix B.2. Purpose: 1 key, 2 initialisation vector, 3 MAC key. */
function derivePkcs12(h: { name: string; size: number; block: number }, secret: Uint8Array, salt: Uint8Array, purpose: number, iterations: number, length: number): Buffer {
  if (iterations < 1 || iterations > MAX_ITERATIONS.pkcs12) throw unsupported(`${iterations} iterations are out of range`);
  const v = h.block;
  const stretch = (data: Uint8Array): Buffer => Buffer.alloc(data.length ? v * Math.ceil(data.length / v) : 0, data);
  const input = Buffer.concat([stretch(salt), stretch(secret)]);
  const id = Buffer.alloc(v, purpose);
  const out: Buffer[] = [];
  for (let have = 0; have < length; have += h.size) {
    let a = hash(h.name, Buffer.concat([id, input]), 'buffer');
    for (let i = 1; i < iterations; i++) a = hash(h.name, a, 'buffer');
    out.push(a);
    const b = Buffer.alloc(v, a);
    for (let block = 0; block < input.length; block += v) {
      // input block = (input block + b + 1) mod 2^(8v)
      let carry = 1;
      for (let i = v - 1; i >= 0; i--) {
        carry += input[block + i]! + b[i]!;
        input[block + i] = carry & 0xff;
        carry >>= 8;
      }
    }
  }
  return Buffer.concat(out).subarray(0, length);
}

function derivePbkdf2(algorithm: Node, password: string, keyLength: number | undefined): Buffer {
  const [id, params] = kids(algorithm);
  if (oid(id) !== PBKDF2) throw unsupported(`Key derivation ${oid(id)} is not supported`);
  const [salt, iterationNode, ...rest] = kids(params);
  const iterations = int(iterationNode);
  if (iterations < 1 || iterations > MAX_ITERATIONS.pbkdf2) throw unsupported(`${iterations} iterations are out of range`);
  const lengthNode = rest.find((n) => isTag(n, 2));
  const prfNode = rest.find(isSequence);
  const prf = prfNode ? HMACS[oid(kids(prfNode)[0])] : 'sha1';
  if (!prf) throw unsupported('The key derivation uses an unknown algorithm');
  const length = keyLength ?? (lengthNode && int(lengthNode));
  if (!length || length > 1024) throw unsupported('The key derivation lacks the key length');
  return pbkdf2Sync(Buffer.from(password, 'utf8'), octets(salt), iterations, length, prf);
}

function decryptBytes(algorithm: Node, data: Uint8Array, secret: Uint8Array, password: string): Buffer {
  const [idNode, params] = kids(algorithm);
  const id = oid(idNode);
  let cipher: string;
  let key: Buffer;
  let iv: Uint8Array;
  if (id === PBES2) {
    const [derivation, scheme] = kids(params);
    const [cipherId, ivNode] = kids(scheme);
    const info = CIPHERS[oid(cipherId)];
    if (!info) throw unsupported(`Encryption algorithm ${oid(cipherId)} is not supported`);
    cipher = info.node;
    key = derivePbkdf2(derivation!, password, info.key);
    iv = octets(ivNode);
  } else if (id === `${PBE}3` || id === `${PBE}4`) {
    const [salt, iterationNode] = kids(params);
    const sha1 = HASHES['1.3.14.3.2.26']!;
    const triple = id === `${PBE}3`;
    const derived = derivePkcs12(sha1, secret, octets(salt), 1, int(iterationNode), triple ? 24 : 16);
    key = triple ? derived : Buffer.concat([derived, derived.subarray(0, 8)]);
    iv = derivePkcs12(sha1, secret, octets(salt), 2, int(iterationNode), 8);
    cipher = 'des-ede3-cbc';
  } else if (id === `${PBE}5` || id === `${PBE}6`) {
    throw unsupported(`The file uses the outdated RC2-${id.endsWith('6') ? 40 : 128} encryption. Export it again with AES or 3DES, `
      + 'or convert it: openssl pkcs12 -legacy -in old.p12 -nodes -out all.pem, then openssl pkcs12 -export -in all.pem -out new.p12');
  } else {
    throw unsupported(`Encryption algorithm ${id} is not supported`);
  }
  try {
    const engine = createDecipheriv(cipher, key, iv);
    return Buffer.concat([engine.update(data), engine.final()]);
  } catch {
    throw wrongPassword();
  }
}

function decryptedNode(algorithm: Node, data: Uint8Array, secret: Uint8Array, password: string): Node {
  const plain = decryptBytes(algorithm, data, secret, password);
  try {
    return parse(plain);
  } catch {
    // Without a MAC a wrong password can pass the padding check by chance.
    throw wrongPassword();
  }
}

interface Bags {
  keys: { key: KeyObject; friendlyName?: string }[];
  certificates: { der: Uint8Array; friendlyName?: string }[];
}

function readBags(node: Node, secret: Uint8Array, password: string, out: Bags, depth = 0): void {
  if (depth > 5) throw new Error('nested too deeply');
  for (const bag of kids(node)) {
    const [idNode, wrapped, attributes] = kids(bag);
    const id = oid(idNode);
    const value = kids(wrapped)[0]!;
    const friendlyName = attributes && friendly(attributes);
    const named = friendlyName ? { friendlyName } : {};
    if (id === `${BAG}1`) out.keys.push({ key: pkcs8(value.valueBeforeDecodeView), ...named });
    else if (id === `${BAG}2`) {
      const [algorithm, data] = kids(value);
      out.keys.push({ key: pkcs8(decryptBytes(algorithm!, octets(data), secret, password)), ...named });
    } else if (id === `${BAG}3`) {
      const [kind, content] = kids(value);
      if (oid(kind) === '1.2.840.113549.1.9.22.1' && isContext(content, 0)) out.certificates.push({ der: octets(kids(content)[0]), ...named });
    } else if (id === `${BAG}6`) readBags(value, secret, password, out, depth + 1);
    // CRLs and secrets are of no use here.
  }
}

function pkcs8(der: Uint8Array): KeyObject {
  try {
    return createPrivateKey({ key: Buffer.from(der), format: 'der', type: 'pkcs8' });
  } catch {
    throw new CertError('key-unreadable', 'The private key in the file is damaged or of an unknown type');
  }
}

function friendly(attributes: Node): string | undefined {
  const found = kids(attributes).find((a) => oid(kids(a)[0]) === '1.2.840.113549.1.9.20');
  const value = found && kids(kids(found)[1])[0];
  return value && Buffer.from(bytes(value)).swap16().toString('utf16le');
}

function assemble(bags: Bags): PfxContent {
  const all = [...new Map(bags.certificates.map((c) => [Buffer.from(c.der).toString('latin1'), { ...c, x509: new X509Certificate(c.der) }])).values()];
  const identities = bags.keys.flatMap(({ key, friendlyName }): PfxIdentity[] => {
    const own = all.find((c) => c.x509.checkPrivateKey(key));
    if (!own) return [];
    const chain: Uint8Array[] = [];
    let current = own;
    for (;;) {
      const issuer = all.find((c) => c !== current && c !== own && !chain.includes(c.der) && current.x509.checkIssued(c.x509));
      if (!issuer) break;
      chain.push(issuer.der);
      current = issuer;
    }
    const name = friendlyName ?? own.friendlyName;
    return [{ cert: own.der, key, chain, ...(name && { friendlyName: name }) }];
  });
  if (bags.keys.length > 0 && identities.length === 0) {
    throw new CertError('pfx-no-certificate', 'The file holds a private key, but not the certificate that belongs to it');
  }
  return { identities, certificates: all.map((c) => c.der) };
}

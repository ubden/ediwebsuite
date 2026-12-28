/** Own keys, self-signed certificates and certificate requests (RFC 5280, RFC 2986). */
import { createHash, createPublicKey, generateKeyPair, randomBytes, sign, type KeyObject } from 'node:crypto';
import { isIP } from 'node:net';
import { promisify } from 'node:util';
import {
  bitOctets, bitString, context, contextPrimitive, encode, integer, kids, nul, objectId, octetString, parse, seq, set, setOf,
  TAG, timeValue, tlv, utf8, type Der,
} from '../cms/asn1.ts';
import type { Identity } from '../cms/types.ts';
import { CertError } from './errors.ts';

export type KeyBits = 2048 | 3072 | 4096;

export interface SubjectInput {
  /** Common name: company, station name or host name. */
  cn: string;
  o?: string;
  ou?: string;
  /** Locality. */
  l?: string;
  /** Two letters, ISO 3166. */
  c?: string;
}

export interface CsrOptions {
  subject: SubjectInput;
  /** Host names for TLS. When none is given and `cn` looks like a host name, `cn` is used. */
  dnsNames?: string[];
  ipAddresses?: string[];
}

export interface SelfSignedOptions extends CsrOptions {
  /** Default: one hour ago, because partner clocks are not always right. */
  validFrom?: Date;
  /** Default: 1095 days after now. Ignored when `validTo` is given. */
  validDays?: number;
  validTo?: Date;
}

const RSA_SHA256 = '1.2.840.113549.1.1.11';
const SERVER_AUTH = '1.3.6.1.5.5.7.3.1';
const CLIENT_AUTH = '1.3.6.1.5.5.7.3.2';

const generate = promisify(generateKeyPair);

/** Runs in the thread pool. 4096 bits can take some seconds. */
export async function generateRsaKey(bits: KeyBits = 3072): Promise<KeyObject> {
  if (![2048, 3072, 4096].includes(bits)) throw new CertError('key-bits-invalid', 'The key length must be 2048, 3072 or 4096 bits');
  return (await generate('rsa', { modulusLength: bits, publicExponent: 0x10001 })).privateKey;
}

const HOST = /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])$/i;

function name(subject: SubjectInput): Der {
  const rdn = (oid: string, value: string | undefined, max: number, label: string): Der[] => {
    const text = value?.trim();
    if (!text) return [];
    if (text.length > max || /[\u0000-\u001f\u007f]/.test(text)) {
      throw new CertError('subject-invalid', `${label} must have at most ${max} characters and no control characters`);
    }
    return [set(seq(objectId(oid), utf8(text)))];
  };
  const country = subject.c?.trim().toUpperCase();
  if (country && !/^[A-Z]{2}$/.test(country)) throw new CertError('subject-invalid', 'The country must be a two letter code');
  const cn = rdn('2.5.4.3', subject.cn, 64, 'The common name');
  if (cn.length === 0) throw new CertError('subject-invalid', 'The common name is missing');
  return seq(
    ...(country ? [set(seq(objectId('2.5.4.6'), tlv(TAG.PRINTABLE, Buffer.from(country, 'latin1'))))] : []),
    ...rdn('2.5.4.7', subject.l, 128, 'The locality'),
    ...rdn('2.5.4.10', subject.o, 64, 'The organisation'),
    ...rdn('2.5.4.11', subject.ou, 64, 'The department'),
    ...cn,
  );
}

function alternativeNames(options: CsrOptions): Der[] {
  const cn = options.subject.cn.trim();
  const hosts = options.dnsNames ?? (HOST.test(cn) ? [cn] : []);
  const names = hosts.map((host) => {
    // Single labels are allowed on purpose, internal test systems have such names.
    if (!HOST.test(host) && !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i.test(host)) {
      throw new CertError('host-name-invalid', `"${host}" is not a host name`);
    }
    return contextPrimitive(2, Buffer.from(host, 'latin1'));
  });
  for (const ip of options.ipAddresses ?? []) names.push(contextPrimitive(7, ipBytes(ip)));
  return names;
}

function ipBytes(ip: string): Uint8Array {
  if (isIP(ip) === 4) return Uint8Array.from(ip.split('.').map(Number));
  if (isIP(ip) !== 6 || ip.includes('%')) throw new CertError('ip-address-invalid', `"${ip}" is not an IP address`);
  // The URL parser writes an IPv6 address in its canonical form, without an embedded IPv4 part.
  const [head = '', tail] = new URL(`http://[${ip}]`).hostname.slice(1, -1).split('::');
  const groups = (part: string): string[] => (part ? part.split(':') : []);
  const left = groups(head);
  const right = groups(tail ?? '');
  const all = [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right];
  return Buffer.from(all.map((g) => g.padStart(4, '0')).join(''), 'hex');
}

const extension = (oid: string, critical: boolean, value: Der): Der =>
  seq(objectId(oid), ...(critical ? [tlv(0x01, Uint8Array.of(0xff))] : []), octetString(value));

/** End entity for signing, encryption, TLS server and TLS client. */
function extensions(options: CsrOptions, publicKeyInfo: Uint8Array | undefined, issuerInfo?: Uint8Array): Der {
  const names = alternativeNames(options);
  return seq(
    ...(publicKeyInfo ? [extension('2.5.29.19', true, seq())] : []),
    // digitalSignature (bit 0) and keyEncipherment (bit 2)
    extension('2.5.29.15', true, tlv(TAG.BIT_STRING, Uint8Array.of(5, 0b1010_0000))),
    extension('2.5.29.37', false, seq(objectId(SERVER_AUTH), objectId(CLIENT_AUTH))),
    ...(names.length ? [extension('2.5.29.17', false, seq(...names))] : []),
    ...(publicKeyInfo ? [extension('2.5.29.14', false, octetString(keyId(publicKeyInfo)))] : []),
    ...(issuerInfo ? [extension('2.5.29.35', false, seq(contextPrimitive(0, keyId(issuerInfo))))] : []),
  );
}
/** Signs end entities and nothing else. */
const issuerExtensions = (publicKeyInfo: Uint8Array): Der => seq(
  extension('2.5.29.19', true, seq(tlv(0x01, Uint8Array.of(0xff)), integer(0))),
  // keyCertSign (bit 5)
  extension('2.5.29.15', true, tlv(TAG.BIT_STRING, Uint8Array.of(2, 0b0000_0100))),
  extension('2.5.29.14', false, octetString(keyId(publicKeyInfo))),
);

const keyId = (publicKeyInfo: Uint8Array): Uint8Array =>
  createHash('sha1').update(bitOctets(kids(parse(publicKeyInfo))[1])).digest();

function spki(key: KeyObject): Buffer {
  if (key.type !== 'private' || key.asymmetricKeyType !== 'rsa') throw new CertError('key-unsupported', 'An RSA private key is needed');
  return createPublicKey(key).export({ format: 'der', type: 'spki' });
}

const signed = (body: Buffer, key: KeyObject): Buffer =>
  encode(seq(body, seq(objectId(RSA_SHA256), nul()), bitString(sign('sha256', body, key))));

function certificate(publicKeyInfo: Buffer, options: SelfSignedOptions, issuer: Der, signer: KeyObject, more: Der): Uint8Array {
  const now = Date.now();
  const from = options.validFrom ?? new Date(now - 3_600_000);
  const to = options.validTo ?? new Date(now + (options.validDays ?? 1095) * 86_400_000);
  if (!(to.getTime() > from.getTime())) throw new CertError('validity-invalid', 'The certificate would end before it begins');
  if (to.getUTCFullYear() > 9999 || from.getUTCFullYear() < 1950) throw new CertError('validity-invalid', 'The validity is out of range');
  const serial = randomBytes(16);
  serial[0] = (serial[0]! & 0x7f) | 0x40;
  return signed(encode(seq(
    context(0, integer(2)),
    integer(serial),
    seq(objectId(RSA_SHA256), nul()),
    issuer,
    seq(timeValue(from), timeValue(to)),
    name(options.subject),
    publicKeyInfo,
    context(3, more),
  )), signer);
}

/** DER of a self-signed certificate for an existing key. */
export function createSelfSigned(key: KeyObject, options: SelfSignedOptions): Uint8Array {
  const publicKeyInfo = spki(key);
  return certificate(publicKeyInfo, options, name(options.subject), key, extensions(options, publicKeyInfo));
}

/** DER of a PKCS#10 request, for certificates from a CA such as the Odette CA. */
export function createCsr(key: KeyObject, options: CsrOptions): Uint8Array {
  return signed(encode(seq(
    integer(0),
    name(options.subject),
    spki(key),
    context(0, seq(objectId('1.2.840.113549.1.9.14'), setOf(extensions(options, undefined)))),
  )), key);
}

/**
 * New RSA key with a certificate from an issuer that exists for this one signature. Phones only accept the certificate of
 * an issuer as trusted. Its key is thrown away here, so whoever trusts it trusts this one certificate and no other.
 */
export async function generateTrustable(options: SelfSignedOptions & { issuer: SubjectInput; keyBits?: KeyBits }): Promise<{ identity: Identity; root: Uint8Array }> {
  const [key, once] = await Promise.all([generateRsaKey(options.keyBits), generateRsaKey(options.keyBits)]);
  const theirs = spki(once); const own = spki(key); const issuer = name(options.issuer);
  const root = certificate(theirs, { ...options, subject: options.issuer }, issuer, once, issuerExtensions(theirs));
  return { identity: { key, cert: certificate(own, options, issuer, once, extensions(options, own, theirs)) }, root };
}

/** New RSA key with a self-signed certificate. */
export async function generateIdentity(options: SelfSignedOptions & { keyBits?: KeyBits }): Promise<Identity> {
  const key = await generateRsaKey(options.keyBits);
  return { key, cert: createSelfSigned(key, options) };
}

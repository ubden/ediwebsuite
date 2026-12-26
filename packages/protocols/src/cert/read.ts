/** Reading certificates and keys from files, a summary for the user interface, and a list of what is wrong with them. */
import { createHash, createPrivateKey, X509Certificate, type KeyObject } from 'node:crypto';
import { bytes, isSequence, isTag, kids, oid, parse } from '../cms/asn1.ts';
import { certificateFields } from '../cms/certificate.ts';
import { embeddedCertificates, kindOf } from '../cms/index.ts';
import { CertError } from './errors.ts';

const PEM = /-----BEGIN ([A-Z0-9 ]+)-----([^-]*)-----END \1-----/g;
const LATIN1 = (input: Uint8Array | string): string => (typeof input === 'string' ? input : Buffer.from(input).toString('latin1'));

interface PemBlock { label: string; der: Buffer }

function pemBlocks(text: string): PemBlock[] {
  return [...text.matchAll(PEM)].map((m) => ({
    label: m[1]!,
    // Header lines such as "Proc-Type:" end with an empty line.
    der: Buffer.from(m[2]!.replace(/^[\s\S]*?:[\s\S]*?\r?\n\r?\n/, ''), 'base64'),
  }));
}

/** The input as bytes, when it is the base64 text of a DER file without the PEM frame. */
function bareBase64(text: string): Buffer | undefined {
  const compact = text.replace(/\s+/g, '');
  return compact.startsWith('MI') && /^[A-Za-z0-9+/]+=*$/.test(compact) ? Buffer.from(compact, 'base64') : undefined;
}

/**
 * Certificates (DER) from PEM, DER, P7B and bare base64, without duplicates, in the order of the file.
 * Throws CertError: `file-is-pfx`, `file-is-private-key`, `file-is-csr` for the usual mix-ups, else `certificate-unreadable`.
 */
export function parseCertificates(input: Uint8Array | string): Uint8Array[] {
  const text = LATIN1(input);
  const blocks = pemBlocks(text);
  let found: Uint8Array[];
  if (blocks.length) {
    found = blocks.flatMap(({ label, der }) => {
      if (/^(X509 )?CERTIFICATE$/.test(label)) return [der];
      return /^(PKCS7|PKCS #7 SIGNED DATA|CMS)$/.test(label) ? fromP7b(der) : [];
    });
    if (found.length === 0) {
      if (blocks.some((b) => b.label.endsWith('CERTIFICATE REQUEST'))) throw new CertError('file-is-csr', 'The file is a certificate request, not a certificate');
      if (blocks.some((b) => b.label.endsWith('PRIVATE KEY'))) throw new CertError('file-is-private-key', 'The file holds a private key, but no certificate');
    }
  } else {
    const der = bareBase64(text) ?? (typeof input === 'string' ? Buffer.from(input, 'latin1') : input);
    found = kindOf(der) === 'signed' ? fromP7b(der) : [exactDer(der)];
  }
  if (found.length === 0) throw new CertError('certificate-unreadable', 'The file contains no certificate');
  for (const der of found) x509(der);
  return [...new Map(found.map((der) => [Buffer.from(der).toString('latin1'), der])).values()];
}

function fromP7b(der: Uint8Array): Uint8Array[] {
  try {
    return embeddedCertificates(der);
  } catch (e) {
    throw new CertError('certificate-unreadable', `The P7B file is damaged: ${(e as Error).message}`);
  }
}

/** Cuts off what follows the certificate, and recognises the other files people upload here. */
function exactDer(input: Uint8Array): Uint8Array {
  let node;
  try {
    node = parse(input, 'certificate');
  } catch {
    throw new CertError('certificate-unreadable', 'The file is not a certificate in PEM, DER or P7B format');
  }
  const first = isSequence(node) ? kids(node) : [];
  if (isTag(first[0], 2)) {
    if (first.length <= 3 && bytes(first[0])[0] === 3) throw new CertError('file-is-pfx', 'The file is a PKCS#12 container (PFX, P12) and needs its password');
    throw new CertError('file-is-private-key', 'The file holds a private key, but no certificate');
  }
  return input.subarray(0, node.valueBeforeDecodeView.length);
}

function x509(der: Uint8Array): X509Certificate {
  try {
    return new X509Certificate(der);
  } catch {
    throw new CertError('certificate-unreadable', 'The certificate is damaged');
  }
}

/** Private key from PEM or DER (PKCS#8, PKCS#1, SEC1), encrypted or not. */
export function parsePrivateKey(input: Uint8Array | string, password?: string): KeyObject {
  const text = LATIN1(input);
  const block = text.match(/-----BEGIN ([A-Z0-9 ]*PRIVATE KEY)-----[^-]*-----END \1-----/)?.[0];
  const passphrase = password === undefined ? {} : { passphrase: password };
  const attempts: (() => KeyObject)[] = [];
  if (block) attempts.push(() => createPrivateKey({ key: block, format: 'pem', ...passphrase }));
  else {
    const key = Buffer.from(bareBase64(text) ?? (typeof input === 'string' ? Buffer.from(input, 'latin1') : input));
    for (const type of ['pkcs8', 'pkcs1', 'sec1'] as const) attempts.push(() => createPrivateKey({ key, format: 'der', type, ...passphrase }));
  }
  const locked = block !== undefined && /ENCRYPTED/.test(block);
  let missingPassword = locked && password === undefined;
  for (const attempt of attempts) {
    try {
      return attempt();
    } catch (e) {
      missingPassword ||= (e as NodeJS.ErrnoException).code === 'ERR_MISSING_PASSPHRASE';
    }
  }
  if (missingPassword) throw new CertError('key-password-required', 'The private key is protected with a password');
  if (password !== undefined && (!block || locked)) throw new CertError('key-password-wrong', 'The password is wrong or the private key is damaged');
  throw new CertError('key-unreadable', 'The file contains no readable private key');
}

export function toPem(der: Uint8Array, label = 'CERTIFICATE'): string {
  return `-----BEGIN ${label}-----\n${Buffer.from(der).toString('base64').replace(/.{1,64}/g, '$&\n')}-----END ${label}-----\n`;
}

export interface CertificateSummary {
  /** `CN=Example, O=Example GmbH, C=DE` */
  subject: string;
  issuer: string;
  /** Common name of the subject, or its first attribute. */
  name: string;
  /** Hexadecimal, upper case, no separators. */
  serial: string;
  validFrom: Date;
  validTo: Date;
  /** `AA:BB:...` as other programs show it. */
  sha1: string;
  sha256: string;
  keyType: string;
  /** Modulus length for RSA, curve size for EC, 0 when unknown. */
  keyBits: number;
  /** `serverAuth`, `clientAuth`, other purposes as OID. undefined: the certificate does not limit its purpose. */
  eku?: string[];
  /** Names of RFC 5280, undefined when the extension is absent. */
  keyUsage?: string[];
  /** `DNS:example.org, IP Address:192.0.2.1` */
  altNames?: string;
  ca: boolean;
  selfSigned: boolean;
  /** Digest under the signature of the certificate, for instance `sha256`. */
  signatureDigest: string;
}

const PURPOSE: Record<string, string> = {
  '1.3.6.1.5.5.7.3.1': 'serverAuth', '1.3.6.1.5.5.7.3.2': 'clientAuth', '1.3.6.1.5.5.7.3.3': 'codeSigning',
  '1.3.6.1.5.5.7.3.4': 'emailProtection', '1.3.6.1.5.5.7.3.8': 'timeStamping', '2.5.29.37.0': 'any',
};
const USAGE = ['digitalSignature', 'nonRepudiation', 'keyEncipherment', 'dataEncipherment', 'keyAgreement', 'keyCertSign', 'cRLSign', 'encipherOnly', 'decipherOnly'];
const SIGNATURE_DIGEST: Record<string, string> = {
  '1.2.840.113549.1.1.4': 'md5', '1.2.840.113549.1.1.5': 'sha1', '1.2.840.113549.1.1.11': 'sha256', '1.2.840.113549.1.1.12': 'sha384',
  '1.2.840.113549.1.1.13': 'sha512', '1.2.840.10045.4.1': 'sha1', '1.2.840.10045.4.3.2': 'sha256', '1.2.840.10045.4.3.3': 'sha384',
  '1.2.840.10045.4.3.4': 'sha512',
};
const CURVE_BITS: Record<string, number> = { prime256v1: 256, secp384r1: 384, secp521r1: 521 };

const oneLine = (dn: string): string => dn.split('\n').filter(Boolean).join(', ');

export function readCertificate(der: Uint8Array): CertificateSummary {
  const cert = x509(der);
  let fields;
  try {
    fields = certificateFields(der);
  } catch {
    throw new CertError('certificate-unreadable', 'The certificate is damaged');
  }
  const key = cert.publicKey;
  const usage = fields.extensions.get('2.5.29.15');
  const eku = fields.extensions.get('2.5.29.37');
  const summary: CertificateSummary = {
    subject: oneLine(cert.subject),
    issuer: oneLine(cert.issuer),
    name: /^CN=(.*)$/m.exec(cert.subject)?.[1] ?? cert.subject.split('\n')[0]!.replace(/^[^=]*=/, ''),
    serial: cert.serialNumber.toUpperCase(),
    validFrom: new Date(cert.validFrom),
    validTo: new Date(cert.validTo),
    sha1: cert.fingerprint,
    sha256: cert.fingerprint256,
    keyType: key.asymmetricKeyType ?? 'unknown',
    keyBits: key.asymmetricKeyDetails?.modulusLength ?? CURVE_BITS[key.asymmetricKeyDetails?.namedCurve ?? ''] ?? 0,
    ca: cert.ca,
    // Not checkIssued(): it demands the right to sign certificates, which a self-signed end entity does not have.
    selfSigned: Buffer.compare(fields.subject, fields.issuer) === 0 && cert.verify(key),
    signatureDigest: SIGNATURE_DIGEST[fields.signatureAlgorithm] ?? fields.signatureAlgorithm,
  };
  if (eku) summary.eku = kids(parse(eku)).map((n) => PURPOSE[oid(n)] ?? oid(n));
  if (usage) summary.keyUsage = usageNames(usage);
  if (cert.subjectAltName) summary.altNames = cert.subjectAltName;
  return summary;
}

/** The value is a small BIT STRING: tag, length, unused bits, one or two octets. */
function usageNames(value: Uint8Array): string[] {
  return USAGE.filter((_, bit) => ((value[3 + (bit >> 3)] ?? 0) & (0x80 >> (bit & 7))) !== 0);
}

export type CertificateIssueCode =
  | 'expired' | 'not-yet-valid' | 'expires-soon' | 'key-too-short' | 'weak-signature'
  | 'eku-missing-client-auth' | 'eku-missing-server-auth'
  | 'key-usage-missing-signature' | 'key-usage-missing-encipherment';

export interface CertificateIssue {
  code: CertificateIssueCode;
  severity: 'error' | 'warning';
  detail: string;
  /** Whole days until the end, only for `expires-soon`. */
  daysLeft?: number;
}

export interface CheckOptions {
  now?: Date;
  /** Default 60. */
  warnDays?: number;
  /** Default 2048, counts for RSA only. */
  minKeyBits?: number;
}

/** Empty list: nothing to complain about. A missing extension means "no limit", so it is no issue. */
export function checkCertificate(cert: Uint8Array | CertificateSummary, options: CheckOptions = {}): CertificateIssue[] {
  const s = cert instanceof Uint8Array ? readCertificate(cert) : cert;
  const { now = new Date(), warnDays = 60, minKeyBits = 2048 } = options;
  const issues: CertificateIssue[] = [];
  const add = (code: CertificateIssueCode, severity: CertificateIssue['severity'], detail: string): void => { issues.push({ code, severity, detail }); };

  const left = new Date(s.validTo).getTime() - now.getTime();
  const daysLeft = Math.floor(left / 86_400_000);
  if (left < 0) add('expired', 'error', `The certificate expired on ${day(s.validTo)}`);
  else if (new Date(s.validFrom) > now) add('not-yet-valid', 'error', `The certificate is valid from ${day(s.validFrom)}`);
  else if (daysLeft < warnDays) issues.push({ code: 'expires-soon', severity: 'warning', detail: `The certificate expires on ${day(s.validTo)}`, daysLeft });

  if (s.keyType === 'rsa' && s.keyBits < minKeyBits) add('key-too-short', 'error', `The key has ${s.keyBits} bits, ${minKeyBits} are needed`);
  if (!s.selfSigned && (s.signatureDigest === 'sha1' || s.signatureDigest === 'md5')) {
    add('weak-signature', 'warning', `The certificate is signed with ${s.signatureDigest}`);
  }
  if (s.eku && !s.eku.includes('any')) {
    if (!s.eku.includes('clientAuth')) add('eku-missing-client-auth', 'warning', 'The certificate is not allowed for TLS clients, mutual TLS will fail');
    if (!s.eku.includes('serverAuth')) add('eku-missing-server-auth', 'warning', 'The certificate is not allowed for TLS servers');
  }
  if (s.keyUsage) {
    if (!s.keyUsage.includes('digitalSignature')) add('key-usage-missing-signature', 'warning', 'The certificate is not meant for signatures');
    if (!s.keyUsage.includes('keyEncipherment')) add('key-usage-missing-encipherment', 'warning', 'The certificate is not meant for encryption');
  }
  return issues;
}

const day = (date: Date): string => new Date(date).toISOString().slice(0, 10);

export function keyMatchesCertificate(key: KeyObject, der: Uint8Array): boolean {
  return key.type === 'private' && x509(der).checkPrivateKey(key);
}

/** SHA-256 over the DER, lower case hex: a stable key for storing certificates. */
export const certificateId = (der: Uint8Array): string => createHash('sha256').update(der).digest('hex');

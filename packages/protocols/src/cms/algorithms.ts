/** Object identifiers of CMS (RFC 5652, 3370, 5754, 3565, 3274, 5083, 5084, 6211) and PKCS#1. */
import { isContext, isSequence, kids, oid, type Node } from './asn1.ts';
import { CmsError, type ContentCipher, type DigestName, type ReadableCipher } from './types.ts';

export const OID = {
  data: '1.2.840.113549.1.7.1',
  signedData: '1.2.840.113549.1.7.2',
  envelopedData: '1.2.840.113549.1.7.3',
  authEnvelopedData: '1.2.840.113549.1.9.16.1.23',
  compressedData: '1.2.840.113549.1.9.16.1.9',
  zlib: '1.2.840.113549.1.9.16.3.8',
  contentType: '1.2.840.113549.1.9.3',
  messageDigest: '1.2.840.113549.1.9.4',
  signingTime: '1.2.840.113549.1.9.5',
  algorithmProtection: '1.2.840.113549.1.9.52',
  rsa: '1.2.840.113549.1.1.1',
  rsaOaep: '1.2.840.113549.1.1.7',
  mgf1: '1.2.840.113549.1.1.8',
  rsaPss: '1.2.840.113549.1.1.10',
  subjectKeyIdentifier: '2.5.29.14',
} as const;

export const DIGEST_OID: Record<DigestName, string> = {
  sha1: '1.3.14.3.2.26',
  sha256: '2.16.840.1.101.3.4.2.1',
  sha384: '2.16.840.1.101.3.4.2.2',
  sha512: '2.16.840.1.101.3.4.2.3',
};

const invert = <K extends string>(table: Record<K, string>): Map<string, K> =>
  new Map((Object.keys(table) as K[]).map((k) => [table[k], k]));

const digestByOid = invert(DIGEST_OID);

/** Signature algorithms that name their digest. `undefined` digest: it comes from digestAlgorithm. */
export const SIGNATURE: Record<string, { type: 'rsa' | 'ec'; digest?: DigestName }> = {
  [OID.rsa]: { type: 'rsa' },
  '1.2.840.113549.1.1.5': { type: 'rsa', digest: 'sha1' },
  '1.2.840.113549.1.1.11': { type: 'rsa', digest: 'sha256' },
  '1.2.840.113549.1.1.12': { type: 'rsa', digest: 'sha384' },
  '1.2.840.113549.1.1.13': { type: 'rsa', digest: 'sha512' },
  '1.2.840.10045.2.1': { type: 'ec' },
  '1.2.840.10045.4.1': { type: 'ec', digest: 'sha1' },
  '1.2.840.10045.4.3.2': { type: 'ec', digest: 'sha256' },
  '1.2.840.10045.4.3.3': { type: 'ec', digest: 'sha384' },
  '1.2.840.10045.4.3.4': { type: 'ec', digest: 'sha512' },
};

export const ECDSA_OID: Record<DigestName, string> = {
  sha1: '1.2.840.10045.4.1',
  sha256: '1.2.840.10045.4.3.2',
  sha384: '1.2.840.10045.4.3.3',
  sha512: '1.2.840.10045.4.3.4',
};

export interface CipherInfo { oid: string; node: string; keyBytes: number; blockBytes: number }

export const CIPHER: Record<ContentCipher, CipherInfo> = {
  '3des-cbc': { oid: '1.2.840.113549.3.7', node: 'des-ede3-cbc', keyBytes: 24, blockBytes: 8 },
  'aes128-cbc': { oid: '2.16.840.1.101.3.4.1.2', node: 'aes-128-cbc', keyBytes: 16, blockBytes: 16 },
  'aes192-cbc': { oid: '2.16.840.1.101.3.4.1.22', node: 'aes-192-cbc', keyBytes: 24, blockBytes: 16 },
  'aes256-cbc': { oid: '2.16.840.1.101.3.4.1.42', node: 'aes-256-cbc', keyBytes: 32, blockBytes: 16 },
};

/** AES-GCM. Its nonce has 12 bytes as a rule, others are possible. */
export const GCM: Record<Exclude<ReadableCipher, ContentCipher>, { oid: string; node: 'aes-128-gcm' | 'aes-192-gcm' | 'aes-256-gcm'; keyBytes: number }> = {
  'aes128-gcm': { oid: '2.16.840.1.101.3.4.1.6', node: 'aes-128-gcm', keyBytes: 16 },
  'aes192-gcm': { oid: '2.16.840.1.101.3.4.1.26', node: 'aes-192-gcm', keyBytes: 24 },
  'aes256-gcm': { oid: '2.16.840.1.101.3.4.1.46', node: 'aes-256-gcm', keyBytes: 32 },
};

const cipherByOid = new Map<string, ReadableCipher>([...Object.entries(CIPHER), ...Object.entries(GCM)].map(([k, c]) => [c.oid, k as ReadableCipher]));

export function digestOf(algorithm: Node | undefined): DigestName {
  const id = oid(kids(algorithm)[0]);
  const name = digestByOid.get(id);
  if (!name) throw new CmsError('unsupported-algorithm', `Digest algorithm ${id} is not supported`);
  return name;
}

export function cipherOf(algorithm: Node | undefined): ReadableCipher {
  const id = oid(kids(algorithm)[0]);
  const name = cipherByOid.get(id);
  if (!name) throw new CmsError('unsupported-algorithm', `Content encryption algorithm ${id} is not supported`);
  return name;
}

/** Parameters of RSASSA-PSS and RSAES-OAEP: hash and MGF1 hash, both SHA-1 unless given, plus the third field. */
export function pssOrOaep(algorithm: Node): { digest: DigestName; third: Node | undefined } {
  const params = kids(algorithm)[1];
  const fields = isSequence(params) ? kids(params) : [];
  const field = (n: number): Node | undefined => {
    const found = fields.find((f) => isContext(f, n));
    return found && kids(found)[0];
  };
  const digest = field(0) ? digestOf(field(0)) : 'sha1';
  const mgf = field(1);
  const mgfDigest = mgf ? digestOf(kids(mgf)[1]) : 'sha1';
  if ((mgf && oid(kids(mgf)[0]) !== OID.mgf1) || mgfDigest !== digest) {
    throw new CmsError('unsupported-algorithm', 'RSA mask generation with a different digest is not supported');
  }
  return { digest, third: field(2) };
}

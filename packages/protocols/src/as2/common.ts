/** Names, identifiers and digests shared by messages and MDNs. */
import { createHash, randomBytes } from 'node:crypto';
import { sign } from '../cms/index.ts';
import type { DigestName, Identity } from '../cms/types.ts';
import { base64Lines, cleanHeader, entityBytes, type HeaderMap } from './mime.ts';
import { As2Error, type As2Compat, type HeadersInput, type Mic } from './types.ts';

export const PRODUCT = 'WebEDI Suite';

/** AS2-From and AS2-To: 1 to 128 printable ASCII characters, quoted when they contain a space, a quote or a backslash. */
export const isAs2Name = (name: string): boolean => /^[\x20-\x7e]{1,128}$/.test(name) && name.trim() !== '';

export function formatAs2Name(name: string): string {
  if (!isAs2Name(name)) {
    throw new As2Error('as2-id-invalid', 'An AS2 ID has 1 to 128 printable ASCII characters');
  }
  return /[ "\\]/.test(name) ? `"${name.replace(/["\\]/g, '\\$&')}"` : name;
}

export function parseAs2Name(value: string | undefined): string {
  const text = cleanHeader(value ?? '');
  const quoted = /^"((?:[^"\\]|\\.)*)"$/.exec(text);
  return (quoted ? quoted[1]!.replace(/\\(.)/g, '$1') : text).slice(0, 128);
}

export const newMessageId = (): string => `<${Date.now()}.${randomBytes(12).toString('hex')}@webedi>`;

export function normalMessageId(id: string): string {
  const clean = id.trim().replace(/^<|>$/g, '');
  if (!/^[\x21-\x7e]{1,900}$/.test(clean) || /[<>]/.test(clean)) throw new As2Error('message-id-invalid', 'A Message-ID consists of printable ASCII characters without spaces');
  return `<${clean}>`;
}

export function toHeaderMap(headers: HeadersInput): HeaderMap {
  const map: HeaderMap = new Map();
  for (const [name, value] of Object.entries(headers)) {
    const text = Array.isArray(value) ? value[0] : value;
    if (text !== undefined && !map.has(name.toLowerCase())) map.set(name.toLowerCase(), text.replace(/\r?\n[ \t]+/g, ' ').trim());
  }
  return map;
}

/** SHA-1 is written as in RFC 4130: whoever still uses it has a program that knows only this form. */
export const formatDigest = (digest: DigestName, compat?: As2Compat): string =>
  (compat?.digestStyle === 'sha256' || digest === 'sha1' ? digest : digest.replace('sha', 'sha-'));

/** Reads `sha1`, `SHA-1`, `"sha-256"`, `sha_256` and so on. */
export function parseDigest(text: string): DigestName | undefined {
  const plain = text.toLowerCase().replace(/[^a-z0-9]/g, '');
  return plain === 'sha1' || plain === 'sha256' || plain === 'sha384' || plain === 'sha512' ? plain : undefined;
}

export const calculateMic = (bytes: Uint8Array, digest: DigestName): Mic =>
  ({ digest, value: createHash(digest).update(bytes).digest('base64') });

export const formatMic = (mic: Mic, compat?: As2Compat, names?: Partial<Record<DigestName, string>>): string => `${mic.value}, ${names?.[mic.digest] ?? formatDigest(mic.digest, compat)}`;

export function parseMic(text: string | undefined): Mic | undefined {
  const [encoded = '', name = ''] = (text ?? '').split(',');
  const value = encoded.replace(/\s+/g, '');
  const digest = parseDigest(name);
  return digest && /^[A-Za-z0-9+/]+=*$/.test(value) ? { digest, value } : undefined;
}

const newBoundary = (): string => `----=_WebEDI_${randomBytes(16).toString('hex')}`;

export interface OutgoingEntity { headers: [string, string][]; body: Buffer }

/** multipart/signed around the given bytes, which are what the signature covers. */
export function signedEntity(
  signedBytes: Buffer, signer: { identity: Identity; digest: DigestName; chain?: Uint8Array[] }, compat: As2Compat | undefined,
): OutgoingEntity {
  const boundary = newBoundary();
  const signature = sign(signedBytes, signer.identity, {
    digest: signer.digest, encapsulate: false, ...(signer.chain && { chain: signer.chain }), algorithmProtection: compat?.algorithmProtection ?? false,
  });
  const encoding = compat?.signatureEncoding ?? 'base64';
  const signaturePart = entityBytes([
    ['Content-Type', 'application/pkcs7-signature; name="smime.p7s"'],
    ['Content-Transfer-Encoding', encoding],
    ['Content-Disposition', 'attachment; filename="smime.p7s"'],
  ], encoding === 'base64' ? base64Lines(signature) : signature);
  return {
    headers: [['Content-Type', `multipart/signed; protocol="application/pkcs7-signature"; micalg=${formatDigest(signer.digest, compat)}; boundary="${boundary}"`]],
    body: joinParts([signedBytes, signaturePart], boundary),
  };
}

export function multipart(type: string, parts: Buffer[]): OutgoingEntity {
  const boundary = newBoundary();
  return { headers: [['Content-Type', `${type}; boundary="${boundary}"`]], body: joinParts(parts, boundary) };
}

function joinParts(parts: Buffer[], boundary: string): Buffer {
  return Buffer.concat([
    ...parts.flatMap((part) => [Buffer.from(`--${boundary}\r\n`), part, Buffer.from('\r\n')]),
    Buffer.from(`--${boundary}--\r\n`),
  ]);
}

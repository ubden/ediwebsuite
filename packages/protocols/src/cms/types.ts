/** Contract of the CMS module (RFC 5652, RFC 3274). AS2 and OFTP2 both build on it. */
import type { KeyObject } from 'node:crypto';

export type DigestName = 'sha1' | 'sha256' | 'sha384' | 'sha512';
export type ContentCipher = '3des-cbc' | 'aes128-cbc' | 'aes192-cbc' | 'aes256-cbc';
/** What `decrypt` can read. AES-GCM is not written: products disagree about the CMS structure for it. */
export type ReadableCipher = ContentCipher | 'aes128-gcm' | 'aes192-gcm' | 'aes256-gcm';

/** A certificate (DER) with its private key. */
export interface Identity {
  cert: Uint8Array;
  key: KeyObject;
}

export interface SignOptions {
  digest: DigestName;
  /** true = content travels inside the CMS object (OFTP2), false = detached (AS2). */
  encapsulate: boolean;
  /** Extra certificates to embed (chain). */
  chain?: Uint8Array[];
  /** Leave out the RFC 6211 attribute, some peers reject it. Default: it is left out. */
  algorithmProtection?: boolean;
}

export interface VerifyOptions {
  /** Needed when the signature is detached. */
  content?: Uint8Array;
  /**
   * Certificates accepted as signer (exact match), or as issuer of the signer.
   * Verification fails when the signer matches none of them.
   */
  trusted: Uint8Array[];
}

export interface VerifyResult {
  ok: boolean;
  /** Stable code for the user interface, only when ok is false. */
  error?: 'malformed' | 'digest-mismatch' | 'signature-invalid' | 'signer-untrusted' | 'signer-missing' | 'unsupported-algorithm';
  detail?: string;
  /** Encapsulated content, or the content passed in. */
  content?: Uint8Array;
  signer?: Uint8Array;
  digest?: DigestName;
  signingTime?: Date;
}

export interface CmsModule {
  sign(content: Uint8Array, signer: Identity, options: SignOptions): Uint8Array;
  verify(cms: Uint8Array, options: VerifyOptions): VerifyResult;
  /** RSAES-PKCS1-v1_5 key transport, which AS2 and OFTP2 cipher suites 01-06 use. */
  encrypt(content: Uint8Array, recipients: Uint8Array[], cipher: ContentCipher): Uint8Array;
  /** Throws CmsError('decryption-failed') when no identity fits. */
  decrypt(cms: Uint8Array, identities: Identity[]): { content: Uint8Array; cipher: ReadableCipher };
  compress(content: Uint8Array): Uint8Array;
  /** maxBytes protects against decompression bombs. */
  decompress(cms: Uint8Array, maxBytes?: number): Uint8Array;
}

export class CmsError extends Error {
  readonly code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = 'CmsError';
    this.code = code;
  }
}

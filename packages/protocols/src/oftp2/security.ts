/** File security, signed receipts and session authentication on top of the CMS module (RFC 5024 sections 4.2.3, 5.3.13, 6). */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { CmsModule, ContentCipher, DigestName, Identity, VerifyResult } from '../cms/types.ts';
import { transferForm } from './data.ts';
import { fileKey, sizeInBlocks } from './file.ts';
import type { FilePolicy, OftpReceipt, VirtualFileInfo } from './types.ts';

/**
 * 01 and 02 are defined in RFC 5024 section 10.2, 03 to 06 in the Odette guideline OP08 v2.4. All use RSA with
 * PKCS#1 v1.5. 07 to 10 (SHA-3, OAEP) are left out: their exact definition is not confirmed by a public source.
 */
export const CIPHER_SUITES: Readonly<Record<number, { cipher: ContentCipher; digest: DigestName }>> = {
  1: { cipher: '3des-cbc', digest: 'sha1' },
  2: { cipher: 'aes256-cbc', digest: 'sha1' },
  3: { cipher: '3des-cbc', digest: 'sha256' },
  4: { cipher: 'aes256-cbc', digest: 'sha256' },
  5: { cipher: '3des-cbc', digest: 'sha512' },
  6: { cipher: 'aes256-cbc', digest: 'sha512' },
};

export class OftpSecurityError extends Error {
  readonly code: 'cipher-suite' | 'nothing-to-do';
  constructor(code: 'cipher-suite' | 'nothing-to-do', message: string) {
    super(message);
    this.name = 'OftpSecurityError';
    this.code = code;
  }
}

function suite(number: number): { cipher: ContentCipher; digest: DigestName } {
  const s = CIPHER_SUITES[number];
  if (!s) throw new OftpSecurityError('cipher-suite', `Cipher suite ${String(number).padStart(2, '0')} is not supported`);
  return s;
}

// ---------------------------------------------------------------- files

export interface SealOptions {
  cipherSuite: number;
  sign?: Identity;
  compress?: boolean;
  /** Certificates of the recipients. */
  encryptFor?: Uint8Array[];
}

/** The SFID attributes that describe a sealed file. Spread them over the result of `describeFile`. */
export type SealedAttributes = Pick<VirtualFileInfo, 'size' | 'originalSize' | 'security' | 'cipherSuite' | 'compressed' | 'enveloped'>;

/**
 * Signs, compresses and encrypts, in this order (RFC 5024 section 6.1). Each step is optional. A V file must already
 * have its record lengths in front of the records, which is the normal form of V content in this module.
 */
export function sealFile(cms: CmsModule, content: Uint8Array, options: SealOptions): { content: Uint8Array; attributes: SealedAttributes } {
  const { sign, compress = false, encryptFor = [] } = options;
  if (!sign && !compress && !encryptFor.length) throw new OftpSecurityError('nothing-to-do', 'Neither signature, compression nor encryption is asked for');
  // Compression alone needs no suite.
  const s = sign || encryptFor.length || options.cipherSuite ? suite(options.cipherSuite) : null;
  let out = content;
  if (sign) out = cms.sign(out, sign, { digest: s!.digest, encapsulate: true });
  if (compress) out = cms.compress(out);
  if (encryptFor.length) out = cms.encrypt(out, encryptFor, s!.cipher);
  return {
    content: out,
    attributes: {
      size: sizeInBlocks(out.length),
      originalSize: sizeInBlocks(content.length),
      security: (encryptFor.length ? 1 : 0) + (sign ? 2 : 0),
      cipherSuite: options.cipherSuite,
      compressed: compress,
      enveloped: true,
    },
  };
}

export interface FileKeys {
  /** Own identities that may decrypt. Give the old and the new one during a certificate change. */
  own: Identity[];
  /** Certificates of the partner (or of its CA) that may have signed. */
  trusted: Uint8Array[];
  /** Limit for the decompressed size. Default: the limit of the CMS module. */
  maxBytes?: number;
}

export type OpenFileResult =
  | { ok: true; content: Uint8Array; signer?: Uint8Array; signingTime?: Date }
  | {
    ok: false;
    step: 'decrypt' | 'decompress' | 'verify';
    /** Reason for EFNA, when the file is opened within the session. */
    fileReason: 21 | 22 | 23;
    /** Reason for a NERP, when it is opened afterwards. */
    nerpReason: 31 | 32 | 33;
    code: string;
    detail: string;
  };

/** Decrypts, decompresses and verifies what SFID announced. A missing signature or encryption is a failure. */
export function openFile(cms: CmsModule, content: Uint8Array, file: VirtualFileInfo, keys: FileKeys): OpenFileResult {
  const fail = (step: 'decrypt' | 'decompress' | 'verify', code: string, detail: string): OpenFileResult => ({
    ok: false,
    step,
    ...(step === 'verify' ? { fileReason: 21, nerpReason: 31 } as const
      : step === 'decrypt' ? { fileReason: 22, nerpReason: 33 } as const
        : { fileReason: 23, nerpReason: 32 } as const),
    code,
    detail,
  });
  const problem = (e: unknown): [string, string] => {
    const code = (e as { code?: unknown }).code;
    return [typeof code === 'string' ? code : 'malformed', e instanceof Error ? e.message : String(e)];
  };
  let out = content;
  if (file.security & 1) {
    try {
      out = cms.decrypt(out, keys.own).content;
    } catch (e) {
      return fail('decrypt', ...problem(e));
    }
  }
  if (file.compressed) {
    try {
      out = keys.maxBytes === undefined ? cms.decompress(out) : cms.decompress(out, keys.maxBytes);
    } catch (e) {
      return fail('decompress', ...problem(e));
    }
  }
  if (!(file.security & 2)) return { ok: true, content: out };
  let v: VerifyResult;
  try {
    v = cms.verify(out, { trusted: keys.trusted });
  } catch (e) {
    return fail('verify', ...problem(e));
  }
  if (!v.ok || !v.content) return fail('verify', v.error ?? 'malformed', v.detail ?? 'The signature is not valid');
  return { ok: true, content: v.content, ...(v.signer && { signer: v.signer }), ...(v.signingTime && { signingTime: v.signingTime }) };
}

/** Compares the announcement in SFID with the agreement. Returns the SFNA reason, or null when the file is welcome. */
export function checkFilePolicy(file: VirtualFileInfo, policy: FilePolicy = {}): { reason: number; text: string } | null {
  const encrypted = (file.security & 1) !== 0;
  const signed = (file.security & 2) !== 0;
  const suites = (policy.cipherSuites ?? [1, 2, 3, 4, 5, 6]).filter((n) => CIPHER_SUITES[n]);
  if (encrypted && policy.encryption === 'no') return { reason: 16, text: 'Encrypted file not allowed' };
  if (!encrypted && policy.encryption === 'require') return { reason: 17, text: 'Unencrypted file not allowed' };
  if (file.compressed && policy.compression === 'no') return { reason: 18, text: 'Compression not allowed' };
  if (signed && policy.signature === 'no') return { reason: 19, text: 'Signed file not allowed' };
  if (!signed && policy.signature === 'require') return { reason: 20, text: 'Unsigned file not allowed' };
  if ((encrypted || signed) && !suites.includes(file.cipherSuite)) return { reason: 15, text: `Cipher suite ${String(file.cipherSuite).padStart(2, '0')} not supported` };
  return null;
}

// ---------------------------------------------------------------- receipts

/**
 * Hash of the transmitted file for a signed receipt: of the CMS object when the file is secured, not of the original.
 * The algorithm comes from the cipher suite in SFID. For a plain V file the length octets are left out, because they
 * are not transmitted. RFC 5024 does not say this explicitly (unverified against another product).
 */
export async function hashTransmittedFile(
  file: VirtualFileInfo, content: Uint8Array | AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
): Promise<Uint8Array> {
  const hash = createHash(suite(file.cipherSuite).digest);
  const chunks = content instanceof Uint8Array ? [content] : content;
  if (transferForm(file) !== 'V') {
    for await (const chunk of chunks) hash.update(chunk);
    return new Uint8Array(hash.digest());
  }
  let prefix = 0;
  let length = 0;
  let left = 0;
  for await (const chunk of chunks) {
    for (let i = 0; i < chunk.length;) {
      if (left === 0) {
        length = (length << 8) | chunk[i++]!;
        if (++prefix === 2) {
          left = length;
          prefix = 0;
          length = 0;
        }
        continue;
      }
      const n = Math.min(left, chunk.length - i);
      hash.update(chunk.subarray(i, i + n));
      i += n;
      left -= n;
    }
  }
  return new Uint8Array(hash.digest());
}

/** Does the sender want a signed receipt that this module can create? If not, RFC 5024 asks for an unsigned one. */
export const wantsSignedReceipt = (file: VirtualFileInfo): boolean => file.signedReceipt && CIPHER_SUITES[file.cipherSuite] !== undefined;

const NOTHING = new Uint8Array(0);

/**
 * The octets under the signature: DSN DATE TIME DEST ORIG [CREA] HSH, each with its padding (RFC 5024 sections 5.3.13
 * and 5.3.14). DEST is the originator of the file.
 */
export function receiptSignedOctets(receipt: OftpReceipt): Uint8Array {
  const { file } = receipt;
  const text = file.name.padEnd(26) + file.date + file.time + file.originator.padEnd(25) + file.destination.padEnd(25)
    + (receipt.kind === 'NERP' ? receipt.creator.padEnd(25) : '');
  return Buffer.concat([Buffer.from(text, 'latin1'), receipt.hash]);
}

export interface ReceiptInput {
  /** The received file with the attributes of its SFID. */
  file: VirtualFileInfo;
  /** Absent: EERP. Present: NERP with this reason, see `NERP_REASONS`. */
  failure?: { reason: number; text?: string; /** Default: the destination of the file. */ creator?: string };
  /** Signs when the sender asked for it. Without it, or when the suite is unknown, the receipt stays unsigned. */
  signer?: { cms: CmsModule; identity: Identity; /** Result of `hashTransmittedFile`. */ hash: Uint8Array };
}

export function createReceipt(input: ReceiptInput): OftpReceipt {
  const { file, failure, signer } = input;
  const receipt: OftpReceipt = {
    kind: failure ? 'NERP' : 'EERP',
    file: { name: file.name, date: file.date, time: file.time, originator: file.originator, destination: file.destination, user: file.user },
    creator: failure ? failure.creator ?? file.destination : '',
    reason: failure?.reason ?? 0,
    reasonText: failure?.text ?? '',
    hash: NOTHING,
    signature: NOTHING,
  };
  if (signer && wantsSignedReceipt(file)) {
    receipt.hash = signer.hash;
    receipt.signature = signer.cms.sign(receiptSignedOctets(receipt), signer.identity, { digest: suite(file.cipherSuite).digest, encapsulate: true });
  }
  return receipt;
}

export type ReceiptCheck =
  | { ok: true; signed: boolean; signer?: Uint8Array; signingTime?: Date }
  | {
    ok: false;
    /**
     * wrong-file: answers another file. unsigned: a signature was asked for and is missing (RFC 5024 leaves it to the
     * application whether to accept that). content-mismatch: the signature belongs to another receipt.
     * hash-mismatch: the partner received other octets than we sent. Everything else comes from the CMS module.
     */
    code: 'wrong-file' | 'unsigned' | 'content-mismatch' | 'hash-mismatch' | NonNullable<VerifyResult['error']>;
    detail: string;
  };

/** Checks a received EERP or NERP against the file that was sent. */
export function verifyReceipt(
  cms: CmsModule, receipt: OftpReceipt, sent: { file: VirtualFileInfo; /** `hashTransmittedFile` of what was sent. */ hash?: Uint8Array; trusted: Uint8Array[] },
): ReceiptCheck {
  const no = (code: Extract<ReceiptCheck, { ok: false }>['code'], detail: string): ReceiptCheck => ({ ok: false, code, detail });
  if (fileKey(receipt.file) !== fileKey(sent.file)) return no('wrong-file', `The receipt is for ${receipt.file.name} ${receipt.file.date} ${receipt.file.time}`);
  if (receipt.signature.length === 0) {
    return sent.file.signedReceipt ? no('unsigned', 'A signed receipt was requested, this one has no signature') : { ok: true, signed: false };
  }
  const v = cms.verify(receipt.signature, { trusted: sent.trusted });
  if (!v.ok || !v.content) return no(v.error ?? 'malformed', v.detail ?? 'The signature is not valid');
  if (Buffer.compare(v.content, receiptSignedOctets(receipt)) !== 0) return no('content-mismatch', 'The signed fields differ from the fields of the receipt');
  if (!sent.hash || !sameSecret(sent.hash, receipt.hash)) return no('hash-mismatch', 'The hash in the receipt is not the hash of the file that was sent');
  return { ok: true, signed: true, ...(v.signer && { signer: v.signer }), ...(v.signingTime && { signingTime: v.signingTime }) };
}

// ---------------------------------------------------------------- session authentication

const CHALLENGE_LENGTH = 20;

export const sameSecret = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && timingSafeEqual(a, b);
const digest = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

/** Both ends of a TCP connection as `address:port`, seen from this side. */
export interface ConnectionEnds {
  local: string;
  remote: string;
}

/**
 * The challenges that sessions of this process have sent and not yet settled.
 *
 * AUCH and AURP do not name the parties or the session, so whoever answers a challenge is a decryption service for
 * the peer (RFC 5024 erratum 9305). When this process serves several stations, an attacker could log in to station A
 * as station B, hand the challenge of A to B in a second connection, and return the answer of B in the first. Hence
 * a challenge of ours, encrypted the same way or again, is only answered at the other end of the connection on which
 * it was sent (the stations really talk to each other), or when TLS has proved who the peer is.
 *
 * A challenge that another party has created cannot be recognised. Against that only the TLS certificate helps, see
 * `SessionAuthentication.requireTlsBinding`. Share one registry between all clients and listeners.
 */
export class ChallengeRegistry {
  readonly #open = new Map<string, ConnectionEnds | undefined>();

  create(cms: CmsModule, peerCertificate: Uint8Array, options: { cipherSuite?: number | undefined; connection?: ConnectionEnds | undefined } = {}):
    { envelope: Uint8Array; matches(response: Uint8Array): boolean; settle(): void } {
    const secret = randomBytes(CHALLENGE_LENGTH);
    const envelope = cms.encrypt(secret, [peerCertificate], suite(options.cipherSuite ?? 2).cipher);
    const keys = [digest(secret), digest(envelope)];
    for (const k of keys) this.#open.set(k, options.connection);
    let open = true;
    return {
      envelope,
      matches: (response) => open && sameSecret(secret, response),
      settle: () => {
        open = false;
        for (const k of keys) this.#open.delete(k);
      },
    };
  }

  /** The response to a challenge of the peer, or why it is not given. `bound`: TLS has proved who the peer is. */
  answer(cms: CmsModule, envelope: Uint8Array, own: Identity[], options: { connection?: ConnectionEnds | undefined; bound?: boolean } = {}):
    { ok: true; response: Uint8Array } | { ok: false; code: 'replay' | 'failed'; detail: string } {
    const relayed = (octets: Uint8Array): boolean => {
      const key = digest(octets);
      if (options.bound || !this.#open.has(key)) return false;
      const sent = this.#open.get(key);
      const here = options.connection;
      return !sent || !here || sent.local !== here.remote || sent.remote !== here.local;
    };
    const replay = { ok: false, code: 'replay', detail: 'The peer presented a challenge that this system has sent on another connection' } as const;
    if (relayed(envelope)) return replay;
    let secret: Uint8Array;
    try {
      secret = cms.decrypt(envelope, own).content;
    } catch (e) {
      return { ok: false, code: 'failed', detail: `The challenge cannot be decrypted: ${e instanceof Error ? e.message : String(e)}` };
    }
    if (secret.length !== CHALLENGE_LENGTH) return { ok: false, code: 'failed', detail: `The challenge has ${secret.length} octets instead of ${CHALLENGE_LENGTH}` };
    return relayed(secret) ? replay : { ok: true, response: secret };
  }

  /** Challenges that wait for their response. */
  get size(): number {
    return this.#open.size / 2;
  }
}

/** Used when no other registry is given, so that all sessions of a process protect each other. */
export const sharedChallenges = new ChallengeRegistry();

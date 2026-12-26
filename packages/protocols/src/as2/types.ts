import type { ContentCipher, DigestName, Identity, ReadableCipher } from '../cms/types.ts';

export type HeadersInput = Record<string, string | string[] | undefined>;

/** Message Integrity Check: base64 of the hash. */
export interface Mic { digest: DigestName; value: string }

/** Settings for partners whose software deviates. The defaults follow the RFCs. */
export interface As2Compat {
  /** How digests are written: `sha-256` (RFC 5751, default) or `sha256` (older). Both are always read. SHA-1 is `sha1`, as RFC 4130 says. */
  digestStyle?: 'sha-256' | 'sha256';
  /** Transfer encoding of the payload. `base64` only for partners that damage binary parts. Default `binary`. */
  payloadEncoding?: 'binary' | 'base64';
  /** Transfer encoding of the signature. Default `base64`. */
  signatureEncoding?: 'base64' | 'binary';
  /** Repeat Content-Transfer-Encoding as an HTTP header. */
  transferEncodingHeader?: boolean;
  /** Write the RFC 6211 attribute into signatures. IBM Sterling rejects it. Default false. */
  algorithmProtection?: boolean;
  /** false: calculate the MIC of received messages over the bytes as they came, without fixing line ends. Default true. */
  canonicalizeMic?: boolean;
}

export type MdnMode = 'none' | 'sync' | 'async';

export interface As2MessageInput {
  from: string;
  to: string;
  payload: Uint8Array;
  filename?: string;
  /** Default `application/EDIFACT`. */
  contentType?: string;
  subject?: string;
  /** With or without angle brackets. Default: a new one. */
  messageId?: string;
  sign?: { identity: Identity; digest: DigestName; chain?: Uint8Array[] };
  encrypt?: { recipients: Uint8Array[]; cipher: ContentCipher };
  /** Never both, RFC 5402 forbids it. */
  compress?: 'before-signing' | 'after-signing';
  mdn?: {
    signed?: boolean;
    /** Digests offered for the MIC. The one of the signature is always offered first. */
    digests?: DigestName[];
    /** Asks for an asynchronous MDN to this URL. */
    asyncUrl?: string;
    /** Value of Disposition-Notification-To. Receivers only look whether it exists. */
    notifyTo?: string;
  };
  compat?: As2Compat;
}

/** Ready for HTTP POST. Store headers and body: a resend must repeat them byte by byte. */
export interface As2Message {
  headers: Record<string, string>;
  body: Buffer;
  messageId: string;
  mic: Mic;
  /** The same check with other digests, because some receivers choose their own. Give them to `parseMdn`. */
  mics: Mic[];
  mdnMode: MdnMode;
  from: string;
  to: string;
}

export interface MdnRequest {
  requested: boolean;
  signed: boolean;
  /** In the order of the sender's preference, only those we know. */
  digests: DigestName[];
  /** How the sender writes them. Some programs compare the MIC together with the name of the digest, letter by letter. */
  digestNames?: Partial<Record<DigestName, string>>;
  /** Present: the MDN has to be sent there, in a connection of its own. */
  asyncUrl?: string;
}

/** Why a message was refused. `code` for the user interface, `disposition` for the MDN. */
export interface As2Problem {
  code: string;
  detail: string;
  disposition: Disposition;
}

export interface Disposition {
  status: 'processed' | 'failed';
  modifier?: 'error' | 'failure' | 'warning';
  /** For instance `decryption-failed`. */
  text?: string;
}

export interface As2ParseOptions {
  /** Own certificates with keys, current and previous. */
  identities?: Identity[];
  /** Certificates of the partner, or the CA that issues them. */
  trusted?: Uint8Array[];
  requireSigned?: boolean;
  requireEncrypted?: boolean;
  /** Limit for decompressed contents, default 512 MB. */
  maxBytes?: number;
  compat?: As2Compat;
}

/** What the HTTP headers alone tell. Enough to find the partner before the body is opened. */
export interface As2Envelope {
  from: string;
  to: string;
  messageId: string;
  subject?: string;
  mdnRequest: MdnRequest;
  /** AS2-From and Message-ID, the key for duplicate detection. */
  dedupKey: string;
}

export interface As2Attachment { filename?: string; contentType: string; content: Buffer }

export interface As2Received extends As2Envelope {
  /** Only set when there is no error. */
  payload?: Buffer;
  /** Safe as a file name, without any path. */
  filename?: string;
  /** Lower case, without parameters. */
  contentType?: string;
  /** Further parts of a multipart payload (RFC 6362). */
  attachments: As2Attachment[];
  signed: boolean;
  encrypted: boolean;
  compressed: boolean;
  signer?: Uint8Array;
  signingTime?: Date;
  digest?: DigestName;
  cipher?: ReadableCipher;
  mic?: Mic;
  error?: As2Problem;
}

/** Codes: see the table in the README. */
export class As2Error extends Error {
  readonly code: string;
  readonly detail: string;
  /** Sending the same message again later makes sense. */
  readonly retryable: boolean;
  /** HTTP status, only for `http-status` and `http-redirect`. */
  readonly status?: number;
  constructor(code: string, detail: string, more: { retryable?: boolean; status?: number; cause?: unknown } = {}) {
    super(detail, more.cause === undefined ? undefined : { cause: more.cause });
    this.name = 'As2Error';
    this.code = code;
    this.detail = detail;
    this.retryable = more.retryable ?? false;
    if (more.status !== undefined) this.status = more.status;
  }
}

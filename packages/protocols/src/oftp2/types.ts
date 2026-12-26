/** Configuration, storage interface, results and trace events of the OFTP2 module. */
import type { CmsModule, Identity } from '../cms/types.ts';
import type { Capability, FileFormat, OftpLevel } from './codec.ts';
import type { FilePosition } from './data.ts';

// ---------------------------------------------------------------- files

/** Name, date, time, originator and destination identify a file for ever (RFC 5024 section 1.5.2). */
export interface FileKey {
  /** Virtual file name, up to 26 characters. It may contain `/` and `..`: never use it as a path. */
  name: string;
  /** CCYYMMDD */
  date: string;
  /** HHMMSScccc, cccc is a counter 0001 to 9999. */
  time: string;
  /** Odette ID of the party that created the file (SFID, not SSID). */
  originator: string;
  /** Odette ID of the final recipient. */
  destination: string;
}

/** The attributes of a file in SFID. For the form of the content see `data.ts`. */
export interface VirtualFileInfo extends FileKey {
  user: string;
  format: FileFormat;
  /** F: length of each record. V: longest record. U and T: 0. */
  recordLength: number;
  /** Transmitted size in 1024 octet blocks, rounded up. */
  size: number;
  /** Size before signing, compressing and encrypting, 0 = unknown. */
  originalSize: number;
  /** 0 none, 1 encrypted, 2 signed, 3 encrypted and signed. */
  security: number;
  /** 0 none, 1 to 6 see `CIPHER_SUITES`. Also names the hash of a signed receipt. */
  cipherSuite: number;
  compressed: boolean;
  /** The content is a CMS object. */
  enveloped: boolean;
  signedReceipt: boolean;
  /** UTF-8, up to 999 octets. Many partners put the real file name here. */
  description: string;
}

/** EERP (positive) or NERP (negative) for one file. */
export interface OftpReceipt {
  kind: 'EERP' | 'NERP';
  /** The file it answers, with originator and destination as in the SFID. The wire format swaps them, this does not. */
  file: FileKey & { user: string };
  /** NERP: who created it. */
  creator: string;
  /** NERP reason, see `NERP_REASONS`. 0 for EERP. */
  reason: number;
  reasonText: string;
  /** Hash of the transmitted file, only in signed receipts. */
  hash: Uint8Array;
  /** CMS SignedData, empty when unsigned. */
  signature: Uint8Array;
}

export interface OutgoingFile {
  type: 'file';
  /** Identifies the item in `outgoingResult`. */
  id: string;
  file: VirtualFileInfo;
  /** Offer to restart here (records or 1024 octet blocks), from an earlier `interrupted` result. */
  restartAt?: number;
  /**
   * The transmitted content (for a secured file: the CMS object) from `offset` on. For V files `offset` is always 0,
   * the session skips the records itself.
   */
  open(offset: number): AsyncIterable<Uint8Array> | Iterable<Uint8Array>;
}
export interface OutgoingReceipt {
  type: 'receipt';
  id: string;
  receipt: OftpReceipt;
}
export type OutgoingItem = OutgoingFile | OutgoingReceipt;

export type OutgoingResult =
  /** The peer confirmed: EFPA for a file, RTR for a receipt. */
  | { status: 'sent' }
  /**
   * The peer refused the file. `retry` comes from SFNA; EFNA has no such field, there it is undefined.
   * `local` = never sent, because this session cannot carry it (for example a signed file at level 4).
   */
  | { status: 'rejected'; phase: 'start' | 'end' | 'local'; reason: number; text: string; retry?: boolean }
  /**
   * The session ended first. Offer `restartAt` next time. `uncertain` = everything was sent and only the answer is
   * missing: the peer may have the file already and then refuses it as duplicate (13), which means it arrived.
   */
  | { status: 'interrupted'; restartAt: number; uncertain: boolean };

export type OpenResult =
  | { accept: true; sink: IncomingSink; /** What is kept of an earlier attempt, at most `offeredRestart` units. */ restart?: FilePosition }
  | { accept: false; /** SFNA reason, see `FILE_REASONS`. */ reason: number; text?: string; retry: boolean };

export type CommitResult =
  | { ok: true; /** Ask for the turn (EFPA CD=Y), for example to send the EERP at once. */ requestTurn?: boolean }
  | { ok: false; /** EFNA reason. */ reason: number; text?: string };

export interface IncomingSink {
  /** Appends content. The next chunk is only requested when the promise is done. */
  write(chunk: Uint8Array): Promise<void> | void;
  /**
   * The file is complete and all counts are right. It must be stored durably BEFORE this returns, because EFPA
   * follows and the sender may then delete its copy.
   */
  commit(): Promise<CommitResult> | CommitResult;
  /** The transfer failed. With `keep`, cut the stored part to `keep.bytes` and remember `keep.units` for a restart. */
  abort(keep: FilePosition | null): Promise<void> | void;
}

// ---------------------------------------------------------------- storage

export interface CallingPeer {
  sessionId: string;
  /** DER, null without TLS or without a client certificate. Nobody has verified it yet. */
  certificate: Uint8Array | null;
}

export interface NextContext {
  /** False when the peer cannot receive files in this session, or this side may not send. */
  files: boolean;
  /** Negotiated level: 4 has no security, no compression, no descriptions and no signed receipts. */
  level: OftpLevel;
  /** IDs this session has dealt with. Leave them out, also a file that the peer wants to get later. */
  attempted: ReadonlySet<string>;
}

/**
 * Everything the protocol needs from the application. Calls of one session never overlap. Several sessions with the
 * same partner can run at once, so `nextOutgoing` must hand an item to one session only until its result is known.
 * A method that throws ends the session with ESID 99 (openIncoming: refuses the file with a retry, commit: EFNA 12).
 */
export interface OftpStore {
  /**
   * Responder: who calls? `ssid` has no trailing spaces. `peer.certificate` is what the caller presented in the TLS
   * handshake: an application that binds a partner to its certificate only when there is one sets `tlsCertificates` then.
   */
  findPartner(ssid: string, peer: CallingPeer): Promise<OftpPartnerConfig | null> | OftpPartnerConfig | null;
  /** A file is offered. Refuse duplicates with reason 13, unknown destinations with 02 and so on. */
  openIncoming(partner: OftpPartnerConfig, file: VirtualFileInfo, offeredRestart: number): Promise<OpenResult> | OpenResult;
  /** The next file or receipt for this partner, or null. Receipts first, they are small and awaited. */
  nextOutgoing(partner: OftpPartnerConfig, context: NextContext): Promise<OutgoingItem | null> | OutgoingItem | null;
  outgoingResult(partner: OftpPartnerConfig, item: OutgoingItem, result: OutgoingResult): Promise<void> | void;
  /**
   * An EERP or NERP arrived. It is confirmed with RTR when this returns, so store it durably first.
   * It is not verified yet: see `verifyReceipt`.
   */
  receipt(partner: OftpPartnerConfig, receipt: OftpReceipt): Promise<void> | void;
}

// ---------------------------------------------------------------- partners

export interface SessionParameters {
  /** Highest level to offer. Default 5. */
  level?: OftpLevel;
  /** Lowest level to accept. Default 4. */
  minLevel?: OftpLevel;
  /** Largest data exchange buffer, 128 to 99999. Default 4096. */
  bufferSize?: number;
  /** Data buffers before the listener has to answer, 1 to 999. Default 99. */
  credit?: number;
  /** Offer buffer compression. Default false. */
  compression?: boolean;
  /** Offer restart. Default true. */
  restart?: boolean;
  /** S = send files only, R = receive files only, B = both. Receipts always go both ways. Default B. */
  capability?: Capability;
  /** SSIDUSER, 8 characters. */
  user?: string;
  /** Accept and send any printable ASCII in names, user data and passwords. Outside of the RFC. Default false. */
  relaxedText?: boolean;
}

/** no = refuse, allow = accept both, require = refuse files without. */
export type Requirement = 'no' | 'allow' | 'require';

/** What incoming files must look like. Checked before the store sees them. */
export interface FilePolicy {
  encryption?: Requirement;
  signature?: Requirement;
  compression?: 'no' | 'allow';
  /** Accepted cipher suites. Default 1 to 6. */
  cipherSuites?: number[];
}

/** Session authentication of RFC 5024 section 4.2.3 (SECD, AUCH, AURP). */
export interface SessionAuthentication {
  /** Own certificate and private key, they decrypt the challenge of the peer. */
  own: Identity[];
  /** Certificate of the peer that the own challenge is encrypted for. */
  peerCertificate: Uint8Array;
  /** Decides the cipher of the challenge. Default 2 (AES-256). */
  cipherSuite?: number;
  /**
   * Refuse the authentication when the TLS certificate of the peer does not identify the partner (see
   * `OftpPartnerConfig.tlsCertificates`). Only this stops an attacker from relaying the challenge of a third party
   * (RFC 5024 erratum 9305). Default false, the session log then carries the warning `auth-not-bound-to-tls`.
   */
  requireTlsBinding?: boolean;
}

export interface OftpPartnerConfig {
  /** Identifies the partner in the application, returned in results and trace events. */
  id: string;
  /** SSIDCODE of the peer. Files may carry other IDs in SFID. */
  remoteSsid: string;
  /** Password that the peer sends. */
  remotePassword: string;
  localSsid: string;
  /** Password that we send. */
  localPassword: string;
  session?: SessionParameters;
  /** Present = authentication is required (SSIDAUTH=Y), absent = not used. RFC 5024 does not allow anything between. */
  authentication?: SessionAuthentication;
  policy?: FilePolicy;
  /** The peer must present one of these certificates (DER) in the TLS handshake. */
  tlsCertificates?: Uint8Array[];
}

export interface OftpTimers {
  /** DNS and TCP connection. Default 15 s. */
  connectMs?: number;
  /** TLS handshake. Default 15 s. */
  tlsMs?: number;
  /** Longest wait for the next command, and for the peer to take our data. Default 90 s. */
  inactivityMs?: number;
  /** Wait for the peer to close the connection after ESID. Default 3 s. */
  closeMs?: number;
}

// ---------------------------------------------------------------- results and trace

/** The steps a user can see when a connection is made or tested. */
export type OftpStep = 'config' | 'dns' | 'tcp' | 'tls' | 'ssid' | 'auth' | 'file' | 'receipt' | 'end';

/** Stable codes for the reason a session ended. The user interface translates them. */
export type OftpEndCode =
  | 'normal'
  // before OFTP
  | 'config-invalid' | 'dns-failed' | 'tcp-refused' | 'tcp-timeout' | 'tcp-failed' | 'tls-timeout' | 'tls-untrusted'
  | 'tls-expired' | 'tls-host-name' | 'tls-client-certificate' | 'tls-failed'
  // decided by this side
  | 'unknown-partner' | 'wrong-password' | 'incompatible' | 'authentication-mismatch' | 'authentication-failed'
  | 'authentication-replay' | 'tls-binding' | 'protocol-violation' | 'unknown-command' | 'invalid-field' | 'buffer-size'
  | 'timeout' | 'busy' | 'shutdown' | 'cancelled' | 'storage-failed' | 'internal'
  // decided by the peer or the network
  | 'peer-ended' | 'connection-lost';

/** What both sides agreed on with their SSIDs. */
export interface AgreedParameters {
  level: OftpLevel;
  bufferSize: number;
  credit: number;
  compression: boolean;
  restart: boolean;
  authentication: boolean;
  /** This side may send files. */
  sendFiles: boolean;
  receiveFiles: boolean;
}

export interface OftpSessionResult {
  ok: boolean;
  code: OftpEndCode;
  /** Who ended the session. */
  origin: 'local' | 'peer' | 'network';
  /** The step that failed, `end` when everything went well. */
  step: OftpStep;
  /** ESID reason that was sent or received, null when the session ended without one. */
  reason: number | null;
  /** Technical detail in English, or the text of the peer. Never contains passwords or keys. */
  detail: string;
  partnerId: string | null;
  sessionId: string;
  filesSent: number;
  filesReceived: number;
  /** Files refused by either side. */
  filesRejected: number;
  receiptsSent: number;
  receiptsReceived: number;
  /** null when the session ended before both SSIDs were exchanged. */
  agreed: AgreedParameters | null;
  /** Certificate of the peer (DER), also when it was not trusted: a user may want to look at it and accept it. */
  peerCertificate: Uint8Array | null;
}

export interface OftpTraceEvent {
  at: Date;
  sessionId: string;
  partnerId: string | null;
  role: 'initiator' | 'responder';
  step: OftpStep;
  level: 'info' | 'warning' | 'error';
  /** `command` for protocol commands, otherwise a stable code such as `tls-connected` or `restart-agreed`. */
  code: string;
  direction?: 'in' | 'out';
  /** SSRM, SSID, ... DATA and CDT only with `TraceOptions.data`. */
  command?: string;
  /** Command fields with their RFC names, or details of the event. Secrets are masked. */
  fields?: Record<string, string | number | boolean>;
  /** English, technical. */
  detail?: string;
  /** Hex of the exchange buffer when `TraceOptions.raw` is on. Password and challenge response are masked. */
  raw?: string;
}

export interface TraceOptions {
  onTrace?: (event: OftpTraceEvent) => void;
  /** Add the raw octets of each command, for comparing with the log of another product. */
  raw?: boolean;
  /** One event for every DATA and CDT command. Without it, a `progress` event per second. */
  data?: boolean;
}

/** Needed for session authentication, signed receipts and secured files. */
export interface CryptoOptions {
  cms?: CmsModule;
}

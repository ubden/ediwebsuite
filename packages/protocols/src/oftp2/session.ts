/**
 * One ODETTE-FTP session over a connected stream (RFC 5024 sections 4 and 9), for both roles.
 *
 * The protocol is strictly half-duplex, so the session is one sequential task: it sends, waits for the one answer
 * that the state allows, and treats everything else as a protocol violation. An ESID, a lost connection, a timeout
 * or a request to stop ends every wait at once by throwing SessionEnd.
 */
import { randomUUID } from 'node:crypto';
import type { Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import {
  commandName, decodeCommand, describeCommand, encodeCommand, maskSecrets, OftpCodecError,
  type CommandName, type EerpCommand, type EsidCommand, type NerpCommand, type OftpCommand, type OftpLevel, type SfidCommand,
  type SsidCommand,
} from './codec.ts';
import { BLOCK, ContentAssembler, DataEncoder, decodeData, MAX_V_RECORD, transferForm, type ContentProblem, type FilePosition } from './data.ts';
import { Deframer, frame, OftpFramingError } from './framing.ts';
import { trimTrailingSpaces } from './odette-id.ts';
import { FILE_REASONS, fileReasonKey, nerpReasonKey, sessionReasonKey } from './reasons.ts';
import { checkFilePolicy, sameSecret, sharedChallenges, type ChallengeRegistry, type ConnectionEnds } from './security.ts';
import { errorCode, tlsEndCode, validityProblem } from './tls.ts';
import { emitTrace } from './trace.ts';
import type {
  AgreedParameters, CommitResult, CryptoOptions, OftpEndCode, OftpPartnerConfig, OftpReceipt, OftpSessionResult, OftpStep, OftpStore,
  OftpTimers, OftpTraceEvent, OpenResult, OutgoingFile, OutgoingItem, OutgoingReceipt, OutgoingResult, SessionParameters, TraceOptions,
  VirtualFileInfo,
} from './types.ts';

export const DEFAULT_TIMERS: Required<OftpTimers> = { connectMs: 15_000, tlsMs: 15_000, inactivityMs: 90_000, closeMs: 3_000 };

export interface SessionOptions extends TraceOptions, CryptoOptions {
  role: 'initiator' | 'responder';
  /** Connected, for TLS after the handshake. The session owns it and closes it. */
  socket: Duplex;
  store: OftpStore;
  /** Initiator only. The responder asks the store. */
  partner?: OftpPartnerConfig;
  /** Used where the partner has no own value. */
  defaults?: SessionParameters;
  timers?: OftpTimers;
  sessionId?: string;
  /** The connection is TLS. Only changes how a lost connection is explained. */
  tls?: boolean;
  /** Certificate that the peer presented in the TLS handshake (DER). */
  peerCertificate?: Uint8Array | null;
  /** Responder: tell the peer to come back later (ESID 08). */
  busy?: boolean;
  challenges?: ChallengeRegistry;
}

const PARAMETERS = {
  level: 5, minLevel: 4, bufferSize: 4096, credit: 99, compression: false, restart: true, capability: 'B', user: '', relaxedText: false,
} as const satisfies Required<SessionParameters>;

/** Received commands are held back up to this size, then the socket is paused. */
const INBOX_LIMIT = 256 * 1024;
/** Content is read and written in pieces of this size. */
const SLICE = 64 * 1024;
const PROGRESS_MS = 1000;

/** Ends the session from any depth. */
class SessionEnd extends Error {
  readonly code: OftpEndCode;
  readonly origin: 'local' | 'peer' | 'network';
  /** ESID reason to send, or the one received. null: no ESID. */
  readonly reason: number | null;
  /** What the peer is told. The message itself stays on this side. */
  readonly peerText: string;
  readonly step: OftpStep | undefined;
  constructor(code: OftpEndCode, origin: 'local' | 'peer' | 'network', reason: number | null, detail: string, more: { peerText?: string; step?: OftpStep } = {}) {
    super(detail);
    this.name = 'SessionEnd';
    this.code = code;
    this.origin = origin;
    this.reason = reason;
    this.peerText = more.peerText ?? detail;
    this.step = more.step;
  }
}
/** The content to send does not fit its description, or cannot be read. */
class LocalContentError extends Error {}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const violation = (detail: string): SessionEnd => new SessionEnd('protocol-violation', 'local', 2, detail);

const STEP_OF: Partial<Record<CommandName, OftpStep>> = {
  SSRM: 'ssid', SSID: 'ssid', SECD: 'auth', AUCH: 'auth', AURP: 'auth', EERP: 'receipt', NERP: 'receipt', RTR: 'receipt', CD: 'end', ESID: 'end',
};

/** Compares both SSIDs. Pure, so that a parameter form can use it as well. */
export function negotiate(own: SsidCommand, minLevel: number, peer: SsidCommand):
  { ok: true; agreed: AgreedParameters } | { ok: false; code: OftpEndCode; reason: number; detail: string; step: OftpStep } {
  const level = Math.min(own.level, peer.level);
  if (level < minLevel || (level !== 4 && level !== 5)) {
    return { ok: false, code: 'incompatible', reason: 10, step: 'ssid', detail: `The peer offers protocol level ${peer.level}, needed is ${minLevel} or higher` };
  }
  if (own.capability === peer.capability && own.capability !== 'B') {
    return { ok: false, code: 'incompatible', reason: 10, step: 'ssid', detail: `Both sides can only ${own.capability === 'S' ? 'send' : 'receive'} files` };
  }
  if (own.authentication !== peer.authentication) {
    const detail = own.authentication ? 'Session authentication is required on this side, the peer does not use it'
      : 'The peer requires session authentication, it is not configured on this side';
    // Reason 12 does not exist before OFTP 2.0.
    return { ok: false, code: 'authentication-mismatch', reason: level === 5 ? 12 : 10, step: 'auth', detail };
  }
  return {
    ok: true,
    agreed: {
      level,
      bufferSize: Math.min(own.bufferSize, peer.bufferSize),
      credit: Math.min(own.credit, peer.credit),
      compression: own.compression && peer.compression,
      restart: own.restart && peer.restart,
      authentication: own.authentication,
      sendFiles: own.capability !== 'R' && peer.capability !== 'S',
      receiveFiles: own.capability !== 'S' && peer.capability !== 'R',
    },
  };
}

export class OftpSession {
  readonly id: string;
  readonly #o: SessionOptions;
  readonly #socket: Duplex;
  readonly #timers: Required<OftpTimers>;
  readonly #challenges: ChallengeRegistry;
  readonly #connection: ConnectionEnds | undefined;

  // input
  readonly #deframer = new Deframer();
  #inbox: Buffer[] = [];
  #inboxBytes = 0;
  #inputError: OftpFramingError | null = null;
  #discard = false;
  /** Set when the connection can no longer be used. */
  #gone: { error?: Error } | null = null;
  #closed = false;
  #stop: SessionEnd | null = null;
  #wake: (() => void) | null = null;

  // state
  #partner: OftpPartnerConfig | null;
  #level: OftpLevel;
  #relaxed: boolean;
  #agreed: AgreedParameters | null = null;
  #step: OftpStep = 'ssid';
  /** The peer has shown that it speaks OFTP. Before that no ESID is sent. */
  #greeted: boolean;
  /** The peer is the speaker and no file is open, so it may end the session. */
  #peerMayEnd = false;
  #finishing = false;
  readonly #attempted = new Set<string>();
  readonly #counts = { filesSent: 0, filesReceived: 0, filesRejected: 0, receiptsSent: 0, receiptsReceived: 0 };

  constructor(options: SessionOptions) {
    if (options.role === 'initiator' && !options.partner) throw new TypeError('The initiator needs a partner');
    this.#o = options;
    this.id = options.sessionId ?? randomUUID();
    this.#socket = options.socket;
    this.#timers = { ...DEFAULT_TIMERS, ...options.timers };
    this.#partner = options.partner ?? null;
    this.#challenges = options.challenges ?? sharedChallenges;
    this.#connection = connectionEnds(options.socket);
    const parameters = { ...PARAMETERS, ...options.defaults, ...options.partner?.session };
    this.#relaxed = parameters.relaxedText;
    this.#level = parameters.level;
    this.#greeted = options.role === 'responder';
    this.#attach();
  }

  /** Ends the session with ESID as soon as it waits for something. */
  abort(code: OftpEndCode = 'cancelled', reason = 99, detail = 'Stopped by the operator'): void {
    this.#stop ??= new SessionEnd(code, 'local', reason, detail);
    this.#notify();
  }

  /** Lets the file in progress finish, offers no more, and ends normally if the peer cooperates. */
  finishSoon(): void {
    this.#finishing = true;
  }

  /** Runs the whole session. Never throws. */
  async run(): Promise<OftpSessionResult> {
    let end: SessionEnd;
    try {
      if (this.#o.role === 'initiator') await this.#startAsInitiator();
      else await this.#startAsResponder();
      await this.#converse();
      end = new SessionEnd('normal', 'local', 0, '');
    } catch (e) {
      end = e instanceof SessionEnd ? e : new SessionEnd('internal', 'local', 99, message(e), { peerText: 'Internal error' });
    }
    const ok = end.reason === 0 && (end.origin === 'local' || this.#peerMayEnd);
    const step = ok ? 'end' : end.step ?? this.#step;
    if (!ok) {
      this.#trace({
        step, level: 'error', code: end.code, detail: end.message,
        ...(end.reason !== null && { fields: { origin: end.origin, reason: end.reason, reasonKey: sessionReasonKey(end.reason) } }),
      });
    }
    await this.#close(end);
    this.#trace({ step: 'end', level: 'info', code: 'session-ended', fields: { ok, ...this.#counts } });
    return {
      ok,
      code: ok ? 'normal' : end.code,
      origin: end.origin,
      step,
      reason: end.reason,
      detail: ok ? '' : end.message,
      partnerId: this.#partner?.id ?? null,
      sessionId: this.id,
      ...this.#counts,
      agreed: this.#agreed,
      peerCertificate: this.#o.peerCertificate ?? null,
    };
  }

  // -------------------------------------------------------------- start of session

  async #startAsInitiator(): Promise<void> {
    const partner = this.#partner!;
    const { ssid, minLevel } = this.#ownSsid(partner);
    this.#checkTlsBinding(partner);
    await this.#expect('SSRM');
    this.#greeted = true;
    await this.#send(ssid);
    const peer = await this.#expect('SSID');
    if (peer.level < 5) this.#level = 4;
    this.#checkIdentity(partner, peer);
    if (peer.level > ssid.level) throw new SessionEnd('incompatible', 'local', 10, `The peer answered level ${ssid.level} with the higher level ${peer.level}`);
    this.#agree(ssid, minLevel, peer);
    if (peer.bufferSize > ssid.bufferSize || peer.credit > ssid.credit) {
      this.#trace({ step: 'ssid', level: 'warning', code: 'answer-not-negotiated', detail: 'The peer answered with a larger buffer or credit than offered, the smaller values are used' });
    }
    if (!this.#agreed!.authentication) return;
    this.#startAuthentication(partner);
    await this.#send({ cmd: 'SECD' });
    await this.#answerChallenge(partner);
    await this.#expect('SECD');
    await this.#challengePeer(partner);
    this.#trace({ step: 'auth', level: 'info', code: 'authenticated' });
  }

  async #startAsResponder(): Promise<void> {
    await this.#send({ cmd: 'SSRM' });
    const peer = await this.#expect('SSID');
    // The peer reads our ESID in the layout of the level it has offered.
    this.#level = peer.level >= 5 ? 5 : 4;
    if (this.#o.busy) throw new SessionEnd('busy', 'local', 8, 'Too many sessions at the moment', { peerText: 'Resources not available, please try again later' });
    const partner = await this.#ask('findPartner', () => this.#o.store.findPartner(peer.code, { sessionId: this.id, certificate: this.#o.peerCertificate ?? null }));
    if (!partner) throw new SessionEnd('unknown-partner', 'local', 3, `There is no partner with the SSID '${peer.code}'`, { peerText: 'User code not known' });
    this.#partner = partner;
    this.#checkIdentity(partner, peer);
    this.#checkTlsBinding(partner);
    const { ssid, minLevel } = this.#ownSsid(partner);
    // The answer names what is left of our own abilities (RFC 5024 section 3.2.1).
    if (ssid.capability === 'B' && peer.capability !== 'B') ssid.capability = peer.capability === 'S' ? 'R' : 'S';
    this.#agree(ssid, minLevel, peer);
    const { level, bufferSize, credit, compression, restart, authentication } = this.#agreed!;
    this.#level = level;
    this.#relaxed = partner.session?.relaxedText ?? this.#relaxed;
    await this.#send({ ...ssid, level, bufferSize, credit, compression, restart });
    if (!authentication) return;
    this.#startAuthentication(partner);
    await this.#expect('SECD');
    await this.#challengePeer(partner);
    await this.#send({ cmd: 'SECD' });
    await this.#answerChallenge(partner);
    this.#trace({ step: 'auth', level: 'info', code: 'authenticated' });
  }

  #ownSsid(partner: OftpPartnerConfig): { ssid: SsidCommand; minLevel: number } {
    const p = { ...PARAMETERS, ...this.#o.defaults, ...partner.session };
    const authentication = partner.authentication !== undefined;
    if (authentication && !this.#o.cms) {
      throw new SessionEnd('config-invalid', 'local', 99, 'Session authentication needs the CMS module', { peerText: 'Authentication not available', step: 'config' });
    }
    return {
      minLevel: p.minLevel,
      ssid: {
        cmd: 'SSID',
        level: p.level,
        code: partner.localSsid,
        password: partner.localPassword,
        bufferSize: p.bufferSize,
        capability: p.capability,
        compression: p.compression,
        restart: p.restart,
        specialLogic: false,
        credit: p.credit,
        authentication,
        user: p.user,
      },
    };
  }

  #agree(own: SsidCommand, minLevel: number, peer: SsidCommand): void {
    const n = negotiate(own, minLevel, peer);
    if (!n.ok) throw new SessionEnd(n.code, 'local', n.reason, n.detail, { step: n.step });
    this.#agreed = n.agreed;
    this.#trace({ step: 'ssid', level: 'info', code: 'parameters-agreed', fields: { ...n.agreed } });
  }

  #checkIdentity(partner: OftpPartnerConfig, peer: SsidCommand): void {
    if (peer.code !== trimTrailingSpaces(partner.remoteSsid)) {
      throw new SessionEnd('unknown-partner', 'local', 3, `The peer calls itself '${peer.code}', expected is '${trimTrailingSpaces(partner.remoteSsid)}'`, { peerText: 'User code not known' });
    }
    const padded = (s: string): Buffer => Buffer.from(trimTrailingSpaces(s).padEnd(8), 'latin1');
    if (!sameSecret(padded(peer.password), padded(partner.remotePassword))) {
      throw new SessionEnd('wrong-password', 'local', 4, 'The peer sent another password than the one configured', { peerText: 'Invalid password' });
    }
  }

  #boundToTls(partner: OftpPartnerConfig): boolean {
    const presented = this.#o.peerCertificate;
    return !!presented && partner.tlsCertificates?.some((c) => Buffer.compare(c, presented) === 0) === true;
  }

  #checkTlsBinding(partner: OftpPartnerConfig): void {
    const required = partner.tlsCertificates !== undefined || partner.authentication?.requireTlsBinding === true;
    if (!required) return;
    if (this.#boundToTls(partner)) {
      const problem = validityProblem(this.#o.peerCertificate!);
      if (problem) throw new SessionEnd('tls-expired', 'local', this.#level === 5 ? 12 : 10, problem, { peerText: 'TLS certificate is not valid at the moment', step: 'tls' });
      return;
    }
    const detail = this.#o.peerCertificate ? 'The TLS certificate of the peer is not one of those configured for this partner'
      : 'The peer presented no TLS certificate, but this partner must have one';
    throw new SessionEnd('tls-binding', 'local', this.#level === 5 ? 12 : 10, detail, { peerText: 'TLS certificate does not belong to the user code', step: 'tls' });
  }

  #startAuthentication(partner: OftpPartnerConfig): void {
    this.#step = 'auth';
    if (this.#boundToTls(partner)) return;
    this.#trace({
      step: 'auth', level: 'warning', code: 'auth-not-bound-to-tls',
      detail: 'No TLS certificate of the peer is bound to this partner, so a third party could relay the challenge (RFC 5024 erratum 9305)',
    });
  }

  /** Sends AUCH and checks AURP. */
  async #challengePeer(partner: OftpPartnerConfig): Promise<void> {
    const { peerCertificate, cipherSuite } = partner.authentication!;
    let challenge: ReturnType<ChallengeRegistry['create']>;
    try {
      challenge = this.#challenges.create(this.#o.cms!, peerCertificate, { cipherSuite, connection: this.#connection });
    } catch (e) {
      throw new SessionEnd('authentication-failed', 'local', 11, `No challenge can be created with the certificate of the partner: ${message(e)}`, { peerText: 'Authentication failed' });
    }
    try {
      await this.#send({ cmd: 'AUCH', challenge: challenge.envelope });
      const { response } = await this.#expect('AURP');
      if (!challenge.matches(response)) {
        throw new SessionEnd('authentication-failed', 'local', 11, 'The response is wrong: the peer does not have the private key of the configured certificate', { peerText: 'Invalid challenge response' });
      }
    } finally {
      challenge.settle();
    }
  }

  /** Waits for AUCH and sends AURP. */
  async #answerChallenge(partner: OftpPartnerConfig): Promise<void> {
    const { challenge } = await this.#expect('AUCH');
    const a = this.#challenges.answer(this.#o.cms!, challenge, partner.authentication!.own, { connection: this.#connection, bound: this.#boundToTls(partner) });
    if (!a.ok) {
      throw new SessionEnd(a.code === 'replay' ? 'authentication-replay' : 'authentication-failed', 'local', 11, a.detail, { peerText: 'Challenge not accepted' });
    }
    await this.#send({ cmd: 'AURP', response: a.response });
  }

  // -------------------------------------------------------------- turns

  /** Speaker and listener take turns until this side may end the session. */
  async #converse(): Promise<void> {
    let speaker = this.#o.role === 'initiator';
    // ESID 00 is allowed only right after a CD that this side did not ask for, and CD is not allowed there. This is
    // what prevents endless changes of direction (RFC 5024 sections 3.3.4.2 and 3.4.1).
    let mayEnd = false;
    for (;;) {
      if (speaker) {
        if (await this.#speak(mayEnd)) return;
      } else {
        mayEnd = (await this.#listen()) === 'unsolicited';
      }
      speaker = !speaker;
    }
  }

  /** Sends all that is waiting. Returns true when the session is to end, false when the turn was handed over. */
  async #speak(mayEnd: boolean): Promise<boolean> {
    const { sendFiles, level } = this.#agreed!;
    let untouched = true;
    while (!this.#finishing) {
      const item = await this.#ask('nextOutgoing', () => this.#o.store.nextOutgoing(this.#partner!, { files: sendFiles, level, attempted: this.#attempted }));
      if (!item) break;
      if (this.#attempted.has(item.id)) {
        this.#trace({ step: item.type, level: 'warning', code: 'item-repeated', detail: `The store returned item ${item.id} a second time, the rest has to wait for the next session` });
        break;
      }
      this.#attempted.add(item.id);
      this.#step = item.type;
      const outcome = item.type === 'file' ? await this.#sendFile(item) : await this.#sendReceipt(item);
      if (outcome !== 'nothing') untouched = false;
      if (outcome === 'turn') break;
    }
    this.#step = 'end';
    if (mayEnd && untouched) return true;
    await this.#send({ cmd: 'CD' });
    return false;
  }

  /** Serves the speaker until it hands over the turn. `solicited`: we asked for it with EFPA. */
  async #listen(): Promise<'solicited' | 'unsolicited'> {
    for (;;) {
      this.#step = 'end';
      this.#peerMayEnd = true;
      const c = await this.#expect('SFID', 'EERP', 'NERP', 'CD');
      this.#peerMayEnd = false;
      if (c.cmd === 'CD') return 'unsolicited';
      if (c.cmd !== 'SFID') {
        await this.#receiveReceipt(c);
      } else if (await this.#receiveFile(c)) {
        // The peer should hand over the turn now. If it ends the session instead, nothing is lost.
        this.#step = 'end';
        this.#peerMayEnd = true;
        await this.#expect('CD');
        this.#peerMayEnd = false;
        return 'solicited';
      }
    }
  }

  // -------------------------------------------------------------- sending

  async #sendFile(item: OutgoingFile): Promise<'nothing' | 'sent' | 'turn'> {
    const file: VirtualFileInfo = item.file.format === 'U' || item.file.format === 'T' ? { ...item.file, recordLength: 0 } : item.file;
    // A position behind the end can only come from a file that was replaced since: start again.
    const plausible = transferForm(file) !== 'U' || (item.restartAt ?? 0) <= file.size;
    const offered = this.#agreed!.restart && plausible ? item.restartAt ?? 0 : 0;
    const sfid: SfidCommand = { cmd: 'SFID', ...file, restart: offered };
    let problem = this.#cannotSend(file);
    let wire: Buffer = Buffer.alloc(0);
    if (!problem) {
      try {
        wire = encodeCommand(sfid, this.#level, { relaxedText: this.#relaxed });
      } catch (e) {
        problem = { reason: 99, text: message(e) };
      }
    }
    if (problem) {
      this.#counts.filesRejected++;
      this.#trace({ step: 'file', level: 'error', code: 'file-not-sendable', fields: { name: file.name, reason: problem.reason }, detail: problem.text });
      await this.#report(item, { status: 'rejected', phase: 'local', ...problem, retry: false });
      return 'nothing';
    }
    if (file.description && this.#level === 4) {
      this.#trace({ step: 'file', level: 'warning', code: 'description-dropped', detail: 'OFTP 1.4 has no file description' });
    }

    const progress = { units: offered, complete: false };
    let answer: { result: OutgoingResult; octets: number; turn: boolean };
    try {
      answer = await this.#transmit(item, file, sfid, wire, progress);
    } catch (e) {
      if (e instanceof LocalContentError) {
        await this.#report(item, { status: 'rejected', phase: 'local', reason: 12, text: e.message, retry: false });
        throw new SessionEnd('storage-failed', 'local', 99, `${file.name}: ${e.message}`, { peerText: 'The file cannot be read' });
      }
      await this.#quietly('outgoingResult', () => this.#o.store.outgoingResult(this.#partner!, item, { status: 'interrupted', restartAt: progress.units, uncertain: progress.complete }));
      throw e;
    }
    const { result, octets, turn } = answer;
    if (result.status === 'rejected') {
      this.#counts.filesRejected++;
      this.#trace({ step: 'file', level: 'warning', code: 'file-refused-by-peer', fields: { name: file.name, reason: result.reason, reasonKey: fileReasonKey(result.reason) }, detail: result.text });
    } else {
      this.#counts.filesSent++;
      this.#trace({ step: 'file', level: 'info', code: 'file-sent', fields: { name: file.name, octets } });
    }
    await this.#report(item, result);
    return turn ? 'turn' : 'sent';
  }

  /** Why this session cannot carry the file. Not every problem has a fitting reason code, the text explains it. */
  #cannotSend(file: VirtualFileInfo): ContentProblem | null {
    if (!this.#agreed!.sendFiles) return { reason: 14, text: 'The peer does not receive files in this session' };
    if (this.#level === 4) {
      if (file.security !== 0 || file.compressed || file.enveloped) return { reason: 15, text: 'Signed, encrypted or compressed files need OFTP 2.0, the peer speaks 1.4' };
      if (file.signedReceipt) return { reason: 15, text: 'Signed receipts need OFTP 2.0, the peer speaks 1.4' };
    }
    if (file.cipherSuite === 0 && (file.security !== 0 || file.signedReceipt)) return { reason: 15, text: 'Security and signed receipts need a cipher suite' };
    return recordLengthProblem(file);
  }

  async #transmit(item: OutgoingFile, file: VirtualFileInfo, sfid: SfidCommand, wire: Buffer, progress: { units: number; complete: boolean }):
    Promise<{ result: OutgoingResult; octets: number; turn: boolean }> {
    this.#traceCommand('out', sfid, wire);
    await this.#write([wire]);
    const start = await this.#expect('SFPA', 'SFNA');
    if (start.cmd === 'SFNA') {
      return { result: { status: 'rejected', phase: 'start', reason: start.reason, text: start.text, retry: start.retry }, octets: 0, turn: false };
    }
    if (start.restart > sfid.restart) throw violation(`SFPA restarts at ${start.restart}, but only ${sfid.restart} was offered`);
    progress.units = start.restart;
    if (start.restart > 0) this.#trace({ step: 'file', level: 'info', code: 'restart-agreed', fields: { name: file.name, position: start.restart } });
    const totals = await this.#sendContent(item, file, start.restart, progress);
    await this.#send({ cmd: 'EFID', ...totals });
    progress.complete = true;
    const end = await this.#expect('EFPA', 'EFNA');
    if (end.cmd === 'EFNA') return { result: { status: 'rejected', phase: 'end', reason: end.reason, text: end.text }, octets: totals.bytes, turn: false };
    return { result: { status: 'sent' }, octets: totals.bytes, turn: end.changeDirection };
  }

  async #sendContent(item: OutgoingFile, file: VirtualFileInfo, from: number, progress: { units: number }): Promise<{ records: number; bytes: number }> {
    const form = transferForm(file);
    const { bufferSize, compression, credit: window } = this.#agreed!;
    let queue: Buffer[] = [];
    let credit = window;
    const encoder = new DataEncoder(bufferSize, compression, (b) => queue.push(b));
    const flush = async (): Promise<void> => {
      for (let at = 0; at < queue.length;) {
        const batch = queue.slice(at, at + Math.min(credit, Math.max(1, Math.floor(INBOX_LIMIT / bufferSize))));
        if (this.#o.data) for (const b of batch) this.#traceData('out', b.length);
        await this.#write(batch);
        at += batch.length;
        credit -= batch.length;
        if (credit === 0) {
          // Also after the last buffer: EFID must not be sent while the credit is used up (RFC 5024 section 9.11.3).
          await this.#expect('CDT');
          credit = window;
        } else if (this.#inbox.length) {
          await this.#expect();
        }
      }
      queue = [];
    };

    const unit = form === 'F' ? file.recordLength : BLOCK;
    let units = form === 'V' ? 0 : from;
    let bytes = form === 'V' ? 0 : from * unit;
    /** F: octets missing in the open record. V: the same, or -1 while the length is read. */
    let left = form === 'F' ? unit : -1;
    let prefix: number[] = [];
    const report = this.#progress(file.name);

    for await (const slice of readSlices(item, form === 'V' ? 0 : bytes)) {
      if (form === 'U') {
        encoder.write(slice);
        bytes += slice.length;
      } else {
        for (let i = 0; i < slice.length;) {
          if (left < 0) {
            prefix.push(slice[i++]!);
            if (prefix.length < 2) continue;
            left = prefix[0]! * 256 + prefix[1]!;
            prefix = [];
            if (left > file.recordLength) throw new LocalContentError(`Record ${units + 1} has ${left} octets, the record length is ${file.recordLength}`);
            // An empty record is complete already, even when nothing follows.
            if (left > 0) continue;
          }
          const n = Math.min(left, slice.length - i);
          const send = form === 'F' || units >= from;
          if (send && n > 0) encoder.write(slice.subarray(i, i + n));
          i += n;
          left -= n;
          bytes += n;
          if (left > 0) continue;
          if (send) encoder.endRecord();
          units++;
          left = form === 'F' ? unit : -1;
        }
      }
      // Before sending: the peer can never have more than this, and it names its own position in SFPA.
      progress.units = form === 'U' ? Math.floor(bytes / BLOCK) : units;
      await flush();
      report(bytes);
    }
    if (form === 'U') encoder.endRecord();
    else if (form === 'F' ? left !== unit : left >= 0 || prefix.length) throw new LocalContentError('The last record is incomplete');
    if (units < from) throw new LocalContentError(`The file has ${units} records, the restart position is ${from}`);
    encoder.finish();
    await flush();
    return { records: form === 'U' ? 0 : units, bytes };
  }

  async #sendReceipt(item: OutgoingReceipt): Promise<'nothing' | 'sent'> {
    const command = this.#receiptCommand(item.receipt);
    if (this.#level === 4 && item.receipt.signature.length > 0) {
      this.#trace({ step: 'receipt', level: 'warning', code: 'signature-dropped', detail: 'OFTP 1.4 has no signed receipts, this one is sent without its signature' });
    }
    let wire: Buffer;
    try {
      wire = encodeCommand(command, this.#level, { relaxedText: this.#relaxed });
    } catch (e) {
      this.#trace({ step: 'receipt', level: 'error', code: 'receipt-not-sendable', detail: message(e) });
      await this.#report(item, { status: 'rejected', phase: 'local', reason: 99, text: message(e), retry: false });
      return 'nothing';
    }
    try {
      this.#traceCommand('out', command, wire);
      await this.#write([wire]);
      await this.#expect('RTR');
    } catch (e) {
      await this.#quietly('outgoingResult', () => this.#o.store.outgoingResult(this.#partner!, item, { status: 'interrupted', restartAt: 0, uncertain: true }));
      throw e;
    }
    this.#counts.receiptsSent++;
    await this.#report(item, { status: 'sent' });
    return 'sent';
  }

  #receiptCommand(r: OftpReceipt): EerpCommand | NerpCommand {
    const { file, hash, signature } = r;
    // The receipt travels back, so originator and destination change places.
    const common = { name: file.name, date: file.date, time: file.time, destination: file.originator, originator: file.destination, hash, signature };
    if (r.kind === 'EERP') return { cmd: 'EERP', ...common, user: file.user };
    // Reasons 25 to 36 and 90 came with OFTP 2.0.
    const reason = this.#level === 4 && ((r.reason >= 25 && r.reason <= 36) || r.reason === 90) ? 99 : r.reason;
    return { cmd: 'NERP', ...common, creator: r.creator, reason, text: r.reasonText };
  }

  #report(item: OutgoingItem, result: OutgoingResult): Promise<void> {
    return this.#ask('outgoingResult', () => this.#o.store.outgoingResult(this.#partner!, item, result));
  }

  // -------------------------------------------------------------- receiving

  /** Returns true when the turn was requested with EFPA. */
  async #receiveFile(sfid: SfidCommand): Promise<boolean> {
    this.#step = 'file';
    const agreed = this.#agreed!;
    if (!agreed.receiveFiles) throw violation('SFID received, but this side receives no files in this session');
    if (sfid.restart > 0 && !agreed.restart) throw violation('SFID asks for a restart that was not agreed');
    const { cmd: _, restart: offered, ...file } = sfid;
    if (file.format === 'U' || file.format === 'T') file.recordLength = 0;

    const opened = await this.#open(file, offered);
    if (!opened.accept) {
      await this.#send({ cmd: 'SFNA', reason: this.#fileReason(opened.reason), retry: opened.retry, text: opened.text ?? '' });
      this.#counts.filesRejected++;
      this.#trace({ step: 'file', level: 'warning', code: 'file-refused', fields: { name: file.name, reason: opened.reason, reasonKey: fileReasonKey(opened.reason) }, detail: opened.text ?? '' });
      return false;
    }
    const { sink } = opened;
    const start = opened.restart ?? { units: 0, bytes: 0 };
    const assembler = new ContentAssembler(file, start);
    const traceProgress = this.#progress(file.name);
    let failure: ContentProblem | null = null;
    let credit = agreed.credit;
    let compressionTraced = agreed.compression;
    let settled = false;
    try {
      if (!validStart(file, start, offered)) throw new SessionEnd('storage-failed', 'local', 99, 'openIncoming returned an impossible restart position', { peerText: 'Internal error' });
      await this.#send({ cmd: 'SFPA', restart: start.units });
      if (start.units > 0) this.#trace({ step: 'file', level: 'info', code: 'restart-agreed', fields: { name: file.name, position: start.units } });
      let c = await this.#expect('DATA', 'EFID');
      for (; c.cmd === 'DATA'; c = await this.#expect('DATA', 'EFID')) {
        const data = decodeData(c.payload);
        if (!data) throw new SessionEnd('invalid-field', 'local', 6, 'DATA contains a subrecord that is longer than the buffer');
        if (data.compressed && !compressionTraced) {
          compressionTraced = true;
          this.#trace({ step: 'file', level: 'warning', code: 'compression-not-agreed', detail: 'The peer compresses the buffers without agreement, accepted' });
        }
        const bytes = assembler.add(data);
        if (bytes.length && !failure && !assembler.problem) {
          try {
            await sink.write(bytes);
          } catch (e) {
            // The speaker cannot be interrupted, so the rest is received and dropped. EFNA follows after EFID.
            failure = { reason: 12, text: 'The file cannot be stored' };
            this.#trace({ step: 'file', level: 'error', code: 'write-failed', fields: { name: file.name }, detail: message(e) });
          }
        }
        traceProgress(assembler.userBytes);
        if (--credit === 0) {
          if (this.#inbox.length && commandName(this.#inbox[0]!) === 'DATA') throw violation(`The peer sent more than ${agreed.credit} data buffers without waiting for credit`);
          await this.#send({ cmd: 'CDT' });
          credit = agreed.credit;
        }
      }
      failure ??= assembler.check(c.records, c.bytes);
      settled = true;
      if (failure) await this.#quietly('abort', () => sink.abort(null));
      else {
        const done = await this.#commit(sink.commit.bind(sink));
        if (done.ok) {
          const changeDirection = done.requestTurn === true;
          this.#counts.filesReceived++;
          this.#trace({ step: 'file', level: 'info', code: 'file-received', fields: { name: file.name, octets: c.bytes } });
          await this.#send({ cmd: 'EFPA', changeDirection });
          return changeDirection;
        }
        failure = { reason: done.reason, text: done.text ?? '' };
      }
    } catch (e) {
      const keep = agreed.restart && !failure && !assembler.problem ? assembler.position() : null;
      if (!settled) await this.#quietly('abort', () => sink.abort(keep && keep.units > 0 ? keep : null));
      throw e;
    }
    this.#counts.filesRejected++;
    this.#trace({ step: 'file', level: 'error', code: 'file-refused', fields: { name: file.name, reason: failure.reason, reasonKey: fileReasonKey(failure.reason) }, detail: failure.text });
    await this.#send({ cmd: 'EFNA', reason: this.#fileReason(failure.reason), text: failure.text });
    return false;
  }

  async #open(file: VirtualFileInfo, offered: number): Promise<OpenResult> {
    const refusal = checkFilePolicy(file, this.#partner!.policy) ?? recordLengthProblem(file);
    if (refusal) return { accept: false, ...refusal, retry: false };
    try {
      return await this.#o.store.openIncoming(this.#partner!, file, offered);
    } catch (e) {
      this.#trace({ step: 'file', level: 'error', code: 'store-error', fields: { call: 'openIncoming' }, detail: message(e) });
      return { accept: false, reason: 12, text: 'The file cannot be stored at the moment', retry: true };
    }
  }

  async #commit(commit: () => Promise<CommitResult> | CommitResult): Promise<CommitResult> {
    try {
      return await commit();
    } catch (e) {
      this.#trace({ step: 'file', level: 'error', code: 'store-error', fields: { call: 'commit' }, detail: message(e) });
      return { ok: false, reason: 12, text: 'The file cannot be stored' };
    }
  }

  /** Reasons from 15 on came with OFTP 2.0. */
  #fileReason(reason: number): number {
    return !(reason in FILE_REASONS) || (this.#level === 4 && reason >= 15) ? 99 : reason;
  }

  async #receiveReceipt(c: EerpCommand | NerpCommand): Promise<void> {
    this.#step = 'receipt';
    const receipt: OftpReceipt = {
      kind: c.cmd,
      file: { name: c.name, date: c.date, time: c.time, originator: c.destination, destination: c.originator, user: c.cmd === 'EERP' ? c.user : '' },
      creator: c.cmd === 'NERP' ? c.creator : '',
      reason: c.cmd === 'NERP' ? c.reason : 0,
      reasonText: c.cmd === 'NERP' ? c.text : '',
      hash: c.hash,
      signature: c.signature,
    };
    // Without RTR the peer keeps the receipt and sends it again in the next session.
    await this.#ask('receipt', () => this.#o.store.receipt(this.#partner!, receipt));
    this.#counts.receiptsReceived++;
    this.#trace({
      step: 'receipt', level: c.cmd === 'EERP' ? 'info' : 'warning', code: c.cmd === 'EERP' ? 'eerp-received' : 'nerp-received',
      fields: { name: c.name, signed: c.signature.length > 0, ...(c.cmd === 'NERP' && { reason: c.reason, reasonKey: nerpReasonKey(c.reason) }) },
    });
    await this.#send({ cmd: 'RTR' });
  }

  // -------------------------------------------------------------- store calls

  /** Calls the store. An exception ends the session, its text is not told to the peer. */
  async #ask<T>(call: string, run: () => Promise<T> | T): Promise<T> {
    try {
      return await run();
    } catch (e) {
      throw new SessionEnd('storage-failed', 'local', 99, `${call}: ${message(e)}`, { peerText: 'Internal error' });
    }
  }

  /** For calls on the way out, where the first problem is the one to report. */
  async #quietly(call: string, run: () => Promise<void> | void): Promise<void> {
    try {
      await run();
    } catch (e) {
      this.#trace({ step: this.#step, level: 'error', code: 'store-error', fields: { call }, detail: message(e) });
    }
  }

  // -------------------------------------------------------------- input and output

  #attach(): void {
    const s = this.#socket;
    s.on('data', (chunk: Buffer) => {
      if (this.#discard) return;
      try {
        this.#deframer.push(chunk, (b) => {
          this.#inbox.push(b);
          this.#inboxBytes += b.length;
        });
      } catch (e) {
        this.#inputError = e as OftpFramingError;
        this.#discard = true;
      }
      if (this.#inboxBytes > INBOX_LIMIT) s.pause();
      this.#notify();
    });
    const gone = (error?: Error): void => {
      if (!this.#gone) this.#gone = error ? { error } : {};
      this.#notify();
    };
    s.on('error', (e: Error) => gone(e));
    s.on('end', () => gone());
    s.on('drain', () => this.#notify());
    s.on('close', () => {
      this.#closed = true;
      gone();
    });
  }

  #notify(): void {
    const wake = this.#wake;
    this.#wake = null;
    wake?.();
  }

  /** Waits until `ready`, at most for the inactivity time. */
  async #until(ready: () => boolean): Promise<void> {
    const deadline = Date.now() + this.#timers.inactivityMs;
    for (;;) {
      if (this.#stop) throw this.#stop;
      if (ready()) return;
      if (this.#gone) throw this.#lost(this.#gone.error);
      const left = deadline - Date.now();
      if (left <= 0) {
        const silent = this.#o.role === 'initiator' && !this.#greeted;
        const hint = !silent ? '' : this.#o.tls ? '. The server accepted TLS but sent no ready message' : '. The server sent no ready message, maybe this port expects TLS';
        throw new SessionEnd('timeout', 'local', 9, `No answer from the peer within ${Math.round(this.#timers.inactivityMs / 100) / 10} s${hint}`, { peerText: 'Time out' });
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        this.#wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.#wake = null;
    }
  }

  #lost(error: Error | undefined): SessionEnd {
    const code = errorCode(error);
    if (this.#o.tls && /SSL|TLS/.test(code)) return new SessionEnd(tlsEndCode(code), 'network', null, `TLS error: ${code}`, { step: 'tls' });
    const early = this.#o.role === 'initiator' && !this.#greeted;
    const hint = early ? ' before the ready message. Typical reasons: our IP address is not released, or a TLS client certificate is required' : '';
    return new SessionEnd('connection-lost', 'network', null, `The connection was closed${code ? ` (${code})` : ''}${hint}`);
  }

  async #expect<C extends CommandName>(...allowed: C[]): Promise<Extract<OftpCommand, { cmd: C }>> {
    await this.#until(() => this.#inbox.length > 0 || this.#inputError !== null);
    const buffer = this.#inbox.shift();
    if (!buffer) {
      const e = this.#inputError!;
      const plain = this.#o.role === 'initiator' && !this.#greeted ? '. The server does not speak OFTP on this port' : '';
      throw new SessionEnd(e.esid === 1 ? 'unknown-command' : 'buffer-size', 'local', e.esid, e.message + plain);
    }
    const full = this.#inboxBytes > INBOX_LIMIT;
    this.#inboxBytes -= buffer.length;
    if (full && this.#inboxBytes <= INBOX_LIMIT) this.#socket.resume();

    let command: OftpCommand;
    try {
      command = decodeCommand(buffer, this.#level, { relaxedText: this.#relaxed });
    } catch (e) {
      const esid = commandName(buffer) === 'ESID' ? readDamagedEsid(buffer, this.#level) : null;
      if (!esid) throw this.#unreadable(e, buffer);
      command = esid;
    }
    if (command.cmd === 'DATA') {
      if (this.#agreed && buffer.length > this.#agreed.bufferSize) {
        throw new SessionEnd('buffer-size', 'local', 7, `DATA has ${buffer.length} octets, agreed are at most ${this.#agreed.bufferSize}`);
      }
      if (this.#o.data) this.#traceData('in', buffer.length);
    } else {
      this.#traceCommand('in', command, buffer);
    }
    if (command.cmd === 'ESID') {
      const step: OftpStep | undefined = [11, 12].includes(command.reason) ? 'auth' : [3, 4].includes(command.reason) ? 'ssid' : undefined;
      const text = `The peer ended the session: ${sessionReasonKey(command.reason)} (${String(command.reason).padStart(2, '0')})${command.text ? `, ${command.text}` : ''}`;
      throw new SessionEnd('peer-ended', 'peer', command.reason, text, step ? { step } : {});
    }
    if (!(allowed as CommandName[]).includes(command.cmd)) {
      throw violation(allowed.length ? `Expected ${allowed.join(' or ')}, received ${command.cmd}` : `Received ${command.cmd} while sending data`);
    }
    return command as Extract<OftpCommand, { cmd: C }>;
  }

  #unreadable(e: unknown, buffer: Buffer): SessionEnd {
    if (!(e instanceof OftpCodecError)) return new SessionEnd('internal', 'local', 99, message(e), { peerText: 'Internal error' });
    const name = commandName(buffer);
    this.#trace({
      step: this.#step, level: 'error', code: 'command-unreadable', direction: 'in', detail: e.message,
      ...(name && { command: name }),
      fields: { octets: buffer.length, ...(e.field && { field: e.field }) },
      ...(this.#o.raw && { raw: maskSecrets(buffer).subarray(0, 2048).toString('hex') }),
    });
    return new SessionEnd(e.code === 'unknown-command' ? 'unknown-command' : e.code === 'length' ? 'buffer-size' : 'invalid-field', 'local', e.esid, e.message);
  }

  async #send(command: OftpCommand): Promise<void> {
    let wire: Buffer;
    try {
      wire = encodeCommand(command, this.#level, { relaxedText: this.#relaxed });
    } catch (e) {
      if (command.cmd === 'SSID') throw new SessionEnd('config-invalid', 'local', 99, `Own parameters: ${message(e)}`, { peerText: 'Configuration error', step: 'config' });
      throw e;
    }
    this.#traceCommand('out', command, wire);
    await this.#write([wire]);
  }

  async #write(exchangeBuffers: Buffer[]): Promise<void> {
    if (this.#stop) throw this.#stop;
    if (this.#gone && !this.#inbox.length) throw this.#lost(this.#gone.error);
    if (this.#gone) return; // The peer said something before it left, the next wait reports it.
    this.#socket.cork();
    for (const b of exchangeBuffers) this.#socket.write(frame(b));
    this.#socket.uncork();
    if (this.#socket.writableNeedDrain) await this.#until(() => !this.#socket.writableNeedDrain || this.#inbox.length > 0);
  }

  /** Sends ESID when this side ends the session, and waits a moment for the peer to close the connection. */
  async #close(end: SessionEnd): Promise<void> {
    this.#discard = true;
    this.#inbox = [];
    this.#inboxBytes = 0;
    if (end.origin === 'local' && end.reason !== null && !this.#gone && this.#greeted) {
      const command: EsidCommand = { cmd: 'ESID', reason: end.reason, text: end.reason === 0 ? '' : end.peerText };
      const wire = encodeCommand(command, this.#level);
      this.#traceCommand('out', command, wire);
      this.#socket.write(frame(wire));
    }
    if (this.#closed) return;
    this.#socket.resume();
    this.#socket.end();
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, this.#timers.closeMs);
      this.#socket.once('close', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    this.#socket.destroy();
  }

  // -------------------------------------------------------------- trace

  #trace(event: Omit<OftpTraceEvent, 'at' | 'sessionId' | 'partnerId' | 'role'>): void {
    emitTrace(this.#o, { at: new Date(), sessionId: this.id, partnerId: this.#partner?.id ?? null, role: this.#o.role, ...event });
  }

  #traceCommand(direction: 'in' | 'out', command: OftpCommand, wire: Buffer): void {
    if (!this.#o.onTrace || (command.cmd === 'CDT' && !this.#o.data)) return;
    this.#trace({
      step: STEP_OF[command.cmd] ?? 'file', level: 'info', code: 'command', direction, command: command.cmd,
      fields: describeCommand(command, this.#level),
      ...(this.#o.raw && { raw: maskSecrets(wire).toString('hex') }),
    });
  }

  #traceData(direction: 'in' | 'out', octets: number): void {
    this.#trace({ step: 'file', level: 'info', code: 'command', direction, command: 'DATA', fields: { octets } });
  }

  /** At most one `progress` event per second. */
  #progress(name: string): (octets: number) => void {
    let last = Date.now();
    return (octets) => {
      const now = Date.now();
      if (now - last < PROGRESS_MS) return;
      last = now;
      this.#trace({ step: 'file', level: 'info', code: 'progress', fields: { name, octets } });
    };
  }
}

const recordLengthProblem = (file: VirtualFileInfo): ContentProblem | null => {
  if ((file.format === 'F' || file.format === 'V') && file.recordLength === 0) return { reason: 5, text: `Format ${file.format} needs a record length` };
  if (transferForm(file) === 'V' && file.recordLength > MAX_V_RECORD) return { reason: 5, text: `Records of more than ${MAX_V_RECORD} octets are not supported` };
  return null;
};

const validStart = (file: VirtualFileInfo, start: FilePosition, offered: number): boolean => {
  const form = transferForm(file);
  if (!Number.isSafeInteger(start.units) || start.units < 0 || start.units > offered) return false;
  return form === 'V' ? start.bytes >= 2 * start.units : start.bytes === start.units * (form === 'F' ? file.recordLength : BLOCK);
};

function connectionEnds(socket: Duplex): ConnectionEnds | undefined {
  const { localAddress, localPort, remoteAddress, remotePort } = socket as Partial<Socket>;
  if (!localAddress || !remoteAddress) return undefined;
  // A listener on all addresses sees IPv4 peers as ::ffff:192.0.2.1.
  const end = (address: string, port: number | undefined): string => `${address.replace(/^::ffff:/i, '')}:${port}`;
  return { local: end(localAddress, localPort), remote: end(remoteAddress, remotePort) };
}

/** An ESID in the layout of the other level, or with a broken text: the reason still counts. */
function readDamagedEsid(buffer: Buffer, level: number): EsidCommand | null {
  try {
    return decodeCommand(buffer, level === 5 ? 4 : 5) as EsidCommand;
  } catch {
    const m = /^F([0-9]{2})/.exec(buffer.toString('latin1', 0, 3));
    return m ? { cmd: 'ESID', reason: Number(m[1]), text: '' } : null;
  }
}

async function* readSlices(item: OutgoingFile, offset: number): AsyncGenerator<Uint8Array> {
  try {
    for await (const chunk of item.open(offset)) {
      for (let i = 0; i < chunk.length; i += SLICE) yield chunk.subarray(i, i + SLICE);
    }
  } catch (e) {
    throw new LocalContentError(message(e));
  }
}

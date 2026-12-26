/** Connection test: runs one real session and explains every step. */
import { X509Certificate } from 'node:crypto';
import { runOftpClient, type OftpClientOptions } from './client.ts';
import { encodeCommand, OftpCodecError, type SsidCommand } from './codec.ts';
import { fileKey } from './file.ts';
import { CIPHER_SUITES } from './security.ts';
import type {
  OftpPartnerConfig, OftpReceipt, OftpSessionResult, OftpStep, OftpStore, OftpTraceEvent, OpenResult, OutgoingItem, OutgoingResult, VirtualFileInfo,
} from './types.ts';

export interface PartnerIssue {
  field: 'remoteSsid' | 'remotePassword' | 'localSsid' | 'localPassword' | 'session' | 'authentication' | 'tlsCertificates';
  /** Stable code for the user interface. */
  code: 'required' | 'invalid' | 'certificate-unreadable' | 'cipher-suite' | 'needs-level-5';
  detail: string;
}

/** Finds mistakes in the settings of a partner before a connection is made. */
export function checkPartner(partner: OftpPartnerConfig): PartnerIssue[] {
  const issues: PartnerIssue[] = [];
  const s = partner.session ?? {};
  const probe = (code: string, password: string, more: Partial<SsidCommand>): OftpCodecError | null => {
    try {
      encodeCommand({
        cmd: 'SSID', level: 5, code, password, bufferSize: 4096, capability: 'B', compression: false, restart: true, specialLogic: false,
        credit: 99, authentication: false, user: '', ...more,
      }, 5, { relaxedText: s.relaxedText === true });
      return null;
    } catch (e) {
      if (e instanceof OftpCodecError) return e;
      throw e;
    }
  };
  for (const side of ['remote', 'local'] as const) {
    const ssid = partner[`${side}Ssid`];
    if (!ssid.trim()) issues.push({ field: `${side}Ssid`, code: 'required', detail: 'The Odette ID is empty' });
    else {
      const e = probe(ssid, '', {});
      if (e) issues.push({ field: `${side}Ssid`, code: 'invalid', detail: e.message });
    }
    const e = probe('O', partner[`${side}Password`], {});
    if (e) issues.push({ field: `${side}Password`, code: 'invalid', detail: 'At most 8 characters: upper case letters, digits and / - . & ( )' });
  }
  const e = probe('O', '', {
    level: s.level ?? 5, bufferSize: s.bufferSize ?? 4096, credit: s.credit ?? 99, capability: s.capability ?? 'B', user: s.user ?? '',
  });
  if (e) issues.push({ field: 'session', code: 'invalid', detail: e.message });
  if ((s.minLevel ?? 4) > (s.level ?? 5)) issues.push({ field: 'session', code: 'invalid', detail: 'The lowest level is higher than the highest' });
  const readable = (field: 'authentication' | 'tlsCertificates', der: Uint8Array): void => {
    try {
      new X509Certificate(der);
    } catch {
      issues.push({ field, code: 'certificate-unreadable', detail: 'The certificate cannot be read' });
    }
  };
  const a = partner.authentication;
  if (a) {
    if (!a.own.length) issues.push({ field: 'authentication', code: 'required', detail: 'The own certificate with its private key is missing' });
    readable('authentication', a.peerCertificate);
    if (a.cipherSuite !== undefined && !CIPHER_SUITES[a.cipherSuite]) issues.push({ field: 'authentication', code: 'cipher-suite', detail: `Cipher suite ${a.cipherSuite} is not supported` });
    if (s.level === 4) issues.push({ field: 'authentication', code: 'needs-level-5', detail: 'Session authentication needs OFTP 2.0' });
  }
  for (const c of partner.tlsCertificates ?? []) readable('tlsCertificates', c);
  return issues;
}

export interface OftpProbeOptions extends Omit<OftpClientOptions, 'store'> {
  /** Sends this file as part of the test. Without it, nothing is transferred. */
  testFile?: { file: VirtualFileInfo; content: Uint8Array };
  /**
   * The test talks to a real partner, who may use the occasion to send. Without a store, files are refused with "try
   * again" and receipts are left unconfirmed, so that the partner sends both again later. With the store of the
   * application they are taken in like in any other session.
   */
  store?: OftpStore;
}

export type OftpProbeStepName = Exclude<OftpStep, 'end'>;
export interface OftpProbeStep {
  step: OftpProbeStepName;
  /** skipped = not configured, or not reached because an earlier step failed. */
  status: 'ok' | 'warning' | 'failed' | 'skipped';
  /** Stable code: the end code of the session for a failed step, else the code of the last trace event that matters. */
  code: string;
  detail: string;
  /** ESID or SFNA/EFNA reason, when there is one. */
  reason: number | null;
}

export interface OftpProbeResult {
  /** No step failed. */
  ok: boolean;
  /** Always all steps, in the order in which they run. */
  steps: OftpProbeStep[];
  session: OftpSessionResult;
  trace: OftpTraceEvent[];
}

const STEPS: OftpProbeStepName[] = ['config', 'dns', 'tcp', 'tls', 'ssid', 'auth', 'file', 'receipt'];
const DONE: Partial<Record<OftpProbeStepName, string>> = { dns: 'dns-resolved', tcp: 'tcp-connected', ssid: 'parameters-agreed', auth: 'authenticated' };

class ProbeStore implements OftpStore {
  readonly #real: OftpStore | undefined;
  readonly #item: OutgoingItem | null;
  result: OutgoingResult | null = null;
  answer: OftpReceipt | null = null;
  /** A receipt for another file came in and was not taken. */
  heldBack = false;

  constructor(real: OftpStore | undefined, test: OftpProbeOptions['testFile']) {
    this.#real = real;
    this.#item = test ? { type: 'file', id: 'probe', file: test.file, open: (offset) => [test.content.subarray(offset)] } : null;
  }

  findPartner(): null {
    return null;
  }

  openIncoming(partner: OftpPartnerConfig, file: VirtualFileInfo, offered: number): Promise<OpenResult> | OpenResult {
    return this.#real?.openIncoming(partner, file, offered) ?? { accept: false, reason: 99, text: 'Connection test only, please send again later', retry: true };
  }

  nextOutgoing(_partner: OftpPartnerConfig, context: { attempted: ReadonlySet<string> }): OutgoingItem | null {
    return this.#item && !context.attempted.has(this.#item.id) ? this.#item : null;
  }

  outgoingResult(_partner: OftpPartnerConfig, _item: OutgoingItem, result: OutgoingResult): void {
    this.result = result;
  }

  receipt(partner: OftpPartnerConfig, receipt: OftpReceipt): Promise<void> | void {
    if (this.#item?.type === 'file' && fileKey(receipt.file) === fileKey(this.#item.file)) {
      this.answer = receipt;
      return;
    }
    if (this.#real) return this.#real.receipt(partner, receipt);
    this.heldBack = true;
    throw new Error('Connection test only: the receipt is left to the next session');
  }
}

/** Tests a connection step by step: settings, DNS, TCP, TLS, SSID, authentication and, if wanted, a file with its receipt. */
export async function probeOftp(options: OftpProbeOptions): Promise<OftpProbeResult> {
  const { testFile, store: real, ...client } = options;
  const trace: OftpTraceEvent[] = [];
  const onTrace = (event: OftpTraceEvent): void => {
    trace.push(event);
    options.onTrace?.(event);
  };
  const issues = checkPartner(options.partner);
  const store = new ProbeStore(real, testFile);
  const session: OftpSessionResult = issues.length
    ? {
      ok: false, code: 'config-invalid', origin: 'local', step: 'config', reason: null, detail: issues.map((i) => `${i.field}: ${i.detail}`).join('; '),
      partnerId: options.partner.id, sessionId: options.sessionId ?? '', filesSent: 0, filesReceived: 0, filesRejected: 0, receiptsSent: 0,
      receiptsReceived: 0, agreed: null, peerCertificate: null,
    }
    : await runOftpClient({ ...client, store, onTrace });

  // Leaving a receipt of the partner unconfirmed is the only way to keep it, and ends the session on purpose.
  const fine = session.ok || store.heldBack;
  const reached = fine ? Infinity : session.step === 'end' ? STEPS.length : STEPS.indexOf(session.step);
  const steps = STEPS.map((step, i): OftpProbeStep => {
    const base = { step, detail: '', reason: null };
    const skipped = (code: string): OftpProbeStep => ({ ...base, status: 'skipped', code });
    if (i === reached) return { ...base, status: 'failed', code: session.code, detail: session.detail, reason: session.reason };
    if (i > reached) return skipped('not-reached');
    if (step === 'tls' && !options.tls) return skipped('not-configured');
    if (step === 'auth' && !options.partner.authentication) return skipped('not-configured');
    if (step === 'file' || step === 'receipt') return fileStep(step, store, testFile !== undefined, skipped);
    const events = trace.filter((e) => e.step === step && e.code !== 'command');
    const warning = events.find((e) => e.level === 'warning');
    if (warning) return { ...base, status: 'warning', code: warning.code, detail: warning.detail ?? '' };
    return { ...base, status: 'ok', code: DONE[step] ?? events.at(-1)?.code ?? 'ok' };
  });
  if (session.step === 'end' && !fine) {
    // Everything was done, but the peer did not end the session properly.
    const last = steps.findLast((s) => s.status === 'ok')!;
    Object.assign(last, { status: 'warning', code: session.code, detail: session.detail, reason: session.reason });
  }
  return { ok: steps.every((s) => s.status !== 'failed'), steps, session, trace };
}

function fileStep(step: 'file' | 'receipt', store: ProbeStore, wanted: boolean, skipped: (code: string) => OftpProbeStep): OftpProbeStep {
  const base = { step, detail: '', reason: null };
  if (!wanted) return skipped('not-configured');
  const sent = store.result?.status === 'sent';
  if (step === 'file') {
    if (sent) return { ...base, status: 'ok', code: 'file-sent' };
    const r = store.result;
    return r?.status === 'rejected' ? { step, status: 'failed', code: 'file-refused', detail: r.text, reason: r.reason } : { ...base, status: 'failed', code: 'file-not-sent' };
  }
  if (!sent) return skipped('not-reached');
  const a = store.answer;
  // Many products send the receipt later, in a session of their own.
  if (!a) return { ...base, status: 'warning', code: 'receipt-not-in-session' };
  return a.kind === 'EERP' ? { ...base, status: 'ok', code: 'eerp-received' } : { step, status: 'failed', code: 'nerp-received', detail: a.reasonText, reason: a.reason };
}

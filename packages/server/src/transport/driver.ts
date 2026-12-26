/** What a kind of connection has to be able to do. */
import type { L10n } from '@webedi/core';
import { openSecrets, stamp } from '../context.ts';
import type { Ctx } from '../context.ts';
import { connectionForms } from '../forms/index.ts';
import type { ConnectionKind } from '../forms/index.ts';
import type { Connection, Stored } from '../master.ts';
import type { MessageRow } from '../messages.ts';

export interface JobRow { id: number; kind: 'send' | 'webhook' | 'receipt'; connection_id: number; message_id: number | null; status: string; attempts: number; run_at: string; created_at: string; done_at: string | null; last_error: string | null; data: string }

export type Outcome =
  /** Handed over. `waiting` = a receipt will follow, `delivered` = the partner has confirmed it already. */
  | { ok: true; state: 'sent' | 'waiting' | 'delivered'; text?: string }
  | { ok: false; code: string; detail: string; retry: boolean };

/** A failure with a stable code. `retry: false` = trying again without a change is useless. */
export class TransportError extends Error {
  readonly code: string; readonly retry: boolean;
  constructor(code: string, detail: string, retry = true) { super(detail); this.code = code; this.retry = retry; }
}

export type StepState = 'ok' | 'warning' | 'error';
export interface TestStep { step: string; state: StepState; code: string; detail?: string; /** A value the user can accept, such as the fingerprint of the server. */ offer?: { field: string; value: string }; stepText?: L10n; text?: L10n }
export type Report = (s: TestStep) => void;

/** Secrets are readable in `config`. */
export interface Open { id: number; name: string; kind: ConnectionKind; partnerId?: number; config: Connection; row: Stored<Connection> }

export interface Driver {
  /** Sends the messages of these jobs, all in one session where the protocol allows it. */
  send?(ctx: Ctx, c: Open, jobs: { job: JobRow; message: MessageRow }[]): Promise<Map<number, Outcome>>;
  /** Fetches what is waiting for us. */
  poll?(ctx: Ctx, c: Open): Promise<void>;
  /** Tries every step and reports each one. Throws only for programming errors. */
  test(ctx: Ctx, c: Open, report: Report): Promise<void>;
  /** For connections that notice new files by themselves. Returns the function that stops it. */
  watch?(ctx: Ctx, c: Open, found: () => void): () => void;
}

export function openConnection(ctx: Ctx, row: Stored<Connection>): Open {
  const config = { ...openSecrets(ctx, connectionForms[row.data.kind], row.data) } as Connection;
  return { id: row.id, name: row.data.name, kind: row.data.kind, config, row, ...(row.data.partnerId ? { partnerId: row.data.partnerId } : {}) };
}

export interface LogEntry { session?: string; level: 'info' | 'warning' | 'error'; step: string; code: string; detail?: string }
const kept = 3000;
export function logStep(ctx: Ctx, connectionId: number, e: LogEntry): void {
  const id = ctx.db.insert('connection_log', { connection_id: connectionId, at: stamp(ctx), session: e.session, level: e.level, step: e.step, code: e.code, detail: e.detail?.slice(0, 4000) });
  if (id % 100 === 0) ctx.db.run('DELETE FROM connection_log WHERE connection_id = ? AND id <= (SELECT id FROM connection_log WHERE connection_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?)', connectionId, connectionId, kept);
}

const expired = ['CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID'];
const untrusted = /^(DEPTH_ZERO_|SELF_SIGNED|UNABLE_TO_|CERT_|INVALID_CA|HOSTNAME_MISMATCH|ERR_TLS_CERT)/;
const late = ['ETIMEDOUT', 'ESOCKETTIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'ETIMEOUT', 'ERR_GENERIC_TIMEOUT', 'CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'EHOSTDOWN'];
const lost = ['ECONNRESET', 'EPIPE', 'ECONNABORTED', 'ERR_STREAM_PREMATURE_CLOSE', 'ERR_NOT_CONNECTED', 'NoConnection', 'EConnectionClosed', 'UND_ERR_SOCKET', '421', '426'];

/** Turns errors of Node and of the libraries into our codes. Numbers are answers of an SFTP (2, 3) or FTP server (530, 550). */
export function asTransportError(e: unknown): TransportError {
  if (e instanceof TransportError) return e;
  interface Any { code?: string | number; originalCode?: string; message?: string; level?: string; responseCode?: number; authenticationFailed?: boolean; tlsFailed?: boolean; cause?: { code?: string; message?: string }; errors?: Any[] }
  // A name with several addresses gives an AggregateError without a text, and nodemailer hides the code of the system behind its own.
  const x = e as Any; const codes = [x.code, x.originalCode, x.cause?.code, x.errors?.[0]?.code].filter((c) => c !== undefined).map(String); const code = codes[0] ?? '';
  const detail = x.message || x.errors?.[0]?.message || x.cause?.message || code || String(e);
  const has = (list: string[]): boolean => codes.some((c) => list.includes(c));
  if (has(['ENOTFOUND', 'EAI_AGAIN', 'EDNS'])) return new TransportError('net.dns', detail);
  if (has(['ECONNREFUSED']) || /ECONNREFUSED/.test(detail)) return new TransportError('net.refused', detail);
  if (has(late) || code === '425') return new TransportError('net.timeout', detail);
  if (has(expired)) return new TransportError('net.certificate-expired', detail, false);
  if (has(['ERR_TLS_CERT_ALTNAME_INVALID'])) return new TransportError('net.certificate-host', detail, false);
  if (codes.some((c) => untrusted.test(c)) || /self.signed certificate|unable to (verify|get) .*certificate/i.test(detail)) return new TransportError('net.certificate', detail, false);
  // The words for "not there" and "not allowed" come first: a path may contain any other word.
  if (code === 'ENOENT' || code === '2' || /no such (file|directory)/i.test(detail)) return new TransportError('net.no-folder', detail);
  if (['EACCES', 'EPERM', '3', '553'].includes(code) || (code === '550' && /denied|permi|access|allowed/i.test(detail))) return new TransportError('net.no-access', detail);
  if (code === '550') return new TransportError('net.no-folder', detail);
  if (has(['ENOSPC'])) return new TransportError('net.storage', detail);
  if (has(['EAUTH', 'ENOAUTH', '530']) || x.authenticationFailed || x.level === 'client-authentication' || /authenticat|login|password|credential/i.test(detail)) return new TransportError('net.sign-in', detail, x.responseCode !== undefined && x.responseCode < 500);
  if (codes.some((c) => /^(ERR_SSL_|EPROTO$|ETLS$)/.test(c)) || x.tlsFailed || /wrong version number/i.test(detail)) return new TransportError('net.tls', detail);
  if (/timed? ?out/i.test(detail)) return new TransportError('net.timeout', detail);
  if (code === 'ECONNECTION' && x.responseCode) return new TransportError('net.refused', detail);
  if (has([...lost, 'ECONNECTION']) || /connection (was )?(lost|closed)|closed (the )?connection|FIN packet|socket hang up|no response from server|client is closed|unexpected (end|close)|not connected/i.test(detail)) return new TransportError('net.lost', detail);
  return new TransportError('net.failed', detail);
}

/** `*.edi, VDA*` as a test for file names. */
export function matcher(pattern: unknown): (name: string) => boolean {
  const list = String(pattern ?? '*').split(',').map((p) => p.trim()).filter(Boolean)
    .map((p) => new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')}$`, 'i'));
  return (name) => list.length === 0 || list.some((r) => r.test(name));
}

/** HTTP side of AS2: posting messages and asynchronous MDNs, and reading a request body with a limit. */
import * as http from 'node:http';
import * as https from 'node:https';
import type { LookupFunction } from 'node:net';
import * as tls from 'node:tls';
import { toPem } from '../cert/index.ts';
import type { Identity } from '../cms/types.ts';
import { cleanHeader } from './mime.ts';
import { kindOfAs2, parseMdn, type Mdn, type MdnResult } from './mdn.ts';
import { checkAsyncUrl } from './message.ts';
import { As2Error, type As2Message } from './types.ts';

export interface TlsSettings {
  /** Client certificate for mutual TLS. */
  identity?: Identity;
  /** Issuers of the client certificate. */
  chain?: Uint8Array[];
  /**
   * Certificates to trust in addition to the public CAs: a private CA, or the self-signed certificate of the partner itself.
   * There is no switch to turn the verification off.
   */
  ca?: Uint8Array[];
  /** true: trust `ca` only, not the public CAs. */
  onlyCa?: boolean;
  /** Name expected in the server certificate, when it differs from the host in the URL. */
  servername?: string;
  /** Default TLSv1.2. */
  minVersion?: 'TLSv1.2' | 'TLSv1.3';
}

export interface HttpSettings {
  /** HTTP Basic authentication. */
  auth?: { user: string; password: string };
  tls?: TlsSettings;
  /** Until the connection stands, TLS included. Default 30 s. */
  connectTimeoutMs?: number;
  /** Longest silence on the connection, for instance while the partner writes its MDN. Default 300 s. */
  idleTimeoutMs?: number;
  /** For everything together. Default 30 min. */
  totalTimeoutMs?: number;
  /** Default 4 MB, an MDN has a few KB. */
  maxResponseBytes?: number;
  signal?: AbortSignal;
  /** Replaces the name lookup of Node, for instance to refuse internal addresses. Not asked when the host is an IP address. */
  lookup?: LookupFunction;
}

export interface HttpReply {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  durationMs: number;
  /** `TLSv1.3`, undefined for plain http. */
  tlsVersion?: string;
}

export interface SendResult extends HttpReply {
  /** Only when the message asks for a synchronous MDN. */
  mdn?: MdnResult;
}

export interface SendOptions extends HttpSettings {
  url: string;
  /** Certificates of the partner, for the signature of the MDN. */
  trusted?: Uint8Array[];
  /** Default: true when the message asks for a signed MDN. */
  requireSignedMdn?: boolean;
}

/**
 * Sends a message and, when it asks for a synchronous MDN, reads and checks it. Throws As2Error when the message did not get
 * through. An MDN that says no, or that does not fit, is no exception but `result.mdn.error`.
 */
export async function sendAs2(message: Pick<As2Message, 'headers' | 'body' | 'messageId' | 'mics' | 'mdnMode'>, options: SendOptions): Promise<SendResult> {
  let url: URL;
  try {
    url = new URL(options.url);
  } catch {
    throw new As2Error('url-invalid', `"${options.url}" is not a URL`);
  }
  const reply = await post(url, message.headers, message.body, options);
  const isMdn = kindOfAs2(reply.headers, reply.body) === 'mdn';
  // Some servers send a negative MDN with status 4xx or 5xx. It says more than the number.
  if (!isMdn) checkStatus(reply);
  if (message.mdnMode !== 'sync') return reply;
  return {
    ...reply,
    mdn: parseMdn(reply.headers, reply.body, {
      expected: { messageId: message.messageId, mics: message.mics },
      trusted: options.trusted ?? [],
      requireSigned: options.requireSignedMdn ?? message.headers['Disposition-Notification-Options'] !== undefined,
    }),
  };
}

/**
 * Connection test: a HEAD request with the same TLS checks and the same error codes as a real transfer, but without a message.
 * AS2 servers only have to know POST, so any HTTP status is a good answer.
 */
export async function pingAs2(url: string, settings: HttpSettings = {}): Promise<HttpReply> {
  if (!URL.canParse(url)) throw new As2Error('url-invalid', `"${url}" is not a URL`);
  return post(new URL(url), {}, Buffer.alloc(0), settings, 'HEAD');
}

export interface AsyncMdnOptions extends HttpSettings {
  /** Default: the URL from the request. */
  url?: string;
  /** Second look at the address, which the other side has chosen: return false for hosts that are none of its business. */
  allowUrl?: (url: URL) => boolean;
}

/** Sends an MDN to the address the sender of the message asked for. Answer the HTTP request of the message first. */
export async function sendAsyncMdn(mdn: Pick<Mdn, 'headers' | 'body' | 'asyncUrl'>, options: AsyncMdnOptions = {}): Promise<HttpReply> {
  const url = checkAsyncUrl(options.url ?? mdn.asyncUrl ?? '', options.allowUrl);
  const reply = await post(url, mdn.headers, mdn.body, options);
  checkStatus(reply);
  return reply;
}

function checkStatus(reply: HttpReply): void {
  const { status } = reply;
  if (status >= 200 && status < 300) return;
  if (status >= 300 && status < 400) {
    throw new As2Error('http-redirect', `The server points to another address: ${cleanHeader(reply.headers['location'] ?? 'unknown')}`, { status });
  }
  const text = cleanHeader(reply.body.subarray(0, 300).toString('utf8').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ');
  throw new As2Error('http-status', `The server answered with HTTP status ${status}${text ? `: ${text}` : ''}`, {
    status, retryable: status === 408 || status === 425 || status === 429 || status >= 500,
  });
}

const CLIENT_REFUSED = 'The server refused the TLS handshake. Usual reasons: the client certificate is missing or unknown there, or no common cipher';
/** TLS alerts 40 to 49 without 47, and 116 "certificate required". Node reports some of them as EPROTO, with the number in the text. */
const CLIENT_ALERT = /SSL alert number (4[0-689]|116)\b/;

const ERRORS: [RegExp, string, string, boolean][] = [
  [/^(ENOTFOUND|EAI_AGAIN|EAI_FAIL)$/, 'dns-failed', 'The host name could not be resolved', true],
  [/^ECONNREFUSED$/, 'connection-refused', 'The server refused the connection', true],
  [/^(ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EHOSTDOWN|EADDRNOTAVAIL)$/, 'connection-failed', 'The server could not be reached', true],
  [/^(CERT_HAS_EXPIRED|CERT_NOT_YET_VALID)$/, 'tls-expired', 'The certificate of the server is expired or not yet valid', false],
  [/^ERR_TLS_CERT_ALTNAME_INVALID$/, 'tls-host-mismatch', 'The certificate of the server belongs to another host name', false],
  [/^(DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT(_LOCALLY)?|CERT_UNTRUSTED|CERT_REJECTED|INVALID_CA|INVALID_PURPOSE|CERT_SIGNATURE_FAILURE|CERT_REVOKED)$/,
    'tls-untrusted', 'The certificate of the server is not trusted', false],
  [/^ERR_SSL_.*(CERTIFICATE_REQUIRED|BAD_CERTIFICATE|UNKNOWN_CA|CERTIFICATE_UNKNOWN|CERTIFICATE_EXPIRED|UNSUPPORTED_CERTIFICATE|HANDSHAKE_FAILURE|ACCESS_DENIED)/,
    'tls-client-refused', CLIENT_REFUSED, false],
  [/^(EPROTO|ERR_SSL_|ERR_TLS_|ERR_OSSL_)/, 'tls-failed', 'The TLS handshake failed', false],
  [/^(ECONNRESET|EPIPE|ECONNABORTED|HPE_|ERR_STREAM_PREMATURE_CLOSE)/, 'connection-lost', 'The connection was closed before the answer was complete', true],
];

function translate(e: unknown, withoutClientCertificate: boolean): As2Error {
  if (e instanceof As2Error) return e;
  // With several addresses of a host Node wraps the individual errors.
  const inner = e instanceof AggregateError && e.errors.length ? e.errors[0] : e;
  const code = String((inner as NodeJS.ErrnoException)?.code ?? '');
  const message = cleanHeader(inner instanceof Error ? inner.message : String(inner));
  if (CLIENT_ALERT.test(message)) return new As2Error('tls-client-refused', `${CLIENT_REFUSED} (${message})`, { cause: e });
  for (const [pattern, name, detail, retryable] of ERRORS) {
    if (!pattern.test(code)) continue;
    // With TLS 1.3 the refusal comes after the handshake and is often lost while the body is still being sent.
    const hint = name === 'connection-lost' && withoutClientCertificate ? '. A server that demands a client certificate can look like this' : '';
    return new As2Error(name, `${detail} (${message})${hint}`, { retryable, cause: e });
  }
  return new As2Error('connection-failed', message || 'The connection failed', { retryable: true, cause: e });
}

function tlsOptions(settings: TlsSettings | undefined): https.RequestOptions & { allowPartialTrustChain?: boolean } {
  const { identity, chain = [], ca, onlyCa, servername, minVersion = 'TLSv1.2' } = settings ?? {};
  const own = (ca ?? []).map((der) => toPem(der));
  return {
    // Said explicitly, so that NODE_TLS_REJECT_UNAUTHORIZED cannot switch it off.
    rejectUnauthorized: true,
    minVersion,
    ...(identity && { cert: [identity.cert, ...chain].map((der) => toPem(der)).join(''), key: identity.key.export({ format: 'pem', type: 'pkcs8' }) }),
    // Partial chains let a pinned server certificate count, not only its root.
    ...(own.length || onlyCa ? { ca: onlyCa ? own : [...tls.getCACertificates('default'), ...own], allowPartialTrustChain: true } : {}),
    ...(servername && { servername }),
  };
}

function post(url: URL, headers: Record<string, string>, body: Buffer, settings: HttpSettings, method: 'POST' | 'HEAD' = 'POST'): Promise<HttpReply> {
  const started = performance.now();
  const { connectTimeoutMs = 30_000, idleTimeoutMs = 300_000, totalTimeoutMs = 1_800_000, maxResponseBytes = 4 * 1024 * 1024 } = settings;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new As2Error('url-invalid', 'The address must begin with http:// or https://');
  if (url.username || url.password) throw new As2Error('url-invalid', 'User name and password do not belong into the address');
  const secure = url.protocol === 'https:';
  if (secure && settings.tls?.onlyCa && !settings.tls.ca?.length) throw new As2Error('tls-untrusted', 'No trusted certificate is configured for this partner');

  const all: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) all[name] = cleanHeader(value);
  // A length instead of chunks, which some AS2 servers cannot read.
  if (method === 'POST') all['Content-Length'] = String(body.length);
  all['Connection'] = 'close';
  all['User-Agent'] = 'WebEDI-Suite';
  if (settings.auth) {
    if (settings.auth.user.includes(':')) throw new As2Error('auth-invalid', 'The user name must not contain a colon');
    all['Authorization'] = `Basic ${Buffer.from(`${settings.auth.user}:${settings.auth.password}`, 'utf8').toString('base64')}`;
  }

  return new Promise<HttpReply>((resolve, reject) => {
    const timers: NodeJS.Timeout[] = [];
    let done = false;
    const finish = (act: () => void): void => {
      if (done) return;
      done = true;
      timers.forEach(clearTimeout);
      settings.signal?.removeEventListener('abort', onAbort);
      act();
    };
    const fail = (e: unknown): void => finish(() => {
      reject(translate(e, secure && !settings.tls?.identity));
      request?.destroy();
    });
    const onAbort = (): void => fail(new As2Error('aborted', 'The transfer was cancelled'));
    let request: http.ClientRequest | undefined;
    if (settings.signal?.aborted) { onAbort(); return; }
    settings.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const options: https.RequestOptions = { method, headers: all, agent: false, ...(settings.lookup && { lookup: settings.lookup }), ...(secure ? tlsOptions(settings.tls) : {}) };
      request = (secure ? https : http).request(url, options);
    } catch (e) {
      fail(e);
      return;
    }
    const connecting = setTimeout(() => fail(new As2Error('connect-timeout', `No connection within ${connectTimeoutMs / 1000} s`, { retryable: true })), connectTimeoutMs);
    timers.push(connecting, setTimeout(() => fail(new As2Error('total-timeout', `The transfer took longer than ${totalTimeoutMs / 1000} s`, { retryable: true })), totalTimeoutMs));
    let tlsVersion: string | undefined;
    request.on('socket', (socket) => {
      socket.once(secure ? 'secureConnect' : 'connect', () => {
        clearTimeout(connecting);
        if (secure) tlsVersion = (socket as tls.TLSSocket).getProtocol() ?? undefined;
      });
    });
    request.setTimeout(idleTimeoutMs, () => fail(new As2Error('answer-timeout', `The server was silent for ${idleTimeoutMs / 1000} s`, { retryable: true })));
    request.on('error', fail);
    request.on('response', (response) => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxResponseBytes) fail(new As2Error('response-too-large', `The answer is larger than ${maxResponseBytes} bytes`));
        else chunks.push(chunk);
      });
      response.on('error', fail);
      response.on('end', () => finish(() => {
        const received: Record<string, string> = {};
        for (const [name, value] of Object.entries(response.headers)) if (value !== undefined) received[name] = Array.isArray(value) ? value.join(', ') : value;
        resolve({
          status: response.statusCode ?? 0, headers: received, body: Buffer.concat(chunks), durationMs: Math.round(performance.now() - started),
          ...(tlsVersion && { tlsVersion }),
        });
      }));
    });
    request.end(body);
  });
}

/**
 * Collects a request body for the server. Throws As2Error('request-too-large'); the request is paused then, so that the caller
 * can still answer with status 413 before it closes the connection.
 */
export function readRequestBody(request: http.IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const tooLarge = (): void => {
      request.off('data', onData);
      request.pause();
      reject(new As2Error('request-too-large', `The request is larger than ${maxBytes} bytes`));
    };
    const chunks: Buffer[] = [];
    let size = 0;
    const onData = (chunk: Buffer): void => {
      size += chunk.length;
      if (size > maxBytes) tooLarge();
      else chunks.push(chunk);
    };
    if (Number(request.headers['content-length'] ?? 0) > maxBytes) { tooLarge(); return; }
    request.on('data', onData);
    request.once('end', () => resolve(Buffer.concat(chunks, size)));
    request.once('error', (e) => reject(new As2Error('connection-lost', `The connection was lost while receiving (${e.message})`)));
    request.once('close', () => { if (!request.complete) reject(new As2Error('connection-lost', 'The connection was lost while receiving')); });
  });
}

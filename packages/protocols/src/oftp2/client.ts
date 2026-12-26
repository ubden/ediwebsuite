/** Outgoing connections: DNS, TCP, TLS, then one session. Every step is traced and has its own error code. */
import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { connect as connectTcp, isIP, type Socket } from 'node:net';
import { checkServerIdentity, connect as connectTls, type TLSSocket } from 'node:tls';
import { cms as defaultCms } from '../cms/index.ts';
import type { ChallengeRegistry } from './security.ts';
import { DEFAULT_TIMERS, OftpSession } from './session.ts';
import { errorCode, judgeServer, peerCertificateOf, secureContext, tlsEndCode, type OftpTlsClientOptions } from './tls.ts';
import { emitTrace } from './trace.ts';
import type {
  CryptoOptions, OftpEndCode, OftpPartnerConfig, OftpSessionResult, OftpStep, OftpStore, OftpTimers, OftpTraceEvent, SessionParameters,
  TraceOptions,
} from './types.ts';

/** IANA port for ODETTE-FTP without TLS. */
export const OFTP_PORT = 3305;
/** IANA port for ODETTE-FTP with TLS. */
export const OFTPS_PORT = 6619;

export interface OftpClientOptions extends TraceOptions, CryptoOptions {
  host: string;
  /** Default 6619 with TLS and 3305 without. */
  port?: number;
  /** Present = TLS, `{}` trusts the CA list built into Node. Absent = no TLS. */
  tls?: OftpTlsClientOptions;
  partner: OftpPartnerConfig;
  store: OftpStore;
  /** Used where the partner has no own value. */
  defaults?: SessionParameters;
  timers?: OftpTimers;
  /** Stops the connection attempt, or ends the session with ESID. */
  signal?: AbortSignal;
  sessionId?: string;
  challenges?: ChallengeRegistry;
}

class ConnectError extends Error {
  readonly step: OftpStep;
  readonly code: OftpEndCode;
  constructor(step: OftpStep, code: OftpEndCode, message: string) {
    super(message);
    this.step = step;
    this.code = code;
  }
}

/** Connects, exchanges everything that is waiting in both directions, and ends. Never throws. */
export async function runOftpClient(options: OftpClientOptions): Promise<OftpSessionResult> {
  const sessionId = options.sessionId ?? randomUUID();
  const { partner, signal } = options;
  const port = options.port ?? (options.tls ? OFTPS_PORT : OFTP_PORT);
  const timers = { ...DEFAULT_TIMERS, ...options.timers };
  const trace = (event: Pick<OftpTraceEvent, 'step' | 'level' | 'code' | 'fields' | 'detail'>): void =>
    emitTrace(options, { at: new Date(), sessionId, partnerId: partner.id, role: 'initiator', ...event });

  let peerCertificate: Uint8Array | null = null;
  let socket: Socket | undefined;
  try {
    const addresses = await resolve(options.host, timers.connectMs, signal);
    trace({ step: 'dns', level: 'info', code: 'dns-resolved', fields: { host: options.host, addresses: addresses.join(', ') } });
    const tcp = await openTcp(addresses, port, timers.connectMs, signal, (address, e) =>
      trace({ step: 'tcp', level: 'warning', code: e.code, fields: { address, port }, detail: e.message }));
    socket = tcp;
    trace({ step: 'tcp', level: 'info', code: 'tcp-connected', fields: { address: tcp.remoteAddress ?? '', port } });
    if (options.tls) {
      const secure = await openTls(tcp, options.host, options.tls, timers.tlsMs, signal);
      socket = secure;
      peerCertificate = peerCertificateOf(secure);
      const x = secure.getPeerX509Certificate();
      trace({
        step: 'tls', level: 'info', code: 'tls-connected',
        fields: {
          protocol: secure.getProtocol() ?? '', cipher: secure.getCipher().name, clientCertificate: options.tls.identity !== undefined,
          ...(x && { subject: oneLine(x.subject), issuer: oneLine(x.issuer), validTo: x.validTo, fingerprint256: x.fingerprint256 }),
        },
      });
      const verdict = judgeServer(secure, options.tls);
      if (!verdict.ok) throw new ConnectError('tls', verdict.code, verdict.detail);
      trace({ step: 'tls', level: verdict.warning ? 'warning' : 'info', code: verdict.code, ...(verdict.detail && { detail: verdict.detail }) });
    }
  } catch (e) {
    socket?.destroy();
    const error = e instanceof ConnectError ? e : new ConnectError('config', 'config-invalid', e instanceof Error ? e.message : String(e));
    trace({ step: error.step, level: 'error', code: error.code, detail: error.message });
    return {
      ok: false, code: error.code, origin: error.code === 'cancelled' || error.step === 'config' || error.code.startsWith('tls-') ? 'local' : 'network',
      step: error.step, reason: null, detail: error.message, partnerId: partner.id, sessionId,
      filesSent: 0, filesReceived: 0, filesRejected: 0, receiptsSent: 0, receiptsReceived: 0, agreed: null, peerCertificate,
    };
  }

  const session = new OftpSession({
    role: 'initiator', socket, store: options.store, partner, sessionId, tls: options.tls !== undefined, peerCertificate, timers,
    cms: options.cms ?? defaultCms,
    ...(options.defaults && { defaults: options.defaults }),
    ...(options.challenges && { challenges: options.challenges }),
    ...(options.onTrace && { onTrace: options.onTrace }),
    ...(options.raw && { raw: true }),
    ...(options.data && { data: true }),
  });
  const abort = (): void => session.abort('cancelled');
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    return await session.run();
  } finally {
    signal?.removeEventListener('abort', abort);
  }
}

const oneLine = (name: string): string => name.replace(/\n/g, ', ');

/** Rejects after `ms` or when the signal fires. `start` gets a function that settles it. */
function limited<T>(ms: number, signal: AbortSignal | undefined, onTimeout: () => ConnectError, step: OftpStep,
  start: (done: (value: T) => void, fail: (e: ConnectError) => void) => () => void): Promise<T> {
  return new Promise<T>((resolvePromise, reject) => {
    let cleanup: () => void = () => {};
    let settled = false;
    const settle = (act: () => void, failed: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancelled);
      if (failed) cleanup();
      act();
    };
    const fail = (e: ConnectError): void => settle(() => reject(e), true);
    const cancelled = (): void => fail(new ConnectError(step, 'cancelled', 'Stopped by the operator'));
    const timer = setTimeout(() => fail(onTimeout()), ms);
    if (signal?.aborted) return cancelled();
    signal?.addEventListener('abort', cancelled, { once: true });
    cleanup = start((value) => settle(() => resolvePromise(value), false), fail);
  });
}

async function resolve(host: string, ms: number, signal: AbortSignal | undefined): Promise<string[]> {
  if (isIP(host)) return [host];
  if (!host) throw new ConnectError('config', 'config-invalid', 'The host name is empty');
  return limited<string[]>(ms, signal, () => new ConnectError('dns', 'dns-failed', `No answer from the name server for ${host}`), 'dns', (done, fail) => {
    lookup(host, { all: true }).then(
      (list) => (list.length ? done(list.map((a) => a.address)) : fail(new ConnectError('dns', 'dns-failed', `${host} has no address`))),
      (e: unknown) => fail(new ConnectError('dns', 'dns-failed', `The name ${host} cannot be resolved (${errorCode(e)})`)),
    );
    return () => {};
  });
}

/** Tries the addresses one after another. Each gets a fair share of the time that is left. */
async function openTcp(addresses: string[], port: number, ms: number, signal: AbortSignal | undefined, onFailed: (address: string, e: ConnectError) => void): Promise<Socket> {
  const end = Date.now() + ms;
  for (const [i, address] of addresses.entries()) {
    const share = Math.max(1, (end - Date.now()) / (addresses.length - i));
    try {
      return await limited<Socket>(share, signal, () => new ConnectError('tcp', 'tcp-timeout', `No answer from ${address} port ${port}, maybe a firewall drops the connection`), 'tcp', (done, fail) => {
        const socket = connectTcp({ host: address, port });
        const onError = (e: Error): void => {
          const code = errorCode(e);
          fail(code === 'ECONNREFUSED' ? new ConnectError('tcp', 'tcp-refused', `${address} refuses connections on port ${port}`)
            : new ConnectError('tcp', code === 'ETIMEDOUT' ? 'tcp-timeout' : 'tcp-failed', `Connection to ${address} port ${port} failed (${code || e.message})`));
        };
        socket.once('error', onError);
        socket.once('connect', () => {
          socket.off('error', onError);
          socket.setNoDelay(true);
          socket.setKeepAlive(true, 30_000);
          done(socket);
        });
        return () => socket.destroy();
      });
    } catch (e) {
      if (!(e instanceof ConnectError) || e.code === 'cancelled' || i === addresses.length - 1) throw e;
      onFailed(address, e);
    }
  }
  throw new ConnectError('dns', 'dns-failed', 'No address');
}

function openTls(tcp: Socket, host: string, o: OftpTlsClientOptions, ms: number, signal: AbortSignal | undefined): Promise<TLSSocket> {
  const name = o.serverName ?? host;
  return limited<TLSSocket>(ms, signal, () => new ConnectError('tls', 'tls-timeout', 'The server does not answer the TLS handshake, maybe this port expects no TLS'), 'tls', (done, fail) => {
    let socket: TLSSocket;
    try {
      socket = connectTls({
        socket: tcp,
        ...secureContext(o),
        ...(isIP(name) ? {} : { servername: name }),
        checkServerIdentity: (_, certificate) => checkServerIdentity(name, certificate),
        // Not a waiver: the certificate is judged in `judgeServer` before the first octet is sent. This way the
        // refused certificate can be shown to the user.
        rejectUnauthorized: false,
      });
    } catch (e) {
      fail(new ConnectError('config', 'config-invalid', `TLS settings: ${e instanceof Error ? e.message : String(e)}`));
      return () => tcp.destroy();
    }
    const failed = (e?: Error): void => {
      const code = errorCode(e);
      if (code === 'ERR_SSL_WRONG_VERSION_NUMBER' || code === 'ERR_SSL_PACKET_LENGTH_TOO_LONG') {
        return fail(new ConnectError('tls', 'tls-failed', `The server does not speak TLS on this port (${code})`));
      }
      fail(new ConnectError('tls', e ? tlsEndCode(code) : 'tls-failed', e ? `TLS handshake failed: ${code || e.message}` : 'The server closed the connection during the TLS handshake'));
    };
    const onClose = (): void => failed();
    socket.once('error', failed);
    socket.once('close', onClose);
    socket.once('secureConnect', () => {
      socket.off('error', failed);
      socket.off('close', onClose);
      done(socket);
    });
    return () => {
      socket.on('error', () => {});
      socket.destroy();
      tcp.destroy();
    };
  });
}

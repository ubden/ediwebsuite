/** Incoming connections: TCP or TLS server with limits and an orderly shutdown. */
import { randomUUID } from 'node:crypto';
import { createServer as createTcpServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { createServer as createTlsServer, type TLSSocket } from 'node:tls';
import { cms as defaultCms } from '../cms/index.ts';
import { OFTP_PORT, OFTPS_PORT } from './client.ts';
import type { ChallengeRegistry } from './security.ts';
import { DEFAULT_TIMERS, OftpSession } from './session.ts';
import { errorCode, peerCertificateOf, secureContext, tlsEndCode, type OftpTlsServerOptions } from './tls.ts';
import { emitTrace } from './trace.ts';
import type { CryptoOptions, OftpSessionResult, OftpStore, OftpTimers, OftpTraceEvent, SessionParameters, TraceOptions } from './types.ts';

export interface OftpListenerLimits {
  /** Sessions at the same time. The next peers are told to come back later (ESID 08). Default 50. */
  maxSessions?: number;
  /** The same for one IP address. Default 10. */
  maxSessionsPerAddress?: number;
  /** Open connections, including those that are told to come back. More are closed at once. Default 2 x maxSessions. */
  maxConnections?: number;
}

export interface OftpListenerOptions extends TraceOptions, CryptoOptions {
  store: OftpStore;
  /** Address to bind. Default: all addresses. */
  host?: string;
  /** Default 6619 with TLS and 3305 without. 0 = any free port. */
  port?: number;
  tls?: OftpTlsServerOptions;
  /** Used where the partner has no own value. */
  defaults?: SessionParameters;
  limits?: OftpListenerLimits;
  timers?: OftpTimers;
  challenges?: ChallengeRegistry;
  /** Called after each session, also after a failed one. Connections that fail in the TLS handshake only appear in the trace. */
  onSessionEnd?: (result: OftpSessionResult, remote: { address: string; port: number }) => void;
  /** Errors of the server socket while it is running, and errors thrown by `onSessionEnd`. */
  onError?: (error: Error) => void;
}

export class OftpListener {
  readonly #o: OftpListenerOptions;
  readonly #limits: Required<OftpListenerLimits>;
  readonly #timers: Required<OftpTimers>;
  readonly #sessions = new Map<OftpSession, { address: string; done: Promise<void> }>();
  readonly #sockets = new Set<Socket>();
  #server: Server | null = null;
  #closing = false;

  constructor(options: OftpListenerOptions) {
    this.#o = options;
    const maxSessions = options.limits?.maxSessions ?? 50;
    this.#limits = { maxSessions, maxSessionsPerAddress: 10, maxConnections: 2 * maxSessions, ...options.limits };
    this.#timers = { ...DEFAULT_TIMERS, ...options.timers };
  }

  /** Sessions that are running at the moment. */
  get sessionCount(): number {
    return this.#sessions.size;
  }

  /** Starts to listen. Rejects when the port is taken or the TLS settings are wrong. */
  listen(): Promise<AddressInfo> {
    if (this.#server) return Promise.reject(new Error('The listener is running already'));
    const { tls } = this.#o;
    let server: Server;
    try {
      server = tls ? this.#tlsServer(tls) : createTcpServer((socket) => this.#start(socket, null));
    } catch (e) {
      return Promise.reject(e instanceof Error ? e : new Error(String(e)));
    }
    this.#closing = false;
    this.#server = server;
    server.maxConnections = this.#limits.maxConnections;
    server.on('drop', (d) => this.#trace(randomUUID(), 'tcp', 'too-many-connections', { address: d?.remoteAddress ?? '' }));
    server.on('connection', (socket: Socket) => {
      this.#sockets.add(socket);
      socket.setNoDelay(true);
      socket.setKeepAlive(true, 30_000);
      socket.once('close', () => this.#sockets.delete(socket));
      // A connection can break before anybody else listens to it.
      socket.on('error', () => {});
    });
    return new Promise((resolve, reject) => {
      const failed = (e: Error): void => {
        this.#server = null;
        reject(e);
      };
      server.once('error', failed);
      server.listen({ port: this.#o.port ?? (tls ? OFTPS_PORT : OFTP_PORT), ...(this.#o.host !== undefined && { host: this.#o.host }) }, () => {
        server.off('error', failed);
        server.on('error', (e) => this.#o.onError?.(e));
        resolve(server.address() as AddressInfo);
      });
    });
  }

  /**
   * Stops listening. Running sessions may finish their current file, after `graceMs` (default 10 s) the rest is
   * ended with ESID 05.
   */
  async close(options: { graceMs?: number } = {}): Promise<void> {
    const server = this.#server;
    if (!server) return;
    this.#closing = true;
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    for (const session of this.#sessions.keys()) session.finishSoon();
    const all = (): Promise<unknown> => Promise.all([...this.#sessions.values()].map((s) => s.done));
    await within(all(), options.graceMs ?? 10_000);
    for (const session of this.#sessions.keys()) session.abort('shutdown', 5, 'The server is shutting down');
    await within(all(), this.#timers.closeMs + 500);
    // What is left hangs in a handshake or in a store call.
    for (const socket of this.#sockets) socket.destroy();
    await closed;
    this.#server = null;
  }

  #tlsServer(tls: OftpTlsServerOptions): Server {
    const wanted = tls.clientCertificate ?? 'none';
    if (wanted === 'required' && !tls.ca?.length) throw new Error('clientCertificate "required" needs the trusted certificates in `ca`');
    const server = createTlsServer({
      ...secureContext(tls),
      requestCert: wanted !== 'none',
      rejectUnauthorized: wanted === 'required',
      handshakeTimeout: this.#timers.tlsMs,
    }, (socket) => this.#start(socket, socket));
    server.on('tlsClientError', (e, socket) => {
      const code = errorCode(e);
      this.#trace(randomUUID(), 'tls', code === 'ERR_TLS_HANDSHAKE_TIMEOUT' ? 'tls-timeout' : tlsEndCode(code), { address: socket.remoteAddress ?? '' }, `TLS handshake failed: ${code || e.message}`);
    });
    return server;
  }

  #start(socket: Socket, secure: TLSSocket | null): void {
    const address = socket.remoteAddress ?? '';
    const port = socket.remotePort ?? 0;
    if (this.#closing) {
      socket.destroy();
      return;
    }
    const sameAddress = [...this.#sessions.values()].filter((s) => s.address === address).length;
    const busy = this.#sessions.size >= this.#limits.maxSessions || sameAddress >= this.#limits.maxSessionsPerAddress;
    const id = randomUUID();
    this.#trace(id, 'tcp', 'connection-accepted', { address, port });
    const peerCertificate = secure ? peerCertificateOf(secure) : null;
    if (secure) {
      const x = secure.getPeerX509Certificate();
      this.#trace(id, 'tls', 'tls-connected', {
        protocol: secure.getProtocol() ?? '', cipher: secure.getCipher().name, clientCertificate: x !== undefined,
        ...(x && { subject: x.subject.replace(/\n/g, ', '), fingerprint256: x.fingerprint256 }),
      });
    }
    const o = this.#o;
    const session = new OftpSession({
      role: 'responder', socket, store: o.store, sessionId: id, tls: secure !== null, peerCertificate, busy, timers: this.#timers,
      cms: o.cms ?? defaultCms,
      ...(o.defaults && { defaults: o.defaults }),
      ...(o.challenges && { challenges: o.challenges }),
      ...(o.onTrace && { onTrace: o.onTrace }),
      ...(o.raw && { raw: true }),
      ...(o.data && { data: true }),
    });
    const done = session.run().then((result) => {
      this.#sessions.delete(session);
      o.onSessionEnd?.(result, { address, port });
    }).catch((e: unknown) => o.onError?.(e instanceof Error ? e : new Error(String(e))));
    this.#sessions.set(session, { address, done });
  }

  #trace(sessionId: string, step: 'tcp' | 'tls', code: string, fields: NonNullable<OftpTraceEvent['fields']>, detail?: string): void {
    emitTrace(this.#o, {
      at: new Date(), sessionId, partnerId: null, role: 'responder', step, level: detail || code === 'too-many-connections' ? 'warning' : 'info',
      code, fields, ...(detail && { detail }),
    });
  }
}

function within(work: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    void work.finally(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

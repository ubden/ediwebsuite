/** Real sockets for the session tests: listener and client, a line that breaks, and a peer that says what the test wants. */
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { onTestFinished } from 'vitest';
import { decodeCommand, encodeCommand, type OftpCommand, type SsidCommand } from '../../src/oftp2/codec.ts';
import { Deframer, frame } from '../../src/oftp2/framing.ts';
import {
  describeFile, MemoryOftpStore, OftpListener, runOftpClient, type MemoryStoreOptions, type NewFile, type OftpClientOptions,
  type OftpListenerOptions, type OftpPartnerConfig, type OftpSessionResult, type OftpTimers, type OftpTraceEvent, type SessionParameters,
  type VirtualFileInfo,
} from '../../src/oftp2/index.ts';

export const HERE = 'O0013000001VW';
export const THERE = 'O0177SUPPLIER';
export const TIMERS: OftpTimers = { connectMs: 2000, tlsMs: 2000, inactivityMs: 4000, closeMs: 500 };

/** The client's view of the server. */
export const serverPartner = (more: Partial<OftpPartnerConfig> = {}): OftpPartnerConfig =>
  ({ id: 'server', localSsid: HERE, localPassword: 'CLIENTPW', remoteSsid: THERE, remotePassword: 'SERVERPW', ...more });
/** The server's view of the client. */
export const clientPartner = (more: Partial<OftpPartnerConfig> = {}): OftpPartnerConfig =>
  ({ id: 'client', localSsid: THERE, localPassword: 'SERVERPW', remoteSsid: HERE, remotePassword: 'CLIENTPW', ...more });

export interface PairOptions {
  /** Session parameters for both sides, or for one. */
  both?: SessionParameters;
  clientSession?: SessionParameters;
  serverSession?: SessionParameters;
  clientPartner?: Partial<OftpPartnerConfig>;
  serverPartner?: Partial<OftpPartnerConfig>;
  clientStore?: MemoryStoreOptions;
  serverStore?: MemoryStoreOptions;
  client?: Partial<OftpClientOptions>;
  listener?: Partial<OftpListenerOptions>;
}

export interface Pair {
  client: MemoryOftpStore;
  server: MemoryOftpStore;
  listener: OftpListener;
  port: number;
  /** One session. */
  run(more?: Partial<OftpClientOptions>): Promise<OftpSessionResult>;
  /** Results of the listener. `run` waits for its own. */
  ended: OftpSessionResult[];
  clientTrace: OftpTraceEvent[];
  serverTrace: OftpTraceEvent[];
}

export async function startPair(o: PairOptions = {}): Promise<Pair> {
  const forServer = clientPartner({ ...o.serverPartner, session: { ...o.both, ...o.serverSession } });
  const forClient = serverPartner({ ...o.clientPartner, session: { ...o.both, ...o.clientSession } });
  const server = new MemoryOftpStore({ partners: [forServer], ...o.serverStore });
  const client = new MemoryOftpStore(o.clientStore);
  const ended: OftpSessionResult[] = [];
  const clientTrace: OftpTraceEvent[] = [];
  const serverTrace: OftpTraceEvent[] = [];
  const listener = new OftpListener({
    store: server, host: '127.0.0.1', port: 0, timers: TIMERS, onTrace: (e) => serverTrace.push(e), onSessionEnd: (r) => ended.push(r), ...o.listener,
  });
  const { port } = await listener.listen();
  onTestFinished(() => listener.close({ graceMs: 0 }));
  return {
    client, server, listener, port, ended, clientTrace, serverTrace,
    run: async (more = {}) => {
      const before = ended.length;
      const result = await runOftpClient({ host: '127.0.0.1', port, partner: forClient, store: client, timers: TIMERS, onTrace: (e) => clientTrace.push(e), ...o.client, ...more });
      await until(() => ended.length > before || listener.sessionCount === 0);
      return result;
    },
  };
}

export async function until(ready: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > end) throw new Error('The expected state was not reached');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

let n = 0;
/** A file from the client to the server, or back with `reverse`. */
export const fileInfo = (content: Uint8Array, more: Partial<NewFile> & { reverse?: boolean } = {}): VirtualFileInfo => {
  const { reverse, ...rest } = more;
  return describeFile({ name: `TEST${++n}`, originator: reverse ? THERE : HERE, destination: reverse ? HERE : THERE, bytes: content.length, ...rest });
};

/** Forwards to `port` and breaks both connections when `limit` octets went to the server (or came back). */
export async function cuttingProxy(port: number, limit: number, direction: 'up' | 'down' = 'up'): Promise<number> {
  const sockets = new Set<Socket>();
  const proxy = createServer((left) => {
    const right = connect(port, '127.0.0.1');
    let seen = 0;
    const cut = (): void => {
      left.destroy();
      right.destroy();
    };
    for (const [from, to, counted] of [[left, right, direction === 'up'], [right, left, direction === 'down']] as const) {
      sockets.add(from);
      from.on('error', cut);
      from.on('close', cut);
      from.on('data', (chunk: Buffer) => {
        if (!counted) return void to.write(chunk);
        const rest = limit - seen;
        seen += chunk.length;
        if (chunk.length < rest) return void to.write(chunk);
        // Deliver exactly `limit` octets and only then break the line.
        to.write(chunk.subarray(0, Math.max(0, rest)), () => setTimeout(cut, 20));
        from.pause();
      });
    }
  });
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  onTestFinished(() => {
    for (const s of sockets) s.destroy();
    proxy.close();
  });
  return (proxy.address() as AddressInfo).port;
}

/** One side of a session, played by the test. */
export class RawPeer {
  readonly socket: Socket;
  level = 5;
  closed = false;
  /** Received so far. */
  octets = 0;
  readonly #in: Buffer[] = [];
  readonly #deframer = new Deframer();
  constructor(socket: Socket) {
    this.socket = socket;
    socket.on('data', (d: Buffer) => {
      this.octets += d.length;
      try {
        this.#deframer.push(d, (b) => this.#in.push(b));
      } catch {
        // The other side does not speak OFTP. Tests look at `octets` then.
      }
    });
    socket.on('error', () => {});
    socket.on('close', () => {
      this.closed = true;
    });
  }

  static async connect(port: number): Promise<RawPeer> {
    const socket = connect(port, '127.0.0.1');
    await new Promise((resolve, reject) => socket.once('connect', resolve).once('error', reject));
    onTestFinished(() => void socket.destroy());
    return new RawPeer(socket);
  }

  /** Listens for one connection. */
  static async listen(): Promise<{ port: number; peer: Promise<RawPeer> }> {
    const server = createServer();
    const peer = new Promise<RawPeer>((resolve) => server.once('connection', (s) => resolve(new RawPeer(s))));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    onTestFinished(async () => {
      server.close();
      const made = await Promise.race([peer, Promise.resolve(null)]);
      made?.socket.destroy();
    });
    return { port: (server.address() as AddressInfo).port, peer };
  }

  send(...commands: OftpCommand[]): void {
    this.sendRaw(Buffer.concat(commands.map((c) => frame(encodeCommand(c, this.level)))));
  }

  sendRaw(bytes: Uint8Array): void {
    this.socket.write(bytes);
  }

  async receive(): Promise<OftpCommand> {
    await until(() => this.#in.length > 0);
    return decodeCommand(this.#in.shift()!, this.level);
  }

  async expect<C extends OftpCommand['cmd']>(cmd: C): Promise<Extract<OftpCommand, { cmd: C }>> {
    const c = await this.receive();
    if (c.cmd !== cmd) throw new Error(`Expected ${cmd}, received ${JSON.stringify(c)}`);
    return c as Extract<OftpCommand, { cmd: C }>;
  }
}

/** SSID of the client in `clientPartner`. */
export const ssid = (more: Partial<SsidCommand> = {}): SsidCommand => ({
  cmd: 'SSID', level: 5, code: HERE, password: 'CLIENTPW', bufferSize: 4096, capability: 'B', compression: false, restart: true, specialLogic: false,
  credit: 99, authentication: false, user: '', ...more,
});

export const failure = (r: OftpSessionResult): { ok: boolean; code: string; origin: string; reason: number | null; step: string } =>
  ({ ok: r.ok, code: r.code, origin: r.origin, reason: r.reason, step: r.step });

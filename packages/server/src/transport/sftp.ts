/** SFTP. The server is only trusted by its fingerprint, and hears no password before that is checked. */
import { createHash, createPrivateKey } from 'node:crypto';
import type { Socket } from 'node:net';
import SftpClient from 'ssh2-sftp-client';
import type { Algorithms, AuthHandlerMiddleware } from 'ssh2';
import type { Ctx } from '../context.ts';
import { TransportError, asTransportError } from './driver.ts';
import type { Driver, Open, Report } from './driver.ts';
import { failure, inSession, join, openSocket, patience, pollFiles, quiet, reach, reportError, sendFiles, testFolders, within } from './remote.ts';
import type { Remote } from './remote.ts';

const fingerprint = (key: Buffer): string => `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`;
/** A server has several keys and offers the one we like best, which need not be the one the partner told us about. */
const families: Record<string, NonNullable<Algorithms['serverHostKey']>> = {
  'ssh-ed25519': ['ssh-ed25519'], 'ecdsa-sha2': ['ecdsa-sha2-nistp256', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp521'], 'ssh-rsa': ['rsa-sha2-512', 'rsa-sha2-256', 'ssh-rsa'],
};
const familyOf = (key: Buffer): string | undefined => { const type = key.subarray(4, 4 + key.readUInt32BE(0)).toString('latin1'); return Object.keys(families).find((f) => type.startsWith(f)); };
/** Which family fitted a fingerprint the last time. */
const fitting = new Map<string, string>();

class HostKeyError extends TransportError {
  readonly offered: string; readonly family: string | undefined;
  constructor(code: string, detail: string, offered: string, family: string | undefined) { super(code, detail, false); this.offered = offered; this.family = family; }
}

/** The library reads the formats of OpenSSH, PuTTY and the old PEM. What OpenSSL writes today has to be turned into one of them. */
function readableKey(key: string, passphrase: string | undefined): { privateKey: string; passphrase?: string } {
  if (/-----BEGIN (ENCRYPTED )?PRIVATE KEY-----/.test(key)) {
    try {
      const k = createPrivateKey({ key, ...(passphrase ? { passphrase } : {}) });
      if (k.asymmetricKeyType === 'rsa') return { privateKey: k.export({ type: 'pkcs1', format: 'pem' }).toString() };
      if (k.asymmetricKeyType === 'ec') return { privateKey: k.export({ type: 'sec1', format: 'pem' }).toString() };
    } catch (e) { throw new TransportError(!passphrase && key.includes('ENCRYPTED') ? 'cert.key-password-required' : passphrase ? 'cert.key-password-wrong' : 'cert.key-unreadable', (e as Error).message, false); }
    throw new TransportError('cert.key-unsupported', 'PKCS#8', false);
  }
  return { privateKey: key, ...(passphrase ? { passphrase } : {}) };
}
function keyError(e: Error, passphrase: boolean): Error {
  if (!/privateKey|private key/i.test(e.message)) return e;
  if (/no passphrase/i.test(e.message)) return new TransportError('cert.key-password-required', e.message, false);
  if (/unsupported/i.test(e.message)) return new TransportError('cert.key-unsupported', e.message, false);
  return new TransportError(passphrase && /integrity|passphrase|decrypt/i.test(e.message) ? 'cert.key-password-wrong' : 'cert.key-unreadable', e.message, false);
}

interface Session { client: SftpClient; remote: Remote; close(): Promise<void> }

async function connectOnce(c: Open, socket: Socket, family: string | undefined): Promise<Session> {
  const expected = String(c.config.hostKey ?? '').replace(/=+$/, ''); const username = String(c.config.user ?? ''); const auth = c.config.auth ?? 'password';
  const password = auth === 'key' ? undefined : c.config.password as string | undefined;
  let gone = false; let offered: Buffer | undefined;
  const end = (): void => { gone = true; socket.destroy(); };
  // One failed try with the password is enough: many servers lock the user after a few.
  const used = new Set<string>();
  const authHandler: AuthHandlerMiddleware = (left, _partial, next) => {
    const may = (m: string): boolean => !used.has(m) && (left as string[] | null ?? []).includes(m);
    const pick = left === null ? 'none' : auth !== 'password' && may('publickey') ? 'publickey' : password !== undefined && may('password') ? 'password' : password !== undefined && !used.has('password') && may('keyboard-interactive') ? 'keyboard-interactive' : undefined;
    if (!pick) { (next as (x: unknown) => void)(false); return; }
    used.add(pick);
    if (pick === 'keyboard-interactive') next({ type: pick, username, prompt: (_name, _text, _lang, prompts, finish) => finish(prompts.map((p) => (p.echo ? '' : password!))) });
    else (next as (x: unknown) => void)(pick);
  };
  const client = new SftpClient(c.name, { error: () => { gone = true; }, end: () => { gone = true; }, close: () => { gone = true; } });
  try {
    await within(45_000, client.connect({
      sock: socket, username, readyTimeout: 30_000, keepaliveInterval: 15_000, keepaliveCountMax: 3, authHandler,
      hostVerifier: (key: Buffer) => { offered = key; return expected !== '' && fingerprint(key) === expected; },
      ...(family ? { algorithms: { serverHostKey: families[family]! } } : {}), ...(password !== undefined ? { password } : {}),
      ...(auth === 'password' ? {} : readableKey(String(c.config.privateKey ?? ''), c.config.passphrase as string | undefined)),
    }), end);
  } catch (e) {
    end();
    if (offered && fingerprint(offered) !== expected) {
      const now = fingerprint(offered);
      throw new HostKeyError(expected ? 'net.host-key-changed' : 'net.host-key-new', expected ? `${expected} → ${now}` : now, now, familyOf(offered));
    }
    if (offered && /disconnect|closed|unexpected|ended/i.test((e as Error).message) && used.size > 1) throw new TransportError('net.sign-in', (e as Error).message, false);
    // Codes of the SSH protocol are numbers too, but they mean something else than those of SFTP.
    throw typeof (e as { code?: unknown }).code === 'number' ? asTransportError(new Error((e as Error).message)) : keyError(e as Error, Boolean(c.config.passphrase));
  }
  const run = <T>(work: Promise<T>, bytes = 0): Promise<T> => within(patience(bytes), work, end);
  const exists = async (path: string): Promise<boolean> => (await run(client.exists(path))) !== false;
  const remote: Remote = {
    alive: () => !gone,
    async list(dir) {
      const out = [];
      for (const f of await run(client.list(dir))) {
        // Some servers send no text in the style of "ls", then the kind of the entry is unknown.
        const regular = f.type === '-' || (!/^[dlbcps]$/.test(f.type) && (await run(client.stat(join(dir, f.name)))).isFile);
        if (regular) out.push({ name: f.name, size: f.size, stamp: String(f.modifyTime) });
      }
      return out;
    },
    async size(path) { try { return (await run(client.stat(path))).size; } catch (e) { if (gone) throw e; return undefined; } },
    async read(path, limit) { return await run(client.get(path, undefined, { readStreamOptions: { end: limit } } as never), limit) as Buffer; },
    async write(path, bytes) { await run(client.put(Buffer.from(bytes), path, { writeStreamOptions: { mode: 0o664 } } as never), bytes.length); },
    async rename(from, to) {
      try { await run(client.rename(from, to)); } catch (e) {
        // A few servers only know the renaming of OpenSSH. That one replaces files, so it must be sure that there is none.
        if (gone || await remote.size(to) !== undefined || await remote.size(from) === undefined) throw e;
        try { await run(client.posixRename(from, to)); } catch { throw e; }
      }
    },
    async remove(path) { await run(client.delete(path)); },
    async makeDir(dir) { if (!await exists(dir)) await run(client.mkdir(dir, true)); },
  };
  return { client, remote, close: async () => { if (!gone) await within(5000, client.end(), quiet).catch(quiet); end(); } };
}

async function open(c: Open, first?: Socket): Promise<Session> {
  const host = String(c.config.host); const port = Number(c.config.port ?? 22); const expected = String(c.config.hostKey ?? '').replace(/=+$/, '');
  const tried = new Set<string>(); let family = fitting.get(expected); let refusal: HostKeyError | undefined; let socket = first;
  for (;;) {
    try {
      const s = await connectOnce(c, socket ?? await openSocket(host, port), family);
      if (family) fitting.set(expected, family);
      return s;
    } catch (e) {
      socket = undefined;
      if (e instanceof HostKeyError && expected) { refusal ??= e; if (e.family) tried.add(e.family); }
      // Go on when the server only has no key of this family.
      else if (!family || !/no matching host key/i.test((e as Error).message)) throw e;
      if (family) { tried.add(family); fitting.delete(expected); }
      family = Object.keys(families).find((f) => !tried.has(f));
      if (!family) throw refusal ?? e;
    }
  }
}

export const sftp: Driver = {
  send: (ctx: Ctx, c, jobs) => inSession(c, jobs, () => open(c), async (s) => { try { return await sendFiles(ctx, c, s.remote, jobs); } finally { await s.close(); } }),
  async poll(ctx, c) {
    if (!c.config.inDir) return;
    try { const s = await open(c); try { await pollFiles(ctx, c, s.remote); } finally { await s.close(); } } catch (e) { throw failure(c, e); }
  },
  async test(_ctx, c, report: Report) {
    const socket = await reach(c, String(c.config.host), Number(c.config.port ?? 22), report);
    if (!socket) return;
    let s: Session;
    try { s = await open(c, socket); } catch (e) {
      if (e instanceof HostKeyError && e.code === 'net.host-key-new') report({ step: 'sign-in', state: 'warning', code: e.code, detail: e.offered, offer: { field: 'hostKey', value: e.offered } });
      else reportError(c, report, 'sign-in', e);
      return;
    }
    try {
      report({ step: 'sign-in', state: 'ok', code: 'signed-in', detail: String(c.config.user) });
      await testFolders(c, async (dir, step) => {
        const there = await within(30_000, s.client.exists(dir), quiet);
        if (there !== 'd' && there !== 'l') throw new TransportError('net.no-folder', 'no such folder');
        if (step === 'receive') await s.remote.list(dir);
      }, report);
    } finally { await s.close(); }
  },
};

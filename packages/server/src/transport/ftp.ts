/** FTP with TLS, or without it in a protected network. Data connections are always opened by us (passive mode). */
import { Readable, Writable } from 'node:stream';
import { Client, FTPError } from 'basic-ftp';
import type { Ctx } from '../context.ts';
import { TransportError } from './driver.ts';
import type { Driver, Open, Report } from './driver.ts';
import { failure, inSession, join, patience, pollFiles, quiet, reach, reportError, sendFiles, testFolders, tlsOptions, within } from './remote.ts';
import type { Remote } from './remote.ts';

interface Session { remote: Remote; enter(dir: string): Promise<void>; close(): void }
const noFiles = (e: unknown): boolean => e instanceof FTPError && (e.code === 450 || e.code === 550) && /no (such )?files? (found|in)|empty/i.test(e.message);

/** `entered` hears which part of the sign-in begins. */
async function open(ctx: Ctx, c: Open, entered: (step: 'tcp' | 'tls' | 'sign-in') => void = quiet): Promise<Session> {
  const host = String(c.config.host); const security = c.config.security ?? 'explicit'; const port = Number(c.config.port ?? (security === 'implicit' ? 990 : 21));
  const client = new Client(30_000); const stop = (): void => client.close();
  const run = <T>(work: Promise<T>, bytes = 0): Promise<T> => within(patience(bytes), work, stop);
  let home = '/';
  try {
    const tls = tlsOptions(ctx, c, host);
    entered(security === 'implicit' ? 'tls' : 'tcp');
    await run(security === 'implicit' ? client.connectImplicitTLS(host, port, tls) : client.connect(host, port));
    if (security === 'explicit') {
      entered('tls');
      // Without this check the password would go out readable on a server that has no TLS.
      try { await run(client.useTLS(tls)); } catch (e) { throw e instanceof FTPError && e.code >= 500 ? new TransportError('net.tls-missing', e.message, false) : e; }
    }
    entered('sign-in');
    await client.sendIgnoringError('OPTS UTF8 ON');
    await run(client.login(String(c.config.user ?? ''), String(c.config.password ?? '')));
    await run(client.useDefaultSettings());
    home = await run(client.pwd()).catch((e: unknown) => { if (client.closed) throw e; return '/'; });
  } catch (e) { stop(); throw e; }

  const full = (path: string): string => (path.startsWith('/') ? path : join(home, path));
  let exactDates = true;
  const list: Remote['list'] = async (dir) => {
    await run(client.cd(full(dir)));
    const files = await run(client.list()).catch((e: unknown) => { if (noFiles(e)) return []; throw e; });
    if (files.length > 0) exactDates = files.every((f) => f.modifiedAt !== undefined);
    return files.filter((f) => f.isFile).map((f) => ({ name: f.name, size: f.size, stamp: f.modifiedAt?.toISOString() ?? f.rawModifiedAt }));
  };
  const remote: Remote = {
    list, alive: () => !client.closed,
    async size(path) {
      try { return await run(client.size(full(path))); } catch (e) {
        if (client.closed) throw e;
        // 550 = no such file. Every other answer means that the server does not know the command.
        if (e instanceof FTPError && e.code === 550) return undefined;
        const at = full(path).lastIndexOf('/');
        return (await list(full(path).slice(0, at) || '/').catch(() => [])).find((f) => f.name === full(path).slice(at + 1))?.size;
      }
    },
    async read(path, limit) {
      const parts: Buffer[] = []; let size = 0;
      const into = new Writable({ write(b: Buffer, _enc, done) { size += b.length; if (size > limit) done(new TransportError('net.too-big', path, false)); else { parts.push(b); done(); } } });
      await run(client.downloadTo(into, full(path)), limit);
      return Buffer.concat(parts);
    },
    async write(path, bytes) {
      try { await run(client.uploadFrom(Readable.from([Buffer.from(bytes)]), full(path)), bytes.length); } catch (e) {
        // Many servers say the same for a missing folder and a missing permission.
        if (e instanceof FTPError && e.code >= 550) await run(client.cd(full(path).slice(0, full(path).lastIndexOf('/')) || '/'));
        throw e;
      }
    },
    async rename(from, to) { await run(client.rename(full(from), full(to))); },
    async remove(path) { await run(client.remove(full(path))); },
    async makeDir(dir) { await run(client.ensureDir(full(dir))); },
    async exactStamp(path) {
      if (exactDates) return undefined;
      try { return (await run(client.lastMod(full(path)))).toISOString(); } catch (e) { if (client.closed) throw e; return undefined; }
    },
  };
  return { remote, enter: async (dir) => { await run(client.cd(full(dir))); }, close: stop };
}

export const ftp: Driver = {
  send: (ctx: Ctx, c, jobs) => inSession(c, jobs, () => open(ctx, c), async (s) => { try { return await sendFiles(ctx, c, s.remote, jobs); } finally { s.close(); } }),
  async poll(ctx, c) {
    if (!c.config.inDir) return;
    try { const s = await open(ctx, c); try { await pollFiles(ctx, c, s.remote); } finally { s.close(); } } catch (e) { throw failure(c, e); }
  },
  async test(ctx, c, report: Report) {
    const host = String(c.config.host); const security = c.config.security ?? 'explicit';
    const socket = await reach(c, host, Number(c.config.port ?? (security === 'implicit' ? 990 : 21)), report);
    if (!socket) return;
    socket.destroy();
    let step = 'tcp'; let s: Session;
    try {
      s = await open(ctx, c, (next) => {
        if (next === 'sign-in') report(security === 'none' ? { step: 'tls', state: 'warning', code: 'net.not-encrypted' } : { step: 'tls', state: 'ok', code: 'tls-ok' });
        step = next;
      });
    } catch (e) { reportError(c, report, step, e); return; }
    try {
      report({ step: 'sign-in', state: 'ok', code: 'signed-in', detail: String(c.config.user) });
      await testFolders(c, async (dir, step) => { await s.enter(dir); if (step === 'receive') await s.remote.list(dir); }, report);
    } finally { s.close(); }
  },
};

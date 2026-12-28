/** Puts the parts together: database, web server, queue and the ports for partners. */
import { hostname } from 'node:os';
import { isIP } from 'node:net';
import type { AddressInfo } from 'node:net';
import { generateTrustable, toPem } from '@webedi/protocols';
import { ownIdentity } from './certificates.ts';
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { applyRestore, nightly, replacement } from './backup.ts';
import { createContext, getSetting, stamp } from './context.ts';
import { silentLog } from './context.ts';
import type { Ctx, Log, ServerMode } from './context.ts';
import { hasUsers } from './auth.ts';
import type { Db } from './db.ts';
import { createHttp } from './http.ts';
import { officeAddresses, officeNetwork } from './lan.ts';
import { startQueue } from './queue.ts';
import { startListeners } from './transport/listeners.ts';
import type { ListenerState } from './transport/listeners.ts';
import { dailyCheck } from './updates.ts';
import type { UpdateOptions } from './updates.ts';

export interface AppOptions { dataDir: string; server?: ServerMode; /** `postgres://…` Without it the database is a file in the data folder. */ database?: string; /** Called when the program has to start again. */ restart?: () => void; port?: number; log?: Log; now?: () => Date; dpapi?: boolean; /** Off in tests that look at single steps. */ queue?: boolean; /** Without it the program never looks for a new version. */ updates?: UpdateOptions }
export interface App { ctx: Ctx; url: string; lanUrls: string[]; listeners(): ListenerState[]; idle(): Promise<void>; close(): Promise<void> }

interface Network { lan?: boolean; port: number; httpsPort: number; hostNames?: string[]; allowFrom?: string[]; certificateId?: number }

/** The certificate of the office network: the chosen one, or one made for this computer. */
async function lanCertificate(ctx: Ctx, net: Network, addresses: string[]): Promise<{ key: string; cert: string; root?: string }> {
  await ctx.secrets.ready;
  const own = ownIdentity(ctx, net.certificateId);
  if (own) return { key: own.key.export({ type: 'pkcs8', format: 'pem' }).toString(), cert: [own.cert, ...own.chain].map((c) => toPem(c)).join('\n') };
  const names = [...new Set([hostname(), 'localhost', ...(net.hostNames ?? []), ...addresses])].sort();
  const kept = ctx.db.get<{ data: string }>("SELECT data FROM settings WHERE name = 'lan-certificate'");
  if (kept) {
    const c = JSON.parse(kept.data) as { names: string; until: string; key: string; cert: string; root?: string };
    // A name too many does no harm. A new certificate would make every browser ask again. Those of version 2.0 have no issuer, and phones cannot trust them.
    const has = c.names.split(','); if (c.root && names.every((n) => has.includes(n)) && c.until > stamp(ctx)) return { key: ctx.secrets.decrypt(c.key), cert: c.cert, root: c.root };
  }
  // The day tells the certificates apart that a phone has collected. Apple accepts 825 days at most.
  const { identity: id, root: issuer } = await generateTrustable({ issuer: { cn: `WebEDI ${hostname().slice(0, 40)} ${stamp(ctx).slice(0, 10)}` }, subject: { cn: hostname() }, dnsNames: names.filter((n) => isIP(n) === 0), ipAddresses: names.filter((n) => isIP(n) !== 0), validDays: 800 });
  const key = id.key.export({ type: 'pkcs8', format: 'pem' }).toString(); const root = toPem(issuer); const cert = `${toPem(id.cert)}\n${root}`;
  const until = new Date(ctx.now().getTime() + 770 * 86_400_000).toISOString();
  ctx.db.run("INSERT INTO settings (name, data, updated_at) VALUES ('lan-certificate', ?, ?) ON CONFLICT (name) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at", JSON.stringify({ names: names.join(','), until, key: ctx.secrets.encrypt(key), cert, root }), stamp(ctx));
  return { key, cert, root };
}

/** PostgreSQL in place of the file. What waits in the data folder goes into it: a restored backup, or the file of an installation that used SQLite so far. */
async function openServer(url: string, dataDir: string, log: Log, aside: string | undefined): Promise<Db> {
  const { openPostgres } = await import('./postgres/index.ts');
  const at = (name: string): string => join(dataDir, name); const day = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  mkdirSync(at('backups'), { recursive: true });
  const restored = at(replacement); const back = at('rollback.db'); const former = at('webedi.db');
  const db = await openPostgres(url, {
    log, before: at(`backups/before-update-${day}.db`), ...(existsSync(restored) ? { replace: { file: restored, keep: aside ? join(aside, 'webedi.db') : at(`backups/before-restore-${day}.db`) } } : {}),
    ...(existsSync(back) ? { rollback: back } : {}), ...(existsSync(former) ? { fill: former } : {}),
  });
  for (const f of [restored, back]) rmSync(f, { force: true });
  if (db.filled && existsSync(former)) { renameSync(former, at(`backups/before-postgres-${day}.db`)); log.info('The data of the SQLite file is now in PostgreSQL. The file is kept in the folder backups.'); }
  return db;
}

export async function startApp(options: AppOptions): Promise<App> {
  const aside = applyRestore(options.dataDir, undefined, options.database !== undefined);
  const db = options.database === undefined ? undefined : await openServer(options.database, options.dataDir, options.log ?? silentLog, aside);
  const ctx = createContext({ dataDir: options.dataDir, ...(db ? { db } : {}), ...(options.log ? { log: options.log } : {}), ...(options.now ? { now: options.now } : {}), ...(options.dpapi === undefined ? {} : { dpapi: options.dpapi }) });
  if (aside) ctx.log.warn(`A backup was restored. The state before is in ${aside}`);
  if (options.server) { ctx.server = options.server; ctx.devices = { urls: options.server.addresses.filter((u) => u.protocol === 'https:').map((u) => u.origin) }; }
  if (options.restart) ctx.restart = options.restart;
  if (options.updates) ctx.updates = options.updates;
  const closers: (() => Promise<void>)[] = [];
  try {
    const net = getSetting<Network>(ctx, 'network'); const port = options.port ?? net.port;
    const http = await createHttp(ctx);
    await http.listen({ host: options.server?.host ?? '127.0.0.1', port }); closers.push(() => http.close());
    const lanUrls: string[] = [];
    if (options.server && !hasUsers(ctx)) ctx.log.info(`Setup code for the first account: ${options.server.setupCode}`);
    if (net.lan && !options.server) {
      try {
        const allowed = officeNetwork(net.allowFrom); const addresses = officeAddresses(allowed);
        const { root, ...https } = await lanCertificate(ctx, net, addresses);
        const office = await createHttp(ctx, { lan: allowed, https });
        await office.listen({ host: '0.0.0.0', port: net.httpsPort }); closers.push(() => office.close());
        lanUrls.push(...[...(net.hostNames ?? []), ...addresses].map((h) => `https://${h}:${net.httpsPort}`));
        ctx.devices = { urls: lanUrls, ...(root ? { root } : {}) };
      } catch (e) { ctx.log.error(e, 'The office network port could not be opened'); }
    }
    const queue = options.queue === false ? undefined : startQueue(ctx);
    if (queue) closers.unshift(() => queue.stop());
    const listeners = await startListeners(ctx); closers.unshift(() => listeners.close());
    ctx.listeners = () => listeners.state();
    const tidy = (): Promise<void> => { void dailyCheck(ctx).catch((e: unknown) => { if (!closed) ctx.log.error(e, 'updates'); }); return nightly(ctx).catch((e: unknown) => ctx.log.error(e, 'nightly')); };
    let closed = false;
    const night = setInterval(() => { working = tidy(); }, 3_600_000); let working = options.queue === false ? Promise.resolve() : tidy();
    return {
      ctx, url: `http://localhost:${(http.server.address() as AddressInfo).port}`, lanUrls, listeners: () => listeners.state(), idle: () => queue?.idle() ?? Promise.resolve(),
      async close() { if (closed) return; closed = true; clearInterval(night); await working; for (const c of closers) await c().catch((e: unknown) => ctx.log.error(e, 'close')); ctx.db.close(); },
    };
  } catch (e) { for (const c of closers) await c().catch(() => undefined); ctx.db.close(); throw e; }
}

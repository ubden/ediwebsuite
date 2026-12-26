/** Puts the parts together: database, web server, queue and the ports for partners. */
import { hostname } from 'node:os';
import { isIP } from 'node:net';
import type { AddressInfo } from 'node:net';
import { generateIdentity, toPem } from '@webedi/protocols';
import { ownIdentity } from './certificates.ts';
import { applyRestore, nightly } from './backup.ts';
import { createContext, getSetting, stamp } from './context.ts';
import type { Ctx, Log } from './context.ts';
import { createHttp } from './http.ts';
import { officeAddresses, officeNetwork } from './lan.ts';
import { startQueue } from './queue.ts';
import { startListeners } from './transport/listeners.ts';
import type { ListenerState } from './transport/listeners.ts';
import { dailyCheck } from './updates.ts';
import type { UpdateOptions } from './updates.ts';

export interface AppOptions { dataDir: string; /** Called when the program has to start again. */ restart?: () => void; port?: number; log?: Log; now?: () => Date; dpapi?: boolean; /** Off in tests that look at single steps. */ queue?: boolean; /** Without it the program never looks for a new version. */ updates?: UpdateOptions }
export interface App { ctx: Ctx; url: string; lanUrls: string[]; listeners(): ListenerState[]; idle(): Promise<void>; close(): Promise<void> }

interface Network { lan?: boolean; port: number; httpsPort: number; hostNames?: string[]; allowFrom?: string[]; certificateId?: number }

/** The certificate of the office network: the chosen one, or one made for this computer. */
async function lanCertificate(ctx: Ctx, net: Network, addresses: string[]): Promise<{ key: string; cert: string }> {
  await ctx.secrets.ready;
  const own = ownIdentity(ctx, net.certificateId);
  if (own) return { key: own.key.export({ type: 'pkcs8', format: 'pem' }).toString(), cert: [own.cert, ...own.chain].map((c) => toPem(c)).join('\n') };
  const names = [...new Set([hostname(), 'localhost', ...(net.hostNames ?? []), ...addresses])].sort();
  const kept = ctx.db.get<{ data: string }>("SELECT data FROM settings WHERE name = 'lan-certificate'");
  if (kept) {
    const c = JSON.parse(kept.data) as { names: string; until: string; key: string; cert: string };
    // A name too many does no harm. A new certificate would make every browser ask again.
    const has = c.names.split(','); if (names.every((n) => has.includes(n)) && c.until > stamp(ctx)) return { key: ctx.secrets.decrypt(c.key), cert: c.cert };
  }
  const id = await generateIdentity({ subject: { cn: hostname() }, dnsNames: names.filter((n) => isIP(n) === 0), ipAddresses: names.filter((n) => isIP(n) !== 0), validDays: 800 });
  const key = id.key.export({ type: 'pkcs8', format: 'pem' }).toString(); const cert = toPem(id.cert);
  const until = new Date(ctx.now().getTime() + 770 * 86_400_000).toISOString();
  ctx.db.run("INSERT INTO settings (name, data, updated_at) VALUES ('lan-certificate', ?, ?) ON CONFLICT (name) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at", JSON.stringify({ names: names.join(','), until, key: ctx.secrets.encrypt(key), cert }), stamp(ctx));
  return { key, cert };
}

export async function startApp(options: AppOptions): Promise<App> {
  const aside = applyRestore(options.dataDir);
  const ctx = createContext({ dataDir: options.dataDir, ...(options.log ? { log: options.log } : {}), ...(options.now ? { now: options.now } : {}), ...(options.dpapi === undefined ? {} : { dpapi: options.dpapi }) });
  if (aside) ctx.log.warn(`A backup was restored. The state before is in ${aside}`);
  if (options.restart) ctx.restart = options.restart;
  if (options.updates) ctx.updates = options.updates;
  const closers: (() => Promise<void>)[] = [];
  try {
    const net = getSetting<Network>(ctx, 'network'); const port = options.port ?? net.port;
    const http = await createHttp(ctx);
    await http.listen({ host: '127.0.0.1', port }); closers.push(() => http.close());
    const lanUrls: string[] = [];
    if (net.lan) {
      try {
        const allowed = officeNetwork(net.allowFrom); const addresses = officeAddresses(allowed);
        const https = await createHttp(ctx, { lan: allowed, https: await lanCertificate(ctx, net, addresses) });
        await https.listen({ host: '0.0.0.0', port: net.httpsPort }); closers.push(() => https.close());
        lanUrls.push(...[...(net.hostNames ?? []), ...addresses].map((h) => `https://${h}:${net.httpsPort}`));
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

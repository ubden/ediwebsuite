/** Command line entry: `node packages/server/src/main.ts`. */
import { randomInt } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp } from './app.ts';
import type { App } from './app.ts';
import { fileLog } from './log.ts';
import { trustCompleteChains } from './trust.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const dataDir = resolve(process.env.WEBEDI_DATA ?? `${root}data`);
const log = fileLog(dataDir);
const database = process.env.WEBEDI_DATABASE ? { database: process.env.WEBEDI_DATABASE } : {};
const port = process.env.WEBEDI_PORT ? { port: Number(process.env.WEBEDI_PORT) } : {};
/** In a container the program has to listen on its network. Who reaches it is decided outside: by the published ports. */
const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; const newCode = (): string => Array.from({ length: 8 }, () => letters[randomInt(letters.length)]).join('').replace(/^..../, '$&-');
const addressesOf = (text: string): URL[] => text.split(/[\s,]+/).filter(Boolean).map((x) => { const u = URL.parse(x); if (!u || !/^https?:$/.test(u.protocol)) { log.error(`WEBEDI_URL: "${x}" is not an address such as https://edi.example.com`); process.exit(2); } return u; });
const server = process.env.WEBEDI_HOST ? { server: { host: process.env.WEBEDI_HOST, addresses: addressesOf(process.env.WEBEDI_URL ?? ''), setupCode: process.env.WEBEDI_SETUP_CODE || newCode() } } : {};
let app: App | undefined; let closing = false;
/** Only `scripts/start.mjs` can put a new version in place. It does so when the server ends with this code. */
const launcher = process.env.WEBEDI_LAUNCHER === '1' && process.send !== undefined;
const updates = { root, ...(process.env.WEBEDI_CONTAINER === '1' ? { container: true } : {}), ...(launcher ? { apply: () => { stop(10); } } : {}), ...(process.env.WEBEDI_UPDATE_API ? { api: process.env.WEBEDI_UPDATE_API } : {}) };

const start = async (): Promise<void> => {
  app = await startApp({ dataDir, log, ...server, ...database, ...port, restart: () => { void again(); }, updates });
  log.info(`WebEDI Suite: ${server.server?.addresses.map((u) => u.origin).join(', ') || app.url}${app.lanUrls.length > 0 ? `, office network: ${app.lanUrls.join(', ')}` : ''}`);
  process.send?.({ url: app.url });
};
/** Asked for by an administrator: after a restore or a change of the network settings. */
const again = async (): Promise<void> => {
  if (closing) return;
  log.info('Restarting');
  try { await app?.close(); app = undefined; await start(); } catch (e) { fail(e); }
};
function stop(code: number): void {
  if (closing) return;
  closing = true; log.info(code === 0 ? 'Stopping' : 'Stopping for the update');
  void (app?.close() ?? Promise.resolve()).then(() => process.exit(code)); setTimeout(() => process.exit(code), 10_000).unref();
}
const end = (): void => stop(0);
function fail(e: unknown): never {
  if ((e as { code?: string }).code === 'EADDRINUSE') { log.error(`Port ${(e as { port?: number }).port} is in use. Is WebEDI already running? Set WEBEDI_PORT to use another port.`); process.exit(3); }
  log.error(e, 'Start failed'); process.exit(1);
}

process.on('SIGINT', end).on('SIGTERM', end).on('SIGHUP', end).on('message', (m) => { if (m === 'stop') end(); });
// The start script is gone, so nobody could stop or update this process any more.
if (launcher) process.on('disconnect', end);
process.on('unhandledRejection', (e) => log.error(e, 'unhandled'));
try { trustCompleteChains(); } catch (e) { log.error(e, 'Trusted authorities'); }
await start().catch(fail);

/** New versions from GitHub: looking for them, fetching and checking one, and laying it ready for the start script, which puts it in place. */
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import type { L10n } from '@webedi/core';
import { audit, getSetting, setSetting, stamp } from './context.ts';
import type { Actor, Ctx } from './context.ts';
import { unpackTar } from './tar.ts';
import { UserError, errorText } from './texts.ts';
import { repository, version } from './version.ts';

export interface UpdateOptions {
  /** Folder of the program. */
  root: string;
  /** Ends the server so that the start script can put the update in place. Missing when nothing started it that can do so. */
  apply?: () => void;
  /** The program came as an image, which cannot change itself. */
  container?: boolean;
  /** Another address than GitHub, for a company without access to the internet. */
  api?: string;
  /** For tests. */
  version?: string;
}
export interface Release { version: string; name: string; notes: string; publishedAt: string; url: string; asset?: { url: string; size: number; sha256: string } }
type Step = 'backup' | 'download' | 'unpack' | 'restart';
interface Seen { checkedAt?: string; latest?: Release; error?: string }
export interface UpdateState {
  version: string; repository: string; automatic: boolean; checkedAt?: string; latest?: Release; newer: boolean; error?: string;
  /** Why the button is missing: this copy is managed with git, or nothing is there to restart the program. */
  by: 'button' | 'git' | 'docker' | 'hand'; running?: { step: Step; percent?: number }; failed?: L10n; last?: { ok: boolean; from: string; to: string; at: string; reason?: string };
}

const standardApi = 'https://api.github.com'; const maxArchive = 200 * 1024 ** 2; const maxUnpacked = 1024 ** 3;
const parts = (v: string): number[] | undefined => /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v) ? v.split('.').map(Number) : undefined;
/** Only complete versions such as 2.1.0 count. Anything else, a preview for example, is never offered. */
export function isNewer(a: string, b: string): boolean {
  const x = parts(a); const y = parts(b); if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! > y[i]!;
  return false;
}
const local = (u: URL): boolean => ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
const safeUrl = (text: string): URL => { const u = URL.parse(text); if (!u || !(u.protocol === 'https:' || (u.protocol === 'http:' && local(u)))) throw new UserError('update-answer', {}, 502); return u; };
const why = (e: unknown): string => { const x = e as { message?: string; cause?: { code?: string; message?: string } }; return (x.cause?.code ?? x.cause?.message ?? x.message ?? String(e)).slice(0, 200); };

/** The state that is only true while the program runs. */
const running = new WeakMap<Ctx, { step?: Step; percent?: number; failed?: UserError }>();
const seen = (ctx: Ctx): Seen => getSetting<Seen>(ctx, 'update');
const optionsOf = (ctx: Ctx): UpdateOptions => { if (!ctx.updates) throw new UserError('update-by-hand', {}, 409); return ctx.updates; };
const wayOf = (o: UpdateOptions | undefined): UpdateState['by'] => (!o ? 'hand' : o.container ? 'docker' : existsSync(join(o.root, '.git')) ? 'git' : o.apply ? 'button' : 'hand');

export function updateState(ctx: Ctx): UpdateState {
  const o = ctx.updates; const own = o?.version ?? version; const s = seen(ctx); const r = running.get(ctx);
  let last: UpdateState['last'];
  if (o) try { last = JSON.parse(readFileSync(join(o.root, '.update', 'last.json'), 'utf8')) as UpdateState['last']; } catch { /* never updated */ }
  return {
    version: own, repository, automatic: getSetting<{ updateCheck?: boolean }>(ctx, 'general').updateCheck !== false, ...s, newer: s.latest !== undefined && isNewer(s.latest.version, own), by: wayOf(o),
    ...(r?.step ? { running: { step: r.step, ...(r.percent === undefined ? {} : { percent: r.percent }) } } : {}), ...(r?.failed ? { failed: r.failed.text ?? errorText(r.failed.code, r.failed.params) } : {}), ...(last ? { last } : {}),
  };
}
/** For the hint in the menu. */
export const newerVersion = (ctx: Ctx): string | undefined => { const { latest } = seen(ctx); return latest && isNewer(latest.version, ctx.updates?.version ?? version) ? latest.version : undefined; };

interface Answer { tag_name?: string; name?: string | null; body?: string | null; published_at?: string; html_url?: string; assets?: { name: string; size: number; digest?: string | null; browser_download_url: string }[] }
export async function lookForUpdate(ctx: Ctx): Promise<Release | undefined> {
  const o = optionsOf(ctx); const api = (o.api ?? standardApi).replace(/\/+$/, ''); const known = seen(ctx).latest;
  try {
    // Nothing about this installation is sent, not even its version.
    const r = await fetch(safeUrl(`${api}/repos/${repository}/releases/latest`), { headers: { accept: 'application/vnd.github+json', 'user-agent': 'webedi-suite', 'x-github-api-version': '2022-11-28' }, signal: AbortSignal.timeout(20_000) });
    let latest: Release | undefined;
    if (r.status !== 404) {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const a = (await r.json()) as Answer; const v = (a.tag_name ?? '').replace(/^v/, '');
      if (parts(v)) {
        const file = a.assets?.find((x) => x.name === `webedi-suite-${v}.tar.gz`); const sha256 = /^sha256:([0-9a-f]{64})$/.exec(file?.digest ?? '')?.[1];
        latest = {
          version: v, name: (a.name || a.tag_name!).slice(0, 200), notes: (a.body ?? '').slice(0, 20_000), publishedAt: a.published_at ?? '', url: safeUrl(a.html_url ?? `https://github.com/${repository}/releases`).href,
          ...(file && sha256 ? { asset: { url: safeUrl(file.browser_download_url).href, size: file.size, sha256 } } : {}),
        };
      }
    }
    setSetting(ctx, 'update', { checkedAt: stamp(ctx), ...(latest ? { latest } : {}) });
    return latest;
  } catch (e) {
    setSetting(ctx, 'update', { ...(known ? { latest: known } : {}), checkedAt: stamp(ctx), error: e instanceof UserError ? 'HTTP' : why(e) });
    throw e instanceof UserError ? e : new UserError('update-unreachable', { host: new URL(api).host, detail: why(e) }, 502);
  }
}
/** Once a day, when it is not switched off. A computer without internet is no error. */
export async function dailyCheck(ctx: Ctx): Promise<void> {
  // Before the setup nobody has had a chance to switch this off.
  if (!ctx.updates || !ctx.db.get('SELECT 1 FROM users LIMIT 1') || getSetting<{ updateCheck?: boolean }>(ctx, 'general').updateCheck === false) return;
  const { checkedAt } = seen(ctx); if (checkedAt && ctx.now().getTime() - Date.parse(checkedAt) < 20 * 3_600_000) return;
  const before = newerVersion(ctx); await lookForUpdate(ctx).catch((e: unknown) => ctx.log.info(`No answer about updates: ${why(e)}`));
  const now = newerVersion(ctx); if (now && now !== before) { ctx.log.info(`Version ${now} is available`); ctx.bus.emit('live', { type: 'update' }); }
}

/** Checks what can be checked at once, then works in the background. The page asks for the state meanwhile. */
export async function startUpdate(ctx: Ctx, actor: Actor): Promise<void> {
  const o = optionsOf(ctx); const by = wayOf(o);
  if (by !== 'button') throw new UserError(by === 'git' ? 'update-git' : by === 'docker' ? 'update-docker' : 'update-by-hand', {}, 409);
  if (running.get(ctx)?.step) throw new UserError('update-running', {}, 409);
  const now: { step?: Step; percent?: number; failed?: UserError } = { step: 'backup' }; running.set(ctx, now);
  let release: Release;
  try {
    const latest = await lookForUpdate(ctx); const own = o.version ?? version;
    if (!latest || !isNewer(latest.version, own)) throw new UserError('update-none', { version: own }, 409);
    if (!latest.asset) throw new UserError('update-no-file', { version: latest.version }, 409);
    release = latest;
  } catch (e) { running.delete(ctx); throw e; }
  audit(ctx, actor, 'update', 'settings', undefined, `${o.version ?? version} > ${release.version}`);
  void install(ctx, o, release, now).catch((e: unknown) => {
    ctx.log.error(e, 'update'); delete now.step; delete now.percent;
    now.failed = e instanceof UserError ? e : new UserError('update-failed', { detail: why(e) });
  }).finally(() => ctx.bus.emit('live', { type: 'update' }));
}

async function install(ctx: Ctx, o: UpdateOptions, release: Release, now: { step?: Step; percent?: number }): Promise<void> {
  const from = o.version ?? version; const dir = join(o.root, '.update'); const asset = release.asset!;
  mkdirSync(dir, { recursive: true }); for (const old of ['next', 'part', 'ready.json', 'download']) rmSync(join(dir, old), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

  const backups = join(ctx.dataDir, 'backups'); mkdirSync(backups, { recursive: true });
  const copy = join(backups, `before-update-${from}-${stamp(ctx).slice(0, 19).replace(/[:T]/g, '-')}.db`); await ctx.db.snapshot(copy);

  now.step = 'download'; now.percent = 0; const packed = join(dir, 'download'); await download(asset, packed, (percent) => { now.percent = percent; });

  now.step = 'unpack'; delete now.percent; const part = join(dir, 'part'); mkdirSync(part);
  const top = `webedi-suite-${release.version}/`; const inside = relative(o.root, ctx.dataDir).split(sep)[0]!;
  const own = new Set(['', '.', '..', 'data', 'node_modules', '.git', '.update', '.runtime', inside]);
  const place = (name: string): string | undefined => {
    if (!name.startsWith(top) || !/^[\w@.+-]+(\/[\w@.+-]+)*$/.test(name)) return undefined;
    const rest = name.slice(top.length); const first = rest.split('/')[0]!; return own.has(first) || first.startsWith('.env') ? undefined : rest;
  };
  const wrong = (): UserError => new UserError('update-damaged', {}, 502);
  await unpackTar(packed, part, { place, wrong, maxBytes: maxUnpacked }); rmSync(packed, { force: true });
  if (!['package.json', 'package-lock.json', 'scripts/start.mjs', 'packages/server/src/main.ts'].every((f) => existsSync(join(part, f)))) throw wrong();
  const about = JSON.parse(readFileSync(join(part, 'package.json'), 'utf8')) as { name?: string; version?: string; engines?: { node?: string } };
  if (about.name !== 'webedi-suite' || about.version !== release.version) throw wrong();
  const node = /^>=(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(about.engines?.node ?? '');
  const needed = node ? [node[1], node[2] ?? '0', node[3] ?? '0'].join('.') : undefined; if (needed && isNewer(needed, process.versions.node)) throw new UserError('update-node', { needed, has: process.versions.node }, 409);

  renameSync(part, join(dir, 'next')); writeFileSync(join(dir, 'ready.json'), JSON.stringify({ from, to: release.version, dataDir: ctx.dataDir, copy }));
  now.step = 'restart'; ctx.log.info(`Version ${release.version} is ready and will replace ${from}`);
  // The page has to see this step before the server goes away.
  setTimeout(() => o.apply!(), 1500).unref();
}

async function download(asset: { url: string; size: number; sha256: string }, file: string, progress: (percent: number) => void): Promise<void> {
  mkdirSync(dirname(file), { recursive: true });
  const r = await fetch(safeUrl(asset.url), { headers: { 'user-agent': 'webedi-suite', accept: 'application/octet-stream' }, signal: AbortSignal.timeout(20 * 60_000) });
  // A redirect must not lead from HTTPS to an open connection.
  safeUrl(r.url); if (!r.ok || !r.body) throw new UserError('update-unreachable', { host: new URL(r.url).host, detail: `HTTP ${r.status}` }, 502);
  const hash = createHash('sha256'); let size = 0; const out = createWriteStream(file, { mode: 0o600 });
  try {
    for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length; if (size > Math.min(maxArchive, asset.size)) throw new UserError('update-damaged', {}, 502);
      hash.update(chunk); if (!out.write(chunk)) await new Promise<void>((ok, no) => { out.once('drain', () => { out.off('error', no); ok(); }); out.once('error', no); });
      progress(Math.round((size / asset.size) * 100));
    }
  } finally { await new Promise<void>((ok, no) => { out.once('error', no); out.end(() => ok()); }); }
  if (size !== asset.size || hash.digest('hex') !== asset.sha256) { rmSync(file, { force: true }); throw new UserError('update-damaged', {}, 502); }
}

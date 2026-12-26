/** A folder on this computer or in the network. The simplest way to connect an ERP system. */
import { existsSync } from 'node:fs';
import { access, constants, mkdir, open, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { watch } from 'chokidar';
import { system } from '../context.ts';
import type { Ctx } from '../context.ts';
import { messageBytes, receiveFile, safeFileName } from '../messages.ts';
import { TransportError, asTransportError, logStep, matcher } from './driver.ts';
import type { Driver, Open, Outcome } from './driver.ts';

/** A name that is not in use in the folder. */
async function freeName(dir: string, name: string): Promise<string> {
  const dot = name.lastIndexOf('.'); const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let n = 0; ; n++) { const candidate = n === 0 ? name : `${base}_${n}${ext}`; if (!existsSync(join(dir, candidate))) return candidate; }
}
/** Written under another name first: whoever watches the folder never sees half a file. */
export async function writeComplete(dir: string, name: string, bytes: Uint8Array, suffix: string): Promise<string> {
  const final = await freeName(dir, name); const temporary = join(dir, final + (suffix || '.tmp'));
  const f = await open(temporary, 'w');
  try { await f.writeFile(bytes); await f.sync(); } finally { await f.close(); }
  await rename(temporary, join(dir, final));
  return final;
}

async function poll(ctx: Ctx, c: Open): Promise<void> {
  const dir = c.config.inDir as string | undefined;
  if (!dir) return;
  const wanted = matcher(c.config.inPattern); const suffix = String(c.config.tmpSuffix ?? '.tmp');
  const names = (await readdir(dir, { withFileTypes: true })).filter((f) => f.isFile() && wanted(f.name) && !f.name.endsWith(suffix) && !f.name.startsWith('.')).map((f) => f.name).sort();
  for (const name of names) {
    const path = join(dir, name);
    const before = await stat(path);
    // Somebody may still be writing.
    if (before.size === 0 || ctx.now().getTime() - before.mtimeMs < 1000) { await new Promise((r) => { setTimeout(r, 1000); }); if ((await stat(path)).size !== before.size || before.size === 0) continue; }
    const r = receiveFile(ctx, system, { bytes: await readFile(path), fileName: name, source: 'folder', connectionId: c.id, ...(c.partnerId ? { partnerId: c.partnerId } : {}) });
    logStep(ctx, c.id, { level: 'info', step: 'file', code: r.duplicate ? 'duplicate' : 'received', detail: name });
    if (c.config.afterRead === 'delete') await rm(path);
    else { const done = join(dir, 'ok'); await mkdir(done, { recursive: true }); await rename(path, join(done, await freeName(done, name))); }
  }
}

export const folder: Driver = {
  poll,
  async send(ctx, c, jobs) {
    const out = new Map<number, Outcome>();
    for (const { job, message } of jobs) {
      try {
        const dir = c.config.outDir as string | undefined;
        if (!dir) throw new TransportError('net.no-out-folder', c.name, false);
        const name = await writeComplete(dir, safeFileName(message.file_name), messageBytes(ctx, message), String(c.config.tmpSuffix ?? '.tmp'));
        out.set(job.id, { ok: true, state: 'sent', text: join(dir, name) });
      } catch (e) { const t = asTransportError(e); out.set(job.id, { ok: false, code: t.code, detail: t.message, retry: t.retry }); }
    }
    return out;
  },
  async test(_ctx, c, report) {
    for (const [step, dir, mode] of [['receive', c.config.inDir, constants.R_OK | constants.W_OK], ['send', c.config.outDir, constants.W_OK]] as const) {
      if (!dir) { report({ step, state: 'ok', code: 'not-set' }); continue; }
      try {
        if (!(await stat(String(dir))).isDirectory()) throw new TransportError('net.no-folder', String(dir));
        await access(String(dir), mode);
        report({ step, state: 'ok', code: 'folder-ok', detail: String(dir) });
      } catch (e) { const t = asTransportError(e); report({ step, state: 'error', code: t.code, detail: t.message }); }
    }
  },
  watch(_ctx, c, found) {
    const dir = c.config.inDir as string | undefined;
    if (!dir) return () => undefined;
    // Network drives do not always tell about changes, the queue looks every minute as well.
    const w = watch(dir, { depth: 0, ignoreInitial: true, awaitWriteFinish: { stabilityThreshold: 700, pollInterval: 200 } });
    w.on('add', found).on('error', () => undefined);
    return () => { void w.close(); };
  },
};

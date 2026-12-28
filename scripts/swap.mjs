/**
 * Puts a prepared update in the place of the program, and takes it back when the new version does not start. The server has laid it ready in
 * `.update/next`. Only names that are part of the update are moved: `data`, `.runtime` and everything unknown stay where they are.
 *
 *   .update/next        the new version, checked and unpacked by the server
 *   .update/previous    the version before, stays there for a way back by hand
 *   .update/failed      a version that did not start
 *   .update/journal.json  exists while an update is under way, also after a power cut
 *   .update/last.json   how the last one went, shown on the page "About"
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { lockHash } from './build.mjs';

const at = (root, ...names) => join(root, '.update', ...names);
const read = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return undefined; } };
const write = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
const remove = (path) => rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** Virus scanners and open windows hold files on Windows for a moment. */
function move(from, to) {
  for (let i = 0; ; i++) {
    try { return renameSync(from, to); } catch (e) { if (i >= 40 || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(e.code)) throw e; sleep(250); }
  }
}
/** What starts the program comes last, so that the moment without it is as short as possible. */
const order = (name) => (name === 'scripts' ? 1 : name.startsWith('start.') ? 2 : 0);
/** Packages that npm has put into a workspace instead of the main folder. */
function moveNested(from, to) {
  if (!existsSync(join(from, 'packages'))) return;
  for (const name of readdirSync(join(from, 'packages'))) {
    const nested = join(from, 'packages', name, 'node_modules'); const target = join(to, 'packages', name);
    if (existsSync(nested) && existsSync(target) && !existsSync(join(target, 'node_modules'))) move(nested, join(target, 'node_modules'));
  }
}

/** 'moving' while files change places, 'starting' until the new version has answered for the first time. */
export const updateState = (root) => read(at(root, 'journal.json'))?.state;

export function applyUpdate(root) {
  const ready = read(at(root, 'ready.json')); if (!ready || !existsSync(at(root, 'next', 'package.json'))) throw new Error('No update is ready');
  remove(at(root, 'previous')); remove(at(root, 'failed')); mkdirSync(at(root, 'previous'));
  const entries = readdirSync(at(root, 'next')).sort((a, b) => order(a) - order(b) || a.localeCompare(b));
  const journal = { ...ready, entries, sameLock: lockHash(root) === lockHash(at(root, 'next')), state: 'moving' };
  write(at(root, 'journal.json'), journal); rmSync(at(root, 'ready.json'));
  for (const name of entries) {
    if (existsSync(join(root, name))) move(join(root, name), at(root, 'previous', name));
    move(at(root, 'next', name), join(root, name));
  }
  // The packages stay when they are the same ones. Otherwise the next start installs them, and the old ones wait for a way back.
  if (journal.sameLock) moveNested(at(root, 'previous'), root);
  else if (existsSync(join(root, 'node_modules'))) move(join(root, 'node_modules'), at(root, 'previous', 'node_modules'));
  write(at(root, 'journal.json'), { ...journal, state: 'starting' });
  return journal;
}

export function rollBack(root, reason) {
  const journal = read(at(root, 'journal.json')); if (!journal) return undefined;
  mkdirSync(at(root, 'failed'), { recursive: true }); mkdirSync(at(root, 'previous'), { recursive: true });
  if (journal.sameLock) moveNested(root, at(root, 'previous'));
  for (const name of [...journal.entries].reverse()) {
    const before = existsSync(at(root, 'previous', name)); const waiting = existsSync(at(root, 'next', name));
    // Not reached yet, so the old one is still in its place.
    if (!before && waiting) continue;
    if (existsSync(join(root, name)) && !waiting) { remove(at(root, 'failed', name)); move(join(root, name), at(root, 'failed', name)); }
    if (before) move(at(root, 'previous', name), join(root, name));
  }
  if (existsSync(at(root, 'previous', 'node_modules'))) {
    if (existsSync(join(root, 'node_modules'))) { remove(at(root, 'failed', 'node_modules')); move(join(root, 'node_modules'), at(root, 'failed', 'node_modules')); }
    move(at(root, 'previous', 'node_modules'), join(root, 'node_modules'));
  }
  restoreDatabase(journal);
  end(root, { ok: false, from: journal.from, to: journal.to, reason: String(reason ?? '').slice(0, 2000) });
  return journal;
}

export function finishUpdate(root) {
  const journal = read(at(root, 'journal.json')); if (!journal) return;
  end(root, { ok: true, from: journal.from, to: journal.to });
}
function end(root, result) {
  write(at(root, 'last.json'), { ...result, at: new Date().toISOString() });
  rmSync(at(root, 'journal.json'), { force: true });
  try { remove(at(root, 'next')); } catch { /* removed by the next update */ }
}

const versionOf = (file) => { const { DatabaseSync } = process.getBuiltinModule('node:sqlite'); const db = new DatabaseSync(file, { readOnly: true }); try { return db.prepare('PRAGMA user_version').get().user_version; } finally { db.close(); } };
/** The old version cannot read a database that the new one has changed. It gets the copy made before, the other one is kept. */
function restoreDatabase({ dataDir, copy }) {
  // PostgreSQL: only the server can reach it. The old version takes the copy when it finds changes of the new one.
  if (process.env.WEBEDI_DATABASE && copy && existsSync(copy)) { copyFileSync(copy, join(dataDir, 'rollback.db')); return; }
  const file = join(dataDir ?? '', 'webedi.db');
  if (!copy || !existsSync(copy) || !existsSync(file) || versionOf(file) === versionOf(copy)) return;
  const aside = join(dataDir, `before-rollback-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`); mkdirSync(aside, { recursive: true });
  for (const name of ['webedi.db', 'webedi.db-wal', 'webedi.db-shm']) if (existsSync(join(dataDir, name))) move(join(dataDir, name), join(aside, name));
  copyFileSync(copy, file);
}

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync as renameNow, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import * as sqlite from 'node:sqlite';
import { gzipSync } from 'node:zlib';
import { afterEach, expect, test } from 'vitest';
import { notesOf, pack } from '../../../scripts/release.mjs';
import { applyUpdate, finishUpdate, rollBack, updateState } from '../../../scripts/swap.mjs';
import { tarEnd, tarHeader, tarPadding } from '../src/tar.ts';
import { dailyCheck, isNewer } from '../src/updates.ts';
import { client, collected, password, temporary, world } from './helpers.ts';
import type { World } from './helpers.ts';

const closers: (() => unknown)[] = [];
afterEach(async () => { for (const c of closers.splice(0).reverse()) await c(); });
const folder = (): string => { const dir = temporary(); closers.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })); return dir; };
const put = (root: string, files: Record<string, string>): void => { for (const [name, text] of Object.entries(files)) { mkdirSync(join(root, name, '..'), { recursive: true }); writeFileSync(join(root, name), text); } };
const about = (version: string, more = {}): string => JSON.stringify({ name: 'webedi-suite', version, engines: { node: '>=24.15' }, ...more });
const program = (version: string, more: Record<string, string> = {}): Record<string, string> => ({ 'package.json': about(version), 'package-lock.json': '{}', 'scripts/start.mjs': `// ${version}`, 'packages/server/src/main.ts': `// ${version}`, 'start.sh': '#!/bin/sh', ...more });
function archive(version: string, files = program(version)): Buffer { const dir = folder(); put(dir, files); return pack(dir, version, Object.keys(files))[`webedi-suite-${version}.tar.gz`]!; }

interface Fake { api: string; version: string; file: Buffer; digest: string | null; status: number; size?: number; asked: { url: string; agent: string | undefined; headers: string }[] }
/** Answers like the interface of GitHub. */
async function github(version: string, file = archive(version)): Promise<Fake> {
  const fake: Fake = { api: '', version, file, digest: `sha256:${createHash('sha256').update(file).digest('hex')}`, status: 200, asked: [] };
  const server = createServer((req, res) => {
    fake.asked.push({ url: req.url!, agent: req.headers['user-agent'], headers: JSON.stringify(req.headers) });
    if (req.url === '/download') { res.end(fake.file); return; }
    res.writeHead(fake.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ tag_name: `v${fake.version}`, name: `WebEDI Suite ${fake.version}`, body: '- something new', published_at: '2026-12-27T10:00:00Z', html_url: `https://github.com/ubden/ediwebsuite/releases/tag/v${fake.version}`, assets: [
      { name: `webedi-suite-${fake.version}.zip`, size: 1, digest: 'sha256:00', browser_download_url: `${fake.api}/wrong` },
      { name: `webedi-suite-${fake.version}.tar.gz`, size: fake.size ?? fake.file.length, digest: fake.digest, browser_download_url: `${fake.api}/download` }] }));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok)); fake.api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  closers.push(() => new Promise((ok) => { server.closeAllConnections(); server.close(ok); })); return fake;
}
async function installed(fake: Fake, o: { apply?: boolean; git?: boolean } = {}): Promise<World & { root: string; applied: () => number }> {
  const root = folder(); put(root, program('2.0.0')); if (o.git) mkdirSync(join(root, '.git')); let applied = 0;
  const w = await world({ updates: { root, api: fake.api, version: '2.0.0', ...(o.apply === false ? {} : { apply: () => { applied++; } }) } }); closers.push(() => w.stop());
  return { ...w, root, applied: () => applied };
}
const until = async <T>(look: () => Promise<T | undefined | false> | T | undefined | false): Promise<T> => { for (let i = 0; i < 200; i++) { const x = await look(); if (x) return x; await new Promise((ok) => setTimeout(ok, 50)); } throw new Error('Nothing happened in 10 seconds'); };

test('only complete, higher versions count as newer', () => {
  expect(isNewer('2.0.1', '2.0.0')).toBe(true); expect(isNewer('2.10.0', '2.9.9')).toBe(true); expect(isNewer('3.0.0', '2.99.99')).toBe(true);
  for (const [a, b] of [['2.0.0', '2.0.0'], ['1.9.9', '2.0.0'], ['2.1.0-beta.1', '2.0.0'], ['1', '0.1.0'], ['', '2.0.0'], ['2.1', '2.0.0']] as const) expect(isNewer(a, b), `${a} ${b}`).toBe(false);
});

test('a new version is found, told to administrators only, and says nothing about this computer', async () => {
  const fake = await github('2.0.1'); const w = await installed(fake);
  expect(await w.admin.get('/api/update')).toMatchObject({ version: '2.0.0', newer: false, by: 'button', automatic: true });
  await w.admin.send('POST', '/api/update/check');
  expect(await w.admin.get('/api/update')).toMatchObject({ newer: true, latest: { version: '2.0.1', notes: '- something new', asset: { size: fake.file.length } } });
  expect(await w.admin.get('/api/state')).toMatchObject({ update: '2.0.1' });
  expect(fake.asked).toHaveLength(1); expect(fake.asked[0]).toMatchObject({ url: '/repos/ubden/ediwebsuite/releases/latest', agent: 'webedi-suite' });
  expect(fake.asked[0]!.headers).not.toMatch(/Test Metal|2\.0\.0|cookie|authorization/i);

  await w.admin.send('POST', '/api/users', { login: 'op', name: 'Operator', password, role: 'operator', lang: 'en', active: true });
  const op = client(w.app); await op.send('POST', '/api/login', { login: 'op', password });
  expect(await op.get('/api/state')).not.toHaveProperty('update');
  await op.get('/api/update', 403); await op.send('POST', '/api/update/check', {}, 403); await op.send('POST', '/api/update/install', {}, 403);
  await client(w.app).send('POST', '/api/update/install', {}, 401); expect(w.applied()).toBe(0);
});

test('the daily look keeps to once a day and to the switch', async () => {
  const fake = await github('2.0.1'); const w = await installed(fake); const { ctx } = w.app;
  await dailyCheck(ctx); expect(fake.asked).toHaveLength(1); await dailyCheck(ctx); expect(fake.asked).toHaveLength(1);
  ctx.db.run("UPDATE settings SET data = json_set(data, '$.checkedAt', '2020-01-01T00:00:00.000Z') WHERE name = 'update'"); await dailyCheck(ctx); expect(fake.asked).toHaveLength(2);
  ctx.db.run("UPDATE settings SET data = json_set(data, '$.checkedAt', '2020-01-01T00:00:00.000Z') WHERE name = 'update'");
  const general = await w.admin.get('/api/settings/general'); await w.admin.send('PUT', '/api/settings/general', { ...(general.data ?? general), updateCheck: false });
  await dailyCheck(ctx); expect(fake.asked).toHaveLength(2); expect(await w.admin.get('/api/update')).toMatchObject({ automatic: false });
});

test('an update is saved, checked, unpacked and handed over', async () => {
  const fake = await github('2.0.1'); const w = await installed(fake);
  await w.admin.send('POST', '/api/update/install'); await until(() => w.applied() === 1);
  const dir = join(w.root, '.update'); const ready = JSON.parse(readFileSync(join(dir, 'ready.json'), 'utf8')) as { from: string; to: string; copy: string };
  expect(ready).toMatchObject({ from: '2.0.0', to: '2.0.1', dataDir: w.app.ctx.dataDir }); expect(readFileSync(join(dir, 'next/scripts/start.mjs'), 'utf8')).toBe('// 2.0.1');
  const copy = new sqlite.DatabaseSync(ready.copy, { readOnly: true }); expect(copy.prepare('SELECT count(*) AS n FROM users').get()).toEqual({ n: 1 }); copy.close();
  expect(readFileSync(join(w.root, 'scripts/start.mjs'), 'utf8'), 'the running program stays as it is').toBe('// 2.0.0');
  expect((await w.admin.get('/api/audit')).some((a: { action: string; detail: string }) => a.action === 'update' && a.detail === '2.0.0 > 2.0.1')).toBe(true);
});

test('a file that is not the announced one changes nothing', async () => {
  const cases: [string, (f: Fake) => void][] = [
    ['other content', (f) => { f.file = archive('2.0.1', program('2.0.1', { 'extra.txt': 'x' })); }],
    ['other checksum', (f) => { f.digest = `sha256:${'0'.repeat(64)}`; }],
    ['cut off', (f) => { f.size = f.file.length + 10; }],
  ];
  for (const [name, change] of cases) {
    const fake = await github('2.0.1'); const w = await installed(fake); const size = fake.file.length; change(fake); if (name === 'other content') fake.size = size;
    await w.admin.send('POST', '/api/update/install'); const u = await until(async () => { const s = await w.admin.get('/api/update'); return s.failed && s; });
    expect(u.failed.en, name).toMatch(/SHA-256 differs/); expect(u.running).toBeUndefined(); expect(w.applied()).toBe(0); expect(existsSync(join(w.root, '.update/next')), name).toBe(false);
  }
  collected.length = 0;
});

test('an archive with a right checksum still has to be this program', async () => {
  const bad = (name: string): Buffer => gzipSync(Buffer.concat([tarHeader(name, 1, new Date()), Buffer.from('x'), tarPadding(1), tarEnd()]));
  const files: [string, Buffer, RegExp][] = [
    ['outside', bad('webedi-suite-2.0.1/../../evil.txt'), /SHA-256/], ['absolute', bad('/evil.txt'), /SHA-256/], ['data', bad('webedi-suite-2.0.1/data/webedi.db'), /SHA-256/], ['git', bad('webedi-suite-2.0.1/.git/config'), /SHA-256/], ['stream', bad('webedi-suite-2.0.1/a:b'), /SHA-256/],
    ['other version', archive('2.0.1', { ...program('2.0.1'), 'package.json': about('9.9.9') }), /SHA-256/], ['no archive', Buffer.from('nothing'), /SHA-256/],
    ['newer Node.js', archive('2.0.1', { ...program('2.0.1'), 'package.json': about('2.0.1', { engines: { node: '>=99.1' } }) }), /needs Node\.js 99\.1\.0/],
  ];
  await Promise.all(files.map(async ([name, file, text]) => {
    const fake = await github('2.0.1', file); const w = await installed(fake); await w.admin.send('POST', '/api/update/install');
    const u = await until(async () => { const s = await w.admin.get('/api/update'); return s.failed && s; });
    expect(u.failed.en, name).toMatch(text); expect(w.applied(), name).toBe(0); expect(existsSync(join(w.root, '.update/next')), name).toBe(false); expect(existsSync(join(w.root, '..', 'evil.txt'))).toBe(false);
  }));
  collected.length = 0;
});

test('nothing to install, no checksum, no answer, managed with git, started by hand', async () => {
  const same = await installed(await github('2.0.0')); await same.admin.send('POST', '/api/update/install', {}, 409);
  const old = await installed(await github('1.0.0')); await old.admin.send('POST', '/api/update/install', {}, 409); expect(await old.admin.get('/api/update')).toMatchObject({ newer: false });
  const bare = await github('2.0.1'); bare.digest = null; const w = await installed(bare); await w.admin.send('POST', '/api/update/install', {}, 409);
  const down = await github('2.0.1'); const d = await installed(down); await d.admin.send('POST', '/api/update/check'); down.status = 500; await d.admin.send('POST', '/api/update/check', {}, 502);
  expect(await d.admin.get('/api/update'), 'what was known stays known').toMatchObject({ error: 'HTTP 500', newer: true });
  const none = await github('2.0.1'); none.status = 404; const n = await installed(none); await n.admin.send('POST', '/api/update/check'); expect(await n.admin.get('/api/update')).toMatchObject({ newer: false });
  const git = await installed(await github('2.0.1'), { git: true }); expect(await git.admin.get('/api/update')).toMatchObject({ by: 'git' }); await git.admin.send('POST', '/api/update/install', {}, 409);
  const hand = await installed(await github('2.0.1'), { apply: false }); expect(await hand.admin.get('/api/update')).toMatchObject({ by: 'hand' }); await hand.admin.send('POST', '/api/update/install', {}, 409);
});

test('an open connection to another computer is refused', async () => {
  const w = await world({ updates: { root: folder(), api: 'http://example.org', version: '2.0.0' } }); closers.push(() => w.stop());
  expect((await w.admin.send('POST', '/api/update/check', {}, 502)).text.en).toMatch(/not safe/);
});

test('the licence and the terms can be read before signing in, and nothing else', async () => {
  const w = await world(); closers.push(() => w.stop()); const guest = client(w.app);
  expect((await guest.get('/api/legal/license')).text).toMatch(/Apache License/);
  for (const [name, word] of [['terms-tr', 'Kullanım koşulları'], ['terms-en', 'Terms of use'], ['terms-de', 'Nutzungsbedingungen'], ['notice', 'Ubden'], ['third-party', 'IBM Plex']] as const) expect((await guest.get(`/api/legal/${name}`)).text, name).toContain(word);
  await guest.get('/api/legal/constructor', 404); await guest.get('/api/legal/..%2Fpackage.json', 404);
});

// ------------------------------------------------------------ putting it in place

const database = (file: string, version: number, text: string): void => { mkdirSync(join(file, '..'), { recursive: true }); const db = new sqlite.DatabaseSync(file); db.exec(`PRAGMA user_version = ${version}; CREATE TABLE IF NOT EXISTS t (x TEXT); DELETE FROM t; INSERT INTO t VALUES ('${text}')`); db.close(); };
const said = (file: string): unknown => { const db = new sqlite.DatabaseSync(file, { readOnly: true }); try { return (db.prepare('SELECT x FROM t').get() as { x: string }).x; } finally { db.close(); } };
function prepared(lock = '{}'): string {
  const root = folder(); const old = { ...program('2.0.0'), 'old-only.txt': 'old', 'packages/gone.txt': 'old' };
  put(root, { ...old, '.env': 'mine', 'mine/notes.txt': 'mine', 'node_modules/a/index.js': 'a', 'packages/server/node_modules/b/index.js': 'b', '.runtime/node/node.exe': 'node' });
  database(join(root, 'data/webedi.db'), 5, 'data'); database(join(root, 'copy.db'), 5, 'data');
  put(join(root, '.update/next'), { ...program('2.0.1'), 'package-lock.json': lock, 'new-only.txt': 'new' });
  put(root, { '.update/ready.json': JSON.stringify({ from: '2.0.0', to: '2.0.1', dataDir: join(root, 'data'), copy: join(root, 'copy.db') }) }); return root;
}
const tree = (root: string): string[] => readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => `${join(e.parentPath, e.name).slice(root.length + 1).replaceAll('\\', '/')}=${readFileSync(join(e.parentPath, e.name), 'latin1').slice(0, 40)}`).filter((x) => !x.startsWith('.update/')).sort();

test('the new version takes the place of the old one, everything else stays', () => {
  const root = prepared(); applyUpdate(root); expect(updateState(root)).toBe('starting');
  const now = tree(root).join('\n');
  for (const x of ['scripts/start.mjs=// 2.0.1', 'new-only.txt=new', '.env=mine', 'mine/notes.txt=mine', 'node_modules/a/index.js=a', 'packages/server/node_modules/b/index.js=b', '.runtime/node/node.exe=node']) expect(now).toContain(x);
  expect(now, 'files the new version no longer has').not.toContain('packages/gone.txt'); expect(said(join(root, 'data/webedi.db'))).toBe('data');
  finishUpdate(root); expect(updateState(root)).toBeUndefined(); expect(JSON.parse(readFileSync(join(root, '.update/last.json'), 'utf8'))).toMatchObject({ ok: true, from: '2.0.0', to: '2.0.1' });
});

test('going back restores every file, also with other packages and a changed database', () => {
  for (const lock of ['{}', '{"other":1}']) {
    const root = prepared(lock); const before = tree(root); applyUpdate(root);
    if (lock !== '{}') { expect(existsSync(join(root, 'node_modules'))).toBe(false); put(root, { 'node_modules/new/index.js': 'new', 'packages/server/node_modules/c/index.js': 'c' }); }
    database(join(root, 'data/webedi.db'), 6, 'changed by the new version');
    rollBack(root, 'it did not start');
    expect(tree(root).filter((x) => !x.startsWith('data/'))).toEqual(before.filter((x) => !x.startsWith('data/')));
    expect(said(join(root, 'data/webedi.db'))).toBe('data'); const kept = readdirSync(join(root, 'data')).find((x) => x.startsWith('before-rollback-'))!; expect(said(join(root, 'data', kept, 'webedi.db'))).toBe('changed by the new version');
    expect(JSON.parse(readFileSync(join(root, '.update/last.json'), 'utf8'))).toMatchObject({ ok: false, reason: 'it did not start' });
  }
});

test('a power cut at any point can be taken back', () => {
  const names = ['new-only.txt', 'package-lock.json', 'package.json', 'packages', 'scripts', 'start.sh'];
  for (let done = 0; done <= names.length; done++) for (const half of [false, true]) {
    if (half && done === names.length) continue;
    const root = prepared(); const before = tree(root); const whole = prepared(); applyUpdate(whole);
    // The same steps as the real thing, stopped after `done` names, or between taking the old one away and putting the new one there.
    const journal = JSON.parse(readFileSync(join(whole, '.update/journal.json'), 'utf8')) as { entries: string[] }; expect([...journal.entries].sort()).toEqual([...names].sort());
    mkdirSync(join(root, '.update/previous')); writeFileSync(join(root, '.update/journal.json'), JSON.stringify({ ...journal, state: 'moving', dataDir: join(root, 'data'), copy: join(root, 'copy.db') }));
    journal.entries.forEach((n, i) => {
      const old = join(root, n); const aside = join(root, '.update/previous', n);
      if ((i < done || (half && i === done)) && existsSync(old)) renameNow(old, aside);
      if (i < done) renameNow(join(root, '.update/next', n), old);
    });
    expect(updateState(root)).toBe('moving'); rollBack(root, 'power cut'); expect(tree(root), `${done} ${half}`).toEqual(before);
  }
});

test('the notes of a release come from the change log', () => {
  expect(notesOf('# Changes\n\n## 2.0.1 - 2026-12-27\n\n- b\n\n## 2.0.0\n\n- a\n', '2.0.1')).toBe('- b\n'); expect(() => notesOf('## 2.0.10\n', '2.0.1')).toThrow(/says nothing/);
});

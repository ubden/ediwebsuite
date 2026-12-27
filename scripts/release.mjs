/**
 * Packs a version: `node scripts/release.mjs` writes these files into `release/`.
 *
 *   webedi-suite-<version>.zip      to install by hand
 *   webedi-suite-<version>.tar.gz   the same, for Linux and macOS, and what the button "Update" fetches
 *   SHA256SUMS.txt, notes.md        checksums, and the part of CHANGELOG.md about this version
 *
 * The user interface is built and inside. The packages of others are not: the first start installs them with `npm ci`.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync, gzipSync } from 'node:zlib';
import { build, isBuilt } from './build.mjs';
import { tarEnd, tarHeader, tarPadding } from '../packages/server/src/tar.ts';

const left = [/^\.git/, /^demo\//, /^packages\/[^/]+\/test\//, /^scripts\/test\//, /^vitest\.config\.ts$/];
export function filesOf(root) {
  const { stdout, status } = spawnSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, maxBuffer: 64 * 1024 ** 2 }); if (status !== 0) throw new Error('git ls-files failed');
  const dist = 'packages/web/dist'; const built = readdirSync(join(root, dist), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(root.length).replaceAll('\\', '/').replace(/^\//, ''));
  return [...new Set([...stdout.toString().split('\0').filter((f) => f && !left.some((x) => x.test(f)) && statSync(join(root, f), { throwIfNoEntry: false })), ...built])].sort();
}
export function pack(root, version, files, at = new Date()) {
  const top = `webedi-suite-${version}/`; const tar = []; const zip = []; const central = []; let offset = 0;
  // Two seconds are the finest step of the date in a zip.
  const time = (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1); const date = ((at.getUTCFullYear() - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate();
  for (const file of files) {
    const name = top + file; const data = readFileSync(join(root, file)); const mode = file.endsWith('.sh') ? 0o755 : 0o644;
    if (!/^[\w@.+-]+(\/[\w@.+-]+)*$/.test(name)) throw new Error(`An update would not accept the name ${name}`);
    tar.push(tarHeader(name, data.length, at, mode), data, tarPadding(data.length));
    const raw = deflateRawSync(data, { level: 9 }); const n = Buffer.from(name);
    const head = Buffer.alloc(26); [20, 0x0800, 8, time, date].forEach((v, i) => head.writeUInt16LE(v, i * 2)); head.writeUInt32LE(crc32(data), 10); head.writeUInt32LE(raw.length, 14); head.writeUInt32LE(data.length, 18); head.writeUInt16LE(n.length, 22);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(((0o100000 | mode) << 16) >>> 0, 6); tail.writeUInt32LE(offset, 10);
    zip.push(Buffer.from('PK\x03\x04', 'latin1'), head, n, raw); central.push(Buffer.from('PK\x01\x02\x14\x03', 'latin1'), head, tail, n); offset += 30 + n.length + raw.length;
  }
  tar.push(tarEnd());
  const list = Buffer.concat(central); const end = Buffer.alloc(22); end.write('PK\x05\x06', 'latin1'); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(offset, 16);
  return { [`webedi-suite-${version}.tar.gz`]: gzipSync(Buffer.concat(tar), { level: 9 }), [`webedi-suite-${version}.zip`]: Buffer.concat([...zip, list, end]) };
}
/** The part of the change log about one version, without its heading. */
export function notesOf(changelog, version) {
  const part = changelog.replaceAll('\r', '').split(/^## /m).find((x) => x.startsWith(`${version} `) || x.startsWith(`${version}\n`));
  if (!part) throw new Error(`CHANGELOG.md says nothing about ${version}`);
  return `${part.slice(part.indexOf('\n') + 1).trim()}\n`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url))); const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const tag = process.env.GITHUB_REF_TYPE === 'tag' ? process.env.GITHUB_REF_NAME : undefined;
  if (tag && tag !== `v${version}`) { console.error(`The tag is ${tag}, the program says ${version}. Run node scripts/version.mjs first.`); process.exit(1); }
  const notes = notesOf(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), version);
  if (!isBuilt(root) && build(root) !== 0) process.exit(1);
  const files = filesOf(root); const out = join(root, 'release'); rmSync(out, { recursive: true, force: true }); mkdirSync(out);
  const packed = pack(root, version, files); const sums = Object.entries(packed).map(([name, data]) => { writeFileSync(join(out, name), data); return `${createHash('sha256').update(data).digest('hex')}  ${name}\n`; });
  writeFileSync(join(out, 'SHA256SUMS.txt'), sums.join('')); writeFileSync(join(out, 'notes.md'), notes);
  console.log(`${files.length} files`); for (const [name, data] of Object.entries(packed)) console.log(`release/${name}  ${(data.length / 1024 ** 2).toFixed(1)} MB`);
}

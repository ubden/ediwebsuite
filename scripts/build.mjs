// Builds the user interface and notes from which sources, so that the start knows whether it has to be built again.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const sources = ['packages/core/src', 'packages/label/src', 'packages/web/src', 'packages/web/public', 'packages/web/index.html', 'packages/web/pwa.ts', 'packages/web/vite.config.ts'];
/** The same for the same content: dates and line endings differ between a download, a copy and a working folder of git. */
export function sourceHash(root) {
  const hash = createHash('sha256'); const list = [];
  const add = (path) => { const full = join(root, path); if (!existsSync(full)) return; if (statSync(full).isDirectory()) for (const name of readdirSync(full)) add(`${path}/${name}`); else list.push(path); };
  sources.forEach(add);
  for (const path of list.sort()) hash.update(path).update('\0').update(readFileSync(join(root, path), 'latin1').replaceAll('\r', '')).update('\0');
  return hash.update(lockHash(root)).digest('hex');
}
/** Changes with the packages of others, not with our own version number: an update with the same packages does not fetch them again. */
export function lockHash(root) {
  const file = join(root, 'package-lock.json'); if (!existsSync(file)) return '';
  const lock = JSON.parse(readFileSync(file, 'utf8')); delete lock.version;
  for (const [name, one] of Object.entries(lock.packages ?? {})) if (!name.includes('node_modules')) delete one.version;
  return createHash('sha256').update(JSON.stringify(lock)).digest('hex');
}
const stamp = (root) => join(root, 'packages/web/dist/source.txt');
export const isBuilt = (root) => existsSync(join(root, 'packages/web/dist/index.html')) && existsSync(stamp(root)) && readFileSync(stamp(root), 'utf8').trim() === sourceHash(root);
export function build(root) {
  const { status } = spawnSync(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'warn'], { cwd: join(root, 'packages/web'), stdio: 'inherit' });
  if (status === 0) writeFileSync(stamp(root), `${sourceHash(root)}\n`);
  return status ?? 1;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) { const code = build(fileURLToPath(new URL('..', import.meta.url))); if (code === 0) console.log('The user interface is built.'); process.exit(code); }

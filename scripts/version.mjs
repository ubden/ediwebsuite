// node scripts/version.mjs 2.1.0   writes the version into every package. Without a number it shows the current one and fails when the packages differ.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
const root = new URL('..', import.meta.url); const to = process.argv[2];
const files = ['package.json', ...readdirSync(new URL('packages/', root)).map((n) => `packages/${n}/package.json`)];
const read = (f) => readFileSync(new URL(f, root), 'utf8');
if (!to) {
  const all = files.map((f) => [f, JSON.parse(read(f)).version]); const lock = JSON.parse(read('package-lock.json'));
  all.push(['package-lock.json', lock.version], ...files.map((f) => [`package-lock.json: ${f}`, lock.packages[f.replace(/\/?package\.json$/, '')].version]));
  const wrong = all.filter(([, v]) => v !== all[0][1]); console.log(all[0][1]); for (const [f, v] of wrong) console.error(`${f} says ${v}`);
  process.exit(wrong.length ? 1 : 0);
}
if (!/^\d+\.\d+\.\d+$/.test(to)) { console.error('A version looks like 2.1.0'); process.exit(1); }
for (const f of files) writeFileSync(new URL(f, root), read(f).replace(/("version":\s*")[^"]*"/, `$1${to}"`));
const lock = JSON.parse(read('package-lock.json')); lock.version = to; for (const f of files) lock.packages[f.replace(/\/?package\.json$/, '')].version = to;
writeFileSync(new URL('package-lock.json', root), `${JSON.stringify(lock, null, 2)}\n`);
console.log(`Now ${to}. Add it to CHANGELOG.md.`);

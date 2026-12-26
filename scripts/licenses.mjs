// Writes THIRD-PARTY.md: every package that runs with the program or is built into the user interface. Run it after changing packages.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const { packages } = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
const fromFile = (dir) => {
  const file = existsSync(dir) ? readdirSync(dir).find((f) => /^licen[cs]e/i.test(f)) : undefined; if (!file) return undefined;
  const text = readFileSync(join(dir, file), 'utf8');
  return /Apache License/.test(text) ? 'Apache-2.0' : /Permission is hereby granted, free of charge/.test(text) ? 'MIT' : /Redistribution and use/.test(text) ? 'BSD' : undefined;
};
const rows = new Map();
for (const [path, p] of Object.entries(packages)) {
  if (!path.includes('node_modules/') || p.link || p.dev || p.devOptional) continue;
  const dir = join(root, path); const name = path.split('node_modules/').pop();
  if (p.optional && !existsSync(dir)) continue;
  rows.set(`${name} ${p.version}`, [name, p.version, p.license ?? fromFile(dir) ?? 'see package']);
}
const list = [...rows.values()].sort((a, b) => a[0].localeCompare(b[0]));
const unclear = list.filter((r) => r[2] === 'see package' || /(^|[^L])GPL|AGPL|LGPL/.test(r[2]));
writeFileSync(join(root, 'THIRD-PARTY.md'), `# Packages of others

WebEDI Suite is licensed under Apache-2.0. It uses these packages, each under its own licence. The full texts are in
\`node_modules/<package>\` after the first start. This list is made by \`node scripts/licenses.mjs\`.

Fonts: Roboto Condensed (labels, [OFL-1.1](packages/label/fonts/OFL.txt)), IBM Plex Sans and IBM Plex Mono (user interface, OFL-1.1).

| Package | Version | Licence |
|---|---|---|
${list.map((r) => `| ${r.join(' | ')} |`).join('\n')}
`);
console.log(`${list.length} packages`, unclear.length > 0 ? `\nLook at these: ${unclear.map((r) => r.join(' ')).join(', ')}` : '');

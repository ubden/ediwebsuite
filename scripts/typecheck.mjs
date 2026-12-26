// Type checks every package at the same time.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
const root = new URL('..', import.meta.url);
const only = process.argv.slice(2);
const names = (only.length ? only : ['core', 'label', 'protocols', 'server', 'web'])
  .filter((n) => existsSync(new URL(`packages/${n}/tsconfig.json`, root)));
const tsc = new URL('node_modules/typescript/bin/tsc', root);
const codes = await Promise.all(names.map((n) => new Promise((res) => {
  let out = '';
  const p = spawn(process.execPath, [decodeURIComponent(tsc.pathname).replace(/^\/(\w:)/, '$1'), '-p', `packages/${n}`], { cwd: root });
  p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
  p.on('close', (c) => { console.log(`${c ? 'FAIL' : 'ok  '} ${n}${out ? '\n' + out : ''}`); res(c); });
})));
process.exit(codes.some(Boolean) ? 1 : 0);

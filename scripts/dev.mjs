// Server that restarts on changes, and the user interface with live reload on http://localhost:5173
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const run = (args, cwd = root) => spawn(process.execPath, args, { cwd, stdio: 'inherit', env: process.env });
const parts = [run(['--watch-path=packages/server/src', '--watch-path=packages/core/src', '--use-system-ca', 'packages/server/src/main.ts']), run([`${root}/node_modules/vite/bin/vite.js`], `${root}/packages/web`)];
const stop = () => { for (const p of parts) p.kill(); process.exit(0); };
process.on('SIGINT', stop).on('SIGTERM', stop);

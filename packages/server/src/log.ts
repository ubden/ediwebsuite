/** Log on the screen and in one file per day. */
import { appendFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Log } from './context.ts';

export function fileLog(dataDir: string, options: { quiet?: boolean } = {}): Log {
  const dir = join(dataDir, 'logs'); mkdirSync(dir, { recursive: true });
  for (const old of readdirSync(dir).filter((f) => /^webedi-\d{4}-\d\d-\d\d\.log$/.test(f)).sort().slice(0, -30)) rmSync(join(dir, old), { force: true });
  const write = (level: 'info' | 'warn' | 'error', o: unknown, msg?: string): void => {
    const at = new Date().toISOString();
    const body = [msg, o instanceof Error ? o.stack ?? o.message : typeof o === 'string' ? o : JSON.stringify(o)].filter(Boolean).join(': ');
    try { appendFileSync(join(dir, `webedi-${at.slice(0, 10)}.log`), `${at} ${level.toUpperCase()} ${body}\n`); } catch { /* a full disk must not stop the program */ }
    if (!options.quiet) (level === 'error' ? console.error : console.log)(`${new Date().toLocaleTimeString('sv')} ${body}`);
  };
  return { info: (o, m) => write('info', o, m), warn: (o, m) => write('warn', o, m), error: (o, m) => write('error', o, m) };
}

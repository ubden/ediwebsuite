/** OpenSSL as the second opinion. It is not on every machine, so tests that need it are skipped without it. */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const run = (...args: string[]) => spawnSync('openssl', args, { encoding: 'utf8' });
const version = run('version').stdout ?? '';

export const hasOpenssl = /^OpenSSL 3\./.test(version);
/** Builds without zlib do not know the option at all. */
export const hasOpensslZlib = hasOpenssl && /^\s*-compress/m.test(run('cms', '-help').stderr ?? '');
export const hasLegacyProvider = hasOpenssl && run('list', '-providers', '-provider', 'legacy', '-provider', 'default').stdout.includes('legacy');

export class Sandbox {
  readonly dir = mkdtempSync(join(tmpdir(), 'webedi-test-'));

  path(name: string): string {
    return join(this.dir, name);
  }

  write(name: string, data: string | Uint8Array): string {
    writeFileSync(this.path(name), data);
    return this.path(name);
  }

  read(name: string): Buffer {
    return readFileSync(this.path(name));
  }

  /** Runs openssl in the folder. Throws when it fails. */
  openssl(...args: string[]): Buffer {
    return execFileSync('openssl', args, { cwd: this.dir, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 2 ** 30 });
  }

  remove(): void {
    rmSync(this.dir, { recursive: true, force: true });
  }
}

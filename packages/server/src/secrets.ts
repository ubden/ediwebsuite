/** Passwords and private keys are stored encrypted. The master key lies outside of the database. */
import { execFile } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const prefix = 'enc:1:';

/** Windows binds the key to the user account. The value goes in through the environment, never through the command line. */
async function dpapi(action: 'Protect' | 'Unprotect', data: Buffer): Promise<Buffer> {
  const script = `$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${action}([Convert]::FromBase64String($env:WEBEDI_KEY),$null,'CurrentUser'))`;
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { env: { ...process.env, WEBEDI_KEY: data.toString('base64') }, timeout: 60_000, windowsHide: true });
  const out = Buffer.from(stdout.trim(), 'base64');
  if (out.length === 0) throw new Error('DPAPI gave no result');
  return out;
}

export function seal(key: Uint8Array, plain: Uint8Array): Buffer {
  const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}
export function unseal(key: Uint8Array, sealed: Uint8Array): Buffer {
  const b = Buffer.from(sealed); const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12), { authTagLength: 16 });
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}
export const passwordKey = (password: string, salt: Uint8Array): Buffer => scryptSync(password.normalize('NFKC'), salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

export class Secrets {
  #key: Buffer | undefined;
  /** How the master key is protected: 'dpapi' or 'file'. */
  protection: 'dpapi' | 'file' = 'file';
  readonly #file: string;
  /** Resolves when the key is readable. DPAPI needs some seconds after a cold start. */
  readonly ready: Promise<void>;

  constructor(dataDir: string, options: { dpapi?: boolean } = {}) {
    this.#file = join(dataDir, 'master.key');
    this.ready = this.#load(options.dpapi ?? process.platform === 'win32');
    this.ready.catch(() => undefined);
  }

  async #load(useDpapi: boolean): Promise<void> {
    if (existsSync(this.#file)) {
      const stored = JSON.parse(readFileSync(this.#file, 'utf8')) as { protection: 'dpapi' | 'file'; key: string };
      this.protection = stored.protection;
      const raw = Buffer.from(stored.key, 'base64');
      this.#key = stored.protection === 'dpapi' ? await dpapi('Unprotect', raw) : raw;
      return;
    }
    await this.#store(randomBytes(32), useDpapi);
  }
  async #store(key: Buffer, useDpapi: boolean): Promise<void> {
    let data = key;
    this.protection = 'file';
    if (useDpapi) {
      try { data = await dpapi('Protect', key); this.protection = 'dpapi'; } catch { data = key; }
    }
    writeFileSync(this.#file, JSON.stringify({ protection: this.protection, key: data.toString('base64') }), { mode: 0o600 });
    this.#key = key;
  }

  get #loaded(): Buffer { if (!this.#key) throw new Error('The master key is not loaded yet'); return this.#key; }
  encrypt(text: string): string { return prefix + seal(this.#loaded, Buffer.from(text, 'utf8')).toString('base64'); }
  decrypt(value: string): string { return value.startsWith(prefix) ? unseal(this.#loaded, Buffer.from(value.slice(prefix.length), 'base64')).toString('utf8') : value; }
  static isEncrypted(value: unknown): value is string { return typeof value === 'string' && value.startsWith(prefix); }

  /** For a backup that can be restored on another computer. */
  exportKey(password: string): { salt: string; key: string } {
    const salt = randomBytes(16);
    return { salt: salt.toString('base64'), key: seal(passwordKey(password, salt), this.#loaded).toString('base64') };
  }
  static openKey(exported: { salt: string; key: string }, password: string): Buffer {
    return unseal(passwordKey(password, Buffer.from(exported.salt, 'base64')), Buffer.from(exported.key, 'base64'));
  }
  /** Replaces the master key, after a restore. */
  async importKey(key: Buffer): Promise<void> { await this.#store(key, process.platform === 'win32'); }
}

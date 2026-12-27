/** Instead of packages/server/src/secrets.ts: nothing is written to a disk, so there is nothing to protect with a key. */
const prefix = 'demo:';
export class Secrets {
  readonly protection = 'file'; readonly ready = Promise.resolve();
  encrypt(text: string): string { return prefix + text; }
  decrypt(value: string): string { return value.startsWith(prefix) ? value.slice(prefix.length) : value; }
  static isEncrypted(value: unknown): value is string { return typeof value === 'string' && value.startsWith(prefix); }
}

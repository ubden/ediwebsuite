import { scryptAsync } from '@noble/hashes/scrypt.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { Buffer } from './buffer.ts';

export const randomUUID = (): string => crypto.randomUUID();
export const randomBytes = (n: number): Buffer => Buffer.from(crypto.getRandomValues(new Uint8Array(n)));
export function createHash(name: string): { update(data: string | Uint8Array): ReturnType<typeof createHash>; digest(encoding: BufferEncoding): string } {
  if (name !== 'sha256') throw new Error(`${name} is not in the demo`);
  const h = sha256.create();
  const self = { update: (data: string | Uint8Array) => { h.update(typeof data === 'string' ? new TextEncoder().encode(data) : data); return self; }, digest: (encoding: BufferEncoding) => Buffer.from(h.digest()).toString(encoding) };
  return self;
}
export function scrypt(password: string, salt: Uint8Array, length: number, cost: { N: number; r: number; p: number }, done: (e: Error | null, key: Buffer) => void): void {
  scryptAsync(new TextEncoder().encode(password), new Uint8Array(salt), { N: cost.N, r: cost.r, p: cost.p, dkLen: length }).then((k) => done(null, Buffer.from(k)), (e: Error) => done(e, Buffer.alloc(0)));
}
export const timingSafeEqual = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.reduce((n, x, i) => n | (x ^ b[i]!), 0) === 0;

/** Tar, as far as backups and program updates need it: plain files with short names. Nothing else is written, and nothing else is accepted. */
import { createReadStream, mkdirSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createGunzip } from 'node:zlib';

const block = 512;
export const tarEnd = (): Buffer => Buffer.alloc(block * 2);
export const tarPadding = (size: number): Buffer => Buffer.alloc((block - (size % block)) % block);
export function tarHeader(name: string, size: number, at: Date, mode = 0o600): Buffer {
  if (Buffer.byteLength(name) > 100) throw new Error(`Name too long for the archive: ${name}`);
  const h = Buffer.alloc(block);
  const put = (text: string, at: number): void => { h.write(text, at, 'latin1'); };
  put(name, 0); put(`${mode.toString(8).padStart(7, '0')}\0`, 100); put('0000000\0', 108); put('0000000\0', 116);
  put(`${size.toString(8).padStart(11, '0')}\0`, 124); put(`${Math.floor(at.getTime() / 1000).toString(8).padStart(11, '0')}\0`, 136);
  put('        ', 148); put('0', 156); put('ustar\0' + '00', 257);
  put(`${h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0')}\0 `, 148);
  return h;
}

export interface UnpackOptions {
  /** Name below the target folder, or nothing when the archive must not contain this name. */
  place(name: string): string | undefined;
  /** What is thrown for a damaged archive or a name that does not belong there. */
  wrong(): Error;
  maxBytes?: number;
}
/** Unpacks a .tar.gz into an empty folder. */
export async function unpackTar(file: string, target: string, { place, wrong, maxBytes = Infinity }: UnpackOptions): Promise<void> {
  let buffer: Buffer = Buffer.alloc(0); let left = 0; let pad = 0; let out: Awaited<ReturnType<typeof open>> | undefined; let ended = false; let total = 0; let refused: Error | undefined;
  const source = createReadStream(file).pipe(createGunzip());
  try {
    for await (const chunk of source as AsyncIterable<Buffer>) {
      buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);
      while (!ended) {
        if (left > 0) {
          const part = buffer.subarray(0, left); if (part.length === 0) break;
          await out!.write(part); left -= part.length; buffer = buffer.subarray(part.length);
          if (left > 0) break;
          await out!.close(); out = undefined;
        }
        if (pad > 0) { const n = Math.min(pad, buffer.length); buffer = buffer.subarray(n); pad -= n; if (pad > 0) break; }
        if (buffer.length < block) break;
        const h = buffer.subarray(0, block); buffer = buffer.subarray(block);
        if (h.every((b) => b === 0)) { ended = true; break; }
        const name = h.toString('latin1', 0, 100).replace(/\0.*$/s, ''); const size = parseInt(h.toString('latin1', 124, 136), 8); const mode = parseInt(h.toString('latin1', 100, 107), 8);
        const to = name.split('/').includes('..') ? undefined : place(name);
        if (to === undefined || !Number.isSafeInteger(size) || size < 0 || h[156] !== 0x30 || (total += size) > maxBytes) { refused = wrong(); throw refused; }
        const path = join(target, to); mkdirSync(dirname(path), { recursive: true });
        left = size; pad = (block - (size % block)) % block; const options = mode & 0o100 ? 0o755 : 0o600;
        if (size === 0) writeFileSync(path, '', { flag: 'wx', mode: options }); else out = await open(path, 'wx', options);
      }
    }
  } catch (e) { throw refused ?? (isDisk(e) ? e : wrong()); } finally { await out?.close().catch(() => undefined); source.destroy(); }
  if (!ended) throw wrong();
}
/** A full or write-protected disk is not the fault of the archive. */
const isDisk = (e: unknown): boolean => /^(ENOSPC|EACCES|EPERM|EROFS|EDQUOT)$/.test((e as { code?: string }).code ?? '');

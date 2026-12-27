/** The files of this tab: what the server reads from its own folder, and what it stores. Everything is gone when the page closes. */
import { Buffer } from './buffer.ts';

const files = new Map<string, Uint8Array>();
type Place = string | URL | Uint8Array;
const nameOf = (p: Place): string => { const s = p instanceof URL ? decodeURIComponent(p.pathname) : String(p); return s.replaceAll('\\', '/').replace(/\/{2,}/g, '/'); };
const missing = (name: string): Error => Object.assign(new Error(`ENOENT: no such file, open '${name}'`), { code: 'ENOENT' });

export const putFile = (name: string, data: string | Uint8Array): void => { files.set(name, typeof data === 'string' ? new TextEncoder().encode(data) : data); };
export const getFile = (name: string): Uint8Array | undefined => files.get(name);

export function readFileSync(place: Place, encoding?: string): Buffer | string {
  const data = files.get(nameOf(place)); if (!data) throw missing(nameOf(place));
  const b = Buffer.from(data); return encoding ? b.toString(encoding as BufferEncoding) : b;
}
/** The names directly below a folder. */
export function readdirSync(place: Place): string[] {
  const dir = nameOf(place).replace(/\/?$/, '/');
  return [...new Set([...files.keys()].filter((f) => f.startsWith(dir)).map((f) => f.slice(dir.length).split('/')[0]!))];
}
export const existsSync = (place: Place): boolean => files.has(nameOf(place));
/** Folders exist as soon as a file is in them. */
export const mkdirSync = (): undefined => undefined;

const open = new Map<number, { name: string; parts: Uint8Array[] }>(); let last = 2;
export function openSync(place: Place, flags: string): number {
  const name = nameOf(place); if (flags.includes('x') && files.has(name)) throw Object.assign(new Error(`EEXIST: file already exists, open '${name}'`), { code: 'EEXIST' });
  open.set(++last, { name, parts: [] }); return last;
}
export function writeSync(fd: number, data: Uint8Array, from = 0): number { const part = data.slice(from); open.get(fd)!.parts.push(part); return part.length; }
export const fsyncSync = (): void => undefined;
export function closeSync(fd: number): void { const f = open.get(fd)!; open.delete(fd); files.set(f.name, new Uint8Array(Buffer.concat(f.parts))); }

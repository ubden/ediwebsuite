/** Small helpers to describe files. */
import type { FileFormat } from './codec.ts';
import { BLOCK } from './data.ts';
import type { FileKey, VirtualFileInfo } from './types.ts';

/** Size in 1024 octet blocks, rounded up. */
export const sizeInBlocks = (bytes: number): number => Math.ceil(bytes / BLOCK);

/** One string for the five parts that identify a file, for duplicate checks. No field can contain a line break. */
export const fileKey = (f: FileKey): string => [f.name, f.date, f.time, f.originator, f.destination].join('\n');

let counter = 0;
/** Date and time stamp in local time. The counter makes it unique within this process, 9999 files per second. */
export function fileStamp(now: Date = new Date()): { date: string; time: string } {
  counter = (counter % 9999) + 1;
  const p = (n: number, width = 2): string => String(n).padStart(width, '0');
  return {
    date: `${p(now.getFullYear(), 4)}${p(now.getMonth() + 1)}${p(now.getDate())}`,
    time: `${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}${p(counter, 4)}`,
  };
}

export interface NewFile {
  name: string;
  originator: string;
  destination: string;
  /** Length of the content in octets. */
  bytes: number;
  /** Default U. */
  format?: FileFormat;
  /** Needed for F and V. */
  recordLength?: number;
  user?: string;
  description?: string;
  /** Ask for a signed EERP or NERP. Needs a `cipherSuite`, which names the hash and the signature. */
  signedReceipt?: boolean;
  /** Default 0. For a secured file it comes from `sealFile`. */
  cipherSuite?: number;
  /** Default: now. Keep the stamp when a file is sent again. */
  date?: string;
  time?: string;
}

/** SFID attributes of a plain file. For a secured file, add the result of `sealFile`. */
export function describeFile(input: NewFile): VirtualFileInfo {
  const stamp = input.date && input.time ? { date: input.date, time: input.time } : fileStamp();
  const format = input.format ?? 'U';
  return {
    name: input.name,
    ...stamp,
    originator: input.originator,
    destination: input.destination,
    user: input.user ?? '',
    format,
    recordLength: format === 'F' || format === 'V' ? input.recordLength ?? 0 : 0,
    size: sizeInBlocks(input.bytes),
    originalSize: sizeInBlocks(input.bytes),
    security: 0,
    cipherSuite: input.cipherSuite ?? 0,
    compressed: false,
    enveloped: false,
    signedReceipt: input.signedReceipt ?? false,
    description: input.description ?? '',
  };
}

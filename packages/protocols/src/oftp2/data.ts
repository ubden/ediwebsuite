/**
 * Data exchange buffers (RFC 5024 section 7) and the mapping of the four file formats onto them.
 *
 * How the content of a file looks outside of the session, for sending and for receiving:
 *  - U and T: the bytes of the file.
 *  - F: the records one after another, each `recordLength` octets.
 *  - V: every record with a two octet big-endian length in front. This is also the form that RFC 5024 section 6.5
 *    prescribes before a V file is signed, compressed or encrypted.
 * A signed, compressed or encrypted file is always transferred like U, whatever its format field says.
 */
import type { FileFormat } from './codec.ts';

/** How a file moves through the session. Restart positions count records for F and V and 1024 octet blocks for U. */
export type TransferForm = 'U' | 'F' | 'V';

export const BLOCK = 1024;
/** Longest record that the two octet length can express. */
export const MAX_V_RECORD = 0xffff;

export interface FormatInfo {
  format: FileFormat;
  recordLength: number;
  security: number;
  compressed: boolean;
  enveloped: boolean;
}

export const transferForm = (file: FormatInfo): TransferForm =>
  file.security !== 0 || file.compressed || file.enveloped || file.format === 'U' || file.format === 'T' ? 'U' : file.format;

/** A point up to which a file is complete: whole records or blocks, and the octets of stored content they take. */
export interface FilePosition {
  units: number;
  bytes: number;
}

/**
 * The restart position of partly stored content, at most `limit` units. F and U only need the length, V needs the
 * content itself, because its records have different lengths.
 */
export function restartPosition(file: FormatInfo, stored: number | Uint8Array, limit = Infinity): FilePosition {
  const length = typeof stored === 'number' ? stored : stored.length;
  const form = transferForm(file);
  if (form !== 'V') {
    const unit = form === 'F' ? file.recordLength : BLOCK;
    if (unit <= 0) return { units: 0, bytes: 0 };
    const units = Math.min(limit, Math.floor(length / unit));
    return { units, bytes: units * unit };
  }
  if (typeof stored === 'number') throw new TypeError('A V file needs its content to find the restart position');
  let units = 0;
  let bytes = 0;
  while (units < limit && bytes + 2 <= length) {
    const next = bytes + 2 + ((stored[bytes]! << 8) | stored[bytes + 1]!);
    if (next > length) break;
    bytes = next;
    units++;
  }
  return { units, bytes };
}

const EOR = 0x80;
const RUN = 0x40;
const MAX_COUNT = 63;
/** A run of four costs two octets instead of four, and still pays off when it splits a literal subrecord. */
const MIN_RUN = 4;
const DATA_CODE = 0x44;

/**
 * Packs records into data exchange buffers and calls `emit` for each full one. Subrecords fill a buffer to its last
 * octet. The last octets of a record are held back until it ends, because the end flag belongs to its last subrecord.
 */
export class DataEncoder {
  readonly #size: number;
  readonly #compression: boolean;
  readonly #emit: (exchangeBuffer: Buffer) => void;
  #buffer: Buffer;
  #used = 1;
  #held: Buffer = Buffer.alloc(0);

  constructor(bufferSize: number, compression: boolean, emit: (exchangeBuffer: Buffer) => void) {
    if (bufferSize < 3) throw new RangeError('The exchange buffer is too small');
    this.#size = bufferSize;
    this.#compression = compression;
    this.#emit = emit;
    this.#buffer = this.#fresh();
  }

  /** Adds content to the current record. */
  write(bytes: Uint8Array): void {
    const all = this.#held.length ? Buffer.concat([this.#held, bytes]) : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
    // Always keep at least one octet, it may be the last of the record.
    const free = all.length - 1 - ((all.length - 1) % MAX_COUNT);
    if (free > 0) this.#pack(all.subarray(0, free), false);
    this.#held = free > 0 ? Buffer.from(all.subarray(free)) : Buffer.from(all);
  }

  /** Ends the current record. For U and T this happens once, at the end of the file. */
  endRecord(): void {
    this.#pack(this.#held, true);
    this.#held = Buffer.alloc(0);
  }

  /** Hands out the last, partly filled buffer. */
  finish(): void {
    if (this.#used > 1) this.#flush();
  }

  #fresh(): Buffer {
    const b = Buffer.allocUnsafe(this.#size);
    b[0] = DATA_CODE;
    this.#used = 1;
    return b;
  }

  #flush(): void {
    const full = this.#buffer.subarray(0, this.#used);
    this.#buffer = this.#fresh();
    this.#emit(full);
  }

  #pack(bytes: Buffer, last: boolean): void {
    let pos = 0;
    if (bytes.length === 0) {
      if (last) this.#header(EOR, 0);
      return;
    }
    while (pos < bytes.length) {
      const run = this.#compression ? runLength(bytes, pos) : 0;
      if (run >= MIN_RUN) {
        this.#header(RUN | run | (last && pos + run === bytes.length ? EOR : 0), 1);
        this.#buffer[this.#used++] = bytes[pos]!;
        pos += run;
        continue;
      }
      let count = Math.min(MAX_COUNT, bytes.length - pos);
      if (this.#compression) {
        for (let i = 1; i < count; i++) {
          if (runLength(bytes, pos + i, MIN_RUN) >= MIN_RUN) { count = i; break; }
        }
      }
      if (this.#size - this.#used < 2) this.#flush();
      count = Math.min(count, this.#size - this.#used - 1);
      this.#header(count | (last && pos + count === bytes.length ? EOR : 0), count);
      bytes.copy(this.#buffer, this.#used, pos, pos + count);
      this.#used += count;
      pos += count;
    }
  }

  /** Writes a subrecord header and makes sure that `follow` octets fit behind it. */
  #header(value: number, follow: number): void {
    if (this.#size - this.#used < 1 + follow) this.#flush();
    this.#buffer[this.#used++] = value;
  }
}

function runLength(bytes: Uint8Array, pos: number, limit = MAX_COUNT): number {
  const value = bytes[pos];
  const end = Math.min(bytes.length, pos + limit);
  let i = pos + 1;
  while (i < end && bytes[i] === value) i++;
  return i - pos;
}

export interface DecodedData {
  bytes: Buffer;
  /** Offsets into `bytes` at which a record ends. */
  recordEnds: number[];
  /** True when a compressed subrecord was found. */
  compressed: boolean;
}

/** Unpacks the payload of a DATA command (without the command octet). Returns null when a subrecord is cut off. */
export function decodeData(payload: Uint8Array): DecodedData | null {
  let total = 0;
  for (let pos = 0; pos < payload.length;) {
    const header = payload[pos]!;
    pos += 1 + (header & RUN ? 1 : header & MAX_COUNT);
    if (pos > payload.length) return null;
    total += header & MAX_COUNT;
  }
  const bytes = Buffer.allocUnsafe(total);
  const recordEnds: number[] = [];
  let compressed = false;
  let at = 0;
  for (let pos = 0; pos < payload.length;) {
    const header = payload[pos++]!;
    const count = header & MAX_COUNT;
    if (header & RUN) {
      compressed = true;
      bytes.fill(payload[pos++]!, at, at + count);
    } else {
      bytes.set(payload.subarray(pos, pos + count), at);
      pos += count;
    }
    at += count;
    if (header & EOR) recordEnds.push(at);
  }
  return { bytes, recordEnds, compressed };
}

/** A problem in the content of a received file. The session reports it as EFNA when the file ends. */
export interface ContentProblem {
  reason: number;
  text: string;
}

/**
 * Turns decoded data back into stored content and keeps the counts that EFID is checked against.
 * `start` is the position from which the transfer was restarted.
 */
export class ContentAssembler {
  readonly form: TransferForm;
  readonly #recordLength: number;
  #units: number;
  #stored: number;
  /** Octets of user data of the whole file, without the length octets of V. */
  #userBytes: number;
  #flags: number;
  #open: Buffer[] = [];
  #openLength = 0;
  #problem: ContentProblem | null = null;

  constructor(file: FormatInfo, start: FilePosition = { units: 0, bytes: 0 }) {
    this.form = transferForm(file);
    this.#recordLength = file.recordLength;
    this.#units = start.units;
    this.#stored = start.bytes;
    this.#userBytes = this.form === 'V' ? start.bytes - 2 * start.units : start.bytes;
    this.#flags = start.units;
  }

  get problem(): ContentProblem | null {
    return this.#problem;
  }

  /** Octets of user data received so far, including a part from an earlier session. */
  get userBytes(): number {
    return this.#userBytes;
  }

  /** The content to store for one data buffer. May be empty when a V record is still open. */
  add(data: DecodedData): Uint8Array {
    this.#userBytes += data.bytes.length;
    this.#flags += data.recordEnds.length;
    if (this.form !== 'V') {
      this.#stored += data.bytes.length;
      return data.bytes;
    }
    const out: Buffer[] = [];
    let from = 0;
    const close = (part: Buffer): void => {
      this.#openLength += part.length;
      this.#open.push(part);
    };
    for (const end of data.recordEnds) {
      close(data.bytes.subarray(from, end));
      from = end;
      if (this.#openLength > Math.min(this.#recordLength || MAX_V_RECORD, MAX_V_RECORD)) {
        this.#problem ??= { reason: 5, text: `Record ${this.#units + 1} has ${this.#openLength} octets, allowed are ${this.#recordLength}` };
      }
      const prefix = Buffer.alloc(2);
      prefix.writeUInt16BE(Math.min(this.#openLength, MAX_V_RECORD));
      out.push(prefix, ...this.#open);
      this.#stored += 2 + this.#openLength;
      this.#units++;
      this.#open = [];
      this.#openLength = 0;
    }
    if (from < data.bytes.length) {
      // The rest is copied: it may live longer than the network buffer it points into.
      close(Buffer.from(data.bytes.subarray(from)));
      if (this.#openLength > MAX_V_RECORD) {
        this.#problem ??= { reason: 5, text: `Record ${this.#units + 1} is longer than ${MAX_V_RECORD} octets` };
        this.#open = [];
        this.#openLength = 0;
      }
    }
    return Buffer.concat(out);
  }

  /** Complete records or blocks so far, for a later restart. */
  position(): FilePosition {
    if (this.form === 'V') return { units: this.#units, bytes: this.#stored };
    const unit = this.form === 'F' ? this.#recordLength : BLOCK;
    const units = unit > 0 ? Math.floor(this.#stored / unit) : 0;
    return { units, bytes: units * unit };
  }

  /** Compares the totals with EFID. Returns null when the file is complete. */
  check(records: number, bytes: number): ContentProblem | null {
    if (this.#problem) return this.#problem;
    if (bytes !== this.#userBytes) return { reason: 11, text: `EFID announces ${bytes} octets, received ${this.#userBytes}` };
    if (this.form === 'U') return null;
    if (this.form === 'V') {
      if (this.#openLength > 0) return { reason: 10, text: 'The last record has no end flag' };
      return records === this.#units ? null : { reason: 10, text: `EFID announces ${records} records, received ${this.#units}` };
    }
    if (this.#userBytes % this.#recordLength !== 0) {
      return { reason: 5, text: `${this.#userBytes} octets are not a multiple of the record length ${this.#recordLength}` };
    }
    // F is cut at the record length. mendelson OFTP2 1.1b53 sets the end flags of a long F file wrongly and counts
    // the flags in its EFID, while the octets are right (documented in https://github.com/mvslovers/oftpd, MIT,
    // internals/interop.md). Both counts are therefore accepted.
    const count = this.#userBytes / this.#recordLength;
    return records === count || records === this.#flags ? null : { reason: 10, text: `EFID announces ${records} records, received ${count}` };
  }
}

/** Stream Transmission Header (RFC 5024 section 8): finds exchange buffers in a TCP stream. */

export const STH_LENGTH = 4;
/** 99999 octets exchange buffer + 4 octets header. */
export const MAX_STB_LENGTH = 100003;

export class OftpFramingError extends Error {
  /** 1 = not a transmission header at all, 7 = impossible length. */
  readonly esid: 1 | 7;
  constructor(esid: 1 | 7, message: string) {
    super(message);
    this.name = 'OftpFramingError';
    this.esid = esid;
  }
}

/** Puts the header in front of an exchange buffer. */
export function frame(exchangeBuffer: Uint8Array): Buffer {
  const total = exchangeBuffer.length + STH_LENGTH;
  if (exchangeBuffer.length < 1 || total > MAX_STB_LENGTH) throw new OftpFramingError(7, `Exchange buffer of ${exchangeBuffer.length} octets`);
  const out = Buffer.allocUnsafe(total);
  out.writeUInt32BE(0x10000000 | total, 0);
  out.set(exchangeBuffer, STH_LENGTH);
  return out;
}

/**
 * Takes chunks of any size and hands out complete exchange buffers, also those in front of a damaged one. A buffer is never copied when it lies within one
 * chunk. The declared length is checked before anything is collected, so at most 100003 octets are ever held back.
 */
export class Deframer {
  #chunks: Buffer[] = [];
  #size = 0;
  #need = STH_LENGTH;
  #inBody = false;

  /** Octets that wait for the rest of their exchange buffer. */
  get pending(): number {
    return this.#size;
  }

  push(chunk: Uint8Array, onBuffer: (exchangeBuffer: Buffer) => void): void {
    if (chunk.length === 0) return;
    this.#chunks.push(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.length));
    this.#size += chunk.length;
    while (this.#size >= this.#need) {
      const part = this.#take(this.#need);
      if (this.#inBody) {
        this.#need = STH_LENGTH;
        this.#inBody = false;
        onBuffer(part);
        continue;
      }
      if (part[0] !== 0x10) {
        throw new OftpFramingError(1, `Expected a transmission header (0x10), received 0x${part[0]!.toString(16).padStart(2, '0')}`);
      }
      const total = part.readUIntBE(1, 3);
      if (total <= STH_LENGTH || total > MAX_STB_LENGTH) {
        throw new OftpFramingError(7, `Transmission header announces ${total} octets, allowed are 5 to ${MAX_STB_LENGTH}`);
      }
      this.#need = total - STH_LENGTH;
      this.#inBody = true;
    }
  }

  #take(n: number): Buffer {
    this.#size -= n;
    const first = this.#chunks[0]!;
    if (first.length === n) {
      this.#chunks.shift();
      return first;
    }
    if (first.length > n) {
      this.#chunks[0] = first.subarray(n);
      return first.subarray(0, n);
    }
    const out = Buffer.allocUnsafe(n);
    let filled = 0;
    let used = 0;
    while (filled < n) {
      const c = this.#chunks[used]!;
      const k = Math.min(c.length, n - filled);
      c.copy(out, filled, 0, k);
      filled += k;
      if (k === c.length) used++;
      else this.#chunks[used] = c.subarray(k);
    }
    this.#chunks.splice(0, used);
    return out;
  }
}

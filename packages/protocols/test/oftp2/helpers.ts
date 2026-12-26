/** Content for tests: reproducible, with runs of equal octets so that buffer compression has something to do. */
export function pattern(length: number, seed = 1): Buffer {
  const out = Buffer.allocUnsafe(length);
  let x = (seed * 2654435761) >>> 0 || 1;
  for (let i = 0; i < length;) {
    x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    const run = x % 7 === 0 ? 1 + (x >>> 8) % 150 : 1;
    for (let k = 0; k < run && i < length; k++) out[i++] = x & 0xff;
  }
  return out;
}

/** A V file with records of the given lengths, each with its two octet length in front. */
export function vRecords(lengths: number[], seed = 3): Buffer {
  return Buffer.concat(lengths.flatMap((n, i) => {
    const prefix = Buffer.alloc(2);
    prefix.writeUInt16BE(n);
    return [prefix, pattern(n, seed + i)];
  }));
}

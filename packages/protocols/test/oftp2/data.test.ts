import { describe, expect, it } from 'vitest';
import {
  ContentAssembler, DataEncoder, decodeData, restartPosition, transferForm, type FormatInfo,
} from '../../src/oftp2/data.ts';
import { Deframer, frame, MAX_STB_LENGTH, OftpFramingError } from '../../src/oftp2/framing.ts';
import { APPENDIX_A_BUFFER, APPENDIX_A_TEXT } from './appendix-a.ts';
import { pattern, vRecords } from './helpers.ts';

const plain = (format: 'F' | 'V' | 'U' | 'T', recordLength = 0): FormatInfo =>
  ({ format, recordLength, security: 0, compressed: false, enveloped: false });

/** Encodes content the way the session does, `step` octets at a time. */
function encode(info: FormatInfo, content: Uint8Array, size: number, compression: boolean, step = 1000): Buffer[] {
  const out: Buffer[] = [];
  const e = new DataEncoder(size, compression, (b) => out.push(Buffer.from(b)));
  const form = transferForm(info);
  if (form === 'U') {
    for (let i = 0; i < content.length; i += step) e.write(content.subarray(i, i + step));
    e.endRecord();
  } else if (form === 'F') {
    for (let i = 0; i < content.length; i += info.recordLength) {
      e.write(content.subarray(i, i + info.recordLength));
      e.endRecord();
    }
  } else {
    for (let i = 0; i < content.length;) {
      const n = (content[i]! << 8) | content[i + 1]!;
      e.write(content.subarray(i + 2, i + 2 + n));
      e.endRecord();
      i += 2 + n;
    }
  }
  e.finish();
  return out;
}

function decode(info: FormatInfo, buffers: Uint8Array[]): { content: Buffer; assembler: ContentAssembler; ends: number } {
  const assembler = new ContentAssembler(info);
  let ends = 0;
  const content = Buffer.concat(buffers.map((b) => {
    expect(b[0]).toBe(0x44);
    const d = decodeData(b.subarray(1))!;
    ends += d.recordEnds.length;
    return Buffer.from(assembler.add(d));
  }));
  return { content, assembler, ends };
}

describe('RFC 5024 appendix A', () => {
  it('produces the printed exchange buffer and reads it back', () => {
    const text = Buffer.from(APPENDIX_A_TEXT, 'latin1');
    expect(APPENDIX_A_BUFFER.length).toBe(821);
    const buffers = encode(plain('T'), text, 2048, false);
    expect(buffers.length).toBe(1);
    expect(buffers[0]!.equals(APPENDIX_A_BUFFER)).toBe(true);
    const { content, assembler } = decode(plain('T'), [APPENDIX_A_BUFFER]);
    expect(content.toString('latin1')).toBe(APPENDIX_A_TEXT);
    expect(assembler.check(0, text.length)).toBeNull();
  });
});

describe('data exchange buffers', () => {
  it('fills buffers to the last octet and never exceeds them', () => {
    for (const size of [128, 129, 191, 192, 193, 2048, 99999]) {
      const content = pattern(size * 3 + 17);
      for (const compression of [false, true]) {
        const buffers = encode(plain('U'), content, size, compression);
        for (const b of buffers) expect(b.length).toBeLessThanOrEqual(size);
        if (!compression) for (const b of buffers.slice(0, -1)) expect(b.length).toBeGreaterThanOrEqual(size - 1);
        const { content: back, ends } = decode(plain('U'), buffers);
        expect(back.equals(content)).toBe(true);
        expect(ends).toBe(1);
      }
    }
  });

  it('round trips every length around the subrecord and buffer borders in all formats', () => {
    for (let n = 0; n <= 400; n++) {
      const content = pattern(n);
      for (const compression of [false, true]) {
        const back = decode(plain('U'), encode(plain('U'), content, 128, compression, 1 + (n % 97)));
        expect(back.content.equals(content), `U ${n}`).toBe(true);
        expect(back.ends).toBe(1);
        if (n > 0) {
          const three = pattern(n * 3);
          const fixed = decode(plain('F', n), encode(plain('F', n), three, 128, compression));
          expect(fixed.content.equals(three), `F ${n}`).toBe(true);
          expect(fixed.assembler.check(3, n * 3)).toBeNull();
        }
        const v = vRecords([n, 0, 1, n, 63, 64]);
        const info = plain('V', 500);
        const variable = decode(info, encode(info, v, 128, compression));
        expect(variable.content.equals(v), `V ${n}`).toBe(true);
        expect(variable.assembler.check(6, v.length - 12)).toBeNull();
        expect(variable.assembler.position()).toEqual({ units: 6, bytes: v.length });
      }
    }
  });

  it('compresses runs and keeps short ones', () => {
    const content = Buffer.concat([Buffer.alloc(200, 0x20), Buffer.from('ABBBC'), Buffer.alloc(4, 0x30)]);
    const buffers = encode(plain('U'), content, 2048, true, 4000);
    const data = decodeData(buffers[0]!.subarray(1))!;
    expect(data.compressed).toBe(true);
    expect(buffers[0]!.length).toBeLessThan(25);
    expect(data.bytes.equals(content)).toBe(true);
    const all = Buffer.alloc(10_000, 0x20);
    expect(encode(plain('F', 100), all, 128, true).reduce((s, b) => s + b.length, 0)).toBeLessThan(450);
  });

  it('sends an empty file as one empty subrecord with the end flag', () => {
    expect(encode(plain('U'), new Uint8Array(0), 128, false).map((b) => b.toString('hex'))).toEqual(['4480']);
  });

  it('refuses subrecords that run over the buffer', () => {
    for (const hex of ['3f00', 'c0', '4005c5', '05414243', '40']) expect(decodeData(Buffer.from(hex, 'hex')), hex).toBeNull();
    expect(decodeData(new Uint8Array(0))).toMatchObject({ recordEnds: [] });
    expect(decodeData(Buffer.from('0040418080', 'hex'))!.recordEnds).toEqual([0, 0]);
  });

  it('finds wrong counts and record lengths', () => {
    const f = decode(plain('F', 10), encode(plain('F', 10), pattern(40), 128, false)).assembler;
    expect([f.check(4, 40), f.check(3, 40)?.reason, f.check(4, 41)?.reason]).toEqual([null, 10, 11]);
    const odd = decode(plain('F', 7), encode(plain('F', 10), pattern(40), 128, false)).assembler;
    expect(odd.check(4, 40)?.reason).toBe(5);
    const v = vRecords([20, 30]);
    const long = decode(plain('V', 25), encode(plain('V', 25), v, 128, false)).assembler;
    expect(long.check(2, 50)?.reason).toBe(5);
    const open = new ContentAssembler(plain('V', 25));
    open.add(decodeData(Buffer.from('03414243', 'hex'))!);
    expect(open.check(1, 3)?.reason).toBe(10);
  });

  it('accepts a long F file whose end flags are in the wrong places when the octets are right', () => {
    // Two records of 80 octets. The flag of the first one is missing, a wrong one sits 63 octets into the second.
    const content = pattern(160);
    const payload = Buffer.concat([
      Buffer.from([63]), content.subarray(0, 63), Buffer.from([17]), content.subarray(63, 80),
      Buffer.from([63]), content.subarray(80, 143), Buffer.from([0x80 | 17]), content.subarray(143, 160),
    ]);
    const { content: back, assembler } = decode(plain('F', 80), [Buffer.concat([Buffer.from('D'), payload])]);
    expect(back.equals(content)).toBe(true);
    expect([assembler.check(1, 160), assembler.check(2, 160), assembler.check(3, 160)?.reason]).toEqual([null, null, 10]);
  });

  it('calculates restart positions', () => {
    expect(restartPosition(plain('U'), 5000)).toEqual({ units: 4, bytes: 4096 });
    expect(restartPosition(plain('F', 80), 5000)).toEqual({ units: 62, bytes: 4960 });
    const v = vRecords([10, 0, 20]);
    expect(restartPosition(plain('V', 80), v)).toEqual({ units: 3, bytes: 36 });
    expect(restartPosition(plain('V', 80), v.subarray(0, 35))).toEqual({ units: 2, bytes: 14 });
    expect(restartPosition(plain('V', 80), v.subarray(0, 1))).toEqual({ units: 0, bytes: 0 });
    expect(restartPosition({ ...plain('V', 80), compressed: true }, 2048)).toEqual({ units: 2, bytes: 2048 });
    // Not more than the peer offers.
    expect(restartPosition(plain('U'), 5000, 1)).toEqual({ units: 1, bytes: 1024 });
    expect(restartPosition(plain('F', 80), 5000, 2)).toEqual({ units: 2, bytes: 160 });
    expect(restartPosition(plain('V', 80), v, 1)).toEqual({ units: 1, bytes: 12 });
    expect(transferForm({ ...plain('F', 80), security: 1 })).toBe('U');
  });
});

describe('stream transmission header', () => {
  const buffers = [Buffer.from('R'), Buffer.from('hello'), Buffer.alloc(99999, 1), Buffer.from('P')];
  const stream = Buffer.concat(buffers.map(frame));

  it('finds the buffers whatever the chunks are', () => {
    expect(frame(Buffer.from('R')).toString('hex')).toBe('1000000552');
    for (const step of [1, 2, 3, 4, 5, 7, 1000, 65536, stream.length]) {
      const d = new Deframer();
      const got: Buffer[] = [];
      for (let i = 0; i < stream.length; i += step) d.push(stream.subarray(i, i + step), (b) => got.push(Buffer.from(b)));
      expect(got.length).toBe(4);
      expect(got.every((b, i) => b.equals(buffers[i]!))).toBe(true);
      expect(d.pending).toBe(0);
    }
  });

  it('hands out good buffers before it complains about a bad one', () => {
    const cases: [string, number][] = [['474554', 1], ['20000005', 1], ['11000005', 1], ['10000004', 7], ['10000000', 7], ['100186a4', 7], ['10ffffff', 7]];
    for (const [hex, esid] of cases) {
      const got: Buffer[] = [];
      const input = Buffer.concat([frame(Buffer.from('R')), Buffer.from(hex.padEnd(8, '0'), 'hex')]);
      let error: unknown;
      try { new Deframer().push(input, (b) => got.push(b)); } catch (e) { error = e; }
      expect(error, hex).toBeInstanceOf(OftpFramingError);
      expect((error as OftpFramingError).esid).toBe(esid);
      expect(got.length).toBe(1);
    }
    expect(() => frame(new Uint8Array(0))).toThrow(OftpFramingError);
    expect(() => frame(new Uint8Array(MAX_STB_LENGTH - 3))).toThrow(OftpFramingError);
  });
});

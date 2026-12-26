import { describe, expect, it } from 'vitest';
import {
  clipUtf8, decodeCommand, describeCommand, encodeCommand, isFileDate, isFileTime, maskSecrets, OftpCodecError,
  type CommandName, type OftpCommand, type OftpLevel,
} from '../../src/oftp2/codec.ts';

const VW = 'O0013000001VW      KOI';
const ME = 'O0177ACME          EDI';
const bytes = (...v: number[]): Uint8Array => Uint8Array.from(v);

/** One example per command with its length at level 5 and level 4 (0 = does not exist). */
const SAMPLES: [OftpCommand, number, number][] = [
  [{ cmd: 'SSRM' }, 19, 19],
  [{ cmd: 'SSID', level: 5, code: VW, password: 'SECRET1', bufferSize: 99999, capability: 'B', compression: true, restart: true, specialLogic: false, credit: 999, authentication: true, user: 'USR' }, 61, 0],
  [{ cmd: 'SSID', level: 4, code: ME, password: '', bufferSize: 128, capability: 'S', compression: false, restart: false, specialLogic: false, credit: 1, authentication: false, user: '' }, 0, 61],
  [{ cmd: 'SECD' }, 1, 0],
  [{ cmd: 'AUCH', challenge: Uint8Array.from({ length: 300 }, (_, i) => i & 255) }, 303, 0],
  [{ cmd: 'AURP', response: Uint8Array.from({ length: 20 }, (_, i) => 255 - i) }, 21, 0],
  [{ cmd: 'SFID', name: 'TEST-FILE.1/(A&B)', date: '20261226', time: '2359590001', user: 'U', destination: VW, originator: ME, format: 'F', recordLength: 128, size: 9999999999999, originalSize: 17, restart: 1234567890123456, security: 3, cipherSuite: 6, compressed: true, enveloped: true, signedReceipt: true, description: 'Größe 部品 ✓' }, 165 + 18, 0],
  [{ cmd: 'SFID', name: 'A', date: '20240229', time: '0000000000', user: '', destination: VW, originator: ME, format: 'V', recordLength: 99999, size: 9999999, originalSize: 9999999, restart: 999999999, security: 0, cipherSuite: 0, compressed: false, enveloped: false, signedReceipt: false, description: '' }, 0, 128],
  [{ cmd: 'SFPA', restart: 42 }, 18, 10],
  [{ cmd: 'SFNA', reason: 13, retry: false, text: 'schon da' }, 15, 0],
  [{ cmd: 'SFNA', reason: 99, retry: true, text: '' }, 7, 4],
  [{ cmd: 'CDT' }, 3, 3],
  [{ cmd: 'EFID', records: 123456789, bytes: 999999999999 }, 35, 22],
  [{ cmd: 'EFPA', changeDirection: true }, 2, 2],
  [{ cmd: 'EFPA', changeDirection: false }, 2, 2],
  [{ cmd: 'EFNA', reason: 11, text: '' }, 6, 3],
  [{ cmd: 'ESID', reason: 0, text: '' }, 7, 4],
  [{ cmd: 'ESID', reason: 2, text: 'Ünerwartet' }, 18, 0],
  [{ cmd: 'CD' }, 1, 1],
  [{ cmd: 'EERP', name: 'A B', date: '20261226', time: '1200000001', user: '', destination: ME, originator: VW, hash: bytes(), signature: bytes() }, 110, 106],
  [{ cmd: 'EERP', name: 'X', date: '20261226', time: '1200000001', user: '', destination: ME, originator: VW, hash: bytes(1, 2, 3), signature: new Uint8Array(65535).fill(7) }, 110 + 3 + 65535, 0],
  [{ cmd: 'NERP', name: 'X', date: '20261226', time: '1200000001', destination: ME, originator: VW, creator: VW, reason: 34, text: '', hash: bytes(), signature: bytes() }, 135, 128],
  [{ cmd: 'NERP', name: 'X', date: '20261226', time: '1200000001', destination: ME, originator: VW, creator: 'NODE', reason: 34, text: 'bad', hash: bytes(9), signature: bytes(8, 7) }, 141, 0],
  [{ cmd: 'RTR' }, 1, 1],
];

const codecError = (run: () => unknown): OftpCodecError => {
  try {
    run();
  } catch (e) {
    if (e instanceof OftpCodecError) return e;
    throw e;
  }
  throw new Error('no error');
};

describe('command codec', () => {
  for (const level of [5, 4] as OftpLevel[]) {
    it(`round trips every command at level ${level}`, () => {
      const seen = new Set<CommandName>();
      for (const [command, l5, l4] of SAMPLES) {
        const length = level === 5 ? l5 : l4;
        if (!length) continue;
        seen.add(command.cmd);
        const wire = encodeCommand(command, level);
        expect(wire.length, command.cmd).toBe(length);
        expect(decodeCommand(wire, level)).toEqual(command);
      }
      expect(seen.size).toBe(level === 5 ? 17 : 14); // DATA is tested with the data buffers
    });

    it(`reports every truncation and every extra octet at level ${level} as buffer size error`, () => {
      for (const [command, l5, l4] of SAMPLES) {
        if (!(level === 5 ? l5 : l4)) continue;
        const wire = encodeCommand(command, level);
        for (let n = 1; n < Math.min(wire.length, 400); n++) {
          const e = codecError(() => decodeCommand(wire.subarray(0, n), level));
          expect([1, 7], `${command.cmd} ${n}`).toContain(e.esid);
          expect(e.code).toBe('length');
        }
        expect(codecError(() => decodeCommand(Buffer.concat([wire, bytes(0x20)]), level)).esid).toBe(7);
      }
    });
  }

  it('writes the exact octets of the RFC layout', () => {
    expect(encodeCommand({ cmd: 'SSRM' }, 5).toString('latin1')).toBe('IODETTE FTP READY \r');
    const ssid = encodeCommand(SAMPLES[1]![0], 5).toString('latin1');
    expect(ssid).toBe(`X5${VW.padEnd(25)}SECRET1 99999BYYN999Y    USR     \r`);
    const sfid = encodeCommand(SAMPLES[6]![0], 5).toString('latin1');
    expect(sfid.slice(0, 165)).toBe(`H${'TEST-FILE.1/(A&B)'.padEnd(26)}   202612262359590001U       ${VW.padEnd(25)}${ME.padEnd(25)}F00128`
      + '9999999999999' + '0000000000017' + '01234567890123456' + '03' + '06' + '1' + '1' + 'Y' + '018');
    const old = encodeCommand(SAMPLES[7]![0], 4).toString('latin1');
    expect(old).toBe(`H${'A'.padEnd(26)}   202402290000000000        ${VW.padEnd(25)}${ME.padEnd(25)}V999999999999999999999`);
    const eerp = encodeCommand(SAMPLES[19]![0], 5);
    expect(eerp.subarray(0, 106).toString('latin1')).toBe(`E${'A B'.padEnd(26)}   202612261200000001        ${ME.padEnd(25)}${VW.padEnd(25)}`);
    expect([...eerp.subarray(106)]).toEqual([0, 0, 0, 0]);
    const nerp = encodeCommand(SAMPLES[22]![0], 5).toString('latin1');
    expect(nerp).toBe(`N${'X'.padEnd(26)}      202612261200000001${ME.padEnd(25)}${VW.padEnd(25)}${'NODE'.padEnd(25)}34003bad\0\x01\x09\0\x02\x08\x07`);
    expect(encodeCommand({ cmd: 'ESID', reason: 9, text: 'x' }, 5).toString('latin1')).toBe('F09001x\r');
  });

  it('keeps inner spaces of an Odette ID and accepts both forms of CR', () => {
    const wire = encodeCommand(SAMPLES[1]![0], 5);
    wire[60] = 0x8d;
    expect(decodeCommand(wire, 5)).toMatchObject({ code: 'O0013000001VW      KOI' });
    wire[60] = 0x0a;
    expect(codecError(() => decodeCommand(wire, 5))).toMatchObject({ esid: 6, field: 'SSIDCR' });
  });

  it('takes the level of an SSID from the SSID itself', () => {
    const wire = encodeCommand(SAMPLES[2]![0], 5);
    expect(decodeCommand(wire, 5)).toMatchObject({ level: 4, authentication: false });
    wire.write('9', 1);
    wire.write('Y', 47);
    expect(decodeCommand(wire, 4)).toMatchObject({ level: 9, authentication: true });
  });

  it('refuses every damaged field with the name of the field and ESID 06', () => {
    const sfid = encodeCommand(SAMPLES[6]![0], 5);
    const damaged: [number, string, string][] = [
      [30, '../../..', 'SFIDDATE'], [30, '2026122 ', 'SFIDDATE'], [30, '20261301', 'SFIDDATE'], [30, '20260230', 'SFIDDATE'],
      [30, '00000000', 'SFIDDATE'], [38, '../../../x', 'SFIDTIME'], [38, '2400000001', 'SFIDTIME'], [38, '-100000001', 'SFIDTIME'],
      [1, '\0', 'SFIDDSN'], [1, '\\', 'SFIDDSN'], [1, 'a', 'SFIDDSN'], [1, ' '.repeat(26), 'SFIDDSN'], [56, ' '.repeat(25), 'SFIDDEST'],
      [81, '\n', 'SFIDORIG'], [106, 'X', 'SFIDFMT'], [107, '+0128', 'SFIDLRECL'], [112, ' ', 'SFIDFSIZ'], [125, 'x', 'SFIDOSIZ'],
      [138, '99999999999999999', 'SFIDREST'], [155, '04', 'SFIDSEC'], [157, 'A', 'SFIDCIPH'], [159, '2', 'SFIDCOMP'], [160, '9', 'SFIDENV'],
      [161, 'y', 'SFIDSIGN'], [162, '-20', 'SFIDDESC'], [165, '\xff\xfe', 'SFIDDESC'],
    ];
    for (const [at, text, field] of damaged) {
      const wire = Buffer.from(sfid);
      wire.write(text, at, 'latin1');
      expect(codecError(() => decodeCommand(wire, 5)), `${field} ${JSON.stringify(text)}`).toMatchObject({ esid: 6, field });
    }
    const ssid = encodeCommand(SAMPLES[1]![0], 5);
    for (const [at, text, field] of [[35, '00127', 'SSIDSDEB'], [44, '000', 'SSIDCRED'], [40, 'X', 'SSIDSR'], [1, '0', 'SSIDLEV'], [47, ' ', 'SSIDAUTH']] as const) {
      const wire = Buffer.from(ssid);
      wire.write(text, at, 'latin1');
      expect(codecError(() => decodeCommand(wire, 5)), field).toMatchObject({ esid: 6, field });
    }
  });

  it('reports unknown commands with ESID 01, also those that a level does not have', () => {
    for (const wire of [bytes(), bytes(0), bytes(0x5a), Buffer.from('x')]) expect(codecError(() => decodeCommand(wire, 5)).esid).toBe(1);
    for (const code of ['J', 'A', 'S']) expect(codecError(() => decodeCommand(Buffer.from(code), 4)).esid).toBe(1);
  });

  it('writes strictly', () => {
    const sfid = SAMPLES[6]![0] as Extract<OftpCommand, { cmd: 'SFID' }>;
    const wrong: Partial<typeof sfid>[] = [
      { name: 'lower' }, { name: '' }, { name: 'X'.repeat(27) }, { date: '2026-12-26' }, { time: '1' }, { size: -1 }, { size: 1.5 },
      { size: Number.NaN }, { recordLength: 100000 }, { security: 4 }, { cipherSuite: 100 }, { description: 'x'.repeat(1000) }, { format: 'Z' as 'F' },
    ];
    for (const change of wrong) expect(() => encodeCommand({ ...sfid, ...change }, 5), JSON.stringify(change)).toThrow(OftpCodecError);
    expect(() => encodeCommand({ ...sfid, size: 10000000 }, 4)).toThrow(/SFIDFSIZ/);
    expect(() => encodeCommand({ cmd: 'SECD' }, 4)).toThrow(/does not exist/);
    expect(() => encodeCommand({ cmd: 'AURP', response: bytes(1) }, 5)).toThrow(/20 octets/);
  });

  it('accepts lower case names only when asked to', () => {
    const wire = encodeCommand({ ...(SAMPLES[7]![0] as Extract<OftpCommand, { cmd: 'SFID' }>), name: 'invoice_1.edi' }, 4, { relaxedText: true });
    expect(codecError(() => decodeCommand(wire, 4)).field).toBe('SFIDDSN');
    expect(decodeCommand(wire, 4, { relaxedText: true })).toMatchObject({ name: 'invoice_1.edi' });
    wire[1] = 0x07;
    expect(codecError(() => decodeCommand(wire, 4, { relaxedText: true })).field).toBe('SFIDDSN');
  });

  it('cuts long reasons at a character border and cleans received ones', () => {
    const wire = encodeCommand({ cmd: 'ESID', reason: 99, text: 'ü'.repeat(700) }, 5);
    expect(wire.length).toBe(7 + 998);
    expect(clipUtf8('€€', 4).toString()).toBe('€');
    const latin1 = Buffer.concat([Buffer.from('F99011a\x1b[31mb\xfc\r\nc', 'latin1'), Buffer.from('\r')]);
    expect(decodeCommand(latin1, 5)).toEqual({ cmd: 'ESID', reason: 99, text: 'a [31mb\ufffd c' });
  });

  it('never shows passwords or challenge responses', () => {
    const [ssid] = SAMPLES[1]!;
    expect(describeCommand(ssid, 5)).toMatchObject({ SSIDCODE: VW, SSIDPSWD: '***', SSIDSDEB: 99999, SSIDAUTH: true });
    expect(maskSecrets(encodeCommand(ssid, 5)).toString('latin1')).not.toContain('SECRET');
    const aurp: OftpCommand = { cmd: 'AURP', response: new Uint8Array(20).fill(0x51) };
    expect(describeCommand(aurp, 5)).toEqual({ AURPRSP: '***' });
    expect(maskSecrets(encodeCommand(aurp, 5)).toString('latin1')).toBe(`S${'*'.repeat(20)}`);
    expect(describeCommand(SAMPLES[2]![0], 4)).not.toHaveProperty('SSIDAUTH');
  });

  it('knows real dates and times', () => {
    expect([isFileDate('20240229'), isFileDate('20260431'), isFileDate('20260001'), isFileDate('２0260101')]).toEqual([true, false, false, false]);
    expect([isFileTime('2359599999'), isFileTime('2360000001'), isFileTime('0000600001')]).toEqual([true, false, false]);
  });
});

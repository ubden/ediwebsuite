import { describe, expect, it } from 'vitest';
import { checkSscc, parseScan, ssccCheckDigit, type ScanResult } from '../src/scan.ts';
import { payloadA, payloadB, payloadC, payloadD } from './helpers/payloads.ts';

const field = (r: ScanResult, di: string) => r.fields.find((f) => f.di === di);
const codes = (r: ScanResult) => r.issues.map((i) => i.code);

describe('ISO 15434', () => {
  it('reads payload A', () => {
    const r = parseScan(payloadA);
    expect(r.kind).toBe('iso15434');
    expect(r.issues).toEqual([]);
    expect(r.fields).toHaveLength(24);
    expect(field(r, 'P')).toMatchObject({ value: '123456789', name: { de: 'Sachnummer Kunde' } });
    expect(field(r, 'Q')?.number).toBe(250);
    expect(field(r, '8D')).toMatchObject({ date: '2015-12-22T14:30', qualifier: '2' });
    expect(field(r, '14D')?.date).toBe('2015-12-31T23:59');
    expect(field(r, '16D')?.date).toBe('2015-12-24');
    expect(field(r, '1J')?.plate).toEqual({ kind: 'single', iac: 'UN', companyId: '987654321', serial: '123456789', value: 'UN987654321123456789' });
  });
  it('reads the Bosch payloads with empty fields and 7Q without a unit', () => {
    const b = parseScan(payloadB);
    expect(b.fields).toHaveLength(23);
    expect(field(b, 'P')?.value).toBe('');
    expect(field(b, '5J')?.plate?.kind).toBe('mixed');
    expect(field(b, '7Q')).toMatchObject({ number: 211 });
    expect(codes(b)).toEqual(['scan.deviation']);
    const c = parseScan(payloadC);
    expect(field(c, 'P')?.value).toBe('F00VH20140');
    expect(field(c, '30P')?.value).toBe('2019/65/EU');
  });
  it('reads the MAT label: 6D without qualifier, quantity with unit and decimals, second batch', () => {
    const r = parseScan(payloadD);
    expect(field(r, '6D')).toMatchObject({ date: '2012-03-23' });
    expect(field(r, 'Q')).toMatchObject({ number: 1200, unit: 'NAR' });
    expect(field(r, '1T')?.value).toBe('126A006C');
    expect(field(r, 'Z')?.value).toBe('5a');
    expect(codes(r)).toContain('scan.unknownIdentifier');
  });

  const same = parseScan(payloadA).fields;
  it.each([
    ['<RS> placeholders', (s: string) => s.replaceAll('\x1e', '<RS>').replaceAll('\x1d', '<GS>').replaceAll('\x04', '<EOT>'), []],
    ['{GS} placeholders', (s: string) => s.replaceAll('\x1e', '{RS}').replaceAll('\x1d', '{GS}').replaceAll('\x04', '{EOT}'), []],
    ['[gs] placeholders', (s: string) => s.replaceAll('\x1e', '[rs]').replaceAll('\x1d', '[gs]').replaceAll('\x04', '[eot]'), []],
    ['control pictures', (s: string) => s.replaceAll('\x1e', '␞').replaceAll('\x1d', '␝').replaceAll('\x04', '␄'), []],
    ['escaped text', (s: string) => s.replaceAll('\x1e', '\\x1E').replaceAll('\x1d', '\\u001d').replaceAll('\x04', '<0x04>'), []],
    ['ZPL hex', (s: string) => s.replaceAll('\x1e', '_1E').replaceAll('\x1d', '_1D').replaceAll('\x04', '_04'), []],
    ['caret notation', (s: string) => s.replaceAll('\x1e', '^^').replaceAll('\x1d', '^]').replaceAll('\x04', '^D'), []],
    ['@ for every control character', (s: string) => s.replace(/[\x1e\x1d\x04]/g, '@'), ['scan.substituteSeparators']],
    ['two different signs', (s: string) => s.replaceAll('\x1e', '|').replaceAll('\x1d', '#').replaceAll('\x04', ''), ['scan.substituteSeparators']],
    ['DIN 16598 without trailer', (s: string) => `.${s.slice(7, -2).replaceAll('\x1d', '^')}`, ['scan.substituteSeparators']],
    ['AIM prefix and line end', (s: string) => `]d1${s}\r\n`, []],
    ['missing trailer', (s: string) => s.slice(0, -2), ['scan.trailerMissing']],
    ['missing EOT', (s: string) => s.slice(0, -1), []],
    ['separator after the last field', (s: string) => `${s.slice(0, -2)}\x1d\x1e\x04`, []],
    ['lost header', (s: string) => s.slice(7), []],
  ])('accepts %s', (_name, change, expected) => {
    const r = parseScan(change(payloadA));
    expect(r.kind).toBe('iso15434');
    expect(r.fields).toEqual(same);
    expect(codes(r)).toEqual(expected);
  });

  it('says so when the scanner swallows the separators', () => {
    const r = parseScan(payloadA.replace(/[\x1e\x1d\x04]/g, ''));
    expect(codes(r)).toEqual(['scan.separatorsMissing']);
    expect(r.fields).toEqual([]);
  });
  it('refuses other formats and keeps going on odd fields', () => {
    expect(codes(parseScan('[)>\x1e05\x1d00340123450000000017\x1e\x04'))).toEqual(['scan.format']);
    const r = parseScan('[)>\x1e06\x1dP123\x1d99\x1dQabc\x1d16D20261301\x1e\x04');
    expect(codes(r)).toEqual(['scan.noIdentifier', 'scan.badNumber', 'scan.badDate']);
    expect(r.fields.map((f) => f.value)).toEqual(['123', '99', 'abc', '20261301']);
  });
});

describe('single barcodes', () => {
  it.each([
    ['P123456789', 'identifier', 'P', '123456789'],
    ['P AB 12 ', 'identifier', 'P', ' AB 12 '],
    ['*N31595529*', 'identifier', 'N', '31595529'],
    [']A030S135792468', 'identifier', '30S', '135792468'],
    ['S53510', 'identifier', 'S', '53510'],
    ['11K31595529', 'identifier', '11K', '31595529'],
    ['1JUN987654321123456789', 'plate', '1J', 'UN987654321123456789'],
    [']C1\x1d00340123450000000017', 'sscc', '00', '340123450000000017'],
    ['(00)340123450000000017', 'sscc', '00', '340123450000000017'],
    ['00340123450000000017', 'sscc', '00', '340123450000000017'],
    ['4711-A', 'unknown', '', '4711-A'],
    ['XYZ', 'unknown', '', 'XYZ'],
  ])('%s', (raw, kind, di, value) => {
    const r = parseScan(raw);
    expect([r.kind, r.fields[0]?.di, r.fields[0]?.value]).toEqual([kind, di, value]);
  });
  it('explains legacy letters, dates and the check digit', () => {
    expect(codes(parseScan('H40508'))).toEqual(['scan.legacyIdentifier']);
    expect(parseScan('D261224').fields[0]?.date).toBe('2026-12-24');
    expect(parseScan('D921224').fields[0]?.date).toBe('1992-12-24');
    expect(parseScan('12D261224').fields[0]?.date).toBe('2026-12-24');
    expect(parseScan('15D31122026').fields[0]?.date).toBe('2026-12-31');
    expect(parseScan('5D261224002').fields[0]).toMatchObject({ date: '2026-12-24', qualifier: '002' });
    expect(codes(parseScan('(00)340123450000000018'))).toEqual(['sscc.checkDigit']);
    expect(codes(parseScan('(00)34012345'))).toEqual(['sscc.length']);
    expect(ssccCheckDigit('34012345000000001')).toBe(7);
    expect(checkSscc('340123450000000017')).toBeUndefined();
  });
  it('knows the company only where its length is defined', () => {
    expect(parseScan('6JODABCDEF000000042').fields[0]?.plate).toEqual({ kind: 'master', iac: 'OD', value: 'ODABCDEF000000042' });
  });
  it('never throws', () => {
    for (const raw of ['', ' ', '\r\n', '[)>', '[)>\x1e06', '[)>\x1e06\x1d', '.', '.P', '^', '*', '**', ']d1', '(00)', '1J', '1J-', 'Q', '\x1d', '\ufeff']) {
      expect(() => parseScan(raw), JSON.stringify(raw)).not.toThrow();
    }
    expect(codes(parseScan('\r\n'))).toEqual(['scan.empty']);
  });
});

import { describe, expect, it } from 'vitest';
import { buildOdetteId, checkOdetteId, OdetteIdError, parseOdetteId } from '../../src/oftp2/index.ts';

describe('Odette ID', () => {
  it('keeps inner spaces and pads the organisation only when a subaddress follows', () => {
    const id = buildOdetteId({ icd: '0013', organisation: '000001VW', subaddress: 'KOI' });
    expect(id).toBe('O0013000001VW      KOI');
    expect(parseOdetteId(id)).toEqual({ icd: '0013', organisation: '000001VW', subaddress: 'KOI' });
    expect(buildOdetteId({ icd: '0177', organisation: 'SUPPLIER' })).toBe('O0177SUPPLIER');
  });

  it('removes trailing spaces only', () => {
    expect(parseOdetteId('O0013000001VW            ')).toEqual({ icd: '0013', organisation: '000001VW', subaddress: '' });
    expect(buildOdetteId({ icd: '0177', organisation: 'AB C  ', subaddress: 'X ' })).toBe('O0177AB C          X');
  });

  it('uses the full length', () => {
    const id = buildOdetteId({ icd: '9999', organisation: 'ABCDEFGHIJKLMN', subaddress: '123456' });
    expect(id).toHaveLength(25);
    expect(parseOdetteId(id)).toEqual({ icd: '9999', organisation: 'ABCDEFGHIJKLMN', subaddress: '123456' });
  });

  it('names every problem with its field', () => {
    expect(checkOdetteId({ icd: '', organisation: '' })).toEqual([{ field: 'icd', code: 'required' }, { field: 'organisation', code: 'required' }]);
    expect(checkOdetteId({ icd: '13', organisation: 'abc', subaddress: '1234567' })).toEqual([
      { field: 'icd', code: 'four-digits' }, { field: 'organisation', code: 'invalid-character' }, { field: 'subaddress', code: 'too-long' },
    ]);
    expect(checkOdetteId({ icd: '0013', organisation: ' ABC' })).toEqual([{ field: 'organisation', code: 'leading-space' }]);
    expect(() => buildOdetteId({ icd: '0013', organisation: 'ÄB' })).toThrow(OdetteIdError);
  });

  it('does not call other SSIDs an Odette ID', () => {
    for (const s of ['', 'LOCAL', 'O1999', 'O19X9ABC', 'X0013ABC']) expect(parseOdetteId(s)).toBeNull();
  });
});

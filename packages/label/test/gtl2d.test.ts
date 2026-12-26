import { describe, expect, it } from 'vitest';
import { buildGtlPayload, buildPlate, dateParts, gtlWeight, plainNumber } from '../src/gtl2d.ts';
import { payloadA } from './helpers/payloads.ts';
import { gtlSample } from './helpers/sample.ts';

const codes = (issues: { code: string }[]) => issues.map((i) => i.code);

describe('GTL payload', () => {
  it('builds payload A from label data, in LL08 order', () => {
    const { payload, issues } = buildGtlPayload(gtlSample);
    expect(payload).toBe(payloadA);
    expect(issues).toEqual([]);
  });
  it('leaves unknown fields out and has no separator at the end', () => {
    const { payload } = buildGtlPayload({ shipFrom: { name: 'a' }, shipTo: { name: 'b' }, customerPartNo: ' A 1 ' });
    expect(payload).toBe('[)>\x1e06\x1d12PGTL3\x1d9K01\x1dP A 1 \x1e\x04');
  });
  it('a mixed load carries neither part number nor quantity', () => {
    const { fields } = buildGtlPayload({ ...gtlSample, plate: { ...gtlSample.plate!, kind: 'mixed' } });
    expect(fields.map((f) => f.di)).not.toContain('P');
    expect(fields.map((f) => f.di)).not.toContain('Q');
    expect(fields.find((f) => f.di === '5J')?.value).toBe('UN987654321123456789');
  });
  it('a plain expiry day is valid until its end, a missing time is midnight for the arrival', () => {
    const { fields } = buildGtlPayload({ ...gtlSample, expiryDate: '2027-02-28', eta: '2027-01-05', etaQualifier: undefined });
    expect(fields.find((f) => f.di === '14D')?.value).toBe('202702282359');
    expect(fields.find((f) => f.di === '8D')?.value).toBe('202701050000132');
  });
  it('reports bad input instead of encoding it', () => {
    const { fields, issues } = buildGtlPayload({ ...gtlSample, batch: 'A\x1dB', unit: 'XYZ', productionDate: '2026-02-30', supplierNo: 'Ü1', quantity: -1 });
    expect(codes(issues).sort()).toEqual(['payload.badDate', 'payload.badQuantity', 'payload.controlCharacter', 'payload.nonAscii', 'payload.unitUnknown']);
    expect(fields.map((f) => f.di)).not.toContain('1T');
    expect(issues.every((i) => i.message.tr && i.message.en && i.message.de && !/\{\w+\}/.test(i.message.tr + i.message.en + i.message.de))).toBe(true);
  });
});

describe('licence plate', () => {
  const un = { kind: 'single', iac: 'UN', companyId: '499771473', serial: '123456789' } as const;
  it('uses the whole 22 characters', () => {
    const plate = buildPlate(un);
    expect(plate).toMatchObject({ di: '1J', data: '1JUN499771473123456789', text: 'UN 499771473 123456789', valid: true, issues: [] });
    expect(plate.data).toHaveLength(22);
  });
  it('has its own identifier for every kind', () => {
    expect(buildPlate({ ...un, kind: 'master' }).data.slice(0, 2)).toBe('6J');
    expect(buildPlate({ ...un, kind: 'mixed' }).data.slice(0, 2)).toBe('5J');
  });
  it.each([
    [{ ...un, serial: '1234567890' }, ['plate.tooLong']],
    [{ ...un, companyId: '49977147' }, ['plate.dunsFormat']],
    [{ ...un, companyId: 'ABCDEFGHI' }, ['plate.dunsFormat']],
    [{ ...un, iac: 'LE' }, ['plate.iacNotAllowed']],
    [{ ...un, companyId: '' }, ['plate.companyMissing']],
    [{ ...un, serial: '' }, ['plate.serialMissing']],
    [{ ...un, serial: '12-a' }, ['plate.badCharacter', 'plate.serialShort']],
    [{ ...un, iac: 'OD', companyId: 'ABCDE' }, ['plate.odLength']],
    [{ ...un, iac: 'OD', companyId: 'ABCD' }, []],
    [{ ...un, iac: 'LA', companyId: 'XYZ', serial: '42' }, ['plate.serialShort']],
  ])('checks %o', (parts, expected) => {
    expect(codes(buildPlate(parts).issues)).toEqual(expected);
  });
  it('an invalid plate does not get into the 2D code', () => {
    const { fields, issues } = buildGtlPayload({ ...gtlSample, plate: { ...un, serial: '1234567890' } });
    expect(fields.map((f) => f.di)).not.toContain('1J');
    expect(codes(issues)).toEqual(['plate.tooLong']);
  });
});

it('formats numbers, weights and dates', () => {
  expect([0.1 + 0.2, 1e21 / 1e18, 1200, 0.5].map(plainNumber)).toEqual(['0.3', '1000', '1200', '0.5']);
  expect([0.2, 0, 82.5, 9321.4].map(gtlWeight)).toEqual(['1', '1', '83', '9321']);
  expect(dateParts('2026-13-01')).toBeUndefined();
  expect(dateParts('2024-02-29')).toEqual({ y: '2024', m: '02', d: '29' });
});

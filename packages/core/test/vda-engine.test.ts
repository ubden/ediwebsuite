import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { detectVda, fieldNumber, parsePeriod, parseVda, scheduleSlots, splitRecords, writeVda } from '../src/vda/index.ts';
import type { VdaMessageId, VdaRecord } from '../src/vda/index.ts';

const sample = (name: string): string => readFileSync(new URL(`../../../samples/vda/${name}.vda`, import.meta.url), 'latin1');
const errors = (t: string) => parseVda(t).issues.filter((i) => i.severity === 'error');

describe('reading VDA files', () => {
  const files: [string, VdaMessageId][] = [['4905-call-off', '4905'], ['4913-asn', '4913'], ['4915-short-term', '4915'], ['4916-jis', '4916']];
  for (const [file, id] of files) {
    it(`${id} sample is recognised and clean`, () => {
      expect(detectVda(sample(file))).toBe(id);
      const r = parseVda(sample(file));
      expect(r.issues).toEqual([]);
      expect(r.transmissions).toHaveLength(1);
      expect(r.lines.every((x) => x.raw.length === 128)).toBe(true);
    });
  }
  for (const [file, id] of files.filter((f) => f[1] !== '4916')) {
    it(`${id}: read, write, compare byte for byte`, () => {
      const t = parseVda(sample(file)).transmissions[0]!;
      const versions = Object.fromEntries(t.all.map((r) => [r.id, r.version]));
      const input = t.all.filter((r) => r !== t.trailer).map((r) => ({ id: r.id, values: Object.fromEntries(Object.entries(r.values).map(([k, v]) => [k, v === '' ? ' ' : v])) }));
      const out = writeVda(id, input, { versions });
      expect(out.issues.filter((i) => i.severity === 'error')).toEqual([]);
      expect(out.text).toBe(sample(file));
    });
  }
  it('reads blocks without line ends, trimmed lines and other line ends the same way', () => {
    const base = sample('4905-call-off');
    const records = splitRecords(base);
    for (const v of [records.join(''), records.map((x) => x.trimEnd()).join('\n'), records.join('\r\n') + '\r\n\u001a']) {
      expect(parseVda(v).transmissions).toEqual(parseVda(base).transmissions.map((t) => t));
    }
  });
  it('keeps the leading blank of a part number', () => {
    const line = splitRecords(sample('4905-call-off'));
    line[1] = line[1]!.slice(0, 38) + ' 4711000815A          ' + line[1]!.slice(60);
    expect(parseVda(line.join('\n')).transmissions[0]!.body[0]!.values.customerPart).toBe(' 4711000815A');
  });
});

describe('schedule codes', () => {
  const slots = scheduleSlots(parseVda(sample('4905-call-off')).transmissions[0]!.body[0]!);
  it('understands backlog, days, the switch to periods, rest and end', () => {
    expect(slots.map((s) => s.code ?? s.period)).toEqual(['backlog', 'day', 'day', 'day', 'day', 'switch', 'week', 'range', 'month', 'month', 'rest', 'end']);
  });
  it('reads 260508 after the switch as weeks 5 to 8, not as 8 May', () => {
    const s = slots.find((x) => x.raw === '260508')!;
    expect([s.from, s.to, s.period]).toEqual(['2026-01-26', '2026-02-22', 'range']);
  });
  it('period notation', () => {
    expect(parsePeriod('260400')).toEqual({ from: '2026-04-01', to: '2026-04-30', period: 'month' });
    expect(parsePeriod('260001')).toEqual({ from: '2025-12-29', to: '2026-01-04', period: 'week' });
    expect(parsePeriod('265102')).toEqual({ from: '2026-12-14', to: '2027-01-17', period: 'range' });
    expect(parsePeriod('261300')).toBeUndefined();
    expect(parsePeriod('260099')).toBeUndefined();
  });
  it('keeps the switch active over several 514 records', () => {
    const w = writeVda('4905', [
      { id: '511', values: { customerNo: 'C', supplierNo: 'S', transmissionOld: 0, transmissionNew: 1, transmissionDate: '260105' } },
      { id: '512', values: { plant: '010', callOffNo: 1, callOffDate: '260105', customerPart: 'P' } },
      { id: '513', values: { d1: '260107', q1: 5, d2: '555555', q2: 0, d3: '260400', q3: 1, d4: '260500', q4: 1, d5: '260600', q5: 1 } },
      { id: '514', values: { d1: '260508', q1: 9, d2: '000000' } },
    ]);
    expect(scheduleSlots(parseVda(w.text).transmissions[0]!.body[0]!).find((s) => s.raw === '260508')!.period).toBe('range');
  });
});

describe('damaged files are reported, not refused', () => {
  const lines = (name = '4905-call-off'): string[] => splitRecords(sample(name));
  it('wrong counter', () => {
    const l = lines(); l.splice(-2, 1);
    expect(errors(l.join('\n'))).toMatchObject([{ code: 'vda.counter', params: { record: '518', stated: 1, counted: 0 } }]);
  });
  it('cut off file', () => {
    expect(errors(lines().slice(0, 3).join('\n')).map((i) => i.code)).toEqual(['vda.no-trailer']);
  });
  it('missing 513 and unknown record', () => {
    const l = lines(); l.splice(2, 1); l.splice(2, 0, '599XX');
    const codes = errors(l.join('\n')).map((i) => i.code);
    expect(codes).toContain('vda.missing-record'); expect(codes).toContain('vda.unknown-record');
  });
  it('unknown version is only a warning', () => {
    const l = lines(); l[1] = '51207' + l[1]!.slice(5);
    const r = parseVda(l.join('\n'));
    expect(r.issues).toMatchObject([{ severity: 'warning', code: 'vda.unknown-version' }]);
  });
  it('several transmissions in one file', () => {
    expect(parseVda(sample('4905-call-off') + sample('4915-short-term')).transmissions.map((t) => t.message)).toEqual(['4905', '4915']);
  });
  it('packing that does not add up', () => {
    const l = lines('4913-asn');
    const i = l.findIndex((x) => x.startsWith('714')); l[i] = l[i]!.slice(0, 52) + '0000000481000' + l[i]!.slice(65);
    expect(parseVda(l.join('\n')).issues.map((x) => x.code)).toEqual(['vda.packing-sum']);
  });
  it('older 559 trailer layout', () => {
    const l = lines('4915-short-term');
    const w = writeVda('4915', parseVda(l.join('\n')).transmissions[0]!.all.slice(0, -1).map((r: VdaRecord) => ({ id: r.id, values: r.values })), { versions: { 559: '01' } });
    expect(parseVda(w.text).issues).toEqual([]);
    expect(w.text).toContain('55901' + '0000001'.repeat(4));
  });
  it('empty and random input', () => {
    expect(errors('')[0]!.code).toBe('file.empty');
    expect(() => parseVda('x'.repeat(5000))).not.toThrow();
  });
});

describe('writing', () => {
  it('refuses values that do not fit', () => {
    const w = writeVda('4913', [{ id: '712', values: { shipmentNo: 123456789, meansNo: 'x'.repeat(26), handoverDate: 'ab' } }]);
    expect(w.issues.filter((i) => i.severity === 'error').map((i) => i.field)).toEqual(['shipmentNo', 'handoverDate', 'meansNo']);
  });
  it('writes decimals and floating minus', () => {
    const t = parseVda(writeVda('4905', [{ id: '511', values: {} }, { id: '512', values: {} }, { id: '513', values: { lastReceiptQty: -12.5, cumReceived: -7 } }]).text).transmissions[0]!;
    const r = t.body[0]!.children[0]!;
    expect([fieldNumber(r, 'lastReceiptQty'), fieldNumber(r, 'cumReceived')]).toEqual([-12.5, -7]);
  });
});

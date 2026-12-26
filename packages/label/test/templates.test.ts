import { describe, expect, it } from 'vitest';
import { barcodeProfiles, dotMm } from '../src/barcode.ts';
import { buildLabel, labelTemplates, templateIds } from '../src/templates/index.ts';
import { capHeightMm, layoutText } from '../src/text.ts';
import type { BarcodePrimitive, Box, LabelData, LabelDoc, Lang, LinePrimitive, TemplateId, TextPrimitive } from '../src/types.ts';
import { gtlSample, longSample, otlSample } from './helpers/sample.ts';

const sampleFor = (id: TemplateId): LabelData => (id.startsWith('gtl') ? gtlSample : otlSample);
const of = <T>(doc: LabelDoc, type: string) => doc.primitives.filter((p) => p.type === type) as T[];
const bars = (doc: LabelDoc) => of<BarcodePrimitive>(doc, 'barcode');

/** Ink of a text without accents and descenders. */
const textBox = (p: TextPrimitive): Box => {
  const t = layoutText(p);
  const cap = capHeightMm(t.sizePt);
  return { x: t.left, y: p.y - cap, w: t.widthMm, h: cap };
};
const withQuiet = (b: BarcodePrimitive): Box => {
  const v = b.matrix ? b.quietMm : 0;
  return { x: b.x - b.quietMm, y: b.y - v, w: b.w + 2 * b.quietMm, h: b.h + 2 * v };
};
const lineBox = (l: LinePrimitive): Box => ({ x: Math.min(l.x1, l.x2), y: Math.min(l.y1, l.y2) - l.width / 2, w: Math.abs(l.x2 - l.x1), h: Math.abs(l.y2 - l.y1) + l.width });
const eps = 0.02;
const overlap = (a: Box, b: Box) => a.x + eps < b.x + b.w && b.x + eps < a.x + a.w && a.y + eps < b.y + b.h && b.y + eps < a.y + a.h;
const inside = (a: Box, b: Box) => a.x >= b.x - eps && a.y >= b.y - eps && a.x + a.w <= b.x + b.w + eps && a.y + a.h <= b.y + b.h + eps;

function checkGeometry(doc: LabelDoc): void {
  const texts = of<TextPrimitive>(doc, 'text').map((p) => ({ name: `${p.block} "${p.text}"`, box: textBox(p) }));
  const codes = bars(doc).map((p) => ({ name: `barcode ${p.block}`, dark: { x: p.x, y: p.y, w: p.w, h: p.h }, box: withQuiet(p) }));
  const lines = of<LinePrimitive>(doc, 'line').map(lineBox);
  const page = { x: 0, y: 0, w: doc.widthMm, h: doc.heightMm };
  const bad: string[] = [];
  for (const t of texts) {
    if (!inside(t.box, doc.printable)) bad.push(`${t.name} leaves the printable area`);
    if (lines.some((l) => overlap(t.box, l))) bad.push(`${t.name} touches a line`);
    for (const c of codes) if (overlap(t.box, c.box)) bad.push(`${t.name} is inside ${c.name}`);
  }
  for (const [i, c] of codes.entries()) {
    if (!inside(c.dark, doc.printable)) bad.push(`${c.name} leaves the printable area`);
    if (!inside(c.box, page)) bad.push(`quiet zone of ${c.name} leaves the label`);
    if (lines.some((l) => overlap(c.box, l))) bad.push(`${c.name} touches a line`);
    for (const d of codes.slice(i + 1)) if (overlap(c.box, d.box)) bad.push(`${c.name} overlaps ${d.name}`);
  }
  for (const [i, t] of texts.entries()) for (const u of texts.slice(i + 1)) if (overlap(t.box, u.box)) bad.push(`${t.name} overlaps ${u.name}`);
  expect(bad).toEqual([]);
}

describe.each(templateIds)('%s', (id) => {
  const template = labelTemplates[id];
  it('has names, a size and notes in three languages', () => {
    for (const text of [template.name, ...template.unverified]) expect(Object.values(text).every((s) => s.length > 3)).toBe(true);
    const doc = buildLabel(id, sampleFor(id));
    expect([doc.widthMm, doc.heightMm]).toEqual([template.widthMm, template.heightMm]);
  });
  it('has no error with complete data and nothing is cut', () => {
    const { issues } = buildLabel(id, sampleFor(id));
    expect(issues.filter((i) => i.severity !== 'info')).toEqual([]);
  });
  for (const lang of ['de', 'tr', 'en'] as Lang[]) {
    it(`geometry is clean in ${lang}, at every dpi, with short and long values`, () => {
      for (const dpi of [undefined, 203, 300, 600]) {
        for (const data of [sampleFor(id), longSample]) checkGeometry(buildLabel(id, data, { lang, ...(dpi ? { dpi } : {}) }));
      }
    });
  }
  it('modules are whole printer dots and stay inside the limits', () => {
    for (const dpi of [203, 300, 600]) {
      for (const b of bars(buildLabel(id, sampleFor(id), { dpi }))) {
        const n = b.moduleMm / dotMm(dpi);
        expect(Math.abs(n - Math.round(n)), `${dpi} dpi ${b.block}`).toBeLessThan(1e-9);
        expect(b.moduleMm).toBeGreaterThanOrEqual(0.33);
        expect(b.quietMm).toBeGreaterThanOrEqual(b.symbology === 'datamatrix' ? 2 * b.moduleMm - 1e-9 : b.block === 'D1' && id.startsWith('gtl') ? 10 * b.moduleMm - 1e-9 : 6.4);
      }
    }
  });
  it('reports missing fields and still delivers a document', () => {
    const doc = buildLabel(id, { shipFrom: { name: '' }, shipTo: { name: '' } });
    expect(doc.issues.filter((i) => i.code === 'field.missing').length).toBeGreaterThan(2);
    checkGeometry(doc);
  });
});

describe('content', () => {
  const texts = (doc: LabelDoc) => of<TextPrimitive>(doc, 'text').map((p) => p.text);
  it('GTL A5 follows the standard: 0.51 mm plate, 20 mm bars, 2D module 0.4 mm', () => {
    const [plate, dm] = bars(buildLabel('gtl-a5', gtlSample));
    expect(plate).toMatchObject({ symbology: 'code128', data: '1JUN987654321123456789', moduleMm: 0.51, h: 20 });
    expect(plate!.w).toBeCloseTo(189 * 0.51, 6);
    expect(dm).toMatchObject({ symbology: 'datamatrix', moduleMm: 0.4 });
    expect(dm!.w).toBeCloseTo(20.8, 6);
  });
  it('a plate at 0.51 mm does not fit the 210x74 label and the reason is given', () => {
    const doc = buildLabel('gtl-slc1', gtlSample, { dpi: 300, profiles: { plateNarrow: { nominal: 0.51, min: 0.51 } } });
    const found = doc.issues.find((i) => i.code === 'barcode.belowStandard');
    expect(found).toMatchObject({ severity: 'warning', field: 'D1', params: { x: 0.423, largest: 0.423, min: 0.51 } });
  });
  it('an unreadable barcode is replaced by a crossed box, never drawn', () => {
    const doc = buildLabel('otl-a5', { ...otlSample, supplierNo: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', batch: 'ä1' });
    expect(doc.issues.filter((i) => i.severity === 'error').map((i) => [i.code, i.field])).toEqual([['barcode.doesNotFit', '12'], ['barcode.badCharacter', '16']]);
    expect(bars(doc).map((b) => b.block)).not.toContain('12');
    expect(of(doc, 'rect')).toHaveLength(2);
  });
  it('part numbers keep their blanks', () => {
    const doc = buildLabel('otl-a5', { ...otlSample, customerPartNo: ' A 12  3 ' });
    expect(bars(doc).find((b) => b.block === '8')?.data).toBe('P A 12  3 ');
    expect(texts(doc)).toContain(' A 12  3 ');
  });
  it('type letters, identifiers and mixed loads', () => {
    const at = (kind: 'single' | 'master' | 'mixed') => buildLabel('gtl-a5', { ...gtlSample, plate: { ...gtlSample.plate!, kind } });
    expect(texts(at('single'))).toContain('S');
    expect(texts(at('master'))).toContain('M');
    expect(texts(at('master'))).toContain('12');
    expect(texts(at('mixed'))).toContain('MIX');
    expect(texts(at('mixed'))).not.toContain('123456789');
    const otl = buildLabel('vda4902-a5', { ...otlSample, serialKind: 'mixed' });
    expect(bars(otl).map((b) => b.data)).toEqual(['N31595529', '30S135792468', 'V6316', 'G53510', 'H40508']);
    expect(texts(otl)).toContain('MIXED LOAD');
  });
  it('capitals follow the country, and titles the language', () => {
    expect(texts(buildLabel('gtl-a5', gtlSample))).toEqual(expect.arrayContaining(['ÖRNEK DÖKÜM SANAYİ A.Ş.', 'GIESSEREISTRASSE 25', 'Empfänger / Ship to', '0110/0815-12345/12315']));
    expect(texts(buildLabel('gtl-a5', gtlSample, { lang: 'tr' }))).toContain('Alıcı / Ship to');
    expect(texts(buildLabel('gtl-a5', gtlSample, { lang: 'en' }))).toContain('Ship to');
    expect(texts(buildLabel('gtl-a5', gtlSample, { upperCase: false }))).toContain('Gießereistraße 25');
  });
  it('OTL3 takes a plate or a plain serial, and prints the unit only when it is not pieces', () => {
    expect(bars(buildLabel('otl3-klt', otlSample)).map((b) => b.data)).toEqual(['11K31595529', 'P3500302', 'Q42', 'S53510']);
    const doc = buildLabel('otl3-klt', { ...otlSample, plate: gtlSample.plate, unit: 'KGM', quantity: 12.5 });
    expect(bars(doc).map((b) => b.data)).toEqual(['11K31595529', 'P3500302', 'Q12.5', '1JUN987654321123456789']);
    expect(texts(doc)).toContain('12.5 KGM');
  });
  it('the largest module is found exactly', () => {
    expect(barcodeProfiles.plateNarrow.nominal).toBe(0.423);
    const doc = buildLabel('gtl-slc1', gtlSample, { profiles: { plateNarrow: { nominal: 0.6 } } });
    expect(doc.issues.find((i) => i.field === 'D1')).toMatchObject({ code: 'barcode.reduced', params: { x: Number((102 / 209).toFixed(3)) } });
  });
});

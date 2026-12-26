import { readFileSync } from 'node:fs';
import PDFDocument from 'pdfkit';
import { describe, expect, it } from 'vitest';
import { generate } from '../scripts/font-widths.ts';
import { fontFiles } from '../src/node.ts';
import { capHeightMm, layoutText, measureText, missingGlyphs, mmPerPt, ptForCapHeight } from '../src/text.ts';
import type { TextPrimitive } from '../src/types.ts';

const samples = ['ŞIĞĞÜİÇÖ şığğüiçö', 'Gießereistraße ÄÖÜ äöü ß', 'AVATAR To. Yes, WAVE fi ffl', '0123456789 -/().,:;+&@#%"', 'Łódź Škoda Győr Târgu Mureș', '…–—’€'];

describe('text widths', () => {
  it('the checked in table belongs to the fonts', () => {
    expect(readFileSync(new URL('../src/font-widths.ts', import.meta.url), 'utf8')).toBe(generate());
  });
  it('equals what pdfkit measures with kerning off', () => {
    const pdf = new PDFDocument({ font: fontFiles.regular });
    for (const weight of ['regular', 'bold'] as const) {
      pdf.font(fontFiles[weight]).fontSize(40);
      for (const s of samples) {
        const width = pdf.widthOfString(s, { features: { kern: false, liga: false, clig: false, calt: false, dlig: false } as unknown as [] });
        expect(measureText(s, 40, weight) / mmPerPt, `${weight} ${s}`).toBeCloseTo(width, 2);
      }
    }
  });
  it('covers Turkish and German, and reports what is missing', () => {
    expect(samples.flatMap(missingGlyphs)).toEqual([]);
    // The font has no capital sharp s. Capitals are written with SS, so it only matters when a user types it.
    expect(missingGlyphs('A漢Bẞ')).toEqual(['漢', 'ẞ']);
  });
  it('converts capital heights', () => {
    expect(capHeightMm(ptForCapHeight(13))).toBeCloseTo(13, 9);
    expect(ptForCapHeight(1.5)).toBeCloseTo(5.98, 1);
  });
});

describe('fitting', () => {
  const p: TextPrimitive = { type: 'text', x: 10, y: 0, text: 'ABCDEFGHIJ', size: 20, minSize: 8, weight: 'bold', align: 'left', maxWidth: 100, fit: 'shrink', role: 'value', block: 't' };
  it('leaves a text alone that fits', () => {
    expect(layoutText(p)).toMatchObject({ sizePt: 20, text: 'ABCDEFGHIJ', cut: false, tooSmall: false, left: 10 });
  });
  it('shrinks without limit but says so', () => {
    const t = layoutText({ ...p, maxWidth: 10 });
    expect(t.widthMm).toBeLessThanOrEqual(10);
    expect(t).toMatchObject({ text: 'ABCDEFGHIJ', cut: false, tooSmall: true });
  });
  it('cuts at the minimum size when allowed', () => {
    const t = layoutText({ ...p, maxWidth: 10, fit: 'ellipsis' });
    expect(t.widthMm).toBeLessThanOrEqual(10);
    expect(t.sizePt).toBe(8);
    expect(t.text).toMatch(/^AB.*…$/);
    expect(t.cut).toBe(true);
  });
  it('aligns', () => {
    const w = measureText(p.text, 20, 'bold');
    expect(layoutText({ ...p, align: 'right' }).left).toBeCloseTo(10 - w, 9);
    expect(layoutText({ ...p, align: 'center' }).left).toBeCloseTo(10 - w / 2, 9);
  });
});

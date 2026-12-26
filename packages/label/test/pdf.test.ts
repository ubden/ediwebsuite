import { describe, expect, it } from 'vitest';
import { renderPdf, zplFontDownload } from '../src/node.ts';
import { placeOnSheets, sheetLayouts } from '../src/sheets.ts';
import { buildLabel, labelTemplates, templateIds } from '../src/templates/index.ts';
import type { BarcodePrimitive, Box, LabelDoc } from '../src/types.ts';
import { gtlSample, otlSample } from './helpers/sample.ts';
import { blank, decode, fillBoxes } from './helpers/raster.ts';

const label = (id: (typeof templateIds)[number]) => buildLabel(id, id.startsWith('gtl') ? gtlSample : otlSample);
const pages = (pdf: Buffer) => [...pdf.toString('latin1').matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => [Number(m[1]) * 25.4 / 72, Number(m[2]) * 25.4 / 72]);
const codes = (docs: LabelDoc[]) => docs.flatMap((d) => d.primitives).filter((p): p is BarcodePrimitive => p.type === 'barcode').map((p) => p.data).sort();

/** Filled rectangles of an uncompressed page, in mm from the top left corner. */
function rects(pdf: Buffer): Box[] {
  const mm = 25.4 / 72;
  return [...pdf.toString('latin1').matchAll(/^([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+) re$/gm)].map((m) => ({ x: +m[1]! * mm, y: +m[2]! * mm, w: +m[3]! * mm, h: +m[4]! * mm }));
}

/** Texts of an uncompressed PDF, decoded with the ToUnicode maps inside the file. Works line by line. */
function pdfText(pdf: Buffer): string {
  const lines = pdf.toString('latin1').split('\n');
  const object = (id: string) => lines.indexOf(`${id} 0 obj`);
  const value = (from: number, key: string) => lines.slice(from, from + 12).find((l) => l.startsWith(key))?.slice(key.length + 1) ?? '';
  const fonts = new Map<string, string[]>(); // glyph number to text, per font resource
  for (const line of lines) {
    const font = /^\/(F\d+) (\d+) 0 R$/.exec(line);
    if (!font || fonts.has(font[1]!)) continue;
    const unicode = object(value(object(font[2]!), '/ToUnicode').split(' ')[0]!);
    const end = lines.indexOf('endcmap', unicode);
    const glyphs: string[] = [];
    for (const l of lines.slice(unicode, end)) {
      const range = /^<([0-9a-f]{4})> <[0-9a-f]{4}> \[(.*)\]$/.exec(l);
      range?.[2]!.split(' ').forEach((u, i) => { glyphs[parseInt(range[1]!, 16) + i] = String.fromCharCode(...(u.match(/[0-9a-f]{4}/g) ?? []).map((h) => parseInt(h, 16))); });
    }
    fonts.set(font[1]!, glyphs);
  }
  let glyphs: string[] = [];
  const out: string[] = [];
  for (const line of lines) {
    if (line.endsWith(' Tf')) glyphs = fonts.get(line.slice(1, line.indexOf(' '))) ?? [];
    else if (line.endsWith('] TJ')) out.push([...line.matchAll(/<([0-9a-f]+)>/g)].flatMap((m) => m[1]!.match(/.{4}/g)!).map((g) => glyphs[parseInt(g, 16)] ?? '?').join(''));
  }
  return out.join('\n');
}

describe('PDF', () => {
  it('gives every label a page of its own size', async () => {
    const pdf = await renderPdf(templateIds.map(label));
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1').trimEnd().endsWith('%%EOF')).toBe(true);
    const sizes = pages(pdf);
    expect(sizes).toHaveLength(templateIds.length);
    templateIds.forEach((id, i) => {
      expect(sizes[i]![0]).toBeCloseTo(labelTemplates[id].widthMm, 1);
      expect(sizes[i]![1]).toBeCloseTo(labelTemplates[id].heightMm, 1);
    });
  });
  it('embeds Turkish and German characters as text', async () => {
    const pdf = await renderPdf([label('gtl-a5')], { compress: false });
    const text = pdfText(pdf);
    for (const s of ['ŞIĞĞÜİÇÖ', 'ÖRNEK DÖKÜM SANAYİ A.Ş.', 'Flanschgehäuse']) expect(text).toContain(s);
    expect(pdf.toString('latin1')).toMatch(/\/FontFile2/);
  });
  it('asks the viewer not to scale', async () => {
    expect((await renderPdf([label('gtl-a5')], { compress: false })).toString('latin1')).toContain('/PrintScaling /None');
  });
  it('the bars in the file are readable, also on a sheet', async () => {
    const docs = [label('gtl-a5'), label('vda4902-a5')];
    const pdf = await renderPdf(docs, { compress: false, sheet: 'a4-2xa5' });
    expect(pages(pdf)).toHaveLength(1);
    const img = blank(Math.round(210 * 300 / 25.4), Math.round(297 * 300 / 25.4));
    fillBoxes(img, rects(pdf), 300);
    expect((await decode(img)).map((r) => r.text).sort()).toEqual(codes(docs));
  });
  it('fills sheets and skips used positions', async () => {
    const docs = Array.from({ length: 5 }, () => label('gtl-slc1'));
    expect(pages(await renderPdf(docs, { sheet: 'a4-4x210x74' }))).toHaveLength(2);
    expect(pages(await renderPdf(docs, { sheet: 'a4-4x210x74', skip: 3 }))).toHaveLength(2);
    expect(placeOnSheets(docs, sheetLayouts['a4-4x210x74'], 3).map((p) => [p.page, p.y])).toEqual([[0, 222.75], [1, 0], [1, 74.25], [1, 148.5], [1, 222.75]]);
    await expect(async () => renderPdf([label('gtl-a5')], { sheet: 'a4-4x210x74' })).rejects.toThrow(/does not fit/);
  });
  it('every template fits its default sheet, and the sheets fit the page', async () => {
    for (const id of templateIds) expect(() => placeOnSheets([label(id)], sheetLayouts[labelTemplates[id].sheet])).not.toThrow();
    for (const s of Object.values(sheetLayouts)) {
      expect(s.origin[0] + (s.columns - 1) * s.pitch[0] + s.slot[0]).toBeLessThanOrEqual(s.page[0]);
      expect(s.origin[1] + (s.rows - 1) * s.pitch[1] + s.slot[1]).toBeLessThanOrEqual(s.page[1]);
    }
  });
  it('handles an empty batch and is reproducible', async () => {
    expect(pages(await renderPdf([]))).toHaveLength(1);
    const createdAt = new Date('2026-12-26T00:00:00Z');
    const [a, b] = await Promise.all([1, 2].map(() => renderPdf([label('gtl-slc2')], { createdAt })));
    expect(a!.equals(b!)).toBe(true);
  });
});

it('the font download holds both files', () => {
  const zpl = zplFontDownload();
  expect(zpl.match(/^~DYE:WEBEDI[RB],A,T,\d+,,[0-9A-F]+$/gm)).toHaveLength(2);
});

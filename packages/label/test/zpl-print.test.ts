import { describe, expect, it } from 'vitest';
import { dotMm } from '../src/barcode.ts';
import { templateIds } from '../src/templates/index.ts';
import { renderZpl, type PrinterDpi } from '../src/zpl.ts';
import { codes, contents, print, read, sampleLabel } from './helpers/zpl.ts';
import type { Image } from './helpers/raster.ts';

const dark = (img: Image, x: number, y: number) => img.data[(y * img.width + x) * 4]! < 128;

describe.each(templateIds)('%s', (id) => {
  it.each([203, 300] as PrinterDpi[])('prints readable barcodes at %i dpi', async (dpi) => {
    const doc = sampleLabel(id, dpi);
    expect(renderZpl(doc, { dpi }).issues.filter((i) => i.code !== 'zpl.printerFont')).toEqual([]);
    expect(await read(doc, { dpi })).toEqual(contents(doc));
  });
  it('prints the bars where the document has them, with the same width', async () => {
    const dpi = 300;
    const doc = sampleLabel(id, dpi);
    const img = await print(renderZpl(doc, { dpi }).zpl);
    const dots = (mm: number) => Math.round(mm / dotMm(dpi));
    for (const c of codes(doc).filter((c) => c.widths)) {
      const y = dots(c.y + c.h / 2);
      const [from, to] = [dots(c.x), dots(c.x) + Math.round(c.w / dotMm(dpi)) - 1];
      const quiet = Math.floor(c.quietMm / dotMm(dpi)) - 1;
      expect([dark(img, from, y), dark(img, to, y)], c.block).toEqual([true, true]);
      for (let i = 1; i <= quiet; i++) expect([dark(img, from - i, y), dark(img, to + i, y)], `${c.block} quiet zone`).toEqual([false, false]);
    }
  });
});

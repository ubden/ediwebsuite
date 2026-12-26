// Draws whole labels as pictures and reads every barcode back.
import { describe, expect, it } from 'vitest';
import { dotMm } from '../src/barcode.ts';
import { buildLabel, templateIds } from '../src/templates/index.ts';
import type { BarcodePrimitive, LabelDoc } from '../src/types.ts';
import { gtlSample, longSample, otlSample } from './helpers/sample.ts';
import { decode, rasterLabel } from './helpers/raster.ts';

const wanted = (doc: LabelDoc) => doc.primitives.filter((p): p is BarcodePrimitive => p.type === 'barcode').map((p) => p.data).sort();
const trueDpi = (dpi: number) => 25.4 / dotMm(dpi);

describe.concurrent.each(templateIds)('%s', (id) => {
  const sample = id.startsWith('gtl') ? gtlSample : otlSample;
  it('every barcode is readable at 300 dpi without snapping, as in a PDF', async () => {
    const doc = buildLabel(id, sample);
    expect((await decode(rasterLabel(doc, 300))).map((r) => r.text).sort()).toEqual(wanted(doc));
  });
  it.each([203, 300, 600])('every barcode is readable when built for %i dpi', async (dpi) => {
    const doc = buildLabel(id, sample, { dpi });
    expect((await decode(rasterLabel(doc, trueDpi(dpi)))).map((r) => r.text).sort()).toEqual(wanted(doc));
  });
  it('every barcode is readable with the longest values', async () => {
    const doc = buildLabel(id, longSample, { dpi: 300 });
    expect((await decode(rasterLabel(doc, 300))).map((r) => r.text).sort()).toEqual(wanted(doc));
    // Field 11 of VDA 4902 takes 10 characters in Code 39. The supplier part number of the sample has 22 and is refused.
    expect(doc.issues.filter((i) => i.code === 'barcode.doesNotFit').map((i) => i.field)).toEqual(id === 'vda4902-a5' ? ['11'] : []);
    expect(wanted(doc)).toHaveLength(id.startsWith('gtl') ? 2 : id === 'otl3-klt' ? 4 : id === 'vda4902-a5' ? 6 : 7);
  });
});

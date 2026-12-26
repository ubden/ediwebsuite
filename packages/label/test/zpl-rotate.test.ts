import { describe, expect, it } from 'vitest';
import { buildLabel } from '../src/templates/index.ts';
import { renderZpl } from '../src/zpl.ts';
import type { TemplateId } from '../src/types.ts';
import { decode } from './helpers/raster.ts';
import type { Image } from './helpers/raster.ts';
import { gtlSample, otlSample } from './helpers/sample.ts';
import { contents, print } from './helpers/zpl.ts';

/** Turns a picture 90 degrees counterclockwise. */
function back(img: Image): Image {
  const out: Image = { width: img.height, height: img.width, data: new Uint8ClampedArray(img.data.length) };
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const from = (y * img.width + x) * 4; const to = ((img.width - 1 - x) * out.width + y) * 4;
    out.data.set(img.data.subarray(from, from + 4), to);
  }
  return out;
}
const dark = (img: Image): number => { let n = 0; for (let i = 0; i < img.data.length; i += 4) if (img.data[i]! < 128) n++; return n; };
const differing = (a: Image, b: Image): number => { let n = 0; for (let i = 0; i < a.data.length; i += 4) if (a.data[i]! < 128 !== b.data[i]! < 128) n++; return n; };

describe('ZPL turned by 90 degrees', () => {
  it.each(['gtl-a5', 'gtl-slc1', 'vda4902-a5', 'otl3-klt'] as TemplateId[])('%s is the same picture', async (id) => {
    const doc = buildLabel(id, id.startsWith('gtl') ? gtlSample : otlSample, { dpi: 203 });
    const normal = await print(renderZpl(doc, { dpi: 203 }).zpl);
    const turned = back(await print(renderZpl(doc, { dpi: 203, rotate: true }).zpl));
    expect([turned.width, turned.height]).toEqual([normal.width, normal.height]);
    expect((await decode(turned)).map((r) => r.text).sort()).toEqual(contents(doc));
    // Only the edges of letters may differ.
    expect(differing(normal, turned) / dark(normal)).toBeLessThan(0.05);
  });
  it('works with codes as pictures and with ^BX', async () => {
    const doc = buildLabel('gtl-a5', gtlSample, { dpi: 300 });
    for (const o of [{ linear: 'graphic' }, { matrix: 'native' }] as const) expect((await decode(back(await print(renderZpl(doc, { dpi: 300, rotate: true, ...o }).zpl)))).map((r) => r.text).sort(), JSON.stringify(o)).toEqual(contents(doc));
  });
});

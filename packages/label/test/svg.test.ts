import { describe, expect, it } from 'vitest';
import { barcodeRects } from '../src/barcode.ts';
import { renderSvg } from '../src/svg.ts';
import { buildLabel, templateIds } from '../src/templates/index.ts';
import type { BarcodePrimitive } from '../src/types.ts';
import { gtlSample, otlSample } from './helpers/sample.ts';

describe('SVG', () => {
  it.each(templateIds)('%s has the size in mm and exactly the bars of the document', (id) => {
    const doc = buildLabel(id, id.startsWith('gtl') ? gtlSample : otlSample);
    const svg = renderSvg(doc);
    expect(svg).toContain(`width="${doc.widthMm}mm" height="${doc.heightMm}mm" viewBox="0 0 ${doc.widthMm} ${doc.heightMm}"`);
    const paths = [...svg.matchAll(/<path d="([^"]+)" shape-rendering/g)].map((m) => [...m[1]!.matchAll(/M([\d.]+) ([\d.]+)h([\d.]+)v([\d.]+)/g)].map((r) => r.slice(1).map(Number)));
    const codes = doc.primitives.filter((p): p is BarcodePrimitive => p.type === 'barcode');
    expect(paths).toHaveLength(codes.length);
    codes.forEach((c, i) => {
      const rects = barcodeRects(c);
      expect(paths[i]).toHaveLength(rects.length);
      rects.forEach((r, k) => [r.x, r.y, r.w, r.h].forEach((v, n) => expect(paths[i]![k]![n]).toBeCloseTo(v, 3)));
    });
  });
  it('escapes text and keeps blanks', () => {
    const svg = renderSvg(buildLabel('gtl-a5', { ...gtlSample, customerPartNo: '  A<1> & "B"' }));
    expect(svg).toContain('xml:space="preserve">  A&#60;1&#62; &#38; &#34;B&#34;</text>');
  });
  it('embeds fonts on request only', () => {
    const doc = buildLabel('gtl-a5', gtlSample);
    expect(renderSvg(doc)).not.toContain('@font-face');
    expect(renderSvg(doc, { fonts: { regular: '/r.ttf', bold: '/b.ttf' } })).toContain('font-weight:700;src:url("/b.ttf")');
  });
});

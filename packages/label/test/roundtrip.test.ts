import { describe, expect, it } from 'vitest';
import { barcodeProfiles, placeBarcode, type BarcodeProfile } from '../src/barcode.ts';
import type { BarcodePrimitive, Symbology } from '../src/types.ts';
import { payloadA, payloadB, payloadC, payloadD } from './helpers/payloads.ts';
import { decode, rasterBarcode } from './helpers/raster.ts';

const place = (symbology: Symbology, data: string, profile: BarcodeProfile = barcodeProfiles.dataMatrix, dpi?: number): BarcodePrimitive => {
  const { primitive, issue } = placeBarcode({ symbology, data, profile, box: { x: 0, y: 0, w: 200, h: symbology === 'datamatrix' ? 60 : 13 }, block: 'test', ...(dpi ? { dpi } : {}) });
  expect(issue).toBeUndefined();
  return primitive!;
};
const bytes = (s: string) => [...new TextEncoder().encode(s)];

describe('ISO 15434 payload through Data Matrix and back', () => {
  for (const [name, payload] of Object.entries({ A: payloadA, B: payloadB, C: payloadC, D: payloadD })) {
    it(`payload ${name} comes back byte for byte`, async () => {
      const symbol = place('datamatrix', payload);
      const found = await decode(rasterBarcode(symbol, 300), ['DataMatrix']);
      expect(found).toHaveLength(1);
      expect([...found[0]!.bytes]).toEqual(bytes(payload));
      expect(found[0]!.text).toBe(payload);
    });
  }
  it('payload A needs the 52 module symbol, so Macro 06 is in use', () => {
    const symbol = place('datamatrix', payloadA);
    expect(payloadA).toHaveLength(281);
    expect(symbol.matrix).toHaveLength(52);
  });
  it('is readable at every printer resolution', async () => {
    for (const dpi of [203, 300, 600]) {
      const found = await decode(rasterBarcode(place('datamatrix', payloadA, barcodeProfiles.dataMatrix, dpi), dpi === 203 ? 203.2 : dpi), ['DataMatrix']);
      expect(found.map((r) => r.text), `${dpi} dpi`).toEqual([payloadA]);
    }
  });
});

describe('linear codes', () => {
  it('Code 39 at 3:1 and at a smaller ratio', async () => {
    for (const ratio of [3, 2.5, 2.2]) {
      const symbol = place('code39', 'P3500302 A', { ...barcodeProfiles.code39, nominal: 0.4, ratio });
      const found = await decode(rasterBarcode(symbol, 600), ['Code39']);
      expect(found.map((r) => r.text), `ratio ${ratio}`).toEqual(['P3500302 A']);
    }
  });
  it('Code 128 licence plate', async () => {
    const found = await decode(rasterBarcode(place('code128', '1JUN987654321123456789', barcodeProfiles.plateWide), 300), ['Code128']);
    expect(found.map((r) => r.text)).toEqual(['1JUN987654321123456789']);
  });
});

import { describe, expect, it } from 'vitest';
import { barcodeProfiles, barcodeRects, dotMm, encodeBarcode, fitBarcode, placeBarcode, qrCode, type BarcodeProfile, type BarcodeSymbol } from '../src/barcode.ts';
import { buildLabel } from '../src/templates/index.ts';
import { blank, decode } from './helpers/raster.ts';
import { gtlSample } from './helpers/sample.ts';

const plate = '1JUN987654321123456789';
const symbol = (...a: Parameters<typeof encodeBarcode>) => encodeBarcode(...a) as BarcodeSymbol;
const wide: BarcodeProfile = barcodeProfiles.plateWide;

describe('encoding', () => {
  it('a full plate has 189 modules', () => {
    expect(symbol('code128', plate)).toMatchObject({ columns: 189, rows: 1 });
  });
  it('Code 39 has 16 modules per character and no gap at the end', () => {
    const s = symbol('code39', 'N31595529');
    expect(s.columns).toBe(16 * 11 - 1);
    expect(s.widths!.length % 2).toBe(1);
  });
  it('refuses characters and empty data', () => {
    expect(encodeBarcode('code39', 'Pabc')).toMatchObject({ code: 'barcode.badCharacter', params: { chars: 'a b c' } });
    expect(encodeBarcode('code128', 'PŞ')).toMatchObject({ code: 'barcode.badCharacter', params: { chars: 'Ş' } });
    expect(encodeBarcode('code128', '')).toMatchObject({ code: 'barcode.encode', severity: 'error' });
  });
});

it('an address as a QR code can be read again', async () => {
  const text = 'https://edi.firma.local:4171'; const rows = qrCode(text); const size = (rows.length + 8) * 4; const img = blank(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (rows[Math.floor(y / 4) - 4]?.[Math.floor(x / 4) - 4] === '1') img.data.set([0, 0, 0], (y * size + x) * 4);
  expect((await decode(img, ['QRCode'])).map((r) => r.text)).toEqual([text]);
});

describe('fit', () => {
  const s = symbol('code128', plate);
  it('keeps the wanted width when there is room', () => {
    expect(fitBarcode(s, { w: 140, h: 20 }, wide)).toMatchObject({ ok: true, moduleMm: 0.51 });
    expect(fitBarcode(s, { w: 140, h: 20 }, wide).issue).toBeUndefined();
  });
  it('0.51 mm does not fit 102 mm: takes the largest module and warns', () => {
    const fit = fitBarcode(s, { w: 102, h: 15 }, wide);
    expect(fit.moduleMm).toBeCloseTo(102 / 209, 9);
    expect(fit.issue).toMatchObject({ code: 'barcode.belowStandard', severity: 'warning', params: { x: 0.488, min: 0.51, largest: 0.488 } });
  });
  it.each([[203, 0.375], [300, 5 * 25.4 / 300], [600, 11 * 25.4 / 600]])('at %i dpi the largest module is a whole number of dots', (dpi, x) => {
    const fit = fitBarcode(s, { w: 102, h: 15 }, wide, dpi);
    expect(fit.moduleMm).toBeCloseTo(x, 9);
    // One more dot would not fit any more.
    expect(209 * (x + dotMm(dpi))).toBeGreaterThan(102);
  });
  it('snaps upwards when rounding would fall below the standard', () => {
    expect(fitBarcode(s, { w: 200, h: 20 }, wide, 300).moduleMm / dotMm(300)).toBeCloseTo(7, 9); // 6 dots are 0.508
    expect(fitBarcode(s, { w: 200, h: 20 }, wide, 203).moduleMm).toBe(0.625); // 4 dots are 0.5
  });
  it('exactly full is still a fit, a hair less is not', () => {
    const w = 209 * 0.51;
    expect(fitBarcode(s, { w, h: 20 }, wide).moduleMm).toBe(0.51);
    expect(fitBarcode(s, { w: w - 0.01, h: 20 }, wide).moduleMm).toBeLessThan(0.51);
  });
  it('is refused below the readable limit, with every resolution', () => {
    for (const dpi of [undefined, 203, 300, 600]) {
      const placed = placeBarcode({ symbology: 'code128', data: plate, box: { x: 0, y: 0, w: 50, h: 15 }, profile: wide, ...(dpi ? { dpi } : {}), block: 'D1' });
      expect(placed.primitive).toBeUndefined();
      expect(placed.issue).toMatchObject({ code: 'barcode.doesNotFit', severity: 'error', field: 'D1' });
    }
  });
  it('Data Matrix is limited by the smaller side', () => {
    const dm = symbol('datamatrix', 'x'.repeat(200));
    const fit = fitBarcode(dm, { w: 100, h: 12 }, barcodeProfiles.dataMatrix);
    expect(fit.moduleMm).toBeCloseTo(12 / (dm.rows + 4), 9);
  });
});

it('the dark areas add up to the width of the symbol', () => {
  for (const [symbology, data] of [['code39', 'P 123'], ['code128', plate], ['datamatrix', plate]] as const) {
    const { primitive: p } = placeBarcode({ symbology, data, box: { x: 5, y: 7, w: 150, h: 20 }, profile: barcodeProfiles.dataMatrix, align: 'center', block: 'x' });
    const rects = barcodeRects(p!);
    expect(Math.min(...rects.map((r) => r.x))).toBeCloseTo(p!.x, 9);
    expect(Math.max(...rects.map((r) => r.x + r.w))).toBeCloseTo(p!.x + p!.w, 9);
    expect(p!.x + p!.w / 2).toBeCloseTo(80, 9);
  }
});

it('the licence plate of the sample is the one of the research example', () => {
  expect(buildLabel('gtl-a5', gtlSample).primitives.find((p) => p.type === 'barcode' && p.symbology === 'code128')).toMatchObject({ data: plate });
});

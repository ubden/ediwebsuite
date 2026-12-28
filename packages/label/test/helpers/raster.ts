// Test tools: draw boxes into a grey image and read barcodes back with ZXing. No network, no DOM.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { prepareZXingModule, readBarcodes, type ReadResult } from 'zxing-wasm/reader';
import { barcodeRects } from '../../src/barcode.ts';
import type { BarcodePrimitive, Box, LabelDoc } from '../../src/types.ts';

const wasm = readFileSync(createRequire(import.meta.url).resolve('zxing-wasm/reader/zxing_reader.wasm'));
prepareZXingModule({ overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer } });

export interface Image { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> }

export function blank(width: number, height: number): Image {
  return { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
}

/** Fills boxes given in mm. Edges snap to whole pixels like a thermal printer does. */
export function fillBoxes(img: Image, boxes: Box[], dpi: number, value = 0): void {
  const px = (mm: number) => Math.round((mm * dpi) / 25.4);
  for (const b of boxes) {
    for (let y = Math.max(0, px(b.y)); y < Math.min(img.height, px(b.y + b.h)); y++) {
      for (let x = Math.max(0, px(b.x)); x < Math.min(img.width, px(b.x + b.w)); x++) {
        const at = (y * img.width + x) * 4;
        img.data[at] = img.data[at + 1] = img.data[at + 2] = value;
      }
    }
  }
}

/** Everything of a label except the text. */
export function rasterLabel(doc: LabelDoc, dpi: number): Image {
  const img = blank(Math.round((doc.widthMm * dpi) / 25.4), Math.round((doc.heightMm * dpi) / 25.4));
  for (const p of doc.primitives) {
    if (p.type === 'barcode') fillBoxes(img, barcodeRects(p), dpi);
    else if (p.type === 'rect' && p.fill) fillBoxes(img, [p], dpi);
    else if (p.type === 'line') {
      fillBoxes(img, [{ x: Math.min(p.x1, p.x2) - p.width / 2, y: Math.min(p.y1, p.y2) - p.width / 2, w: Math.abs(p.x2 - p.x1) + p.width, h: Math.abs(p.y2 - p.y1) + p.width }], dpi);
    }
  }
  return img;
}

export async function decode(img: Image, formats: ('Code39' | 'Code128' | 'DataMatrix' | 'QRCode')[] = ['Code39', 'Code128', 'DataMatrix']): Promise<ReadResult[]> {
  const found = await readBarcodes(img as Parameters<typeof readBarcodes>[0], { formats, textMode: 'Plain', tryHarder: true, tryRotate: false, tryInvert: false, maxNumberOfSymbols: 20 });
  return found.filter((r) => r.isValid);
}

/** One barcode with its quiet zone, moved to the corner of an otherwise empty image. */
export function rasterBarcode(p: BarcodePrimitive, dpi: number): Image {
  const q = p.quietMm;
  const img = blank(Math.ceil(((p.w + 2 * q) * dpi) / 25.4), Math.ceil(((p.h + 2 * q) * dpi) / 25.4));
  fillBoxes(img, barcodeRects({ ...p, x: q, y: q }), dpi);
  return img;
}

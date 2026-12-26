// Renders ZPL with zpl-renderer-js (the Zebrash engine) and reads the barcodes back. The .wasm comes from node_modules.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { PNG } from 'pngjs';
import { init, zplToBase64Async } from 'zpl-renderer-js/external';
import { buildLabel } from '../../src/templates/index.ts';
import type { BarcodePrimitive, LabelDoc, TemplateId } from '../../src/types.ts';
import { renderZpl, type PrinterDpi, type ZplOptions } from '../../src/zpl.ts';
import { decode, type Image } from './raster.ts';
import { gtlSample, otlSample } from './sample.ts';

const ready = init({ wasmBytes: readFileSync(createRequire(import.meta.url).resolve('zpl-renderer-js/wasm')) });

/** One pixel per printer dot. */
export async function print(zpl: string): Promise<Image> {
  await ready;
  const [w, h] = [/\^PW(\d+)/, /\^LL(\d+)/].map((r) => Number(r.exec(zpl)![1]));
  const png = PNG.sync.read(Buffer.from(await zplToBase64Async(zpl, w! / 8, h! / 8, 8), 'base64'));
  return { width: png.width, height: png.height, data: new Uint8ClampedArray(png.data) };
}
export const codes = (doc: LabelDoc) => doc.primitives.filter((p): p is BarcodePrimitive => p.type === 'barcode');
export const contents = (doc: LabelDoc) => codes(doc).map((c) => c.data).sort();
export const read = async (doc: LabelDoc, o: ZplOptions) => (await decode(await print(renderZpl(doc, o).zpl))).map((r) => r.text).sort();
export const sampleLabel = (id: TemplateId, dpi: PrinterDpi) => buildLabel(id, id.startsWith('gtl') ? gtlSample : otlSample, { dpi });

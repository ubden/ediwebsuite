/** Barcode reading in the browser. Pictures stay on this computer. */
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';

prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) } });

export interface FoundCode { format: string; text: string }
/** `fast` is for the camera, where the next picture comes in a moment. */
export async function readCodes(picture: Blob | ImageData, fast = false): Promise<FoundCode[]> {
  const found = await readBarcodes(picture, { formats: ['DataMatrix', 'Code128', 'Code39', 'QRCode', 'PDF417', 'ITF', 'EAN13'], textMode: 'Plain', tryHarder: !fast, tryRotate: true, tryInvert: false, maxNumberOfSymbols: 40 });
  const seen = new Set<string>();
  return found.filter((f) => f.isValid && f.text !== '' && !seen.has(f.text) && seen.add(f.text)).map((f) => ({ format: String(f.format), text: f.text }));
}

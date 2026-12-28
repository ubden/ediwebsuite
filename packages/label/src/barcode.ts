// Barcode geometry in exact mm. bwip-js only delivers the pattern (`raw`), the size is decided here.
import bwipjs from 'bwip-js/generic';
import { issue } from './messages.ts';
import type { BarcodePrimitive, Box, LabelIssue, Symbology } from './types.ts';

export interface BarcodeSymbol {
  symbology: Symbology;
  data: string;
  /** 1D codes: element widths in modules, bar first. Wide elements of Code 39 are 3 until a ratio is applied. */
  widths?: number[];
  /** Data Matrix: one string of 0 and 1 per row. */
  matrix?: string[];
  /** Size in modules without quiet zone. Rows is 1 for 1D codes. */
  columns: number;
  rows: number;
}

export interface BarcodeProfile {
  /** Wanted module width X in mm. */
  nominal: number;
  /** Range the standard asks for. */
  min: number;
  max: number;
  /** Below this nothing is drawn, common scanners do not read it. */
  floor: number;
  /** Quiet zone: the larger of the two values counts. */
  quietMm: number;
  quietModules: number;
  /** Code 39 only: wide to narrow ratio. */
  ratio?: number;
}

/** Module widths and quiet zones from docs/research/labels.md. `floor` is our own limit. */
export const barcodeProfiles = {
  /** Odette OTL 1.4 and VDA 4902: X 0.33 to 0.43, 3:1, 6.4 mm quiet zone. */
  code39: { nominal: 0.34, min: 0.33, max: 0.43, floor: 0.25, quietMm: 6.4, quietModules: 10, ratio: 3 },
  /** OTL3: Code 128 with X 0.33 to 0.38. */
  code128Otl3: { nominal: 0.34, min: 0.33, max: 0.38, floor: 0.25, quietMm: 6.4, quietModules: 10 },
  /** Licence plate as in LL08 and VDA 4994: X 0.51 to 0.64. */
  plateWide: { nominal: 0.51, min: 0.51, max: 0.64, floor: 0.25, quietMm: 0, quietModules: 10 },
  /**
   * Licence plate on small labels. A full plate of 189 modules does not fit there at 0.51 mm, so the range of LL07
   * (from 0.33) applies. 0.423 is 5 dots at 300 dpi and meets the 0.4 mm Schaeffler asks for.
   */
  plateNarrow: { nominal: 0.423, min: 0.33, max: 0.64, floor: 0.25, quietMm: 0, quietModules: 10 },
  /** Data Matrix: 0.4 mm nominal, 2 modules quiet zone. Schaeffler asks for at least 0.33 mm. */
  dataMatrix: { nominal: 0.4, min: 0.33, max: 0.5, floor: 0.25, quietMm: 0, quietModules: 2 },
} satisfies Record<string, BarcodeProfile>;

export type BarcodeProfileId = keyof typeof barcodeProfiles;

/** Zebra counts 203 dpi as exactly 8 dots per mm. */
export const dotMm = (dpi: number): number => (dpi === 203 ? 0.125 : 25.4 / dpi);

/** Tolerance for sums of mm values. */
const eps = 1e-6;
const round = (n: number, digits = 3) => Number(n.toFixed(digits));

const allowed: Record<Symbology, RegExp> = {
  code39: /[0-9A-Z \-.$/+%]/,
  code128: /[\x20-\x7e]/,
  datamatrix: /[\s\S]/,
};

export function encodeBarcode(symbology: Symbology, data: string): BarcodeSymbol | LabelIssue {
  const bad = [...new Set(data)].filter((ch) => !allowed[symbology].test(ch));
  if (bad.length) return issue('barcode.badCharacter', { chars: bad.join(' ') });
  if (!data) return issue('barcode.encode', { reason: '-' });
  let raw;
  try {
    [raw] = bwipjs.raw({ bcid: symbology, text: data });
  } catch (e) {
    return issue('barcode.encode', { reason: e instanceof Error ? e.message : String(e) });
  }
  if (raw && 'pixs' in raw) {
    const matrix: string[] = [];
    for (let y = 0; y < raw.pixy; y++) matrix.push(raw.pixs.slice(y * raw.pixx, (y + 1) * raw.pixx).join(''));
    return { symbology, data, matrix, columns: raw.pixx, rows: raw.pixy };
  }
  if (!raw || !('sbs' in raw)) return issue('barcode.encode', { reason: 'no pattern' });
  // Code 39 patterns end with the gap that would follow the stop character.
  const widths = raw.sbs.length % 2 ? raw.sbs : raw.sbs.slice(0, -1);
  return { symbology, data, widths, columns: widths.reduce((a, b) => a + b, 0), rows: 1 };
}

/** An address for the camera of a phone, one string of 0 and 1 per row. Needs a quiet zone of 4 modules. Not for labels. */
export function qrCode(text: string): string[] {
  const [raw] = bwipjs.raw({ bcid: 'qrcode', text }); if (!raw || !('pixs' in raw)) throw new Error('no pattern');
  return Array.from({ length: raw.pixy }, (_, y) => raw.pixs.slice(y * raw.pixx, (y + 1) * raw.pixx).join(''));
}

const isIssue = (x: BarcodeSymbol | LabelIssue): x is LabelIssue => 'severity' in x;

/** Applies the wide to narrow ratio. Other symbologies come back unchanged. */
function withRatio(symbol: BarcodeSymbol, ratio: number): BarcodeSymbol {
  if (symbol.symbology !== 'code39' || !symbol.widths || ratio === 3) return symbol;
  const widths = symbol.widths.map((w) => (w === 3 ? ratio : w));
  return { ...symbol, widths, columns: widths.reduce((a, b) => a + b, 0) };
}

export interface BarcodeFit {
  /** False: must not be drawn, even the largest possible module is below the readable limit. */
  ok: boolean;
  moduleMm: number;
  /** Largest module width that fits the block with quiet zones, snapped to printer dots if a dpi was given. */
  largestMm: number;
  quietMm: number;
  symbol: BarcodeSymbol;
  issue?: LabelIssue;
}

/** Chooses the module width for a symbol inside a block. Reports every deviation from the wanted width. */
export function fitBarcode(symbol: BarcodeSymbol, block: { w: number; h: number }, profile: BarcodeProfile, dpi?: number): BarcodeFit {
  const ratio = profile.ratio ?? 3;
  const quiet = (x: number) => Math.max(profile.quietMm, profile.quietModules * x);
  const twoD = symbol.matrix !== undefined;
  const fits = (s: BarcodeSymbol, x: number) =>
    s.columns * x + 2 * quiet(x) <= block.w + eps && (!twoD || s.rows * x + 2 * quiet(x) <= block.h + eps);

  let wanted = profile.nominal;
  let largest: number;
  let at: (x: number) => BarcodeSymbol;
  if (dpi === undefined) {
    at = () => withRatio(symbol, ratio);
    // The needed width grows with X, and both forms of the quiet zone must fit, so the smaller solution counts.
    const solve = (modules: number, room: number) =>
      Math.min(room / (modules + 2 * profile.quietModules), (room - 2 * profile.quietMm) / modules);
    const s = at(wanted);
    largest = Math.max(0, solve(s.columns, block.w));
    if (twoD) largest = Math.min(largest, solve(s.rows, block.h));
  } else {
    const dot = dotMm(dpi);
    const dots = (x: number) => Math.max(1, Math.round(x / dot));
    // Narrow and wide elements are whole dots, which changes the ratio a little.
    at = (x) => withRatio(symbol, Math.round(ratio * dots(x)) / dots(x));
    let n = dots(profile.nominal);
    if (n * dot < profile.min - eps && (n + 1) * dot <= profile.max + eps) n++;
    else if (n * dot > profile.max + eps && (n - 1) * dot >= profile.min - eps) n--;
    wanted = n * dot;
    let k = Math.max(n, Math.ceil(profile.max / dot));
    while (k > 0 && !fits(at(k * dot), k * dot)) k--;
    largest = k * dot;
  }

  const drawn = Math.min(wanted, largest);
  const fit = { moduleMm: drawn, largestMm: largest, quietMm: quiet(drawn), symbol: at(drawn) };
  if (drawn < profile.floor - eps) {
    return { ...fit, ok: false, issue: issue('barcode.doesNotFit', { largest: round(largest), floor: profile.floor }) };
  }
  if (drawn < profile.min - eps) {
    return { ...fit, ok: true, issue: issue('barcode.belowStandard', { x: round(drawn), min: profile.min, largest: round(largest) }) };
  }
  if (drawn < wanted - eps) {
    return { ...fit, ok: true, issue: issue('barcode.reduced', { x: round(drawn), nominal: round(wanted) }) };
  }
  return { ...fit, ok: true };
}

export interface PlaceOptions {
  symbology: Symbology;
  data: string;
  /** Room for the symbol including its quiet zones. */
  box: Box;
  profile: BarcodeProfile;
  /** Printer resolution to snap to. Without it X keeps the exact mm value. */
  dpi?: number;
  /** Which end of the box the symbol leans to. */
  align?: 'left' | 'center' | 'right';
  block: string;
}

/** Encodes, fits and positions one barcode. No primitive means that it must not be drawn, the issue says why. */
export function placeBarcode(o: PlaceOptions): { primitive?: BarcodePrimitive; issue?: LabelIssue } {
  const symbol = encodeBarcode(o.symbology, o.data);
  if (isIssue(symbol)) return { issue: { ...symbol, field: o.block } };
  const fit = fitBarcode(symbol, o.box, o.profile, o.dpi);
  const found = fit.issue && { ...fit.issue, field: o.block };
  if (!fit.ok) return { issue: found! };
  const { columns, rows, widths, matrix } = fit.symbol;
  const x = fit.moduleMm;
  const w = columns * x;
  const h = matrix ? rows * x : o.box.h;
  const free = o.box.w - w - 2 * fit.quietMm;
  const shift = o.align === 'right' ? free : o.align === 'center' ? free / 2 : 0;
  return {
    primitive: {
      type: 'barcode', symbology: o.symbology, data: o.data, x: o.box.x + fit.quietMm + Math.max(0, shift),
      y: matrix ? o.box.y + (o.box.h - h) / 2 : o.box.y, w, h, moduleMm: x, quietMm: fit.quietMm,
      ...(widths ? { widths } : {}), ...(matrix ? { matrix } : {}),
      ...(o.symbology === 'code39' ? { ratio: Math.max(...widths!) } : {}), block: o.block,
    },
    ...(found ? { issue: found } : {}),
  };
}

/** Dark areas of a barcode in mm. Neighbouring modules of a Data Matrix row are joined. */
export function barcodeRects(p: BarcodePrimitive): Box[] {
  const out: Box[] = [];
  if (p.widths) {
    let at = 0;
    p.widths.forEach((w, i) => {
      if (i % 2 === 0) out.push({ x: p.x + at * p.moduleMm, y: p.y, w: w * p.moduleMm, h: p.h });
      at += w;
    });
  }
  p.matrix?.forEach((row, r) => {
    for (const run of row.matchAll(/1+/g)) {
      out.push({ x: p.x + run.index * p.moduleMm, y: p.y + r * p.moduleMm, w: run[0].length * p.moduleMm, h: p.moduleMm });
    }
  });
  return out;
}

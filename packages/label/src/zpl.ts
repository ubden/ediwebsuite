// ZPL II for Zebra printers and compatible ones.
//
// Choices and their reasons:
// - Code 128 uses ^BC mode A. The explicit subset codes (>5 and so on) would fix every codeword, but the offline
//   renderer draws >5 wrongly, so that form could not be checked here. Mode A gives the same width as bwip-js.
// - Data Matrix is sent as a compressed ^GFA picture by default: exactly the symbol that is on the PDF, Macro 06 included.
//   With `matrix: 'native'` the printer encodes it with ^BX. Whether its firmware then uses Macro 06 is unverified,
//   without it the symbol may get larger than the block.
// - A symbol the printer commands cannot draw (narrow bar over 10 dots, `>` in Code 128) also becomes a picture.
import { barcodeProfiles, barcodeRects, dotMm } from './barcode.ts';
import { issue } from './messages.ts';
import { capRatio, layoutText, measureText, mmPerPt } from './text.ts';
import type { BarcodePrimitive, LabelDoc, LabelIssue, TextPrimitive } from './types.ts';

export type PrinterDpi = 203 | 300 | 600;

export interface ZplOptions {
  /** Build the label with the same `dpi`, otherwise modules are rounded down to whole dots here. */
  dpi: PrinterDpi;
  copies?: number;
  /** Turns the label by 90 degrees clockwise. Needed when it is wider than the print head, as with A5 on a 6 inch printer. */
  rotate?: boolean;
  linear?: 'native' | 'graphic';
  matrix?: 'native' | 'graphic';
  /** Font files on the printer, for example `E:WEBEDIB.TTF`. Default is the built-in font 0. See `zplFontDownload()`. */
  fonts?: { regular: string; bold: string };
}

export interface ZplResult { zpl: string; issues: LabelIssue[] }

/** Capital height of font 0 relative to its ^A0 height, measured in the offline renderer. */
const font0CapRatio = 0.75;
/** Font 0 is up to 4 percent wider than Roboto Condensed for some texts. */
const font0Width = 1.05;

/** Field data for ^FH_: reserved signs and control characters as hex, everything else stays UTF-8 for ^CI28. */
export const zplField = (text: string): string =>
  text.replace(/[\x00-\x1f^~_\\\x7f]/g, (c) => `_${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);

export function renderZpl(doc: LabelDoc, options: ZplOptions): ZplResult {
  const dot = dotMm(options.dpi);
  const dots = (mm: number) => Math.round(mm / dot);
  const issues: LabelIssue[] = [];
  const turned = options.rotate === true;
  const [width, height] = [dots(doc.widthMm), dots(doc.heightMm)];
  const out = ['^XA', '^CI28', `^PW${turned ? height : width}`, `^LL${turned ? width : height}`, '^LH0,0'];
  const o = turned ? 'R' : 'N';
  /** Top left corner of a box after turning. */
  const at = (x: number, y: number, h: number): string => (turned ? `${height - y - h},${x}` : `${x},${y}`);
  const uncertain = new Set<string>();

  const text = (p: TextPrimitive) => {
    const t = layoutText(p);
    const cap = (t.sizePt * mmPerPt * capRatio) / dot;
    const own = options.fonts?.[p.weight];
    const h = Math.max(10, Math.round(own ? cap / capRatio : cap / font0CapRatio));
    // The widths in the table belong to Roboto Condensed. Font 0 is squeezed a little where it could run over.
    const expected = measureText(t.text, t.sizePt, own ? p.weight : 'bold') * (own ? 1 : font0Width);
    const w = Math.max(1, Math.floor(h * Math.min(1, p.maxWidth / expected)));
    if (!own) for (const ch of t.text) if (ch > '\u00ff' && ch !== '…') uncertain.add(ch);
    // Font 0 has no reliable ellipsis.
    const data = own ? t.text : t.text.replaceAll('…', '...');
    // ^FT places the baseline. A field block does the alignment, because the exact width of font 0 is not known here.
    const max = dots(p.maxWidth);
    const left = p.align === 'left' ? dots(p.x) : p.align === 'right' ? dots(p.x) - max : dots(p.x) - Math.round(max / 2);
    const block = p.align === 'left' ? '' : `^FB${max},1,0,${p.align === 'right' ? 'R' : 'C'}`;
    out.push(`^FT${at(left, dots(p.y), 0)}${own ? `^A@${o},${h},${w},${own}` : `^A0${o},${h},${w}`}${block}^FH_^FD${zplField(data)}^FS`);
  };

  const barcode = (p: BarcodePrimitive) => {
    const exact = p.moduleMm / dot;
    const n = Math.abs(exact - Math.round(exact)) < 1e-6 ? Math.round(exact) : Math.floor(exact);
    const to = Number((n * dot).toFixed(3));
    const floor = barcodeProfiles.dataMatrix.floor;
    if (n * dot < floor - 1e-6) {
      issues.push(issue('zpl.moduleTooSmall', { dpi: options.dpi, to, floor }, p.block));
      return;
    }
    if (n !== Math.round(exact) || Math.abs(exact - n) > 0.01) {
      issues.push(issue('zpl.moduleSnapped', { from: Number(p.moduleMm.toFixed(3)), to }, p.block));
    }
    const x = dots(p.x);
    const y = dots(p.y);
    if (p.matrix) {
      if (options.matrix === 'native') {
        // ^FH is resolved before ^BX looks for its own escape sign, so that sign must not occur in the data.
        const escape = [...'~|`}{#'].find((c) => !p.data.includes(c)) ?? '~';
        out.push(`^FO${at(x, y, p.matrix.length * n)}^BX${o},${n},200,${p.matrix[0]!.length},${p.matrix.length},6,${escape},1^FH_^FD${zplField(p.data)}^FS`);
      } else {
        const m = turned ? turn(p.matrix) : p.matrix;
        out.push(picture(at(x, y, p.matrix.length * n), m.map((r) => r.replace(/./g, (c) => c.repeat(n))), n));
      }
      return;
    }
    const h = dots(p.h);
    const ratio = p.symbology === 'code39' ? ratioFor(p.ratio ?? 3, n) : undefined;
    const risky = n > 10 || (p.symbology === 'code128' ? p.data.includes('>') : ratio === undefined);
    if (options.linear === 'graphic' || risky) {
      const bits = barcodeRects({ ...p, x: 0, moduleMm: 1 }).reduce((row, r) => {
        const from = Math.round(r.x * n);
        return row.padEnd(from, '0') + '1'.repeat(Math.round(r.w * n));
      }, '');
      out.push(turned ? picture(at(x, y, h), [...bits].map((b) => b.repeat(h)), 1) : picture(at(x, y, h), [bits], h));
    } else if (p.symbology === 'code128') out.push(`^BY${n},3,${h}^FO${at(x, y, h)}^BC${o},${h},N,N,N,A^FH_^FD${zplField(p.data)}^FS`);
    else out.push(`^BY${n},${ratio},${h}^FO${at(x, y, h)}^B3${o},N,${h},N,N^FH_^FD${zplField(p.data)}^FS`);
  };

  for (const p of doc.primitives) {
    if (p.type === 'text') text(p);
    else if (p.type === 'barcode') barcode(p);
    else if (p.type === 'rect') {
      const [w, h] = [dots(p.w), dots(p.h)];
      out.push(`^FO${at(dots(p.x), dots(p.y), h)}^GB${turned ? h : w},${turned ? w : h},${p.fill ? Math.min(w, h) : Math.max(1, dots(p.strokeWidth))}^FS`);
    } else line(p);
  }
  if (uncertain.size) issues.push(issue('zpl.printerFont', { chars: [...uncertain].join(' ') }));
  if (options.copies && options.copies > 1) out.push(`^PQ${Math.floor(options.copies)}`);
  out.push('^XZ');
  return { zpl: `${out.join('\n')}\n`, issues };

  function line(p: { x1: number; y1: number; x2: number; y2: number; width: number }): void {
    const t = Math.max(1, dots(p.width));
    const [x, y] = [dots(Math.min(p.x1, p.x2)), dots(Math.min(p.y1, p.y2))];
    const [w, h] = [Math.abs(dots(p.x2) - dots(p.x1)), Math.abs(dots(p.y2) - dots(p.y1))];
    const [bw, bh] = turned ? [h, w] : [w, h];
    if (w && h) out.push(`^FO${at(x, y, h)}^GD${bw},${bh},${t},B,${((p.x2 - p.x1) * (p.y2 - p.y1) > 0) !== turned ? 'L' : 'R'}^FS`);
    else out.push(`^FO${at(x, y, h || t)}^GB${bw || t},${bh || t},${t}^FS`);
  }
}

/** ^BY takes the ratio in steps of 0.1 from 2.0 to 3.0. Finds a step that gives the wide bar of the layout in whole dots. */
function ratioFor(wanted: number, n: number): string | undefined {
  const wide = Math.round(wanted * n);
  for (let r = 20; r <= 30; r++) if (Math.floor((n * r) / 10 + 1e-9) === wide && Math.round((n * r) / 10) === wide) return (r / 10).toFixed(1);
  return undefined;
}

/** Rows of 0 and 1, turned by 90 degrees clockwise. */
const turn = (rows: string[]): string[] => Array.from(rows[0]!, (_, c) => rows.map((_, r) => rows[rows.length - 1 - r]![c]).join(''));

/** Bit rows as ^GFA. A colon repeats the row above, so high bars cost almost nothing. */
function picture(corner: string, rows: string[], repeat: number): string {
  const bytes = Math.ceil(Math.max(...rows.map((r) => r.length)) / 8);
  const data = rows.map((r) => {
    const bits = r.padEnd(bytes * 8, '0');
    let hex = '';
    for (let i = 0; i < bits.length; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16).toUpperCase();
    return hex + ':'.repeat(repeat - 1);
  }).join('');
  const total = bytes * rows.length * repeat;
  return `^FO${corner}^GFA,${total},${total},${bytes},${data}^FS`;
}

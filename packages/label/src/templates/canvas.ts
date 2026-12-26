// Shared drawing helpers of all templates: titles, single values, address lines and barcodes in a block.
import { barcodeProfiles, placeBarcode, type BarcodeProfile, type BarcodeProfileId } from '../barcode.ts';
import { issue } from '../messages.ts';
import { capHeightMm, layoutText, measureText, missingGlyphs, ptForCapHeight } from '../text.ts';
import type { Align, BarcodePrimitive, Box, FitPolicy, FontWeight, LabelDoc, LabelIssue, Lang, Party, Primitive, Symbology, TemplateId } from '../types.ts';
import { titleParts, type TitleKey } from './titles.ts';

export interface BuildOptions {
  /** Language of the field titles, English is added. Default `de`. */
  lang?: Lang;
  /** Printer resolution. Barcode modules are then whole printer dots. Leave it out for a PDF. */
  dpi?: number;
  /** Overrides for single barcode settings, for example `{ plateWide: { nominal: 0.6 } }`. */
  profiles?: Partial<Record<BarcodeProfileId, Partial<BarcodeProfile>>>;
  /** GTL asks for capitals. `false` prints the addresses as they are. Nothing else is ever changed. */
  upperCase?: boolean;
}

/** 6 pt, 1.5 mm high capitals. */
const titleSize = 6;
const titleCap = capHeightMm(titleSize);
/** Space above a title. */
const titleTop = 0.6;
const lineWidth = 0.2;

export interface CellOptions {
  title?: TitleKey;
  /** Data identifier shown in brackets behind the title. */
  di?: string;
  text?: string | undefined;
  size: number;
  minSize?: number;
  align?: Align;
  fit?: FitPolicy;
  block: string;
}

export class Canvas {
  readonly primitives: Primitive[] = [];
  readonly issues: LabelIssue[] = [];
  readonly printable: Box;
  readonly options: BuildOptions;
  readonly #lang: Lang;

  constructor(printable: Box, options: BuildOptions) {
    this.printable = printable;
    this.options = options;
    this.#lang = options.lang ?? 'de';
  }

  /** Drawing area of a block: 1 mm away from inner lines, never outside the printable area. */
  inner(b: Box): Box {
    const p = this.printable;
    const x = Math.max(b.x + 1, p.x);
    const y = Math.max(b.y, p.y);
    return { x, y, w: Math.min(b.x + b.w - 1, p.x + p.w) - x, h: Math.min(b.y + b.h, p.y + p.h) - y };
  }

  line(x1: number, y1: number, x2: number, y2: number): void {
    this.primitives.push({ type: 'line', x1, y1, x2, y2, width: lineWidth });
  }

  text(o: { text: string; x: number; y: number; maxWidth: number; size: number; minSize?: number; align?: Align; fit?: FitPolicy; weight?: FontWeight; role?: 'title' | 'value'; block: string }): void {
    if (o.text.trim() === '') return;
    const p: Primitive = {
      type: 'text', x: o.x, y: o.y, text: o.text, size: o.size, minSize: o.minSize ?? 6, weight: o.weight ?? 'bold', align: o.align ?? 'left',
      maxWidth: o.maxWidth, fit: o.fit ?? 'ellipsis', role: o.role ?? 'value', block: o.block,
    };
    const { cut, tooSmall, sizePt } = layoutText(p);
    if (cut && p.role === 'value') this.issues.push(issue('text.cut', { text: o.text }, o.block));
    if (tooSmall) this.issues.push(issue('text.small', { text: o.text, size: sizePt }, o.block));
    const missing = missingGlyphs(o.text);
    if (missing.length) this.issues.push(issue('text.noGlyph', { chars: missing.join(' ') }, o.block));
    this.primitives.push(p);
  }

  /** Title in one line at the top of a box. `short` leaves the English part out where there is no room. */
  title(key: TitleKey, b: Box, block: string, di?: string, short = false): void {
    const parts = titleParts(key, this.#lang);
    const text = (short ? parts[0]! : parts.join(' / ')) + (di ? ` (${di})` : '');
    this.text({ text, x: b.x, y: b.y + titleTop + titleCap, maxWidth: b.w, size: titleSize, minSize: 4.5, weight: 'regular', role: 'title', block });
  }

  /** Title in a narrow column, one language per line. */
  titleColumn(key: TitleKey, b: Box, block: string, di?: string): void {
    titleParts(key, this.#lang).forEach((part, i) => {
      this.text({ text: i === 0 && di ? `${part} (${di})` : part, x: b.x, y: b.y + titleTop + titleCap + i * 2.4, maxWidth: b.w, size: titleSize, minSize: 4.5, weight: 'regular', role: 'title', block });
    });
  }

  /** Largest font size up to `size` whose capitals fit the height, and the baseline that centres them. */
  static vertical(y: number, h: number, size: number): { size: number; y: number } {
    const cap = Math.min(capHeightMm(size), h);
    return { size: Math.min(size, ptForCapHeight(cap)), y: y + (h + cap) / 2 };
  }

  /** Title on top, value below. */
  cell(b: Box, o: CellOptions): void {
    if (o.title) this.title(o.title, b, o.block, o.di);
    const top = o.title ? titleTop + titleCap + 0.7 : 0.6;
    this.#value(o, b.x, b.w, b.y + top, b.h - top - 0.7);
  }

  /** Title column on the left, value to the right of it. */
  rowCell(b: Box, titleWidth: number, o: CellOptions): void {
    if (o.title) this.titleColumn(o.title, { ...b, w: titleWidth - 1 }, o.block, o.di);
    this.#value(o, b.x + titleWidth, b.w - titleWidth, b.y + 0.7, b.h - 1.4);
  }

  #value(o: CellOptions, x: number, w: number, y: number, h: number): void {
    if (!o.text) return;
    const v = Canvas.vertical(y, h, o.size);
    this.text({
      text: o.text, x: o.align === 'right' ? x + w : o.align === 'center' ? x + w / 2 : x, y: v.y, maxWidth: w, size: v.size,
      minSize: Math.min(o.minSize ?? 6, v.size), align: o.align ?? 'left', fit: o.fit ?? 'shrink', block: o.block,
    });
  }

  /** Lines of text from the top of the box. Very long lines wrap once, all get smaller together when there are many. */
  lines(lines: string[], b: Box, size: number, block: string): void {
    const shown = lines.filter((l) => l.trim() !== '').flatMap((l) => (measureText(l, size, 'bold') * 0.7 > b.w ? halve(l) : [l]));
    if (!shown.length) return;
    const pitch = 1.45; // line distance in cap heights, leaves room for umlauts and Ş
    const first = 1.25; // the dots of Ö and İ stand above the capitals of the first line
    const cap = Math.min(capHeightMm(size), b.h / (first + pitch * (shown.length - 1)));
    shown.forEach((text, i) => this.text({ text, x: b.x, y: b.y + cap * (first + pitch * i), maxWidth: b.w, size: ptForCapHeight(cap), minSize: 5, block }));
  }

  partyLines(p: Party): string[] {
    return [p.name, ...(p.lines ?? [])].map((l) => this.upper(l, p.country));
  }

  /** Capitals by the rules of the country, so that a Turkish i keeps its dot. */
  upper(text: string, country?: string): string {
    return this.options.upperCase === false ? text : text.toLocaleUpperCase(country === 'TR' ? 'tr' : 'en');
  }

  /** Draws the symbol, or a crossed box when it would not be readable. */
  barcode(symbology: Symbology, data: string, box: Box, profileId: BarcodeProfileId, block: string, align: 'left' | 'right' = 'left'): BarcodePrimitive | undefined {
    const profile = { ...barcodeProfiles[profileId], ...this.options.profiles?.[profileId] };
    const { primitive, issue: found } = placeBarcode({ symbology, data, box, profile, align, block, ...(this.options.dpi ? { dpi: this.options.dpi } : {}) });
    if (found) this.issues.push(found);
    if (primitive) this.primitives.push(primitive);
    else {
      const { x, y, w, h } = box;
      const bw = Math.min(w, h * 4);
      const left = align === 'right' ? x + w - bw : x;
      this.primitives.push({ type: 'rect', x: left, y, w: bw, h, fill: false, strokeWidth: lineWidth });
      this.line(left, y, left + bw, y + h);
      this.line(left, y + h, left + bw, y);
    }
    return primitive;
  }

  require(name: string, title: TitleKey, value: unknown): void {
    if (value !== undefined && value !== '' && value !== null) return;
    const parts = { tr: titleParts(title, 'tr')[0]!, en: titleParts(title, 'en')[0]!, de: titleParts(title, 'de')[0]! };
    this.issues.push(issue('field.missing', { name: parts }, name));
  }

  finish(template: TemplateId, widthMm: number, heightMm: number): LabelDoc {
    return { template, widthMm, heightMm, printable: this.printable, primitives: this.primitives, issues: this.issues };
  }
}

/** Splits a line at the blank nearest to its middle. */
function halve(line: string): string[] {
  const middle = line.length / 2;
  const blanks = [...line.matchAll(/ /g)].map((m) => m.index);
  if (!blanks.length) return [line];
  const at = blanks.reduce((best, i) => (Math.abs(i - middle) < Math.abs(best - middle) ? i : best));
  return [line.slice(0, at), line.slice(at + 1)];
}

export const box = (x1: number, y1: number, x2: number, y2: number): Box => ({ x: x1, y: y1, w: x2 - x1, h: y2 - y1 });

/** Splits a box into rows or columns of equal or given relative size. */
export function split(b: Box, direction: 'rows' | 'columns', ...parts: number[]): Box[] {
  const sum = parts.reduce((a, c) => a + c, 0);
  let at = 0;
  return parts.map((p) => {
    const from = at / sum;
    at += p;
    return direction === 'rows'
      ? { x: b.x, y: b.y + b.h * from, w: b.w, h: (b.h * p) / sum }
      : { x: b.x + b.w * from, y: b.y, w: (b.w * p) / sum, h: b.h };
  });
}

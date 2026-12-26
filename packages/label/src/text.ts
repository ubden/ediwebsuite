// Text widths without a DOM: SVG, PDF and the layout all use the same table, so a text shrinks the same way everywhere.
import { capHeight, fontWidths, unitsPerEm } from './font-widths.ts';
import type { FontWeight, TextPrimitive } from './types.ts';

export const mmPerPt = 25.4 / 72;
/** Height of a capital letter divided by the font size. */
export const capRatio = capHeight / unitsPerEm;

/** The standards state text heights in mm. This gives the font size whose capitals are that high. */
export const ptForCapHeight = (mm: number): number => mm / capRatio / mmPerPt;
export const capHeightMm = (pt: number): number => pt * mmPerPt * capRatio;

const lookup = (weight: FontWeight) => {
  const map = new Map<number, number>();
  for (const [first, widths] of fontWidths[weight].ranges) widths.forEach((w, i) => map.set(first + i, w));
  return map;
};
const tables = { regular: lookup('regular'), bold: lookup('bold') };

/** Width in mm. Kerning and ligatures are switched off in every renderer, so a plain sum is exact. */
export function measureText(text: string, sizePt: number, weight: FontWeight): number {
  let units = 0;
  for (const ch of text) units += tables[weight].get(ch.codePointAt(0)!) ?? fontWidths[weight].missing;
  return (units / unitsPerEm) * sizePt * mmPerPt;
}

/** Characters the embedded font has no glyph for. */
export function missingGlyphs(text: string): string[] {
  return [...new Set(text)].filter((ch) => !tables.bold.has(ch.codePointAt(0)!));
}

export interface TextLayout {
  text: string;
  sizePt: number;
  widthMm: number;
  /** Left edge in mm after alignment. */
  left: number;
  /** The end was cut off. */
  cut: boolean;
  /** Smaller than `minSize`, only possible with the policy `shrink`. */
  tooSmall: boolean;
}

export function layoutText(p: Pick<TextPrimitive, 'text' | 'size' | 'minSize' | 'weight' | 'align' | 'maxWidth' | 'fit' | 'x'>): TextLayout {
  const natural = measureText(p.text, p.size, p.weight);
  let text = p.text;
  let sizePt = p.size;
  let cut = false;
  if (natural > p.maxWidth) {
    // Rounded down to 0.05 pt so that the result does not depend on the last digits of a division.
    sizePt = Math.floor((p.size * p.maxWidth / natural) * 20) / 20;
    if (p.fit === 'ellipsis' && sizePt < p.minSize) {
      sizePt = Math.min(p.size, p.minSize);
      const chars = [...p.text];
      while (chars.length && measureText(`${chars.join('')}…`, sizePt, p.weight) > p.maxWidth) chars.pop();
      text = `${chars.join('').trimEnd()}…`;
      cut = true;
    }
  }
  const widthMm = measureText(text, sizePt, p.weight);
  const left = p.align === 'left' ? p.x : p.align === 'right' ? p.x - widthMm : p.x - widthMm / 2;
  return { text, sizePt, widthMm, left, cut, tooSmall: sizePt < p.minSize && p.size >= p.minSize };
}

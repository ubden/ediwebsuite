// SVG text in mm. Works in the browser and in Node, no DOM needed.
import { barcodeRects } from './barcode.ts';
import { layoutText, mmPerPt } from './text.ts';
import type { LabelDoc } from './types.ts';

export interface SvgOptions {
  /** URL or data URI of the two font files. Without it the page has to provide the family itself. */
  fonts?: { regular: string; bold: string };
  /** Draws a thin grey outline of the label, useful on screen. */
  outline?: boolean;
}

/** Name used in the SVG. A page that inlines labels can declare it once with @font-face. */
export const labelFontFamily = 'Roboto Condensed';

const n = (v: number) => String(Number(v.toFixed(4)));
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function renderSvg(doc: LabelDoc, options: SvgOptions = {}): string {
  const out: string[] = [];
  const { widthMm: w, heightMm: h } = doc;
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${n(w)}mm" height="${n(h)}mm" viewBox="0 0 ${n(w)} ${n(h)}">`);
  if (options.fonts) {
    const face = (url: string, weight: number) => `@font-face{font-family:"${labelFontFamily}";font-weight:${weight};src:url("${esc(url)}")}`;
    out.push(`<style>${face(options.fonts.regular, 400)}${face(options.fonts.bold, 700)}</style>`);
  }
  out.push(`<rect width="${n(w)}" height="${n(h)}" fill="#fff"/>`);
  if (options.outline) out.push(`<rect x="0.05" y="0.05" width="${n(w - 0.1)}" height="${n(h - 0.1)}" fill="none" stroke="#999" stroke-width="0.1"/>`);
  // Kerning and ligatures off: widths then match the table in font-widths.ts. textLength holds the width even if another font steps in.
  out.push(`<g font-family="'${labelFontFamily}','Arial Narrow',Arial,sans-serif" font-kerning="none" style="font-variant-ligatures:none;white-space:pre">`);
  for (const p of doc.primitives) {
    if (p.type === 'text') {
      const t = layoutText(p);
      out.push(`<text x="${n(t.left)}" y="${n(p.y)}" font-size="${n(t.sizePt * mmPerPt)}"${p.weight === 'bold' ? ' font-weight="700"' : ''} textLength="${n(t.widthMm)}" lengthAdjust="spacingAndGlyphs" xml:space="preserve">${esc(t.text)}</text>`);
    } else if (p.type === 'line') {
      out.push(`<path d="M${n(p.x1)} ${n(p.y1)}L${n(p.x2)} ${n(p.y2)}" stroke="#000" stroke-width="${n(p.width)}"/>`);
    } else if (p.type === 'rect') {
      out.push(`<rect x="${n(p.x)}" y="${n(p.y)}" width="${n(p.w)}" height="${n(p.h)}" ${p.fill ? 'fill="#000"' : `fill="none" stroke="#000" stroke-width="${n(p.strokeWidth)}"`}/>`);
    } else {
      // One path per symbol, so that no viewer shows seams between the modules.
      const d = barcodeRects(p).map((r) => `M${n(r.x)} ${n(r.y)}h${n(r.w)}v${n(r.h)}h${n(-r.w)}z`).join('');
      out.push(`<path d="${d}" shape-rendering="crispEdges"/>`);
    }
  }
  out.push('</g></svg>');
  return out.join('');
}

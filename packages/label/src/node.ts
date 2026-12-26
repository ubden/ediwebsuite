// PDF output with pdfkit, single labels or several per sheet. Needs Node because of the font files.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { barcodeRects } from './barcode.ts';
import { ascender, unitsPerEm } from './font-widths.ts';
import { placeOnSheets, sheetLayouts, type SheetLayout, type SheetLayoutId } from './sheets.ts';
import { layoutText, mmPerPt } from './text.ts';
import type { FontWeight, LabelDoc } from './types.ts';

/** Absolute paths of the embedded fonts (Roboto Condensed, SIL Open Font License, see fonts/OFL.txt). */
export const fontFiles: Record<FontWeight, string> = {
  regular: fileURLToPath(new URL('../fonts/RobotoCondensed-Regular.ttf', import.meta.url)),
  bold: fileURLToPath(new URL('../fonts/RobotoCondensed-Bold.ttf', import.meta.url)),
};

export interface PdfOptions {
  /** Sheet with several positions. Without it every label gets a page of its own size. */
  sheet?: SheetLayoutId | SheetLayout;
  /** Positions of the first sheet that are used up already. */
  skip?: number;
  title?: string;
  /** Fixed time stamp, makes the file reproducible. */
  createdAt?: Date;
  /** Only for tests and debugging. */
  compress?: boolean;
}

type Pdf = InstanceType<typeof PDFDocument>;
const pt = (mm: number) => mm / mmPerPt;

/** Kerning and ligatures stay off, so that widths equal the table used for the layout. */
const plainLayout = { kern: false, liga: false, clig: false, calt: false, dlig: false } as unknown as [];

function draw(pdf: Pdf, doc: LabelDoc, dx: number, dy: number): void {
  for (const p of doc.primitives) {
    if (p.type === 'text') {
      const t = layoutText(p);
      pdf.font(p.weight).fontSize(t.sizePt).text(t.text, pt(dx + t.left), pt(dy + p.y) - (ascender / unitsPerEm) * t.sizePt, { lineBreak: false, features: plainLayout });
    } else if (p.type === 'line') {
      pdf.moveTo(pt(dx + p.x1), pt(dy + p.y1)).lineTo(pt(dx + p.x2), pt(dy + p.y2)).lineWidth(pt(p.width)).stroke();
    } else if (p.type === 'rect') {
      pdf.rect(pt(dx + p.x), pt(dy + p.y), pt(p.w), pt(p.h));
      if (p.fill) pdf.fill();
      else pdf.lineWidth(pt(p.strokeWidth)).stroke();
    } else {
      for (const r of barcodeRects(p)) pdf.rect(pt(dx + r.x), pt(dy + r.y), pt(r.w), pt(r.h));
      pdf.fill(); // one fill for the whole symbol, no seams between modules
    }
  }
}

export function renderPdf(docs: LabelDoc[], options: PdfOptions = {}): Promise<Buffer<ArrayBuffer>> {
  const layout = typeof options.sheet === 'string' ? sheetLayouts[options.sheet] : options.sheet;
  const placed = layout ? placeOnSheets(docs, layout, options.skip) : docs.map((doc, page) => ({ doc, page, x: 0, y: 0 }));
  const pdf = new PDFDocument({
    autoFirstPage: false, margin: 0, compress: options.compress ?? true, font: fontFiles.regular,
    info: { Title: options.title ?? 'Label', ...(options.createdAt ? { CreationDate: options.createdAt } : {}) },
  });
  // Tells viewers not to scale. Module widths depend on it.
  (pdf as unknown as { _root: { data: Record<string, unknown> } })._root.data.ViewerPreferences = pdf.ref({ PrintScaling: 'None' });
  for (const [name, file] of Object.entries(fontFiles)) pdf.registerFont(name, file);

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    pdf.on('data', (c: Buffer) => chunks.push(c));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
    let page = -1;
    for (const p of placed) {
      if (p.page !== page) {
        const [w, h] = layout ? layout.page : [p.doc.widthMm, p.doc.heightMm];
        pdf.addPage({ size: [pt(w), pt(h)], margin: 0 });
        page = p.page;
      }
      draw(pdf, p.doc, p.x, p.y);
    }
    if (page === -1) pdf.addPage({ size: 'A4', margin: 0 });
    pdf.end();
  });
}

/**
 * ZPL that stores both fonts in the flash memory of a printer, needed once per printer. Afterwards pass `zplFonts` as
 * `fonts` to `renderZpl()`. Unverified: written after the Zebra manual (~DY), not tried on a real printer.
 */
export function zplFontDownload(): string {
  return (Object.keys(zplFonts) as FontWeight[]).map((weight) => {
    const bytes = readFileSync(fontFiles[weight]);
    return `~DY${zplFonts[weight].replace('.TTF', '')},A,T,${bytes.length},,${bytes.toString('hex').toUpperCase()}\n`;
  }).join('');
}

export const zplFonts: Record<FontWeight, string> = { regular: 'E:WEBEDIR.TTF', bold: 'E:WEBEDIB.TTF' };

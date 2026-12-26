// Several labels on one page. Labels are never scaled, that would change the module widths.
import type { LabelDoc, LocalText, TemplateId } from './types.ts';

export interface SheetLayout {
  name: LocalText;
  /** Page size in mm. */
  page: [number, number];
  columns: number;
  rows: number;
  /** Size of one position in mm. */
  slot: [number, number];
  /** Top left corner of the first position. */
  origin: [number, number];
  /** Distance from one position to the next. */
  pitch: [number, number];
}

const a4 = (tr: string, en: string, de: string): LocalText => ({ tr: `A4, ${tr}`, en: `A4, ${en}`, de: `A4, ${de}` });

/** Positions divide the page evenly, as on common perforated paper. */
export const sheetLayouts = {
  'a4-2xa5': { name: a4('2 adet A5', '2 x A5', '2 x A5'), page: [210, 297], columns: 1, rows: 2, slot: [210, 148], origin: [0, 0], pitch: [210, 148.5] },
  'a4-4x210x74': { name: a4('4 adet 210x74', '4 x 210x74', '4 x 210x74'), page: [210, 297], columns: 1, rows: 4, slot: [210, 74], origin: [0, 0], pitch: [210, 74.25] },
  'a4-7x210x42': { name: a4('7 adet 210x42', '7 x 210x42', '7 x 210x42'), page: [210, 297], columns: 1, rows: 7, slot: [210, 42], origin: [0, 0], pitch: [210, 42.4] },
  'a4-4xa6': { name: a4('4 adet A6, yatay', '4 x A6, landscape', '4 x A6, quer'), page: [297, 210], columns: 2, rows: 2, slot: [148, 105], origin: [0, 0], pitch: [148.5, 105] },
} satisfies Record<string, SheetLayout>;

export type SheetLayoutId = keyof typeof sheetLayouts;

export const defaultSheet: Record<TemplateId, SheetLayoutId> = {
  'gtl-a5': 'a4-2xa5', 'gtl-a6': 'a4-4xa6', 'gtl-slc1': 'a4-4x210x74', 'gtl-slc2': 'a4-7x210x42',
  'vda4902-a5': 'a4-2xa5', 'otl-a5': 'a4-2xa5', 'otl3-klt': 'a4-4x210x74',
};

export interface PlacedLabel { doc: LabelDoc; page: number; x: number; y: number }

/** Distributes labels over pages. `skip` leaves positions free that are already used on the first sheet. */
export function placeOnSheets(docs: LabelDoc[], layout: SheetLayout, skip = 0): PlacedLabel[] {
  const perPage = layout.columns * layout.rows;
  return docs.map((doc, i) => {
    if (doc.widthMm > layout.slot[0] + 0.01 || doc.heightMm > layout.slot[1] + 0.01) {
      throw new RangeError(`label ${doc.widthMm}x${doc.heightMm} mm does not fit the position ${layout.slot.join('x')} mm`);
    }
    const n = i + (skip % perPage);
    const at = n % perPage;
    return {
      doc, page: Math.floor(n / perPage),
      x: layout.origin[0] + (at % layout.columns) * layout.pitch[0],
      y: layout.origin[1] + Math.floor(at / layout.columns) * layout.pitch[1],
    };
  });
}

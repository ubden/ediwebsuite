// VDA 4902 version 4 and Odette OTL 1.4 share one A5 grid. OTL3 is the 210x74 label for small boxes.
// Coordinates in mm from docs/research/labels.md, sections 1.1 and 1.2.
import { buildPlate, dateParts, gtlWeight, plainNumber } from '../gtl2d.ts';
import { ptForCapHeight } from '../text.ts';
import type { Box, LabelData, LabelDoc, PackKind } from '../types.ts';
import { box, Canvas, type BuildOptions } from './canvas.ts';
import type { TitleKey } from './titles.ts';

const serialIdentifier: Record<PackKind, 'S' | 'M' | 'G'> = { single: 'S', master: 'M', mixed: 'G' };

/** Field number, x, y, w, h. */
const a5Fields = {
  receiver: box(0, 0, 100, 20), dock: box(100, 0, 210, 20),
  advice: box(0, 20, 100, 46), supplier: box(100, 20, 210, 33),
  net: box(100, 33, 136, 46), gross: box(136, 33, 172, 46), boxes: box(172, 33, 210, 46),
  part: box(0, 46, 210, 76),
  quantity: box(0, 76, 100, 104), description: box(100, 76, 210, 86.5),
  logistic: box(100, 86.5, 210, 114.5), supplierNo: box(0, 104, 100, 125),
  date: box(100, 114.5, 140, 125), change: box(140, 114.5, 210, 125),
  serial: box(0, 125, 100, 148), batch: box(100, 125, 210, 148),
} satisfies Record<string, Box>;

const a5Lines: [number, number, number, number][] = [
  [0, 20, 210, 20], [100, 33, 210, 33], [0, 46, 210, 46], [0, 76, 210, 76], [100, 86.5, 210, 86.5],
  [0, 104, 100, 104], [100, 114.5, 210, 114.5], [0, 125, 210, 125],
  [100, 0, 100, 46], [100, 76, 100, 148], [136, 33, 136, 46], [172, 33, 172, 46], [140, 114.5, 140, 125],
];

/**
 * Pieces are not printed, other units appear behind the quantity. The unit is never encoded.
 * The barcode carries plain digits, so a quantity with decimals keeps its point.
 */
const unitText = (unit?: string) => (!unit || ['PCE', 'C62', 'H87'].includes(unit.toUpperCase()) ? '' : ` ${unit.slice(0, 3)}`);

/** P production, D despatch and U use by. The meaning of U is our reading, the research only lists the letters. */
function dateText(d: LabelData, dots: boolean): string | undefined {
  const [letter, iso] = d.despatchDate ? ['D', d.despatchDate] : d.productionDate ? ['P', d.productionDate] : ['U', d.expiryDate];
  const p = iso ? dateParts(iso) : undefined;
  return p && letter + [p.y.slice(2), p.m, p.d].join(dots ? '.' : '');
}

const kindOf = (d: LabelData): PackKind => d.serialKind ?? d.plate?.kind ?? 'single';
const weight = (kg?: number) => (kg === undefined ? undefined : gtlWeight(kg));
const dockText = (d: LabelData) => [d.plant, d.unloadingPoint, d.internalDestination, d.pointOfUse].filter(Boolean).join(' / ');
const pt = ptForCapHeight;

function buildA5(standard: 'vda' | 'odette', d: LabelData, options: BuildOptions): LabelDoc {
  // The grid of the standard runs to the paper edge. Keeping 4 mm free (3 mm at the bottom) suits office printers.
  const c = new Canvas(box(4, 4, 206, 145), options);
  const vda = standard === 'vda';
  const kind = kindOf(d);
  const mixed = kind === 'mixed';
  const f = a5Fields;
  /** Width of the title column. */
  const col = 25;

  c.require('shipTo', 'receiver', d.shipTo.name);
  c.require('unloadingPoint', 'dock', dockText(d));
  if (!mixed) {
    c.require('customerPartNo', 'customerPart', d.customerPartNo);
    c.require('quantity', 'fillQuantity', d.quantity);
  }
  c.require('description', 'description', d.description);
  c.require('supplierNo', 'supplierNo', d.supplierNo);
  c.require('serial', 'serial', d.serial);
  for (const [x1, y1, x2, y2] of a5Lines) c.line(Math.max(x1, 4), Math.max(y1, 4), Math.min(x2, 206), Math.min(y2, 145));

  /** Title column, value beside it, 13 mm bars below. `free` keeps room for something else at the right end. */
  const coded = (block: string, b: Box, title: TitleKey, di: string, value: string | undefined, text: string | undefined, cap: number, free = 0) => {
    const area = c.inner(b);
    const bars = 13;
    const top = Math.max(cap + 1.4, area.h - bars - 2.2);
    c.rowCell({ ...area, w: area.w - free, h: Math.min(top, cap + 2) }, col, { title, di, text, size: pt(cap), minSize: 8, block });
    if (value) c.barcode('code39', di + value, { x: b.x, y: area.y + area.h - bars - (b.y + b.h > 145 ? 0 : 1), w: b.w, h: bars }, 'code39', block);
  };
  const plain = (block: string, b: Box, title: TitleKey, text: string | undefined, cap: number) =>
    c.cell(c.inner(b), { title, text, size: pt(cap), minSize: 6, block });

  const address = (block: string, b: Box, title: TitleKey, lines: string[]) => {
    const area = c.inner(b);
    c.titleColumn(title, { ...area, w: col - 1 }, block);
    c.lines(lines, { x: area.x + col, y: area.y + 0.9, w: area.w - col, h: area.h - 2 }, pt(5), block);
  };

  address('1', f.receiver, 'receiver', c.partyLines(d.shipTo));
  const dock = c.inner(f.dock);
  c.cell(dock, { title: 'dock', text: dockText(d), size: pt(11), minSize: 10, block: '2' });
  coded('3', f.advice, 'deliveryNote', 'N', d.deliveryNoteNo, d.deliveryNoteNo, 7);
  address('4', f.supplier, 'supplierAddress', c.partyLines(d.shipFrom));
  plain('5', f.net, 'netWeight', weight(d.netWeightKg), 7);
  plain('6', f.gross, 'grossWeight', weight(d.grossWeightKg), 7);
  plain('7', f.boxes, 'boxes', d.boxCount === undefined ? undefined : String(d.boxCount), 7);
  if (mixed) c.rowCell({ ...c.inner(f.part), h: 15 }, col, { title: 'customerPart', text: 'MIXED LOAD', size: pt(13), block: '8' });
  else coded('8', f.part, 'customerPart', 'P', d.customerPartNo, d.customerPartNo, 13);
  const quantity = mixed || d.quantity === undefined ? undefined : plainNumber(d.quantity);
  coded('9', f.quantity, 'fillQuantity', 'Q', quantity, quantity && quantity + unitText(d.unit), 11.5);
  c.rowCell(c.inner(f.description), col, { title: 'description', text: d.description, size: pt(5), minSize: 8, fit: 'ellipsis', block: '10' });
  // VDA uses field 11 for the part number of the supplier, Odette for a logistic reference.
  const ref = vda ? d.supplierPartNo ?? d.logisticReference : d.logisticReference ?? d.supplierPartNo;
  coded('11', f.logistic, vda ? 'supplierPart' : 'logisticRef', '30S', ref, ref, 7, vda && d.packageType ? 28 : 0);
  // Sub-field 11.2 of VDA 4902.
  if (vda && d.packageType) c.cell({ x: 180, y: f.logistic.y, w: 25, h: 9 }, { title: 'packageType', text: d.packageType, size: pt(4), block: '11.2' });
  coded('12', f.supplierNo, 'supplierNo', 'V', d.supplierNo, d.supplierNo, 5);
  plain('13', f.date, 'date', dateText(d, vda), 5.5);
  plain('14', f.change, 'revision', d.engineeringChange, 5.5);
  coded('15', f.serial, 'serial', serialIdentifier[kind], d.serial, d.serial, 5);
  // The version line shares the text row of field 16, the edge below is not printable everywhere.
  const version = vda ? 'Warenanhänger VDA 4902, Version 4' : 'Odette Ver.1 Rev.4';
  coded('16', f.batch, 'batch', 'H', undefined, d.batch, 5, 32);
  if (d.batch) c.barcode('code39', `H${d.batch}`, { x: f.batch.x, y: 132, w: f.batch.w, h: 13 }, 'code39', '16');
  c.text({ text: version, x: 205, y: 127.1, maxWidth: 30, size: 6, minSize: 5, weight: 'regular', align: 'right', role: 'title', block: 'version' });
  return c.finish(vda ? 'vda4902-a5' : 'otl-a5', 210, 148);
}

function buildOtl3(d: LabelData, options: BuildOptions): LabelDoc {
  const c = new Canvas(box(4, 1, 206, 72), options);
  const kind = kindOf(d);
  const mixed = kind === 'mixed';

  c.require('shipTo', 'shipTo', d.shipTo.name);
  c.require('shipFrom', 'shipFrom', d.shipFrom.name);
  if (!mixed) {
    c.require('customerPartNo', 'customerPart', d.customerPartNo);
    c.require('quantity', 'quantity', d.quantity);
  }
  if (!d.plate) c.require('serial', 'serial', d.serial);

  const lines: [number, number, number, number][] = [
    [4, 7, 206, 7], [4, 20, 206, 20], [4, 43, 206, 43], [105, 51, 206, 51], [105, 58.5, 206, 58.5], [105, 66, 206, 66],
    [70, 1, 70, 7], [130, 1, 130, 7], [105, 7, 105, 20], [125, 20, 125, 43], [158, 20, 158, 43], [125, 28, 158, 28], [125, 35.5, 158, 35.5],
    [105, 43, 105, 72], [125, 43, 125, 51], [145, 58.5, 145, 66],
  ];
  for (const l of lines) c.line(...l);

  const row = (block: string, b: Box, col: number, title: TitleKey, text: string | undefined, cap: number, di?: string) =>
    c.rowCell(c.inner(b), col, { title, ...(di ? { di } : {}), text, size: pt(cap), minSize: 6, block });
  const top = (block: string, b: Box, title: TitleKey, text: string | undefined, cap: number) =>
    c.cell(c.inner(b), { title, text, size: pt(cap), minSize: 6, block });
  const bars = (block: string, data: string, b: Box) => c.barcode('code128', data, b, 'code128Otl3', block);

  const place = (p: LabelData['shipTo']) => c.partyLines(p).filter((_l, i, all) => i === 0 || i === all.length - 1).join(', ');
  const name = (block: string, b: Box, title: TitleKey, text: string) =>
    c.rowCell(c.inner(b), 17, { title, text, size: pt(3), minSize: 6, fit: 'ellipsis', block });
  name('A1', box(0, 0, 70, 7), 'shipTo', place(d.shipTo));
  row('A2', box(70, 0, 130, 7), 18, 'dockShort', d.unloadingPoint, 4);
  name('A3', box(130, 0, 210, 7), 'shipFrom', place(d.shipFrom));

  row('B1', { ...box(0, 7, 105, 20), h: 6.2 }, 24, 'deliveryNote', d.deliveryNoteNo, 4, '11K');
  if (d.deliveryNoteNo) bars('B1', `11K${d.deliveryNoteNo}`, { x: 0, y: 13.4, w: 105, h: 6 });
  row('B2', box(105, 7, 210, 20), 24, 'destination', [d.internalDestination, d.pointOfUse].filter(Boolean).join(' / '), 7);

  if (mixed) row('C1', { ...box(0, 20, 125, 43), h: 10 }, 24, 'customerPart', 'MIXED LOAD', 7);
  else {
    row('C1', { ...box(0, 20, 125, 43), h: 10 }, 24, 'customerPart', d.customerPartNo, 7, 'P');
    if (d.customerPartNo) bars('C1', `P${d.customerPartNo}`, { x: 0, y: 30.2, w: 125, h: 12 });
  }
  row('C2', box(125, 20, 158, 28), 15, 'netWeight', weight(d.netWeightKg), 4);
  row('C3', box(125, 28, 158, 35.5), 15, 'grossWeight', weight(d.grossWeightKg), 4);
  row('C4', box(125, 35.5, 158, 43), 9, 'date', dateText(d, false), 4);
  const quantity = mixed || d.quantity === undefined ? undefined : plainNumber(d.quantity);
  row('C5', { ...box(158, 20, 210, 43), h: 10 }, 15, 'quantity', quantity && quantity + unitText(d.unit), 7, 'Q');
  if (quantity) bars('C5', `Q${quantity}`, { x: 158, y: 30.2, w: 52, h: 12 });

  const plate = d.plate && buildPlate(d.plate);
  if (plate) c.issues.push(...plate.issues);
  const serialDi = plate ? plate.di : serialIdentifier[kind];
  row('D1', { ...box(0, 43, 105, 72), h: 12 }, 24, 'serial', plate ? plate.text : d.serial, 6, serialDi);
  const code = plate ? plate.valid && plate.data : d.serial && serialDi + d.serial;
  if (code) bars('D1', code, { x: 0, y: 56.5, w: 105, h: 12 });
  row('D2', box(105, 43, 125, 51), 12, 'boxes', d.boxCount === undefined ? undefined : String(d.boxCount), 4);
  c.rowCell(c.inner(box(125, 43, 210, 51)), 18, { title: 'description', text: d.description, size: pt(4), fit: 'ellipsis', block: 'D3' });
  row('D4', box(105, 51, 210, 58.5), 20, 'logisticRef', d.logisticReference, 4);
  top('D5', box(105, 58.5, 145, 66), 'batch', d.batch, 4);
  top('D6', box(145, 58.5, 210, 66), 'revision', d.engineeringChange, 4);
  row('D7', box(105, 66, 210, 72), 20, 'supplierNo', d.supplierNo, 3.5);
  return c.finish('otl3-klt', 210, 74);
}

export const otlBuilders = {
  'vda4902-a5': (d: LabelData, o: BuildOptions) => buildA5('vda', d, o),
  'otl-a5': (d: LabelData, o: BuildOptions) => buildA5('odette', d, o),
  'otl3-klt': buildOtl3,
};

// Global Transport Label (VDA 4994 = Odette LL08). Grids in mm from docs/research/labels.md, section 2.1.
import type { BarcodeProfileId } from '../barcode.ts';
import { buildGtlPayload, buildPlate, dateParts, gtlWeight, plainNumber } from '../gtl2d.ts';
import { capHeightMm, measureText } from '../text.ts';
import type { Box, LabelData, LabelDoc, TemplateId } from '../types.ts';
import { box, Canvas, split, type BuildOptions } from './canvas.ts';

type BlockId = 'A1' | 'A2' | 'A3' | 'B1' | 'B2' | 'B3' | 'C' | 'D1' | 'D2' | 'E1' | 'E2';

interface GtlSpec {
  size: [number, number];
  printable: Box;
  blocks: Record<BlockId, Box>;
  /** Separators x1, y1, x2, y2. The one between A2 and A3 is never printed. */
  lines: [number, number, number, number][];
  /** Font sizes in pt, from section 2.2. `small` and `value` are ours. */
  fonts: { shipFrom: number; shipTo: number; plant: number; type: number; part: number; quantity: number; plate: number; small: number; value: number };
  /** Bar height in mm, and whether the readable line shares its row with the title to save height. */
  bars: number;
  compactPlate: boolean;
  profile: BarcodeProfileId;
}

const a5: GtlSpec = {
  size: [210, 148],
  printable: box(5, 5, 205, 143),
  blocks: {
    A1: box(5, 5, 53, 39.5), A2: box(53, 5, 136.5, 39.5), A3: box(136.5, 5, 205, 39.5),
    B1: box(5, 39.5, 53, 56.75), B2: box(53, 39.5, 140.5, 56.75), B3: box(140.5, 39.5, 205, 56.75),
    C: box(5, 56.75, 205, 74),
    D1: box(5, 74, 144, 108.5), D2: box(144, 74, 205, 108.5),
    E1: box(5, 108.5, 136.5, 143), E2: box(136.5, 108.5, 205, 143),
  },
  lines: [
    [5, 39.5, 205, 39.5], [5, 56.75, 205, 56.75], [5, 74, 205, 74], [5, 108.5, 205, 108.5],
    [53, 5, 53, 56.75], [140.5, 39.5, 140.5, 56.75], [144, 74, 144, 108.5], [136.5, 108.5, 136.5, 143],
  ],
  fonts: { shipFrom: 9, shipTo: 12, plant: 30, type: 48, part: 36, quantity: 30, plate: 24, small: 9, value: 14 },
  bars: 20, compactPlate: false, profile: 'plateWide',
};

const a6: GtlSpec = {
  size: [148, 105],
  // The research gives no margin for A6. 3 mm is our choice, most printers manage that.
  printable: box(3, 3, 145, 102),
  blocks: {
    A1: box(0, 0, 38.1, 25.4), A2: box(38.1, 0, 96.5, 25.4), A3: box(96.5, 0, 148, 25.4),
    B1: box(0, 25.4, 38.1, 38.1), B2: box(38.1, 25.4, 102, 38.1), B3: box(102, 25.4, 148, 38.1),
    C: box(0, 38.1, 148, 50.8),
    D1: box(0, 50.8, 104, 76.2), D2: box(104, 50.8, 148, 76.2),
    E1: box(0, 76.2, 96, 105), E2: box(96, 76.2, 148, 105),
  },
  lines: [
    [3, 25.4, 145, 25.4], [3, 38.1, 145, 38.1], [3, 50.8, 145, 50.8], [3, 76.2, 145, 76.2],
    [38.1, 3, 38.1, 38.1], [102, 25.4, 102, 38.1], [104, 50.8, 104, 76.2], [96, 76.2, 96, 102],
  ],
  fonts: { shipFrom: 8, shipTo: 12, plant: 18, type: 48, part: 28, quantity: 24, plate: 20, small: 7, value: 11 },
  bars: 15, compactPlate: false, profile: 'plateNarrow',
};

const slc1: GtlSpec = {
  size: [210, 74],
  printable: box(5, 2, 205, 69),
  blocks: {
    A1: box(5, 2, 43, 23.5), A2: box(43, 2, 101.5, 23.5), A3: box(101.5, 2, 153, 23.5), D2: box(153, 2, 205, 23.5),
    B1: box(5, 23.5, 43, 36), B2: box(43, 23.5, 111, 36), B3: box(111, 23.5, 153, 36),
    C: box(5, 36, 153, 48), E2: box(153, 23.5, 205, 48),
    D1: box(5, 48, 107, 69), E1: box(107, 48, 205, 69),
  },
  lines: [
    [5, 23.5, 205, 23.5], [5, 36, 153, 36], [5, 48, 205, 48],
    [43, 2, 43, 36], [111, 23.5, 111, 36], [153, 2, 153, 48], [107, 48, 107, 69],
  ],
  fonts: { shipFrom: 8, shipTo: 12, plant: 18, type: 48, part: 24, quantity: 24, plate: 12, small: 7, value: 11 },
  bars: 15, compactPlate: true, profile: 'plateNarrow',
};

const slc2: GtlSpec = {
  size: [210, 42],
  // Row heights 6, 6, 15 and 9 mm above a margin of 5 mm leave 1 mm at the top.
  printable: box(5, 1, 205, 37),
  blocks: {
    A1: box(5, 1, 39, 7), A2: box(39, 1, 73, 7), A3: box(107, 1, 129, 22),
    // B1 and B2 are split over two rows here, see buildSlc2.
    B1: box(73, 1, 107, 7), B2: box(39, 7, 107, 13), B3: box(87, 28, 107, 37),
    C: box(5, 28, 87, 37),
    D1: box(5, 13, 107, 28), D2: box(129, 1, 205, 22),
    E1: box(107, 22, 156, 37), E2: box(156, 22, 205, 37),
  },
  // Lines next to the 2D code are left out.
  lines: [
    [5, 7, 107, 7], [5, 13, 107, 13], [5, 28, 107, 28], [131, 22, 205, 22],
    [39, 1, 39, 13], [73, 1, 73, 13], [87, 28, 87, 37], [107, 28, 107, 37], [156, 22, 156, 37],
  ],
  fonts: { shipFrom: 9, shipTo: 9, plant: 12, type: 0, part: 18, quantity: 18, plate: 8, small: 7, value: 10 },
  bars: 11, compactPlate: true, profile: 'plateNarrow',
};

const typeText = { single: 'S', master: 'M', mixed: 'MIX' } as const;

/** Printed date with its letter: E expiry, S despatch, P production, the first known one counts. */
function dateText(d: LabelData): string | undefined {
  const [letter, iso] = d.expiryDate ? ['E', d.expiryDate] : d.despatchDate ? ['S', d.despatchDate] : ['P', d.productionDate];
  const p = iso ? dateParts(iso) : undefined;
  return p && `${letter} ${p.y}-${p.m}-${p.d}`;
}

const etaText = (iso?: string): string | undefined => {
  const p = iso ? dateParts(iso) : undefined;
  return p && `${p.y}-${p.m}-${p.d}${p.hh ? ` ${p.hh}:${p.mm}` : ''}`;
};

const weight = (kg?: number) => (kg === undefined ? undefined : `${gtlWeight(kg)} KG`);
const join = (parts: (string | undefined)[], by: string) => parts.filter((p) => p !== undefined && p !== '').join(by);

function build(id: TemplateId, spec: GtlSpec, d: LabelData, options: BuildOptions): LabelDoc {
  const c = new Canvas(spec.printable, options);
  const { fonts: f, blocks } = spec;
  const at = (id: BlockId) => c.inner(blocks[id]);
  const kind = d.plate?.kind ?? 'single';
  const mixed = kind === 'mixed';
  const small = id === 'gtl-slc2';

  c.require('shipFrom', 'shipFrom', d.shipFrom.name);
  c.require('shipTo', 'shipTo', d.shipTo.name);
  if (!mixed) c.require('customerPartNo', 'customerPart', d.customerPartNo);
  c.require('plate', 'plate', d.plate);
  for (const l of spec.lines) c.line(...l);

  // The empty string keeps the separator, so that the position of a missing part stays visible.
  const plantLine = d.plant || d.unloadingPoint || d.internalDestination
    ? [d.plant ?? '', d.unloadingPoint ?? '', d.internalDestination ?? ''].join('/') : undefined;
  const quantity = mixed || d.quantity === undefined ? undefined : join([plainNumber(d.quantity), d.unit], ' ');

  if (small) buildSlc2(c, at, d, f, plantLine, quantity);
  else {
    /** First text line below a title. */
    const below = 2.7;
    // A1: address, origin in the last line.
    const a1 = at('A1');
    c.title('shipFrom', a1, 'A1');
    const originH = d.originCountry ? 3.6 : 0;
    c.lines(c.partyLines(d.shipFrom), { x: a1.x, y: a1.y + below, w: a1.w, h: a1.h - below - 0.8 - originH }, f.shipFrom, 'A1');
    if (d.originCountry) c.rowCell({ x: a1.x, y: a1.y + a1.h - 3.9, w: a1.w, h: 3.9 }, 13, { text: d.originCountry, size: f.shipFrom, block: 'A1' });
    if (d.originCountry) c.title('origin', { x: a1.x, y: a1.y + a1.h - 3.3, w: 12, h: 3 }, 'A1');

    // A2: address, large line with plant, unloading point and internal destination at the bottom.
    const a2 = at('A2');
    c.title('shipTo', a2, 'A2');
    // The slash reaches below the baseline, so the large line stays 1.4 mm above the separator.
    const plantH = plantLine ? capHeightMm(f.plant) + 1.4 : 0;
    c.lines(c.partyLines(d.shipTo), { x: a2.x, y: a2.y + below, w: a2.w, h: a2.h - below - 0.8 - plantH }, f.shipTo, 'A2');
    if (plantLine) c.text({ text: plantLine, x: a2.x, y: a2.y + a2.h - 1.4, maxWidth: a2.w, size: f.plant, fit: 'shrink', block: 'A2' });

    // B1 and B2
    const [b1a, b1b] = split(at('B1'), 'rows', 1, 1);
    c.cell(b1a!, { title: 'deliveryNote', di: '2S', text: d.deliveryNoteNo, size: f.value, block: 'B1' });
    c.cell(b1b!, { title: 'supplierNo', di: 'V', text: d.supplierNo, size: f.value, block: 'B1' });
    const [b2a, b2b] = split(at('B2'), 'rows', 1, 1);
    c.cell(b2a!, { title: 'routing', di: '23L', text: d.routing, size: f.value, block: 'B2' });
    c.cell(b2b!, { title: 'pointOfUse', di: '22L', text: d.pointOfUse, size: f.value, block: 'B2' });

    // B3: arrival and weights on top, quantity below.
    const b3 = at('B3');
    const [top, bottom] = split(b3, 'rows', 5.6, b3.h - 5.6);
    const [eta, net, gross] = split(top!, 'columns', 24, 18, 18).map((b) => ({ ...b, w: b.w - 1 }));
    c.cell(eta!, { title: 'eta', text: etaText(d.eta), size: f.small, minSize: 5, block: 'B3' });
    c.cell(net!, { title: 'net', text: weight(d.netWeightKg), size: f.small, minSize: 5, block: 'B3' });
    c.cell(gross!, { title: 'gross', text: weight(d.grossWeightKg), size: f.small, minSize: 5, block: 'B3' });
    c.rowCell(bottom!, 11, { title: 'quantity', text: quantity, size: f.quantity, block: 'B3' });

    c.cell(at('C'), { title: 'customerPart', di: 'P', text: mixed ? undefined : d.customerPartNo, size: f.part, block: 'C' });
  }

  drawPlate(c, spec, d);
  drawType(c, spec, d, typeText[kind]);

  // D2
  const rows = split(at('D2'), 'rows', 1, 1, 1);
  const cols = rows.map((r) => split(r, 'columns', 3, 2).map((b, i) => (i === 0 ? { ...b, w: b.w - 1.5 } : b)));
  c.cell(cols[0]![0]!, { title: 'packageType', di: 'B', text: join([d.packageType, d.supplierPackageType], ' / '), size: f.value, block: 'D2' });
  if (kind !== 'single' && d.innerPackCount !== undefined) {
    c.cell(cols[0]![1]!, { title: 'innerPacks', text: String(d.innerPackCount), size: f.value, block: 'D2' });
  }
  c.cell(cols[1]![0]!, { title: 'date', text: dateText(d), size: f.value, block: 'D2' });
  c.cell(cols[1]![1]!, { title: 'revision', di: '2P', text: d.engineeringChange, size: f.value, block: 'D2' });
  c.cell(rows[2]!, { title: 'batch', di: '1T', text: d.batch, size: f.value, block: 'D2' });

  // E1 and E2: free areas. No barcodes in here, LL08 does not allow them.
  const supplier = [join([d.supplierPartNo, d.description], '   '), ...(d.supplierLines ?? [])];
  area(c, at('E1'), 'supplierArea', supplier, small ? 8 : 10, 'E1');
  area(c, at('E2'), 'customerArea', d.customerLines ?? [], small ? 8 : 10, 'E2');
  return c.finish(id, ...spec.size);
}

function area(c: Canvas, b: Box, title: 'supplierArea' | 'customerArea', lines: string[], size: number, block: string): void {
  if (!lines.some((l) => l.trim())) return;
  c.title(title, b, block);
  c.lines(lines, { x: b.x, y: b.y + 2.7, w: b.w, h: b.h - 3.7 }, size, block);
}

function drawPlate(c: Canvas, spec: GtlSpec, d: LabelData): void {
  const block = spec.blocks.D1;
  const b = c.inner(block);
  const plate = d.plate && buildPlate(d.plate);
  if (plate) c.issues.push(...plate.issues);
  const cap = capHeightMm(spec.fonts.plate);
  // The symbol uses the full width of the block, so that its quiet zones have the most room.
  const bars = (y: number): Box => ({ x: block.x, y, w: block.w, h: spec.bars });
  if (spec.compactPlate) {
    const y = b.y + 0.6;
    if (plate?.valid) c.barcode('code128', plate.data, bars(y), spec.profile, 'D1');
    const base = b.y + b.h - 0.9;
    c.title('plate', { x: b.x, y: base - 2.1, w: 31, h: 2.1 }, 'D1', plate?.di);
    const x = b.x + 33;
    if (plate) c.text({ text: plate.text, x, y: base, maxWidth: b.x + b.w - x, size: spec.fonts.plate, fit: 'shrink', block: 'D1' });
    return;
  }
  c.title('plate', b, 'D1', plate?.di);
  const y = b.y + 2.9;
  const symbol = plate?.valid ? c.barcode('code128', plate.data, bars(y), spec.profile, 'D1') : undefined;
  const room = b.y + b.h - (y + spec.bars);
  const x = symbol?.x ?? b.x;
  if (plate) c.text({ text: plate.text, x, y: y + spec.bars + (room + cap) / 2, maxWidth: b.x + b.w - x, size: spec.fonts.plate, fit: 'shrink', block: 'D1' });
}

/** Label type in large letters and the 2D code at the right end of the block. */
function drawType(c: Canvas, spec: GtlSpec, d: LabelData, type: string): void {
  const block = spec.blocks.A3;
  const b = c.inner(block);
  let left = block.x;
  if (spec.fonts.type) {
    c.title('labelType', { ...b, w: 21 }, 'A3');
    const room = b.w - 24;
    const v = Canvas.vertical(b.y + 3.2, b.h - 4.2, spec.fonts.type);
    c.text({ text: type, x: b.x, y: v.y, maxWidth: room, size: v.size, fit: 'shrink', block: 'A3' });
    left = b.x + Math.min(room, measureText(type, v.size, 'bold')) + 1;
    // The title may be wider than the letter.
    left = Math.max(left, b.x + 22);
  }
  const { payload, issues } = buildGtlPayload(d);
  // The plate has been checked in drawPlate already.
  c.issues.push(...issues.filter((i) => i.field !== 'plate'));
  const right = b.x + b.w;
  // Slightly raised: the quiet zone may use the blank margin above, but not the separator below.
  c.barcode('datamatrix', payload, { x: left, y: b.y - 0.2, w: right - left, h: b.h }, 'dataMatrix', '2D', 'right');
}

/** The tray label has its own arrangement of the A, B and C blocks. */
function buildSlc2(c: Canvas, at: (id: BlockId) => Box, d: LabelData, f: GtlSpec['fonts'], plantLine: string | undefined, quantity: string | undefined): void {
  const a1 = at('A1');
  c.title('shipFrom', a1, 'A1');
  c.cell({ ...a1, y: a1.y + 1.6, h: a1.h - 1.6 }, { text: join([c.upper(d.shipFrom.name, d.shipFrom.country), d.originCountry], ' / '), size: f.shipFrom, minSize: 5, fit: 'ellipsis', block: 'A1' });
  const a2 = at('A2');
  const name = c.upper(d.shipTo.name, d.shipTo.country);
  const value = { ...a2, y: a2.y + 1.6, h: a2.h - 1.6 };
  if (plantLine) {
    // Only two lines of text fit. The place of delivery matters most, so the name moves next to the title.
    c.title('shipTo', { ...a2, w: 10 }, 'A2', undefined, true);
    c.text({ text: name, x: a2.x + 11, y: a2.y + 2.1, maxWidth: a2.w - 11, size: 6, minSize: 4.5, block: 'A2' });
    c.cell(value, { text: plantLine, size: f.plant, minSize: 5, block: 'A2' });
  } else {
    c.title('shipTo', a2, 'A2');
    c.cell(value, { text: name, size: f.shipTo, minSize: 5, fit: 'ellipsis', block: 'A2' });
  }
  c.cell(at('B1'), { title: 'deliveryNote', di: '2S', text: d.deliveryNoteNo, size: f.value, block: 'B1' });
  c.cell(c.inner(box(5, 7, 39, 13)), { title: 'supplierNo', di: 'V', text: d.supplierNo, size: f.value, block: 'B1' });
  c.cell(c.inner(box(39, 7, 73, 13)), { title: 'routing', di: '23L', text: d.routing, size: f.value, block: 'B2' });
  c.cell(c.inner(box(73, 7, 107, 13)), { title: 'pointOfUse', di: '22L', text: d.pointOfUse, size: f.value, block: 'B2' });
  c.cell(at('C'), { title: 'customerPart', di: 'P', text: d.plate?.kind === 'mixed' ? undefined : d.customerPartNo, size: f.part, block: 'C' });
  c.cell(at('B3'), { title: 'quantity', text: quantity, size: f.quantity, minSize: 5, block: 'B3' });
}

export const gtlBuilders = {
  'gtl-a5': (d: LabelData, o: BuildOptions) => build('gtl-a5', a5, d, o),
  'gtl-a6': (d: LabelData, o: BuildOptions) => build('gtl-a6', a6, d, o),
  'gtl-slc1': (d: LabelData, o: BuildOptions) => build('gtl-slc1', slc1, d, o),
  'gtl-slc2': (d: LabelData, o: BuildOptions) => build('gtl-slc2', slc2, d, o),
};

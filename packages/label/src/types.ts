// Data in, geometry out. Every renderer (SVG, PDF, ZPL) draws the same LabelDoc.

export type Lang = 'tr' | 'en' | 'de';
export type LocalText = Record<Lang, string>;

export interface Party {
  name: string;
  /** Street, postal code, city and so on, one entry per printed line. */
  lines?: string[];
  /** ISO 3166 two letter code. Only used to choose the right upper case rules. */
  country?: string;
}

/** single = 1J or S, mixed = 5J or G, master = 6J or M. */
export type PackKind = 'single' | 'master' | 'mixed';

export interface PlateParts {
  kind: PackKind;
  /** Issuing agency: UN = Dun & Bradstreet, OD = Odette, LA = JIPDEC. */
  iac: string;
  companyId: string;
  serial: string;
}

/** Dates are ISO text without a zone: `2026-12-26`, or `2026-12-26T14:30` where a time matters. */
export interface LabelData {
  shipFrom: Party;
  /** Ship-from number for the 2D code (3L). */
  shipFromId?: string;
  shipTo: Party;
  /** Ship-to number for the 2D code (8V). */
  shipToId?: string;
  /** ISO 3166 two letter code (4L). */
  originCountry?: string;
  plant?: string;
  unloadingPoint?: string;
  internalDestination?: string;
  pointOfUse?: string;
  deliveryNoteNo?: string;
  supplierNo?: string;
  routing?: string;
  eta?: string;
  /** EDIFACT 2005: 2 = delivery requested, 132 = estimated arrival. */
  etaQualifier?: '2' | '132';
  quantity?: number;
  /** EDIFACT 6411 unit such as PCE or KGM. */
  unit?: string;
  netWeightKg?: number;
  grossWeightKg?: number;
  /** Customer part number. Never trimmed. */
  customerPartNo?: string;
  supplierPartNo?: string;
  description?: string;
  /** Packaging type in the code of the customer (B). */
  packageType?: string;
  /** Packaging type in the code of the supplier. */
  supplierPackageType?: string;
  /** Number of inner packs in this handling unit. */
  innerPackCount?: number;
  /** Number of packages of the delivery (field 7 of VDA 4902). */
  boxCount?: number;
  productionDate?: string;
  expiryDate?: string;
  despatchDate?: string;
  batch?: string;
  /** Engineering change or revision level (2P). */
  engineeringChange?: string;
  hardwareVersion?: string;
  softwareVersion?: string;
  plate?: PlateParts;
  /** Plain package number for VDA 4902 and OTL (S, M or G). Its kind comes from `serialKind`. */
  serial?: string;
  serialKind?: PackKind;
  /** Free area of the supplier. */
  supplierLines?: string[];
  /** Area for data the customer asks for: 5 lines of 25 characters. */
  customerLines?: string[];
  logisticReference?: string;
}

export type IssueSeverity = 'error' | 'warning' | 'info';

export interface LabelIssue {
  code: string;
  severity: IssueSeverity;
  /** Property of LabelData, data identifier or block the issue belongs to. */
  field?: string;
  params: Record<string, string | number>;
  message: LocalText;
}

export interface Box { x: number; y: number; w: number; h: number }

export type FontWeight = 'regular' | 'bold';
export type Align = 'left' | 'center' | 'right';
/**
 * What happens when a text is wider than `maxWidth`.
 * - `shrink`: the size goes down as far as needed, nothing is ever cut off (part numbers, quantities).
 * - `ellipsis`: the size goes down to `minSize`, then the end is cut (titles, addresses, free text).
 */
export type FitPolicy = 'shrink' | 'ellipsis';

export interface TextPrimitive {
  type: 'text';
  /** Anchor in mm: left, centre or right end of the text, depending on `align`. */
  x: number;
  /** Baseline in mm. */
  y: number;
  text: string;
  /** Wanted size in pt. The drawn size comes from `layoutText()`. */
  size: number;
  minSize: number;
  weight: FontWeight;
  align: Align;
  maxWidth: number;
  fit: FitPolicy;
  role: 'title' | 'value';
  /** Block or field the text belongs to. */
  block: string;
}

export interface LinePrimitive { type: 'line'; x1: number; y1: number; x2: number; y2: number; width: number }

export interface RectPrimitive extends Box { type: 'rect'; fill: boolean; strokeWidth: number }

export type Symbology = 'code39' | 'code128' | 'datamatrix';

export interface BarcodePrimitive {
  type: 'barcode';
  symbology: Symbology;
  /** Exact content, control characters included. */
  data: string;
  /** Top left corner of the first dark module, quiet zone not included. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Module width X in mm. */
  moduleMm: number;
  /** Clear space in mm that belongs to the symbol. Data Matrix needs it on all sides, 1D codes left and right. */
  quietMm: number;
  /** 1D codes: widths in modules, starting with a bar. */
  widths?: number[];
  /** Code 39 only: wide to narrow ratio as drawn. */
  ratio?: number;
  /** Data Matrix: one string of 0 and 1 per row. */
  matrix?: string[];
  block: string;
}

export type Primitive = TextPrimitive | LinePrimitive | RectPrimitive | BarcodePrimitive;

export type TemplateId = 'gtl-a5' | 'gtl-a6' | 'gtl-slc1' | 'gtl-slc2' | 'vda4902-a5' | 'otl-a5' | 'otl3-klt';

export interface LabelDoc {
  template: TemplateId;
  widthMm: number;
  heightMm: number;
  /** Everything is drawn inside this area. */
  printable: Box;
  primitives: Primitive[];
  issues: LabelIssue[];
}

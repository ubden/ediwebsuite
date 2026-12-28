/**
 * The business documents every format is translated to and from. Call-off, shipment and invoice are written as well,
 * the reports of the partner below them (stock, transport status, payment, order) are only read.
 * Units are EDIFACT 6411 codes (PCE, KGM), countries ISO two letter codes, dates YYYY-MM-DD, times HH:MM.
 * Part numbers are never trimmed on the left: some customers use a leading blank.
 */
import type { L10n, Party } from '../common.ts';

// ------------------------------------------------------------ call-off

export type DemandType =
  /** Overdue quantity. */
  | 'backlog'
  /** Needed at once, in addition to the other demands. */
  | 'immediate'
  | 'firm' | 'production' | 'material' | 'planning'
  /** Binding character is defined in the contract, not in the message. */
  | 'agreement'
  /** Remaining preview quantity without a date. */
  | 'rest';

export interface Demand {
  type: DemandType;
  from?: string;
  to?: string;
  time?: string;
  period: 'day' | 'week' | 'month' | 'range' | 'none';
  quantity: number;
  /** Date slot as it stood in the file. */
  raw?: string;
  /** Vehicle or production number in sequenced call-offs. */
  ref?: string;
}

export interface Receipt { deliveryNoteNo?: string; deliveryNoteDate?: string; date?: string; quantity: number; inTransit?: boolean }
export interface Release { kind: 'production' | 'material'; from?: string; to?: string; cumulative?: number }
export interface PackagingInfo { customer?: string; supplier?: string; capacity?: number }

export interface ScheduleItem {
  plant?: string;
  unloadingPoint?: string;
  storageLocation?: string;
  pointOfUse?: string;
  customerPart: string;
  supplierPart?: string;
  description?: string;
  orderNo?: string;
  orderItem?: string;
  callOffNo?: string;
  callOffDate?: string;
  callOffNoOld?: string;
  callOffDateOld?: string;
  unit: string;
  cumReceived?: number;
  /** Cumulative quantity before the customer set the counter back to zero. */
  cumAtReset?: number;
  cumResetDate?: string;
  receipts: Receipt[];
  releases: Release[];
  packaging: PackagingInfo[];
  texts: string[];
  horizonEnd?: string;
  demands: Demand[];
  /** Is the date the arrival at the customer or the pick-up at our dock? */
  dateBasis: 'delivery' | 'despatch';
}

export interface DemandSchedule {
  kind: 'schedule';
  /** Such as VDA 4905 or DELFOR D.04A. */
  source: string;
  scope: 'long-term' | 'short-term' | 'sequence';
  documentNo?: string;
  date?: string;
  transmissionNo?: string;
  transmissionNoOld?: string;
  /** all = the previous call-off is void, period = only the days it covers. */
  replaces: 'all' | 'period';
  horizonFrom?: string;
  horizonTo?: string;
  customer: Party;
  supplier: Party;
  items: ScheduleItem[];
}

// ------------------------------------------------------------ shipment

export type PackKind = 'single' | 'mixed' | 'master';
export type PackOwner = 'customer' | 'supplier' | 'third' | 'one-way';

export interface AuxPackaging { customer?: string; supplier?: string; count: number; owner?: PackOwner }

/** One physical package. Label, despatch advice and delivery note are all made from it. */
export interface HandlingUnit {
  kind: PackKind;
  /** Number printed on the label, at most 9 characters. */
  serial: string;
  /** Data identifier + issuing agency + company + serial, such as 1JUN123456789000000201 */
  licencePlate?: string;
  packagingCustomer?: string;
  packagingSupplier?: string;
  owner?: PackOwner;
  grossKg?: number;
  netKg?: number;
  lengthMm?: number;
  widthMm?: number;
  heightMm?: number;
  /** Index into Shipment.items, single packages only. */
  item?: number;
  quantity?: number;
  batch?: string;
  auxiliary: AuxPackaging[];
  children: HandlingUnit[];
}

export interface ShipmentItem {
  deliveryNoteNo: string;
  itemNo: number;
  customerPart: string;
  supplierPart?: string;
  description?: string;
  quantity: number;
  unit: string;
  originCountry?: string;
  orderNo?: string;
  orderItem?: string;
  callOffNo?: string;
  batch?: string;
  pointOfUse?: string;
  storageLocation?: string;
  usage?: string;
  /** VDA 4913 trade preference, X = none or not checked. */
  preference?: string;
  text?: string;
}

export interface Shipment {
  kind: 'shipment';
  source?: string;
  shipmentNo: string;
  /** Number of the despatch advice, default is the shipment number. */
  documentNo?: string;
  /** 9 original, 1 cancellation, 5 replacement. */
  documentFunction?: string;
  documentDate: string;
  documentTime: string;
  despatchDate: string;
  despatchTime: string;
  arrivalDate?: string;
  arrivalTime?: string;
  customer: Party;
  supplier: Party;
  shipFrom: Party;
  shipTo: Party;
  plant?: string;
  unloadingPoint?: string;
  carrier: Party;
  /** VDA 4913 key, 01 = road vehicle. */
  meansKey?: string;
  truckPlate?: string;
  trailerPlate?: string;
  incoterm?: string;
  /** VDA 4913 key 01-05, 99. */
  freightTerms?: string;
  despatchType?: string;
  transportOrderNo?: string;
  grossKg?: number;
  netKg?: number;
  items: ShipmentItem[];
  packages: HandlingUnit[];
}

// ------------------------------------------------------------ invoice

export interface InvoiceLine {
  no: number;
  customerPart: string;
  supplierPart?: string;
  description?: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  /** The unit price is for this many units. */
  priceBasis: number;
  amount: number;
  taxRate: number;
  /** S standard, Z zero, E exempt, G export, K intra-community, AE reverse charge, O outside scope. */
  taxCategory: string;
  deliveryNoteNo?: string;
  deliveryNoteItem?: string;
  deliveryNoteDate?: string;
  orderNo?: string;
  orderItem?: string;
  originCountry?: string;
  hsCode?: string;
  plant?: string;
}
export interface InvoiceCharge { /** EDIFACT 7161: FC freight, PC packing, ... */ code: string; amount: number; taxRate: number; taxCategory: string; deduction?: boolean }
export interface InvoiceTax { rate: number; category: string; base: number; amount: number }

export interface Invoice {
  kind: 'invoice';
  source?: string;
  /** EDIFACT 1001: 380 invoice, 381 credit note, 383 debit note, 389 self-billed invoice. */
  type: string;
  no: string;
  date: string;
  dueDate?: string;
  paymentDays?: number;
  currency: string;
  /** Self-billing: the customer wrote it. */
  selfBilled: boolean;
  customer: Party;
  supplier: Party;
  shipTo?: Party;
  lines: InvoiceLine[];
  charges: InvoiceCharge[];
  taxes: InvoiceTax[];
  /** Without tax, charges included. */
  net: number;
  tax: number;
  gross: number;
  texts: string[];
}

// ------------------------------------------------------------ reports of the partner

/** A number the partner refers to, with the EDIFACT qualifier 1153: ON order, AAU delivery note, IV invoice, ... */
export interface EdiReference { type: string; no: string; line?: string; date?: string }

export interface StockRow {
  /** balance = what is there, movement = what came in or went out. */
  kind: 'balance' | 'movement';
  /** EDIFACT 6063: 17 on hand, 145 actual stock, 156 movement, 198 in transit, ... */
  what: string;
  quantity: number;
  unit: string;
  /** Balance of the report before. */
  previous?: number;
  previousDate?: string;
  direction?: 'in' | 'out';
  /** EDIFACT 7491: 1 usable, 2 damaged, 3 bonded, 4 reserved, 5 awaiting inspection. */
  stockType?: string;
  /** EDIFACT 4499, why the stock moved. */
  reason?: string;
  date?: string;
  time?: string;
  place?: string;
  refs: EdiReference[];
  /** Status and free text of the sender. */
  notes: string[];
}
export interface StockItem { customerPart: string; supplierPart?: string; description?: string; orderNo?: string; /** The packaging material itself is counted, not a part. */ packaging?: boolean; rows: StockRow[] }
export interface StockReport { kind: 'stock'; source: string; no: string; date?: string; previousDate?: string; customer: Party; supplier: Party; warehouse?: Party; items: StockItem[] }

export interface StatusReason { code?: string; meaning?: L10n; text?: string }
export interface StatusTime { what: 'departure' | 'arrival' | 'delivery'; kind: 'estimated' | 'scheduled' | 'actual'; date: string; time?: string; place?: string }
export interface StatusEvent {
  code?: string;
  /** Who gave out the code, when it is not the public list. */
  codeList?: string;
  /** Only for codes of the public list. */
  meaning?: L10n;
  /** The words of the sender. */
  text?: string;
  /** Known from the code: the goods are where they should be, or something went wrong. */
  tone?: 'good' | 'bad';
  reasons: StatusReason[];
  date?: string;
  time?: string;
  place?: string;
  consignment?: string;
  refs: EdiReference[];
  times: StatusTime[];
  /** EDIFACT 8067: 30 road, 40 air, ... */
  mode?: string;
  carrier?: string;
  journey?: string;
  vehicle?: string;
  equipment: string[];
  packages?: number;
  notes: string[];
}
export interface TransportStatus { kind: 'status'; source: string; no: string; date?: string; customer: Party; supplier: Party; carrier: Party; /** References of the whole message. */ refs: EdiReference[]; events: StatusEvent[] }

export interface RemittanceDeduction { /** EDIFACT 4465 */ code?: string; amount?: number; ref?: string; text?: string; /** Invoice line it belongs to. */ line?: string; part?: string }
export interface RemittanceDocument {
  /** EDIFACT 1001: 380 invoice, 381 credit note, 383 debit note, 389 self-billed invoice. */
  type: string;
  /** Number of the payer. */
  no: string;
  /** Number of the supplier's invoice. */
  invoiceNo?: string;
  date?: string;
  original?: number;
  discount?: number;
  /** What this document adds to the payment. Deductions and credits are negative. */
  paid: number;
  deductions: RemittanceDeduction[];
  refs: EdiReference[];
  notes: string[];
}
export interface Remittance {
  kind: 'remittance'; source: string; no: string; date?: string; /** Day the money is available. */ valueDate?: string; paymentRef?: string; currency: string; customer: Party; supplier: Party;
  /** Account the money goes to. */
  account?: string; bank?: string; paid: number; original?: number; discount?: number; documents: RemittanceDocument[]; notes: string[];
}

export interface OrderDelivery { quantity?: number; date?: string; place?: string }
export interface OrderLine {
  no: string;
  /** EDIFACT 1229: 1 added, 2 deleted, 3 changed, 5 accepted, 6 accepted with amendment, 7 not accepted. */
  action?: string;
  customerPart: string; supplierPart?: string; description?: string; quantity?: number; /** Answer of the supplier. */ confirmed?: number; unit: string; deliveries: OrderDelivery[]; price?: number; priceBasis?: number; amount?: number; shipTo?: string; refs: EdiReference[]; notes: string[];
}
export interface Order {
  kind: 'order'; source: string; step: 'order' | 'change' | 'answer'; no: string; /** Number of the order itself, the same in all its messages. */ orderNo: string;
  /** EDIFACT 1225: 9 original, 4 change, 5 replace, 1 cancellation, 29 accepted, ... */
  function?: string;
  date?: string; orderDate?: string; currency?: string; customer: Party; supplier: Party; shipTo?: Party; total?: number; lines: OrderLine[]; notes: string[];
}

export type BusinessDocument = DemandSchedule | Shipment | Invoice | StockReport | TransportStatus | Remittance | Order;

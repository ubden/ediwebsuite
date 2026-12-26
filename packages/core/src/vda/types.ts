import type { ExplainedLine, Issue, L10n } from '../common.ts';

export type VdaMessageId = '4905' | '4906' | '4908' | '4913' | '4915' | '4916';

export type VdaFormat =
  | 'date' | 'time'
  /** Date slot of a schedule pair, may hold special codes such as 333333. */
  | 'sched'
  /** Quantity slot that belongs to the schedule date before it. */
  | 'schedQty';

export interface VdaField {
  key: string;
  start: number;
  len: number;
  type: 'A' | 'N';
  dec: number;
  required: boolean;
  format?: VdaFormat;
  /** Name of a code list in codes.ts */
  codes?: string;
}

export interface VdaRecordDef {
  id: string;
  title: L10n;
  /** Record versions seen in published guides. Others are a warning, not an error. */
  versions: readonly string[];
  /** Possible parents, nearest open one wins. Empty for header and trailer. */
  parents: readonly string[];
  fields: readonly VdaField[];
}

export interface VdaMessageDef {
  id: VdaMessageId;
  title: L10n;
  header: string;
  trailer: string;
  writable: boolean;
  records: Record<string, VdaRecordDef>;
  /** Trailer counter field -> record id. */
  counters: Record<string, string>;
  /** Children a record must have. */
  requiredChildren: Record<string, readonly string[]>;
  /** Other layout for an older trailer version: version -> definition and counters. */
  trailerVariants?: Record<string, { fields: readonly VdaField[]; counters: Record<string, string> }>;
}

export interface VdaRecord {
  id: string;
  version: string;
  line: number;
  raw: string;
  /** Raw field text, blanks on the right removed, blanks on the left kept. */
  values: Record<string, string>;
  children: VdaRecord[];
}

export interface VdaTransmission {
  message: VdaMessageId;
  header?: VdaRecord;
  trailer?: VdaRecord;
  /** First level records below the header. */
  body: VdaRecord[];
  all: VdaRecord[];
}

export interface VdaParseResult {
  transmissions: VdaTransmission[];
  issues: Issue[];
  lines: ExplainedLine[];
}

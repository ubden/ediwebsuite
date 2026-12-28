/** Table driven reader and writer for the fixed length VDA messages. */
import { fullYear, l, monthRange, parseHHMM, parseYYMMDD, weekRange } from '../common.ts';
import type { ExplainedField, ExplainedLine, Issue, L10n, WeekRule } from '../common.ts';
import { schedCodes, vdaCodes, vdaLabel } from './codes.ts';
import { recordToMessage, swappableCounters, vdaMessages } from './defs.ts';
import type { VdaField, VdaMessageDef, VdaMessageId, VdaParseResult, VdaRecord, VdaRecordDef, VdaTransmission } from './types.ts';

const WIDTH = 128;

/** Splits a file into records: CRLF, LF, CR, or plain 128 character blocks. Trailing blanks may be missing. */
export function splitRecords(text: string): string[] {
  const clean = text.replace(/^\uFEFF/, '').replace(/[\u0000\u001a]+$/g, '');
  if (/[\r\n]/.test(clean)) return clean.split(/\r\n|\n|\r/).filter((x) => x.trim() !== '');
  const out: string[] = [];
  for (let i = 0; i < clean.length; i += WIDTH) out.push(clean.slice(i, i + WIDTH));
  return out.filter((x) => x.trim() !== '');
}

export function detectVda(text: string): VdaMessageId | undefined {
  const start = text.replace(/^\uFEFF?[\s\u0000]*/, '').slice(0, 5);
  const id = start.slice(0, 3);
  const message = recordToMessage[id];
  return message && /^\d{2}$/.test(start.slice(3, 5)) ? message : undefined;
}

/** Number in a field, minus may float inside it. undefined when blank or not numeric. */
export function vdaNumber(raw: string | undefined, dec = 0): number | undefined {
  const v = (raw ?? '').replace(/\s/g, '');
  if (v === '') return undefined;
  const negative = v.includes('-');
  const digits = v.replace('-', '');
  if (!/^\d+$/.test(digits)) return undefined;
  const n = Number(digits) / 10 ** dec;
  return negative && n !== 0 ? -n : n;
}

export function fieldNumber(record: VdaRecord, key: string): number | undefined {
  const def = vdaMessages[recordToMessage[record.id]!].records[record.id]!.fields.find((f) => f.key === key);
  return vdaNumber(record.values[key], def?.dec ?? 0);
}
export const fieldDate = (record: VdaRecord, key: string): string | undefined => parseYYMMDD(record.values[key] ?? '');
export const fieldText = (record: VdaRecord, key: string): string | undefined => {
  const v = record.values[key];
  return v === undefined || v.trim() === '' ? undefined : v;
};

function readFields(def: VdaRecordDef, fields: readonly VdaField[], line: string, no: number, issues: Issue[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (const f of fields) {
    const raw = line.slice(f.start - 1, f.start - 1 + f.len);
    values[f.key] = f.type === 'A' ? raw.trimEnd() : raw.trim();
    const blank = raw.trim() === '';
    if (blank && f.required) {
      issues.push({ severity: 'warning', code: 'vda.missing-field', line: no, field: f.key, params: { field: f.key, record: def.id } });
    } else if (!blank && f.type === 'N' && !f.format && vdaNumber(raw) === undefined) {
      issues.push({ severity: 'warning', code: 'vda.not-numeric', line: no, field: f.key, params: { field: f.key, value: raw.trim() } });
    } else if (!blank && f.format === 'date' && !/^0+$/.test(raw) && !parseYYMMDD(raw)) {
      issues.push({ severity: 'warning', code: 'vda.bad-date', line: no, field: f.key, params: { field: f.key, value: raw } });
    }
  }
  return values;
}

export interface VdaParseOptions { weekRule?: WeekRule }

export function parseVda(text: string, options: VdaParseOptions = {}): VdaParseResult {
  const issues: Issue[] = [];
  const transmissions: VdaTransmission[] = [];
  const depth = new Map<VdaRecord, number>();
  const order: { record?: VdaRecord; raw: string; line: number }[] = [];
  let current: VdaTransmission | undefined;
  let def: VdaMessageDef | undefined;
  let open: VdaRecord[] = [];

  const finish = (): void => {
    if (!current || !def) return;
    if (!current.trailer) issues.push({ severity: 'error', code: 'vda.no-trailer', params: { record: def.trailer, message: def.id } });
    checkTree(def, current, issues);
  };

  splitRecords(text).forEach((source, index) => {
    const no = index + 1;
    if (source.length > WIDTH && source.slice(WIDTH).trim() !== '') {
      issues.push({ severity: 'warning', code: 'vda.long-line', line: no, params: { length: source.length } });
    }
    const line = source.slice(0, WIDTH).padEnd(WIDTH, ' ');
    const id = line.slice(0, 3);
    const messageId = recordToMessage[id];
    if (!messageId) {
      issues.push({ severity: 'error', code: 'vda.unknown-record', line: no, params: { record: id.trim() } });
      order.push({ raw: line, line: no });
      return;
    }
    if (!current || current.message !== messageId || id === vdaMessages[messageId].header || current.trailer) {
      finish();
      def = vdaMessages[messageId];
      current = { message: messageId, body: [], all: [] };
      transmissions.push(current);
      open = [];
      if (id !== def.header) issues.push({ severity: 'error', code: 'vda.no-header', line: no, params: { record: def.header, message: def.id } });
    }
    const recordDef = def!.records[id]!;
    const version = line.slice(3, 5);
    if (!recordDef.versions.includes(version)) {
      issues.push({ severity: 'warning', code: 'vda.unknown-version', line: no, params: { record: id, version, known: recordDef.versions.join(', ') } });
    }
    const variant = id === def!.trailer ? def!.trailerVariants?.[version] : undefined;
    const record: VdaRecord = { id, version, line: no, raw: line, values: readFields(recordDef, variant?.fields ?? recordDef.fields, line, no, issues), children: [] };
    current.all.push(record);
    order.push({ record, raw: line, line: no });

    if (id === def!.header) { current.header = record; open = [record]; depth.set(record, 0); return; }
    if (id === def!.trailer) { current.trailer = record; depth.set(record, 0); return; }
    let parentIndex = -1;
    for (let i = open.length - 1; i >= 0 && parentIndex < 0; i--) if (recordDef.parents.includes(open[i]!.id)) parentIndex = i;
    if (parentIndex < 0) {
      if (!(recordDef.parents.includes(def!.header) && !current.header)) {
        issues.push({ severity: 'error', code: 'vda.no-parent', line: no, params: { record: id, parent: recordDef.parents.join(' / ') } });
      }
      current.body.push(record); open = [record]; depth.set(record, 1);
      return;
    }
    const parent = open[parentIndex]!;
    parent.children.push(record);
    if (parent.id === def!.header) current.body.push(record);
    open = [...open.slice(0, parentIndex + 1), record];
    depth.set(record, parentIndex + 1);
  });
  finish();
  if (transmissions.length === 0) issues.push({ severity: 'error', code: 'file.empty' });

  const slots = new Map<string, ScheduleSlot>();
  for (const t of transmissions) {
    for (const r of t.all) if (r.id === '512' || r.id === '552') for (const s of scheduleSlots(r, options.weekRule)) slots.set(`${s.line}:${s.key}`, s);
  }
  const lines = order.map((o): ExplainedLine => (o.record
    ? explain(o.record, depth.get(o.record) ?? 0, slots)
    : { line: o.line, tag: o.raw.slice(0, 3), title: l('Tanınmayan kayıt|Unknown record|Unbekannter Satz'), depth: 0, raw: o.raw, fields: [] }));
  return { transmissions, issues, lines };
}

function checkTree(def: VdaMessageDef, t: VdaTransmission, issues: Issue[]): void {
  for (const r of t.all) {
    for (const child of def.requiredChildren[r.id] ?? []) {
      if (!r.children.some((c) => c.id === child)) {
        issues.push({ severity: 'error', code: 'vda.missing-record', line: r.line, params: { record: child, parent: r.id } });
      }
    }
    if (r.id === '512' && r.children.length > 0 && r.children[0]!.id !== '513') {
      issues.push({ severity: 'warning', code: 'vda.order', line: r.children[0]!.line, params: { record: '513', parent: '512' } });
    }
    if (r.id === '714') checkPacking(r, issues);
  }
  if (!t.trailer) return;
  const variant = def.trailerVariants?.[t.trailer.version];
  const counters = variant?.counters ?? def.counters;
  const actual = (id: string): number => t.all.filter((r) => r.id === id).length;
  const swap = swappableCounters[def.id];
  const value = (key: string): number | undefined => vdaNumber(t.trailer!.values[key]);
  const swapped = swap && value(swap[0]) === actual(counters[swap[1]]!) && value(swap[1]) === actual(counters[swap[0]]!);
  for (const [key, id] of Object.entries(counters)) {
    if (swapped && swap.includes(key)) continue;
    const found = value(key) ?? 0;
    if (found !== actual(id)) {
      issues.push({ severity: 'error', code: 'vda.counter', line: t.trailer.line, field: key, params: { record: id, stated: found, counted: actual(id) } });
    }
  }
}

/** Packing rules of VDA 4913 below one delivery note item. */
function checkPacking(item: VdaRecord, issues: Issue[]): void {
  const quantity = fieldNumber(item, 'quantity') ?? 0;
  const packs = item.children.filter((c) => c.id === '715');
  const singles = packs.filter((p) => p.values.labelKey === 'S');
  if (singles.length > 0) {
    const sum = singles.reduce((n, p) => n + (fieldNumber(p, 'packageCount') ?? 0) * (fieldNumber(p, 'fillQuantity') ?? 0), 0);
    if (Math.abs(sum - quantity) > 0.0005) {
      issues.push({ severity: 'warning', code: 'vda.packing-sum', line: item.line, field: 'quantity', params: { packed: sum, quantity } });
    }
  }
  for (const p of packs) {
    const fill = fieldNumber(p, 'fillQuantity') ?? 0;
    const label = p.values.labelKey;
    if (label === 'S' && fill === 0) issues.push({ severity: 'warning', code: 'vda.fill-missing', line: p.line, field: 'fillQuantity' });
    if ((label === 'M' || label === 'G') && fill !== 0) issues.push({ severity: 'warning', code: 'vda.fill-on-master', line: p.line, field: 'fillQuantity' });
    const from = Number(p.values.packageFrom?.replace(/\D/g, '') || NaN); const to = Number(p.values.packageTo?.replace(/\D/g, '') || NaN);
    const count = fieldNumber(p, 'packageCount') ?? 0;
    if (label === 'S' && Number.isFinite(from) && Number.isFinite(to) && to - from + 1 !== count) {
      issues.push({ severity: 'warning', code: 'vda.package-range', line: p.line, field: 'packageTo', params: { range: to - from + 1, count } });
    }
  }
  const singleData = item.children.filter((c) => c.id === '717');
  if (singleData.length > 0) {
    const sum = singleData.reduce((n, p) => n + (fieldNumber(p, 'quantity') ?? 0), 0);
    if (Math.abs(sum - quantity) > 0.0005) issues.push({ severity: 'warning', code: 'vda.single-sum', line: item.line, params: { packed: sum, quantity } });
  }
}

export interface ScheduleSlot {
  line: number;
  key: string;
  raw: string;
  /** Special code when the slot holds one. */
  code?: 'end' | 'none' | 'backlog' | 'immediate' | 'switch' | 'rest';
  from?: string;
  to?: string;
  period: 'day' | 'week' | 'month' | 'range';
  time?: string;
  quantity: number;
  status?: string;
  /** Date or quantity cannot be read. */
  bad?: boolean;
}

const SPECIAL: Record<string, NonNullable<ScheduleSlot['code']>> = {
  '000000': 'end', '222222': 'none', '333333': 'backlog', '444444': 'immediate', '555555': 'switch', '999999': 'rest',
};

/** Period notation that applies after 555555: YYMM00 month, YY00WW week, YYWWWW weeks from-to. */
export function parsePeriod(v: string, rule: WeekRule = 'iso'): Pick<ScheduleSlot, 'from' | 'to' | 'period'> | undefined {
  if (!/^\d{6}$/.test(v)) return undefined;
  const year = fullYear(Number(v.slice(0, 2))); const a = Number(v.slice(2, 4)); const b = Number(v.slice(4, 6));
  if (b === 0) { const m = monthRange(year, a); return m && { ...m, period: 'month' }; }
  if (a === 0) { const w = weekRange(year, b, rule); return w && { ...w, period: 'week' }; }
  const from = weekRange(year, a, rule); const to = weekRange(b < a ? year + 1 : year, b, rule);
  return from && to ? { from: from.from, to: to.to, period: a === b ? 'week' : 'range' } : undefined;
}

/**
 * All schedule pairs below a 512 or 552 record in file order. The period switch (555555) stays active across
 * records, so a pair can only be understood together with the ones before it.
 */
export function scheduleSlots(callOff: VdaRecord, rule: WeekRule = 'iso'): ScheduleSlot[] {
  const out: ScheduleSlot[] = [];
  let periods = false;
  for (const r of callOff.children) {
    if (r.id !== '513' && r.id !== '514' && r.id !== '554') continue;
    const count = r.id === '513' ? 5 : r.id === '514' ? 8 : 6;
    for (let i = 1; i <= count; i++) {
      const raw = r.values[`d${i}`] ?? '';
      if (raw === '') continue;
      const slot: ScheduleSlot = { line: r.line, key: `d${i}`, raw, period: 'day', quantity: vdaNumber(r.values[`q${i}`]) ?? 0 };
      const code = SPECIAL[raw];
      if (code) {
        slot.code = code;
        if (r.values[`q${i}`] && vdaNumber(r.values[`q${i}`]) === undefined) slot.bad = true;
        out.push(slot);
        if (code === 'switch') periods = true;
        if (code === 'end' || code === 'none') { if (r.id === '554') break; return out; }
        continue;
      }
      if (r.values[`q${i}`] && vdaNumber(r.values[`q${i}`]) === undefined) slot.bad = true;
      if (periods) Object.assign(slot, parsePeriod(raw, rule) ?? { bad: true });
      else { const d = parseYYMMDD(raw); if (d) { slot.from = d; slot.to = d; } else slot.bad = true; }
      const time = parseHHMM(r.values[`t${i}`] ?? '');
      if (time && time !== '00:00') slot.time = time;
      if (r.values[`s${i}`]) slot.status = r.values[`s${i}`]!;
      out.push(slot);
    }
  }
  return out;
}

const formatNumber = (n: number, dec: number): string => n.toFixed(dec);

function explain(record: VdaRecord, depth: number, slots: Map<string, ScheduleSlot>): ExplainedLine {
  const def = vdaMessages[recordToMessage[record.id]!];
  const recordDef = def.records[record.id]!;
  const fields = (record.id === def.trailer ? def.trailerVariants?.[record.version]?.fields : undefined) ?? recordDef.fields;
  const out: ExplainedField[] = [{ key: 'version', label: vdaLabel('version'), raw: record.version, start: 4, length: 2 }];
  for (const f of fields) {
    const raw = record.raw.slice(f.start - 1, f.start - 1 + f.len);
    const value = raw.trim();
    const field: ExplainedField = { key: f.key, label: vdaLabel(f.key), raw, start: f.start, length: f.len };
    if (value !== '') {
      if (f.codes) { const m = vdaCodes[f.codes]?.[value]; if (m) field.meaning = m; }
      if (f.format === 'date') { const d = parseYYMMDD(value); if (d) field.display = d; }
      else if (f.format === 'time') { const t = parseHHMM(value); if (t) field.display = t; }
      else if (f.format === 'sched') {
        const slot = slots.get(`${record.line}:${f.key}`);
        const special = schedCodes[value];
        if (special && slot) field.meaning = special;
        else if (slot?.from) {
          field.display = slot.from === slot.to ? slot.from : `${slot.from} - ${slot.to}`;
          if (slot.period !== 'day') field.meaning = PERIOD[slot.period];
        }
      } else if (f.type === 'N') { const n = vdaNumber(value, f.dec); if (n !== undefined) field.display = formatNumber(n, f.dec); }
    }
    out.push(field);
  }
  return { line: record.line, tag: record.id, title: recordDef.title, depth, raw: record.raw, fields: out };
}
const PERIOD: Record<'week' | 'month' | 'range', L10n> = {
  week: l('Hafta|Week|Woche'), month: l('Ay|Month|Monat'), range: l('Hafta aralığı|Range of weeks|Wochenbereich'),
};

// ------------------------------------------------------------------ writer

export interface VdaInput { id: string; values: Record<string, string | number | undefined> }
export interface VdaWriteOptions {
  /** Record id -> version, default is the newest known one. */
  versions?: Record<string, string>;
  /** Default CRLF. Empty string writes plain 128 character blocks. */
  lineEnd?: '\r\n' | '\n' | '';
}
export interface WriteResult { text: string; issues: Issue[] }

function writeField(f: VdaField, value: string | number | undefined, no: number, record: string, issues: Issue[]): string {
  const problem = (code: string): void => {
    issues.push({ severity: 'error', code, line: no, field: f.key, params: { field: f.key, record, value: String(value), max: f.len } });
  };
  if (f.type === 'N') {
    if (value === undefined || value === '') return '0'.repeat(f.len);
    if (typeof value === 'string' && value.trim() === '') return ' '.repeat(f.len);
    let digits: string; let negative = false;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) { problem('write.not-numeric'); return '0'.repeat(f.len); }
      negative = value < 0;
      digits = Math.round(Math.abs(value) * 10 ** f.dec).toString();
    } else {
      if (!/^\d+$/.test(value)) { problem('write.not-numeric'); return '0'.repeat(f.len); }
      digits = value;
    }
    if (digits.length + (negative ? 1 : 0) > f.len) { problem('write.too-long'); return '9'.repeat(f.len); }
    return (negative ? '-' : '') + digits.padStart(f.len - (negative ? 1 : 0), '0');
  }
  const text = value === undefined ? '' : String(value);
  if (/[\r\n]/.test(text)) { problem('write.line-break'); return ' '.repeat(f.len); }
  if (text.length > f.len) { problem('write.too-long'); return text.slice(0, f.len); }
  return text.padEnd(f.len, ' ');
}

/** Writes one transmission. Pass header and body records, the trailer is counted and added here. */
export function writeVda(message: VdaMessageId, records: VdaInput[], options: VdaWriteOptions = {}): WriteResult {
  const def = vdaMessages[message];
  const issues: Issue[] = [];
  if (!def.writable) return { text: '', issues: [{ severity: 'error', code: 'write.read-only', params: { message } }] };
  const version = (id: string): string => options.versions?.[id] ?? def.records[id]!.versions.at(-1)!;
  const trailerVersion = version(def.trailer);
  const variant = def.trailerVariants?.[trailerVersion];
  const count = (id: string): number => (id === def.trailer ? 1 : records.filter((r) => r.id === id).length);
  const trailer: VdaInput = {
    id: def.trailer,
    values: Object.fromEntries(Object.entries(variant?.counters ?? def.counters).map(([key, id]) => [key, count(id)])),
  };
  const lines = [...records, trailer].map((r, i) => {
    const recordDef = def.records[r.id];
    if (!recordDef) { issues.push({ severity: 'error', code: 'vda.unknown-record', line: i + 1, params: { record: r.id } }); return ' '.repeat(WIDTH); }
    const buffer = [...(r.id + version(r.id)).padEnd(WIDTH, ' ')];
    for (const f of (r.id === def.trailer ? variant?.fields : undefined) ?? recordDef.fields) {
      buffer.splice(f.start - 1, f.len, ...writeField(f, r.values[f.key], i + 1, r.id, issues).split(''));
      if (f.required && f.type === 'A' && String(r.values[f.key] ?? '').trim() === '') {
        issues.push({ severity: 'warning', code: 'vda.missing-field', line: i + 1, field: f.key, params: { field: f.key, record: r.id } });
      }
    }
    return buffer.join('');
  });
  const end = options.lineEnd ?? '\r\n';
  return { text: lines.map((x) => x + end).join(''), issues };
}

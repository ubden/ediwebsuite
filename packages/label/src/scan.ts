// Reads what a scanner delivers: ISO 15434 messages, single barcodes with data identifier, licence plates and SSCC.
// Tolerant on purpose. Whatever cannot be read is reported and the value is kept.
import { EOT, GS, RS } from './gtl2d.ts';
import { identifiers, ssccName } from './identifiers.ts';
import { issue } from './messages.ts';
import type { LabelIssue, LocalText, PackKind } from './types.ts';

export type ScanKind = 'iso15434' | 'plate' | 'sscc' | 'identifier' | 'unknown';

export interface ScannedPlate {
  /** Not set for J, 2J, 3J, 4J and 25S. */
  kind?: PackKind;
  iac: string;
  /** Only filled where the length of the company ID is known (UN = 9 digits). */
  companyId?: string;
  serial?: string;
  /** Agency, company and serial in one piece. This is the number the DESADV carries in GIN+ML. */
  value: string;
}

export interface ScanField {
  /** Data identifier, or `00` for an SSCC. */
  di: string;
  value: string;
  name?: LocalText;
  /** ISO text: `2026-12-26` or `2026-12-26T14:30`. */
  date?: string;
  /** Trailing qualifier of 5D, 6D and 8D. */
  qualifier?: string;
  number?: number;
  unit?: string;
  plate?: ScannedPlate;
}

export interface ScanResult {
  kind: ScanKind;
  /** What came in. */
  raw: string;
  /** The same with real control characters and without the additions of the scanner. */
  text: string;
  fields: ScanField[];
  issues: LabelIssue[];
}

const controlNames: Record<string, string> = { RS, GS, EOT, FS: '\x1c', US: '\x1f', STX: '\x02', ETX: '\x03', CR: '\r', LF: '\n' };
const byCode = (all: string, hex: string) => {
  const c = parseInt(hex, 16);
  return c < 0x20 ? String.fromCharCode(c) : all;
};

/** Spellings that could also be normal data. They only count when the header of the message uses them. */
const headerSpellings: [header: RegExp, rs: string, gs: string, eot: string][] = [
  [/^\[\)>_1E06_1D/i, '_1E', '_1D', '_04'],
  [/^\[\)>%1E06%1D/i, '%1E', '%1D', '%04'],
  [/^\[\)>\^03006\^029/, '^030', '^029', '^004'],
  [/^\[\)>\^\^06\^\]/, '^^', '^]', '^D'],
];

/** Turns the ways in which scanners and logs spell control characters into the real ones. */
function realControls(s: string): string {
  for (const [header, rs, gs, eot] of headerSpellings) {
    if (header.test(s)) return s.replaceAll(rs, RS).replaceAll(gs, GS).replaceAll(eot, EOT);
  }
  return s
    .replace(/[\u2400-\u241f]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x2400))
    .replace(/<(RS|GS|EOT|FS|US|STX|ETX|CR|LF)>|\{(RS|GS|EOT|FS|US|STX|ETX|CR|LF)\}|\[(RS|GS|EOT|FS|US|STX|ETX|CR|LF)\]/gi,
      (_all, a?: string, b?: string, c?: string) => controlNames[(a ?? b ?? c)!.toUpperCase()]!)
    .replace(/<(?:0x)?([01][0-9a-f])>|\\x([01][0-9a-f])|\\u00([01][0-9a-f])/gi, (all, a?: string, b?: string, c?: string) => byCode(all, (a ?? b ?? c)!));
}

/** Removes the AIM symbology prefix, line ends of keyboard scanners and the stars around Code 39 text. */
function clean(raw: string): string {
  let s = realControls(raw.replace(/^\ufeff/, ''));
  s = s.replace(/^[\x02\r\n\t]+/, '').replace(/[\r\n\t\x03]+$/, '');
  s = s.replace(/^\][A-Za-z][0-9A-Za-z](?=.)/, '');
  if (/^\*[^*]+\*$/.test(s)) s = s.slice(1, -1);
  return s;
}

const identifierForm = /^(\d{0,3}[A-Z])([\s\S]*)$/;

const pad = (y: string, m: string, d: string, time?: string): string | undefined => {
  const day = new Date(Date.UTC(+y, +m - 1, +d));
  if (Number.isNaN(day.getTime()) || day.getUTCMonth() !== +m - 1 || day.getUTCDate() !== +d) return undefined;
  if (!time) return `${y}-${m}-${d}`;
  return +time.slice(0, 2) < 24 && +time.slice(2) < 60 ? `${y}-${m}-${d}T${time.slice(0, 2)}:${time.slice(2)}` : undefined;
};

interface ParsedDate { date?: string; qualifier?: string; deviation?: boolean }

/** Accepts the digit layout of the identifier and the deviations known from supplier guides. */
function readDate(kind: string, v: string): ParsedDate {
  const short = /^(\d{2})(\d{2})(\d{2})(\d{3})?$/.exec(v);
  const long = /^(\d{4})(\d{2})(\d{2})(\d{4})?(\d{1,3})?$/.exec(v);
  // Two digit years from 80 on are the last century: old labels and the sample label of Odette (D921224).
  const shortDate = () => short && pad(`${+short[1]! >= 80 ? '19' : '20'}${short[1]}`, short[2]!, short[3]!);
  const out = (date: string | undefined | null, qualifier?: string, deviation = false): ParsedDate =>
    date ? { date, ...(qualifier ? { qualifier } : {}), ...(deviation ? { deviation } : {}) } : {};
  switch (kind) {
    case 'YYMMDD':
      return out(short && !short[4] ? shortDate() : undefined);
    case 'YYMMDD+q':
      return short ? out(shortDate(), short[4], !short[4]) : {};
    case 'YYYYMMDD':
      // STIHL prints 12D as YYMMDD, LL08 adds the time to 14D.
      if (short && !short[4]) return out(shortDate(), undefined, true);
      return long && !long[5] ? out(pad(long[1]!, long[2]!, long[3]!, long[4])) : {};
    case 'YYYYMMDD+q': {
      // The MAT label leaves the qualifier out.
      const m = /^(\d{4})(\d{2})(\d{2})(\d{3})?$/.exec(v);
      return m ? out(pad(m[1]!, m[2]!, m[3]!), m[4], !m[4]) : {};
    }
    case 'YYYYMMDDHHMM+q':
      return long ? out(pad(long[1]!, long[2]!, long[3]!, long[4]), long[5], !long[5]) : {};
    case 'DDMMYYYY': {
      const m = /^(\d{2})(\d{2})(\d{4})$/.exec(v);
      return m ? out(pad(m[3]!, m[2]!, m[1]!)) : {};
    }
  }
  return {};
}

const plateKinds: Record<string, PackKind> = { '1J': 'single', '5J': 'mixed', '6J': 'master' };

function readPlate(di: string, v: string): ScannedPlate | undefined {
  const m = /^([A-Z]{2}|[A-Z0-9]{1,3})([A-Z0-9]+)$/.exec(v);
  if (!m) return undefined;
  const iac = m[1]!;
  const kind = plateKinds[di];
  const duns = iac === 'UN' ? /^(\d{9})(.+)$/.exec(m[2]!) : null;
  return { ...(kind ? { kind } : {}), iac, ...(duns ? { companyId: duns[1]!, serial: duns[2]! } : {}), value: v };
}

export function ssccCheckDigit(first17: string): number {
  let sum = 0;
  for (let i = 0; i < first17.length; i++) sum += Number(first17[i]) * ((first17.length - i) % 2 ? 3 : 1);
  return (10 - (sum % 10)) % 10;
}

export function checkSscc(sscc: string): LabelIssue | undefined {
  if (!/^\d{18}$/.test(sscc)) return issue('sscc.length', { value: sscc }, '00');
  const expected = ssccCheckDigit(sscc.slice(0, 17));
  return Number(sscc[17]) === expected ? undefined : issue('sscc.checkDigit', { found: sscc[17]!, expected }, '00');
}

function readField(di: string, value: string, issues: LabelIssue[]): ScanField {
  const known = identifiers[di];
  if (!known) {
    issues.push(issue('scan.unknownIdentifier', { di }, di));
    return { di, value };
  }
  const field: ScanField = { di, value, name: known.name };
  // Bosch sends every identifier, also the ones without content.
  if (value === '') return field;
  switch (known.kind) {
    case 'text':
      break;
    case 'number': {
      // The MAT label puts value, unit and three decimals into one field: 1200NAR000.
      const mat = /^(\d+)([A-Z]{3})(\d{3})$/.exec(value);
      if (mat) {
        field.number = Number(`${mat[1]}.${mat[3]}`);
        field.unit = mat[2]!;
        issues.push(issue('scan.deviation', { di }, di));
      } else if (/^\d+(?:[.,]\d+)?$/.test(value)) field.number = Number(value.replace(',', '.'));
      else issues.push(issue('scan.badNumber', { di, value }, di));
      break;
    }
    case 'quantityUnit': {
      // Bosch leaves the unit out.
      const m = /^(\d{1,8})([A-Z][A-Z0-9])?$/.exec(value);
      if (!m) { issues.push(issue('scan.badNumber', { di, value }, di)); break; }
      field.number = Number(m[1]);
      if (m[2]) field.unit = m[2];
      else issues.push(issue('scan.deviation', { di }, di));
      break;
    }
    case 'plate': {
      const plate = readPlate(di, value);
      if (plate) field.plate = plate;
      else issues.push(issue('plate.badCharacter', { chars: [...new Set(value)].filter((c) => !/[A-Z0-9]/.test(c)).join(' ') || value }, di));
      break;
    }
    default: {
      const { date, qualifier, deviation } = readDate(known.kind, value);
      if (!date) { issues.push(issue('scan.badDate', { di, value }, di)); break; }
      field.date = date;
      if (qualifier) field.qualifier = qualifier;
      if (deviation) issues.push(issue('scan.deviation', { di }, di));
    }
  }
  return field;
}

function readFields(parts: string[], issues: LabelIssue[]): ScanField[] {
  const fields: ScanField[] = [];
  for (const part of parts) {
    if (part === '') continue; // a separator after the last field is common
    const m = identifierForm.exec(part);
    if (m) fields.push(readField(m[1]!, m[2]!, issues));
    else {
      issues.push(issue('scan.noIdentifier', { value: part }));
      fields.push({ di: '', value: part });
    }
  }
  return fields;
}

const printable = (chars: string[]) => [...new Set(chars)].join(' ');

export function parseScan(raw: string): ScanResult {
  let text = clean(raw);
  const issues: LabelIssue[] = [];
  const result = (kind: ScanKind, fields: ScanField[]): ScanResult => ({ kind, raw, text, fields, issues });
  if (text === '') {
    issues.push(issue('scan.empty'));
    return result('unknown', []);
  }

  // ISO 15434. The MAT label has a variant with @ in place of all control characters, others may use other signs.
  const envelope = /^\[\)>([^0-9A-Za-z])(\d{2})([^0-9A-Za-z])/.exec(text);
  if (envelope) {
    const [head, record = '', format = '', group = ''] = envelope;
    if (record !== RS || group !== GS) {
      issues.push(issue('scan.substituteSeparators', { chars: printable([record, group].filter((c) => c > ' ')) || '␠' }));
      let body = text.slice(head.length);
      // The end is the record separator and one more sign, which is often the same one.
      const end = body.length - (body.endsWith(record + EOT) ? record.length + 1 : /^(.)\1$/s.test(body.slice(-2)) && body.endsWith(record) ? 2 : body.endsWith(record) ? 1 : 0);
      const closed = end < body.length;
      body = body.slice(0, end).split(group).join(GS);
      if (record !== group) body = body.split(record).join(RS);
      text = `[)>${RS}${format}${GS}${body}${closed ? RS + EOT : ''}`;
    }
    if (!text.endsWith(RS + EOT) && !text.endsWith(RS)) issues.push(issue('scan.trailerMissing'));
    if (format !== '06') {
      issues.push(issue('scan.format', { format }));
      return result('iso15434', []);
    }
    const body = text.slice(7).split(RS)[0]!.split(EOT)[0]!;
    return result('iso15434', readFields(body.split(GS), issues));
  }
  if (/^\[\)>/.test(text)) {
    issues.push(issue('scan.separatorsMissing'));
    return result('iso15434', []);
  }
  // Printable form of DIN 16598: a dot, then fields joined by ^, no trailer.
  if (/^\.\d{0,3}[A-Z]/.test(text)) {
    issues.push(issue('scan.substituteSeparators', { chars: '. ^' }));
    return result('iso15434', readFields(text.slice(1).split('^'), issues));
  }
  // The start of the message got lost, but the separators are there.
  if (text.includes(GS) && identifierForm.test(text) && !/^00\d{18}/.test(text)) {
    return result('iso15434', readFields(text.replace(/[\x1e\x04]+$/, '').split(GS), issues));
  }

  const sscc = /^\(00\)\s*(\d+)(?=\(|$)/.exec(text)?.[1] ?? /^\x1d?00(\d{18})(?:\x1d.*)?$/s.exec(text)?.[1];
  if (sscc !== undefined) {
    const bad = checkSscc(sscc);
    if (bad) issues.push(bad);
    return result('sscc', [{ di: '00', value: sscc, name: ssccName }]);
  }

  const m = identifierForm.exec(text);
  const known = m && identifiers[m[1]!];
  if (m && known && m[2] !== '') {
    if (known.legacy) issues.push(issue('scan.legacyIdentifier', { di: m[1]! }, m[1]!));
    const field = readField(m[1]!, m[2]!, issues);
    return result(known.kind === 'plate' && field.plate ? 'plate' : 'identifier', [field]);
  }
  issues.push(issue('scan.unknown'));
  return result('unknown', [{ di: '', value: text }]);
}

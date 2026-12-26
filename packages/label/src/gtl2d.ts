// Licence plate and 2D payload of the Global Transport Label (Odette LL08 v2.3, table 7).
import { issue } from './messages.ts';
import type { LabelData, LabelIssue, PackKind, PlateParts } from './types.ts';

export const RS = '\x1e';
export const GS = '\x1d';
export const EOT = '\x04';

export const plateIdentifier: Record<PackKind, '1J' | '5J' | '6J'> = { single: '1J', mixed: '5J', master: '6J' };
/** GTL limit, data identifier included. */
export const plateMaxLength = 22;
const gtlAgencies = ['UN', 'OD', 'LA'];

export interface LicencePlate {
  di: '1J' | '5J' | '6J';
  /** Agency, company and serial without the data identifier, as in GIN+ML of the DESADV. */
  value: string;
  /** Barcode content: data identifier and value. */
  data: string;
  /** Text under the bars. The spaces are only for reading, they are not encoded. */
  text: string;
  /** Has no error, may be printed. */
  valid: boolean;
  issues: LabelIssue[];
}

export function buildPlate(parts: PlateParts): LicencePlate {
  const { iac, companyId, serial } = parts;
  const di = plateIdentifier[parts.kind];
  const value = iac + companyId + serial;
  const issues: LabelIssue[] = [];
  const bad = [...new Set(value)].filter((ch) => !/[0-9A-Z]/.test(ch));
  if (bad.length) issues.push(issue('plate.badCharacter', { chars: bad.map((c) => (c === ' ' ? '␠' : c)).join(' ') }));
  if (!gtlAgencies.includes(iac)) issues.push(issue('plate.iacNotAllowed', { iac: iac || '-' }));
  if (!companyId) issues.push(issue('plate.companyMissing'));
  else if (iac === 'UN' && !/^\d{9}$/.test(companyId)) issues.push(issue('plate.dunsFormat', { companyId }));
  else if (iac === 'OD' && companyId.length !== 6 && companyId.length !== 4) issues.push(issue('plate.odLength', { length: companyId.length }));
  if (!serial) issues.push(issue('plate.serialMissing'));
  const length = di.length + value.length;
  if (length > plateMaxLength) issues.push(issue('plate.tooLong', { length, max: plateMaxLength }));
  else if (serial && !/^\d{9}$/.test(serial)) issues.push(issue('plate.serialShort'));
  return {
    di, value, data: di + value, text: [iac, companyId, serial].filter(Boolean).join(' '),
    valid: !issues.some((i) => i.severity === 'error'),
    issues: issues.map((i) => ({ ...i, field: 'plate' })),
  };
}

/** EDIFACT 6411 to ANSI X12 355. C62 and H87 (newer codes for "piece") are our addition to the list in LL08. */
const x12Units: Record<string, string> = { PCE: 'PC', C62: 'PC', H87: 'PC', KGM: 'KG', MTR: 'MR', LTR: 'C8', SET: 'ST', PR: 'PR' };
export const toX12Unit = (unit: string): string | undefined => x12Units[unit.toUpperCase()];

/** Weights on a GTL have no decimals, anything below 1 kg counts as 1. */
export const gtlWeight = (kg: number): string => String(Math.max(1, Math.round(kg)));

/** Plain decimal notation. Up to 6 decimals, no exponent, no thousands separator. */
export function plainNumber(n: number): string {
  const s = n.toFixed(6);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

const isoDate = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?$/;

export interface DateParts { y: string; m: string; d: string; hh?: string; mm?: string }

/** Splits an ISO date and refuses days that do not exist. */
export function dateParts(iso: string): DateParts | undefined {
  const [, y, m, d, hh, mm] = isoDate.exec(iso) ?? [];
  if (!y || !m || !d) return undefined;
  const day = new Date(Date.UTC(+y, +m - 1, +d));
  if (day.getUTCMonth() !== +m - 1 || day.getUTCDate() !== +d || +(hh ?? 0) > 23 || +(mm ?? 0) > 59) return undefined;
  return hh && mm ? { y, m, d, hh, mm } : { y, m, d };
}

export interface PayloadField { di: string; value: string }
export interface GtlPayload {
  /** The text for the Data Matrix, control characters included. */
  payload: string;
  fields: PayloadField[];
  issues: LabelIssue[];
}

/**
 * ISO 15434 format 06 payload in the field order of LL08. Fields without data are left out.
 * bwip-js recognises the envelope and shortens it to the Macro 06 codeword by itself.
 */
export function buildGtlPayload(data: LabelData): GtlPayload {
  const fields: PayloadField[] = [];
  const issues: LabelIssue[] = [];
  const add = (di: string, value: string | undefined) => {
    if (value === undefined || value === '') return;
    if (/[\x00-\x1f\x7f]/.test(value)) { issues.push(issue('payload.controlCharacter', { di }, di)); return; }
    if (/[^\x20-\x7e]/.test(value)) issues.push(issue('payload.nonAscii', { di }, di));
    fields.push({ di, value });
  };
  const date = (di: string, iso: string | undefined, form: (p: DateParts) => string) => {
    if (!iso) return;
    const p = dateParts(iso);
    if (p) add(di, form(p));
    else issues.push(issue('payload.badDate', { di, value: iso }, di));
  };
  const number = (di: string, n: number | undefined, form: (n: number) => string) => {
    if (n === undefined) return;
    if (Number.isFinite(n) && n >= 0) add(di, form(n));
    else issues.push(issue('payload.badQuantity', { di, value: n }, di));
  };
  const mixed = data.plate?.kind === 'mixed';

  add('12P', 'GTL3');
  add('9K', '01');
  add('3L', data.shipFromId);
  add('4L', data.originCountry);
  add('8V', data.shipToId);
  add('2L', data.unloadingPoint);
  add('20L', data.internalDestination);
  add('22L', data.pointOfUse);
  add('V', data.supplierNo);
  add('2S', data.deliveryNoteNo);
  add('23L', data.routing);
  // 132 is the estimated arrival, which is what the field is called on the label.
  date('8D', data.eta, (p) => `${p.y}${p.m}${p.d}${p.hh ?? '00'}${p.mm ?? '00'}${data.etaQualifier ?? '132'}`);
  if (!mixed) {
    number('Q', data.quantity, plainNumber);
    if (data.quantity !== undefined && data.unit) {
      const unit = toX12Unit(data.unit);
      if (unit) add('3Q', unit);
      else issues.push(issue('payload.unitUnknown', { unit: data.unit }, '3Q'));
    }
  }
  number('2Q', data.grossWeightKg, gtlWeight);
  if (!mixed) add('P', data.customerPartNo);
  if (data.plate) {
    const plate = buildPlate(data.plate);
    issues.push(...plate.issues);
    if (plate.valid) add(plate.di, plate.value);
  }
  add('B', data.packageType);
  // LL08 shows the expiry date with a time. A plain day is valid until its end.
  date('14D', data.expiryDate, (p) => `${p.y}${p.m}${p.d}${p.hh ?? '23'}${p.mm ?? '59'}`);
  date('16D', data.productionDate, (p) => `${p.y}${p.m}${p.d}`);
  add('1T', data.batch);
  add('20P', data.hardwareVersion);
  add('21P', data.softwareVersion);
  add('2P', data.engineeringChange);

  return { payload: `[)>${RS}06${GS}${fields.map((f) => f.di + f.value).join(GS)}${RS}${EOT}`, fields, issues };
}

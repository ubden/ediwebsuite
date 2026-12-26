/** Types and small helpers shared by every format. */

export type Lang = 'tr' | 'en' | 'de';
export const langs: readonly Lang[] = ['tr', 'en', 'de'];
export interface L10n { tr: string; en: string; de: string }

/** 'Türkçe|English|Deutsch' -> L10n. One value is used for all three languages. */
export function l(text: string): L10n {
  const [tr = '', en, de] = text.split('|');
  return { tr, en: en ?? tr, de: de ?? en ?? tr };
}

export type Severity = 'error' | 'warning' | 'info';

export interface Issue {
  severity: Severity;
  /** Stable code, text comes from issueText(). */
  code: string;
  params?: Record<string, string | number>;
  /** 1-based record or segment number in the file. */
  line?: number;
  /** Key of the field inside the line. */
  field?: string;
}

/** Format independent view of a file, one entry per record or segment. */
export interface ExplainedField {
  key: string;
  label: L10n;
  raw: string;
  /** Formatted value such as 2026-01-31 or 1200.000 */
  display?: string;
  /** Meaning of a code. */
  meaning?: L10n;
  /** 1-based column, only for fixed length formats. */
  start?: number;
  length?: number;
}
export interface ExplainedLine {
  line: number;
  tag: string;
  title: L10n;
  depth: number;
  raw: string;
  group?: string;
  fields: ExplainedField[];
}

export interface Party {
  /** Code used by the partner. */
  id?: string;
  duns?: string;
  vatId?: string;
  name?: string;
  street?: string;
  city?: string;
  zip?: string;
  country?: string;
}

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

export function isoDate(y: number, m: number, d: number): string | undefined {
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return undefined;
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

/** Two digit years: 80-99 are 19xx, the rest 20xx. */
export const fullYear = (yy: number): number => (yy >= 80 ? 1900 + yy : 2000 + yy);

export function parseYYMMDD(v: string): string | undefined {
  if (!/^\d{6}$/.test(v)) return undefined;
  return isoDate(fullYear(Number(v.slice(0, 2))), Number(v.slice(2, 4)), Number(v.slice(4, 6)));
}
export function parseCCYYMMDD(v: string): string | undefined {
  if (!/^\d{8}$/.test(v)) return undefined;
  return isoDate(Number(v.slice(0, 4)), Number(v.slice(4, 6)), Number(v.slice(6, 8)));
}
export function parseHHMM(v: string): string | undefined {
  if (!/^\d{4}$/.test(v)) return undefined;
  const h = Number(v.slice(0, 2)); const m = Number(v.slice(2, 4));
  return h < 24 && m < 60 ? `${v.slice(0, 2)}:${v.slice(2, 4)}` : undefined;
}

export const toYYMMDD = (iso: string): string => iso.slice(2, 4) + iso.slice(5, 7) + iso.slice(8, 10);
export const toCCYYMMDD = (iso: string): string => iso.slice(0, 4) + iso.slice(5, 7) + iso.slice(8, 10);
export const toHHMM = (time: string | undefined): string => (time ?? '').replace(':', '').slice(0, 4);

export function addDays(iso: string, days: number): string {
  const t = new Date(`${iso}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}

/** 'iso' = ISO 8601 week. 'first-jan' = week 1 holds 1 January, as the D.96A directory words it. */
export type WeekRule = 'iso' | 'first-jan';

export function weekRange(year: number, week: number, rule: WeekRule = 'iso'): { from: string; to: string } | undefined {
  if (week < 1 || week > 53) return undefined;
  const anchor = new Date(Date.UTC(year, 0, rule === 'iso' ? 4 : 1));
  const monday = (anchor.getUTCDay() + 6) % 7;
  anchor.setUTCDate(anchor.getUTCDate() - monday + (week - 1) * 7);
  const from = anchor.toISOString().slice(0, 10);
  return { from, to: addDays(from, 6) };
}

export function monthRange(year: number, month: number): { from: string; to: string } | undefined {
  const from = isoDate(year, month, 1);
  if (!from) return undefined;
  return { from, to: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) };
}

export function isoWeek(iso: string): { year: number; week: number } {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 3 - ((d.getUTCDay() + 6) % 7));
  const year = d.getUTCFullYear();
  const first = new Date(Date.UTC(year, 0, 4));
  const week = 1 + Math.round(((d.getTime() - first.getTime()) / 86_400_000 - 3 + ((first.getUTCDay() + 6) % 7)) / 7);
  return { year, week };
}

/** Rounds to 3 decimals, enough for every quantity in the supported messages. */
export const round3 = (n: number): number => Math.round((n + Number.EPSILON) * 1000) / 1000;
export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export function textOf(v: string | L10n, lang: Lang): string {
  return typeof v === 'string' ? v : v[lang];
}

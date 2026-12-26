/**
 * Texts live next to where they are used, as 'Türkçe|English|Deutsch'. `{name}` is replaced by a parameter,
 * `{n?part:parts}` picks a form by number (Turkish does not need it).
 */
import type { L10n, Lang } from '@webedi/core';

const known: readonly Lang[] = ['tr', 'en', 'de'];
export const languages: { id: Lang; name: string }[] = [{ id: 'tr', name: 'Türkçe' }, { id: 'en', name: 'English' }, { id: 'de', name: 'Deutsch' }];
const stored = localStorage.getItem('lang'); const browser = navigator.language.slice(0, 2);
let current: Lang = known.find((x) => x === stored) ?? known.find((x) => x === browser) ?? 'tr';
const listeners = new Set<() => void>();
document.documentElement.lang = current;

export const getLang = (): Lang => current;
export function setLang(lang: Lang): void {
  if (lang === current) return;
  current = lang; localStorage.setItem('lang', lang); document.documentElement.lang = lang;
  for (const f of listeners) f();
}
export const onLang = (f: () => void): (() => void) => { listeners.add(f); return () => listeners.delete(f); };

const cache = new Map<string, string[]>();
export type Params = Record<string, string | number | undefined>;
export function t(text: string | L10n, params?: Params): string {
  let s: string;
  if (typeof text === 'string') {
    let parts = cache.get(text);
    if (!parts) cache.set(text, (parts = text.split('|')));
    s = parts[known.indexOf(current)] ?? parts[1] ?? parts[0]!;
  } else s = text[current];
  if (!params) return s;
  return s.replace(/\{(\w+)(?:\?([^:}]*):([^}]*))?\}/g, (_, k: string, one?: string, many?: string) => {
    const v = params[k];
    if (one !== undefined) return Number(v) === 1 ? one : many!;
    return typeof v === 'number' ? num(v) : v ?? '';
  });
}

const locale = { tr: 'tr-TR', en: 'en-GB', de: 'de-DE' } as const;
export const num = (v: number | undefined | null, digits = 3): string => (v === undefined || v === null || Number.isNaN(v) ? '' : v.toLocaleString(locale[current], { maximumFractionDigits: digits }));
/** Two decimals at least, more when the price has them. */
export const price = (v: number | undefined): string => (v === undefined ? '' : v.toLocaleString(locale[current], { minimumFractionDigits: 2, maximumFractionDigits: 5 }));
export const signed = (v: number): string => (v > 0 ? `+${num(v)}` : num(v));
export const money = (v: number, currency: string): string => { try { return v.toLocaleString(locale[current], { style: 'currency', currency }); } catch { return `${num(v, 2)} ${currency}`; } };
/** ISO date or time stamp to a short date. Business dates have no time zone, so only the text is used. */
export function date(iso: string | undefined | null, o: { year?: boolean; weekday?: boolean } = {}): string {
  if (!iso) return '';
  const d = iso.length === 10 ? new Date(`${iso}T12:00:00`) : new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  if (current === 'en') return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', ...(o.year === false ? {} : { year: 'numeric' }), ...(o.weekday ? { weekday: 'short' } : {}) });
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${two(d.getDate())}.${two(d.getMonth() + 1)}.${o.year === false ? '' : d.getFullYear()}${o.weekday ? ` ${d.toLocaleDateString(locale[current], { weekday: 'short' })}` : ''}`;
}
export const dateTime = (iso: string | undefined | null): string => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const today = d.toDateString() === new Date().toDateString(); const time = d.toLocaleTimeString(locale[current], { hour: '2-digit', minute: '2-digit' });
  return today ? time : `${date(iso, { year: d.getFullYear() !== new Date().getFullYear() })} ${time}`;
};
export const size = (bytes: number): string => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${num(bytes / 1024, 1)} KB` : `${num(bytes / 1024 / 1024, 1)} MB`);
export const collator = (): Intl.Collator => new Intl.Collator(locale[current], { numeric: true, sensitivity: 'base' });

/** Master data from a table (CSV or Excel). The browser reads the file, the rows are checked here. */
import { checkForm, formDefaults } from '@webedi/core';
import type { Field, FormValues, L10n } from '@webedi/core';
import { audit } from './context.ts';
import type { Actor, Ctx } from './context.ts';
import { formFor, rowsOf, saveRow } from './master.ts';
import type { MasterTable } from './master.ts';
import { UserError, errorText } from './texts.ts';

export type ImportTable = Exclude<MasterTable, 'connections'>;
export interface ImportResult { created: number; updated: number; same: number; errors: { row: number; field: string; text: L10n }[] }

/** "1.234,5", "1,234.5" and "1234.5" all become 1234.5. */
export function readNumber(raw: string): number {
  let s = raw.replace(/[\s\u00a0']/g, '');
  const comma = s.lastIndexOf(','); const dot = s.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) s = comma > dot ? s.replaceAll('.', '').replace(',', '.') : s.replaceAll(',', '');
  else if (comma >= 0) s = s.indexOf(',') === comma ? s.replace(',', '.') : s.replaceAll(',', '');
  else if (dot >= 0 && s.indexOf('.') !== dot) s = s.replaceAll('.', '');
  return s === '' ? NaN : Number(s);
}
const yes = new Set(['1', 'x', 'true', 'yes', 'ja', 'evet', 'e', 'j', 'y', 'wahr', 'doğru']);

const unknown = (what: string): L10n => ({ tr: `"${what}" bulunamadı.`, en: `"${what}" was not found.`, de: `„${what}“ wurde nicht gefunden.` });
const noNumber = (what: string): L10n => ({ tr: `"${what}" bir sayı değil.`, en: `"${what}" is not a number.`, de: `„${what}“ ist keine Zahl.` });

export function importRows(ctx: Ctx, actor: Actor, table: ImportTable, rows: readonly Record<string, string>[], dryRun: boolean, partnerId?: number): ImportResult {
  const form = formFor(table, {}); const out: ImportResult = { created: 0, updated: 0, same: 0, errors: [] };
  const partners = new Map<string, number>(); const packs = new Map<string, number>();
  for (const p of rowsOf(ctx, 'partners')) for (const k of [p.data.name, p.data.customerId, p.data.duns]) if (k) partners.set(k.trim().toLocaleLowerCase('tr'), p.id);
  for (const p of rowsOf(ctx, 'packagings')) for (const k of [p.data.customerCode, p.data.supplierCode]) if (k && !packs.has(k.trim().toLowerCase())) packs.set(k.trim().toLowerCase(), p.id);
  const keyOf = (v: FormValues): string => (table === 'partners' ? String(v.name).toLocaleLowerCase('tr') : table === 'plants' ? `${v.partnerId}|${v.code}` : table === 'packagings' ? `${v.partnerId ?? ''}|${v.customerCode}` : `${v.partnerId}|${v.plant ?? ''}|${v.customerPart}`);
  const old = new Map(rowsOf(ctx, table).map((r) => [keyOf(r.data as unknown as FormValues), r]));

  /** The value of one cell. `undefined` leaves the field alone. */
  const cell = (f: Field, raw: string): { value?: unknown; error?: L10n } => {
    const text = raw.trim();
    if (text === '') return {};
    switch (f.kind) {
      case 'number': { const n = readNumber(text); return Number.isFinite(n) ? { value: n } : { error: noNumber(text) }; }
      case 'switch': return { value: yes.has(text.toLowerCase()) };
      case 'lines': return { value: text.split(/[;\n]/).map((x) => x.trim()).filter(Boolean) };
      case 'ref': { const id = (f.ref === 'packaging' ? packs.get(text.toLowerCase()) : partners.get(text.toLocaleLowerCase('tr'))); return id === undefined ? { error: unknown(text) } : { value: id }; }
      case 'select': { const o = f.options?.find((x) => x.value.toLowerCase() === text.toLowerCase() || Object.values(x.label).some((l) => l.toLowerCase() === text.toLowerCase())); return o ? { value: o.value } : { error: unknown(text) }; }
      default: return { value: f.keepBlanks ? raw : f.upper ? text.toUpperCase() : text };
    }
  };
  const work = (): void => rows.forEach((r, i) => {
    const row = i + 2; const values: FormValues = {}; let bad = false;
    for (const f of form.fields) {
      const raw = r[f.name]; if (raw === undefined) continue;
      const c = cell(f, raw);
      if (c.error) { out.errors.push({ row, field: f.name, text: c.error }); bad = true; } else if (c.value !== undefined) values[f.name] = c.value;
    }
    if (values.partnerId === undefined && partnerId !== undefined && form.fields.some((f) => f.name === 'partnerId')) values.partnerId = partnerId;
    if (bad) return;
    const known = old.get(keyOf(values)); const before = known?.data as unknown as FormValues | undefined;
    const next = { ...before, ...values }; const checked = checkForm(form, known ? next : { ...formDefaults(form), ...next }); const errors = Object.entries(checked.errors);
    if (errors.length > 0) { for (const [field, e] of errors) out.errors.push({ row, field, text: errorText(e.code, e.params) }); return; }
    if (before && Object.entries(values).every(([k, v]) => JSON.stringify(before[k]) === JSON.stringify(v))) { out.same++; return; }
    if (!dryRun) { try { const saved = saveRow(ctx, actor, table, known?.id, next); old.set(keyOf(next), saved as never); } catch (e) { if (!(e instanceof UserError)) throw e; out.errors.push({ row, field: '', text: Object.values(e.fields ?? {})[0] ?? e.text ?? errorText(e.code, e.params) }); return; } }
    else old.set(keyOf(next), { id: known?.id ?? 0, data: next } as never);
    if (known) out.updated++; else out.created++;
  });
  if (dryRun) work(); else ctx.db.tx(work);
  if (!dryRun) audit(ctx, actor, 'import', table, undefined, `+${out.created} ~${out.updated} !${out.errors.length}`);
  return { ...out, errors: out.errors.slice(0, 500) };
}

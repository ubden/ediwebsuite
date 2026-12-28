/**
 * Forms are data. Settings, partners and connections are described once with this small language, the server checks values
 * with it and the user interface draws the form from it. A new setting needs no new screen.
 */
import type { L10n } from './common.ts';

export type FieldKind =
  | 'text' | 'area' | 'number' | 'switch' | 'select' | 'multi' | 'date' | 'time'
  /** Text list, one entry per line. */
  | 'lines'
  /** Stored encrypted, never sent back to the browser. */
  | 'secret' | 'secret-area'
  /** Id of another record, see `ref`. */
  | 'ref' | 'refs'
  /** Rows with the fields in `fields`. */
  | 'list';

export type RefKind = 'partner' | 'plant' | 'connection' | 'own-certificate' | 'partner-certificate' | 'trusted-certificate' | 'packaging' | 'part' | 'range';

export interface FieldOption { value: string; label: L10n }
export interface Field {
  name: string;
  kind: FieldKind;
  label: L10n;
  help?: L10n;
  section: string;
  required?: boolean;
  /** Longest text, or largest number. */
  max?: number;
  min?: number;
  integer?: boolean;
  /** Regular expression for the whole value. */
  pattern?: string;
  patternHelp?: L10n;
  options?: FieldOption[];
  ref?: RefKind;
  fields?: Field[];
  default?: unknown;
  placeholder?: string;
  unit?: string;
  upper?: boolean;
  /** Blanks at the start and end are part of the value. */
  keepBlanks?: boolean;
  /** Code or number, drawn in a fixed width font. */
  code?: boolean;
  /** Hidden behind "more settings". */
  advanced?: boolean;
  /** Half of the row. */
  half?: boolean;
  /** Shown only when all of these fields have one of the values. A list holds alternatives. */
  showIf?: Record<string, readonly unknown[]> | readonly Record<string, readonly unknown[]>[];
}
export interface FormSection { id: string; title: L10n; help?: L10n }
export interface Form { id: string; title: L10n; sections: FormSection[]; fields: Field[] }

export type FormValues = Record<string, unknown>;
export interface FormError { code: string; params?: Record<string, string | number> }

/** What the browser gets and sends back for a secret that is already stored. */
export const keptSecret = '\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022';

/** A value that was never given counts as switched off or blank. New records start with the defaults, see formDefaults. */
export const isVisible = (f: Field, values: FormValues): boolean =>
  [f.showIf ?? {}].flat().some((one) => Object.entries(one).every(([name, allowed]) => allowed.includes(values[name] ?? false)));

export const formDefaults = (form: Pick<Form, 'fields'>): FormValues =>
  Object.fromEntries(form.fields.filter((f) => f.default !== undefined).map((f) => [f.name, structuredClone(f.default)]));

const empty = (v: unknown): boolean => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

function checkValue(f: Field, input: unknown, path: string, errors: Record<string, FormError>): unknown {
  const fail = (code: string, params?: FormError['params']): undefined => { errors[path] = { code, ...(params ? { params } : {}) }; return undefined; };
  switch (f.kind) {
    case 'switch': return input === true || input === 'true' || input === 1;
    case 'number': case 'ref': {
      const n = typeof input === 'number' ? input : Number(String(input).trim().replace(',', '.'));
      if (!Number.isFinite(n)) return fail('form.number');
      if ((f.integer || f.kind === 'ref') && !Number.isInteger(n)) return fail('form.integer');
      if (f.min !== undefined && n < f.min) return fail('form.min', { min: f.min });
      if (f.max !== undefined && n > f.max) return fail('form.max', { max: f.max });
      return n;
    }
    case 'refs': {
      const list = (Array.isArray(input) ? input : [input]).map(Number);
      return list.every(Number.isInteger) ? list : fail('form.option');
    }
    case 'multi': {
      const list = (Array.isArray(input) ? input : [input]).map(String);
      return list.every((x) => f.options?.some((o) => o.value === x)) ? list : fail('form.option');
    }
    case 'list': {
      if (!Array.isArray(input)) return fail('form.option');
      return input.map((row, i) => checkFields(f.fields ?? [], (row ?? {}) as FormValues, `${path}.${i}.`, errors));
    }
    case 'lines': {
      const list = (Array.isArray(input) ? input.map(String) : String(input).split(/\r?\n/)).map((x) => x.trim()).filter((x) => x !== '');
      return list.length > 0 ? list : undefined;
    }
    default: {
      let s = String(input);
      if (!f.keepBlanks && f.kind !== 'secret') s = s.trim();
      if (f.upper) s = s.toUpperCase();
      if (s === '') return undefined;
      if (f.kind === 'select' && !f.options?.some((o) => o.value === s)) return fail('form.option');
      if (s === keptSecret && (f.kind === 'secret' || f.kind === 'secret-area')) return s;
      if (f.max !== undefined && s.length > f.max) return fail('form.too-long', { max: f.max });
      if (f.min !== undefined && s.length < f.min) return fail('form.too-short', { min: f.min });
      if (f.pattern && s !== keptSecret && !new RegExp(`^(?:${f.pattern})$`, 'u').test(s)) return fail('form.pattern');
      if (f.kind === 'date' && !/^\d{4}-\d\d-\d\d$/.test(s)) return fail('form.pattern');
      return s;
    }
  }
}

function checkFields(fields: readonly Field[], values: FormValues, prefix: string, errors: Record<string, FormError>): FormValues {
  const out: FormValues = {};
  for (const f of fields) {
    if (!isVisible(f, values)) continue;
    const input = values[f.name]; const path = prefix + f.name;
    const value = empty(input) ? undefined : checkValue(f, input, path, errors);
    if (empty(value) && !errors[path]) {
      if (f.required) errors[path] = { code: 'form.required' };
      continue;
    }
    if (value !== undefined) out[f.name] = value;
  }
  return out;
}

/** Cleans the values of a form. Unknown and hidden fields are dropped. */
export function checkForm(form: Pick<Form, 'fields'>, values: FormValues): { values: FormValues; errors: Record<string, FormError> } {
  const errors: Record<string, FormError> = {};
  return { values: checkFields(form.fields, values, '', errors), errors };
}

/** Draws a form from its description. The server checks the values with the same description. */
import { formDefaults, isVisible, keptSecret } from '@webedi/core';
import type { Field, Form, FormValues, L10n } from '@webedi/core';
import clsx from 'clsx';
import { Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { t } from '../i18n.ts';
import { Button, More } from '../ui/kit.tsx';
import { useRefs } from './refs.ts';

export type Errors = Record<string, L10n> | undefined;
interface FieldProps { field: Field; value: unknown; onChange: (v: unknown) => void; error?: L10n | undefined; errors?: Errors; path?: string; disabled?: boolean | undefined }

function RefInput({ field, value, onChange, id, disabled, invalid }: FieldProps & { id: string; invalid: boolean }) {
  const options = useRefs(field.ref);
  if (field.kind === 'refs') {
    const list = Array.isArray(value) ? (value as number[]) : [];
    if (options?.length === 0) return <p className="py-1.5 text-muted">{t('Henüz kayıt yok.|Nothing on file yet.|Noch nichts vorhanden.')}</p>;
    return (
      <div className="flex flex-col gap-1 rounded-md border border-line-strong px-2.5 py-2" id={id}>
        {options?.map((o) => (
          <label key={o.id} className="flex items-center gap-2"><input type="checkbox" className="check" disabled={disabled} checked={list.includes(o.id)} onChange={(e) => onChange(e.target.checked ? [...list, o.id] : list.filter((x) => x !== o.id))} />{o.label}{o.hint && <span className="text-muted">{o.hint}</span>}</label>
        ))}
      </div>
    );
  }
  return (
    <select id={id} className="input" value={typeof value === 'number' ? value : ''} disabled={disabled || !options} aria-invalid={invalid} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}>
      <option value="">{field.required ? t('Seçin|Choose|Auswählen') : '–'}</option>
      {options?.map((o) => <option key={o.id} value={o.id}>{o.label}{o.hint ? ` (${o.hint})` : ''}</option>)}
    </select>
  );
}

export function FieldInput(p: FieldProps) {
  const { field: f, value, onChange, error, disabled } = p;
  const id = useId(); const [show, setShow] = useState(false); const [touched, setTouched] = useState(false);
  const invalid = error !== undefined;
  const text = value === undefined || value === null ? '' : String(value);
  const common = { id, disabled, 'aria-invalid': invalid, 'aria-describedby': f.help || error ? `${id}-h` : undefined, placeholder: f.placeholder } as const;
  const change = (v: string): void => onChange(v === '' ? undefined : f.upper ? v.toUpperCase() : v);
  let input: ReactNode;
  switch (f.kind) {
    case 'switch':
      return (
        <div className={clsx('flex flex-col justify-center', !f.half && 'sm:col-span-2')}>
          <label className="flex items-start gap-2.5 py-1.5"><input type="checkbox" className="check mt-0.5" {...common} checked={value === true} onChange={(e) => onChange(e.target.checked)} /><span>{t(f.label)}</span></label>
          <Help id={`${id}-h`} field={f} error={error} indent />
        </div>
      );
    case 'area': input = <textarea className="input" {...common} rows={3} value={text} onChange={(e) => change(e.target.value)} />; break;
    case 'lines': input = <textarea className="input code" {...common} rows={Math.min(6, Math.max(2, (Array.isArray(value) ? value.length : 1) + 1))} defaultValue={Array.isArray(value) ? value.join('\n') : ''} onChange={(e) => { const list = e.target.value.split('\n').map((x) => x.trim()).filter(Boolean); onChange(list.length > 0 ? list : undefined); }} />; break;
    case 'secret-area': input = <textarea className="input code" {...common} rows={4} value={text === keptSecret ? '' : text} placeholder={text === keptSecret ? `${keptSecret} ${t('kayıtlı|stored|gespeichert')}` : f.placeholder} onChange={(e) => change(e.target.value === '' && !touched ? keptSecret : e.target.value)} onFocus={() => setTouched(true)} />; break;
    case 'secret': input = (
      <div className="relative">
        <input className="input pr-9!" type={show ? 'text' : 'password'} autoComplete="new-password" {...common} value={text} onFocus={(e) => { if (text === keptSecret) e.target.select(); }} onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value.replaceAll('•', ''))} />
        {text !== keptSecret && <button type="button" className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-1 text-muted hover:bg-sunken" onClick={() => setShow(!show)} aria-label={show ? t('Gizle|Hide|Verbergen') : t('Göster|Show|Anzeigen')}>{show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}</button>}
      </div>
    ); break;
    case 'select': input = (
      <select className="input" {...common} value={text} onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}>
        {(!f.required && f.default === undefined) || text === '' ? <option value="">–</option> : null}
        {f.options?.map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
      </select>
    ); break;
    case 'multi': { const list = Array.isArray(value) ? (value as string[]) : []; input = (
      <div className="flex flex-col gap-1.5 py-1" id={id}>{f.options?.map((o) => <label key={o.value} className="flex items-center gap-2"><input type="checkbox" className="check" disabled={disabled} checked={list.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...list, o.value] : list.filter((x) => x !== o.value))} />{t(o.label)}</label>)}</div>
    ); break; }
    case 'ref': case 'refs': input = <RefInput {...p} id={id} invalid={invalid} />; break;
    case 'list': input = <ListInput {...p} />; break;
    case 'date': case 'time': input = <input className="input" type={f.kind} {...common} value={text} onChange={(e) => change(e.target.value)} />; break;
    case 'number': input = (
      <div className="relative"><input className="input num" type="text" inputMode={f.integer ? 'numeric' : 'decimal'} autoComplete="off" {...common} style={f.unit ? { paddingRight: '3.6rem' } : undefined} value={text} onChange={(e) => { const v = e.target.value.trim(); onChange(v === '' ? undefined : v); }} />
        {f.unit && <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-muted">{t(f.unit)}</span>}</div>
    ); break;
    default: input = <input className={clsx('input', f.code && 'code')} type="text" autoComplete="off" spellCheck={false} maxLength={f.max} {...common} value={text} onChange={(e) => change(e.target.value)} />;
  }
  return (
    <div className={clsx('min-w-0', (!f.half || f.kind === 'list') && 'sm:col-span-2')}>
      <label htmlFor={id} className="mb-1 block font-medium">{t(f.label)}{f.required && <span className="text-err" aria-hidden> *</span>}</label>
      {input}
      <Help id={`${id}-h`} field={f} error={error} />
    </div>
  );
}
function Help({ id, field: f, error, indent }: { id: string; field: Field; error?: L10n | undefined; indent?: boolean }) {
  if (!error && !f.help) return null;
  return <p id={id} className={clsx('mt-1 text-[0.92rem]', indent && 'ml-6.5 mt-0!', error ? 'font-medium text-err' : 'text-muted')}>{t(error ?? f.help!)}</p>;
}
function ListInput({ field: f, value, onChange, errors, path = f.name, disabled }: FieldProps) {
  const rows = Array.isArray(value) ? (value as FormValues[]) : [];
  return (
    <div className="flex flex-col gap-2.5">
      {rows.map((row, i) => (
        <div key={i} className="relative rounded-md border border-line-strong p-3 pr-12">
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
            {f.fields?.filter((x) => isVisible(x, row)).map((x) => <FieldInput key={x.name} field={x} value={row[x.name]} disabled={disabled} error={errors?.[`${path}.${i}.${x.name}`]} onChange={(v) => onChange(rows.map((r, n) => (n === i ? { ...r, [x.name]: v } : r)))} />)}
          </div>
          <Button small look="ghost" icon={Trash2} className="absolute! top-2 right-2" disabled={disabled} aria-label={t('Satırı sil|Remove row|Zeile löschen')} onClick={() => onChange(rows.filter((_, n) => n !== i))} />
        </div>
      ))}
      <div><Button small icon={Plus} disabled={disabled} onClick={() => onChange([...rows, formDefaults({ fields: f.fields ?? [] })])}>{t('Satır ekle|Add row|Zeile hinzufügen')}</Button></div>
    </div>
  );
}

export interface SchemaFormProps { form: Form; values: FormValues; onChange: (v: FormValues) => void; errors?: Errors; disabled?: boolean | undefined; /** Only these sections. */ only?: readonly string[]; plain?: boolean; hide?: readonly string[]; extra?: Partial<Record<string, ReactNode>> }
export function SchemaForm({ form, values, onChange, errors, disabled, only, plain, hide, extra }: SchemaFormProps) {
  const field = (f: Field): ReactNode => <FieldInput key={f.name} field={f} value={values[f.name]} error={errors?.[f.name]} errors={errors} disabled={disabled} onChange={(v) => onChange({ ...values, [f.name]: v })} />;
  const grid = 'grid gap-x-4 gap-y-3.5 sm:grid-cols-2';
  return (
    <div className="flex flex-col gap-4">
      {form.sections.filter((s) => !only || only.includes(s.id)).map((s) => {
        const visible = form.fields.filter((f) => f.section === s.id && !hide?.includes(f.name) && isVisible(f, values));
        if (visible.length === 0) return null;
        const basic = visible.filter((f) => !f.advanced); const more = visible.filter((f) => f.advanced);
        const body = (<>
          {basic.length > 0 && <div className={grid}>{basic.map(field)}</div>}
          {more.length > 0 && <div className={basic.length > 0 ? 'mt-3' : ''}><More label={t('Ayrıntılı ayarlar|More settings|Weitere Einstellungen')} open={more.some((f) => errors?.[f.name])}><div className={grid}>{more.map(field)}</div></More></div>}
          {extra?.[s.id]}
        </>);
        if (plain) return <div key={s.id}>{body}</div>;
        return (
          <section key={s.id} className="grid gap-x-8 gap-y-3 rounded-lg border border-line bg-surface p-4 shadow-card sm:p-5 lg:grid-cols-[15rem_1fr]">
            <div><h2 className="text-[1.08rem] font-semibold">{t(s.title)}</h2>{s.help && <p className="mt-1 text-[0.95rem] text-muted">{t(s.help)}</p>}</div>
            <div className="min-w-0">{body}</div>
          </section>
        );
      })}
    </div>
  );
}

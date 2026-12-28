/** The building blocks of every screen. */
import type { Issue, L10n } from '@webedi/core';
import { issueText } from '@webedi/core';
import clsx from 'clsx';
import { ArrowLeft, ChevronDown, CircleAlert, CircleCheck, Info, LoaderCircle, Search, TriangleAlert, X } from 'lucide-react';
import { AlertDialog, Dialog as RDialog, DropdownMenu, Popover, Tabs as RTabs } from 'radix-ui';
import { useEffect, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, ComponentType, InputHTMLAttributes, ReactNode, SVGProps } from 'react';
import { Link } from 'react-router';
import type { UseQueryResult } from '@tanstack/react-query';
import { ApiError } from '../api.ts';
import { getLang, t } from '../i18n.ts';

export type Icon = ComponentType<SVGProps<SVGSVGElement>>;
export type Tone = 'plain' | 'brand' | 'ok' | 'warn' | 'err';

// ------------------------------------------------------------ buttons

type Look = 'primary' | 'secondary' | 'ghost' | 'danger';
const looks: Record<Look, string> = {
  primary: 'bg-brand text-brand-ink hover:bg-brand-hover border-transparent', secondary: 'bg-surface text-ink border-line-strong hover:bg-sunken',
  ghost: 'border-transparent text-ink hover:bg-brand-soft', danger: 'bg-surface text-err border-line-strong hover:bg-err-soft',
};
export const buttonClass = (look: Look = 'secondary', small = false): string =>
  clsx('inline-flex items-center justify-center gap-1.5 rounded-md border font-medium whitespace-nowrap select-none disabled:opacity-50', small ? 'min-h-7.5 px-2 text-[0.93rem]' : 'min-h-9 px-3', looks[look]);
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> { look?: Look; small?: boolean; icon?: Icon; busy?: boolean | undefined }
export function Button({ look = 'secondary', small, icon: I, busy, className, children, disabled, type = 'button', ...rest }: ButtonProps) {
  return (
    <button type={type} disabled={disabled || busy} className={clsx(buttonClass(look, small), !children && (small ? 'w-7.5 px-0!' : 'w-9 px-0!'), className)} {...rest}>
      {busy ? <LoaderCircle className="size-4 animate-[spin_800ms_linear_infinite]" /> : I ? <I className="size-4 shrink-0" /> : null}{children}
    </button>
  );
}
export function LinkButton({ to, look, small, icon: I, children }: { to: string; look?: Look; small?: boolean; icon?: Icon; children: ReactNode }) {
  return <Link to={to} className={buttonClass(look, small)}>{I && <I className="size-4 shrink-0" />}{children}</Link>;
}
export function DownloadButton({ href, icon: I, children, small, look, open }: { href: string; icon?: Icon; children: ReactNode; small?: boolean; look?: Look; open?: boolean }) {
  return <a href={href} className={buttonClass(look, small)} {...(open ? { target: '_blank', rel: 'noreferrer' } : { download: '' })}>{I && <I className="size-4 shrink-0" />}{children}</a>;
}
export interface MenuItem { label: string; icon?: Icon; onSelect?: () => void; danger?: boolean; disabled?: boolean; href?: string }
export function Menu({ trigger, items, align = 'end' }: { trigger: ReactNode; items: (MenuItem | null | false | undefined)[]; align?: 'start' | 'end' }) {
  const row = 'flex w-full items-center gap-2 rounded px-2.5 py-1.5 outline-none data-highlighted:bg-brand-soft data-disabled:opacity-45';
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align={align} sideOffset={4} className="rise z-60 min-w-48 rounded-lg border border-line-strong bg-surface p-1 shadow-card">
          {items.filter((i) => i !== false && i !== undefined).map((i, n) => (i === null ? <DropdownMenu.Separator key={n} className="my-1 h-px bg-line" /> : (
            <DropdownMenu.Item key={i.label} disabled={i.disabled ?? false} onSelect={i.onSelect} className={clsx(row, 'cursor-pointer', i.danger && 'text-err')} asChild={Boolean(i.href)}>
              {i.href ? <a href={i.href} target="_blank" rel="noreferrer">{i.icon && <i.icon className="size-4 opacity-75" />}{i.label}</a> : <>{i.icon && <i.icon className="size-4 opacity-75" />}{i.label}</>}
            </DropdownMenu.Item>
          )))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

// ------------------------------------------------------------ layout

export function Page({ title, tab, back, actions, children, wide, sub }: { title: ReactNode; /** Name of the browser tab, when the title is not plain text. */ tab?: string; back?: string; actions?: ReactNode; children: ReactNode; wide?: boolean; sub?: ReactNode }) {
  const name = tab ?? (typeof title === 'string' ? title : undefined);
  useEffect(() => { if (name) document.title = `${name} · WebEDI`; }, [name]);
  return (
    <div className={clsx('mx-auto px-4 pt-5 pb-16 sm:px-6', wide ? 'max-w-420' : 'max-w-300')}>
      <header className="mb-5 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          {back && <Link to={back} className="mb-1 inline-flex items-center gap-1 text-[0.93rem] text-muted hover:text-ink"><ArrowLeft className="size-3.5" />{t('Listeye dön|Back to the list|Zur Liste')}</Link>}
          <h1 className="text-[1.55rem] leading-tight font-semibold tracking-tight">{title}</h1>
          {sub && <div className="mt-1 text-muted">{sub}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {children}
    </div>
  );
}
export function Card({ title, actions, children, flush, className, hint }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean; className?: string; hint?: ReactNode }) {
  return (
    <section className={clsx('rounded-lg border border-line bg-surface shadow-card', className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
          <div><h2 className="text-[1.08rem] font-semibold">{title}</h2>{hint && <p className="text-[0.93rem] text-muted">{hint}</p>}</div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={flush ? 'overflow-x-auto' : 'p-4'}>{children}</div>
    </section>
  );
}
/** Values in the cells of a transport label. */
export function Cells({ items, min = 150, className }: { items: ([L10n | string, ReactNode] | [L10n | string, ReactNode, 'code' | 'wide'] | false | undefined)[]; min?: number; className?: string }) {
  return (
    <dl className={clsx('cells', className)} style={{ gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))` }}>
      {items.filter((x) => x !== false && x !== undefined).map(([k, v, kind], i) => (
        <div key={i} className="cell" style={kind === 'wide' ? { gridColumn: 'span 2' } : undefined}><dt>{t(k)}</dt><dd className={clsx(kind === 'code' && 'code')}>{v === undefined || v === null || v === '' ? <span className="font-normal text-muted">–</span> : v}</dd></div>
      ))}
    </dl>
  );
}
export function Badge({ tone = 'plain', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  const tones: Record<Tone, string> = { plain: 'bg-sunken text-muted border-line-strong', brand: 'bg-brand-soft text-brand-text border-transparent', ok: 'bg-ok-soft text-ok border-transparent', warn: 'bg-warn-soft text-warn border-transparent', err: 'bg-err-soft text-err border-transparent' };
  return <span title={title} className={clsx('inline-flex items-center gap-1 rounded border px-1.5 py-px text-[0.87rem] font-medium whitespace-nowrap', tones[tone])}>{children}</span>;
}
/** Message type, like the plate on a machine. */
export const TypePlate = ({ children }: { children: ReactNode }) => <span className="code inline-block min-w-14 rounded-sm border border-line-strong bg-sunken px-1.5 py-px text-center text-[0.86rem] font-semibold">{children}</span>;

export function Empty({ icon: I, title, children, action }: { icon?: Icon; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      {I && <I className="mb-1 size-8 text-line-strong" />}
      <p className="text-[1.08rem] font-semibold">{title}</p>
      {children && <div className="max-w-md text-muted">{children}</div>}
      {action && <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
export const Spinner = () => <div className="flex justify-center py-14" role="status" aria-label={t('Yükleniyor|Loading|Wird geladen')}><LoaderCircle className="size-6 animate-[spin_800ms_linear_infinite] text-muted" /></div>;
export function Notice({ tone = 'brand', title, children, action }: { tone?: Exclude<Tone, 'plain'>; title?: ReactNode; children?: ReactNode; action?: ReactNode }) {
  const I = tone === 'err' ? CircleAlert : tone === 'warn' ? TriangleAlert : tone === 'ok' ? CircleCheck : Info;
  const tones = { brand: 'bg-brand-soft text-brand-text', ok: 'bg-ok-soft text-ok', warn: 'bg-warn-soft text-warn', err: 'bg-err-soft text-err' };
  return (
    <div className={clsx('flex items-start gap-2.5 rounded-lg px-3.5 py-2.5', tones[tone])} role={tone === 'err' ? 'alert' : undefined}>
      <I className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">{title && <p className="font-semibold">{title}</p>}{children && <div className="text-ink">{children}</div>}</div>
      {action}
    </div>
  );
}
/** Loading, error and data of a query in one place. */
export function Load<T>({ query, children }: { query: UseQueryResult<T, ApiError>; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.error) return <div className="p-4"><Notice tone="err" action={<Button small onClick={() => void query.refetch()}>{t('Yeniden dene|Try again|Erneut versuchen')}</Button>}>{query.error.text ? t(query.error.text) : query.error.message}</Notice></div>;
  return <Spinner />;
}

// ------------------------------------------------------------ issues

const issueIcon = { error: CircleAlert, warning: TriangleAlert, info: Info } as const; const issueColor = { error: 'text-err', warning: 'text-warn', info: 'text-brand-text' } as const;
export function Issues({ list, onLine, limit = 8 }: { list: readonly Issue[]; onLine?: (line: number) => void; limit?: number }) {
  const [all, setAll] = useState(false);
  const rank = { error: 0, warning: 1, info: 2 }; const sorted = [...list].sort((a, b) => rank[a.severity] - rank[b.severity]); const shown = all ? sorted : sorted.slice(0, limit);
  return (
    <ul className="flex flex-col gap-1.5">
      {shown.map((i, n) => {
        const I = issueIcon[i.severity];
        return (
          <li key={n} className="flex items-start gap-2">
            <I className={clsx('mt-0.5 size-4 shrink-0', issueColor[i.severity])} aria-label={i.severity} />
            <span className="min-w-0 break-words">{issueText(i, getLang())}{i.line !== undefined && onLine && <button type="button" className="ml-1.5 text-brand-text underline underline-offset-2" onClick={() => onLine(i.line!)}>{t('satır|line|Zeile')} {i.line}</button>}</span>
          </li>
        );
      })}
      {sorted.length > shown.length && <li><button type="button" className="text-brand-text underline underline-offset-2" onClick={() => setAll(true)}>{t('{n} satır daha göster|Show {n} more|{n} weitere anzeigen', { n: sorted.length - shown.length })}</button></li>}
    </ul>
  );
}

// ------------------------------------------------------------ input helpers

export const TextInput = ({ code, className, ...p }: InputHTMLAttributes<HTMLInputElement> & { code?: boolean }) => <input className={clsx('input', code && 'code', className)} autoComplete="off" spellCheck={false} {...p} />;
export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const [text, setText] = useState(value); const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => { setText(value); }, [value]);
  return (
    <label className="relative block w-full sm:w-72">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted" />
      <input type="search" className="input pl-8.5!" value={text} placeholder={placeholder ?? t('Ara|Search|Suchen')} aria-label={placeholder ?? t('Ara|Search|Suchen')}
        onChange={(e) => { const v = e.target.value; setText(v); clearTimeout(timer.current); timer.current = setTimeout(() => onChange(v), 250); }} />
    </label>
  );
}
export function Choice<T extends string>({ value, options, onChange, label }: { value: T; options: readonly { value: T; label: ReactNode; count?: number }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full overflow-x-auto rounded-md border border-line-strong bg-surface p-0.5">
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)} className={clsx('flex min-h-7.5 items-center gap-1.5 rounded px-2.5 whitespace-nowrap', o.value === value ? 'bg-brand text-brand-ink' : 'text-muted hover:text-ink')}>
          {o.label}{o.count !== undefined && o.count > 0 && <span className="num text-[0.86rem] opacity-80">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}
export interface TabItem { id: string; label: ReactNode; content: ReactNode }
export function Tabs({ items, value, onChange }: { items: TabItem[]; value?: string; onChange?: (id: string) => void }) {
  return (
    <RTabs.Root {...(value === undefined ? { defaultValue: items[0]!.id } : { value: items.some((i) => i.id === value) ? value : items[0]!.id })} {...(onChange ? { onValueChange: onChange } : {})}>
      <RTabs.List className="mb-4 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-line-strong">
        {items.map((i) => <RTabs.Trigger key={i.id} value={i.id} className="-mb-px border-b-2 border-transparent px-3 py-2 font-medium whitespace-nowrap text-muted hover:text-ink data-[state=active]:border-brand-text data-[state=active]:text-ink">{i.label}</RTabs.Trigger>)}
      </RTabs.List>
      {items.map((i) => <RTabs.Content key={i.id} value={i.id} tabIndex={-1} className="outline-none">{i.content}</RTabs.Content>)}
    </RTabs.Root>
  );
}

/** For a table of the class "cards": on a phone every row is a card (styles.css), and numbers carry the head of their column. */
export function cards(table: HTMLTableElement | null): (() => void) | undefined {
  if (!table) return undefined;
  const name = (): void => { const heads = [...table.querySelectorAll('thead th')].map((h) => h.textContent); for (const row of table.querySelectorAll('tbody tr')) [...(row as HTMLTableRowElement).cells].forEach((c, i) => { if (heads[i]) c.dataset.head = heads[i]; c.toggleAttribute('data-none', c.textContent === '–'); }); };
  name(); const watch = new MutationObserver(name); watch.observe(table, { childList: true, characterData: true, subtree: true });
  return () => watch.disconnect();
}

// ------------------------------------------------------------ windows

export function Dialog({ open, onClose, title, children, footer, wide, hint }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean; hint?: string }) {
  return (
    <RDialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <RDialog.Portal>
        <RDialog.Overlay className="fixed inset-0 z-40 bg-[#0b1420]/55" />
        <RDialog.Content aria-describedby={undefined} className={clsx('rise fixed inset-x-3 top-[4vh] z-50 mx-auto flex max-h-[92vh] flex-col rounded-xl border border-line-strong bg-surface shadow-card outline-none', wide ? 'max-w-5xl' : 'max-w-xl')}
          onInteractOutside={(e) => e.preventDefault()}>
          <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-3.5">
            <div><RDialog.Title className="text-[1.2rem] font-semibold">{title}</RDialog.Title>{hint && <p className="mt-0.5 text-muted">{hint}</p>}</div>
            <RDialog.Close asChild><button type="button" className="rounded p-1 text-muted hover:bg-sunken" aria-label={t('Kapat|Close|Schließen')}><X className="size-5" /></button></RDialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}
/** Asks before something that cannot be undone. */
export function Confirm({ trigger, title, text, action, onConfirm, look = 'danger' }: { trigger: ReactNode; title: string; text?: ReactNode; action: string; onConfirm: () => void; look?: Look }) {
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger asChild>{trigger}</AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-60 bg-[#0b1420]/55" />
        <AlertDialog.Content className="rise fixed inset-x-3 top-[20vh] z-70 mx-auto max-w-md rounded-xl border border-line-strong bg-surface p-5 shadow-card">
          <AlertDialog.Title className="text-[1.15rem] font-semibold">{title}</AlertDialog.Title>
          <AlertDialog.Description asChild><div className="mt-2 text-muted">{text}</div></AlertDialog.Description>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Cancel asChild><Button>{t('Vazgeç|Cancel|Abbrechen')}</Button></AlertDialog.Cancel>
            <AlertDialog.Action asChild><Button look={look} onClick={onConfirm}>{action}</Button></AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
export function Pop({ trigger, children }: { trigger: ReactNode; children: ReactNode }) {
  return <Popover.Root><Popover.Trigger asChild>{trigger}</Popover.Trigger><Popover.Portal><Popover.Content sideOffset={6} collisionPadding={12} className="rise z-60 max-w-sm rounded-lg border border-line-strong bg-surface p-3.5 shadow-card outline-none">{children}</Popover.Content></Popover.Portal></Popover.Root>;
}
export function More({ label, children, open }: { label: string; children: ReactNode; open?: boolean }) {
  return <details className="group" open={open}><summary className="inline-flex list-none items-center gap-1 py-1 font-medium text-brand-text select-none"><ChevronDown className="size-4 -rotate-90 transition-transform group-open:rotate-0" />{label}</summary><div className="pt-3">{children}</div></details>;
}
export const SaveBar = ({ children }: { children: ReactNode }) => <div className="sticky bottom-0 z-20 -mx-4 mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-line-strong bg-surface/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">{children}</div>;
export const copy = (text: string): void => { void navigator.clipboard?.writeText(text); };

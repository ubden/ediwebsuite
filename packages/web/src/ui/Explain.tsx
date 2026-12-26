/** A file line by line, every field with its name and meaning. */
import type { ExplainedLine, Issue } from '@webedi/core';
import { issueText } from '@webedi/core';
import clsx from 'clsx';
import { ChevronRight, CircleAlert, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { getLang, t } from '../i18n.ts';
import { Button, Choice, SearchBox } from './kit.tsx';

const PAGE = 300;
export function Explain({ lines, issues, text, goTo }: { lines: ExplainedLine[]; issues: readonly Issue[]; text: string; goTo?: { line: number; at: number } | undefined }) {
  const [view, setView] = useState<'explained' | 'raw'>('explained'); const [q, setQ] = useState(''); const [open, setOpen] = useState<ReadonlySet<number>>(new Set()); const [count, setCount] = useState(PAGE);
  const byLine = useMemo(() => Map.groupBy(issues.filter((i) => i.line !== undefined), (i) => i.line!), [issues]);
  const shown = useMemo(() => {
    const k = q.trim().toLocaleLowerCase();
    return k === '' ? lines : lines.filter((l) => l.raw.toLocaleLowerCase().includes(k) || l.tag.toLowerCase() === k || t(l.title).toLocaleLowerCase().includes(k) || l.fields.some((f) => `${t(f.label)} ${f.meaning ? t(f.meaning) : ''}`.toLocaleLowerCase().includes(k)));
  }, [lines, q]);
  useEffect(() => {
    if (!goTo) return;
    setView('explained'); setQ(''); setOpen((o) => new Set([...o, goTo.line])); setCount((c) => Math.max(c, goTo.line + 50));
    requestAnimationFrame(() => document.getElementById(`line-${goTo.line}`)?.scrollIntoView({ block: 'center' }));
  }, [goTo]);
  const toggle = (n: number): void => setOpen((o) => { const s = new Set(o); if (!s.delete(n)) s.add(n); return s; });
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Choice label={t('Görünüm|View|Ansicht')} value={view} onChange={setView} options={[{ value: 'explained', label: t('Açıklamalı|Explained|Erklärt') }, { value: 'raw', label: t('Ham dosya|Raw file|Rohdatei') }]} />
        {view === 'explained' && <><SearchBox value={q} onChange={setQ} placeholder={t('Alan, kod ya da değer ara|Search field, code or value|Feld, Code oder Wert suchen')} />
          <Button small look="ghost" onClick={() => setOpen(open.size > 0 ? new Set() : new Set(shown.slice(0, count).map((l) => l.line)))}>{open.size > 0 ? t('Hepsini kapat|Close all|Alle schließen') : t('Hepsini aç|Open all|Alle öffnen')}</Button></>}
      </div>
      {view === 'raw' ? <pre className="code max-h-[70vh] overflow-auto rounded-md border border-line-strong bg-sunken p-3 leading-relaxed whitespace-pre">{text.length > 400_000 ? `${text.slice(0, 400_000)}\n…` : text}</pre> : (
        <div className="overflow-hidden rounded-md border border-line-strong bg-surface">
          {shown.slice(0, count).map((l) => {
            const problems = byLine.get(l.line) ?? []; const isOpen = open.has(l.line); const worst = problems.some((p) => p.severity === 'error') ? 'error' : problems.some((p) => p.severity === 'warning') ? 'warning' : undefined;
            return (
              <div key={l.line} id={`line-${l.line}`} className={clsx('border-b border-line last:border-b-0', isOpen && 'bg-sunken')}>
                <button type="button" aria-expanded={isOpen} onClick={() => toggle(l.line)} className="flex w-full items-center gap-2.5 px-2.5 py-1.5 text-left hover:bg-brand-soft/60">
                  <span className="code num w-9 shrink-0 text-right text-[0.85rem] text-muted">{l.line}</span>
                  <ChevronRight className={clsx('size-3.5 shrink-0 text-muted transition-transform', isOpen && 'rotate-90')} />
                  <span style={{ paddingLeft: Math.min(l.depth, 8) * 12 }} className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span className="code w-11 shrink-0 font-semibold text-brand-text">{l.tag}</span>
                    <span className="w-52 shrink-0 truncate font-medium" title={t(l.title)}>{t(l.title)}</span>
                    <span className="code hidden min-w-0 flex-1 truncate whitespace-pre text-muted md:block">{l.raw}</span>
                  </span>
                  {worst === 'error' ? <CircleAlert className="size-4 shrink-0 text-err" /> : worst === 'warning' ? <TriangleAlert className="size-4 shrink-0 text-warn" /> : null}
                </button>
                {isOpen && (
                  <div className="px-3 pt-1 pb-3 sm:pl-16">
                    {problems.map((p, i) => <p key={i} className={clsx('mb-1 font-medium', p.severity === 'error' ? 'text-err' : p.severity === 'warning' ? 'text-warn' : 'text-brand-text')}>{issueText(p, getLang())}</p>)}
                    <p className="code mb-2 overflow-x-auto rounded border border-line bg-surface px-2 py-1 whitespace-pre">{l.raw}</p>
                    {l.fields.length > 0 && (
                      <div className="overflow-x-auto rounded border border-line bg-surface">
                        <table className="table">
                          <thead><tr><th>{t('Alan|Field|Feld')}</th><th>{t('Değer|Value|Wert')}</th><th>{t('Anlamı|Meaning|Bedeutung')}</th><th className="right">{t('Yer|Position|Position')}</th></tr></thead>
                          <tbody>{l.fields.map((f, i) => (
                            <tr key={`${f.key}-${i}`} className={problems.some((p) => p.field === f.key) ? 'bg-warn-soft/60' : undefined}>
                              <td>{t(f.label)}</td>
                              <td className="code font-semibold whitespace-pre">{f.display ?? f.raw}{f.display !== undefined && f.display !== f.raw.trim() && <span className="ml-2 font-normal text-muted">{f.raw}</span>}</td>
                              <td className="text-muted">{f.meaning ? t(f.meaning) : ''}</td>
                              <td className="code right text-[0.86rem] whitespace-nowrap text-muted">{f.start !== undefined ? `${f.start}–${f.start + (f.length ?? 1) - 1}` : f.key}</td>
                            </tr>
                          ))}</tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {shown.length === 0 && <p className="px-4 py-8 text-center text-muted">{t('Bu aramaya uyan satır yok.|No line matches this search.|Keine Zeile passt zu dieser Suche.')}</p>}
        </div>
      )}
      {view === 'explained' && shown.length > count && <div className="mt-3 text-center"><Button onClick={() => setCount((c) => c + 1000)}>{t('Devamını göster ({n} satır)|Show more ({n} lines)|Mehr anzeigen ({n} Zeilen)', { n: shown.length - count })}</Button></div>}
    </div>
  );
}

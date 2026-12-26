/** Draws a label with the same layout that is printed. */
import { buildLabel, renderSvg } from '@webedi/label';
import type { LabelData, LabelIssue, TemplateId } from '@webedi/label';
import regular from '@webedi/label/fonts/RobotoCondensed-Regular.ttf?url';
import bold from '@webedi/label/fonts/RobotoCondensed-Bold.ttf?url';
import { useMemo } from 'react';
import type { L10n } from '@webedi/core';
import { getLang, t } from '../i18n.ts';
import { Notice } from '../ui/kit.tsx';

let fonts: Promise<unknown> | undefined;
/** The page loads the label fonts once, so that texts are as wide as in print. */
const loadFonts = (): void => { fonts ??= Promise.all([new FontFace('Roboto Condensed', `url(${regular})`, { weight: '400' }), new FontFace('Roboto Condensed', `url(${bold})`, { weight: '700' })].map(async (f) => { document.fonts.add(await f.load()); })); };

export function LabelPreview({ template, data, lang }: { template: TemplateId; data: LabelData; lang?: 'tr' | 'en' | 'de' }) {
  loadFonts();
  const r = useMemo((): { svg: string; issues: LabelIssue[] } | undefined => { try { const doc = buildLabel(template, data, { lang: lang ?? getLang() }); return { svg: renderSvg(doc), issues: doc.issues }; } catch (e) { console.error(e); return undefined; } }, [template, data, lang]);
  if (!r) return <Notice tone="err">{t('Etiket çizilemedi.|The label could not be drawn.|Das Etikett konnte nicht gezeichnet werden.')}</Notice>;
  return (
    <div>
      {/* The markup comes from our own renderer, which escapes every text. */}
      <div className="rounded-sm border border-line-strong bg-white p-1 [&>svg]:block [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: r.svg }} />
      <LabelIssues list={r.issues} />
    </div>
  );
}
export function LabelIssues({ list }: { list: readonly LabelIssue[] }) {
  if (list.length === 0) return null;
  const rank = { error: 0, warning: 1, info: 2 };
  return <ul className="mt-3 flex flex-col gap-1.5">{[...list].sort((a, b) => rank[a.severity] - rank[b.severity]).map((i, n) => <li key={n}><Notice tone={i.severity === 'error' ? 'err' : i.severity === 'warning' ? 'warn' : 'brand'}>{t(i.message as L10n)}</Notice></li>)}</ul>;
}

/** Who made the program and under which terms, wherever that has to be said. */
import clsx from 'clsx';
import { useState } from 'react';
import { useApi } from '../api.ts';
import { getLang, t } from '../i18n.ts';
import { Dialog, Load } from './kit.tsx';
import { Markdown } from './markdown.tsx';

export const site = 'https://www.ubden.com'; export const mail = 'support@ubden.com'; export const code = 'https://github.com/ubden/ediwebsuite';

export const Powered = ({ className }: { className?: string }) => <a href={site} target="_blank" rel="noreferrer" className={clsx('hover:underline', className)}>Powered by <strong className="font-semibold">Ubden®</strong></a>;

/** 'terms' comes in the language of the user, the licence only exists in English. */
export function Paper({ name }: { name: 'terms' | 'license' | 'notice' | 'third-party' }) {
  const query = useApi<{ text: string }>(`/api/legal/${name === 'terms' ? `terms-${getLang()}` : name}`);
  return <Load query={query}>{({ text }) => (name === 'license' || name === 'notice' ? <pre className="code overflow-x-auto text-[0.9rem] leading-relaxed whitespace-pre-wrap">{text}</pre> : <Markdown text={text} skipTitle />)}</Load>;
}
/** For the screens before signing in. */
export function LegalFooter() {
  const [open, setOpen] = useState(false);
  return (
    <p className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-center text-[0.93rem] text-muted">
      <Powered className="hover:text-ink" />
      <button type="button" className="hover:text-ink hover:underline" onClick={() => setOpen(true)}>{t('Lisans ve kullanım koşulları|Licence and terms of use|Lizenz und Nutzungsbedingungen')}</button>
      <Dialog wide open={open} onClose={() => setOpen(false)} title={t('Kullanım koşulları|Terms of use|Nutzungsbedingungen')}>{open && <><Paper name="terms" /><h3 className="mt-6 mb-2 text-[1.08rem] font-semibold">Apache License 2.0</h3><Paper name="license" /></>}</Dialog>
    </p>
  );
}

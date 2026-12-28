import { MonitorSmartphone } from 'lucide-react';
import { useState } from 'react';
import { t } from '../i18n.ts';
import { isApple, isHandheld, useDevice } from '../pwa.ts';
import { Button } from '../ui/kit.tsx';

/** Once on a phone, until somebody closes it. */
export function InstallHint({ onOpen }: { onOpen: () => void }) {
  const { app, offer, refused } = useDevice(); const [closed, setClosed] = useState(() => localStorage.getItem('install-hint') === 'closed');
  if (closed || app || !isHandheld || !(offer || isApple || refused)) return null;
  const close = (): void => { localStorage.setItem('install-hint', 'closed'); setClosed(true); };
  return (
    <p className="flex items-center gap-3 border-b border-line bg-brand-soft px-4 py-2 text-brand-text"><MonitorSmartphone className="size-5 shrink-0" /><span className="flex-1">{t("WebEDI'yi ana ekrana ekleyin|Put WebEDI on your home screen|WebEDI auf den Startbildschirm legen")}</span>
      <Button small look="primary" onClick={onOpen}>{t('Nasıl?|How?|Wie?')}</Button><Button small onClick={close}>{t('Kapat|Close|Schließen')}</Button></p>
  );
}

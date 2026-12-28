/** Gives a file to the user. */
import { request } from './api.ts';
import { t } from './i18n.ts';
import { isApp, isApple } from './pwa.ts';
import { toast } from './ui/toast.tsx';

/** In an app on an iPhone a file opens without a way back to the program. */
const noWayBack = (): boolean => isApple && isApp();

/** The menu of the phone for a file: look at it, print it, keep it, send it. */
export async function share(name: string, blob: Blob): Promise<void> {
  const file = new File([blob], name, { type: blob.type });
  if (!navigator.canShare?.({ files: [file] })) { download(name, blob); return; }
  try { await navigator.share({ files: [file] }); } catch (e) {
    // The phone wants a touch shortly before, and the file may have taken longer.
    if ((e as Error).name === 'NotAllowedError') toast(name, 'ok', { label: t('Aç|Open|Öffnen'), run: () => void share(name, blob) });
    else if ((e as Error).name !== 'AbortError') download(name, blob);
  }
}
function download(name: string, blob: Blob): void {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
export const save = (name: string, blob: Blob): void => { if (noWayBack()) void share(name, blob); else download(name, blob); };

/** The links to files, wherever they are on the page. */
document.addEventListener('click', (e) => {
  const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[href^="/api/"]') : null;
  if (!a || !noWayBack()) return;
  e.preventDefault();
  request(a.href).then(async (r) => {
    const name = /filename\*=UTF-8''([^;]+)/.exec(r.headers.get('content-disposition') ?? '')?.[1];
    await share(a.download || (name ? decodeURIComponent(name) : 'webedi'), await r.blob());
  }).catch((x: { text?: Record<'tr' | 'en' | 'de', string> }) => { if (x.text) toast(t(x.text), 'error'); });
});

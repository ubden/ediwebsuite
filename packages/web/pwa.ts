/** Makes the interface installable: one description of the app per language, and the service worker with the list of files it keeps. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Plugin, Rolldown } from 'vite';

const languages = ['tr', 'en', 'de'];
export function manifest(lang: string): object {
  const say = (text: string): string => text.split('|')[languages.indexOf(lang)]!;
  const icon = (file: string, size: number, purpose = 'any'): object => ({ src: `/${file}.png`, sizes: `${size}x${size}`, type: 'image/png', purpose });
  const place = (name: string, url: string): object => ({ name: say(name), url, icons: [icon('icon-192', 192)] });
  return {
    id: '/', name: 'WebEDI Suite', short_name: 'WebEDI', lang, start_url: '/', scope: '/', display: 'standalone', background_color: '#eceff4', theme_color: '#17325c', categories: ['business', 'productivity'],
    description: say('Otomotiv tedarikçileri için EDI: çağrı, sevk bildirimi, etiket, fatura|EDI for automotive suppliers: call-off, despatch advice, label, invoice|EDI für Automobilzulieferer: Abruf, Lieferavis, Etikett, Rechnung'),
    icons: [icon('icon-192', 192), icon('icon-512', 512), icon('icon-maskable-512', 512, 'maskable'), { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }],
    shortcuts: [place('Etiket oku|Read a label|Etikett lesen', '/labels/scan'), place('Mesajlar|Messages|Nachrichten', '/messages'), place('Sevkiyatlar|Shipments|Sendungen', '/shipments')],
    // Files that another app shares, such as the attachment of an e-mail. The service worker takes them.
    share_target: { action: '/read', method: 'POST', enctype: 'multipart/form-data', params: { files: [{ name: 'file', accept: ['*/*'] }] } },
  };
}

/** What the first screen needs: the entry with everything it loads at once, and the letters of the three languages. */
export function shell(bundle: Rolldown.OutputBundle): string[] {
  const chunks = Object.values(bundle).filter((f) => f.type === 'chunk'); const files = new Set<string>();
  const add = (name: string): void => { if (files.has(name)) return; files.add(name); chunks.find((c) => c.fileName === name)?.imports.forEach(add); };
  chunks.filter((c) => c.isEntry).forEach((c) => add(c.fileName));
  for (const name of Object.keys(bundle)) if (/\/index-[^/]+\.css$/.test(name) || /-(latin|latin-ext)-[^/]*\.woff2$/.test(name)) files.add(name);
  return ['/', '/icon.svg', ...[...files].sort().map((f) => `/${f}`)];
}

export function pwa(): Plugin {
  return {
    name: 'webedi-pwa', apply: 'build',
    generateBundle(_, bundle) {
      const emit = (fileName: string, source: string): void => { this.emitFile({ type: 'asset', fileName, source }); };
      for (const lang of languages) emit(`app.${lang}.webmanifest`, JSON.stringify(manifest(lang)));
      const files = JSON.stringify(shell(bundle)); const code = readFileSync(new URL('src/sw.js', import.meta.url), 'utf8').replaceAll('\r', '');
      const version = createHash('sha256').update(files).update(code).digest('hex').slice(0, 12);
      emit('sw.js', code.replace("['/']", () => files).replace("'0'", () => `'${version}'`));
    },
  };
}

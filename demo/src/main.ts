/** Starts the server in this tab, lets the user interface talk to it instead of a port, and signs the visitor in. */
import type { Server } from './server.ts';
import './demo.css';

const languages = ['tr', 'en', 'de']; const base = import.meta.env.BASE_URL;
const asked = new URLSearchParams(location.search).get('lang'); if (asked) history.replaceState(null, '', location.pathname);
/** A link may name the language. The interface falls back to Turkish, visitors from elsewhere read English. */
const lang = [asked, localStorage.getItem('lang'), navigator.language.slice(0, 2)].find((x) => x !== null && languages.includes(x)) ?? 'en';
localStorage.setItem('lang', lang);

const isOurs = (url: URL): boolean => url.origin === location.origin && url.pathname.startsWith('/api/');

function connect(server: Server): void {
  const outside = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    return isOurs(url) ? server.handle(input instanceof Request ? new Request(input, init) : new Request(url, init)) : outside(input, init);
  };
  // The interface only listens to the one stream of changes.
  globalThis.EventSource = class {
    onopen: (() => void) | null = null; onerror: (() => void) | null = null; onmessage: ((m: { data: string }) => void) | null = null;
    readonly #stop = server.onChange((e) => { setTimeout(() => this.onmessage?.({ data: JSON.stringify(e) })); });
    constructor() { setTimeout(() => this.onopen?.()); }
    close(): void { this.#stop(); }
  } as unknown as typeof EventSource;
  // Links to files of the server. There is no server to ask, so the file comes from here.
  addEventListener('click', (event) => {
    const a = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null; if (!a) return;
    const url = new URL(a.href, location.href); if (!isOurs(url)) return;
    event.preventDefault(); void open(url, a.target === '_blank');
  }, true);
  async function open(url: URL, show: boolean): Promise<void> {
    const r = await server.handle(new Request(url));
    if (!r.ok) { const { text } = (await r.json()) as { text: Record<string, string> }; (await import('../../packages/web/src/ui/toast.tsx')).toast(text[document.documentElement.lang] ?? '', 'error'); return; }
    const file = URL.createObjectURL(await r.blob()); const name = /filename\*=UTF-8''([^;]+)/.exec(r.headers.get('content-disposition') ?? '')?.[1];
    if (!(show && r.headers.get('content-type') === 'application/pdf' && window.open(file))) { const a = document.createElement('a'); a.href = file; a.download = decodeURIComponent(name ?? 'file'); a.click(); }
    setTimeout(() => URL.revokeObjectURL(file), 60_000);
  }
}

try {
  const { startServer } = await import('./server.ts');
  const server = await startServer(); connect(server);
  // Everything is invented. The account only exists in this tab, so its password is no secret.
  const made = await fetch('/api/setup', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ user: { login: 'demo', name: 'Demo', password: 'webedi-demo', lang }, company: { name: 'Demo Otomotiv A.Ş.', street: 'Sanayi Cad. 5', zip: '16140', city: 'Bursa', country: 'TR', vatId: 'TR1234567890' }, demo: true }),
  });
  if (!made.ok) throw new Error(await made.text());
  await import('./bar.ts');
  await import('../../packages/web/src/main.tsx');
} catch (e) {
  console.error(e);
  document.getElementById('root')!.innerHTML = `<p class="demo-start" role="alert">${{ tr: 'Demo bu tarayıcıda açılamadı. Güncel bir Chrome, Edge, Firefox ya da Safari ile deneyin.', en: 'The demo could not start in this browser. Try a current Chrome, Edge, Firefox or Safari.', de: 'Die Demo konnte in diesem Browser nicht starten. Versuchen Sie es mit einem aktuellen Chrome, Edge, Firefox oder Safari.' }[lang]}<br><a href="${base}">↻</a></p>`;
}

/** The line above the program: that this is a demo, what that means, and files to try it with. */
import { keepFiles } from '../../packages/web/src/files.ts';
import { getLang, onLang, t } from '../../packages/web/src/i18n.ts';

const bar = document.getElementById('demo')!; const repository = 'https://github.com/ubden/ediwebsuite';
const samples = import.meta.glob(['../../samples/*/*'], { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;
const names = { '4905-call-off.vda': 'VDA 4905', '4915-short-term.vda': 'VDA 4915', '4916-jis.vda': 'VDA 4916', '4913-asn.vda': 'VDA 4913', '4906-invoice.vda': 'VDA 4906', '4908-self-billing.vda': 'VDA 4908', 'delfor-d04a.edi': 'DELFOR D.04A', 'desadv-d07a.edi': 'DESADV D.07A', 'invoic-d07a.edi': 'INVOIC D.07A', 'contrl-41.edi': 'CONTRL 4.1' };

/** Hands a file to the page that explains files, as if it had been dropped there. */
async function open(name: string): Promise<void> {
  const text = await Object.entries(samples).find(([path]) => path.endsWith(`/${name}`))![1]();
  keepFiles([new File([text], name)]);
  history.pushState({ usr: { at: Date.now() }, key: name }, '', `${import.meta.env.BASE_URL}read`); dispatchEvent(new PopStateEvent('popstate', { state: history.state as unknown }));
}
function element<K extends keyof HTMLElementTagNameMap>(name: K, text: string, more: Partial<HTMLElementTagNameMap[K]> = {}): HTMLElementTagNameMap[K] { return Object.assign(document.createElement(name), { textContent: text }, more); }
function draw(): void {
  const text = element('p', ''); text.append(
    element('strong', 'Demo'),
    element('span', t(' Her şey bu sekmede çalışır, yazdıklarınız dışarı gitmez. Sayfa yenilenince baştan başlar.| Everything runs in this tab and nothing you enter leaves it. Reloading starts over.| Alles läuft in diesem Tab, Ihre Eingaben verlassen ihn nicht. Beim Neuladen beginnt alles von vorn.')),
    element('span', t(' Firmalar uydurma, bağlantılar taklittir.| The companies are invented and the connections are simulated.| Die Firmen sind erfunden, die Verbindungen simuliert.'), { className: 'demo-more' }),
  );
  const pick = element('select', '', { onchange: () => { void open(pick.value); pick.value = ''; } }); const title = t('Örnek dosya aç|Open a sample file|Beispieldatei öffnen'); pick.setAttribute('aria-label', title);
  pick.append(new Option(title, '', true, true), ...Object.entries(names).map(([file, label]) => new Option(label, file))); pick.options[0]!.disabled = true;
  const install = element('a', t('Bilgisayarınıza kurun|Install it|Installieren'), { href: `${repository}/blob/main/${getLang() === 'tr' ? 'README.tr.md' : 'README.md'}`, target: '_blank', rel: 'noreferrer' });
  const close = element('button', '×', { type: 'button', onclick: () => bar.remove() }); close.setAttribute('aria-label', t('Kapat|Close|Schließen'));
  bar.replaceChildren(text, pick, install, close); bar.hidden = false;
}
onLang(draw); draw();

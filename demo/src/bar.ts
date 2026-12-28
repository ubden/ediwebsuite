/** The line above the program: that this is a demo, what that means, and files to try it with. */
import { keepFiles } from '../../packages/web/src/files.ts';
import { getLang, onLang, t } from '../../packages/web/src/i18n.ts';

const bar = document.getElementById('demo')!; const repository = 'https://github.com/ubden/ediwebsuite';
const samples = import.meta.glob(['../../samples/*/*'], { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;
const names = { '4905-call-off.vda': 'VDA 4905', '4915-short-term.vda': 'VDA 4915', '4916-jis.vda': 'VDA 4916', '4913-asn.vda': 'VDA 4913', '4906-invoice.vda': 'VDA 4906', '4908-self-billing.vda': 'VDA 4908', 'delfor-d04a.edi': 'DELFOR D.04A', 'desadv-d07a.edi': 'DESADV D.07A', 'invoic-d07a.edi': 'INVOIC D.07A', 'orders-d96a.edi': 'ORDERS D.96A', 'ordchg-d96a.edi': 'ORDCHG D.96A', 'invrpt-d13a.edi': 'INVRPT D.13A', 'iftsta-d01b.edi': 'IFTSTA D.01B', 'remadv-d04a.edi': 'REMADV D.04A', 'contrl-41.edi': 'CONTRL 4.1', '830-planning-schedule.x12': 'X12 830', '862-shipping-schedule.x12': 'X12 862', '856-ship-notice.x12': 'X12 856', '810-invoice.x12': 'X12 810', '997-acknowledgement.x12': 'X12 997' };

/** Hands a file to the page that explains files, as if it had been dropped there. */
async function open(name: string): Promise<void> {
  const text = await Object.entries(samples).find(([path]) => path.endsWith(`/${name}`))![1]();
  keepFiles([new File([text], name)]);
  history.pushState({ usr: { at: Date.now() }, key: name }, '', `${import.meta.env.BASE_URL}read`); dispatchEvent(new PopStateEvent('popstate', { state: history.state as unknown }));
}
function element<K extends keyof HTMLElementTagNameMap>(name: K, text: string, more: Partial<HTMLElementTagNameMap[K]> = {}): HTMLElementTagNameMap[K] { return Object.assign(document.createElement(name), { textContent: text }, more); }
/** Closing leaves a short line, so that nobody takes the demo for the full program. */
let small = false;
function draw(): void {
  const text = element('p', ''); text.append(
    element('strong', t('Demo modu|Demo mode|Demomodus')),
    element('span', t(' Bu, tarayıcıda anlık çalışan, özellikleri kısıtlı bir gösterimdir. Tam sürüm tamamen ücretsizdir.| This is a live preview in your browser with limited features. The full version is completely free.| Dies ist eine Live-Vorschau im Browser mit eingeschränkten Funktionen. Die Vollversion ist völlig kostenlos.')),
    element('small', t('Bağlantılar taklittir; yedekleme, güncelleme ve sertifikalar yalnızca tam sürümdedir. Yazdıklarınız dışarı gitmez, sayfa yenilenince silinir.|Connections are simulated; backups, updates and certificates are only in the full version. What you enter stays in this tab and is gone after a reload.|Verbindungen sind simuliert; Sicherung, Updates und Zertifikate gibt es nur in der Vollversion. Ihre Eingaben bleiben in diesem Tab und sind nach dem Neuladen gelöscht.')),
  );
  const pick = element('select', '', { onchange: () => { void open(pick.value); pick.value = ''; } }); const title = t('Örnek dosya aç|Open a sample file|Beispieldatei öffnen'); pick.setAttribute('aria-label', title);
  pick.append(new Option(title, '', true, true), ...Object.entries(names).map(([file, label]) => new Option(label, file))); pick.options[0]!.disabled = true;
  const install = element('a', t('Tam sürümü ücretsiz indir|Download the full version for free|Vollversion kostenlos laden'), { href: `${repository}/blob/main/${getLang() === 'tr' ? 'README.tr.md#kurulum' : 'README.md#install'}`, target: '_blank', rel: 'noreferrer' });
  const close = element('button', '×', { type: 'button', onclick: () => { small = true; draw(); bar.querySelector('a')!.focus(); } }); close.setAttribute('aria-label', t('Küçült|Make smaller|Verkleinern'));
  bar.classList.toggle('small', small); bar.replaceChildren(text, ...(small ? [install] : [pick, install, close])); bar.hidden = false;
}
onLang(draw); draw();

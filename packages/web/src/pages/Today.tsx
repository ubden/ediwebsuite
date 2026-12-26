import { Barcode, Building2, CalendarRange, CircleCheck, FileInput, Handshake, Plug, Plus, Truck } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import clsx from 'clsx';
import { useApi, useAppState } from '../api.ts';
import { date, dateTime, num, signed, t } from '../i18n.ts';
import type { MessageListItem, Today } from '../types.ts';
import { Badge, Card, LinkButton, Load, Page, TypePlate } from '../ui/kit.tsx';
import type { Icon } from '../ui/kit.tsx';
import { MessageState } from '../ui/status.tsx';

const Row = ({ to, children }: { to: string; children: ReactNode }) => <li><Link to={to} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2.5 last:border-b-0 hover:bg-sunken">{children}</Link></li>;
const Quiet = ({ children }: { children: ReactNode }) => <p className="flex items-center gap-2 px-4 py-5 text-muted"><CircleCheck className="size-4 text-ok" />{children}</p>;
const MessageRow = ({ m }: { m: MessageListItem }) => <Row to={`/messages/${m.id}`}><TypePlate>{m.types || '?'}</TypePlate><span className="code">{m.ref ?? m.fileName}</span><span className="text-muted">{m.partnerName ?? t('Tanınmayan gönderen|Unknown sender|Unbekannter Absender')}</span><span className="ml-auto flex items-center gap-2"><MessageState status={m.status} /><span className="num text-muted">{dateTime(m.createdAt)}</span></span></Row>;

function FirstSteps({ d }: { d: Today }) {
  const steps: [boolean, Icon, string, string, string][] = [
    [d.setup.duns, Building2, '/settings/company', 'Firma kimliğinizi girin|Enter your company identity|Firmenkennung eintragen', 'DUNS numarası etiketlerdeki plaka kodu için gerekir.|The DUNS number is needed for the licence plate on labels.|Die DUNS-Nummer wird für das Kennzeichen auf den Etiketten gebraucht.'],
    [d.setup.partner, Handshake, '/partners/new', 'İlk müşterinizi ekleyin|Add your first customer|Ersten Kunden anlegen', 'Hazır ayarlardan seçin ya da bir çağrı dosyası bırakın, bilgileri ondan alalım.|Choose a preset, or drop a call-off file and the details are taken from it.|Vorlage wählen oder eine Abrufdatei ablegen, die Angaben werden übernommen.'],
    [d.setup.connection, Plug, '/connections', 'Bağlantı kurun|Set up a connection|Verbindung einrichten', 'OFTP2, AS2, SFTP, e-posta ya da yalnızca bir klasör.|OFTP2, AS2, SFTP, e-mail, or just a folder.|OFTP2, AS2, SFTP, E-Mail oder einfach ein Ordner.'],
    [d.setup.callOff, CalendarRange, '/read', 'İlk çağrıyı alın|Take over the first call-off|Ersten Abruf übernehmen', 'VDA 4905 ya da DELFOR dosyasını sayfaya bırakın.|Drop a VDA 4905 or DELFOR file on the page.|VDA-4905- oder DELFOR-Datei auf die Seite ziehen.'],
  ];
  if (steps.every(([done]) => done)) return null;
  return (
    <Card className="mb-5" title={t('İlk adımlar|First steps|Erste Schritte')} flush>
      <ol className="grid sm:grid-cols-2 xl:grid-cols-4">{steps.map(([done, I, to, title, text]) => (
        <li key={to} className="border-line not-last:border-b sm:not-last:border-r xl:not-last:border-b-0"><Link to={to} className="flex h-full gap-3 p-4 hover:bg-sunken">{done ? <CircleCheck className="size-5 shrink-0 text-ok" /> : <I className="size-5 shrink-0 text-brand-text" />}<span className={done ? 'text-muted' : undefined}><span className="block font-semibold">{t(title)}</span><span className="text-[0.95rem] text-muted">{t(text)}</span></span></Link></li>
      ))}</ol>
    </Card>
  );
}

export function TodayPage() {
  const q = useApi<Today>('/api/today'); const user = useAppState().data?.user; const go = useNavigate();
  return (
    <Page wide title={t('Bugün|Today|Heute')} sub={<>{date(new Date().toISOString().slice(0, 10), { weekday: true })}{user ? ` · ${t('Merhaba|Hello|Hallo')} ${user.name}` : ''}</>}
      actions={<><LinkButton to="/read" icon={FileInput}>{t('Dosya al|Take over a file|Datei übernehmen')}</LinkButton><LinkButton to="/labels" icon={Barcode}>{t('Etiket bas|Print labels|Etiketten drucken')}</LinkButton><LinkButton to="/call-offs?due=1" look="primary" icon={Plus}>{t('Sevkiyat hazırla|Prepare a shipment|Sendung vorbereiten')}</LinkButton></>}>
      <Load query={q}>{(d) => {
        const max = Math.max(1, ...d.week.map((w) => w.quantity)); const errors = d.connections.filter((c) => c.state === 'error');
        return (<>
          <FirstSteps d={d} />
          <div className="grid gap-5 xl:grid-cols-[1.25fr_1fr]">
            <div className="flex min-w-0 flex-col gap-5">
              <Card flush title={t('Yüklenmesi gerekenler|Due for loading|Zur Verladung fällig')} actions={<LinkButton small to="/call-offs?due=1">{t('Tümü|All|Alle')}</LinkButton>}>
                {d.due.length === 0 ? <Quiet>{t('Bugün için açık miktar yok.|Nothing is open for today.|Für heute ist nichts offen.')}</Quiet> : <ul>{d.due.map((x) => (
                  <Row key={`${x.partnerId}|${x.plant}`} to={`/call-offs?due=1&partner=${x.partnerId}&plant=${encodeURIComponent(x.plant)}`}>
                    <Truck className={clsx('size-4.5', x.overdue ? 'text-err' : 'text-brand-text')} /><span className="font-semibold">{x.partnerName}</span>{x.plant && <span className="code text-muted">{t('Tesis|Plant|Werk')} {x.plant}</span>}
                    <span className="num ml-auto flex items-center gap-3">{x.overdue > 0 && <Badge tone="err">{t('{n} parça gecikmiş|{n} {n?part:parts} overdue|{n} {n?Teil:Teile} überfällig', { n: x.overdue })}</Badge>}{t('{n} parça no.|{n} part {n?number:numbers}|{n} {n?Sachnummer:Sachnummern}', { n: x.parts })}<strong>{num(x.quantity)}</strong></span>
                  </Row>
                ))}</ul>}
              </Card>
              <Card title={t('Önümüzdeki yüklemeler|Coming loadings|Kommende Verladungen')} hint={t('Yola çıkış gününe göre açık miktar|Open quantity by loading day|Offene Menge nach Verladetag')}>
                <ol className="grid grid-cols-10 gap-1.5">{d.week.map((w, i) => (
                  <li key={w.date} className="flex min-w-0 flex-col items-center gap-1" title={`${date(w.date)}: ${num(w.quantity)}`}>
                    <span className="num hidden h-4.5 text-[0.85rem] font-semibold sm:block">{w.quantity > 0 ? num(w.quantity) : ''}</span>
                    <button type="button" onClick={() => void go(`/call-offs?until=${w.date}`)} aria-label={`${date(w.date)}: ${num(w.quantity)}`} className="flex h-24 w-full items-end justify-center border-b border-line-strong hover:bg-brand-soft"><span className={clsx('w-full max-w-6 rounded-t', i === 0 ? 'bg-chart-b' : 'bg-chart-a')} style={{ height: `${w.quantity > 0 ? Math.max(4, (w.quantity / max) * 100) : 0}%` }} /></button>
                    <span className="num text-center text-[0.82rem] leading-tight text-muted">{new Date(`${w.date}T12:00`).toLocaleDateString(document.documentElement.lang, { weekday: 'short' })}<br /><span className="sm:hidden">{Number(w.date.slice(8))}</span><span className="hidden sm:inline">{date(w.date, { year: false })}</span></span>
                  </li>
                ))}</ol>
              </Card>
              <Card flush title={t('Yeni çağrılar|New call-offs|Neue Abrufe')} hint={t('Son üç gün, önceki çağrıya göre fark|Last three days, change against the call-off before|Letzte drei Tage, Änderung zum vorherigen Abruf')}>
                {d.callOffs.length === 0 ? <Quiet>{t('Son üç günde yeni çağrı gelmedi.|No new call-off in the last three days.|In den letzten drei Tagen kam kein Abruf.')}</Quiet> : <ul>{d.callOffs.map((c) => (
                  <Row key={c.itemId} to={`/call-offs/${c.itemId}`}><span className="code font-semibold whitespace-pre">{c.customerPart}</span><span className="text-muted">{c.partnerName}</span>
                    <span className="num ml-auto flex items-center gap-3">{c.status === 'new' ? <Badge tone="brand">{t('Yeni parça|New part|Neues Teil')}</Badge> : c.status === 'same' || !c.delta ? <span className="text-muted">{t('Aynı|Unchanged|Unverändert')}</span> : <strong className={c.delta > 0 ? 'text-ok' : 'text-warn'}>{signed(c.delta)}</strong>}<span className="text-muted">{dateTime(c.at)}</span></span></Row>
                ))}</ul>}
              </Card>
            </div>
            <div className="flex min-w-0 flex-col gap-5">
              <Card flush title={t('Bakılması gerekenler|Needs attention|Bitte ansehen')}>
                {d.problems.length + d.waiting.length + errors.length === 0 ? <Quiet>{t('Sorun yok.|No problems.|Keine Probleme.')}</Quiet> : <ul>
                  {errors.map((c) => <Row key={`c${c.id}`} to={`/connection/${c.id}`}><Plug className="size-4.5 text-err" /><span className="font-semibold">{c.name}</span><span className="basis-full text-err sm:basis-auto">{c.error ? t(c.error.text) : ''}</span></Row>)}
                  {d.problems.map((m) => <MessageRow key={m.id} m={m} />)}
                  {d.waiting.length > 0 && <li className="bg-sunken px-4 py-1.5 text-[0.93rem] text-muted">{t('Onayı geciken mesajlar|Messages without confirmation in time|Nachrichten ohne rechtzeitige Bestätigung')}</li>}
                  {d.waiting.map((m) => <MessageRow key={`w${m.id}`} m={m} />)}
                </ul>}
              </Card>
              <Card flush title={t('Hazırlanan sevkiyatlar|Shipments in preparation|Sendungen in Vorbereitung')}>
                {d.drafts.length === 0 ? <Quiet>{t('Açık taslak yok.|No open draft.|Kein offener Entwurf.')}</Quiet> : <ul>{d.drafts.map((s) => <Row key={s.id} to={`/shipments/${s.id}`}><span className="code font-semibold">{s.shipmentNo}</span><span>{s.partnerName}</span><span className="num ml-auto text-muted">{t('{n} kutu|{n} {n?box:boxes}|{n} {n?Packstück:Packstücke}', { n: s.boxes })} · {date(s.despatch.slice(0, 10), { year: false })} {s.despatch.slice(11)}</span></Row>)}</ul>}
              </Card>
              <Card title={t('Bugünün sayıları|Numbers of today|Zahlen von heute')}>
                <dl className="grid grid-cols-3 gap-4">{([['Gelen mesaj|Received|Empfangen', d.counts.messagesToday], ['Giden mesaj|Sent|Gesendet', d.counts.sentToday], ['Basılan etiket|Labels printed|Etiketten', d.counts.labelsToday]] as const).map(([k, v]) => <div key={k}><dt className="text-muted">{t(k)}</dt><dd className="num text-[1.7rem] leading-tight font-semibold">{num(v)}</dd></div>)}</dl>
              </Card>
            </div>
          </div>
        </>);
      }}</Load>
    </Page>
  );
}

/** All connections with their state, waiting transfers, certificates and our own ports. */
import { ArrowDownToLine, Ear, KeyRound, ListRestart, PlugZap, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useNavigate, useParams } from 'react-router';
import { Link } from 'react-router';
import { api, refresh, useAction, useApi, useRole } from '../api.ts';
import { Certificates } from '../connection/Certificates.tsx';
import { dateTime, t } from '../i18n.ts';
import type { ConnectionState, JobItem, ListenerState } from '../types.ts';
import { Badge, Button, Card, cards, Confirm, Empty, LinkButton, Load, Notice, Page, Tabs, TypePlate } from '../ui/kit.tsx';
import { ConnectionBadge, JobState, kindNames } from '../ui/status.tsx';

export function ConnectionsPage() {
  const { tab } = useParams(); const go = useNavigate(); const { admin } = useRole(); const jobs = useApi<JobItem[]>('/api/jobs'); const stuck = jobs.data?.filter((j) => j.status === 'failed' || j.status === 'held').length ?? 0;
  const add = admin && <LinkButton to="/connection/new" look="primary" icon={Plus}>{t('Yeni bağlantı|New connection|Neue Verbindung')}</LinkButton>;
  return (
    <Page wide title={t('Bağlantılar|Connections|Verbindungen')} actions={add}>
      <Tabs value={tab ?? 'list'} onChange={(id) => void go(id === 'list' ? '/connections' : `/connections/${id}`)} items={[
        { id: 'list', label: t('Bağlantılar|Connections|Verbindungen'), content: <List add={add} /> },
        { id: 'jobs', label: <span className="inline-flex items-center gap-1.5">{t('Aktarımlar|Transfers|Übertragungen')}{stuck > 0 && <Badge tone="err">{stuck}</Badge>}</span>, content: <Jobs query={jobs} /> },
        { id: 'certificates', label: t('Sertifikalar|Certificates|Zertifikate'), content: <Certificates /> },
        { id: 'ports', label: t('Gelen kapılar|Incoming ports|Eingehende Ports'), content: <Ports /> },
      ]} />
    </Page>
  );
}

function List({ add }: { add: React.ReactNode }) {
  const query = useApi<ConnectionState[]>('/api/connections'); const go = useNavigate();
  return <Card flush><Load query={query}>{(list) => list.length === 0 ? (
    <Empty icon={PlugZap} title={t('Henüz bağlantı yok|No connections yet|Noch keine Verbindungen')} action={add}>{t('Dosyaları elle de yükleyip indirebilirsiniz. Bağlantı kurunca alma ve gönderme kendiliğinden olur.|You can also upload and download files by hand. With a connection, receiving and sending happen by themselves.|Dateien können Sie auch von Hand laden. Mit einer Verbindung geschieht Empfang und Versand von selbst.')}</Empty>
  ) : (
    <table ref={cards} className="table cards rows-link"><thead><tr><th>{t('Ad|Name|Name')}</th><th>{t('Yol|Way|Weg')}</th><th>{t('Ortak|Partner|Partner')}</th><th>{t('Durum|State|Status')}</th><th>{t('Son başarı|Last success|Letzter Erfolg')}</th><th>{t('Sonraki denetim|Next check|Nächste Abfrage')}</th><th className="right">{t('Bekleyen|Waiting|Wartend')}</th></tr></thead>
      <tbody>{list.map((c) => (
        <tr key={c.id} onClick={() => void go(`/connection/${c.id}`)}><td><a href={`/connection/${c.id}`} onClick={(e) => e.preventDefault()} className="font-semibold">{c.name}</a></td><td><TypePlate>{t(kindNames[c.kind] ?? c.kind)}</TypePlate></td><td>{c.partnerName ?? <span className="text-muted">{t('Hepsi|All|Alle')}</span>}</td>
          <td><ConnectionBadge state={c.state} active={c.active} />{c.active && c.state === 'error' && c.lastError && <div className="mt-0.5 max-w-90 text-[0.93rem] text-muted">{t(c.lastError.text)}</div>}</td><td className="num whitespace-nowrap">{dateTime(c.lastOkAt)}</td>
          <td className="num whitespace-nowrap">{!c.active ? '' : c.paused ? <Badge tone="warn">{t('durdu|paused|angehalten')}</Badge> : dateTime(c.nextPollAt)}</td><td className="num right">{c.waiting > 0 && c.waiting}{c.failed > 0 && <span className="ml-1.5"><Badge tone="err">{t('{n} hata|{n} failed|{n} fehlgeschlagen', { n: c.failed })}</Badge></span>}</td></tr>))}</tbody></table>
  )}</Load></Card>;
}

export function JobRows({ list }: { list: JobItem[] }) {
  const { operator } = useRole();
  const retry = useAction((id: number) => api.post(`/api/jobs/${id}/retry`), { done: 'Yeniden denenecek.|It will be tried again.|Es wird erneut versucht.', then: () => void refresh('/api/jobs', '/api/connections', '/api/messages') });
  const drop = useAction((id: number) => api.delete(`/api/jobs/${id}`), { done: 'Aktarım iptal edildi.|The transfer was cancelled.|Die Übertragung wurde abgebrochen.', then: () => void refresh('/api/jobs', '/api/connections', '/api/messages') });
  return (
    <table ref={cards} className="table cards"><thead><tr><th>{t('Mesaj|Message|Nachricht')}</th><th>{t('Bağlantı|Connection|Verbindung')}</th><th>{t('Durum|State|Status')}</th><th className="right">{t('Deneme|Tries|Versuche')}</th><th>{t('Sıradaki deneme|Next try|Nächster Versuch')}</th><th /></tr></thead>
      <tbody>{list.map((j) => (
        <tr key={j.id}><td>{j.messageId ? <Link to={`/messages/${j.messageId}`} className="font-semibold text-brand-text hover:underline">{j.messageTitle}</Link> : j.kind === 'receipt' ? t('Alındı bildirimi|Receipt|Quittung') : t('Olay bildirimi|Event|Ereignis')}<div className="text-[0.93rem] text-muted">{dateTime(j.createdAt)}</div></td><td><Link to={`/connection/${j.connectionId}`} className="hover:underline">{j.connectionName}</Link></td>
          <td><JobState status={j.status} />{j.lastError && <div className="mt-0.5 max-w-100 text-[0.93rem] text-muted" title={j.lastError.detail}>{t(j.lastError.text)}</div>}</td><td className="num right">{j.attempts}</td><td className="num whitespace-nowrap">{j.status === 'waiting' && dateTime(j.runAt)}</td>
          <td className="text-right whitespace-nowrap">{operator && j.status !== 'running' && <span className="inline-flex gap-1.5"><Button small icon={RotateCcw} onClick={() => retry.mutate(j.id)}>{j.status === 'waiting' ? t('Şimdi dene|Try now|Jetzt versuchen') : t('Yeniden dene|Try again|Erneut versuchen')}</Button>
            <Confirm trigger={<Button small look="danger" icon={Trash2} aria-label={t('İptal et|Cancel|Abbrechen')} />} title={t('Aktarım iptal edilsin mi?|Cancel this transfer?|Übertragung abbrechen?')} text={t('Mesaj silinmez, yalnız gönderilmez. Sonra mesaj sayfasından yeniden gönderebilirsiniz.|The message is not deleted, it is just not sent. You can send it again from its page.|Die Nachricht wird nicht gelöscht, nur nicht gesendet. Sie können sie auf ihrer Seite erneut senden.')} action={t('İptal et|Cancel the transfer|Übertragung abbrechen')} onConfirm={() => drop.mutate(j.id)} /></span>}</td></tr>))}</tbody></table>
  );
}
function Jobs({ query }: { query: ReturnType<typeof useApi<JobItem[]>> }) {
  return <Card flush><Load query={query}>{(list) => list.length === 0 ? <Empty icon={ListRestart} title={t('Bekleyen aktarım yok|No transfer is waiting|Keine wartende Übertragung')}>{t('Başarısız aktarımlar kendiliğinden, araları açılarak on iki kez denenir.|Failed transfers are repeated twelve times with growing pauses.|Fehlgeschlagene Übertragungen werden zwölfmal mit wachsenden Pausen wiederholt.')}</Empty> : <JobRows list={list} />}</Load></Card>;
}

function Ports() {
  const query = useApi<ListenerState[]>('/api/listeners'); const { admin } = useRole(); const setup = admin && <LinkButton to="/settings/network">{t('Ağ ayarları|Network settings|Netzwerkeinstellungen')}</LinkButton>;
  return <Load query={query}>{(list) => list.length === 0 ? <Card><Empty icon={Ear} title={t('Gelen bağlantı beklenmiyor|Not waiting for incoming connections|Es wird nicht auf Verbindungen gewartet')} action={setup}>{t('Ortağınız size AS2 ya da OFTP2 ile bağlanacaksa ağ ayarlarından ilgili kapıyı açın. Yalnız siz bağlanıyorsanız gerekmez.|If your partner connects to you with AS2 or OFTP2, open the port in the network settings. It is not needed when only you connect.|Wenn Ihr Partner Sie per AS2 oder OFTP2 anruft, öffnen Sie den Port in den Netzwerkeinstellungen. Rufen nur Sie an, ist das nicht nötig.')}</Empty></Card> : (
    <div className="flex flex-col gap-4">{list.map((l) => (
      <Card key={`${l.kind}${l.port}`} title={<span className="flex items-center gap-2"><ArrowDownToLine className="size-4 text-muted" />{l.kind === 'as2' ? 'AS2' : 'OFTP2'} · {t('kapı|port|Port')} <span className="num">{l.port}</span>{l.tls ? <Badge tone="ok">TLS</Badge> : <Badge>{t('TLS yok|no TLS|ohne TLS')}</Badge>}</span>} actions={l.ok ? <Badge tone="ok">{t('Açık|Open|Offen')}</Badge> : <Badge tone="err">{t('Açılamadı|Could not open|Nicht geöffnet')}</Badge>}>
        {l.error && <Notice tone="err">{t((l.error as unknown as { text: string }).text)} <span className="code">{l.error.detail}</span></Notice>}
        {l.ok && !l.strangers && <p className="text-muted">{t('Tanınmayan bir arayan olmadı.|No unknown caller so far.|Bisher kein unbekannter Anrufer.')}</p>}
        {l.strangers && <><p className="mb-2">{t('Bu arayanlar hiçbir bağlantıya uymadı. Genellikle bir kimlik yanlış yazılmıştır.|These callers fit no connection. Usually an identifier is misspelt.|Diese Anrufer passen zu keiner Verbindung. Meist ist eine Kennung falsch geschrieben.')}</p><ul className="flex flex-col gap-1">{l.strangers.map((s, i) => <li key={i} className="flex flex-wrap gap-x-3"><span className="num text-muted">{dateTime(s.at)}</span><span>{t((s as unknown as { text: string }).text)} <span className="code break-all text-muted">{s.detail}</span></span></li>)}</ul></>}
      </Card>))}<p className="flex items-center gap-2 text-muted"><KeyRound className="size-4" />{t('Kapı değişiklikleri yeniden başlatınca geçerli olur.|Changes of the ports apply after a restart.|Änderungen der Ports gelten nach einem Neustart.')}</p></div>
  )}</Load>;
}

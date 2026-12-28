import { readMessage } from '@webedi/core';
import type { ReadOptions } from '@webedi/core';
import { useQuery } from '@tanstack/react-query';
import { Archive, Check, CircleX, Clock, Download, EllipsisVertical, Pause, RefreshCw, Send, UserPlus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, request, useAction, useApi, useRole } from '../api.ts';
import type { ApiError } from '../api.ts';
import { dateTime, size, t } from '../i18n.ts';
import type { MessageDetail, Partner, Stored } from '../types.ts';
import { Badge, Button, Card, Cells, Dialog, Load, Menu, Notice, Page, TypePlate } from '../ui/kit.tsx';
import { MessageState, sourceNames } from '../ui/status.tsx';
import { Reading } from './Read.tsx';

const linkPath = { shipment: '/shipments/', invoice: '/invoices/', 'call-off': '/call-offs/', message: '/messages/' } as const;
const receiptNames = { transport: 'Teslim onayı|Delivery receipt|Zustellbestätigung', syntax: 'Biçim onayı (CONTRL, 997)|Syntax confirmation (CONTRL, 997)|Syntaxbestätigung (CONTRL, 997)', application: 'İş onayı|Application confirmation|Anwendungsbestätigung' } as const;

/** The way of an outgoing message: sent, delivered, accepted. */
function Way({ m }: { m: MessageDetail }) {
  const sent = ['sent', 'delivered', 'accepted', 'rejected'].includes(m.status);
  return (
    <Card title={t('Gönderim|Delivery|Zustellung')}>
      <ol className="flex flex-col gap-3">
        <li className="flex gap-2.5">{sent ? <Check className="mt-0.5 size-4 text-ok" /> : m.status === 'failed' ? <CircleX className="mt-0.5 size-4 text-err" /> : <Clock className="mt-0.5 size-4 text-muted" />}
          <div><p className="font-medium">{m.connectionName ? `${m.connectionName}: ` : ''}{sent ? t('gönderildi|sent|gesendet') : m.status === 'failed' ? t('gönderilemedi|not sent|nicht gesendet') : t('bekliyor|waiting|wartet')}</p>
            {m.job?.error && !sent && <p className="text-err">{t(m.job.error.text)}</p>}
            {m.job && m.job.status === 'waiting' && m.job.attempts > 0 && <p className="text-muted">{t('Deneme {n}, sıradaki {at}|Attempt {n}, next at {at}|Versuch {n}, nächster um {at}', { n: m.job.attempts, at: dateTime(m.job.runAt) })}</p>}
            {!m.connectionName && !sent && <p className="text-muted">{t('Bu ortak için gönderim bağlantısı seçilmemiş.|No connection for sending is chosen for this partner.|Für diesen Partner ist keine Versandverbindung gewählt.')}</p>}</div></li>
        {m.receipts.map((r, i) => <li key={i} className="flex gap-2.5">{r.status === 'rejected' ? <CircleX className="mt-0.5 size-4 text-err" /> : <Check className="mt-0.5 size-4 text-ok" />}<div><p className="font-medium">{t(receiptNames[r.kind])} <span className="num font-normal text-muted">{dateTime(r.at)}</span></p>{r.text && <p className={r.status === 'rejected' ? 'text-err' : 'text-muted'}>{r.text}</p>}{r.messageId && <Link to={`/messages/${r.messageId}`} className="text-brand-text underline underline-offset-2">{t('Onay mesajını aç|Open the confirmation|Bestätigung öffnen')}</Link>}</div></li>)}
        {sent && m.receipts.length === 0 && <li className="flex gap-2.5 text-muted"><Clock className="mt-0.5 size-4" />{t('Alıcının onayı henüz gelmedi.|The recipient has not confirmed yet.|Der Empfänger hat noch nicht bestätigt.')}</li>}
      </ol>
    </Card>
  );
}
function Assign({ m, open, onClose }: { m: MessageDetail; open: boolean; onClose: () => void }) {
  const partners = useApi<Stored<Partner>[]>(open && '/api/master/partners').data; const [id, setId] = useState(''); const go = useNavigate();
  const run = useAction(() => api.post(`/api/messages/${m.id}/reprocess`, { partnerId: Number(id) }), { done: 'Mesaj yeniden işlendi.|The message was processed again.|Die Nachricht wurde neu verarbeitet.', then: onClose });
  return (
    <Dialog open={open} onClose={onClose} title={t('Göndereni tanıt|Identify the sender|Absender zuordnen')} footer={<><Button onClick={onClose}>{t('Vazgeç|Cancel|Abbrechen')}</Button><Button look="primary" disabled={!id} busy={run.isPending} onClick={() => run.mutate()}>{t('Ata ve işle|Assign and process|Zuordnen und verarbeiten')}</Button></>}>
      <p className="mb-4">{t('Dosyadaki gönderen kimliği|Sender ID in the file|Absenderkennung in der Datei')}: <strong className="code">{m.sender ?? '–'}</strong></p>
      <label><span className="mb-1 block font-medium">{t('Var olan ortak|Existing partner|Vorhandener Partner')}</span><select className="input" value={id} onChange={(e) => setId(e.target.value)}><option value="">{t('Seçin|Choose|Auswählen')}</option>{partners?.map((p) => <option key={p.id} value={p.id}>{p.data.name}</option>)}</select></label>
      <p className="mt-4 text-muted">{t('ya da|or|oder')}</p>
      <Button className="mt-2" icon={UserPlus} onClick={() => void go(`/partners/new?message=${m.id}`)}>{t('Bu mesajdan yeni ortak oluştur|Create a partner from this message|Partner aus dieser Nachricht anlegen')}</Button>
    </Dialog>
  );
}

export function MessagePage() {
  const { id } = useParams(); const q = useApi<MessageDetail>(`/api/messages/${id}`); const { operator } = useRole(); const go = useNavigate(); const [assign, setAssign] = useState(false);
  const bytes = useQuery<Uint8Array, ApiError>({ queryKey: [`/api/messages/${id}/content`], queryFn: async () => new Uint8Array(await (await request(`/api/messages/${id}/content`)).arrayBuffer()), staleTime: Infinity });
  const options = JSON.stringify(q.data?.readOptions ?? {});
  const result = useMemo(() => { if (!bytes.data || !q.data) return undefined; try { return readMessage(bytes.data, JSON.parse(options) as ReadOptions); } catch (e) { console.error(e); return undefined; } }, [bytes.data, options, Boolean(q.data)]);
  const send = useAction(() => api.post(`/api/messages/${id}/send`), { done: 'Mesaj sıraya alındı.|The message is queued.|Die Nachricht ist eingereiht.' }); const hold = useAction(() => api.post(`/api/messages/${id}/hold`));
  const again = useAction(() => api.post(`/api/messages/${id}/reprocess`, {}), { done: 'Mesaj yeniden işlendi.|The message was processed again.|Die Nachricht wurde neu verarbeitet.' });
  const archive = useAction((archived: boolean) => api.post('/api/messages/archive', { ids: [Number(id)], archived }), { then: () => void go('/messages') });
  return (
    <Load query={q}>{(m) => {
      const parts = new Map(m.links.filter((l) => l.kind === 'call-off').map((l) => [l.text, `/call-offs/${l.id}`])); const others = [...new Map(m.links.filter((l) => l.kind !== 'call-off').map((l) => [`${l.kind}${l.id}`, l])).values()];
      return (
        <Page wide back="/messages" title={<span className="flex flex-wrap items-center gap-2.5"><TypePlate>{m.types || '?'}</TypePlate><span className="code">{m.ref ?? m.fileName}</span></span>} sub={<span className="flex flex-wrap items-center gap-2"><MessageState status={m.status} />{m.test && <Badge tone="warn">{t('Test mesajı|Test message|Testnachricht')}</Badge>}<span>{t(result?.documents[0]?.title ?? m.title)}</span></span>}
          actions={<>
            {operator && m.direction === 'out' && ['draft', 'failed', 'held', 'rejected'].includes(m.status) && <Button look="primary" icon={Send} busy={send.isPending} onClick={() => send.mutate()}>{m.status === 'draft' ? t('Gönder|Send|Senden') : t('Yeniden gönder|Send again|Erneut senden')}</Button>}
            {operator && m.status === 'queued' && <Button icon={Pause} busy={hold.isPending} onClick={() => hold.mutate()}>{t('Beklet|Hold|Anhalten')}</Button>}
            <a className="contents" href={`/api/messages/${m.id}/content?download=1`} download><Button icon={Download}>{t('Dosyayı indir|Download file|Datei herunterladen')}</Button></a>
            {operator && <Menu trigger={<Button icon={EllipsisVertical} aria-label={t('Diğer işlemler|More actions|Weitere Aktionen')} />} items={[
              m.direction === 'in' && { label: t('Yeniden işle|Process again|Erneut verarbeiten'), icon: RefreshCw, onSelect: () => again.mutate() }, m.direction === 'in' && { label: t('Ortağı değiştir|Change partner|Partner ändern'), icon: UserPlus, onSelect: () => setAssign(true) },
              m.direction === 'out' && ['sent', 'delivered', 'accepted'].includes(m.status) && { label: t('Bir daha gönder|Send once more|Noch einmal senden'), icon: Send, onSelect: () => send.mutate() },
              { label: m.archived ? t('Arşivden çıkar|Restore|Zurückholen') : t('Arşivle|Archive|Archivieren'), icon: Archive, onSelect: () => archive.mutate(!m.archived) }]} />}
          </>}>
          {m.direction === 'in' && !m.partnerId && operator && <div className="mb-4"><Notice tone="warn" title={t('Gönderen tanınmadı|Unknown sender|Unbekannter Absender')} action={<Button small onClick={() => setAssign(true)}>{t('Tanıt|Identify|Zuordnen')}</Button>}>{t('Dosya saklandı ama içeriği işlenmedi. Göndereni tanıttığınızda işlenir.|The file is kept but its content was not processed. It will be once the sender is identified.|Die Datei ist gespeichert, wurde aber nicht verarbeitet. Das geschieht, sobald der Absender zugeordnet ist.')}</Notice></div>}
          <div className="grid gap-5 xl:grid-cols-[1fr_20rem]">
            <div className="min-w-0">{result ? <Reading r={result} known={{ link: (p) => parts.get(p), links: m.links, orders: m.orders }} /> : bytes.error ? <Notice tone="err">{t(bytes.error.text)}</Notice> : null}</div>
            <aside className="flex flex-col gap-4">
              {m.direction === 'out' && <Way m={m} />}
              {others.length > 0 && <Card title={t('Bağlı kayıtlar|Related records|Verknüpfungen')}><ul className="flex flex-col gap-1.5">{others.map((l) => <li key={`${l.kind}${l.id}`}><Link className="text-brand-text underline underline-offset-2" to={`${linkPath[l.kind]}${l.id}`}>{l.kind === 'shipment' ? t('Sevkiyat|Shipment|Sendung') : l.kind === 'invoice' ? t('Fatura|Invoice|Rechnung') : t('Mesaj|Message|Nachricht')} <span className="code">{l.text}</span></Link></li>)}</ul></Card>}
              <Cells min={260} items={[['Ortak|Partner|Partner', m.partnerId ? <Link className="text-brand-text underline underline-offset-2" to={`/partners/${m.partnerId}`}>{m.partnerName}</Link> : t('Tanınmadı|Unknown|Unbekannt')], ['Gönderen → alıcı|Sender → recipient|Absender → Empfänger', `${m.sender ?? '–'} → ${m.recipient ?? '–'}`, 'code'], ['Aktarım no.|Interchange no.|Übertragungsnummer', m.interchangeRef, 'code'], ['Dosya|File|Datei', `${m.fileName} (${size(m.size)})`], [m.direction === 'in' ? 'Geliş|Received|Eingang' : 'Oluşturma|Created|Erstellt', `${dateTime(m.createdAt)}, ${m.connectionName ?? t(sourceNames[m.source] ?? m.source)}`]]} />
            </aside>
          </div>
          <Assign m={m} open={assign} onClose={() => setAssign(false)} />
        </Page>
      );
    }}</Load>
  );
}

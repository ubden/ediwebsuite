import clsx from 'clsx';
import { Archive, ArchiveRestore, ArrowDownLeft, ArrowUpRight, FileInput, Inbox } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, useAction, useApi, useRole } from '../api.ts';
import { dateTime, num, t } from '../i18n.ts';
import type { MessageListItem, Partner, Stored } from '../types.ts';
import { Badge, Button, Card, cards, Choice, Empty, LinkButton, Load, Page, SearchBox, TypePlate } from '../ui/kit.tsx';
import { MessageState, messageStateNames, sourceNames } from '../ui/status.tsx';
import { useFilters } from '../ui/useQueryState.ts';

export function MessagesPage() {
  const [get, set] = useFilters(); const go = useNavigate(); const { operator } = useRole(); const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const query = new URLSearchParams(['direction', 'partner', 'status', 'q', 'page', 'archived'].flatMap((k) => (get(k) ? [[k, get(k)]] : [])));
  const list = useApi<{ total: number; pageSize: number; items: MessageListItem[] }>(`/api/messages?${query}`); const partners = useApi<Stored<Partner>[]>('/api/master/partners').data; const page = Number(get('page')) || 0;
  const archived = get('archived') === '1'; const filtered = Boolean(get('q') || get('status') || get('partner') || get('direction'));
  const archive = useAction((ids: number[]) => api.post('/api/messages/archive', { ids, archived: !archived }), { then: () => setPicked(new Set()) });
  return (
    <Page wide title={t('Mesajlar|Messages|Nachrichten')} actions={<LinkButton to="/read" look="primary" icon={FileInput}>{t('Dosya al|Take over a file|Datei übernehmen')}</LinkButton>}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchBox value={get('q')} onChange={(q) => set({ q })} placeholder={t('Numara, parça, irsaliye ara|Search number, part, delivery note|Nummer, Teil, Lieferschein suchen')} />
        <Choice label={t('Yön|Direction|Richtung')} value={get('direction') || 'all'} onChange={(v) => set({ direction: v === 'all' ? '' : v })} options={[{ value: 'all', label: t('Hepsi|All|Alle') }, { value: 'in', label: t('Gelen|Received|Eingang') }, { value: 'out', label: t('Giden|Sent|Ausgang') }]} />
        <select className="input w-auto!" aria-label={t('Durum|Status|Status')} value={get('status')} onChange={(e) => set({ status: e.target.value })}><option value="">{t('Her durum|Any status|Jeder Status')}</option>{messageStateNames.map((s) => <option key={s.value} value={s.value}>{t(s.label)}</option>)}</select>
        <select className="input w-auto! max-w-56" aria-label={t('Ortak|Partner|Partner')} value={get('partner')} onChange={(e) => set({ partner: e.target.value })}><option value="">{t('Her ortak|Any partner|Jeder Partner')}</option>{partners?.map((p) => <option key={p.id} value={p.id}>{p.data.name}</option>)}</select>
        <label className="flex items-center gap-2"><input type="checkbox" className="check" checked={archived} onChange={(e) => { setPicked(new Set()); set({ archived: e.target.checked ? '1' : '' }); }} />{t('Arşiv|Archive|Archiv')}</label>
        {operator && picked.size > 0 && <Button icon={archived ? ArchiveRestore : Archive} className="ml-auto" busy={archive.isPending} onClick={() => archive.mutate([...picked])}>{archived ? t('Arşivden çıkar ({n})|Restore ({n})|Zurückholen ({n})', { n: picked.size }) : t('Arşivle ({n})|Archive ({n})|Archivieren ({n})', { n: picked.size })}</Button>}
      </div>
      <Card flush>
        <Load query={list}>{(d) => d.items.length === 0 ? (
          <Empty icon={Inbox} title={filtered || archived ? t('Bu seçime uyan mesaj yok|No message matches|Keine passende Nachricht') : t('Henüz mesaj yok|No messages yet|Noch keine Nachrichten')}>{!filtered && !archived && t('Bir dosyayı sayfaya bırakın ya da bir bağlantı kurun, gelen mesajlar burada görünür.|Drop a file on the page or set up a connection. Incoming messages appear here.|Datei auf die Seite ziehen oder eine Verbindung einrichten. Eingehende Nachrichten erscheinen hier.')}</Empty>
        ) : (<>
          <table ref={cards} className="table cards rows-link">
            <thead><tr>{operator && <th className="w-8"><input type="checkbox" className="check" aria-label={t('Hepsini seç|Select all|Alle auswählen')} checked={d.items.every((m) => picked.has(m.id))} onChange={(e) => setPicked(e.target.checked ? new Set(d.items.map((m) => m.id)) : new Set())} /></th>}<th className="w-8" /><th>{t('Tür|Type|Typ')}</th><th>{t('Numara|Number|Nummer')}</th><th>{t('Ortak|Partner|Partner')}</th><th>{t('Yol|Channel|Weg')}</th><th>{t('Durum|Status|Status')}</th><th className="right">{t('Zaman|Time|Zeit')}</th></tr></thead>
            <tbody>{d.items.map((m) => (
              <tr key={m.id} onClick={() => void go(`/messages/${m.id}`)} className={clsx(m.unread && 'font-semibold')}>
                {operator && <td onClick={(e) => e.stopPropagation()}><input type="checkbox" className="check" aria-label={t('Seç|Select|Auswählen')} checked={picked.has(m.id)} onChange={() => setPicked((o) => { const s = new Set(o); if (!s.delete(m.id)) s.add(m.id); return s; })} /></td>}
                <td>{m.direction === 'in' ? <ArrowDownLeft className="size-4 text-brand-text" aria-label={t('Gelen|Received|Eingang')} /> : <ArrowUpRight className="size-4 text-ok" aria-label={t('Giden|Sent|Ausgang')} />}</td>
                <td className="whitespace-nowrap"><TypePlate>{m.types || '?'}</TypePlate>{m.test && <span className="ml-1.5"><Badge tone="warn">Test</Badge></span>}</td>
                <td><a href={`/messages/${m.id}`} onClick={(e) => { e.preventDefault(); }} className="code">{m.ref ?? '–'}</a><span className="block max-w-72 truncate text-[0.9rem] font-normal text-muted">{m.fileName}</span></td>
                <td>{m.partnerName ?? <span className="font-normal text-warn">{t('Tanınmadı|Unknown|Unbekannt')}</span>}</td><td className="font-normal text-muted">{m.connectionName ?? t(sourceNames[m.source] ?? m.source)}</td>
                <td className="font-normal"><MessageState status={m.status} />{m.errors > 0 && <span className="ml-2 text-err">{t('{n} hata|{n} {n?error:errors}|{n} Fehler', { n: m.errors })}</span>}</td><td className="num right font-normal whitespace-nowrap text-muted">{dateTime(m.createdAt)}</td>
              </tr>
            ))}</tbody>
          </table>
          {d.total > d.pageSize && <div className="flex items-center justify-between border-t border-line px-4 py-2.5"><span className="num text-muted">{num(page * d.pageSize + 1)}–{num(Math.min(d.total, (page + 1) * d.pageSize))} / {num(d.total)}</span><span className="flex gap-2"><Button small disabled={page === 0} onClick={() => set({ page: String(page - 1) })}>{t('Önceki|Previous|Zurück')}</Button><Button small disabled={(page + 1) * d.pageSize >= d.total} onClick={() => set({ page: String(page + 1) })}>{t('Sonraki|Next|Weiter')}</Button></span></div>}
        </>)}</Load>
      </Card>
    </Page>
  );
}

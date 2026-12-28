import { sortDemands } from '@webedi/core';
import clsx from 'clsx';
import { Archive, Boxes, EllipsisVertical, PackagePlus, PencilRuler } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, refresh, useAction, useApi, useRole } from '../api.ts';
import { date, dateTime, num, signed, t } from '../i18n.ts';
import type { CallOffDetail } from '../types.ts';
import { when } from '../ui/Business.tsx';
import { CumulativeChart } from '../ui/CumulativeChart.tsx';
import { Badge, Button, Card, Cells, Dialog, Empty, LinkButton, Load, Menu, Notice, Page, Tabs, TextInput } from '../ui/kit.tsx';
import { ReportedStockView } from '../ui/Reports.tsx';
import { demandNames, packNames, unitName, zoneNames, zoneTone } from '../ui/status.tsx';

const weekStart = (d: string): string => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); };
/** ISO week: the week belongs to the year of its Thursday. */
const weekNo = (d: string): number => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + 4 - (x.getUTCDay() || 7)); return Math.ceil(((x.getTime() - Date.UTC(x.getUTCFullYear(), 0, 1, 12)) / 86_400_000 + 1) / 7); };

/** Versions of the call-off side by side, week by week. */
function Versions({ d }: { d: CallOffDetail }) {
  const { weeks, rows } = useMemo(() => {
    const list = d.history.map((h) => { const m = new Map<string, number>(); for (const x of h.item.demands) { const k = x.from ? weekStart(x.from) : '0'; m.set(k, (m.get(k) ?? 0) + x.quantity); } return { h, m }; });
    return { weeks: [...new Set(list.flatMap((r) => [...r.m.keys()]))].sort().slice(0, 40), rows: list };
  }, [d]);
  return (
    <div className="overflow-x-auto rounded-md border border-line-strong">
      <table className="num border-collapse text-right whitespace-nowrap">
        <thead><tr className="text-[0.88rem] text-muted"><th className="sticky left-0 z-10 bg-surface px-3 py-2 text-left font-medium">{t('Çağrı|Call-off|Abruf')}</th><th className="px-3 py-2 font-medium">{t('Alınan|Received|Eingang')}</th>{weeks.map((w) => <th key={w} className="px-2.5 py-2 font-medium">{w === '0' ? t('Hemen|Now|Sofort') : <>{t('H|W|KW')}{weekNo(w)}<span className="block font-normal">{date(w, { year: false })}</span></>}</th>)}</tr></thead>
        <tbody>{rows.map(({ h, m }, i) => {
          const older = rows[i + 1]?.m;
          return (
            <tr key={h.itemId} className="border-t border-line">
              <th className="sticky left-0 z-10 bg-surface px-3 py-2 text-left font-normal">{h.messageId ? <Link to={`/messages/${h.messageId}`} className="font-semibold text-brand-text hover:underline">{h.callOffNo ?? '–'}</Link> : <strong>{h.callOffNo ?? '–'}</strong>} <span className="text-muted">{date(h.callOffDate)}</span>{h.current && <span className="ml-2"><Badge tone="ok">{t('geçerli|current|gültig')}</Badge></span>}</th>
              <td className="px-3 py-2 text-muted">{num(h.item.cumReceived)}</td>
              {weeks.map((w) => { const v = m.get(w) ?? 0; const diff = older ? v - (older.get(w) ?? 0) : 0; return <td key={w} className={clsx('px-2.5 py-2', diff > 0 ? 'bg-ok-soft' : diff < 0 ? 'bg-warn-soft' : '')}>{v ? num(v) : <span className="text-muted">·</span>}{diff !== 0 && <span className={clsx('block text-[0.85rem]', diff > 0 ? 'text-ok' : 'text-warn')}>{signed(diff)}</span>}</td>; })}
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}
function CounterDialog({ id, now, open, onClose }: { id: string; now: number | undefined; open: boolean; onClose: () => void }) {
  const [quantity, setQuantity] = useState(''); const [note, setNote] = useState('');
  const save = useAction(() => api.post(`/api/call-offs/${id}/shipped`, { quantity: Number(quantity.replace(',', '.')), note }), { done: 'Sayaç düzeltildi.|The counter was corrected.|Der Zähler wurde korrigiert.', then: () => { onClose(); void refresh('/api/call-offs'); } });
  return (
    <Dialog open={open} onClose={onClose} title={t('Sevk sayacını düzelt|Correct the shipped counter|Lieferzähler korrigieren')} footer={<><Button onClick={onClose}>{t('Vazgeç|Cancel|Abbrechen')}</Button><Button look="primary" busy={save.isPending} disabled={!/^\d+([.,]\d+)?$/.test(quantity) || note.trim() === ''} onClick={() => save.mutate()}>{t('Kaydet|Save|Speichern')}</Button></>}>
      <p className="mb-4 text-muted">{t('Şimdiki değer|Current value|Aktueller Wert')}: <strong className="num text-ink">{now === undefined ? '–' : num(now)}</strong>. {t('Bugüne kadar gönderdiğiniz toplam miktarı yazın.|Enter the total quantity you have shipped so far.|Geben Sie die bisher insgesamt versendete Menge ein.')}</p>
      <label className="mb-4 block"><span className="mb-1 block font-medium">{t('Doğru toplam|Correct total|Richtige Gesamtmenge')}</span><TextInput inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} /></label>
      <label className="block"><span className="mb-1 block font-medium">{t('Neden|Reason|Grund')}</span><TextInput value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder={t('Sayım, eski programdan aktarım…|Stock count, taken over from old system…|Inventur, Übernahme aus Altsystem …')} /></label>
    </Dialog>
  );
}
const ledgerNames: Record<string, string> = { opening: 'Başlangıç|Opening value|Anfangswert', shipment: 'Sevkiyat|Shipment|Sendung', cancellation: 'İptal|Cancellation|Storno', correction: 'Düzeltme|Correction|Korrektur', reset: 'Sayaç sıfırlama|Counter reset|Zähler genullt' };

export function CallOffPage() {
  const { id = '' } = useParams(); const q = useApi<CallOffDetail>(`/api/call-offs/${id}`); const { operator } = useRole(); const go = useNavigate(); const [fix, setFix] = useState(false); const [retire, setRetire] = useState(false);
  const follow = useAction((minus: number) => api.post(`/api/call-offs/${id}/reset`, { minus }), { done: 'Sayaç müşterininkiyle eşitlendi.|The counter follows the customer now.|Der Zähler folgt jetzt dem Kunden.', then: () => void refresh('/api/call-offs') });
  const drop = useAction(() => api.delete(`/api/call-offs/${id}`), { then: () => void go('/call-offs') });
  const ship = useAction((quantity: number) => api.post<{ ids: number[] }>('/api/shipments', { lines: [{ itemId: Number(id), quantity }] }), { then: (r) => void go(`/shipments/${r.ids[0]}`) });
  return (
    <Load query={q}>{(d) => {
      const p = d.position; const today = new Date().toLocaleDateString('sv'); const running = p.shipped ?? p.cumReceived;
      const points = sortDemands(p.rows.map((r) => r.demand)).length > 0 ? Object.values(Object.groupBy(p.rows.filter((r) => r.demand.type !== 'rest'), (r) => (!r.demand.from || r.demand.from < today ? today : r.demand.from))).map((g) => ({ date: !g![0]!.demand.from || g![0]!.demand.from < today ? today : g![0]!.demand.from, required: g!.at(-1)!.required, quantity: g!.reduce((n, r) => n + r.demand.quantity, 0) })) : [];
      return (
        <Page wide back="/call-offs" title={<span className="code whitespace-pre">{p.customerPart}</span>} sub={<>{p.description ? `${p.description} · ` : ''}<Link to={`/partners/${p.partnerId}`} className="hover:underline">{p.partnerName}</Link>{p.plant && ` · ${t('Tesis|Plant|Werk')} ${p.plant}`}{p.unloadingPoint && ` · ${p.unloadingPoint}`}</>}
          actions={operator && <>
            {d.part ? <LinkButton to={`/master/parts?open=${d.part.id}`} icon={Boxes}>{t('Parça kaydı|Part data|Teilestamm')}</LinkButton> : <LinkButton to={`/master/parts?new=${id}`} icon={PackagePlus}>{t('Parça kaydı oluştur|Create part data|Teilestamm anlegen')}</LinkButton>}
            {p.openTotal > 0 && <Button look="primary" busy={ship.isPending} onClick={() => ship.mutate(p.dueNow || p.nextQuantity || 0)}>{t('{n} için sevkiyat hazırla|Prepare shipment for {n}|Sendung für {n} vorbereiten', { n: p.dueNow || p.nextQuantity || 0 })}</Button>}
            <Menu trigger={<Button icon={EllipsisVertical} aria-label={t('Diğer işlemler|More actions|Weitere Aktionen')} />} items={[{ label: t('Sevk sayacını düzelt|Correct shipped counter|Lieferzähler korrigieren'), icon: PencilRuler, onSelect: () => setFix(true) }, { label: t('Listeden çıkar|Take off the list|Von der Liste nehmen'), icon: Archive, onSelect: () => setRetire(true) }]} />
          </>}>
          <div className="mb-5 flex flex-col gap-3">
            {p.resetBy !== undefined && operator && <Notice tone="warn" title={t('Müşteri kümülatif sayacını sıfırladı|The customer reset the cumulative counter|Der Kunde hat die Fortschrittszahl genullt')} action={<Button small busy={follow.isPending} onClick={() => follow.mutate(p.resetBy!)}>{t('Eşitle|Follow|Angleichen')}</Button>}>{t('Bizim sayacımızdan {n} düşülürse yeniden eşitlenir. Sıfırlama genellikle yıl başında yapılır.|Taking {n} off our counter brings both in line again. This is usually done at the turn of the year.|Werden {n} von unserem Zähler abgezogen, stimmen beide wieder überein. Das geschieht meist zum Jahreswechsel.', { n: p.resetBy })}</Notice>}
            {p.shipped === undefined && <Notice title={t('Sevk sayacı henüz yok|No shipped counter yet|Noch kein Lieferzähler')} action={operator && <Button small onClick={() => setFix(true)}>{t('Değeri gir|Enter value|Wert eingeben')}</Button>}>{t('Yolda malınız varsa bugüne kadarki toplamı girin. Girmezseniz sayaç müşterinin aldığı miktarla başlar.|Enter your total if goods are on their way. Otherwise the counter starts with the quantity the customer has received.|Geben Sie Ihre Gesamtmenge ein, falls Ware unterwegs ist. Sonst beginnt der Zähler mit der Eingangsmenge des Kunden.')}</Notice>}
          </div>
          <Cells className="mb-5" min={140} items={[['Müşterinin aldığı|Received by customer|Beim Kunden eingegangen', num(p.cumReceived)], ['Bizim gönderdiğimiz|Shipped by us|Von uns versendet', p.shipped === undefined ? '' : num(p.shipped)], ['Yolda|In transit|Unterwegs', <span key="t" className={p.inTransit < 0 ? 'text-err' : ''}>{num(p.inTransit)}</span>],
            ['Şimdi yüklenecek|Due now|Jetzt fällig', <span key="d" className={p.dueNow > 0 ? 'text-hot' : ''}>{num(p.dueNow)}</span>], ['Toplam açık|Open in total|Offen gesamt', `${num(p.openTotal)} ${unitName(p.unit)}`], ['Çağrı no.|Call-off no.|Abrufnummer', `${p.callOffNo ?? '–'}  ${date(p.callOffDate)}`, 'code'], ['Kaynak|Source|Quelle', p.messageId ? <Link key="s" className="text-brand-text hover:underline" to={`/messages/${p.messageId}`}>{p.source}</Link> : p.source]]} />
          <Tabs items={[
            { id: 'plan', label: t('Plan|Plan|Plan'), content: (
              <div className="flex flex-col gap-5">
                {points.length > 1 && <Card title={t('Kümülatif durum|Cumulative position|Fortschrittszahlen')}><CumulativeChart points={points} received={p.cumReceived} shipped={running} today={today} /></Card>}
                <Card flush><table className="table"><thead><tr><th>{t('Müşteri istediği gün|Wanted by customer|Kundentermin')}</th><th>{t('En geç yükleme|Load by|Verladen bis')}</th><th>{t('Bağlayıcılık|Commitment|Verbindlichkeit')}</th><th className="right">{t('İstenen|Demand|Bedarf')}</th><th className="right">{t('Kümülatif|Cumulative|Fortschrittszahl')}</th><th className="right">{t('Açık|Open|Offen')}</th></tr></thead>
                  <tbody>{p.rows.map((r, i) => <tr key={i} className={r.open === 0 ? 'text-muted' : undefined}><td className="num whitespace-nowrap">{when(r.demand)}</td><td className="num whitespace-nowrap">{r.shipBy ? date(r.shipBy, { weekday: true }) : ''}</td><td><Badge tone={r.open === 0 ? 'plain' : zoneTone[r.zone] ?? 'plain'}>{t(r.open === 0 ? 'Gönderildi|Shipped|Versendet' : r.zone === 'overdue' ? zoneNames.overdue! : ['backlog', 'immediate', 'rest'].includes(r.demand.type) ? demandNames[r.demand.type] : zoneNames[r.zone]!)}</Badge></td><td className="num right">{num(r.demand.quantity)}</td><td className="num right">{num(r.required)}</td><td className="num right font-semibold">{r.open > 0 ? num(r.open) : <span className="font-normal">0</span>}</td></tr>)}</tbody></table>
                  {p.transitDays > 0 && <p className="border-t border-line px-4 py-2.5 text-muted">{t('Yükleme günü, {n} günlük yol süresi düşülerek bulunur.|The loading day allows for {n} {n?day:days} of transit.|Der Verladetag berücksichtigt {n} {n?Tag:Tage} Transportzeit.', { n: p.transitDays })}</p>}</Card>
                {d.stock.length > 0 && <Card flush title={t('Bildirilen stok|Reported stock|Gemeldeter Bestand')} hint={t('Müşterinin ya da deponun gönderdiği son stok raporu. Plana dahil edilmez.|The latest stock report of the customer or warehouse. It does not change the plan.|Der letzte Bestandsbericht des Kunden oder Lagers. Er ändert den Plan nicht.')}><ReportedStockView list={d.stock} /></Card>}
              </div>) },
            { id: 'versions', label: <>{t('Değişiklikler|Changes|Änderungen')}{p.delta ? <span className={clsx('num ml-1.5 text-[0.9rem]', p.delta > 0 ? 'text-ok' : 'text-warn')}>{signed(p.delta)}</span> : null}</>, content: (
              <Card title={t('Çağrı sürümleri, hafta hafta|Call-off versions by week|Abrufstände nach Woche')} hint={t('Renkli hücre, bir önceki sürüme göre değişen haftayı gösterir.|A coloured cell marks a week that changed against the version before.|Farbige Zellen zeigen Wochen, die sich zum vorherigen Stand geändert haben.')}><Versions d={d} />
                {d.comparison && d.comparison.receivedBetween !== 0 && !d.comparison.counterReset && <p className="mt-3 text-muted">{t('İki çağrı arasında müşteri {n} kabul etti. Toplam değişim bu miktar düşülerek hesaplanır: {d}|Between the two call-offs the customer received {n}. The total change allows for it: {d}|Zwischen beiden Abrufen hat der Kunde {n} vereinnahmt. Die Gesamtänderung berücksichtigt das: {d}', { n: d.comparison.receivedBetween, d: signed(d.comparison.delta) })}</p>}</Card>) },
            { id: 'ledger', label: t('Sevk sayacı|Shipped counter|Lieferzähler'), content: <Card flush>{d.ledger.length === 0 ? <Empty title={t('Henüz kayıt yok|No entries yet|Noch keine Einträge')} /> : <table className="table"><thead><tr><th>{t('Zaman|Time|Zeit')}</th><th>{t('İşlem|Entry|Vorgang')}</th><th>{t('Belge / not|Document / note|Beleg / Notiz')}</th><th>{t('Kullanıcı|User|Benutzer')}</th><th className="right">{t('Miktar|Quantity|Menge')}</th></tr></thead><tbody>{d.ledger.map((l) => <tr key={l.id}><td className="num whitespace-nowrap">{dateTime(l.at)}</td><td>{t(ledgerNames[l.kind]!)}</td><td>{l.shipment_id ? <Link to={`/shipments/${l.shipment_id}`} className="code text-brand-text hover:underline">{l.delivery_note_no}</Link> : l.note}</td><td className="text-muted">{l.user_name}</td><td className="num right font-semibold">{signed(l.quantity)}</td></tr>)}</tbody></table>}</Card> },
            { id: 'details', label: t('Ayrıntılar|Details|Details'), content: (
              <div className="grid gap-5 lg:grid-cols-2">
                <Card title={t('Müşterinin son kabulleri|Last receipts of the customer|Letzte Eingänge beim Kunden')}>{d.item.receipts.length === 0 ? <p className="text-muted">{t('Mesajda kabul bilgisi yok.|The message holds no receipts.|Die Nachricht enthält keine Eingänge.')}</p> : <table className="table"><tbody>{d.item.receipts.map((r, i) => <tr key={i}><td className="code">{r.deliveryNoteNo ?? '–'}</td><td className="num">{date(r.date ?? r.deliveryNoteDate)}</td><td className="num right">{num(r.quantity)}</td></tr>)}</tbody></table>}</Card>
                <Card title={t('Çağrıdaki bilgiler|Data in the call-off|Angaben im Abruf')}><Cells min={180} items={[['Sipariş no.|Order no.|Bestellnummer', d.item.orderNo, 'code'], ['Tedarikçi parça no.|Supplier part no.|Lieferanten-Teilenummer', d.item.supplierPart, 'code'], ['Depo yeri|Storage location|Lagerort', d.item.storageLocation, 'code'], ['Kullanım yeri|Point of use|Verbrauchsstelle', d.item.pointOfUse, 'code'], ['Tarihler|Dates are|Termine sind', d.item.dateBasis === 'despatch' ? t('yükleme günü|loading days|Abholtermine') : t('varış günü|arrival days|Anliefertermine')], ['Ufuk sonu|Horizon ends|Horizontende', date(d.item.horizonEnd)],
                  ...d.item.releases.map((r): [string, string] => [r.kind === 'production' ? 'Üretim onayı|Production release|Fertigungsfreigabe' : 'Malzeme onayı|Material release|Materialfreigabe', [date(r.to), r.cumulative === undefined ? '' : num(r.cumulative)].filter(Boolean).join(' · ')]), ...d.item.packaging.map((k): [string, string, 'code'] => [packNames.single, `${k.customer ?? k.supplier ?? ''} ${k.capacity ? `(${num(k.capacity)})` : ''}`, 'code'])]} />{d.item.texts.length > 0 && <p className="mt-3">{d.item.texts.join(' ')}</p>}</Card>
              </div>) },
          ]} />
          <CounterDialog id={id} now={p.shipped} open={fix} onClose={() => setFix(false)} />
          <Dialog open={retire} onClose={() => setRetire(false)} title={t('Parça listeden çıkarılsın mı?|Take the part off the list?|Teil von der Liste nehmen?')} footer={<><Button onClick={() => setRetire(false)}>{t('Vazgeç|Cancel|Abbrechen')}</Button><Button look="danger" busy={drop.isPending} onClick={() => drop.mutate()}>{t('Listeden çıkar|Take off|Entfernen')}</Button></>}>{t('Çağrı ve sayaç kayıtları silinmez. Bu parça için yeni çağrı gelirse yeniden listelenir.|Call-offs and counter entries are kept. The part is listed again when a new call-off arrives.|Abrufe und Zählereinträge bleiben erhalten. Bei einem neuen Abruf erscheint das Teil wieder.')}</Dialog>
        </Page>
      );
    }}</Load>
  );
}

import clsx from 'clsx';
import { CalendarRange, FileInput, RotateCcw, Truck } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, useAction, useApi, useRole } from '../api.ts';
import { collator, date, num, signed, t } from '../i18n.ts';
import type { OpenPosition } from '../types.ts';
import { Badge, Button, Card, cards, Choice, Empty, LinkButton, Load, Page, SearchBox } from '../ui/kit.tsx';
import { unitName } from '../ui/status.tsx';
import { toast } from '../ui/toast.tsx';
import { useFilters } from '../ui/useQueryState.ts';

/** Open quantity to load up to a day. Without a day only what is due now. */
const openUntil = (p: OpenPosition, until: string): number => (until ? Math.round(p.rows.filter((r) => r.open > 0 && r.demand.type !== 'rest' && (!r.shipBy || r.shipBy <= until)).reduce((n, r) => n + r.open, 0) * 1000) / 1000 : p.dueNow);

export function CallOffsPage() {
  const q = useApi<OpenPosition[]>('/api/call-offs'); const [get, set] = useFilters(); const { operator } = useRole(); const go = useNavigate();
  const today = new Date().toLocaleDateString('sv'); const [amounts, setAmounts] = useState<Record<number, string>>({});
  const only = get('due') === '1' ? 'due' : get('changed') === '1' ? 'changed' : 'all'; const until = get('until'); const text = get('q').toLocaleLowerCase(); const partner = get('partner'); const plant = get('plant');
  const groups = useMemo(() => {
    const c = collator();
    const list = (q.data ?? []).filter((p) => (!partner || String(p.partnerId) === partner) && (!plant || p.plant === plant) && (only === 'all' || (only === 'due' ? p.dueNow > 0 : Boolean(p.delta) || p.status === 'new' || p.resetBy !== undefined)) && (!until || openUntil(p, until) > 0)
      && (!text || [p.customerPart, p.supplierPart, p.description, p.callOffNo, p.partnerName].some((x) => x?.toLocaleLowerCase().includes(text))));
    return [...Map.groupBy(list, (p) => `${p.partnerId}|${p.plant}|${p.unloadingPoint}`).values()].sort((a, b) => c.compare(a[0]!.partnerName, b[0]!.partnerName) || c.compare(a[0]!.plant, b[0]!.plant));
  }, [q.data, partner, plant, only, until, text]);
  const create = useAction((lines: { itemId: number; quantity: number }[]) => api.post<{ ids: number[] }>('/api/shipments', { lines }), {
    then: (r) => { setAmounts({}); toast(t('{n} sevkiyat hazırlandı.|{n} {n?shipment was:shipments were} prepared.|{n} {n?Sendung wurde:Sendungen wurden} vorbereitet.', { n: r.ids.length })); void go(r.ids.length === 1 ? `/shipments/${r.ids[0]}` : '/shipments'); },
  });
  const amount = (id: number): number => Number((amounts[id] ?? '').replace(',', '.')) || 0;
  const chosen = Object.keys(amounts).map(Number).filter((id) => amount(id) > 0);
  const partners = [...new Map((q.data ?? []).map((p) => [p.partnerId, p.partnerName])).entries()];
  const fill = (list: OpenPosition[]): void => setAmounts((a) => ({ ...a, ...Object.fromEntries(list.map((p) => [p.itemId, openUntil(p, until) || (p.nextQuantity ?? 0)]).filter(([, n]) => (n as number) > 0).map(([id, n]) => [id, String(n)])) }));
  return (
    <Page wide title={t('Çağrılar|Call-offs|Abrufe')} sub={t('Yüklenecek miktarı yazın, sevkiyatı kutuları ve etiketleriyle birlikte hazırlayalım.|Enter the quantities to load. The shipment is prepared with its boxes and labels.|Zu verladende Mengen eintragen. Die Sendung wird mit Packstücken und Etiketten vorbereitet.')}>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchBox value={get('q')} onChange={(v) => set({ q: v })} placeholder={t('Parça ya da çağrı no. ara|Search part or call-off no.|Teil oder Abrufnummer suchen')} />
        <Choice label={t('Seçim|Selection|Auswahl')} value={only} onChange={(v) => set({ due: v === 'due' ? '1' : '', changed: v === 'changed' ? '1' : '' })} options={[{ value: 'all', label: t('Hepsi|All|Alle') }, { value: 'due', label: t('Bugün yüklenecek|Due today|Heute fällig'), count: q.data?.filter((p) => p.dueNow > 0).length ?? 0 }, { value: 'changed', label: t('Değişen|Changed|Geändert') }]} />
        {partners.length > 1 && <select className="input w-auto! max-w-64" aria-label={t('Müşteri|Customer|Kunde')} value={partner} onChange={(e) => set({ partner: e.target.value, plant: '' })}><option value="">{t('Bütün müşteriler|All customers|Alle Kunden')}</option>{partners.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>}
        <label className="flex items-center gap-2">{t('Şu güne kadar|Up to|Bis')}<input type="date" className="input w-auto!" value={until} onChange={(e) => set({ until: e.target.value })} /></label>
        {(plant || until) && <Button small look="ghost" icon={RotateCcw} onClick={() => set({ plant: '', until: '' })}>{t('Süzgeci kaldır|Clear filter|Filter löschen')}</Button>}
      </div>
      <Load query={q}>{(all) => all.length === 0 ? (
        <Card><Empty icon={CalendarRange} title={t('Henüz çağrı yok|No call-offs yet|Noch keine Abrufe')} action={<LinkButton to="/read" look="primary" icon={FileInput}>{t('Çağrı dosyası al|Take over a call-off file|Abrufdatei übernehmen')}</LinkButton>}>{t('VDA 4905, 4915 ya da DELFOR geldiğinde parçalar burada listelenir.|Parts are listed here once a VDA 4905, 4915 or DELFOR arrives.|Sobald VDA 4905, 4915 oder DELFOR eintrifft, stehen die Teile hier.')}</Empty></Card>
      ) : groups.length === 0 ? <Card><Empty icon={CalendarRange} title={t('Bu seçime uyan parça yok|No part matches|Kein passendes Teil')} /></Card> : (
        <div className="flex flex-col gap-5">{groups.map((g) => {
          const f = g[0]!;
          return (
            <Card key={`${f.partnerId}|${f.plant}|${f.unloadingPoint}`} flush title={<>{f.partnerName} <span className="code ml-1 font-normal text-muted">{[f.plant && `${t('Tesis|Plant|Werk')} ${f.plant}`, f.unloadingPoint].filter(Boolean).join(' · ')}</span></>} actions={operator && <Button small onClick={() => fill(g)}>{t('Açık miktarları yaz|Fill in open quantities|Offene Mengen eintragen')}</Button>}>
              <table ref={cards} className="table cards min-w-250 table-fixed">
                <thead><tr><th className="w-[24%]">{t('Parça|Part|Teil')}</th><th className="right">{t('Müşteri aldı|Received|Eingegangen')}</th><th className="right">{t('Biz gönderdik|Shipped|Versendet')}</th><th className="right">{t('Yolda|In transit|Unterwegs')}</th><th className="right">{t('Şimdi yüklenecek|Due now|Jetzt fällig')}</th><th className="right">{t('Sonraki|Next|Nächster')}</th><th className="right">{t('Değişim|Change|Änderung')}</th>{operator && <th className="right w-36">{t('Yükle|Load|Laden')}</th>}</tr></thead>
                <tbody>{g.map((p) => (
                  <tr key={p.itemId} className={clsx(amount(p.itemId) > 0 && 'bg-brand-soft/50')}>
                    <td><Link to={`/call-offs/${p.itemId}`} className="code font-semibold whitespace-pre text-brand-text hover:underline">{p.customerPart}</Link>{p.hasShortTerm && <span className="ml-2"><Badge title={t('Kısa dönem çağrı da var|A short-term call-off exists too|Feinabruf vorhanden')}>{t('Kısa dönem|Short-term|Feinabruf')}</Badge></span>}<span className="block text-muted">{p.description ?? p.supplierPart}</span></td>
                    <td className="num right">{num(p.cumReceived)}</td><td className="num right">{p.shipped === undefined ? <span className="text-muted" title={t('Henüz sayaç yok, müşterinin aldığı miktarla başlanır.|No counter yet, it starts with the received quantity.|Noch kein Zähler, er beginnt mit der Eingangsmenge.')}>–</span> : num(p.shipped)}</td>
                    <td className={clsx('num right', p.inTransit < 0 && 'font-semibold text-err')}>{p.resetBy !== undefined ? <Badge tone="warn">{t('Sayaç sıfırlandı|Counter reset|Zähler genullt')}</Badge> : p.inTransit === 0 ? '0' : num(p.inTransit)}</td>
                    <td className="num right">{p.dueNow > 0 ? <strong className={p.rows.some((r) => r.open > 0 && r.demand.type !== 'rest' && (r.zone === 'overdue' || (r.shipBy !== undefined && r.shipBy < today))) ? 'text-err' : 'text-hot'}>{num(p.dueNow)}</strong> : <span className="text-muted">0</span>} <span className="text-[0.88rem] text-muted">{unitName(p.unit)}</span></td>
                    <td className="num right whitespace-nowrap">{p.nextQuantity ? <>{num(p.nextQuantity)}<span className="block text-[0.9rem] text-muted">{p.nextDate ? date(p.nextDate, { weekday: true }) : t('tarih yok|no date|ohne Datum')}</span></> : '–'}</td>
                    <td className="num right">{p.status === 'new' ? <Badge tone="brand">{t('Yeni|New|Neu')}</Badge> : p.delta ? <span className={p.delta > 0 ? 'text-ok' : 'text-warn'}>{signed(p.delta)}</span> : <span className="text-muted">0</span>}</td>
                    {operator && <td className="num right"><input className="input num max-w-30 text-right" inputMode="decimal" aria-label={`${t('Yüklenecek miktar|Quantity to load|Zu ladende Menge')} ${p.customerPart}`} placeholder={openUntil(p, until) > 0 ? String(openUntil(p, until)) : '0'} value={amounts[p.itemId] ?? ''} onChange={(e) => setAmounts((a) => ({ ...a, [p.itemId]: e.target.value.replace(/[^\d.,]/g, '') }))} />{!p.canPack && amount(p.itemId) > 0 && <span className="mt-1 block text-[0.88rem] text-warn">{t('Kutu ayarı eksik|Box data is missing|Behälterdaten fehlen')}</span>}</td>}
                  </tr>
                ))}</tbody>
              </table>
            </Card>
          );
        })}</div>
      )}</Load>
      {chosen.length > 0 && (
        <div className="sticky bottom-3 z-20 mx-auto mt-5 flex w-fit max-w-full flex-wrap items-center gap-3 rounded-lg border border-line-strong bg-surface px-4 py-2.5 shadow-card">
          <span>{t('{n} parça seçildi|{n} {n?part:parts} chosen|{n} {n?Teil:Teile} gewählt', { n: chosen.length })}</span><Button look="ghost" onClick={() => setAmounts({})}>{t('Temizle|Clear|Leeren')}</Button>
          <Button look="primary" icon={Truck} busy={create.isPending} onClick={() => create.mutate(chosen.map((itemId) => ({ itemId, quantity: amount(itemId) })))}>{t('Sevkiyatı hazırla|Prepare shipment|Sendung vorbereiten')}</Button>
        </div>
      )}
    </Page>
  );
}

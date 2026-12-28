import { FilePlus2, ReceiptText, Truck } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, useAction, useApi, useRole } from '../api.ts';
import { date, num, t } from '../i18n.ts';
import type { Partner, ShipmentListItem, Stored } from '../types.ts';
import { Badge, Button, Card, cards, Choice, Dialog, Empty, LinkButton, Load, Page, SearchBox } from '../ui/kit.tsx';
import { EventBadge } from '../ui/Reports.tsx';
import { MessageState, ShipmentState } from '../ui/status.tsx';
import { useFilters } from '../ui/useQueryState.ts';

function NewEmpty({ open, onClose }: { open: boolean; onClose: () => void }) {
  const partners = useApi<Stored<Partner>[]>(open && '/api/master/partners').data?.filter((p) => p.data.role === 'customer'); const plants = useApi<Stored<{ partnerId: number; code: string; name: string }>[]>(open && '/api/master/plants').data; const [partner, setPartner] = useState(''); const [plant, setPlant] = useState(''); const go = useNavigate();
  const make = useAction(() => api.post<{ ids: number[] }>('/api/shipments', { partnerId: Number(partner), ...(plant ? { plant } : {}) }), { then: (r) => void go(`/shipments/${r.ids[0]}`) });
  return (
    <Dialog open={open} onClose={onClose} title={t('Çağrısız sevkiyat|Shipment without a call-off|Sendung ohne Abruf')} footer={<><Button onClick={onClose}>{t('Vazgeç|Cancel|Abbrechen')}</Button><Button look="primary" disabled={!partner} busy={make.isPending} onClick={() => make.mutate()}>{t('Oluştur|Create|Anlegen')}</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <label><span className="mb-1 block font-medium">{t('Müşteri|Customer|Kunde')}</span><select className="input" value={partner} onChange={(e) => { setPartner(e.target.value); setPlant(''); }}><option value="">{t('Seçin|Choose|Auswählen')}</option>{partners?.map((p) => <option key={p.id} value={p.id}>{p.data.name}</option>)}</select></label>
        <label><span className="mb-1 block font-medium">{t('Tesis|Plant|Werk')}</span><select className="input" value={plant} onChange={(e) => setPlant(e.target.value)}><option value="">–</option>{plants?.filter((p) => String(p.data.partnerId) === partner).map((p) => <option key={p.id} value={p.data.code}>{p.data.code} {p.data.name}</option>)}</select></label>
      </div>
    </Dialog>
  );
}
export function ShipmentsPage() {
  const [get, set] = useFilters(); const go = useNavigate(); const { operator } = useRole(); const [picked, setPicked] = useState<ReadonlySet<number>>(new Set()); const [empty, setEmpty] = useState(false);
  const q = useApi<ShipmentListItem[]>(`/api/shipments?${new URLSearchParams({ ...(get('status') ? { status: get('status') } : {}), ...(get('q') ? { q: get('q') } : {}) })}`);
  const invoice = useAction((shipmentIds: number[]) => api.post<{ id: number }>('/api/invoices', { shipmentIds }), { then: (r) => void go(`/invoices/${r.id}`) });
  const chosen = (q.data ?? []).filter((s) => picked.has(s.id)); const sameCustomer = new Set(chosen.map((s) => s.partnerId)).size === 1;
  return (
    <Page wide title={t('Sevkiyatlar|Shipments|Sendungen')} actions={operator && <><Button icon={FilePlus2} onClick={() => setEmpty(true)}>{t('Çağrısız sevkiyat|Without a call-off|Ohne Abruf')}</Button><LinkButton to="/call-offs?due=1" look="primary" icon={Truck}>{t('Çağrıdan hazırla|From call-offs|Aus Abrufen')}</LinkButton></>}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchBox value={get('q')} onChange={(v) => set({ q: v })} placeholder={t('Sevkiyat, irsaliye, parça ara|Search shipment, delivery note, part|Sendung, Lieferschein, Teil suchen')} />
        <Choice label={t('Durum|Status|Status')} value={get('status') || 'all'} onChange={(v) => set({ status: v === 'all' ? '' : v })} options={[{ value: 'all', label: t('Hepsi|All|Alle') }, { value: 'draft', label: t('Hazırlanan|In preparation|In Vorbereitung') }, { value: 'sent', label: t('Yola çıkan|Despatched|Versendet') }, { value: 'cancelled', label: t('İptal|Cancelled|Storniert') }]} />
        {operator && picked.size > 0 && <Button className="ml-auto" icon={ReceiptText} busy={invoice.isPending} disabled={!sameCustomer} title={sameCustomer ? undefined : t('Yalnız aynı müşterinin sevkiyatları bir faturaya girer.|Only shipments of the same customer fit on one invoice.|Nur Sendungen desselben Kunden passen auf eine Rechnung.')} onClick={() => invoice.mutate([...picked])}>{t('Fatura hazırla ({n})|Prepare invoice ({n})|Rechnung vorbereiten ({n})', { n: picked.size })}</Button>}
      </div>
      <Card flush><Load query={q}>{(list) => list.length === 0 ? <Empty icon={Truck} title={get('q') || get('status') ? t('Bu seçime uyan sevkiyat yok|No shipment matches|Keine passende Sendung') : t('Henüz sevkiyat yok|No shipments yet|Noch keine Sendungen')} action={operator && <LinkButton to="/call-offs">{t('Çağrılara git|Go to call-offs|Zu den Abrufen')}</LinkButton>} /> : (
        <table ref={cards} className="table cards rows-link"><thead><tr>{operator && <th className="w-8" />}<th>{t('Sevkiyat|Shipment|Sendung')}</th><th>{t('Müşteri|Customer|Kunde')}</th><th>{t('Yola çıkış|Despatch|Versand')}</th><th className="right">{t('Kutu|Boxes|Packstücke')}</th><th className="right">{t('Brüt|Gross|Brutto')}</th><th>{t('Durum|Status|Status')}</th><th>{t('Sevk bildirimi|Despatch advice|Lieferavis')}</th></tr></thead>
          <tbody>{list.map((s) => (
            <tr key={s.id} onClick={() => void go(`/shipments/${s.id}`)}>
              {operator && <td onClick={(e) => e.stopPropagation()}>{s.status === 'sent' && !s.invoiced && <input type="checkbox" className="check" aria-label={t('Fatura için seç|Choose for invoice|Für Rechnung wählen')} checked={picked.has(s.id)} onChange={() => setPicked((o) => { const n = new Set(o); if (!n.delete(s.id)) n.add(s.id); return n; })} />}</td>}
              <td><a href={`/shipments/${s.id}`} onClick={(e) => e.preventDefault()} className="code font-semibold">{s.shipmentNo}</a><span className="code block text-muted">{s.deliveryNotes.filter(Boolean).join(', ')}</span></td>
              <td>{s.partnerName}<span className="code block text-muted">{[s.plant, s.unloadingPoint].filter(Boolean).join(' · ')}</span></td><td className="num whitespace-nowrap">{date(s.despatch.slice(0, 10))}<span className="block text-muted">{s.despatch.slice(11)}</span></td>
              <td className="num right">{num(s.boxes)}</td><td className="num right whitespace-nowrap">{s.grossKg ? `${num(s.grossKg, 1)} kg` : ''}</td><td><span className="inline-flex flex-wrap gap-1.5"><ShipmentState status={s.status} />{s.lastEvent && <EventBadge event={s.lastEvent.event} />}{s.invoiced && <Badge>{t('Faturalı|Invoiced|Berechnet')}</Badge>}</span></td><td>{s.messageStatus && <MessageState status={s.messageStatus} />}</td>
            </tr>))}</tbody></table>
      )}</Load></Card>
      <NewEmpty open={empty} onClose={() => setEmpty(false)} />
    </Page>
  );
}

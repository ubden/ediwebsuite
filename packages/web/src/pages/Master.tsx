/** Parts, plants and packaging. */
import type { FormValues } from '@webedi/core';
import { Boxes, Factory, FileSpreadsheet, Package, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api, refresh, useAction, useApi, useRole } from '../api.ts';
import { RecordDialog } from '../forms/Record.tsx';
import { collator, money, num, t } from '../i18n.ts';
import { ImportDialog } from '../master/Import.tsx';
import type { CallOffDetail, ImportResult, Packaging, Part, Partner, Plant, Stored } from '../types.ts';
import { Badge, Button, Card, cards, Empty, Load, Page, SearchBox, Tabs } from '../ui/kit.tsx';
import type { Icon } from '../ui/kit.tsx';
import { unitName } from '../ui/status.tsx';
import { useFilters } from '../ui/useQueryState.ts';

type Name = 'parts' | 'plants' | 'packagings';
const names: Record<Name, { icon: Icon; many: string; add: string; edit: string; empty: string; hint: string }> = {
  parts: { icon: Boxes, many: 'Parçalar|Parts|Teile', add: 'Yeni parça|New part|Neues Teil', edit: 'Parça|Part|Teil', empty: 'Henüz parça yok|No parts yet|Noch keine Teile', hint: 'Paketleme bilgisi girilen parçaların paketleri ve etiketleri kendiliğinden hazırlanır.|Packages and labels of parts with a packing instruction are prepared for you.|Für Teile mit Packvorschrift werden Packstücke und Etiketten automatisch vorbereitet.' },
  plants: { icon: Factory, many: 'Tesisler|Plants|Werke', add: 'Yeni tesis|New plant|Neues Werk', edit: 'Tesis|Plant|Werk', empty: 'Henüz tesis yok|No plants yet|Noch keine Werke', hint: 'Teslim adresi ve boşaltma noktaları etikete ve sevk bildirimine buradan gelir.|Delivery address and unloading points of labels and despatch advices come from here.|Lieferadresse und Abladestellen für Etiketten und Lieferavise kommen von hier.' },
  packagings: { icon: Package, many: 'Ambalajlar|Packaging|Packmittel', add: 'Yeni ambalaj|New packaging|Neues Packmittel', edit: 'Ambalaj|Packaging|Packmittel', empty: 'Henüz ambalaj yok|No packaging yet|Noch keine Packmittel', hint: 'Kutu ve paletlerin müşteri kodu ve boş ağırlığı.|Customer code and empty weight of boxes and pallets.|Kundencode und Leergewicht von Behältern und Paletten.' },
};
const packTypes: Record<string, string> = { box: 'Kutu|Box|Behälter', pallet: 'Palet|Pallet|Palette', rack: 'Büyük taşıyıcı|Rack|Großladungsträger', lid: 'Kapak|Lid|Deckel', insert: 'Ara parça|Insert|Einlage' };

/** Outside dimensions of the usual small load carriers (VDA 4500) and of the Euro pallet. The codes differ from customer to customer. */
const commonPacks = [['KLT 3215', 297, 198, 147], ['KLT 4315', 396, 297, 147], ['KLT 4329', 396, 297, 280], ['KLT 6415', 594, 396, 147], ['KLT 6429', 594, 396, 280], ['EUR 1200 × 800', 1200, 800, 144]]
  .map(([name, l, w, h]) => ({ name: String(name), type: String(name).startsWith('EUR') ? 'pallet' : 'box', customerCode: String(name).startsWith('EUR') ? 'EURPAL' : String(name).replace(' ', ''), lengthMm: String(l), widthMm: String(w), heightMm: String(h) }));

export function MasterPage() {
  const go = useNavigate(); const { table } = useParams(); const name: Name = table === 'plants' || table === 'packagings' ? table : 'parts';
  return (
    <Page wide title={t('Ana veri|Master data|Stammdaten')}>
      <Tabs value={name} onChange={(id) => void go(`/master/${id}`)} items={(Object.keys(names) as Name[]).map((id) => ({ id, label: t(names[id].many), content: <List key={id} name={id} /> }))} />
    </Page>
  );
}

function List({ name }: { name: Name }) {
  const n = names[name]; const [get, set] = useFilters(); const { operator } = useRole(); const [importing, setImporting] = useState(false);
  const query = useApi<Stored<object>[]>(`/api/master/${name}`); const partners = useApi<Stored<Partner>[]>('/api/master/partners').data; const packs = useApi<Stored<Packaging>[]>('/api/master/packagings').data;
  const partnerName = (id: unknown): string => partners?.find((p) => p.id === id)?.data.name ?? ''; const packName = (id: unknown): string => packs?.find((p) => p.id === id)?.data.customerCode ?? '';
  // "Add this part" on a call-off brings what the customer has sent.
  const from = useApi<CallOffDetail>(name === 'parts' && get('new') && get('new') !== '1' ? `/api/call-offs/${get('new')}` : undefined).data;
  const box = from?.item.packaging.filter((p) => p.customer && p.capacity).sort((a, b) => a.capacity! - b.capacity!)[0]; const boxId = packs?.find((p) => p.data.customerCode === box?.customer)?.id;
  const initial: FormValues | undefined = from ? { ...(box ? { perBox: box.capacity } : {}), ...(boxId ? { boxId } : {}), partnerId: from.position.partnerId, customerPart: from.item.customerPart, supplierPart: from.item.supplierPart, description: from.item.description?.slice(0, 35), unit: from.item.unit, orderNo: from.item.orderNo } : get('partner') ? { partnerId: Number(get('partner')) } : undefined;
  const row = query.data?.find((r) => String(r.id) === get('open')); const creating = get('new') === '1' || from !== undefined;
  useEffect(() => { if (get('open') && query.data && !row) set({ open: '' }); }, [query.data, row]);
  const close = (): void => set({ open: '', new: '' });
  const common = useAction(() => api.post<ImportResult>('/api/import/packagings', { rows: commonPacks, dryRun: false }), { done: 'Eklendi. Kodları müşterinizin kodlarıyla değiştirin.|Added. Replace the codes with those of your customer.|Angelegt. Ersetzen Sie die Codes durch die Ihres Kunden.', then: () => void refresh('/api/master') });
  const q = get('q').toLocaleLowerCase('tr');
  const text = (r: Stored<object>): string => { const d = r.data as FormValues; return [d.name, d.code, d.customerPart, d.supplierPart, d.description, d.customerCode, d.supplierCode, d.city, d.orderNo, partnerName(d.partnerId)].filter(Boolean).join(' ').toLocaleLowerCase('tr'); };
  const sortKey = (r: Stored<object>): string => { const d = r.data as FormValues; return `${partnerName(d.partnerId)} ${String(d.customerPart ?? d.code ?? d.customerCode ?? '')}`; };
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchBox value={get('q')} onChange={(v) => set({ q: v })} />
        {partners && partners.length > 1 && <select className="input w-auto!" value={get('partner')} aria-label={t('Müşteri|Customer|Kunde')} onChange={(e) => set({ partner: e.target.value })}><option value="">{t('Bütün müşteriler|All customers|Alle Kunden')}</option>{partners.filter((p) => p.data.role === 'customer').map((p) => <option key={p.id} value={p.id}>{p.data.name}</option>)}</select>}
        {operator && <div className="ml-auto flex gap-2"><Button icon={FileSpreadsheet} onClick={() => setImporting(true)}>{t('Tablodan aktar|Import a table|Tabelle importieren')}</Button><Button look="primary" icon={Plus} onClick={() => set({ new: '1' })}>{t(n.add)}</Button></div>}
      </div>
      <Card flush><Load query={query}>{(all) => {
        const list = all.filter((r) => (!q || q.split(/\s+/).every((w) => text(r).includes(w))) && (!get('partner') || String((r.data as FormValues).partnerId ?? '') === get('partner'))).sort((a, b) => collator().compare(sortKey(a), sortKey(b)));
        if (list.length === 0) return <Empty icon={n.icon} title={all.length === 0 ? t(n.empty) : t('Uyan kayıt yok|No record matches|Kein passender Datensatz')} {...(all.length === 0 && name === 'packagings' && operator ? { action: <Button busy={common.isPending} onClick={() => common.mutate()}>{t('Yaygın kutu ve paletleri ekle|Add common boxes and pallets|Gängige Behälter und Paletten anlegen')}</Button> } : {})}>{all.length === 0 && t(n.hint)}</Empty>;
        const line = (r: Stored<object>, cells: React.ReactNode): React.ReactNode => <tr key={r.id} tabIndex={0} onClick={() => set({ open: String(r.id) })} onKeyDown={(e) => { if (e.key === 'Enter') set({ open: String(r.id) }); }}>{cells}</tr>;
        return (
          <table ref={cards} className="table cards rows-link">
            {name === 'parts' && <><thead><tr><th>{t('Müşteri parçası|Customer part|Kundenteil')}</th><th>{t('Tanım|Description|Bezeichnung')}</th><th>{t('Bizim numara|Our number|Unsere Nummer')}</th><th>{t('Müşteri|Customer|Kunde')}</th><th>{t('Kutu|Box|Behälter')}</th><th className="right">{t('Kutu içi|Per box|Je Behälter')}</th><th>{t('Palet|Pallet|Palette')}</th><th className="right">{t('Fiyat|Price|Preis')}</th></tr></thead>
              <tbody>{(list as Stored<Part>[]).map((r) => line(r, <><td className="code font-semibold whitespace-pre">{r.data.customerPart}</td><td>{r.data.description}</td><td className="code">{r.data.supplierPart}</td><td>{partnerName(r.data.partnerId)}{r.data.plant && <span className="ml-1.5 text-muted">{r.data.plant}</span>}</td>
                <td className="code">{packName(r.data.boxId)}</td><td className="num right">{r.data.perBox ? `${num(r.data.perBox)} ${unitName(r.data.unit ?? 'PCE')}` : <Badge tone="warn">{t('eksik|missing|fehlt')}</Badge>}</td><td className="code">{packName(r.data.palletId)}{r.data.boxesPerPallet ? ` × ${r.data.boxesPerPallet}` : ''}</td>
                <td className="num right whitespace-nowrap">{r.data.price !== undefined && money(r.data.price, r.data.currency ?? 'EUR')}</td></>))}</tbody></>}
            {name === 'plants' && <><thead><tr><th>{t('Kod|Code|Code')}</th><th>{t('Ad|Name|Name')}</th><th>{t('Müşteri|Customer|Kunde')}</th><th>{t('Şehir|City|Ort')}</th><th>{t('Boşaltma noktaları|Unloading points|Abladestellen')}</th><th className="right">{t('Yol süresi|Transit time|Transitzeit')}</th></tr></thead>
              <tbody>{(list as Stored<Plant>[]).map((r) => line(r, <><td className="code font-semibold">{r.data.code}</td><td>{r.data.name}</td><td>{partnerName(r.data.partnerId)}</td><td>{r.data.city}{r.data.country && <span className="text-muted"> {r.data.country}</span>}</td><td className="code">{r.data.unloadingPoints?.join(', ')}</td><td className="num right">{r.data.transitHours !== undefined && `${num(r.data.transitHours)} ${t('saat|h|Std.')}`}</td></>))}</tbody></>}
            {name === 'packagings' && <><thead><tr><th>{t('Müşteri kodu|Customer code|Kundencode')}</th><th>{t('Ad|Name|Name')}</th><th>{t('Tür|Type|Art')}</th><th>{t('Müşteri|Customer|Kunde')}</th><th className="right">{t('Boş ağırlık|Empty weight|Leergewicht')}</th><th className="right">{t('Ölçü (mm)|Size (mm)|Maße (mm)')}</th></tr></thead>
              <tbody>{(list as Stored<Packaging>[]).map((r) => line(r, <><td className="code font-semibold">{r.data.customerCode}</td><td>{r.data.name}</td><td>{t(packTypes[r.data.type] ?? r.data.type)}</td><td>{partnerName(r.data.partnerId) || <span className="text-muted">{t('Hepsi|All|Alle')}</span>}</td><td className="num right">{r.data.tareKg !== undefined && `${num(r.data.tareKg)} kg`}</td><td className="num right">{[r.data.lengthMm, r.data.widthMm, r.data.heightMm].filter(Boolean).join(' × ')}</td></>))}</tbody></>}
          </table>
        );
      }}</Load></Card>
      {row && <RecordDialog key={row.id} table={name} row={row} title={`${t(n.edit)} ${String((row.data as FormValues).customerPart ?? (row.data as FormValues).name)}`} onClose={close} />}
      {!row && creating && <RecordDialog table={name} title={t(n.add)} {...(initial ? { initial } : {})} onClose={close} />}
      {importing && <ImportDialog table={name} onClose={() => setImporting(false)} />}
    </>
  );
}

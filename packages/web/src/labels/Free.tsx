/** Labels without a shipment: choose a template, fill the fields, print. */
import { buildLabel, labelTemplates, templateIds } from '@webedi/label';
import type { LabelData, PackKind, TemplateId } from '@webedi/label';
import { Printer } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { api, useAction, useApi, useRole } from '../api.ts';
import { getLang, t } from '../i18n.ts';
import type { Company, Packaging, Part, Partner, Plant, Stored } from '../types.ts';
import { Button, Card, Choice, More, Notice, TextInput } from '../ui/kit.tsx';
import { packNames } from '../ui/status.tsx';
import { LabelPreview } from './LabelPreview.tsx';
import { PrintDialog } from './print.tsx';
import type { PrintJob } from './print.tsx';

type Key = keyof LabelData; type Kind = 'text' | 'code' | 'number' | 'date' | 'datetime-local';
const main: [Key, string, Kind][] = [
  ['customerPartNo', 'Müşteri parça no.|Customer part no.|Kunden-Teilenummer', 'code'], ['quantity', 'Miktar|Quantity|Menge', 'number'], ['unit', 'Birim|Unit|Einheit', 'code'], ['description', 'Tanım|Description|Bezeichnung', 'text'],
  ['deliveryNoteNo', 'İrsaliye no.|Delivery note no.|Lieferscheinnummer', 'code'], ['batch', 'Parti|Batch|Charge', 'code'], ['productionDate', 'Üretim tarihi|Production date|Produktionsdatum', 'date'], ['expiryDate', 'Son kullanma|Expiry date|Verfallsdatum', 'date'],
];
const place: [Key, string, Kind][] = [
  ['plant', 'Tesis|Plant|Werk', 'code'], ['unloadingPoint', 'Boşaltma noktası|Unloading point|Abladestelle', 'code'], ['pointOfUse', 'Kullanım yeri|Point of use|Verbrauchsstelle', 'code'], ['internalDestination', 'Depo yeri|Storage location|Lagerort', 'code'], ['routing', 'Yönlendirme|Routing|Routing', 'code'], ['supplierNo', 'Tedarikçi no.|Supplier no.|Lieferantennummer', 'code'], ['shipToId', 'Teslim yeri kodu|Ship-to code|Warenempfänger-Code', 'code'], ['eta', 'Planlanan varış|Planned arrival|Geplante Ankunft', 'datetime-local'],
];
const more: [Key, string, Kind][] = [
  ['supplierPartNo', 'Bizim parça no.|Our part no.|Unsere Teilenummer', 'code'], ['engineeringChange', 'Değişiklik seviyesi|Change level|Änderungsstand', 'code'], ['hardwareVersion', 'Donanım sürümü|Hardware version|Hardwarestand', 'code'], ['softwareVersion', 'Yazılım sürümü|Software version|Softwarestand', 'code'], ['originCountry', 'Menşe|Origin|Ursprung', 'code'],
  ['packageType', 'Ambalaj kodu (müşteri)|Packaging code (customer)|Packmittel (Kunde)', 'code'], ['supplierPackageType', 'Ambalaj kodu (bizim)|Packaging code (ours)|Packmittel (unser)', 'code'], ['innerPackCount', 'İçteki kutu sayısı|Boxes inside|Enthaltene Packstücke', 'number'], ['boxCount', 'Toplam paket sayısı|Number of packages|Anzahl Packstücke', 'number'],
  ['netWeightKg', 'Net (kg)|Net (kg)|Netto (kg)', 'number'], ['grossWeightKg', 'Brüt (kg)|Gross (kg)|Brutto (kg)', 'number'], ['logisticReference', 'Lojistik referansı|Logistic reference|Logistikreferenz', 'code'], ['despatchDate', 'Sevk tarihi|Despatch date|Versanddatum', 'date'],
];
const lines = (p: { street?: string; zip?: string; city?: string; country?: string }): string[] => [p.street, [p.country && p.zip ? `${p.country}-${p.zip}` : p.zip, p.city].filter(Boolean).join(' ')].filter((x): x is string => Boolean(x));

export function Free() {
  const { operator } = useRole(); const company = useApi<Company>('/api/settings/company').data; const partners = useApi<Stored<Partner>[]>('/api/master/partners').data?.filter((p) => p.data.role === 'customer'); const plants = useApi<Stored<Plant>[]>('/api/master/plants').data; const parts = useApi<Stored<Part>[]>('/api/master/parts').data; const packs = useApi<Stored<Packaging>[]>('/api/master/packagings').data;
  const [template, setTemplate] = useState<TemplateId>('gtl-a5'); const [kind, setKind] = useState<PackKind>('single'); const [count, setCount] = useState('1'); const [partner, setPartner] = useState(''); const [plant, setPlant] = useState(''); const [part, setPart] = useState(''); const [d, setD] = useState<Partial<LabelData>>({ unit: 'PCE' }); const [shipTo, setShipTo] = useState({ name: '', lines: '' }); const [job, setJob] = useState<PrintJob>();
  const shape = labelTemplates[template]; const n = Math.max(1, Math.min(500, Number(count) || 1)); const companyId = company?.labelCompanyId ?? company?.duns;
  const set = (k: Key, v: string, type: Kind): void => setD((o) => { const { [k]: _, ...rest } = o; const value = type === 'number' ? Number(v.replace(',', '.')) : k === 'unit' || k === 'originCountry' ? v.toUpperCase() : v; return v === '' || (type === 'number' && !Number.isFinite(value)) ? rest : { ...rest, [k]: value }; });
  const pickPlace = (p: Partner | undefined, w: Plant | undefined): void => {
    setShipTo({ name: w?.name ?? p?.name ?? '', lines: lines(w ?? p ?? {}).join('\n') });
    setD((o) => ({ ...o, ...drop({ plant: w?.code, shipToId: w?.shipToId ?? w?.code ?? p?.customerId, unloadingPoint: w?.unloadingPoints?.[0], supplierNo: w?.supplierNo ?? p?.supplierNo }) }));
  };
  const pickPart = (id: string): void => {
    setPart(id); const p = parts?.find((x) => String(x.id) === id)?.data; if (!p) return;
    const box = packs?.find((x) => x.id === (kind === 'single' ? p.boxId : p.palletId))?.data; const boxes = kind === 'single' ? 1 : p.boxesPerPallet ?? 1; const quantity = p.perBox ? p.perBox * boxes : undefined; const net = quantity && p.netWeightG ? Math.round(quantity * p.netWeightG) / 1000 : undefined;
    setD((o) => ({ ...o, ...drop({ customerPartNo: p.customerPart, supplierPartNo: p.supplierPart, description: p.description, unit: p.unit ?? 'PCE', quantity, originCountry: p.originCountry ?? company?.country, engineeringChange: p.changeLevel, packageType: box?.customerCode, supplierPackageType: box?.supplierCode, netWeightKg: net, grossWeightKg: net === undefined ? undefined : Math.round((net + (box?.tareKg ?? 0) * 1) * 1000) / 1000, innerPackCount: kind === 'single' ? undefined : boxes }) }));
  };
  const build = (serial: string): LabelData => ({
    ...d, shipFrom: { name: company?.name ?? '', lines: lines(company ?? {}), ...(company?.country ? { country: company.country } : {}) }, ...(company?.duns ? { shipFromId: company.duns } : {}), shipTo: { name: shipTo.name, lines: shipTo.lines.split('\n').filter(Boolean) }, ...(d.eta ? { etaQualifier: '132' as const } : {}),
    serial, serialKind: kind, ...(companyId ? { plate: { kind, iac: company?.labelAgency ?? 'UN', companyId, serial } } : {}),
  });
  const preview = useMemo(() => build('000000000'), [d, shipTo, kind, company]);
  const wrong = useMemo(() => { try { return buildLabel(template, preview).issues.some((i) => i.severity === 'error'); } catch { return true; } }, [template, preview]);
  const print = useAction(() => api.post<string[]>('/api/labels/serials', { count: n }), { then: (serials) => setJob({ items: serials.map((s) => ({ template, data: build(s) })), count: serials.length }) });
  const fields = (list: [Key, string, Kind][]) => <div className="grid gap-x-3 gap-y-3 sm:grid-cols-2">{list.map(([k, label, type]) => <label key={k} className="block min-w-0"><span className="mb-1 block font-medium">{t(label)}</span><TextInput key={type === 'number' ? `${k}${part}` : k} code={type === 'code'} type={type === 'date' || type === 'datetime-local' ? type : 'text'} inputMode={type === 'number' ? 'decimal' : undefined} {...(type === 'number' ? { defaultValue: d[k] === undefined ? '' : String(d[k]).replace('.', ',') } : { value: (d[k] as string | undefined) ?? '' })} onChange={(e) => set(k, e.target.value, type)} /></label>)}</div>;
  return (
    <div className="grid items-start gap-5 xl:grid-cols-[1fr_1.15fr]">
      <div className="flex min-w-0 flex-col gap-4">
        <Card>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block sm:col-span-2"><span className="mb-1 block font-medium">{t('Etiket türü|Label type|Etikettart')}</span><select className="input" value={template} onChange={(e) => setTemplate(e.target.value as TemplateId)}>{templateIds.map((id) => <option key={id} value={id}>{t(labelTemplates[id].name)} · {labelTemplates[id].widthMm} × {labelTemplates[id].heightMm} mm</option>)}</select></label>
            <div className="sm:col-span-2"><span className="mb-1 block font-medium">{t('Ne etiketleniyor?|What is labelled?|Was wird gekennzeichnet?')}</span><Choice label={t('Paket türü|Package type|Packstückart')} value={kind} onChange={setKind} options={(['single', 'master', 'mixed'] as const).map((k) => ({ value: k, label: t(packNames[k]) }))} /></div>
            <label className="block"><span className="mb-1 block font-medium">{t('Müşteri|Customer|Kunde')}</span><select className="input" value={partner} onChange={(e) => { setPartner(e.target.value); setPlant(''); setPart(''); pickPlace(partners?.find((p) => String(p.id) === e.target.value)?.data, undefined); }}><option value="">{t('Elle yazacağım|I will type it|Selbst eingeben')}</option>{partners?.map((p) => <option key={p.id} value={p.id}>{p.data.name}</option>)}</select></label>
            <label className="block"><span className="mb-1 block font-medium">{t('Tesis|Plant|Werk')}</span><select className="input" disabled={!partner} value={plant} onChange={(e) => { setPlant(e.target.value); pickPlace(partners?.find((p) => String(p.id) === partner)?.data, plants?.find((p) => String(p.id) === e.target.value)?.data); }}><option value="">–</option>{plants?.filter((p) => String(p.data.partnerId) === partner).map((p) => <option key={p.id} value={p.id}>{p.data.code} {p.data.name}</option>)}</select></label>
            <label className="block sm:col-span-2"><span className="mb-1 block font-medium">{t('Kayıtlı parça|Part from master data|Teil aus dem Stamm')}</span><select className="input code" value={part} onChange={(e) => pickPart(e.target.value)}><option value="">–</option>{parts?.filter((p) => !partner || String(p.data.partnerId) === partner).map((p) => <option key={p.id} value={p.id}>{p.data.customerPart} {p.data.description}</option>)}</select></label>
          </div>
        </Card>
        <Card title={t('İçerik|Content|Inhalt')}>{fields(main)}</Card>
        <Card><div className="flex flex-col gap-2">
          <More label={t('Teslim yeri|Ship-to|Warenempfänger')}><div className="mb-3 grid gap-3"><label className="block"><span className="mb-1 block font-medium">{t('Ad|Name|Name')}</span><TextInput value={shipTo.name} onChange={(e) => setShipTo({ ...shipTo, name: e.target.value })} /></label><label className="block"><span className="mb-1 block font-medium">{t('Adres|Address|Adresse')}</span><textarea className="input min-h-16" value={shipTo.lines} onChange={(e) => setShipTo({ ...shipTo, lines: e.target.value })} /></label></div>{fields(place)}</More>
          <More label={t('Ambalaj, ağırlık ve sürüm|Packaging, weight and version|Verpackung, Gewicht und Stand')}>{fields(more)}</More>
          <More label={t('Serbest satırlar|Free lines|Freie Zeilen')}><div className="grid gap-3 sm:grid-cols-2">{([['customerLines', 'Müşterinin istediği (5 satır)|Asked for by the customer (5 lines)|Vom Kunden gewünscht (5 Zeilen)'], ['supplierLines', 'Bizim için|For ourselves|Für uns']] as const).map(([k, label]) => <label key={k} className="block"><span className="mb-1 block font-medium">{t(label)}</span><textarea className="input code min-h-24" value={(d[k] ?? []).join('\n')} onChange={(e) => setD({ ...d, [k]: e.target.value === '' ? [] : e.target.value.split('\n') })} /></label>)}</div></More>
        </div></Card>
      </div>
      <div className="flex min-w-0 flex-col gap-4 xl:sticky xl:top-4">
        <Card title={t('Önizleme|Preview|Vorschau')} actions={operator && <span className="flex items-center gap-2"><label className="flex items-center gap-1.5">{t('Kaç etiket?|How many?|Anzahl')}<TextInput inputMode="numeric" className="w-16! py-1! text-right" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, ''))} /></label><Button look="primary" icon={Printer} busy={print.isPending} disabled={wrong} onClick={() => print.mutate()}>{t('Bas|Print|Drucken')}</Button></span>}>
          <LabelPreview template={template} data={preview} lang={getLang()} />
          <p className="mt-3 text-muted">{t('Önizlemedeki numara örnektir. Basarken her etiket yeni ve tekrarsız bir numara alır.|The number in the preview is an example. When printing, every label gets a new unique number.|Die Nummer in der Vorschau ist ein Beispiel. Beim Drucken erhält jedes Etikett eine neue, einmalige Nummer.')}</p>
        </Card>
        {!companyId && shape.needs !== 'serial' && <Notice tone="warn">{t('Etiket plakası için DUNS numaranız gerekir.|The licence plate needs your DUNS number.|Für die Licence Plate wird Ihre DUNS-Nummer benötigt.')} <Link className="underline" to="/settings/company">{t('Firma bilgisi|Company details|Firmendaten')}</Link></Notice>}
        <TemplateNote id={template} />
      </div>
      <PrintDialog job={job} onClose={() => setJob(undefined)} />
    </div>
  );
}
const drop = <T extends object>(o: T): { [K in keyof T]?: Exclude<T[K], undefined> } => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')) as { [K in keyof T]?: Exclude<T[K], undefined> };

export function TemplateNote({ id }: { id: TemplateId }) {
  const s = labelTemplates[id];
  return <div className="text-[0.93rem] text-muted"><p>{s.standard} · {t('Kaynak|Source|Quelle')}: {s.source}</p>{s.unverified.length > 0 && <ul className="mt-1.5 flex list-disc flex-col gap-0.5 pl-4">{s.unverified.map((u, i) => <li key={i}>{t(u)}</li>)}</ul>}<p className="mt-1.5">{t('Seri üretimde kullanmadan önce müşterinizden etiket onayı alın.|Have your customer approve the label before you use it in series.|Lassen Sie das Etikett vor dem Serieneinsatz vom Kunden freigeben.')}</p></div>;
}

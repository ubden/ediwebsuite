import { packedQuantities, readMessage, vdaCodes } from '@webedi/core';
import type { Issue, L10n, Shipment, ShipmentItem } from '@webedi/core';
import clsx from 'clsx';
import { Barcode, Ban, EllipsisVertical, Eye, FileText, PackageCheck, Pencil, ReceiptText, Save, Send, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, useAction, useApi, useRole } from '../api.ts';
import { getLang, dateTime, num, t } from '../i18n.ts';
import { PdfDialog, PrintDialog } from '../labels/print.tsx';
import type { PrintJob } from '../labels/print.tsx';
import type { OpenPosition, Partner, ShipmentDetail, ShipmentLabel, Stored } from '../types.ts';
import { PackTree, ShipmentView } from '../ui/Business.tsx';
import { Explain } from '../ui/Explain.tsx';
import { Button, Card, Cells, Confirm, Dialog, Issues, Load, Menu, More, Notice, Page, SaveBar, TypePlate } from '../ui/kit.tsx';
import { EventList } from '../ui/Reports.tsx';
import { MessageState, ShipmentState, unitName } from '../ui/status.tsx';
import { PackEditor } from './PackEditor.tsx';

const asnNames: Record<string, string> = { none: 'Gönderilmez|Not sent|Wird nicht gesendet', '4913': 'VDA 4913', 'desadv-96A': 'DESADV D.96A', 'desadv-07A': 'DESADV D.07A', 'desadv-20B': 'DESADV D.20B (VDA 4987)', 'x12-856': 'ANSI X12 856' };
const number = (v: string): number => Number(v.replace(',', '.')) || 0;

export function In({ label, value, onChange, type = 'text', bad, code, placeholder, list, className }: { label: string; value: string | undefined; onChange: (v: string) => void; type?: string; bad?: boolean; code?: boolean; placeholder?: string; list?: string; className?: string }) {
  return <label className={clsx('block min-w-0', className)}><span className="mb-1 block font-medium">{t(label)}</span><input className={clsx('input', code && 'code')} type={type} value={value ?? ''} aria-invalid={bad} placeholder={placeholder} list={list} autoComplete="off" onChange={(e) => onChange(e.target.value)} /></label>;
}
function Pick({ label, value, onChange, options, bad }: { label: string; value: string | undefined; onChange: (v: string) => void; options: [string, string | L10n][]; bad?: boolean }) {
  return <label className="block min-w-0"><span className="mb-1 block font-medium">{t(label)}</span><select className="input" value={value ?? ''} aria-invalid={bad} onChange={(e) => onChange(e.target.value)}><option value="">–</option>{options.map(([v, l]) => <option key={v} value={v}>{v} {t(l)}</option>)}{value && !options.some(([v]) => v === value) && <option value={value}>{value}</option>}</select></label>;
}
const codeOptions = (name: string): [string, L10n][] => Object.entries(vdaCodes[name] ?? {}) as [string, L10n][];

function Lines({ s, set, bad, partnerId, plant }: { s: Shipment; set: (v: Partial<Shipment>) => void; bad: (field: string) => boolean; partnerId: number; plant: string }) {
  const calls = (useApi<OpenPosition[]>(`/api/call-offs?partner=${partnerId}`).data ?? []).filter((p) => !plant || p.plant === plant);
  const patch = (k: number, v: Partial<ShipmentItem>): void => set({ items: s.items.map((x, i) => (i === k ? { ...x, ...v } : x)) }); const packed = packedQuantities(s);
  const remove = (k: number): void => set({ items: s.items.filter((_, i) => i !== k), packages: s.packages.map(function f(u): Shipment['packages'][number] | undefined { if (u.kind === 'single') return u.item === k ? undefined : { ...u, ...(u.item !== undefined && u.item > k ? { item: u.item - 1 } : {}) }; const children = u.children.map(f).filter((x) => x !== undefined); return children.length > 0 ? { ...u, children } : undefined; }).filter((x) => x !== undefined) });
  const add = (part: string): void => { const c = calls.find((x) => x.customerPart === part); set({ items: [...s.items, { deliveryNoteNo: s.items[0]?.deliveryNoteNo ?? s.shipmentNo, itemNo: Math.max(0, ...s.items.map((i) => i.itemNo)) + 1, customerPart: part, quantity: c?.dueNow ?? 0, unit: c?.unit ?? 'PCE', usage: 'S', preference: 'X', ...(c?.description ? { description: c.description } : {}), ...(c?.supplierPart ? { supplierPart: c.supplierPart } : {}), ...(c?.callOffNo ? { callOffNo: c.callOffNo } : {}), ...(s.supplier.country ? { originCountry: s.supplier.country } : {}) }] }); };
  const [other, setOther] = useState<string>(); const cell = 'input min-w-0 py-1!';
  return (
    <Card flush title={t('Parçalar|Parts|Teile')} actions={<select className="input w-auto! py-1!" value="" aria-label={t('Parça ekle|Add part|Teil hinzufügen')} onChange={(e) => { if (e.target.value === '*') setOther(''); else if (e.target.value) add(e.target.value); }}><option value="">{t('+ Parça ekle|+ Add part|+ Teil hinzufügen')}</option>{calls.filter((c) => !s.items.some((i) => i.customerPart === c.customerPart)).map((c) => <option key={c.itemId} value={c.customerPart}>{c.customerPart} {c.description}</option>)}<option value="*">{t('Başka parça…|Other part…|Anderes Teil …')}</option></select>}>
      <table className="table min-w-180"><thead><tr><th>{t('Parça|Part|Teil')}</th><th className="w-30">{t('İrsaliye|Delivery note|Lieferschein')}</th><th className="right w-24">{t('Miktar|Quantity|Menge')}</th><th className="right w-24">{t('Paketli|Packed|Verpackt')}</th><th className="w-30">{t('Sipariş|Order|Bestellung')}</th><th className="w-22">{t('Parti|Batch|Charge')}</th><th className="w-16">{t('Menşe|Origin|Ursprung')}</th><th className="w-10" /></tr></thead>
        <tbody>{s.items.map((i, k) => (
          <tr key={k}>
            <td><span className="code font-semibold whitespace-pre">{i.customerPart}</span><span className="block text-muted">{i.description}</span></td>
            <td><input className={`${cell} code`} aria-label={t('İrsaliye|Delivery note|Lieferschein')} aria-invalid={bad('deliveryNoteNo')} value={i.deliveryNoteNo} onChange={(e) => patch(k, { deliveryNoteNo: e.target.value })} /></td>
            <td className="right"><input className={`${cell} num text-right`} inputMode="decimal" aria-label={t('Miktar|Quantity|Menge')} aria-invalid={bad(`items.${k}.quantity`)} key={`${k}-${i.quantity}`} defaultValue={i.quantity} onBlur={(e) => { const v = number(e.target.value); if (v !== i.quantity) patch(k, { quantity: v }); }} /></td>
            <td className="num right pt-3! whitespace-nowrap"><span className={packed[k] === i.quantity ? 'text-ok' : 'font-semibold text-err'}>{num(packed[k])}</span> <span className="text-muted">{unitName(i.unit)}</span></td>
            <td><input className={`${cell} code`} aria-label={t('Sipariş|Order|Bestellung')} aria-invalid={bad(`items.${k}.orderNo`)} value={i.orderNo ?? ''} onChange={(e) => patch(k, { orderNo: e.target.value })} /></td><td><input className={`${cell} code`} aria-label={t('Parti|Batch|Charge')} value={i.batch ?? ''} onChange={(e) => patch(k, { batch: e.target.value })} /></td>
            <td><input className={`${cell} code uppercase`} maxLength={2} aria-label={t('Menşe|Origin|Ursprung')} aria-invalid={bad(`items.${k}.originCountry`)} value={i.originCountry ?? ''} onChange={(e) => patch(k, { originCountry: e.target.value.toUpperCase() })} /></td>
            <td><Button small look="ghost" icon={Trash2} aria-label={t('Parçayı çıkar|Remove part|Teil entfernen')} onClick={() => remove(k)} /></td>
          </tr>
        ))}{s.items.length === 0 && <tr><td colSpan={8} className="py-6! text-center text-muted">{t('Henüz parça yok.|No parts yet.|Noch keine Teile.')}</td></tr>}</tbody></table>
      <Dialog open={other !== undefined} onClose={() => setOther(undefined)} title={t('Parça ekle|Add part|Teil hinzufügen')} footer={<><Button onClick={() => setOther(undefined)}>{t('Vazgeç|Cancel|Abbrechen')}</Button><Button look="primary" disabled={!other?.trim()} onClick={() => { add(other!); setOther(undefined); }}>{t('Ekle|Add|Hinzufügen')}</Button></>}>
        <In code label="Müşteri parça numarası|Customer part number|Kunden-Teilenummer" value={other} onChange={setOther} /><p className="mt-1 text-muted">{t('Boşluklar dahil, müşterinin yazdığı gibi.|Exactly as the customer writes it, blanks included.|Genau wie beim Kunden, einschließlich Leerzeichen.')}</p>
      </Dialog>
    </Card>
  );
}

/** The message as it will be sent, field by field. */
export function EdiDialog({ url, onClose }: { url: string | undefined; onClose: () => void }) {
  const q = useApi<{ type: string; title: string; text: string; issues: Issue[] }>(url);
  return <Dialog wide open={url !== undefined} onClose={onClose} title={t('Gönderilecek mesaj|Message to be sent|Zu sendende Nachricht')} hint={t('Numaralar gönderirken kesinleşir.|The numbers are fixed when it is sent.|Die Nummern werden beim Senden vergeben.')}><Load query={q}>{(d) => <EdiText text={d.text} />}</Load></Dialog>;
}
function EdiText({ text }: { text: string }) { const r = useMemo(() => readMessage(text), [text]); return <Explain lines={r.lines} issues={r.issues} text={r.text} />; }

export function LabelsCard({ id }: { id: number }) {
  const list = useApi<ShipmentLabel[]>(`/api/shipments/${id}/labels`).data ?? []; const { operator } = useRole(); const [job, setJob] = useState<PrintJob>();
  const open = list.filter((x) => x.printed === 0); const print = (x: ShipmentLabel[]): void => setJob({ shipmentId: id, serials: x.map((l) => l.serial), count: x.length });
  if (list.length === 0) return null;
  return (
    <Card title={t('Etiketler|Labels|Etiketten')} actions={<Link className="text-brand-text underline underline-offset-2" to={`/labels/preview?shipment=${id}`}>{t('Önizle|Preview|Vorschau')}</Link>}>
      <p className="mb-3">{open.length === 0 ? t('{n} etiketin hepsi basıldı.|All {n} labels are printed.|Alle {n} Etiketten sind gedruckt.', { n: list.length }) : t('{n} etiketten {o} tanesi basılmadı.|{o} of {n} labels are not printed.|{o} von {n} Etiketten sind nicht gedruckt.', { n: list.length, o: open.length })}</p>
      {operator && <div className="flex flex-wrap gap-2"><Button look={open.length > 0 ? 'primary' : 'secondary'} icon={Barcode} onClick={() => print(open.length > 0 ? open : list)}>{open.length > 0 ? t('Etiketleri bas|Print labels|Etiketten drucken') : t('Yeniden bas|Print again|Erneut drucken')}</Button>
        {new Set(list.map((l) => l.template)).size > 1 && <Menu trigger={<Button>{t('Seçerek bas|Print a selection|Auswahl drucken')}</Button>} items={[{ label: t('Yalnız paletler|Pallets only|Nur Paletten'), onSelect: () => print(list.filter((l) => l.kind !== 'single')) }, { label: t('Yalnız kutular|Boxes only|Nur Packstücke'), onSelect: () => print(list.filter((l) => l.kind === 'single')) }, { label: t('Hepsi|All|Alle'), onSelect: () => print(list) }]} />}</div>}
      <PrintDialog job={job} onClose={() => setJob(undefined)} />
    </Card>
  );
}

export function ShipmentPage() {
  const { id: param } = useParams(); const id = Number(param); const q = useApi<ShipmentDetail>(`/api/shipments/${id}`);
  return <Load query={q}>{(d) => <Loaded key={d.id} d={d} />}</Load>;
}
function Loaded({ d }: { d: ShipmentDetail }) {
  const { operator } = useRole(); const go = useNavigate(); const id = d.id; const draft = d.status === 'draft' && operator;
  const [s, setS] = useState(d.data); const [base, setBase] = useState(d.data); const [asn, setAsn] = useState(false); const [pdf, setPdf] = useState<'delivery-note' | 'transport'>(); const [edit, setEdit] = useState(false); const [cancel, setCancel] = useState(false); const [notify, setNotify] = useState(true); const [remove, setRemove] = useState(false);
  const dirty = JSON.stringify(s) !== JSON.stringify(base);
  // Changes of others arrive as long as nothing was typed here.
  useEffect(() => { setBase(d.data); setS((old) => (JSON.stringify(old) === JSON.stringify(base) ? d.data : old)); }, [d.data]);
  useEffect(() => { if (!dirty) return; const stop = (e: BeforeUnloadEvent): void => e.preventDefault(); addEventListener('beforeunload', stop); return () => removeEventListener('beforeunload', stop); }, [dirty]);
  const take = (r: ShipmentDetail): void => { setBase(r.data); setS(r.data); };
  const save = useAction(() => api.put<ShipmentDetail>(`/api/shipments/${id}`, s), { then: take, done: 'Kaydedildi.|Saved.|Gespeichert.' });
  const pack = useAction((mixRest: boolean) => api.post<ShipmentDetail>(`/api/shipments/${id}/pack`, { data: s, mixRest }), { then: take, done: 'Paketleme önerildi.|Packing proposed.|Packvorschlag erstellt.' });
  const send = useAction(async () => { if (dirty) take(await api.put<ShipmentDetail>(`/api/shipments/${id}`, s)); return api.post<{ messageId?: number }>(`/api/shipments/${id}/send`); }, { done: (r) => (r.messageId ? t('Sevkiyat yola çıktı, bildirim gönderiliyor.|The shipment is despatched, the advice is on its way.|Die Sendung ist versendet, das Avis wird übertragen.') : t('Sevkiyat yola çıktı.|The shipment is despatched.|Die Sendung ist versendet.')) });
  const drop = useAction(() => api.delete(`/api/shipments/${id}`), { then: () => void go('/shipments') });
  const undo = useAction(() => api.post(`/api/shipments/${id}/cancel`, { notify: notify && d.canNotifyCancel }), { done: 'Sevkiyat iptal edildi.|The shipment was cancelled.|Die Sendung wurde storniert.', then: () => setCancel(false) });
  const invoice = useAction(() => api.post<{ id: number }>('/api/invoices', { shipmentIds: [id] }), { then: (r) => void go(`/invoices/${r.id}`) });
  const carriers = (useApi<Stored<Partner>[]>(draft && '/api/master/partners').data ?? []).filter((p) => p.data.role === 'carrier');
  const set = (v: Partial<Shipment>): void => setS((o) => ({ ...o, ...v })); const errors = d.issues.filter((i) => i.severity === 'error').length; const bad = (field: string): boolean => !dirty && d.issues.some((i) => i.field === field && i.severity === 'error');
  const carrierNow = carriers.find((c) => c.data.name === s.carrier.name);
  const title = <span className="flex flex-wrap items-center gap-2.5">{t('Sevkiyat|Shipment|Sendung')} <span className="code">{d.shipmentNo}</span><ShipmentState status={d.status} /></span>;
  const documents: ReactNode = <Card title={t('Belgeler|Documents|Belege')}><div className="flex flex-wrap gap-2"><Button icon={FileText} disabled={dirty} onClick={() => setPdf('delivery-note')}>{t('İrsaliye|Delivery note|Lieferschein')}</Button><Button icon={FileText} disabled={dirty} onClick={() => setPdf('transport')}>{t('Taşıma belgesi|Transport document|Transportbeleg')}</Button></div>{dirty && <p className="mt-2 text-muted">{t('Önce kaydedin.|Save first.|Bitte zuerst speichern.')}</p>}</Card>;
  return (
    <Page wide back="/shipments" title={title} tab={d.shipmentNo} sub={<><Link className="hover:underline" to={`/partners/${d.partnerId}`}>{d.partnerName}</Link>{[d.plant && ` · ${t('Tesis|Plant|Werk')} ${d.plant}`, d.unloadingPoint && ` · ${d.unloadingPoint}`]}</>}
      actions={operator && <>
        {d.status === 'sent' && !d.invoiced && <Button icon={ReceiptText} busy={invoice.isPending} onClick={() => invoice.mutate()}>{t('Fatura hazırla|Prepare invoice|Rechnung vorbereiten')}</Button>}
        {draft && <Confirm look="primary" trigger={<Button look="primary" icon={Send} busy={send.isPending} disabled={!dirty && errors > 0}>{t('Yola çıkar ve bildir|Despatch and notify|Versenden und avisieren')}</Button>} title={t('Araç yola çıkıyor mu?|Is the truck leaving?|Fährt der Lkw ab?')} action={t('Evet, yola çıkar|Yes, despatch|Ja, versenden')} onConfirm={() => send.mutate()}
          text={d.asnFormat === 'none' ? t('Miktarlar sevk sayacına eklenir. Bu müşteri için sevk bildirimi kapalı.|The quantities are added to the shipped counter. No despatch advice is set up for this customer.|Die Mengen werden dem Lieferzähler hinzugefügt. Für diesen Kunden ist kein Lieferavis eingerichtet.') : t('{f} mesajı gönderilir ve miktarlar sevk sayacına eklenir.|A {f} message is sent and the quantities are added to the shipped counter.|Eine {f}-Nachricht wird gesendet, die Mengen werden dem Lieferzähler hinzugefügt.', { f: t(asnNames[d.asnFormat] ?? d.asnFormat) })} />}
        {(draft || d.status === 'sent') && <Menu trigger={<Button icon={EllipsisVertical} aria-label={t('Diğer işlemler|More actions|Weitere Aktionen')} />} items={[draft && { label: t('Taslağı sil|Delete draft|Entwurf löschen'), icon: Trash2, danger: true, onSelect: () => setRemove(true) }, d.status === 'sent' && { label: t('Sevkiyatı iptal et|Cancel shipment|Sendung stornieren'), icon: Ban, danger: true, onSelect: () => setCancel(true) }]} />}
      </>}>
      <div className="grid gap-5 xl:grid-cols-[1fr_22rem]">
        <div className="flex min-w-0 flex-col gap-5">
          {!draft ? <Card><ShipmentView s={d.data} /></Card> : (<>
            <Card title={t('Taşıma|Transport|Transport')}>
              <div className="grid gap-x-4 gap-y-3.5 sm:grid-cols-2 lg:grid-cols-4">
                <In type="date" label="Yola çıkış günü|Despatch date|Versanddatum" value={s.despatchDate} bad={bad('despatchDate')} onChange={(v) => set({ despatchDate: v })} /><In type="time" label="Saat|Time|Uhrzeit" value={s.despatchTime} onChange={(v) => set({ despatchTime: v })} />
                <In type="date" label="Varış günü|Arrival date|Ankunftsdatum" value={s.arrivalDate} bad={bad('arrivalDate')} onChange={(v) => set({ arrivalDate: v })} /><In type="time" label="Saat|Time|Uhrzeit" value={s.arrivalTime} onChange={(v) => set({ arrivalTime: v })} />
                {carriers.length > 0 ? <label className="block min-w-0"><span className="mb-1 block font-medium">{t('Nakliyeci|Carrier|Spediteur')}</span><select className="input" value={carrierNow?.id ?? ''} aria-invalid={bad('carrier')} onChange={(e) => { const c = carriers.find((x) => String(x.id) === e.target.value)?.data; set({ carrier: c ? { name: c.name, ...(c.customerId ? { id: c.customerId } : {}), ...(c.duns ? { duns: c.duns } : {}) } : {} }); }}><option value="">{s.carrier.name && !carrierNow ? s.carrier.name : '–'}</option>{carriers.map((c) => <option key={c.id} value={c.id}>{c.data.name}</option>)}</select></label>
                  : <In label="Nakliyeci|Carrier|Spediteur" value={s.carrier.name} bad={bad('carrier')} onChange={(v) => set({ carrier: { ...s.carrier, name: v } })} />}
                <In code label="Çekici plakası|Truck plate|Kennzeichen Lkw" value={s.truckPlate} bad={bad('truckPlate')} placeholder="16 ABC 123" onChange={(v) => set({ truckPlate: v.toUpperCase() })} /><In code label="Dorse plakası|Trailer plate|Kennzeichen Anhänger" value={s.trailerPlate} bad={bad('trailerPlate')} onChange={(v) => set({ trailerPlate: v.toUpperCase() })} />
                <In code label="Boşaltma noktası|Unloading point|Abladestelle" value={s.unloadingPoint} bad={bad('unloadingPoint')} onChange={(v) => set({ unloadingPoint: v })} />
              </div>
              <div className="mt-4"><More label={t('Diğer taşıma bilgileri|More transport details|Weitere Transportangaben')} open={['shipmentNo', 'grossKg', 'netKg', 'plant'].some(bad)}><div className="grid gap-x-4 gap-y-3.5 sm:grid-cols-2 lg:grid-cols-4">
                <In code label="Sevkiyat no.|Shipment no.|Ladungsbezugsnummer" value={s.shipmentNo} bad={bad('shipmentNo')} onChange={(v) => set({ shipmentNo: v })} /><In code label="Tesis|Plant|Werk" value={s.plant} bad={bad('plant')} onChange={(v) => set({ plant: v })} />
                <In code label="Taşıma emri no.|Transport order no.|Transportauftragsnummer" value={s.transportOrderNo} onChange={(v) => set({ transportOrderNo: v })} /><In code label="Incoterm" value={s.incoterm} placeholder="FCA" onChange={(v) => set({ incoterm: v.toUpperCase() })} />
                <Pick label="Navlun koşulu|Freight terms|Frankatur" value={s.freightTerms} options={codeOptions('freightTerms')} onChange={(v) => set({ freightTerms: v })} /><Pick label="Taşıma aracı|Means of transport|Transportmittel" value={s.meansKey} options={codeOptions('means')} onChange={(v) => set({ meansKey: v })} />
                <In label="Brüt ağırlık (kg)|Gross weight (kg)|Bruttogewicht (kg)" value={s.grossKg?.toString()} bad={bad('grossKg')} onChange={(v) => { const { grossKg: _, ...rest } = s; setS(v === '' ? rest : { ...rest, grossKg: number(v) }); }} /><In label="Net ağırlık (kg)|Net weight (kg)|Nettogewicht (kg)" value={s.netKg?.toString()} bad={bad('netKg')} onChange={(v) => { const { netKg: _, ...rest } = s; setS(v === '' ? rest : { ...rest, netKg: number(v) }); }} />
              </div></More></div>
            </Card>
            <Lines s={s} set={set} bad={bad} partnerId={d.partnerId} plant={d.plant} />
            <Card title={t('Paketler|Packages|Packstücke')} actions={<><Button small icon={Pencil} onClick={() => setEdit(!edit)}>{edit ? t('Düzenlemeyi bitir|Finish editing|Bearbeitung beenden') : t('Elle düzenle|Edit by hand|Von Hand ändern')}</Button><Menu trigger={<Button small icon={PackageCheck} busy={pack.isPending}>{t('Paketlemeyi öner|Propose packing|Packvorschlag')}</Button>} items={[{ label: t('Her parça kendi paletinde|Each part on its own pallets|Jedes Teil auf eigenen Paletten'), onSelect: () => pack.mutate(false) }, { label: t('Artan kutuları karışık palete koy|Put left-over boxes on mixed pallets|Restmengen auf Mischpaletten'), onSelect: () => pack.mutate(true) }]} /></>}>
              {edit ? <PackEditor s={s} partnerId={d.partnerId} onChange={(packages) => set({ packages })} /> : s.packages.length > 0 ? <PackTree units={s.packages} items={s.items} /> : <p className="text-muted">{t('Henüz paket yok. Paketlemeyi öner düğmesi parça kaydındaki kutu ve palet bilgisini kullanır.|No packages yet. "Propose packing" uses the box and pallet data of each part.|Noch keine Packstücke. Der Packvorschlag nutzt die Behälterdaten des Teilestamms.')}</p>}
            </Card>
          </>)}
        </div>
        <aside className="flex flex-col gap-5">
          {draft && <Card title={t('Göndermeden önce kontrol|Check before sending|Prüfung vor dem Versand')} className={clsx(!dirty && errors > 0 && 'border-err')}>
            {dirty ? <p className="text-muted">{t('Kaydettiğinizde yeniden kontrol edilir.|It is checked again when you save.|Nach dem Speichern wird erneut geprüft.')}</p> : d.issues.length === 0 ? <Notice tone="ok">{t('Her şey tamam.|Everything is in order.|Alles in Ordnung.')}</Notice> : <><p className="mb-2.5 font-medium">{errors > 0 ? t('{n} hata düzeltilmeden gönderilemez.|{n} {n?error has:errors have} to be fixed before sending.|{n} Fehler {n?muss:müssen} vor dem Versand behoben werden.', { n: errors }) : t('Gönderilebilir. Şunlara bir bakın:|Ready to send. Please take a look at:|Versandbereit. Bitte ansehen:')}</p><Issues list={d.issues} /></>}
          </Card>}
          {d.events.length > 0 && <Card title={t('Taşıma durumu|Transport status|Transportstatus')}><EventList refs={false} list={d.events.toReversed()} /></Card>}
          <Card title={t('Sevk bildirimi|Despatch advice|Lieferavis')}>
            <p className="flex flex-wrap items-center gap-2"><TypePlate>{d.asnFormat === 'none' ? '–' : d.asnFormat.startsWith('desadv') ? 'DESADV' : d.asnFormat.replace('x12-', '')}</TypePlate>{t(asnNames[d.asnFormat] ?? d.asnFormat)}{d.messageStatus && <MessageState status={d.messageStatus} />}</p>
            <div className="mt-3 flex flex-wrap gap-2">{d.messageId ? <Link className="contents" to={`/messages/${d.messageId}`}><Button icon={Eye}>{t('Mesajı aç|Open message|Nachricht öffnen')}</Button></Link> : draft && d.asnFormat !== 'none' && <Button icon={Eye} disabled={dirty} onClick={() => setAsn(true)}>{t('Mesajı önizle|Preview message|Nachricht ansehen')}</Button>}</div>
            {d.sentAt && <p className="num mt-2 text-muted">{dateTime(d.sentAt)}</p>}
          </Card>
          <LabelsCard id={id} />
          {documents}
          <Cells min={110} items={[['Kutu|Boxes|Packstücke', num(d.boxes)], ['Toplam paket|All packages|Alle Einheiten', num(d.packages)], ['Brüt|Gross|Brutto', `${num(d.data.grossKg)} kg`], ['Net|Net|Netto', `${num(d.data.netKg)} kg`]]} />
        </aside>
      </div>
      {draft && dirty && <SaveBar><span className="mr-auto text-muted">{t('Kaydedilmemiş değişiklikler var.|There are unsaved changes.|Es gibt ungespeicherte Änderungen.')}</span><Button onClick={() => setS(base)}>{t('Geri al|Discard|Verwerfen')}</Button><Button look="primary" icon={Save} busy={save.isPending} onClick={() => save.mutate()}>{t('Kaydet|Save|Speichern')}</Button></SaveBar>}
      <EdiDialog url={asn ? `/api/shipments/${id}/asn` : undefined} onClose={() => setAsn(false)} />
      <PdfDialog from={pdf && `/api/shipments/${id}/pdf/${pdf}?lang=${getLang()}`} name={`${pdf}-${d.shipmentNo}.pdf`} title={pdf === 'transport' ? t('Taşıma belgesi|Transport document|Transportbeleg') : t('İrsaliye|Delivery note|Lieferschein')} onClose={() => setPdf(undefined)} />
      <Dialog open={remove} onClose={() => setRemove(false)} title={t('Taslak silinsin mi?|Delete the draft?|Entwurf löschen?')} footer={<><Button onClick={() => setRemove(false)}>{t('Vazgeç|Cancel|Abbrechen')}</Button><Button look="danger" busy={drop.isPending} onClick={() => drop.mutate()}>{t('Sil|Delete|Löschen')}</Button></>}>{t('Basılmış etiketlerin numaraları bir daha kullanılmaz.|Numbers of printed labels are not used again.|Nummern gedruckter Etiketten werden nicht erneut vergeben.')}</Dialog>
      <Dialog open={cancel} onClose={() => setCancel(false)} title={t('Sevkiyat iptal edilsin mi?|Cancel the shipment?|Sendung stornieren?')} footer={<><Button onClick={() => setCancel(false)}>{t('Vazgeç|Back|Zurück')}</Button><Button look="danger" busy={undo.isPending} onClick={() => undo.mutate()}>{t('İptal et|Cancel shipment|Stornieren')}</Button></>}>
        <p>{t('Miktarlar sevk sayacından geri alınır.|The quantities are taken off the shipped counter.|Die Mengen werden vom Lieferzähler abgezogen.')}</p>
        {d.canNotifyCancel ? <label className="mt-3 flex items-center gap-2"><input type="checkbox" className="check" checked={notify} onChange={(e) => setNotify(e.target.checked)} />{t('Müşteriye iptal mesajı ({f}) gönder|Send a cancellation message ({f}) to the customer|Stornonachricht ({f}) an den Kunden senden', { f: d.asnFormat.startsWith('x12') ? 'X12 856' : 'DESADV' })}</label> : d.messageId && <div className="mt-3"><Notice tone="warn">{t('VDA 4913 için iptal mesajı yoktur. Müşteriye ayrıca haber verin.|There is no cancellation message for VDA 4913. Please inform the customer yourself.|Für VDA 4913 gibt es keine Stornonachricht. Bitte informieren Sie den Kunden direkt.')}</Notice></div>}
      </Dialog>
    </Page>
  );
}

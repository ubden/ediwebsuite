import type { TemplateId } from '@webedi/label';
import { labelTemplates } from '@webedi/label';
import clsx from 'clsx';
import { Barcode, Printer } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useApi, useRole } from '../api.ts';
import { dateTime, num, t } from '../i18n.ts';
import { Free, TemplateNote } from '../labels/Free.tsx';
import { LabelPreview } from '../labels/LabelPreview.tsx';
import { PrintDialog } from '../labels/print.tsx';
import type { PrintJob } from '../labels/print.tsx';
import { Scan } from '../labels/Scan.tsx';
import type { ShipmentLabel, ShipmentListItem } from '../types.ts';
import { Badge, Button, Card, cards, Empty, Load, Page, Tabs } from '../ui/kit.tsx';
import { packNames } from '../ui/status.tsx';
import { useFilters } from '../ui/useQueryState.ts';

function FromShipment() {
  const [get, set] = useFilters(); const id = get('shipment'); const list = useApi<ShipmentListItem[]>('/api/shipments').data?.filter((s) => s.status !== 'cancelled'); const q = useApi<ShipmentLabel[]>(id ? `/api/shipments/${id}/labels` : undefined);
  return (
    <div className="flex flex-col gap-4">
      <label className="flex flex-wrap items-center gap-2"><span className="font-medium">{t('Sevkiyat|Shipment|Sendung')}</span><select className="input w-auto! max-w-full" value={id} onChange={(e) => set({ shipment: e.target.value })}><option value="">{t('Seçin|Choose|Auswählen')}</option>{list?.map((s) => <option key={s.id} value={s.id}>{s.shipmentNo} · {s.partnerName} · {num(s.packages)} {t('etiket|labels|Etiketten')}</option>)}</select></label>
      {id ? <Load query={q}>{(labels) => labels.length === 0 ? <Card><Empty icon={Barcode} title={t('Bu sevkiyatta paket yok|This shipment has no packages|Diese Sendung hat keine Packstücke')} /></Card> : <Labels key={id} shipmentId={Number(id)} list={labels} />}</Load> : <Card><Empty icon={Barcode} title={t('Bir sevkiyat seçin|Choose a shipment|Wählen Sie eine Sendung')}>{t('Etiketler paketleme kaydından hazır gelir.|The labels come ready from the packing data.|Die Etiketten entstehen fertig aus den Packdaten.')}</Empty></Card>}
    </div>
  );
}
function Labels({ shipmentId, list }: { shipmentId: number; list: ShipmentLabel[] }) {
  const { operator } = useRole(); const [at, setAt] = useState(list[0]!.serial); const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(list.filter((l) => l.printed === 0).map((l) => l.serial))); const [job, setJob] = useState<PrintJob>();
  const now = list.find((l) => l.serial === at) ?? list[0]!; const all = picked.size === list.length;
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[24rem_1fr]">
      <Card flush title={<label className="flex items-center gap-2"><input type="checkbox" className="check" checked={all} onChange={() => setPicked(all ? new Set() : new Set(list.map((l) => l.serial)))} />{t('{n} seçili|{n} selected|{n} ausgewählt', { n: picked.size })}</label>} actions={operator && <Button look="primary" small icon={Printer} disabled={picked.size === 0} onClick={() => setJob({ shipmentId, serials: [...picked], count: picked.size })}>{t('Bas|Print|Drucken')}</Button>}>
        <ul className="max-h-[65vh] overflow-y-auto">{list.map((l) => (
          <li key={l.serial} className={clsx('flex items-center gap-2 border-b border-line py-1.5 pr-3', l.serial === now.serial && 'bg-sunken')} style={{ paddingLeft: 14 + l.depth * 18 }}>
            <input type="checkbox" className="check" aria-label={l.serial} checked={picked.has(l.serial)} onChange={() => setPicked((o) => { const n = new Set(o); if (!n.delete(l.serial)) n.add(l.serial); return n; })} />
            <button type="button" className="flex min-w-0 grow items-center gap-2 text-left" onClick={() => setAt(l.serial)}><span className="code font-semibold">{l.serial}</span><span className="truncate text-muted">{t(packNames[l.kind])} {l.data.customerPartNo}</span></button>{l.printed > 0 && <Badge tone="ok">{t('basıldı|printed|gedruckt')}</Badge>}
          </li>))}</ul>
      </Card>
      <div className="flex min-w-0 flex-col gap-4"><Card title={t(labelTemplates[now.template].name)}><LabelPreview template={now.template} data={now.data} /></Card><TemplateNote id={now.template} /></div>
      <PrintDialog job={job} onClose={() => setJob(undefined)} />
    </div>
  );
}
interface Job { id: number; at: string; user_name: string; template: string; target: string; labels: number; shipment_id: number | null; shipment_no: string | null; reprint: number }
function Log() {
  const q = useApi<Job[]>('/api/labels/jobs');
  return <Card flush><Load query={q}>{(list) => list.length === 0 ? <Empty icon={Printer} title={t('Henüz etiket basılmadı|No labels printed yet|Noch keine Etiketten gedruckt')} /> : (
    <table ref={cards} className="table cards"><thead><tr><th>{t('Zaman|Time|Zeit')}</th><th>{t('Kişi|User|Benutzer')}</th><th>{t('Etiket|Label|Etikett')}</th><th className="right">{t('Adet|Count|Anzahl')}</th><th>{t('Sevkiyat|Shipment|Sendung')}</th><th>{t('Çıktı|Output|Ausgabe')}</th><th /></tr></thead>
      <tbody>{list.map((j) => <tr key={j.id}><td className="num whitespace-nowrap">{dateTime(j.at)}</td><td>{j.user_name}</td><td>{j.template.split(', ').map((x) => t(labelTemplates[x as TemplateId]?.name ?? x)).join(', ')}</td><td className="num right">{num(j.labels)}</td><td>{j.shipment_id && <Link className="code text-brand-text hover:underline" to={`/shipments/${j.shipment_id}`}>{j.shipment_no}</Link>}</td><td>{j.target.toUpperCase().replace('PRINTER', t('Yazıcı|Printer|Drucker'))}</td><td>{j.reprint > 0 && <Badge tone="warn">{t('{n} yeniden baskı|{n} {n?reprint:reprints}|{n} {n?Nachdruck:Nachdrucke}', { n: j.reprint })}</Badge>}</td></tr>)}</tbody></table>
  )}</Load></Card>;
}

export function LabelsPage() {
  const { tab } = useParams(); const go = useNavigate();
  return (
    <Page wide title={t('Etiketler|Labels|Etiketten')}>
      <Tabs value={tab ?? 'new'} onChange={(v) => void go(v === 'new' ? '/labels' : `/labels/${v}`)} items={[
        { id: 'new', label: t('Etiket hazırla|New label|Neues Etikett'), content: <Free /> }, { id: 'preview', label: t('Sevkiyattan|From a shipment|Aus Sendung'), content: <FromShipment /> },
        { id: 'scan', label: t('Etiket oku|Read a label|Etikett lesen'), content: <Scan /> }, { id: 'log', label: t('Basılanlar|Print log|Druckprotokoll'), content: <Log /> },
      ]} />
    </Page>
  );
}

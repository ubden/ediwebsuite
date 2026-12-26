import type { FormValues } from '@webedi/core';
import clsx from 'clsx';
import { ArrowRight, Boxes, CircleCheck, CircleDashed, Factory, Inbox, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, refresh, useAction, useApi, useForms, useRole } from '../api.ts';
import { SchemaForm } from '../forms/SchemaForm.tsx';
import { t } from '../i18n.ts';
import { PresetFacts, Wizard } from '../partner/Wizard.tsx';
import type { Partner, Preset, ProgressStep, Stored } from '../types.ts';
import { Badge, Button, Card, Cells, Confirm, LinkButton, Load, Notice, Page, SaveBar, Spinner, Tabs } from '../ui/kit.tsx';
import { toast } from '../ui/toast.tsx';
import { useFilters } from '../ui/useQueryState.ts';
import { formatName, roleNames } from './Partners.tsx';

export function PartnerPage() { const { id } = useParams(); return id === 'new' ? <Wizard /> : <Existing key={id} id={Number(id)} />; }

const stepText: Record<ProgressStep['id'], [string, string]> = {
  company: ['Firma bilgileriniz tamam|Your company data is complete|Ihre Firmendaten sind vollständig', 'Ad, şehir, ülke ve DUNS ya da EDI kimliği gerekir.|Name, city, country and a DUNS or EDI identifier are needed.|Nötig sind Name, Ort, Land und eine DUNS- oder EDI-Kennung.'],
  ids: ['Kimlikler girildi|The identifiers are set|Die Kennungen sind eingetragen', 'Ortağın numarası ve size verdiği tedarikçi numarası.|The number of the partner and the supplier number it gave you.|Die Nummer des Partners und die Lieferantennummer, die er Ihnen gegeben hat.'],
  plants: ['Tesisler kayıtlı|The plants are on file|Die Werke sind angelegt', 'Teslim adresi etikete ve sevk bildirimine buradan gelir.|The delivery address of labels and despatch advices comes from here.|Die Lieferadresse für Etiketten und Lieferavise kommt von hier.'],
  parts: ['Parçalar kayıtlı|The parts are on file|Die Teile sind angelegt', 'Paketleme talimatıyla birlikte girin, paketler kendiliğinden hazırlanır.|Enter them with a packing instruction and packages are prepared for you.|Mit Packvorschrift anlegen, dann werden Packstücke automatisch vorbereitet.'],
  connection: ['Gönderim bağlantısı seçildi|A connection for sending is chosen|Eine Verbindung zum Senden ist gewählt', 'Bağlantı yoksa dosyaları elle yükleyip indirirsiniz.|Without a connection you upload and download files by hand.|Ohne Verbindung laden Sie Dateien von Hand.'],
  tested: ['Bağlantı denendi|The connection was tested|Die Verbindung wurde getestet', 'Test, adım adım nerede takıldığını gösterir.|The test shows step by step where it gets stuck.|Der Test zeigt Schritt für Schritt, wo es hakt.'],
  received: ['İlk mesaj geldi|The first message has arrived|Die erste Nachricht ist da', 'Ortağınızdan bir deneme çağrısı isteyin.|Ask your partner for a test call-off.|Bitten Sie Ihren Partner um einen Testabruf.'],
  sent: ['İlk sevk bildirimi gitti|The first despatch advice was sent|Das erste Lieferavis ist gesendet', 'Test işaretiyle gönderip ortağın onayını bekleyin.|Send it with the test flag and wait for the approval of the partner.|Senden Sie es mit Testkennzeichen und warten Sie auf die Freigabe.'],
  live: ['Test aşaması kapatıldı|The test phase is switched off|Die Testphase ist beendet', 'Ortağınız onaylayınca ayarlardan "Test aşamasında" işaretini kaldırın.|When your partner has agreed, remove "In the test phase" in the settings.|Nach der Freigabe des Partners „In der Testphase“ in den Einstellungen entfernen.'],
};

function Existing({ id }: { id: number }) {
  const query = useApi<Stored<Partner>>(`/api/master/partners/${id}`); const [get, set] = useFilters(); const go = useNavigate(); const { operator } = useRole();
  const remove = useAction(() => api.delete(`/api/master/partners/${id}`), { done: 'Ortak silindi.|The partner was deleted.|Der Partner wurde gelöscht.', then: () => { void refresh('/api/master', '/api/partners'); void go('/partners'); } });
  return <Load query={query}>{({ data: p }) => (
    <Page back="/partners" title={p.name} sub={<span className="flex flex-wrap items-center gap-2">{t(roleNames[p.role] ?? p.role)}{p.city && <span>{p.city} {p.country}</span>}{p.test && <Badge tone="warn">{t('Test aşamasında|In the test phase|In der Testphase')}</Badge>}{p.active === false && <Badge>{t('Kapalı|Off|Aus')}</Badge>}</span>}
      actions={operator && <Confirm trigger={<Button look="danger" icon={Trash2} busy={remove.isPending}>{t('Sil|Delete|Löschen')}</Button>} title={t('{name} silinsin mi?|Delete {name}?|{name} löschen?', { name: p.name })} action={t('Sil|Delete|Löschen')} onConfirm={() => remove.mutate()}
        text={t('Tesisleri ve parçaları da silinir. Çağrısı, sevkiyatı ya da faturası olan ortak silinemez, onu kapatabilirsiniz.|Its plants and parts are deleted as well. A partner with call-offs, shipments or invoices cannot be deleted, but you can switch it off.|Seine Werke und Teile werden mitgelöscht. Ein Partner mit Abrufen, Sendungen oder Rechnungen kann nicht gelöscht, aber ausgeschaltet werden.')} />}>
      <Tabs value={get('tab') || 'overview'} onChange={(v) => set({ tab: v === 'overview' ? '' : v })} items={[
        { id: 'overview', label: t('Durum|Status|Status'), content: <Overview id={id} p={p} /> },
        { id: 'settings', label: t('Ayarlar|Settings|Einstellungen'), content: <Edit id={id} p={p} /> },
      ]} />
    </Page>
  )}</Load>;
}

function Overview({ id, p }: { id: number; p: Partner }) {
  const query = useApi<ProgressStep[]>(`/api/partners/${id}/progress`); const preset = useApi<Preset[]>(p.preset && '/api/presets').data?.find((x) => x.id === p.preset);
  return (
    <div className="flex flex-col gap-5">
      <Cells items={[['Ortağın numarası|Its number|Nummer', p.customerId, 'code'], ['Bizim numaramız|Our number there|Unsere Nummer dort', p.supplierNo, 'code'], ['DUNS', p.duns, 'code'], ['Sevk bildirimi|Despatch advice|Lieferavis', formatName[p.asnFormat ?? '']], ['Fatura|Invoice|Rechnung', formatName[p.invoiceFormat ?? '']]]} />
      <Load query={query}>{(steps) => {
        const open = steps.filter((s) => !s.done).length; const next = steps.find((s) => !s.done);
        return (
          <Card flush title={open === 0 ? t('Her şey hazır|Everything is ready|Alles ist bereit') : t('Canlıya geçişe {n} adım kaldı|{n} {n?step:steps} to go-live|Noch {n} {n?Schritt:Schritte} bis zum Start', { n: open })}>
            <ol>{steps.map((s) => (
              <li key={s.id} className={clsx('border-b border-line last:border-b-0', s === next && 'bg-brand-soft/40')}>
                <Link to={s.to} className="flex items-center gap-3 px-4 py-2.5 hover:bg-sunken">
                  {s.done ? <CircleCheck className="size-5 shrink-0 text-ok" aria-label={t('tamam|done|erledigt')} /> : <CircleDashed className="size-5 shrink-0 text-muted" aria-label={t('açık|open|offen')} />}
                  <span className="min-w-0 flex-1"><span className={s.done ? '' : 'font-medium'}>{t(stepText[s.id][0])}</span>{!s.done && <span className="block text-[0.95rem] text-muted">{t(stepText[s.id][1])}</span>}</span>
                  {s.count !== undefined && s.count > 0 && <span className="num text-muted">{s.count}</span>}<ArrowRight className="size-4 shrink-0 text-line-strong" />
                </Link></li>))}</ol>
          </Card>);
      }}</Load>
      {p.role === 'customer' && <div className="flex flex-wrap gap-2"><LinkButton icon={Factory} to={`/master/plants?partner=${id}`}>{t('Tesisler|Plants|Werke')}</LinkButton><LinkButton icon={Boxes} to={`/master/parts?partner=${id}`}>{t('Parçalar|Parts|Teile')}</LinkButton><LinkButton icon={Inbox} to={`/messages?partner=${id}`}>{t('Mesajlar|Messages|Nachrichten')}</LinkButton></div>}
      {preset && <PresetFacts preset={preset} />}
      {p.notes && <Card title={t('Notlar|Notes|Notizen')}><p className="whitespace-pre-wrap">{p.notes}</p></Card>}
    </div>
  );
}

function Edit({ id, p }: { id: number; p: Partner }) {
  const form = useForms()?.partner; const { operator } = useRole(); const [changed, setChanged] = useState<FormValues>(); const values = changed ?? (p as unknown as FormValues);
  const save = useAction(() => api.put<Stored<Partner> & { assigned: number }>(`/api/master/partners/${id}`, values), {
    then: (r) => { void refresh('/api/master', '/api/partners', '/api/messages', '/api/call-offs').then(() => setChanged(undefined)); toast(r.assigned > 0 ? t('Kaydedildi, bekleyen {n} mesaj bağlandı.|Saved, {n} waiting {n?message was:messages were} assigned.|Gespeichert, {n} wartende {n?Nachricht wurde:Nachrichten wurden} zugeordnet.', { n: r.assigned }) : t('Kaydedildi.|Saved.|Gespeichert.')); },
  });
  if (!form) return <Spinner />;
  return (
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      {save.error?.fields && <div className="mb-4"><Notice tone="err">{t(save.error.text)}</Notice></div>}
      <SchemaForm form={form} values={values} errors={save.error?.fields} disabled={!operator} onChange={setChanged} />
      {operator && changed && <SaveBar><Button onClick={() => { setChanged(undefined); save.reset(); }}>{t('Vazgeç|Discard|Verwerfen')}</Button><Button type="submit" look="primary" busy={save.isPending}>{t('Kaydet|Save|Speichern')}</Button></SaveBar>}
    </form>
  );
}

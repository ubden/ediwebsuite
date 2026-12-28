/** A new partner, step by step: from a preset or from a file the partner has sent. */
import { formDefaults } from '@webedi/core';
import type { FormValues } from '@webedi/core';
import clsx from 'clsx';
import { ArrowLeft, ArrowRight, Check, ExternalLink, FileInput, Plug, PlugZap, Unplug } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, refresh, useAction, useApi, useForms, useRole } from '../api.ts';
import { SchemaForm } from '../forms/SchemaForm.tsx';
import type { Errors } from '../forms/SchemaForm.tsx';
import { t } from '../i18n.ts';
import { roleNames } from '../pages/Partners.tsx';
import type { Connection, PartnerDraft, Preset, Stored } from '../types.ts';
import { Badge, Button, Card, Notice, Page, SaveBar, Spinner } from '../ui/kit.tsx';
import { kindNames } from '../ui/status.tsx';
import { toast } from '../ui/toast.tsx';
import { useFilters } from '../ui/useQueryState.ts';

const stepNames = ['Başlangıç|Start|Start', 'Firma ve kimlikler|Company and identifiers|Firma und Kennungen', 'Mesajlar ve etiket|Messages and labels|Nachrichten und Etiketten', 'Bağlantı|Connection|Verbindung'];
const sectionsOf = [[], ['company', 'ids'], ['messages', 'edifact', 'x12', 'checks', 'labels', 'cumulative'], []];
export const kinds = ['oftp2', 'as2', 'sftp', 'ftp', 'email', 'folder', 'webhook'] as const;
export const kindHints: Record<string, string> = {
  oftp2: 'Avrupa otomotivinde en yaygın yol|The most common way in European automotive|Der übliche Weg in der europäischen Autoindustrie', as2: 'HTTPS üzerinden imzalı ve şifreli|Signed and encrypted over HTTPS|Signiert und verschlüsselt über HTTPS',
  sftp: 'SSH sunucusunda klasör|Folder on an SSH server|Ordner auf einem SSH-Server', ftp: 'TLS ile FTP, eski sunucular için|FTP with TLS, for older servers|FTP mit TLS, für ältere Server', email: 'Dosyalar posta eki olarak|Files as mail attachments|Dateien als E-Mail-Anhang',
  folder: 'Başka bir EDI programı ya da ERP ile|With another EDI program or an ERP|Mit einem anderen EDI-Programm oder ERP', webhook: 'Olayları kendi programınıza bildirir|Tells your own program about events|Meldet Ereignisse an Ihr eigenes Programm',
};

/** What we know about a partner in public, with its source. */
export function PresetFacts({ preset }: { preset: Preset }) {
  if (preset.facts.length === 0) return null;
  return (
    <Card title={t('{name} hakkında bilinenler|What is known about {name}|Was über {name} bekannt ist', { name: preset.name })} hint={t('Herkese açık belgelerden, {d}. Ortağınızın verdiği değerler her zaman önceliklidir.|From public documents, {d}. The values your partner gives you always win.|Aus öffentlichen Dokumenten, {d}. Die Angaben Ihres Partners gehen immer vor.', { d: preset.checked })}>
      <ul className="flex list-disc flex-col gap-1.5 pl-5">{preset.facts.map((f, i) => <li key={i}>{t(f)}</li>)}</ul>
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1">{preset.sources.map((s) => <a key={s.url} href={s.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-brand-text underline underline-offset-2">{s.title}<ExternalLink className="size-3.5" /></a>)}</p>
    </Card>
  );
}

/** Choice of a kind of connection as tiles. */
export function KindTiles({ value, onChange, first = [] }: { value: string | undefined; onChange: (k: string) => void; first?: readonly string[] }) {
  const list = [...kinds].sort((a, b) => Number(first.includes(b)) - Number(first.includes(a)));
  return (
    <div role="radiogroup" className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
      {list.map((k) => (
        <button key={k} type="button" role="radio" aria-checked={value === k} onClick={() => onChange(k)} className={clsx('rounded-lg border-2 px-3.5 py-3 text-left', value === k ? 'border-brand bg-brand-soft/50' : 'border-line bg-surface hover:border-line-strong')}>
          <span className="flex items-center justify-between gap-2 font-semibold">{t(kindNames[k]!)}{first.includes(k) && <Badge tone="brand">{t('ön ayar|preset|Vorlage')}</Badge>}</span><span className="mt-0.5 block text-[0.93rem] text-muted">{t(kindHints[k]!)}</span>
        </button>
      ))}
    </div>
  );
}

export function Wizard() {
  const go = useNavigate(); const [get, set] = useFilters(); const forms = useForms(); const { admin } = useRole(); const input = useRef<HTMLInputElement>(null);
  const presets = useApi<Preset[]>('/api/presets').data; const connections = useApi<Stored<Connection>[]>('/api/master/connections').data;
  const draft = useApi<PartnerDraft>(get('message') && `/api/messages/${get('message')}/partner-draft`);
  const [step, setStep] = useState(0); const [presetId, setPreset] = useState<string>(); const [partner, setPartner] = useState<FormValues>({}); const [errors, setErrors] = useState<Errors>();
  const [plants, setPlants] = useState(true); const [parts, setParts] = useState(true);
  const [line, setLine] = useState<'later' | 'known' | 'new'>('later'); const [known, setKnown] = useState<number>(); const [kind, setKind] = useState<string>(); const [settings, setSettings] = useState<FormValues>({});
  const preset = presets?.find((p) => p.id === presetId);

  const fill = (p: Preset | undefined, d: PartnerDraft | undefined): void => {
    const name = String(d?.partner.name ?? ''); const known = p?.partner.name; const x12 = (v: unknown): boolean => String(v).startsWith('x12-');
    // A partner who sends X12 wants X12 back, whatever the preset usually proposes.
    const back = x12(d?.partner.asnFormat) && p && !x12(p.partner.asnFormat) ? { asnFormat: d!.partner.asnFormat, desadvSubset: undefined, invoicSubset: undefined, invoiceFormat: 'none' } : {};
    setPartner({ ...formDefaults(forms!.partner!), ...d?.partner, ...p?.partner, ...back, name: name && !/^\d+$/.test(name) ? name : known ?? name, ...(p && p.id !== 'global' && p.id !== 'classic' ? { preset: p.id } : {}) });
  };
  useEffect(() => { if (forms) fill(preset, draft.data); }, [forms, presetId, draft.data]);
  const upload = useAction((f: File) => api.upload<{ id: number }[]>('/api/messages', [f]), { then: (r) => { void refresh('/api/messages'); set({ message: String(r[0]!.id) }); } });
  const save = useAction(() => api.post<{ partnerId: number; connectionId?: number; assigned: number }>('/api/partners/setup', {
    partner: { ...partner, ...(line === 'known' && known ? { connectionId: known } : {}) }, plants: plants ? draft.data?.plants ?? [] : [], parts: parts ? draft.data?.parts ?? [] : [], packagings: parts ? draft.data?.packagings ?? [] : [], ...(line === 'new' && kind ? { connection: { ...settings, kind } } : {}),
  }), {
    then: (r) => {
      void refresh('/api/'); toast(r.assigned > 0 ? t('Ortak oluşturuldu, bekleyen {n} mesaj ona bağlandı.|The partner is set up, {n} waiting {n?message was:messages were} assigned.|Der Partner ist angelegt, {n} wartende {n?Nachricht wurde:Nachrichten wurden} zugeordnet.', { n: r.assigned }) : t('Ortak oluşturuldu.|The partner is set up.|Der Partner ist angelegt.'));
      void go(`/partners/${r.partnerId}`);
    },
  });
  useEffect(() => {
    const f = save.error?.fields; if (!f) return;
    const own: NonNullable<Errors> = {}; const other: string[] = [];
    for (const [k, v] of Object.entries(f)) { const [part, ...rest] = k.split('.'); if (part === 'partner' || part === 'connection') own[rest.join('.')] = v; else other.push(`${k}: ${t(v)}`); }
    setErrors(own); const first = Object.keys(f)[0]!; const field = forms?.partner?.fields.find((x) => `partner.${x.name}` === first);
    setStep(first.startsWith('connection.') ? 3 : Math.max(1, sectionsOf.findIndex((s) => field && s.includes(field.section))));
    if (other.length > 0) toast(other[0]!, 'error');
  }, [save.error]);
  if (!forms || !presets) return <Spinner />;
  const pickKind = (k: string): void => {
    setKind(k); setLine('new'); setErrors(undefined);
    setSettings({ ...formDefaults(forms[k]!), ...preset?.connections.find((c) => c.kind === k)?.values, name: `${String(partner.name ?? '').slice(0, 40)} ${k === 'folder' ? '' : k.toUpperCase()}`.trim() });
  };
  const next = (): void => {
    if (step === 1 && !partner.name) { setErrors({ name: { tr: 'Bu alan gerekli.', en: 'This field is required.', de: 'Dieses Feld ist erforderlich.' } }); return; }
    setErrors(undefined);
    if (step < 3) { setStep(step + 1); document.getElementById('main')?.scrollTo(0, 0); } else save.mutate();
  };
  const form = forms.partner!; const d = draft.data; const customer = !d || d.partner.role === 'customer';
  return (
    <Page back="/partners" title={t('Yeni ortak|New partner|Neuer Partner')} sub={d && <span>{t('Kaynak dosya|Source file|Quelldatei')}: <Link className="text-brand-text underline underline-offset-2" to={`/messages/${get('message')}`}>{d.source}</Link></span>}>
      <ol className="mb-5 flex gap-2">{stepNames.map((x, i) => (
        <li key={x} className={clsx('flex-1 border-t-3 pt-1.5', i <= step ? 'border-brand' : 'border-line-strong text-muted')} aria-current={i === step ? 'step' : undefined}>
          {i < step ? <button type="button" className="text-left hover:underline" onClick={() => setStep(i)}>{t(x)}</button> : <span className={i === step ? 'font-semibold' : ''}>{t(x)}</span>}</li>))}</ol>
      {draft.error && <div className="mb-4"><Notice tone="err">{t(draft.error.text)}</Notice></div>}
      {d?.knownAs && <div className="mb-4"><Notice tone="warn" action={<Button small onClick={() => void go(`/partners/${d.knownAs!.id}`)}>{t('Kaydı aç|Open the record|Datensatz öffnen')}</Button>}>{t('Bu kimlikle kayıtlı bir ortak zaten var: {name}|There is already a partner with this identifier: {name}|Es gibt bereits einen Partner mit dieser Kennung: {name}', { name: d.knownAs.name })}</Notice></div>}

      {step === 0 && (
        <div className="flex flex-col gap-5">
          {!get('message') ? (
            <Card title={t('Ortaktan bir dosyanız var mı?|Do you have a file from the partner?|Haben Sie eine Datei des Partners?')}>
              <div className="flex flex-wrap items-center gap-4" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); if (e.dataTransfer.files[0]) upload.mutate(e.dataTransfer.files[0]); }}>
                <p className="min-w-60 flex-1 text-muted">{t('Bir çağrı (VDA 4905, 4915, DELFOR) seçin. Kimlikleri, tesisleri, boşaltma noktalarını, parçaları ve kutuları ondan alırız. Sipariş (ORDERS) ya da nakliyecinin durum bildirimi (IFTSTA) de olur.|Choose a call-off (VDA 4905, 4915, DELFOR). Identifiers, plants, unloading points, parts and boxes are taken from it. An order (ORDERS) or the status report of a carrier (IFTSTA) works as well.|Wählen Sie einen Abruf (VDA 4905, 4915, DELFOR). Kennungen, Werke, Abladestellen, Teile und Behälter werden daraus übernommen. Eine Bestellung (ORDERS) oder die Statusmeldung eines Spediteurs (IFTSTA) geht auch.')}</p>
                <input ref={input} type="file" className="hidden" onChange={(e) => { if (e.target.files?.[0]) upload.mutate(e.target.files[0]); e.target.value = ''; }} />
                <Button icon={FileInput} busy={upload.isPending} onClick={() => input.current?.click()}>{t('Dosya seç|Choose a file|Datei auswählen')}</Button>
              </div>
            </Card>
          ) : d && <Notice tone="ok" title={t('Dosya okundu|The file was read|Die Datei wurde gelesen')}>{!customer ? t('Gönderen: {role}. Kimlikleri sonraki adımda görürsünüz.|Sender: {role}. The next step shows its identifiers.|Absender: {role}. Der nächste Schritt zeigt die Kennungen.', { role: t(roleNames[String(d.partner.role)]!) }) : t('{a} tesis ve {b} parça bulundu.|{a} {a?plant:plants} and {b} {b?part:parts} found.|{a} {a?Werk:Werke} und {b} {b?Teil:Teile} gefunden.', { a: d.plants.length, b: d.parts.length })}</Notice>}
          {customer && <section>
            <h2 className="mb-1 text-[1.15rem] font-semibold">{t('Hangi düzenle çalışıyor?|Which way does it work?|Wie arbeitet der Partner?')}</h2>
            <p className="mb-3 text-muted">{t('Ön ayar yalnız başlangıç değeridir, her alanı değiştirebilirsiniz. Hiçbiri firmaların onayından geçmedi.|A preset is only a start, you can change every field. None of them is certified by the companies.|Eine Vorlage ist nur ein Anfang, jedes Feld ist änderbar. Keine ist von den Firmen zertifiziert.')}</p>
            <div role="radiogroup" className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">{presets.map((p) => (
              <button key={p.id} type="button" role="radio" aria-checked={presetId === p.id} onClick={() => setPreset(presetId === p.id ? undefined : p.id)} className={clsx('rounded-lg border-2 px-3.5 py-3 text-left', presetId === p.id ? 'border-brand bg-brand-soft/50' : 'border-line bg-surface hover:border-line-strong')}>
                <span className="block font-semibold">{p.name}</span><span className="mt-0.5 block text-[0.93rem] text-muted">{t(p.hint)}</span></button>))}</div>
          </section>}
          {preset && <PresetFacts preset={preset} />}
        </div>
      )}
      {step === 1 && <>
        <SchemaForm form={form} only={sectionsOf[1]!} hide={['active', 'notes']} values={partner} errors={errors} onChange={setPartner} />
        {d && (d.plants.length > 0 || d.parts.length > 0) && <div className="mt-4"><Card title={t('Dosyadan alınacaklar|Taken from the file|Aus der Datei')}>
          <div className="grid gap-5 sm:grid-cols-2">{([[d.plants, plants, setPlants, t('{n} tesis|{n} {n?plant:plants}|{n} {n?Werk:Werke}', { n: d.plants.length }), (x: FormValues) => `${String(x.code)}  ${((x.unloadingPoints as string[] | undefined) ?? []).join(', ')}`], [d.parts, parts, setParts, t('{n} parça|{n} {n?part:parts}|{n} {n?Teil:Teile}', { n: d.parts.length }), (x: FormValues) => [x.customerPart, x.description, x.boxCode && `${String(x.boxCode)} × ${String(x.perBox)}`].filter(Boolean).join('  ')]] as const).map(([list, on, change, name, line], i) => (
            <div key={i}><label className="flex items-center gap-2 font-medium"><input type="checkbox" className="check" checked={on} onChange={(e) => change(e.target.checked)} />{name}</label>
              <ul className={clsx('code mt-1.5 max-h-44 overflow-y-auto pl-6.5 whitespace-pre-wrap', !on && 'opacity-45')}>{list.map((x, n) => <li key={n}>{line(x)}</li>)}</ul></div>))}</div>
        </Card></div>}
      </>}
      {step === 2 && <div className="flex flex-col gap-4"><SchemaForm form={form} only={sectionsOf[2]!} hide={['connectionId']} values={partner} errors={errors} onChange={setPartner} /></div>}
      {step === 3 && (
        <div className="flex flex-col gap-5">
          <div role="radiogroup" className="grid gap-2.5 sm:grid-cols-3">{([['new', PlugZap, 'Yeni bağlantı kur|Set up a new connection|Neue Verbindung einrichten', !admin], ['known', Plug, 'Var olan bağlantıyı kullan|Use an existing connection|Vorhandene Verbindung nutzen', !connections?.length], ['later', Unplug, 'Sonra kur|Set it up later|Später einrichten', false]] as const).map(([id, I, label, off]) => (
            <button key={id} type="button" role="radio" disabled={off} aria-checked={line === id} onClick={() => { setLine(id); if (id === 'new' && !kind && preset?.connections[0]) pickKind(preset.connections[0].kind); }} className={clsx('flex items-center gap-2.5 rounded-lg border-2 px-3.5 py-3 text-left font-medium disabled:opacity-50', line === id ? 'border-brand bg-brand-soft/50' : 'border-line bg-surface hover:border-line-strong')}><I className="size-5 shrink-0 text-brand-text" />{t(label)}</button>))}</div>
          {!admin && <Notice>{t('Yeni bağlantıyı yalnız yönetici kurabilir.|Only an administrator can set up a new connection.|Nur ein Administrator kann eine neue Verbindung einrichten.')}</Notice>}
          {line === 'later' && <p className="text-muted">{t('Dosyaları elle yükleyip indirebilirsiniz. Bağlantıyı ortak sayfasından istediğiniz zaman eklersiniz.|You can upload and download files by hand. Add the connection on the page of the partner whenever you like.|Dateien können Sie von Hand laden und herunterladen. Die Verbindung ergänzen Sie jederzeit auf der Seite des Partners.')}</p>}
          {line === 'known' && <label className="max-w-md"><span className="mb-1 block font-medium">{t('Bağlantı|Connection|Verbindung')}</span><select className="input" value={known ?? ''} onChange={(e) => setKnown(Number(e.target.value) || undefined)}><option value="">{t('Seçin|Choose|Auswählen')}</option>{connections?.map((c) => <option key={c.id} value={c.id}>{c.data.name} ({t(kindNames[c.data.kind]!)})</option>)}</select></label>}
          {line === 'new' && <><KindTiles value={kind} onChange={pickKind} first={preset?.connections.map((c) => c.kind) ?? []} />
            {kind && <SchemaForm key={kind} form={forms[kind]!} hide={['partnerId']} values={settings} errors={errors} onChange={setSettings} />}
            {(kind === 'as2' || kind === 'oftp2') && <Notice>{t('Sertifikaları kaydettikten sonra Bağlantılar bölümünden ekleyebilirsiniz.|Certificates can be added under Connections after saving.|Zertifikate können Sie nach dem Speichern unter Verbindungen ergänzen.')}</Notice>}</>}
          {save.error && <Notice tone="err">{t(save.error.text)}</Notice>}
        </div>
      )}
      <SaveBar>
        {step > 0 && <Button className="mr-auto" icon={ArrowLeft} onClick={() => setStep(step - 1)}>{t('Geri|Back|Zurück')}</Button>}
        <Button look="primary" icon={step === 3 ? Check : ArrowRight} busy={save.isPending || upload.isPending} disabled={step === 3 && line === 'known' && !known} onClick={next}>{step === 3 ? t('Ortağı oluştur|Create the partner|Partner anlegen') : t('Devam|Continue|Weiter')}</Button>
      </SaveBar>
    </Page>
  );
}

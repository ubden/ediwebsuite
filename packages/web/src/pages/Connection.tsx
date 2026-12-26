import { formDefaults } from '@webedi/core';
import type { FormValues } from '@webedi/core';
import clsx from 'clsx';
import { CircleAlert, CircleCheck, Copy, Download, Play, Printer, RefreshCw, Trash2, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api, refresh, useAction, useApi, useForms, useRole } from '../api.ts';
import { SchemaForm } from '../forms/SchemaForm.tsx';
import { dateTime, t } from '../i18n.ts';
import { KindTiles } from '../partner/Wizard.tsx';
import type { Connection, ConnectionState, JobItem, LogLine, Partner, Preset, Sheet, Stored, TestStep } from '../types.ts';
import { Badge, Button, Card, Cells, Confirm, copy, DownloadButton, Empty, Load, Notice, Page, SaveBar, Spinner, Tabs } from '../ui/kit.tsx';
import { ConnectionBadge, kindNames } from '../ui/status.tsx';
import { toast } from '../ui/toast.tsx';
import { useFilters } from '../ui/useQueryState.ts';
import { JobRows } from './Connections.tsx';

export function ConnectionPage() { const { id } = useParams(); return id === 'new' ? <Create /> : <Existing key={id} id={Number(id)} />; }

function Create() {
  const forms = useForms(); const go = useNavigate(); const [get] = useFilters(); const [kind, setKind] = useState(get('kind') || undefined); const [values, setValues] = useState<FormValues>({}); const partnerId = Number(get('partner')) || undefined;
  const partner = useApi<Stored<Partner>>(partnerId !== undefined && `/api/master/partners/${partnerId}`).data; const preset = useApi<Preset[]>('/api/presets').data?.find((p) => p.id === partner?.data.preset);
  const pick = (k: string): void => { setKind(k); setValues({ ...formDefaults(forms![k]!), ...preset?.connections.find((c) => c.kind === k)?.values, ...(partner ? { partnerId, name: `${partner.data.name.slice(0, 45)} ${k === 'folder' ? '' : k.toUpperCase()}`.trim() } : {}) }); save.reset(); };
  const save = useAction(async () => {
    const c = await api.post<Stored<Connection>>('/api/master/connections', { ...values, kind });
    if (partner && !partner.data.connectionId) await api.put(`/api/master/partners/${partner.id}`, { ...partner.data, connectionId: c.id });
    return c;
  }, { done: 'Bağlantı kaydedildi.|The connection is saved.|Die Verbindung ist gespeichert.', then: (c) => { void refresh('/api/'); void go(`/connection/${c.id}`); } });
  useEffect(() => { if (forms && kind && Object.keys(values).length === 0 && (!partnerId || partner)) pick(kind); }, [forms, partner]);
  if (!forms) return <Spinner />;
  return (
    <Page back="/connections" title={t('Yeni bağlantı|New connection|Neue Verbindung')} {...(partner ? { sub: partner.data.name } : {})}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <KindTiles value={kind} onChange={pick} first={preset?.connections.map((c) => c.kind) ?? []} />
        {save.error?.fields && <Notice tone="err">{t(save.error.text)}</Notice>}
        {kind && <><SchemaForm key={kind} form={forms[kind]!} values={values} errors={save.error?.fields} onChange={setValues} /><SaveBar><Button type="submit" look="primary" busy={save.isPending}>{t('Kaydet|Save|Speichern')}</Button></SaveBar></>}
      </form>
    </Page>
  );
}

function Existing({ id }: { id: number }) {
  const query = useApi<Stored<Connection>>(`/api/master/connections/${id}`); const state = useApi<ConnectionState[]>('/api/connections').data?.find((c) => c.id === id); const [get, set] = useFilters(); const go = useNavigate(); const { admin } = useRole();
  const remove = useAction(() => api.delete(`/api/master/connections/${id}`), { done: 'Bağlantı silindi.|The connection was deleted.|Die Verbindung wurde gelöscht.', then: () => { void refresh('/api/'); void go('/connections'); } });
  return <Load query={query}>{({ data: c }) => (
    <Page back="/connections" title={c.name} sub={<span className="flex flex-wrap items-center gap-2">{t(kindNames[c.kind] ?? c.kind)}{state && <><ConnectionBadge state={state.state} active={state.active} />{state.partnerName && <span>{state.partnerName}</span>}</>}</span>}
      actions={admin && <Confirm trigger={<Button look="danger" icon={Trash2} busy={remove.isPending}>{t('Sil|Delete|Löschen')}</Button>} title={t('{name} silinsin mi?|Delete {name}?|{name} löschen?', { name: c.name })} text={t('Bekleyen aktarımlar ve günlük de silinir. Mesajlar kalır.|Waiting transfers and the log are deleted too. Messages stay.|Wartende Übertragungen und das Protokoll werden mitgelöscht. Nachrichten bleiben.')} action={t('Sil|Delete|Löschen')} onConfirm={() => remove.mutate()} />}>
      <Tabs value={get('tab') || 'state'} onChange={(v) => set({ tab: v === 'state' ? '' : v })} items={[
        { id: 'state', label: t('Durum ve test|State and test|Status und Test'), content: <State id={id} c={c} state={state} /> },
        { id: 'settings', label: t('Ayarlar|Settings|Einstellungen'), content: <Edit id={id} c={c} /> },
        ...(c.kind === 'webhook' || c.kind === 'folder' ? [] : [{ id: 'sheet', label: t('Ortağa verilecek bilgiler|Details for the partner|Angaben für den Partner'), content: <SheetView id={id} name={c.name} /> }]),
      ]} />
    </Page>
  )}</Load>;
}

const stepIcon = { ok: [CircleCheck, 'text-ok'], warning: [TriangleAlert, 'text-warn'], error: [CircleAlert, 'text-err'] } as const;

function State({ id, c, state }: { id: number; c: Connection; state: ConnectionState | undefined }) {
  const { admin, operator } = useRole(); const [steps, setSteps] = useState<TestStep[]>(); const log = useApi<LogLine[]>(`/api/connections/${id}/log`); const jobs = useApi<JobItem[]>('/api/jobs').data?.filter((j) => j.connectionId === id) ?? []; const [older, setOlder] = useState<LogLine[]>([]);
  const test = useAction(() => api.post<TestStep[]>(`/api/connections/${id}/test`), { then: (r) => { setSteps(r); void refresh('/api/connections'); } });
  const poll = useAction(() => api.post(`/api/connections/${id}/poll`), { done: 'Karşı tarafa bakılıyor.|Looking for new files.|Es wird nach neuen Dateien gesehen.' });
  const accept = useAction((o: { field: string; value: string }) => api.post(`/api/connections/${id}/accept`, o), { done: 'Onaylandı. Bağlantı yeniden deneniyor.|Accepted. The connection is tested again.|Bestätigt. Die Verbindung wird erneut getestet.', then: () => { void refresh('/api/connections', '/api/master/connections', '/api/certificates'); test.mutate(); } });
  const more = useAction((before: number) => api.get<LogLine[]>(`/api/connections/${id}/log?before=${before}`), { then: (r) => setOlder((o) => [...o, ...r]) });
  const fetches = c.kind !== 'webhook' && c.kind !== 'as2' && Boolean(c.inDir || c.imapHost || (c.kind === 'oftp2' && c.host)); const lines = [...(log.data ?? []), ...older.filter((o) => !log.data?.some((l) => l.id === o.id))];
  return (
    <div className="flex flex-col gap-5">
      {state && <Cells items={[['Son başarı|Last success|Letzter Erfolg', dateTime(state.lastOkAt)], ['Son hata|Last error|Letzter Fehler', dateTime(state.lastErrorAt)], ['Sonraki denetim|Next check|Nächste Abfrage', state.paused ? t('Durdu|Paused|Angehalten') : state.active ? dateTime(state.nextPollAt) : ''], ['Bekleyen dosya|Files waiting|Wartende Dateien', String(state.waiting)]]} />}
      {state?.paused && <Notice tone="warn">{t('Giriş reddedildiği için yeni dosyalara bakılmıyor, yoksa ortağınız hesabı kilitleyebilir. Ayarı düzeltin ya da bağlantıyı test edin, sonra kendiliğinden devam eder.|The sign-in was refused, so new files are not fetched; repeated tries could lock the account. Correct the settings or test the connection and it goes on by itself.|Die Anmeldung wurde abgelehnt, daher wird nichts abgeholt. Wiederholte Versuche könnten das Konto sperren. Korrigieren Sie die Einstellungen oder testen Sie die Verbindung, dann geht es von selbst weiter.')}</Notice>}
      <Card title={t('Bağlantı testi|Connection test|Verbindungstest')} hint={t('Her adım ayrı denenir, takıldığı yer görünür.|Every step is tried on its own, so you see where it gets stuck.|Jeder Schritt wird einzeln geprüft, so sehen Sie, wo es hakt.')}
        actions={operator && <>{fetches && <Button icon={RefreshCw} busy={poll.isPending} onClick={() => poll.mutate()}>{t('Şimdi dosya al|Fetch files now|Jetzt abholen')}</Button>}<Button look="primary" icon={Play} busy={test.isPending || accept.isPending} onClick={() => test.mutate()}>{t('Test et|Test|Testen')}</Button></>}>
        {!steps ? <p className="text-muted">{state?.lastError ? <><b className="text-err">{t(state.lastError.text)}</b> <span className="code break-all">{state.lastError.detail}</span></> : t('Bu oturumda henüz denenmedi.|Not tested yet in this session.|In dieser Sitzung noch nicht getestet.')}</p> : (
          <ol className="flex flex-col">{steps.map((s, i) => { const [I, color] = stepIcon[s.state]; return (
            <li key={i} className="relative flex gap-3 pb-4 last:pb-0">{i < steps.length - 1 && <span className="absolute top-6 bottom-0 left-2.5 w-px bg-line-strong" />}<I className={clsx('mt-0.5 size-5 shrink-0', color)} aria-label={s.state} />
              <div className="min-w-0"><p className="font-semibold">{s.stepText ? t(s.stepText) : s.step}</p><p>{s.text ? t(s.text) : s.code}</p>{s.detail && <p className="code mt-0.5 break-all text-muted">{s.detail}</p>}
                {s.offer && <div className="mt-2 rounded-md border border-line-strong p-3"><p className="mb-2">{t('Bu değeri ortağınızın verdiği değerle karşılaştırın. Aynıysa onaylayın, bundan sonra yalnız bu sunucu kabul edilir.|Compare this value with the one from your partner. Accept it only when both are the same, from then on only this server is accepted.|Vergleichen Sie diesen Wert mit dem Ihres Partners. Bestätigen Sie nur bei Übereinstimmung, danach wird nur dieser Server akzeptiert.')}</p>
                  {admin ? <Button icon={CircleCheck} busy={accept.isPending} onClick={() => accept.mutate(s.offer!)}>{t('Karşılaştırdım, onayla|I compared it, accept|Verglichen, bestätigen')}</Button> : <Badge>{t('Yönetici onaylamalı|An administrator must accept|Ein Administrator muss bestätigen')}</Badge>}</div>}</div></li>); })}</ol>)}
      </Card>
      {jobs.length > 0 && <Card flush title={t('Bekleyen aktarımlar|Waiting transfers|Wartende Übertragungen')}><JobRows list={jobs} /></Card>}
      <Card flush title={t('Günlük|Log|Protokoll')}><Load query={log}>{() => lines.length === 0 ? <Empty title={t('Henüz kayıt yok|Nothing yet|Noch keine Einträge')} /> : <>
        <table className="table"><tbody>{lines.map((l) => (
          <tr key={l.id}><td className="num w-px whitespace-nowrap text-muted">{dateTime(l.at)}</td><td className="w-px whitespace-nowrap">{t(l.stepText)}</td><td><span className={clsx(l.level === 'error' && 'font-medium text-err', l.level === 'warning' && 'text-warn')}>{t(l.text)}</span>{l.detail && <div className="code break-all text-muted">{l.detail}</div>}</td></tr>))}</tbody></table>
        {lines.length % 200 === 0 && <div className="border-t border-line p-3 text-center"><Button small busy={more.isPending} onClick={() => more.mutate(lines.at(-1)!.id)}>{t('Daha eskiler|Older|Ältere')}</Button></div>}</>}</Load></Card>
    </div>
  );
}

function Edit({ id, c }: { id: number; c: Connection }) {
  const form = useForms()?.[c.kind]; const { admin } = useRole(); const [changed, setChanged] = useState<FormValues>(); const values = changed ?? (c as FormValues);
  const save = useAction(() => api.put(`/api/master/connections/${id}`, values), { done: 'Kaydedildi.|Saved.|Gespeichert.', then: () => { void refresh('/api/master/connections', '/api/connections', '/api/partners').then(() => setChanged(undefined)); } });
  if (!form) return <Spinner />;
  return (
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      {!admin && <div className="mb-4"><Notice>{t('Bağlantı ayarlarını yalnız yönetici değiştirebilir.|Only an administrator can change connection settings.|Nur ein Administrator kann Verbindungen ändern.')}</Notice></div>}
      {save.error?.fields && <div className="mb-4"><Notice tone="err">{t(save.error.text)}</Notice></div>}
      <SchemaForm form={form} values={values} errors={save.error?.fields} disabled={!admin} onChange={setChanged} />
      {admin && changed && <SaveBar><Button onClick={() => { setChanged(undefined); save.reset(); }}>{t('Vazgeç|Discard|Verwerfen')}</Button><Button type="submit" look="primary" busy={save.isPending}>{t('Kaydet|Save|Speichern')}</Button></SaveBar>}
    </form>
  );
}

function SheetView({ id, name }: { id: number; name: string }) {
  const query = useApi<Sheet>(`/api/connections/${id}/sheet`);
  return <Load query={query}>{(s) => {
    const text = s.rows.map((r) => `${t(r.label)}: ${t(r.value)}`).join('\n');
    const save = (): void => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' })); a.download = `${name}.txt`; a.click(); URL.revokeObjectURL(a.href); };
    return (
      <Card flush title={t('Bizim EDI bilgilerimiz|Our EDI parameters|Unsere EDI-Parameter')} hint={t('Ortağınızın EDI birimine gönderin. Parolalar burada yazmaz.|Send this to the EDI department of your partner. It contains no passwords.|Für die EDI-Abteilung Ihres Partners. Passwörter stehen nicht darin.')}
        actions={<><Button icon={Copy} onClick={() => { copy(text); toast(t('Kopyalandı.|Copied.|Kopiert.')); }}>{t('Kopyala|Copy|Kopieren')}</Button><Button icon={Download} onClick={save}>{t('İndir|Download|Herunterladen')}</Button><Button icon={Printer} onClick={() => window.print()}>{t('Yazdır|Print|Drucken')}</Button></>}>
        <table className="table"><tbody>{s.rows.map((r, i) => <tr key={i}><th className="w-64 align-top">{t(r.label)}</th><td className={clsx('break-all', typeof r.value === 'string' && 'code')}>{r.missing ? <Badge tone="warn">{t(r.value)}</Badge> : t(r.value)}</td></tr>)}</tbody></table>
        {s.certificateIds.length > 0 && <div className="flex flex-wrap items-center gap-2 border-t border-line p-4"><span>{t('Bu sertifikayı da gönderin:|Send this certificate too:|Senden Sie auch dieses Zertifikat:')}</span>{s.certificateIds.map((c) => <DownloadButton key={c} small icon={Download} href={`/api/certificates/${c}/file?form=pem`}>.pem</DownloadButton>)}</div>}
      </Card>);
  }}</Load>;
}

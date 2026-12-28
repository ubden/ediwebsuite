import { ArrowUpCircle, Check, Code, Download, Globe, LoaderCircle, Mail, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { api, refresh, useAction, useApi, useAppState, useRole } from '../api.ts';
import { dateTime, t } from '../i18n.ts';
import type { UpdateState } from '../types.ts';
import { Button, Card, Confirm, Load, More, Notice, Page, Tabs } from '../ui/kit.tsx';
import type { Icon } from '../ui/kit.tsx';
import { code, mail, Paper, site } from '../ui/legal.tsx';
import { Markdown } from '../ui/markdown.tsx';

const external = 'font-medium text-brand-text underline underline-offset-2';
const Way = ({ icon: I, name, children }: { icon: Icon; name: string; children: ReactNode }) => <li className="flex items-start gap-3 py-2.5"><I className="mt-0.5 size-4.5 shrink-0 text-muted" /><div className="min-w-0"><p className="text-muted">{name}</p>{children}</div></li>;

export function AboutPage() {
  const version = useAppState().data?.version; const { admin } = useRole();
  return (
    <Page title={t('Hakkında|About|Über WebEDI Suite')}>
      <section className="mb-5 overflow-hidden rounded-lg bg-side text-white shadow-card">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-4 px-5 py-6 sm:px-7 sm:py-8">
          <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" className="size-16 rounded-xl bg-white p-2" />
          <div className="min-w-0 flex-1 basis-80">
            <p className="text-[1.9rem] leading-tight font-semibold tracking-tight">WebEDI Suite</p>
            <p className="mt-1.5 max-w-[60ch] text-[1.05rem] text-side-ink">{t('Otomotiv tedarikçileri için çağrıdan etikete, sevk bildiriminden faturaya. Kendi bilgisayarınızda çalışır.|From the call-off to the label, from the despatch advice to the invoice, for automotive suppliers. Runs on your own computer.|Vom Lieferabruf bis zum Etikett, vom Lieferavis bis zur Rechnung, für Automobilzulieferer. Läuft auf Ihrem eigenen Computer.')}</p>
          </div>
          <a href={site} target="_blank" rel="noreferrer" className="rounded-lg border border-white/25 px-4 py-2.5 hover:bg-white/10"><span className="block text-[0.88rem] text-side-ink">Powered by</span><span className="block text-[1.35rem] leading-tight font-semibold">Ubden®</span></a>
        </div>
      </section>
      <div className="grid items-start gap-5 lg:grid-cols-[3fr_2fr]">
        <Card title={t('Sürüm {version}|Version {version}|Version {version}', { version })}>{admin ? <Update /> : <p>{t('Güncellemeyi yönetici yapar.|An administrator installs updates.|Updates installiert ein Administrator.')}</p>}</Card>
        <Card title="Ubden®" hint={t("2012'den beri yazılım, BT danışmanlığı ve siber güvenlik|Software, IT consulting and cyber security since 2012|Software, IT-Beratung und IT-Sicherheit seit 2012")}>
          <ul className="-my-2.5 divide-y divide-line">
            <Way icon={Globe} name={t('Web sitesi|Website|Website')}><a className={external} href={site} target="_blank" rel="noreferrer">www.ubden.com</a></Way>
            <Way icon={Mail} name={t('Destek|Support|Support')}><a className={external} href={`mailto:${mail}?subject=${encodeURIComponent(`WebEDI Suite ${version ?? ''}`)}`}>{mail}</a></Way>
            <Way icon={Code} name={t('Kaynak kodu ve hata kayıtları|Source code and issues|Quellcode und Issues')}><a className={external} href={code} target="_blank" rel="noreferrer">github.com/ubden/ediwebsuite</a></Way>
          </ul>
        </Card>
      </div>
      <Card className="mt-5" title={t('Lisans ve kullanım koşulları|Licence and terms of use|Lizenz und Nutzungsbedingungen')} hint={t('Apache License 2.0: ticari işlerde de ücretsiz kullanabilir, değiştirebilir ve dağıtabilirsiniz. Garanti verilmez.|Apache License 2.0: free to use, change and pass on, also in business. Without warranty.|Apache License 2.0: kostenlos nutzen, ändern und weitergeben, auch geschäftlich. Ohne Gewährleistung.')}>
        <Tabs items={[
          { id: 'terms', label: t('Kullanım koşulları|Terms of use|Nutzungsbedingungen'), content: <Paper name="terms" /> },
          { id: 'license', label: t('Lisans metni|Licence text|Lizenztext'), content: <Paper name="license" /> },
          { id: 'notice', label: t('Bildirim|Notice|Hinweis'), content: <Paper name="notice" /> },
          { id: 'packages', label: t('Başkalarının paketleri|Packages of others|Pakete anderer'), content: <Paper name="third-party" /> },
        ]} />
      </Card>
    </Page>
  );
}

const steps = [
  ['backup', 'Veritabanı yedekleniyor|Backing up the database|Datenbank wird gesichert'],
  ['download', "GitHub'dan indiriliyor|Downloading from GitHub|Wird von GitHub geladen"],
  ['unpack', 'Dosya denetleniyor ve açılıyor|Checking and unpacking the file|Datei wird geprüft und entpackt'],
  ['restart', 'Yeni sürüm başlatılıyor|Starting the new version|Neue Version wird gestartet'],
] as const;

function Update() {
  const query = useApi<UpdateState>('/api/update'); const step = query.data?.running?.step;
  // Once the program has gone away for the update, only its return counts.
  const [leaving, setLeaving] = useState(false);
  useEffect(() => { if (step === 'restart') setLeaving(true); }, [step]);
  useEffect(() => { if (!step || leaving) return; const timer = setInterval(() => void refresh('/api/update'), 700); return () => clearInterval(timer); }, [step, leaving]);
  useEffect(() => {
    if (!leaving) return;
    let gone = false; let timer: ReturnType<typeof setTimeout>;
    const look = (): void => { void fetch('/api/state').then((r) => { if (r.ok && gone) location.reload(); else timer = setTimeout(look, 800); }, () => { gone = true; timer = setTimeout(look, 800); }); };
    look(); return () => clearTimeout(timer);
  }, [leaving]);
  const check = useAction(() => api.post('/api/update/check'), { then: () => { void refresh('/api/update', '/api/state'); } });
  const install = useAction(() => api.post('/api/update/install'), { then: () => { void refresh('/api/update'); } });
  // While the program is away the last known state stays on the screen.
  if (leaving) return <Progress at="restart" />;
  return <Load query={query}>{(u) => {
    if (u.running) return <Progress at={u.running.step} percent={u.running.percent} />;
    const look = <Button icon={RefreshCw} busy={check.isPending} onClick={() => check.mutate()}>{t('Şimdi denetle|Check now|Jetzt prüfen')}</Button>;
    return (
      <div className="space-y-4">
        {u.failed && <Notice tone="err">{t(u.failed)}</Notice>}
        {u.last && !u.last.ok && <Notice tone="warn" title={t('{to} sürümü açılmadı, {from} sürümüne dönüldü|Version {to} did not start, so {from} is back|Version {to} startete nicht, {from} ist wieder aktiv', { from: u.last.from, to: u.last.to })}>{t('{at}. Verileriniz duruyor. Nedeni data/logs klasöründeki günlükte yazar.|{at}. Your data is still there. The log in the folder data/logs says why.|{at}. Ihre Daten sind noch da. Den Grund nennt das Protokoll im Ordner data/logs.', { at: dateTime(u.last.at) })}</Notice>}
        {u.newer && u.latest ? <>
          <div className="flex items-start gap-3"><ArrowUpCircle className="mt-1 size-6 shrink-0 text-brand-text" /><div><p className="text-[1.15rem] font-semibold">{t('{version} çıktı|{version} is available|{version} ist verfügbar', { version: u.latest.version })}</p>{u.latest.publishedAt && <p className="text-muted">{dateTime(u.latest.publishedAt)}</p>}</div></div>
          {u.latest.notes && <More open label={t('Yenilikler|What is new|Neuerungen')}><div className="max-h-80 overflow-y-auto rounded-md border border-line px-4 py-2"><Markdown text={u.latest.notes} /></div></More>}
          {u.by === 'git' && <Notice title={t('Bu klasör git ile yönetiliyor|This folder is managed with git|Dieser Ordner wird mit git verwaltet')}>{t('Klasörde şunu çalıştırın, sonra programı yeniden başlatın:|Run this in the folder, then start the program again:|Führen Sie dies im Ordner aus und starten Sie das Programm neu:')} <code className="code">git pull</code></Notice>}
          {u.by === 'docker' && <Notice title={t('Program bir konteynerde çalışıyor|The program runs in a container|Das Programm läuft in einem Container')}>{t('Sunucuda docker klasöründe şunu çalıştırın. Veriler yerinde kalır:|Run this in the folder docker on the server. The data stays:|Führen Sie dies auf dem Server im Ordner docker aus. Die Daten bleiben:')} <code className="code">docker compose pull && docker compose up -d</code></Notice>}
          {u.by === 'hand' && <Notice>{t('Program start dosyasıyla başlatılmadığı için kendini güncelleyemez. Yeni sürümü GitHub\'dan indirip bu klasörün üzerine açın.|The program was not started with the start file, so it cannot update itself. Download the new version from GitHub and unpack it over this folder.|Das Programm wurde nicht mit der Startdatei gestartet und kann sich nicht selbst aktualisieren. Laden Sie die neue Version von GitHub und entpacken Sie sie über diesen Ordner.')}</Notice>}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {u.by === 'button' && <Confirm look="primary" title={t('{version} kurulsun mu?|Install {version}?|{version} installieren?', { version: u.latest.version })} action={t('Kur|Install|Installieren')} onConfirm={() => install.mutate()}
              text={t('Önce veritabanı yedeklenir. Program birkaç dakika kapalı kalabilir, bu sırada mesaj alınmaz ve gönderilmez. Yeni sürüm açılmazsa bugünkü sürüm geri gelir.|The database is backed up first. The program can be away for a few minutes, no messages come in or go out meanwhile. If the new version does not start, the current one comes back.|Zuerst wird die Datenbank gesichert. Das Programm kann einige Minuten nicht erreichbar sein, so lange werden keine Nachrichten empfangen oder gesendet. Startet die neue Version nicht, kehrt die jetzige zurück.')}
              trigger={<Button look="primary" icon={Download} busy={install.isPending}>{t('Güncelle|Update|Aktualisieren')}</Button>} />}
            {look}<a className={external} href={u.latest.url} target="_blank" rel="noreferrer">{t("GitHub'da göster|Show on GitHub|Auf GitHub anzeigen")}</a>
          </div>
        </> : <>
          {u.error ? <Notice tone="warn">{t('Son denetimde yanıt alınamadı ({error}).|The last check got no answer ({error}).|Die letzte Prüfung blieb ohne Antwort ({error}).', { error: u.error })}</Notice>
            : u.checkedAt ? <p className="flex items-center gap-2 text-[1.08rem] font-medium"><Check className="size-5 text-ok" />{t('Program güncel|The program is up to date|Das Programm ist aktuell')}</p> : <p>{t('Yeni sürüm daha hiç denetlenmedi.|Nobody has looked for a new version yet.|Es wurde noch nicht nach einer neuen Version gesucht.')}</p>}
          {look}
        </>}
        <p className="text-[0.93rem] text-muted">{u.checkedAt && t('Son denetim: {at}.|Last check: {at}.|Letzte Prüfung: {at}.', { at: dateTime(u.checkedAt) })} {u.automatic ? t('GitHub günde bir kez sorulur.|GitHub is asked once a day.|GitHub wird einmal am Tag gefragt.') : t('Günlük denetim kapalı.|The daily check is off.|Die tägliche Prüfung ist aus.')} <Link className="underline underline-offset-2 hover:text-ink" to="/settings/general">{t('Değiştir|Change|Ändern')}</Link></p>
        {u.last?.ok && u.last.to === u.version && <p className="text-[0.93rem] text-muted">{t('{from} sürümünden güncellendi: {at}.|Updated from {from}: {at}.|Aktualisiert von {from}: {at}.', { from: u.last.from, at: dateTime(u.last.at) })}</p>}
      </div>
    );
  }}</Load>;
}

function Progress({ at, percent }: { at: string; percent?: number | undefined }) {
  const now = steps.findIndex(([id]) => id === at);
  return (
    <div role="status">
      <ol className="space-y-2.5">{steps.map(([id, text], i) => (
        <li key={id} className={`flex items-center gap-3 ${i > now ? 'text-muted' : ''} ${i === now ? 'font-semibold' : ''}`}>
          <span className="flex size-5 items-center justify-center">{i < now ? <Check className="size-5 text-ok" /> : i === now ? <LoaderCircle className="size-5 animate-[spin_800ms_linear_infinite] text-brand-text" /> : <span className="size-2 rounded-full bg-line-strong" />}</span>
          {t(text)}{i === now && percent !== undefined && <span className="num text-muted">{t('%{percent}|{percent}%|{percent} %', { percent })}</span>}
        </li>
      ))}</ol>
      <p className="mt-4 text-muted">{t('Bu sayfa kendiliğinden yenilenir. Bilgisayarı kapatmayın.|This page reloads by itself. Do not switch the computer off.|Diese Seite lädt sich selbst neu. Schalten Sie den Computer nicht aus.')}</p>
    </div>
  );
}

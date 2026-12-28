/** Company, program, network, printers, users, access keys, number ranges, audit log, backup. */
import type { FormValues } from '@webedi/core';
import { DatabaseBackup, Download, KeyRound, Plus, RotateCw, ShieldAlert, Trash2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api, ApiError, refresh, request, useAction, useApi, useAppState, useForms, useRole } from '../api.ts';
import { SchemaForm } from '../forms/SchemaForm.tsx';
import type { Errors } from '../forms/SchemaForm.tsx';
import { dateTime, num, size, t } from '../i18n.ts';
import { save } from '../save.ts';
import { Badge, Button, Card, cards, Confirm, copy, Dialog, Empty, Load, Notice, Page, SaveBar, SearchBox, Spinner, Tabs, TextInput } from '../ui/kit.tsx';
import { toast } from '../ui/toast.tsx';

type FormName = 'company' | 'general' | 'network' | 'print';
export function SettingsPage() {
  const { tab } = useParams(); const go = useNavigate(); const { admin } = useRole();
  return (
    <Page title={t('Ayarlar|Settings|Einstellungen')}>
      {!admin && <div className="mb-4"><Notice>{t('Ayarları yalnız yönetici değiştirebilir.|Only an administrator can change the settings.|Nur ein Administrator kann die Einstellungen ändern.')}</Notice></div>}
      <Tabs value={tab ?? 'company'} onChange={(id) => void go(id === 'company' ? '/settings' : `/settings/${id}`)} items={[
        { id: 'company', label: t('Firma|Company|Firma'), content: <Form name="company" /> }, { id: 'general', label: t('Genel|General|Allgemein'), content: <Form name="general" /> },
        { id: 'ranges', label: t('Numaralar|Numbers|Nummern'), content: <Ranges /> }, { id: 'print', label: t('Yazıcı|Printer|Drucker'), content: <Form name="print" /> },
        ...(admin ? [{ id: 'network', label: t('Ağ|Network|Netzwerk'), content: <Form name="network" restart /> }, { id: 'users', label: t('Kullanıcılar|Users|Benutzer'), content: <Users /> }, { id: 'api', label: 'REST API', content: <Tokens /> },
          { id: 'backup', label: t('Yedek|Backup|Sicherung'), content: <Backup /> }, { id: 'audit', label: t('Denetim kaydı|Audit log|Änderungsprotokoll'), content: <Audit /> }] : []),
      ]} />
    </Page>
  );
}

/** On a server they come from its configuration. */
const ofServer = ['lan', 'port', 'httpsPort', 'hostNames', 'allowFrom'];

function Form({ name, restart }: { name: FormName; restart?: boolean }) {
  const hosted = useAppState().data?.hosted && name === 'network';
  const form = useForms()?.[name]; const query = useApi<FormValues>(`/api/settings/${name}`); const { admin } = useRole(); const [changed, setChanged] = useState<FormValues>(); const [saved, setSaved] = useState(false);
  const save = useAction((v: FormValues) => api.put<FormValues>(`/api/settings/${name}`, v), { done: 'Kaydedildi.|Saved.|Gespeichert.', then: () => { setSaved(true); void refresh('/api/settings', '/api/state', '/api/partners', '/api/labels').then(() => setChanged(undefined)); } });
  if (!form) return <Spinner />;
  return <Load query={query}>{(stored) => { const values = changed ?? stored; return (
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(values); }}>
      {restart && saved && !changed && <div className="mb-4"><Restart text={t('Kapı ve ağ değişiklikleri yeniden başlatınca geçerli olur.|Changes of ports and network apply after a restart.|Änderungen an Ports und Netzwerk gelten nach einem Neustart.')} {...(hosted ? {} : { port: Number(stored.port) })} /></div>}
      {hosted && <div className="mb-4"><Notice>{t('Adres ve kapılar sunucuda, docker/.env dosyasında ayarlanır. AS2 kapısını 4180, OFTP2 kapısını 6619 olarak bırakın, dışarıya hangi kapıdan açılacaklarını o dosya belirler.|The address and the ports are set on the server, in the file docker/.env. Leave the AS2 port at 4180 and the OFTP2 port at 6619, that file decides under which ports they are reachable.|Adresse und Ports werden auf dem Server in der Datei docker/.env eingestellt. Lassen Sie den AS2-Port auf 4180 und den OFTP2-Port auf 6619, die Datei bestimmt, unter welchen Ports sie erreichbar sind.')}</Notice></div>}
      {save.error?.fields && <div className="mb-4"><Notice tone="err">{t(save.error.text)}</Notice></div>}
      <SchemaForm form={form} values={values} errors={save.error?.fields} disabled={!admin} {...(hosted ? { hide: ofServer } : {})} onChange={setChanged} />
      {admin && changed && <SaveBar><Button onClick={() => { setChanged(undefined); save.reset(); }}>{t('Vazgeç|Discard|Verwerfen')}</Button><Button type="submit" look="primary" busy={save.isPending}>{t('Kaydet|Save|Speichern')}</Button></SaveBar>}
    </form>); }}</Load>;
}

/** Starts the program again and comes back to it. */
function Restart({ text, port }: { text: string; port?: number }) {
  const [waiting, setWaiting] = useState(false);
  const run = useAction(() => api.post('/api/restart'), {
    then: () => {
      setWaiting(true);
      const local = ['localhost', '127.0.0.1'].includes(location.hostname) && location.protocol === 'http:'; const to = local && port && String(port) !== location.port ? `http://${location.hostname}:${port}/` : undefined;
      if (to) { setTimeout(() => location.assign(to), 4000); return; }
      const look = (): void => { void fetch('/api/state').then((r) => { if (r.ok) location.reload(); else setTimeout(look, 700); }, () => setTimeout(look, 700)); }; setTimeout(look, 1800);
    },
  });
  return <Notice tone="warn" action={<Button small icon={RotateCw} busy={run.isPending || waiting} onClick={() => run.mutate()}>{t('Şimdi yeniden başlat|Restart now|Jetzt neu starten')}</Button>}>{waiting ? t('Program yeniden başlıyor…|The program is restarting…|Das Programm startet neu…') : text}</Notice>;
}

interface Range { name: string; prefix: string; next: number; first: number; last: number; width: number; reset: 'never' | 'yearly' }
const rangeNames: Record<string, [string, string]> = {
  shipment: ['Sevkiyat numarası|Shipment number|Sendungsnummer', 'VDA 4913 en çok 8 hane alır.|VDA 4913 takes 8 digits at most.|VDA 4913 erlaubt höchstens 8 Stellen.'], deliveryNote: ['İrsaliye numarası|Delivery note number|Lieferscheinnummer', 'Resmî belge değil, müşteriye giden sevk belgesinin numarasıdır.|The number of the despatch document for the customer.|Nummer des Lieferscheins für den Kunden.'],
  invoice: ['Fatura numarası|Invoice number|Rechnungsnummer', 'Aynı numara iki kez verilmez.|A number is never given twice.|Eine Nummer wird nie doppelt vergeben.'], serial: ['Etiket (paket) numarası|Label (package) number|Etiketten-(Packstück-)Nummer', 'Hiç tekrar etmez, geri de alınamaz. Müşteriler bir yıldan uzun süre tekrar kabul etmez.|Never repeats and cannot be set back. Customers refuse repetitions for a year and more.|Wiederholt sich nie und lässt sich nicht zurücksetzen. Kunden lehnen Wiederholungen über ein Jahr und länger ab.'],
};
function Ranges() {
  const query = useApi<Range[]>('/api/ranges'); const partners = useApi<{ id: number; data: { name: string } }[]>('/api/master/partners').data; const { admin } = useRole(); const [edit, setEdit] = useState<Range>();
  const title = (n: string): string => { const [base, partner] = n.split(':'); return t(rangeNames[base!]?.[0] ?? base!) + (partner ? ` · ${partners?.find((p) => String(p.id) === partner)?.data.name ?? partner}` : ''); };
  const show = (r: Range): string => r.prefix + String(r.next).padStart(r.width, '0');
  return (
    <Card flush title={t('Numara aralıkları|Number ranges|Nummernkreise')} hint={t('Var olan bir sistemden geçiyorsanız sıradaki numarayı buradan ayarlayın.|When you move from another system, set the next number here.|Beim Umstieg von einem anderen System stellen Sie hier die nächste Nummer ein.')}><Load query={query}>{(list) => (
      <table ref={cards} className="table cards rows-link"><thead><tr><th>{t('Numara|Number|Nummer')}</th><th>{t('Sıradaki|Next|Nächste')}</th><th>{t('Aralık|Range|Bereich')}</th><th>{t('Baştan başla|Start again|Neubeginn')}</th></tr></thead>
        <tbody>{list.filter((r) => !/^(transmission|interchange)/.test(r.name)).map((r) => <tr key={r.name} onClick={() => { if (admin) setEdit(r); }}><td><b className="font-semibold">{title(r.name)}</b><div className="text-[0.95rem] text-muted">{t(rangeNames[r.name.split(':')[0]!]?.[1] ?? '')}</div></td><td className="code font-semibold">{show(r)}</td><td className="num whitespace-nowrap">{r.first} – {r.last}</td><td>{r.reset === 'yearly' ? t('Her yıl|Every year|Jährlich') : t('Hiç|Never|Nie')}</td></tr>)}</tbody></table>)}</Load>
      {edit && <RangeDialog range={edit} title={title(edit.name)} onClose={() => { setEdit(undefined); void query.refetch(); }} />}</Card>
  );
}
function RangeDialog({ range, title, onClose }: { range: Range; title: string; onClose: () => void }) {
  const [r, setR] = useState(range); const field = (k: 'next' | 'first' | 'last' | 'width', label: string): React.ReactNode => <label><span className="mb-1 block font-medium">{t(label)}</span><TextInput className="num" inputMode="numeric" value={String(r[k])} aria-invalid={Boolean(save.error?.fields?.[k])} onChange={(e) => { const n = e.target.value.replace(/\D/g, ''); setR({ ...r, [k]: n === '' ? 0 : Number(n) }); }} />{save.error?.fields?.[k] && <span className="mt-1 block font-medium text-err">{t(save.error.fields[k])}</span>}</label>;
  const save = useAction(() => { const { prefix, next, first, last, width, reset } = r; return api.put(`/api/ranges/${range.name}`, { prefix, next, first, last, width, reset }); }, { done: 'Kaydedildi.|Saved.|Gespeichert.', then: onClose });
  return (
    <Dialog open onClose={onClose} title={title} footer={<><Button onClick={onClose}>{t('Vazgeç|Cancel|Abbrechen')}</Button><Button look="primary" busy={save.isPending} onClick={() => save.mutate()}>{t('Kaydet|Save|Speichern')}</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <label><span className="mb-1 block font-medium">{t('Ön ek|Prefix|Präfix')}</span><TextInput code value={r.prefix} maxLength={10} onChange={(e) => setR({ ...r, prefix: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '') })} /></label>{field('width', 'Hane sayısı|Digits|Stellen')}{field('next', 'Sıradaki numara|Next number|Nächste Nummer')}<span className="hidden sm:block" />{field('first', 'İlk|First|Erste')}{field('last', 'Son|Last|Letzte')}
        {range.name !== 'serial' && <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" className="check" checked={r.reset === 'yearly'} onChange={(e) => setR({ ...r, reset: e.target.checked ? 'yearly' : 'never' })} />{t('Her yıl ilk numaradan başla|Start with the first number every year|Jedes Jahr mit der ersten Nummer beginnen')}</label>}
      </div>
      <p className="mt-4 text-muted">{t('Örnek|Example|Beispiel')}: <span className="code font-semibold text-ink">{r.prefix + String(r.next).padStart(r.width, '0')}</span></p>
    </Dialog>
  );
}

interface UserRow { id: number; login: string; name: string; role: 'admin' | 'operator' | 'viewer'; lang: string; active: boolean | number; lastLoginAt?: string | null }
const roleText: Record<string, string> = { admin: 'Yönetici|Administrator|Administrator', operator: 'Kullanıcı|Operator|Bearbeiter', viewer: 'Yalnız görür|Read only|Nur lesen' };
function Users() {
  const query = useApi<UserRow[]>('/api/users'); const form = useForms()?.user; const [edit, setEdit] = useState<UserRow | 'new'>();
  return (
    <Card flush title={t('Kullanıcılar|Users|Benutzer')} hint={t('Yönetici ayarları ve bağlantıları değiştirir, kullanıcı günlük işi yapar, "yalnız görür" hiçbir şeyi değiştiremez.|An administrator changes settings and connections, an operator does the daily work, "read only" changes nothing.|Ein Administrator ändert Einstellungen und Verbindungen, ein Bearbeiter erledigt die tägliche Arbeit, „Nur lesen“ ändert nichts.')} actions={<Button look="primary" icon={Plus} onClick={() => setEdit('new')}>{t('Yeni kullanıcı|New user|Neuer Benutzer')}</Button>}>
      <Load query={query}>{(list) => <table ref={cards} className="table cards rows-link"><thead><tr><th>{t('Ad|Name|Name')}</th><th>{t('Kullanıcı adı|User name|Benutzername')}</th><th>{t('Yetki|Right|Berechtigung')}</th><th /></tr></thead><tbody>{list.map((u) => <tr key={u.id} onClick={() => setEdit(u)}><td className="font-semibold">{u.name}</td><td className="code">{u.login}</td><td>{t(roleText[u.role] ?? u.role)}</td><td className="text-right">{!u.active && <Badge>{t('Kapalı|Off|Aus')}</Badge>}</td></tr>)}</tbody></table>}</Load>
      {edit && form && <UserDialog key={edit === 'new' ? 'new' : edit.id} user={edit === 'new' ? undefined : edit} onClose={() => setEdit(undefined)} />}
    </Card>
  );
}
function UserDialog({ user, onClose }: { user: UserRow | undefined; onClose: () => void }) {
  const form = useForms()!.user!; const [values, setValues] = useState<FormValues>(user ? { name: user.name, login: user.login, role: user.role, lang: user.lang, active: Boolean(user.active) } : { role: 'operator', lang: 'tr', active: true }); const [own, setOwn] = useState<Errors>();
  const save = useAction(() => (user ? api.put(`/api/users/${user.id}`, values) : api.post('/api/users', values)), { done: 'Kaydedildi.|Saved.|Gespeichert.', then: () => { void refresh('/api/users'); onClose(); } });
  const send = (): void => { if (!user && !values.password) { setOwn({ password: { tr: 'Bu alan gerekli.', en: 'This field is required.', de: 'Dieses Feld ist erforderlich.' } }); return; } setOwn(undefined); save.mutate(); };
  return <Dialog open onClose={onClose} title={user ? user.name : t('Yeni kullanıcı|New user|Neuer Benutzer')} footer={<><Button onClick={onClose}>{t('Vazgeç|Cancel|Abbrechen')}</Button><Button look="primary" busy={save.isPending} onClick={send}>{t('Kaydet|Save|Speichern')}</Button></>}>
    <form onSubmit={(e) => { e.preventDefault(); send(); }}><SchemaForm plain form={form} values={values} errors={own ?? save.error?.fields} onChange={setValues} /><button type="submit" hidden /></form>{user && <p className="mt-3 text-muted">{t('Parola boş kalırsa değişmez.|A blank password stays as it is.|Ein leeres Passwort bleibt unverändert.')}</p>}</Dialog>;
}

function Tokens() {
  const query = useApi<{ id: number; name: string; role: string; created_at: string; last_used_at: string | null }[]>('/api/tokens'); const [name, setName] = useState(''); const [role, setRole] = useState('operator'); const [made, setMade] = useState<string>();
  const add = useAction(() => api.post<{ token: string }>('/api/tokens', { name, role }), { then: (r) => { setMade(r.token); setName(''); void refresh('/api/tokens'); } });
  const remove = useAction((id: number) => api.delete(`/api/tokens/${id}`), { done: 'Anahtar silindi.|The key was deleted.|Der Schlüssel wurde gelöscht.', then: () => void refresh('/api/tokens') });
  return (
    <div className="flex flex-col gap-5">
      <Card title={t('Erişim anahtarları|Access keys|Zugriffsschlüssel')} hint={t('ERP gibi başka programlar bu anahtarla mesaj alır ve gönderir.|Other programs such as an ERP receive and send messages with such a key.|Andere Programme wie ein ERP empfangen und senden Nachrichten mit einem solchen Schlüssel.')}>
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); if (name) add.mutate(); }}>
          <label className="min-w-56 flex-1"><span className="mb-1 block font-medium">{t('Hangi program için?|For which program?|Für welches Programm?')}</span><TextInput value={name} maxLength={60} placeholder="ERP" onChange={(e) => setName(e.target.value)} /></label>
          <label><span className="mb-1 block font-medium">{t('Yetki|Right|Berechtigung')}</span><select className="input" value={role} onChange={(e) => setRole(e.target.value)}><option value="operator">{t('Okur ve yazar|Reads and writes|Lesen und schreiben')}</option><option value="viewer">{t('Yalnız okur|Reads only|Nur lesen')}</option></select></label>
          <Button type="submit" look="primary" icon={KeyRound} busy={add.isPending} disabled={!name}>{t('Anahtar oluştur|Create a key|Schlüssel erstellen')}</Button></form>
        {made && <div className="mt-4"><Notice tone="ok" title={t('Anahtarı şimdi kopyalayın, bir daha gösterilmez.|Copy the key now, it is not shown again.|Kopieren Sie den Schlüssel jetzt, er wird nicht noch einmal angezeigt.')} action={<Button small onClick={() => { copy(made); toast(t('Kopyalandı.|Copied.|Kopiert.')); }}>{t('Kopyala|Copy|Kopieren')}</Button>}><code className="code break-all">{made}</code></Notice></div>}
        <Load query={query}>{(list) => list.length === 0 ? null : <table className="table mt-4"><thead><tr><th>{t('Program|Program|Programm')}</th><th>{t('Yetki|Right|Berechtigung')}</th><th>{t('Oluşturma|Created|Erstellt')}</th><th>{t('Son kullanım|Last used|Zuletzt benutzt')}</th><th /></tr></thead><tbody>{list.map((k) => <tr key={k.id}><td className="font-semibold">{k.name}</td><td>{k.role === 'viewer' ? t('Yalnız okur|Reads only|Nur lesen') : t('Okur ve yazar|Reads and writes|Lesen und schreiben')}</td><td className="num">{dateTime(k.created_at)}</td><td className="num">{dateTime(k.last_used_at)}</td>
          <td className="text-right"><Confirm trigger={<Button small look="danger" icon={Trash2} aria-label={t('Sil|Delete|Löschen')} />} title={t('Anahtar silinsin mi?|Delete this key?|Schlüssel löschen?')} text={t('Bu anahtarı kullanan program hemen erişimini kaybeder.|The program using it loses its access at once.|Das Programm, das ihn benutzt, verliert sofort den Zugriff.')} action={t('Sil|Delete|Löschen')} onConfirm={() => remove.mutate(k.id)} /></td></tr>)}</tbody></table>}</Load>
      </Card>
      <Card title={t('Örnekler|Examples|Beispiele')}><div className="flex flex-col gap-3">
        {([['Dosya yükle|Upload a file|Datei hochladen', `curl -H "Authorization: Bearer KEY" -F "file=@call-off.edi" ${location.origin}/api/messages`], ['Açık talepler|Open demand|Offener Bedarf', `curl -H "Authorization: Bearer KEY" ${location.origin}/api/call-offs`], ['Mesaj içeriği|Content of a message|Inhalt einer Nachricht', `curl -H "Authorization: Bearer KEY" ${location.origin}/api/messages/1`]] as const).map(([k, v]) => <div key={k}><p className="mb-1 font-medium">{t(k)}</p><code className="code block overflow-x-auto rounded-md bg-sunken px-3 py-2 whitespace-pre">{v}</code></div>)}
        <p className="text-muted">{t('Olayları beklemeden almak için Bağlantılar bölümünde bir Webhook kurun.|To hear about events without asking, set up a webhook under Connections.|Um Ereignisse ohne Abfrage zu erhalten, richten Sie unter Verbindungen einen Webhook ein.')}</p></div></Card>
    </div>
  );
}

function Backup() {
  const [password, setPassword] = useState(''); const [again, setAgain] = useState(''); const [file, setFile] = useState<File>(); const [secret, setSecret] = useState(''); const input = useRef<HTMLInputElement>(null); const [ready, setReady] = useState<{ createdAt: string; restart: boolean }>();
  const make = useAction(async () => {
    const r = await request('/api/backup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) }); const blob = await r.blob();
    const name = decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? 'webedi.webedi');
    save(name, blob); return blob.size;
  }, { done: (n) => t('Yedek indirildi ({s}).|The backup is downloaded ({s}).|Die Sicherung ist heruntergeladen ({s}).', { s: size(n) }), then: () => { setPassword(''); setAgain(''); } });
  const restore = useAction(async () => { const f = new FormData(); f.append('password', secret); f.append('file', file!, file!.name); const r = await request('/api/restore', { method: 'POST', body: f }); return (await r.json()) as { createdAt: string; restart: boolean }; }, { quiet: true, then: setReady });
  const secretInput = (value: string, set: (v: string) => void, label: string): React.ReactNode => <label><span className="mb-1 block font-medium">{t(label)}</span><input type="password" className="input" autoComplete="new-password" value={value} onChange={(e) => set(e.target.value)} /></label>;
  return (
    <div className="flex flex-col gap-5">
      <Card title={t('Yedek al|Make a backup|Sicherung erstellen')} hint={t('Bütün veriler, dosyalar, ayarlar ve sertifikalar tek dosyada.|All data, files, settings and certificates in one file.|Alle Daten, Dateien, Einstellungen und Zertifikate in einer Datei.')}>
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); make.mutate(); }}>
          <p>{t('Bağlantı parolaları ve özel anahtarlar bu parolayla şifrelenir. Parola olmadan yedek geri yüklenemez, bir yere not edin. Mesajlar ve ana veri şifrelenmez, dosyayı güvenli bir yerde saklayın.|Connection passwords and private keys are encrypted with this password. Without it the backup cannot be restored, so write it down. Messages and master data are not encrypted, keep the file in a safe place.|Verbindungspasswörter und private Schlüssel werden mit diesem Passwort verschlüsselt. Ohne es lässt sich die Sicherung nicht einspielen, notieren Sie es. Nachrichten und Stammdaten sind nicht verschlüsselt, bewahren Sie die Datei sicher auf.')}</p>
          <div className="grid gap-4 sm:grid-cols-2">{secretInput(password, setPassword, 'Yedek parolası (en az 10 karakter)|Password of the backup (10 characters or more)|Passwort der Sicherung (mindestens 10 Zeichen)')}{secretInput(again, setAgain, 'Parola, bir kez daha|Password once more|Passwort wiederholen')}</div>
          <div><Button type="submit" look="primary" icon={Download} busy={make.isPending} disabled={password.length < 10 || password !== again}>{t('Yedeği indir|Download the backup|Sicherung herunterladen')}</Button></div></form>
        <p className="mt-4 text-muted">{t('Ayrıca her gün veritabanının bir kopyası data/backups klasörüne yazılır, son yedi gün saklanır.|In addition a copy of the database is written to data/backups every day, the last seven are kept.|Zusätzlich wird täglich eine Kopie der Datenbank nach data/backups geschrieben, die letzten sieben bleiben erhalten.')}</p>
      </Card>
      <Card title={t('Yedekten geri yükle|Restore a backup|Sicherung einspielen')}>
        {ready ? ready.restart ? <Restart text={t('Yedek denetlendi ve hazır ({d}). Yeniden başlatınca geçerli olur, sonra yedekteki hesabınızla giriş yapın.|The backup is checked and ready ({d}). It applies after a restart, then sign in with your account from the backup.|Die Sicherung ist geprüft und bereit ({d}). Sie gilt nach dem Neustart, danach melden Sie sich mit Ihrem Konto aus der Sicherung an.', { d: dateTime(ready.createdAt) })} /> : <Notice tone="warn">{t('Yedek hazır. Programı kapatıp yeniden açın.|The backup is ready. Close the program and start it again.|Die Sicherung ist bereit. Beenden Sie das Programm und starten Sie es neu.')}</Notice> : (
          <div className="flex flex-col gap-4">
            <Notice tone="warn" title={t('Şimdiki verilerin yerine geçer|It replaces the current data|Sie ersetzt die jetzigen Daten')}>{t('Şimdiki veriler silinmez, data klasöründe "before-restore" adıyla bir kenara alınır. Yedekten sonra basılan etiket ve belge numaraları yeniden verilebilir: geri yükledikten sonra Numaralar bölümünden sıradaki numaraları ilerletin.|The current data is not deleted but moved aside in the data folder as "before-restore". Numbers of labels and documents printed after the backup could be given again: raise the next numbers under Numbers after restoring.|Die jetzigen Daten werden nicht gelöscht, sondern im Ordner data als „before-restore“ beiseitegelegt. Nummern von Etiketten und Belegen nach der Sicherung könnten erneut vergeben werden: Erhöhen Sie danach die nächsten Nummern unter Nummern.')}</Notice>
            <div className="grid gap-4 sm:grid-cols-2"><div><span className="mb-1 block font-medium">{t('Yedek dosyası|Backup file|Sicherungsdatei')}</span><input ref={input} type="file" accept=".webedi" className="hidden" onChange={(e) => setFile(e.target.files?.[0])} /><Button icon={Upload} onClick={() => input.current?.click()}>{file ? `${file.name} (${size(file.size)})` : t('Dosya seç|Choose a file|Datei auswählen')}</Button></div>{secretInput(secret, setSecret, 'Yedek parolası|Password of the backup|Passwort der Sicherung')}</div>
            {restore.error && <Notice tone="err">{restore.error instanceof ApiError ? t(restore.error.text) : ''}</Notice>}
            <div><Confirm look="primary" trigger={<Button icon={DatabaseBackup} busy={restore.isPending} disabled={!file || !secret}>{t('Yedeği denetle ve hazırla|Check and prepare the backup|Sicherung prüfen und vorbereiten')}</Button>} title={t('Yedek geri yüklensin mi?|Restore this backup?|Diese Sicherung einspielen?')} text={t('Program yeniden başlayana kadar hiçbir şey değişmez.|Nothing changes until the program is restarted.|Bis zum Neustart ändert sich nichts.')} action={t('Devam|Continue|Weiter')} onConfirm={() => restore.mutate()} /></div>
          </div>)}
      </Card>
    </div>
  );
}

interface AuditRow { id: number; at: string; user_name: string; action: string; object: string | null; object_id: string | null; detail: string | null }
const actionNames: Record<string, string> = {
  create: 'Oluşturdu|Created|Angelegt', change: 'Değiştirdi|Changed|Geändert', delete: 'Sildi|Deleted|Gelöscht', login: 'Giriş yaptı|Signed in|Angemeldet', 'login-failed': 'Giriş başarısız|Sign-in failed|Anmeldung fehlgeschlagen', logout: 'Çıkış yaptı|Signed out|Abgemeldet', receive: 'Aldı|Received|Empfangen', send: 'Gönderdi|Sent|Gesendet', duplicate: 'Tekrar geldi|Came again|Erneut eingegangen',
  reprocess: 'Yeniden okudu|Read again|Neu eingelesen', test: 'Test etti|Tested|Getestet', retry: 'Yeniden denedi|Tried again|Erneut versucht', import: 'Tablodan aktardı|Imported|Importiert', backup: 'Yedek aldı|Made a backup|Sicherung erstellt', restore: 'Geri yükledi|Restored|Eingespielt', restart: 'Yeniden başlattı|Restarted|Neu gestartet', update: 'Güncelledi|Updated|Aktualisiert', print: 'Yazdırdı|Printed|Gedruckt', 'clean-up': 'Eskileri sildi|Removed old ones|Alte entfernt',
  save: 'Kaydetti|Saved|Gespeichert', cancel: 'İptal etti|Cancelled|Storniert', hold: 'Beklemeye aldı|Put on hold|Zurückgestellt', retire: 'Kapattı|Closed|Geschlossen', 'correct-counter': 'Sayacı düzeltti|Corrected the counter|Zähler korrigiert', 'reset-counter': 'Sayacı sıfırladı|Reset the counter|Zähler zurückgesetzt',
};
const objectNames: Record<string, string> = {
  partners: 'Ortak|Partner|Partner', plants: 'Tesis|Plant|Werk', parts: 'Parça|Part|Teil', packagings: 'Ambalaj|Packaging|Packmittel', connections: 'Bağlantı|Connection|Verbindung', message: 'Mesaj|Message|Nachricht', shipment: 'Sevkiyat|Shipment|Sendung', invoice: 'Fatura|Invoice|Rechnung', user: 'Kullanıcı|User|Benutzer', users: 'Kullanıcı|User|Benutzer', certificate: 'Sertifika|Certificate|Zertifikat', 'call-off': 'Çağrı|Call-off|Abruf', settings: 'Ayarlar|Settings|Einstellungen', range: 'Numara aralığı|Number range|Nummernkreis', 'api-token': 'Erişim anahtarı|Access key|Zugriffsschlüssel', job: 'Aktarım|Transfer|Übertragung', labels: 'Etiket|Labels|Etiketten', label: 'Etiket|Labels|Etiketten',
};
function Audit() {
  const [q, setQ] = useState(''); const query = useApi<AuditRow[]>(`/api/audit?q=${encodeURIComponent(q)}`); const [older, setOlder] = useState<AuditRow[]>([]); useEffect(() => setOlder([]), [q]);
  const more = useAction((before: number) => api.get<AuditRow[]>(`/api/audit?q=${encodeURIComponent(q)}&before=${before}`), { then: (r) => setOlder((o) => [...o, ...r]) });
  return (
    <><div className="mb-3"><SearchBox value={q} onChange={setQ} placeholder={t('Kullanıcı, kayıt, ayrıntı ara|Search user, record, detail|Benutzer, Datensatz, Einzelheit suchen')} /></div>
      <Card flush><Load query={query}>{(first) => { const list = [...first, ...older]; return list.length === 0 ? <Empty icon={ShieldAlert} title={t('Kayıt yok|No entries|Keine Einträge')} /> : <><table ref={cards} className="table cards"><thead><tr><th>{t('Zaman|Time|Zeit')}</th><th>{t('Kim|Who|Wer')}</th><th>{t('Ne|What|Was')}</th><th>{t('Ayrıntı|Detail|Einzelheit')}</th></tr></thead>
        <tbody>{list.map((a) => <tr key={a.id}><td className="num whitespace-nowrap text-muted">{dateTime(a.at)}</td><td className="code">{a.user_name}</td><td className="whitespace-nowrap">{t(actionNames[a.action] ?? a.action)}{a.object && <div className="text-muted">{t(objectNames[a.object] ?? a.object)} {a.object_id && <span className="num">{Number.isInteger(Number(a.object_id)) ? num(Number(a.object_id)) : a.object_id}</span>}</div>}</td><td className="break-words text-muted">{a.detail}</td></tr>)}</tbody></table>
        {list.length % 100 === 0 && <div className="border-t border-line p-3 text-center"><Button small busy={more.isPending} onClick={() => more.mutate(list.at(-1)!.id)}>{t('Daha eskiler|Older|Ältere')}</Button></div>}</>; }}</Load></Card></>
  );
}

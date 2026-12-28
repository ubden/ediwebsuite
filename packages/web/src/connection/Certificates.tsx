import clsx from 'clsx';
import { FileInput, KeyRound, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api, refresh, useAction, useApi, useRole } from '../api.ts';
import { date, t } from '../i18n.ts';
import type { CertificateInfo, Company, Partner, Stored } from '../types.ts';
import { Badge, Button, Card, cards, Cells, Confirm, copy, Dialog, DownloadButton, Empty, Load, Notice, TextInput } from '../ui/kit.tsx';
import type { Tone } from '../ui/kit.tsx';
import { toast } from '../ui/toast.tsx';

const kindName: Record<CertificateInfo['kind'], string> = { own: 'Bizim|Ours|Eigenes', partner: 'Ortağın|Of a partner|Eines Partners', ca: 'Kurum (CA)|Authority (CA)|Zertifizierungsstelle (CA)' };
const base64 = async (f: File): Promise<string> => { const b = new Uint8Array(await f.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
const worst = (c: CertificateInfo): Tone => (c.checks.some((x) => x.severity === 'error') ? 'err' : c.checks.some((x) => x.severity === 'warning') ? 'warn' : 'ok');

export function Certificates() {
  const query = useApi<CertificateInfo[]>('/api/certificates'); const { admin } = useRole(); const [open, setOpen] = useState<number>(); const [make, setMake] = useState<'new' | 'import'>();
  const actions = admin && <><Button icon={FileInput} onClick={() => setMake('import')}>{t('Dosyadan ekle|Add from a file|Aus Datei hinzufügen')}</Button><Button look="primary" icon={Plus} onClick={() => setMake('new')}>{t('Sertifika oluştur|Create a certificate|Zertifikat erstellen')}</Button></>;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><p className="max-w-2xl text-muted">{t('AS2 ve OFTP2 dosyaları sertifikalarla imzalanır ve şifrelenir. Bizim sertifikamızı ortağa verirsiniz, onunkini buraya eklersiniz.|AS2 and OFTP2 files are signed and encrypted with certificates. You give ours to the partner and add the one of the partner here.|AS2- und OFTP2-Dateien werden mit Zertifikaten signiert und verschlüsselt. Unseres geben Sie dem Partner, seines ergänzen Sie hier.')}</p><span className="flex gap-2">{actions}</span></div>
      <Card flush><Load query={query}>{(list) => list.length === 0 ? <Empty icon={ShieldCheck} title={t('Henüz sertifika yok|No certificates yet|Noch keine Zertifikate')} /> : (
        <table ref={cards} className="table cards rows-link"><thead><tr><th>{t('Ad|Name|Name')}</th><th>{t('Kimin|Whose|Wessen')}</th><th>{t('Sahibi|Subject|Inhaber')}</th><th>{t('Bitiş|Valid until|Gültig bis')}</th><th>{t('Kullanan|Used by|Verwendet von')}</th></tr></thead>
          <tbody>{list.map((c) => { const tone = worst(c); return (
            <tr key={c.id} onClick={() => setOpen(c.id)}><td><button type="button" className="font-semibold">{c.name}</button></td><td>{t(kindName[c.kind])}</td><td className="max-w-80 truncate">{c.subject}</td>
              <td className="whitespace-nowrap"><span className={clsx('num', tone === 'err' && 'text-err', tone === 'warn' && 'text-warn')}>{date(c.validTo)}</span>{tone !== 'ok' && <div className="max-w-80 text-[0.93rem] whitespace-normal text-muted">{t(c.checks.find((x) => x.severity !== 'info')!.text)}</div>}</td><td>{c.usedBy.join(', ') || <span className="text-muted">–</span>}</td></tr>); })}</tbody></table>)}</Load></Card>
      {open && query.data?.find((c) => c.id === open) && <Detail c={query.data.find((c) => c.id === open)!} onClose={() => setOpen(undefined)} />}
      {make === 'new' && <Generate onClose={() => setMake(undefined)} />}{make === 'import' && <ImportCertificate onClose={() => setMake(undefined)} />}
    </>
  );
}

function Detail({ c, onClose }: { c: CertificateInfo; onClose: () => void }) {
  const { admin } = useRole(); const print = c.sha256.toUpperCase().replace(/(..)(?=.)/g, '$1:');
  const remove = useAction(() => api.delete(`/api/certificates/${c.id}`), { done: 'Sertifika silindi.|The certificate was deleted.|Das Zertifikat wurde gelöscht.', then: () => { void refresh('/api/certificates'); onClose(); } });
  return (
    <Dialog open wide onClose={onClose} title={c.name} footer={<>
      {admin && <span className="mr-auto"><Confirm trigger={<Button look="danger" icon={Trash2} disabled={c.usedBy.length > 0}>{t('Sil|Delete|Löschen')}</Button>} title={t('Sertifika silinsin mi?|Delete this certificate?|Zertifikat löschen?')} action={t('Sil|Delete|Löschen')} onConfirm={() => remove.mutate()}
        text={c.kind === 'own' ? t('Özel anahtar da silinir ve geri getirilemez.|The private key is deleted too and cannot be brought back.|Der private Schlüssel wird mitgelöscht und lässt sich nicht wiederherstellen.') : undefined} /></span>}
      {c.kind === 'own' && <DownloadButton href={`/api/certificates/${c.id}/file?form=csr`}>{t('İmza isteği (CSR)|Signing request (CSR)|Zertifikatsantrag (CSR)')}</DownloadButton>}<DownloadButton href={`/api/certificates/${c.id}/file?form=der`}>.cer</DownloadButton><DownloadButton look="primary" href={`/api/certificates/${c.id}/file?form=pem`}>.pem</DownloadButton></>}>
      <div className="flex flex-col gap-4">
        {c.checks.length > 0 && <ul className="flex flex-col gap-2">{c.checks.map((x) => <li key={x.code}><Notice tone={x.severity === 'error' ? 'err' : x.severity === 'warning' ? 'warn' : 'brand'}>{t(x.text)}</Notice></li>)}</ul>}
        <Cells min={220} items={[['Sahibi|Subject|Inhaber', c.subject, 'wide'], ['Veren|Issuer|Aussteller', c.issuer === c.subject ? t('Kendisi (kendinden imzalı)|Itself (self-signed)|Selbst (selbstsigniert)') : c.issuer, 'wide'], ['Geçerlilik|Validity|Gültigkeit', <span key="v" className="num">{date(c.validFrom)} – {date(c.validTo)}</span>], ['Anahtar|Key|Schlüssel', c.keyType], ['Seri numarası|Serial number|Seriennummer', <span key="s" className="break-all">{c.serial}</span>, 'code'], ['Kullanan|Used by|Verwendet von', c.usedBy.join(', ')]]} />
        <div><p className="mb-1 font-medium">{t('Parmak izi (SHA-256)|Fingerprint (SHA-256)|Fingerabdruck (SHA-256)')}</p><div className="flex items-start gap-2"><code className="code flex-1 rounded-md bg-sunken px-3 py-2 break-all">{print}</code><Button onClick={() => { copy(print); toast(t('Kopyalandı.|Copied.|Kopiert.')); }}>{t('Kopyala|Copy|Kopieren')}</Button></div>
          <p className="mt-1.5 text-muted">{t('Sertifikayı posta ile değiştirdiyseniz bu değeri telefonda karşılaştırın.|If certificates were exchanged by mail, compare this value on the phone.|Wurden Zertifikate per E-Mail getauscht, vergleichen Sie diesen Wert am Telefon.')}</p></div>
      </div>
    </Dialog>
  );
}

export function Generate({ onClose }: { onClose: () => void }) {
  const company = useApi<Company>('/api/settings/company').data; const [name, setName] = useState(''); const [cn, setCn] = useState<string>(); const [dns, setDns] = useState(''); const [years, setYears] = useState(3); const [bits, setBits] = useState(3072);
  const common = cn ?? company?.name ?? '';
  const save = useAction(() => api.post('/api/certificates/generate', { name: name || common, commonName: common.slice(0, 64), years, dnsNames: dns.split(/[\s,;]+/).filter(Boolean), keyBits: bits }), { done: 'Sertifika hazır.|The certificate is ready.|Das Zertifikat ist fertig.', then: () => { void refresh('/api/certificates'); onClose(); } });
  return (
    <Dialog open onClose={onClose} title={t('Sertifika oluştur|Create a certificate|Zertifikat erstellen')} hint={t('Özel anahtar bu bilgisayardan çıkmaz.|The private key never leaves this computer.|Der private Schlüssel verlässt diesen Computer nie.')} footer={<><Button onClick={onClose}>{t('Vazgeç|Cancel|Abbrechen')}</Button><Button look="primary" busy={save.isPending} disabled={!common} onClick={() => save.mutate()}>{t('Oluştur|Create|Erstellen')}</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="sm:col-span-2"><span className="mb-1 block font-medium">{t('Sahibinin adı (CN)|Name of the owner (CN)|Name des Inhabers (CN)')}</span><TextInput value={common} maxLength={64} onChange={(e) => setCn(e.target.value)} /><span className="mt-1 block text-[0.92rem] text-muted">{t('Bazı ortaklar burada sunucunuzun tam adını ister.|Some partners want the full name of your server here.|Manche Partner verlangen hier den vollständigen Servernamen.')}</span></label>
        <label className="sm:col-span-2"><span className="mb-1 block font-medium">{t('Sunucu adları|Server names|Servernamen')}</span><TextInput code value={dns} placeholder="edi.example.com" onChange={(e) => setDns(e.target.value)} /></label>
        <label className="sm:col-span-2"><span className="mb-1 block font-medium">{t('Listede görünecek ad|Name in the list|Name in der Liste')}</span><TextInput value={name} maxLength={60} placeholder={common} onChange={(e) => setName(e.target.value)} /></label>
        <label><span className="mb-1 block font-medium">{t('Geçerlilik|Validity|Gültigkeit')}</span><select className="input" value={years} onChange={(e) => setYears(Number(e.target.value))}>{[1, 2, 3, 5].map((y) => <option key={y} value={y}>{t('{n} yıl|{n} {n?year:years}|{n} {n?Jahr:Jahre}', { n: y })}</option>)}</select></label>
        <label><span className="mb-1 block font-medium">{t('Anahtar uzunluğu|Key length|Schlüssellänge')}</span><select className="input" value={bits} onChange={(e) => setBits(Number(e.target.value))}>{[2048, 3072, 4096].map((b) => <option key={b} value={b}>RSA {b}</option>)}</select></label>
        <div className="sm:col-span-2"><Notice>{t('Oluşan sertifika kendinden imzalıdır. Ortağınız Odette ya da başka bir kurumun sertifikasını istiyorsa, oluşturduktan sonra imza isteğini (CSR) indirip o kuruma verin.|The certificate is self-signed. If your partner wants one from Odette or another authority, download the signing request (CSR) afterwards and send it there.|Das Zertifikat ist selbstsigniert. Verlangt Ihr Partner eines von Odette oder einer anderen Stelle, laden Sie danach den Zertifikatsantrag (CSR) herunter und reichen ihn dort ein.')}</Notice></div>
      </div>
    </Dialog>
  );
}

export function ImportCertificate({ onClose }: { onClose: () => void }) {
  const partners = useApi<Stored<Partner>[]>('/api/master/partners').data; const [kind, setKind] = useState<CertificateInfo['kind']>('partner'); const [file, setFile] = useState<File>(); const [key, setKey] = useState<File>(); const [name, setName] = useState(''); const [password, setPassword] = useState(''); const [partnerId, setPartner] = useState<number>();
  const save = useAction(async () => api.post('/api/certificates/import', { name: (name || file!.name.replace(/\.\w+$/, '')).slice(0, 60), kind, file: await base64(file!), ...(partnerId ? { partnerId } : {}), ...(kind === 'own' && key ? { key: await base64(key) } : {}), ...(kind === 'own' && password ? { password } : {}) }), { quiet: true, done: 'Sertifika eklendi.|The certificate was added.|Das Zertifikat wurde hinzugefügt.', then: () => { void refresh('/api/certificates'); onClose(); } });
  const pick = (label: string, set: (f: File | undefined) => void, accept: string): React.ReactNode => <label className="block"><span className="mb-1 block font-medium">{t(label)}</span><input type="file" accept={accept} className="input py-1.5!" onChange={(e) => set(e.target.files?.[0])} /></label>;
  return (
    <Dialog open onClose={onClose} title={t('Sertifika ekle|Add a certificate|Zertifikat hinzufügen')} footer={<><Button onClick={onClose}>{t('Vazgeç|Cancel|Abbrechen')}</Button><Button look="primary" icon={KeyRound} busy={save.isPending} disabled={!file} onClick={() => save.mutate()}>{t('Ekle|Add|Hinzufügen')}</Button></>}>
      <div className="flex flex-col gap-4">
        <div role="radiogroup" className="flex flex-wrap gap-4">{(['partner', 'own', 'ca'] as const).map((k) => <label key={k} className="flex items-center gap-2"><input type="radio" className="check" checked={kind === k} onChange={() => setKind(k)} />{t(kindName[k])}</label>)}</div>
        {pick(kind === 'own' ? 'Sertifika dosyası (.p12, .pfx ya da .pem)|Certificate file (.p12, .pfx or .pem)|Zertifikatsdatei (.p12, .pfx oder .pem)' : 'Sertifika dosyası (.cer, .crt, .pem, .p7b)|Certificate file (.cer, .crt, .pem, .p7b)|Zertifikatsdatei (.cer, .crt, .pem, .p7b)', setFile, '.p12,.pfx,.pem,.cer,.crt,.der,.p7b,.p7c')}
        {kind === 'own' && <>{pick('Özel anahtar, ayrı dosyadaysa|Private key, when it is a separate file|Privater Schlüssel, falls in eigener Datei', setKey, '.key,.pem,.p8,.der')}<label><span className="mb-1 block font-medium">{t('Dosyanın parolası|Password of the file|Passwort der Datei')}</span><input type="password" className="input" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label></>}
        {kind === 'partner' && <label><span className="mb-1 block font-medium">{t('Ortak|Partner|Partner')}</span><select className="input" value={partnerId ?? ''} onChange={(e) => setPartner(Number(e.target.value) || undefined)}><option value="">–</option>{partners?.map((p) => <option key={p.id} value={p.id}>{p.data.name}</option>)}</select></label>}
        <label><span className="mb-1 block font-medium">{t('Listede görünecek ad|Name in the list|Name in der Liste')}</span><TextInput value={name} maxLength={60} placeholder={file?.name.replace(/\.\w+$/, '') ?? ''} onChange={(e) => setName(e.target.value)} /></label>
        {save.error && <Notice tone="err">{t(save.error.text)}</Notice>}
      </div>
    </Dialog>
  );
}

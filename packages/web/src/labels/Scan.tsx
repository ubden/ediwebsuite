import { parseScan } from '@webedi/label';
import type { ScanField, ScanResult } from '@webedi/label';
import clsx from 'clsx';
import { Camera, CameraOff, ImageUp, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Link } from 'react-router';
import type { L10n } from '@webedi/core';
import { useApi } from '../api.ts';
import { date, dateTime, num, t } from '../i18n.ts';
import { isHandheld } from '../pwa.ts';
import { Badge, Button, Card, Empty, Notice } from '../ui/kit.tsx';
import { packNames, unitName } from '../ui/status.tsx';
import { LabelIssues } from './LabelPreview.tsx';

interface Scanned { id: number; format: string; from: string; result: ScanResult }
const kinds: Record<ScanResult['kind'], string> = { iso15434: '2D kod (ISO 15434)|2D code (ISO 15434)|2D-Code (ISO 15434)', plate: 'Etiket plakası|Licence plate|Licence Plate', sscc: 'SSCC', identifier: 'Tek alan|Single field|Einzelfeld', unknown: 'Tanınmadı|Not recognised|Nicht erkannt' };
const visible = (s: string): string => s.replace(/[\x00-\x1f]/g, (c) => String.fromCharCode(0x2400 + c.charCodeAt(0)));
const shown = (f: ScanField): string => (f.date ? (f.date.length > 10 ? dateTime(f.date) : date(f.date)) : f.number !== undefined ? `${num(f.number)}${f.unit ? ` ${unitName(f.unit)}` : ''}` : f.value);

function Origin({ serial, companyId }: { serial: string; companyId: string | undefined }) {
  const r = useApi<{ ownIds: string[]; found: { printed: number; created_at: string; shipment_id: number | null; shipment_no: string | null; partner_name: string | null } | null }>(`/api/labels/serials/${encodeURIComponent(serial)}`).data;
  if (!r || (companyId && !r.ownIds.includes(companyId))) return null;
  if (!r.found) return <Notice tone="warn">{t('Bu etiket numarası bu programda verilmemiş.|This label number was not issued by this program.|Diese Etikettnummer wurde nicht von diesem Programm vergeben.')}</Notice>;
  return <Notice tone="ok">{t('Bizim etiketimiz|Our label|Unser Etikett')}{r.found.shipment_id && <> · {t('sevkiyat|shipment|Sendung')} <Link className="code underline underline-offset-2" to={`/shipments/${r.found.shipment_id}`}>{r.found.shipment_no}</Link> · {r.found.partner_name}</>} · {r.found.printed > 0 ? t('{n} kez basıldı|printed {n} {n?time:times}|{n}-mal gedruckt', { n: r.found.printed }) : t('hiç basılmadı|never printed|nie gedruckt')}</Notice>;
}
function Result({ s }: { s: Scanned }) {
  const r = s.result; const plate = r.fields.find((f) => f.plate)?.plate;
  return (
    <Card title={<span className="flex flex-wrap items-center gap-2">{t(kinds[r.kind])}<Badge>{s.format}</Badge></span>} actions={<span className="text-muted">{s.from}</span>}>
      {r.fields.length > 0 && <table className="table"><tbody>{r.fields.map((f, i) => (
        <tr key={i}><td className="code w-14 text-muted">{f.di}</td><td className="w-2/5">{f.name ? t(f.name as L10n) : <span className="text-muted">{t('Bilinmeyen alan|Unknown field|Unbekanntes Feld')}</span>}</td><td><span className="code font-semibold break-all whitespace-pre-wrap">{shown(f)}</span>{shown(f) !== f.value && <span className="code ml-2 text-muted">{f.value}</span>}
          {f.plate && <span className="block text-muted">{[f.plate.kind && t(packNames[f.plate.kind]), f.plate.iac, f.plate.companyId, f.plate.serial].filter(Boolean).join(' · ')}</span>}</td></tr>))}</tbody></table>}
      <div className="mt-3 flex flex-col gap-2">{plate?.serial && <Origin serial={plate.serial} companyId={plate.companyId} />}<LabelIssues list={r.issues} /><p className="code text-[0.86rem] break-all text-muted">{visible(r.raw)}</p></div>
    </Card>
  );
}

/** Hand scanners type control characters as Ctrl combinations. */
const controls: Record<string, string> = { ']': '\x1d', '^': '\x1e', '6': '\x1e', d: '\x04', D: '\x04' };

export function Scan() {
  const [list, setList] = useState<Scanned[]>([]); const [typed, setTyped] = useState(''); const [busy, setBusy] = useState(false); const [note, setNote] = useState<string>(); const [camera, setCamera] = useState(false); const [over, setOver] = useState(false);
  const video = useRef<HTMLVideoElement>(null); const next = useRef(1); const field = useRef<HTMLInputElement>(null);
  const add = useCallback((format: string, text: string, from: string): void => setList((old) => (old[0]?.result.raw === text ? old : [{ id: next.current++, format, from, result: parseScan(text) }, ...old.filter((o) => o.result.raw !== text)].slice(0, 60))), []);
  const pictures = async (files: File[]): Promise<void> => {
    setBusy(true); setNote(undefined);
    try {
      const { readCodes } = await import('./reader.ts');
      for (const f of files) {
        if (!f.type.startsWith('image/')) { setNote(t('{name} bir resim değil. Etiketin fotoğrafını ya da ekran görüntüsünü bırakın.|{name} is not a picture. Drop a photo or a screenshot of the label.|{name} ist kein Bild. Legen Sie ein Foto oder einen Screenshot des Etiketts ab.', { name: f.name })); continue; }
        const codes = await readCodes(f);
        if (codes.length === 0) setNote(t('{name}: barkod bulunamadı. Daha yakından ve net bir resim deneyin.|{name}: no barcode found. Try a closer, sharper picture.|{name}: kein Barcode gefunden. Versuchen Sie ein näheres, schärferes Bild.', { name: f.name }));
        for (const c of codes.reverse()) add(c.format, c.text, f.name);
      }
    } catch (e) { console.error(e); setNote(t('Resim okunamadı.|The picture could not be read.|Das Bild konnte nicht gelesen werden.')); }
    setBusy(false);
  };
  useEffect(() => {
    if (!camera) return;
    let stop = false; let stream: MediaStream | undefined;
    void (async () => {
      try {
        if (!navigator.mediaDevices) throw new Error('insecure');
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 } } });
        const { readCodes } = await import('./reader.ts'); const v = video.current;
        if (stop || !v) { stream.getTracks().forEach((x) => x.stop()); return; }
        v.srcObject = stream; await v.play();
        const canvas = document.createElement('canvas'); const c = canvas.getContext('2d', { willReadFrequently: true })!;
        while (!stop) {
          if (v.videoWidth > 0) { canvas.width = v.videoWidth; canvas.height = v.videoHeight; c.drawImage(v, 0, 0); for (const f of await readCodes(c.getImageData(0, 0, canvas.width, canvas.height), true)) add(f.format, f.text, t('Kamera|Camera|Kamera')); }
          await new Promise((ok) => setTimeout(ok, 200));
        }
      } catch (e) {
        if (stop) return;
        setCamera(false); setNote(e instanceof Error && e.message === 'insecure' ? t('Kamera yalnız bu bilgisayarda ya da HTTPS üzerinden açılır.|The camera only works on this computer or over HTTPS.|Die Kamera funktioniert nur an diesem Computer oder über HTTPS.') : t('Kameraya erişilemedi. Tarayıcıdaki izne bakın.|No access to the camera. Check the permission in the browser.|Kein Zugriff auf die Kamera. Prüfen Sie die Berechtigung im Browser.'));
      }
    })();
    return () => { stop = true; stream?.getTracks().forEach((x) => x.stop()); };
  }, [camera, add]);
  const keys = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') { e.preventDefault(); if (typed.trim()) add(t('El terminali|Hand scanner|Handscanner'), typed, t('Klavye|Keyboard|Tastatur')); setTyped(''); return; }
    const c = e.ctrlKey && !e.altKey ? controls[e.key] : undefined;
    if (c) { e.preventDefault(); setTyped((x) => x + c); }
  };
  return (
    <div className="grid gap-5 lg:grid-cols-[22rem_1fr]">
      <div className="flex flex-col gap-4">
        <Card title={t('El terminali ya da metin|Hand scanner or text|Handscanner oder Text')}><input ref={field} autoFocus={!isHandheld} className="input code" value={visible(typed)} onChange={(e) => setTyped(e.target.value.replace(/[\u2400-\u241f]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x2400)))} onKeyDown={keys} aria-label={t('Okutulan metin|Scanned text|Gescannter Text')} placeholder={t('Buraya okutun|Scan here|Hier scannen')} /><p className="mt-2 text-muted">{t('USB okuyucu klavye gibi yazar. Sonunda Enter göndermeli.|A USB scanner types like a keyboard. It should send Enter at the end.|Ein USB-Scanner schreibt wie eine Tastatur. Er sollte am Ende Enter senden.')}</p></Card>
        <Card className="pointer-coarse:order-first" title={t('Resim ya da kamera|Picture or camera|Bild oder Kamera')}><div className="flex flex-col gap-3">
          <label className={clsx('flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed px-4 py-7 text-center', over ? 'border-brand-text bg-sunken' : 'border-line-strong hover:bg-sunken')} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void pictures([...e.dataTransfer.files]); }}>
            <ImageUp className="size-6 text-brand-text" /><span className="font-medium">{busy ? t('Okunuyor…|Reading…|Wird gelesen …') : t('Etiket resmini bırakın ya da seçin|Drop or choose a picture of a label|Etikettbild ablegen oder auswählen')}</span>
            <input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => { void pictures([...(e.target.files ?? [])]); e.target.value = ''; }} />
          </label>
          <div className="pointer-coarse:order-first"><Button className="pointer-coarse:w-full" look={isHandheld && !camera ? 'primary' : 'secondary'} icon={camera ? CameraOff : Camera} onClick={() => { setNote(undefined); setCamera(!camera); }}>{camera ? t('Kamerayı kapat|Stop camera|Kamera beenden') : t('Kamerayı aç|Open camera|Kamera öffnen')}</Button></div>
          {camera && <video ref={video} muted playsInline className="w-full rounded-lg bg-black pointer-coarse:order-first" />}{note && <Notice tone="warn">{note}</Notice>}
          <p className="text-muted">{t('Resimler bu cihazdan çıkmaz.|Pictures never leave this device.|Bilder verlassen dieses Gerät nicht.')}</p>
        </div></Card>
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        {list.length === 0 ? <Card><Empty title={t('Henüz okutulan kod yok|Nothing scanned yet|Noch nichts gescannt')}>{t('GTL, VDA 4902 ve OTL etiketlerindeki kodlar alan alan açıklanır.|The codes on GTL, VDA 4902 and OTL labels are explained field by field.|Die Codes auf GTL-, VDA-4902- und OTL-Etiketten werden Feld für Feld erklärt.')}</Empty></Card>
          : <><div className="flex items-center justify-between"><p className="text-muted">{t('{n} kod|{n} {n?code:codes}|{n} {n?Code:Codes}', { n: list.length })}</p><Button small look="ghost" icon={Trash2} onClick={() => setList([])}>{t('Temizle|Clear|Leeren')}</Button></div>{list.map((s) => <Result key={s.id} s={s} />)}</>}
      </div>
    </div>
  );
}

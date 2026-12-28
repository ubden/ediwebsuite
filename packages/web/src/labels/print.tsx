import { Download, FileText, Printer as PrinterIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ApiError } from '../api.ts';
import { request, refresh, useAction, useApi } from '../api.ts';
import { t } from '../i18n.ts';
import { isHandheld } from '../pwa.ts';
import { save, share } from '../save.ts';
import { Button, Choice, Dialog, Notice, Spinner, TextInput } from '../ui/kit.tsx';
import { toast } from '../ui/toast.tsx';

export interface PrintJob { shipmentId?: number; serials?: string[]; items?: { template: string; data: object }[]; count: number }
type Target = 'pdf' | 'zpl' | 'printer';
interface Printer { name: string; dpi: string }

/** `from` is an address of the server or a file made here. */
export function PdfDialog({ from, title, onClose, name }: { from: string | Blob | undefined; title: string; onClose: () => void; name: string }) {
  const [file, setFile] = useState<{ blob: Blob; url: string }>(); const [problem, setProblem] = useState<ApiError>();
  // Fetched like everything else, so that a problem is a sentence and not raw data in the frame.
  useEffect(() => {
    if (!from) return;
    let url: string | undefined; let gone = false; const show = (blob: Blob): void => { if (!gone) setFile({ blob, url: (url = URL.createObjectURL(blob)) }); };
    if (from instanceof Blob) show(from); else request(from).then((r) => r.blob()).then(show).catch((e: ApiError) => { if (!gone) setProblem(e); });
    return () => { gone = true; if (url) URL.revokeObjectURL(url); setFile(undefined); setProblem(undefined); };
  }, [from]);
  return (
    <Dialog wide={!isHandheld} open={from !== undefined} onClose={onClose} title={title} footer={<>{!isHandheld && <Button icon={Download} disabled={!file} onClick={() => save(name, file!.blob)}>{t('İndir|Download|Herunterladen')}</Button>}<Button look={isHandheld ? 'secondary' : 'primary'} onClick={onClose}>{t('Kapat|Close|Schließen')}</Button></>}>
      {problem ? <Notice tone="err">{t(problem.text)}</Notice> : !file ? <Spinner />
        // Phones show nothing of a PDF in a frame, or only its first page.
        : isHandheld ? <Button look="primary" icon={FileText} className="w-full" onClick={() => void share(name, file.blob)}>{t('Aç, yazdır ya da paylaş|Open, print or share|Öffnen, drucken oder teilen')}</Button>
        : <iframe title={title} src={file.url} className="h-[68vh] w-full rounded border border-line-strong" />}
    </Dialog>
  );
}

export function PrintDialog({ job, onClose }: { job: PrintJob | undefined; onClose: () => void }) {
  const printers = useApi<Printer[]>(job && '/api/labels/printers').data ?? [];
  const [target, setTarget] = useState<Target>(() => (localStorage.getItem('print-target') as Target | null) ?? 'pdf'); const [printer, setPrinter] = useState(() => localStorage.getItem('printer') ?? ''); const [dpi, setDpi] = useState('203'); const [single, setSingle] = useState(() => localStorage.getItem('print-single') === '1'); const [skip, setSkip] = useState('0');
  const [pdf, setPdf] = useState<Blob>();
  const chosen = printers.find((p) => p.name === printer) ?? printers[0]; const way: Target = target === 'printer' && printers.length === 0 ? 'pdf' : target;
  const run = useAction(async () => {
    const { count: _, ...what } = job!;
    const r = await request('/api/labels/print', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...what, target: way, ...(way === 'printer' ? { printer: chosen!.name } : way === 'zpl' ? { dpi: Number(dpi) } : { single, skip: single ? 0 : Number(skip) || 0 }) }) });
    return { blob: await r.blob(), name: /filename="([^"]+)"/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? 'labels' };
  }, { then: ({ blob, name }) => {
    localStorage.setItem('print-target', way); if (chosen) localStorage.setItem('printer', chosen.name); localStorage.setItem('print-single', single ? '1' : '0');
    void refresh('/api/labels', '/api/shipments', '/api/today');
    if (way === 'pdf') { setPdf(blob); return; }
    if (way === 'zpl') { save(name, blob); } else toast(t('{n} etiket yazıcıya gönderildi.|{n} {n?label was:labels were} sent to the printer.|{n} {n?Etikett wurde:Etiketten wurden} an den Drucker gesendet.', { n: job!.count }));
    onClose();
  } });
  if (pdf) return <PdfDialog from={pdf} name="labels.pdf" title={t('Etiketler|Labels|Etiketten')} onClose={() => { setPdf(undefined); onClose(); }} />;
  return (
    <Dialog open={job !== undefined} onClose={onClose} title={t('{n} etiket bas|Print {n} {n?label:labels}|{n} {n?Etikett:Etiketten} drucken', { n: job?.count ?? 0 })} footer={<><Button onClick={onClose}>{t('Vazgeç|Cancel|Abbrechen')}</Button><Button look="primary" icon={PrinterIcon} busy={run.isPending} onClick={() => run.mutate()}>{way === 'pdf' ? t('PDF oluştur|Create PDF|PDF erstellen') : way === 'zpl' ? t('ZPL indir|Download ZPL|ZPL herunterladen') : t('Yazdır|Print|Drucken')}</Button></>}>
      <div className="flex flex-col gap-4">
        <Choice label={t('Çıktı|Output|Ausgabe')} value={way} onChange={setTarget} options={[{ value: 'pdf', label: 'PDF' }, ...(printers.length > 0 ? [{ value: 'printer' as const, label: t('Etiket yazıcısı|Label printer|Etikettendrucker') }] : []), { value: 'zpl', label: t('ZPL dosyası|ZPL file|ZPL-Datei') }]} />
        {way === 'printer' && <label><span className="mb-1 block font-medium">{t('Yazıcı|Printer|Drucker')}</span><select className="input" value={chosen?.name} onChange={(e) => setPrinter(e.target.value)}>{printers.map((p) => <option key={p.name}>{p.name}</option>)}</select></label>}
        {way === 'zpl' && <label><span className="mb-1 block font-medium">{t('Yazıcı çözünürlüğü|Printer resolution|Druckerauflösung')}</span><select className="input" value={dpi} onChange={(e) => setDpi(e.target.value)}>{['203', '300', '600'].map((d) => <option key={d} value={d}>{d} dpi</option>)}</select></label>}
        {way === 'pdf' && <>
          <Choice label={t('Kâğıt|Paper|Papier')} value={single ? 'single' : 'sheet'} onChange={(v) => setSingle(v === 'single')} options={[{ value: 'sheet', label: t('A4 etiket yaprağı|A4 label sheet|A4-Etikettenbogen') }, { value: 'single', label: t('Her sayfada bir etiket|One label per page|Ein Etikett je Seite') }]} />
          {!single && <label><span className="mb-1 block font-medium">{t('Yaprakta kullanılmış yer sayısı|Positions already used on the sheet|Bereits benutzte Plätze auf dem Bogen')}</span><TextInput inputMode="numeric" className="max-w-24" value={skip} onChange={(e) => setSkip(e.target.value.replace(/\D/g, ''))} /></label>}
          <p className="text-muted">{t('Yazdırırken ölçeği %100 seçin. Küçültülen barkod okunmayabilir.|Print at 100 %. A reduced barcode may not scan.|Drucken Sie mit 100 %. Ein verkleinerter Barcode ist eventuell nicht lesbar.')}</p></>}
      </div>
    </Dialog>
  );
}

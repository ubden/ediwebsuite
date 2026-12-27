import { Download, Printer as PrinterIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ApiError } from '../api.ts';
import { request, refresh, useAction, useApi } from '../api.ts';
import { t } from '../i18n.ts';
import { Button, Choice, Dialog, Notice, Spinner, TextInput } from '../ui/kit.tsx';
import { toast } from '../ui/toast.tsx';

export interface PrintJob { shipmentId?: number; serials?: string[]; items?: { template: string; data: object }[]; count: number }
type Target = 'pdf' | 'zpl' | 'printer';
interface Printer { name: string; dpi: string }

/** `url` is an address of the server or a file made here. */
export function PdfDialog({ url, title, onClose, name }: { url: string | undefined; title: string; onClose: () => void; name: string }) {
  const [file, setFile] = useState<string>(); const [problem, setProblem] = useState<ApiError>(); const made = url?.startsWith('blob:'); const shown = made ? url : file;
  // Fetched like everything else, so that a problem is a sentence and not raw data in the frame.
  useEffect(() => {
    if (!url || made) return;
    let own: string | undefined; let gone = false;
    request(url).then((r) => r.blob()).then((b) => { if (!gone) setFile((own = URL.createObjectURL(b))); }).catch((e: ApiError) => { if (!gone) setProblem(e); });
    return () => { gone = true; if (own) URL.revokeObjectURL(own); setFile(undefined); setProblem(undefined); };
  }, [url]);
  return <Dialog wide open={url !== undefined} onClose={onClose} title={title} footer={<><a href={shown} download={name} className="contents"><Button icon={Download} disabled={!shown}>{t('İndir|Download|Herunterladen')}</Button></a><Button look="primary" onClick={onClose}>{t('Kapat|Close|Schließen')}</Button></>}>{shown ? <iframe title={title} src={shown} className="h-[68vh] w-full rounded border border-line-strong" /> : problem ? <Notice tone="err">{t(problem.text)}</Notice> : <Spinner />}</Dialog>;
}

export function PrintDialog({ job, onClose }: { job: PrintJob | undefined; onClose: () => void }) {
  const printers = useApi<Printer[]>(job && '/api/labels/printers').data ?? [];
  const [target, setTarget] = useState<Target>(() => (localStorage.getItem('print-target') as Target | null) ?? 'pdf'); const [printer, setPrinter] = useState(() => localStorage.getItem('printer') ?? ''); const [dpi, setDpi] = useState('203'); const [single, setSingle] = useState(() => localStorage.getItem('print-single') === '1'); const [skip, setSkip] = useState('0');
  const [pdf, setPdf] = useState<string>();
  useEffect(() => () => { if (pdf) URL.revokeObjectURL(pdf); }, [pdf]);
  const chosen = printers.find((p) => p.name === printer) ?? printers[0]; const way: Target = target === 'printer' && printers.length === 0 ? 'pdf' : target;
  const run = useAction(async () => {
    const { count: _, ...what } = job!;
    const r = await request('/api/labels/print', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...what, target: way, ...(way === 'printer' ? { printer: chosen!.name } : way === 'zpl' ? { dpi: Number(dpi) } : { single, skip: single ? 0 : Number(skip) || 0 }) }) });
    return { blob: await r.blob(), name: /filename="([^"]+)"/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? 'labels' };
  }, { then: ({ blob, name }) => {
    localStorage.setItem('print-target', way); if (chosen) localStorage.setItem('printer', chosen.name); localStorage.setItem('print-single', single ? '1' : '0');
    void refresh('/api/labels', '/api/shipments', '/api/today');
    if (way === 'pdf') { setPdf(URL.createObjectURL(blob)); return; }
    if (way === 'zpl') { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000); } else toast(t('{n} etiket yazıcıya gönderildi.|{n} {n?label was:labels were} sent to the printer.|{n} {n?Etikett wurde:Etiketten wurden} an den Drucker gesendet.', { n: job!.count }));
    onClose();
  } });
  if (pdf) return <PdfDialog url={pdf} name="labels.pdf" title={t('Etiketler|Labels|Etiketten')} onClose={() => { setPdf(undefined); onClose(); }} />;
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

/** Drop and explain. The file is read in the browser, nothing is stored until "Take over". */
import { readMessage } from '@webedi/core';
import type { ReadResult } from '@webedi/core';
import clsx from 'clsx';
import { FileInput, FileSearch, FileWarning } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { api, useAction, useRole } from '../api.ts';
import { readFiles, sharedFiles, takeFiles } from '../files.ts';
import type { OpenFile } from '../files.ts';
import { size, t } from '../i18n.ts';
import { BusinessView } from '../ui/Business.tsx';
import type { Known } from '../ui/Business.tsx';
import { Explain } from '../ui/Explain.tsx';
import { Badge, Button, Card, Cells, Empty, Issues, Notice, Page, Tabs, TypePlate } from '../ui/kit.tsx';
import { toast } from '../ui/toast.tsx';

export const formatNames: Record<string, string> = { vda: 'VDA', edifact: 'EDIFACT', x12: 'ANSI X12', xml: 'XML', csv: 'CSV', json: 'JSON', pdf: 'PDF', unknown: 'Bilinmiyor|Unknown|Unbekannt' };

export function ReadPage() {
  const place = useLocation(); const go = useNavigate(); const { operator } = useRole();
  const [files, setFiles] = useState<OpenFile[]>([]); const [at, setAt] = useState(0); const input = useRef<HTMLInputElement>(null);
  const stamp = (place.state as { at?: number } | null)?.at;
  const take = (list: File[]): void => { if (list.length > 0) void readFiles(list).then((f) => { setFiles(f); setAt(0); }, () => toast(t('Dosya okunamadı.|The file could not be read.|Die Datei konnte nicht gelesen werden.'), 'error')); };
  useEffect(() => { take(takeFiles()); }, [stamp]);
  useEffect(() => { if (place.search === '?shared') void sharedFiles().then((f) => { take(f); void go('/read', { replace: true }); }); }, [place.search]);
  const results = useMemo(() => files.map((f): ReadResult | undefined => { try { return readMessage(f.bytes); } catch (e) { console.error(e); return undefined; } }), [files]);
  const store = useAction((list: OpenFile[]) => api.upload<{ id: number; duplicate: boolean; fileName: string }[]>('/api/messages', list.map((f) => f.file)), {
    then: (r) => {
      const known = r.filter((x) => x.duplicate).length;
      toast(known === r.length ? t('Bu dosya zaten vardı.|This file was already here.|Diese Datei war schon vorhanden.') : t('{n} dosya alındı.|{n} {n?file was:files were} taken over.|{n} {n?Datei wurde:Dateien wurden} übernommen.', { n: r.length - known }));
      void go(r.length === 1 ? `/messages/${r[0]!.id}` : '/messages');
    },
  });
  const file = files[at]; const r = results[at];
  const picker = <input ref={input} type="file" multiple className="hidden" onChange={(e) => { take([...(e.target.files ?? [])]); e.target.value = ''; }} />;
  if (!file) return (
    <Page title={t('Dosya açıkla|Explain a file|Datei erklären')}>{picker}
      <Card><Empty icon={FileSearch} title={t('Bir EDI dosyası bırakın ya da seçin|Drop an EDI file or choose one|EDI-Datei ablegen oder auswählen')} action={<Button look="primary" icon={FileInput} onClick={() => input.current?.click()}>{t('Dosya seç|Choose file|Datei auswählen')}</Button>}>
        {t('Dosya yalnızca tarayıcınızda açılır. Siz istemedikçe kaydedilmez ve hiçbir yere gönderilmez.|The file is opened in your browser only. It is not stored or sent anywhere unless you say so.|Die Datei wird nur im Browser geöffnet. Ohne Ihre Zustimmung wird sie weder gespeichert noch versendet.')}
      </Empty></Card>
    </Page>
  );
  return (
    <Page wide title={file.name} back="/messages" sub={r && <span className="flex flex-wrap items-center gap-2"><Badge tone="brand">{t(formatNames[r.format] ?? r.format)}</Badge>{r.documents.slice(0, 8).map((d, i) => <TypePlate key={i}>{d.type}</TypePlate>)}<span>{size(file.bytes.length)}, {r.charset}</span></span>}
      actions={<>{picker}<Button icon={FileInput} onClick={() => input.current?.click()}>{t('Başka dosya|Another file|Andere Datei')}</Button>
        {operator && <>{files.length > 1 && <Button busy={store.isPending} onClick={() => store.mutate(files)}>{t('Hepsini al ({n})|Take over all ({n})|Alle übernehmen ({n})', { n: files.length })}</Button>}
          <Button look="primary" busy={store.isPending} onClick={() => store.mutate([file])}>{t('Mesajlara al|Take over|Übernehmen')}</Button></>}</>}>
      {files.length > 1 && <div className="mb-4 flex gap-1.5 overflow-x-auto pb-1">{files.map((f, i) => <button key={i} type="button" onClick={() => setAt(i)} className={clsx('rounded-md border px-2.5 py-1 whitespace-nowrap', i === at ? 'border-brand bg-brand text-brand-ink' : 'border-line-strong bg-surface')}>{f.name}</button>)}</div>}
      {r ? <Reading r={r} key={`${file.name}-${at}`} /> : <Notice tone="err">{t('Bu dosya açılırken bir hata oldu.|An error occurred while opening this file.|Beim Öffnen dieser Datei ist ein Fehler aufgetreten.')}</Notice>}
    </Page>
  );
}

export function Reading({ r, known = {} }: { r: ReadResult; known?: Known }) {
  const [tab, setTab] = useState<string>(); const [goTo, setGoTo] = useState<{ line: number; at: number }>();
  const business = r.documents.flatMap((d) => d.business.map((b) => ({ d, b }))); const acks = r.documents.filter((d) => d.acknowledgement);
  const line = (n: number): void => { setTab('lines'); setGoTo({ line: n, at: Date.now() }); };
  const first = business.length > 0 || acks.length > 0 ? 'business' : 'lines'; const problems = r.issues.filter((i) => i.severity !== 'info').length;
  return (
    <Tabs value={tab ?? first} onChange={setTab} items={[
      ...(first === 'business' ? [{ id: 'business', label: t('İçerik|Content|Inhalt'), content: (
        <div className="flex flex-col gap-4">
          {problems > 0 && <Card><Issues list={r.issues.filter((i) => i.severity !== 'info')} onLine={line} limit={4} /></Card>}
          {business.map(({ d, b }, i) => <Card key={i} title={<span className="flex flex-wrap items-center gap-2"><TypePlate>{d.type}</TypePlate>{t(d.title)}{d.subset && <Badge tone="brand">{d.subset}</Badge>}{d.release && <span className="code font-normal text-muted">{d.release}</span>}{d.test && <Badge tone="warn">Test</Badge>}</span>}><BusinessView doc={b} known={known} /></Card>)}
          {acks.map((d, i) => <Card key={`a${i}`} title={<span className="flex items-center gap-2"><TypePlate>{d.type}</TypePlate>{t(d.title)}</span>}>
            <Cells items={[['Yanıtladığı mesaj|Answers message|Bezug', d.acknowledgement!.ref, 'code'], ['Sonuç|Result|Ergebnis', d.acknowledgement!.status === 'accepted' ? t('Kabul|Accepted|Angenommen') : d.acknowledgement!.status === 'rejected' ? t('Ret|Rejected|Abgelehnt') : t('Alındı|Received|Empfangen')]]} />
            {d.acknowledgement!.errors.length > 0 && <ul className="mt-3 list-disc pl-5">{d.acknowledgement!.errors.map((e, n) => <li key={n}><span className="code">{e.code}</span> {e.text}{e.segment !== undefined && ` (${t('segment|segment|Segment')} ${e.segment})`}</li>)}</ul>}
          </Card>)}
        </div>) }] : []),
      { id: 'lines', label: t('Satır satır|Line by line|Zeile für Zeile'), content: r.lines.length > 0 ? <Explain lines={r.lines} issues={r.issues} text={r.text} goTo={goTo} /> : <Empty icon={FileWarning} title={t('Gösterilecek satır yok|No line to show|Keine Zeile vorhanden')} /> },
      { id: 'issues', label: <>{t('Bulgular|Findings|Befunde')} {r.issues.length > 0 && <Badge tone={r.issues.some((i) => i.severity === 'error') ? 'err' : problems > 0 ? 'warn' : 'plain'}>{r.issues.length}</Badge>}</>, content: <Card>{r.issues.length > 0 ? <Issues list={r.issues} onLine={line} limit={100} /> : <Notice tone="ok">{t('Sorun bulunmadı.|No problem found.|Keine Probleme gefunden.')}</Notice>}</Card> },
    ]} />
  );
}

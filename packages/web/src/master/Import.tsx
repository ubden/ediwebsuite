/** Takes a table from Excel or an ERP system: choose the file, check the columns, look at the result, take over. */
import { FileDown, FileSpreadsheet, Save } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, refresh, useAction, useApi, useForms } from '../api.ts';
import { formOf } from '../forms/Record.tsx';
import type { MasterName } from '../forms/Record.tsx';
import { t } from '../i18n.ts';
import type { ImportResult, Partner, Stored } from '../types.ts';
import { Button, Dialog, Empty, Notice, TextInput } from '../ui/kit.tsx';
import { toast } from '../ui/toast.tsx';
import { guessColumns, mapRows, readTable } from './table.ts';
import type { Table } from './table.ts';

interface SavedMap { id: number; name: string; data: Record<string, string> }

export function ImportDialog({ table, onClose }: { table: MasterName; onClose: () => void }) {
  const form = useForms()?.[formOf[table]]; const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; table: Table }>(); const [map, setMap] = useState<Record<string, string>>({}); const [partnerId, setPartner] = useState<number>(); const [name, setName] = useState('');
  const maps = useApi<SavedMap[]>(`/api/import/${table}/maps`); const partners = useApi<Stored<Partner>[]>(table === 'parts' || table === 'plants' ? '/api/master/partners' : undefined).data?.filter((p) => p.data.role === 'customer');
  const body = (dryRun: boolean): object => ({ rows: mapRows(file!.table, map), dryRun, ...(partnerId ? { partnerId } : {}) });
  const check = useAction((b: object) => api.post<ImportResult>(`/api/import/${table}`, b));
  const run = useAction(() => api.post<ImportResult>(`/api/import/${table}`, body(false)), {
    then: (r) => { toast(t('{a} kayıt eklendi, {b} kayıt güncellendi.|{a} added, {b} updated.|{a} hinzugefügt, {b} aktualisiert.', { a: r.created, b: r.updated })); void refresh('/api/master', '/api/partners'); onClose(); },
  });
  const keep = useAction(() => api.put(`/api/import/${table}/maps`, { name, data: map }), { done: 'Sütun eşlemesi saklandı.|The column map is stored.|Die Spaltenzuordnung ist gespeichert.', then: () => { setName(''); void maps.refetch(); } });
  const key = JSON.stringify([map, partnerId, file?.name]);
  useEffect(() => { if (!file || Object.keys(map).length === 0) return; const timer = setTimeout(() => check.mutate(body(true)), 300); return () => clearTimeout(timer); }, [key]);
  const label = useMemo(() => new Map(form?.fields.map((f) => [f.name, t(f.label)])), [form]);
  if (!form) return null;

  const open = (f: File | undefined): void => {
    if (!f) return;
    void readTable(f).then((x) => {
      if (x.header.length === 0 || x.rows.length === 0) { toast(t('Tabloda satır yok.|The table has no rows.|Die Tabelle hat keine Zeilen.'), 'error'); return; }
      // A stored map whose columns are all there wins over a guess.
      const fits = maps.data?.find((m) => Object.values(m.data).every((c) => x.header.includes(c)));
      setFile({ name: f.name, table: x }); setMap(fits?.data ?? guessColumns(form, x.header));
    }, () => toast(t('Bu dosya okunamadı. .xlsx ya da .csv olarak kaydedin.|This file cannot be read. Save it as .xlsx or .csv.|Diese Datei ist nicht lesbar. Speichern Sie sie als .xlsx oder .csv.'), 'error'));
  };
  const sample = (): void => {
    const head = form.fields.filter((f) => !f.advanced).map((f) => `"${t(f.label).replaceAll('"', '""')}"`).join(';');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([`\uFEFF${head}\r\n`], { type: 'text/csv' })); a.download = `${table}.csv`; a.click(); URL.revokeObjectURL(a.href);
  };
  const required = form.fields.filter((f) => f.required && f.default === undefined && !map[f.name] && !(f.name === 'partnerId' && partnerId)); const r = check.data; const total = r ? r.created + r.updated : 0;
  const picker = <input ref={input} type="file" accept=".csv,.txt,.xlsx" className="hidden" onChange={(e) => { open(e.target.files?.[0]); e.target.value = ''; }} />;
  return (
    <Dialog open wide onClose={onClose} title={t('Tablodan aktar|Import a table|Tabelle importieren')} {...(file ? { hint: t('{name}, {n} satır|{name}, {n} {n?row:rows}|{name}, {n} {n?Zeile:Zeilen}', { name: file.name, n: file.table.rows.length }) } : {})}
      footer={file && <>{picker}<Button className="mr-auto" onClick={() => input.current?.click()}>{t('Başka dosya|Another file|Andere Datei')}</Button><Button onClick={onClose}>{t('Vazgeç|Cancel|Abbrechen')}</Button>
        <Button look="primary" busy={run.isPending} disabled={!r || check.isPending || total === 0 || required.length > 0} onClick={() => run.mutate()}>{t('{n} kaydı aktar|Import {n} {n?record:records}|{n} {n?Datensatz:Datensätze} importieren', { n: total })}</Button></>}>
      {!file ? (
        <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); open(e.dataTransfer.files[0]); }}>{picker}
          <Empty icon={FileSpreadsheet} title={t('Excel ya da CSV dosyası seçin|Choose an Excel or CSV file|Excel- oder CSV-Datei auswählen')} action={<><Button look="primary" onClick={() => input.current?.click()}>{t('Dosya seç|Choose a file|Datei auswählen')}</Button><Button icon={FileDown} onClick={sample}>{t('Boş tablo indir|Download an empty table|Leere Tabelle herunterladen')}</Button></>}>
            {t('İlk satırda sütun adları olmalı. Sütunları siz adlandırabilirsiniz, eşleşmeyi bir sonraki adımda görürsünüz. Aynı anahtara sahip kayıtlar güncellenir.|The first row must hold the column names. Any names will do, the next step shows how they match. Records with the same key are updated.|In der ersten Zeile müssen die Spaltennamen stehen. Die Namen sind frei, der nächste Schritt zeigt die Zuordnung. Datensätze mit gleichem Schlüssel werden aktualisiert.')}
          </Empty>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1.15fr_1fr]">
          <div>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{t('Hangi sütun nereye?|Which column goes where?|Welche Spalte wohin?')}</h3>
              {maps.data && maps.data.length > 0 && <select className="input w-auto!" value="" aria-label={t('Saklanan eşleme|Stored map|Gespeicherte Zuordnung')} onChange={(e) => { const m = maps.data.find((x) => x.name === e.target.value); if (m) setMap(m.data); }}><option value="">{t('Saklanan eşleme…|Stored map…|Gespeicherte Zuordnung…')}</option>{maps.data.map((m) => <option key={m.id}>{m.name}</option>)}</select>}</div>
            <div className="grid grid-cols-[1fr_1.2fr] items-center gap-x-3 gap-y-1.5">
              {form.fields.map((f) => (
                <label key={f.name} className="contents"><span className={f.required ? 'font-medium' : ''}>{t(f.label)}{f.required && <span className="text-err"> *</span>}</span>
                  <select className="input" value={map[f.name] ?? ''} aria-invalid={required.includes(f)} onChange={(e) => setMap(e.target.value ? { ...map, [f.name]: e.target.value } : Object.fromEntries(Object.entries(map).filter(([k]) => k !== f.name)))}>
                    <option value="">–</option>{file.table.header.map((h, i) => (h === '' ? null : <option key={i}>{h}</option>))}
                  </select></label>))}
            </div>
            <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name) keep.mutate(); }}><TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder={t('Bu eşlemeye ad verin|Name this map|Name für diese Zuordnung')} /><Button type="submit" icon={Save} disabled={!name}>{t('Sakla|Store|Speichern')}</Button></form>
          </div>
          <div className="flex flex-col gap-3">
            {partners && !map.partnerId && <label><span className="mb-1 block font-medium">{t('Hepsi bu müşterinin|All belong to this customer|Alle gehören zu diesem Kunden')}</span>
              <select className="input" value={partnerId ?? ''} onChange={(e) => setPartner(e.target.value ? Number(e.target.value) : undefined)}><option value="">–</option>{partners.map((p) => <option key={p.id} value={p.id}>{p.data.name}</option>)}</select></label>}
            {required.length > 0 ? <Notice tone="warn">{t('Şu alanlar için sütun seçin: {list}|Choose a column for: {list}|Wählen Sie eine Spalte für: {list}', { list: required.map((f) => t(f.label)).join(', ') })}</Notice> : r && (
              <div className="cells" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>{([['Yeni|New|Neu', r.created], ['Güncellenecek|To update|Aktualisieren', r.updated], ['Aynı|Same|Gleich', r.same], ['Hatalı|Wrong|Fehlerhaft', new Set(r.errors.map((e) => e.row)).size]] as const).map(([k, v]) => <div key={k} className="cell"><dt>{t(k)}</dt><dd className="num">{v}</dd></div>)}</div>)}
            {r && required.length === 0 && r.errors.length > 0 && <div><p className="mb-1.5 text-muted">{t('Hatalı satırlar atlanır.|Wrong rows are skipped.|Fehlerhafte Zeilen werden übersprungen.')}</p>
              <ul className="max-h-80 overflow-y-auto rounded-md border border-line">{r.errors.slice(0, 200).map((e, i) => <li key={i} className="flex gap-2 border-b border-line px-2.5 py-1.5 last:border-b-0"><span className="num shrink-0 text-muted">{t('Satır|Row|Zeile')} {e.row}</span><span>{e.field && <b className="font-medium">{label.get(e.field) ?? e.field}: </b>}{t(e.text)}</span></li>)}</ul></div>}
          </div>
        </div>
      )}
    </Dialog>
  );
}

/** One record of the master data in a window: new, change, delete. */
import { formDefaults } from '@webedi/core';
import type { FormValues } from '@webedi/core';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api, refresh, useAction, useForms, useRole } from '../api.ts';
import { t } from '../i18n.ts';
import type { Stored } from '../types.ts';
import { Button, Confirm, Dialog, Notice } from '../ui/kit.tsx';
import { SchemaForm } from './SchemaForm.tsx';

export type MasterName = 'partners' | 'plants' | 'packagings' | 'parts';
export const formOf: Record<MasterName, string> = { partners: 'partner', plants: 'plant', packagings: 'packaging', parts: 'part' };

export function RecordDialog({ table, row, initial, hide, title, onClose, onSaved }: { table: MasterName; row?: Stored<object> | undefined; initial?: FormValues; hide?: readonly string[]; title: string; onClose: () => void; onSaved?: (r: Stored<object>) => void }) {
  const form = useForms()?.[formOf[table]]; const { operator } = useRole();
  const [values, setValues] = useState<FormValues>();
  const now = values ?? (row ? (row.data as FormValues) : form && { ...formDefaults(form), ...initial });
  const save = useAction((v: FormValues) => (row ? api.put<Stored<object>>(`/api/master/${table}/${row.id}`, v) : api.post<Stored<object>>(`/api/master/${table}`, v)), {
    done: 'Kaydedildi.|Saved.|Gespeichert.', then: (r) => { void refresh('/api/master', '/api/partners'); onSaved?.(r); onClose(); },
  });
  const remove = useAction(() => api.delete(`/api/master/${table}/${row!.id}`), { done: 'Silindi.|Deleted.|Gelöscht.', then: () => { void refresh('/api/master', '/api/partners'); onClose(); } });
  if (!form || !now) return null;
  return (
    <Dialog open wide={form.fields.length > 8} onClose={onClose} title={title} footer={<>
      {row && operator && <span className="mr-auto"><Confirm trigger={<Button look="danger" icon={Trash2} busy={remove.isPending}>{t('Sil|Delete|Löschen')}</Button>} title={t('Bu kayıt silinsin mi?|Delete this record?|Diesen Datensatz löschen?')}
        text={t('Gönderilmiş belgeler değişmez.|Documents that were sent do not change.|Gesendete Belege ändern sich nicht.')} action={t('Sil|Delete|Löschen')} onConfirm={() => remove.mutate()} /></span>}
      <Button onClick={onClose}>{t('Vazgeç|Cancel|Abbrechen')}</Button>
      {operator && <Button look="primary" busy={save.isPending} onClick={() => save.mutate(now)}>{t('Kaydet|Save|Speichern')}</Button>}
    </>}>
      <form onSubmit={(e) => { e.preventDefault(); save.mutate(now); }}>
        {save.error?.fields && <div className="mb-4"><Notice tone="err">{t(save.error.text)}</Notice></div>}
        <div className="flex flex-col gap-6">{form.sections.map((s) => (
          <div key={s.id}>{form.sections.length > 1 && <h3 className="mb-2 font-semibold">{t(s.title)}</h3>}<SchemaForm plain form={form} only={[s.id]} hide={hide} values={now} errors={save.error?.fields} disabled={!operator} onChange={setValues} /></div>))}</div>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

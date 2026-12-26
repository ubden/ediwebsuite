import { useState } from 'react';
import { api, useAction } from '../api.ts';
import { t } from '../i18n.ts';
import { Button, Dialog, Notice, TextInput } from '../ui/kit.tsx';

export function PasswordDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [old, setOld] = useState(''); const [next, setNext] = useState('');
  const done = (): void => { setOld(''); setNext(''); save.reset(); onClose(); };
  const save = useAction(() => api.put('/api/me', { oldPassword: old, password: next }), { done: 'Parola değişti.|The password was changed.|Das Passwort wurde geändert.', then: done, quiet: true });
  return (
    <Dialog open={open} onClose={done} title={t('Parolayı değiştir|Change password|Passwort ändern')} footer={<><Button onClick={done}>{t('Vazgeç|Cancel|Abbrechen')}</Button><Button look="primary" busy={save.isPending} disabled={next.length < 10 || old === ''} onClick={() => save.mutate()}>{t('Değiştir|Change|Ändern')}</Button></>}>
      <div className="flex flex-col gap-4">
        <label><span className="mb-1 block font-medium">{t('Eski parola|Old password|Altes Passwort')}</span><TextInput type="password" autoComplete="current-password" value={old} onChange={(e) => setOld(e.target.value)} /></label>
        <label><span className="mb-1 block font-medium">{t('Yeni parola|New password|Neues Passwort')}</span><TextInput type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /><span className="mt-1 block text-[0.92rem] text-muted">{t('En az 10 karakter. Diğer oturumlarınız kapanır.|At least 10 characters. Your other sessions end.|Mindestens 10 Zeichen. Ihre anderen Sitzungen werden beendet.')}</span></label>
        {save.error && <Notice tone="err">{t(save.error.text)}</Notice>}
      </div>
    </Dialog>
  );
}

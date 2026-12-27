import { useState } from 'react';
import { api, queryClient, useAction } from '../api.ts';
import { getLang, languages, setLang, t } from '../i18n.ts';
import type { AppState } from '../types.ts';
import { Button, Notice, TextInput } from '../ui/kit.tsx';
import { LegalFooter } from '../ui/legal.tsx';

export function LanguageRow() {
  return <div className="flex gap-1">{languages.map((l) => <button key={l.id} type="button" aria-pressed={l.id === getLang()} onClick={() => setLang(l.id)} className={`rounded px-2 py-1 ${l.id === getLang() ? 'bg-brand-soft font-semibold text-brand-text' : 'text-muted hover:text-ink'}`}>{l.name}</button>)}</div>;
}
export function Login({ company }: { company: string | null }) {
  const [login, setLogin] = useState(''); const [password, setPassword] = useState('');
  const go = useAction(() => api.post<AppState>('/api/login', { login, password }), { quiet: true, then: (s) => { queryClient.clear(); queryClient.setQueryData(['/api/state'], s); } });
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 p-4">
      <form className="w-full max-w-sm rounded-xl border border-line bg-surface p-6 shadow-card" onSubmit={(e) => { e.preventDefault(); go.mutate(); }}>
        <div className="mb-5 flex items-center gap-3"><img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" className="size-10" /><div><h1 className="text-[1.4rem] leading-tight font-semibold">WebEDI Suite</h1><p className="text-muted">{company ?? t('Giriş yapın|Sign in|Anmelden')}</p></div></div>
        <label className="mb-3.5 block"><span className="mb-1 block font-medium">{t('Kullanıcı adı|User name|Benutzername')}</span><TextInput autoFocus autoComplete="username" value={login} onChange={(e) => setLogin(e.target.value)} /></label>
        <label className="mb-4 block"><span className="mb-1 block font-medium">{t('Parola|Password|Passwort')}</span><TextInput type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {go.error && <div className="mb-4"><Notice tone="err">{t(go.error.text)}</Notice></div>}
        <Button type="submit" look="primary" className="w-full" busy={go.isPending} disabled={!login || !password}>{t('Giriş yap|Sign in|Anmelden')}</Button>
      </form>
      <LanguageRow />
      <LegalFooter />
    </div>
  );
}

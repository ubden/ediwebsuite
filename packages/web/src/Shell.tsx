import clsx from 'clsx';
import { Barcode, Boxes, CalendarRange, FileSearch, Handshake, House, Inbox, Info, Languages, LogOut, Menu as MenuIcon, Moon, Package, Plug, ReceiptText, Settings2, Sun, SunMoon, Truck, UserRound, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router';
import { api, queryClient, useAction, useApi, useLive } from './api.ts';
import { keepFiles } from './files.ts';
import { languages, setLang, t } from './i18n.ts';
import { PasswordDialog } from './pages/PasswordDialog.tsx';
import { getTheme, setTheme } from './theme.ts';
import type { AppState, MessageListItem } from './types.ts';
import { Menu } from './ui/kit.tsx';
import { Powered } from './ui/legal.tsx';
import type { Icon } from './ui/kit.tsx';

const places: { to: string; icon: Icon; label: string; also?: string }[] = [
  { to: '/', icon: House, label: 'Bugün|Today|Heute' },
  { to: '/messages', icon: Inbox, label: 'Mesajlar|Messages|Nachrichten' },
  { to: '/call-offs', icon: CalendarRange, label: 'Çağrılar|Call-offs|Abrufe' },
  { to: '/shipments', icon: Truck, label: 'Sevkiyatlar|Shipments|Sendungen' },
  { to: '/labels', icon: Barcode, label: 'Etiketler|Labels|Etiketten' },
  { to: '/invoices', icon: ReceiptText, label: 'Faturalar|Invoices|Rechnungen' },
];
const setupPlaces: typeof places = [
  { to: '/partners', icon: Handshake, label: 'Ortaklar|Partners|Partner' },
  { to: '/connections', icon: Plug, label: 'Bağlantılar|Connections|Verbindungen', also: '/connection/' },
  { to: '/master', icon: Boxes, label: 'Ana veri|Master data|Stammdaten' },
  { to: '/settings', icon: Settings2, label: 'Ayarlar|Settings|Einstellungen' },
  { to: '/about', icon: Info, label: 'Hakkında|About|Info' },
];

function Place({ to, icon: I, label, also, badge }: (typeof places)[number] & { badge?: number | string | undefined }) {
  const { pathname } = useLocation();
  return (
    <NavLink to={to} end={to === '/'} className={({ isActive }) => clsx('flex items-center gap-3 rounded-md px-3 py-2 font-medium', isActive || (also && pathname.startsWith(also)) ? 'bg-side-active text-white' : 'text-side-ink hover:bg-side-active/60 hover:text-white')}>
      <I className="size-4.5 shrink-0" /><span className="flex-1">{t(label)}</span>
      {badge ? <span className="num rounded-full bg-hot px-1.5 text-[0.85rem] font-semibold text-[#1b1206]">{typeof badge === 'number' && badge > 99 ? '99+' : badge}</span> : null}
    </NavLink>
  );
}

export function Shell({ state, children }: { state: AppState; children: ReactNode }) {
  const [open, setOpen] = useState(false); const [password, setPassword] = useState(false); const [drag, setDrag] = useState(false); const [, redraw] = useState(0);
  const depth = useRef(0); const { pathname } = useLocation(); const go = useNavigate(); const online = useLive();
  const unread = useApi<{ total: number; items: MessageListItem[] }>('/api/messages?direction=in').data?.items.filter((m) => m.unread).length;
  const out = useAction(() => api.post('/api/logout'), { then: () => { sessionStorage.clear(); queryClient.clear(); location.assign(import.meta.env.BASE_URL); } });
  useEffect(() => { setOpen(false); }, [pathname]);
  const take = (files: File[]): void => { if (files.length > 0) { keepFiles(files); void go('/read', { state: { at: Date.now() } }); } };
  const isFile = (e: React.DragEvent): boolean => e.dataTransfer.types.includes('Files');
  const theme = getTheme(); const nextTheme = theme === 'auto' ? 'light' : theme === 'light' ? 'dark' : 'auto';
  const user = state.user!;
  return (
    <div className="flex h-dvh" onDragEnter={(e) => { if (isFile(e)) { depth.current++; setDrag(true); } }} onDragLeave={(e) => { if (isFile(e) && --depth.current <= 0) { depth.current = 0; setDrag(false); } }}
      onDragOver={(e) => { if (isFile(e)) e.preventDefault(); }} onDrop={(e) => { if (!isFile(e)) return; depth.current = 0; setDrag(false); if (!e.defaultPrevented) { e.preventDefault(); take([...e.dataTransfer.files]); } }}>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-surface focus:p-2">{t('İçeriğe geç|Skip to content|Zum Inhalt')}</a>
      {open && <div className="fixed inset-0 z-30 bg-[#0b1420]/55 md:hidden" onClick={() => setOpen(false)} />}
      <nav aria-label={t('Ana menü|Main menu|Hauptmenü')} className={clsx('fixed inset-y-0 left-0 z-40 flex w-60 flex-col bg-side transition-transform md:static md:translate-x-0', open ? 'translate-x-0' : '-translate-x-full')}>
        <div className="flex items-center gap-2.5 px-4 pt-4 pb-5 text-white">
          <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" className="size-8 rounded bg-white/10 p-0.5" />
          <div className="min-w-0 flex-1"><p className="text-[1.08rem] leading-tight font-semibold">WebEDI</p><p className="truncate text-[0.88rem] text-side-ink">{state.company}</p></div>
          <button type="button" className="rounded p-1 text-side-ink md:hidden" onClick={() => setOpen(false)} aria-label={t('Kapat|Close|Schließen')}><X className="size-5" /></button>
        </div>
        <div className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2.5">
          {places.map((p) => <Place key={p.to} {...p} badge={p.to === '/messages' ? unread : undefined} />)}
          <div className="mx-3 my-3 h-px bg-side-active" />
          {setupPlaces.map((p) => <Place key={p.to} {...p} badge={p.to === '/about' && state.update ? t('yeni sürüm|new version|neue Version') : undefined} />)}
        </div>
        <p className="flex flex-wrap justify-between gap-x-3 px-5 py-3 text-[0.85rem] text-side-ink/80"><Powered className="hover:text-white" /><span className="num">{state.version}</span></p>
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-1.5 border-b border-line bg-surface px-3 py-2 sm:px-6">
          <button type="button" className="rounded p-1.5 md:hidden" onClick={() => setOpen(true)} aria-label={t('Menü|Menu|Menü')}><MenuIcon className="size-5" /></button>
          <label className="mr-auto inline-flex min-h-9 items-center gap-2 rounded-md border border-dashed border-line-strong px-3 text-muted hover:border-brand-text hover:text-ink">
            <FileSearch className="size-4" /><span className="hidden sm:inline">{t('Dosya aç ya da sayfaya bırak|Open a file, or drop it on the page|Datei öffnen oder auf die Seite ziehen')}</span><span className="sm:hidden">{t('Dosya aç|Open file|Datei öffnen')}</span>
            <input type="file" multiple className="sr-only" onChange={(e) => { take([...(e.target.files ?? [])]); e.target.value = ''; }} />
          </label>
          <Menu trigger={<button type="button" className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-muted hover:bg-sunken hover:text-ink" aria-label={t('Dil|Language|Sprache')}><Languages className="size-4.5" /><span className="hidden font-medium uppercase sm:inline">{document.documentElement.lang}</span></button>}
            items={languages.map((l) => ({ label: l.name, onSelect: () => { void api.put('/api/me', { lang: l.id }).catch(() => undefined); setLang(l.id); } }))} />
          <button type="button" className="rounded-md p-2 text-muted hover:bg-sunken hover:text-ink" onClick={() => { setTheme(nextTheme); redraw((n) => n + 1); }}
            title={theme === 'auto' ? t('Görünüm: sistem|Theme: system|Darstellung: System') : theme === 'light' ? t('Görünüm: açık|Theme: light|Darstellung: hell') : t('Görünüm: koyu|Theme: dark|Darstellung: dunkel')} aria-label={t('Görünümü değiştir|Change theme|Darstellung wechseln')}>
            {theme === 'auto' ? <SunMoon className="size-4.5" /> : theme === 'light' ? <Sun className="size-4.5" /> : <Moon className="size-4.5" />}
          </button>
          <Menu trigger={<button type="button" className="inline-flex min-h-9 items-center gap-2 rounded-md px-2 hover:bg-sunken"><UserRound className="size-4.5 text-muted" /><span className="hidden max-w-40 truncate sm:inline">{user.name}</span></button>}
            items={[{ label: t('Parolayı değiştir|Change password|Passwort ändern'), icon: Settings2, onSelect: () => setPassword(true) }, { label: t('Çıkış|Sign out|Abmelden'), icon: LogOut, onSelect: () => out.mutate() }]} />
        </header>
        {!online && <p role="alert" className="bg-err-soft px-6 py-2 font-medium text-err">{t('Programla bağlantı kesildi. Yeniden bağlanılıyor…|The connection to the program was lost. Connecting again…|Die Verbindung zum Programm ist unterbrochen. Neuer Versuch …')}</p>}
        <main id="main" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto outline-none">{children}</main>
      </div>
      {drag && <div className="pointer-events-none fixed inset-0 z-90 flex items-center justify-center bg-side/85 p-6"><div className="flex flex-col items-center gap-3 rounded-xl border-2 border-dashed border-white/70 px-12 py-10 text-center text-white"><Package className="size-10" /><p className="text-[1.4rem] font-semibold">{t('Bırakın, açıklayalım|Drop it to have it explained|Loslassen, wir erklären sie')}</p><p className="text-side-ink">VDA 4905, 4906, 4908, 4913, 4915, 4916 · DELFOR, DELJIT, DESADV, INVOIC, ORDERS, RECADV, CONTRL</p></div></div>}
      <PasswordDialog open={password} onClose={() => setPassword(false)} />
    </div>
  );
}

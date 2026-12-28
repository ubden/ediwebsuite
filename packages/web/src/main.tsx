import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { queryClient } from './api.ts';
import { App } from './App.tsx';
import { getLang, onLang } from './i18n.ts';
import './pwa.ts';
import './save.ts';
import './theme.ts';
import { Toasts } from './ui/toast.tsx';

function Root() {
  // Every text is chosen while drawing, so a new language draws everything again.
  const lang = useSyncExternalStore(onLang, getLang);
  return <QueryClientProvider client={queryClient}><App key={lang} /><Toasts /></QueryClientProvider>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>);

import { lazy, Suspense, useCallback, useEffect } from 'react';
import type { ComponentType } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import { useAppState } from './api.ts';
import { getLang, setLang } from './i18n.ts';
import { Login } from './pages/Login.tsx';
import { isAway, Offline } from './pages/Offline.tsx';
import { Setup } from './pages/Setup.tsx';
import { Shell } from './Shell.tsx';
import { Load, Spinner } from './ui/kit.tsx';

const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) => lazy(async () => ({ default: (await load())[name] }));
const Today = page(() => import('./pages/Today.tsx'), 'TodayPage');
const Read = page(() => import('./pages/Read.tsx'), 'ReadPage');
const Messages = page(() => import('./pages/Messages.tsx'), 'MessagesPage');
const Message = page(() => import('./pages/Message.tsx'), 'MessagePage');
const CallOffs = page(() => import('./pages/CallOffs.tsx'), 'CallOffsPage');
const CallOff = page(() => import('./pages/CallOff.tsx'), 'CallOffPage');
const Shipments = page(() => import('./pages/Shipments.tsx'), 'ShipmentsPage');
const Shipment = page(() => import('./pages/Shipment.tsx'), 'ShipmentPage');
const Labels = page(() => import('./pages/Labels.tsx'), 'LabelsPage');
const Invoices = page(() => import('./pages/Invoices.tsx'), 'InvoicesPage');
const Invoice = page(() => import('./pages/Invoice.tsx'), 'InvoicePage');
const Partners = page(() => import('./pages/Partners.tsx'), 'PartnersPage');
const Partner = page(() => import('./pages/Partner.tsx'), 'PartnerPage');
const Connections = page(() => import('./pages/Connections.tsx'), 'ConnectionsPage');
const Connection = page(() => import('./pages/Connection.tsx'), 'ConnectionPage');
const Master = page(() => import('./pages/Master.tsx'), 'MasterPage');
const About = page(() => import('./pages/About.tsx'), 'AboutPage');
const Settings = page(() => import('./pages/Settings.tsx'), 'SettingsPage');

function Top() { const { pathname } = useLocation(); useEffect(() => { document.getElementById('main')?.scrollTo(0, 0); }, [pathname]); return null; }

export function App() {
  const state = useAppState(); const user = state.data?.user;
  // The language of the account wins once after signing in.
  useEffect(() => { if (user && sessionStorage.getItem('lang-of') !== user.login) { sessionStorage.setItem('lang-of', user.login); if (user.lang !== getLang()) setLang(user.lang); } }, [user]);
  const { refetch } = state; const again = useCallback(() => { void refetch(); }, [refetch]);
  if (!state.data && isAway(state.error)) return <Offline error={state.error} busy={state.isFetching} retry={again} />;
  return (
    <Load query={state}>{(s) => {
      if (!s.setUp) return <Setup hosted={s.hosted === true} />;
      if (!s.user) return <Login company={s.company} />;
      return (
        <BrowserRouter basename={import.meta.env.BASE_URL}>
          <Top />
          <Shell state={s}>
            <Suspense fallback={<Spinner />}>
              <Routes>
                <Route path="/" element={<Today />} />
                <Route path="/read" element={<Read />} />
                <Route path="/messages" element={<Messages />} /><Route path="/messages/:id" element={<Message />} />
                <Route path="/call-offs" element={<CallOffs />} /><Route path="/call-offs/:id" element={<CallOff />} />
                <Route path="/shipments" element={<Shipments />} /><Route path="/shipments/:id" element={<Shipment />} />
                <Route path="/labels/:tab?" element={<Labels />} />
                <Route path="/invoices" element={<Invoices />} /><Route path="/invoices/:id" element={<Invoice />} />
                <Route path="/partners" element={<Partners />} /><Route path="/partners/:id" element={<Partner />} />
                <Route path="/connections/:tab?" element={<Connections />} /><Route path="/connection/:id" element={<Connection />} />
                <Route path="/master/:table?" element={<Master />} />
                <Route path="/settings/:tab?" element={<Settings />} />
                <Route path="/about" element={<About />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </Shell>
        </BrowserRouter>
      );
    }}</Load>
  );
}

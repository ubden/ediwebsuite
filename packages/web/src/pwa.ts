/** The program as an app on this device. A page without a description of the app (link rel="manifest"), such as the demo, stays a page. */
import { useSyncExternalStore } from 'react';
import { getLang, onLang } from './i18n.ts';

/** Chrome and Edge offer the installation with this event. */
interface Offer extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
export interface Device {
  /** It runs as an app at the moment. */
  app: boolean;
  offer?: Offer | undefined;
  /** The browser refuses the service worker. The usual reason is a certificate it does not trust. */
  refused: boolean;
}
const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
const window_ = matchMedia('(display-mode: standalone)'); const running = (): boolean => window_.matches || (navigator as { standalone?: boolean }).standalone === true;
let device: Device = { app: running(), refused: false }; const listeners = new Set<() => void>();
const set = (v: Partial<Device>): void => { device = { ...device, ...v }; for (const f of listeners) f(); };

export const installable = link !== null;
/** iPads call themselves Macs. */
export const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);
export const isHandheld = isApple || /Android/.test(navigator.userAgent);
export const useDevice = (): Device => useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, () => device);
export const isApp = (): boolean => device.app;
export async function install(): Promise<void> { const { offer } = device; if (!offer) return; await offer.prompt(); await offer.userChoice; set({ offer: undefined }); }
/** The number on the icon, where the system shows one. */
export const badge = (n: number): void => { if (device.app && 'setAppBadge' in navigator) void (n > 0 ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => undefined); };

if (link) {
  const name = (): void => { link.href = `/app.${getLang()}.webmanifest`; }; name(); onLang(name);
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); set({ offer: e as Offer }); });
  addEventListener('appinstalled', () => set({ offer: undefined }));
  window_.addEventListener('change', () => set({ app: running() }));
  if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch((e: unknown) => { console.info('No service worker', e); set({ refused: true }); });
  // After an update the parts of the page that was open have other names.
  addEventListener('vite:preloadError', () => { const last = Number(sessionStorage.getItem('reloaded')); if (Date.now() - last > 30_000) { sessionStorage.setItem('reloaded', String(Date.now())); location.reload(); } });
}

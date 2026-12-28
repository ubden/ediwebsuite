import type { Form, L10n } from '@webedi/core';
import { QueryClient, useMutation, useQuery } from '@tanstack/react-query';
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { t } from './i18n.ts';
import { toast } from './ui/toast.tsx';
import type { AppState, LiveEvent } from './types.ts';

export class ApiError extends Error {
  readonly status: number; readonly code: string; readonly text: L10n; readonly fields: Record<string, L10n> | undefined;
  constructor(status: number, code: string, text: L10n, fields?: Record<string, L10n>) { super(text.en); this.status = status; this.code = code; this.text = text; this.fields = fields; }
}
const offline: L10n = { tr: 'Programa ulaşılamıyor. WebEDI çalışıyor mu?', en: 'The program cannot be reached. Is WebEDI running?', de: 'Das Programm ist nicht erreichbar. Läuft WebEDI?' };

export async function request(url: string, init: RequestInit = {}): Promise<Response> {
  let r: Response;
  try { r = await fetch(url, init); } catch { throw new ApiError(0, 'offline', offline); }
  if (r.ok) return r;
  const body = (await r.json().catch(() => undefined)) as { code?: string; text?: L10n; fields?: Record<string, L10n> } | undefined;
  if (r.status === 401 && !url.startsWith('/api/login')) void queryClient.invalidateQueries({ queryKey: ['/api/state'] });
  throw new ApiError(r.status, body?.code ?? 'internal', body?.text ?? { ...offline }, body?.fields);
}
async function json<T>(url: string, init?: RequestInit): Promise<T> { const r = await request(url, init); return (r.status === 204 ? undefined : await r.json()) as T; }
const withBody = (method: string, body: unknown): RequestInit => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
export const api = {
  get: <T>(url: string): Promise<T> => json<T>(url),
  post: <T = undefined>(url: string, body?: unknown): Promise<T> => json<T>(url, withBody('POST', body)),
  put: <T = undefined>(url: string, body?: unknown): Promise<T> => json<T>(url, withBody('PUT', body)),
  delete: <T = undefined>(url: string): Promise<T> => json<T>(url, { method: 'DELETE' }),
  upload: <T>(url: string, files: File[]): Promise<T> => { const f = new FormData(); for (const x of files) f.append('file', x, x.name); return json<T>(url, { method: 'POST', body: f }); },
};

export const queryClient = new QueryClient({ defaultOptions: { queries: { retry: (n, e) => !(e instanceof ApiError && e.status >= 400) && n < 2, retryDelay: (n) => 300 * 2 ** n, staleTime: 5_000, refetchOnWindowFocus: true } } });

/** The path is the key: events of the server make paths stale. */
export const useApi = <T>(url: string | null | undefined | false): UseQueryResult<T, ApiError> => useQuery<T, ApiError>({ queryKey: [url || '-'], queryFn: () => api.get<T>(url as string), enabled: Boolean(url) });
export const useForms = (): Record<string, Form> | undefined => useQuery({ queryKey: ['/api/forms'], queryFn: () => api.get<Record<string, Form>>('/api/forms'), staleTime: Infinity }).data;
export const useAppState = (): UseQueryResult<AppState, ApiError> => useApi<AppState>('/api/state');
/** What the signed-in user may do. */
export function useRole(): { admin: boolean; operator: boolean } {
  const role = useAppState().data?.user?.role;
  return { admin: role === 'admin', operator: role === 'admin' || role === 'operator' };
}
export const refresh = (...prefixes: string[]): Promise<void> => queryClient.invalidateQueries({ predicate: (q) => prefixes.some((p) => String(q.queryKey[0]).startsWith(p)) });

/** An action with its own error message. */
export function useAction<A = void, R = unknown>(run: (a: A) => Promise<R>, o: { done?: string | ((r: R) => string); then?: (r: R, a: A) => void; quiet?: boolean } = {}): UseMutationResult<R, ApiError, A> {
  return useMutation<R, ApiError, A>({
    mutationFn: run,
    onSuccess: (r, a) => { if (o.done) toast(typeof o.done === 'string' ? t(o.done) : o.done(r)); o.then?.(r, a); },
    onError: (e) => { if (!o.quiet && !e.fields) toast(e.text ? t(e.text) : e.message, 'error'); },
  });
}

const stale: Record<LiveEvent['type'], string[]> = {
  update: ['/api/update', '/api/state'],
  // The pages of a shipment and an invoice show how their message is doing.
  message: ['/api/messages', '/api/today', '/api/shipments', '/api/invoices'], job: ['/api/jobs', '/api/today', '/api/connections', '/api/messages'], connection: ['/api/partners', '/api/connections', '/api/today', '/api/master/connections', '/api/jobs'],
  'call-off': ['/api/call-offs', '/api/today'], shipment: ['/api/shipments', '/api/today', '/api/call-offs'], invoice: ['/api/invoices', '/api/today', '/api/shipments'], master: ['/api/partners', '/api/master', '/api/settings', '/api/certificates', '/api/state', '/api/call-offs', '/api/today', '/api/labels/printers'],
};
/** Keeps the screen up to date. Returns false while the server cannot be reached. */
export function useLive(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    let source: EventSource; const waiting = new Set<string>(); let timer: ReturnType<typeof setTimeout> | undefined; let lost = false; let offlineTimer: ReturnType<typeof setTimeout> | undefined;
    const listen = (): void => {
      source = new EventSource('/api/events');
      source.onmessage = (m) => {
        for (const p of stale[(JSON.parse(m.data as string) as LiveEvent).type] ?? []) waiting.add(p);
        timer ??= setTimeout(() => { timer = undefined; const list = [...waiting]; waiting.clear(); void refresh(...list); }, 250);
      };
      source.onopen = () => { clearTimeout(offlineTimer); offlineTimer = undefined; setOnline(true); if (lost) void queryClient.invalidateQueries(); lost = false; };
      source.onerror = () => { lost = true; offlineTimer ??= setTimeout(() => setOnline(false), 2500); };
    };
    // The browser keeps a page for the way back, and with it one of the six connections it allows. The next page would have to wait for it.
    const leave = (): void => source.close(); const back = (e: PageTransitionEvent): void => { if (e.persisted) { lost = true; listen(); } };
    listen(); addEventListener('pagehide', leave); addEventListener('pageshow', back);
    return () => { source.close(); removeEventListener('pagehide', leave); removeEventListener('pageshow', back); clearTimeout(timer); clearTimeout(offlineTimer); };
  }, []);
  return online;
}

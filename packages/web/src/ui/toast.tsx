import { CircleAlert, CircleCheck, X } from 'lucide-react';
import { useSyncExternalStore } from 'react';

interface Action { label: string; run: () => void }
interface Item { id: number; text: string; kind: 'ok' | 'error'; action?: Action | undefined }
let items: Item[] = []; let next = 1; const listeners = new Set<() => void>();
const set = (list: Item[]): void => { items = list; for (const f of listeners) f(); };
const drop = (id: number): void => set(items.filter((i) => i.id !== id));
export function toast(text: string, kind: Item['kind'] = 'ok', action?: Action): void {
  const id = next++;
  set([...items.filter((i) => i.text !== text).slice(-3), { id, text, kind, action }]);
  setTimeout(() => drop(id), action ? 60_000 : kind === 'error' ? 9000 : 3500);
}
export function Toasts() {
  const list = useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, () => items);
  return (
    <div className="pointer-events-none fixed inset-x-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-100 flex flex-col items-center gap-2 sm:left-auto sm:items-end md:bottom-4" role="status" aria-live="polite">
      {list.map((i) => (
        <div key={i.id} className="rise pointer-events-auto flex max-w-md items-start gap-2.5 rounded-lg border border-line-strong bg-surface py-2.5 pr-2 pl-3 shadow-card">
          {i.kind === 'ok' ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-ok" /> : <CircleAlert className="mt-0.5 size-4 shrink-0 text-err" />}
          <span className="min-w-0 flex-1 break-words">{i.text}</span>
          {i.action && <button type="button" className="font-semibold text-brand-text underline underline-offset-2" onClick={() => { drop(i.id); i.action!.run(); }}>{i.action.label}</button>}
          <button type="button" className="rounded p-1 text-muted hover:bg-sunken" onClick={() => drop(i.id)} aria-label="×"><X className="size-3.5" /></button>
        </div>
      ))}
    </div>
  );
}

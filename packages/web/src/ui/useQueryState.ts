import { useCallback } from 'react';
import { useSearchParams } from 'react-router';

/** Filters live in the address, so "back" and shared links keep them. */
export function useFilters(): [(name: string) => string, (values: Record<string, string>) => void, URLSearchParams] {
  const [params, setParams] = useSearchParams();
  const get = useCallback((name: string) => params.get(name) ?? '', [params]);
  const set = useCallback((values: Record<string, string>) => setParams((old) => {
    const p = new URLSearchParams(old);
    if (!('page' in values)) p.delete('page');
    for (const [k, v] of Object.entries(values)) { if (v === '') p.delete(k); else p.set(k, v); }
    return p;
  }, { replace: true }), [setParams]);
  return [get, set, params];
}

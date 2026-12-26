/** Changes the proposed packing. Equal boxes are one row with a count. */
import type { HandlingUnit, Shipment } from '@webedi/core';
import clsx from 'clsx';
import { Box, Boxes, Layers, Minus, Plus, Trash2 } from 'lucide-react';
import { api, useApi } from '../api.ts';
import { num, t } from '../i18n.ts';
import type { Packaging, Stored } from '../types.ts';
import { Button } from '../ui/kit.tsx';
import { packNames, unitName } from '../ui/status.tsx';

const icon = { single: Box, mixed: Layers, master: Boxes } as const;
const alike = (a: HandlingUnit, b: HandlingUnit): boolean => a.kind === 'single' && b.kind === 'single' && a.item === b.item && a.quantity === b.quantity && a.packagingCustomer === b.packagingCustomer && a.batch === b.batch && a.grossKg === b.grossKg;
/** Position of each run of equal boxes: [start, length]. */
const runs = (units: readonly HandlingUnit[]): [number, number][] => { const out: [number, number][] = []; units.forEach((u, i) => { const last = out.at(-1); if (last && alike(units[last[0]]!, u)) last[1]++; else out.push([i, 1]); }); return out; };
const newSerials = (count: number): Promise<string[]> => api.post<string[]>('/api/labels/serials', { count });

export function PackEditor({ s, onChange, partnerId }: { s: Shipment; onChange: (packages: HandlingUnit[]) => void; partnerId: number }) {
  const packagings = (useApi<Stored<Packaging>[]>('/api/master/packagings').data ?? []).filter((p) => !p.data.partnerId || p.data.partnerId === partnerId);
  const addPallet = async (): Promise<void> => { const [serial] = await newSerials(1); const p = packagings.find((x) => x.data.type === 'pallet' || x.data.type === 'rack')?.data; onChange([...s.packages, { kind: 'master', serial: serial!, ...(p ? { packagingCustomer: p.customerCode } : {}), auxiliary: [], children: [] }]); };
  return (
    <div>
      <datalist id="packaging-codes">{packagings.map((p) => <option key={p.id} value={p.data.customerCode}>{p.data.name}</option>)}</datalist>
      <Units units={s.packages} items={s.items} onChange={onChange} depth={0} />
      <div className="mt-3 flex flex-wrap gap-2"><Button small icon={Plus} onClick={() => void addPallet()}>{t('Palet ekle|Add pallet|Palette hinzufügen')}</Button><AddBox units={s.packages} items={s.items} onChange={onChange} label={t('Paletsiz kutu ekle|Add box without pallet|Packstück ohne Palette')} /></div>
    </div>
  );
}
function AddBox({ units, items, onChange, label }: { units: readonly HandlingUnit[]; items: Shipment['items']; onChange: (u: HandlingUnit[]) => void; label: string }) {
  const add = async (): Promise<void> => { const [serial] = await newSerials(1); const like = units.findLast((u) => u.kind === 'single'); onChange([...units, like ? { ...like, serial: serial!, licencePlate: undefined, children: [] } as HandlingUnit : { kind: 'single', serial: serial!, item: 0, quantity: 1, auxiliary: [], children: [] }]); };
  return <Button small look="ghost" icon={Plus} disabled={items.length === 0} onClick={() => void add()}>{label}</Button>;
}
function Units({ units, items, onChange, depth }: { units: readonly HandlingUnit[]; items: Shipment['items']; onChange: (u: HandlingUnit[]) => void; depth: number }) {
  const patch = (start: number, length: number, v: Partial<HandlingUnit>): void => onChange(units.map((u, i) => (i >= start && i < start + length ? { ...u, ...v } : u)));
  /** A pallet with one part is a master, with several it is mixed. */
  const children = (i: number, list: HandlingUnit[]): void => patch(i, 1, { children: list, kind: new Set(list.map((c) => items[c.item ?? -1]?.customerPart)).size > 1 ? 'mixed' : 'master' });
  const resize = async (start: number, length: number, to: number): Promise<void> => {
    if (to < length) { onChange(units.filter((_, i) => i < start + to || i >= start + length)); return; }
    const serials = await newSerials(Math.min(500, to - length));
    onChange([...units.slice(0, start + length), ...serials.map((serial): HandlingUnit => { const { licencePlate: _, ...u } = units[start]!; return { ...u, serial }; }), ...units.slice(start + length)]);
  };
  return (
    <ul className={clsx('flex flex-col gap-1.5', depth > 0 && 'mt-1.5 ml-2 border-l border-line-strong pl-3 sm:pl-4')}>
      {runs(units).map(([start, length]) => {
        const u = units[start]!; const I = icon[u.kind]; const item = u.item === undefined ? undefined : items[u.item]; const small = 'input py-1! min-h-7.5!';
        return (
          <li key={u.serial || start}>
            <div className="flex flex-wrap items-center gap-2">
              <I className="size-4 shrink-0 text-brand-text" />
              {u.kind === 'single' ? (<>
                <span className="inline-flex items-center rounded-md border border-line-strong"><button type="button" className="px-1.5 py-1.5 hover:bg-sunken" onClick={() => void resize(start, length, length - 1)} aria-label={t('Bir kutu azalt|One box less|Ein Packstück weniger')}><Minus className="size-3.5" /></button><span className="num min-w-7 text-center font-semibold">{length}</span><button type="button" className="px-1.5 py-1.5 hover:bg-sunken" onClick={() => void resize(start, length, length + 1)} aria-label={t('Bir kutu artır|One box more|Ein Packstück mehr')}><Plus className="size-3.5" /></button></span>
                <select className={`${small} code w-auto! max-w-52`} aria-label={t('Parça|Part|Teil')} value={u.item ?? 0} onChange={(e) => patch(start, length, { item: Number(e.target.value) })}>{items.map((x, i) => <option key={i} value={i}>{x.customerPart}</option>)}</select>
                <input className={`${small} num w-20! text-right`} inputMode="decimal" aria-label={t('Kutudaki miktar|Quantity per box|Menge je Packstück')} defaultValue={u.quantity ?? ''} key={`q${u.serial}${u.quantity}`} onBlur={(e) => { const v = Number(e.target.value.replace(',', '.')); if (v >= 0 && v !== u.quantity) patch(start, length, { quantity: v }); }} /><span className="text-muted">{item ? unitName(item.unit) : ''}</span>
              </>) : <span className="font-medium">{t(packNames[u.kind])}</span>}
              <input className={`${small} code w-32!`} list="packaging-codes" aria-label={t('Ambalaj kodu|Packaging code|Packmittelcode')} placeholder={t('Ambalaj|Packaging|Packmittel')} defaultValue={u.packagingCustomer ?? ''} key={`p${u.serial}${u.packagingCustomer ?? ''}`} onBlur={(e) => { const v = e.target.value.trim(); if (v !== (u.packagingCustomer ?? '')) patch(start, length, { packagingCustomer: v }); }} />
              <span className="code text-[0.9rem] text-muted">{u.serial}{length > 1 ? ` – ${units[start + length - 1]!.serial}` : ''}</span>{u.grossKg !== undefined && <span className="num text-[0.9rem] text-muted">{num(u.grossKg)} kg</span>}
              <Button small look="ghost" icon={Trash2} aria-label={t('Sil|Remove|Entfernen')} onClick={() => onChange(units.filter((_, i) => i < start || i >= start + length))} />
            </div>
            {u.kind !== 'single' && <div><Units units={u.children} items={items} depth={depth + 1} onChange={(list) => children(start, list)} /><div className="mt-1 ml-5"><AddBox units={u.children} items={items} onChange={(list) => children(start, list)} label={t('Kutu ekle|Add box|Packstück hinzufügen')} /></div></div>}
          </li>
        );
      })}
    </ul>
  );
}

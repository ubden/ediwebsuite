/** What the customer needs in total by each day, against what we have shipped in total. */
import { useMemo, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import { date, num, t } from '../i18n.ts';

export interface CumPoint { date: string; required: number; quantity: number }
const DAY = 86_400_000; const time = (d: string): number => Date.parse(`${d}T12:00:00Z`);
function ticks(min: number, max: number): number[] {
  const raw = (max - min) / 4 || 1; const p = 10 ** Math.floor(Math.log10(raw)); const step = [1, 2, 5, 10].map((x) => x * p).find((x) => x >= raw) ?? raw;
  const out: number[] = []; for (let v = Math.ceil(min / step) * step; v <= max; v += step) out.push(v);
  return out;
}
const short = (v: number): string => (Math.abs(v) >= 1e6 ? `${num(v / 1e6, 2)} M` : num(v, 0));

export function CumulativeChart({ points, received, shipped, today }: { points: CumPoint[]; received: number; shipped: number; today: string }) {
  const [at, setAt] = useState<number>(); const box = useRef<SVGSVGElement>(null);
  const W = 860; const H = 240; const L = 64; const R = 16; const T = 14; const B = 26;
  const g = useMemo(() => {
    const from = Math.min(time(today), ...points.map((p) => time(p.date))) - DAY; const to = Math.max(time(today), ...points.map((p) => time(p.date))) + DAY;
    const low = Math.min(received, shipped); const high = Math.max(shipped, received, ...points.map((p) => p.required)); const pad = (high - low) * 0.08 || 1;
    const x = (d: string): number => L + ((time(d) - from) / (to - from)) * (W - L - R); const y = (v: number): number => T + (1 - (v - low + pad / 2) / (high - low + pad * 1.5)) * (H - T - B);
    let path = `M${L},${y(received)}`; for (const p of points) path += `H${x(p.date).toFixed(1)}V${y(p.required).toFixed(1)}`; path += `H${W - R}`;
    const months: string[] = []; const d = new Date(from); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1); while (d.getTime() < to) { months.push(d.toISOString().slice(0, 10)); d.setUTCMonth(d.getUTCMonth() + 1); }
    return { x, y, path, ticks: ticks(low, high + pad), months: months.length > 8 ? months.filter((_, i) => i % 2 === 0) : months };
  }, [points, received, shipped, today]);
  if (points.length === 0) return null;
  const move = (e: PointerEvent): void => { const r = box.current!.getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W; let best = 0; points.forEach((p, i) => { if (Math.abs(g.x(p.date) - px) < Math.abs(g.x(points[best]!.date) - px)) best = i; }); setAt(best); };
  const p = at === undefined ? undefined : points[at]; const left = p ? (g.x(p.date) / W) * 100 : 0;
  return (
    <figure className="relative">
      <figcaption className="mb-2 flex flex-wrap gap-x-5 gap-y-1 text-muted">
        <span className="flex items-center gap-2"><span className="h-0.5 w-5 bg-chart-a" />{t('Müşterinin istediği kümülatif|Cumulative demand|Bedarfsfortschrittszahl')}</span>
        <span className="flex items-center gap-2"><span className="h-0.5 w-5 bg-chart-b" />{t('Gönderdiğimiz kümülatif|Cumulative shipped|Lieferfortschrittszahl')} <strong className="num text-ink">{num(shipped)}</strong></span>
      </figcaption>
      <svg ref={box} viewBox={`0 0 ${W} ${H}`} className="w-full touch-pan-y" role="img" aria-label={t('Kümülatif istek ve sevk grafiği, değerler aşağıdaki tabloda|Chart of cumulative demand and shipments, values are in the table below|Diagramm der Fortschrittszahlen, Werte stehen in der Tabelle')} onPointerMove={move} onPointerLeave={() => setAt(undefined)}>
        {g.ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={g.y(v)} y2={g.y(v)} stroke="var(--line)" /><text x={L - 8} y={g.y(v) + 4} textAnchor="end" fontSize="12" fill="var(--muted)" className="num">{short(v)}</text></g>)}
        {g.months.map((m) => <text key={m} x={g.x(m)} y={H - 8} textAnchor="middle" fontSize="12" fill="var(--muted)">{new Date(`${m}T12:00Z`).toLocaleDateString(document.documentElement.lang, { month: 'short', year: '2-digit' })}</text>)}
        <line x1={g.x(today)} x2={g.x(today)} y1={T} y2={H - B} stroke="var(--muted)" strokeWidth="1" /><text x={g.x(today) + 5} y={T + 9} fontSize="12" fill="var(--muted)">{t('bugün|today|heute')}</text>
        <path d={g.path} fill="none" stroke="var(--chart-a)" strokeWidth="2" strokeLinejoin="round" />
        <line x1={L} x2={W - R} y1={g.y(shipped)} y2={g.y(shipped)} stroke="var(--chart-b)" strokeWidth="2" />
        {p && <><line x1={g.x(p.date)} x2={g.x(p.date)} y1={T} y2={H - B} stroke="var(--line-strong)" /><circle cx={g.x(p.date)} cy={g.y(p.required)} r="5" fill="var(--chart-a)" stroke="var(--surface)" strokeWidth="2" /></>}
      </svg>
      {p && <div className="pointer-events-none absolute top-10 z-10 rounded-md border border-line-strong bg-surface px-3 py-2 shadow-card" style={left > 60 ? { right: `${100 - left + 1.5}%` } : { left: `${left + 1.5}%` }}>
        <p className="text-muted">{date(p.date, { weekday: true })}</p><p className="num"><strong>{num(p.required)}</strong> {t('gerekli|needed|benötigt')}</p><p className="num"><strong>{num(p.quantity)}</strong> {t('bu gün istenen|asked for this day|an diesem Tag')}</p><p className="num"><strong>{num(Math.max(0, p.required - shipped))}</strong> {t('henüz gönderilmedi|not shipped yet|noch nicht versendet')}</p></div>}
    </figure>
  );
}

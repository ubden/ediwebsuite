/** A message as a person in logistics reads it: call-off, shipment, invoice, and what partners report. */
import type { BusinessDocument, Demand, DemandSchedule, HandlingUnit, Invoice, ScheduleItem, Shipment } from '@webedi/core';
import clsx from 'clsx';
import { Box, Boxes, Layers } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { date, money, num, t } from '../i18n.ts';
import { Badge, Button, Cells } from './kit.tsx';
import type { OrderHistory, ReportLink } from '../types.ts';
import { OrderView, RemittanceView, StatusView, StockView } from './Reports.tsx';
import { demandNames, invoiceTypes, packNames, partyText, scopeNames, unitName } from './status.tsx';

export const when = (d: Pick<Demand, 'from' | 'to' | 'period' | 'time'>): string => {
  if (!d.from) return t('tarih yok|no date|ohne Datum');
  if (d.period === 'week' || d.period === 'month' || d.period === 'range') return d.to && d.to !== d.from ? `${date(d.from, { year: false })} – ${date(d.to)}` : date(d.from);
  return `${date(d.from, { weekday: true })}${d.time ? ` ${d.time}` : ''}`;
};
const demandColor: Record<Demand['type'], string> = { backlog: 'bg-err', immediate: 'bg-hot', firm: 'bg-brand', production: 'bg-brand', material: 'bg-ok', planning: 'bg-line-strong', agreement: 'bg-line-strong', rest: 'bg-line-strong' };

/** Demands as bars over time: how much and how binding. */
export function DemandBars({ demands, unit }: { demands: readonly Demand[]; unit: string }) {
  const [all, setAll] = useState(false); const max = Math.max(1, ...demands.map((d) => d.quantity)); const shown = all ? demands : demands.slice(0, 12);
  if (demands.length === 0) return <p className="text-muted">{t('Bu çağrıda talep yok.|This call-off holds no demand.|Dieser Abruf enthält keinen Bedarf.')}</p>;
  return (
    <div>
      <table className="w-full"><tbody>{shown.map((d, i) => (
        <tr key={i} className="align-middle">
          <td className="py-0.75 pr-3 whitespace-nowrap sm:w-44">{when(d)}</td><td className="py-0.75 text-muted sm:w-32 sm:pr-3 sm:whitespace-nowrap">{t(demandNames[d.type])}{d.ref ? ` ${d.ref}` : ''}</td>
          <td className="hidden py-0.75 sm:table-cell"><div className={clsx('h-2.5 rounded-xs', demandColor[d.type])} style={{ width: `${Math.max(0.5, (d.quantity / max) * 100)}%` }} /></td>
          <td className="num py-0.75 pl-3 text-right font-semibold whitespace-nowrap sm:w-28">{num(d.quantity)} <span className="font-normal text-muted">{unitName(unit)}</span></td>
        </tr>
      ))}</tbody></table>
      {demands.length > shown.length && <Button small look="ghost" className="mt-1" onClick={() => setAll(true)}>{t('{n} tarih daha|{n} more dates|{n} weitere Termine', { n: demands.length - shown.length })}</Button>}
    </div>
  );
}
function ScheduleItemView({ item: i, link }: { item: ScheduleItem; link?: string | undefined }) {
  const last = i.receipts.find((r) => !r.inTransit) ?? i.receipts[0];
  return (
    <article className="border-t border-line-strong py-4 first:border-t-0 first:pt-0">
      <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1"><h3 className="code text-[1.15rem] font-semibold whitespace-pre">{i.customerPart}</h3>{i.description && <span className="text-muted">{i.description}</span>}{link && <Link to={link} className="ml-auto text-brand-text underline underline-offset-2">{t('Çağrıyı aç|Open the call-off|Abruf öffnen')}</Link>}</div>
      <Cells className="mb-3" min={130} items={[
        ['Tesis|Plant|Werk', i.plant, 'code'], ['Boşaltma noktası|Unloading point|Abladestelle', i.unloadingPoint, 'code'], ['Çağrı no.|Call-off no.|Abrufnummer', i.callOffNo, 'code'], ['Çağrı tarihi|Call-off date|Abrufdatum', date(i.callOffDate)],
        ['Müşterinin aldığı kümülatif|Cumulative received|Eingangsfortschrittszahl', i.cumReceived === undefined ? '' : num(i.cumReceived)],
        ['Son kabul|Last receipt|Letzter Eingang', last ? `${num(last.quantity)}${last.deliveryNoteNo ? ` · ${last.deliveryNoteNo}` : ''}` : ''],
        i.cumAtReset !== undefined && ['Sıfırlama öncesi kümülatif|Cumulative before reset|Fortschrittszahl vor Nullstellung', num(i.cumAtReset)],
      ]} />
      <DemandBars demands={i.demands} unit={i.unit} />
      {i.texts.length > 0 && <p className="mt-2 text-muted">{i.texts.join(' ')}</p>}
    </article>
  );
}
function ScheduleView({ s, link }: { s: DemandSchedule; link?: ((part: string) => string | undefined) | undefined }) {
  const [all, setAll] = useState(false); const items = all ? s.items : s.items.slice(0, 20);
  return (
    <div>
      <Cells className="mb-4" items={[['Tür|Kind|Art', t(scopeNames[s.scope]!)], ['Müşteri|Customer|Kunde', partyText(s.customer)], ['Tedarikçi|Supplier|Lieferant', partyText(s.supplier)], ['Aktarım no.|Transmission no.|Übertragungsnummer', s.transmissionNo ? `${s.transmissionNoOld ? `${s.transmissionNoOld} → ` : ''}${s.transmissionNo}` : s.documentNo, 'code'], ['Tarih|Date|Datum', date(s.date)], ['Parça|Parts|Teile', num(s.items.length)]]} />
      {items.map((i, n) => <ScheduleItemView key={n} item={i} link={link?.(i.customerPart)} />)}
      {s.items.length > items.length && <Button onClick={() => setAll(true)}>{t('{n} parça daha göster|Show {n} more parts|{n} weitere Teile anzeigen', { n: s.items.length - items.length })}</Button>}
    </div>
  );
}

const packIcon = { single: Box, mixed: Layers, master: Boxes } as const;
export function PackTree({ units, items, depth = 0 }: { units: readonly HandlingUnit[]; items: Shipment['items']; depth?: number }) {
  // Equal boxes one after the other are shown as one row with a range of numbers.
  const groups: HandlingUnit[][] = [];
  for (const u of units) {
    const last = groups.at(-1)?.[0];
    if (last && u.kind === 'single' && last.kind === 'single' && last.item === u.item && last.quantity === u.quantity && last.packagingCustomer === u.packagingCustomer && last.batch === u.batch) groups.at(-1)!.push(u); else groups.push([u]);
  }
  return (
    <ul className={clsx('flex flex-col gap-1', depth > 0 && 'ml-2.5 border-l border-line-strong pl-4')}>
      {groups.map((g, i) => {
        const u = g[0]!; const I = packIcon[u.kind]; const item = u.item === undefined ? undefined : items[u.item];
        return (
          <li key={i}>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 py-0.5">
              <I className="size-4 shrink-0 text-brand-text" />
              {g.length > 1 && <span className="num font-semibold">{g.length} ×</span>}<span>{t(packNames[u.kind === 'single' && /^(?:PLT|SKD)\d\d$/.test(u.packagingCustomer ?? '') ? 'master' : u.kind])}</span>
              <span className="code font-semibold">{u.serial}{g.length > 1 ? ` – ${g.at(-1)!.serial}` : ''}</span>
              {item && <span><span className="code whitespace-pre">{item.customerPart}</span> · <span className="num">{num(u.quantity)}</span> {unitName(item.unit)}</span>}
              {u.packagingCustomer && <span className="code text-muted">{u.packagingCustomer}</span>}
              {u.grossKg !== undefined && <span className="num text-muted">{num(u.grossKg)} kg</span>}
              {u.auxiliary.map((a, n) => <Badge key={n}>{num(a.count)} × {a.customer ?? a.supplier}</Badge>)}
            </div>
            {u.children.length > 0 && <PackTree units={u.children} items={items} depth={depth + 1} />}
          </li>
        );
      })}
    </ul>
  );
}
export function ShipmentView({ s }: { s: Shipment }) {
  return (
    <div className="flex flex-col gap-4">
      <Cells items={[['Sevkiyat no.|Shipment no.|Ladungsbezugsnummer', s.shipmentNo, 'code'], ['Müşteri|Customer|Kunde', partyText(s.customer)], ['Teslim yeri|Ship to|Warenempfänger', partyText(s.shipTo)], ['Tesis / boşaltma|Plant / unloading|Werk / Abladestelle', [s.plant, s.unloadingPoint].filter(Boolean).join(' / '), 'code'],
        ['Yola çıkış|Despatch|Versand', `${date(s.despatchDate)} ${s.despatchTime}`], ['Varış|Arrival|Ankunft', s.arrivalDate ? `${date(s.arrivalDate)} ${s.arrivalTime ?? ''}` : ''], ['Nakliyeci|Carrier|Spediteur', partyText(s.carrier)], ['Plaka|Plate|Kennzeichen', [s.truckPlate, s.trailerPlate].filter(Boolean).join(' / '), 'code'], ['Brüt / net|Gross / net|Brutto / netto', s.grossKg === undefined ? '' : `${num(s.grossKg)} / ${num(s.netKg)} kg`]]} />
      <div className="overflow-x-auto"><table className="table"><thead><tr><th>{t('İrsaliye|Delivery note|Lieferschein')}</th><th>{t('Parça|Part|Teil')}</th><th className="right">{t('Miktar|Quantity|Menge')}</th><th>{t('Sipariş|Order|Bestellung')}</th><th>{t('Menşe|Origin|Ursprung')}</th></tr></thead>
        <tbody>{s.items.map((i, n) => <tr key={n}><td className="code">{i.deliveryNoteNo} / {i.itemNo}</td><td><span className="code font-semibold whitespace-pre">{i.customerPart}</span>{i.description && <span className="block text-muted">{i.description}</span>}</td><td className="num right font-semibold whitespace-nowrap">{num(i.quantity)} {unitName(i.unit)}</td><td className="code">{i.orderNo}</td><td>{i.originCountry}</td></tr>)}</tbody></table></div>
      {s.packages.length > 0 && <div><h3 className="mb-2 font-semibold">{t('Paketler|Packages|Packstücke')}</h3><PackTree units={s.packages} items={s.items} /></div>}
    </div>
  );
}
export function InvoiceView({ i }: { i: Invoice }) {
  return (
    <div className="flex flex-col gap-4">
      <Cells items={[['Tür|Kind|Art', t(i.selfBilled ? invoiceTypes[389]! : invoiceTypes[i.type] ?? i.type)], ['Fatura no.|Invoice no.|Rechnungsnummer', i.no, 'code'], ['Tarih|Date|Datum', date(i.date)], ['Vade|Due|Fällig', date(i.dueDate)], ['Müşteri|Customer|Kunde', partyText(i.customer)], ['Tedarikçi|Supplier|Lieferant', partyText(i.supplier)]]} />
      <div className="overflow-x-auto"><table className="table"><thead><tr><th className="right">#</th><th>{t('Parça|Part|Teil')}</th><th>{t('İrsaliye|Delivery note|Lieferschein')}</th><th className="right">{t('Miktar|Quantity|Menge')}</th><th className="right">{t('Fiyat|Price|Preis')}</th><th className="right">{t('Tutar|Amount|Betrag')}</th></tr></thead>
        <tbody>{i.lines.map((l) => <tr key={l.no}><td className="num right">{l.no}</td><td><span className="code font-semibold whitespace-pre">{l.customerPart}</span>{l.description && <span className="block text-muted">{l.description}</span>}</td><td className="code">{l.deliveryNoteNo}</td><td className="num right whitespace-nowrap">{num(l.quantity)} {unitName(l.unit)}</td><td className="num right whitespace-nowrap">{money(l.unitPrice, i.currency)}{l.priceBasis > 1 && <span className="text-muted"> / {num(l.priceBasis)}</span>}</td><td className="num right font-semibold whitespace-nowrap">{money(l.amount, i.currency)}</td></tr>)}
          {i.charges.map((c, n) => <tr key={`c${n}`}><td /><td colSpan={4}>{t('Ek tutar|Charge|Zuschlag')} {c.code}</td><td className="num right">{money(c.deduction ? -c.amount : c.amount, i.currency)}</td></tr>)}</tbody></table></div>
      <Totals i={i} />
    </div>
  );
}
export const Totals = ({ i }: { i: Pick<Invoice, 'net' | 'taxes' | 'gross' | 'currency'> }) => (
  <dl className="num ml-auto grid w-full max-w-xs grid-cols-2 gap-y-1">
    <dt className="text-muted">{t('Ara toplam|Net|Netto')}</dt><dd className="text-right">{money(i.net, i.currency)}</dd>
    {i.taxes.map((x, n) => <div key={n} className="contents"><dt className="text-muted">{t('Vergi %{r}|Tax {r}%|Steuer {r} %', { r: x.rate })} ({x.category})</dt><dd className="text-right">{money(x.amount, i.currency)}</dd></div>)}
    <dt className="border-t border-line-strong pt-1 font-semibold">{t('Toplam|Total|Gesamt')}</dt><dd className="border-t border-line-strong pt-1 text-right font-semibold">{money(i.gross, i.currency)}</dd>
  </dl>
);
/** What the program knows about a stored message: pages of its parts, records that belong to it, and the orders before it. */
export interface Known { link?: (part: string) => string | undefined; links?: readonly ReportLink[]; orders?: readonly OrderHistory[] }
export function BusinessView({ doc, known = {} }: { doc: BusinessDocument; known?: Known }) {
  switch (doc.kind) {
    case 'schedule': return <ScheduleView s={doc} link={known.link} />;
    case 'shipment': return <ShipmentView s={doc} />;
    case 'invoice': return <InvoiceView i={doc} />;
    case 'stock': return <StockView s={doc} link={known.link} />;
    case 'status': return <StatusView s={doc} />;
    case 'remittance': return <RemittanceView r={doc} {...(known.links ? { links: known.links } : {})} />;
    case 'order': return <OrderView o={doc} history={known.orders?.find((h) => h.orderNo === doc.orderNo)} />;
  }
}

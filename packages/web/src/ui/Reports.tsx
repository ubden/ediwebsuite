/** What partners report, as a person reads it: stock, transport status, payment and order. */
import { ediCodes, orderDifferences } from '@webedi/core';
import type { EdiReference, L10n, Order, OrderDelivery, OrderDifference, Remittance, RemittanceDeduction, StatusEvent, StatusTime, StockItem, StockReport, TransportStatus } from '@webedi/core';
import clsx from 'clsx';
import { ArrowDownToLine, ArrowUpFromLine, CircleAlert, CircleCheck, CircleDot } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { date, money, num, price, signed, t } from '../i18n.ts';
import type { InvoicePayments, OrderHistory, ReportedStock, ReportLink } from '../types.ts';
import { Badge, Button, cards, Cells } from './kit.tsx';
import type { Tone } from './kit.tsx';
import { invoiceTypes, partyText, PaymentBadge, unitName } from './status.tsx';

const code = (element: string, value: string | undefined): string => { const name = value === undefined ? undefined : ediCodes[element]?.[value]; return name ? t(name) : value ?? ''; };
const clock = (day: string | undefined, time?: string): string => [date(day), time].filter(Boolean).join(' ');
const anchor = 'text-brand-text underline underline-offset-2';
const Refs = ({ list }: { list: readonly EdiReference[] }) => list.map((r, i) => <span key={i} className="mr-3 whitespace-nowrap"><span className="text-muted">{code('1153', r.type)}</span> <span className="code">{r.no}</span></span>);
/** Long files: the first rows, the rest on demand. */
function Rows<T>({ list, children, size = 60 }: { list: readonly T[]; children: (shown: readonly T[]) => ReactNode; size?: number }) {
  const [all, setAll] = useState(false); const shown = all ? list : list.slice(0, size);
  return <>{children(shown)}{list.length > shown.length && <div className="p-3"><Button small onClick={() => setAll(true)}>{t('{n} satır daha göster|Show {n} more rows|{n} weitere Zeilen anzeigen', { n: list.length - shown.length })}</Button></div>}</>;
}

// ------------------------------------------------------------ stock

const stockTone: Record<string, Tone> = { 1: 'ok', 2: 'err', 3: 'plain', 4: 'plain', 5: 'warn' };
const StockType = ({ type }: { type: string | undefined }) => (type === undefined ? null : <Badge tone={stockTone[type] ?? 'plain'}>{code('7491', type)}</Badge>);
type Balance = { item: StockItem; row: StockItem['rows'][number] };
function Balances({ list, link, part = true }: { list: readonly Balance[]; link?: ((part: string) => string | undefined) | undefined; part?: boolean }) {
  return (
    <table ref={cards} className="table cards"><thead><tr>{part && <th>{t('Parça|Part|Teil')}</th>}<th>{t('Stok türü|Kind of stock|Bestandsart')}</th><th className="right">{t('Miktar|Quantity|Menge')}</th><th className="right">{t('Önceki rapora göre|Against report before|Gegen Vorbericht')}</th><th>{t('Yer|Place|Ort')}</th><th>{t('Zaman|Time|Zeitpunkt')}</th></tr></thead>
      <tbody>{list.map(({ item: i, row: r }, n) => { const to = link?.(i.customerPart); return (
        <tr key={n}>{part && <td>{to ? <Link to={to} className={clsx('code font-semibold whitespace-pre', anchor)}>{i.customerPart}</Link> : <span className="code font-semibold whitespace-pre">{i.customerPart}</span>}{(i.description ?? i.supplierPart) && <span className="block text-muted">{[i.supplierPart, i.description].filter(Boolean).join(' · ')}</span>}</td>}
          <td><span className="inline-flex flex-wrap items-center gap-1.5">{i.packaging ? t('Taşıma kabı|Load carrier|Ladungsträger') : code('6063', r.what)}<StockType type={r.stockType} /></span>{r.notes.length > 0 && <span className="block text-muted">{r.notes.join(' ')}</span>}</td>
          <td className="num right font-semibold whitespace-nowrap">{num(r.quantity)} <span className="font-normal text-muted">{unitName(r.unit)}</span></td><td className="num right whitespace-nowrap">{r.previous === undefined ? '' : r.quantity === r.previous ? '±0' : signed(Math.round((r.quantity - r.previous) * 1000) / 1000)}</td><td className="code">{r.place}</td><td className="num whitespace-nowrap">{clock(r.date, r.time)}</td></tr>); })}</tbody></table>
  );
}
export function StockView({ s, link }: { s: StockReport; link?: ((part: string) => string | undefined) | undefined }) {
  const rows = s.items.flatMap((item) => item.rows.map((row) => ({ item, row }))); const balances = rows.filter((r) => r.row.kind === 'balance'); const moves = rows.filter((r) => r.row.kind === 'movement');
  return (
    <div className="flex flex-col gap-5">
      <Cells items={[['Rapor no.|Report no.|Berichtsnummer', s.no, 'code'], ['Tarih|Date|Datum', date(s.date)], ['Müşteri|Customer|Kunde', partyText(s.customer)], ['Tedarikçi|Supplier|Lieferant', partyText(s.supplier)], ['Depo|Warehouse|Lager', s.warehouse ? partyText(s.warehouse) : ''], ['Parça|Parts|Teile', num(s.items.length)]]} />
      {balances.length > 0 && <section><h3 className="mb-1 font-semibold">{t('Stok|Stock|Bestand')}</h3><Rows list={balances}>{(list) => <Balances list={list} link={link} />}</Rows></section>}
      {moves.length > 0 && <section><h3 className="mb-1 font-semibold">{t('Hareketler|Movements|Bewegungen')}</h3><Rows list={moves}>{(list) => (
        <table ref={cards} className="table cards"><thead><tr><th>{t('Parça|Part|Teil')}</th><th>{t('Neden|Reason|Grund')}</th><th className="right">{t('Miktar|Quantity|Menge')}</th><th>{t('Belge|Document|Beleg')}</th><th>{t('Yer|Place|Ort')}</th><th>{t('Zaman|Time|Zeitpunkt')}</th></tr></thead>
          <tbody>{list.map(({ item: i, row: r }, n) => (
            <tr key={n}><td className="code font-semibold whitespace-pre">{i.customerPart}</td>
              <td><span className="inline-flex flex-wrap items-center gap-1.5">{r.direction === 'out' ? <ArrowUpFromLine className="size-4 text-warn" /> : r.direction === 'in' ? <ArrowDownToLine className="size-4 text-ok" /> : null}{r.reason ? code('4499', r.reason) : r.direction === 'out' ? t('Çıkış|Out|Abgang') : r.direction === 'in' ? t('Giriş|In|Zugang') : code('6063', r.what)}{r.stockType !== '1' && <StockType type={r.stockType} />}</span>{r.notes.length > 0 && <span className="block text-muted">{r.notes.join(' ')}</span>}</td>
              <td className="num right font-semibold whitespace-nowrap">{r.direction === 'out' ? '−' : r.direction === 'in' ? '+' : ''}{num(r.quantity)} <span className="font-normal text-muted">{unitName(r.unit)}</span></td><td><Refs list={r.refs} /></td><td className="code">{r.place}</td><td className="num whitespace-nowrap">{clock(r.date, r.time)}</td></tr>))}</tbody></table>)}</Rows></section>}
    </div>
  );
}
/** For the page of a call-off: what is there now, once per warehouse. */
export const ReportedStockView = ({ list }: { list: readonly ReportedStock[] }) => list.map((s) => (
  <section key={`${s.warehouse}${s.messageId}`} className="border-t border-line first:border-t-0">
    <p className="flex flex-wrap items-baseline gap-x-3 px-4 pt-3"><strong>{s.warehouse || t('Müşteri|Customer|Kunde')}</strong><Link to={`/messages/${s.messageId}`} className={anchor}>{s.source} <span className="code">{s.no}</span></Link></p>
    <Balances part={false} list={s.item.rows.filter((r) => r.kind === 'balance').map((row) => ({ item: s.item, row }))} />
  </section>
));

// ------------------------------------------------------------ transport

const timeNames: Record<StatusTime['what'], Record<StatusTime['kind'], string>> = {
  departure: { estimated: 'Tahmini çıkış|Estimated departure|Voraussichtliche Abfahrt', scheduled: 'Planlanan çıkış|Scheduled departure|Geplante Abfahrt', actual: 'Çıkış|Departure|Abfahrt' },
  arrival: { estimated: 'Tahmini varış|Estimated arrival|Voraussichtliche Ankunft', scheduled: 'Planlanan varış|Scheduled arrival|Geplante Ankunft', actual: 'Varış|Arrival|Ankunft' },
  delivery: { estimated: 'Tahmini teslim|Estimated delivery|Voraussichtliche Zustellung', scheduled: 'Planlanan teslim|Scheduled delivery|Geplante Zustellung', actual: 'Teslim|Delivery|Zustellung' },
};
/** A code of the public list can be shown in every language. Otherwise the words of the sender count. */
export const eventTitle = (e: StatusEvent): string => (e.meaning ? t(e.meaning) : e.text) || (e.code ? t('Kod {c}|Code {c}|Code {c}', { c: [e.code, e.codeList && `(${e.codeList})`].filter(Boolean).join(' ') }) : t('Durum bildirimi|Status report|Statusmeldung'));
export const EventBadge = ({ event: e }: { event: StatusEvent }) => <Badge tone={e.tone === 'bad' ? 'err' : e.tone === 'good' ? 'ok' : 'brand'} title={clock(e.date, e.time)}>{eventTitle(e)}</Badge>;
export function EventList({ list, refs = true }: { list: readonly { event: StatusEvent; messageId?: number; carrier?: string }[]; refs?: boolean }) {
  return (
    <ol className="flex flex-col gap-4">{list.map(({ event: e, messageId, carrier }, i) => {
      const I = e.tone === 'bad' ? CircleAlert : e.tone === 'good' ? CircleCheck : CircleDot; const reasons = e.reasons.map((r) => (r.meaning ? t(r.meaning) : r.text) ?? r.code).filter(Boolean);
      return (
        <li key={i} className="flex gap-2.5"><I className={clsx('mt-0.5 size-4.5 shrink-0', e.tone === 'bad' ? 'text-err' : e.tone === 'good' ? 'text-ok' : 'text-brand-text')} />
          <div className="min-w-0">
            <p><span className="font-semibold">{eventTitle(e)}</span>{reasons.length > 0 && <span className={e.tone === 'bad' ? 'text-err' : undefined}> · {reasons.join(', ')}</span>}</p>
            <p className="text-muted"><span className="num">{clock(e.date, e.time)}</span>{e.place && ` · ${e.place}`}</p>
            {e.meaning && e.text && <p>{e.text}</p>}{e.notes.map((x, n) => <p key={n}>{x}</p>)}
            {e.times.map((x, n) => <p key={n}>{t(timeNames[x.what][x.kind])}: <span className="num font-medium">{clock(x.date, x.time)}</span>{x.place && ` · ${x.place}`}</p>)}
            {(e.mode ?? e.vehicle ?? e.journey ?? e.carrier ?? e.packages ?? e.equipment[0]) !== undefined && <p className="text-muted">{[code('8067', e.mode), e.vehicle, e.journey, e.carrier !== carrier && e.carrier, e.equipment.join(', '), e.packages !== undefined && t('{n} paket|{n} {n?package:packages}|{n} {n?Packstück:Packstücke}', { n: e.packages })].filter(Boolean).join(' · ')}</p>}
            {refs && e.refs.length > 0 && <p><Refs list={e.refs} /></p>}
            {messageId !== undefined && <p><Link to={`/messages/${messageId}`} className={anchor}>{t('Mesajı aç|Open message|Nachricht öffnen')}</Link></p>}
          </div></li>);
    })}</ol>
  );
}
export const StatusView = ({ s }: { s: TransportStatus }) => (
  <div className="flex flex-col gap-5">
    <Cells items={[['Bildirim no.|Report no.|Meldungsnummer', s.no, 'code'], ['Tarih|Date|Datum', date(s.date)], ['Nakliyeci|Carrier|Spediteur', partyText(s.carrier)], ['Gönderici|Consignor|Versender', partyText(s.supplier)], ['Alıcı|Consignee|Empfänger', partyText(s.customer)], ...s.refs.map((r): [L10n | string, string, 'code'] => [ediCodes['1153']?.[r.type] ?? r.type, r.no, 'code'])]} />
    <Rows list={s.events} size={40}>{(list) => <EventList list={list.map((event) => ({ event, ...(s.carrier.name ? { carrier: s.carrier.name } : {}) }))} />}</Rows>
  </div>
);

// ------------------------------------------------------------ payment

const Deductions = ({ list, currency }: { list: readonly RemittanceDeduction[]; currency: string }) => list.length > 0 && (
  <ul className="text-warn">{list.map((x, i) => <li key={i}>{[x.code && code('4465', x.code), x.part, x.text].filter(Boolean).join(', ') || t('Neden belirtilmemiş|No reason given|Ohne Angabe von Gründen')}{x.amount !== undefined && <span className="num whitespace-nowrap"> ({money(x.amount, currency)})</span>}{x.ref && <span className="code"> {x.ref}</span>}</li>)}</ul>
);
export function RemittanceView({ r, links = [] }: { r: Remittance; links?: readonly ReportLink[] }) {
  const to = new Map(links.filter((l) => l.kind === 'invoice' && l.no).map((l) => [l.no!, `/invoices/${l.id}`]));
  return (
    <div className="flex flex-col gap-5">
      <Cells items={[['Ödeme bildirimi no.|Payment advice no.|Avisnummer', r.no, 'code'], ['Tarih|Date|Datum', date(r.date)], ['Ödenen tutar|Amount paid|Zahlbetrag', money(r.paid, r.currency)], ['Valör|Value date|Wertstellung', date(r.valueDate)], ['Ödeme referansı|Payment reference|Zahlungsreferenz', r.paymentRef, 'code'], ['Müşteri|Customer|Kunde', partyText(r.customer)], ['Tedarikçi|Supplier|Lieferant', partyText(r.supplier)], r.account !== undefined && ['Hesap|Account|Konto', [r.account, r.bank].filter(Boolean).join(' · '), 'code']]} />
      <div className="overflow-x-auto"><Rows list={r.documents}>{(list) => (
        <table ref={cards} className="table cards"><thead><tr><th>{t('Belge|Document|Beleg')}</th><th>{t('Tarih|Date|Datum')}</th><th className="right">{t('Belge tutarı|Document amount|Belegbetrag')}</th><th className="right">{t('İskonto|Discount|Skonto')}</th><th>{t('Kesinti|Deduction|Abzug')}</th><th className="right">{t('Ödenen|Paid|Gezahlt')}</th></tr></thead>
          <tbody>{list.map((d, i) => { const no = d.invoiceNo ?? d.no; const url = to.get(no); return (
            <tr key={i}><td>{url ? <Link to={url} className={clsx('code font-semibold', anchor)}>{no}</Link> : <span className="code font-semibold">{no}</span>}<span className="block text-muted">{invoiceTypes[d.type] ? t(invoiceTypes[d.type]!) : code('1001', d.type)}{d.no !== no && <> · {t('müşteride|at customer|beim Kunden')} <span className="code">{d.no}</span></>}</span>{d.notes.map((x, n) => <span key={n} className="block text-muted">{x}</span>)}</td>
              <td className="num whitespace-nowrap">{date(d.date)}</td><td className="num right whitespace-nowrap">{d.original === undefined ? '' : money(d.original, r.currency)}</td><td className="num right whitespace-nowrap">{d.discount ? money(d.discount, r.currency) : ''}</td><td><Deductions list={d.deductions} currency={r.currency} /></td><td className="num right font-semibold whitespace-nowrap">{money(d.paid, r.currency)}</td></tr>); })}</tbody></table>)}</Rows></div>
      <dl className="num ml-auto grid w-full max-w-xs grid-cols-2 gap-y-1">
        {r.original !== undefined && <><dt className="text-muted">{t('Belgelerin toplamı|Documents in total|Belege gesamt')}</dt><dd className="text-right">{money(r.original, r.currency)}</dd></>}
        {r.discount !== undefined && <><dt className="text-muted">{t('İskonto|Discount|Skonto')}</dt><dd className="text-right">{money(r.discount, r.currency)}</dd></>}
        <dt className="border-t border-line-strong pt-1 font-semibold">{t('Ödenen|Paid|Gezahlt')}</dt><dd className="border-t border-line-strong pt-1 text-right font-semibold">{money(r.paid, r.currency)}</dd>
      </dl>
      {r.notes.length > 0 && <p className="text-muted">{r.notes.join(' ')}</p>}
    </div>
  );
}
/** For the page of an invoice: what the payment advices leave of it. */
export function PaymentSummary({ p, gross, currency }: { p: InvoicePayments; gross: number; currency: string }) {
  const rows: [string, number, string?][] = [['Fatura|Invoice|Rechnung', gross], ...(p.discount ? [['İskonto|Discount|Skonto', -p.discount] as [string, number]] : []), ...(p.deducted ? [['Kesinti|Deductions|Abzüge', -p.deducted, 'text-warn'] as [string, number, string]] : []), ['Ödenen|Paid|Gezahlt', -p.paid]];
  return (
    <div className="flex flex-col gap-3">
      <p><PaymentBadge state={p.state} /></p>
      <dl className="num grid grid-cols-2 gap-y-1">{rows.map(([label, v, tone]) => <div key={label} className="contents"><dt className="text-muted">{t(label)}</dt><dd className={clsx('text-right', tone)}>{money(v, currency)}</dd></div>)}
        <dt className="border-t border-line-strong pt-1 font-semibold">{t('Açık|Open|Offen')}</dt><dd className={clsx('border-t border-line-strong pt-1 text-right font-semibold', p.rest !== 0 && 'text-err')}>{money(p.rest, currency)}</dd></dl>
      <ul className="flex flex-col gap-2 border-t border-line pt-3">{p.payments.map((x, i) => (
        <li key={i}><Link to={`/messages/${x.messageId}`} className={anchor}>{t('Ödeme bildirimi|Payment advice|Zahlungsavis')} <span className="code">{x.no}</span></Link><span className="num block text-muted">{[date(x.valueDate ?? x.date), money(x.document.paid, x.currency), x.paymentRef].filter(Boolean).join(' · ')}</span><Deductions list={x.document.deductions} currency={x.currency} /></li>))}</ul>
      <p className="text-muted">{t('Müşterinin bildirimine göredir. Paranın hesaba geçtiğini göstermez.|As announced by the customer. It does not show that the money has arrived.|Laut Meldung des Kunden. Ob das Geld eingegangen ist, zeigt sie nicht.')}</p>
    </div>
  );
}

// ------------------------------------------------------------ order

const steps: Record<Order['step'], string> = { order: 'Sipariş|Order|Bestellung', change: 'Sipariş değişikliği|Order change|Bestelländerung', answer: 'Sipariş yanıtı|Answer to the order|Antwort auf die Bestellung' };
const differences: Record<Exclude<OrderDifference['status'], 'unknown'>, [Tone, string]> = { added: ['ok', 'Eklendi|Added|Hinzugefügt'], deleted: ['err', 'Silindi|Deleted|Gelöscht'], changed: ['warn', 'Değişti|Changed|Geändert'], same: ['plain', 'Aynı|Unchanged|Unverändert'] };
const actionTone: Record<string, Tone> = { 1: 'ok', 2: 'err', 3: 'warn', 5: 'ok', 6: 'warn', 7: 'err' };
const datesText = (list: readonly OrderDelivery[]): string => list.map((d) => [list.length > 1 && d.quantity !== undefined ? num(d.quantity) : '', date(d.date), d.place].filter(Boolean).join(' · ')).join('\n');
const Changed = ({ old, now }: { old: string | undefined; now: string }) => <span className="whitespace-pre-line">{old !== undefined && old !== '' && old !== now && <s className="block font-normal text-muted">{old}</s>}{now}</span>;
export function OrderView({ o, history }: { o: Order; history?: OrderHistory | undefined }) {
  const change = o.step === 'change'; const list: OrderDifference[] = change ? orderDifferences(history?.before ?? [], o) : o.lines.map((line) => ({ line, status: 'unknown' })); const badges = change || o.lines.some((x) => x.action); const answered = o.lines.some((x) => x.confirmed !== undefined);
  const priceOf = (x: Order['lines'][number]): string => (x.price === undefined ? '' : `${price(x.price)} ${o.currency ?? ''}${x.priceBasis && x.priceBasis !== 1 ? ` / ${num(x.priceBasis)}` : ''}`.trim()); const quantity = (x: Order['lines'][number]): string => (x.quantity === undefined ? '' : `${num(x.quantity)} ${unitName(x.unit)}`);
  return (
    <div className="flex flex-col gap-5">
      <Cells items={[['Tür|Kind|Art', t(steps[o.step])], ['Sipariş no.|Order no.|Bestellnummer', o.orderNo, 'code'], o.no !== o.orderNo && ['Belge no.|Document no.|Belegnummer', o.no, 'code'], ['Tarih|Date|Datum', date(o.date)], o.function !== undefined && o.function !== '9' && ['İşlem|Action|Vorgang', code('1225', o.function)], ['Müşteri|Customer|Kunde', partyText(o.customer)], ['Tedarikçi|Supplier|Lieferant', partyText(o.supplier)], ['Teslim yeri|Ship to|Warenempfänger', o.shipTo ? partyText(o.shipTo) : ''], o.total !== undefined && ['Toplam|Total|Gesamt', money(o.total, o.currency ?? 'EUR')]]} />
      <Rows list={list}>{(shown) => (
        <table ref={cards} className="table cards"><thead><tr><th>{t('Satır|Line|Position')}</th><th>{t('Parça|Part|Teil')}</th>{badges && <th>{t('Durum|Status|Status')}</th>}<th className="right">{t('Miktar|Quantity|Menge')}</th>{answered && <th className="right">{t('Onaylanan|Confirmed|Bestätigt')}</th>}<th className="right">{t('Teslim tarihi|Delivery date|Liefertermin')}</th><th className="right">{t('Fiyat|Price|Preis')}</th></tr></thead>
          <tbody>{shown.map(({ line: x, before: b, status }, i) => (
            <tr key={i} className={status === 'deleted' ? 'text-muted line-through' : undefined}><td className="num">{x.no}</td><td><span className="code font-semibold whitespace-pre">{x.customerPart}</span>{(x.supplierPart ?? x.description) && <span className="block text-muted">{[x.supplierPart, x.description].filter(Boolean).join(' · ')}</span>}{x.notes.map((note, n) => <span key={n} className="block text-muted">{note}</span>)}</td>
              {badges && <td>{status !== 'unknown' ? <Badge tone={differences[status][0]}>{t(differences[status][1])}</Badge> : x.action && <Badge tone={actionTone[x.action] ?? 'plain'}>{code('1229', x.action)}</Badge>}</td>}
              <td className="num right font-semibold"><Changed old={b && quantity(b)} now={quantity(x)} /></td>{answered && <td className="num right font-semibold">{x.confirmed === undefined ? '' : num(x.confirmed)}</td>}<td className="num right"><Changed old={b && datesText(b.deliveries)} now={datesText(x.deliveries)} /></td><td className="num right"><Changed old={b && priceOf(b)} now={priceOf(x)} /></td></tr>))}</tbody></table>)}</Rows>
      {o.notes.length > 0 && <p className="text-muted">{o.notes.join(' ')}</p>}
    </div>
  );
}

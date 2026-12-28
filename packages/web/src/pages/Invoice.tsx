import { invoiceTotals, lineAmount } from '@webedi/core';
import type { Invoice, InvoiceCharge, InvoiceLine, MatchLine } from '@webedi/core';
import clsx from 'clsx';
import { Check, EllipsisVertical, Eye, Plus, Save, Send, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, useAction, useApi, useRole } from '../api.ts';
import { date, money, num, price, t } from '../i18n.ts';
import type { InvoiceDetail } from '../types.ts';
import { InvoiceView, Totals } from '../ui/Business.tsx';
import { Badge, Button, Card, Confirm, Dialog, Issues, LinkButton, Load, Menu, Notice, Page, SaveBar, TypePlate } from '../ui/kit.tsx';
import type { Tone } from '../ui/kit.tsx';
import { PaymentSummary } from '../ui/Reports.tsx';
import { InvoiceState, invoiceTypes, MessageState, unitName } from '../ui/status.tsx';
import { EdiDialog, In } from './Shipment.tsx';

const categories: [string, string][] = [['S', 'Vergili|Standard rate|Steuerpflichtig'], ['G', 'İhracat|Export|Ausfuhr'], ['K', 'AB içi teslim|Intra-community supply|Innergemeinschaftliche Lieferung'], ['E', 'Muaf|Exempt|Steuerfrei'], ['Z', 'Sıfır oran|Zero rate|Nullsatz'], ['AE', 'Ters vergilendirme|Reverse charge|Reverse Charge'], ['O', 'Vergi kapsamı dışı|Outside scope|Nicht steuerbar']];
const chargeCodes: [string, string][] = [['FC', 'Nakliye|Freight|Fracht'], ['PC', 'Ambalaj|Packing|Verpackung'], ['IN', 'Sigorta|Insurance|Versicherung'], ['DI', 'İskonto|Discount|Rabatt'], ['ABL', 'Ek hizmet|Additional service|Zusatzleistung']];
const number = (v: string): number => Number(v.replace(',', '.')) || 0;
const later = (day: string, days: number): string => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const small = 'input min-w-0 py-1!';
const NumberIn = ({ label, value, onChange, bad, className }: { label: string; value: number; onChange: (v: number) => void; bad?: boolean; className?: string }) => <input className={clsx(small, 'num text-right', className)} inputMode="decimal" aria-label={label} aria-invalid={bad} key={value} defaultValue={String(value).replace('.', ',')} onBlur={(e) => { const v = number(e.target.value); if (v !== value) onChange(v); }} />;
const Category = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => <select className={clsx(small, 'max-w-34')} aria-label={t('Vergi türü|Tax category|Steuerart')} value={value} onChange={(e) => onChange(e.target.value)}>{categories.map(([v, l]) => <option key={v} value={v}>{v} · {t(l)}</option>)}</select>;

const matchNames: Record<MatchLine['status'], [Tone, string]> = {
  ok: ['ok', 'Uyuyor|Matches|Stimmt überein'], quantity: ['err', 'Miktar farklı|Quantity differs|Menge weicht ab'], price: ['err', 'Fiyat farklı|Price differs|Preis weicht ab'], 'missing-shipment': ['warn', 'Sevkiyat bulunamadı|No shipment found|Keine Sendung gefunden'], 'missing-note': ['warn', 'İrsaliye no. yok|No delivery note number|Keine Lieferscheinnummer'],
};
function Match({ d }: { d: InvoiceDetail }) {
  const bad = d.match.filter((m) => m.status !== 'ok'); const sum = bad.reduce((n, m) => n + m.difference, 0); const cur = d.data.currency;
  return (
    <Card flush title={t('Sevkiyatlarla karşılaştırma|Compared with your shipments|Abgleich mit Ihren Sendungen')} actions={bad.length === 0 ? <Badge tone="ok">{t('Fark yok|No differences|Keine Abweichungen')}</Badge> : <span className="num">{t('{n} satırda fark, toplam {sum}|{n} {n?line:lines} with differences, total {sum}|{n} {n?Position:Positionen} mit Abweichung, gesamt {sum}', { n: bad.length, sum: money(sum, cur) })}</span>}>
      <table className="table min-w-200"><thead><tr><th>{t('Parça|Part|Teil')}</th><th>{t('İrsaliye|Delivery note|Lieferschein')}</th><th className="right">{t('Faturada|Invoiced|Berechnet')}</th><th className="right">{t('Gönderdiğimiz|We shipped|Geliefert')}</th><th className="right">{t('Fiyat|Price|Preis')}</th><th className="right">{t('Anlaşılan|Agreed|Vereinbart')}</th><th className="right">{t('Fark|Difference|Differenz')}</th><th /></tr></thead>
        <tbody>{d.match.map((m, i) => (
          <tr key={i}><td className="code font-semibold whitespace-pre">{m.line.customerPart}</td><td className="code">{m.line.deliveryNoteNo ?? '–'}</td><td className="num right">{num(m.line.quantity)}</td><td className={clsx('num right', m.status === 'quantity' && 'font-semibold text-err')}>{num(m.shippedQuantity)}</td>
            <td className="num right">{price(m.line.unitPrice / m.line.priceBasis)}</td><td className={clsx('num right', m.status === 'price' && 'font-semibold text-err')}>{price(m.agreedPrice)}</td><td className="num right">{m.difference === 0 ? '–' : money(m.difference, cur)}</td><td><Badge tone={matchNames[m.status][0]}>{t(matchNames[m.status][1])}</Badge></td></tr>
        ))}</tbody></table>
    </Card>
  );
}

export function InvoicePage() { const { id } = useParams(); const q = useApi<InvoiceDetail>(`/api/invoices/${id}`); return <Load query={q}>{(d) => <Loaded key={d.id} d={d} />}</Load>; }
function Loaded({ d }: { d: InvoiceDetail }) {
  const { operator } = useRole(); const go = useNavigate(); const url = `/api/invoices/${d.id}`; const draft = d.direction === 'out' && d.status === 'draft' && operator;
  const [i, setI] = useState(d.data); const [base, setBase] = useState(d.data); const [preview, setPreview] = useState(false); const [remove, setRemove] = useState(false); const dirty = JSON.stringify(i) !== JSON.stringify(base);
  useEffect(() => { setBase(d.data); setI((old) => (JSON.stringify(old) === JSON.stringify(base) ? d.data : old)); }, [d.data]);
  const take = (r: InvoiceDetail): void => { setBase(r.data); setI(r.data); };
  const set = (v: Partial<Invoice>): void => setI((o) => { const n = { ...o, ...v }; return { ...n, ...invoiceTotals(n) }; });
  const line = (k: number, v: Partial<InvoiceLine>): void => set({ lines: i.lines.map((l, x) => { if (x !== k) return l; const n = { ...l, ...v }; return { ...n, amount: lineAmount(n) }; }) });
  const charge = (k: number, v: Partial<InvoiceCharge>): void => set({ charges: i.charges.map((c, x) => (x === k ? { ...c, ...v } : c)) });
  const save = useAction(() => api.put<InvoiceDetail>(url, i), { then: take, done: 'Kaydedildi.|Saved.|Gespeichert.' });
  const send = useAction(async () => { if (dirty) take(await api.put<InvoiceDetail>(url, i)); await api.post(`${url}/send`); }, { done: 'Fatura gönderiliyor.|The invoice is on its way.|Die Rechnung wird übertragen.' });
  const drop = useAction(() => api.delete(url), { then: () => void go('/invoices') }); const checked = useAction((v: boolean) => api.post(`${url}/checked`, { checked: v }));
  const errors = d.issues.filter((x) => x.severity === 'error').length; const bad = (f: string): boolean => !dirty && d.issues.some((x) => x.field === f && x.severity === 'error'); const noFormat = d.invoiceFormat === 'none'; const first = i.lines[0];
  return (
    <Page wide back={d.direction === 'in' ? '/invoices?direction=in' : '/invoices'} tab={d.invoiceNo} title={<span className="flex flex-wrap items-center gap-2.5">{t('Fatura|Invoice|Rechnung')} <span className="code">{d.invoiceNo}</span><InvoiceState status={d.status} /></span>}
      sub={<>{d.partnerId ? <Link className="hover:underline" to={`/partners/${d.partnerId}`}>{d.partnerName}</Link> : d.partnerName}{d.shipments.map((s) => <span key={s.id}> · <Link className="code hover:underline" to={`/shipments/${s.id}`}>{s.shipmentNo}</Link></span>)}</>}
      actions={operator && <>
        {draft && <Confirm look="primary" trigger={<Button look="primary" icon={Send} busy={send.isPending} disabled={noFormat || (!dirty && errors > 0)}>{t('Gönder|Send|Senden')}</Button>} title={t('Fatura gönderilsin mi?|Send the invoice?|Rechnung senden?')} text={t('{no} numaralı fatura, {sum}, {to} firmasına INVOIC mesajı olarak gider. Sonra değiştirilemez.|Invoice {no} over {sum} goes to {to} as an INVOIC message. It cannot be changed afterwards.|Rechnung {no} über {sum} geht als INVOIC-Nachricht an {to}. Danach ist sie nicht mehr änderbar.', { no: i.no, sum: money(i.gross, i.currency), to: d.partnerName ?? '' })} action={t('Gönder|Send|Senden')} onConfirm={() => send.mutate()} />}
        {draft && <Menu trigger={<Button icon={EllipsisVertical} aria-label={t('Diğer işlemler|More actions|Weitere Aktionen')} />} items={[{ label: t('Taslağı sil|Delete draft|Entwurf löschen'), icon: Trash2, danger: true, onSelect: () => setRemove(true) }]} />}
        {d.direction === 'in' && (d.status === 'checked' ? <Button onClick={() => checked.mutate(false)}>{t('Yeniden aç|Reopen|Wieder öffnen')}</Button> : <Button look="primary" icon={Check} busy={checked.isPending} onClick={() => checked.mutate(true)}>{t('Kontrol edildi|Mark as checked|Als geprüft markieren')}</Button>)}
      </>}>
      <div className="grid gap-5 xl:grid-cols-[1fr_22rem]">
        <div className="flex min-w-0 flex-col gap-5">
          {d.direction === 'in' && d.match.length > 0 && <Match d={d} />}
          {!draft ? <Card><InvoiceView i={d.data} /></Card> : (<>
            <Card><div className="grid gap-x-4 gap-y-3.5 sm:grid-cols-2 lg:grid-cols-3">
              <label className="block"><span className="mb-1 block font-medium">{t('Tür|Kind|Art')}</span><select className="input" value={i.type} onChange={(e) => set({ type: e.target.value })}>{['380', '381', '383'].map((v) => <option key={v} value={v}>{t(invoiceTypes[v]!)}</option>)}</select></label>
              <In code label="Fatura no.|Invoice no.|Rechnungsnummer" value={i.no} onChange={(v) => set({ no: v })} /><In type="date" label="Tarih|Date|Datum" value={i.date} onChange={(v) => set({ date: v, ...(v && i.paymentDays !== undefined ? { dueDate: later(v, i.paymentDays) } : {}) })} />
              <In label="Ödeme süresi (gün)|Payment term (days)|Zahlungsziel (Tage)" value={i.paymentDays?.toString()} onChange={(v) => { const { paymentDays: _, ...rest } = i; const days = Math.min(720, Math.round(number(v))); setI(v === '' ? rest : { ...rest, paymentDays: days, dueDate: later(i.date, days) }); }} /><In type="date" label="Vade|Due date|Fällig am" value={i.dueDate} onChange={(v) => { const { dueDate: _, ...rest } = i; setI(v ? { ...rest, dueDate: v } : rest); }} />
              <In code label="Para birimi|Currency|Währung" value={i.currency} onChange={(v) => set({ currency: v.toUpperCase().slice(0, 3) })} />
              {!base.supplier.vatId && <In code label="Bizim KDV numaramız|Our VAT number|Unsere USt-IdNr." value={i.supplier.vatId} bad={bad('supplier.vatId')} onChange={(v) => set({ supplier: { ...i.supplier, vatId: v } })} />}
            </div></Card>
            <Card flush title={t('Satırlar|Lines|Positionen')}>
              <table className="table min-w-180"><thead><tr><th>{t('Parça|Part|Teil')}</th><th className="right w-24">{t('Miktar|Quantity|Menge')}</th><th className="right w-24">{t('Fiyat|Price|Preis')}</th><th className="right w-20">{t('… adet için|per … units|je … Stück')}</th><th className="right w-20">{t('Vergi %|Tax %|Steuer %')}</th><th className="w-34">{t('Vergi türü|Tax category|Steuerart')}</th><th className="right">{t('Tutar|Amount|Betrag')}</th><th className="w-10" /></tr></thead>
                <tbody>{i.lines.map((l, k) => (
                  <tr key={k}><td><span className="code font-semibold whitespace-pre">{l.customerPart}</span><span className="block text-muted">{l.description}{l.deliveryNoteNo && <> · <span className="code">{l.deliveryNoteNo}</span> {date(l.deliveryNoteDate)}</>}</span></td>
                    <td className="right"><NumberIn label={t('Miktar|Quantity|Menge')} value={l.quantity} onChange={(v) => line(k, { quantity: v })} /><span className="text-muted">{unitName(l.unit)}</span></td><td><NumberIn label={t('Fiyat|Price|Preis')} bad={l.unitPrice <= 0} value={l.unitPrice} onChange={(v) => line(k, { unitPrice: v })} /></td><td><NumberIn label={t('Fiyat birimi|Price unit|Preiseinheit')} value={l.priceBasis} onChange={(v) => line(k, { priceBasis: v > 0 ? v : 1 })} /></td>
                    <td><NumberIn label={t('Vergi %|Tax %|Steuer %')} value={l.taxRate} onChange={(v) => line(k, { taxRate: v })} /></td><td><Category value={l.taxCategory} onChange={(v) => line(k, { taxCategory: v })} /></td><td className="num right pt-3! font-semibold whitespace-nowrap">{money(l.amount, i.currency)}</td>
                    <td><Button small look="ghost" icon={Trash2} aria-label={t('Satırı sil|Remove line|Position entfernen')} onClick={() => set({ lines: i.lines.filter((_, x) => x !== k).map((x, n) => ({ ...x, no: n + 1 })) })} /></td></tr>
                ))}{i.charges.map((c, k) => (
                  <tr key={`c${k}`}><td colSpan={2}><span className="flex items-center gap-2"><select className={clsx(small, 'max-w-48')} aria-label={t('Ek tutar türü|Kind of charge|Zuschlagsart')} value={c.code} onChange={(e) => charge(k, { code: e.target.value, deduction: e.target.value === 'DI' })}>{chargeCodes.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}</select><label className="flex items-center gap-1.5 text-muted"><input type="checkbox" className="check" checked={c.deduction === true} onChange={(e) => charge(k, { deduction: e.target.checked })} />{t('Düşülür|Deducted|Abzug')}</label></span></td>
                    <td><NumberIn label={t('Tutar|Amount|Betrag')} value={c.amount} onChange={(v) => charge(k, { amount: Math.round(v * 100) / 100 })} /></td><td /><td><NumberIn label={t('Vergi %|Tax %|Steuer %')} value={c.taxRate} onChange={(v) => charge(k, { taxRate: v })} /></td><td><Category value={c.taxCategory} onChange={(v) => charge(k, { taxCategory: v })} /></td><td className="num right pt-3! font-semibold">{money(c.deduction ? -c.amount : c.amount, i.currency)}</td>
                    <td><Button small look="ghost" icon={Trash2} aria-label={t('Ek tutarı sil|Remove charge|Zuschlag entfernen')} onClick={() => set({ charges: i.charges.filter((_, x) => x !== k) })} /></td></tr>
                ))}</tbody></table>
              <div className="flex flex-wrap items-start gap-4 p-4"><Button small icon={Plus} onClick={() => set({ charges: [...i.charges, { code: 'FC', amount: 0, taxRate: first?.taxRate ?? 0, taxCategory: first?.taxCategory ?? 'S' }] })}>{t('Nakliye ya da ek tutar|Freight or other charge|Fracht oder Zuschlag')}</Button><Totals i={i} /></div>
            </Card>
            <Card title={t('Faturadaki metin|Text on the invoice|Text auf der Rechnung')}><textarea className="input min-h-20" aria-label={t('Faturadaki metin|Text on the invoice|Text auf der Rechnung')} placeholder={t('Örneğin vergi istisnası açıklaması|For example the reason for tax exemption|Zum Beispiel der Grund der Steuerbefreiung')} value={i.texts.join('\n')} onChange={(e) => set({ texts: e.target.value === '' ? [] : e.target.value.split('\n') })} /></Card>
          </>)}
        </div>
        <aside className="flex flex-col gap-5">
          {(draft || d.direction === 'in') && <Card title={d.direction === 'in' ? t('Hesap kontrolü|Calculation check|Rechnerische Prüfung') : t('Göndermeden önce kontrol|Check before sending|Prüfung vor dem Versand')} className={clsx(!dirty && errors > 0 && 'border-err')}>{dirty ? <p className="text-muted">{t('Kaydettiğinizde yeniden kontrol edilir.|It is checked again when you save.|Nach dem Speichern wird erneut geprüft.')}</p> : d.issues.length === 0 ? <Notice tone="ok">{t('Her şey tamam.|Everything is in order.|Alles in Ordnung.')}</Notice> : <Issues list={d.issues} />}</Card>}
          {d.payment && <Card title={t('Ödeme|Payment|Zahlung')}><PaymentSummary p={d.payment} gross={d.gross} currency={d.currency} /></Card>}
          {d.direction === 'out' && <Card title={t('Fatura mesajı|Invoice message|Rechnungsnachricht')}>
            {noFormat ? <><p className="mb-3">{t('Bu müşteri için fatura mesajı seçilmemiş.|No invoice message is set for this customer.|Für diesen Kunden ist keine Rechnungsnachricht eingestellt.')}</p>{d.partnerId && <LinkButton to={`/partners/${d.partnerId}`}>{t('Ortak ayarını aç|Open partner settings|Partnereinstellung öffnen')}</LinkButton>}</>
              : <><p className="flex flex-wrap items-center gap-2"><TypePlate>{d.invoiceFormat.startsWith('x12') ? '810' : 'INVOIC'}</TypePlate>{d.invoiceFormat.startsWith('x12') ? 'ANSI X12' : `D.${d.invoiceFormat.slice(7)}`}{d.messageStatus && <MessageState status={d.messageStatus} />}</p><div className="mt-3">{d.messageId ? <LinkButton icon={Eye} to={`/messages/${d.messageId}`}>{t('Mesajı aç|Open message|Nachricht öffnen')}</LinkButton> : <Button icon={Eye} disabled={dirty} onClick={() => setPreview(true)}>{t('Mesajı önizle|Preview message|Nachricht ansehen')}</Button>}</div></>}
            <p className="mt-3 text-muted">{t('Bu bir EDI mesajıdır. Yasal e-Fatura yerine geçmez.|This is an EDI message. It does not replace a legally required e-invoice.|Dies ist eine EDI-Nachricht. Sie ersetzt keine gesetzlich vorgeschriebene E-Rechnung.')}</p>
          </Card>}
          {d.direction === 'in' && d.messageId && <Card title={t('Kaynak|Source|Quelle')}><LinkButton icon={Eye} to={`/messages/${d.messageId}`}>{t('Mesajı aç|Open message|Nachricht öffnen')}</LinkButton></Card>}
        </aside>
      </div>
      {draft && dirty && <SaveBar><span className="mr-auto text-muted">{t('Kaydedilmemiş değişiklikler var.|There are unsaved changes.|Es gibt ungespeicherte Änderungen.')}</span><Button onClick={() => setI(base)}>{t('Geri al|Discard|Verwerfen')}</Button><Button look="primary" icon={Save} busy={save.isPending} onClick={() => save.mutate()}>{t('Kaydet|Save|Speichern')}</Button></SaveBar>}
      <EdiDialog url={preview ? `${url}/edi` : undefined} onClose={() => setPreview(false)} />
      <Dialog open={remove} onClose={() => setRemove(false)} title={t('Taslak silinsin mi?|Delete the draft?|Entwurf löschen?')} footer={<><Button onClick={() => setRemove(false)}>{t('Vazgeç|Cancel|Abbrechen')}</Button><Button look="danger" busy={drop.isPending} onClick={() => drop.mutate()}>{t('Sil|Delete|Löschen')}</Button></>}>{t('Sevkiyatlar yeniden faturalanabilir. Fatura numarası yeniden kullanılmaz.|The shipments can be invoiced again. The invoice number is not used again.|Die Sendungen können erneut berechnet werden. Die Rechnungsnummer wird nicht erneut vergeben.')}</Dialog>
    </Page>
  );
}

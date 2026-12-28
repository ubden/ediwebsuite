import { ReceiptText } from 'lucide-react';
import { useNavigate } from 'react-router';
import { useApi } from '../api.ts';
import { date, money, t } from '../i18n.ts';
import type { InvoiceListItem } from '../types.ts';
import { Card, cards, Choice, Empty, LinkButton, Load, Page, SearchBox } from '../ui/kit.tsx';
import { InvoiceState, MessageState, PaymentBadge } from '../ui/status.tsx';
import { useFilters } from '../ui/useQueryState.ts';

export function InvoicesPage() {
  const [get, set] = useFilters(); const go = useNavigate(); const direction = get('direction') || 'out';
  const q = useApi<InvoiceListItem[]>(`/api/invoices?${new URLSearchParams({ direction, ...(get('q') ? { q: get('q') } : {}) })}`);
  return (
    <Page wide title={t('Faturalar|Invoices|Rechnungen')} actions={<LinkButton to="/shipments?status=sent" icon={ReceiptText}>{t('Sevkiyattan hazırla|Prepare from shipments|Aus Sendungen erstellen')}</LinkButton>}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchBox value={get('q')} onChange={(v) => set({ q: v })} placeholder={t('Fatura, parça, müşteri ara|Search invoice, part, customer|Rechnung, Teil, Kunde suchen')} />
        <Choice label={t('Yön|Direction|Richtung')} value={direction} onChange={(v) => set({ direction: v === 'out' ? '' : v })} options={[{ value: 'out', label: t('Bizim faturalarımız|Our invoices|Unsere Rechnungen') }, { value: 'in', label: t('Müşteriden gelenler|From customers|Von Kunden') }]} />
      </div>
      <Card flush><Load query={q}>{(list) => list.length === 0 ? <Empty icon={ReceiptText} title={get('q') ? t('Uyan fatura yok|No invoice matches|Keine passende Rechnung') : direction === 'in' ? t('Müşteriden gelen fatura yok|No invoices from customers|Keine Rechnungen von Kunden') : t('Henüz fatura yok|No invoices yet|Noch keine Rechnungen')}>{direction === 'in' ? t('Müşterinin kestiği faturalar (self-billing) buraya düşer ve sevkiyatlarla karşılaştırılır.|Self-billed invoices arrive here and are compared with your shipments.|Gutschriften des Kunden erscheinen hier und werden mit Ihren Sendungen verglichen.') : t('Yola çıkmış bir sevkiyattan hazırlanır.|Prepared from a despatched shipment.|Wird aus einer versendeten Sendung erstellt.')}</Empty> : (
        <table ref={cards} className="table cards rows-link"><thead><tr><th>{t('Fatura|Invoice|Rechnung')}</th><th>{t('Müşteri|Customer|Kunde')}</th><th>{t('Tarih|Date|Datum')}</th><th>{t('Vade|Due|Fällig')}</th><th className="right">{t('Satır|Lines|Positionen')}</th><th className="right">{t('Net|Net|Netto')}</th><th className="right">{t('Toplam|Total|Gesamt')}</th><th>{t('Durum|Status|Status')}</th></tr></thead>
          <tbody>{list.map((i) => (
            <tr key={i.id} onClick={() => void go(`/invoices/${i.id}`)}>
              <td><a href={`/invoices/${i.id}`} onClick={(e) => e.preventDefault()} className="code font-semibold">{i.invoiceNo}</a></td><td>{i.partnerName}</td><td className="num whitespace-nowrap">{date(i.date)}</td><td className="num whitespace-nowrap">{date(i.dueDate ?? undefined)}</td>
              <td className="num right">{i.lines}</td><td className="num right whitespace-nowrap">{money(i.net, i.currency)}</td><td className="num right font-semibold whitespace-nowrap">{money(i.gross, i.currency)}</td><td><span className="inline-flex flex-wrap gap-1.5"><InvoiceState status={i.status} />{i.messageStatus && <MessageState status={i.messageStatus} />}{i.payment && <PaymentBadge state={i.payment.state} />}</span></td>
            </tr>))}</tbody></table>
      )}</Load></Card>
    </Page>
  );
}

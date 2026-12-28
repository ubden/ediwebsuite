import type { DemandType, L10n, PackKind, Party, PaymentState } from '@webedi/core';
import type { ReactNode } from 'react';
import { t } from '../i18n.ts';
import { Badge } from './kit.tsx';
import type { Tone } from './kit.tsx';

const messageStates: Record<string, [Tone, string]> = {
  processed: ['ok', 'İşlendi|Processed|Verarbeitet'], attention: ['warn', 'Bakılmalı|Needs a look|Bitte prüfen'], failed: ['err', 'Başarısız|Failed|Fehlgeschlagen'], draft: ['plain', 'Taslak|Draft|Entwurf'],
  queued: ['brand', 'Sırada|Queued|In Warteschlange'], sending: ['brand', 'Gönderiliyor|Sending|Wird gesendet'], sent: ['brand', 'Gönderildi, onay bekleniyor|Sent, waiting for confirmation|Gesendet, Bestätigung offen'],
  delivered: ['ok', 'Teslim edildi|Delivered|Zugestellt'], accepted: ['ok', 'Kabul edildi|Accepted|Angenommen'], rejected: ['err', 'Reddedildi|Rejected|Abgelehnt'], held: ['warn', 'Durduruldu|On hold|Angehalten'],
};
export const messageStateNames = Object.entries(messageStates).map(([value, [, label]]) => ({ value, label }));
const show = ([tone, text]: [Tone, string]): ReactNode => <Badge tone={tone}>{t(text)}</Badge>;
export const MessageState = ({ status }: { status: string }) => show(messageStates[status] ?? ['plain', status]);

const shipmentStates: Record<string, [Tone, string]> = { draft: ['warn', 'Hazırlanıyor|In preparation|In Vorbereitung'], sent: ['ok', 'Yola çıktı|Despatched|Versendet'], cancelled: ['plain', 'İptal|Cancelled|Storniert'] };
export const ShipmentState = ({ status }: { status: string }) => show(shipmentStates[status] ?? ['plain', status]);
const invoiceStates: Record<string, [Tone, string]> = { draft: ['warn', 'Taslak|Draft|Entwurf'], sent: ['ok', 'Gönderildi|Sent|Gesendet'], open: ['warn', 'Kontrol edilecek|To be checked|Zu prüfen'], checked: ['ok', 'Kontrol edildi|Checked|Geprüft'] };
export const InvoiceState = ({ status }: { status: string }) => show(invoiceStates[status] ?? ['plain', status]);
const paymentStates: Record<PaymentState['state'], [Tone, string]> = { paid: ['ok', 'Ödeme bildirildi|Payment advised|Zahlung avisiert'], reduced: ['warn', 'Kesintili ödeme|Paid with deductions|Zahlung mit Abzug'], partial: ['warn', 'Eksik ödeme|Partial payment|Teilzahlung'], over: ['warn', 'Fazla ödeme|Overpaid|Überzahlung'] };
export const PaymentBadge = ({ state }: { state: PaymentState['state'] }) => show(paymentStates[state]);
const jobStates: Record<string, [Tone, string]> = { waiting: ['brand', 'Bekliyor|Waiting|Wartet'], running: ['brand', 'Çalışıyor|Running|Läuft'], done: ['ok', 'Bitti|Done|Fertig'], failed: ['err', 'Başarısız|Failed|Fehlgeschlagen'], held: ['warn', 'Durduruldu|On hold|Angehalten'] };
export const JobState = ({ status }: { status: string }) => show(jobStates[status] ?? ['plain', status]);
export const ConnectionBadge = ({ state, active = true }: { state: string; active?: boolean }) => show(!active ? ['plain', 'Kapalı|Off|Aus'] : state === 'ok' ? ['ok', 'Çalışıyor|Working|Funktioniert'] : state === 'error' ? ['err', 'Hata|Error|Fehler'] : ['plain', 'Henüz denenmedi|Not tried yet|Noch nicht geprüft']);

export const demandNames: Record<DemandType, string> = {
  backlog: 'Gecikmiş|Overdue|Rückstand', immediate: 'Hemen|Immediate|Sofortbedarf', firm: 'Kesin|Firm|Fest', production: 'Üretim onaylı|Production release|Fertigungsfreigabe', material: 'Malzeme onaylı|Material release|Materialfreigabe', planning: 'Plan|Planning|Vorschau',
  agreement: 'Sözleşmeye göre|Per agreement|Nach Vereinbarung', rest: 'Kalan önizleme|Remaining preview|Restvorschau',
};
export const zoneNames: Record<string, string> = { overdue: 'Gecikmiş|Overdue|Überfällig', firm: 'Kesin|Firm|Fest', material: 'Malzeme onaylı|Material release|Materialfreigabe', planning: 'Plan|Planning|Vorschau' };
export const zoneTone: Record<string, Tone> = { overdue: 'err', firm: 'brand', material: 'ok', planning: 'plain' };
export const packNames: Record<PackKind, string> = { single: 'Kutu|Box|Packstück', mixed: 'Karışık palet|Mixed pallet|Mischpalette', master: 'Palet|Pallet|Palette' };
export const scopeNames: Record<string, string> = { 'long-term': 'Uzun dönem çağrı|Long-term call-off|Lieferabruf', 'short-term': 'Kısa dönem çağrı|Short-term call-off|Feinabruf', sequence: 'Sıralı çağrı|Sequence call-off|Produktionssynchroner Abruf' };
export const sourceNames: Record<string, string> = { upload: 'Elle yüklendi|Uploaded by hand|Manuell geladen', api: 'REST API', demo: 'Demo', folder: 'Klasör|Folder|Ordner', sftp: 'SFTP', ftp: 'FTP', email: 'E-posta|E-mail|E-Mail', as2: 'AS2', oftp2: 'OFTP2', shipment: 'Sevkiyat|Shipment|Sendung', invoice: 'Fatura|Invoice|Rechnung' };
export const kindNames: Record<string, L10n | string> = { folder: 'Klasör|Folder|Ordner', sftp: 'SFTP', ftp: 'FTP / FTPS', email: 'E-posta|E-mail|E-Mail', webhook: 'Webhook', as2: 'AS2', oftp2: 'OFTP2' };
export const invoiceTypes: Record<string, string> = { 380: 'Fatura|Invoice|Rechnung', 381: 'Alacak dekontu|Credit note|Gutschrift', 383: 'Borç dekontu|Debit note|Belastungsanzeige', 389: 'Müşterinin kestiği fatura|Self-billed invoice|Gutschriftverfahren', 384: 'Düzeltme faturası|Corrected invoice|Korrekturrechnung' };
export const partyText = (p: Party): string => [p.name, p.id && p.id !== p.name ? p.id : undefined].filter(Boolean).join(' · ') || (p.duns ?? '–');
const units: Record<string, string> = { PCE: 'adet|pcs|St', KGM: 'kg', GRM: 'g', TNE: 't', MTR: 'm', MMT: 'mm', MTK: 'm²', MTQ: 'm³', LTR: 'l', SET: 'takım|sets|Satz', PR: 'çift|pairs|Paar' };
export const unitName = (u: string): string => t(units[u] ?? u);

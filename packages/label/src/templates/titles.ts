// Field titles in our own words. A label shows the chosen language and English next to it.
import type { Lang, LocalText } from '../types.ts';

const t = (tr: string, en: string, de: string): LocalText => ({ tr, en, de });

export const titles = {
  shipFrom: t('Gönderen', 'Ship from', 'Absender'),
  origin: t('Menşe', 'Origin', 'Ursprung'),
  shipTo: t('Alıcı', 'Ship to', 'Empfänger'),
  labelType: t('Etiket tipi', 'Label type', 'Label-Typ'),
  deliveryNote: t('İrsaliye no', 'Delivery note no.', 'Lieferschein-Nr.'),
  supplierNo: t('Tedarikçi no', 'Supplier no.', 'Lieferanten-Nr.'),
  routing: t('Rota', 'Routing', 'Transportweg'),
  pointOfUse: t('Kullanım yeri', 'Point of use', 'Verbrauchsort'),
  eta: t('Varış', 'ETA', 'Ankunft'),
  net: t('Net', 'Net', 'Netto'),
  gross: t('Brüt', 'Gross', 'Brutto'),
  quantity: t('Miktar', 'Quantity', 'Menge'),
  customerPart: t('Müşteri parça no', 'Customer part no.', 'Sachnummer Kunde'),
  plate: t('Paket no', 'License plate', 'Packstück-Nr.'),
  packageType: t('Ambalaj tipi', 'Package type', 'Packmittel'),
  innerPacks: t('İç paket', 'Inner packs', 'Innenpackungen'),
  date: t('Tarih', 'Date', 'Datum'),
  batch: t('Parti no', 'Batch no.', 'Chargen-Nr.'),
  revision: t('Değişiklik', 'Revision', 'Änderung'),
  supplierArea: t('Tedarikçi alanı', 'Supplier area', 'Lieferantenfeld'),
  customerArea: t('Müşteri alanı', 'Customer area', 'Kundenfeld'),

  receiver: t('Alıcı', 'Receiver', 'Warenempfänger'),
  dock: t('Boşaltma, depo, kullanım yeri', 'Dock, store, point of use', 'Abladestelle, Lagerort, Verwendung'),
  dockShort: t('Boşaltma yeri', 'Dock', 'Abladestelle'),
  supplierAddress: t('Tedarikçi adresi', 'Supplier address', 'Lieferantenanschrift'),
  netWeight: t('Net ağırlık (kg)', 'Net weight (kg)', 'Gewicht netto (kg)'),
  grossWeight: t('Brüt ağırlık (kg)', 'Gross weight (kg)', 'Gewicht brutto (kg)'),
  boxes: t('Paket sayısı', 'Boxes', 'Packstücke'),
  fillQuantity: t('Dolum miktarı', 'Quantity', 'Füllmenge'),
  description: t('Tanım', 'Description', 'Bezeichnung'),
  supplierPart: t('Tedarikçi parça no', 'Supplier part no.', 'Sachnummer Lieferant'),
  logisticRef: t('Lojistik referans', 'Logistic ref.', 'Logistikreferenz'),
  serial: t('Paket no', 'Serial no.', 'Packstück-Nr.'),
  destination: t('Son teslim yeri', 'Final delivery point', 'Verbrauchsort'),
} satisfies Record<string, LocalText>;

export type TitleKey = keyof typeof titles;

/** The one or two languages of a title. Equal words appear once. */
export function titleParts(key: TitleKey, lang: Lang): string[] {
  const own = titles[key][lang];
  const english = titles[key].en;
  return lang === 'en' || own === english ? [own] : [own, english];
}

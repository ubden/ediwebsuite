// Data identifiers of ANSI MH10.8.2 as used on automotive labels, names in our own words.
// Source: docs/research/labels.md, sections 2.4 and 3. Identifiers without a confirmed meaning are left out on purpose:
// the scanner shows them as unknown. Letters that only have an old Odette meaning are marked `legacy`.
import type { LocalText } from './types.ts';

/** How the value is read. Dates name their digit layout, `+q` is a trailing qualifier. */
export type ValueKind =
  | 'text' | 'number' | 'quantityUnit' | 'plate'
  | 'YYMMDD' | 'YYMMDD+q' | 'YYYYMMDD' | 'YYYYMMDD+q' | 'YYYYMMDDHHMM+q' | 'DDMMYYYY';

export interface Identifier { name: LocalText; kind: ValueKind; legacy?: true }

const row = (tr: string, en: string, de: string, kind: ValueKind = 'text', legacy?: true): Identifier =>
  ({ name: { tr, en, de }, kind, ...(legacy ? { legacy } : {}) });

export const identifiers: Record<string, Identifier> = {
  P: row('Müşteri parça no', 'Customer part number', 'Sachnummer Kunde'),
  '1P': row('Tedarikçi parça no', 'Supplier part number', 'Sachnummer Lieferant'),
  '2P': row('Değişiklik durumu', 'Revision level', 'Änderungsstand'),
  '20P': row('Donanım sürümü', 'Hardware version', 'Hardwarestand'),
  '21P': row('Yazılım sürümü', 'Software version', 'Softwarestand'),
  '22P': row('Müşteri ek parça bilgisi 3', 'Additional customer part level 3', 'Weitere Kundenteileangabe 3'),
  '23P': row('Müşteri ek parça bilgisi 4', 'Additional customer part level 4', 'Weitere Kundenteileangabe 4'),
  '24P': row('Müşteri ek parça bilgisi 5', 'Additional customer part level 5', 'Weitere Kundenteileangabe 5'),
  '30P': row('Tedarikçi ek parça bilgisi 1', 'Additional supplier part level 1', 'Weitere Lieferantenteileangabe 1'),
  '31P': row('Tedarikçi ek parça bilgisi 2', 'Additional supplier part level 2', 'Weitere Lieferantenteileangabe 2'),
  '32P': row('Tedarikçi ek parça bilgisi 3', 'Additional supplier part level 3', 'Weitere Lieferantenteileangabe 3'),
  '33P': row('Tedarikçi ek parça bilgisi 4', 'Additional supplier part level 4', 'Weitere Lieferantenteileangabe 4'),
  '12P': row('Belge türü', 'Document type', 'Dokumentart'),
  '9K': row('Genel referans', 'Generic reference', 'Allgemeine Referenz'),

  Q: row('Miktar', 'Quantity', 'Menge', 'number'),
  '2Q': row('Ağırlık', 'Actual weight', 'Gewicht', 'number'),
  '3Q': row('Birim', 'Unit of measure', 'Mengeneinheit'),
  '7Q': row('Birimli miktar', 'Quantity with unit', 'Menge mit Einheit', 'quantityUnit'),

  V: row('Tedarikçi no', 'Supplier number', 'Lieferantennummer'),
  '12V': row('Üretici DUNS no', 'DUNS number of the manufacturer', 'DUNS-Nummer des Herstellers'),
  '13V': row('Tedarikçi DUNS no', 'DUNS number of the supplier', 'DUNS-Nummer des Lieferanten'),
  '14V': row('Müşteri DUNS no', 'DUNS number of the customer', 'DUNS-Nummer des Kunden'),
  '8V': row('Müşteri kodu', 'Customer code', 'Kundencode'),
  '10V': row('Üretici kodu', 'Manufacturer ID', 'Herstellerkennung'),

  '2L': row('Boşaltma yeri', 'Unloading point', 'Abladestelle'),
  '3L': row('Gönderen yeri', 'Ship-from location', 'Versandort'),
  '4L': row('Menşe ülke', 'Country of origin', 'Ursprungsland'),
  '5L': row('Son alıcı', 'Ship for', 'Endempfänger'),
  '13L': row('Gönderen koordinatları', 'Ship-from coordinates', 'Koordinaten des Versandorts'),
  '20L': row('İç varış yeri', 'Internal destination', 'Interner Bestimmungsort'),
  '21L': row('İç yer, seviye 2', 'Internal location, level 2', 'Interner Ort, Ebene 2'),
  '22L': row('Kullanım yeri', 'Point of use', 'Verbrauchsort'),
  '23L': row('Rota', 'Routing', 'Transportweg'),
  '24L': row('İç yer, seviye 5', 'Internal location, level 5', 'Interner Ort, Ebene 5'),

  T: row('Müşteri parti no', 'Batch by customer', 'Charge des Kunden'),
  '1T': row('Parti no', 'Batch', 'Charge'),
  '2T': row('İkinci parti no', 'Second batch', 'Zweite Charge'),
  '33T': row('Ek izlenebilirlik bilgisi', 'Additional traceability level', 'Weitere Rückverfolgungsangabe'),

  S: row('Paket no, tek paket', 'Package number, single', 'Packstücknummer, einzeln'),
  '30S': row('Tedarikçi parça no, lojistik referans', 'Supplier part number, logistic reference', 'Sachnummer Lieferant, Logistikreferenz'),
  '2S': row('İrsaliye no', 'Delivery note number', 'Lieferscheinnummer'),
  '3S': row('Paket no, en alt birim', 'Package ID, lowest level', 'Packstückkennung, kleinste Einheit'),
  '4S': row('Paket no, aynı parçalı ana paket', 'Package ID, master with one part', 'Packstückkennung, Master sortenrein'),
  '5S': row('Paket no, karışık ana paket', 'Package ID, mixed master', 'Packstückkennung, Master gemischt'),
  '25S': row('Dünya genelinde tekil seri no', 'Globally unique serial number', 'Weltweit eindeutige Seriennummer', 'plate'),

  K: row('Sipariş no', 'Purchase order number', 'Bestellnummer'),
  '2K': row('Sevkiyat no', 'Shipment number', 'Sendungsnummer'),
  '4K': row('Sipariş kalemi', 'Order line', 'Bestellposition'),
  '5K': row('Çekiş no', 'Release number', 'Abrufnummer'),
  '11K': row('Sevk belgesi no', 'Packing list number', 'Lieferscheinnummer'),
  '15K': row('Kanban no', 'Kanban number', 'Kanban-Nummer'),
  '16K': row('Teslim belgesi no', 'Delivery document number', 'Lieferdokumentnummer'),

  D: row('Tarih', 'Date', 'Datum', 'YYMMDD'),
  '5D': row('Türü belirtilmiş tarih', 'Date with qualifier', 'Datum mit Art', 'YYMMDD+q'),
  '6D': row('Türü belirtilmiş tarih', 'Date with qualifier', 'Datum mit Art', 'YYYYMMDD+q'),
  '8D': row('Tahmini varış zamanı', 'Estimated arrival', 'Voraussichtliche Ankunft', 'YYYYMMDDHHMM+q'),
  '12D': row('Tarih', 'Date', 'Datum', 'YYYYMMDD'),
  '14D': row('Son kullanma tarihi', 'Expiry date', 'Verfallsdatum', 'YYYYMMDD'),
  '15D': row('Son kullanma tarihi', 'Expiry date', 'Verfallsdatum', 'DDMMYYYY'),
  '16D': row('Üretim tarihi', 'Production date', 'Herstelldatum', 'YYYYMMDD'),
  '17D': row('Üretim tarihi', 'Production date', 'Herstelldatum', 'DDMMYYYY'),

  J: row('Boş kap demeti plakası', 'Licence plate, empties bundle', 'Licence Plate, Leergutbündel', 'plate'),
  '1J': row('Etiket plakası, tek paket', 'Licence plate, single', 'Licence Plate, einzeln', 'plate'),
  '2J': row('Etiket plakası, çoklu paket', 'Licence plate, multi-pack', 'Licence Plate, Mehrfachpackung', 'plate'),
  '3J': row('Etiket plakası, JIS birimi', 'Licence plate, JIS unit', 'Licence Plate, JIS-Einheit', 'plate'),
  '4J': row('Etiket plakası, JIS birimi', 'Licence plate, JIS unit', 'Licence Plate, JIS-Einheit', 'plate'),
  '5J': row('Etiket plakası, karışık', 'Licence plate, mixed', 'Licence Plate, gemischt', 'plate'),
  '6J': row('Etiket plakası, ana paket', 'Licence plate, master', 'Licence Plate, Master', 'plate'),

  B: row('Ambalaj tipi', 'Package type', 'Packmitteltyp'),
  '1B': row('Kap kimliği', 'Returnable container ID', 'Behälterkennung'),

  N: row('İrsaliye no', 'Advice note number', 'Lieferscheinnummer', 'text', true),
  H: row('Parti no', 'Batch', 'Charge', 'text', true),
  M: row('Paket no, ana paket', 'Package number, master', 'Packstücknummer, Master', 'text', true),
  G: row('Paket no, karışık', 'Package number, mixed', 'Packstücknummer, gemischt', 'text', true),
};

export const ssccName: LocalText = { tr: 'SSCC taşıma birimi no', en: 'SSCC, shipping unit number', de: 'SSCC, Nummer der Versandeinheit' };

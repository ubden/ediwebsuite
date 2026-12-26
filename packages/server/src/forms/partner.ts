import { commonUnits } from '@webedi/core';
import { labelTemplates } from '@webedi/label';
import { addressFields, form, inSection, options, section } from './build.ts';

const templateOptions = Object.values(labelTemplates).map((t) => ({ value: t.id, label: t.name }));
const c = inSection('company'); const i = inSection('ids'); const m = inSection('messages'); const e = inSection('edifact');
const k = inSection('checks'); const lb = inSection('labels'); const cum = inSection('cumulative');
const customer = { showIf: { role: ['customer'] } } as const;

export const partnerForm = form('partner', 'Ortak|Partner|Partner', [
  section('company', 'Firma|Company|Firma'),
  section('ids', 'Kimlikler|Identifiers|Kennungen', 'Gelen dosya bu kimliklerle ortağa bağlanır.|Incoming files are assigned to the partner by these.|Eingehende Dateien werden darüber dem Partner zugeordnet.'),
  section('messages', 'Mesajlar|Messages|Nachrichten'),
  section('edifact', 'EDIFACT ayrıntıları|EDIFACT details|EDIFACT-Einzelheiten'),
  section('checks', 'Göndermeden önce denetle|Checks before sending|Prüfungen vor dem Senden'),
  section('labels', 'Etiket|Labels|Etiketten'),
  section('cumulative', 'Çağrı ve kümülatif|Call-offs and cumulative quantities|Abrufe und Fortschrittszahlen'),
], [
  c('name', 'text', 'Ad|Name|Name', { required: true, max: 70 }),
  c('role', 'select', 'Rol|Role|Rolle', { required: true, default: 'customer', half: true, options: options('customer=Müşteri|Customer|Kunde\ncarrier=Nakliyeci|Carrier|Spediteur\nsupplier=Alt tedarikçi|Sub-supplier|Unterlieferant') }),
  c('active', 'switch', 'Etkin|Active|Aktiv', { default: true, half: true }),
  ...addressFields('company'),
  c('vatId', 'text', 'KDV numarası|VAT number|USt-IdNr.', { max: 35, code: true, half: true }),
  c('contact', 'text', 'EDI ilgilisi|EDI contact|EDI-Ansprechpartner', { max: 120, half: true }),
  c('notes', 'area', 'Notlar|Notes|Notizen', { max: 2000 }),

  i('customerId', 'text', 'Ortağın numarası|Number of the partner|Nummer des Partners', { max: 35, code: true, half: true, help: 'VDA müşteri numarası ya da NAD kodu. Nakliyecide sefer belgesindeki kod.|VDA customer number or NAD code. For a carrier, its code on the shipping papers.|VDA-Kundennummer oder NAD-Code. Beim Spediteur sein Code auf den Versandpapieren.' }),
  i('supplierNo', 'text', 'Bize verdiği tedarikçi numarası|Our supplier number there|Unsere Lieferantennummer dort', { max: 35, code: true, half: true, ...customer }),
  i('duns', 'text', 'DUNS', { pattern: '\\d{9}', code: true, half: true, patternHelp: '9 rakam|9 digits|9 Ziffern' }),
  i('ediIds', 'lines', 'Diğer kimlikler|Other identifiers|Weitere Kennungen', { help: 'UNB gönderen kodları ve başka müşteri numaraları, her satıra bir tane|UNB sender codes and other customer numbers, one per line|UNB-Absendercodes und weitere Kundennummern, je Zeile eine', placeholder: 'O00130000…' }),

  m('asnFormat', 'select', 'Sevk bildirimi|Despatch advice|Lieferavis', { ...customer, half: true, options: options('none=Gönderilmez|Not sent|Wird nicht gesendet\n4913=VDA 4913\ndesadv-96A=DESADV D.96A\ndesadv-07A=DESADV D.07A (VDA 4987)\ndesadv-20B=DESADV D.20B (VDA 4987)') }),
  m('invoiceFormat', 'select', 'Fatura|Invoice|Rechnung', { ...customer, half: true, options: options('none=Gönderilmez|Not sent|Wird nicht gesendet\ninvoic-96A=INVOIC D.96A\ninvoic-07A=INVOIC D.07A (VDA 4938)') }),
  m('connectionId', 'ref', 'Gönderim bağlantısı|Connection for sending|Verbindung zum Senden', { ref: 'connection' }),
  m('test', 'switch', 'Test aşamasında|In the test phase|In der Testphase', { default: true, half: true, help: 'EDIFACT mesajları test işaretiyle gider.|EDIFACT messages carry the test flag.|EDIFACT-Nachrichten tragen das Testkennzeichen.' }),
  m('sendContrl', 'switch', 'EDIFACT alındısını otomatik gönder (CONTRL)|Send CONTRL automatically|CONTRL automatisch senden', { default: false, half: true }),
  m('charset', 'select', 'Karakter seti|Character set|Zeichensatz', { default: 'iso-8859-1', half: true, options: options('iso-8859-1=ISO 8859-1 (UNOC)\nus-ascii=ASCII (UNOA, UNOB)\nutf-8=UTF-8 (UNOY)\niso-8859-9=ISO 8859-9, Türkçe|ISO 8859-9, Turkish|ISO 8859-9, Türkisch\ncp273=EBCDIC 273 (VDA)\ncp500=EBCDIC 500 (VDA)\ncp1141=EBCDIC 1141 (VDA)') }),
  m('fileName', 'text', 'Dosya adı|File name|Dateiname', { default: '{type}_{ref}_{date}{time}.edi', max: 120, code: true, advanced: true, help: 'Yer tutucular: {type} {ref} {date} {time} {number} {partner}|Placeholders: {type} {ref} {date} {time} {number} {partner}|Platzhalter: {type} {ref} {date} {time} {number} {partner}' }),
  m('lineBreaks', 'switch', 'Her kayıttan sonra satır sonu|Line break after each record|Zeilenumbruch nach jedem Satz', { default: true, advanced: true, half: true }),

  e('ownEdiId', 'text', 'Bizim UNB kimliğimiz|Our UNB ID|Unsere UNB-Kennung', { max: 35, code: true, half: true, help: 'Boşsa firma ayarındaki kimlik|Blank = the one in the company settings|Leer = Kennung aus den Firmendaten' }),
  e('ownEdiQualifier', 'text', 'Türü|Qualifier|Art', { max: 4, code: true, half: true }),
  e('partnerEdiId', 'text', 'Ortağın UNB kimliği|UNB ID of the partner|UNB-Kennung des Partners', { max: 35, code: true, half: true }),
  e('partnerEdiQualifier', 'text', 'Türü|Qualifier|Art', { max: 4, code: true, half: true }),
  e('desadvSubset', 'text', 'DESADV alt küme kodu|DESADV subset code|DESADV-Subset', { max: 6, upper: true, code: true, half: true, placeholder: 'GAVF30', advanced: true }),
  e('invoicSubset', 'text', 'INVOIC alt küme kodu|INVOIC subset code|INVOIC-Subset', { max: 6, upper: true, code: true, half: true, placeholder: 'GAVA31', advanced: true }),
  e('unloadingLoc', 'select', 'Çağrıda boşaltma noktası (LOC kodu)|Unloading point in call-offs (LOC code)|Abladestelle im Abruf (LOC-Code)', { default: '11', half: true, advanced: true, options: options('11=11 (VDA 4984)\n7=7 (VW)\n9=9\n19=19') }),
  e('pointOfUseLoc', 'select', 'Kullanım yeri LOC kodu|LOC code of the point of use|LOC-Code der Verbrauchsstelle', { default: '159', half: true, advanced: true, options: options('159=159\n54=54\n18=18\n7=7') }),
  e('application', 'text', 'Uygulama referansı (UNB 0026)|Application reference (UNB 0026)|Anwendungsreferenz (UNB 0026)', { max: 14, code: true, half: true, advanced: true }),
  e('ackRequested', 'switch', 'Alındı iste (UNB 0031)|Ask for a receipt (UNB 0031)|Quittung anfordern (UNB 0031)', { default: false, half: true, advanced: true }),
  e('una', 'switch', 'UNA segmenti yaz|Write the UNA segment|UNA-Segment schreiben', { default: true, half: true, advanced: true }),
  e('weekRule', 'select', 'Hafta sayımı|Week numbering|Wochenzählung', { default: 'iso', half: true, advanced: true, options: options('iso=ISO 8601\nfirst-jan=1. hafta 1 Ocakta başlar|Week 1 starts on 1 January|Woche 1 beginnt am 1. Januar') }),

  k('needsUnloadingPoint', 'switch', 'Boşaltma noktası zorunlu|Unloading point is mandatory|Abladestelle ist Pflicht', { default: true, half: true, ...customer }),
  k('needsOrderNo', 'switch', 'Sipariş numarası zorunlu|Order number is mandatory|Bestellnummer ist Pflicht', { default: false, half: true, ...customer }),
  k('needsTruckPlate', 'switch', 'Araç plakası zorunlu|Truck plate is mandatory|Lkw-Kennzeichen ist Pflicht', { default: false, half: true, ...customer }),
  k('needsTrailerPlate', 'switch', 'Dorse plakası zorunlu|Trailer plate is mandatory|Anhängerkennzeichen ist Pflicht', { default: false, half: true, ...customer }),
  k('needsCarrierId', 'switch', 'Nakliyeci kodu zorunlu|Carrier code is mandatory|Spediteurcode ist Pflicht', { default: false, half: true, ...customer }),
  k('needsLicencePlate', 'switch', 'Her pakette plaka zorunlu (GTL)|Licence plate on every package (GTL)|Licence Plate auf jedem Packstück (GTL)', { default: false, half: true, ...customer }),
  k('knownPackagingOnly', 'switch', 'Yalnız kayıtlı ambalaj kodları|Only packaging codes on file|Nur hinterlegte Packmittelcodes', { default: false, half: true, ...customer }),
  k('supplierNoLength', 'number', 'Tedarikçi numarası uzunluğu|Length of the supplier number|Länge der Lieferantennummer', { integer: true, min: 1, max: 35, half: true, advanced: true, ...customer }),
  k('shipmentNoLength', 'number', 'Sevkiyat numarası en çok|Longest shipment number|Sendungsnummer höchstens', { integer: true, min: 1, max: 35, half: true, advanced: true, ...customer }),
  k('deliveryNoteNoLength', 'number', 'İrsaliye numarası en çok|Longest delivery note number|Lieferscheinnummer höchstens', { integer: true, min: 1, max: 35, half: true, advanced: true, ...customer }),

  lb('boxTemplate', 'select', 'Kutu etiketi|Box label|Behälteretikett', { default: 'gtl-slc1', half: true, options: templateOptions, ...customer }),
  lb('palletTemplate', 'select', 'Palet etiketi|Pallet label|Palettenetikett', { default: 'gtl-a5', half: true, options: templateOptions, ...customer }),

  cum('firmDays', 'number', 'Kesin dönem|Firm period|Fixzeitraum', { integer: true, min: 0, max: 730, unit: 'gün|days|Tage', half: true, help: 'Çağrıda serbest bırakma tarihi yoksa bu gün sayısı kullanılır.|Used when the call-off has no release dates.|Gilt, wenn der Abruf keine Freigabedaten enthält.', ...customer }),
  cum('materialDays', 'number', 'Malzeme serbestliği|Material release|Materialfreigabe', { integer: true, min: 0, max: 730, unit: 'gün|days|Tage', half: true, ...customer }),
]);

const pl = inSection('plant');
export const plantForm = form('plant', 'Tesis|Plant|Werk', [section('plant', 'Tesis|Plant|Werk')], [
  pl('partnerId', 'ref', 'Müşteri|Customer|Kunde', { ref: 'partner', required: true }),
  pl('code', 'text', 'Tesis kodu|Plant code|Werksschlüssel', { required: true, max: 17, code: true, half: true, help: 'Çağrıdaki yazılışıyla|As written in the call-off|Wie im Abruf geschrieben' }),
  pl('name', 'text', 'Ad|Name|Name', { required: true, max: 35, half: true }),
  ...addressFields('plant'),
  pl('unloadingPoints', 'lines', 'Boşaltma noktaları|Unloading points|Abladestellen'),
  pl('supplierNo', 'text', 'Bu tesisteki tedarikçi numaramız|Our supplier number at this plant|Unsere Lieferantennummer in diesem Werk', { max: 35, code: true, half: true, help: 'Boşsa ortak kaydındaki numara|Blank = number of the partner record|Leer = Nummer aus dem Partnerstamm' }),
  pl('shipToId', 'text', 'Teslim yeri kodu|Ship-to code|Warenempfängercode', { max: 35, code: true, half: true, help: 'NAD+ST için. Boşsa tesis kodu.|For NAD+ST. Blank = plant code.|Für NAD+ST. Leer = Werksschlüssel.' }),
  pl('transitHours', 'number', 'Yol süresi|Transit time|Transitzeit', { default: 24, integer: true, min: 0, max: 2000, unit: 'saat|hours|Stunden', half: true }),
  pl('incoterm', 'text', 'Teslim şekli|Incoterm|Lieferbedingung', { max: 3, upper: true, placeholder: 'FCA', half: true, code: true }),
  pl('freightTerms', 'select', 'Navlun anahtarı (VDA 4913)|Freight key (VDA 4913)|Frankaturschlüssel (VDA 4913)', { half: true, options: options('01\n02\n03\n04\n05\n99') }),
  pl('carrierId', 'ref', 'Olağan nakliyeci|Usual carrier|Üblicher Spediteur', { ref: 'partner', half: true }),
]);

const pk = inSection('packaging');
const owner = options('customer=Müşterinin|Customer|Kunde\nsupplier=Bizim|Ours|Lieferant\nthird=Havuz ya da üçüncü taraf|Pool or third party|Pool oder Dritte\none-way=Tek yönlü|One-way|Einweg');
export const packagingForm = form('packaging', 'Ambalaj|Packaging|Packmittel', [section('packaging', 'Ambalaj|Packaging|Packmittel')], [
  pk('name', 'text', 'Ad|Name|Name', { required: true, max: 60, half: true }),
  pk('type', 'select', 'Tür|Type|Art', { required: true, default: 'box', half: true, options: options('box=Kutu, KLT|Box, small load carrier|Behälter, KLT\npallet=Palet|Pallet|Palette\nrack=Büyük taşıyıcı|Large load carrier|Großladungsträger\nlid=Kapak|Lid|Deckel\ninsert=Ara parça|Insert|Einlage') }),
  pk('customerCode', 'text', 'Müşteri kodu|Customer code|Kundencode', { required: true, max: 22, code: true, half: true, upper: true }),
  pk('supplierCode', 'text', 'Bizim kodumuz|Our code|Unser Code', { max: 22, code: true, half: true }),
  pk('partnerId', 'ref', 'Yalnız bu müşteri için|Only for this customer|Nur für diesen Kunden', { ref: 'partner', half: true }),
  pk('owner', 'select', 'Sahibi|Owner|Eigentümer', { default: 'customer', half: true, options: owner }),
  pk('tareKg', 'number', 'Boş ağırlık|Empty weight|Leergewicht', { min: 0, max: 5000, unit: 'kg', half: true }),
  pk('lengthMm', 'number', 'Uzunluk|Length|Länge', { min: 0, max: 20000, unit: 'mm', half: true }),
  pk('widthMm', 'number', 'Genişlik|Width|Breite', { min: 0, max: 20000, unit: 'mm', half: true }),
  pk('heightMm', 'number', 'Yükseklik|Height|Höhe', { min: 0, max: 20000, unit: 'mm', half: true }),
]);

const pa = inSection('part'); const pc = inSection('price'); const ps = inSection('packing');
export const partForm = form('part', 'Parça|Part|Teil', [
  section('part', 'Parça|Part|Teil'),
  section('packing', 'Paketleme talimatı|Packing instruction|Packvorschrift', 'Sevkiyat açılınca paketler buna göre önerilir.|Packages are proposed from this when a shipment is made.|Danach werden die Packstücke einer Sendung vorgeschlagen.'),
  section('price', 'Fiyat ve gümrük|Price and customs|Preis und Zoll'),
], [
  pa('partnerId', 'ref', 'Müşteri|Customer|Kunde', { ref: 'partner', required: true, half: true }),
  pa('plant', 'text', 'Yalnız bu tesis için|Only for this plant|Nur für dieses Werk', { max: 17, code: true, half: true }),
  pa('customerPart', 'text', 'Müşteri parça numarası|Customer part number|Sachnummer des Kunden', { required: true, max: 35, code: true, half: true, keepBlanks: true, help: 'Baştaki boşluk numaranın parçası olabilir, silinmez.|A leading blank can be part of the number and is kept.|Ein führendes Leerzeichen kann zur Nummer gehören und bleibt erhalten.' }),
  pa('supplierPart', 'text', 'Bizim parça numaramız|Our part number|Unsere Sachnummer', { max: 35, code: true, half: true }),
  pa('description', 'text', 'Tanım|Description|Bezeichnung', { max: 35 }),
  pa('unit', 'select', 'Birim|Unit|Einheit', { default: 'PCE', half: true, options: options(commonUnits.join('\n')) }),
  pa('netWeightG', 'number', 'Birim net ağırlık|Net weight per unit|Nettogewicht je Einheit', { min: 0, max: 100_000_000, unit: 'g', half: true }),
  pa('orderNo', 'text', 'Sipariş ya da çerçeve sözleşme|Order or outline agreement|Bestellung oder Rahmenvertrag', { max: 35, code: true, half: true }),
  pa('changeLevel', 'text', 'Değişiklik durumu|Engineering change level|Änderungsstand', { max: 17, code: true, half: true }),
  ps('boxId', 'ref', 'Kutu|Box|Behälter', { ref: 'packaging', half: true }),
  ps('perBox', 'number', 'Kutu içi miktar|Quantity per box|Füllmenge je Behälter', { min: 0.001, max: 9_999_999, half: true }),
  ps('palletId', 'ref', 'Palet|Pallet|Palette', { ref: 'packaging', half: true }),
  ps('boxesPerPallet', 'number', 'Palet başına kutu|Boxes per pallet|Behälter je Palette', { integer: true, min: 1, max: 9999, half: true }),
  ps('lidId', 'ref', 'Kapak|Lid|Deckel', { ref: 'packaging', half: true }),
  pc('price', 'number', 'Fiyat|Price|Preis', { min: 0, half: true }),
  pc('priceBasis', 'number', 'Fiyatın miktarı|Price is per|Preis gilt für', { default: 1, min: 1, max: 1_000_000, half: true }),
  pc('currency', 'text', 'Para birimi|Currency|Währung', { default: 'EUR', pattern: '[A-Z]{3}', upper: true, max: 3, half: true, code: true }),
  pc('taxRate', 'number', 'Vergi oranı|Tax rate|Steuersatz', { default: 0, min: 0, max: 100, unit: '%', half: true }),
  pc('taxCategory', 'select', 'Vergi türü|Tax category|Steuerart', { default: 'G', half: true, options: options('S=Standart oran|Standard rate|Normalsatz\nG=İhracat, vergisiz|Export, tax free|Ausfuhr, steuerfrei\nK=AB içi teslim|Intra-community supply|Innergemeinschaftliche Lieferung\nAE=Ters yükümlülük|Reverse charge|Steuerschuldnerschaft des Empfängers\nE=Muaf|Exempt|Steuerbefreit\nZ=Sıfır oran|Zero rated|Nullsatz\nO=Kapsam dışı|Outside scope|Nicht steuerbar') }),
  pc('originCountry', 'text', 'Menşe ülke|Country of origin|Ursprungsland', { pattern: '[A-Z]{2}', upper: true, max: 2, half: true, default: 'TR', code: true }),
  pc('hsCode', 'text', 'GTİP / HS kodu|HS code|Zolltarifnummer', { pattern: '\\d{6,12}', max: 12, half: true, code: true, patternHelp: '6-12 rakam|6 to 12 digits|6 bis 12 Ziffern' }),
]);

/** Code lists and field names of the VDA messages, worded by this project. */
import { l } from '../common.ts';
import type { L10n } from '../common.ts';

const list = (text: string): Record<string, L10n> => Object.fromEntries(
  text.trim().split('\n').map((row) => { const i = row.indexOf('='); return [row.slice(0, i).trim(), l(row.slice(i + 1).trim())]; }),
);

export const vdaCodes: Record<string, Record<string, L10n>> = {
  unit: list(`
ST=Adet|Piece|Stück
M=Metre|Metre|Meter
M2=Metrekare|Square metre|Quadratmeter
M3=Metreküp|Cubic metre|Kubikmeter
L=Litre|Litre|Liter
T=Ton|Tonne|Tonne
KG=Kilogram|Kilogram|Kilogramm
KM=Kilometre|Kilometre|Kilometer
G=Gram|Gram|Gramm
MM=Milimetre|Millimetre|Millimeter
SA=Takım|Set|Satz
PA=Çift|Pair|Paar
TG=Gün|Day|Tag
SD=Saat|Hour|Stunde
PCE=Adet|Piece|Stück
KGM=Kilogram|Kilogram|Kilogramm
MTR=Metre|Metre|Meter
LTR=Litre|Litre|Liter
NPR=Çift|Pair|Paar`),
  interval: list(`
L=Çağrı tarihlerine göre|Per call-off date|Nach Abruftermin
T=Günlük|Daily|Täglich
W=Haftalık|Weekly|Wöchentlich
M=Aylık|Monthly|Monatlich`),
  usage: list(`
S=Seri üretim|Series production|Serie
E=Yedek parça|Spare part|Ersatzteil
U=Seri ve yedek parça|Series and spare part|Serie und Ersatz
V=Deneme|Test|Versuch
P=Pilot seri|Pilot run|Vorserie
Z=Ek|Additional|Zusatz
M=İlk numune|Initial sample|Erstmuster
Y=Numune|Sample|Muster
X=Diğer|Other|Sonstiges`),
  dateKey: list(`
V=Tedarikçiden sevk tarihi|Despatch at supplier|Versand beim Lieferanten
S=Konsolidasyon noktasına varış|Arrival at consolidation point|Eintreffen am Sammelpunkt
P=Ön bilgi|Preview|Vorschau
T=Günlük planlama|Daily planning|Tagesplanung
K=Kısa vadeli çağrı|Short-term call-off|Kurzfristabruf`),
  receiptStatus: list(`
I=Teslim alındı|Received|Eingegangen
P=Yolda|In transit|Unterwegs`),
  demandStatus: list(`B=Bu tarihe kadar değişmedi|Unchanged up to this date|Unverändert bis zu diesem Termin`),
  deliveryKey: list(`
E=Ekspres|Express|Express
J=JIT|JIT|JIT`),
  freightTerms: list(`
01=Navlun alıcıya ait|Carriage forward|Unfrei
02=Varış yerine navlunsuz|Free destination|Frei Bestimmungsort
03=Alıcı adresine navlunsuz|Free house|Frei Haus
04=Alman sınırına navlunsuz|Free German border|Frei deutsche Grenze
05=Teslim alan taşıyıcıya navlunsuz|Free receiving forwarder|Frei Empfangsspediteur
99=Özel anlaşma|Special agreement|Sondervereinbarung`),
  means: list(`
01=Araç plakası|Vehicle plate|Kfz-Kennzeichen
02=Bordro numarası|Bordereau number|Bordero-Nummer
06=Parsiyel yük|General cargo|Stückgut
07=Ekspres yük|Express cargo|Expressgut
08=Vagon numarası|Wagon number|Waggon-Nummer
09=Posta kolisi|Postal parcel|Postpaket
10=Uçuş ya da hava konşimentosu|Flight or air waybill|Flug oder Luftfrachtbrief
11=Gemi adı|Ship name|Schiffsname`),
  despatchType: list(`
01=Karayolu, tedarikçinin taşıyıcısı|Truck, subcontractor|LKW Unterlieferant
02=Karayolu, müşteri aracı|Truck, customer|LKW Kunde
03=Karayolu, nakliyeci|Truck, forwarder|LKW Spedition
04=Karayolu ve demiryolu|Truck and rail|LKW und Bahn
05=Karayolu, kendi aracı|Truck, own vehicle|LKW eigen
06=Demiryolu yükü|Rail freight|Bahnfracht
07=Demiryolu ekspres|Rail express|Bahnexpress
08=Vagon|Wagon|Waggon
09=Posta|Post|Post
10=Havayolu|Air|Luftfracht
11=Denizyolu|Sea|Seefracht
20=Kargo|Parcel service|Paketdienst`),
  truckType: list(`
1=Standart kamyon|Standard truck|Standard-LKW
2=Yarı römork|Semi-trailer|Sattelzug
3=Jumbo|Jumbo|Jumbo
4=Jumbo yarı römork|Jumbo semi-trailer|Jumbo-Sattelzug`),
  processKey: list(`
30=Giriş|Receipt|Zugang
32=Fark ya da hasar|Difference or damage|Differenz oder Beschädigung
33=İade|Return|Rücklieferung
35=Stok|Stock|Bestand
36=Çıkış|Issue|Abgang
40=Varış bildirimi|Arrival advice|Ankunftsmeldung`),
  callOffKey: list(`
F=VDA 4915 çağrısına göre|Based on VDA 4915|Nach VDA 4915
P=VDA 4916 çağrısına göre|Based on VDA 4916|Nach VDA 4916`),
  preference: list(`
X=Tercihli menşe yok ya da denetlenmedi|No preference or not checked|Keine Präferenz oder ungeprüft`),
  labelKey: list(`
S=Tekil etiket|Single label|Single-Label
M=Ana etiket|Master label|Master-Label
G=Karışık yük etiketi|Mixed load label|Gemischt-Label`),
  packagingKind: list(`
M=İade edilir|Returnable|Mehrweg
E=Tek yön|One-way|Einweg`),
  owner: list(`
K=Müşteri|Customer|Kunde
L=Tedarikçi|Supplier|Lieferant
D=Üçüncü taraf|Third party|Dritter`),
  jisChange: list(`
Z=İlk bildirim|First message|Erstmeldung
A=Değişiklik|Change|Änderung
L=Silme|Deletion|Löschung
N=Ek sipariş|Additional order|Nachbestellung
T=Test|Test|Test`),
  jisDateKey: list(`
P=Ön bilgi|Preview|Vorschau
T=Günlük çağrı|Daily call-off|Tagesabruf
K=Sıralı çağrı|Sequenced call-off|Sequenzabruf
N=Yeniden sipariş|Reorder|Nachbestellung
I=Tetik|Impulse|Impuls`),
  sign: list(`
1=Artı|Plus|Plus
2=Eksi|Minus|Minus`),
  creditType: list(`
0=Self-billing faturası|Credit advice|Gutschriftsanzeige
1=Düzeltme faturası|Adjustment invoice|Korrekturrechnung
2=Fiyatlanmamış girişler|Unvalued receipts|Unbewertete Eingänge`),
  postingKey: list(`
01=Mal girişi|Goods receipt|Wareneingang
02=Düzeltme|Correction|Korrektur
03=İade|Return|Rücklieferung
04=Konsinye|Consignment|Konsignation
05=Nakliye hasarı|Transport damage|Transportschaden
99=Diğer|Other|Sonstiges`),
  priceUnit: list(`
01=1 birim için|Per 1|Je 1
02=100 birim için|Per 100|Je 100
03=1000 birim için|Per 1000|Je 1000
99=Belirtilen miktar için|Per stated quantity|Je angegebener Menge`),
  surcharge: list(`
01=Ambalaj|Packaging|Verpackung
02=Navlun|Freight|Fracht
03=Malzeme|Material|Material
99=Diğer|Other|Sonstiges`),
  payment: list(`
0=Açık|Open|Offen
1=Çek|Cheque|Scheck
2=Havale|Bank transfer|Überweisung
3=Senet|Bill of exchange|Wechsel
4=Çek ve senet|Cheque and bill|Scheck-Wechsel
5=Mahsup|Offset|Verrechnung
6=Elektronik|Electronic|Elektronisch`),
  /** Numeric country codes of the 2011 table, partners may use older ones. */
  country: list(`
001=Fransa|France|Frankreich
003=Hollanda|Netherlands|Niederlande
004=Almanya|Germany|Deutschland
005=İtalya|Italy|Italien
006=Birleşik Krallık|United Kingdom|Vereinigtes Königreich
011=İspanya|Spain|Spanien
017=Belçika|Belgium|Belgien
030=İsveç|Sweden|Schweden
038=Avusturya|Austria|Österreich
039=İsviçre|Switzerland|Schweiz
052=Türkiye|Türkiye|Türkei
060=Polonya|Poland|Polen
061=Çekya|Czechia|Tschechien
063=Slovakya|Slovakia|Slowakei
064=Macaristan|Hungary|Ungarn
066=Romanya|Romania|Rumänien
091=Slovenya|Slovenia|Slowenien
400=ABD|USA|USA
412=Meksika|Mexico|Mexiko
000=Bilinmiyor|Unknown|Unbekannt`),
};

/** Special values in the date slot of VDA 4905 and 4915 schedules. */
export const schedCodes: Record<string, L10n> = list(`
000000=Liste sonu|End of schedule|Ende der Abrufdaten
222222=Talep yok|No demand|Kein Bedarf
333333=Gecikmiş miktar|Backlog|Rückstand
444444=Acil ihtiyaç|Immediate requirement|Sofortbedarf
555555=Buradan sonrası dönemlik|Periods follow|Umschaltung auf Zeiträume
999999=Kalan ön bilgi miktarı|Remaining preview quantity|Vorschau-Restmenge`);

/** Numeric country code <-> ISO two letter code. */
export const vdaCountryToIso: Record<string, string> = {
  '001': 'FR', '003': 'NL', '004': 'DE', '005': 'IT', '006': 'GB', '011': 'ES', '017': 'BE', '030': 'SE', '038': 'AT',
  '039': 'CH', '052': 'TR', '060': 'PL', '061': 'CZ', '063': 'SK', '064': 'HU', '066': 'RO', '091': 'SI', '400': 'US', '412': 'MX',
};
export const isoToVdaCountry: Record<string, string> = Object.fromEntries(Object.entries(vdaCountryToIso).map(([a, b]) => [b, a]));

export const vdaFieldLabels: Record<string, L10n> = list(`
version=Kayıt sürümü|Record version|Satzversion
customerNo=Müşteri no|Customer number|Kundennummer
supplierNo=Tedarikçi no|Supplier number|Lieferantennummer
transmissionOld=Önceki aktarım no|Previous transmission no.|Übertragungs-Nr. alt
transmissionNew=Yeni aktarım no|New transmission no.|Übertragungs-Nr. neu
transmissionDate=Aktarım tarihi|Transmission date|Übertragungsdatum
cumResetDate=Kümülatif sıfırlama tarihi|Cumulative reset date|Nullstellung Fortschrittszahl
plant=Müşteri tesisi|Customer plant|Werk Kunde
callOffNo=Çağrı no|Call-off no.|Abruf-Nr.
callOffDate=Çağrı tarihi|Call-off date|Abrufdatum
callOffTime=Çağrı saati|Call-off time|Abrufzeit
callOffNoOld=Önceki çağrı no|Previous call-off no.|Abruf-Nr. alt
callOffDateOld=Önceki çağrı tarihi|Previous call-off date|Abrufdatum alt
customerPart=Müşteri parça no|Customer part no.|Sach-Nr. Kunde
supplierPart=Tedarikçi parça no|Supplier part no.|Sach-Nr. Lieferant
orderNo=Sipariş / sözleşme no|Order / contract no.|Bestell- / Abschluss-Nr.
unloadingPoint=Boşaltma noktası|Unloading point|Abladestelle
customerRef=Müşteri referansı|Customer reference|Zeichen des Kunden
unit=Birim|Unit|Mengeneinheit
unit2=İkinci birim|Second unit|Mengeneinheit 2
interval=Teslimat aralığı|Delivery interval|Lieferintervall
productionRelease=Üretim onayı (ay)|Production release (months)|Fertigungsfreigabe (Monate)
materialRelease=Malzeme onayı (ay)|Material release (months)|Materialfreigabe (Monate)
usage=Kullanım kodu|Usage code|Verwendungsschlüssel
accountKey=Hesap anahtarı|Accounting key|Kontierungsschlüssel
storageLocation=Depo yeri|Storage location|Lagerort
lastReceiptDate=Son mal giriş tarihi|Last receipt date|Erfassungsdatum letzter Eingang
lastDeliveryNote=Son irsaliye no|Last delivery note no.|Lieferschein-Nr. letzter Eingang
lastDeliveryNoteDate=Son irsaliye tarihi|Last delivery note date|Lieferscheindatum letzter Eingang
lastReceiptQty=Son kabul miktarı|Last received quantity|Menge letzter Eingang
cumReceived=Kümülatif kabul|Cumulative received|Eingangs-Fortschrittszahl
prodReleaseFrom=Üretim onayı başlangıcı|Production release from|Fertigungsfreigabe Anfang
prodReleaseTo=Üretim onayı bitişi|Production release to|Fertigungsfreigabe Ende
prodReleaseCum=Üretim onayı kümülatifi|Production release cumulative|Fertigungsfreigabe Kumulativbedarf
matReleaseFrom=Malzeme onayı başlangıcı|Material release from|Materialfreigabe Anfang
matReleaseTo=Malzeme onayı bitişi|Material release to|Materialfreigabe Ende
matReleaseCum=Malzeme onayı kümülatifi|Material release cumulative|Materialfreigabe Kumulativbedarf
supplementaryPart=Ek parça no|Supplementary part no.|Ergänzende Sach-Nr.
intermediateSupplier=Ara tedarikçi|Intermediate supplier|Zwischenlieferant
horizonEnd=Planlama ufku sonu|Planning horizon end|Planungshorizont Ende
horizonDate=Ufuk tarihi|Horizon date|Horizontdatum
pointOfUse=Kullanım noktası|Point of use|Verbrauchsstelle
cumAtReset=Sıfırlama anındaki kümülatif|Cumulative at reset|Fortschrittszahl bei Nullstellung
packagingCustomer=Müşteri ambalaj no|Customer packaging no.|Packmittel-Nr. Kunde
packagingSupplier=Tedarikçi ambalaj no|Supplier packaging no.|Packmittel-Nr. Lieferant
capacity=Kapasite|Capacity|Fassungsvermögen
text1=Metin 1|Text 1|Text 1
text2=Metin 2|Text 2|Text 2
text3=Metin 3|Text 3|Text 3
subSupplierNo=Alt tedarikçi no|Sub-supplier no.|Unterlieferanten-Nr.
carrierNo=Taşıyıcı no|Carrier no.|Frachtführer-Nr.
warehouseKey=Depo işletmecisi kodu|Warehouse keeper key|Lagerhalterschlüssel
deliveryKey=Teslimat kodu|Delivery key|Lieferungsschlüssel
shipmentNo=Sevkiyat no (SLB)|Shipment no. (SLB)|Sendungs-Ladungs-Bezugs-Nr.
supplierPlant=Tedarikçi tesisi|Supplier plant|Werk Lieferant
carrierName=Taşıyıcı|Carrier|Frachtführer
handoverDate=Teslim edilme tarihi|Handover date|Übergabedatum
handoverTime=Teslim edilme saati|Handover time|Übergabezeit
grossWeight=Brüt ağırlık (kg)|Gross weight (kg)|Bruttogewicht (kg)
netWeight=Net ağırlık (kg)|Net weight (kg)|Nettogewicht (kg)
freightTerms=Navlun koşulu|Freight terms|Frankatur
carrierEdiKey=Nakliyeci EDI kodu|Forwarder EDI key|Spediteur-DFÜ-Schlüssel
packageCount=Paket sayısı|Number of packages|Anzahl Packstücke
transportPartner=Taşıma ortağı no|Transport partner no.|Transportpartner-Nr.
meansKey=Taşıma aracı türü|Means of transport key|Transportmittel-Schlüssel
meansNo=Taşıma aracı no|Means of transport no.|Transportmittel-Nr.
contentKey=Sonraki alanın türü|Key for next field|Schlüssel Folgefeld
content=Ek içerik|Content|Inhalt
arrivalDate=Planlanan varış tarihi|Target arrival date|Eintreffdatum Soll
arrivalTime=Planlanan varış saati|Target arrival time|Eintreffzeit Soll
loadingMetres=Yükleme metresi|Loading metres|Lademeter
truckType=Araç tipi|Truck type|LKW-Art
deliveryNoteNo=İrsaliye no|Delivery note no.|Lieferschein-Nr.
despatchDate=Sevk tarihi|Despatch date|Versanddatum
despatchType=Sevk şekli|Despatch type|Versandart
processKey=İşlem kodu|Process key|Vorgangsschlüssel
consignmentNo=Gönderi no|Consignment no.|Sendungs-Nr.
consigneeNo=Alıcı no|Consignee no.|Warenempfänger-Nr.
customerOrderRef=Müşteri sipariş referansı|Customer order reference|Zeichen des Kunden (Einzelbestellung)
customerDocNo=Müşteri belge no|Customer document no.|Dokument-Nr. Kunde
originCountry=Menşe ülke|Country of origin|Ursprungsland
quantity=Miktar|Quantity|Menge
quantity2=İkinci miktar|Second quantity|Menge 2
vatRate=KDV oranı|VAT rate|Umsatzsteuersatz
itemNo=İrsaliye kalem no|Delivery note item no.|Positions-Nr. Lieferschein
callOffKey=Çağrı kodu|Call-off key|Abrufschlüssel
batch=Parti no|Batch no.|Chargen-Nr.
hazard=Tehlikeli madde|Dangerous goods|Gefahrstoffschlüssel
preference=Menşe tercihi|Trade preference|Präferenzstatus
dutiable=Gümrüklü mal|Dutiable goods|Zollgut
stockStatus=Stok durumu|Stock status|Bestandsstatus
changeKey=Değişiklik kodu|Change key|Änderungsschlüssel
originalDeliveryNote=Asıl irsaliye no|Original delivery note no.|Ursprüngliche Lieferschein-Nr.
fillQuantity=Paket başına miktar|Fill quantity|Füllmenge
packageFrom=Paket no (ilk)|Package no. from|Packstück-Nr. von
packageTo=Paket no (son)|Package no. to|Packstück-Nr. bis
length=Uzunluk (mm)|Length (mm)|Länge (mm)
width=Genişlik (mm)|Width (mm)|Breite (mm)
height=Yükseklik (mm)|Height (mm)|Höhe (mm)
stackFactor=İstif katsayısı|Stacking factor|Stapelfaktor
warehouseCallOff=Depo çağrı no|Warehouse call-off no.|Lagerabruf-Nr.
labelKey=Etiket kodu|Label key|Label-Kennung
packagingKind=Ambalaj türü|Packaging kind|Verpackungsart
owner=Ambalaj sahibi|Packaging owner|Eigentümer
packageNo=Paket no|Package no.|Packstück-Nr.
criticalStock=Kritik stok|Critical stock|Kritischer Bestand
dateKey=Tarih kodu|Date key|Terminschlüssel
cumDifference=Kümülatif farkı|Cumulative difference|Fortschrittszahl-Differenz
changeCode=Değişiklik kodu|Change code|Änderungskennzeichen
productionNo=Üretim no|Production no.|Produktions-Nr.
sequenceNo=Sıra no|Sequence no.|Sequenz-Nr.
productionArea=Üretim bölgesi|Production area|Fertigungsbereich
areaDate=Bölge tarihi|Area date|Datum Fertigungsbereich
areaTime=Bölge saati|Area time|Uhrzeit Fertigungsbereich
bilateral=Özel alan|Bilateral field|Bilaterales Feld
model=Model|Model|Modell
vin=Şasi no|Vehicle identification no.|Fahrgestell-Nr.
vehicleCount=Araç sayısı|Number of vehicles|Anzahl Fahrzeuge
textKey=Metin kodu|Text key|Textschlüssel
changeLevel=Değişiklik seviyesi|Engineering change level|Änderungsstand
customerVatId=Müşteri KDV no|Customer VAT ID|USt-IdNr. Kunde
supplierVatId=Tedarikçi KDV no|Supplier VAT ID|USt-IdNr. Lieferant
registerNo=Sicil no|Company register no.|Handelsregister-Nr.
invoiceNo=Fatura no|Invoice no.|Rechnungs-Nr.
invoiceDate=Fatura tarihi|Invoice date|Rechnungsdatum
vatAmount=KDV tutarı|VAT amount|Umsatzsteuerbetrag
grossAmount=Brüt tutar|Gross amount|Bruttobetrag
netAmount=Net tutar|Net amount|Nettobetrag
currencyNum=Para birimi kodu|Currency code|Währungsschlüssel
currency=Para birimi|Currency|Währung
reference=Referans|Reference|Zeichen
freightCost=Navlun tutarı|Freight cost|Frachtkosten
packagingCost=Ambalaj tutarı|Packaging cost|Verpackungskosten
priceUnit=Fiyat birimi|Price unit|Preiseinheit
unitPrice=Birim fiyat|Unit price|Einzelpreis
lineAmount=Satır tutarı|Line amount|Positionsbetrag
lineSign=Satır işareti|Line sign|Vorzeichen Position
vatPreference=KDV tercihi|VAT preference|Umsatzsteuerpräferenz
preMaterial=Ön malzeme oranı|Pre-material rate|Vormaterialanteil
totalGross=Genel toplam|Grand total|Gesamtbetrag brutto
totalNet1=Net toplam 1|Net total 1|Nettobetrag 1
totalVat1=KDV toplamı 1|VAT total 1|Umsatzsteuer 1
vatRate1=KDV oranı 1|VAT rate 1|Steuersatz 1
totalNet2=Net toplam 2|Net total 2|Nettobetrag 2
totalVat2=KDV toplamı 2|VAT total 2|Umsatzsteuer 2
vatRate2=KDV oranı 2|VAT rate 2|Steuersatz 2
creditNo=Belge no|Document no.|Gutschrifts-Nr.
creditDate=Belge tarihi|Document date|Gutschriftsdatum
dueDate=Vade|Due date|Fälligkeitsdatum
surcharges=Ek ücretler|Surcharges|Zuschläge
surchargesSign=Ek ücret işareti|Surcharge sign|Vorzeichen Zuschläge
discount=İskonto|Discount|Skonto
discountRate=İskonto oranı|Discount rate|Skontosatz
grossSign=Tutar işareti|Amount sign|Vorzeichen Betrag
designation=Teslimat tanımı|Supply designation|Bezeichnung der Lieferung
typeKey=Belge türü|Document type|Belegart
country=Ülke|Country|Land
postingNo=Muhasebe kayıt no|Posting no.|Buchungs-Nr.
postingRef=Kayıt referansı|Posting reference|Buchungsreferenz
receiptDate=Mal giriş tarihi|Goods receipt date|Wareneingangsdatum
contact=İlgili kişi|Contact|Ansprechpartner
postingKey=Kayıt türü|Posting key|Buchungsschlüssel
inspectionReport=Muayene raporu no|Inspection report no.|Prüfbericht-Nr.
surchargeKey=Ek ücret türü|Surcharge key|Zuschlagsschlüssel
amount=Tutar|Amount|Betrag
amountSign=Tutar işareti|Amount sign|Vorzeichen
newPrice=Yeni fiyat|New price|Neuer Preis
validFrom=Geçerlilik başlangıcı|Valid from|Gültig ab
difference=Toplam fark|Total difference|Gesamtdifferenz
differenceSign=Fark işareti|Difference sign|Vorzeichen Differenz
rate=Kur|Exchange rate|Umrechnungskurs
rateDate=Kur tarihi|Rate date|Kursdatum
totalVat=KDV toplamı|VAT total|Umsatzsteuer gesamt
totalAmount=Genel toplam|Grand total|Gesamtbetrag
totalSign=Toplam işareti|Total sign|Vorzeichen Gesamtbetrag
paymentKey=Ödeme şekli|Payment method|Zahlungsart`);

const numbered: [RegExp, string][] = [
  [/^d(\d+)$/, 'Tarih #|Date #|Termin #'], [/^t(\d+)$/, 'Saat #|Time #|Uhrzeit #'], [/^q(\d+)$/, 'Miktar #|Quantity #|Menge #'],
  [/^s(\d+)$/, 'Durum #|Status #|Status #'], [/^c(\d{3})$/, '# kayıt sayısı|Number of # records|Anzahl Satzart #'],
  [/^production(\d+)$/, 'Üretim no #|Production no. #|Produktions-Nr. #'],
  [/^receiptDate(\d)$/, 'Kabul tarihi #|Receipt date #|Eingangsdatum #'], [/^receiptNote(\d)$/, 'İrsaliye no #|Delivery note no. #|Lieferschein-Nr. #'],
  [/^receiptNoteDate(\d)$/, 'İrsaliye tarihi #|Delivery note date #|Lieferscheindatum #'],
  [/^receiptQty(\d)$/, 'Kabul miktarı #|Received quantity #|Eingangsmenge #'], [/^receiptStatus(\d)$/, 'Kabul durumu #|Receipt status #|Eingangsstatus #'],
];

export function vdaLabel(key: string): L10n {
  const hit = vdaFieldLabels[key];
  if (hit) return hit;
  for (const [re, text] of numbered) {
    const m = re.exec(key);
    if (m) return l(text.replaceAll('#', m[1]!));
  }
  return { tr: key, en: key, de: key };
}

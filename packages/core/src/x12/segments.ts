/**
 * X12 segment layouts of version 004010: which data element sits in which position. '!' marks a mandatory element,
 * '-' a position without a known name. Segments without a layout are shown with numbered fields.
 */
import { l } from '../common.ts';
import type { L10n } from '../common.ts';

export interface X12Position { /** Element numbers, more than one for a composite. */ codes: string[]; mandatory: boolean }
export interface X12SegmentDef { tag: string; title: L10n; /** Empty = the layout is not in the dictionary. */ layout: X12Position[] }

const composites: Record<string, string> = {
  C001: '355 1018 649 355 1018 649 355 1018 649 355 1018 649 355 1018 649', C002: '704 704 704 704 704', C030: '722 1528', C040: '128 127 128 127 128 127',
};
const pairs = (n: number): string => Array(n).fill('235 234').join(' ');

const source = `
ISA|I01! I02! I03! I04! I05! I06! I05! I07! I08! I09! I10! I11! I12! I13! I14! I15!|İletim başlığı|Interchange header|Kopf des Datenaustauschs
IEA|I16! I12!|İletim sonu|Interchange trailer|Ende des Datenaustauschs
TA1|I12! I08! I09! I17! I18!|İletim alındısı|Interchange acknowledgement|Quittung des Datenaustauschs
GS|479! 142! 124! 373! 337! 28! 455! 480!|Grup başlığı|Group header|Gruppenkopf
GE|97! 28!|Grup sonu|Group trailer|Gruppenende
ST|143! 329!|Mesaj başlığı|Transaction set header|Nachrichtenkopf
SE|96! 329!|Mesaj sonu|Transaction set trailer|Nachrichtenende
AK1|479! 28!|Yanıtlanan grup|Group answered|Beantwortete Gruppe
AK2|143! 329!|Yanıtlanan mesaj|Transaction set answered|Beantwortete Nachricht
AK3|721! 719! 447 720|Segment hatası|Segment error|Segmentfehler
AK4|C030! 725 723! 724|Eleman hatası|Element error|Elementfehler
AK5|717! 718 718 718 718 718|Mesajın sonucu|Result of the transaction set|Ergebnis der Nachricht
AK9|715! 97! 123! 2! 716 716 716 716 716|Grubun sonucu|Result of the group|Ergebnis der Gruppe
AMT|522! 782! 478|Tutar|Monetary amount|Geldbetrag
ATH|672! 373 380 380 373|Kaynak yetkisi|Resource authorization|Ressourcenfreigabe
BAL||Bakiye|Balance|Saldo
BFR|353! 127 328 675! 676! 373! 373 373 373 367 324 783 306|Planlı çağrı başlığı|Beginning of the planning schedule|Beginn des Lieferabrufs
BGN|353! 127! 373! 337 623 127 640 306 786|Başlangıç|Beginning|Beginn
BIG|373! 76! 373 324 328 327 640 353 306 76|Fatura başlığı|Beginning of the invoice|Beginn der Rechnung
BSN|353! 396! 373! 337! 1005 640 641|Sevk bildirimi başlığı|Beginning of the ship notice|Beginn des Lieferavis
BSS|353! 127! 373! 675! 373! 373! 328 127 367 324 676|Kısa vadeli çağrı başlığı|Beginning of the shipping schedule|Beginn des Feinabrufs
CAD|91 206 207 140 387 368 128 127 284|Taşıma ayrıntısı|Carrier detail|Transportangaben
CLD|622! 382! 103 357 355|Yük ayrıntısı|Load detail|Ladeeinheiten
CRC||Koşul göstergesi|Conditions indicator|Bedingungen
CSH|563 306 610 508 373 559 560 566 954 1004|Satış koşulları|Sales requirements|Verkaufsbedingungen
CTP|687 236 212 380 C001 648 649 782 639 499 289|Fiyat bilgisi|Pricing information|Preisangaben
CTT|354! 347 81 355 183 355 352|Toplamlar|Transaction totals|Summen
CUR|98! 100! 280 98 100 669 374 373 337 374 373 337 374 373 337 374 373 337 374 373 337|Para birimi|Currency|Währung
DD|1271 1270 128 127 1271 1270 380 1073 1271 1270|Talep ayrıntısı|Demand detail|Bedarfsdetail
DMG||Kişi bilgisi|Demographic information|Personenangaben
DTM|374! 373 337 623 1250 1251|Tarih|Date|Datum
DTP|374! 1250! 1251!|Tarih ya da dönem|Date or period|Datum oder Zeitraum
ETD|626! 627! 128 127 743|Ek taşıma|Excess transportation|Sonderfahrt
FA1||Muhasebe türü|Accounting type|Buchungsart
FA2||Muhasebe verisi|Accounting data|Buchungsdaten
FOB|146! 309 352 334 335 309 352 54 352|Navlun ve teslim koşulları|Freight and delivery terms|Fracht- und Lieferbedingungen
FST|380! 680! 681! 373! 373 374 337 128 127 783|Talep|Forecast schedule|Bedarf
GF||Mobilya navlunu|Furnished goods|Möbeltransport
HL|628! 734 735! 736|Düzey|Hierarchical level|Hierarchieebene
INC||Taksit bilgisi|Installment information|Ratenangaben
ISS|382 355 81 355 183 355 380 81|Sevkiyat özeti|Shipment summary|Versandsumme
IT1|350 358 355 212 639 ${pairs(10)}|Fatura kalemi|Invoice line|Rechnungsposition
IT3|382 355 368 383 371|Ek kalem bilgisi|Additional item data|Weitere Positionsdaten
ITA|248! 559 560 331! - 359 360|İndirim ya da ek ücret (eski)|Allowance or charge (older)|Abzug oder Zuschlag (alt)
ITD|336 333 338 370 351 446 386 362 388 389 342 352 765 107 954|Ödeme koşulları|Terms of sale|Zahlungsbedingungen
JIT|380! 337!|Saatlik miktar|Quantity by time|Menge je Uhrzeit
L7||Tarife bilgisi|Tariff reference|Tarifangaben
LDT|345! 380! 344! 373|Temin süresi|Lead time|Vorlaufzeit
LEP||Çevre izni|EPA data|Umweltangaben
LFH||Tehlikeli madde notu|Hazardous material text|Gefahrguttext
LH1||Tehlikeli madde|Hazardous material|Gefahrgut
LH2||Tehlikeli madde sınıfı|Hazard class|Gefahrgutklasse
LH3||Taşıma adı|Shipping name|Versandbezeichnung
LH4||Acil durum bilgisi|Emergency data|Notfallangaben
LHE||Boş araç sınıfı|Empty equipment class|Klasse leerer Fahrzeuge
LHR||Tehlikeli madde referansı|Hazardous reference|Gefahrgutreferenz
LHT||Sınır ötesi koşul|Transborder requirement|Grenzüberschreitende Vorgabe
LIN|350 235! 234! ${pairs(14)}|Parça|Item|Teil
LM|559! 822|Kod kaynağı|Code source|Codequelle
LQ|1270 1271|Sektör kodu|Industry code|Branchencode
MAN|88! 87! 87 88 87 87|İşaret ve numara|Marks and numbers|Markierungen und Nummern
MEA|737 738 739 C001 740 741 935 936 752 1373|Ölçü|Measurement|Maßangabe
MSG|933! 934 1470|Metin|Message text|Text
N1|98! 93 66 67 706 98|Taraf|Party|Partei
N2|93! 93|Ad devamı|Additional name|Namenszusatz
N3|166! 166|Adres|Address|Anschrift
N4|19 156 116 26 309 310|Şehir ve ülke|City and country|Ort und Land
N9|128! 127 369 373 337 623 C040|Referans|Reference|Referenz
NM1|98! 1065! 1035 1036 1037 1038 1039 66 67 706 98|Kişi ya da kurum|Person or organization|Person oder Organisation
NTE|363 352!|Not|Note|Notiz
OTI|110! 128! 127! 142 124 373 337 28 329 143 480 353 640 346 306 305 641|Değerlendirilen mesaj|Transaction evaluated|Beurteilte Nachricht
PAL|883 884 885 356 395 355 82 189 65 355 384 355 385 355 399 810|Palet bilgisi|Pallet information|Palettenangaben
PAM|673 380 C001 522 782 344 374 373 337 374 373 337 1004 954 1073|Dönem tutarı|Period amount|Periodenbetrag
PER|366! 93 365 364 365 364 365 364 443|İlgili kişi|Contact|Ansprechpartner
PID|349! 750 559 751 352 752 822 1073 819|Tanım|Description|Bezeichnung
PKG|349 753 559 754 352 400|Ambalaj ve işaretleme|Packaging and marking|Verpackung und Kennzeichnung
PO3|371! 373 236 212 639 380! 355! 352|Ek kalem ayrıntısı|Additional item detail|Weitere Positionsangaben
PO4|356 357 355 103 187 384 355 385 355 82 189 65 355 810 752 350 350 1470|Paket özellikleri|Item packaging|Packvorgaben
PRF|324! 328 327 373 350 367 92|Sipariş|Purchase order|Bestellung
PRS|682! 352|Parça durumu|Part release status|Teilestatus
PWK|755! 756 757 98 66 67 352 C002 1525|Ek belge|Paperwork|Begleitpapiere
QTY|673! 380 C001 61|Miktar|Quantity|Menge
R4|115! 309 310 114 26 174 113 156|Liman|Port|Hafen
RED|352! 1609 559 822 1270 1271|İlgili veri|Related data|Bezugsdaten
REF|128! 127 352 C040|Referans|Reference|Referenz
SAC|248! 1300 559 1301 610 378 332 118 355 380 380 331 127 770 352 819|İndirim ya da ek ücret|Allowance or charge|Abzug oder Zuschlag
SDP|678! 679! 678 679 678 679 678 679|Teslimat düzeni|Delivery pattern|Lieferrhythmus
SDQ|355! 66 67! 380! 67 380 67 380 67 380 67 380 67 380 67 380 67 380 67 380 67 380 310|Yere göre miktar|Quantity by destination|Menge je Empfangsort
SHP|673 380 374 373 337 373 337|Sevk ya da kabul bilgisi|Shipped or received|Versand oder Eingang
SLN|350! 350 662! 380 C001 212 639 662 ${pairs(10)}|Alt kalem|Subline item|Unterposition
SN1|350 382! 355! 646 330 355 728 668|Sevk miktarı|Quantity shipped|Versandmenge
SR||İstenen hizmet zamanı|Service schedule|Leistungszeitplan
TAX|325 309 310 309 310 309 310 309 310 309 310 441 1179|Vergi bilgisi|Tax reference|Steuerangaben
TC2||Mal sınıfı|Commodity|Warenklasse
TD1|103 80 23 22 79 187 81 355 183 355|Paketler ve ağırlık|Packages and weight|Packstücke und Gewicht
TD3|40 206 207 187 81 355 102 407 225 24|Araç|Equipment|Fahrzeug
TD4|152 208 209 352 1073|Tehlikeli madde|Hazardous material|Gefahrgut
TD5|133 66 67 91 387 368 309 310 731 732 733 284 284 284 26|Taşıyıcı ve güzergah|Carrier and routing|Frachtführer und Leitweg
TDS|610! 610 610 610|Fatura toplamı|Invoice total|Rechnungssumme
TED|647! 3 721 719 722 725 724 961|Hata ayrıntısı|Error detail|Fehlerangabe
TSD|350 219|Araçtaki yer|Position on the trailer|Position im Fahrzeug
TXI|963! 782 954 955 956 441 662 828 325 350|Vergi|Tax|Steuer
UIT|C001! 212 639|Birim|Unit|Einheit
UNT|355! 212 639|Birim (eski)|Unit (older)|Einheit (alt)
V1|597 182 26 55 140 249 854 897 91|Gemi|Vessel|Schiff
XPO|324! 324 66 67|Bağlı siparişler|Preassigned orders|Vorab vergebene Bestellungen
YNQ||Evet hayır sorusu|Yes/no question|Ja-Nein-Frage`;

export const x12Segments: Record<string, X12SegmentDef> = Object.fromEntries(source.trim().split('\n').map((row) => {
  const [tag = '', layout = '', ...title] = row.split('|');
  return [tag, {
    tag, title: l(title.join('|')),
    layout: layout === '' ? [] : layout.split(' ').map((c): X12Position => {
      const code = c.replace('!', '');
      return { codes: (composites[code] ?? code).split(' '), mandatory: c.endsWith('!') };
    }),
  }];
}));
/** Is the component separator allowed in this position? Unknown segments: maybe. */
export function isComposite(tag: string, index: number): boolean {
  const def = x12Segments[tag];
  return !def || def.layout.length === 0 || (def.layout[index]?.codes.length ?? 1) > 1;
}

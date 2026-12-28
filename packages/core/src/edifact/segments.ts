/** Segment layouts: which data element sits in which position. Newer directories only append, so one table serves all. */
import { l } from '../common.ts';
import type { L10n } from '../common.ts';

export interface SegmentDef { tag: string; title: L10n; /** One entry per element, each a list of component codes. */ layout: string[][] }

const composites: Record<string, string> = Object.fromEntries(`
C002 1001 1131 3055 1000
C012 7365 1131 3055 7364
C019 4277 1131 3055 4276
C040 3127 1131 3055 3128
C056 3413 3412
C058 3124 3124 3124 3124 3124
C059 3042 3042 3042 3042
C076 3148 3155
C077 1508 7008
C078 3194 3192 3192 6345
C080 3036 3036 3036 3036 3036 3045
C082 3039 1131 3055
C088 3433 1131 3055 3434 1131 3055 3432 3436
C100 4053 1131 3055 4052 4052
C106 1004 1056 1060
C107 4441 1131 3055
C108 4440 4440 4440 4440 4440
C110 4277 1131 3055 4276 4276
C112 2475 2009 2151 2152
C128 5419 5420 5284 6411
C138 5394 5393
C174 6411 6314 6162 6152 6432
C186 6063 6060 6411
C202 7065 1131 3055 7064
C205 8351 8078 8092
C206 7402 7405 4405
C208 7402 7402
C210 7102 7102 7102 7102 7102 7102 7102 7102 7102 7102
C211 6411 6168 6140 6008
C212 7140 7143 1131 3055
C213 7224 7065 1131 3055 7064 7233
C214 7161 1131 3055 7160 7160
C215 9303 1131 3055 9302
C218 7419 1131 3055
C219 8335 8334
C220 8067 8066
C222 8213 1131 3055 8212 8453
C223 7106 6411
C224 8155 1131 3055 8154
C228 8179 8178
C233 7273 1131 3055 7273 1131 3055
C234 7124 7088
C235 8158 8186
C236 8246 8246 8246
C237 8260 1131 3055 3207
C239 6246 6411
C240 7037 1131 3055 7036 7036
C241 5153 1131 3055 5152
C243 5279 1131 3055 5278 5273 1131 3055
C270 6069 6066 6411
C273 7009 1131 3055 7008 7008 3453
C279 6064 6063
C280 6411 6162 6152
C286 1050 1159 1131 3055
C288 5389 1131 3055 5388
C329 2013 2015 2017
C401 8457 8459 7130
C402 7077 7064 7143 7064 7143
C501 5245 5482 5249 1131 3055
C502 6313 6321 6155 6154
C503 1004 1373 1366 3453
C504 6347 6345 6343 6348
C506 1153 1154 1156 1056 1060
C507 2005 2380 2379
C509 5125 5118 5375 5387 5284 6411
C516 5025 5004 6345 6343 4405
C517 3225 1131 3055 3224
C519 3223 1131 3055 3222
C522 4403 4401 1131 3055 4400
C523 6350 6353
C524 4079 1131 3055 4078
C529 7365 1131 3055 7187
C531 7075 7233 7073
C532 8395 8393
C533 5289 1131 3055
C534 4439 4431 4461 1131 3055 4435
C536 4065 1131 3055
C537 4219 1131 3055
C550 7295 1131 3055 7294
C552 1230 5189
C553 3233 1131 3055 3232
C555 9011 1131 3055 9010
C556 9013 1131 3055 9012
C564 7007 1131 3055 7006
C601 9015 1131 3055
C703 7085 1131 3055
C821 7501 1131 3055 7500
C822 7503 1131 3055 7502
C823 7505 1131 3055 7504
C824 7507 1131 3055 7506
C825 7509 1131 3055 7508
C826 1229 1131 3055 1228
C827 7511 1131 3055
C829 5495 1082
C849 3301 3285
C850 4405 3036
C889 7111 1131 3055 7110 7110
C901 9321 1131 3055
C960 4295 1131 3055 4294
S001 0001 0002
S002 0004 0007 0008
S003 0010 0007 0014
S004 0017 0019
S005 0022 0025
S006 0040 0007
S007 0044 0007
S008 0052 0054 0057
S009 0065 0052 0054 0051 0057
S010 0070 0073
S011 0098 0104`.trim().split('\n').map((r) => [r.slice(0, 4), r.slice(5)]));

const source = `
AJT|4465 1082|Düzeltme|Adjustment|Anpassung
ALC|5463 C552 4471 1227 C214|İndirim ya da masraf|Allowance or charge|Zu- oder Abschlag
ALI|3239 9213 4183 4183 4183 4183 4183|Menşe ve özel koşullar|Origin and conditions|Ursprung und Bedingungen
APR|4043 C138 C960|Ek fiyat bilgisi|Additional price information|Zusätzliche Preisinformation
BGM|C002 C106 1225 4343|Belge başlığı|Beginning of message|Beginn der Nachricht
CAV|C889|Özellik değeri|Characteristic value|Merkmalswert
CCI|7059 C502 C240|Özellik|Characteristic|Merkmal
CDI|7001 C564|Fiziksel durum|Physical state|Physischer Zustand
CED|1501|Bilgisayar ortamı|Computer environment|Rechnerumgebung
CNI|1490 C503 1312|Gönderi|Consignment|Sendung
CNT|C270|Kontrol toplamı|Control total|Kontrollsumme
COD|7503 C823 C824|Bileşen bilgisi|Component details|Komponentendetails
COM|C076|İletişim|Communication contact|Kommunikationsverbindung
CPS|7164 7166 7075|Paket düzeyi|Consignment packing sequence|Packstückfolge
CTA|3139 C056|İlgili kişi|Contact|Ansprechpartner
CUX|C504 C504 5402 6341|Para birimi|Currencies|Währungen
DAM|7493 C821 C822 C825 C826|Hasar|Damage|Schaden
DGS|8273 C205 C234 C223 8339 8364 8410 8126 C235 C236 8255 8325 8211|Tehlikeli madde|Dangerous goods|Gefahrgut
DIM|6145 C211|Boyutlar|Dimensions|Abmessungen
DLI|1073 1082|Belge satırı|Document line|Belegposition
DLM|4455 C522 C214 4457|Teslimat sınırlaması|Delivery limitations|Lieferbeschränkungen
DOC|C002 C503 3153 1220 1218|Belge ayrıntısı|Document details|Dokumentendetails
DTM|C507|Tarih / saat|Date / time|Datum / Uhrzeit
EFI|C077|Harici dosya bağlantısı|External file link|Verweis auf externe Datei
EQA|8053 C237|Bağlı ekipman|Attached equipment|Verbundene Ausrüstung
EQD|8053 C237 C224 8077 8249 8169|Ekipman|Equipment|Ausrüstung
EQN|C523|Birim sayısı|Number of units|Anzahl Einheiten
ERC|C901|Uygulama hatası|Application error|Anwendungsfehler
FII|3035 C078 C088 3207|Banka bilgisi|Financial institution|Finanzinstitut
FTX|4451 4453 C107 C108 3453|Serbest metin|Free text|Freier Text
GDS|C703 C703 C703 C703 C703|Yükün niteliği|Nature of cargo|Art der Ladung
GEI|9649 C012 7187|İşlem bilgisi|Processing information|Verarbeitungsinformation
GID|1496 C213 C213 C213 C213 C213|Yük kalemi|Goods item|Warenposition
GIN|7405 C208 C208 C208 C208 C208|Kimlik numarası|Identity number|Identifikationsnummer
GIR|7297 C206 C206 C206 C206 C206|İlişkili kimlik numaraları|Related identification numbers|Zugehörige Identnummern
GIS|C529|İşlem göstergesi|General indicator|Allgemeines Kennzeichen
HAN|C524 C218|Elleçleme talimatı|Handling instructions|Handhabungshinweise
IMD|7077 7081 C273 7383|Ürün tanımı|Item description|Artikelbeschreibung
INP|C849 C522 C850 1229|Talimat|Parties and instruction|Beteiligte und Anweisung
INV|4501 7491 4499 4503 C522|Stok hareketi|Inventory management|Bestandsführung
LIN|1082 1229 C212 C829 1222 7083|Satır|Line item|Positionsdaten
LOC|3227 C517 C519 C553 5479|Yer|Location|Ortsangabe
MEA|6311 C502 C174 7383|Ölçü|Measurement|Maße
MOA|C516|Tutar|Monetary amount|Geldbetrag
NAD|3035 C082 C058 C080 C059 3164 3229 3251 3207|Taraf ve adres|Name and address|Name und Anschrift
PAC|7224 C531 C202 C402 C532|Ambalaj|Package|Packstück
PAI|C534|Ödeme talimatı|Payment instruction|Zahlungsanweisung
PAT|4279 C110 C112|Ödeme koşulu|Payment terms|Zahlungsbedingungen
PCD|C501|Oran|Percentage|Prozentangabe
PCI|4233 C210 8275 C827|Paket işareti|Package identification|Packstückidentifikation
PGI|5379 C288|Ürün grubu|Product group|Produktgruppe
PIA|4347 C212 C212 C212 C212 C212|Ek ürün numaraları|Additional product identifiers|Zusätzliche Produktidentifikation
PRI|C509 5213|Fiyat|Price|Preisangabe
PYT|4279 C019 2475 2009 2151 2152|Ödeme koşulu|Payment terms|Zahlungsbedingungen
QTY|C186|Miktar|Quantity|Menge
QVR|C279 4221 C960|Miktar sapması|Quantity variance|Mengenabweichung
RCS|7293 C550 1229|Gereklilik ve koşullar|Requirements and conditions|Anforderungen und Bedingungen
RFF|C506|Referans|Reference|Referenz
RNG|6167 C280|Aralık|Range|Bereich
RTE|C128|Oran bilgisi|Rate details|Tarifangabe
SCC|4017 4493 C329|Teslimat planı koşulu|Scheduling conditions|Lieferplanbedingung
SEL|9308 C215 4517|Mühür|Seal|Siegel
SEQ|1229 C286|Sıra bilgisi|Sequence details|Folgeangabe
SGP|C237 7224|Yükün dağılımı|Split goods placement|Verteilung der Ladung
STG|9421 6426 6428|Aşamalar|Stages|Stufen
STS|C601 C555 C556 C556 C556 C556 C556|Durum|Status|Status
TAX|5283 C241 C533 5286 C243 5305 3446 1227 5307|Vergi|Duty, tax or fee|Steuer oder Abgabe
TDT|8051 8028 C220 C228 C040 8101 C401 C222 8281|Taşıma bilgisi|Transport details|Transportangaben
TMD|C219 8332 8341|Taşıma hareketi|Transport movement|Transportbewegung
TMP|6245 C239|Sıcaklık|Temperature|Temperatur
TOD|4055 4215 C100|Teslim koşulu|Terms of delivery|Lieferbedingungen
TPL|C222|Taşıma yeri|Transport placement|Transportplatzierung
TSR|C536 C233 C537 C703|Taşıma hizmeti|Transport service|Transportdienst
UCD|0085 S011|Hatalı eleman|Data element error|Fehlerhaftes Datenelement
UCF|0048 S006 S007 0083 0085|Grup yanıtı|Group response|Gruppenantwort
UCI|0020 S002 S003 0083 0085 0135|İletim yanıtı|Interchange response|Antwort auf Datenaustausch
UCM|0062 S009 0083 0085 0135|Mesaj yanıtı|Message response|Nachrichtenantwort
UCS|0096 0085|Hatalı segment|Segment error|Fehlerhaftes Segment
UNB|S001 S002 S003 S004 0020 S005 0026 0029 0031 0032 0035|İletim başlığı|Interchange header|Nutzdaten-Kopfsegment
UNG|0038 S006 S007 S004 0048 0051 S008 0058|Grup başlığı|Group header|Gruppen-Kopfsegment
UNE|0060 0048|Grup sonu|Group trailer|Gruppen-Endsegment
UNH|0062 S009 0068 S010|Mesaj başlığı|Message header|Nachrichten-Kopfsegment
UNS|0081|Bölüm ayracı|Section control|Abschnittskontrolle
UNT|0074 0062|Mesaj sonu|Message trailer|Nachrichten-Endsegment
UNZ|0036 0020|İletim sonu|Interchange trailer|Nutzdaten-Endsegment`;

export const segments: Record<string, SegmentDef> = Object.fromEntries(source.trim().split('\n').map((row) => {
  const [tag = '', layout = '', ...title] = row.split('|');
  return [tag, { tag, title: l(title.join('|')), layout: layout.split(' ').map((c) => (/^[CS]/.test(c) ? composites[c]!.split(' ') : [c])) }];
}));

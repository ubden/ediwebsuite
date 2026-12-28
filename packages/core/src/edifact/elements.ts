/** Data element dictionary: code, format, name in Turkish, English, German. Names are worded by this project. */
import { l } from '../common.ts';
import type { L10n } from '../common.ts';

export interface ElementDef { code: string; numeric: boolean; max: number; label: L10n }

const source = `
0001 an4 Karakter seti|Character set|Zeichensatz
0002 an1 Sözdizimi sürümü|Syntax version|Syntaxversion
0004 an35 Gönderen|Sender|Absender
0007 an4 Kimlik türü|Identification qualifier|Teilnehmerbezeichnung Qualifier
0008 an35 Gönderen iç adresi|Sender internal address|Adresse für Rückleitung
0010 an35 Alıcı|Recipient|Empfänger
0014 an35 Alıcı iç adresi|Recipient internal address|Weiterleitungsadresse
0017 n8 Hazırlanma tarihi|Date of preparation|Erstellungsdatum
0019 n4 Hazırlanma saati|Time of preparation|Erstellungszeit
0020 an14 İletim referansı|Interchange control reference|Datenaustauschreferenz
0022 an14 Alıcı parolası|Recipient password|Referenz oder Passwort
0025 an2 Parola türü|Password qualifier|Passwort-Qualifier
0026 an14 Uygulama referansı|Application reference|Anwendungsreferenz
0029 a1 Öncelik|Processing priority|Verarbeitungspriorität
0031 n1 Onay isteği|Acknowledgement request|Bestätigungsanforderung
0032 an35 İletişim anlaşması|Interchange agreement|Austauschvereinbarung
0035 n1 Test göstergesi|Test indicator|Test-Kennzeichen
0036 n6 Mesaj ya da grup sayısı|Number of messages or groups|Anzahl Nachrichten oder Gruppen
0038 an6 Grup kimliği|Group identification|Gruppenkennung
0040 an35 Uygulama göndereni|Application sender|Anwendungsabsender
0044 an35 Uygulama alıcısı|Application recipient|Anwendungsempfänger
0048 an14 Grup referansı|Group reference|Gruppenreferenz
0051 an3 Yöneten kurum|Controlling agency|Verwaltende Organisation
0052 an3 Sürüm|Version|Version
0054 an3 Yayım|Release|Freigabe
0057 an6 Alt küme kodu|Association code|Anwendungscode
0058 an14 Uygulama parolası|Application password|Anwendungspasswort
0060 n6 Mesaj sayısı|Number of messages|Anzahl Nachrichten
0062 an14 Mesaj referansı|Message reference|Nachrichtenreferenz
0065 an6 Mesaj tipi|Message type|Nachrichtentyp
0068 an35 Ortak erişim referansı|Common access reference|Allgemeine Zugriffsreferenz
0070 n2 Aktarım sırası|Sequence of transfers|Übermittlungsfolgenummer
0073 a1 İlk ya da son aktarım|First or last transfer|Erste oder letzte Übermittlung
0074 n10 Segment sayısı|Number of segments|Anzahl Segmente
0081 a1 Bölüm ayracı|Section identification|Abschnittskennung
0083 an3 Sonuç|Action|Aktion
0085 an3 Sözdizimi hatası|Syntax error|Syntaxfehler
0096 n6 Segmentin konumu|Segment position|Segmentposition
0098 n3 Hatalı elemanın konumu|Erroneous element position|Position fehlerhaftes Element
0104 n3 Hatalı bileşenin konumu|Erroneous component position|Position fehlerhafte Komponente
0135 an3 Hatalı servis segmenti|Service segment in error|Fehlerhaftes Servicesegment
1000 an35 Belge adı|Document name|Dokumentenname
1001 an3 Belge türü|Document type|Dokumentenart
1004 an70 Belge no|Document number|Dokumentennummer
1050 an10 Sıra no|Sequence number|Folgenummer
1056 an9 Sürüm|Version|Version
1060 an6 Değişiklik no|Revision number|Revisionsnummer
1073 an3 Belge satırı göstergesi|Document line indicator|Belegpositionskennzeichen
1082 an6 Satır no|Line number|Positionsnummer
1131 an17 Kod listesi|Code list|Codeliste
1153 an3 Referans türü|Reference type|Referenzart
1154 an70 Referans no|Reference number|Referenznummer
1156 an6 Belge satır no|Document line number|Zeilennummer im Dokument
1159 an3 Sıra kaynağı|Sequence source|Folgenummernquelle
1218 n2 Asıl nüsha sayısı|Number of originals|Anzahl Originale
1220 n2 Kopya sayısı|Number of copies|Anzahl Kopien
1222 n2 Yapı seviyesi|Configuration level|Konfigurationsebene
1225 an3 Mesaj işlevi|Message function|Nachrichtenfunktion
1227 an3 Hesaplama sırası|Calculation sequence|Kalkulationsfolge
1228 an35 İstenen işlem metni|Action text|Handlungstext
1229 an3 İstenen işlem|Action code|Handlungsanforderung
1230 an35 İndirim ya da masraf no|Allowance or charge number|Zu- oder Abschlagsnummer
1245 an3 Durum göstergesi|Status indicator|Statusanzeige
1312 n4 Yükleme sırası|Loading sequence|Ladereihenfolge
1366 an70 Belge kaynağı|Document source|Dokumentenquelle
1373 an3 Belge durumu|Document status|Dokumentenstatus
1490 n5 Gönderi sırası|Consignment number|Sendungsposition
1496 n6 Yük kalemi no|Goods item number|Warenpositionsnummer
1501 an3 Bilgisayar ortamı|Computer environment|Rechnerumgebung
1508 an35 Dosya adı|File name|Dateiname
2005 an3 Tarih türü|Date type|Datumsart
2009 an3 Zaman ilişkisi|Time relation|Zeitbezug
2013 an3 Sıklık|Frequency|Häufigkeit
2015 an3 Sevk düzeni|Despatch pattern|Versandmuster
2017 an3 Sevk zamanı|Despatch timing|Versandzeitpunkt
2151 an3 Süre türü|Period type|Zeitraumart
2152 n3 Süre sayısı|Number of periods|Anzahl Zeiträume
2379 an3 Tarih biçimi|Date format|Datumsformat
2380 an35 Tarih / saat|Date / time|Datum / Uhrzeit
2475 an3 Ödeme zamanı referansı|Payment time reference|Zahlungszeitbezug
3035 an3 Taraf rolü|Party role|Beteiligtenrolle
3036 an70 Ad|Name|Name
3039 an35 Taraf kodu|Party code|Beteiligtencode
3042 an35 Sokak|Street|Straße
3045 an3 Ad biçimi|Name format|Namensformat
3055 an3 Kodu veren kurum|Code issued by|Code vergeben durch
3124 an35 Ad ve adres satırı|Name and address line|Namens- und Anschriftszeile
3127 an17 Taşıyıcı kodu|Carrier code|Frachtführercode
3128 an35 Taşıyıcı adı|Carrier name|Frachtführername
3139 an3 İlgili kişi görevi|Contact function|Funktion des Ansprechpartners
3148 an512 İletişim no|Communication number|Kommunikationsnummer
3153 an3 İletişim kanalı|Communication channel|Kommunikationskanal
3155 an3 Kanal türü|Channel type|Kanalart
3164 an35 Şehir|City|Ort
3192 an35 Hesap sahibi|Account holder|Kontoinhaber
3194 an35 Hesap no|Account number|Kontonummer
3207 an3 Ülke|Country|Land
3222 an70 İlişkili yer 1|Related place 1|Zugehöriger Ort 1
3223 an35 İlişkili yer 1 kodu|Related place 1 code|Zugehöriger Ort 1 Code
3224 an256 Yer adı|Place name|Ortsname
3225 an35 Yer kodu|Place code|Ortscode
3227 an3 Yer türü|Place type|Ortsart
3228 an70 Bölge|Region|Region
3229 an9 Bölge kodu|Region code|Regionscode
3232 an70 İlişkili yer 2|Related place 2|Zugehöriger Ort 2
3233 an35 İlişkili yer 2 kodu|Related place 2 code|Zugehöriger Ort 2 Code
3239 an3 Menşe ülke|Country of origin|Ursprungsland
3251 an17 Posta kodu|Postcode|Postleitzahl
3285 an17 Talimatı alan|Recipient of instruction|Empfänger der Anweisung
3301 an17 Talimatı veren|Party giving instruction|Anweisender
3412 an256 İlgili kişi|Contact name|Ansprechpartner
3413 an17 Bölüm ya da kişi kodu|Department or person code|Abteilungs- oder Personencode
3432 an70 Banka adı|Bank name|Bankname
3433 an17 Banka kodu|Bank code|Bankcode
3434 an17 Şube no|Branch number|Filialnummer
3436 an70 Şube yeri|Branch place|Filialort
3446 an20 Vergi no|Tax number|Steuernummer
3453 an3 Dil|Language|Sprache
4000 an35 Referans sürümü|Reference version|Referenzversion
4017 an3 Teslimat planı durumu|Delivery plan status|Lieferplanstatus
4043 an3 Ticaret sınıfı|Class of trade|Handelsklasse
4052 an70 Teslim koşulu metni|Delivery terms text|Lieferbedingung Text
4053 an3 Teslim koşulu|Delivery terms|Lieferbedingung
4055 an3 Teslim koşulu işlevi|Delivery terms function|Funktion der Lieferbedingung
4065 an3 Taşıma sözleşmesi|Contract and carriage condition|Beförderungsbedingung
4078 an512 Elleçleme talimatı|Handling instruction|Handhabungshinweis
4079 an3 Elleçleme kodu|Handling code|Handhabungscode
4183 an3 Özel koşul|Special condition|Besondere Bedingung
4215 an3 Navlun ödeme şekli|Freight payment method|Frachtzahlungsart
4219 an3 Taşıma önceliği|Transport priority|Transportpriorität
4221 an3 Sapma türü|Discrepancy|Abweichung
4233 an3 İşaretleme talimatı|Marking instruction|Markierungsanweisung
4276 an35 Ödeme koşulu metni|Payment terms text|Zahlungsbedingung Text
4277 an17 Ödeme koşulu kodu|Payment terms code|Zahlungsbedingung Code
4279 an3 Ödeme koşulu türü|Payment terms type|Art der Zahlungsbedingung
4294 an35 Değişiklik nedeni metni|Change reason text|Änderungsgrund Text
4295 an3 Değişiklik nedeni|Change reason|Änderungsgrund
4343 an3 Yanıt türü|Response type|Antwortart
4347 an3 Ürün kimliği işlevi|Product identifier function|Funktion der Produktidentifikation
4400 an35 Talimat|Instruction|Anweisung
4401 an3 Talimat kodu|Instruction code|Anweisungscode
4403 an3 Talimat türü|Instruction type|Anweisungsart
4404 an256 Durum metni|Status text|Statustext
4405 an3 Durum|Status|Status
4431 an3 Ödeme güvencesi|Payment guarantee|Zahlungsgarantie
4435 an3 Ödeme kanalı|Payment channel|Zahlungskanal
4439 an3 Ödeme şartı|Payment condition|Zahlungsbedingung
4440 an512 Serbest metin|Free text|Freier Text
4441 an17 Metin kodu|Text code|Textcode
4451 an3 Metnin konusu|Text subject|Textbezug
4453 an3 Metin işlevi|Text function|Textfunktion
4455 an3 Bekleyen sipariş|Back order|Rückstandsauftrag
4457 an3 İkame kodu|Substitution code|Ersatzcode
4461 an3 Ödeme aracı|Payment means|Zahlungsmittel
4465 an3 Düzeltme nedeni|Adjustment reason|Anpassungsgrund
4471 an3 Hesaplaşma|Settlement|Abrechnung
4493 an3 Teslimat gerekliliği|Delivery requirement|Lieferanforderung
4499 an3 Hareket nedeni|Movement reason|Bewegungsgrund
4501 an3 Hareket yönü|Movement direction|Bewegungsrichtung
4503 an3 Bakiye yöntemi|Balance method|Saldenart
4517 an3 Mühür durumu|Seal condition|Siegelzustand
5004 n35 Tutar|Amount|Betrag
5025 an3 Tutar türü|Amount type|Betragsart
5118 n15 Fiyat|Price|Preis
5125 an3 Fiyat türü|Price type|Preisart
5152 an35 Vergi adı|Tax name|Steuername
5153 an3 Vergi türü|Tax type|Steuerart
5189 an3 İndirim ya da masraf nedeni|Allowance or charge reason|Grund Zu- oder Abschlag
5213 an3 Alt satır fiyat değişimi|Sub-line price change|Preisänderung Unterposition
5245 an3 Oran türü|Percentage type|Prozentsatzart
5249 an3 Oranın dayanağı|Percentage basis|Prozentsatzbasis
5273 an12 Vergi oranı dayanağı|Tax rate basis|Steuersatzbasis
5278 an17 Vergi oranı|Tax rate|Steuersatz
5279 an7 Vergi oranı kodu|Tax rate code|Steuersatzcode
5283 an3 Vergi işlevi|Tax function|Steuerfunktion
5284 n9 Fiyatın geçerli olduğu miktar|Price basis quantity|Preisbasis
5286 an15 Vergi matrahı|Tax base|Steuerbasis
5289 an6 Vergi hesabı|Tax account|Steuerkonto
5305 an3 Vergi kategorisi|Tax category|Steuerkategorie
5307 an3 Vergi yükümlüsü|Tax liable party|Steuerpflichtiger
5375 an3 Fiyat kodu|Price code|Preiscode
5379 an3 Ürün grubu türü|Product group type|Produktgruppenart
5387 an3 Fiyat belirteci|Price specification|Preisspezifikation
5388 an35 Ürün grubu|Product group|Produktgruppe
5389 an25 Ürün grubu kodu|Product group code|Produktgruppencode
5393 an3 Fiyat çarpanı türü|Price multiplier type|Preisfaktorart
5394 n12 Fiyat çarpanı|Price multiplier|Preisfaktor
5402 n12 Döviz kuru|Exchange rate|Wechselkurs
5419 an3 Oran türü|Rate type|Tarifart
5420 n15 Birim oran|Unit rate|Tarif je Einheit
5463 an3 İndirim ya da masraf|Allowance or charge|Zu- oder Abschlag
5479 an3 Yer ilişkisi|Place relation|Ortsbeziehung
5482 n10 Oran|Percentage|Prozentsatz
5495 an3 Alt satır göstergesi|Sub-line indicator|Unterpositionskennzeichen
6008 n15 Yükseklik|Height|Höhe
6060 n35 Miktar|Quantity|Menge
6063 an3 Miktar türü|Quantity type|Mengenart
6064 n15 Miktar farkı|Quantity difference|Mengendifferenz
6066 n18 Kontrol değeri|Control value|Kontrollwert
6069 an3 Kontrol türü|Control type|Kontrollart
6140 n15 Genişlik|Width|Breite
6145 an3 Boyut türü|Dimension type|Art der Abmessung
6152 n18 Üst sınır|Range maximum|Obergrenze
6154 an70 Ölçü özelliği|Measurement attribute|Maßeigenschaft
6155 an17 Ölçü özelliği kodu|Measurement attribute code|Maßeigenschaftscode
6162 n18 Alt sınır|Range minimum|Untergrenze
6167 an3 Aralık türü|Range type|Bereichsart
6168 n15 Uzunluk|Length|Länge
6245 an3 Sıcaklık türü|Temperature type|Temperaturart
6246 n15 Sıcaklık|Temperature|Temperatur
6311 an3 Ölçünün uygulandığı yer|Measurement purpose|Verwendungszweck der Messung
6313 an3 Ölçülen büyüklük|Measured attribute|Gemessene Größe
6314 an18 Ölçü değeri|Measurement value|Messwert
6321 an3 Ölçü anlamı|Measurement significance|Messwertbedeutung
6341 an3 Döviz piyasası|Currency market|Devisenmarkt
6343 an3 Para birimi rolü|Currency role|Währungsrolle
6345 an3 Para birimi|Currency|Währung
6347 an3 Para birimi kullanımı|Currency usage|Währungsverwendung
6348 n4 Kur tabanı|Rate base|Kursbasis
6350 n15 Birim sayısı|Number of units|Anzahl Einheiten
6353 an3 Birim sayısı türü|Type of number of units|Art der Einheitenanzahl
6411 an8 Ölçü birimi|Unit of measure|Maßeinheit
6426 n2 Aşama sayısı|Number of stages|Anzahl Stufen
6428 n2 Geçerli aşama|Actual stage|Aktuelle Stufe
6432 n2 Anlamlı basamak|Significant digits|Signifikante Stellen
7001 an3 Fiziksel durum türü|Physical state type|Art des physischen Zustands
7006 an35 Fiziksel durum|Physical state|Physischer Zustand
7007 an3 Fiziksel durum kodu|Physical state code|Code physischer Zustand
7008 an256 Tanım|Description|Beschreibung
7009 an17 Tanım kodu|Description code|Beschreibungscode
7036 an35 Özellik|Characteristic|Merkmal
7037 an17 Özellik kodu|Characteristic code|Merkmalscode
7059 an3 Özellik sınıfı|Property class|Merkmalsklasse
7064 an35 Ambalaj adı|Package type name|Packmittelname
7065 an17 Ambalaj kodu|Package type|Packmittelcode
7073 an3 Ambalaj koşulu|Packaging terms|Verpackungsbedingung
7075 an3 Ambalaj seviyesi|Packaging level|Verpackungsebene
7077 an3 Tanım biçimi|Description format|Beschreibungsformat
7081 an3 Tanımlanan özellik|Described characteristic|Beschriebenes Merkmal
7083 an3 Yapı kodu|Configuration code|Konfigurationscode
7085 an3 Yükün niteliği|Nature of cargo|Art der Ladung
7088 an8 Parlama noktası|Flashpoint|Flammpunkt
7102 an35 Sevk işareti|Shipping mark|Versandmarkierung
7106 n3 Sevkiyat parlama noktası|Shipment flashpoint|Flammpunkt der Sendung
7110 an35 Özellik değeri|Characteristic value|Merkmalswert
7111 an3 Özellik değeri kodu|Characteristic value code|Merkmalswertcode
7124 n4 UN numarası|UN number|UN-Nummer
7130 an17 Müşteri onay no|Customer authorisation number|Kundengenehmigungsnummer
7140 an35 Ürün no|Item number|Artikelnummer
7143 an3 Ürün no türü|Item number type|Art der Artikelnummer
7160 an35 Özel hizmet|Special service|Sonderleistung
7161 an3 Özel hizmet kodu|Special service code|Sonderleistungscode
7164 an35 Paket düzeyi no|Hierarchy number|Hierarchienummer
7166 an35 Üst paket düzeyi no|Parent hierarchy number|Übergeordnete Hierarchienummer
7187 an17 İşlem türü|Process type|Verarbeitungsart
7224 n8 Paket sayısı|Number of packages|Anzahl Packstücke
7233 an3 Ambalaj bilgisi|Packaging information|Verpackungsinformation
7273 an3 Taşıma hizmeti|Transport service|Transportdienst
7293 an3 Konu türü|Subject type|Sachgebietsart
7294 an35 Gereklilik|Requirement|Anforderung
7295 an17 Gereklilik kodu|Requirement code|Anforderungscode
7297 an3 Küme türü|Set type|Satzart
7364 an35 İşlem göstergesi metni|Processing indicator text|Verarbeitungskennzeichen Text
7365 an3 İşlem göstergesi|Processing indicator|Verarbeitungskennzeichen
7383 an3 Yüzey ya da katman|Surface or layer|Oberfläche oder Schicht
7402 an35 Kimlik no|Identity number|Identnummer
7405 an3 Kimlik no türü|Identity number type|Art der Identnummer
7419 an4 Tehlikeli madde sınıfı|Dangerous goods class|Gefahrgutklasse
7491 an3 Stok durumu|Inventory type|Bestandsart
7493 an3 Hasarın yeri|Damage type qualifier|Schadensbereich
7500 an35 Hasar türü|Type of damage|Schadensart
7501 an3 Hasar türü kodu|Type of damage code|Schadensartcode
7502 an35 Hasarlı bölge|Damaged area|Schadensstelle
7503 an3 Birim türü niteleyicisi|Unit type qualifier|Einheitenart Qualifier
7504 an35 Bileşen türü|Component type|Komponentenart
7505 an3 Bileşen türü kodu|Component type code|Komponentenartcode
7506 an35 Bileşen malzemesi|Component material|Komponentenmaterial
7507 an3 Bileşen malzemesi kodu|Component material code|Komponentenmaterialcode
7508 an35 Hasarın ağırlığı|Damage severity|Schadensschwere
7509 an3 Hasarın ağırlığı kodu|Damage severity code|Schadensschwerecode
7511 an3 Etiket türü|Marking type|Markierungsart
8028 an17 Sefer no|Conveyance reference|Fahrtnummer
8051 an3 Taşıma aşaması|Transport stage|Transportabschnitt
8053 an3 Ekipman türü|Equipment type|Ausrüstungsart
8066 an17 Taşıma şekli|Transport mode|Verkehrsträger
8067 an3 Taşıma şekli kodu|Transport mode code|Verkehrsträgercode
8077 an3 Ekipmanı sağlayan|Equipment supplier|Ausrüstungslieferant
8078 an7 Tehlike sayfa no|Hazard page number|Gefahrgut Seitennummer
8092 an10 Tehlike kodu sürümü|Hazard code version|Gefahrgutcode Version
8101 an3 Taşıma yönü|Transit direction|Transportrichtung
8126 an10 TREM kartı no|TREM card number|TREM-Karten-Nummer
8154 an35 Ekipman boyutu|Equipment size|Ausrüstungsgröße
8155 an10 Ekipman boyut kodu|Equipment size code|Ausrüstungsgrößencode
8158 an4 Tehlike tanıma no|Hazard identification number|Gefahrnummer
8169 an3 Dolu / boş|Full / empty|Voll / leer
8178 an17 Taşıt türü|Type of transport means|Transportmittelart
8179 an8 Taşıt türü kodu|Type of transport means code|Transportmittelartcode
8186 an4 Madde tanıma no|Substance identification number|Stoffnummer
8211 an3 Taşıma izni|Transport permission|Transporterlaubnis
8212 an70 Taşıt kimliği|Transport means identity|Transportmittelkennung
8213 an35 Taşıt kimlik no|Transport means number|Transportmittelnummer
8246 an4 Tehlike etiketi|Dangerous goods label|Gefahrzettel
8249 an3 Ekipman durumu|Equipment status|Ausrüstungsstatus
8255 an3 Paketleme talimatı|Packing instruction|Verpackungsanweisung
8260 an17 Ekipman no|Equipment number|Ausrüstungsnummer
8273 an3 Tehlikeli madde mevzuatı|Dangerous goods regulation|Gefahrgutvorschrift
8275 an3 Kap durumu|Container status|Behälterstatus
8281 an3 Taşıt sahipliği|Transport ownership|Transporteigentum
8325 an3 Taşıt kategorisi|Transport category|Beförderungskategorie
8332 an2 Hareket türü|Movement type|Bewegungsart
8334 an35 Hareket tanımı|Movement description|Bewegungsbeschreibung
8335 an3 Hareket kodu|Movement code|Bewegungscode
8339 an3 Paketleme grubu|Packing group|Verpackungsgruppe
8341 an3 Taşıma koşulu|Haulage arrangement|Beförderungsvereinbarung
8351 an7 Tehlike kodu|Hazard code|Gefahrgutcode
8364 an6 EmS no|EmS number|EmS-Nummer
8393 an3 İade kap içeriği|Returnable package contents|Mehrweg Ladungsinhalt
8395 an3 İade kap navlunu|Returnable package freight|Mehrweg Frachtzahlung
8410 an4 MFAG no|MFAG number|MFAG-Nummer
8453 an3 Taşıtın ülkesi|Nationality of transport means|Nationalität des Transportmittels
8457 an3 Fazla taşıma nedeni|Excess transport reason|Grund Mehrtransport
8459 an3 Fazla taşıma sorumlusu|Excess transport responsibility|Verantwortung Mehrtransport
9010 an256 Durum metni|Status text|Statustext
9011 an3 Durum kodu|Status code|Statuscode
9012 an256 Neden metni|Reason text|Grund
9013 an3 Neden kodu|Reason code|Grundcode
9015 an3 Durum alanı|Status category|Statusbereich
9213 an3 Gümrük rejimi|Duty regime|Zollregime
9302 an35 Mührü takan|Sealing party|Siegelnder
9303 an3 Mührü takan kodu|Sealing party code|Code Siegelnder
9308 an35 Mühür no|Seal number|Siegelnummer
9321 an8 Uygulama hatası|Application error|Anwendungsfehler
9421 an3 Aşama türü|Stage type|Stufenart
9450 n4 Dosya sırası|File sequence|Dateifolge
9649 an3 Bilgi türü|Information type|Informationsart`;

export const elements: Record<string, ElementDef> = Object.fromEntries(source.trim().split('\n').map((row) => {
  const m = /^(\d{4}) (an|a|n)(\d+) (.+)$/.exec(row);
  if (!m) throw new Error(`Bad element row: ${row}`);
  return [m[1]!, { code: m[1]!, numeric: m[2] === 'n', max: Number(m[3]), label: l(m[4]!) }];
}));

/** X12 data element dictionary: number, type, shortest, longest, name in Turkish, English, German. Names are worded by this project. */
import { l } from '../common.ts';
import type { L10n } from '../common.ts';

/** N0 and N2 are whole numbers, N2 with two implied decimals. R has a decimal point if needed. */
export type X12Type = 'ID' | 'AN' | 'DT' | 'TM' | 'N0' | 'N2' | 'R';
export interface X12ElementDef { code: string; type: X12Type; min: number; max: number; label: L10n }

const source = `
I01 ID 2 2 Yetki bilgisi türü|Authorization information qualifier|Art der Berechtigungsangabe
I02 AN 10 10 Yetki bilgisi|Authorization information|Berechtigungsangabe
I03 ID 2 2 Güvenlik bilgisi türü|Security information qualifier|Art der Sicherheitsangabe
I04 AN 10 10 Güvenlik bilgisi|Security information|Sicherheitsangabe
I05 ID 2 2 Kimlik türü|Interchange ID qualifier|Art der Kennung
I06 AN 15 15 Gönderen|Interchange sender|Absender
I07 AN 15 15 Alıcı|Interchange receiver|Empfänger
I08 DT 6 6 İletim tarihi|Interchange date|Übertragungsdatum
I09 TM 4 4 İletim saati|Interchange time|Übertragungszeit
I10 AN 1 1 Tekrar ayracı ya da standart kodu|Repetition separator or standards code|Wiederholungstrennzeichen oder Normcode
I11 ID 5 5 İletim sürümü|Interchange version|Version des Datenaustauschs
I12 N0 9 9 İletim kontrol numarası|Interchange control number|Kontrollnummer des Datenaustauschs
I13 ID 1 1 Alındı isteniyor mu|Acknowledgement requested|Quittung angefordert
I14 ID 1 1 Kullanım|Usage|Verwendung
I15 AN 1 1 Bileşen ayracı|Component separator|Trennzeichen für Bestandteile
I16 N0 1 5 Grup sayısı|Number of groups|Anzahl Gruppen
I17 ID 1 1 İletim yanıtı|Interchange acknowledgement|Quittung des Datenaustauschs
I18 ID 3 3 İletim hata kodu|Interchange note code|Hinweiscode des Datenaustauschs
2 N0 1 6 Kabul edilen mesaj sayısı|Accepted transaction sets|Angenommene Nachrichten
3 AN 1 60 Serbest açıklama|Free-form message|Freitext
19 AN 2 30 Şehir|City|Ort
22 AN 1 30 Mal kodu|Commodity code|Warencode
23 ID 1 1 Mal kodu türü|Commodity code qualifier|Art des Warencodes
24 ID 4 4 Araç tipi|Equipment type|Fahrzeugtyp
26 ID 2 3 Ülke|Country|Land
28 N0 1 9 Grup kontrol numarası|Group control number|Gruppenkontrollnummer
40 ID 2 2 Araç türü|Equipment description|Fahrzeugart
54 ID 2 2 Hasar riski kodu|Risk of loss code|Gefahrübergang
55 AN 2 10 Sefer numarası|Voyage or flight number|Reise- oder Flugnummer
61 AN 1 30 Serbest bilgi|Free-form information|Freie Angabe
65 R 1 8 Yükseklik|Height|Höhe
66 ID 1 2 Kod türü|Identification code qualifier|Art des Codes
67 AN 2 80 Kod|Identification code|Code
76 AN 1 22 Fatura numarası|Invoice number|Rechnungsnummer
79 AN 1 50 Mal tanımı|Commodity description|Warenbeschreibung
80 N0 1 7 Paket sayısı|Lading quantity|Anzahl Packstücke
81 R 1 10 Ağırlık|Weight|Gewicht
82 R 1 8 Uzunluk|Length|Länge
87 AN 1 48 İşaret ve numara|Marks and numbers|Markierung und Nummer
88 ID 1 2 İşaret türü|Marks and numbers qualifier|Art der Markierung
91 ID 1 2 Taşıma şekli|Transportation method|Transportart
92 ID 2 2 Sipariş türü|Purchase order type|Bestellart
93 AN 1 60 Ad|Name|Name
96 N0 1 10 Segment sayısı|Number of segments|Anzahl Segmente
97 N0 1 6 Mesaj sayısı|Number of transaction sets|Anzahl Nachrichten
98 ID 2 3 Taraf|Party|Partei
100 ID 3 3 Para birimi|Currency|Währung
102 ID 1 1 Mülkiyet|Ownership|Eigentum
103 AN 3 5 Ambalaj kodu|Packaging code|Verpackungscode
107 ID 1 1 Ödeme yöntemi|Payment method|Zahlungsart
110 ID 1 2 Uygulama yanıtı|Application acknowledgement|Anwendungsquittung
113 AN 1 4 İskele|Pier|Pier
114 AN 2 24 Liman|Port|Hafen
115 ID 1 1 Liman işlevi|Port function|Hafenfunktion
116 ID 3 15 Posta kodu|Postal code|Postleitzahl
118 R 1 9 Birim ücret|Rate|Satz
123 N0 1 6 Alınan mesaj sayısı|Received transaction sets|Empfangene Nachrichten
124 AN 2 15 Alıcı uygulama kodu|Application receiver|Empfangende Anwendung
127 AN 1 30 Referans|Reference|Referenz
128 ID 2 3 Referans türü|Reference qualifier|Art der Referenz
133 ID 1 2 Güzergah sırası|Routing sequence|Reihenfolge der Beförderung
140 ID 2 4 Taşıyıcı kodu (SCAC)|Carrier code (SCAC)|Frachtführercode (SCAC)
142 AN 2 15 Gönderen uygulama kodu|Application sender|Sendende Anwendung
143 ID 3 3 Mesaj türü|Transaction set|Nachrichtentyp
146 ID 2 2 Navlun ödemesi|Freight payment|Frachtzahlung
152 ID 2 3 Özel elleçleme|Special handling|Sonderbehandlung
156 ID 2 2 Eyalet|State or province|Bundesstaat
166 AN 1 55 Adres|Address|Anschrift
174 AN 2 30 Terminal|Terminal|Terminal
182 AN 2 28 Gemi adı|Vessel name|Schiffsname
183 R 1 8 Hacim|Volume|Volumen
187 ID 1 2 Ağırlık türü|Weight qualifier|Gewichtsart
189 R 1 8 Genişlik|Width|Breite
206 AN 1 4 Araç harf kodu|Equipment initial|Fahrzeugkennung, Buchstaben
207 AN 1 10 Araç numarası|Equipment number|Fahrzeugnummer
208 ID 1 1 Tehlikeli madde kod türü|Hazardous material qualifier|Art des Gefahrgutcodes
209 AN 1 4 Tehlikeli madde sınıfı|Hazardous material class|Gefahrgutklasse
212 R 1 17 Birim fiyat|Unit price|Einzelpreis
219 AN 1 3 Araçtaki yeri|Position on the trailer|Position im Fahrzeug
225 AN 2 15 Mühür numarası|Seal number|Siegelnummer
234 AN 1 48 Ürün numarası|Product number|Produktnummer
235 ID 2 2 Ürün numarası türü|Product number qualifier|Art der Produktnummer
236 ID 3 3 Fiyat türü|Price type|Preisart
248 ID 1 1 İndirim ya da ek ücret|Allowance or charge|Abzug oder Zuschlag
249 ID 1 1 Gemi koşulu|Vessel requirement|Schiffsanforderung
280 R 4 10 Kur|Exchange rate|Wechselkurs
284 ID 2 2 Hizmet düzeyi|Service level|Servicestufe
289 N0 1 2 Çoklu fiyat miktarı|Multiple price quantity|Menge je Mehrfachpreis
305 ID 1 2 İşlem kodu|Handling code|Bearbeitungscode
306 ID 1 2 Eylem|Action|Aktion
309 ID 1 2 Yer türü|Location qualifier|Art des Ortes
310 AN 1 30 Yer kodu|Location|Ort, Code
324 AN 1 22 Sipariş numarası|Purchase order number|Bestellnummer
325 AN 1 20 Vergi numarası|Tax identification number|Steuernummer
327 AN 1 8 Sipariş değişiklik sırası|Change order number|Änderungsfolge
328 AN 1 30 Çağrı ya da serbest bırakma no.|Release number|Abrufnummer
329 AN 4 9 Mesaj kontrol numarası|Transaction set control number|Kontrollnummer der Nachricht
330 R 1 15 Sipariş miktarı|Quantity ordered|Bestellmenge
331 ID 2 2 Ücretin işlenme şekli|Method of handling the charge|Behandlung des Betrags
332 R 1 6 Yüzde|Percent|Prozentsatz
333 ID 1 2 Vade başlangıcı|Terms basis date|Bezugsdatum der Zahlungsfrist
334 ID 2 2 Teslim şekli listesi|Trade terms list|Liste der Lieferbedingungen
335 ID 3 6 Teslim şekli|Trade terms|Lieferbedingung
336 ID 2 2 Ödeme koşulu|Terms type|Zahlungsbedingung
337 TM 4 8 Saat|Time|Uhrzeit
338 R 1 6 İskonto oranı|Discount percent|Skontosatz
342 R 1 5 Faturadan ödenecek yüzde|Percent of invoice payable|Fälliger Rechnungsanteil
344 ID 2 2 Süre birimi|Unit of time|Zeiteinheit
345 ID 2 2 Süre türü|Lead time code|Art der Vorlaufzeit
346 ID 2 2 Uygulama türü|Application type|Anwendungsart
347 R 1 10 Denetim toplamı|Hash total|Kontrollsumme
349 ID 1 1 Tanım biçimi|Description type|Art der Beschreibung
350 AN 1 20 Kalem numarası|Item number|Positionsnummer
351 N0 1 3 İskonto günü|Discount days|Skontotage
352 AN 1 80 Açıklama|Description|Beschreibung
353 ID 2 2 Mesajın amacı|Purpose|Zweck
354 N0 1 6 Kalem sayısı|Number of line items|Anzahl Positionen
355 ID 2 2 Birim|Unit|Einheit
356 N0 1 6 Paket içi adet|Pack|Inhalt je Packstück
357 R 1 8 Boyut|Size|Größe
358 R 1 10 Faturalanan miktar|Quantity invoiced|Berechnete Menge
359 AN 1 9 Ücret|Rate|Satz
360 N2 1 15 Tutar|Amount|Betrag
362 N2 1 10 İskonto tutarı|Discount amount|Skontobetrag
363 ID 3 3 Notun yeri|Note reference|Bezug der Notiz
364 AN 1 80 İletişim bilgisi|Communication number|Kommunikationsnummer
365 ID 2 2 İletişim türü|Communication qualifier|Art der Kommunikation
366 ID 2 2 İlgilinin görevi|Contact function|Funktion des Ansprechpartners
367 AN 1 30 Sözleşme numarası|Contract number|Vertragsnummer
368 ID 2 2 Sevk durumu|Shipment status|Versandstatus
369 AN 1 45 Serbest açıklama|Free-form description|Freie Beschreibung
370 DT 8 8 İskonto son günü|Discount due date|Skontofrist
371 ID 2 2 Değişiklik nedeni|Change reason|Änderungsgrund
373 DT 8 8 Tarih|Date|Datum
374 ID 3 3 Tarih türü|Date qualifier|Art des Datums
378 ID 1 1 Yüzde türü|Percent qualifier|Art des Prozentsatzes
380 R 1 15 Miktar|Quantity|Menge
382 R 1 10 Sevk edilen miktar|Quantity shipped|Versandte Menge
383 R 1 9 Miktar farkı|Quantity difference|Mengendifferenz
384 R 1 9 Paket brüt ağırlığı|Gross weight per pack|Bruttogewicht je Packstück
385 R 1 9 Paket brüt hacmi|Gross volume per pack|Bruttovolumen je Packstück
386 N0 1 3 Vade günü|Net days|Zahlungsziel in Tagen
387 AN 1 35 Taşıma güzergahı|Routing|Leitweg
388 DT 8 8 Ertelenen vade|Deferred due date|Aufgeschobene Fälligkeit
389 N2 1 10 Ertelenen tutar|Deferred amount|Aufgeschobener Betrag
395 R 1 8 Birim ağırlık|Unit weight|Einzelgewicht
396 AN 2 30 Sevkiyat numarası|Shipment number|Sendungsnummer
399 ID 1 1 Palet değişimi|Pallet exchange|Palettentausch
400 ID 2 2 Yükleme seçeneği|Load option|Ladeoption
407 ID 4 4 Mühür durumu|Seal status|Siegelstatus
441 ID 1 1 Vergi muafiyeti|Tax exemption|Steuerbefreiung
443 AN 1 20 Görüşme referansı|Contact reference|Referenz des Ansprechpartners
446 DT 8 8 Vade tarihi|Net due date|Fälligkeitsdatum
447 AN 1 6 Döngü kodu|Loop identifier|Schleifencode
455 ID 1 2 Sorumlu kurum|Responsible agency|Verantwortliche Stelle
478 ID 1 1 Borç ya da alacak|Credit or debit|Soll oder Haben
479 ID 2 2 Mesaj grubu|Functional group|Nachrichtengruppe
480 AN 1 12 Sürüm|Version|Version
499 AN 1 10 Koşul değeri|Condition value|Bedingungswert
508 AN 1 35 Hesap numarası|Account number|Kontonummer
522 ID 1 3 Tutar türü|Amount qualifier|Art des Betrags
559 ID 2 2 Kodu veren kurum|Agency|Codevergebende Stelle
560 ID 2 10 Özel hizmet kodu|Special service|Sonderleistung
563 ID 1 2 Satış koşulu|Sales requirement|Verkaufsbedingung
566 ID 1 2 İkame kodu|Substitution code|Ersatzcode
597 ID 1 8 Gemi kodu|Vessel code|Schiffscode
610 N2 1 15 Tutar|Amount|Betrag
622 N0 1 5 Yük sayısı|Number of loads|Anzahl Ladeeinheiten
623 ID 2 2 Saat dilimi|Time zone|Zeitzone
626 ID 1 2 Ek taşıma nedeni|Excess transportation reason|Grund der Sonderfahrt
627 ID 1 1 Ek taşıma sorumlusu|Excess transportation responsibility|Verantwortung für die Sonderfahrt
628 AN 1 12 Düzey numarası|Level number|Ebenennummer
639 ID 2 2 Fiyat esası|Basis of unit price|Preisbasis
640 ID 2 2 İşlem türü|Transaction type|Vorgangsart
641 ID 3 3 Durum nedeni|Status reason|Statusgrund
646 R 1 15 Kümülatif sevk miktarı|Cumulative quantity shipped|Versandte Fortschrittszahl
647 ID 1 3 Uygulama hatası|Application error|Anwendungsfehler
648 ID 3 3 Fiyat çarpanı türü|Price multiplier qualifier|Art des Preisfaktors
649 R 1 10 Çarpan|Multiplier|Faktor
662 ID 1 1 İlişki|Relationship|Beziehung
668 ID 2 2 Kalem durumu|Line item status|Positionsstatus
669 ID 3 3 Kur piyasası|Currency market|Devisenmarkt
672 ID 2 2 Yetkilendirilen kaynak|Authorized resource|Freigegebene Ressource
673 ID 2 2 Miktar türü|Quantity qualifier|Art der Menge
675 ID 2 2 Tarihlerin anlamı|Schedule type|Bedeutung der Termine
676 ID 1 1 Miktarların anlamı|Schedule quantity type|Bedeutung der Mengen
678 ID 1 2 Teslimat günleri|Delivery pattern|Liefertage
679 ID 1 1 Teslimat saatleri|Delivery time pattern|Lieferzeiten
680 ID 1 1 Talebin bağlayıcılığı|Forecast qualifier|Verbindlichkeit des Bedarfs
681 ID 1 1 Talebin dönemi|Forecast timing|Zeitraum des Bedarfs
682 ID 1 2 Parça durumu|Part release status|Teilestatus
687 ID 2 2 Ticaret sınıfı|Class of trade|Handelsklasse
704 ID 1 2 Belge için yapılacak iş|Paperwork action|Aktion für Belege
706 ID 2 2 Taraf ilişkisi|Party relationship|Beziehung der Parteien
715 ID 1 1 Grup sonucu|Group result|Ergebnis der Gruppe
716 ID 1 3 Grup hatası|Group error|Gruppenfehler
717 ID 1 1 Mesaj sonucu|Transaction set result|Ergebnis der Nachricht
718 ID 1 3 Mesaj hatası|Transaction set error|Nachrichtenfehler
719 N0 1 6 Segmentin sırası|Segment position|Position des Segments
720 ID 1 3 Segment hatası|Segment error|Segmentfehler
721 ID 2 3 Segment|Segment|Segment
722 N0 1 2 Elemanın sırası|Element position|Position des Elements
723 ID 1 3 Eleman hatası|Element error|Elementfehler
724 AN 1 99 Hatalı veri|Bad data|Fehlerhafter Wert
725 N0 1 4 Eleman numarası|Element number|Elementnummer
728 ID 1 2 Boş kap yükleme kodu|Returnable container code|Mehrwegbehältercode
731 ID 2 2 Yol süresi türü|Transit direction|Art der Transitzeit
732 ID 2 2 Yol süresi birimi|Transit time unit|Einheit der Transitzeit
733 R 1 4 Yol süresi|Transit time|Transitzeit
734 AN 1 12 Üst düzey|Parent level|Übergeordnete Ebene
735 ID 1 2 Düzey|Level|Ebene
736 ID 1 1 Alt düzey var mı|Has child levels|Unterebenen vorhanden
737 ID 2 2 Ölçü grubu|Measurement category|Messgruppe
738 ID 1 3 Ölçü|Measurement|Messgröße
739 R 1 20 Ölçü değeri|Measurement value|Messwert
740 R 1 20 En az|Minimum|Mindestwert
741 R 1 20 En çok|Maximum|Höchstwert
743 ID 1 2 Boş kap navlunu|Returnable container freight|Fracht für Mehrwegbehälter
750 ID 2 3 Özellik|Characteristic|Merkmal
751 AN 1 12 Tanım kodu|Description code|Beschreibungscode
752 ID 2 2 Yüzey ya da katman|Surface or layer|Oberfläche oder Schicht
753 ID 1 5 Ambalaj özelliği|Packaging characteristic|Verpackungsmerkmal
754 AN 1 7 Ambalaj tanım kodu|Packaging description code|Code der Verpackungsbeschreibung
755 ID 2 2 Belge türü|Report type|Belegart
756 ID 1 2 Gönderim yolu|Report transmission|Versandweg des Belegs
757 N0 1 2 Kopya sayısı|Copies|Anzahl Kopien
765 N0 1 2 Ayın günü|Day of month|Tag im Monat
770 AN 1 20 Seçenek numarası|Option number|Optionsnummer
782 R 1 18 Tutar|Monetary amount|Geldbetrag
783 ID 2 2 Planlama türü|Planning schedule type|Art der Planung
786 ID 2 2 Güvenlik düzeyi|Security level|Sicherheitsstufe
810 N0 1 6 İç paket içi adet|Inner pack|Inhalt der Innenverpackung
819 ID 2 3 Dil|Language|Sprache
822 AN 1 15 Kaynak alt türü|Source subqualifier|Untergliederung der Quelle
828 R 1 9 Vergi matrahı|Tax base|Steuerbasis
854 ID 2 2 Gemi türü|Vessel type|Schiffsart
883 ID 1 2 Palet türü|Pallet type|Palettenart
884 N0 1 3 Paletteki kat|Layers per pallet|Lagen je Palette
885 N0 1 3 Kattaki koli|Cartons per layer|Kartons je Lage
897 ID 1 1 Gemi kodu türü|Vessel code qualifier|Art des Schiffscodes
933 AN 1 264 Metin|Message text|Text
934 ID 2 2 Yazıcı komutu|Printer control|Druckersteuerung
935 ID 2 2 Ölçünün anlamı|Measurement significance|Bedeutung der Messung
936 ID 2 2 Ölçü niteliği|Measurement attribute|Messattribut
954 R 1 10 Oran|Percent|Prozentsatz
955 ID 2 2 Vergi bölgesi türü|Tax jurisdiction qualifier|Art des Steuergebiets
956 AN 1 10 Vergi bölgesi|Tax jurisdiction|Steuergebiet
961 AN 1 99 Yeni değer|New content|Neuer Wert
963 ID 2 2 Vergi türü|Tax type|Steuerart
1004 ID 1 2 Yüzde türü|Percent qualifier|Art des Prozentsatzes
1005 ID 4 4 Düzey yapısı|Hierarchical structure|Ebenenstruktur
1018 R 1 15 Üs|Exponent|Exponent
1035 AN 1 35 Soyadı ya da kurum|Last name or organization|Nachname oder Organisation
1036 AN 1 25 Adı|First name|Vorname
1037 AN 1 25 İkinci adı|Middle name|Zweiter Vorname
1038 AN 1 10 Ön ek|Name prefix|Namensvorsatz
1039 AN 1 10 Son ek|Name suffix|Namenszusatz
1065 ID 1 1 Kişi ya da kurum|Person or organization|Person oder Organisation
1073 ID 1 1 Evet ya da hayır|Yes or no|Ja oder nein
1179 ID 1 1 Gümrük giriş türü|Customs entry type|Zollanmeldungsart
1250 ID 2 3 Dönem biçimi|Period format|Zeitraumformat
1251 AN 1 35 Dönem|Period|Zeitraum
1270 ID 1 3 Kod listesi|Code list|Codeliste
1271 AN 1 30 Sektör kodu|Industry code|Branchencode
1300 ID 4 4 Hizmet, indirim ya da ek ücret|Service, allowance or charge|Leistung, Abzug oder Zuschlag
1301 AN 1 10 Kuruma özel hizmet kodu|Agency service code|Leistungscode der Stelle
1373 ID 2 4 Ölçme yöntemi|Measuring method|Messverfahren
1470 N0 1 9 Sayı|Number|Zahl
1525 ID 1 2 İstek grubu|Request category|Anfragekategorie
1528 N0 1 2 Bileşenin sırası|Component position|Position des Bestandteils
1609 ID 2 3 Bağlı veri kodu|Related data code|Code der Bezugsdaten`;

export const x12Elements: Record<string, X12ElementDef> = Object.fromEntries(source.trim().split('\n').map((row) => {
  const m = /^(\S+) (ID|AN|DT|TM|N0|N2|R) (\d+) (\d+) (.+)$/.exec(row);
  if (!m) throw new Error(`Bad element row: ${row}`);
  return [m[1]!, { code: m[1]!, type: m[2] as X12Type, min: Number(m[3]), max: Number(m[4]), label: l(m[5]!) }];
}));

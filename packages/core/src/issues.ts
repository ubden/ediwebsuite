/** Plain words for every issue code. */
import { l, textOf } from './common.ts';
import type { Issue, L10n, Lang } from './common.ts';
import { ediCodes } from './edifact/codes.ts';
import { elements } from './edifact/elements.ts';
import { vdaLabel } from './vda/codes.ts';
import { x12Elements } from './x12/elements.ts';

export const issueTexts: Record<string, L10n> = Object.fromEntries(`
file.empty=Dosyada okunabilir kayıt yok.|The file holds no readable record.|Die Datei enthält keinen lesbaren Satz.
file.unknown=Dosya biçimi tanınmadı. VDA, EDIFACT, X12, XML ve CSV denendi.|The file format is not known. VDA, EDIFACT, X12, XML and CSV were tried.|Das Dateiformat ist unbekannt. Geprüft wurden VDA, EDIFACT, X12, XML und CSV.
file.recognised-only={format} dosyası tanındı ama içeriği bu sürümde açıklanmıyor.|{format} was recognised, but this version does not explain its content.|{format} wurde erkannt, der Inhalt wird in dieser Version aber nicht erklärt.
file.charset=Dosya {declared} diyor ama içerik {charset}. {charset} olarak okundu.|The file says {declared}, but its content is {charset}. It was read as {charset}.|Die Datei nennt {declared}, der Inhalt ist aber {charset}. Er wurde als {charset} gelesen.
vda.missing-field={record} kaydında zorunlu alan boş: {field}.|Mandatory field is blank in record {record}: {field}.|Pflichtfeld in Satz {record} ist leer: {field}.
vda.not-numeric={field} alanında sayı bekleniyor, "{value}" yazıyor.|{field} must be a number, but holds "{value}".|{field} muss eine Zahl sein, enthält aber "{value}".
vda.bad-date={field} geçerli bir tarih değil: "{value}".|{field} is not a valid date: "{value}".|{field} ist kein gültiges Datum: "{value}".
vda.long-line=Kayıt 128 karakterden uzun ({length}). Fazlası okunmadı.|The record is longer than 128 characters ({length}). The rest was not read.|Der Satz ist länger als 128 Zeichen ({length}). Der Rest wurde nicht gelesen.
vda.unknown-record=Tanınmayan kayıt: "{record}".|Unknown record: "{record}".|Unbekannter Satz: "{record}".
vda.no-header={message} mesajı {record} başlık kaydı olmadan başlıyor.|The {message} message starts without its header record {record}.|Die Nachricht {message} beginnt ohne den Vorsatz {record}.
vda.no-trailer={message} mesajının {record} bitiş kaydı yok. Dosya eksik gelmiş olabilir.|The {message} message has no trailer record {record}. The file may be incomplete.|Der Nachricht {message} fehlt der Nachsatz {record}. Die Datei ist möglicherweise unvollständig.
vda.unknown-version={record} kaydının sürümü {version} bilinmiyor. Bilinenler: {known}.|Version {version} of record {record} is not known. Known versions: {known}.|Version {version} des Satzes {record} ist nicht bekannt. Bekannt sind: {known}.
vda.no-parent={record} kaydından önce {parent} kaydı gelmeliydi.|Record {record} needs a {parent} record before it.|Vor Satz {record} muss ein Satz {parent} stehen.
vda.missing-record={parent} kaydının altında {record} kaydı yok.|Record {parent} has no {record} record below it.|Unter Satz {parent} fehlt Satz {record}.
vda.order={record} kaydı {parent} kaydından hemen sonra gelmeli.|Record {record} must follow directly after {parent}.|Satz {record} muss direkt auf Satz {parent} folgen.
vda.counter=Bitiş kaydı {stated} adet {record} kaydı bildiriyor, dosyada {counted} adet var.|The trailer states {stated} records {record}, but the file holds {counted}.|Der Nachsatz nennt {stated} Sätze {record}, die Datei enthält {counted}.
vda.packing-sum=Paketlenen miktar {packed}, irsaliye kalemi {quantity}. İkisi aynı olmalı.|The packed quantity is {packed}, the delivery note item says {quantity}. They must match.|Verpackt sind {packed}, die Lieferscheinposition nennt {quantity}. Beide müssen gleich sein.
vda.fill-missing=Tekil etiketli pakette paket içi miktar yok.|A package with a single label has no fill quantity.|Einem Packstück mit Einzellabel fehlt die Füllmenge.
vda.fill-on-master=Ana ya da karışık yükte paket içi miktar 0 olmalı.|The fill quantity of a master or mixed unit must be 0.|Die Füllmenge einer Master- oder Mischeinheit muss 0 sein.
vda.package-range=Paket numarası aralığı {range} paket gösteriyor, paket sayısı {count}.|The package number range covers {range} packages, but the count says {count}.|Der Nummernkreis umfasst {range} Packstücke, die Anzahl nennt {count}.
vda.single-sum=Tek paketlerin toplamı {packed}, irsaliye kalemi {quantity}.|The single packages add up to {packed}, the item says {quantity}.|Die Einzelpackstücke ergeben {packed}, die Position nennt {quantity}.
write.not-numeric={record} kaydındaki {field} alanı sayı olmalı: "{value}".|{field} in record {record} must be a number: "{value}".|{field} in Satz {record} muss eine Zahl sein: "{value}".
write.too-long={record} kaydındaki {field} alanı en çok {max} karakter alır: "{value}".|{field} in record {record} takes {max} characters at most: "{value}".|{field} in Satz {record} fasst höchstens {max} Zeichen: "{value}".
write.line-break={field} alanında satır sonu olamaz.|{field} must not contain a line break.|{field} darf keinen Zeilenumbruch enthalten.
write.read-only=VDA {message} bu sürümde yalnız okunur.|VDA {message} can only be read in this version.|VDA {message} kann in dieser Version nur gelesen werden.
write.charset={charset} karakter setinde olmayan harfler sadeleştirildi: {chars}|Letters that {charset} does not have were simplified: {chars}|Buchstaben, die es in {charset} nicht gibt, wurden vereinfacht: {chars}
edi.no-interchange=EDIFACT iletimi (UNB) bulunamadı.|No EDIFACT interchange (UNB) was found.|Es wurde kein EDIFACT-Datenaustausch (UNB) gefunden.
edi.leading-text=Mesajdan önce yabancı metin var, atlandı: "{text}".|There is other text before the message, it was skipped: "{text}".|Vor der Nachricht steht anderer Text, er wurde übersprungen: "{text}".
edi.trailing-text=Mesajdan sonra yabancı metin var, atlandı: "{text}".|There is other text after the message, it was skipped: "{text}".|Nach der Nachricht steht anderer Text, er wurde übersprungen: "{text}".
edi.unreadable=Segment okunamadı: "{text}".|This segment cannot be read: "{text}".|Dieses Segment ist nicht lesbar: "{text}".
edi.unterminated={segment} segmenti bitiş işareti olmadan bitiyor. Dosya kesilmiş olabilir.|Segment {segment} ends without a terminator. The file may be cut off.|Segment {segment} endet ohne Endezeichen. Die Datei ist möglicherweise abgeschnitten.
edi.line-breaks=Segmentlerin içinde satır sonları vardı, çıkarıldı.|Line breaks inside segments were removed.|Zeilenumbrüche innerhalb von Segmenten wurden entfernt.
edi.bad-value={field} için geçersiz değer: "{value}".|Invalid value for {field}: "{value}".|Ungültiger Wert für {field}: "{value}".
edi.reference={segment} referansı {found}, başlıkta {expected}.|The reference in {segment} is {found}, the header says {expected}.|Die Referenz in {segment} ist {found}, der Kopf nennt {expected}.
edi.count={segment} {found} bildiriyor, sayılan {expected}.|{segment} states {found}, but {expected} were counted.|{segment} nennt {found}, gezählt wurden {expected}.
edi.no-unt={ref} numaralı mesajın sonu (UNT) yok.|Message {ref} has no end (UNT).|Der Nachricht {ref} fehlt das Ende (UNT).
edi.no-unz=İletimin sonu (UNZ) yok. Dosya eksik gelmiş olabilir.|The interchange has no end (UNZ). The file may be incomplete.|Dem Datenaustausch fehlt das Ende (UNZ). Die Datei ist möglicherweise unvollständig.
edi.outside={segment} segmenti bir mesajın dışında duruyor.|Segment {segment} stands outside a message.|Segment {segment} steht außerhalb einer Nachricht.
edi.empty=İletimde hiç mesaj yok.|The interchange holds no message.|Der Datenaustausch enthält keine Nachricht.
edi.mixed-groups=İletimde hem gruplu hem grupsuz mesaj var.|The interchange mixes grouped and ungrouped messages.|Der Datenaustausch mischt Nachrichten mit und ohne Gruppe.
edi.unknown-type={type} {release} yapısı bilinmiyor. Segmentler tek tek gösteriliyor.|The structure of {type} {release} is not known. The segments are shown one by one.|Der Aufbau von {type} {release} ist nicht bekannt. Die Segmente werden einzeln gezeigt.
edi.other-release={release} yapısı yok, en yakın sürüm {used} kullanıldı.|There is no structure for {release}, the nearest release {used} was used.|Für {release} liegt kein Aufbau vor, verwendet wurde das nächste Verzeichnis {used}.
edi.missing-segment=Zorunlu {segment} segmenti eksik ({group}).|Mandatory segment {segment} is missing ({group}).|Pflichtsegment {segment} fehlt ({group}).
edi.too-many={segment} segmenti burada en çok {max} kez olabilir.|Segment {segment} may occur {max} times at most here.|Segment {segment} darf hier höchstens {max}-mal vorkommen.
edi.not-allowed={segment} segmentine {type} {release} içinde bu yerde yer yok.|Segment {segment} has no place here in {type} {release}.|Segment {segment} ist in {type} {release} an dieser Stelle nicht vorgesehen.
edi.trailing-separator={segment} segmentinin sonunda gereksiz ayraç var.|Segment {segment} ends with a needless separator.|Segment {segment} endet mit einem überflüssigen Trennzeichen.
edi.too-many-elements={segment} segmenti en çok {max} eleman alır.|Segment {segment} takes {max} elements at most.|Segment {segment} fasst höchstens {max} Elemente.
edi.too-many-components={segment} segmentinin {field}. elemanı en çok {max} bileşen alır.|Element {field} of segment {segment} takes {max} components at most.|Element {field} des Segments {segment} fasst höchstens {max} Bestandteile.
edi.too-long={field} en çok {max} karakter olabilir: "{value}".|{field} takes {max} characters at most: "{value}".|{field} fasst höchstens {max} Zeichen: "{value}".
edi.not-numeric={field} sayı olmalı: "{value}".|{field} must be a number: "{value}".|{field} muss eine Zahl sein: "{value}".
x12.isa-broken=ISA segmenti okunamadı, ayraçlar bulunamıyor.|The ISA segment cannot be read, its separators were not found.|Das Segment ISA ist nicht lesbar, die Trennzeichen wurden nicht gefunden.
x12.isa-length=ISA segmentinde {field} {expected} karakter olmalı, {found} karakter var.|In ISA, {field} must have {expected} characters, it has {found}.|In ISA muss {field} {expected} Zeichen haben, es sind {found}.
x12.no-interchange=X12 iletimi (ISA) bulunamadı.|No X12 interchange (ISA) was found.|Es wurde kein X12-Datenaustausch (ISA) gefunden.
x12.unreadable=Segment okunamadı: "{text}".|This segment cannot be read: "{text}".|Dieses Segment ist nicht lesbar: "{text}".
x12.unterminated={segment} segmenti bitiş işareti olmadan bitiyor. Dosya kesilmiş olabilir.|Segment {segment} ends without a terminator. The file may be cut off.|Segment {segment} endet ohne Endezeichen. Die Datei ist möglicherweise abgeschnitten.
x12.reference={segment} kontrol numarası {found}, başlıkta {expected}.|The control number in {segment} is {found}, the header says {expected}.|Die Kontrollnummer in {segment} ist {found}, der Kopf nennt {expected}.
x12.count={segment} {found} bildiriyor, sayılan {expected}.|{segment} states {found}, but {expected} were counted.|{segment} nennt {found}, gezählt wurden {expected}.
x12.no-end={ref} numaralı {start} için bitiş segmenti ({segment}) yok. Dosya eksik gelmiş olabilir.|{start} {ref} has no closing segment ({segment}). The file may be incomplete.|Zu {start} {ref} fehlt das Endesegment ({segment}). Die Datei ist möglicherweise unvollständig.
x12.outside={segment} segmenti bir mesajın dışında duruyor.|Segment {segment} stands outside a transaction set.|Segment {segment} steht außerhalb einer Nachricht.
x12.empty=İletimde hiç mesaj yok.|The interchange holds no transaction set.|Der Datenaustausch enthält keine Nachricht.
x12.unknown-set={type} yapısı bilinmiyor. Segmentler tek tek gösteriliyor.|The structure of {type} is not known. The segments are shown one by one.|Der Aufbau von {type} ist nicht bekannt. Die Segmente werden einzeln gezeigt.
x12.other-version=Dosyanın sürümü {version}, denetim {used} yapısına göre yapıldı. Farklar yalnız bilgi olarak gösterilir.|The file uses version {version}, it was checked against the structure of {used}. Differences are only shown as hints.|Die Datei nutzt Version {version}, geprüft wurde nach dem Aufbau von {used}. Abweichungen erscheinen nur als Hinweis.
x12.missing-segment=Zorunlu {segment} segmenti eksik ({group}).|Mandatory segment {segment} is missing ({group}).|Pflichtsegment {segment} fehlt ({group}).
x12.too-many={segment} segmenti burada en çok {max} kez olabilir.|Segment {segment} may occur {max} times at most here.|Segment {segment} darf hier höchstens {max}-mal vorkommen.
x12.order={segment} segmentinin sırası yanlış, yine de ait olduğu yere bağlandı.|Segment {segment} is out of order, it was still read where it belongs.|Segment {segment} steht in falscher Reihenfolge, wurde aber richtig zugeordnet.
x12.not-allowed={segment} segmentine {type} içinde bu yerde yer yok.|Segment {segment} has no place here in {type}.|Segment {segment} ist in {type} an dieser Stelle nicht vorgesehen.
x12.too-many-elements={segment} segmenti en çok {max} eleman alır.|Segment {segment} takes {max} elements at most.|Segment {segment} fasst höchstens {max} Elemente.
x12.missing-element={segment} segmentinde zorunlu eleman boş: {field}.|Mandatory element is blank in {segment}: {field}.|Pflichtelement in {segment} ist leer: {field}.
x12.bad-date={field} geçerli bir tarih değil: "{value}".|{field} is not a valid date: "{value}".|{field} ist kein gültiges Datum: "{value}".
x12.bad-time={field} geçerli bir saat değil: "{value}".|{field} is not a valid time: "{value}".|{field} ist keine gültige Uhrzeit: "{value}".
x12.not-numeric={field} sayı olmalı: "{value}".|{field} must be a number: "{value}".|{field} muss eine Zahl sein: "{value}".
x12.too-long={field} en çok {max} karakter olabilir: "{value}".|{field} takes {max} characters at most: "{value}".|{field} fasst höchstens {max} Zeichen: "{value}".
x12.too-short={field} en az {min} karakter olmalı: "{value}".|{field} needs {min} characters at least: "{value}".|{field} braucht mindestens {min} Zeichen: "{value}".
x12.no-id=Gönderen ya da alıcı kimliği eksik.|The sender or receiver ID is missing.|Die Kennung von Absender oder Empfänger fehlt.
x12.id-length=Gönderen ve alıcı kimliği en çok {max} karakter olabilir: "{value}".|Sender and receiver ID take {max} characters at most: "{value}".|Absender- und Empfängerkennung fassen höchstens {max} Zeichen: "{value}".
x12.bad-ref=İletim kontrol numarası en çok 9 rakam olmalı: "{value}".|The interchange control number must be up to 9 digits: "{value}".|Die Kontrollnummer muss aus höchstens 9 Ziffern bestehen: "{value}".
x12.replaced=X12 ayraçları veri içinde kullanılamaz, boşlukla değiştirildi: {chars}|X12 separators cannot be used inside of data, they were replaced with a blank: {chars}|X12-Trennzeichen sind in Daten nicht erlaubt und wurden durch Leerzeichen ersetzt: {chars}
doc.cancellation=Bu mesaj bir çağrıyı iptal ediyor ({ref}). Kayıtlı çağrı değiştirilmedi, müşteriyle görüşün.|This message cancels a call-off ({ref}). The stored call-off was not changed, please ask the customer.|Diese Nachricht storniert einen Abruf ({ref}). Der gespeicherte Abruf blieb unverändert, bitte fragen Sie den Kunden.
doc.no-cumulative=Miktarlar kümülatif, ama {count} parçada müşterinin kabul kümülatifi yok. İlk dönemin miktarı fazla görünebilir.|The quantities are cumulative, but {count} parts have no received cumulative of the customer. The first period may show too much.|Die Mengen sind Fortschrittszahlen, bei {count} Teilen fehlt aber die Eingangsfortschrittszahl des Kunden. Die erste Periode kann zu hoch sein.
doc.demand-lost={part} için bir ihtiyaç satırının miktarı ya da tarihi okunamadı: "{value}". Çağrı bu satırda eksik, müşteriye sorun.|The quantity or date of a demand line for {part} cannot be read: "{value}". The call-off is incomplete here, please ask the customer.|Menge oder Datum einer Bedarfszeile für {part} ist nicht lesbar: "{value}". Der Abruf ist hier unvollständig, bitte beim Kunden nachfragen.
doc.transmission-gap=Bir önceki aktarım numarası {expected} olmalıydı, dosyada {found} yazıyor. Arada bir çağrı kaçmış olabilir.|The previous transmission number should be {expected}, the file says {found}. A call-off may be missing in between.|Die vorherige Übertragungsnummer müsste {expected} sein, die Datei nennt {found}. Dazwischen fehlt möglicherweise ein Abruf.
doc.duplicate=Bu dosya daha önce geldi.|This file has arrived before.|Diese Datei ist bereits eingegangen.
doc.older=Bu çağrı, kayıtlı çağrıdan eski. Geçerli çağrı değiştirilmedi.|This call-off is older than the stored one. The current call-off was not changed.|Dieser Abruf ist älter als der gespeicherte. Der gültige Abruf wurde nicht geändert.
doc.unknown-partner=Gönderen {id} hiçbir ortakla eşleşmiyor.|The sender {id} does not match any partner.|Der Absender {id} passt zu keinem Partner.
doc.unknown-part=Parça {part} ana veride yok.|Part {part} is not in the master data.|Teil {part} fehlt in den Stammdaten.
doc.counter-reset={part} için müşteri kümülatifi sıfırladı: {old} yerine {new}.|The customer reset the cumulative quantity of {part}: {new} instead of {old}.|Der Kunde hat die Fortschrittszahl von {part} zurückgesetzt: {new} statt {old}.
doc.stock-lost={part} için bir stok miktarı okunamadı: "{value}". Bu satır eksik.|A stock quantity of {part} cannot be read: "{value}". This row is missing.|Eine Bestandsmenge von {part} ist nicht lesbar: "{value}". Diese Zeile fehlt.
doc.transport-problem=Taşımada sorun bildirildi ({ref}): {status}. {text}|A problem was reported for transport {ref}: {status}. {text}|Für Transport {ref} wurde ein Problem gemeldet: {status}. {text}
doc.amount-lost={ref} belgesinin bir tutarı okunamadı: "{value}". Ödeme toplamına güvenmeyin.|An amount of document {ref} cannot be read: "{value}". Do not rely on the payment total.|Ein Betrag von Beleg {ref} ist nicht lesbar: "{value}". Verlassen Sie sich nicht auf die Zahlungssumme.
doc.remittance-sum=Ödeme toplamı {stated}, belgelerin toplamı {counted}.|The payment total is {stated}, the documents add up to {counted}.|Die Zahlungssumme ist {stated}, die Belege ergeben {counted}.
doc.remittance-deduction=Müşteri şu belgelerde kesinti yaptı: {list}.|The customer made deductions on: {list}.|Der Kunde hat Abzüge vorgenommen bei: {list}.
doc.order-change={ref} siparişi değişti. Etkilenen satır sayısı: {count}.|Order {ref} has changed. Lines affected: {count}.|Bestellung {ref} wurde geändert. Betroffene Positionen: {count}.
doc.order-cancelled={ref} siparişi iptal edildi.|Order {ref} was cancelled.|Bestellung {ref} wurde storniert.
doc.order-lost={part} için bir sipariş değeri okunamadı: "{value}".|A value of the order for {part} cannot be read: "{value}".|Ein Wert der Bestellung für {part} ist nicht lesbar: "{value}".
doc.unknown-shipment=Bu numaralarla bizde sevkiyat bulunamadı: {ref}.|No shipment of ours has these numbers: {ref}.|Keine Sendung von uns hat diese Nummern: {ref}.
doc.unknown-invoice=Bu faturalar programda yok: {list}.|These invoices are not in the program: {list}.|Diese Rechnungen sind nicht im Programm: {list}.
doc.unknown-order={ref} siparişinin kendisi gelmemiş. Önceki değerler gösterilemiyor.|Order {ref} itself has not arrived. The values before the change are not known.|Die Bestellung {ref} selbst liegt nicht vor. Die Werte vor der Änderung sind nicht bekannt.
doc.test=Bu bir test mesajı.|This is a test message.|Dies ist eine Testnachricht.
ship.no-items=Sevkiyatta hiç parça yok.|The shipment has no parts.|Die Sendung enthält keine Teile.
ship.no-customer-id=Müşteri numarası eksik.|The customer number is missing.|Die Kundennummer fehlt.
ship.no-supplier-id=Müşterinin size verdiği tedarikçi numarası eksik.|Your supplier number at the customer is missing.|Ihre Lieferantennummer beim Kunden fehlt.
ship.supplier-length=Tedarikçi numarası {length} haneli olmalı: "{value}".|The supplier number must have {length} characters: "{value}".|Die Lieferantennummer muss {length} Stellen haben: "{value}".
ship.no-number=Sevkiyat numarası eksik.|The shipment number is missing.|Die Sendungsnummer fehlt.
ship.number-length=Sevkiyat numarası en çok {max} haneli olabilir: "{value}".|The shipment number takes {max} characters at most: "{value}".|Die Sendungsnummer fasst höchstens {max} Stellen: "{value}".
ship.number-digits=Sevkiyat numarası yalnız rakamlardan oluşmalı: "{value}".|The shipment number must be digits only: "{value}".|Die Sendungsnummer darf nur Ziffern enthalten: "{value}".
ship.number-used=Sevkiyat numarası {value} daha önce kullanıldı.|Shipment number {value} was used before.|Die Sendungsnummer {value} wurde bereits verwendet.
ship.no-note=İrsaliye numarası eksik.|The delivery note number is missing.|Die Lieferscheinnummer fehlt.
ship.note-length=İrsaliye numarası en çok {max} haneli olabilir: "{value}".|The delivery note number takes {max} characters at most: "{value}".|Die Lieferscheinnummer fasst höchstens {max} Stellen: "{value}".
ship.note-digits=İrsaliye numarası yalnız rakamlardan oluşmalı: "{value}".|The delivery note number must be digits only: "{value}".|Die Lieferscheinnummer darf nur Ziffern enthalten: "{value}".
ship.no-plant=Müşteri tesisi eksik.|The customer plant is missing.|Das Kundenwerk fehlt.
ship.no-unloading-point=Boşaltma noktası eksik.|The unloading point is missing.|Die Abladestelle fehlt.
ship.no-carrier=Taşıyıcı eksik.|The carrier is missing.|Der Frachtführer fehlt.
ship.no-carrier-id=Taşıyıcının numarası ya da DUNS numarası eksik.|The number or DUNS number of the carrier is missing.|Nummer oder DUNS-Nummer des Frachtführers fehlt.
ship.no-truck=Çekici plakası eksik.|The truck plate is missing.|Das Kennzeichen des LKW fehlt.
ship.no-trailer=Römork plakası eksik.|The trailer plate is missing.|Das Kennzeichen des Anhängers fehlt.
ship.no-gross=Brüt ağırlık sıfırdan büyük olmalı.|The gross weight must be above zero.|Das Bruttogewicht muss größer als null sein.
ship.no-net=Net ağırlık eksik.|The net weight is missing.|Das Nettogewicht fehlt.
ship.net-over-gross=Net ağırlık ({net} kg) brüt ağırlıktan ({gross} kg) büyük olamaz.|The net weight ({net} kg) must not exceed the gross weight ({gross} kg).|Das Nettogewicht ({net} kg) darf das Bruttogewicht ({gross} kg) nicht übersteigen.
ship.no-despatch-date=Sevk tarihi eksik.|The despatch date is missing.|Das Versanddatum fehlt.
ship.arrival-before-despatch=Varış, sevkten önce olamaz.|The arrival must not be before the despatch.|Die Ankunft darf nicht vor dem Versand liegen.
ship.future-despatch=Sevk zamanı ileride ({date}). Bazı müşteriler bunu reddeder.|The despatch time is in the future ({date}). Some customers reject this.|Der Versandzeitpunkt liegt in der Zukunft ({date}). Manche Kunden lehnen das ab.
ship.no-part={line}. satırda müşteri parça numarası eksik.|Line {line} has no customer part number.|In Zeile {line} fehlt die Sachnummer des Kunden.
ship.bad-quantity={part} miktarı sıfırdan büyük olmalı.|The quantity of {part} must be above zero.|Die Menge von {part} muss größer als null sein.
ship.part-length=Parça numarası en çok {max} karakter olabilir: "{part}".|The part number takes {max} characters at most: "{part}".|Die Sachnummer fasst höchstens {max} Zeichen: "{part}".
ship.no-order={part} için sipariş numarası eksik.|The order number of {part} is missing.|Die Bestellnummer von {part} fehlt.
ship.no-origin={part} için menşe ülke eksik.|The country of origin of {part} is missing.|Das Ursprungsland von {part} fehlt.
ship.part-blank={part} çağrıda baştaki boşlukla yazılı. Numarayı çağrıdaki gibi kullanın.|The call-off writes {part} with a leading blank. Use the number exactly as in the call-off.|Der Abruf schreibt {part} mit führendem Leerzeichen. Übernehmen Sie die Nummer genau wie im Abruf.
ship.part-unknown={part} geçerli çağrılarda yok.|{part} is not in the current call-offs.|{part} kommt in den aktuellen Abrufen nicht vor.
ship.order-differs={part} için sipariş numarası {order}, çağrıda {expected}.|The order number of {part} is {order}, the call-off says {expected}.|Die Bestellnummer von {part} ist {order}, der Abruf nennt {expected}.
ship.over-delivery={part}: {quantity} sevk ediliyor, açık miktar {open}.|{part}: {quantity} are being shipped, {open} are open.|{part}: {quantity} werden versandt, offen sind {open}.
ship.packed-quantity={part}: paketlenen {packed}, sevk miktarı {quantity}.|{part}: {packed} are packed, the shipment says {quantity}.|{part}: verpackt sind {packed}, die Sendung nennt {quantity}.
ship.serial-length=Paket numarası en çok {max} haneli olabilir: "{serial}".|The package number takes {max} characters at most: "{serial}".|Die Packstücknummer fasst höchstens {max} Stellen: "{serial}".
ship.serial-twice={serial} numaralı paket iki kez geçiyor.|Package number {serial} occurs twice.|Die Packstücknummer {serial} kommt doppelt vor.
ship.no-serial={count} paketin numarası yok. Önce etiketleri oluşturun.|{count} packages have no number. Create the labels first.|{count} Packstücke haben keine Nummer. Erstellen Sie zuerst die Labels.
ship.no-plate={count} paketin etiket plakası (licence plate) yok.|{count} packages have no licence plate.|{count} Packstücke haben kein Licence Plate.
ship.plate-bad=Etiket plakası geçersiz: "{plate}".|The licence plate is not valid: "{plate}".|Das Licence Plate ist ungültig: "{plate}".
ship.no-packaging-code=Bazı paketlerde müşterinin ambalaj kodu eksik.|Some packages have no packaging code of the customer.|Einigen Packstücken fehlt der Packmittelcode des Kunden.
ship.packaging-unknown=Ambalaj kodu {code} müşterinin listesinde yok.|Packaging code {code} is not on the customer's list.|Der Packmittelcode {code} steht nicht auf der Liste des Kunden.
ship.master-mixed={serial} numaralı ana pakette farklı parçalar var. Karışık yük etiketi kullanın.|Master unit {serial} holds different parts. Use a mixed load label.|Die Mastereinheit {serial} enthält verschiedene Teile. Verwenden Sie ein Mischlabel.
ship.empty-unit={serial} numaralı yük boş.|Unit {serial} is empty.|Die Einheit {serial} ist leer.
inv.no-number=Fatura numarası eksik.|The invoice number is missing.|Die Rechnungsnummer fehlt.
inv.no-lines=Faturada satır yok.|The invoice has no lines.|Die Rechnung hat keine Positionen.
inv.no-customer=Müşteri eksik.|The customer is missing.|Der Kunde fehlt.
inv.no-vat-id=Satıcının KDV numarası eksik ({party}).|The VAT number of the seller is missing ({party}).|Die USt-IdNr. des Verkäufers fehlt ({party}).
inv.no-part={line}. satırda parça numarası eksik.|Line {line} has no part number.|In Position {line} fehlt die Sachnummer.
inv.no-quantity={line}. satırda miktar yok.|Line {line} has no quantity.|In Position {line} fehlt die Menge.
inv.no-price={line}. satırda fiyat yok ({part}).|Line {line} has no price ({part}).|In Position {line} fehlt der Preis ({part}).
inv.no-note={line}. satırda irsaliye numarası yok ({part}).|Line {line} has no delivery note number ({part}).|In Position {line} fehlt die Lieferscheinnummer ({part}).
inv.line-amount={line}. satırın tutarı {amount}, hesaplanan {expected}.|The amount of line {line} is {amount}, calculated {expected}.|Der Betrag der Position {line} ist {amount}, berechnet {expected}.
inv.net=Net toplam {stated}, hesaplanan {expected}.|The net total is {stated}, calculated {expected}.|Die Nettosumme ist {stated}, berechnet {expected}.
inv.tax=Vergi toplamı {stated}, hesaplanan {expected}.|The tax total is {stated}, calculated {expected}.|Die Steuersumme ist {stated}, berechnet {expected}.
inv.gross=Genel toplam {stated}, hesaplanan {expected}.|The grand total is {stated}, calculated {expected}.|Die Gesamtsumme ist {stated}, berechnet {expected}.
inv.zero-standard=Vergi oranı 0 ama kategori "standart". Muafiyet kategorisini seçin.|The tax rate is 0, but the category is "standard". Choose the exemption category.|Der Steuersatz ist 0, die Kategorie aber "Normalsatz". Wählen Sie die Befreiungskategorie.
form.required=Bu alan gerekli.|This field is required.|Dieses Feld ist erforderlich.
form.number=Sayı girin.|Enter a number.|Geben Sie eine Zahl ein.
form.integer=Tam sayı girin.|Enter a whole number.|Geben Sie eine ganze Zahl ein.
form.min=En az {min} olmalı.|Must be {min} or more.|Muss mindestens {min} sein.
form.max=En çok {max} olabilir.|Must be {max} or less.|Darf höchstens {max} sein.
form.too-long=En çok {max} karakter.|{max} characters at most.|Höchstens {max} Zeichen.
form.too-short=En az {min} karakter.|At least {min} characters.|Mindestens {min} Zeichen.
form.option=Listeden bir değer seçin.|Choose a value from the list.|Wählen Sie einen Wert aus der Liste.
form.pattern=Biçim geçerli değil.|The format is not valid.|Das Format ist nicht gültig.`
  .trim().split('\n').map((row) => { const at = row.indexOf('='); return [row.slice(0, at), l(row.slice(at + 1))]; }));

const fieldName = (code: string, field: string, lang: Lang): string => {
  if (code.startsWith('edi.')) { const e = elements[field]; return e ? `${textOf(e.label, lang)} (${field})` : field; }
  if (code.startsWith('x12.')) { const e = x12Elements[field]; return e ? `${textOf(e.label, lang)} (${field})` : field; }
  if (code.startsWith('vda.') || code.startsWith('write.')) return textOf(vdaLabel(field), lang);
  return field;
};

export function issueText(issue: Pick<Issue, 'code' | 'params'>, lang: Lang): string {
  const text = issueTexts[issue.code];
  if (!text) return issue.code;
  return text[lang].replace(/\{(\w+)\}/g, (_, key: string) => {
    const v = issue.params?.[key];
    if (v === undefined) return '';
    if (key === 'status') { const m = ediCodes['9011']?.[String(v)]; return m ? textOf(m, lang) : String(v); }
    return key === 'field' ? fieldName(issue.code, String(v), lang) : String(v);
  }).trimEnd();
}

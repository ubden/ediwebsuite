import { addressFields, form, inSection, options, section } from './build.ts';

const own = inSection('company'); const ids = inSection('ids');
export const companyForm = form('company', 'Firma|Company|Firma', [
  section('company', 'Firma bilgileri|Company data|Firmendaten', 'Belgelerde, etiketlerde ve mesajlarda gönderen olarak görünür.|Appears as the sender on documents, labels and messages.|Erscheint als Absender auf Belegen, Etiketten und in Nachrichten.'),
  section('ids', 'Numaralar|Identification numbers|Identifikationsnummern'),
], [
  own('name', 'text', 'Firma adı|Company name|Firmenname', { required: true, max: 35 }),
  ...addressFields('company'),
  ids('vatId', 'text', 'KDV / vergi numarası|VAT number|USt-IdNr.', { max: 35, code: true, half: true, help: 'Türkiye için TR ve 10 haneli vergi numarası|For Turkey, TR and the ten digit tax number|Für die Türkei TR und die zehnstellige Steuernummer' }),
  ids('duns', 'text', 'DUNS numarası|DUNS number|DUNS-Nummer', { pattern: '\\d{9}', code: true, half: true, patternHelp: '9 rakam|9 digits|9 Ziffern', help: 'GTL etiketindeki paket plakası bu numarayla başlar.|The licence plate on GTL labels starts with it.|Das Licence Plate auf GTL-Etiketten beginnt damit.' }),
  ids('odetteId', 'text', 'Odette ID', { max: 25, upper: true, code: true, placeholder: 'O0177…', help: 'OFTP2 için kullanılan SSID. O ile başlar.|The SSID for OFTP2. It starts with O.|Die SSID für OFTP2. Sie beginnt mit O.' }),
  ids('ediId', 'text', 'EDIFACT gönderen kimliği|EDIFACT sender ID|EDIFACT-Absenderkennung', { max: 35, code: true, half: true, help: 'UNB içindeki kimliğiniz. Ortak ayarında farklı değer verilebilir.|Your ID in the UNB segment. A partner can have its own value.|Ihre Kennung im UNB-Segment. Je Partner ist ein eigener Wert möglich.' }),
  ids('ediQualifier', 'text', 'Kimlik türü|ID qualifier|Kennungsart', { max: 4, code: true, half: true, placeholder: 'ZZ' }),
  ids('labelAgency', 'select', 'Plaka kurumu|Issuing agency of the licence plate|Vergabestelle des Licence Plate', { default: 'UN', half: true, options: options('UN=UN, Dun & Bradstreet (DUNS)\nOD=OD, Odette\nLA=LA, JIPDEC') }),
  ids('labelCompanyId', 'text', 'Plaka firma kodu|Company code of the licence plate|Firmencode des Licence Plate', { max: 12, upper: true, code: true, half: true, help: 'Boşsa DUNS numarası kullanılır.|The DUNS number is used when this is blank.|Bleibt das Feld leer, wird die DUNS-Nummer verwendet.' }),
]);

const g = inSection('general'); const t = inSection('text');
export const generalForm = form('general', 'Genel|General|Allgemein', [section('general', 'Çalışma biçimi|Working mode|Arbeitsweise'), section('text', 'Belge metinleri|Document texts|Belegtexte')], [
  g('defaultLang', 'select', 'Varsayılan dil|Default language|Standardsprache', { default: 'tr', half: true, options: options('tr=Türkçe\nen=English\nde=Deutsch') }),
  g('documentLang', 'select', 'Belge dili|Language of printed documents|Sprache der Belege', { default: 'en', half: true, options: options('tr=Türkçe\nen=English\nde=Deutsch') }),
  g('keepMonths', 'number', 'Mesajları sakla|Keep messages for|Nachrichten aufbewahren', { default: 0, integer: true, min: 0, max: 240, unit: 'ay|months|Monate', half: true, help: '0 = hiç silme. Yasal saklama sürelerini mali müşavirinize sorun.|0 = never delete. Ask your tax adviser about legal retention periods.|0 = nie löschen. Gesetzliche Fristen klärt Ihr Steuerberater.' }),
  g('maxFileMb', 'number', 'En büyük dosya|Largest file|Größte Datei', { default: 50, integer: true, min: 1, max: 500, unit: 'MB', half: true }),
  g('ackWarnMinutes', 'number', 'Onay gelmezse uyar|Warn when no receipt arrives|Warnen, wenn keine Quittung eintrifft', { default: 120, integer: true, min: 5, max: 10080, unit: 'dk|min|Min.', half: true }),
  g('updateCheck', 'switch', 'Yeni sürümü günde bir kez denetle|Look for a new version once a day|Einmal am Tag nach einer neuen Version suchen', { default: true, help: 'GitHub\'a yalnız son sürüm sorulur. Firma ya da mesaj bilgisi gönderilmez, GitHub her site gibi IP adresinizi görür.|Only asks GitHub for the latest version. No company or message data is sent, GitHub sees your IP address like every website.|Fragt GitHub nur nach der neuesten Version. Es werden keine Firmen- oder Nachrichtendaten gesendet, GitHub sieht wie jede Website Ihre IP-Adresse.' }),
  t('deliveryNoteText', 'area', 'İrsaliye alt metni|Footer of the delivery note|Fußtext des Lieferscheins', { max: 600 }),
]);

const n = inSection('network'); const p = inSection('ports');
export const networkForm = form('network', 'Ağ|Network|Netzwerk', [
  section('network', 'Ofis ağı|Office network|Büronetz', 'Kapalıyken yalnız bu bilgisayardan açılır. Değişiklik programı yeniden başlatınca geçerli olur.|When it is off, only this computer can open the program. Changes apply after a restart.|Ausgeschaltet ist das Programm nur auf diesem Rechner erreichbar. Änderungen gelten nach einem Neustart.'),
  section('ports', 'Gelen bağlantılar|Incoming connections|Eingehende Verbindungen', 'Yalnız ortağınız size bağlanacaksa açın. Yönlendiricide bu kapıların bu bilgisayara yönlendirilmesi gerekir.|Switch these on only if your partner connects to you. Your router must forward these ports to this computer.|Nur einschalten, wenn Ihr Partner sich bei Ihnen meldet. Der Router muss diese Ports an diesen Rechner weiterleiten.'),
], [
  n('lan', 'switch', 'Ofis ağından erişime izin ver|Allow access from the office network|Zugriff aus dem Büronetz erlauben', { default: false, help: 'HTTPS ile açılır. Telefon kamerasıyla etiket okumak için de gerekir.|Opens with HTTPS. Scanning labels with a phone camera needs it too.|Öffnet mit HTTPS. Auch für das Scannen mit der Telefonkamera nötig.' }),
  n('port', 'number', 'Kapı|Port|Port', { default: 4170, integer: true, min: 1, max: 65535, half: true }),
  n('httpsPort', 'number', 'HTTPS kapısı|HTTPS port|HTTPS-Port', { default: 4171, integer: true, min: 1, max: 65535, half: true, showIf: { lan: [true] } }),
  n('hostNames', 'lines', 'Sertifikadaki adlar|Names in the certificate|Namen im Zertifikat', { showIf: { lan: [true] }, placeholder: 'edi.firma.local', help: 'Bu bilgisayara ağda verilen ad ya da IP. Boşsa bilgisayar adı ve IP adresleri kullanılır.|Name or IP of this computer in the network. The computer name and its IP addresses are used when blank.|Name oder IP dieses Rechners im Netz. Ohne Angabe gelten Rechnername und IP-Adressen.' }),
  n('allowFrom', 'lines', 'Ek izinli adresler|Further addresses allowed|Weitere erlaubte Adressen', { showIf: { lan: [true] }, advanced: true, placeholder: '100.64.0.0/10', help: 'Özel ağ adresleri (10.x, 172.16-31.x, 192.168.x) hep girebilir, internetten gelen bağlantı reddedilir. VPN ya da ofiste açık IP kullanılıyorsa ağı buraya yazın, her satıra bir ağ.|Private addresses (10.x, 172.16-31.x, 192.168.x) may always come in, connections from the internet are refused. Enter a network here when you use a VPN or public addresses in the office, one per line.|Private Adressen (10.x, 172.16-31.x, 192.168.x) dürfen immer herein, Verbindungen aus dem Internet werden abgewiesen. Tragen Sie hier ein Netz ein, wenn Sie ein VPN oder öffentliche Adressen im Büro nutzen, eines je Zeile.' }),
  p('as2Listen', 'switch', 'AS2 al|Receive AS2|AS2 empfangen', { default: false }),
  p('as2Port', 'number', 'AS2 kapısı|AS2 port|AS2-Port', { default: 4180, integer: true, min: 1, max: 65535, half: true, showIf: { as2Listen: [true] } }),
  p('as2Tls', 'switch', 'AS2 için HTTPS|HTTPS for AS2|HTTPS für AS2', { default: false, half: true, showIf: { as2Listen: [true] } }),
  p('oftpListen', 'switch', 'OFTP2 al|Receive OFTP2|OFTP2 empfangen', { default: false }),
  p('oftpTlsPort', 'number', 'OFTP2 TLS kapısı|OFTP2 TLS port|OFTP2-TLS-Port', { default: 6619, integer: true, min: 1, max: 65535, half: true, showIf: { oftpListen: [true] } }),
  p('oftpPlainPort', 'number', 'OFTP kapısı (TLS olmadan)|OFTP port (without TLS)|OFTP-Port (ohne TLS)', { integer: true, min: 1, max: 65535, half: true, showIf: { oftpListen: [true] }, advanced: true, help: 'Boş = kapalı. Yalnız VPN gibi korunan bir ağda kullanın.|Blank = off. Use it only in a protected network such as a VPN.|Leer = aus. Nur in einem geschützten Netz wie einem VPN verwenden.' }),
  p('publicHost', 'text', 'Dışarıdan görünen ad ya da IP|Name or IP seen from outside|Von außen sichtbarer Name oder IP', { max: 200, code: true, placeholder: 'edi.example.com', help: 'Ortağınıza vereceğiniz bilgilerde yazar.|Appears in the parameters for your partner.|Steht in den Angaben für Ihren Partner.' }),
  p('certificateId', 'ref', 'Sunucu sertifikası|Server certificate|Serverzertifikat', { ref: 'own-certificate', help: 'AS2 HTTPS, OFTP2 ve ofis ağı için. Ofis ağı bunsuz kendi sertifikasını üretir.|For AS2 over HTTPS, OFTP2 and the office network. Without it the office network makes its own.|Für AS2 über HTTPS, OFTP2 und das Büronetz. Ohne Angabe erzeugt das Büronetz ein eigenes.' }),
]);

const pr = inSection('printer');
export const printForm = form('print', 'Yazdırma|Printing|Drucken', [section('printer', 'Etiket yazıcısı|Label printer|Etikettendrucker', 'Zebra uyumlu yazıcıya ağ üzerinden ZPL gönderilir.|ZPL is sent over the network to a Zebra compatible printer.|ZPL geht über das Netz an einen Zebra-kompatiblen Drucker.')], [
  pr('printers', 'list', 'Yazıcılar|Printers|Drucker', { fields: [
    pr('name', 'text', 'Ad|Name|Name', { required: true, max: 40, half: true }),
    pr('host', 'text', 'Adres|Address|Adresse', { required: true, max: 120, placeholder: '192.168.1.50', half: true, code: true }),
    pr('port', 'number', 'Kapı|Port|Port', { default: 9100, integer: true, min: 1, max: 65535, half: true }),
    pr('dpi', 'select', 'Çözünürlük|Resolution|Auflösung', { default: '203', half: true, options: options('203=203 dpi\n300=300 dpi\n600=600 dpi') }),
    pr('rotate', 'switch', 'Dikey rulo (90° çevir)|Portrait roll (turn 90°)|Hochformatrolle (90° drehen)', { default: false }),
  ] }),
]);

const u = inSection('user');
export const userForm = form('user', 'Kullanıcı|User|Benutzer', [section('user', 'Kullanıcı|User|Benutzer')], [
  u('name', 'text', 'Ad soyad|Full name|Name', { required: true, max: 60, half: true }),
  u('login', 'text', 'Kullanıcı adı|User name|Benutzername', { required: true, min: 2, max: 40, half: true }),
  u('role', 'select', 'Yetki|Role|Rolle', { required: true, default: 'operator', half: true, options: options('admin=Yönetici, her şey|Administrator, everything|Administrator, alles\noperator=Kullanıcı, günlük işler|Operator, daily work|Bearbeiter, Tagesgeschäft\nviewer=İzleyici, yalnız okur|Viewer, read only|Betrachter, nur lesen') }),
  u('lang', 'select', 'Dil|Language|Sprache', { default: 'tr', half: true, options: options('tr=Türkçe\nen=English\nde=Deutsch') }),
  u('password', 'secret', 'Parola|Password|Passwort', { min: 10, max: 200, help: 'En az 10 karakter. Değiştirmeyecekseniz boş bırakın.|At least 10 characters. Leave it blank to keep the old one.|Mindestens 10 Zeichen. Leer lassen, um es zu behalten.' }),
  u('active', 'switch', 'Etkin|Active|Aktiv', { default: true }),
]);

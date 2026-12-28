import type { Field, Form } from '@webedi/core';
import { form, inSection, options, section } from './build.ts';

export type ConnectionKind = 'folder' | 'sftp' | 'ftp' | 'email' | 'webhook' | 'as2' | 'oftp2';

const b = inSection('base');
/** Fields every connection has. */
const base = (extra: Field[] = []): Field[] => [
  b('name', 'text', 'Ad|Name|Name', { required: true, max: 60, half: true }),
  b('partnerId', 'ref', 'Ortak|Partner|Partner', { ref: 'partner', half: true, help: 'Boşsa gelen dosyanın içindeki kimliklerden bulunur.|When blank, the partner is found from the IDs inside the file.|Ohne Angabe wird der Partner aus den Kennungen in der Datei ermittelt.' }),
  b('active', 'switch', 'Etkin|Active|Aktiv', { default: true, half: true }),
  ...extra,
];
const baseSection = section('base', 'Genel|General|Allgemein');

const rx = inSection('receive'); const tx = inSection('send');
const receiveSection = section('receive', 'Alma|Receiving|Empfangen'); const sendSection = section('send', 'Gönderme|Sending|Senden');
const pattern = (f: typeof rx): Field => f('inPattern', 'text', 'Dosya deseni|File pattern|Dateimuster', { default: '*', max: 120, code: true, half: true, help: '* ve ? kullanılabilir, birden çok desen virgülle ayrılır.|* and ? are allowed, separate several patterns with commas.|* und ? sind erlaubt, mehrere Muster mit Komma trennen.' });
const every = (minutes: number): Field => rx('pollMinutes', 'number', 'Denetleme aralığı|Check every|Abfrage alle', { default: minutes, integer: true, min: 1, max: 1440, unit: 'dk|min|Min.', half: true });
const outFiles = (dirRequired: boolean): Field[] => [
  tx('outDir', 'text', 'Gönderilecek klasör|Folder for sending|Ordner zum Senden', { max: 300, code: true, required: dirRequired }),
  tx('tmpSuffix', 'text', 'Yazarken geçici uzantı|Temporary suffix while writing|Endung während des Schreibens', { default: '.tmp', max: 12, code: true, half: true, advanced: true, help: 'Dosya tamamlanınca adı düzeltilir, böylece yarım dosya okunmaz.|The file gets its real name when it is complete, so nobody reads half a file.|Die Datei erhält ihren Namen erst, wenn sie vollständig ist.' }),
];
const direct = tx('directName', 'switch', 'Dosyayı doğrudan son adıyla yaz|Write the file under its final name at once|Datei sofort unter dem endgültigen Namen schreiben', { default: false, advanced: true, help: 'Yalnız karşı sunucu ad değiştirmeye izin vermiyorsa açın.|Switch on only when the server does not allow renaming.|Nur einschalten, wenn der Server kein Umbenennen erlaubt.' });
const remoteFolders = (): Field[] => [
  rx('inDir', 'text', 'Alınacak klasör|Folder for receiving|Ordner zum Empfangen', { max: 300, code: true, placeholder: '/out', help: 'Boşsa bu bağlantıdan dosya alınmaz.|Nothing is received when this is blank.|Ohne Angabe wird nichts empfangen.' }),
  pattern(rx), every(10),
  rx('afterRead', 'select', 'Aldıktan sonra|After receiving|Nach dem Empfang', { default: 'delete', half: true, options: options('delete=Karşıdan sil|Delete it there|Dort löschen\nmove=Arşive taşı|Move to archive|Ins Archiv verschieben\nkeep=Bırak|Leave it|Belassen') }),
  rx('archiveDir', 'text', 'Arşiv klasörü|Archive folder|Archivordner', { max: 300, code: true, required: true, showIf: { afterRead: ['move'] } }),
];

const server = inSection('server');
const serverSection = section('server', 'Sunucu|Server|Server');

const folder = form('folder', 'Klasör|Folder|Ordner', [baseSection, receiveSection, sendSection], [
  ...base(),
  rx('inDir', 'text', 'İzlenecek klasör|Folder to watch|Überwachter Ordner', { max: 300, code: true, placeholder: 'C:\\EDI\\in' }), pattern(rx),
  rx('afterRead', 'select', 'Aldıktan sonra|After receiving|Nach dem Empfang', { default: 'move', half: true, options: options('move="ok" alt klasörüne taşı|Move to the subfolder "ok"|In den Unterordner "ok" verschieben\ndelete=Sil|Delete|Löschen') }),
  ...outFiles(false),
]);

const sftp = form('sftp', 'SFTP', [baseSection, serverSection, receiveSection, sendSection], [
  ...base(),
  server('host', 'text', 'Sunucu|Server|Server', { required: true, max: 200, code: true, half: true }),
  server('port', 'number', 'Kapı|Port|Port', { default: 22, integer: true, min: 1, max: 65535, half: true }),
  server('user', 'text', 'Kullanıcı|User|Benutzer', { required: true, max: 120, code: true, half: true }),
  server('auth', 'select', 'Giriş|Sign-in|Anmeldung', { default: 'password', half: true, options: options('password=Parola|Password|Passwort\nkey=Özel anahtar|Private key|Privater Schlüssel\nboth=Anahtar ve parola|Key and password|Schlüssel und Passwort') }),
  server('password', 'secret', 'Parola|Password|Passwort', { max: 500, required: true, showIf: { auth: ['password', 'both'] } }),
  server('privateKey', 'secret-area', 'Özel anahtar|Private key|Privater Schlüssel', { required: true, max: 20_000, showIf: { auth: ['key', 'both'] }, help: 'OpenSSH ya da PEM biçimi|OpenSSH or PEM format|Format OpenSSH oder PEM' }),
  server('passphrase', 'secret', 'Anahtar parolası|Passphrase of the key|Passphrase des Schlüssels', { max: 500, showIf: { auth: ['key', 'both'] } }),
  server('hostKey', 'text', 'Sunucu parmak izi|Fingerprint of the server|Fingerabdruck des Servers', { max: 100, code: true, pattern: 'SHA256:[A-Za-z0-9+/=]{43,44}', help: 'İlk testte gösterilir. Ortağınızın verdiği değerle karşılaştırıp onaylayın.|The first test shows it. Compare it with the value from your partner.|Der erste Test zeigt ihn an. Vergleichen Sie ihn mit der Angabe Ihres Partners.' }),
  ...remoteFolders(), ...outFiles(false), direct,
]);

const ftp = form('ftp', 'FTPS / FTP', [baseSection, serverSection, receiveSection, sendSection], [
  ...base(),
  server('host', 'text', 'Sunucu|Server|Server', { required: true, max: 200, code: true, half: true }),
  server('port', 'number', 'Kapı|Port|Port', { default: 21, integer: true, min: 1, max: 65535, half: true }),
  server('security', 'select', 'Şifreleme|Encryption|Verschlüsselung', { default: 'explicit', half: true, options: options('explicit=FTPS, açık TLS (önerilen)|FTPS, explicit TLS (recommended)|FTPS, explizites TLS (empfohlen)\nimplicit=FTPS, örtük TLS (kapı 990)|FTPS, implicit TLS (port 990)|FTPS, implizites TLS (Port 990)\nnone=Yok: parola açık gider|None: the password is readable on the way|Keine: das Passwort ist unterwegs lesbar') }),
  server('user', 'text', 'Kullanıcı|User|Benutzer', { required: true, max: 120, code: true, half: true }),
  server('password', 'secret', 'Parola|Password|Passwort', { max: 500, required: true, half: true }),
  server('serverCertificateId', 'ref', 'Güvenilen sunucu sertifikası|Trusted server certificate|Vertrautes Serverzertifikat', { ref: 'trusted-certificate', advanced: true, help: 'Sunucunun sertifikası genel bir kurumdan değilse burada seçin. Sunucunun kendi sertifikası ya da onu veren kurumun (CA) sertifikası olabilir.|Choose it here when the server has no certificate of a public authority. Either the certificate of the server itself or that of the authority (CA) that issued it.|Hier wählen, wenn das Zertifikat nicht von einer öffentlichen Stelle stammt. Entweder das Zertifikat des Servers selbst oder das der Stelle (CA), die es ausgestellt hat.', showIf: { security: ['explicit', 'implicit'] } }),
  ...remoteFolders(), ...outFiles(false), direct,
]);

const imap = inSection('receive'); const smtp = inSection('send');
const mailSecurity = options('tls=TLS\nstarttls=STARTTLS\nnone=Yok|None|Keine');
const email = form('email', 'E-posta|E-mail|E-Mail', [baseSection, sendSection, receiveSection], [
  ...base(),
  smtp('smtpHost', 'text', 'SMTP sunucusu|SMTP server|SMTP-Server', { max: 200, code: true, half: true }),
  smtp('smtpPort', 'number', 'Kapı|Port|Port', { default: 587, integer: true, min: 1, max: 65535, half: true }),
  smtp('smtpSecurity', 'select', 'Şifreleme|Encryption|Verschlüsselung', { default: 'starttls', half: true, options: mailSecurity }),
  smtp('smtpUser', 'text', 'Kullanıcı|User|Benutzer', { max: 200, half: true, code: true }),
  smtp('smtpPassword', 'secret', 'Parola|Password|Passwort', { max: 500, half: true }),
  smtp('from', 'text', 'Gönderen adresi|From address|Absenderadresse', { max: 200, half: true, code: true, pattern: '[^@\\s]+@[^@\\s]+' }),
  smtp('to', 'lines', 'Alıcılar|Recipients|Empfänger'),
  smtp('subject', 'text', 'Konu|Subject|Betreff', { default: '{type} {ref}', max: 200 }),
  imap('imapHost', 'text', 'IMAP sunucusu|IMAP server|IMAP-Server', { max: 200, code: true, half: true, help: 'Boşsa posta okunmaz.|No mail is read when this is blank.|Ohne Angabe wird keine Post gelesen.' }),
  imap('imapPort', 'number', 'Kapı|Port|Port', { default: 993, integer: true, min: 1, max: 65535, half: true }),
  imap('imapSecurity', 'select', 'Şifreleme|Encryption|Verschlüsselung', { default: 'tls', half: true, options: mailSecurity }),
  imap('imapUser', 'text', 'Kullanıcı|User|Benutzer', { max: 200, half: true, code: true }),
  imap('imapPassword', 'secret', 'Parola|Password|Passwort', { max: 500, half: true }),
  imap('mailbox', 'text', 'Posta klasörü|Mailbox|Postfach', { default: 'INBOX', max: 200, half: true }),
  imap('allowedSenders', 'lines', 'İzin verilen gönderenler|Allowed senders|Erlaubte Absender', { help: 'Adres ya da @alanadi. Boşsa her gönderen kabul edilir, bu önerilmez.|Address or @domain. Every sender is accepted when blank, which is not advisable.|Adresse oder @Domain. Ohne Angabe wird jeder Absender akzeptiert, was nicht ratsam ist.' }),
  pattern(imap), every(5),
  b('serverCertificateId', 'ref', 'Güvenilen sunucu sertifikası|Trusted server certificate|Vertrautes Serverzertifikat', { ref: 'trusted-certificate', advanced: true, help: 'Yalnız sunucunun sertifikası genel bir kurumdan değilse gerekir. Sunucunun kendi sertifikası ya da onu veren kurumun (CA) sertifikası olabilir.|Only needed when the certificate of the server does not come from a public authority. Either the certificate of the server itself or that of the authority (CA) that issued it.|Nur nötig, wenn das Zertifikat des Servers nicht von einer öffentlichen Stelle stammt. Entweder das Zertifikat des Servers selbst oder das der Stelle (CA), die es ausgestellt hat.' }),
]);

const wh = inSection('send');
const webhook = form('webhook', 'REST / Webhook', [baseSection, sendSection], [
  ...base(),
  wh('url', 'text', 'Adres|Address|Adresse', { required: true, max: 1000, code: true, pattern: 'https?://.+', placeholder: 'https://erp.example.com/edi' }),
  wh('events', 'multi', 'Ne gönderilsin|What to send|Was gesendet wird', { required: true, default: ['message.received'], options: options('message.received=Gelen mesaj, JSON|Received message, JSON|Eingegangene Nachricht, JSON\nshipment.sent=Gönderilen sevkiyat, JSON|Sent shipment, JSON|Gesendete Lieferung, JSON\nmessage.status=Durum değişikliği|Status change|Statusänderung\nfile=Giden EDI dosyası|Outgoing EDI file|Ausgehende EDI-Datei') }),
  wh('auth', 'select', 'Giriş|Sign-in|Anmeldung', { default: 'none', half: true, options: options('none=Yok|None|Keine\nbasic=Basic\nbearer=Bearer') }),
  wh('user', 'text', 'Kullanıcı|User|Benutzer', { max: 200, half: true, code: true, required: true, showIf: { auth: ['basic'] } }),
  wh('password', 'secret', 'Parola ya da anahtar|Password or token|Passwort oder Token', { max: 2000, half: true, required: true, showIf: { auth: ['basic', 'bearer'] } }),
  wh('serverCertificateId', 'ref', 'Güvenilen sunucu sertifikası|Trusted server certificate|Vertrautes Serverzertifikat', { ref: 'trusted-certificate', advanced: true, help: 'Yalnız sunucunun sertifikası genel bir kurumdan değilse gerekir. Sunucunun kendi sertifikası ya da onu veren kurumun (CA) sertifikası olabilir.|Only needed when the certificate of the server does not come from a public authority. Either the certificate of the server itself or that of the authority (CA) that issued it.|Nur nötig, wenn das Zertifikat des Servers nicht von einer öffentlichen Stelle stammt. Entweder das Zertifikat des Servers selbst oder das der Stelle (CA), die es ausgestellt hat.' }),
  wh('signSecret', 'secret', 'İmza anahtarı|Signing secret|Signaturschlüssel', { max: 200, min: 16, half: true, help: 'X-WebEDI-Signature başlığı: zaman ve gövde üzerinde HMAC-SHA256|Header X-WebEDI-Signature: HMAC-SHA256 over time stamp and body|Header X-WebEDI-Signature: HMAC-SHA256 über Zeitstempel und Inhalt' }),
]);

const id = inSection('ids'); const sec = inSection('security'); const net = inSection('server');
const as2 = form('as2', 'AS2', [
  baseSection, section('ids', 'AS2 kimlikleri|AS2 identifiers|AS2-Kennungen'), section('server', 'Adres|Address|Adresse'),
  section('security', 'İmza ve şifreleme|Signature and encryption|Signatur und Verschlüsselung'),
], [
  ...base(),
  id('localId', 'text', 'Bizim AS2 kimliğimiz|Our AS2 ID|Unsere AS2-Kennung', { required: true, max: 128, code: true, half: true }),
  id('remoteId', 'text', 'Ortağın AS2 kimliği|AS2 ID of the partner|AS2-Kennung des Partners', { required: true, max: 128, code: true, half: true }),
  id('subject', 'text', 'Konu (Subject)|Subject|Betreff (Subject)', { default: '{type} {ref}', max: 200, half: true, help: 'Bazı ortaklar mesajı buna göre yönlendirir.|Some partners route messages by it.|Manche Partner steuern damit die Weiterleitung.' }),
  id('contentType', 'text', 'İçerik türü|Content type|Inhaltstyp', { default: 'application/edifact', max: 100, code: true, half: true, advanced: true, help: 'X12 dosyaları application/edi-x12 olarak gider.|X12 files are sent as application/edi-x12.|X12-Dateien gehen als application/edi-x12 hinaus.' }),
  net('url', 'text', 'Ortağın adresi|Address of the partner|Adresse des Partners', { max: 1000, code: true, pattern: 'https?://.+', placeholder: 'https://as2.example.com/as2', help: 'Boşsa yalnız alınır.|Receiving only when blank.|Ohne Angabe nur Empfang.' }),
  net('basicUser', 'text', 'HTTP kullanıcısı|HTTP user|HTTP-Benutzer', { max: 200, code: true, half: true, advanced: true }),
  net('basicPassword', 'secret', 'HTTP parolası|HTTP password|HTTP-Passwort', { max: 500, half: true, advanced: true }),
  net('clientCertificateId', 'ref', 'TLS istemci sertifikası|TLS client certificate|TLS-Clientzertifikat', { ref: 'own-certificate', half: true, advanced: true }),
  net('serverCertificateId', 'ref', 'Güvenilen sunucu sertifikası|Trusted server certificate|Vertrautes Serverzertifikat', { ref: 'trusted-certificate', half: true, advanced: true, help: 'Yalnız sunucunun sertifikası genel bir kurumdan değilse gerekir. Sunucunun kendi sertifikası ya da onu veren kurumun (CA) sertifikası olabilir.|Only needed when the certificate of the server does not come from a public authority. Either the certificate of the server itself or that of the authority (CA) that issued it.|Nur nötig, wenn das Zertifikat des Servers nicht von einer öffentlichen Stelle stammt. Entweder das Zertifikat des Servers selbst oder das der Stelle (CA), die es ausgestellt hat.' }),
  sec('ownCertificateId', 'ref', 'Bizim sertifikamız|Our certificate|Unser Zertifikat', { ref: 'own-certificate', half: true, help: 'İmzalar ve gelen dosyanın şifresini çözer.|Signs, and decrypts incoming files.|Signiert und entschlüsselt eingehende Dateien.' }),
  sec('partnerCertificateIds', 'refs', 'Ortağın sertifikaları|Certificates of the partner|Zertifikate des Partners', { ref: 'partner-certificate', half: true, help: 'Geçiş döneminde eski ve yeni birlikte seçilebilir. Şifreleme en yeni olanla yapılır.|Old and new can both be chosen during a change. The newest one encrypts.|Beim Wechsel sind altes und neues zugleich möglich. Verschlüsselt wird mit dem neuesten.' }),
  sec('sign', 'select', 'İmza|Signature|Signatur', { default: 'sha256', half: true, options: options('none=İmzasız|Not signed|Ohne Signatur\nsha1=SHA-1 (eski)|SHA-1 (old)|SHA-1 (alt)\nsha256=SHA-256\nsha384=SHA-384\nsha512=SHA-512') }),
  sec('encrypt', 'select', 'Şifreleme|Encryption|Verschlüsselung', { default: 'aes256-cbc', half: true, help: 'Yalnız imzayla birlikte kullanın. İmzasız şifreli mesajı bazı programlar bozuk kaydeder.|Use it only together with a signature. Some programs store an encrypted message without one damaged.|Nur zusammen mit einer Signatur verwenden. Ohne sie speichern manche Programme die Nachricht beschädigt.', options: options('none=Şifresiz|Not encrypted|Ohne Verschlüsselung\ndes-ede3-cbc=3DES (eski)|3DES (old)|3DES (alt)\naes128-cbc=AES-128\naes192-cbc=AES-192\naes256-cbc=AES-256') }),
  sec('compress', 'switch', 'Sıkıştır|Compress|Komprimieren', { default: false, half: true }),
  sec('mdn', 'select', 'Alındı (MDN)|Receipt (MDN)|Quittung (MDN)', { default: 'sync', half: true, options: options('none=İstenmez|None|Keine\nsync=Hemen (senkron)|At once (synchronous)|Sofort (synchron)\nasync=Sonra (asenkron)|Later (asynchronous)|Später (asynchron)') }),
  sec('asyncUrl', 'text', 'Alındının geleceği adres|Address for the receipt|Adresse für die Quittung', { max: 500, code: true, pattern: 'https?://.+', showIf: { mdn: ['async'] }, help: 'Boşsa ağ ayarlarındaki dış ad ve AS2 kapısı kullanılır.|When blank, the outside name and the AS2 port of the network settings are used.|Leer gelten der äußere Name und der AS2-Port aus den Netzwerkeinstellungen.' }),
  sec('signedMdn', 'switch', 'Alındı imzalı olsun|Signed receipt|Signierte Quittung', { default: true, half: true, showIf: { mdn: ['sync', 'async'] } }),
  sec('requireSigned', 'switch', 'Gelen imzasız dosyayı reddet|Refuse unsigned files|Unsignierte Dateien ablehnen', { default: true, half: true }),
  sec('requireEncrypted', 'switch', 'Gelen şifresiz dosyayı reddet|Refuse unencrypted files|Unverschlüsselte Dateien ablehnen', { default: false, half: true }),
]);

const os = inSection('session'); const of = inSection('files'); const osec = inSection('security');
const suite = options('01=01: 3DES, RSA, SHA-1\n02=02: AES-256, RSA, SHA-1\n03=03: 3DES, RSA, SHA-256\n04=04: AES-256, RSA, SHA-256\n05=05: 3DES, RSA, SHA-512\n06=06: AES-256, RSA, SHA-512');
const secured = { showIf: { security: ['sign', 'encrypt', 'both'] } } as const;
const oftp2 = form('oftp2', 'OFTP2', [
  baseSection, section('ids', 'Odette kimlikleri|Odette identifiers|Odette-Kennungen', 'SSID oturumu, SFID dosyayı tanımlar. Çoğu ortakta ikisi aynıdır.|The SSID names the session, the SFID the file. Both are the same with most partners.|Die SSID benennt die Sitzung, die SFID die Datei. Bei den meisten Partnern sind beide gleich.'),
  section('server', 'Sunucu|Server|Server'), section('files', 'Dosyalar|Files|Dateien'), section('security', 'Dosya güvenliği|File security|Dateisicherheit'), section('session', 'Oturum ayrıntıları|Session details|Sitzungsdetails'),
], [
  ...base(),
  id('localSsid', 'text', 'Bizim SSID|Our SSID|Unsere SSID', { required: true, max: 25, code: true, half: true, upper: true }),
  id('localPassword', 'secret', 'Bizim parolamız|Our password|Unser Passwort', { required: true, max: 8, half: true }),
  id('remoteSsid', 'text', 'Ortağın SSID değeri|SSID of the partner|SSID des Partners', { required: true, max: 25, code: true, half: true, upper: true }),
  id('remotePassword', 'secret', 'Ortağın parolası|Password of the partner|Passwort des Partners', { required: true, max: 8, half: true }),
  id('localSfid', 'text', 'Bizim SFID|Our SFID|Unsere SFID', { max: 25, code: true, half: true, upper: true, help: 'Boşsa SSID|Blank = SSID|Leer = SSID', advanced: true }),
  id('remoteSfid', 'text', 'Ortağın SFID değeri|SFID of the partner|SFID des Partners', { max: 25, code: true, half: true, upper: true, advanced: true }),
  net('host', 'text', 'Sunucu|Server|Server', { max: 200, code: true, half: true, help: 'Boşsa yalnız ortak bizi arar.|Only the partner calls us when blank.|Ohne Angabe ruft nur der Partner an.' }),
  net('port', 'number', 'Kapı|Port|Port', { default: 6619, integer: true, min: 1, max: 65535, half: true }),
  net('tls', 'switch', 'TLS', { default: true, half: true }),
  net('pollMinutes', 'number', 'Dosya var mı diye ara|Call to fetch files every|Zum Abholen anrufen alle', { default: 0, integer: true, min: 0, max: 1440, unit: 'dk|min|Min.', half: true, help: '0 = yalnız gönderirken bağlan|0 = connect only to send|0 = nur zum Senden verbinden' }),
  net('serverCertificateIds', 'refs', 'Güvenilen TLS sertifikaları|Trusted TLS certificates|Vertraute TLS-Zertifikate', { ref: 'trusted-certificate', showIf: { tls: [true] }, help: 'Ortağın sertifikası genel bir kurumdan değilse seçin. Sunucunun kendi sertifikası ya da onu veren kurumun (CA) sertifikası olabilir.|Choose it when the certificate is not from a public authority. Either the certificate of the server itself or that of the authority (CA) that issued it.|Wählen, wenn das Zertifikat nicht von einer öffentlichen Stelle stammt. Entweder das Zertifikat des Servers selbst oder das der Stelle (CA), die es ausgestellt hat.' }),
  net('clientCertificateId', 'ref', 'TLS istemci sertifikası|TLS client certificate|TLS-Clientzertifikat', { ref: 'own-certificate', half: true, showIf: { tls: [true] }, advanced: true }),
  net('minTls', 'select', 'En düşük TLS|Lowest TLS version|Niedrigste TLS-Version', { default: '1.2', half: true, options: options('1.2=TLS 1.2\n1.3=TLS 1.3'), showIf: { tls: [true] }, advanced: true }),
  of('vfn', 'text', 'Sanal dosya adı|Virtual file name|Virtueller Dateiname', { default: '{type}{number}', max: 60, code: true, half: true, help: 'En çok 26 karakter olur. Yer tutucular: {type} {ref} {number} {date} {time}|Becomes 26 characters at most. Placeholders: {type} {ref} {number} {date} {time}|Wird höchstens 26 Zeichen lang. Platzhalter: {type} {ref} {number} {date} {time}' }),
  of('fileFormat', 'select', 'Dosya biçimi|File format|Dateiformat', { default: 'U', half: true, options: options('U=U, akış|U, unstructured|U, unstrukturiert\nT=T, metin|T, text|T, Text\nF=F, sabit kayıt|F, fixed records|F, feste Satzlänge\nV=V, değişken kayıt|V, variable records|V, variable Satzlänge') }),
  of('recordLength', 'number', 'Kayıt uzunluğu|Record length|Satzlänge', { default: 128, integer: true, min: 1, max: 99999, half: true, showIf: { fileFormat: ['F', 'V'] } }),
  osec('security', 'select', 'Dosya|File|Datei', { default: 'none', half: true, options: options('none=Düz|Plain|Ungesichert\nsign=İmzalı|Signed|Signiert\nencrypt=Şifreli|Encrypted|Verschlüsselt\nboth=İmzalı ve şifreli|Signed and encrypted|Signiert und verschlüsselt') }),
  osec('compress', 'switch', 'Sıkıştır|Compress|Komprimieren', { default: false, half: true }),
  osec('cipherSuite', 'select', 'Şifre takımı|Cipher suite|Cipher Suite', { default: '04', half: true, options: suite, ...secured }),
  osec('signedReceipt', 'switch', 'İmzalı EERP iste|Ask for a signed EERP|Signierte EERP anfordern', { default: false, half: true }),
  osec('ownCertificateId', 'ref', 'Bizim sertifikamız|Our certificate|Unser Zertifikat', { ref: 'own-certificate', half: true }),
  osec('partnerCertificateIds', 'refs', 'Ortağın sertifikaları|Certificates of the partner|Zertifikate des Partners', { ref: 'partner-certificate', half: true }),
  osec('requireSecured', 'switch', 'Gelen güvensiz dosyayı reddet|Refuse files without this protection|Dateien ohne diesen Schutz ablehnen', { default: false, half: true, ...secured }),
  os('authentication', 'switch', 'Oturum doğrulama (SSIDAUTH)|Session authentication (SSIDAUTH)|Sitzungsauthentifizierung (SSIDAUTH)', { default: false, half: true, help: 'Sertifikalarla yapılır, iki tarafta da açık olmalı.|Uses the certificates, both sides must switch it on.|Nutzt die Zertifikate und muss auf beiden Seiten aktiv sein.' }),
  os('level', 'select', 'OFTP seviyesi|OFTP level|OFTP-Level', { default: '5', half: true, advanced: true, options: options('5=5 (OFTP 2.0)\n4=4 (OFTP 1.4)') }),
  os('bufferSize', 'number', 'Tampon|Exchange buffer|Austauschpuffer', { default: 4096, integer: true, min: 128, max: 99999, half: true, advanced: true }),
  os('credit', 'number', 'Kredi|Credit|Credit', { default: 99, integer: true, min: 1, max: 999, half: true, advanced: true }),
  os('bufferCompression', 'switch', 'Tampon sıkıştırma|Buffer compression|Pufferkomprimierung', { default: false, half: true, advanced: true }),
  os('restart', 'switch', 'Kaldığı yerden sürdür|Restart after a break|Wiederaufsetzen', { default: true, half: true, advanced: true }),
  os('userData', 'text', 'Kullanıcı verisi (SSIDUSER)|User data (SSIDUSER)|Benutzerdaten (SSIDUSER)', { max: 8, code: true, half: true, advanced: true }),
]);

export const connectionForms: Record<ConnectionKind, Form> = { folder, sftp, ftp, email, webhook, as2, oftp2 };

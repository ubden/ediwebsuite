/**
 * Starting values for well-known partners. Only facts from public pages, each with its source and the day it was read.
 * They are proposals: the parameter sheet of the partner always wins, and nothing here is certified by the company named.
 */
import { l } from '@webedi/core';
import type { FormValues, L10n } from '@webedi/core';

export interface Preset { id: string; name: string; hint: L10n; checked: string; sources: { title: string; url: string }[]; facts: L10n[]; partner: FormValues; connections: { kind: string; values: FormValues }[] }

const checked = '2026-12-26';
const vda: FormValues = { asnFormat: '4913', invoiceFormat: 'none', boxTemplate: 'otl3-klt', palletTemplate: 'vda4902-a5' };
const global: FormValues = { asnFormat: 'desadv-20B', desadvSubset: 'GAVF30', invoiceFormat: 'invoic-07A', invoicSubset: 'GAVA31', boxTemplate: 'gtl-slc1', palletTemplate: 'gtl-a5', needsLicencePlate: true };

export const presets: Preset[] = [
  {
    id: 'global', name: 'VDA 4984 / 4987 / 4994', hint: l('Güncel VDA önerileri: EDIFACT ve GTL etiketi|Current VDA recommendations: EDIFACT and GTL label|Aktuelle VDA-Empfehlungen: EDIFACT und GTL-Etikett'), checked,
    sources: [{ title: 'VDA', url: 'https://www.vda.de/' }], facts: [], partner: global, connections: [{ kind: 'oftp2', values: {} }, { kind: 'as2', values: {} }, { kind: 'sftp', values: {} }],
  },
  {
    id: 'classic', name: 'VDA 4905 / 4913 / 4902', hint: l('Eski VDA kayıtları: 128 karakterlik dosyalar ve 4902 etiketi|Classic VDA records: 128 character files and the 4902 label|Klassische VDA-Sätze: 128-stellige Dateien und 4902-Etikett'), checked,
    sources: [{ title: 'VDA', url: 'https://www.vda.de/' }], facts: [], partner: vda, connections: [{ kind: 'oftp2', values: { fileFormat: 'F', recordLength: 128 } }, { kind: 'sftp', values: {} }],
  },
  {
    id: 'x12', name: 'ANSI X12', hint: l('Kuzey Amerika: 830, 862, 856, 810 ve 997|North America: 830, 862, 856, 810 and 997|Nordamerika: 830, 862, 856, 810 und 997'), checked: '2026-12-28',
    sources: [{ title: 'X12', url: 'https://x12.org/' }],
    facts: [
      l('X12 geniş bir çerçevedir. Hangi segmentin nasıl dolacağını her müşteri kendi kılavuzunda yazar. İlk 856 dosyasını kılavuzla karşılaştırın.|X12 is a wide frame. Every customer describes in its own guide how the segments are filled. Compare your first 856 with that guide.|X12 ist ein weiter Rahmen. Jeder Kunde beschreibt in seinem Leitfaden, wie die Segmente gefüllt werden. Vergleichen Sie Ihre erste 856 damit.'),
    ],
    partner: { asnFormat: 'x12-856', invoiceFormat: 'x12-810', sendContrl: true, boxTemplate: 'gtl-slc1', palletTemplate: 'gtl-a5' }, connections: [{ kind: 'as2', values: {} }, { kind: 'sftp', values: {} }],
  },
  {
    id: 'vw', name: 'Volkswagen / Audi', hint: l('OFTP2, DESADV D.20B, GTL|OFTP2, DESADV D.20B, GTL|OFTP2, DESADV D.20B, GTL'), checked,
    sources: [{ title: 'VW Group Supply, EDI', url: 'https://www.vwgroupsupply.com/one-kbp-pub/en/kbp_public/information/communication_1/elelctronic_data_interchange__edi__neu/basicpage_for_general_pages__html_32.html' }],
    facts: [
      l('İstasyon kimliğini (SID) ve iki parolayı VW verir. SID her zaman sanal dosya adının içindedir.|VW assigns the station ID (SID) and both passwords. The SID is always part of the virtual file name.|VW vergibt die Stations-ID (SID) und beide Passwörter. Die SID ist immer Teil des virtuellen Dateinamens.'),
      l('VW SFID değeri R11, KEY ya da RF3 ile biter. Formda yazanı girin.|The SFID of VW ends in R11, KEY or RF3. Enter the one from your form.|Die SFID von VW endet auf R11, KEY oder RF3. Tragen Sie die aus Ihrem Formular ein.'),
      l('LOOPTEST adlı küçük bir dosya R11 adresine gönderilirse geri gelir. Hattı denemek için uygundur.|A small file named LOOPTEST sent to R11 comes back. Good for testing the line.|Eine kleine Datei namens LOOPTEST an R11 kommt zurück. Gut zum Testen der Leitung.'),
      l('Tedarikçi numarası uzunluğu markaya göre değişir: VW ve Audi 10, Bentley 9, Škoda 6, SEAT 5.|The supplier number length depends on the brand: VW and Audi 10, Bentley 9, Škoda 6, SEAT 5.|Die Länge der Lieferantennummer hängt von der Marke ab: VW und Audi 10, Bentley 9, Škoda 6, SEAT 5.'),
      l('VDA dosyaları genelde EBCDIC gelir. Program bunu kendisi tanır.|VDA files usually arrive in EBCDIC. The program recognises this by itself.|VDA-Dateien kommen meist in EBCDIC. Das Programm erkennt das selbst.'),
    ],
    partner: { ...global, name: 'Volkswagen', country: 'DE', invoiceFormat: 'none', supplierNoLength: 10, unloadingLoc: '7' },
    connections: [{ kind: 'oftp2', values: { host: 'oftpv2.volkswagen.de', port: 6619, tls: true, minTls: '1.2', remoteSsid: 'O0013000001VW      KOI' } }],
  },
  {
    id: 'porsche', name: 'Porsche', hint: l('OFTP2, VW hattından ayrı|OFTP2, separate from VW|OFTP2, getrennt von VW'), checked,
    sources: [{ title: 'Porsche Newsroom, EDI', url: 'https://newsroom.porsche.com/dam/jcr:46f5e521-51a5-4a85-a518-be0571907d51/EDI' }],
    facts: [
      l('SFID, SSID değerinden farklıdır.|The SFID differs from the SSID.|Die SFID unterscheidet sich von der SSID.'),
      l('Dosyalar imzasız ve şifresiz gider, hat TLS ile korunur.|Files are neither signed nor encrypted, the line is protected by TLS.|Dateien werden weder signiert noch verschlüsselt, die Leitung ist durch TLS geschützt.'),
      l('"OFTP2 client authentication: yes" ifadesini oturum doğrulama (SSIDAUTH) diye okuduk. İlk testte doğrulayın.|We read "OFTP2 client authentication: yes" as session authentication (SSIDAUTH). Confirm it in the first test.|„OFTP2 client authentication: yes“ verstehen wir als Sitzungsauthentifizierung (SSIDAUTH). Bitte im ersten Test bestätigen.'),
      l('IP değişikliğini iki hafta önceden bildirin.|Announce IP changes two weeks ahead.|IP-Änderungen zwei Wochen vorher ankündigen.'),
    ],
    partner: { ...global, name: 'Porsche', country: 'DE', invoiceFormat: 'none' }, connections: [{ kind: 'oftp2', values: { tls: true, security: 'none', signedReceipt: false, fileFormat: 'U', authentication: true } }],
  },
  {
    id: 'bosch', name: 'Bosch (SupplyOn)', hint: l('OFTP2 ya da AS2, SupplyOn üzerinden|OFTP2 or AS2, through SupplyOn|OFTP2 oder AS2, über SupplyOn'), checked,
    sources: [{ title: 'SupplyOn, EDI minimum requirements 2.1', url: 'https://supportcenter.application.prd.supplyon.com/system/files/content-public/document/edi_minimum_requirements_and_connection_process_for_the_edi_connection_to_supplyon_2.1_3.pdf' }, { title: 'Bosch GTL guideline', url: 'https://assets.bosch.com/media/global/bosch_group/purchasing_and_logistics/information_for_business_partners/downloads/logistics_docs/gtl-guideline.pdf' }],
    facts: [
      l('Aktarım AES-256 ile şifreli, SHA-1 imzalı, sıkıştırılmış ve imzalı alındılı olmalı. Şifre takımı 02 bizim çıkarımımız.|Transfers must be encrypted with AES-256, signed with SHA-1, compressed and receipted with a signature. Suite 02 is our conclusion.|Übertragungen müssen mit AES-256 verschlüsselt, mit SHA-1 signiert, komprimiert und signiert quittiert sein. Suite 02 ist unsere Schlussfolgerung.'),
      l('AS2: HTTPS ve HTTP kullanıcı adı, parola. IP adresiniz izin listesine alınır.|AS2: HTTPS with HTTP user and password. Your IP address goes on an allow list.|AS2: HTTPS mit HTTP-Benutzer und Passwort. Ihre IP-Adresse kommt auf eine Freigabeliste.'),
      l('Üzerinde anlaşılan mesaj konusu (AS2 Subject ya da sanal dosya adı) eşlemeyi belirler.|The agreed message subject (AS2 subject or virtual file name) selects the mapping.|Der vereinbarte Betreff (AS2-Subject oder virtueller Dateiname) steuert die Zuordnung.'),
      l('Bosch GTL içindeki 2D kodun alan sırası farklıdır. Bizim şablonumuz Odette sırasını kullanır, onay alın.|The field order in the 2D code of the Bosch GTL differs. Our template uses the Odette order, ask for approval.|Die Feldreihenfolge im 2D-Code des Bosch-GTL weicht ab. Unsere Vorlage nutzt die Odette-Reihenfolge, bitte freigeben lassen.'),
    ],
    partner: { ...global, name: 'Bosch', country: 'DE', asnFormat: 'desadv-07A', desadvSubset: undefined, invoiceFormat: 'none' },
    connections: [{ kind: 'oftp2', values: { tls: true, security: 'both', cipherSuite: '02', compress: true, signedReceipt: true } }, { kind: 'as2', values: { mdn: 'sync' } }],
  },
  {
    id: 'ford', name: 'Ford', hint: l('SFTP, AS2 ya da OFTP2|SFTP, AS2 or OFTP2|SFTP, AS2 oder OFTP2'), checked,
    sources: [{ title: 'Ford GTPCM, Data exchange introduction (2025-04)', url: 'https://www.gtpcm.ford.com/assets/documents/DataExchangeIntroduction.pdf' }, { title: 'Ford 830, X12 002001 (2026-12-28)', url: 'https://edi.jobisez.com/edi-igs/Ford/830out.pdf' }, { title: 'Ford 856, X12 002002 (2026-12-28)', url: 'https://edi.jobisez.com/edi-igs/Ford/856.pdf' }],
    facts: [
      l('Sırayla GSDB kodu, Covisint kimliği, sonra gtpcm.ford.com üzerinden bağlantı isteği gerekir.|You need a GSDB code, then a Covisint ID, then a connection request at gtpcm.ford.com.|Sie brauchen einen GSDB-Code, dann eine Covisint-ID, dann einen Verbindungsantrag auf gtpcm.ford.com.'),
      l('SFTP için parola ve anahtar birlikte önerilir. AS2 ve OFTP2 iki taraflı TLS 1.2 ister.|For SFTP, password and key together are preferred. AS2 and OFTP2 need mutual TLS 1.2.|Für SFTP werden Passwort und Schlüssel zusammen empfohlen. AS2 und OFTP2 verlangen gegenseitiges TLS 1.2.'),
      l('Dosya adları tekrar etmemeli. Sertifikalar 1-2 yılda bir yenilenir.|File names must be unique. Certificates are renewed every one or two years.|Dateinamen müssen eindeutig sein. Zertifikate werden alle ein bis zwei Jahre erneuert.'),
      l('Ford\'un eski, herkese açık X12 kılavuzları 830 ve 856 mesajlarını anlatır. Güncel hâlleri doğrulanmadı. X12 kullanıyorsanız sevk bildirimini X12 856 yapın ve ilk dosyayı kılavuzunuzla karşılaştırın.|Old public X12 guides of Ford describe the 830 and 856 messages. Their current state was not verified. If you use X12, set the despatch advice to X12 856 and compare the first file with your guide.|Alte öffentliche X12-Leitfäden von Ford beschreiben die Nachrichten 830 und 856. Der aktuelle Stand wurde nicht geprüft. Nutzen Sie X12, stellen Sie das Lieferavis auf X12 856 und vergleichen Sie die erste Datei mit Ihrem Leitfaden.'),
      l('Ford Otosan için herkese açık bilgi bulunamadı.|No public information was found for Ford Otosan.|Für Ford Otosan wurden keine öffentlichen Angaben gefunden.'),
    ],
    partner: { ...global, name: 'Ford', asnFormat: 'desadv-07A', desadvSubset: undefined, invoiceFormat: 'none' }, connections: [{ kind: 'sftp', values: { auth: 'both' } }, { kind: 'as2', values: {} }, { kind: 'oftp2', values: { tls: true, minTls: '1.2' } }],
  },
  {
    id: 'volvo', name: 'Volvo Group', hint: l('OFTP2 ya da AS2, OTL etiketi|OFTP2 or AS2, OTL label|OFTP2 oder AS2, OTL-Etikett'), checked,
    sources: [{ title: 'Volvo Group EDI, Communication', url: 'https://www.edi.volvogroup.com/en-en/edi-implementation/communication.html' }, { title: 'Volvo OTL 1.4', url: 'https://www.edi.volvogroup.com/content/dam/volvo-group/markets/edi/specifications-and-guidelines/transport-label-and-packaging/otl-1.4.pdf' }],
    facts: [
      l('SSID ve SFID aynıdır. OFTP2 yalnız TLS ile çalışır.|SSID and SFID are the same. OFTP2 works with TLS only.|SSID und SFID sind gleich. OFTP2 läuft nur mit TLS.'),
      l('Sertifikadaki ad (CN) sunucunuzun tam adı olmalı, DNS iki yönde de çözülmeli.|The name in the certificate (CN) must be the full name of your server, and DNS must work in both directions.|Der Name im Zertifikat (CN) muss der vollständige Name Ihres Servers sein, und DNS muss in beide Richtungen auflösen.'),
      l('AS2 alındısı (MDN) hemen, aynı bağlantıda gelir.|The AS2 receipt (MDN) comes at once in the same connection.|Die AS2-Quittung (MDN) kommt sofort in derselben Verbindung.'),
    ],
    partner: { name: 'Volvo Group', country: 'SE', asnFormat: 'desadv-07A', desadvSubset: 'GBSG11', invoiceFormat: 'none', boxTemplate: 'otl3-klt', palletTemplate: 'otl-a5' }, connections: [{ kind: 'oftp2', values: { tls: true } }, { kind: 'as2', values: { mdn: 'sync' } }],
  },
];

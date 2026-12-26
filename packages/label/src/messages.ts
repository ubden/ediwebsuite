// Every message in Turkish, English and German. {names} are filled from the parameters of the issue.
import type { IssueSeverity, LabelIssue, Lang, LocalText } from './types.ts';

type Entry = [IssueSeverity, LocalText];

const table = {
  'field.missing': ['error', {
    tr: 'Zorunlu alan boş: {name}', en: 'Required field is empty: {name}', de: 'Pflichtfeld ist leer: {name}' }],
  'text.cut': ['warning', {
    tr: 'Metin alana sığmadı ve kısaltıldı: {text}', en: 'Text does not fit and was cut: {text}', de: 'Text passt nicht und wurde gekürzt: {text}' }],
  'text.small': ['warning', {
    tr: 'Metin sığması için {size} pt boyutuna küçültüldü: {text}', en: 'Text was reduced to {size} pt to fit: {text}', de: 'Text wurde auf {size} pt verkleinert, damit er passt: {text}' }],
  'text.noGlyph': ['warning', {
    tr: 'Yazı tipinde bulunmayan karakterler: {chars}', en: 'Characters missing in the font: {chars}', de: 'Zeichen fehlen in der Schrift: {chars}' }],

  'barcode.reduced': ['info', {
    tr: 'Barkod modülü {nominal} mm yerine {x} mm. Bu değer standardın izin verdiği aralıkta.', en: 'Barcode module is {x} mm instead of {nominal} mm. This is still within the range of the standard.', de: 'Barcode-Modul ist {x} mm statt {nominal} mm. Das liegt noch im Bereich des Standards.' }],
  'barcode.belowStandard': ['warning', {
    tr: 'Barkod alana sığmıyor. Modül {x} mm olarak küçültüldü, önerilen en az {min} mm. Sığan en büyük değer {largest} mm.', en: 'Barcode does not fit its block. The module was reduced to {x} mm, recommended is at least {min} mm. The largest that fits is {largest} mm.', de: 'Barcode passt nicht in sein Feld. Modul auf {x} mm verkleinert, empfohlen sind mindestens {min} mm. Größter passender Wert: {largest} mm.' }],
  'barcode.doesNotFit': ['error', {
    tr: 'Barkod çizilmedi: sığması için modül {largest} mm olmalıydı, okunabilir sınır {floor} mm.', en: 'Barcode not drawn: it would need a module of {largest} mm to fit, the readable limit is {floor} mm.', de: 'Barcode nicht gedruckt: Er passt nur mit einem Modul von {largest} mm, lesbar ist er ab {floor} mm.' }],
  'barcode.badCharacter': ['error', {
    tr: 'Barkod çizilmedi, bu türde kullanılamayan karakterler: {chars}', en: 'Barcode not drawn, characters not allowed in this symbology: {chars}', de: 'Barcode nicht gedruckt, in dieser Codeart nicht erlaubte Zeichen: {chars}' }],
  'barcode.encode': ['error', {
    tr: 'Barkod çizilmedi, veri kodlanamadı: {reason}', en: 'Barcode not drawn, the data cannot be encoded: {reason}', de: 'Barcode nicht gedruckt, die Daten lassen sich nicht codieren: {reason}' }],

  'payload.controlCharacter': ['error', {
    tr: '{di} alanı ayırıcı karakter içeriyor, 2D koda alınmadı.', en: 'Field {di} contains a separator character and was left out of the 2D code.', de: 'Feld {di} enthält ein Trennzeichen und wurde nicht in den 2D-Code übernommen.' }],
  'payload.nonAscii': ['warning', {
    tr: '{di} alanı ASCII dışı karakter içeriyor. Bazı okuyucular bunları yanlış okur.', en: 'Field {di} contains characters outside ASCII. Some scanners read them wrong.', de: 'Feld {di} enthält Zeichen außerhalb von ASCII. Manche Scanner lesen sie falsch.' }],
  'payload.unitUnknown': ['warning', {
    tr: '{unit} birimi için X12 karşılığı bilinmiyor, 3Q alanı yazılmadı.', en: 'No X12 code is known for unit {unit}, field 3Q was left out.', de: 'Für die Einheit {unit} ist kein X12-Code bekannt, Feld 3Q fehlt.' }],
  'payload.badDate': ['error', {
    tr: '{di} için geçersiz tarih: {value}', en: 'Invalid date for {di}: {value}', de: 'Ungültiges Datum für {di}: {value}' }],
  'payload.badQuantity': ['error', {
    tr: '{di} için geçersiz sayı: {value}', en: 'Invalid number for {di}: {value}', de: 'Ungültige Zahl für {di}: {value}' }],

  'plate.companyMissing': ['error', {
    tr: 'Etiket plakasında firma kodu yok.', en: 'The licence plate has no company ID.', de: 'Dem Licence Plate fehlt die Firmenkennung.' }],
  'plate.serialMissing': ['error', {
    tr: 'Etiket plakasında seri numarası yok.', en: 'The licence plate has no serial number.', de: 'Dem Licence Plate fehlt die Seriennummer.' }],
  'plate.iacNotAllowed': ['error', {
    tr: 'GTL yalnızca UN, OD ve LA kurum kodlarını kabul eder, verilen: {iac}', en: 'GTL only allows the agency codes UN, OD and LA, given: {iac}', de: 'GTL erlaubt nur die Vergabestellen UN, OD und LA, angegeben: {iac}' }],
  'plate.dunsFormat': ['error', {
    tr: 'UN kodu ile firma kodu 9 haneli bir DUNS numarası olmalı, verilen: {companyId}', en: 'With agency code UN the company ID must be a DUNS number of 9 digits, given: {companyId}', de: 'Bei Vergabestelle UN muss die Firmenkennung eine 9-stellige DUNS-Nummer sein, angegeben: {companyId}' }],
  'plate.badCharacter': ['error', {
    tr: 'Etiket plakasında yalnızca A-Z ve 0-9 kullanılabilir, geçersiz: {chars}', en: 'A licence plate may only contain A-Z and 0-9, not allowed: {chars}', de: 'Ein Licence Plate darf nur A-Z und 0-9 enthalten, nicht erlaubt: {chars}' }],
  'plate.tooLong': ['error', {
    tr: 'Etiket plakası {length} karakter, veri tanımlayıcı dahil en fazla {max} olabilir.', en: 'The licence plate has {length} characters, the limit is {max} including the data identifier.', de: 'Das Licence Plate hat {length} Zeichen, erlaubt sind {max} einschließlich Datenidentifikator.' }],
  'plate.odLength': ['info', {
    tr: 'Odette firma kodu LL08 sürümünde 6, VDA 4994 v1.0 sürümünde 4 karakterdir, verilen {length}.', en: 'An Odette company ID has 6 characters in LL08 and 4 in VDA 4994 v1.0, given are {length}.', de: 'Eine Odette-Firmenkennung hat 6 Zeichen nach LL08 und 4 nach VDA 4994 v1.0, angegeben sind {length}.' }],
  'plate.serialShort': ['info', {
    tr: 'Seri numarası için başı sıfırla doldurulmuş 9 hane önerilir.', en: 'A serial number of 9 digits with leading zeros is recommended.', de: 'Empfohlen ist eine 9-stellige Seriennummer mit führenden Nullen.' }],

  'sscc.length': ['error', {
    tr: 'SSCC 18 rakamdan oluşmalı, okunan: {value}', en: 'An SSCC has 18 digits, read: {value}', de: 'Eine SSCC hat 18 Ziffern, gelesen: {value}' }],
  'sscc.checkDigit': ['error', {
    tr: 'SSCC kontrol basamağı {found}, olması gereken {expected}.', en: 'The SSCC check digit is {found}, expected {expected}.', de: 'Die SSCC-Prüfziffer ist {found}, erwartet {expected}.' }],

  'scan.empty': ['error', {
    tr: 'Okunan veri boş.', en: 'The scan is empty.', de: 'Der Scan ist leer.' }],
  'scan.unknown': ['warning', {
    tr: 'Veri tanımlayıcı bulunamadı, değer olduğu gibi alındı.', en: 'No data identifier found, the value is taken as it is.', de: 'Kein Datenidentifikator gefunden, der Wert wird unverändert übernommen.' }],
  'scan.unknownIdentifier': ['info', {
    tr: 'Bilinmeyen veri tanımlayıcı: {di}', en: 'Unknown data identifier: {di}', de: 'Unbekannter Datenidentifikator: {di}' }],
  'scan.noIdentifier': ['warning', {
    tr: 'Veri tanımlayıcısı olmayan alan: {value}', en: 'Field without a data identifier: {value}', de: 'Feld ohne Datenidentifikator: {value}' }],
  'scan.separatorsMissing': ['error', {
    tr: 'Okuyucu ayırıcı karakterleri göndermiyor, alanlar ayrılamadı. Okuyucuda kontrol karakterlerini açın.', en: 'The scanner drops the separator characters, so the fields cannot be split. Enable control characters in the scanner.', de: 'Der Scanner überträgt keine Trennzeichen, die Felder lassen sich nicht trennen. Steuerzeichen im Scanner aktivieren.' }],
  'scan.substituteSeparators': ['info', {
    tr: 'Kontrol karakterleri yerine {chars} kullanılmış.', en: 'Printable characters were used instead of control characters: {chars}', de: 'Statt Steuerzeichen wurden druckbare Zeichen verwendet: {chars}' }],
  'scan.trailerMissing': ['info', {
    tr: 'Veri sonu işareti eksik, alanlar yine de okundu.', en: 'The end mark is missing, the fields were read anyway.', de: 'Das Endezeichen fehlt, die Felder wurden trotzdem gelesen.' }],
  'scan.format': ['warning', {
    tr: 'ISO 15434 biçimi {format} desteklenmiyor.', en: 'ISO 15434 format {format} is not supported.', de: 'ISO 15434 Format {format} wird nicht unterstützt.' }],
  'scan.badDate': ['warning', {
    tr: '{di} alanındaki tarih okunamadı: {value}', en: 'The date in {di} cannot be read: {value}', de: 'Das Datum in {di} ist nicht lesbar: {value}' }],
  'scan.badNumber': ['warning', {
    tr: '{di} alanındaki sayı okunamadı: {value}', en: 'The number in {di} cannot be read: {value}', de: 'Die Zahl in {di} ist nicht lesbar: {value}' }],
  'scan.deviation': ['info', {
    tr: '{di} alanı standart biçimden farklı, yine de okundu.', en: 'Field {di} differs from the standard format and was read anyway.', de: 'Feld {di} weicht vom Standardformat ab und wurde trotzdem gelesen.' }],
  'scan.legacyIdentifier': ['info', {
    tr: '{di} burada eski Odette anlamıyla yorumlandı, ANSI MH10.8.2 farklı tanımlar.', en: '{di} is read with its old Odette meaning, ANSI MH10.8.2 defines it differently.', de: '{di} wird mit der alten Odette-Bedeutung gelesen, ANSI MH10.8.2 definiert es anders.' }],

  'zpl.moduleSnapped': ['info', {
    tr: 'Modül genişliği yazıcı noktasına uyarlandı: {from} mm yerine {to} mm.', en: 'The module width was snapped to printer dots: {to} mm instead of {from} mm.', de: 'Modulbreite auf Druckpunkte gerundet: {to} mm statt {from} mm.' }],
  'zpl.moduleTooSmall': ['error', {
    tr: 'Barkod çizilmedi: {dpi} dpi yazıcıda modül {to} mm olur, okunabilir sınır {floor} mm.', en: 'Barcode not printed: at {dpi} dpi the module would be {to} mm, the readable limit is {floor} mm.', de: 'Barcode nicht gedruckt: Bei {dpi} dpi wäre das Modul {to} mm, lesbar ist er ab {floor} mm.' }],
  'zpl.printerFont': ['warning', {
    tr: 'Yazıcının kendi yazı tipinde bu karakterler eksik olabilir: {chars}. Yazı tipini yazıcıya yükleyin veya PDF yazdırın.', en: 'The built-in printer font may lack these characters: {chars}. Load the font onto the printer or print the PDF.', de: 'Der eingebauten Druckerschrift können diese Zeichen fehlen: {chars}. Schrift auf den Drucker laden oder PDF drucken.' }],
} satisfies Record<string, Entry>;

export type IssueCode = keyof typeof table;
export const issueCodes = Object.keys(table) as IssueCode[];

/** A parameter may itself be a text in three languages, for example the name of a field. */
type Param = string | number | LocalText;

const inLang = (p: Param, lang: Lang) => (typeof p === 'object' ? p[lang] : p);

export function issue(code: IssueCode, params: Record<string, Param> = {}, field?: string, severity?: IssueSeverity): LabelIssue {
  const [standard, text] = table[code] as Entry;
  const fill = (lang: Lang) => text[lang].replace(/\{(\w+)\}/g, (all, name: string) => (name in params ? String(inLang(params[name]!, lang)) : all));
  return {
    code, severity: severity ?? standard, ...(field === undefined ? {} : { field }),
    params: Object.fromEntries(Object.entries(params).map(([k, v]) => [k, inLang(v, 'en')])),
    message: { tr: fill('tr'), en: fill('en'), de: fill('de') },
  };
}

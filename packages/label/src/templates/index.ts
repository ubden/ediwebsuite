// Registry of all label templates.
import { defaultSheet, type SheetLayoutId } from '../sheets.ts';
import type { LabelData, LabelDoc, LocalText, TemplateId } from '../types.ts';
import type { BuildOptions } from './canvas.ts';
import { gtlBuilders } from './gtl.ts';
import { otlBuilders } from './otl.ts';

export interface LabelTemplate {
  id: TemplateId;
  name: LocalText;
  widthMm: number;
  heightMm: number;
  standard: string;
  /** Where the grid comes from. */
  source: string;
  /** What the user should know before relying on the template. Empty if everything is confirmed. */
  unverified: LocalText[];
  /** Which number the label needs: a licence plate, a plain serial, or either of them. */
  needs: 'plate' | 'serial' | 'either';
  /** Sheet that suits the size when printing on A4. */
  sheet: SheetLayoutId;
  build(data: LabelData, options?: BuildOptions): LabelDoc;
}

const t = (tr: string, en: string, de: string): LocalText => ({ tr, en, de });

const v2 = t(
  'Ölçüler Odette LL08 v2.3 belgesinden. VDA 4994 v2.0 metni ile karşılaştırılmadı.',
  'Dimensions come from Odette LL08 v2.3. They were not compared with the text of VDA 4994 v2.0.',
  'Die Maße stammen aus Odette LL08 v2.3. Ein Abgleich mit dem Text der VDA 4994 v2.0 fehlt.');
const dateForm = t(
  'Basılı tarihin yazım biçimi (E, S veya P harfi ve YYYY-AA-GG) kaynakta belirtilmiyor.',
  'The source does not define how the printed date is written (letter E, S or P and YYYY-MM-DD).',
  'Die Schreibweise des gedruckten Datums (Buchstabe E, S oder P und JJJJ-MM-TT) ist in der Quelle nicht festgelegt.');
const narrow = t(
  'LL08 barkod modülü için 0,51 mm ister. 18 haneli plaka bu alana sığmadığı için 0,423 mm kullanılır (LL07 aralığı, Schaeffler sınırı 0,4 mm).',
  'LL08 asks for a barcode module of 0.51 mm. A plate with 18 digits does not fit this block, so 0.423 mm is used (range of LL07, Schaeffler limit 0.4 mm).',
  'LL08 verlangt ein Barcode-Modul von 0,51 mm. Ein Licence Plate mit 18 Ziffern passt so nicht ins Feld, daher 0,423 mm (Bereich der LL07, Grenze bei Schaeffler 0,4 mm).');
const dateLetters = t(
  'Tarih harfleri: D sevk, P üretim, U son kullanma olarak yorumlandı.',
  'Date letters are read as D despatch, P production, U use by.',
  'Datumsbuchstaben sind als D Versand, P Produktion, U Verwendung bis gedeutet.');

const all: Omit<LabelTemplate, 'sheet' | 'build'>[] = [
  { id: 'gtl-a5', name: t('GTL A5 (VDA 4994)', 'GTL A5 (VDA 4994)', 'GTL A5 (VDA 4994)'), widthMm: 210, heightMm: 148,
    standard: 'VDA 4994 / Odette LL08', source: 'Odette LL08 v2.3', unverified: [v2, dateForm], needs: 'plate' },
  { id: 'gtl-a6', name: t('GTL A6 (VDA 4994)', 'GTL A6 (VDA 4994)', 'GTL A6 (VDA 4994)'), widthMm: 148, heightMm: 105,
    standard: 'VDA 4994 / Odette LL08', source: 'Odette LL08 v2.3', needs: 'plate',
    unverified: [v2, dateForm, narrow, t(
      'E1 ve E2 arasındaki çizginin yeri (96 mm) çizimden yaklaşık okundu, kenar boşluğu 3 mm bizim seçimimiz.',
      'The line between E1 and E2 (96 mm) was read approximately from the drawing, the margin of 3 mm is our choice.',
      'Die Linie zwischen E1 und E2 (96 mm) ist aus der Zeichnung nur ungefähr abgelesen, der Rand von 3 mm ist unsere Wahl.')] },
  { id: 'gtl-slc1', name: t('GTL KLT 210x74 (SLC1)', 'GTL small box 210x74 (SLC1)', 'GTL KLT 210x74 (SLC1)'), widthMm: 210, heightMm: 74,
    standard: 'VDA 4994 / Odette LL08', source: 'Odette LL08 v2.3', needs: 'plate',
    unverified: [v2, dateForm, narrow, t(
      'Satır çizgilerinin yüksekliği çizimden türetildi.',
      'The heights of the row lines were derived from the drawing.',
      'Die Höhen der Zeilenlinien sind aus der Zeichnung abgeleitet.')] },
  { id: 'gtl-slc2', name: t('GTL tepsi 210x42 (SLC2)', 'GTL tray 210x42 (SLC2)', 'GTL Tray 210x42 (SLC2)'), widthMm: 210, heightMm: 42,
    standard: 'VDA 4994 / Odette LL08', source: 'Odette LL08 v2.3', needs: 'plate',
    unverified: [v2, dateForm, narrow, t(
      '2D kod ile D2 alanının sağ bölümdeki sırası varsayımdır. Varış tarihi, ağırlıklar ve etiket tipi basılmaz, yer yoktur. Barkod 11 mm yüksektir, LL08 en az 15 mm ister.',
      'The order of 2D code and block D2 in the right part is an assumption. Arrival, weights and label type are not printed, there is no room. The bars are 11 mm high, LL08 asks for at least 15 mm.',
      'Die Reihenfolge von 2D-Code und Feld D2 im rechten Teil ist eine Annahme. Ankunft, Gewichte und Label-Typ fehlen im Druck, dafür ist kein Platz. Die Striche sind 11 mm hoch, LL08 verlangt mindestens 15 mm.')] },
  { id: 'vda4902-a5', name: t('VDA 4902 A5', 'VDA 4902 A5', 'VDA 4902 A5 Warenanhänger'), widthMm: 210, heightMm: 148,
    standard: 'VDA 4902 v4', source: 'Odette OTL v1.4, STIHL VDA 4902', needs: 'serial',
    unverified: [t(
      'Izgara, aynı ölçüdeki Odette OTL v1.4 belgesinden alındı. VDA 4902 metninin kendisi görülmedi.',
      'The grid comes from Odette OTL v1.4, which has the same layout. The text of VDA 4902 itself was not available.',
      'Das Raster stammt aus Odette OTL v1.4 mit gleichem Aufbau. Der Text der VDA 4902 selbst lag nicht vor.'), dateLetters, t(
      'Standart, sürüm satırının yerini burada tanımlamıyor. 16 numaralı alanın üst köşesine basılır.',
      'The position of the version line is our choice, it is printed in the upper corner of field 16.',
      'Die Lage der Versionszeile ist unsere Wahl, sie steht oben im Feld 16.')] },
  { id: 'otl-a5', name: t('Odette OTL A5', 'Odette OTL A5', 'Odette OTL A5'), widthMm: 210, heightMm: 148,
    standard: 'Odette OTL v1.4', source: 'Odette LL03, Volvo OTL 1.4', needs: 'serial', unverified: [dateLetters] },
  { id: 'otl3-klt', name: t('OTL3 / ETI9 KLT 210x74', 'OTL3 / ETI9 small box 210x74', 'OTL3 / ETI9 KLT 210x74'), widthMm: 210, heightMm: 74,
    standard: 'Odette OTL3 / Galia ETI9', source: 'Volvo OTL 3.1', needs: 'either',
    unverified: [t(
      'VDA 4902 için resmi KLT ızgarası bulunamadı. Aynı ölçüdeki OTL3 bunun yerine sunulur, müşterinizin kabul ettiğini doğrulayın.',
      'No official KLT grid of VDA 4902 was found. OTL3 has the same size and is offered instead, check that your customer accepts it.',
      'Ein offizielles KLT-Raster der VDA 4902 war nicht zu finden. OTL3 hat die gleiche Größe und wird stattdessen angeboten, bitte mit dem Kunden klären.'), t(
      '58,5 mm yüksekliğindeki satır çizgisi kaynakta okunaklı değildi, cetvelden türetildi.',
      'The row line at 58.5 mm was not legible in the source and was derived from its ruler.',
      'Die Zeilenlinie bei 58,5 mm war in der Quelle nicht lesbar und ist aus dem Lineal abgeleitet.'), dateLetters] },
];

const builders = { ...gtlBuilders, ...otlBuilders };

export const labelTemplates = Object.fromEntries(all.map((m): [TemplateId, LabelTemplate] => [m.id, {
  ...m, sheet: defaultSheet[m.id], build: (data, options = {}) => builders[m.id](data, options),
}])) as Record<TemplateId, LabelTemplate>;

export const templateIds = all.map((m) => m.id);

/** Lays out one label. Problems are in `issues`, the document is always usable for a preview. */
export function buildLabel(id: TemplateId, data: LabelData, options: BuildOptions = {}): LabelDoc {
  return labelTemplates[id].build(data, options);
}

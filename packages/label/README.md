# @webedi/label

Transport labels for automotive suppliers: GTL (VDA 4994 / Odette LL08), VDA 4902, Odette OTL and OTL3.
One layout in millimetres, three outputs (SVG, PDF, ZPL), and a parser for scanned labels.

```ts
import { buildLabel, renderSvg, renderZpl, parseScan, type LabelData } from '@webedi/label';
import { renderPdf } from '@webedi/label/node'; // Node only

const data: LabelData = {
  shipFrom: { name: 'Örnek Döküm Sanayi A.Ş.', lines: ['16140 Nilüfer / Bursa'], country: 'TR' },
  shipTo: { name: 'Muster Fahrzeugbau GmbH', lines: ['70327 Stuttgart'], country: 'DE' },
  customerPartNo: 'A 205 123 45 67', quantity: 250, unit: 'PCE', deliveryNoteNo: '80012345',
  plate: { kind: 'single', iac: 'UN', companyId: '987654321', serial: '000000001' },
};

const label = buildLabel('gtl-a5', data, { lang: 'tr' });
label.issues;                                             // problems, each with a text in tr, en, de
const svg = renderSvg(label);                             // preview
const pdf = await renderPdf([label], { sheet: 'a4-2xa5' }); // Buffer
const zebra = renderZpl(buildLabel('gtl-a5', data, { lang: 'tr', dpi: 300 }), { dpi: 300 });
zebra.zpl;

parseScan('1JUN987654321000000001').fields[0]?.plate;     // { kind: 'single', iac: 'UN', companyId: '987654321', ... }
```

## How it works

| Step | File |
|---|---|
| `LabelData` in, `LabelDoc` out: texts, lines and barcodes with exact mm positions | `src/templates/` |
| Barcode pattern from bwip-js, module width and quiet zone decided here | `src/barcode.ts` |
| 2D payload of the GTL (ISO 15434, format 06) and licence plate | `src/gtl2d.ts` |
| Scanned text to fields | `src/scan.ts`, `src/identifiers.ts` |
| Drawing a `LabelDoc` | `src/svg.ts`, `src/zpl.ts`, `src/node.ts` |

`labelTemplates` lists every template with name, size, standard, source, suitable A4 sheet, the number it `needs`
(licence plate or plain serial) and its `unverified` notes. Show those notes to the user.

Rules that hold everywhere:

- **Never draw a barcode that cannot be read.** If it does not fit, the module shrinks and an issue names the largest
  width that fits. Below 0.25 mm a crossed box is drawn instead, with an `error`. Do not print a label with errors.
- **Pass `dpi` to `buildLabel` for thermal printers.** Modules are then whole printer dots. Leave it out for PDF.
- **Part numbers are never changed.** Blanks stay. Long ones get smaller, they are not cut.
- **Print PDFs at 100 %.** The file asks the viewer not to scale, but a printer driver can still do it.

## Fonts

`fonts/` holds Roboto Condensed (SIL Open Font License, see `fonts/OFL.txt`). `src/font-widths.ts` is generated from it
with `node packages/label/scripts/font-widths.ts`, so SVG and PDF have identical text widths. For the SVG preview, either
pass `fonts` or declare the family `Roboto Condensed` on the page.

A Zebra printer uses its built-in font 0, which may lack Turkish letters (issue `zpl.printerFont`). `zplFontDownload()`
delivers ZPL that stores our fonts on the printer, then pass `zplFonts` as `fonts`.

## Not verified

- **No test on real hardware.** Barcodes were read back from pictures, never from paper. Print grade is not measured.
  Before going live, print a sample and have the customer approve it.
- **Official texts.** The GTL grids come from Odette LL08 v2.3, not from VDA 4994 v2.0. The VDA 4902 grid comes from
  Odette OTL v1.4. No official small box grid of VDA 4902 was found, `otl3-klt` stands in for it.
- **0.51 mm modules** as in LL08 only fit on `gtl-a5` with a full 18 digit plate. The smaller labels use 0.423 mm.
- **SLC2** (210x42): order of the 2D code and block D2 is assumed, the bars are 11 mm high instead of 15 mm.
- **ZPL:** Turkish letters in font 0, the font download (`~DY`) and Macro 06 in the native `^BX` command depend on the
  printer. The Data Matrix is therefore sent as a picture unless `matrix: 'native'` is set.
- Data identifiers without a confirmed meaning (L, 20T, 12S, 1Z, Z) are shown as unknown when scanned.

Not included: SSCC labels (GS1), second Data Matrix in block E2, dangerous goods and safety symbols.

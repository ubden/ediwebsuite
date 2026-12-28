// Browser safe part of @webedi/label. PDF rendering needs Node and lives in ./node.ts.
export type * from './types.ts';
export { issueCodes, type IssueCode } from './messages.ts';
export { buildLabel, labelTemplates, templateIds, type LabelTemplate } from './templates/index.ts';
export type { BuildOptions } from './templates/canvas.ts';
export {
  barcodeProfiles, barcodeRects, dotMm, encodeBarcode, fitBarcode, placeBarcode, qrCode,
  type BarcodeFit, type BarcodeProfile, type BarcodeProfileId, type BarcodeSymbol, type PlaceOptions,
} from './barcode.ts';
export { buildGtlPayload, buildPlate, plateIdentifier, plateMaxLength, toX12Unit, type GtlPayload, type LicencePlate, type PayloadField } from './gtl2d.ts';
export { checkSscc, parseScan, ssccCheckDigit, type ScanField, type ScanKind, type ScannedPlate, type ScanResult } from './scan.ts';
export { identifiers, type Identifier, type ValueKind } from './identifiers.ts';
export { capHeightMm, layoutText, measureText, ptForCapHeight, type TextLayout } from './text.ts';
export { labelFontFamily, renderSvg, type SvgOptions } from './svg.ts';
export { renderZpl, type PrinterDpi, type ZplOptions, type ZplResult } from './zpl.ts';
export { defaultSheet, placeOnSheets, sheetLayouts, type PlacedLabel, type SheetLayout, type SheetLayoutId } from './sheets.ts';

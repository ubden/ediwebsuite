/**
 * Record layouts of the fixed length VDA messages (128 characters per record).
 * Sources and confidence per table: docs/research/vda-messages.md
 *
 * Notation: 'key:start+len type[.dec][!][~format][#codes]'
 *   type A = text, N = digits. '!' = mandatory. Positions 1-5 (record id, version) are implied.
 */
import { l } from '../common.ts';
import type { VdaField, VdaFormat, VdaMessageDef, VdaMessageId, VdaRecordDef } from './types.ts';

function fields(spec: string): VdaField[] {
  return spec.trim().split(/\s+/).map((part) => {
    const m = /^(\w+):(\d+)\+(\d+)([AN])(?:\.(\d))?(!)?(?:~(\w+))?(?:#(\w+))?$/.exec(part);
    if (!m) throw new Error(`Bad field spec: ${part}`);
    const f: VdaField = { key: m[1]!, start: Number(m[2]), len: Number(m[3]), type: m[4] as 'A' | 'N', dec: Number(m[5] ?? 0), required: m[6] === '!' };
    if (m[7]) f.format = m[7] as VdaFormat;
    if (m[8]) f.codes = m[8];
    return f;
  });
}

const rec = (id: string, title: string, versions: string, parents: string, spec: string): VdaRecordDef => ({
  id, title: l(title), versions: versions.split(' '), parents: parents ? parents.split(' ') : [], fields: fields(spec),
});

const pairs = (n: number, start: number, step: number, dateLen: number, qtyLen: number): string =>
  Array.from({ length: n }, (_, i) => `d${i + 1}:${start + i * step}+${dateLen}N~sched q${i + 1}:${start + i * step + dateLen}+${qtyLen}N~schedQty`).join(' ');

const counterFields = (ids: string[], at = 6): { spec: string; counters: Record<string, string> } => ({
  spec: ids.map((id, i) => `c${id}:${at + i * 7}+7N!`).join(' '),
  counters: Object.fromEntries(ids.map((id) => [`c${id}`, id])),
});

const HEADER = 'customerNo:6+9A! supplierNo:15+9A! transmissionOld:24+5N! transmissionNew:29+5N! transmissionDate:34+6N!~date';
const HEADER_SUPPLIER_SENDS = 'customerNo:6+9A! supplierNo:15+9A! transmissionOld:24+5N! transmissionNew:29+5N! transmissionDate:34+6N!~date';
const TEXT = 'text1:6+40A! text2:46+40A text3:86+40A';
const PACKAGING = 'packagingCustomer:6+22A! packagingSupplier:28+22A capacity:50+7N!';

function message(
  id: VdaMessageId, title: string, writable: boolean, records: VdaRecordDef[],
  counters: Record<string, string>, requiredChildren: Record<string, string[]>,
  trailerVariants?: VdaMessageDef['trailerVariants'],
): VdaMessageDef {
  const def: VdaMessageDef = {
    id, title: l(title), writable, header: records[0]!.id, trailer: records[records.length - 1]!.id,
    records: Object.fromEntries(records.map((r) => [r.id, r])), counters, requiredChildren,
  };
  if (trailerVariants) def.trailerVariants = trailerVariants;
  return def;
}

// ---------------------------------------------------------------- 4905
const c4905 = counterFields(['511', '512', '513', '514', '517', '518', '519', '515']);
const m4905 = message('4905', 'Teslimat çağrısı|Delivery call-off|Lieferabruf', true, [
  rec('511', 'Dosya başlığı|File header|Vorsatz', '01 02', '', `${HEADER} cumResetDate:40+6N~date`),
  rec('512', 'Çağrı başlığı|Call-off header|Abrufdaten', '01', '511', `
    plant:6+3A! callOffNo:9+9N! callOffDate:18+6N!~date callOffNoOld:24+9N! callOffDateOld:33+6N!~date
    customerPart:39+22A! supplierPart:61+22A orderNo:83+12A unloadingPoint:95+5A! customerRef:100+4A!
    unit:104+2A!#unit interval:106+1A!#interval productionRelease:107+1N materialRelease:108+1N
    usage:109+1A!#usage accountKey:110+7A storageLocation:117+7A`),
  rec('513', 'Kabuller ve ilk talepler|Receipts and first demands|Abgrenzung und erste Abrufdaten', '01', '512', `
    lastReceiptDate:6+6N!~date lastDeliveryNote:12+8N! lastDeliveryNoteDate:20+6N!~date
    lastReceiptQty:26+12N.3! cumReceived:38+10N! ${pairs(5, 48, 15, 6, 9)}`),
  rec('514', 'Diğer talepler|Further demands|Weitere Abrufdaten', '01', '512', pairs(8, 6, 15, 6, 9)),
  rec('515', 'Üretim ve malzeme onayı|Production and material release|Freigabedaten', '01 02', '512', `
    prodReleaseFrom:6+6N~date prodReleaseTo:12+6N~date prodReleaseCum:18+10N
    matReleaseFrom:28+6N~date matReleaseTo:34+6N~date matReleaseCum:40+10N
    supplementaryPart:50+22A intermediateSupplier:72+9A horizonEnd:81+6N~date pointOfUse:87+14A cumAtReset:101+10N`),
  rec('517', 'Ambalaj|Packaging|Packmitteldaten', '01', '512', PACKAGING),
  rec('518', 'Metin|Text|Textdaten', '01', '512', TEXT),
  rec('519', 'Dosya sonu|File trailer|Nachsatz', '01 02 03', '', c4905.spec),
], c4905.counters, { 512: ['513'] });

// ---------------------------------------------------------------- 4913
const c4913 = counterFields(['711', '712', '713', '714', '715', '716', '718', '719', '717']);
const m4913 = message('4913', 'İrsaliye ve taşıma verisi|Delivery note and transport data|Lieferschein- und Transportdaten', true, [
  rec('711', 'Dosya başlığı|File header|Vorsatz', '01 02 03', '', `${HEADER_SUPPLIER_SENDS}
    subSupplierNo:40+9A carrierNo:49+9A warehouseKey:58+1A deliveryKey:59+1A#deliveryKey`),
  rec('712', 'Taşıma bilgisi|Transport data|Einmaldaten der Transportdaten', '01 02 03', '711', `
    shipmentNo:6+8N! supplierPlant:14+3A carrierName:17+14A! handoverDate:31+6N!~date handoverTime:37+4N!~time
    grossWeight:41+7N! netWeight:48+7N freightTerms:55+2N#freightTerms carrierEdiKey:57+1A packageCount:58+4N
    transportPartner:62+14A meansKey:76+2N!#means meansNo:78+25A! contentKey:103+1A content:104+8A
    arrivalDate:112+6N~date arrivalTime:118+4N~time loadingMetres:122+3N.1 truckType:125+1N#truckType`),
  rec('713', 'İrsaliye başlığı|Delivery note header|Einmaldaten des Lieferscheins', '01 02 03', '712', `
    deliveryNoteNo:6+8N! despatchDate:14+6N!~date unloadingPoint:20+5A! despatchType:25+2N!#despatchType
    customerRef:27+4A orderNo:31+12A processKey:43+2A#processKey plant:49+3A! consignmentNo:52+8N
    consigneeNo:60+9A storageLocation:70+7A supplierNo:77+9A pointOfUse:86+14A callOffNo:100+4A
    customerOrderRef:104+6A customerDocNo:110+14A`),
  rec('714', 'İrsaliye kalemi|Delivery note item|Positionsdaten', '01 02 03', '713', `
    customerPart:6+22A! supplierPart:28+22A! originCountry:50+3N!#country quantity:53+13N.3! unit:66+2A!#unit
    quantity2:68+13N.3 unit2:81+2A#unit vatRate:83+3N.1 itemNo:87+3N! callOffKey:90+1A#callOffKey batch:91+15A
    usage:106+1A#usage hazard:107+8A preference:115+1A!#preference dutiable:116+1A stockStatus:118+1A
    changeKey:119+2A originalDeliveryNote:121+8A`),
  rec('715', 'Ambalaj|Packaging|Packmitteldaten', '01 02 03', '714', `
    packagingCustomer:6+22A! packagingSupplier:28+22A packageCount:50+13N! itemNo:63+3N! fillQuantity:66+13N.3
    packageFrom:79+9A packageTo:88+9A length:97+4N width:101+4N height:105+4N stackFactor:109+1N
    warehouseCallOff:110+15A labelKey:125+1A#labelKey packagingKind:126+1A#packagingKind owner:127+1A#owner`),
  rec('716', 'Metin|Text|Textdaten', '01 02', '714', TEXT),
  rec('717', 'Tek paket bilgisi|Single package data|Einzelpackstückdaten', '01', '714', `
    packageNo:6+15A! quantity:21+13N.3! unit:34+2A!#unit quantity2:36+13N.3 unit2:49+2A#unit batch:51+15A`),
  rec('718', 'Üretim numaraları|Production numbers|Produktionsnummern', '01 02', '714',
    `deliveryNoteNo:6+8N! ${Array.from({ length: 11 }, (_, i) => `production${i + 1}:${14 + 10 * i}+10A${i ? '' : '!'}`).join(' ')}`),
  rec('719', 'Dosya sonu|File trailer|Nachsatz', '01 02', '', c4913.spec),
], c4913.counters, { 711: ['712'], 712: ['713'], 713: ['714'] });

// ---------------------------------------------------------------- 4915
const c4915 = counterFields(['551', '552', '553', '554', '555', '556', '557', '559']);
const c4915v1 = counterFields(['551', '552', '553', '554', '556', '557', '559']);
const m4915 = message('4915', 'Kısa vadeli çağrı|Short-term call-off|Feinabruf', true, [
  rec('551', 'Dosya başlığı|File header|Vorsatz', '01 02', '', `${HEADER} cumResetDate:40+6N~date`),
  rec('552', 'Çağrı başlığı|Call-off header|Einmaldaten des Feinabrufs', '01 02', '551', `
    plant:6+3A! callOffNo:9+9A! callOffDate:18+6N!~date customerPart:24+22A! supplierPart:46+22A unloadingPoint:68+5A!
    storageLocation:73+7A criticalStock:80+1A usage:81+1A!#usage horizonDate:82+6N~date dateKey:88+1A#dateKey
    orderNo:89+12A cumDifference:101+10N pointOfUse:111+14A`),
  rec('553', 'Kabuller|Receipts|Eingangsdaten', '01', '552', `cumReceived:6+10N
    ${[1, 2, 3].map((n) => { const s = 16 + (n - 1) * 33; return `receiptDate${n}:${s}+6N~date receiptNote${n}:${s + 6}+8N receiptNoteDate${n}:${s + 14}+6N~date receiptQty${n}:${s + 20}+12N.3 receiptStatus${n}:${s + 32}+1A#receiptStatus`; }).join(' ')}`),
  rec('554', 'Talepler|Demands|Abrufdaten', '01 02', '552',
    Array.from({ length: 6 }, (_, i) => { const s = 6 + 20 * i; return `d${i + 1}:${s}+6N~sched t${i + 1}:${s + 6}+4N~time q${i + 1}:${s + 10}+9N~schedQty s${i + 1}:${s + 19}+1A#demandStatus`; }).join(' ')),
  rec('555', 'Ek bilgi|Additional data|Ergänzende Daten', '01', '552', 'intermediateSupplier:6+9A supplementaryPart:15+22A cumAtReset:37+10N'),
  rec('556', 'Ambalaj|Packaging|Packmitteldaten', '01', '552', PACKAGING),
  rec('557', 'Metin|Text|Textdaten', '01', '552', TEXT),
  rec('559', 'Dosya sonu|File trailer|Nachsatz', '01 02', '', c4915.spec),
], c4915.counters, { 551: ['552'], 552: ['554'] }, { '01': { fields: fields(c4915v1.spec), counters: c4915v1.counters } });

// ---------------------------------------------------------------- 4916 (read only)
const c4916 = counterFields(['661', '662', '663', '664', '669']);
const m4916 = message('4916', 'Sıralı üretim çağrısı|Production synchronous call-off|Produktionssynchroner Abruf', false, [
  rec('661', 'Dosya başlığı|File header|Vorsatz', '01', '', HEADER),
  rec('662', 'Araç bilgisi|Vehicle data|Fahrzeugdaten', '01', '661', `
    changeCode:6+1A#jisChange productionNo:7+10A! sequenceNo:17+12A plant:29+3A unloadingPoint:32+5A pointOfUse:37+14A
    productionArea:51+7A areaDate:58+6N~date areaTime:64+4N~time dateKey:68+1A#jisDateKey callOffDate:69+6N~date
    callOffTime:75+4N~time bilateral:79+12A model:91+8A vin:99+19A vehicleCount:118+9N`),
  rec('663', 'Metin|Text|Textdaten', '01', '664 662', 'textKey:6+1A text1:7+35A text2:42+35A text3:77+35A'),
  rec('664', 'Parça|Part|Teiledaten', '01', '662', `
    customerPart:6+22A! unit:28+2A!#unit quantity:30+9N unloadingPoint:39+5A pointOfUse:44+14A dateKey:58+1A#jisDateKey
    callOffDate:59+6N~date callOffTime:65+4N~time changeLevel:69+14A`),
  rec('669', 'Dosya sonu|File trailer|Nachsatz', '01', '', c4916.spec),
], c4916.counters, { 661: ['662'] });

// ---------------------------------------------------------------- 4906 (read only, single source)
const c4906 = counterFields(['811', '812', '813', '814', '819']);
const m4906 = message('4906', 'Fatura|Invoice|Rechnung', false, [
  rec('811', 'Dosya başlığı|File header|Vorsatz', '01 02', '', `${HEADER_SUPPLIER_SENDS} customerVatId:40+20A supplierVatId:60+20A`),
  rec('812', 'Fatura başlığı|Invoice header|Rechnungskopf', '01 02', '811', `
    invoiceNo:6+8A! invoiceDate:14+6N!~date vatAmount:20+13N.2 grossAmount:33+13N.2 currencyNum:46+3N reference:49+10A
    vatRate:59+3N.1 plant:62+3A netAmount:65+13N.2`),
  rec('813', 'İrsaliye başvurusu|Delivery note reference|Lieferscheindaten', '01', '812', `
    deliveryNoteNo:6+8A! despatchDate:14+6N!~date unloadingPoint:20+5A despatchType:25+2N#despatchType customerRef:27+4A
    orderNo:31+12A freightCost:43+13N.2 packagingCost:56+13N.2`),
  rec('814', 'Fatura kalemi|Invoice item|Positionsdaten', '01 02 03', '813', `
    customerPart:6+22A! supplierPart:28+22A quantity:50+13N.3! priceUnit:63+2N!#priceUnit unitPrice:65+13N.2!
    lineAmount:78+13N.2! originCountry:94+3N#country vatPreference:97+1A preMaterial:98+4N.2 preference:102+1A#preference`),
  rec('819', 'Dosya sonu|File trailer|Nachsatz', '01 02 03', '', `${c4906.spec}
    totalGross:41+13N.2 totalNet1:54+13N.2 totalVat1:67+13N.2 vatRate1:80+3N.1 totalNet2:83+13N.2 totalVat2:96+13N.2 vatRate2:109+3N.1`),
], c4906.counters, { 811: ['812'], 812: ['813'], 813: ['814'] });

// ---------------------------------------------------------------- 4908 (read only)
const c4908 = counterFields(['821', '822', '823', '824', '825', '826', '827', '828', '829']);
const m4908 = message('4908', 'Müşterinin kestiği fatura (self-billing)|Self-billing credit advice|Gutschriftsanzeige', false, [
  rec('821', 'Dosya başlığı|File header|Vorsatz', '01 02 03', '', `${HEADER} supplierVatId:40+20A customerVatId:60+20A registerNo:80+25A`),
  rec('822', 'Belge başlığı|Document header|Gutschriftskopf', '01 02 03', '821', `
    creditNo:6+8A! creditDate:14+6N!~date dueDate:20+6N~date surcharges:26+13N.2 surchargesSign:39+1N#sign discount:40+13N.2
    vatAmount:53+13N.2 grossAmount:66+13N.2 grossSign:79+1N#sign currency:80+3A designation:83+14A
    typeKey:97+1N#creditType country:98+2A postingNo:100+8N`),
  rec('823', 'İrsaliye başvurusu|Delivery note reference|Lieferscheindaten', '01 02 03', '822', `
    deliveryNoteNo:6+8A! plant:14+3A despatchDate:17+6N~date surcharges:23+13N.2 surchargesSign:36+1N#sign discount:37+13N.2
    vatAmount:50+13N.2 grossAmount:63+13N.2 grossSign:76+1N#sign orderNo:77+12A unloadingPoint:89+5A postingRef:94+8A
    receiptDate:102+6N~date contact:108+15A`),
  rec('824', 'Kalem|Item|Positionsdaten', '01 02 03', '823', `
    postingKey:6+2N#postingKey customerPart:8+22A! quantity:30+13N.3! unit:43+3A#unit priceUnit:46+2N#priceUnit
    unitPrice:48+13N.2 lineAmount:61+13N.2 lineSign:74+1N#sign discountRate:75+3N.2 discount:78+13N.2 vatRate:91+4N.2
    vatAmount:95+13N.2 inspectionReport:108+14A`),
  rec('825', 'Ek ücret|Surcharge|Zuschlagsdaten', '01 02 03', '824', 'surchargeKey:6+2N#surcharge amount:8+13N.2 amountSign:21+1N#sign'),
  rec('826', 'Fiyat değişikliği|Price change|Preisänderung', '01 02 03', '824',
    'priceUnit:6+2N#priceUnit newPrice:8+13N.2 validFrom:21+6N~date difference:27+13N.2 differenceSign:40+1N#sign'),
  rec('827', 'Metin|Text|Textdaten', '01 02 03', '823 822', TEXT),
  rec('828', 'Döviz bilgisi|Currency data|Währungsdaten', '01 02 03', '822', `
    currency:6+3A rate:9+17N rateDate:26+6N~date grossAmount:32+13N.2 netAmount:45+13N.2 vatAmount:58+13N.2`),
  rec('829', 'Dosya sonu|File trailer|Nachsatz', '01 02 03', '', `${c4908.spec}
    totalVat:69+13N.2 totalAmount:82+13N.2 totalSign:95+1N#sign paymentKey:96+1N#payment`),
], c4908.counters, { 821: ['822'] });

export const vdaMessages: Record<VdaMessageId, VdaMessageDef> = {
  4905: m4905, 4906: m4906, 4908: m4908, 4913: m4913, 4915: m4915, 4916: m4916,
};

/** Record id -> message, for detection. */
export const recordToMessage: Record<string, VdaMessageId> = Object.fromEntries(
  Object.values(vdaMessages).flatMap((m) => Object.keys(m.records).map((r) => [r, m.id])),
);

/** 829 counters of 828 and 829 are swapped in one published guide, so both orders are accepted. */
export const swappableCounters: Partial<Record<VdaMessageId, [string, string]>> = { 4908: ['c828', 'c829'] };

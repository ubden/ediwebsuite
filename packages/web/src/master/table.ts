/** Reads tables that people save from Excel or an ERP system. */
import type { Field, Form } from '@webedi/core';

export interface Table { header: string[]; rows: string[][] }

/** CSV with comma, semicolon or tab, with quotes and line breaks inside of quotes. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^\uFEFF/, '').replace(/^sep=.\r?\n/i, '');
  const first = s.slice(0, s.search(/[\r\n]/) < 0 ? undefined : s.search(/[\r\n]/)).replace(/"[^"]*"/g, '');
  const separator = [';', '\t', ',', '|'].map((c) => ({ c, n: first.split(c).length })).sort((a, b) => b.n - a.n)[0]!.c;
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let quoted = false; let was = false;
  const endCell = (): void => { row.push(cell); cell = ''; was = false; };
  const endRow = (): void => { endCell(); if (row.some((c) => c.trim() !== '')) rows.push(row); row = []; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) { if (c !== '"') cell += c; else if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && cell === '' && !was) { quoted = true; was = true; }
    else if (c === separator) endCell();
    else if (c === '\n') endRow();
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length > 0) endRow();
  return rows;
}
/** Excel saves CSV in the code page of Windows, other programs in UTF-8. */
export function decodeTable(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1254').decode(bytes); }
}
const asText = (v: unknown): string => (v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'boolean' ? (v ? '1' : '0') : String(v));
export async function readTable(file: File): Promise<Table> {
  const bytes = new Uint8Array(await file.arrayBuffer()); let rows: string[][];
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const { readSheet } = await import('read-excel-file/browser');
    rows = ((await readSheet(file)) as unknown[][]).map((r) => r.map(asText)).filter((r) => r.some((c) => c.trim() !== ''));
  } else rows = parseCsv(decodeTable(bytes));
  return { header: (rows[0] ?? []).map((h) => h.trim()), rows: rows.slice(1) };
}

const plain = (s: string): string => s.toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').replace(/ß/g, 'ss').replace(/[^a-z0-9]/g, '');
/** Other words people use for a field. */
const words: Record<string, string> = {
  partnerId: 'müşteri kodu,müşteri no,customer no,customer number,kundennummer,partner', customerPart: 'müşteri parça no,parça no,part no,part number,teilenummer,sachnummer,kundenmaterial,customer part,customer material',
  supplierPart: 'bizim no,bizim numara,bizim parça no,our no,our number,unsere nummer,stok kodu,malzeme,malzeme no,material,materialnummer,item,our part no', description: 'açıklama,ad,adı,parça adı,name,description,benennung,kurztext', netWeightG: 'ağırlık,net ağırlık,weight,gewicht,net weight,nettogewicht',
  perBox: 'kutu içi,kutu adedi,ambalaj miktarı,qty per box,spq,standard pack,füllmenge,packmenge', boxId: 'ambalaj,ambalaj kodu,packaging,packmittel,kutu kodu,box code', palletId: 'palet kodu,pallet code,ladungsträger', boxesPerPallet: 'palet kutu,boxes per pallet,behälter pro palette',
  orderNo: 'sipariş no,sipariş,order no,order number,bestellnummer,sözleşme no', price: 'birim fiyat,unit price,stückpreis,einzelpreis', currency: 'para birimi,currency,währung,döviz', hsCode: 'gtip,hs code,zolltarifnummer,gtip no', originCountry: 'menşe,origin,ursprung',
  code: 'tesis kodu,fabrika,plant,werk,werksschlüssel', name: 'ad,adı,ünvan,unvan,firma,company,bezeichnung', customerCode: 'ambalaj kodu,müşteri kodu,code,packmittelnummer', tareKg: 'dara,tara,tare,boş ağırlık,leergewicht', unloadingPoints: 'boşaltma noktası,unloading point,abladestelle,dock',
  customerId: 'müşteri no,kundennummer,customer number', supplierNo: 'tedarikçi no,satıcı no,lieferantennummer,vendor no,supplier number', zip: 'posta kodu,plz,postcode', city: 'şehir,il,ort', street: 'adres,strasse,address',
};
/** Which column belongs to which field, as a proposal. */
export function guessColumns(form: Form, header: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {}; const used = new Set<string>();
  const names = (f: Field): string[] => [f.name, ...Object.values(f.label), ...(words[f.name]?.split(',') ?? [])].map(plain);
  for (const exact of [true, false]) for (const f of form.fields) {
    if (out[f.name]) continue;
    const hit = header.find((h) => h !== '' && !used.has(h) && (exact ? names(f).includes(plain(h)) : names(f).some((n) => n.length > 5 && plain(h).startsWith(n))));
    if (hit) { out[f.name] = hit; used.add(hit); }
  }
  return out;
}
export const mapRows = (t: Table, map: Record<string, string>): Record<string, string>[] => {
  const at = Object.entries(map).map(([field, column]): [string, number] => [field, t.header.indexOf(column)]).filter(([, i]) => i >= 0);
  return t.rows.map((r) => Object.fromEntries(at.map(([field, i]) => [field, r[i] ?? ''])));
};

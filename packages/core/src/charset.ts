/** Bytes <-> text for EDI files. */
import { ebcdicTables } from './ebcdic.ts';

export type EbcdicPage = keyof typeof ebcdicTables;
export const ebcdicPages = Object.keys(ebcdicTables) as EbcdicPage[];

/** Syntax identifier in UNB -> encoding label of TextDecoder. */
const unoCharsets: Record<string, string> = {
  UNOA: 'iso-8859-1', UNOB: 'iso-8859-1', UNOC: 'iso-8859-1', UNOD: 'iso-8859-2', UNOE: 'iso-8859-5', UNOF: 'iso-8859-7', UNOG: 'iso-8859-3',
  UNOH: 'iso-8859-4', UNOI: 'iso-8859-6', UNOJ: 'iso-8859-8', UNOK: 'iso-8859-9', UNOL: 'iso-8859-15', UNOW: 'utf-8', UNOY: 'utf-8',
};

export const charsets = ['utf-8', 'iso-8859-1', 'iso-8859-2', 'iso-8859-9', 'iso-8859-15', 'windows-1252', 'windows-1254', 'us-ascii', ...ebcdicPages] as const;

const isEbcdic = (name: string): name is EbcdicPage => name in ebcdicTables;

/** 256 characters of a single byte charset. */
const tables = new Map<string, string>();
function table(name: string): string {
  let t = tables.get(name);
  if (t !== undefined) return t;
  if (isEbcdic(name)) t = ebcdicTables[name];
  else if (name === 'iso-8859-1' || name === 'us-ascii') t = String.fromCharCode(...Array.from({ length: 256 }, (_, i) => i));
  else t = new TextDecoder(name).decode(Uint8Array.from({ length: 256 }, (_, i) => i));
  tables.set(name, t);
  return t;
}

const fromTable = (bytes: Uint8Array, name: string): string => {
  const t = table(name);
  const out: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) out.push(String.fromCharCode(...Array.from(bytes.subarray(i, i + 8192), (b) => t.charCodeAt(b))));
  return out.join('');
};

const startsWith = (bytes: Uint8Array, at: number, hex: number[]): boolean => hex.every((b, i) => bytes[at + i] === b);

/** EBCDIC files start with 511, UNA, UNB or ISA in EBCDIC digits and letters. */
function looksEbcdic(bytes: Uint8Array): boolean {
  let at = 0;
  while (at < 64 && at < bytes.length && [0x40, 0x00, 0x0d, 0x25, 0x15].includes(bytes[at]!)) at++;
  return startsWith(bytes, at, [0xe4, 0xd5, 0xc1]) || startsWith(bytes, at, [0xe4, 0xd5, 0xc2]) || startsWith(bytes, at, [0xc9, 0xe2, 0xc1])
    || (bytes[at] === 0xf5 && bytes[at + 2] === 0xf1 && [0xf1, 0xf5].includes(bytes[at + 1]!));
}

function isUtf8(bytes: Uint8Array): boolean {
  try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); return true; } catch { return false; }
}
const hasHighBytes = (bytes: Uint8Array): boolean => bytes.some((b) => b >= 0x80);

export interface DecodedText { text: string; charset: string; /** Charset named in the file, when another one was used. */ declared?: string }

/** Decodes with a fixed charset, or finds it out: EBCDIC, BOM, charset named in UNB, UTF-8, and Latin 1 at last. */
export function decodeBytes(bytes: Uint8Array, forced?: string): DecodedText {
  if (forced) return { text: forced === 'utf-8' ? new TextDecoder('utf-8').decode(bytes) : fromTable(bytes, forced), charset: forced };
  if (looksEbcdic(bytes)) return { text: fromTable(bytes, 'cp273'), charset: 'cp273' };
  if (startsWith(bytes, 0, [0xef, 0xbb, 0xbf])) return { text: new TextDecoder('utf-8').decode(bytes), charset: 'utf-8' };
  if (startsWith(bytes, 0, [0xff, 0xfe])) return { text: new TextDecoder('utf-16le').decode(bytes), charset: 'utf-16le' };
  if (startsWith(bytes, 0, [0xfe, 0xff])) return { text: new TextDecoder('utf-16be').decode(bytes), charset: 'utf-16be' };
  const head = fromTable(bytes.subarray(0, 400), 'iso-8859-1');
  const uno = /UNB[^A-Za-z0-9](UNO[A-Z])/.exec(head)?.[1];
  const declared = uno ? unoCharsets[uno] : undefined;
  if (!hasHighBytes(bytes)) return { text: fromTable(bytes, 'iso-8859-1'), charset: declared ?? 'us-ascii' };
  // Many senders name UNOC but write UTF-8. Text in Latin 1 is hardly ever valid UTF-8 by accident.
  if (isUtf8(bytes)) {
    return { text: new TextDecoder('utf-8').decode(bytes), charset: 'utf-8', ...(declared && declared !== 'utf-8' ? { declared } : {}) };
  }
  const name = declared && declared !== 'utf-8' ? declared : 'windows-1252';
  return { text: fromTable(bytes, name), charset: name };
}

const replacements: Record<string, string> = {
  ı: 'i', İ: 'I', ş: 's', Ş: 'S', ğ: 'g', Ğ: 'G', ß: 'ss', ø: 'o', Ø: 'O', ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE',
  '€': 'EUR', '’': "'", '‘': "'", '“': '"', '”': '"', '„': '"', '–': '-', '—': '-', '…': '...', '\u00a0': ' ', '™': 'TM',
};

export interface EncodeResult { bytes: Uint8Array; /** Characters the charset does not have. */ replaced: string[] }

/**
 * Encodes for sending. A character the charset lacks is written without its accent ('ş' -> 's') and reported in replaced.
 * With fixedWidth the text keeps its length, needed for VDA records.
 */
export function encodeText(text: string, charset: string, options: { fixedWidth?: boolean } = {}): EncodeResult {
  if (charset === 'utf-8') return { bytes: new TextEncoder().encode(text), replaced: [] };
  const t = table(charset);
  const limit = charset === 'us-ascii' ? 128 : 256;
  const map = new Map<string, number>();
  for (let i = limit - 1; i >= 0; i--) map.set(t[i]!, i);
  const out: number[] = [];
  const replaced = new Set<string>();
  for (const c of text) {
    const b = map.get(c);
    if (b !== undefined) { out.push(b); continue; }
    replaced.add(c);
    let r = replacements[c] ?? c.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (options.fixedWidth) r = r.slice(0, 1);
    for (const x of r === '' ? '?' : r) out.push(map.get(x) ?? map.get('?')!);
  }
  return { bytes: Uint8Array.from(out), replaced: [...replaced] };
}
export const charsetOfUno = (uno: string): string => unoCharsets[uno] ?? 'iso-8859-1';

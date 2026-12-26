/** The part of MIME that AS2 needs, on bytes: a payload must come out exactly as it went in. */
import { As2Error } from './types.ts';

/** Lower case names. The first occurrence of a header counts. */
export type HeaderMap = Map<string, string>;

export interface Entity {
  headers: HeaderMap;
  body: Buffer;
  /** Headers and body as received. */
  raw: Buffer;
}

const CR = 13;
const LF = 10;
const MAX_HEADER_BYTES = 65_536;
const MAX_PARTS = 100;

const malformed = (detail: string): As2Error => new As2Error('message-malformed', detail);

// ---- header values ------------------------------------------------------------------------------------------------

/** No control characters in a header, whatever the source of the value: a line break would start another header. */
export function cleanHeader(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, ' ').trim();
}

/** Encoded words (RFC 2047) for text that is not ASCII. */
export function encodeText(value: string): string {
  const clean = cleanHeader(value);
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  const words: string[] = [];
  let chunk = '';
  for (const char of clean) {
    if (Buffer.byteLength(chunk + char) > 45) { words.push(chunk); chunk = ''; }
    chunk += char;
  }
  words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w).toString('base64')}?=`).join(' ');
}

export function decodeText(value: string): string {
  return value.replace(/(=\?[^?\s]+\?[bq]\?[^?]*\?=)\s+(?==\?[^?\s]+\?[bq]\?)/gi, '$1').replace(/=\?([^?\s]+)\?([bq])\?([^?]*)\?=/gi, (all, charset: string, kind: string, data: string) => {
    const bytes = kind.toLowerCase() === 'b'
      ? Buffer.from(data, 'base64')
      : Buffer.from(data.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))), 'latin1');
    return decodeCharset(bytes, charset) ?? all;
  });
}

function decodeCharset(bytes: Uint8Array, charset: string): string | undefined {
  try { return new TextDecoder(charset).decode(bytes); } catch { return undefined; }
}

/** `attachment; filename="..."`, with the RFC 6266 form added for names that are not ASCII. */
export function contentDisposition(filename: string): string {
  const clean = cleanHeader(filename);
  const ascii = clean.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  if (ascii === clean) return `attachment; filename="${ascii}"`;
  const encoded = encodeURIComponent(clean).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export interface ParsedValue { value: string; params: Map<string, string> }

/** `type/subtype; name=value; name="quoted value"`, including the extended forms of RFC 2231. */
export function parseValue(header: string | undefined): ParsedValue {
  const text = header ?? '';
  const end = text.indexOf(';');
  const value = (end < 0 ? text : text.slice(0, end)).trim();
  const params = new Map<string, string>();
  const extended = new Map<string, { index: number; encoded: boolean; text: string }[]>();
  if (end >= 0) {
    for (const m of text.slice(end).matchAll(/;\s*([^\s=;"]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]*))/g)) {
      const name = m[1]!.toLowerCase();
      const content = m[2] !== undefined ? m[2].replace(/\\(["\\])/g, '$1') : m[3]!.trim();
      const parts = /^([^*]+)\*(?:(\d{1,3})(\*)?)?$/.exec(name);
      if (parts) {
        const list = extended.get(parts[1]!) ?? [];
        list.push({ index: Number(parts[2] ?? 0), encoded: parts[2] === undefined || parts[3] !== undefined, text: content });
        extended.set(parts[1]!, list);
      } else if (!params.has(name)) params.set(name, content);
    }
  }
  for (const [name, list] of extended) {
    list.sort((a, b) => a.index - b.index);
    let charset = 'utf-8';
    const bytes = list.map((part, i) => {
      if (!part.encoded) return Buffer.from(part.text, 'utf8');
      let rest = part.text;
      const prefix = i === 0 ? /^([^']*)'[^']*'/.exec(rest) : null;
      if (prefix) { charset = prefix[1] || charset; rest = rest.slice(prefix[0].length); }
      return Buffer.from(rest.replace(/%([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))), 'latin1');
    });
    const decoded = decodeCharset(Buffer.concat(bytes), charset);
    if (decoded !== undefined) params.set(name, decoded);
  }
  return { value, params };
}

/** The last part of a path, without characters that a file system could take for something else. */
export function safeFilename(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const base = decodeText(name).split(/[/\\]/).at(-1)!
    .replace(/[\u0000-\u001f\u007f-\u009f<>:"|?*\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '_').replace(/[. ]+$/, '').trimStart().slice(0, 200);
  if (!base || /^\.+$/.test(base)) return undefined;
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(base) ? `_${base}` : base;
}

// ---- entities -----------------------------------------------------------------------------------------------------

const UTF8 = new TextDecoder('utf-8', { fatal: true });

function headerText(bytes: Uint8Array): string {
  try { return UTF8.decode(bytes); } catch { return Buffer.from(bytes).toString('latin1'); }
}

/** Header lines, folded ones joined. Lines that are no headers are ignored. */
export function parseHeaderLines(bytes: Uint8Array): HeaderMap {
  const headers: HeaderMap = new Map();
  for (const line of headerText(bytes).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const at = line.indexOf(':');
    if (at <= 0) continue;
    const name = line.slice(0, at).trim().toLowerCase();
    if (!headers.has(name)) headers.set(name, line.slice(at + 1).trim());
  }
  return headers;
}

/** A narrow idea of a header name: `UNB+UNOC:3` and `UNA:+.? '` begin an EDIFACT file, not a header. */
const HEADER_LINE = /^(?!UNA:)[a-z][a-z0-9-]*[ \t]*:/i;

/** Splits headers and body. Bytes that do not begin with a header line are all body, some senders leave the headers out. */
export function parseEntity(raw: Buffer): Entity {
  if (raw[0] === LF || (raw[0] === CR && raw[1] === LF)) return { headers: new Map(), body: raw.subarray(raw[0] === LF ? 1 : 2), raw };
  if (!HEADER_LINE.test(raw.subarray(0, 200).toString('latin1'))) return { headers: new Map(), body: raw, raw };
  const window = raw.subarray(0, MAX_HEADER_BYTES);
  for (let at = window.indexOf(LF); at >= 0; at = window.indexOf(LF, at + 1)) {
    const next = window[at + 1] === CR ? at + 2 : at + 1;
    if (window[next] === LF) return { headers: parseHeaderLines(window.subarray(0, at + 1)), body: raw.subarray(next + 1), raw };
  }
  if (raw.length > MAX_HEADER_BYTES) throw malformed('The headers of a message part do not end');
  return { headers: parseHeaderLines(raw), body: raw.subarray(raw.length), raw };
}

/** The parts between the boundaries, byte by byte. The line break before a boundary belongs to the boundary. */
export function splitMultipart(body: Buffer, boundary: string | undefined): Buffer[] {
  if (!boundary || boundary.length > 200) throw malformed('A multipart message lacks its boundary');
  const delimiter = Buffer.from(`--${boundary}`, 'latin1');
  const parts: Buffer[] = [];
  let start = -1;
  for (let at = body.indexOf(delimiter); at >= 0; at = body.indexOf(delimiter, at + delimiter.length)) {
    if (at > 0 && body[at - 1] !== LF) continue;
    let end = at + delimiter.length;
    const closing = body[end] === 0x2d && body[end + 1] === 0x2d;
    if (closing) end += 2;
    while (body[end] === 0x20 || body[end] === 0x09) end++;
    if (body[end] === CR) end++;
    // A longer boundary may begin with this one.
    if (body[end] !== LF && !(closing && end >= body.length)) continue;
    if (start >= 0) {
      const stop = at - (body[at - 2] === CR ? 2 : 1);
      parts.push(body.subarray(start, Math.max(start, stop)));
      if (parts.length > MAX_PARTS) throw malformed('The message has too many parts');
    }
    if (closing) return parts;
    start = end + 1;
  }
  throw malformed('A multipart message has no end, it was probably cut off');
}

export function decodeTransfer(body: Buffer, encoding: string | undefined): Buffer {
  switch (encoding?.trim().toLowerCase()) {
    case 'base64': return Buffer.from(body.toString('latin1'), 'base64');
    case 'quoted-printable': return decodeQuotedPrintable(body);
    default: return body;
  }
}

function decodeQuotedPrintable(body: Buffer): Buffer {
  const out = Buffer.alloc(body.length);
  let n = 0;
  for (let i = 0; i < body.length; i++) {
    const byte = body[i]!;
    if (byte !== 0x3d) { out[n++] = byte; continue; }
    if (body[i + 1] === LF) { i += 1; continue; }
    if (body[i + 1] === CR && body[i + 2] === LF) { i += 2; continue; }
    const hex = body.toString('latin1', i + 1, i + 3);
    if (/^[0-9a-f]{2}$/i.test(hex)) { out[n++] = parseInt(hex, 16); i += 2; } else out[n++] = byte;
  }
  return out.subarray(0, n);
}

/** Every line break as CR LF. Returns the same buffer when nothing has to change. */
export function canonicalLines(bytes: Buffer): Buffer {
  let missing = 0;
  for (let at = bytes.indexOf(LF); at >= 0; at = bytes.indexOf(LF, at + 1)) if (at === 0 || bytes[at - 1] !== CR) missing++;
  if (missing === 0) return bytes;
  const out = Buffer.allocUnsafe(bytes.length + missing);
  let n = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === LF && (i === 0 || bytes[i - 1] !== CR)) out[n++] = CR;
    out[n++] = bytes[i]!;
  }
  return out;
}

export function entityBytes(headers: [string, string][], body: Uint8Array): Buffer {
  return Buffer.concat([Buffer.from(`${headers.map(([n, v]) => `${n}: ${v}\r\n`).join('')}\r\n`, 'latin1'), body]);
}

/** base64 in lines of 76 characters. */
export function base64Lines(bytes: Uint8Array): Buffer {
  return Buffer.from(Buffer.from(bytes).toString('base64').replace(/.{76}(?=.)/g, '$&\r\n'), 'latin1');
}

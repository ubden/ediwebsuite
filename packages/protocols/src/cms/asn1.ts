/**
 * Thin layer over ASN.1: `asn1js` reads (BER, also indefinite length and constructed strings), a small writer emits DER.
 * Neither side copies large contents more than once.
 */
import * as asn1js from 'asn1js';
import { CmsError } from './types.ts';

export type Node = asn1js.BaseBlock;

/** Universal tags as written, constructed bit included where DER wants it. */
export const TAG = {
  INTEGER: 0x02, BIT_STRING: 0x03, OCTET_STRING: 0x04, NULL: 0x05, OID: 0x06, UTF8: 0x0c, PRINTABLE: 0x13, IA5: 0x16,
  UTC_TIME: 0x17, GENERALIZED_TIME: 0x18, SEQUENCE: 0x30, SET: 0x31,
} as const;

const MAX_INPUT = 0x7fffffff;

/** Parses one element. Bytes after it are ignored, some peers pad the message with a line break. */
export function parse(input: Uint8Array, what = 'ASN.1 structure'): Node {
  let detail: string;
  try {
    const parsed = asn1js.fromBER(input as Uint8Array<ArrayBuffer>, {
      maxDepth: 40,
      // Java peers cut contents into pieces of 1000 bytes or so. Anything far below that is not a file but an attack.
      maxNodes: 20_000 + Math.floor(input.length / 64),
      maxContentLength: MAX_INPUT,
      parseEmbedded: false,
      copyInput: false,
    });
    if (parsed.offset !== -1) return parsed.result as Node;
    detail = parsed.result.error || 'not readable';
  } catch (e) {
    detail = e instanceof Error ? e.message : String(e);
  }
  throw new CmsError('malformed', `${what}: ${detail}`);
}

const bad = (what: string): CmsError => new CmsError('malformed', `Unexpected structure: ${what}`);

/** Children of a constructed element. */
export function kids(node: Node | undefined, what = 'constructed element expected'): Node[] {
  const value = (node?.valueBlock as { value?: unknown } | undefined)?.value;
  if (!node || !node.idBlock.isConstructed || !Array.isArray(value)) throw bad(what);
  return value as Node[];
}

/** The element with tag and length, exactly as received. */
export const raw = (node: Node): Uint8Array => node.valueBeforeDecodeView;

export const isTag = (node: Node | undefined, tagNumber: number, tagClass = 1): node is Node =>
  node !== undefined && node.idBlock.tagClass === tagClass && node.idBlock.tagNumber === tagNumber;

/** Context specific tag [n]. */
export const isContext = (node: Node | undefined, n: number): node is Node => isTag(node, n, 3);

export const isSequence = (node: Node | undefined): node is Node => isTag(node, 16);

export function oid(node: Node | undefined): string {
  if (!(node instanceof asn1js.ObjectIdentifier)) throw bad('object identifier expected');
  return node.getValue();
}

/** Content bytes of a primitive element. */
export function bytes(node: Node | undefined, what = 'primitive element expected'): Uint8Array {
  const view = (node?.valueBlock as { valueHexView?: Uint8Array } | undefined)?.valueHexView;
  if (!node || node.idBlock.isConstructed || !view) throw bad(what);
  return view;
}

/** Small non-negative INTEGER. */
export function int(node: Node | undefined): number {
  const view = isTag(node, 2) ? bytes(node) : undefined;
  if (!view || view.length === 0 || view.length > 5 || view[0]! & 0x80) throw bad('small integer expected');
  return view.reduce((n, b) => n * 256 + b, 0);
}

/** The pieces of an OCTET STRING, primitive or constructed (also with an implicit context tag), without copying. */
export function octetPieces(node: Node | undefined, out: Uint8Array[] = []): Uint8Array[] {
  if (!node) throw bad('octet string expected');
  if (!node.idBlock.isConstructed) {
    out.push(bytes(node));
    return out;
  }
  for (const kid of kids(node)) {
    if (!isTag(kid, 4)) throw bad('octet string piece expected');
    octetPieces(kid, out);
  }
  return out;
}

export function octets(node: Node | undefined): Uint8Array {
  const pieces = octetPieces(node);
  return pieces.length === 1 ? pieces[0]! : Buffer.concat(pieces);
}

/** Content of a BIT STRING that holds whole octets. */
export function bitOctets(node: Node | undefined): Uint8Array {
  if (!(node instanceof asn1js.BitString) || node.idBlock.isConstructed) throw bad('bit string expected');
  return node.valueBlock.valueHexView;
}

/** UTCTime and GeneralizedTime. */
export function time(node: Node | undefined): Date | undefined {
  if (node instanceof asn1js.UTCTime || node instanceof asn1js.GeneralizedTime) {
    const date = node.toDate();
    if (!Number.isNaN(date.getTime())) return date;
  }
  return undefined;
}

/** Text of any string type, for display and for loose comparison of names. */
export function text(node: Node | undefined): string {
  return node instanceof asn1js.BaseStringBlock ? node.getValue() : '';
}

// ---- writer -------------------------------------------------------------------------------------------------------

/** Encoded element as a list of pieces, so that a 50 MB content is copied only when the whole is put together. */
export interface Der {
  size: number;
  pieces: Uint8Array[];
}

type Part = Der | Uint8Array;

function header(tag: number, length: number): Uint8Array {
  if (length < 0x80) return Uint8Array.of(tag, length);
  const digits: number[] = [];
  for (let n = length; n > 0; n = Math.floor(n / 256)) digits.unshift(n & 0xff);
  return Uint8Array.of(tag, 0x80 | digits.length, ...digits);
}

export function tlv(tag: number, ...parts: Part[]): Der {
  const pieces: Uint8Array[] = [];
  let size = 0;
  for (const part of parts) {
    if (part instanceof Uint8Array) {
      pieces.push(part);
      size += part.length;
    } else {
      for (const piece of part.pieces) pieces.push(piece);
      size += part.size;
    }
  }
  const head = header(tag, size);
  return { size: size + head.length, pieces: [head, ...pieces] };
}

export const encode = (der: Der): Buffer => Buffer.concat(der.pieces, der.size);

export const seq = (...parts: Part[]): Der => tlv(TAG.SEQUENCE, ...parts);
/** SET with its members in the given order. */
export const set = (...parts: Part[]): Der => tlv(TAG.SET, ...parts);
/** SET OF, members sorted as DER demands. */
export const setOf = (...parts: Part[]): Der =>
  tlv(TAG.SET, ...parts.map((p) => (p instanceof Uint8Array ? p : encode(p))).sort(Buffer.compare));
/** Constructed context tag: EXPLICIT [n], or IMPLICIT [n] over a constructed type. */
export const context = (n: number, ...parts: Part[]): Der => tlv(0xa0 | n, ...parts);
/** IMPLICIT [n] over a primitive type. */
export const contextPrimitive = (n: number, ...parts: Part[]): Der => tlv(0x80 | n, ...parts);
export const octetString = (...parts: Part[]): Der => tlv(TAG.OCTET_STRING, ...parts);
export const bitString = (...parts: Part[]): Der => tlv(TAG.BIT_STRING, Uint8Array.of(0), ...parts);
export const nul = (): Der => tlv(TAG.NULL);
export const utf8 = (value: string): Der => tlv(TAG.UTF8, Buffer.from(value, 'utf8'));

/** INTEGER from a number or from unsigned big endian bytes. */
export function integer(value: number | Uint8Array): Der {
  let view: Uint8Array;
  if (typeof value === 'number') {
    const digits: number[] = [];
    for (let n = value; n > 0; n = Math.floor(n / 256)) digits.unshift(n & 0xff);
    view = Uint8Array.from(digits);
  } else {
    let start = 0;
    while (start < value.length && value[start] === 0) start++;
    view = value.subarray(start);
  }
  if (view.length === 0) return tlv(TAG.INTEGER, Uint8Array.of(0));
  return view[0]! & 0x80 ? tlv(TAG.INTEGER, Uint8Array.of(0), view) : tlv(TAG.INTEGER, view);
}

export function objectId(value: string): Der {
  const arcs = value.split('.').map(Number);
  const out: number[] = [];
  for (const arc of [arcs[0]! * 40 + arcs[1]!, ...arcs.slice(2)]) {
    const digits = [arc % 128];
    for (let n = Math.floor(arc / 128); n > 0; n = Math.floor(n / 128)) digits.unshift((n % 128) | 0x80);
    out.push(...digits);
  }
  return tlv(TAG.OID, Uint8Array.from(out));
}

/** Time as X.509 and CMS want it: UTCTime until 2049, GeneralizedTime from 2050. */
export function timeValue(date: Date): Der {
  const digits = date.toISOString().replace(/\.\d+/, '').replace(/[-:T]/g, '');
  return date.getUTCFullYear() < 2050
    ? tlv(TAG.UTC_TIME, Buffer.from(digits.slice(2), 'latin1'))
    : tlv(TAG.GENERALIZED_TIME, Buffer.from(digits, 'latin1'));
}

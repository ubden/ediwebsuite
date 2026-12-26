/** Tolerant EDIFACT reader: characters -> segments -> interchanges and messages. ISO 9735 syntax 1 to 4 and profile X. */
import { parseCCYYMMDD, parseHHMM, parseYYMMDD } from '../common.ts';
import type { Issue } from '../common.ts';

export interface Separators { component: string; element: string; decimal: string; release: string; repetition: string; terminator: string }
export const defaultSeparators: Separators = { component: ':', element: '+', decimal: '.', release: '?', repetition: '', terminator: "'" };

export interface Segment {
  tag: string;
  /** elements[0] is the first element after the tag. Each element is a list of components. */
  elements: string[][];
  /** 1-based position in the file. */
  no: number;
  raw: string;
  /** Further repetitions of an element, syntax 4 only. */
  repeats?: Record<number, string[][]>;
}

export interface EdiParty { id: string; qualifier: string; internal: string }
export interface EdiMessage {
  ref: string;
  type: string;
  version: string;
  release: string;
  agency: string;
  association: string;
  /** From UNH to UNT. */
  segments: Segment[];
  complete: boolean;
}
export interface Interchange {
  separators: Separators;
  hasUna: boolean;
  charset: string;
  syntaxVersion: string;
  sender: EdiParty;
  recipient: EdiParty;
  date?: string;
  time?: string;
  ref: string;
  application: string;
  ackRequested: boolean;
  test: boolean;
  header: Segment;
  trailer?: Segment;
  groups: { header: Segment; trailer?: Segment; messages: number }[];
  messages: EdiMessage[];
}

/** Value of a component, element and component are 1-based as in the directory. */
export const val = (s: Segment | undefined, element: number, component = 1): string => s?.elements[element - 1]?.[component - 1] ?? '';

const LINE_BREAK = /[\r\n]/;
const isBlank = (c: string): boolean => c <= ' ' || c === '\uFEFF' || c === '\u00a0';

interface Raw { segments: Segment[]; end: number }

function readUna(text: string, at: number): Separators | undefined {
  const u = text.slice(at + 3, at + 9);
  if (u.length < 6) return undefined;
  return {
    component: u[0]!, element: u[1]!, decimal: u[2]!, release: u[3] === ' ' ? '' : u[3]!,
    repetition: u[4] === ' ' ? '' : u[4]!, terminator: u[5]!,
  };
}

/** Reads segments until the one tagged stop, or the end of the text. */
function readSegments(text: string, at: number, sep: Separators, firstNo: number, issues: Issue[]): Raw {
  const segments: Segment[] = [];
  let wrapped = false;
  const lineTerminator = LINE_BREAK.test(sep.terminator);
  while (at < text.length) {
    while (at < text.length && isBlank(text[at]!) && !(text[at] === sep.terminator && !lineTerminator)) at++;
    if (at >= text.length) break;
    const start = at;
    const elements: string[][] = [[]];
    const repeats: Record<number, string[][]> = {};
    let target = elements[0]!;
    let value = '';
    let closed = false;
    const flush = (): void => { target.push(value); value = ''; };
    for (; at < text.length; at++) {
      const c = text[at]!;
      if (sep.release !== '' && c === sep.release && at + 1 < text.length) { value += text[++at]!; continue; }
      if (c === sep.terminator) { closed = true; at++; break; }
      if (c === '\r' || c === '\n') { wrapped = true; continue; }
      if (c === sep.component) flush();
      else if (c === sep.element) { flush(); target = []; elements.push(target); }
      else if (sep.repetition !== '' && c === sep.repetition && elements.length > 1) {
        flush(); target = [];
        (repeats[elements.length - 2] ??= []).push(target);
      } else value += c;
    }
    flush();
    const raw = text.slice(start, closed ? at - 1 : at).replace(/[\r\n]+/g, '');
    const tag = (elements.shift()?.[0] ?? '').trim();
    const no = firstNo + segments.length;
    if (tag === '' && raw.trim() === '') continue;
    const segment: Segment = { tag, elements, no, raw };
    if (Object.keys(repeats).length > 0) segment.repeats = repeats;
    if (!/^[A-Z][A-Z0-9]{2}$/.test(tag)) {
      issues.push({ severity: 'warning', code: 'edi.unreadable', line: no, params: { text: raw.slice(0, 40) } });
      if (!closed) break;
    } else if (!closed) issues.push({ severity: 'error', code: 'edi.unterminated', line: no, params: { segment: tag } });
    segments.push(segment);
    if (tag === 'UNZ') break;
  }
  if (wrapped) issues.push({ severity: 'info', code: 'edi.line-breaks' });
  return { segments, end: at };
}

function firstInterchange(text: string, from: number): { at: number; una: boolean } | undefined {
  const re = /UNA[\s\S]{6}\s*UNB|UNB(?=[+\x1d]|[^A-Za-z0-9\s]UNO|[^A-Za-z0-9\s]KEC)/g;
  re.lastIndex = from;
  const m = re.exec(text);
  return m ? { at: m.index, una: m[0].startsWith('UNA') } : undefined;
}

export const looksLikeEdifact = (text: string): boolean => firstInterchange(text.slice(0, 4000), 0) !== undefined;

const party = (s: Segment, element: number): EdiParty => ({ id: val(s, element, 1).trim(), qualifier: val(s, element, 2).trim(), internal: val(s, element, 3).trim() });

export function parseEdifact(text: string): { interchanges: Interchange[]; issues: Issue[]; segments: Segment[] } {
  const issues: Issue[] = [];
  const interchanges: Interchange[] = [];
  const all: Segment[] = [];
  let at = 0;
  for (;;) {
    const found = firstInterchange(text, at);
    const skipped = text.slice(at, found?.at ?? text.length).replace(/[\s\u0000-\u001f\uFEFF]+/g, '');
    if (skipped !== '') {
      issues.push({ severity: 'warning', code: at === 0 ? 'edi.leading-text' : 'edi.trailing-text', params: { text: skipped.slice(0, 40) } });
    }
    if (!found) break;
    let sep = defaultSeparators;
    at = found.at;
    if (found.una) {
      sep = readUna(text, at) ?? sep;
      at += 9;
    } else {
      const e = text[at + 3]!;
      if (e === '\x1d') sep = { ...sep, component: '\x1f', element: '\x1d', terminator: '\x1c', release: '' };
      else sep = { ...sep, element: e };
    }
    const head = /UNO.?.?(.)([0-9X])/.exec(text.slice(at, at + 14));
    // Syntax 4 without UNA uses '*' for repetitions. In syntax 1 to 3 the UNA position is a filler, not a separator.
    if (head?.[2] === '4') { if (!found.una) sep = { ...sep, repetition: '*' }; } else sep = { ...sep, repetition: '' };
    const raw = readSegments(text, at, sep, all.length + 1, issues);
    at = raw.end;
    all.push(...raw.segments);
    if (raw.segments.length > 0) interchanges.push(buildInterchange(raw.segments, sep, found.una, issues));
    else break;
  }
  if (interchanges.length === 0) issues.push({ severity: 'error', code: 'edi.no-interchange' });
  return { interchanges, issues, segments: all };
}

function buildInterchange(segments: Segment[], separators: Separators, hasUna: boolean, issues: Issue[]): Interchange {
  const header = segments[0]!;
  const rawDate = val(header, 4, 1);
  const ic: Interchange = {
    separators, hasUna, header, charset: val(header, 1, 1), syntaxVersion: val(header, 1, 2), sender: party(header, 2), recipient: party(header, 3),
    ref: val(header, 5), application: val(header, 7), ackRequested: val(header, 9) === '1', test: val(header, 11) === '1', groups: [], messages: [],
  };
  const date = rawDate.length === 8 ? parseCCYYMMDD(rawDate) : parseYYMMDD(rawDate);
  if (date) ic.date = date; else issues.push({ severity: 'warning', code: 'edi.bad-value', line: header.no, field: '0017', params: { field: '0017', value: rawDate, dec: 12 } });
  const time = parseHHMM(val(header, 4, 2));
  if (time) ic.time = time;
  const mismatch = (line: number, segment: string, expected: string, found: string): void => {
    issues.push({ severity: 'error', code: 'edi.reference', line, params: { segment, expected, found, dec: 28 } });
  };
  const count = (line: number, segment: string, expected: number, found: string): void => {
    if (Number(found) !== expected) issues.push({ severity: 'error', code: 'edi.count', line, params: { segment, expected, found, dec: 29 } });
  };
  let message: EdiMessage | undefined;
  let group: Interchange['groups'][number] | undefined;
  const closeMessage = (line: number): void => {
    if (!message) return;
    issues.push({ severity: 'error', code: 'edi.no-unt', line, params: { ref: message.ref, dec: 13 } });
    message = undefined;
  };
  for (const s of segments.slice(1)) {
    if (s.tag === 'UNH') {
      closeMessage(s.no);
      message = {
        ref: val(s, 1), type: val(s, 2, 1).trim(), version: val(s, 2, 2).trim(), release: val(s, 2, 3).trim(), agency: val(s, 2, 4).trim(),
        association: val(s, 2, 5).trim(), segments: [s], complete: false,
      };
      ic.messages.push(message);
      if (group) group.messages++;
    } else if (s.tag === 'UNT') {
      if (!message) { issues.push({ severity: 'error', code: 'edi.outside', line: s.no, params: { segment: 'UNT' } }); continue; }
      message.segments.push(s);
      message.complete = true;
      count(s.no, 'UNT', message.segments.length, val(s, 1));
      if (val(s, 2) !== message.ref) mismatch(s.no, 'UNT', message.ref, val(s, 2));
      message = undefined;
    } else if (s.tag === 'UNG') {
      closeMessage(s.no);
      group = { header: s, messages: 0 };
      ic.groups.push(group);
    } else if (s.tag === 'UNE') {
      closeMessage(s.no);
      if (group) {
        group.trailer = s;
        count(s.no, 'UNE', group.messages, val(s, 1));
        if (val(s, 2) !== val(group.header, 5)) mismatch(s.no, 'UNE', val(group.header, 5), val(s, 2));
      }
      group = undefined;
    } else if (s.tag === 'UNZ') {
      closeMessage(s.no);
      ic.trailer = s;
      count(s.no, 'UNZ', ic.groups.length || ic.messages.length, val(s, 1));
      if (val(s, 2) !== ic.ref) mismatch(s.no, 'UNZ', ic.ref, val(s, 2));
    } else if (message) message.segments.push(s);
    else issues.push({ severity: 'error', code: 'edi.outside', line: s.no, params: { segment: s.tag } });
  }
  if (message) closeMessage(segments.at(-1)!.no);
  if (!ic.trailer) issues.push({ severity: 'error', code: 'edi.no-unz', params: { ref: ic.ref, dec: 13 } });
  if (ic.messages.length === 0) issues.push({ severity: 'error', code: 'edi.empty', line: header.no, params: { dec: 32 } });
  if (ic.groups.length > 0 && ic.messages.length > ic.groups.reduce((n, g) => n + g.messages, 0)) {
    issues.push({ severity: 'error', code: 'edi.mixed-groups', line: header.no, params: { dec: 30 } });
  }
  return ic;
}

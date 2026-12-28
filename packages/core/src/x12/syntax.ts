/** Tolerant X12 reader: characters -> segments -> interchanges, functional groups and transaction sets. */
import { parseCCYYMMDD, parseHHMM, parseYYMMDD } from '../common.ts';
import type { Issue } from '../common.ts';
import { val } from '../edifact/syntax.ts';
import type { Segment } from '../edifact/syntax.ts';
import { isComposite, x12Segments } from './segments.ts';

export interface X12Separators { element: string; component: string; /** Only from version 00402 on. */ repetition: string; terminator: string }
export interface X12Party { id: string; qualifier: string }
export interface X12Set {
  /** 830, 856, ... */
  type: string;
  ref: string;
  /** Version of the group, such as 004010 or 004010AIAG. */
  version: string;
  /** From ST to SE. */
  segments: Segment[];
  complete: boolean;
}
export interface X12Group {
  /** PS, SH, IN, FA, ... */
  functional: string;
  sender: string;
  recipient: string;
  date?: string;
  time?: string;
  ref: string;
  version: string;
  header: Segment;
  trailer?: Segment;
  sets: X12Set[];
}
export interface X12Interchange {
  separators: X12Separators;
  sender: X12Party;
  recipient: X12Party;
  date?: string;
  time?: string;
  /** Such as 00401. */
  version: string;
  ref: string;
  ackRequested: boolean;
  test: boolean;
  header: Segment;
  trailer?: Segment;
  groups: X12Group[];
  /** TA1 segments, they answer interchanges of ours. */
  answers: Segment[];
}

/** 8 digits in current versions, 6 digits before 004010. */
export const x12Date = (v: string): string | undefined => (v.length === 6 ? parseYYMMDD(v) : parseCCYYMMDD(v));
/** HHMM, HHMMSS or with decimals. */
export const x12Time = (v: string): string | undefined => (/^\d{4}(\d{2,4})?$/.test(v) ? parseHHMM(v.slice(0, 4)) : undefined);
/** Control numbers are compared without leading zeros. */
export const sameNumber = (a: string, b: string): boolean => a.trim().replace(/^0+(?=.)/, '') === b.trim().replace(/^0+(?=.)/, '');

const widths = [2, 10, 2, 10, 2, 15, 2, 15, 6, 4, 1, 5, 9, 1, 1, 1];
const isBlank = (c: string): boolean => c <= ' ' || c === '\uFEFF' || c === '\u00a0';

/** ISA is the only segment with fixed lengths, so it can tell its own separators. Counting them also works when blanks were lost. */
function readSeparators(text: string, at: number): X12Separators | undefined {
  const element = text[at + 3]!;
  let p = at + 3;
  for (let n = 1; n < 16; n++) { p = text.indexOf(element, p + 1); if (p < 0 || p > at + 200) return undefined; }
  const component = text[p + 1]; let terminator = text[p + 2];
  if (terminator === '\r') terminator = text[p + 3] === '\n' ? '\n' : '\r';
  if (component === undefined || terminator === undefined || /[A-Za-z0-9 ]/.test(terminator)) return undefined;
  const parts = text.slice(at, p).split(element); const own = (parts[11] ?? '').trim();
  return { element, component, terminator, repetition: (parts[12] ?? '') >= '00402' && own.length === 1 && !/[A-Za-z0-9]/.test(own) ? own : '' };
}

function readSegments(text: string, at: number, sep: X12Separators, firstNo: number, issues: Issue[]): { segments: Segment[]; end: number } {
  const segments: Segment[] = [];
  let wrapped = false;
  const byLine = sep.terminator === '\n' || sep.terminator === '\r';
  while (at < text.length) {
    while (at < text.length && isBlank(text[at]!) && text[at] !== sep.element) at++;
    if (at >= text.length) break;
    const stop = text.indexOf(sep.terminator, at);
    const closed = stop >= 0;
    let raw = text.slice(at, closed ? stop : text.length);
    at = closed ? stop + 1 : text.length;
    if (/[\r\n]/.test(raw)) { if (!byLine && raw.trimEnd().search(/[\r\n]/) >= 0) wrapped = true; raw = raw.replace(/[\r\n]+/g, ''); }
    if (raw.trim() === '') continue;
    const no = firstNo + segments.length;
    const [first = '', ...rest] = raw.split(sep.element);
    const tag = first.trim();
    const segment: Segment = { tag, elements: [], no, raw };
    const parts = (v: string, i: number): string[] => (v.includes(sep.component) && tag !== 'ISA' && isComposite(tag, i) ? v.split(sep.component) : [v]);
    segment.elements = rest.map((v, i) => {
      if (sep.repetition === '' || tag === 'ISA' || !v.includes(sep.repetition)) return parts(v, i);
      const [one = '', ...more] = v.split(sep.repetition);
      (segment.repeats ??= {})[i] = more.map((x) => parts(x, i));
      return parts(one, i);
    });
    if (!/^[A-Z][A-Z0-9]{1,2}$/.test(tag)) issues.push({ severity: 'warning', code: 'x12.unreadable', line: no, params: { text: raw.slice(0, 40) } });
    else if (!closed) issues.push({ severity: tag === 'IEA' ? 'info' : 'error', code: 'x12.unterminated', line: no, params: { segment: tag, ak3: '8' } });
    segments.push(segment);
    if (tag === 'IEA') break;
  }
  if (wrapped) issues.push({ severity: 'info', code: 'edi.line-breaks' });
  return { segments, end: at };
}

export function parseX12(text: string): { interchanges: X12Interchange[]; issues: Issue[]; segments: Segment[] } {
  const issues: Issue[] = []; const interchanges: X12Interchange[] = []; const all: Segment[] = [];
  const start = /(?<![A-Za-z0-9])ISA(?=[^A-Za-z0-9\s])/g;
  let at = 0;
  for (;;) {
    start.lastIndex = at;
    const found = start.exec(text)?.index;
    const skipped = text.slice(at, found ?? text.length).replace(/[\s\u0000-\u001f\uFEFF]+/g, '');
    if (skipped !== '') issues.push({ severity: 'warning', code: at === 0 ? 'edi.leading-text' : 'edi.trailing-text', params: { text: skipped.slice(0, 40) } });
    if (found === undefined) break;
    const sep = readSeparators(text, found);
    if (!sep) { issues.push({ severity: 'error', code: 'x12.isa-broken' }); break; }
    const raw = readSegments(text, found, sep, all.length + 1, issues);
    at = raw.end;
    all.push(...raw.segments);
    interchanges.push(buildInterchange(raw.segments, sep, issues));
  }
  if (interchanges.length === 0 && !issues.some((i) => i.code === 'x12.isa-broken')) issues.push({ severity: 'error', code: 'x12.no-interchange' });
  return { interchanges, issues, segments: all };
}

function buildInterchange(segments: Segment[], separators: X12Separators, issues: Issue[]): X12Interchange {
  const header = segments[0]!; const h = (n: number): string => val(header, n).trim();
  const ic: X12Interchange = {
    separators, header, sender: { id: h(6), qualifier: h(5) }, recipient: { id: h(8), qualifier: h(7) }, version: h(12), ref: h(13), ackRequested: h(14) === '1', test: h(15) === 'T', groups: [], answers: [],
  };
  const wrong = widths.findIndex((w, i) => val(header, i + 1).length !== w);
  if (wrong >= 0) issues.push({ severity: 'warning', code: 'x12.isa-length', line: header.no, params: { field: x12Segments.ISA!.layout[wrong]!.codes[0]!, expected: widths[wrong]!, found: val(header, wrong + 1).length } });
  const date = x12Date(h(9)); if (date) ic.date = date;
  const time = x12Time(h(10)); if (time) ic.time = time;
  const mismatch = (line: number, segment: string, expected: string, found: string, more: Issue['params']): void => {
    issues.push({ severity: 'error', code: 'x12.reference', line, params: { segment, expected, found, ...more } });
  };
  const count = (line: number, segment: string, expected: number, found: string, more: Issue['params']): void => {
    if (Number(found) !== expected) issues.push({ severity: 'error', code: 'x12.count', line, params: { segment, expected, found, ...more } });
  };
  let group: X12Group | undefined; let set: X12Set | undefined;
  const closeSet = (line: number): void => {
    if (set) issues.push({ severity: 'error', code: 'x12.no-end', line, params: { segment: 'SE', start: 'ST', ref: set.ref, ak5: '2' } });
    set = undefined;
  };
  const closeGroup = (line: number): void => {
    closeSet(line);
    if (group) issues.push({ severity: 'error', code: 'x12.no-end', line, params: { segment: 'GE', start: 'GS', ref: group.ref, ak9: '3' } });
    group = undefined;
  };
  for (const s of segments.slice(1)) {
    if (s.tag === 'GS') {
      closeGroup(s.no);
      group = { functional: val(s, 1).trim(), sender: val(s, 2).trim(), recipient: val(s, 3).trim(), ref: val(s, 6).trim(), version: val(s, 8).trim(), header: s, sets: [] };
      const d = x12Date(val(s, 4)); if (d) group.date = d;
      const t = x12Time(val(s, 5)); if (t) group.time = t;
      ic.groups.push(group);
    } else if (s.tag === 'ST') {
      closeSet(s.no);
      if (!group) {
        issues.push({ severity: 'error', code: 'x12.outside', line: s.no, params: { segment: 'ST' } });
        group = { functional: '', sender: ic.sender.id, recipient: ic.recipient.id, ref: '', version: `${ic.version}0`, header: s, sets: [] };
        ic.groups.push(group);
      }
      set = { type: val(s, 1).trim(), ref: val(s, 2).trim(), version: group.version, segments: [s], complete: false };
      group.sets.push(set);
    } else if (s.tag === 'SE') {
      if (!set) { issues.push({ severity: 'error', code: 'x12.outside', line: s.no, params: { segment: 'SE' } }); continue; }
      set.segments.push(s); set.complete = true;
      count(s.no, 'SE', set.segments.length, val(s, 1), { ak5: '4' });
      if (!sameNumber(val(s, 2), set.ref)) mismatch(s.no, 'SE', set.ref, val(s, 2), { ak5: '3' });
      set = undefined;
    } else if (s.tag === 'GE') {
      closeSet(s.no);
      if (!group) { issues.push({ severity: 'error', code: 'x12.outside', line: s.no, params: { segment: 'GE' } }); continue; }
      group.trailer = s;
      count(s.no, 'GE', group.sets.length, val(s, 1), { ak9: '5' });
      if (!sameNumber(val(s, 2), group.ref)) mismatch(s.no, 'GE', group.ref, val(s, 2), { ak9: '4' });
      group = undefined;
    } else if (s.tag === 'IEA') {
      closeGroup(s.no);
      ic.trailer = s;
      count(s.no, 'IEA', ic.groups.length, val(s, 1), {});
      if (!sameNumber(val(s, 2), ic.ref)) mismatch(s.no, 'IEA', ic.ref, val(s, 2), {});
    } else if (s.tag === 'TA1' && !set) ic.answers.push(s);
    else if (set) set.segments.push(s);
    else issues.push({ severity: 'error', code: 'x12.outside', line: s.no, params: { segment: s.tag } });
  }
  closeGroup(segments.at(-1)!.no);
  if (!ic.trailer) issues.push({ severity: 'error', code: 'x12.no-end', params: { segment: 'IEA', start: 'ISA', ref: ic.ref } });
  if (ic.answers.length === 0 && !ic.groups.some((g) => g.sets.length > 0)) issues.push({ severity: 'error', code: 'x12.empty', line: header.no });
  return ic;
}

/** Strict X12 writer. Counts and control numbers are computed, trailing separators are cut. */
import { toCCYYMMDD, toHHMM, toYYMMDD } from '../common.ts';
import type { Issue } from '../common.ts';
import { ediDecimal } from '../edifact/write.ts';
import type { Component, ElementInput, SegmentInput } from '../edifact/write.ts';
import { x12Codes } from './codes.ts';
import { readX12 } from './engine.ts';
import type { X12Party, X12Separators } from './syntax.ts';

export interface X12SetInput { /** 856, 810, ... */ type: string; /** Without ST and SE. */ segments: readonly SegmentInput[] }
export interface X12EnvelopeInput {
  sender: X12Party;
  recipient: X12Party;
  /** Codes in GS, default is the interchange ID. */
  groupSender?: string;
  groupRecipient?: string;
  /** YYYY-MM-DD and HH:MM */
  date: string;
  time: string;
  /** Digits, at most 9. */
  ref: string;
  /** Of the group, such as 004010 or 004010AIAG. */
  version?: string;
  ackRequested?: boolean;
  test?: boolean;
  separators?: Partial<X12Separators>;
  /** Adds a line break after every segment. */
  lineBreaks?: boolean;
}
export const defaultX12Separators: X12Separators = { element: '*', component: '>', repetition: '', terminator: '~' };
const functionalOf = Object.fromEntries(Object.entries(x12Codes['479']!).map(([id, set]) => [set.en, id]));
/** What a reader forgives, a writer must not do. */
const strict = new Set(['x12.missing-element', 'x12.missing-segment', 'x12.too-many-elements', 'x12.too-long', 'x12.not-numeric', 'x12.bad-date', 'x12.bad-time', 'x12.too-many', 'x12.order', 'x12.not-allowed', 'x12.isa-length']);

export function writeX12(envelope: X12EnvelopeInput, sets: readonly X12SetInput[]): { text: string; issues: Issue[] } {
  const version = envelope.version ?? '004010'; const sep = { ...defaultX12Separators, ...envelope.separators, repetition: version >= '00402' ? '^' : '' }; const issues: Issue[] = [];
  const special = new RegExp(`[${[sep.element, sep.component, sep.terminator, sep.repetition].filter(Boolean).map((c) => `\\u{${c.codePointAt(0)!.toString(16)}}`).join('')}]`, 'gu');
  const lost = new Set<string>();
  // X12 has no release character: a separator inside of a value has to go.
  const clean = (value: Component): string => {
    if (value === undefined) return '';
    const text = typeof value === 'number' ? ediDecimal(value) : value.replace(/[\r\n\t]+/g, ' ').trimEnd();
    return text.replace(special, (c) => { lost.add(c); return ' '; });
  };
  const line = ([tag, ...elements]: SegmentInput): string => {
    const parts = elements.map((e: ElementInput) => {
      const list = (Array.isArray(e) ? (e as readonly Component[]) : [e as Component]).map(clean);
      while (list.length > 0 && list.at(-1) === '') list.pop();
      return list.join(sep.component);
    });
    while (parts.length > 0 && parts.at(-1) === '') parts.pop();
    return [tag, ...parts].join(sep.element) + sep.terminator;
  };
  const id = (p: X12Party): string => {
    if (p.id === '' || p.id.length > 15) issues.push({ severity: 'error', code: p.id === '' ? 'x12.no-id' : 'x12.id-length', params: { value: p.id, max: 15 } });
    return clean(p.id).slice(0, 15).padEnd(15);
  };
  const type = (p: X12Party): string => (p.qualifier || 'ZZ').slice(0, 2).padEnd(2);
  const ref = envelope.ref.replace(/^0+(?=.)/, '');
  if (!/^\d{1,9}$/.test(ref)) issues.push({ severity: 'error', code: 'x12.bad-ref', params: { value: envelope.ref } });
  const out: string[] = [['ISA', '00', ' '.repeat(10), '00', ' '.repeat(10), type(envelope.sender), id(envelope.sender), type(envelope.recipient), id(envelope.recipient), toYYMMDD(envelope.date), toHHMM(envelope.time),
    sep.repetition || 'U', version.slice(0, 5), ref.slice(-9).padStart(9, '0'), envelope.ackRequested ? '1' : '0', envelope.test ? 'T' : 'P', sep.component].join(sep.element) + sep.terminator];
  // One group for each kind of transaction set, in the order of their first appearance.
  const groups = [...Map.groupBy(sets, (s) => functionalOf[s.type] ?? '')];
  groups.forEach(([functional, list], g) => {
    const groupRef = groups.length === 1 ? ref : String(Number(ref) * 10 + g + 1).slice(-9);
    out.push(line(['GS', functional, envelope.groupSender || envelope.sender.id, envelope.groupRecipient || envelope.recipient.id, toCCYYMMDD(envelope.date), toHHMM(envelope.time), groupRef, 'X', version]));
    list.forEach((s, i) => {
      const n = String(i + 1).padStart(4, '0');
      out.push(line(['ST', s.type, n]));
      for (const x of s.segments) out.push(line(x));
      out.push(line(['SE', String(s.segments.length + 2), n]));
    });
    out.push(line(['GE', String(list.length), groupRef]));
  });
  out.push(line(['IEA', String(groups.length), ref.slice(-9).padStart(9, '0')]));
  const text = out.join(envelope.lineBreaks ? '\r\n' : '') + (envelope.lineBreaks ? '\r\n' : '');
  if (lost.size > 0) issues.push({ severity: 'warning', code: 'x12.replaced', params: { chars: [...lost].join(' ') } });
  // What we write must pass our own reader.
  for (const x of readX12(text).issues) if (x.code !== 'x12.other-version') issues.push(strict.has(x.code) ? { ...x, severity: 'error' } : x.code === 'x12.too-short' ? { ...x, severity: 'warning' } : x);
  return { text, issues };
}

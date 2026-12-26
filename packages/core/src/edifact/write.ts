/** Strict EDIFACT writer. Counts and references are computed, trailing separators are cut. */
import { toCCYYMMDD, toHHMM, toYYMMDD } from '../common.ts';
import type { Issue } from '../common.ts';
import { readEdifact } from './engine.ts';
import { defaultSeparators } from './syntax.ts';
import type { EdiParty } from './syntax.ts';

export type Component = string | number | undefined;
/** One element: a value or a list of components. */
export type ElementInput = Component | readonly Component[];
export type SegmentInput = readonly [tag: string, ...elements: ElementInput[]];

export interface MessageInput {
  type: string;
  release: string;
  /** Message version, D for draft directories. */
  version?: string;
  agency?: string;
  association?: string;
  /** Without UNH and UNT. */
  segments: readonly SegmentInput[];
}

export interface EnvelopeInput {
  /** UNOA, UNOC, ... */
  charset?: string;
  /** '3' (6 digit date), 'X' or '4' (8 digit date). */
  syntaxVersion?: string;
  sender: Partial<EdiParty> & { id: string };
  recipient: Partial<EdiParty> & { id: string };
  /** YYYY-MM-DD and HH:MM */
  date: string;
  time: string;
  ref: string;
  application?: string;
  ackRequested?: boolean;
  test?: boolean;
  decimal?: '.' | ',';
  /** Adds a line break after every segment. Not part of the standard, some partners ask for it. */
  lineBreaks?: boolean;
  una?: boolean;
}

/** Numbers without exponent and without needless zeros. */
export function ediDecimal(n: number, decimal = '.'): string {
  const v = Number(n.toFixed(6));
  const s = Math.abs(v) < 1e-6 && v !== 0 ? '0' : String(v);
  return s.replace('.', decimal);
}

export function writeEdifact(envelope: EnvelopeInput, messages: readonly MessageInput[]): { text: string; issues: Issue[] } {
  const sep = { ...defaultSeparators, decimal: envelope.decimal ?? '.' };
  const v4 = envelope.syntaxVersion === '4';
  const special = new RegExp(`[${[sep.component, sep.element, sep.release, sep.terminator, v4 ? '*' : ''].map((c) => (c ? `\\${c}` : '')).join('')}]`, 'g');
  const upper = envelope.charset === 'UNOA';
  const escape = (value: Component): string => {
    if (value === undefined) return '';
    const text = typeof value === 'number' ? ediDecimal(value, sep.decimal) : value.replace(/[\r\n\t]+/g, ' ').trimEnd();
    return (upper ? text.toUpperCase() : text).replace(special, (c) => sep.release + c);
  };
  const element = (e: ElementInput): string => {
    const parts = (Array.isArray(e) ? (e as readonly Component[]) : [e as Component]).map(escape);
    while (parts.length > 0 && parts.at(-1) === '') parts.pop();
    return parts.join(sep.component);
  };
  const line = ([tag, ...elements]: SegmentInput): string => {
    const parts = elements.map(element);
    while (parts.length > 0 && parts.at(-1) === '') parts.pop();
    return [tag, ...parts].join(sep.element) + sep.terminator;
  };
  const party = (p: Partial<EdiParty>): ElementInput => [p.id, p.qualifier, p.internal];
  const short = (envelope.syntaxVersion ?? '3') <= '3';
  const out: string[] = [];
  out.push(line(['UNB', [envelope.charset ?? 'UNOC', envelope.syntaxVersion ?? '3'], party(envelope.sender), party(envelope.recipient),
    [short ? toYYMMDD(envelope.date) : toCCYYMMDD(envelope.date), toHHMM(envelope.time)], envelope.ref, undefined, envelope.application, undefined,
    envelope.ackRequested ? '1' : undefined, undefined, envelope.test ? '1' : undefined]));
  messages.forEach((m, i) => {
    const ref = String(i + 1);
    out.push(line(['UNH', ref, [m.type, m.version ?? 'D', m.release, m.agency ?? 'UN', m.association]]));
    for (const s of m.segments) out.push(line(s));
    out.push(line(['UNT', String(m.segments.length + 2), ref]));
  });
  out.push(line(['UNZ', String(messages.length), envelope.ref]));
  const una = envelope.una === false ? '' : `UNA${sep.component}${sep.element}${sep.decimal}${sep.release}${v4 ? '*' : ' '}${sep.terminator}`;
  const text = (una ? [una, ...out] : out).join(envelope.lineBreaks ? '\r\n' : '') + (envelope.lineBreaks ? '\r\n' : '');
  // What we write must pass our own reader.
  return { text, issues: readEdifact(text).issues.filter((x) => x.code !== 'edi.other-release' && x.code !== 'edi.line-breaks') };
}

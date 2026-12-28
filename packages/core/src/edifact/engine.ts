/** Places segments into the message structure, checks them, and explains them in plain words. */
import { l, monthRange, parseCCYYMMDD, parseHHMM, parseYYMMDD, textOf, weekRange } from '../common.ts';
import type { ExplainedField, ExplainedLine, Issue, L10n, WeekRule } from '../common.ts';
import { ediCodes, messageTitles, vdaSubsets } from './codes.ts';
import { elements as elementDefs } from './elements.ts';
import { segments as segmentDefs } from './segments.ts';
import { parseEdifact, val } from './syntax.ts';
import type { EdiMessage, Interchange, Segment, Separators } from './syntax.ts';
import { findTree, rank } from './trees.ts';
import type { GroupNode, MessageTree, TreeNode } from './trees.ts';

/** A segment group in a message. The message itself is the root group. */
export interface Group {
  tag: string;
  /** Such as SG8/SG12, empty for the root. */
  path: string;
  children: (Segment | Group)[];
}
export const isGroup = (x: Segment | Group): x is Group => 'children' in x;

/** Direct child segments with this tag, optionally with this first component. */
export const segs = (g: Group, tag: string, qualifier?: string): Segment[] =>
  g.children.filter((c): c is Segment => !isGroup(c) && c.tag === tag && (qualifier === undefined || val(c, 1) === qualifier));
export const seg = (g: Group, tag: string, qualifier?: string): Segment | undefined => segs(g, tag, qualifier)[0];
/** Direct child groups with this trigger, optionally with this first component in the trigger. */
export const groups = (g: Group, tag: string, qualifier?: string): Group[] =>
  g.children.filter((c): c is Group => isGroup(c) && c.tag === tag && (qualifier === undefined || val(seg(c, tag), 1) === qualifier));
/** Every segment below a group in file order. */
export const flat = (g: Group): Segment[] => g.children.flatMap((c) => (isGroup(c) ? flat(c) : [c]));

interface Frame { nodes: TreeNode[]; group: Group; index: number; counts: number[] }

export interface PlacedMessage { root: Group; tree: MessageTree | undefined; depth: Map<number, { depth: number; path: string }> }

export function placeSegments(message: EdiMessage, issues: Issue[]): PlacedMessage {
  const root: Group = { tag: 'UNH', path: '', children: [] };
  const depth: PlacedMessage['depth'] = new Map();
  const found = findTree(message.type, message.release);
  if (!found) {
    issues.push({ severity: 'warning', code: 'edi.unknown-type', line: message.segments[0]!.no, params: { type: message.type, release: `${message.version}.${message.release}` } });
    root.children = message.segments;
    return { root, tree: undefined, depth };
  }
  const { tree, exact } = found;
  // A structure read from a neighbouring release or a subset can only hint at a problem.
  const severity = exact && !tree.partial ? 'warning' : 'info';
  if (!exact) {
    issues.push({ severity: 'info', code: 'edi.other-release', line: message.segments[0]!.no, params: { release: `${message.version}.${message.release}`, used: `D.${tree.release}` } });
  }
  const frame = (nodes: TreeNode[], group: Group): Frame => ({ nodes, group, index: 0, counts: nodes.map(() => 0) });
  let stack: Frame[] = [frame(tree.children, root)];

  const missing = (f: Frame): void => {
    f.nodes.forEach((n, i) => {
      if (n.min === 0 || f.counts[i]! > 0) return;
      if (f.group === root && n.tag === 'UNT') return; // reported while reading the envelope
      const line = isGroup(f.group.children[0]!) ? undefined : (f.group.children[0] as Segment).no;
      issues.push({ severity: exact && !tree.partial ? 'error' : 'info', code: 'edi.missing-segment', ...(line === undefined ? {} : { line }), params: { segment: n.tag, group: f.group.path || message.type, dec: 13 } });
    });
  };
  const attach = (s: Segment, f: Frame): void => {
    f.group.children.push(s);
    depth.set(s.no, { depth: stack.indexOf(f), path: f.group.path });
  };
  const enter = (level: number, at: number, s: Segment): void => {
    for (const f of stack.slice(level + 1)) missing(f);
    stack = stack.slice(0, level + 1);
    const f = stack[level]!;
    f.index = at;
    f.counts[at]!++;
    const node = f.nodes[at] as TreeNode;
    if (node.kind === 'seg') { attach(s, f); return; }
    const group: Group = { tag: node.tag, path: f.group.path ? `${f.group.path}/SG${node.no}` : `SG${node.no}`, children: [] };
    f.group.children.push(group);
    const inner = frame((node as GroupNode).children, group);
    inner.counts[0] = 1;
    stack.push(inner);
    attach(s, inner);
  };

  for (const s of message.segments) {
    let full: { level: number; at: number; max: number } | undefined;
    let placed = false;
    for (let level = stack.length - 1; level >= 0 && !placed; level--) {
      const f = stack[level]!;
      for (let i = f.index; i < f.nodes.length; i++) {
        const n = f.nodes[i]!;
        if (n.tag !== s.tag) continue;
        if (f.counts[i]! < n.max) { enter(level, i, s); placed = true; break; }
        full ??= { level, at: i, max: n.max };
      }
    }
    if (placed) continue;
    if (full) {
      issues.push({ severity, code: 'edi.too-many', line: s.no, params: { segment: s.tag, max: full.max, dec: 35 } });
      enter(full.level, full.at, s);
      continue;
    }
    issues.push({ severity, code: 'edi.not-allowed', line: s.no, params: { segment: s.tag, type: message.type, release: `D.${tree.release}`, dec: 15 } });
    attach(s, stack.at(-1)!);
  }
  for (const f of stack) missing(f);
  return { root, tree, depth };
}

const pairs = (v: string, half: number): [string, string] => (v.includes('-') ? [v.slice(0, v.indexOf('-')), v.slice(v.indexOf('-') + 1)] : [v.slice(0, half), v.slice(half)]);

export interface EdiPeriod { from: string; to: string; time?: string; unit: 'day' | 'week' | 'month' | 'year' | 'range' }

/** Value of a DTM segment as calendar dates. undefined when it does not match its format code. */
export function ediPeriod(value: string, format: string, rule: WeekRule = 'iso'): EdiPeriod | undefined {
  const day = (iso: string | undefined, time?: string): EdiPeriod | undefined => (iso ? { from: iso, to: iso, unit: 'day', ...(time ? { time } : {}) } : undefined);
  const range = (a: string | undefined, b: string | undefined): EdiPeriod | undefined => (a && b ? { from: a, to: b, unit: 'range' } : undefined);
  const week = (v: string): ReturnType<typeof weekRange> => (/^\d{6}$/.test(v) ? weekRange(Number(v.slice(0, 4)), Number(v.slice(4)), rule) : undefined);
  switch (format) {
    case '101': return day(parseYYMMDD(value));
    case '102': case '': return day(value.length === 6 && format === '' ? parseYYMMDD(value) : parseCCYYMMDD(value));
    case '201': { const t = parseHHMM(value.slice(6)); return t ? day(parseYYMMDD(value.slice(0, 6)), t) : undefined; }
    case '203': case '204': case '303': case '304': {
      const t = parseHHMM(value.slice(8, 12));
      return t ? day(parseCCYYMMDD(value.slice(0, 8)), t) : undefined;
    }
    case '602': return /^\d{4}$/.test(value) ? { from: `${value}-01-01`, to: `${value}-12-31`, unit: 'year' } : undefined;
    case '610': { const m = /^\d{6}$/.test(value) ? monthRange(Number(value.slice(0, 4)), Number(value.slice(4))) : undefined; return m && { ...m, unit: 'month' }; }
    case '616': { const w = week(value); return w && { ...w, unit: 'week' }; }
    case '711': case '718': { const [a, b] = pairs(value, 8); return range(parseCCYYMMDD(a), parseCCYYMMDD(b)); }
    case '716': { const [a, b] = pairs(value, 6); return range(week(a)?.from, week(b)?.to); }
    case '717': { const [a, b] = pairs(value, 6); return range(parseYYMMDD(a), parseYYMMDD(b)); }
    default: return undefined;
  }
}
const knownFormats = new Set(['101', '102', '201', '203', '204', '303', '304', '602', '610', '616', '711', '716', '717', '718']);

/** Number with either decimal mark. */
export function ediNumber(raw: string | undefined): number | undefined {
  const v = (raw ?? '').trim().replace(',', '.');
  return /^-?(\d+\.?\d*|\.\d+)$/.test(v) ? Number(v) : undefined;
}

const showPeriod = (p: EdiPeriod): string => `${p.from}${p.to === p.from ? '' : ` / ${p.to}`}${p.time ? ` ${p.time}` : ''}`;

/**
 * D.99A gave the status event (9011, text 9010) the numbers 4405 and 4404 and other code meanings. Transport senders went on
 * using the old numbers, which are also those of UN/CEFACT recommendation 24. So the list is used for older messages and for
 * IFTSTA, and never when the sender names an own code list.
 */
export interface StatusRule { newer: boolean; transport: boolean }
export const statusRule = (type: string, release: string): StatusRule => { const newer = rank(release) >= rank('99A'); return { newer, transport: !newer || type === 'IFTSTA' }; };
const publicList = (components: string[], c: number): boolean => { const agency = components[c + 2] ?? ''; return agency === '' ? (components[c + 1] ?? '') === '' : ['6', '9'].includes(agency); };
/** Meaning of a transport status or of its reason (first component of C555 or C556), unless the sender uses an own list. */
export const statusMeaning = (element: '9011' | '9013', components: string[], rule: StatusRule): L10n | undefined => (rule.transport && publicList(components, 0) ? ediCodes[element]?.[(components[0] ?? '').trim()] : undefined);

/** Checks one segment and explains it. */
export function explainSegment(s: Segment, issues: Issue[] | undefined, weekRule: WeekRule = 'iso', status?: StatusRule): ExplainedField[] {
  const def = segmentDefs[s.tag];
  const fields: ExplainedField[] = [];
  const warn = (code: string, field: string, params: Record<string, string | number>): void => {
    issues?.push({ severity: 'warning', code, line: s.no, field, params: { segment: s.tag, field, ...params } });
  };
  if (s.elements.length > 0 && s.elements.at(-1)!.every((c) => c === '')) issues?.push({ severity: 'info', code: 'edi.trailing-separator', line: s.no, params: { segment: s.tag, dec: 45 } });
  if (def && s.elements.length > def.layout.length) warn('edi.too-many-elements', String(def.layout.length + 1), { max: def.layout.length, dec: 16 });
  const one = (components: string[], i: number, suffix: string): void => {
    const layout = def?.layout[i];
    if (layout && components.length > layout.length) warn('edi.too-many-components', String(i + 1), { max: layout.length, dec: 16 });
    components.forEach((raw, c) => {
      if (raw === '') return;
      const listed = layout?.[c];
      const code = status?.newer && listed === '9011' ? '4405' : status?.newer && listed === '9010' ? '4404' : listed;
      const element = code ? elementDefs[code] : undefined;
      const field: ExplainedField = { key: `${String(i + 1).padStart(2, '0')}${components.length > 1 || (layout?.length ?? 1) > 1 ? `.${c + 1}` : ''}${suffix}`, label: element?.label ?? l(`${i + 1}.${c + 1}`), raw };
      if (code) field.key += ` ${code}`;
      const meaning = listed === '9011' || listed === '9013' ? statusMeaning(listed, components, status ?? { newer: false, transport: true }) : code ? ediCodes[code]?.[raw.trim()] : undefined;
      if (meaning) field.meaning = meaning;
      if (element) {
        const size = element.numeric ? raw.replace(/[-.,]/g, '').length : raw.length;
        if (size > element.max) warn('edi.too-long', code!, { value: raw.slice(0, 40), max: element.max, dec: 39 });
        if (element.numeric && ediNumber(raw) === undefined) warn('edi.not-numeric', code!, { value: raw.slice(0, 40), dec: 37 });
      }
      if (code === '2380') {
        const format = components[c + 1] ?? '';
        const p = ediPeriod(raw, format, weekRule);
        if (p) field.display = showPeriod(p);
        else if (knownFormats.has(format)) warn('edi.bad-value', code, { value: raw.slice(0, 40), dec: 12 });
      } else if (code === '0017') {
        const d = raw.length === 8 ? parseCCYYMMDD(raw) : parseYYMMDD(raw);
        if (d) field.display = d;
      } else if (code === '0019') {
        const t = parseHHMM(raw);
        if (t) field.display = t;
      } else if (code === '0057') {
        const subset = vdaSubsets[raw.slice(0, 4)];
        if (subset) field.meaning = l(`${subset}${/^\d{2}$/.test(raw.slice(4)) ? ` v${raw[4]}.${raw[5]}` : ''}`);
      } else if (code === '0065') { const t = messageTitles[raw]; if (t) field.meaning = t; }
      fields.push(field);
    });
  };
  s.elements.forEach((components, i) => {
    one(components, i, '');
    s.repeats?.[i]?.forEach((r, n) => one(r, i, `*${n + 2}`));
  });
  return fields;
}

export interface EdifactResult {
  interchanges: Interchange[];
  /** Same order as the messages of all interchanges. */
  messages: { interchange: Interchange; message: EdiMessage; root: Group; tree: MessageTree | undefined }[];
  issues: Issue[];
  lines: ExplainedLine[];
}

export function readEdifact(text: string, options: { weekRule?: WeekRule; explain?: boolean } = {}): EdifactResult {
  const { interchanges, issues, segments } = parseEdifact(text);
  const places = new Map<number, { depth: number; path: string }>();
  const rules = new Map<number, StatusRule>();
  const messages = interchanges.flatMap((interchange) => interchange.messages.map((message) => {
    const rule = statusRule(message.type, message.release);
    for (const s of message.segments) if (s.tag === 'STS') rules.set(s.no, rule);
    const placed = placeSegments(message, issues);
    for (const [no, p] of placed.depth) places.set(no, p);
    return { interchange, message, root: placed.root, tree: placed.tree };
  }));
  const lines: ExplainedLine[] = segments.map((s) => {
    const fields = explainSegment(s, issues, options.weekRule, rules.get(s.no));
    const p = places.get(s.no);
    const def = segmentDefs[s.tag];
    const envelope = ['UNB', 'UNZ', 'UNG', 'UNE'].includes(s.tag);
    return {
      line: s.no, tag: s.tag, title: titleOf(s, rules.get(s.no), def?.title ?? l('Bilinmeyen segment|Unknown segment|Unbekanntes Segment')), raw: s.raw, fields,
      depth: envelope ? 0 : 1 + (p?.depth ?? 0), ...(p?.path ? { group: p.path } : {}),
    };
  });
  issues.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  return { interchanges, messages, issues, lines };
}

/** 'Date: document date' says more than 'Date'. */
function titleOf(s: Segment, status: StatusRule | undefined, title: L10n): L10n {
  const first = segmentDefs[s.tag]?.layout[0]?.[0];
  const withQualifier = ['DTM', 'NAD', 'LOC', 'RFF', 'QTY', 'MOA', 'SCC', 'MEA', 'ALC', 'PRI', 'CNT'];
  if (s.tag === 'STS') {
    // The words of the sender say more than the code.
    const text = val(s, 2, 4); const code = text ? { tr: text, en: text, de: text } : status && statusMeaning('9011', s.elements[1] ?? [], status);
    return code ? named(title, code) : title;
  }
  if (!first || !withQualifier.includes(s.tag)) return title;
  const code = s.tag === 'MEA' ? ediCodes['6313']?.[val(s, 2, 1)] : ediCodes[first]?.[val(s, 1, 1)];
  return code ? named(title, code) : title;
}
const named = (title: L10n, name: L10n): L10n => ({ tr: `${title.tr}: ${textOf(name, 'tr')}`, en: `${title.en}: ${textOf(name, 'en')}`, de: `${title.de}: ${textOf(name, 'de')}` });

export type { Separators };

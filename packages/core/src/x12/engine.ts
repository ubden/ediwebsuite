/** Places X12 segments into the structure of their transaction set, checks them, and explains them in plain words. */
import { l } from '../common.ts';
import type { ExplainedField, ExplainedLine, Issue, L10n } from '../common.ts';
import { ediNumber, groups, isGroup, seg } from '../edifact/engine.ts';
import type { Group } from '../edifact/engine.ts';
import { val } from '../edifact/syntax.ts';
import type { Segment } from '../edifact/syntax.ts';
import type { GroupNode, TreeNode } from '../edifact/trees.ts';
import { packagingMeaning, x12Codes, x12SetTitles } from './codes.ts';
import { x12Elements } from './elements.ts';
import { x12Segments } from './segments.ts';
import { parseX12, x12Date, x12Time } from './syntax.ts';
import type { X12Group, X12Interchange, X12Set } from './syntax.ts';
import { olderSegments, x12Trees } from './trees.ts';

export interface X12Message { interchange: X12Interchange; group: X12Group; set: X12Set; root: Group; /** Is the structure of this set known? */ known: boolean }

interface Frame { nodes: TreeNode[]; group: Group; index: number; counts: number[] }

function placeSet(set: X12Set, issues: Issue[]): { root: Group; known: boolean; depth: Map<number, number> } {
  const root: Group = { tag: 'ST', path: '', children: [] }; const depth = new Map<number, number>();
  const tree = x12Trees[set.type]; const start = set.segments[0]!.no;
  if (!tree) {
    issues.push({ severity: 'warning', code: 'x12.unknown-set', line: start, params: { type: set.type } });
    root.children = set.segments;
    return { root, known: false, depth };
  }
  // The structures are those of 004010. In other versions a difference is a hint, not a mistake.
  const exact = set.version.startsWith('00401');
  if (!exact) issues.push({ severity: 'info', code: 'x12.other-version', line: start, params: { version: set.version, used: '004010' } });
  const at = (s: Segment): number => s.no - start + 1;
  const frame = (nodes: TreeNode[], group: Group): Frame => ({ nodes, group, index: 0, counts: nodes.map(() => 0) });
  let stack: Frame[] = [frame(tree.children, root)];
  const missing = (f: Frame): void => {
    f.nodes.forEach((n, i) => {
      if (n.min === 0 || f.counts[i]! > 0 || n.tag === 'SE') return; // SE is reported while reading the envelope
      const first = f.group.children[0] as Segment;
      issues.push({ severity: exact ? 'error' : 'info', code: 'x12.missing-segment', line: first.no, params: { segment: n.tag, group: f.group.path || set.type, at: at(first), ak3: '3' } });
    });
  };
  const attach = (s: Segment, f: Frame): void => { f.group.children.push(s); depth.set(s.no, stack.indexOf(f)); };
  const enter = (level: number, i: number, s: Segment): void => {
    for (const f of stack.slice(level + 1)) missing(f);
    stack = stack.slice(0, level + 1);
    const f = stack[level]!;
    f.index = Math.max(f.index, i);
    f.counts[i]!++;
    const node = f.nodes[i]!;
    if (node.kind === 'seg') { attach(s, f); return; }
    const group: Group = { tag: node.tag, path: f.group.path ? `${f.group.path}/${node.tag}` : node.tag, children: [] };
    f.group.children.push(group);
    const inner = frame((node as GroupNode).children, group);
    inner.counts[0] = 1;
    stack.push(inner);
    attach(s, inner);
  };
  /** Innermost loop first. Without `earlier` only positions from the last segment on count. */
  const find = (s: Segment, earlier: boolean, full: boolean): { level: number; i: number; max: number } | undefined => {
    for (let level = stack.length - 1; level >= 0; level--) {
      const f = stack[level]!;
      for (let i = earlier ? 0 : f.index; i < f.nodes.length; i++) if (f.nodes[i]!.tag === s.tag && (full || f.counts[i]! < f.nodes[i]!.max)) return { level, i, max: f.nodes[i]!.max };
    }
    return undefined;
  };
  for (const s of set.segments) {
    const place = find(s, false, false);
    if (place) { enter(place.level, place.i, s); continue; }
    const params = { segment: s.tag, type: set.type, at: at(s) };
    const full = find(s, false, true);
    if (full) {
      issues.push({ severity: exact ? 'warning' : 'info', code: 'x12.too-many', line: s.no, params: { ...params, max: full.max, ak3: '5' } });
      enter(full.level, full.i, s);
      continue;
    }
    // Out of order, but it still belongs to the loop that knows it.
    const before = find(s, true, true);
    if (before) {
      issues.push({ severity: exact ? 'warning' : 'info', code: 'x12.order', line: s.no, params: { ...params, ak3: '7' } });
      enter(before.level, before.i, s);
      continue;
    }
    if (exact || !olderSegments.has(s.tag)) issues.push({ severity: exact ? 'warning' : 'info', code: 'x12.not-allowed', line: s.no, params: { ...params, ak3: '2' } });
    attach(s, stack.at(-1)!);
  }
  for (const f of stack) missing(f);
  return { root, known: true, depth };
}

/** Levels of a ship notice follow the parent numbers in HL, not the order of the loops. */
export function levelTree(root: Group): { group: Group; id: string; code: string; depth: number; parent: number | undefined }[] {
  const index = new Map<string, number>(); const out: ReturnType<typeof levelTree> = [];
  for (const group of groups(root, 'HL')) {
    const hl = seg(group, 'HL'); const id = val(hl, 1).trim(); const up = val(hl, 2).trim();
    const parent = up === '' ? undefined : index.get(up);
    index.set(id, out.length);
    out.push({ group, id, code: val(hl, 3).trim(), depth: parent === undefined ? 0 : out[parent]!.depth + 1, parent });
  }
  return out;
}

const withQualifier: Record<string, [position: number, element: string]> = {
  N1: [1, '98'], NM1: [1, '98'], REF: [1, '128'], N9: [1, '128'], DTM: [1, '374'], QTY: [1, '673'], SHP: [1, '673'], ATH: [1, '672'], FST: [2, '680'], HL: [3, '735'], MEA: [2, '738'], TXI: [1, '963'], SAC: [2, '1300'],
  PER: [1, '366'], AMT: [1, '522'], AK5: [1, '717'], AK9: [1, '715'], OTI: [1, '110'], TED: [1, '647'], ST: [1, '143'],
};
function titleOf(s: Segment, title: L10n): L10n {
  const [position, element] = withQualifier[s.tag] ?? [];
  if (position === undefined) return title;
  const code = val(s, position).trim(); const more = element === '143' ? x12SetTitles[code] : x12Codes[element!]?.[code];
  if (!more) return title;
  if (element === '143') return { tr: `${title.tr}: ${code} ${more.tr}`, en: `${title.en}: ${code} ${more.en}`, de: `${title.de}: ${code} ${more.de}` };
  return { tr: `${title.tr}: ${more.tr}`, en: `${title.en}: ${more.en}`, de: `${title.de}: ${more.de}` };
}

/** Checks one segment and explains it. `exact` = written in the version of the dictionary. */
export function explainX12(s: Segment, issues: Issue[] | undefined, exact = true): ExplainedField[] {
  const def = x12Segments[s.tag]; const fields: ExplainedField[] = []; const known = def !== undefined && def.layout.length > 0;
  const note = (severity: Issue['severity'], code: string, field: string, at: number, ak4: string, params: Record<string, string | number> = {}): void => {
    issues?.push({ severity, code, line: s.no, field, params: { segment: s.tag, field, at, ak4, ...params } });
  };
  if (s.elements.length > 0 && s.elements.at(-1)!.every((c) => c === '')) issues?.push({ severity: 'info', code: 'edi.trailing-separator', line: s.no, params: { segment: s.tag } });
  if (known && s.elements.length > def.layout.length) note(exact ? 'warning' : 'info', 'x12.too-many-elements', String(def.layout.length + 1), def.layout.length + 1, '3', { max: def.layout.length });
  if (known) def.layout.forEach((p, i) => { if (p.mandatory && !(s.elements[i] ?? []).some((c) => c !== '')) note(exact ? 'warning' : 'info', 'x12.missing-element', p.codes[0]!, i + 1, '1'); });
  const one = (components: string[], i: number, suffix: string): void => components.forEach((raw, c) => {
    if (raw === '' || (s.tag === 'ISA' && raw.trim() === '')) return;
    const code = def?.layout[i]?.codes[c]; const element = code ? x12Elements[code] : undefined;
    const position = `${String(i + 1).padStart(2, '0')}${components.length > 1 ? `.${c + 1}` : ''}${suffix}`;
    const field: ExplainedField = { key: code && code !== '-' ? `${position} ${code}` : position, label: element?.label ?? l(`${s.tag}${String(i + 1).padStart(2, '0')}`), raw };
    const value = raw.trim();
    const meaning = !code ? undefined : code === '103' ? packagingMeaning(value) : code === '143' ? x12SetTitles[value] : code === '479' ? x12SetTitles[x12Codes[code]?.[value]?.en ?? ''] : x12Codes[code]?.[value];
    if (meaning) field.meaning = meaning;
    if (element && s.tag !== 'ISA') {
      const { type } = element; const size = ['N0', 'N2', 'R'].includes(type) ? raw.replace(/[-.]/g, '').length : raw.length;
      const params = { value: raw.slice(0, 40) };
      // Dates had six digits before 004010.
      if (type === 'DT') { const d = x12Date(value); if (d) field.display = d; else note('warning', 'x12.bad-date', code!, i + 1, '8', params); }
      else if (type === 'TM') { const t = x12Time(value); if (t) field.display = t; else note('warning', 'x12.bad-time', code!, i + 1, '9', params); }
      else if (['N0', 'N2', 'R'].includes(type) && (ediNumber(raw) === undefined || (type !== 'R' && !/^-?\d+$/.test(value)))) note('warning', 'x12.not-numeric', code!, i + 1, '6', params);
      else {
        if (type === 'N2') field.display = (Number(value) / 100).toFixed(2);
        if (size > element.max) note('warning', 'x12.too-long', code!, i + 1, '5', { ...params, max: element.max });
        else if (size < element.min) note('info', 'x12.too-short', code!, i + 1, '4', { ...params, min: element.min });
      }
    } else if (code === 'I08') { const d = x12Date(value); if (d) field.display = d; } else if (code === 'I09') { const t = x12Time(value); if (t) field.display = t; } else if (raw !== value && value !== '') field.display = value;
    fields.push(field);
  });
  s.elements.forEach((components, i) => { one(components, i, ''); s.repeats?.[i]?.forEach((r, n) => one(r, i, `*${n + 2}`)); });
  return fields;
}

export interface X12Result { interchanges: X12Interchange[]; /** Same order as in the file. */ messages: X12Message[]; issues: Issue[]; lines: ExplainedLine[] }

export function readX12(text: string): X12Result {
  const { interchanges, issues, segments } = parseX12(text);
  const depths = new Map<number, number>(); const versions = new Map<number, string>();
  const messages = interchanges.flatMap((interchange) => interchange.groups.flatMap((group) => group.sets.map((set): X12Message => {
    const placed = placeSet(set, issues);
    for (const [no, d] of placed.depth) depths.set(no, d);
    for (const s of set.segments) versions.set(s.no, set.version);
    if (set.type === '856') {
      const deeper = (g: Group, by: number): void => { for (const c of g.children) { if (isGroup(c)) deeper(c, by); else depths.set(c.no, (depths.get(c.no) ?? 0) + by); } };
      for (const x of levelTree(placed.root)) deeper(x.group, x.depth);
    }
    return { interchange, group, set, root: placed.root, known: placed.known };
  })));
  const lines = segments.map((s): ExplainedLine => ({
    line: s.no, tag: s.tag, title: titleOf(s, x12Segments[s.tag]?.title ?? l('Bilinmeyen segment|Unknown segment|Unbekanntes Segment')), raw: s.raw, fields: explainX12(s, issues, (versions.get(s.no) ?? '00401').startsWith('00401')),
    depth: ['ISA', 'IEA', 'TA1'].includes(s.tag) ? 0 : ['GS', 'GE'].includes(s.tag) ? 1 : ['ST', 'SE'].includes(s.tag) ? 2 : 2 + (depths.get(s.no) ?? 0),
  }));
  issues.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  return { interchanges, messages, issues, lines };
}

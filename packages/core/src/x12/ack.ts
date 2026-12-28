/** 997 in both directions, 824 and TA1 for reading. */
import type { Acknowledgement } from '../ack.ts';
import type { Issue } from '../common.ts';
import { groups, seg, segs } from '../edifact/engine.ts';
import { val } from '../edifact/syntax.ts';
import type { Segment } from '../edifact/syntax.ts';
import type { SegmentInput } from '../edifact/write.ts';
import { x12Codes } from './codes.ts';
import type { X12Message } from './engine.ts';
import type { X12Interchange, X12Set } from './syntax.ts';
import type { X12SetInput } from './write.ts';

const meaning = (element: string, code: string): string => x12Codes[element]?.[code]?.en ?? '';

export function acknowledgementFromX12({ set, root }: X12Message): Acknowledgement | undefined {
  if (set.type === '997') {
    const errors: Acknowledgement['errors'] = []; const ak9 = seg(root, 'AK9'); const result = val(ak9, 1);
    const note = (element: string, code: string, more = '', segment?: number): void => { if (code) errors.push({ code, text: `${meaning(element, code)}${more}`, ...(segment ? { segment } : {}) }); };
    for (let i = 5; i <= 9; i++) note('716', val(ak9, i));
    const messages = groups(root, 'AK2').map((g) => {
      const ak5 = seg(g, 'AK5');
      for (let i = 2; i <= 6; i++) note('718', val(ak5, i));
      for (const x of groups(g, 'AK3')) {
        const ak3 = seg(x, 'AK3'); const at = Number(val(ak3, 2)) || undefined; const elements = segs(x, 'AK4');
        if (val(ak3, 4) !== '8' || elements.length === 0) note('720', val(ak3, 4), ` (${val(ak3, 1)})`, at);
        for (const e of elements) note('723', val(e, 3), ` (${val(ak3, 1)}${val(e, 1).padStart(2, '0')}${val(e, 4) ? `: ${val(e, 4)}` : ''})`, at);
      }
      return { ref: val(seg(g, 'AK2'), 2), type: val(seg(g, 'AK2'), 1), accepted: ['A', 'E'].includes(val(ak5, 1)) };
    });
    const accepted = ['A', 'E'].includes(result) && messages.every((m) => m.accepted);
    return { kind: 'syntax', ref: val(seg(root, 'AK1'), 2), status: accepted ? 'accepted' : 'rejected', messages, errors };
  }
  if (set.type === '824') {
    const list = groups(root, 'OTI'); const errors: Acknowledgement['errors'] = [];
    const messages = list.map((g) => {
      const oti = seg(g, 'OTI'); const code = val(oti, 1);
      for (const t of groups(g, 'TED')) {
        const ted = seg(t, 'TED'); const notes = segs(t, 'NTE').map((n) => val(n, 2)); const bad = val(ted, 7);
        errors.push({ code: val(ted, 1), text: [val(ted, 2) || meaning('647', val(ted, 1)), ...notes, bad ? `(${bad})` : ''].filter(Boolean).join(' '), ...(Number(val(ted, 4)) ? { segment: Number(val(ted, 4)) } : {}) });
      }
      return { ref: val(oti, 3), type: val(oti, 10), accepted: !['R', 'P'].includes(code[1] ?? '') };
    });
    if (list.length === 0) return undefined;
    return { kind: 'application', ref: messages[0]!.ref || val(seg(root, 'BGN'), 2), status: messages.every((m) => m.accepted) ? 'accepted' : 'rejected', messages, errors };
  }
  return undefined;
}
/** TA1: the partner answers a whole interchange. */
export function acknowledgementFromTa1(s: Segment): Acknowledgement {
  const code = val(s, 5);
  return { kind: 'syntax', ref: val(s, 1), status: val(s, 4) === 'R' ? 'rejected' : 'received', messages: [], errors: code !== '' && code !== '000' ? [{ code, text: meaning('I18', code) }] : [] };
}

/** One 997 for each group of the interchange. Only errors reject, hints and warnings do not. A 997 is never answered. */
export function functionalAckFor(ic: X12Interchange, issues: readonly Issue[]): X12SetInput[] {
  const errors = issues.filter((i) => i.severity === 'error');
  return ic.groups.filter((g) => g.functional !== 'FA' && g.sets.length > 0).map((g): X12SetInput => {
    const inSet = (s: X12Set): Issue[] => errors.filter((e) => e.line !== undefined && e.line >= s.segments[0]!.no && e.line <= s.segments.at(-1)!.no);
    const out: SegmentInput[] = [['AK1', g.functional, g.ref]]; let accepted = 0;
    for (const s of g.sets) {
      const list = inSet(s); const start = s.segments[0]!.no;
      out.push(['AK2', s.type, s.ref]);
      const codes = [...new Set(list.map((e) => e.params?.ak5).filter((x) => x !== undefined))].map(String); const inside = list.filter((e) => e.params?.ak5 === undefined);
      for (const e of inside) {
        const segment = String(e.params?.segment ?? ''); const at = String(e.params?.at !== undefined && e.params.ak3 !== undefined ? e.params.at : e.line! - start + 1);
        out.push(['AK3', segment, at, undefined, String(e.params?.ak3 ?? '8')]);
        if (e.params?.ak4 !== undefined) out.push(['AK4', String(e.params.at), String(e.params.field), String(e.params.ak4), e.params.value === undefined || e.params.value === '' ? undefined : String(e.params.value)]);
      }
      if (inside.length > 0) codes.push('5');
      if (list.length === 0) accepted++;
      out.push(['AK5', list.length === 0 ? 'A' : 'R', ...codes.slice(0, 5)]);
    }
    const from = g.header.no; const to = g.trailer?.no ?? from;
    const own = [...new Set(errors.filter((e) => e.params?.ak9 !== undefined && e.line !== undefined && e.line >= from && (e.line <= to || !g.trailer)).map((e) => String(e.params!.ak9)))];
    const result = own.length > 0 || accepted === 0 ? 'R' : accepted < g.sets.length ? 'P' : 'A';
    out.push(['AK9', result, g.trailer ? Number(val(g.trailer, 1)) || g.sets.length : g.sets.length, g.sets.length, result === 'R' ? 0 : accepted, ...own.slice(0, 5)]);
    return { type: '997', segments: out };
  });
}

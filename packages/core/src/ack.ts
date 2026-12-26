/** Acknowledgements: CONTRL in both directions, APERAK for reading. */
import type { Issue } from './common.ts';
import { ediCodes, flat, groups, seg, segs, val } from './edifact/index.ts';
import type { EdifactResult, Interchange, MessageInput, SegmentInput } from './edifact/index.ts';

export interface Acknowledgement {
  kind: 'syntax' | 'application';
  /** Reference of the interchange or document it answers. */
  ref: string;
  status: 'accepted' | 'rejected' | 'received';
  messages: { ref: string; type?: string; accepted: boolean }[];
  errors: { code: string; text: string; segment?: number }[];
}

export function readAcknowledgement(m: EdifactResult['messages'][number]): Acknowledgement | undefined {
  const { message, root } = m;
  if (message.type === 'CONTRL') {
    const uci = seg(root, 'UCI');
    const action = val(uci, 4);
    const all = [root, ...groups(root, 'UCF')].flatMap((g) => groups(g, 'UCM'));
    const errors: Acknowledgement['errors'] = [];
    const note = (code: string, segment?: number): void => { if (code) errors.push({ code, text: ediCodes['0085']?.[code]?.en ?? '', ...(segment === undefined ? {} : { segment }) }); };
    note(val(uci, 5));
    for (const g of all) {
      note(val(seg(g, 'UCM'), 4));
      for (const s of groups(g, 'UCS')) {
        const at = Number(val(seg(s, 'UCS'), 1)) || undefined;
        note(val(seg(s, 'UCS'), 2), at);
        for (const d of segs(s, 'UCD')) note(val(d, 1), at);
      }
    }
    const messages = all.map((g) => { const u = seg(g, 'UCM'); return { ref: val(u, 1), type: val(u, 2), accepted: val(u, 3) !== '4' }; });
    return { kind: 'syntax', ref: val(uci, 1), status: action === '4' || messages.some((x) => !x.accepted) ? 'rejected' : action === '8' ? 'received' : 'accepted', messages, errors };
  }
  if (message.type === 'APERAK') {
    const list = groups(root, 'ERC');
    const refs = groups(root, 'RFF').map((g) => seg(g, 'RFF')!);
    const ref = refs.find((r) => ['ACW', 'AAK', 'AAU', 'DM', 'ON'].includes(val(r, 1))) ?? refs[0];
    const errors = list.map((g) => ({ code: val(seg(g, 'ERC'), 1), text: flat(g).filter((s) => s.tag === 'FTX').map((s) => [1, 2, 3, 4, 5].map((i) => val(s, 4, i)).join(' ').trim()).join(' ') }));
    const fn = val(seg(root, 'BGM'), 3);
    const rejected = ['27'].includes(fn) || val(seg(root, 'BGM'), 4) === 'RE' || (errors.length > 0 && fn !== '29' && fn !== '44');
    return { kind: 'application', ref: val(ref, 1, 2) || val(seg(root, 'BGM'), 2), status: rejected ? 'rejected' : 'accepted', messages: [], errors };
  }
  return undefined;
}

/** Answer to an interchange. Only errors are listed, hints and warnings do not reject. */
export function contrlFor(ic: Interchange, issues: readonly Issue[]): MessageInput {
  const errors = issues.filter((i) => i.severity === 'error');
  const v4 = ic.syntaxVersion === '4';
  const id = (p: Interchange['sender']): string[] => [p.id, p.qualifier, p.internal];
  const inMessage = (m: Interchange['messages'][number]): Issue[] => {
    const from = m.segments[0]!.no; const to = m.segments.at(-1)!.no;
    return errors.filter((e) => e.line !== undefined && e.line >= from && e.line <= to);
  };
  const bad = ic.messages.map((m) => ({ m, list: inMessage(m) }));
  const own = errors.filter((e) => !bad.some((b) => b.list.includes(e)));
  const out: SegmentInput[] = [['UCI', ic.ref, id(ic.sender), id(ic.recipient), errors.length > 0 ? '4' : '7', own[0] ? String(own[0].params?.dec ?? 18) : undefined]];
  if (errors.length > 0) {
    for (const { m, list } of bad) {
      out.push(['UCM', m.ref, [m.type, m.version, m.release, m.agency, m.association], list.length > 0 ? '4' : '7']);
      for (const e of list) out.push(['UCS', String(e.line! - m.segments[0]!.no + 1), String(e.params?.dec ?? 18)]);
    }
  }
  return { type: 'CONTRL', version: v4 ? '4' : 'D', release: v4 ? '1' : '3', segments: out };
}

/** Transport status (IFTSTA): where a shipment is, what happened to it and when it is expected. */
import type { Issue } from '../common.ts';
import { ediNumber, groups, isGroup, seg, segs, statusMeaning, statusRule, val } from '../edifact/index.ts';
import type { EdifactResult, Group, Segment, StatusRule } from '../edifact/index.ts';
import { dateOf, freeTexts, partyOf, pick, placeOf, referenceList, reportHead } from './edi-helpers.ts';
import type { StatusEvent, StatusReason, StatusTime, TransportStatus } from './types.ts';

const timeKinds: Record<string, [StatusTime['what'], StatusTime['kind']]> = {
  17: ['delivery', 'estimated'], 35: ['delivery', 'actual'], 132: ['arrival', 'estimated'], 133: ['departure', 'estimated'], 178: ['arrival', 'actual'], 186: ['departure', 'actual'], 189: ['departure', 'scheduled'], 232: ['arrival', 'scheduled'],
};
const good = new Set(['1', '13', '14', '21', '22', '72', '74']);
const bad = new Set(['3', '7', '17', '18', '19', '20', '23', '25', '36', '49', '51', '52', '53', '55', '56', '57', '73', '77', '82', '85', '86', '87', '90', '101']);

const timesOf = (dates: readonly Segment[], place?: string): StatusTime[] => dates.flatMap((d) => {
  const kind = timeKinds[val(d, 1, 1)]; const at = kind && dateOf([d], val(d, 1, 1));
  return at ? [{ what: kind[0], kind: kind[1], date: at.from, ...pick({ time: at.time, place }) }] : [];
});
/** Places stand next to their dates (D.96A) or hold them (since D.01B). */
const vehicleTimes = (g: Group): StatusTime[] => {
  const out: StatusTime[] = timesOf(segs(g, 'DTM'), segs(g, 'LOC').length === 1 ? placeOf(seg(g, 'LOC')) : undefined);
  return [...out, ...groups(g, 'LOC').flatMap((x) => timesOf(segs(x, 'DTM'), placeOf(seg(x, 'LOC'))))];
};
const reasonOf = (components: string[], rule: StatusRule): StatusReason[] => {
  const r = pick({ code: components[0], meaning: statusMeaning('9013', components, rule), text: components[3] });
  return Object.keys(r).length > 0 ? [r] : [];
};

function readEvent(g: Group, rule: StatusRule): StatusEvent {
  const sts = seg(g, 'STS'); const status = sts?.elements[1] ?? []; const meaning = statusMeaning('9011', status, rule); const dates = segs(g, 'DTM');
  const plain = dates.filter((d) => !timeKinds[val(d, 1, 1)]); const at = dateOf(plain, '334', ...plain.map((d) => val(d, 1, 1))) ?? dateOf(dates, '35', '178', '186');
  const tdt = groups(g, 'TDT').map((x) => ({ g: x, s: seg(x, 'TDT') })); const main = tdt.find((x) => val(x.s, 1) === '20') ?? tdt[0]; const code = (status[0] ?? '').trim(); const packages = groups(g, 'GID').map((x) => ediNumber(val(seg(x, 'GID'), 2, 1)) ?? 0).reduce((a, b) => a + b, 0);
  const place = seg(g, 'LOC') ?? (groups(g, 'LOC')[0] && seg(groups(g, 'LOC')[0]!, 'LOC'));
  return {
    ...pick({ code, codeList: meaning || !code ? undefined : [status[1], status[2]].filter(Boolean).join(' '), meaning, text: status[3]?.trim() }), ...(meaning && good.has(code) ? { tone: 'good' as const } : meaning && bad.has(code) ? { tone: 'bad' as const } : {}),
    reasons: (sts?.elements.slice(2) ?? []).flatMap((e) => reasonOf(e, rule)), ...pick({ date: at?.from, time: at?.time, place: placeOf(place) }), refs: referenceList(g), times: [...timesOf(dates), ...tdt.flatMap((x) => vehicleTimes(x.g))],
    ...pick({ mode: val(main?.s, 3, 1), journey: val(main?.s, 2), carrier: val(main?.s, 5, 4) || val(main?.s, 5, 1), vehicle: val(main?.s, 8, 4) || val(main?.s, 8, 1), packages: packages || undefined }),
    equipment: groups(g, 'EQD').map((x) => val(seg(x, 'EQD'), 2, 1)).filter(Boolean), notes: freeTexts(g),
  };
}

export function statusFromEdifact(m: EdifactResult['messages'][number], issues?: Issue[]): TransportStatus | undefined {
  const { message, root } = m;
  if (message.type !== 'IFTSTA') return undefined;
  const rule = statusRule(message.type, message.release); const refs = referenceList(root); const events: StatusEvent[] = [];
  const lineOf = new Map<StatusEvent, number>();
  const add = (g: Group, extra: Partial<StatusEvent>): void => { const e: StatusEvent = { ...readEvent(g, rule), ...extra }; events.push(e); lineOf.set(e, seg(g, 'STS')!.no); };
  for (const g of root.children) {
    if (!isGroup(g)) continue;
    // Since D.16A the status of a container can stand before the consignments.
    if (g.tag === 'EQD') for (const s of groups(g, 'STS')) add(s, { refs: referenceList(g), ...pick({ carrier: partyOf(g, 'CA')?.name }), equipment: [val(seg(g, 'EQD'), 2, 1)].filter(Boolean), notes: freeTexts(g), times: groups(g, 'TDT').flatMap(vehicleTimes) });
    if (g.tag === 'CNI') { const consignment = val(seg(g, 'CNI'), 2, 1); for (const s of groups(g, 'STS')) add(s, consignment ? { consignment } : {}); }
  }
  const numbers = (e: StatusEvent): string[] => [...e.refs.map((r) => r.no), ...(e.consignment ? [e.consignment] : []), ...e.equipment];
  events.forEach((e, i) => {
    // A delay that ended with the delivery needs nobody any more.
    if (e.tone !== 'bad' || events.slice(i + 1).some((x) => x.tone === 'good' && (numbers(x).length === 0 || numbers(x).some((n) => numbers(e).includes(n))))) return;
    issues?.push({ severity: 'warning', code: 'doc.transport-problem', line: lineOf.get(e)!, params: { ref: numbers(e)[0] ?? refs[0]?.no ?? '', status: e.code!, text: e.text ?? e.notes[0] ?? '' } });
  });
  // The carrier writes to us. Who receives the goods is only known when the file says so.
  const { interchange } = m;
  return {
    kind: 'status', ...reportHead(m, [], []), customer: partyOf(root, 'CN', 'ST', 'BY', 'UC') ?? {}, supplier: partyOf(root, 'CZ', 'SE', 'SU', 'SF') ?? pick({ id: interchange.recipient.id }),
    carrier: partyOf(root, 'CA', 'FW') ?? pick({ id: interchange.sender.id }), refs, events,
  };
}

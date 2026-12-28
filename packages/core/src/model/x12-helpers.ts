/** Small pieces shared by the X12 converters. */
import type { Party } from '../common.ts';
import { ediNumber, groups, isGroup, seg, segs, val } from '../edifact/index.ts';
import type { Group, Segment, SegmentInput } from '../edifact/index.ts';
import type { X12Message } from '../x12/engine.ts';
import { x12Date } from '../x12/syntax.ts';
import { pick } from './edi-helpers.ts';

export const trimmed = (s: Segment | undefined, position: number, component = 1): string => val(s, position, component).trim();
export const dateAt = (s: Segment | undefined, position: number): string | undefined => x12Date(trimmed(s, position));
export const numberAt = (s: Segment | undefined, position: number): number | undefined => ediNumber(trimmed(s, position));

export function partyFromN1(g: Group | undefined): Party {
  const n1 = g && seg(g, 'N1'); const n4 = g && seg(g, 'N4');
  if (!g || !n1) return {};
  const id = trimmed(n1, 4); const duns = ['1', '9'].includes(trimmed(n1, 3));
  return pick({
    id, duns: duns ? id : undefined, name: [trimmed(n1, 2), ...segs(g, 'N2').flatMap((s) => [trimmed(s, 1), trimmed(s, 2)])].filter(Boolean).join(' '),
    street: segs(g, 'N3').flatMap((s) => [trimmed(s, 1), trimmed(s, 2)]).filter(Boolean).join(' '), city: trimmed(n4, 1), zip: trimmed(n4, 3), country: trimmed(n4, 4), vatId: refOf(g, 'VX', 'GT', 'TJ'),
  });
}
/** Parties of the places given, the first role that is there wins. */
export function partyGroup(places: readonly Group[], ...roles: string[]): Group | undefined {
  for (const role of roles) for (const p of places) { const g = groups(p, 'N1').find((x) => trimmed(seg(x, 'N1'), 1) === role); if (g) return g; }
  return undefined;
}
/** The two sides, from the names in the message or else from the envelope. */
export function sides(m: X12Message, places: readonly Group[], customerSends: boolean): { customer: Party; supplier: Party } {
  const sender = pick({ id: m.group.sender || m.interchange.sender.id }); const recipient = pick({ id: m.group.recipient || m.interchange.recipient.id });
  const named = (roles: string[]): Party | undefined => { const p = partyFromN1(partyGroup(places, ...roles)); return p.id || p.name ? p : undefined; };
  return { customer: named(['BY', 'MI', 'SI', 'BT']) ?? (customerSends ? sender : recipient), supplier: named(['SU', 'SE', 'VN', 'SF']) ?? (customerSends ? recipient : sender) };
}

/** Reference number of a loop, first qualifier that is there. */
export function refOf(g: Group | undefined, ...qualifiers: string[]): string | undefined {
  if (!g) return undefined;
  for (const q of qualifiers) { const s = segs(g, 'REF').find((r) => trimmed(r, 1) === q); const v = trimmed(s, 2) || trimmed(s, 3); if (v) return v; }
  return undefined;
}
/** Pairs of qualifier and number from a position on, as in LIN, IT1 and SLN. Leading blanks belong to the part number. */
export function products(s: Segment | undefined, from: number): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = from; s && i <= s.elements.length; i += 2) { const q = trimmed(s, i); const v = val(s, i + 1).trimEnd(); if (q !== '' && v !== '') out[q] ??= v; }
  return out;
}
const first = (p: Record<string, string>, ...qualifiers: string[]): string | undefined => qualifiers.map((q) => p[q]).find((v) => v !== undefined);
export const customerPartOf = (p: Record<string, string>): string => first(p, 'BP', 'IN', 'PI', 'PN', 'RC') ?? '';
export const supplierPartOf = (p: Record<string, string>): string | undefined => first(p, 'VP', 'VN', 'MG')?.trim();

export const descriptionOf = (g: Group): string => g.children.flatMap((c) => (isGroup(c) ? (c.tag === 'PID' ? segs(c, 'PID') : []) : c.tag === 'PID' ? [c] : [])).map((s) => trimmed(s, 5)).filter(Boolean).join(' ');

/** Party with the code of the customer (92) or a DUNS number (1). The address is only written when there is no code. */
export function n1(role: string, p: Party, qualifier = '92'): SegmentInput[] {
  const id = p.id ? [qualifier, p.id] : p.duns ? ['1', p.duns] : [];
  const out: SegmentInput[] = [['N1', role, p.name?.slice(0, 60) ?? (id.length === 0 ? '-' : undefined), ...id]];
  if (id.length === 0) {
    if (p.street) out.push(['N3', p.street.slice(0, 55)]);
    if (p.city || p.zip || p.country) out.push(['N4', p.city?.slice(0, 30), undefined, p.zip, p.country]);
  }
  return out;
}
export const x12Day = (iso: string): string => iso.replaceAll('-', '');
export const x12Clock = (time: string | undefined): string | undefined => time?.replace(':', '').slice(0, 4) || undefined;

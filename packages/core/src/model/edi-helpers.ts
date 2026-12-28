/** Small pieces shared by the EDIFACT converters. */
import type { Party } from '../common.ts';
import { ediPeriod, groups, isGroup, seg, segs, val } from '../edifact/index.ts';
import type { EdifactResult, EdiPeriod, Group, Segment, SegmentInput } from '../edifact/index.ts';
import type { EdiReference } from './types.ts';

/** Copies only the values that are there, so optional properties stay absent. */
export function pick<T extends object>(o: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')) as { [K in keyof T]?: Exclude<T[K], undefined> };
}

export function partyFromNad(g: Group): Party {
  const nad = seg(g, 'NAD');
  const p: Party = pick({
    id: val(nad, 2, 1), name: [1, 2, 3, 4, 5].map((i) => val(nad, 4, i)).join(' ').trim() || [1, 2, 3, 4, 5].map((i) => val(nad, 3, i)).join(' ').trim(),
    street: [1, 2, 3, 4].map((i) => val(nad, 5, i)).join(' ').trim(), city: val(nad, 6), zip: val(nad, 8), country: val(nad, 9),
  });
  if (val(nad, 2, 3) === '16' && p.id) p.duns = p.id;
  for (const r of groups(g, 'RFF')) {
    const rff = seg(r, 'RFF');
    if (val(rff, 1) === 'ANK') p.duns = val(rff, 1, 2);
    if (val(rff, 1) === 'VA') p.vatId = val(rff, 1, 2);
  }
  return p;
}

/** The first of these parties, searched in this order. */
export function partyOf(g: Group, ...roles: string[]): Party | undefined {
  for (const r of roles) { const nad = groups(g, 'NAD', r)[0]; if (nad) return partyFromNad(nad); }
  return undefined;
}
/** What every report has in its head. Who is not named there is the sender or the receiver of the file. */
export function reportHead(m: EdifactResult['messages'][number], customer: string[], supplier: string[], fromSupplier = false): { source: string; no: string; date?: string; customer: Party; supplier: Party } {
  const { message, root, interchange } = m; const [from, to] = [pick({ id: interchange.sender.id }), pick({ id: interchange.recipient.id })];
  return {
    source: `${message.type} ${message.version}.${message.release}`, no: val(seg(root, 'BGM'), 2), ...pick({ date: dateOf(segs(root, 'DTM'), '137')?.from ?? interchange.date }),
    customer: partyOf(root, ...customer) ?? (fromSupplier ? to : from), supplier: partyOf(root, ...supplier) ?? (fromSupplier ? from : to),
  };
}
/** Free texts directly below a group. */
export const freeTexts = (g: Group): string[] => segs(g, 'FTX').map((f) => [1, 2, 3, 4, 5].map((n) => val(f, 4, n)).join(' ').trim()).filter(Boolean);
/** Every reference below a group in file order, as a segment of its own or as a group with a date. */
export const referenceList = (g: Group): EdiReference[] => g.children.flatMap((c) => {
  const rff = isGroup(c) ? (c.tag === 'RFF' ? seg(c, 'RFF') : undefined) : c.tag === 'RFF' ? c : undefined;
  return rff && val(rff, 1, 2) ? [{ type: val(rff, 1), no: val(rff, 1, 2), ...pick({ line: val(rff, 1, 3), date: isGroup(c) ? dateOf(segs(c, 'DTM'), '171', '137', '4')?.from : undefined }) }] : [];
});
/** Name of a place, or its code. */
export const placeOf = (loc: Segment | undefined): string => [val(loc, 2, 4) || val(loc, 2, 1), val(loc, 3, 4) || val(loc, 3, 1)].map((x) => x.trim()).filter(Boolean).join(', ');

const chunks = (text: string | undefined, size: number, max: number): string[] => {
  const out: string[] = [];
  let rest = (text ?? '').trim();
  while (rest !== '' && out.length < max) {
    let cut = rest.length <= size ? rest.length : rest.lastIndexOf(' ', size);
    if (cut <= 0) cut = size;
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  return out;
};

export const nad = (role: string, p: Party, agency = '92'): SegmentInput =>
  ['NAD', role, p.id ? [p.id, undefined, agency] : undefined, undefined, chunks(p.name, 35, 5), chunks(p.street, 35, 4), p.city, undefined, p.zip, p.country];

export const freeText = (text: string): string[] => chunks(text, 70, 5);

/** Date of the first DTM with one of these qualifiers. */
export function dateOf(source: readonly Segment[], ...qualifiers: string[]): EdiPeriod | undefined {
  for (const q of qualifiers) {
    const dtm = source.find((s) => s.tag === 'DTM' && val(s, 1, 1) === q);
    const p = dtm && ediPeriod(val(dtm, 1, 2), val(dtm, 1, 3));
    if (p) return p;
  }
  return undefined;
}
export const day = (qualifier: string, iso: string): SegmentInput => ['DTM', [qualifier, iso.replaceAll('-', ''), '102']];
export const minute = (qualifier: string, iso: string, time: string): SegmentInput => ['DTM', [qualifier, iso.replaceAll('-', '') + time.replace(':', ''), '203']];

/** All reference numbers of a group: qualifier -> [number, line]. */
export function references(g: Group): Record<string, { no: string; line: string; dates: Segment[] }> {
  const out: Record<string, { no: string; line: string; dates: Segment[] }> = {};
  for (const r of groups(g, 'RFF')) {
    const rff = seg(r, 'RFF');
    out[val(rff, 1)] ??= { no: val(rff, 1, 2), line: val(rff, 1, 3), dates: segs(r, 'DTM') };
  }
  return out;
}

const customerTypes = ['IN', 'BP', 'BO', 'CP'];
const supplierTypes = ['SA', 'VP', 'SU', 'MF'];
/** Part numbers of LIN and PIA. LIN without a type holds the number of the customer. */
export function partNumbers(lin: Segment | undefined, pia: readonly Segment[]): { customer?: string; supplier?: string; hs?: string; batch?: string } {
  const out: { customer?: string; supplier?: string; hs?: string; batch?: string } = {};
  const add = (value: string, type: string, main: boolean): void => {
    if (value === '') return;
    if (customerTypes.includes(type) || (main && !supplierTypes.includes(type))) out.customer ??= value;
    else if (supplierTypes.includes(type)) out.supplier ??= value;
    else if (type === 'HS') out.hs ??= value;
    else if (type === 'NB') out.batch ??= value;
  };
  add(val(lin, 3, 1), val(lin, 3, 2), true);
  for (const p of pia) for (let e = 2; e <= 6; e++) add(val(p, e, 1), val(p, e, 2), false);
  return out;
}
export const description = (g: Group): string => segs(g, 'IMD').map((s) => [val(s, 3, 4), val(s, 3, 5)].join(' ').trim()).filter(Boolean).join(' ');

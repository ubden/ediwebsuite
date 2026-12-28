/** Ship notice 856: from X12, and to X12 in the two usual level structures. */
import { round3 } from '../common.ts';
import { groups, seg, segs } from '../edifact/index.ts';
import type { Group, Segment, SegmentInput } from '../edifact/index.ts';
import { levelTree } from '../x12/engine.ts';
import type { X12Message } from '../x12/engine.ts';
import { x12Time } from '../x12/syntax.ts';
import { unitFromX12, unitToX12 } from '../x12/units.ts';
import type { X12SetInput } from '../x12/write.ts';
import { pick } from './edi-helpers.ts';
import { sameKind, singlesOf } from './shipment.ts';
import type { HandlingUnit, PackKind, Shipment, ShipmentItem } from './types.ts';
import { customerPartOf, dateAt, descriptionOf, n1, numberAt, partyFromN1, partyGroup, products, refOf, sides, supplierPartOf, trimmed, x12Clock, x12Day } from './x12-helpers.ts';

// ------------------------------------------------------------ writing

/** load = shipment and items, labels are listed at the item. pack = shipment, pallet, package, item. */
export type X12Hierarchy = 'load' | 'pack';
export interface AsnX12Options {
  hierarchy?: X12Hierarchy;
  piece?: 'PC' | 'EA';
  /** Cumulative quantity shipped including this shipment, in the order of the items. */
  shipped?: readonly (number | undefined)[];
}

const purposeOf: Record<string, string> = { 1: '01', 5: '05', 9: '00' };
/** Three letters for the form, two digits for the material. Other codes of the customer do not fit into this element. */
const packCode = (u: HandlingUnit): string => (/^[A-Z]{3}\d{2}$/.test(u.packagingCustomer ?? '') ? u.packagingCustomer! : u.kind === 'single' ? 'CTN90' : 'PLT90');
const plate = (p: string | undefined): string | undefined => p?.toUpperCase().replace(/[^A-Z0-9]/g, '') || undefined;
const inGroups = <T>(list: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

export function shipmentTo856(s: Shipment, o: AsnX12Options = {}): X12SetInput {
  const out: SegmentInput[] = [['BSN', purposeOf[s.documentFunction ?? '9'] ?? '00', s.documentNo ?? s.shipmentNo, x12Day(s.documentDate), x12Clock(s.documentTime) ?? '0000'], ['DTM', '011', x12Day(s.despatchDate), x12Clock(s.despatchTime)]];
  if (s.arrivalDate) out.push(['DTM', '017', x12Day(s.arrivalDate), x12Clock(s.arrivalTime)]);
  let level = 0; let hash = 0;
  const hl = (code: string, parent: number | undefined, children: boolean): number => { out.push(['HL', String(++level), parent === undefined ? undefined : String(parent), code, children ? '1' : '0']); return level; };
  const notes = [...new Set(s.items.map((i) => i.deliveryNoteNo).filter(Boolean))];

  const top = hl('S', undefined, true);
  if (s.grossKg !== undefined) out.push(['MEA', 'PD', 'G', s.grossKg, 'KG']);
  if (s.netKg !== undefined) out.push(['MEA', 'PD', 'N', s.netKg, 'KG']);
  const kinds = new Map<string, number>();
  for (const u of s.packages) kinds.set(packCode(u), (kinds.get(packCode(u)) ?? 0) + 1);
  for (const [code, count] of kinds) out.push(['TD1', code, count]);
  const carrier = s.carrier.id ?? s.carrier.duns;
  if (carrier || s.carrier.name) out.push(['TD5', 'B', ...(carrier ? [/^[A-Z]{2,4}$/.test(carrier) ? '2' : s.carrier.id ? '92' : '1', carrier] : [undefined, undefined]), 'M', s.carrier.name?.slice(0, 35)]);
  // The place of the plate is the trailer, a truck without one is written the same way.
  const vehicle = plate(s.trailerPlate) ?? plate(s.truckPlate);
  if (vehicle) out.push(['TD3', 'TL', undefined, vehicle]);
  out.push(['REF', 'BM', s.transportOrderNo || s.shipmentNo]);
  if (notes.length === 1) out.push(['REF', 'PK', notes[0]]);
  if (s.incoterm) out.push(['FOB', 'DF', undefined, undefined, '01', s.incoterm]);
  out.push(...n1('ST', { ...s.shipTo, ...pick({ id: s.plant ?? s.shipTo.id }) }));
  if (s.unloadingPoint) out.push(['REF', 'DK', s.unloadingPoint]);
  out.push(...n1('SF', s.shipFrom.id || s.shipFrom.name || s.shipFrom.duns ? s.shipFrom : s.supplier), ...n1('SU', s.supplier));

  const item = (index: number, quantity: number, parent: number, batch: string | undefined): void => {
    const i = s.items[index]!;
    hl('I', parent, false);
    out.push(['LIN', String(i.itemNo), 'BP', i.customerPart, ...(i.supplierPart ? ['VP', i.supplierPart] : []), ...(i.originCountry ? ['CH', i.originCountry] : [])]);
    out.push(['SN1', undefined, quantity, unitToX12(i.unit, o.piece), o.shipped?.[index]]);
    if (i.orderNo) out.push(['PRF', i.orderNo, i.callOffNo, undefined, undefined, i.orderItem]);
    if (notes.length > 1 && i.deliveryNoteNo) out.push(['REF', 'PK', i.deliveryNoteNo]);
    if (i.pointOfUse) out.push(['REF', 'LF', i.pointOfUse]);
    for (const b of new Set([batch ?? i.batch].filter(Boolean))) out.push(['REF', 'LT', b]);
    hash = round3(hash + quantity);
  };

  if ((o.hierarchy ?? 'load') === 'load') {
    s.items.forEach((i, index) => {
      // A master label stands for everything on it. A mixed pallet is listed box by box, because its label names no part.
      const loads = s.packages.flatMap((u): HandlingUnit[] => {
        const inside = singlesOf([u]).filter((x) => x.item === index);
        if (inside.length === 0) return [];
        return u.kind === 'master' ? [{ ...u, item: index, quantity: round3(inside.reduce((n, x) => n + (x.quantity ?? 0), 0)) }] : inside;
      });
      const batches = [...new Set(singlesOf(s.packages).filter((x) => x.item === index).map((x) => x.batch).filter((b) => b !== undefined))];
      item(index, i.quantity, top, batches[0]);
      for (const b of batches.slice(1)) out.push(['REF', 'LT', b]);
      for (const g of sameKind(loads)) for (const part of inGroups(g.units, 200)) {
        out.push(['CLD', part.length, g.first.quantity ?? 0, packCode(g.first)]);
        for (const u of part) if (u.serial) out.push(['REF', 'LS', u.serial]);
      }
    });
  } else {
    const unit = (u: HandlingUnit, parent: number): void => {
      const own = hl(u.kind === 'single' ? 'P' : 'T', parent, true);
      out.push(['TD1', packCode(u), 1, ...(u.grossKg === undefined ? [] : [undefined, undefined, undefined, 'G', u.grossKg, 'KG'])]);
      if (u.serial || u.licencePlate) out.push(['MAN', ...(u.serial ? ['SM', u.serial, undefined] : []), ...(u.licencePlate ? ['ZZ', u.licencePlate] : [])]);
      if (u.kind === 'single') { if (u.item !== undefined && s.items[u.item]) item(u.item, u.quantity ?? 0, own, u.batch); } else for (const c of u.children) unit(c, own);
    };
    for (const u of s.packages) unit(u, top);
  }
  out.push(['CTT', level, hash]);
  return { type: '856', segments: out };
}

// ------------------------------------------------------------ reading

const inKg = (value: number | undefined, unit: string): number | undefined => (value === undefined ? undefined : unit === 'LB' ? round3(value * 0.45359237) : unit === 'GR' ? round3(value / 1000) : unit === 'MP' ? round3(value * 1000) : value);
const weightOf = (g: Group | undefined, what: 'G' | 'N'): number | undefined => {
  if (!g) return undefined;
  const mea = segs(g, 'MEA').find((s) => trimmed(s, 2) === what);
  if (mea) return inKg(numberAt(mea, 3), trimmed(mea, 4));
  const td1 = segs(g, 'TD1').filter((s) => trimmed(s, 6) === what);
  return td1.length === 0 ? undefined : round3(td1.reduce((n, s) => n + (inKg(numberAt(s, 7), trimmed(s, 8)) ?? 0), 0));
};
/** Label numbers in MAN: single numbers or from-to pairs, with a second pair of positions for another number of the same package. */
function marks(g: Group): { serial: string; plate?: string }[] {
  const plates: string[] = []; const serials: string[] = [];
  const add = (s: Segment, from: number): void => {
    const a = trimmed(s, from + 1); const b = trimmed(s, from + 2);
    if (a === '') return;
    if (/^\d{1,2}J[A-Z0-9]/.test(a)) { plates.push(a); return; }
    const n = /^\d+$/.test(a) && /^\d+$/.test(b) ? Math.min(Number(BigInt(b) - BigInt(a)), 100_000) : 0;
    for (let i = 0; i <= n; i++) serials.push(i === 0 ? a : String(BigInt(a) + BigInt(i)).padStart(a.length, '0'));
  };
  for (const s of segs(g, 'MAN')) { add(s, 1); add(s, 4); }
  for (const r of segs(g, 'REF')) if (['LS', 'SE'].includes(trimmed(r, 1))) serials.push(trimmed(r, 2));
  const count = Math.max(serials.length, plates.length);
  return Array.from({ length: count }, (_, i) => ({ serial: serials[i] ?? '', ...(plates[i] ? { plate: plates[i] } : {}) }));
}

export function shipmentFromX12(m: X12Message): Shipment | undefined {
  const { set, root } = m;
  if (set.type !== '856') return undefined;
  const levels = levelTree(root); const top = levels.find((x) => x.code === 'S')?.group; const places = [top, root].filter((x) => x !== undefined);
  const bsn = seg(root, 'BSN'); const st = partyGroup(places, 'ST', 'CN', 'MA', 'UC'); const plant = partyFromN1(st).id;
  const when = (...q: string[]): { date?: string; time?: string } => {
    for (const x of q) for (const p of places) { const d = segs(p, 'DTM').find((s) => trimmed(s, 1) === x); const date = dateAt(d, 2); if (date) return pick({ date, time: x12Time(trimmed(d, 3)) }); }
    return {};
  };
  const vehicle = (...kinds: string[]): string | undefined => (top ? segs(top, 'TD3') : []).filter((s) => kinds.includes(trimmed(s, 1))).map((s) => `${trimmed(s, 2)}${trimmed(s, 3)}`).find(Boolean);
  const td5 = top && segs(top, 'TD5')[0]; const fob = top && segs(top, 'FOB')[0]; const ca = partyFromN1(partyGroup(places, 'CA')); const out = when('011', '010'); const arrival = when('017', '371', '002', '067', '069');
  const documentNo = trimmed(bsn, 2); const note = refOf(top, 'PK');
  const shipment: Shipment = {
    kind: 'shipment', source: `X12 856 ${set.version}`, shipmentNo: documentNo, documentNo, documentFunction: { '01': '1', '03': '1', '05': '5', '04': '5' }[trimmed(bsn, 1)] ?? '9', documentDate: dateAt(bsn, 3) ?? m.interchange.date ?? '', documentTime: x12Time(trimmed(bsn, 4)) ?? '',
    despatchDate: out.date ?? '', despatchTime: out.time ?? '', ...sides(m, places, false), shipFrom: partyFromN1(partyGroup(places, 'SF', 'SU', 'SE')), shipTo: partyFromN1(st),
    carrier: { ...pick({ id: trimmed(td5, 3), name: trimmed(td5, 5) }), ...ca },
    ...pick({
      arrivalDate: arrival.date, arrivalTime: arrival.time, plant, unloadingPoint: refOf(st, 'DK') ?? refOf(top, 'DK'), trailerPlate: vehicle('TL', 'TF', 'CN', 'CV', 'FT'), truckPlate: vehicle('TR', 'TV'), incoterm: trimmed(fob, 4) === '01' ? trimmed(fob, 5) : undefined,
      grossKg: weightOf(top, 'G'), netKg: weightOf(top, 'N'), transportOrderNo: refOf(top, 'BM', 'AW'),
    }),
    items: [], packages: [],
  };

  /** Finds the item again when it is spread over several packages. */
  const itemAt = (level: number): { index: number; quantity: number } => {
    const g = levels[level]!.group; const up: Group[] = [];
    for (let p = levels[level]!.parent; p !== undefined; p = levels[p]!.parent) up.push(levels[p]!.group);
    const lin = seg(g, 'LIN'); const ids = products(lin, 2); const sn1 = seg(g, 'SN1'); const quantity = numberAt(sn1, 2) ?? 0;
    const prf = [g, ...up].map((x) => seg(x, 'PRF')).find((x) => x !== undefined);
    const itemNo = Number(trimmed(lin, 1) || trimmed(sn1, 1)) || 0;
    const item: ShipmentItem = {
      deliveryNoteNo: [g, ...up].map((x) => refOf(x, 'PK')).find(Boolean) ?? note ?? documentNo, itemNo, customerPart: customerPartOf(ids), quantity, unit: unitFromX12(trimmed(sn1, 3)),
      ...pick({ supplierPart: supplierPartOf(ids), description: descriptionOf(g), originCountry: ids.CH?.trim(), orderNo: trimmed(prf, 1) || ids.PO?.trim(), orderItem: trimmed(prf, 5) || ids.PL?.trim(), callOffNo: trimmed(prf, 2) || ids.RN?.trim(), batch: refOf(g, 'LT') ?? ids.LT?.trim(), pointOfUse: refOf(g, 'LF') }),
    };
    const packed = up.some((x) => ['T', 'P', 'Q'].includes(trimmed(seg(x, 'HL'), 3)));
    const index = packed ? shipment.items.findIndex((x) => x.customerPart === item.customerPart && x.deliveryNoteNo === item.deliveryNoteNo && x.orderNo === item.orderNo && (x.itemNo === itemNo || itemNo === 0)) : -1;
    if (index >= 0) { shipment.items[index]!.quantity = round3(shipment.items[index]!.quantity + quantity); return { index, quantity }; }
    return { index: shipment.items.push({ ...item, itemNo: itemNo || shipment.items.length + 1 }) - 1, quantity };
  };
  const childrenOf = (level: number): number[] => levels.flatMap((x, i) => (x.parent === level ? [i] : []));
  const walk = (level: number, container: HandlingUnit | undefined, item: number | undefined): void => {
    const { group: g, code } = levels[level]!; const kids = childrenOf(level); const target = container ? container.children : shipment.packages;
    if (code === 'I') {
      const { index, quantity } = itemAt(level); const { batch } = shipment.items[index]!;
      for (const c of groups(g, 'CLD')) {
        const cld = seg(c, 'CLD'); const own = marks(c); const count = Math.min(Math.max(numberAt(cld, 1) ?? 0, own.length), 100_000);
        for (let i = 0; i < count; i++) target.push({ kind: 'single', serial: own[i]?.serial ?? '', item: index, auxiliary: [], children: [], ...pick({ quantity: numberAt(cld, 2), packagingCustomer: trimmed(cld, 3), licencePlate: own[i]?.plate, batch }) });
      }
      if (container && kids.length === 0 && groups(g, 'CLD').length === 0) {
        if (container.item === undefined && container.children.length === 0) Object.assign(container, { item: index, quantity }, pick({ batch }));
        else {
          // A second part in the same package: it is a mixed one, the parts become its content.
          if (container.item !== undefined) { container.children.push({ kind: 'single', serial: '', item: container.item, auxiliary: [], children: [], ...pick({ quantity: container.quantity, batch: container.batch }) }); delete container.item; delete container.quantity; delete container.batch; container.kind = 'mixed'; }
          container.children.push({ kind: 'single', serial: '', item: index, quantity, auxiliary: [], children: [], ...pick({ batch }) });
        }
      }
      for (const k of kids) walk(k, container, index);
      return;
    }
    if (code === 'T' || code === 'P' || code === 'Q') {
      const own = marks(g); const td1 = segs(g, 'TD1')[0]; const packs = Math.max(own.length, item === undefined ? 1 : numberAt(td1, 2) ?? 1);
      const make = (i: number): HandlingUnit => ({ kind: 'single', serial: own[i]?.serial ?? '', auxiliary: [], children: [], ...pick({ licencePlate: own[i]?.plate, packagingCustomer: trimmed(td1, 1) || trimmed(seg(g, 'PO4'), 4), grossKg: weightOf(g, 'G'), netKg: weightOf(g, 'N') }) });
      if (item !== undefined) {
        // Structure 0002: the packages stand below their item.
        const each = numberAt(seg(g, 'SN1'), 2) ?? numberAt(seg(g, 'PO4'), 1) ?? round3(shipment.items[item]!.quantity / Math.max(1, childrenOf(levels[level]!.parent!).length * packs));
        for (let i = 0; i < Math.min(packs, 100_000); i++) target.push({ ...make(i), item, quantity: each });
        return;
      }
      const unit = make(0);
      target.push(unit);
      for (const k of kids) walk(k, unit, undefined);
      if (unit.children.length > 0 && unit.kind === 'single') unit.kind = new Set(singlesOf(unit.children).map((x) => shipment.items[x.item ?? -1]?.customerPart)).size > 1 ? 'mixed' : 'master' satisfies PackKind;
      return;
    }
    for (const k of kids) walk(k, container, item);
  };
  levels.forEach((x, i) => { if (x.parent === undefined) walk(i, undefined, undefined); });
  return shipment;
}

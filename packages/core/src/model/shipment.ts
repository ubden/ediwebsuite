/** Shipment to VDA 4913 and DESADV, and back. */
import { round3, toYYMMDD } from '../common.ts';
import type { Party } from '../common.ts';
import { ediNumber, groups, seg, segs, val } from '../edifact/index.ts';
import type { EdifactResult, Group, MessageInput, SegmentInput } from '../edifact/index.ts';
import { isoToVdaCountry, vdaCountryToIso } from '../vda/codes.ts';
import { fieldDate, fieldNumber, fieldText } from '../vda/engine.ts';
import type { VdaInput } from '../vda/engine.ts';
import type { VdaRecord, VdaTransmission } from '../vda/types.ts';
import { dateOf, day, description, minute, nad, partNumbers, partyFromNad, pick, references } from './edi-helpers.ts';
import type { AuxPackaging, HandlingUnit, PackKind, PackOwner, Shipment, ShipmentItem } from './types.ts';
import { unitFromVda, unitToVda } from './units.ts';

export const allUnits = (units: readonly HandlingUnit[]): HandlingUnit[] => units.flatMap((u) => [u, ...allUnits(u.children)]);
export const singlesOf = (units: readonly HandlingUnit[]): HandlingUnit[] => allUnits(units).filter((u) => u.kind === 'single');
/** Physical packages including the loading unit itself, without lids and trays. */
export const packageCount = (s: Pick<Shipment, 'packages'>): number => allUnits(s.packages).length;

/** Quantity packed per shipment item. */
export function packedQuantities(s: Pick<Shipment, 'items' | 'packages'>): number[] {
  const sums = s.items.map(() => 0);
  for (const u of singlesOf(s.packages)) if (u.item !== undefined && sums[u.item] !== undefined) sums[u.item] = round3(sums[u.item]! + (u.quantity ?? 0));
  return sums;
}

/** Same packages of one item in a row: same packaging, quantity and batch. */
export interface PackGroup { units: HandlingUnit[]; first: HandlingUnit }
export function sameKind(units: readonly HandlingUnit[]): PackGroup[] {
  const map = new Map<string, PackGroup>();
  for (const u of units) {
    const key = JSON.stringify([u.item, u.packagingCustomer, u.packagingSupplier, u.quantity, u.batch, u.owner, u.auxiliary]);
    const g = map.get(key);
    if (g) g.units.push(u); else map.set(key, { units: [u], first: u });
  }
  return [...map.values()];
}

/** Splits serial numbers into unbroken runs, because a from-to pair must not name packages that do not exist. */
export function serialRuns(units: readonly HandlingUnit[]): HandlingUnit[][] {
  const out: HandlingUnit[][] = [];
  let last: string | undefined;
  for (const u of units) {
    const next = last !== undefined && /^\d+$/.test(last) && /^\d+$/.test(u.serial) && last.length === u.serial.length && BigInt(u.serial) === BigInt(last) + 1n;
    if (next) out.at(-1)!.push(u); else out.push([u]);
    last = u.serial;
  }
  return out;
}

// ------------------------------------------------------------ VDA 4913

const ownerKey: Record<PackOwner, string> = { customer: 'K', supplier: 'L', third: 'D', 'one-way': '' };
const kg = (n: number | undefined): number | undefined => (n === undefined ? undefined : Math.max(n > 0 ? 1 : 0, Math.round(n)));

export function shipmentToVda4913(s: Shipment, o: { transmissionOld: number; transmissionNew: number }): VdaInput[] {
  const out: VdaInput[] = [
    { id: '711', values: { customerNo: s.customer.id, supplierNo: s.supplier.id, transmissionOld: o.transmissionOld, transmissionNew: o.transmissionNew, transmissionDate: toYYMMDD(s.documentDate), carrierNo: s.carrier.id?.slice(0, 9) } },
    { id: '712', values: {
      shipmentNo: s.shipmentNo, supplierPlant: s.shipFrom.id && s.shipFrom.id.length <= 3 ? s.shipFrom.id : undefined, carrierName: s.carrier.name?.slice(0, 14) ?? s.carrier.id?.slice(0, 14), handoverDate: toYYMMDD(s.despatchDate),
      handoverTime: s.despatchTime.replace(':', ''), grossWeight: kg(s.grossKg), netWeight: kg(s.netKg), freightTerms: s.freightTerms, packageCount: packageCount(s),
      transportPartner: s.carrier.id, meansKey: s.meansKey ?? '01', meansNo: [s.truckPlate, s.trailerPlate].filter(Boolean).join(' / ').slice(0, 25),
      arrivalDate: s.arrivalDate ? toYYMMDD(s.arrivalDate) : undefined, arrivalTime: s.arrivalTime?.replace(':', '') } },
  ];
  const done = new Set<HandlingUnit>();
  const notes = [...new Set(s.items.map((i) => i.deliveryNoteNo))];
  for (const note of notes) {
    const items = s.items.map((item, index) => ({ item, index })).filter((x) => x.item.deliveryNoteNo === note);
    const first = items[0]!.item;
    out.push({ id: '713', values: {
      deliveryNoteNo: note, despatchDate: toYYMMDD(s.despatchDate), unloadingPoint: s.unloadingPoint, despatchType: s.despatchType ?? '03', orderNo: first.orderNo, plant: s.plant, storageLocation: first.storageLocation,
      supplierNo: s.supplier.id, pointOfUse: first.pointOfUse, callOffNo: first.callOffNo && first.callOffNo.length <= 4 ? first.callOffNo : undefined } });
    for (const { item, index } of items) {
      out.push({ id: '714', values: {
        customerPart: item.customerPart, supplierPart: item.supplierPart, originCountry: item.originCountry ? isoToVdaCountry[item.originCountry] ?? '000' : undefined, quantity: item.quantity, unit: unitToVda(item.unit),
        itemNo: item.itemNo, batch: item.batch, usage: item.usage ?? 'S', preference: item.preference ?? 'X' } });
      const pack = (label: string, units: HandlingUnit[], count: number, aux?: AuxPackaging): void => {
        const u = units[0]!;
        const from = u.serial; const to = units.at(-1)!.serial;
        const p = aux ? { packagingCustomer: aux.customer, packagingSupplier: aux.supplier, owner: aux.owner } : u;
        const kind = p.owner === 'one-way' ? 'E' : p.owner ? 'M' : undefined;
        out.push({ id: '715', values: {
          packagingCustomer: p.packagingCustomer, packagingSupplier: p.packagingSupplier, packageCount: count, itemNo: item.itemNo, fillQuantity: label === 'S' ? u.quantity : 0,
          packageFrom: aux ? undefined : from, packageTo: aux || label !== 'S' ? undefined : to, length: aux ? undefined : u.lengthMm, width: aux ? undefined : u.widthMm, height: aux ? undefined : u.heightMm,
          labelKey: label, packagingKind: kind, owner: p.owner ? ownerKey[p.owner] : undefined } });
      };
      const extras = (u: HandlingUnit, times: number): void => { for (const a of u.auxiliary) pack('', [u], a.count * times, a); };
      const singles = (units: readonly HandlingUnit[]): void => {
        for (const g of sameKind(units.filter((u) => u.kind === 'single' && u.item === index))) {
          for (const run of serialRuns(g.units)) pack('S', run, run.length);
          extras(g.first, g.units.length);
        }
      };
      const container = (u: HandlingUnit): void => {
        const inside = allUnits(u.children);
        if (!inside.some((x) => x.kind === 'single' && x.item === index)) return;
        // Every further item in a mixed unit repeats the unit with the count 0.
        pack(u.kind === 'mixed' ? 'G' : 'M', [u], done.has(u) ? 0 : 1);
        if (!done.has(u)) extras(u, 1);
        done.add(u);
        singles(inside);
      };
      if (item.text) out.push({ id: '716', values: { text1: item.text.slice(0, 40), text2: item.text.slice(40, 80), text3: item.text.slice(80, 120) } });
      for (const u of s.packages) if (u.kind !== 'single') container(u);
      singles(s.packages);
    }
  }
  return out;
}

const kindOfLabel: Record<string, PackKind> = { S: 'single', M: 'master', G: 'mixed' };

function countUp(from: string, n: number): string {
  return /^\d+$/.test(from) ? (BigInt(from) + BigInt(n)).toString().padStart(from.length, '0') : n === 0 ? from : '';
}

export function shipmentFromVda(t: VdaTransmission): Shipment[] {
  if (t.message !== '4913') return [];
  const h = t.header;
  const s = (r: VdaRecord | undefined, key: string): string | undefined => (r ? fieldText(r, key)?.trim() || undefined : undefined);
  const time = (v: string | undefined): string => (/^\d{4}$/.test(v ?? '') ? `${v!.slice(0, 2)}:${v!.slice(2)}` : '');
  const date = (h && fieldDate(h, 'transmissionDate')) ?? '';
  return t.body.filter((r) => r.id === '712').map((r): Shipment => {
    const notes = r.children.filter((c) => c.id === '713');
    const n0 = notes[0];
    const shipment: Shipment = {
      kind: 'shipment', source: 'VDA 4913', shipmentNo: s(r, 'shipmentNo') ?? '', documentDate: date, documentTime: '', despatchDate: fieldDate(r, 'handoverDate') ?? date, despatchTime: time(r.values.handoverTime),
      customer: pick({ id: s(h, 'customerNo') }), supplier: pick({ id: s(h, 'supplierNo') }), shipFrom: pick({ id: s(r, 'supplierPlant') }), shipTo: pick({ id: s(n0, 'plant') }),
      carrier: pick({ name: s(r, 'carrierName'), id: s(r, 'transportPartner') ?? s(h, 'carrierNo') }),
      ...pick({
        plant: s(n0, 'plant'), unloadingPoint: s(n0, 'unloadingPoint'), meansKey: s(r, 'meansKey'), truckPlate: s(r, 'meansNo'), freightTerms: s(r, 'freightTerms'), despatchType: s(n0, 'despatchType'),
        grossKg: fieldNumber(r, 'grossWeight'), netKg: fieldNumber(r, 'netWeight') || undefined, arrivalDate: fieldDate(r, 'arrivalDate'),
        arrivalTime: r.values.arrivalDate && r.values.arrivalDate !== '000000' ? time(r.values.arrivalTime) : undefined,
      }),
      items: [], packages: [],
    };
    const containers = new Map<string, HandlingUnit>();
    for (const n of notes) for (const p of n.children.filter((c) => c.id === '714')) {
      const index = shipment.items.length;
      const country = vdaCountryToIso[p.values.originCountry ?? ''];
      shipment.items.push({
        deliveryNoteNo: s(n, 'deliveryNoteNo') ?? '', itemNo: fieldNumber(p, 'itemNo') ?? index + 1, customerPart: fieldText(p, 'customerPart') ?? '', quantity: fieldNumber(p, 'quantity') ?? 0, unit: unitFromVda(p.values.unit),
        ...pick({
          supplierPart: s(p, 'supplierPart'), originCountry: country, orderNo: s(n, 'orderNo'), callOffNo: s(n, 'callOffNo'), batch: s(p, 'batch'), pointOfUse: s(n, 'pointOfUse'), storageLocation: s(n, 'storageLocation'),
          usage: s(p, 'usage'), preference: s(p, 'preference'), text: p.children.filter((c) => c.id === '716').flatMap((c) => ['text1', 'text2', 'text3'].map((k) => fieldText(c, k) ?? '')).join(' ').trim(),
        }),
      });
      let box: HandlingUnit | undefined; let last: HandlingUnit[] = [];
      for (const k of p.children.filter((c) => c.id === '715')) {
        const count = fieldNumber(k, 'packageCount') ?? 0;
        const kind = kindOfLabel[k.values.labelKey ?? ''];
        const owner: PackOwner | undefined = k.values.packagingKind === 'E' ? 'one-way' : k.values.owner === 'K' ? 'customer' : k.values.owner === 'L' ? 'supplier' : k.values.owner === 'D' ? 'third' : undefined;
        const packaging = pick({ packagingCustomer: s(k, 'packagingCustomer'), packagingSupplier: s(k, 'packagingSupplier'), owner });
        const from = s(k, 'packageFrom') ?? '';
        if (!kind) {
          const aux: AuxPackaging = { count, ...pick({ customer: s(k, 'packagingCustomer'), supplier: s(k, 'packagingSupplier'), owner }) };
          const target = last.length > 0 ? last : box ? [box] : [];
          if (target.length > 0) { const each = count / target.length; for (const u of target) u.auxiliary.push({ ...aux, count: Number.isInteger(each) ? each : count }); }
          continue;
        }
        if (kind !== 'single') {
          const known = count === 0 ? containers.get(from) : undefined;
          for (let i = 0; i < Math.max(1, count) && !known; i++) {
            box = { kind, serial: countUp(from, i), auxiliary: [], children: [], ...packaging };
            containers.set(box.serial, box);
            shipment.packages.push(box);
          }
          if (known) box = known;
          last = [];
          continue;
        }
        last = Array.from({ length: Math.min(count, 100_000) }, (_, i): HandlingUnit => ({
          kind, serial: countUp(from, i), item: index, auxiliary: [], children: [], ...packaging,
          ...pick({ quantity: fieldNumber(k, 'fillQuantity'), batch: s(p, 'batch'), lengthMm: fieldNumber(k, 'length') || undefined, widthMm: fieldNumber(k, 'width') || undefined, heightMm: fieldNumber(k, 'height') || undefined }),
        }));
        (box?.children ?? shipment.packages).push(...last);
      }
    }
    return shipment;
  });
}

// ------------------------------------------------------------ DESADV

export type DesadvRelease = '96A' | '07A' | '20B';
export interface DesadvOptions {
  release: DesadvRelease;
  association?: string;
  /** LOC qualifiers, partners disagree on them. */
  unloadingLoc?: string;
  pointOfUseLoc?: string;
  /** Agency code for party and packaging numbers, 92 = given by the customer. */
  agency?: string;
}

const labelType: Record<PackKind, string> = { single: '1J', mixed: '5J', master: '6J' };
const termsCode: Record<PackOwner, string> = { customer: 'AAC', supplier: 'AAD', third: 'AAE', 'one-way': 'AAA' };
const inFives = <T>(list: readonly T[]): T[][] => Array.from({ length: Math.ceil(list.length / 5) }, (_, i) => list.slice(i * 5, i * 5 + 5));

export function shipmentToDesadv(s: Shipment, o: DesadvOptions): MessageInput {
  const agency = o.agency ?? '92';
  const old = o.release === '96A';
  const out: SegmentInput[] = [
    ['BGM', '351', s.documentNo ?? s.shipmentNo, s.documentFunction ?? '9'], minute('137', s.documentDate, s.documentTime), minute('11', s.despatchDate, s.despatchTime),
  ];
  if (s.arrivalDate) out.push(minute('132', s.arrivalDate, s.arrivalTime || '00:00'));
  if (s.grossKg !== undefined) out.push(['MEA', 'AAX', 'AAD', ['KGM', s.grossKg]]);
  if (s.netKg !== undefined) out.push(['MEA', 'AAX', 'AAL', ['KGM', s.netKg]]);
  out.push(['RFF', ['CRN', s.shipmentNo]]);
  if (s.transportOrderNo) out.push(['RFF', ['AAO', s.transportOrderNo]]);
  const party = (role: string, p: Party): void => {
    out.push(nad(role, p, agency));
    if (role === 'ST' && s.unloadingPoint) out.push(['LOC', o.unloadingLoc ?? '11', [s.unloadingPoint, undefined, agency]]);
    if (p.duns) out.push(['RFF', ['ANK', p.duns]]);
  };
  party('BY', s.customer); party('SE', s.supplier); party('SF', s.shipFrom); party('ST', { ...s.shipTo, ...pick({ id: s.plant ?? s.shipTo.id }) });
  if (s.carrier.id || s.carrier.name) party('FW', s.carrier);
  if (s.incoterm) out.push(['TOD', '6', undefined, s.incoterm]);
  out.push(['TDT', '12', undefined, '30', undefined, s.carrier.id || s.carrier.name ? [s.carrier.id, undefined, s.carrier.id ? agency : undefined, s.carrier.name?.slice(0, 35)] : undefined, undefined, undefined,
    s.truckPlate ? [undefined, undefined, undefined, s.truckPlate] : undefined]);
  if (s.trailerPlate) out.push(['EQD', 'TE', s.trailerPlate]);

  let level = 0;
  const pac = (count: number, customer: string | undefined, supplier: string | undefined, owner: PackOwner | undefined, main: boolean): void => {
    out.push(['PAC', String(count), old ? undefined : [undefined, main ? '35' : '37', owner ? termsCode[owner] : undefined], customer ? [customer, undefined, agency] : supplier ? [supplier, undefined, '91'] : undefined]);
  };
  const labels = (kind: PackKind, units: readonly HandlingUnit[]): void => {
    if (!units.some((u) => u.serial || u.licencePlate)) return;
    out.push(['PCI', '17', undefined, undefined, [labelType[kind], undefined, '5']]);
    for (const five of inFives(units)) out.push(['GIN', 'ML', ...five.map((u) => [u.serial, u.licencePlate])]);
  };
  const extras = (u: HandlingUnit, times: number): void => { for (const a of u.auxiliary) pac(a.count * times, a.customer, a.supplier, a.owner, false); };
  const total = packedQuantities(s);
  const itemLine = (index: number, quantity: number, batch: string | undefined): void => {
    const i = s.items[index]!;
    out.push(['LIN', undefined, undefined, [i.customerPart, 'IN']]);
    if (i.supplierPart || batch) out.push(['PIA', '1', ...[i.supplierPart ? [i.supplierPart, 'SA'] : undefined, batch ? [batch, 'NB'] : undefined].filter((x) => x !== undefined)]);
    if (i.description) out.push(['IMD', 'F', undefined, [undefined, undefined, undefined, i.description.slice(0, 35)]]);
    out.push(['QTY', ['12', i.quantity, i.unit]]);
    if (quantity !== i.quantity || total[index] !== i.quantity) out.push(['QTY', ['11', quantity, i.unit]]);
    if (i.originCountry) out.push(['ALI', i.originCountry]);
    out.push(['RFF', ['AAU', i.deliveryNoteNo, String(i.itemNo)]], day('171', s.despatchDate));
    if (i.orderNo) out.push(['RFF', ['ON', i.orderNo, i.orderItem]]);
    if (i.callOffNo) out.push(['RFF', ['AAN', i.callOffNo]]);
    if (i.pointOfUse) out.push(['LOC', o.pointOfUseLoc ?? '159', [i.pointOfUse, undefined, agency]]);
  };
  const inner = (g: PackGroup, parent: number | undefined): void => {
    const u = g.first;
    out.push(['CPS', String(++level), parent, parent === undefined ? '4' : '1']);
    pac(g.units.length, u.packagingCustomer, u.packagingSupplier, u.owner, true);
    if (u.grossKg !== undefined) out.push(['MEA', 'AAY', 'AAB', ['KGM', u.grossKg]]);
    if (u.quantity !== undefined) out.push(['QTY', ['52', u.quantity, s.items[u.item ?? 0]?.unit]]);
    labels('single', g.units);
    extras(u, g.units.length);
    if (u.item !== undefined) itemLine(u.item, round3(g.units.reduce((n, x) => n + (x.quantity ?? 0), 0)), u.batch ?? s.items[u.item]?.batch);
  };
  // Outside before inside, main packaging before lids and trays.
  for (const u of s.packages.filter((x) => x.kind !== 'single')) {
    const inside = singlesOf(u.children);
    out.push(['CPS', String(++level), undefined, '3']);
    const parent = level;
    pac(1, u.packagingCustomer, u.packagingSupplier, u.owner, true);
    if (u.grossKg !== undefined) out.push(['MEA', 'AAZ', 'AAB', ['KGM', u.grossKg]]);
    out.push(['QTY', ['189', inside.length, 'PCE']]);
    labels(u.kind, [u]);
    if (u.serial) for (const five of inFives(inside.filter((x) => x.serial))) out.push(['GIN', 'AW', ...five.map((x) => [x.serial, x.licencePlate])]);
    extras(u, 1);
    for (const g of sameKind(inside)) inner(g, parent);
  }
  for (const g of sameKind(s.packages.filter((x) => x.kind === 'single'))) inner(g, undefined);
  const association = o.association ?? (old ? undefined : o.release === '20B' ? 'GAVF30' : 'GAVF26');
  return { type: 'DESADV', release: o.release, segments: out, ...(association ? { association } : {}) };
}

const kindOfMark: Record<string, PackKind> = { '1J': 'single', '5J': 'mixed', '6J': 'master', S: 'single', G: 'mixed', M: 'master' };
const ownerOfTerms: Record<string, PackOwner> = { AAC: 'customer', AAD: 'supplier', AAE: 'third', AAA: 'one-way', AAB: 'one-way' };

export function shipmentFromEdifact(m: EdifactResult['messages'][number], o: { unloadingLoc?: string; pointOfUseLoc?: string } = {}): Shipment | undefined {
  const { message, root, interchange } = m;
  if (message.type !== 'DESADV') return undefined;
  const party = (...roles: string[]): { party: Party; group?: Group } => {
    for (const r of roles) { const g = groups(root, 'NAD', r)[0]; if (g) return { party: partyFromNad(g), group: g }; }
    return { party: {} };
  };
  const dates = segs(root, 'DTM');
  const at = (...q: string[]): { date?: string; time?: string } => { const p = dateOf(dates, ...q); return p ? { date: p.from, ...(p.time ? { time: p.time } : {}) } : {}; };
  const doc = at('137'); const out = at('11', '10', '137'); const arrival = at('132', '2', '17', '191');
  const refs = references(root);
  const mea = (g: Group, ...codes: string[]): number | undefined => {
    const x = segs(g, 'MEA').find((s) => codes.includes(val(s, 2, 1)) || (val(s, 2, 1) === '' && codes.includes(val(s, 1))));
    return x && ediNumber(val(x, 3, 2));
  };
  const st = party('ST', 'CN', 'DP');
  const loc = (g: Group | undefined, q: string): string | undefined => (g ? segs(g, 'LOC', q)[0] ?? (groups(g, 'LOC', q)[0] && seg(groups(g, 'LOC', q)[0]!, 'LOC')) : undefined)?.elements[1]?.[0]?.trim() || undefined;
  const tdt = groups(root, 'TDT')[0]; const t = tdt && seg(tdt, 'TDT');
  const tod = groups(root, 'TOD')[0];
  const carrier = party('FW', 'CA').party;
  const shipment: Shipment = {
    kind: 'shipment', source: `DESADV ${message.version}.${message.release}`, shipmentNo: refs.CRN?.no ?? refs.SRN?.no ?? val(seg(root, 'BGM'), 2), documentNo: val(seg(root, 'BGM'), 2),
    documentDate: doc.date ?? interchange.date ?? '', documentTime: doc.time ?? '', despatchDate: out.date ?? '', despatchTime: out.time ?? '',
    customer: groups(root, 'NAD', 'BY')[0] ? party('BY').party : pick({ id: interchange.recipient.id }), supplier: groups(root, 'NAD', 'SE')[0] || groups(root, 'NAD', 'SU')[0] ? party('SE', 'SU').party : pick({ id: interchange.sender.id }),
    shipFrom: party('SF', 'SE', 'SU').party, shipTo: st.party,
    carrier: { ...pick({ id: val(t, 5, 1), name: val(t, 5, 4) }), ...carrier },
    ...pick({
      documentFunction: val(seg(root, 'BGM'), 3), arrivalDate: arrival.date, arrivalTime: arrival.time, plant: st.party.id, unloadingPoint: loc(st.group, o.unloadingLoc ?? '11') ?? loc(st.group, '7'),
      truckPlate: val(t, 8, 4) || val(t, 8, 1), trailerPlate: groups(root, 'EQD').map((g) => val(seg(g, 'EQD'), 2, 1)).find(Boolean), incoterm: tod && (val(seg(tod, 'TOD'), 3, 1) || val(seg(tod, 'TOD'), 3, 4)),
      grossKg: mea(root, 'AAD', 'G', 'AAB'), netKg: mea(root, 'AAL', 'AAC', 'N'), transportOrderNo: refs.AAO?.no,
    }),
    items: [], packages: [],
  };
  const byLevel = new Map<string, HandlingUnit>(); const byChild = new Map<string, HandlingUnit>();
  for (const cps of groups(root, 'CPS')) {
    const c = seg(cps, 'CPS');
    const isPlate = (x: string): boolean => /^\d{0,2}J/.test(x) || x.length > 9;
    const first: { kind?: PackKind; units: HandlingUnit[] } = { units: [] };
    const auxiliary: AuxPackaging[] = [];
    const childSerials: string[] = [];
    for (const g of groups(cps, 'PAC')) {
      const p = seg(g, 'PAC');
      const count = ediNumber(val(p, 1)) ?? 1;
      const owner = ownerOfTerms[val(p, 2, 3)];
      const byCustomer = val(p, 3, 3) !== '91';
      const type = val(p, 3, 1) || undefined;
      if (val(p, 2, 2) === '37') { auxiliary.push({ count, ...pick({ [byCustomer ? 'customer' : 'supplier']: type, owner }) }); continue; }
      const marks = groups(g, 'PCI');
      const mark = marks.map((x) => kindOfMark[val(seg(x, 'PCI'), 4, 1)]).find(Boolean);
      const kind: PackKind = mark ?? (val(c, 3) === '3' && groups(cps, 'LIN').length === 0 ? 'master' : 'single');
      const gin = marks.flatMap((x) => [...segs(x, 'GIN'), ...groups(x, 'GIN').flatMap((y) => segs(y, 'GIN'))]);
      const gir = marks.flatMap((x) => [...segs(x, 'GIR'), ...groups(x, 'GIR').flatMap((y) => segs(y, 'GIR'))]);
      const own: { serial: string; plate?: string }[] = [];
      for (const s of gin) for (let e = 2; e <= 6; e++) {
        const a = val(s, e, 1); const b = val(s, e, 2);
        if (a === '') continue;
        if (val(s, 1) === 'AW') { childSerials.push(a); continue; }
        if (b === '' || isPlate(b)) own.push({ serial: a, ...(b ? { plate: b } : {}) });
        else { // from-to pair
          const n = /^\d+$/.test(a) && /^\d+$/.test(b) ? Math.min(Number(BigInt(b) - BigInt(a)), 100_000) : 0;
          for (let i = 0; i <= n; i++) own.push({ serial: countUp(a, i) });
        }
      }
      for (const s of gir) for (let e = 2; e <= 6; e++) if (val(s, e, 2) === 'ML' && val(s, e, 1)) own.push({ serial: val(s, e, 1) });
      const quantity = ediNumber(val(segs(g, 'QTY', '52')[0], 1, 2));
      const gross = mea(g, 'AAB', 'G', 'AAD');
      for (let i = 0; i < Math.min(Math.max(count, own.length), 100_000); i++) {
        const x = own[i];
        first.units.push({
          kind, serial: x?.serial ?? '', auxiliary: [], children: [],
          ...pick({ licencePlate: x?.plate, [byCustomer ? 'packagingCustomer' : 'packagingSupplier']: type, owner, grossKg: gross, quantity: kind === 'single' ? quantity : undefined }),
        });
      }
      first.kind ??= kind;
    }
    for (const a of auxiliary) for (const u of first.units) u.auxiliary.push({ ...a, count: Number.isInteger(a.count / first.units.length) ? a.count / first.units.length : a.count });
    const parent = byLevel.get(val(c, 2)) ?? first.units.map((u) => byChild.get(u.serial)).find(Boolean);
    (parent ? parent.children : shipment.packages).push(...first.units);
    if (first.units[0]) byLevel.set(val(c, 1), first.units[0]);
    for (const x of childSerials) if (first.units[0]) byChild.set(x, first.units[0]);

    for (const line of groups(cps, 'LIN')) {
      const parts = partNumbers(seg(line, 'LIN'), segs(line, 'PIA'));
      const r = references(line);
      const qty = (code: string): number | undefined => ediNumber(val(segs(line, 'QTY', code)[0], 1, 2));
      const here = qty('11') ?? qty('12') ?? 0; const all = qty('12') ?? here;
      const note = (r.AAU ?? r.DQ ?? r.AAK)?.no ?? shipment.documentNo ?? '';
      const noteItem = Number((r.AAU ?? r.DQ ?? r.AAK)?.line || val(seg(line, 'LIN'), 1)) || undefined;
      const item: ShipmentItem = {
        deliveryNoteNo: note, itemNo: noteItem ?? shipment.items.length + 1, customerPart: parts.customer ?? '', quantity: all, unit: val(segs(line, 'QTY')[0], 1, 3) || 'PCE',
        ...pick({
          supplierPart: parts.supplier, batch: parts.batch, description: description(line), originCountry: val(seg(line, 'ALI'), 1), orderNo: r.ON?.no, orderItem: r.ON?.line, callOffNo: r.AAN?.no,
          pointOfUse: loc(line, o.pointOfUseLoc ?? '159'),
        }),
      };
      let index = shipment.items.findIndex((x) => x.deliveryNoteNo === item.deliveryNoteNo && x.itemNo === item.itemNo && x.customerPart === item.customerPart);
      if (index < 0) { index = shipment.items.push(item) - 1; }
      else if (qty('11') === undefined) shipment.items[index]!.quantity = round3(shipment.items[index]!.quantity + here);
      const free = first.units.filter((u) => u.kind === 'single' && u.item === undefined);
      for (const u of free) { u.item = index; if (u.quantity === undefined && free.length === 1) u.quantity = here; if (item.batch) u.batch = item.batch; }
    }
  }
  return shipment;
}

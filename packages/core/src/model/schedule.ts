/** Call-offs: VDA 4905, 4915, 4916, DELFOR and DELJIT to DemandSchedule, and back to 4905 and DELFOR. */
import { addDays, monthRange, toYYMMDD } from '../common.ts';
import type { Issue, Party, WeekRule } from '../common.ts';
import { ediNumber, flat, groups, isGroup, seg, segs, val } from '../edifact/index.ts';
import type { EdifactResult, Group, MessageInput, Segment, SegmentInput } from '../edifact/index.ts';
import { ediPeriod } from '../edifact/engine.ts';
import { fieldDate, fieldNumber, fieldText, scheduleSlots } from '../vda/engine.ts';
import type { ScheduleSlot, VdaInput } from '../vda/engine.ts';
import type { VdaRecord, VdaTransmission } from '../vda/types.ts';
import { dateOf, day, description, freeText, nad, partNumbers, partyFromNad, pick, references } from './edi-helpers.ts';
import type { Demand, DemandSchedule, DemandType, ScheduleItem } from './types.ts';
import { unitFromVda, unitToVda } from './units.ts';

const emptyItem = (customerPart: string): ScheduleItem => ({ customerPart, unit: 'PCE', receipts: [], releases: [], packaging: [], texts: [], demands: [], dateBasis: 'delivery' });

const children = (r: VdaRecord, id: string): VdaRecord[] => r.children.filter((c) => c.id === id);
const text = (r: VdaRecord): string[] => ['text1', 'text2', 'text3'].map((k) => fieldText(r, k)?.trim() ?? '').filter(Boolean);
const headerParties = (t: VdaTransmission): { customer: Party; supplier: Party } => ({
  customer: pick({ id: t.header ? fieldText(t.header, 'customerNo')?.trim() : undefined }), supplier: pick({ id: t.header ? fieldText(t.header, 'supplierNo')?.trim() : undefined }),
});

/** A demand that cannot be read must not disappear in silence. */
const lost = (severity: Issue['severity'], part: string, line: number, value: string, dec: string): Issue => ({ severity, code: 'doc.demand-lost', line, params: { part: part.trim(), value, dec } });

function vdaDemands(slots: ScheduleSlot[], normal: DemandType, part: string, issues: Issue[] | undefined): Demand[] {
  const demands = slots.filter((s) => !['end', 'none', 'switch'].includes(s.code ?? ''));
  issues?.push(...demands.filter((s) => s.bad).map((s) => lost('error', part, s.line, s.raw, '37')));
  return demands.filter((s) => !s.bad).map((s) => {
    const type: DemandType = s.code === 'backlog' ? 'backlog' : s.code === 'immediate' ? 'immediate' : s.code === 'rest' ? 'rest' : normal;
    return { type, period: s.code ? 'none' : s.period, quantity: s.quantity, raw: s.raw, ...pick({ from: s.from, to: s.to, time: s.time }) };
  });
}

export function scheduleFromVda(t: VdaTransmission, weekRule: WeekRule = 'iso', issues?: Issue[]): DemandSchedule | undefined {
  if (t.message !== '4905' && t.message !== '4915' && t.message !== '4916') return undefined;
  const h = t.header;
  const resetDate = h ? fieldDate(h, 'cumResetDate') : undefined;
  const base = {
    kind: 'schedule' as const, source: `VDA ${t.message}`, ...headerParties(t),
    ...pick({
      date: h ? fieldDate(h, 'transmissionDate') : undefined, transmissionNo: h?.values.transmissionNew, transmissionNoOld: h?.values.transmissionOld,
    }),
  };
  if (t.message === '4916') return { ...base, scope: 'sequence', replaces: 'period', items: sequenceItems(t, issues) };
  const long = t.message === '4905';
  const items = t.body.filter((r) => r.id === (long ? '512' : '552')).map((r): ScheduleItem => {
    const item: ScheduleItem = {
      ...emptyItem(fieldText(r, 'customerPart') ?? ''),
      ...pick({
        plant: fieldText(r, 'plant')?.trim(), unloadingPoint: fieldText(r, 'unloadingPoint')?.trim(), storageLocation: fieldText(r, 'storageLocation')?.trim(),
        supplierPart: fieldText(r, 'supplierPart')?.trim(), orderNo: fieldText(r, 'orderNo')?.trim(), callOffNo: r.values.callOffNo, callOffDate: fieldDate(r, 'callOffDate'),
        callOffNoOld: r.values.callOffNoOld, callOffDateOld: fieldDate(r, 'callOffDateOld'), pointOfUse: fieldText(r, 'pointOfUse')?.trim(), cumResetDate: resetDate,
        horizonEnd: fieldDate(r, 'horizonDate'),
      }),
      unit: unitFromVda(r.values.unit), dateBasis: r.values.dateKey === 'V' ? 'despatch' : 'delivery',
      texts: children(r, long ? '518' : '557').flatMap(text),
      packaging: children(r, long ? '517' : '556').map((p) => pick({ customer: fieldText(p, 'packagingCustomer')?.trim(), supplier: fieldText(p, 'packagingSupplier')?.trim(), capacity: fieldNumber(p, 'capacity') })),
    };
    const receipts = children(r, long ? '513' : '553')[0];
    if (receipts) {
      const cum = fieldNumber(receipts, 'cumReceived');
      if (cum !== undefined) item.cumReceived = cum;
      if (long) {
        const date = fieldDate(receipts, 'lastReceiptDate'); const quantity = fieldNumber(receipts, 'lastReceiptQty') ?? 0;
        if (date || quantity > 0) item.receipts.push({ quantity, ...pick({ date, deliveryNoteNo: receipts.values.lastDeliveryNote, deliveryNoteDate: fieldDate(receipts, 'lastDeliveryNoteDate') }) });
      } else {
        for (const n of [1, 2, 3]) {
          const quantity = fieldNumber(receipts, `receiptQty${n}`) ?? 0;
          if (quantity === 0) continue;
          item.receipts.push({
            quantity, ...pick({ date: fieldDate(receipts, `receiptDate${n}`), deliveryNoteNo: receipts.values[`receiptNote${n}`], deliveryNoteDate: fieldDate(receipts, `receiptNoteDate${n}`) }),
            ...(receipts.values[`receiptStatus${n}`] === 'P' ? { inTransit: true } : {}),
          });
        }
      }
    }
    const extra = children(r, long ? '515' : '555')[0];
    if (extra) {
      const cumAtReset = fieldNumber(extra, 'cumAtReset');
      if (cumAtReset) item.cumAtReset = cumAtReset;
      if (long) {
        for (const [kind, k] of [['production', 'prodRelease'], ['material', 'matRelease']] as const) {
          const release = pick({ from: fieldDate(extra, `${k}From`), to: fieldDate(extra, `${k}To`), cumulative: fieldNumber(extra, `${k}Cum`) });
          if (release.to) item.releases.push({ kind, ...release });
        }
        Object.assign(item, pick({ horizonEnd: fieldDate(extra, 'horizonEnd'), pointOfUse: fieldText(extra, 'pointOfUse')?.trim() }));
      }
    }
    item.demands = vdaDemands(scheduleSlots(r, weekRule), long ? 'agreement' : 'firm', item.customerPart, issues);
    return item;
  });
  return { ...base, scope: long ? 'long-term' : 'short-term', replaces: long ? 'all' : 'period', items };
}

/** One item per part and unloading point, one demand per vehicle. */
function sequenceItems(t: VdaTransmission, issues: Issue[] | undefined): ScheduleItem[] {
  const items = new Map<string, ScheduleItem>();
  for (const v of t.body.filter((r) => r.id === '662')) {
    for (const p of children(v, '664')) {
      const customerPart = fieldText(p, 'customerPart') ?? '';
      if (p.values.quantity && fieldNumber(p, 'quantity') === undefined) { issues?.push(lost('error', customerPart, p.line, p.values.quantity, '37')); continue; }
      const unloadingPoint = (fieldText(p, 'unloadingPoint') ?? fieldText(v, 'unloadingPoint'))?.trim();
      const pointOfUse = (fieldText(p, 'pointOfUse') ?? fieldText(v, 'pointOfUse'))?.trim();
      const plant = fieldText(v, 'plant')?.trim();
      const key = JSON.stringify([plant, unloadingPoint, pointOfUse, customerPart]);
      let item = items.get(key);
      if (!item) { item = { ...emptyItem(customerPart), unit: unitFromVda(p.values.unit), ...pick({ plant, unloadingPoint, pointOfUse }) }; items.set(key, item); }
      const from = fieldDate(p, 'callOffDate') ?? fieldDate(v, 'callOffDate') ?? fieldDate(v, 'areaDate');
      const time = (p.values.callOffTime && p.values.callOffTime !== '0000' ? p.values.callOffTime : v.values.callOffTime) ?? '';
      item.demands.push({
        type: ['P', 'T'].includes(p.values.dateKey || v.values.dateKey || '') ? 'planning' : 'firm', period: from ? 'day' : 'none', quantity: fieldNumber(p, 'quantity') ?? 0,
        ...pick({ from, to: from, time: /^\d{4}$/.test(time) ? `${time.slice(0, 2)}:${time.slice(2)}` : undefined, ref: fieldText(v, 'productionNo')?.trim() }),
      });
    }
  }
  return [...items.values()];
}

// ------------------------------------------------------------ EDIFACT

export interface EdiReadOptions {
  weekRule?: WeekRule;
  /** LOC qualifiers, partners disagree on them. */
  unloadingLoc?: string;
  pointOfUseLoc?: string;
}

const demandQty = ['113', '1', '84', '83', '40', '73', '187'];
const sccType: Record<string, DemandType> = { 1: 'firm', 2: 'production', 3: 'material', 4: 'planning', 5: 'backlog', 10: 'immediate', 12: 'planning', 24: 'agreement' };

export function scheduleFromEdifact(m: EdifactResult['messages'][number], options: EdiReadOptions = {}, issues?: Issue[]): DemandSchedule | undefined {
  const { message, root, interchange } = m;
  if (message.type !== 'DELFOR' && message.type !== 'DELJIT') return undefined;
  const bgm = seg(root, 'BGM');
  const code = val(bgm, 1);
  const party = (...roles: string[]): Group | undefined => {
    for (const r of roles) { const g = groups(root, 'NAD', r)[0]; if (g) return g; }
    return undefined;
  };
  const customer = party('BY', 'MI', 'SI', 'MS'); const supplier = party('SE', 'SU', 'SF');
  const headerDates = segs(root, 'DTM');
  const refs = references(root);
  const schedule: DemandSchedule = {
    kind: 'schedule', source: `${message.type} ${message.version}.${message.release}`, replaces: code === '242' ? 'period' : 'all',
    scope: message.type === 'DELFOR' && code !== '242' ? 'long-term' : seg(groups(root, 'SEQ')[0] ?? root, 'GIR') ? 'sequence' : 'short-term',
    customer: customer ? partyFromNad(customer) : pick({ id: interchange.sender.id }), supplier: supplier ? partyFromNad(supplier) : pick({ id: interchange.recipient.id }),
    ...pick({
      documentNo: val(bgm, 2), date: dateOf(headerDates, '137', '97')?.from ?? interchange.date, transmissionNo: refs.AAN?.no || val(bgm, 2), transmissionNoOld: refs.AIF?.no ?? refs.ACW?.no,
      horizonFrom: dateOf(headerDates, '158', '157', '194')?.from, horizonTo: dateOf(headerDates, '159', '206')?.to,
    }),
    items: [],
  };
  const shipToHeader = party('ST', 'CN', 'DP', 'UC');
  const walk = (g: Group, shipTo: Group | undefined, sequence: Group | undefined): void => {
    const here = groups(g, 'NAD').find((n) => ['ST', 'CN', 'DP', 'UC'].includes(val(seg(n, 'NAD'), 1))) ?? shipTo;
    for (const c of g.children) {
      if (!isGroup(c)) continue;
      if (c.tag === 'LIN') {
        const inside = groups(c, 'NAD').filter((n) => ['ST', 'CN', 'DP'].includes(val(seg(n, 'NAD'), 1)));
        // D.96A may list the ship-to places below the part, each with its own quantities.
        if (inside.length > 0) for (const n of inside) schedule.items.push(readLine(c, n, sequence, schedule, message, options, issues));
        else schedule.items.push(readLine(c, here, sequence, schedule, message, options, issues));
      } else if (c.tag === 'NAD') { if (g !== root || groups(c, 'LIN').length > 0) walk(c, ['ST', 'CN', 'DP', 'UC'].includes(val(seg(c, 'NAD'), 1)) ? c : here, sequence); }
      else walk(c, here, c.tag === 'SEQ' ? c : sequence);
    }
  };
  walk(root, shipToHeader, undefined);
  return schedule;
}

const locOf = (g: Group | undefined, qualifier: string): string | undefined => {
  if (!g) return undefined;
  const own = [...segs(g, 'LOC', qualifier), ...groups(g, 'LOC', qualifier).map((x) => seg(x, 'LOC')!)][0];
  return own ? (val(own, 2, 1) || val(own, 2, 4)).trim() || undefined : undefined;
};

function readLine(line: Group, shipTo: Group | undefined, sequence: Group | undefined, schedule: DemandSchedule, message: { type: string; release: string }, o: EdiReadOptions, issues: Issue[] | undefined): ScheduleItem {
  const parts = partNumbers(seg(line, 'LIN'), segs(line, 'PIA'));
  const unloading = o.unloadingLoc ?? '11'; const use = o.pointOfUseLoc ?? '159';
  const refs = references(line);
  const item: ScheduleItem = {
    ...emptyItem(parts.customer ?? ''),
    ...pick({
      supplierPart: parts.supplier, description: description(line), plant: shipTo ? val(seg(shipTo, 'NAD'), 2, 1).trim() : undefined,
      unloadingPoint: locOf(line, unloading) ?? locOf(shipTo, unloading) ?? locOf(sequence, unloading) ?? locOf(shipTo, '7'), pointOfUse: locOf(line, use) ?? locOf(shipTo, use) ?? locOf(sequence, use),
      storageLocation: locOf(line, '18'), orderNo: (refs.ON ?? refs.CT ?? refs.VN)?.no, orderItem: (refs.ON ?? refs.CT)?.line,
      callOffNo: refs.AAN?.no ?? refs.RE?.no ?? schedule.transmissionNo, callOffDate: dateOf(refs.AAN?.dates ?? [], '171')?.from ?? schedule.date,
      callOffNoOld: refs.AIF?.no, callOffDateOld: dateOf(refs.AIF?.dates ?? [], '171')?.from,
    }),
    texts: [...segs(shipTo ?? line, 'FTX'), ...segs(line, 'FTX')].map((f) => [1, 2, 3, 4, 5].map((i) => val(f, 4, i)).join(' ').trim()).filter((t, i, a) => t !== '' && a.indexOf(t) === i),
    packaging: groups(line, 'PAC').map((p) => pick({ customer: val(seg(p, 'PAC'), 3, 1), capacity: ediNumber(val(segs(p, 'QTY', '52')[0], 1, 2)) })).filter((p) => p.customer),
  };
  if (sequence) {
    const seqDate = dateOf(segs(sequence, 'DTM'), '2', '10', '194', '206');
    if (seqDate) item.horizonEnd ??= seqDate.to;
  }

  // Quantities in file order. SCC stands before its quantities from DELFOR D.97A on, and after them otherwise.
  const inner = groups(line, 'NAD').includes(shipTo!) ? shipTo! : line;
  const nested = groups(line, 'NAD');
  const list = inner === line ? line.children.flatMap((c) => (isGroup(c) ? (nested.includes(c) ? [] : flat(c)) : [c])) : flat(inner);
  const firstScc = list.findIndex((s) => s.tag === 'SCC');
  const firstQty = list.findIndex((s) => s.tag === 'QTY' && demandQty.includes(val(s, 1)));
  const before = firstScc >= 0 && firstQty >= 0 ? firstScc < firstQty : message.type === 'DELFOR' && message.release !== '96A';
  interface Block { qty: Segment; scc: Segment | undefined; dates: Segment[]; ref: string | undefined }
  const blocks: Block[] = [];
  let scc: Segment | undefined; let ref: string | undefined; let block: Block | undefined;
  for (const s of list) {
    if (s.tag === 'QTY') { block = { qty: s, scc: before ? scc : undefined, dates: [], ref: undefined }; blocks.push(block); ref = undefined; }
    else if (s.tag === 'SCC') { if (before) { scc = s; block = undefined; } else if (block) block.scc = s; }
    else if (s.tag === 'RFF' && block) { ref = val(s, 1, 1); if (ref === 'AAU' || ref === 'DQ' || ref === 'AAK') block.ref = val(s, 1, 2); block.dates.push(s); }
    else if (s.tag === 'DTM' && block) block.dates.push(s);
    else if (['PAC', 'QVR', 'TDT', 'LIN'].includes(s.tag)) block = undefined;
  }
  const rule = o.weekRule ?? 'iso';
  for (const b of blocks) {
    const type = val(b.qty, 1, 1); const quantity = ediNumber(val(b.qty, 1, 2)) ?? 0;
    const unit = val(b.qty, 1, 3);
    if (unit) item.unit = unit;
    const refAt = b.dates.findIndex((s) => s.tag === 'RFF');
    const own = b.dates.filter((s, i) => s.tag === 'DTM' && (refAt < 0 || i < refAt));
    const ofRef = refAt < 0 ? [] : b.dates.slice(refAt).filter((s) => s.tag === 'DTM');
    if (['70', '3', '79', '74'].includes(type)) {
      if (type === '70' || item.cumReceived === undefined) item.cumReceived = quantity;
      const start = dateOf(own, '51');
      if (start) item.cumResetDate = start.from;
    } else if (type === '72') item.cumAtReset = quantity;
    else if (type === '194' || type === '48') {
      item.receipts.push({ quantity, ...pick({ date: dateOf(own, '50', '35', '171')?.from, deliveryNoteNo: b.ref, deliveryNoteDate: dateOf(ofRef, '171', '11')?.from }) });
    } else if (demandQty.includes(type)) {
      const raw = val(b.qty, 1, 2);
      if (raw !== '' && ediNumber(raw) === undefined) { issues?.push(lost('error', item.customerPart, b.qty.no, raw, '37')); continue; }
      const demand = readDemand(type, quantity, b.scc, own, sequence, rule, item); const date = own.find((d) => val(d, 1, 2) !== '');
      item.demands.push(demand);
      // The quantity stays, but nobody knows for when. The partner may use a notation of its own, so this alone does not reject the file.
      if (date && !demand.from && !['backlog', 'immediate'].includes(demand.type) && own.every((d) => ediPeriod(val(d, 1, 2), val(d, 1, 3), rule) === undefined)) issues?.push(lost('warning', item.customerPart, date.no, val(date, 1, 2), '12'));
    }
  }
  return item;
}

function readDemand(type: string, quantity: number, scc: Segment | undefined, dates: Segment[], sequence: Group | undefined, rule: WeekRule, item: ScheduleItem): Demand {
  const find = (...q: string[]): ReturnType<typeof ediPeriod> => {
    for (const x of q) { const d = dates.find((s) => val(s, 1, 1) === x); const p = d && ediPeriod(val(d, 1, 2), val(d, 1, 3), rule); if (p) return p; }
    return undefined;
  };
  let kind: DemandType = sccType[val(scc, 1)] ?? 'agreement';
  if (type === '84') kind = 'immediate';
  if (type === '83' || type === '73') kind = 'backlog';
  if (find('10', '11', '200') && !find('2')) item.dateBasis = 'despatch';
  const fixed = find('2', '10', '69', '17', '11', '200', '35');
  const start = find('64', '194'); const end = find('63', '206');
  const demand: Demand = { type: kind, quantity, period: 'none' };
  const seqDate = sequence ? dateOf(segs(sequence, 'DTM'), '2', '10', '194', '206') : undefined;
  if (fixed ?? (start && !end ? start : undefined) ?? (!start && !end ? seqDate : undefined)) {
    const p = (fixed ?? start ?? seqDate)!;
    Object.assign(demand, { from: p.from, to: p.to, period: p.unit === 'year' ? 'range' : p.unit }, pick({ time: p.time }));
    // A single day with a weekly or monthly pattern is the start of that period.
    const frequency = val(scc, 3, 1);
    if (p.unit === 'day' && frequency === 'W') Object.assign(demand, { to: addDays(p.from, 6), period: 'week' });
    if (p.unit === 'day' && frequency === 'M') Object.assign(demand, { to: monthRange(Number(p.from.slice(0, 4)), Number(p.from.slice(5, 7)))!.to, period: 'month' });
  } else if (start || end) {
    const from = start?.from ?? end!.from; const to = end?.to ?? start!.to;
    const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
    Object.assign(demand, { from, to, period: days === 1 ? 'day' : days <= 7 ? 'week' : days >= 28 && days <= 31 ? 'month' : 'range' }, pick({ time: start?.time }));
  }
  if (sequence) {
    const gir = segs(sequence, 'GIR').flatMap((g) => [2, 3, 4, 5, 6].map((e) => [val(g, e, 1), val(g, e, 2)] as const)).find(([v, q]) => v !== '' && ['AN', 'VV', 'AP'].includes(q));
    const ref = gir?.[0] || val(seg(sequence, 'SEQ'), 2, 1);
    if (ref) demand.ref = ref;
  }
  return demand;
}

// ------------------------------------------------------------ writers, for sub-suppliers, tests and the demo

const byDate = (d: Demand[]): Demand[] => [...d].sort((a, b) => (a.from ?? '').localeCompare(b.from ?? ''));

/** Periods are written as month, ISO week, or range of ISO weeks. */
export function scheduleToVda4905(s: DemandSchedule, numbers: { transmissionOld: number; transmissionNew: number }): VdaInput[] {
  const out: VdaInput[] = [{ id: '511', values: {
    customerNo: s.customer.id, supplierNo: s.supplier.id, transmissionOld: numbers.transmissionOld, transmissionNew: numbers.transmissionNew,
    transmissionDate: toYYMMDD(s.date ?? ''), cumResetDate: s.items[0]?.cumResetDate ? toYYMMDD(s.items[0].cumResetDate) : undefined } }];
  for (const i of s.items) {
    out.push({ id: '512', values: {
      plant: i.plant, callOffNo: i.callOffNo, callOffDate: toYYMMDD(i.callOffDate ?? s.date ?? ''), callOffNoOld: i.callOffNoOld, callOffDateOld: i.callOffDateOld ? toYYMMDD(i.callOffDateOld) : undefined,
      customerPart: i.customerPart, supplierPart: i.supplierPart, orderNo: i.orderNo, unloadingPoint: i.unloadingPoint, unit: unitToVda(i.unit), interval: 'L', usage: 'S', storageLocation: i.storageLocation } });
    const slots: [string, number][] = [];
    for (const d of i.demands.filter((x) => x.type === 'backlog')) slots.push(['333333', d.quantity]);
    for (const d of i.demands.filter((x) => x.type === 'immediate')) slots.push(['444444', d.quantity]);
    const dated = byDate(i.demands.filter((x) => x.from && !['backlog', 'immediate', 'rest'].includes(x.type)));
    for (const d of dated.filter((x) => x.period === 'day')) slots.push([toYYMMDD(d.from!), d.quantity]);
    const periods = dated.filter((x) => x.period !== 'day');
    if (periods.length > 0) slots.push(['555555', 0]);
    for (const d of periods) {
      const yy = d.from!.slice(2, 4);
      if (d.period === 'month') slots.push([`${yy}${d.from!.slice(5, 7)}00`, d.quantity]);
      else { const a = weekOf(d.from!); const b = weekOf(d.to!); slots.push([a.ww === b.ww ? `${a.yy}00${a.ww}` : `${a.yy}${a.ww}${b.ww}`, d.quantity]); }
    }
    for (const d of i.demands.filter((x) => x.type === 'rest')) slots.push(['999999', d.quantity]);
    slots.push(slots.length === 0 ? ['222222', 0] : ['000000', 0]);
    const last = i.receipts[0];
    const pairs = (from: number, n: number): Record<string, string | number | undefined> => Object.fromEntries(
      Array.from({ length: n }, (_, k) => [[`d${k + 1}`, slots[from + k]?.[0]], [`q${k + 1}`, slots[from + k]?.[1]]]).flat() as [string, string | number | undefined][],
    );
    out.push({ id: '513', values: {
      lastReceiptDate: last?.date ? toYYMMDD(last.date) : undefined, lastDeliveryNote: last?.deliveryNoteNo, lastDeliveryNoteDate: last?.deliveryNoteDate ? toYYMMDD(last.deliveryNoteDate) : undefined,
      lastReceiptQty: last?.quantity, cumReceived: i.cumReceived, ...pairs(0, 5) } });
    for (let k = 5; k < slots.length; k += 8) out.push({ id: '514', values: pairs(k, 8) });
    const prod = i.releases.find((r) => r.kind === 'production'); const mat = i.releases.find((r) => r.kind === 'material');
    if (prod || mat || i.horizonEnd || i.pointOfUse) {
      const d = (iso: string | undefined): string | undefined => (iso ? toYYMMDD(iso) : undefined);
      out.push({ id: '515', values: {
        prodReleaseFrom: d(prod?.from), prodReleaseTo: d(prod?.to), prodReleaseCum: prod?.cumulative, matReleaseFrom: d(mat?.from), matReleaseTo: d(mat?.to), matReleaseCum: mat?.cumulative,
        horizonEnd: d(i.horizonEnd), pointOfUse: i.pointOfUse, cumAtReset: i.cumAtReset } });
    }
    for (const p of i.packaging) out.push({ id: '517', values: { packagingCustomer: p.customer, packagingSupplier: p.supplier, capacity: p.capacity } });
    for (let k = 0; k < i.texts.length; k += 3) out.push({ id: '518', values: { text1: i.texts[k]?.slice(0, 40), text2: i.texts[k + 1]?.slice(0, 40), text3: i.texts[k + 2]?.slice(0, 40) } });
  }
  return out;
}

function weekOf(iso: string): { yy: string; ww: string } {
  const d = new Date(`${addDays(iso, 3 - ((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7))}T00:00:00Z`);
  const start = Date.UTC(d.getUTCFullYear(), 0, 1);
  return { yy: String(d.getUTCFullYear()).slice(2), ww: String(Math.floor((d.getTime() - start) / 604_800_000) + 1).padStart(2, '0') };
}

const sccCode: Partial<Record<DemandType, string>> = { firm: '1', production: '2', material: '3', planning: '4', immediate: '10', backlog: '5', agreement: '24', rest: '4' };

/** DELFOR D.04A in the VDA 4984 pattern. */
export function scheduleToDelfor(s: DemandSchedule, o: { association?: string; unloadingLoc?: string; pointOfUseLoc?: string } = {}): MessageInput {
  const out: SegmentInput[] = [['BGM', '241', s.documentNo ?? s.transmissionNo, '9'], day('137', s.date ?? '')];
  if (s.horizonFrom) out.push(day('158', s.horizonFrom));
  if (s.horizonTo) out.push(day('159', s.horizonTo));
  out.push(nad('BY', s.customer), nad('SE', s.supplier));
  let place = '';
  let n = 0;
  for (const i of s.items) {
    const key = `${i.plant ?? ''}|${i.unloadingPoint ?? ''}`;
    if (key !== place || n === 0) {
      place = key;
      out.push(['GEI', '3', '37'], ['NAD', 'ST', [i.plant, undefined, '92']]);
      if (i.unloadingPoint) out.push(['LOC', o.unloadingLoc ?? '11', [i.unloadingPoint, undefined, '92']]);
    }
    out.push(['LIN', String(++n), undefined, [i.customerPart, 'IN']]);
    if (i.supplierPart) out.push(['PIA', '1', [i.supplierPart, 'SA']]);
    if (i.description) out.push(['IMD', 'F', undefined, [undefined, undefined, undefined, i.description]]);
    if (i.pointOfUse) out.push(['LOC', o.pointOfUseLoc ?? '159', [i.pointOfUse, undefined, '92']]);
    for (const t of i.texts) out.push(['FTX', 'AAI', undefined, undefined, freeText(t)]);
    if (i.orderNo) out.push(['RFF', ['ON', i.orderNo, i.orderItem]]);
    if (i.callOffNo) out.push(['RFF', ['AAN', i.callOffNo]], day('171', i.callOffDate ?? s.date ?? ''));
    if (i.callOffNoOld) { out.push(['RFF', ['AIF', i.callOffNoOld]]); if (i.callOffDateOld) out.push(day('171', i.callOffDateOld)); }
    if (i.cumReceived !== undefined) { out.push(['QTY', ['70', i.cumReceived, i.unit]]); if (i.cumResetDate) out.push(day('51', i.cumResetDate)); }
    for (const r of i.receipts) {
      out.push(['QTY', ['194', r.quantity, i.unit]]);
      if (r.date) out.push(day('50', r.date));
      if (r.deliveryNoteNo) { out.push(['RFF', ['AAU', r.deliveryNoteNo]]); if (r.deliveryNoteDate) out.push(day('171', r.deliveryNoteDate)); }
    }
    let last = '';
    for (const d of i.demands) {
      const code = sccCode[d.type]!;
      if (code !== last) { out.push(['SCC', code]); last = code; }
      out.push(['QTY', [d.type === 'immediate' ? '84' : d.type === 'backlog' ? '83' : '113', d.quantity, i.unit]]);
      if (d.from && d.period === 'day') out.push(d.time ? ['DTM', ['2', d.from.replaceAll('-', '') + d.time.replace(':', ''), '203']] : day('2', d.from));
      else if (d.from && d.to) out.push(day('64', d.from), day('63', d.to));
    }
  }
  return { type: 'DELFOR', release: '04A', association: o.association ?? 'GAVB30', segments: out };
}

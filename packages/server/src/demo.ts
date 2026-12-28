/** An invented company with invented customers. Everything goes through the same code as real files. */
import { encodeText, scheduleToDelfor, scheduleToVda4905, writeEdifact, writeVda } from '@webedi/core';
import type { Demand, DemandSchedule, ScheduleItem, SegmentInput, Shipment } from '@webedi/core';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { correctShipped, openPositions } from './callOffs.ts';
import { getSetting, localNow, setSetting, system } from './context.ts';
import type { Company, Ctx } from './context.ts';
import { saveRow } from './master.ts';
import { receiveFile } from './messages.ts';
import { createShipments, saveShipment, sendShipment, shipmentRow } from './shipments.ts';

const iso = (d: Date): string => d.toISOString().slice(0, 10);
const plus = (day: string, days: number): string => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return iso(d); };
const workday = (day: string): boolean => ![0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());

/** Call-offs, two customers, parts with packing instructions, one shipment on its way with the reports of its carrier, and a stock report. */
export function loadDemo(ctx: Ctx): void {
  const own = getSetting<Company>(ctx, 'company');
  // Label numbers need a company ID. This one is a sample and not registered.
  if (!own.duns && !own.labelCompanyId) setSetting(ctx, 'company', { ...own, duns: '999999999', ediId: own.ediId ?? 'DEMO-SUPPLIER' });
  const box = join(ctx.dataDir, 'demo'); for (const d of ['in', 'out']) mkdirSync(join(box, d), { recursive: true });
  const connection = saveRow(ctx, system, 'connections', undefined, { kind: 'folder', name: 'Demo', active: true, inDir: join(box, 'in'), outDir: join(box, 'out'), afterRead: 'move' }).id;
  const carrier = saveRow(ctx, system, 'partners', undefined, { name: 'Demo Lojistik', role: 'carrier', customerId: 'DLOG', ediIds: ['DLOG'], country: 'TR', active: true, connectionId: connection }).id;
  const north = saveRow(ctx, system, 'partners', undefined, {
    name: 'Beispiel Automobilwerke (Demo)', role: 'customer', active: true, street: 'Musterallee 1', zip: '12345', city: 'Musterstadt', country: 'DE', customerId: '100200300', supplierNo: '700800900', ediIds: ['100200300'],
    asnFormat: '4913', invoiceFormat: 'invoic-07A', partnerEdiId: 'O0013BEISPIEL', connectionId: connection, boxTemplate: 'otl3-klt', palletTemplate: 'vda4902-a5', test: true, firmDays: 14,
  }).id;
  const south = saveRow(ctx, system, 'partners', undefined, {
    name: 'Sample Motors (Demo)', role: 'customer', active: true, street: '1 Example Road', zip: 'AB1 2CD', city: 'Sampletown', country: 'GB', customerId: 'SAMPLE', supplierNo: 'S4711', ediIds: ['SAMPLEMOTORS'], partnerEdiId: 'SAMPLEMOTORS', partnerEdiQualifier: 'ZZ',
    asnFormat: 'desadv-20B', invoiceFormat: 'invoic-07A', connectionId: connection, boxTemplate: 'gtl-slc1', palletTemplate: 'gtl-a5', test: true, needsLicencePlate: true, sendContrl: false,
  }).id;
  for (const p of [
    { partnerId: north, code: '010', name: 'Werk Nord', street: 'Werkstraße 10', zip: '12345', city: 'Musterstadt', country: 'DE', unloadingPoints: ['T12'], transitHours: 72, incoterm: 'FCA', freightTerms: '01', carrierId: carrier },
    { partnerId: north, code: '020', name: 'Werk Süd', street: 'Industriering 5', zip: '54321', city: 'Beispielheim', country: 'DE', unloadingPoints: ['H3'], transitHours: 72, incoterm: 'FCA', freightTerms: '01', carrierId: carrier },
    { partnerId: south, code: 'PLT1', name: 'Plant One', street: '1 Example Road', zip: 'AB1 2CD', city: 'Sampletown', country: 'GB', unloadingPoints: ['DOCK4'], transitHours: 96, incoterm: 'DAP', carrierId: carrier },
  ]) saveRow(ctx, system, 'plants', undefined, p);
  const pack = (v: Record<string, unknown>): number => saveRow(ctx, system, 'packagings', undefined, { owner: 'customer', ...v }).id;
  const klt4 = pack({ name: 'KLT 400 × 300 × 147', type: 'box', customerCode: 'KLT4315', tareKg: 1.2, lengthMm: 396, widthMm: 297, heightMm: 147 });
  const klt6 = pack({ name: 'KLT 600 × 400 × 280', type: 'box', customerCode: 'KLT6429', tareKg: 2.9, lengthMm: 594, widthMm: 396, heightMm: 280 });
  const pallet = pack({ name: 'Palet 1200 × 800', type: 'pallet', customerCode: '0000PAL', tareKg: 22, lengthMm: 1200, widthMm: 800, heightMm: 144 });
  const lid = pack({ name: 'Palet kapağı 1200 × 800', type: 'lid', customerCode: '0001SCH', tareKg: 7, lengthMm: 1200, widthMm: 800, heightMm: 60 });
  const parts = [
    { partnerId: north, customerPart: '4711000815A', supplierPart: 'BR-100-01', description: 'BRACKET FRONT LH', boxId: klt6, perBox: 120, boxesPerPallet: 16, netWeightG: 85, price: 1.84, orderNo: '550001234501', plant: '010', gate: 'T12', daily: 480, received: 15360 },
    { partnerId: north, customerPart: '4711000816A', supplierPart: 'BR-100-02', description: 'BRACKET FRONT RH', boxId: klt6, perBox: 120, boxesPerPallet: 16, netWeightG: 85, price: 1.84, orderNo: '550001234502', plant: '010', gate: 'T12', daily: 480, received: 14880 },
    { partnerId: north, customerPart: '8W0 145 299 C', supplierPart: 'HS-220', description: 'HEAT SHIELD', boxId: klt4, perBox: 40, boxesPerPallet: 40, netWeightG: 210, price: 3.27, orderNo: '550001234601', plant: '020', gate: 'H3', daily: 320, received: 8200 },
    { partnerId: south, customerPart: 'SM-90210-B', supplierPart: 'CL-010', description: 'CLAMP D42', boxId: klt4, perBox: 200, boxesPerPallet: 40, netWeightG: 38, price: 0.62, orderNo: 'PO-88120', plant: 'PLT1', gate: 'DOCK4', daily: 1000, received: 42000 },
    { partnerId: south, customerPart: 'SM-90377-A', supplierPart: 'PN-335', description: 'PIN HARDENED 8X40', boxId: klt4, perBox: 500, boxesPerPallet: 40, netWeightG: 16, price: 0.19, orderNo: 'PO-88121', plant: 'PLT1', gate: 'DOCK4', daily: 2000, received: 90000 },
  ];
  for (const { plant: _p, gate: _g, daily: _d, received: _r, ...p } of parts) saveRow(ctx, system, 'parts', undefined, { ...p, palletId: pallet, lidId: lid, unit: 'PCE', currency: 'EUR', priceBasis: 1, taxRate: 0, taxCategory: 'G', originCountry: 'TR', hsCode: '870829' });

  const now = ctx.now(); const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const earlier: Ctx = { ...ctx, now: () => weekAgo };
  /** What the customer needs on a day: every second working day, as with milk runs. */
  const need = (p: { customerPart: string; daily: number }, day: string): number => (workday(day) && (Math.floor(Date.parse(day) / 86_400_000) + p.customerPart.length) % 2 === 1 ? p.daily * 2 : 0);
  const days = (from: string, to: string): string[] => { const out: string[] = []; for (let d = from; d <= to; d = plus(d, 1)) out.push(d); return out; };
  /** Days, then weeks, then months. `change` makes the second version differ from the first. */
  const schedule = (partner: 'north' | 'south', on: string, no: number, change: (part: string, day: string, q: number) => number, received: (p: (typeof parts)[number]) => number): DemandSchedule => ({
    kind: 'schedule', source: partner === 'north' ? 'VDA 4905' : 'DELFOR', scope: 'long-term', replaces: 'all', documentNo: `R${String(no).padStart(6, '0')}`, date: on, horizonFrom: on, horizonTo: plus(on, 180),
    customer: partner === 'north' ? { id: '100200300' } : { id: 'SAMPLE', name: 'SAMPLE MOTORS' }, supplier: partner === 'north' ? { id: '700800900' } : { id: 'S4711' },
    items: parts.filter((p) => p.partnerId === (partner === 'north' ? north : south)).map((p): ScheduleItem => {
      const total = (list: string[]): number => list.reduce((n, d) => n + change(p.customerPart, d, need(p, d)), 0);
      const demands: Demand[] = [];
      let monday = plus(on, 15); while (new Date(`${monday}T12:00:00Z`).getUTCDay() !== 1) monday = plus(monday, 1);
      for (const day of days(plus(on, 1), plus(monday, -1))) if (need(p, day) > 0) demands.push({ type: 'agreement', period: 'day', from: day, to: day, quantity: total([day]) });
      let last = plus(monday, -1);
      for (let i = 0; i < 7; i++) { const from = plus(last, 1); last = plus(from, 6); demands.push({ type: 'agreement', period: 'week', from, to: last, quantity: total(days(from, last)) }); }
      const [y, m] = last.split('-').map(Number) as [number, number];
      for (let i = 0; i < 4; i++) {
        const from = iso(new Date(Date.UTC(y, m - 1 + i, 1, 12))); const to = iso(new Date(Date.UTC(y, m + i, 0, 12))); const quantity = total(days(from > last ? from : plus(last, 1), to));
        if (quantity > 0) demands.push({ type: 'agreement', period: 'month', from, to, quantity });
      }
      return {
        plant: p.plant, unloadingPoint: p.gate, customerPart: p.customerPart, supplierPart: p.supplierPart, description: p.description, orderNo: p.orderNo, callOffNo: String(no), callOffDate: on, callOffNoOld: String(no - 1), callOffDateOld: plus(on, -7),
        unit: 'PCE', cumReceived: received(p), cumResetDate: `${on.slice(0, 4)}-01-01`, receipts: [{ quantity: p.daily * 2, date: plus(on, -2), deliveryNoteNo: '79999001', deliveryNoteDate: plus(on, -4) }], releases: [], packaging: [], texts: [], demands, dateBasis: 'delivery',
      };
    }),
  });
  const send = (at: Ctx, partner: 'north' | 'south', no: number, change: (part: string, day: string, q: number) => number, received: (p: (typeof parts)[number]) => number): void => {
    const on = iso(at.now()); const s = schedule(partner, on, no, change, received);
    const text = partner === 'north' ? writeVda('4905', scheduleToVda4905(s, { transmissionOld: no - 1, transmissionNew: no })).text
      : writeEdifact({ sender: { id: 'SAMPLEMOTORS', qualifier: 'ZZ' }, recipient: { id: own.ediId ?? 'DEMO-SUPPLIER' }, date: on, time: '05:30', ref: String(no), charset: 'UNOC', lineBreaks: true, una: true, test: true }, [scheduleToDelfor({ ...s, items: s.items.map((i) => ({ ...i, demands: i.demands.map((d) => ({ ...d, type: d.period === 'day' ? 'firm' : 'planning' })) })) })]).text;
    receiveFile(at, system, { bytes: encodeText(text, 'iso-8859-1', { fixedWidth: partner === 'north' }).bytes, fileName: partner === 'north' ? `VDA4905_${no}.vda` : `DELFOR_${no}.edi`, source: 'demo' });
  };
  send(earlier, 'north', 41, (_p, _d, q) => q, (p) => p.received); send(earlier, 'south', 17, (_p, _d, q) => q, (p) => p.received);
  // In the week between, everything arrived as ordered.
  const arrived = (p: (typeof parts)[number]): number => p.received + days(plus(iso(weekAgo), 1), iso(now)).reduce((n, d) => n + need(p, d), 0);
  // Yesterday a truck left, so that something is on its way.
  const yesterday: Ctx = { ...ctx, now: () => new Date(now.getTime() - 86_400_000) };
  for (const p of openPositions(yesterday)) correctShipped(yesterday, system, p.partnerId, p.key, arrived(parts.find((x) => x.customerPart === p.customerPart)!), 'Demo');
  const first = openPositions(yesterday, { partnerId: north }).filter((p) => p.plant === '010').map((p) => ({ itemId: p.itemId, quantity: 960 }));
  for (const id of first.length > 0 ? createShipments(yesterday, system, first) : []) {
    saveShipment(yesterday, system, id, { ...(JSON.parse(shipmentRow(ctx, id).data) as object), truckPlate: '16 DEMO 01', trailerPlate: '16 DEMO 02' });
    sendShipment(yesterday, system, id);
  }
  // The new versions: more of one part, less of another, one date gone.
  const soon = plus(iso(now), 6);
  send(ctx, 'north', 42, (p, d, q) => (p === '4711000815A' && d > soon ? q * 1.25 : p === '8W0 145 299 C' && d <= soon ? q * 0.5 : q), arrived);
  send(ctx, 'south', 18, (p, _d, q) => (p === 'SM-90377-A' ? q * 1.5 : q), arrived);

  /** A report as a partner writes it. Times are those of the computer, as everywhere in the program. */
  const report = (type: string, release: string, from: string, qualifier: string, no: number, segments: SegmentInput[]): void => {
    const at = localNow(ctx); const { text } = writeEdifact({ sender: { id: from, qualifier }, recipient: { id: own.ediId ?? 'DEMO-SUPPLIER' }, ...at, ref: String(no), charset: 'UNOC', lineBreaks: true, una: true, test: true }, [{ type, release, segments }]);
    receiveFile(ctx, system, { bytes: encodeText(text, 'iso-8859-1').bytes, fileName: `${type}_${no}.edi`, source: 'demo' });
  };
  const time = (code: string, hours: number): SegmentInput => { const at = localNow({ ...ctx, now: () => new Date(now.getTime() + hours * 3_600_000) }); return ['DTM', [code, `${at.date}${at.time}`.replace(/\D/g, ''), '203']]; };
  const place = (role: string, id: string, name: string): SegmentInput => ['LOC', role, [id, undefined, undefined, name]];
  const stock = (no: number, part: string, supplierPart: string, rows: [type: string, quantity: number, before?: number][]): SegmentInput[] => [
    ['LIN', String(no), undefined, [part, 'IN']], ['PIA', '1', [supplierPart, 'SA']],
    ...rows.flatMap(([type, quantity, before]): SegmentInput[] => [['INV', undefined, type, undefined, '1'], ['QTY', ['145', quantity, 'PCE']], ...(before === undefined ? [] : [['QTY', ['18', before, 'PCE']] as const]), ['LOC', '18', ['DOCK4', undefined, '92']], time('179', -3)]),
  ];
  report('INVRPT', '13A', 'SAMPLEMOTORS', 'ZZ', 611, [['BGM', '35', '611', '9'], time('137', -3), ['NAD', 'BY', ['SAMPLE', undefined, '92'], undefined, 'SAMPLE MOTORS'], ['NAD', 'SE', ['S4711', undefined, '92']],
    ...stock(1, 'SM-90210-B', 'CL-010', [['1', 3400, 4400]]), ...stock(2, 'SM-90377-A', 'PN-335', [['1', 5200, 7200], ['5', 500]])]);
  for (const s of ctx.db.all<{ data: string }>("SELECT data FROM shipments WHERE status = 'sent' ORDER BY id").map((r) => JSON.parse(r.data) as Shipment)) {
    const refs: SegmentInput[] = [['RFF', ['SRN', s.shipmentNo]], ...[...new Set(s.items.map((i) => i.deliveryNoteNo))].map((n): SegmentInput => ['RFF', ['AAU', n]])]; const truck: SegmentInput = ['TDT', '20', undefined, '30', undefined, ['DLOG', undefined, '92', 'DEMO LOJISTIK'], undefined, undefined, [undefined, undefined, undefined, s.truckPlate]];
    report('IFTSTA', '01B', 'DLOG', 'ZZ', 9001, [['BGM', '23', '9001', '9'], time('137', -1), ['NAD', 'CA', ['DLOG', undefined, '92'], undefined, 'DEMO LOJISTIK'], ['CNI', '1', s.shipmentNo],
      ['STS', '1', '13'], ...refs, time('334', -23), place('175', 'TR16', 'Bursa'), truck,
      ['STS', '1', '20', '35'], ...refs, time('334', -6), ['FTX', 'AAI', undefined, undefined, 'Replacement truck is on its way'], place('175', 'EDIRNE', 'Edirne'), truck, place('7', 'T12', 'Musterstadt'), time('132', 50),
      ['STS', '1', '31'], ...refs, time('334', -2), place('175', 'SOFIA', 'Sofia'), truck, place('7', 'T12', 'Musterstadt'), time('132', 48)]);
  }
}

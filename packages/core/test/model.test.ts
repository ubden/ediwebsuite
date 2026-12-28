import { readFileSync } from 'node:fs';
import { globSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  checkInvoice, checkShipment, compareSchedules, contrlFor, cumulativePosition, demandZone, encodeText, invoiceToInvoic, invoiceTotals, issueText, issueTexts, matchSelfBilling, overlayDemands,
  packageCount, packedQuantities, readEdifact, readMessage, scheduleToDelfor, scheduleToVda4905, shipmentToDesadv, shipmentToVda4913, writeEdifact, writeVda,
} from '../src/index.ts';
import type { Demand, DemandSchedule, DesadvRelease, HandlingUnit, Invoice, ScheduleItem, Shipment } from '../src/index.ts';

const sample = (path: string): Uint8Array => readFileSync(new URL(`../../../samples/${path}`, import.meta.url));
const first = <T>(r: { documents: { business: unknown[] }[] }): T => r.documents[0]!.business[0] as T;
const envelope = { sender: { id: 'SUP' }, recipient: { id: 'CUS' }, date: '2026-12-26', time: '08:15', ref: '1' };

describe('call-offs', () => {
  it('reads VDA 4905', () => {
    const s = first<DemandSchedule>(readMessage(sample('vda/4905-call-off.vda')));
    expect(s).toMatchObject({ source: 'VDA 4905', scope: 'long-term', replaces: 'all', date: '2026-01-05', customer: { id: '100200300' }, supplier: { id: '700800900' } });
    const i = s.items[0]!;
    expect(i).toMatchObject({ plant: '010', unloadingPoint: 'T12', customerPart: '4711000815A', orderNo: '550001234501', unit: 'PCE', cumReceived: 15360, pointOfUse: 'LINE-3', cumResetDate: '2026-01-01' });
    expect(i.receipts).toEqual([{ quantity: 480, date: '2025-12-19', deliveryNoteNo: '80012345', deliveryNoteDate: '2025-12-18' }]);
    expect(i.demands.slice(0, 3)).toEqual([
      { type: 'backlog', period: 'none', quantity: 120, raw: '333333' }, { type: 'agreement', period: 'day', quantity: 480, raw: '260107', from: '2026-01-07', to: '2026-01-07' },
      { type: 'agreement', period: 'day', quantity: 480, raw: '260109', from: '2026-01-09', to: '2026-01-09' },
    ]);
    expect(i.demands.find((d) => d.raw === '260900')).toMatchObject({ period: 'month', from: '2026-09-01', to: '2026-09-30' });
    expect(i.demands.at(-1)).toMatchObject({ type: 'rest', quantity: 9600 });
    expect(i.packaging).toEqual([{ customer: 'KLT6429', supplier: 'SUPKLT6429', capacity: 120 }]);
  });
  it('reads VDA 4915 and 4916', () => {
    const s = first<DemandSchedule>(readMessage(sample('vda/4915-short-term.vda')));
    expect(s).toMatchObject({ scope: 'short-term', replaces: 'period' });
    expect(s.items[0]!.demands[0]).toMatchObject({ type: 'firm', from: '2026-01-08', time: '06:00', quantity: 240 });
    const j = first<DemandSchedule>(readMessage(sample('vda/4916-jis.vda')));
    expect(j.items).toHaveLength(2);
    expect(j.items[0]!.demands.map((d) => [d.ref, d.time, d.quantity])).toEqual([['7421460', '09:15', 1], ['7421461', '09:17', 1]]);
  });
  it('reads DELFOR D.04A', () => {
    const r = readMessage(sample('edifact/delfor-d04a.edi'));
    expect(r.documents[0]).toMatchObject({ type: 'DELFOR', subset: 'VDA 4984', release: 'D.04A' });
    const s = first<DemandSchedule>(r);
    expect(s).toMatchObject({ horizonFrom: '2026-12-26', horizonTo: '2027-03-31', customer: { id: '1000', name: 'EXAMPLE OEM AG', zip: '12345' } });
    expect(s.items[0]).toMatchObject({
      plant: '11', unloadingPoint: 'GATE7', pointOfUse: 'LINE4', customerPart: '1K0123456A', orderNo: '5500001234', callOffNo: '215', callOffDate: '2026-12-26', callOffNoOld: '214', callOffDateOld: '2026-12-19', cumReceived: 12000, cumResetDate: '2026-01-01',
      description: 'Bracket left', receipts: [{ quantity: 500, date: '2026-12-18', deliveryNoteNo: '80001234' }],
    });
    expect(s.items[0]!.demands).toEqual([
      { type: 'immediate', quantity: 200, period: 'day', from: '2026-12-29', to: '2026-12-29' }, { type: 'firm', quantity: 1000, period: 'day', from: '2027-01-04', to: '2027-01-04' },
      { type: 'planning', quantity: 4000, period: 'week', from: '2027-01-18', to: '2027-01-24' },
    ]);
  });
  it('gives the same demands for D.96A and D.97A order', () => {
    const wrap = (type: string, body: string): string => `UNB+UNOC:3+C+S+261226:0815+1'UNH+1+${type}'BGM+241+7'DTM+137:20261226:102'${body}UNT+9+1'UNZ+1+1'`;
    const old = first<DemandSchedule>(readMessage(wrap('DELFOR:D:96A:UN', "UNS+D'NAD+ST+W1'LIN+1++ 1K0:IN'QTY+113:1000:PCE'SCC+1++D'DTM+2:20270104:102'QTY+113:4000:PCE'SCC+4++W'DTM+2:20270118:102'UNS+S'")));
    const next = first<DemandSchedule>(readMessage(wrap('DELFOR:D:97A:UN', "GIS+37'NAD+ST+W1'LIN+1++ 1K0:IN'SCC+1++D'QTY+113:1000:PCE'DTM+2:20270104:102'SCC+4++W'QTY+113:4000:PCE'DTM+2:20270118:102'")));
    const expected: Demand[] = [{ type: 'firm', quantity: 1000, period: 'day', from: '2027-01-04', to: '2027-01-04' }, { type: 'planning', quantity: 4000, period: 'week', from: '2027-01-18', to: '2027-01-24' }];
    expect(old.items[0]!.demands).toEqual(expected);
    expect(next.items[0]!.demands).toEqual(expected);
    expect(old.items[0]).toMatchObject({ plant: 'W1', customerPart: ' 1K0' });
    expect(next.items[0]).toMatchObject({ plant: 'W1', customerPart: ' 1K0' });
  });
  it('reads D.96A with the places below the part', () => {
    const s = first<DemandSchedule>(readMessage("UNB+UNOC:3+C+S+261226:0815+1'UNH+1+DELFOR:D:96A:UN'BGM+241+7'DTM+137:20261226:102'UNS+D'LIN+1++P1:IN'NAD+ST+W1'LOC+11+T1'QTY+113:5'SCC+1'DTM+2:20270104:102'NAD+ST+W2'QTY+113:6'SCC+1'DTM+2:20270105:102'UNS+S'UNT+17+1'UNZ+1+1'"));
    expect(s.items.map((i) => [i.plant, i.unloadingPoint, i.demands.map((d) => d.quantity)])).toEqual([['W1', 'T1', [5]], ['W2', undefined, [6]]]);
  });
  it('reads DELJIT', () => {
    const s = first<DemandSchedule>(readMessage("UNB+UNOC:3+C+S+261226:0815+1'UNH+1+DELJIT:D:97A:UN'BGM+242+7'DTM+137:20261226:102'NAD+ST+W1'LOC+11+T1'SEQ+4'LIN+1++P1:IN'QTY+113:5:PCE'SCC+1'DTM+2:202701040600:203'QTY+113:7:PCE'SCC+1'DTM+2:202701041400:203'UNT+15+1'UNZ+1+1'"));
    expect(s).toMatchObject({ scope: 'short-term', replaces: 'period' });
    expect(s.items[0]).toMatchObject({ plant: 'W1', unloadingPoint: 'T1' });
    expect(s.items[0]!.demands.map((d) => [d.from, d.time, d.quantity])).toEqual([['2027-01-04', '06:00', 5], ['2027-01-04', '14:00', 7]]);
  });
  it('writes 4905 and DELFOR that read back the same', () => {
    const s = first<DemandSchedule>(readMessage(sample('vda/4905-call-off.vda')));
    const back = first<DemandSchedule>(readMessage(writeVda('4905', scheduleToVda4905(s, { transmissionOld: 41, transmissionNew: 42 })).text));
    expect(back.items[0]!.demands).toEqual(s.items[0]!.demands.map((d) => ({ ...d, raw: expect.any(String) as string })));
    expect({ ...back.items[0], demands: 0 }).toEqual({ ...s.items[0], demands: 0 });
    const d = first<DemandSchedule>(readMessage(sample('edifact/delfor-d04a.edi')));
    const w = writeEdifact(envelope, [scheduleToDelfor(d)]);
    expect(w.issues).toEqual([]);
    expect(first<DemandSchedule>(readMessage(w.text)).items).toEqual(d.items);
  });
});

const item = (demands: Partial<Demand>[], extra: Partial<ScheduleItem> = {}): ScheduleItem => ({
  customerPart: 'P', unit: 'PCE', receipts: [], releases: [], packaging: [], texts: [], dateBasis: 'delivery', ...extra,
  demands: demands.map((d) => ({ type: 'agreement', period: 'day', quantity: 0, ...d, ...(d.from ? { to: d.to ?? d.from } : {}) })),
});
const schedule = (date: string, items: ScheduleItem[], extra: Partial<DemandSchedule> = {}): DemandSchedule =>
  ({ kind: 'schedule', source: 'x', scope: 'long-term', replaces: 'all', customer: {}, supplier: {}, date, items, ...extra });

describe('demands that cannot be read', () => {
  const read = (path: string, from: string | RegExp, to: string): { lost: unknown[]; count: number } => {
    const text = Buffer.from(sample(path)).toString('latin1'); const r = readMessage(text.replace(from, to)); expect(text).not.toBe(text.replace(from, to));
    return { lost: r.issues.filter((i) => i.code === 'doc.demand-lost').map((i) => [i.severity, i.line, i.params!.value]), count: (r.documents[0]!.business[0] as DemandSchedule).items[0]!.demands.length };
  };
  it.each([
    ['vda/4905-call-off.vda', '260107000000480', '260107000000X80', [['error', 3, '260107']], 9], ['vda/4905-call-off.vda', '260107000000480', '261307000000480', [['error', 3, '261307']], 9],
    ['edifact/delfor-d04a.edi', 'QTY+113:1000', 'QTY+113:1O00', [['error', 29, '1O00']], 2], ['edifact/delfor-d04a.edi', 'DTM+2:20270104:102', 'DTM+2:20271304:102', [['warning', 30, '20271304']], 3],
  ] as const)('%s with %s as %s', (path, from, to, lost, count) => { expect(read(path, from, to)).toEqual({ lost, count }); });
});

describe('comparison', () => {
  it('takes receipts off the old call-off before it compares', () => {
    const [c] = compareSchedules(
      schedule('2026-01-05', [item([{ from: '2026-01-07', quantity: 100 }, { from: '2026-01-09', quantity: 100 }, { from: '2026-01-14', quantity: 50 }], { cumReceived: 1000 })]),
      schedule('2026-01-08', [item([{ from: '2026-01-09', quantity: 100 }, { from: '2026-01-14', quantity: 80 }], { cumReceived: 1100 })]),
    );
    expect(c).toMatchObject({ status: 'changed', receivedBetween: 100, delta: 30 });
    expect(c!.rows).toEqual([{ from: '2026-01-09', to: '2026-01-09', old: 100, new: 100, delta: 0 }, { from: '2026-01-14', to: '2026-01-14', old: 50, new: 80, delta: 30 }]);
  });
  it('shows undelivered old demand as due at once', () => {
    const [c] = compareSchedules(
      schedule('2026-01-05', [item([{ from: '2026-01-07', quantity: 100 }], { cumReceived: 0 })]),
      schedule('2026-01-08', [item([{ type: 'backlog', period: 'none', quantity: 100 }], { cumReceived: 0 })]),
    );
    expect(c).toMatchObject({ status: 'same', rows: [{ old: 100, new: 100, delta: 0 }] });
  });
  it('compares days with weeks', () => {
    const [c] = compareSchedules(
      schedule('2026-01-05', [item([{ from: '2026-01-12', to: '2026-01-18', period: 'week', quantity: 500 }, { from: '2026-01-19', quantity: 10 }])]),
      schedule('2026-01-08', [item([{ from: '2026-01-13', quantity: 200 }, { from: '2026-01-15', quantity: 250 }, { from: '2026-01-19', quantity: 10 }, { from: '2026-01-26', quantity: 40 }])]),
    );
    expect(c!.rows).toEqual([
      { from: '2026-01-12', to: '2026-01-18', old: 500, new: 450, delta: -50 }, { from: '2026-01-19', to: '2026-01-19', old: 10, new: 10, delta: 0 },
      { from: '2026-01-26', to: '2026-01-26', old: 0, new: 40, delta: 40, beyond: true },
    ]);
    expect(c!.delta).toBe(-50);
  });
  it('handles a counter reset', () => {
    const [c] = compareSchedules(
      schedule('2025-12-20', [item([{ from: '2025-12-22', quantity: 100 }, { from: '2026-01-07', quantity: 60 }], { cumReceived: 9900 })]),
      schedule('2026-01-05', [item([{ from: '2026-01-07', quantity: 60 }], { cumReceived: 0, cumAtReset: 10_000 })]),
    );
    expect(c).toMatchObject({ counterReset: true, receivedBetween: 100, status: 'same' });
  });
  it('lists new parts and removed parts', () => {
    const a = schedule('2026-01-05', [item([], { customerPart: 'A' })]); const b = schedule('2026-01-06', [item([], { customerPart: 'B' })]);
    expect(compareSchedules(a, b).map((c) => c.status)).toEqual(['new', 'removed']);
    expect(compareSchedules(a, { ...b, replaces: 'period' }).map((c) => c.status)).toEqual(['new']);
  });
  it('nets what is in transit', () => {
    const p = cumulativePosition(item([{ type: 'backlog', period: 'none', quantity: 50 }, { from: '2026-01-07', quantity: 100 }, { from: '2026-01-09', quantity: 100 }], { cumReceived: 1000 }), 1080, '2026-01-07');
    expect(p).toMatchObject({ inTransit: 80, dueNow: 70, openTotal: 170 });
    expect(p.rows.map((r) => [r.required, r.open])).toEqual([[1050, 0], [1150, 70], [1250, 100]]);
    expect(cumulativePosition(item([{ from: '2026-01-07', quantity: 10 }]), undefined, '2026-01-01').openTotal).toBe(10);
  });
  it('lays a short-term call-off over the long-term one', () => {
    const long = item([{ from: '2026-01-07', quantity: 5 }, { from: '2026-01-12', to: '2026-01-18', period: 'week', quantity: 70 }, { from: '2026-01-19', to: '2026-01-25', period: 'week', quantity: 60 }]).demands;
    const short = item([{ type: 'firm', from: '2026-01-07', quantity: 9 }, { type: 'firm', from: '2026-01-13', quantity: 30 }]).demands;
    expect(overlayDemands(long, short).map((d) => [d.from, d.quantity])).toEqual([['2026-01-07', 9], ['2026-01-13', 30], ['2026-01-14', 40], ['2026-01-19', 60]]);
  });
  it('finds the commitment zone', () => {
    const day = (from: string): Demand => ({ type: 'agreement', period: 'day', quantity: 1, from, to: from });
    const released = item([], { releases: [{ kind: 'production', to: '2026-01-31' }, { kind: 'material', to: '2026-02-28' }] });
    expect(['2026-01-01', '2026-01-10', '2026-02-10', '2026-03-10'].map((d) => demandZone(day(d), released, '2026-01-05'))).toEqual(['overdue', 'firm', 'material', 'planning']);
    expect(['2026-01-10', '2026-02-10', '2026-06-10'].map((d) => demandZone(day(d), item([]), '2026-01-05', { firmDays: 14, materialDays: 60 }))).toEqual(['firm', 'material', 'planning']);
  });
});

const box = (serial: string, itemNo: number, quantity: number, extra: Partial<HandlingUnit> = {}): HandlingUnit =>
  ({ kind: 'single', serial, licencePlate: `1JUN123456789${serial}`, packagingCustomer: 'KLT6428', packagingSupplier: 'S-KLT', owner: 'customer', item: itemNo, quantity, auxiliary: [], children: [], ...extra });
const shipment = (): Shipment => ({
  kind: 'shipment', shipmentNo: '26010701', documentDate: '2026-01-07', documentTime: '14:25', despatchDate: '2026-01-07', despatchTime: '14:30', arrivalDate: '2026-01-08', arrivalTime: '06:00',
  customer: { id: '002003007', name: 'EXAMPLE OEM AG', street: 'Werkstrasse 1', city: 'Musterstadt', zip: '12345', country: 'DE' }, supplier: { id: '008009000', name: 'EXAMPLE PARTS GMBH' },
  shipFrom: { id: '01', duns: '123456789' }, shipTo: { id: '010' }, plant: '010', unloadingPoint: 'T12', carrier: { id: 'CARR1', name: 'EXAMPLE SPED.' }, truckPlate: 'B-AB 1234', trailerPlate: 'B-CD 5678', incoterm: 'FCA',
  meansKey: '01', freightTerms: '05', despatchType: '03', grossKg: 412, netKg: 340,
  items: [
    { deliveryNoteNo: '80012346', itemNo: 1, customerPart: ' 1K0123456A', supplierPart: 'EP-4711', description: 'Bracket left', quantity: 200, unit: 'PCE', originCountry: 'DE', orderNo: '5500001234', pointOfUse: 'LINE4', batch: 'B1', usage: 'S', preference: 'X' },
    { deliveryNoteNo: '80012346', itemNo: 2, customerPart: '1K0123457A', supplierPart: 'EP-4712', quantity: 120, unit: 'PCE', originCountry: 'TR', orderNo: '5500001234', pointOfUse: 'LINE4', usage: 'S', preference: 'X' },
  ],
  packages: [
    { kind: 'master', serial: '000000101', licencePlate: '6JUN123456789000000101', packagingCustomer: '0001PAL', owner: 'customer', auxiliary: [{ customer: '0001LID', count: 1, owner: 'customer' }], children: [201, 202, 203].map((n) => box(`000000${n}`, 0, 50, { batch: 'B1' })) },
    { kind: 'mixed', serial: '000000102', licencePlate: '5JUN123456789000000102', packagingCustomer: '0001PAL', owner: 'customer', auxiliary: [], children: [box('000000204', 0, 50, { batch: 'B1' }), box('000000206', 1, 60), box('000000208', 1, 60)] },
  ],
});

describe('shipments', () => {
  it('counts and sums', () => {
    expect(packageCount(shipment())).toBe(8);
    expect(packedQuantities(shipment())).toEqual([200, 120]);
  });
  it('survives VDA 4913', () => {
    const s = shipment();
    const w = writeVda('4913', shipmentToVda4913(s, { transmissionOld: 6, transmissionNew: 7 }));
    expect(w.issues).toEqual([]);
    const r = readMessage(encodeText(w.text, 'iso-8859-1').bytes);
    expect(r.issues.filter((i) => i.severity !== 'info')).toEqual([]);
    const back = first<Shipment>(r);
    expect(packedQuantities(back)).toEqual([200, 120]);
    const serials = (u: HandlingUnit[]): unknown[] => u.map((x) => [x.kind, x.serial, x.packagingCustomer, x.quantity ?? null, x.item ?? null, x.auxiliary, serials(x.children)]);
    expect(serials(back.packages)).toEqual(serials(s.packages));
    expect(back.items.map((i) => [i.customerPart, i.quantity, i.unit, i.originCountry, i.orderNo, i.batch])).toEqual(s.items.map((i) => [i.customerPart, i.quantity, i.unit, i.originCountry, i.orderNo, i.batch]));
    expect(back).toMatchObject({ shipmentNo: s.shipmentNo, plant: '010', unloadingPoint: 'T12', grossKg: 412, netKg: 340, arrivalDate: '2026-01-08', arrivalTime: '06:00', despatchTime: '14:30' });
  });
  it.each(['96A', '07A', '20B'] as DesadvRelease[])('survives DESADV D.%s', (release) => {
    const s = shipment();
    const w = writeEdifact(envelope, [shipmentToDesadv(s, { release })]);
    expect(w.issues).toEqual([]);
    const back = first<Shipment>(readMessage(w.text));
    const units = (u: HandlingUnit[]): unknown[] => u.map((x) => [x.kind, x.serial, x.licencePlate, x.packagingCustomer, x.quantity ?? null, x.item ?? null, release === '96A' ? 0 : x.auxiliary, units(x.children)]);
    if (release !== '96A') expect(units(back.packages)).toEqual(units(s.packages));
    expect(packedQuantities(back)).toEqual([200, 120]);
    expect(back.items.map((i) => [i.deliveryNoteNo, i.itemNo, i.customerPart, i.supplierPart, i.quantity, i.originCountry, i.pointOfUse])).toEqual(s.items.map((i) => [i.deliveryNoteNo, i.itemNo, i.customerPart, i.supplierPart, i.quantity, i.originCountry, i.pointOfUse]));
    expect(back).toMatchObject({ shipmentNo: s.shipmentNo, plant: '010', unloadingPoint: 'T12', grossKg: 412, netKg: 340, truckPlate: 'B-AB 1234', trailerPlate: 'B-CD 5678', incoterm: 'FCA', carrier: { id: 'CARR1' } });
  });
  it('reads the 4987 sample', () => {
    const s = first<Shipment>(readMessage(sample('edifact/desadv-d07a.edi')));
    expect(s.packages).toHaveLength(1);
    expect(s.packages[0]).toMatchObject({ kind: 'master', serial: '000000101', licencePlate: '6JUN123456789000000101' });
    expect(s.packages[0]!.children.map((c) => [c.serial, c.quantity])).toEqual([['000000201', 50], ['000000202', 50], ['000000203', 50], ['000000204', 50]]);
    expect(s).toMatchObject({ shipmentNo: 'SHP4711', shipFrom: { duns: '123456789' } });
  });
  it('passes its own checks and names each mistake', () => {
    const profile = { format: 'vda4913' as const, needsLicencePlate: true };
    expect(checkShipment(shipment(), profile)).toEqual([]);
    const codes = (change: (s: Shipment) => void, p = {}, c = {}): string[] => { const s = shipment(); change(s); return checkShipment(s, { ...profile, ...p }, c).map((i) => i.code); };
    expect(codes((s) => { s.netKg = 500; })).toEqual(['ship.net-over-gross']);
    expect(codes((s) => { s.shipmentNo = '123456789'; })).toEqual(['ship.number-length']);
    expect(codes((s) => { s.shipmentNo = 'SHP1'; })).toEqual(['ship.number-digits']);
    expect(codes(() => undefined, {}, { usedShipmentNos: new Set(['26010701']) })).toEqual(['ship.number-used']);
    expect(codes((s) => { delete s.unloadingPoint; }, { needsUnloadingPoint: true })).toEqual(['ship.no-unloading-point']);
    expect(codes((s) => { s.packages[0]!.children.pop(); })).toEqual(['ship.packed-quantity']);
    expect(codes((s) => { s.packages[0]!.children[1]!.serial = '000000201'; })).toEqual(['ship.serial-twice']);
    expect(codes((s) => { s.packages[1]!.kind = 'master'; })).toEqual(['ship.master-mixed']);
    expect(codes((s) => { delete s.packages[0]!.licencePlate; })).toEqual(['ship.no-plate']);
    expect(codes(() => undefined, { packagingCodes: ['KLT6428'] })).toEqual(['ship.packaging-unknown']);
    expect(codes(() => undefined, {}, { now: '2026-01-07T08:00' })).toEqual(['ship.future-despatch']);
    const callOffs = new Map([[' 1K0123456A', { orderNos: ['5500001234'], open: 150 }], [' 1K0123457A', { orderNos: [] }]]);
    expect(codes(() => undefined, {}, { callOffs })).toEqual(['ship.part-blank', 'ship.over-delivery']);
  });
});

const invoice = (): Invoice => {
  const base = {
    kind: 'invoice' as const, type: '380', no: '90001300', date: '2026-12-29', paymentDays: 30, currency: 'EUR', selfBilled: false, customer: { id: '1000', name: 'EXAMPLE OEM AG', vatId: 'DE111111111' }, supplier: { id: '0000123456', name: 'EXAMPLE PARTS GMBH', vatId: 'DE222222222' },
    shipTo: { id: '11' }, texts: ['Thank you'], charges: [{ code: 'FC', amount: 40, taxRate: 19, taxCategory: 'S' }],
    lines: [
      { no: 1, customerPart: '1K0123456A', supplierPart: 'EP-4711', description: 'Bracket left', quantity: 200, unit: 'PCE', unitPrice: 250, priceBasis: 100, amount: 500, taxRate: 19, taxCategory: 'S', deliveryNoteNo: '80001300', deliveryNoteItem: '1', deliveryNoteDate: '2026-12-28', orderNo: '5500001234', orderItem: '10', originCountry: 'DE', hsCode: '87082990' },
      { no: 2, customerPart: '1K0123457A', quantity: 3, unit: 'PCE', unitPrice: 3.333, priceBasis: 1, amount: 10, taxRate: 0, taxCategory: 'E', deliveryNoteNo: '80001300' },
    ],
  };
  return { ...base, ...invoiceTotals(base) };
};

describe('invoices', () => {
  it('adds up per tax rate', () => {
    expect(invoiceTotals(invoice())).toEqual({ taxes: [{ rate: 19, category: 'S', base: 540, amount: 102.6 }, { rate: 0, category: 'E', base: 10, amount: 0 }], net: 550, tax: 102.6, gross: 652.6 });
  });
  it.each(['96A', '07A'] as const)('survives INVOIC D.%s', (release) => {
    const i = invoice();
    const w = writeEdifact(envelope, [invoiceToInvoic(i, { release })]);
    expect(w.issues).toEqual([]);
    const back = first<Invoice>(readMessage(w.text));
    expect({ ...back, source: undefined, dueDate: undefined }).toEqual({ ...i, source: undefined, dueDate: undefined });
    expect(back.dueDate).toBe('2027-01-28');
    expect(checkInvoice(back)).toEqual([]);
  });
  it('finds wrong amounts', () => {
    const i = invoice();
    i.lines[0]!.amount = 501; i.gross = 700; delete i.supplier.vatId;
    expect(checkInvoice(i).map((x) => x.code)).toEqual(['inv.no-vat-id', 'inv.line-amount', 'inv.net', 'inv.tax', 'inv.gross']);
    // X12 asks for the VAT number only when tax is charged, and does not hold the invoice back.
    expect(checkInvoice(i, { format: 'x12' })[0]).toMatchObject({ code: 'inv.no-vat-id', severity: 'warning' });
    expect(checkInvoice({ ...i, tax: 0 }, { format: 'x12' }).map((x) => x.code)).not.toContain('inv.no-vat-id');
  });
  it('reads the 4938 sample', () => {
    const i = first<Invoice>(readMessage(sample('edifact/invoic-d07a.edi')));
    expect(i).toMatchObject({ net: 500, tax: 95, gross: 595, currency: 'EUR', dueDate: '2027-01-28', customer: { vatId: 'DE111111111' } });
    expect(checkInvoice(i)).toEqual([]);
  });
  it('matches self-billing lines with shipments and prices', () => {
    const i = invoice();
    const prices = new Map([['1K0123456A', { price: 250, basis: 100 }], ['1K0123457A', { price: 4, basis: 1 }]]);
    expect(matchSelfBilling(i, new Map([['80001300|1K0123456A', 210], ['80001300|1K0123457A', 3]]), prices).map((m) => [m.status, m.difference])).toEqual([['quantity', -25], ['price', -2]]);
    expect(matchSelfBilling(i, new Map(), prices).map((m) => m.status)).toEqual(['missing-shipment', 'missing-shipment']);
  });
});

describe('acknowledgements', () => {
  it('reads an accepting CONTRL', () => {
    expect(readMessage(sample('edifact/contrl-41.edi')).documents[0]!.acknowledgement).toEqual({ kind: 'syntax', ref: '10001', status: 'accepted', messages: [], errors: [] });
  });
  it('writes a CONTRL that names the wrong segment', () => {
    const text = "UNB+UNOC:3+A+B+261226:0815+77'UNH+9+APERAK:D:96A:UN'BGM+1'UNT+4+9'UNZ+1+77'";
    const r = readEdifact(text);
    const w = writeEdifact({ ...envelope, sender: { id: 'B' }, recipient: { id: 'A' } }, [contrlFor(r.interchanges[0]!, r.issues)]);
    expect(w.issues).toEqual([]);
    expect(readMessage(w.text).documents[0]!.acknowledgement).toMatchObject({ ref: '77', status: 'rejected', messages: [{ ref: '9', type: 'APERAK', accepted: false }], errors: [{ code: '29', segment: 3 }] });
  });
  it('reads a rejecting APERAK', () => {
    const r = readMessage("UNB+UNOC:3+A+B+261226:0815+77'UNH+9+APERAK:D:96A:UN'BGM+313+5+27'RFF+AAK:80001300'ERC+E17'FTX+AAO+++Unknown part'UNT+6+9'UNZ+1+77'");
    expect(r.documents[0]!.acknowledgement).toMatchObject({ kind: 'application', ref: '80001300', status: 'rejected', errors: [{ code: 'E17', text: 'Unknown part' }] });
  });
});

describe('issue texts', () => {
  it('has a text in three languages for every code in the source, and no leftovers', () => {
    const files = globSync('packages/{core,server}/src/**/*.ts', { exclude: (f) => String(f).endsWith('issues.ts') });
    const source = files.map((f) => readFileSync(f, 'utf8')).join('\n');
    const used = new Set([...source.matchAll(/'((?:file|vda|write|edi|x12|doc|ship|inv|form)\.[a-z0-9-]+)'/g)].map((m) => m[1]!));
    expect([...used].filter((c) => !issueTexts[c])).toEqual([]);
    expect(Object.entries(issueTexts).filter(([, t]) => !t.tr || !t.en || !t.de || t.tr === t.en)).toEqual([]);
    const unused = Object.keys(issueTexts).filter((c) => !used.has(c) && !c.startsWith('doc.'));
    expect(unused).toEqual([]);
  });
  it('uses the same placeholders in every language', () => {
    const keys = (t: string): string => [...new Set([...t.matchAll(/\{\w+\}/g)].map((m) => m[0]))].sort().join();
    expect(Object.entries(issueTexts).filter(([, t]) => keys(t.tr) !== keys(t.en) || keys(t.en) !== keys(t.de)).map(([c]) => c)).toEqual([]);
  });
  it('names fields', () => {
    expect(issueText({ code: 'edi.too-long', params: { field: '1004', value: 'x', max: 35 } }, 'de')).toBe('Dokumentennummer (1004) fasst höchstens 35 Zeichen: "x".');
    expect(issueText({ code: 'vda.bad-date', params: { field: 'transmissionDate', value: '269999' } }, 'en')).toContain('Transmission date');
  });
});

describe('every sample', () => {
  it.each(['4905-call-off', '4913-asn', '4915-short-term', '4916-jis'])('%s is explained without errors', (name) => {
    const r = readMessage(sample(`vda/${name}.vda`));
    expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(r.documents[0]!.business).toHaveLength(1);
  });
  it('answers calmly to other formats', () => {
    expect(readMessage('<a/>')).toMatchObject({ format: 'xml', documents: [], issues: [{ code: 'file.recognised-only' }] });
    expect(readMessage(new Uint8Array())).toMatchObject({ format: 'unknown', issues: [{ code: 'file.empty' }] });
  });
});

describe('VDA invoices', () => {
  it('reads VDA 4906 with a price per hundred, freight and VAT', () => {
    const r = readMessage(sample('vda/4906-invoice.vda')); const i = first<Invoice>(r);
    expect(r.issues.filter((x) => x.severity === 'error')).toEqual([]);
    expect(i).toMatchObject({ source: 'VDA 4906', type: '380', no: '90001300', date: '2026-12-26', currency: 'EUR', selfBilled: false, net: 495, tax: 94.05, gross: 589.05, customer: { id: '100200300', vatId: 'DE123456789' }, supplier: { id: '700800900', vatId: 'TR1234567890' } });
    expect(i.lines).toEqual([expect.objectContaining({ customerPart: '4711000815A', supplierPart: 'SUP-0815', quantity: 250, unitPrice: 184, priceBasis: 100, amount: 460, taxRate: 19, deliveryNoteNo: '80000002', deliveryNoteDate: '2026-12-23', originCountry: 'TR' })]);
    expect(i.charges).toEqual([expect.objectContaining({ code: 'FC', amount: 35 })]); expect(i.taxes).toEqual([expect.objectContaining({ rate: 19, base: 495, amount: 94.05 })]);
  });
  it('reads VDA 4908 and finds what was paid too little or is unknown', () => {
    const r = readMessage(sample('vda/4908-self-billing.vda')); const i = first<Invoice>(r);
    expect(r.issues).toEqual([]);
    expect(i).toMatchObject({ source: 'VDA 4908', type: '389', no: '70001234', dueDate: '2027-01-25', selfBilled: true, gross: 832, tax: 0, customer: { id: '100200300', vatId: 'DE123456789' }, supplier: { vatId: 'TR1234567890' } });
    expect(i.lines.map((l) => [l.deliveryNoteNo, l.quantity, l.unitPrice, l.amount])).toEqual([['80000002', 360, 1.8, 648], ['80000009', 100, 1.84, 184]]);
    const m = matchSelfBilling(i, new Map([['80000002|4711000815A', 360]]), new Map([['4711000815A', { price: 1.84, basis: 1 }]]));
    expect(m.map((x) => [x.status, x.shippedQuantity, x.agreedPrice, Math.round(x.difference * 100) / 100])).toEqual([['price', 360, 1.84, -14.4], ['missing-shipment', undefined, 1.84, 184]]);
  });
});

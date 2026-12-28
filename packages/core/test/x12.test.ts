import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  compareSchedules, cumulativePosition, demandZone, functionalAckFor, invoiceTo810, issueText, packedQuantities, readMessage, readX12, shipmentTo856, singlesOf, unitFromX12, unitToX12, writeX12, x12Codes, x12Elements, x12Segments, x12SetTitles, x12Trees,
} from '../src/index.ts';
import type { DemandSchedule, Invoice, ReadResult, SegmentInput, Shipment, TreeNode, X12SetInput } from '../src/index.ts';

const dir = new URL('../../../samples/x12/', import.meta.url);
const sample = (name: string): string => readFileSync(new URL(name, dir), 'utf8');
const first = <T>(r: ReadResult): T => r.documents[0]!.business[0] as T;
const envelope = { sender: { id: 'CUS', qualifier: 'ZZ' }, recipient: { id: 'SUP', qualifier: 'ZZ' }, date: '2026-12-28', time: '08:15', ref: '7' };
/** A set as a customer would send it, with any version. The writer refuses old versions only by its issues, which are not of interest here. */
const file = (type: string, segments: SegmentInput[], more: object = {}): string => writeX12({ ...envelope, ...more }, [{ type, segments }]).text;
const bad = (text: string): string[] => readX12(text).issues.filter((x) => x.severity !== 'info').map((x) => `${x.code}@${x.line ?? ''}`);
const demands = (s: DemandSchedule, k = 0): unknown[] => s.items[k]!.demands.map((d) => [d.type, d.from, d.to, d.quantity]);

describe('X12 dictionaries', () => {
  it('knows every segment, element and code list that is used', () => {
    const tags = new Set<string>();
    const walk = (n: TreeNode): void => { tags.add(n.tag); if (n.kind === 'group') n.children.forEach(walk); };
    Object.values(x12Trees).forEach((t) => t.children.forEach(walk));
    expect([...tags].filter((t) => !x12Segments[t])).toEqual([]);
    const used = new Set(Object.values(x12Segments).flatMap((s) => s.layout.flatMap((p) => p.codes)));
    expect([...used].filter((e) => e !== '-' && !x12Elements[e])).toEqual([]);
    expect(Object.keys(x12Elements).filter((e) => !used.has(e))).toEqual([]);
    expect(Object.keys(x12Codes).filter((e) => !used.has(e))).toEqual([]);
  });
  it('has all three languages everywhere', () => {
    const texts = [...Object.values(x12Elements).map((e) => e.label), ...Object.values(x12Segments).map((s) => s.title), ...Object.values(x12Codes).flatMap((c) => Object.values(c)), ...Object.values(x12SetTitles)];
    expect(texts.filter((t) => !t.tr || !t.en || !t.de)).toEqual([]);
    expect(texts.length).toBeGreaterThan(700);
  });
  it('has codes that fit into their element', () => {
    for (const [element, list] of Object.entries(x12Codes)) for (const code of Object.keys(list)) expect(code.length, `${element} ${code}`).toBeLessThanOrEqual(x12Elements[element]!.max);
  });
  it('builds the loops', () => {
    const lin = x12Trees['830']!.children.find((n) => n.tag === 'LIN');
    expect(lin).toMatchObject({ kind: 'group', min: 1, max: Number.MAX_SAFE_INTEGER });
    expect(lin?.kind === 'group' && lin.children.filter((n) => n.kind === 'group').map((n) => n.tag)).toEqual(['SLN', 'N1', 'LM', 'FST', 'SDP', 'SHP']);
    expect(x12Trees['997']!.children.map((n) => n.tag)).toEqual(['ST', 'AK1', 'AK2', 'AK9', 'SE']);
  });
  it('translates units both ways', () => {
    for (const u of ['PCE', 'KGM', 'GRM', 'TNE', 'MTR', 'MMT', 'MTK', 'MTQ', 'LTR', 'SET', 'PR']) { expect(unitToX12(u)).toHaveLength(2); expect(unitFromX12(unitToX12(u))).toBe(u); }
    expect([unitFromX12('EA'), unitToX12('PCE', 'EA'), unitFromX12('ST'), unitFromX12('')]).toEqual(['PCE', 'EA', 'SET', 'PCE']);
  });
});

describe('X12 samples', () => {
  it.each(readdirSync(dir))('%s has no findings', (name) => {
    const r = readMessage(sample(name));
    expect(r.format).toBe('x12');
    expect(r.issues).toEqual([]);
    expect(r.documents).toHaveLength(1);
    expect(r.lines.flatMap((x) => x.fields.filter((f) => !/ /.test(f.key)))).toEqual([]);
  });
  it('explains values', () => {
    const { lines } = readMessage(sample('830-planning-schedule.x12'));
    const of = (raw: string): (typeof lines)[number] => lines.find((x) => x.raw.startsWith(raw))!;
    expect(of('ST*').title.tr).toBe('Mesaj başlığı: 830 Planlı çağrı');
    expect(of('FST*10080').title.en).toBe('Forecast schedule: Firm');
    expect(of('FST*10080').fields.map((f) => [f.key, f.display ?? f.meaning?.en ?? f.raw])).toEqual([['01 380', '10080'], ['02 680', 'Firm'], ['03 681', 'Discrete date'], ['04 373', '2027-01-04']]);
    expect(of('PO4').fields.at(-1)?.meaning?.de).toBe('Karton, Standard');
    expect(of('ISA').fields.find((f) => f.key === '06 I06')?.display).toBe('MUSTERMOTORS');
    expect(readMessage(sample('810-invoice.x12')).lines.find((x) => x.tag === 'TDS')!.fields[0]!.display).toBe('2417.90');
  });
  it('indents the levels of a ship notice by their parents', () => {
    const { lines } = readMessage(sample('856-ship-notice-packs.x12'));
    expect(lines.filter((x) => x.tag === 'HL').slice(0, 5).map((x) => [x.fields.find((f) => f.key === '03 735')!.raw, x.depth])).toEqual([['S', 3], ['T', 4], ['P', 5], ['I', 6], ['P', 5]]);
  });
});

describe('X12 call-offs', () => {
  it('reads 830 with cumulative quantities', () => {
    const r = readMessage(sample('830-planning-schedule.x12')); const s = first<DemandSchedule>(r);
    expect(r.documents[0]).toMatchObject({ type: '830', release: '004010', ref: '830-00051', sender: 'MUSTERMOTORS', recipient: '700800900', test: false, interchangeRef: '000000051' });
    expect(s).toMatchObject({ source: 'X12 830 004010', scope: 'long-term', replaces: 'all', transmissionNo: '0051', date: '2026-12-28', horizonFrom: '2026-12-28', horizonTo: '2027-03-31', customer: { id: 'MM100', name: 'Muster Motors' }, supplier: { id: '700800' } });
    expect(s.items[0]).toMatchObject({
      plant: 'P010', unloadingPoint: 'T12', pointOfUse: 'LINE-3', customerPart: '4711000815A', description: 'BRACKET LH', orderNo: '5500012345', orderItem: '10', callOffNo: '0051', unit: 'PCE', cumReceived: 9600, cumResetDate: '2026-01-01', dateBasis: 'delivery',
      receipts: [{ quantity: 480, date: '2026-12-22', deliveryNoteNo: '80001290' }], packaging: [{ customer: 'CTN90', capacity: 48 }], horizonEnd: '2027-03-31',
      releases: [{ kind: 'production', from: '2026-01-01', to: '2027-01-17', cumulative: 11520 }, { kind: 'material', from: '2026-01-01', to: '2027-02-14', cumulative: 16320 }],
    });
    expect(demands(s)).toEqual([
      ['firm', '2027-01-04', '2027-01-04', 480], ['firm', '2027-01-06', '2027-01-06', 480], ['production', '2027-01-11', '2027-01-17', 960], ['material', '2027-01-18', '2027-01-24', 960],
      ['material', '2027-02-01', '2027-02-28', 3840], ['planning', '2027-03-01', '2027-03-31', 3840],
    ]);
    expect(s.items[0]!.demands.map((d) => d.period)).toEqual(['day', 'day', 'week', 'week', 'month', 'month']);
    expect(s.items[0]!.demands.map((d) => demandZone(d, s.items[0]!, '2026-12-28'))).toEqual(['firm', 'firm', 'firm', 'material', 'material', 'planning']);
    expect(cumulativePosition(s.items[0]!, 9600, '2026-12-28').rows.at(-1)!.required).toBe(20160);
  });
  it('separates what is overdue and keeps capacities out of the demands', () => {
    const s = first<DemandSchedule>(readMessage(sample('830-planning-schedule.x12')));
    expect(demands(s, 1)).toEqual([['backlog', undefined, undefined, 240], ['firm', '2027-01-04', '2027-01-04', 480], ['planning', '2027-01-11', '2027-01-17', 960], ['planning', '2027-02-01', '2027-03-31', 3840]]);
    expect(s.items[1]!.texts).toEqual(['Carried over into the next model year', 'FST N 5000 (2027-01-11 - 2027-01-17)']);
  });
  it('reads 862', () => {
    const s = first<DemandSchedule>(readMessage(sample('862-shipping-schedule.x12')));
    expect(s).toMatchObject({ scope: 'short-term', replaces: 'period', transmissionNo: '00307', documentNo: '862-00307' });
    expect(s.items[0]).toMatchObject({ dateBasis: 'despatch', cumReceived: 9600, orderNo: '5500012345', receipts: [{ quantity: 480, date: '2026-12-21', deliveryNoteNo: '1290' }] });
    expect(s.items[0]!.demands.map((d) => [d.from, d.time, d.quantity])).toEqual([['2027-01-04', '06:00', 240], ['2027-01-04', '14:00', 240], ['2027-01-06', '06:00', 240], ['2027-01-06', '14:00', 240]]);
  });
  const head = (quantities: string, purpose = '05'): SegmentInput[] => [['BFR', purpose, 'R1', '1', 'DL', quantities, '20261228', '20270331', '20261228'], ['LIN', undefined, 'BP', ' 77 A'], ['UIT', 'EA']];
  it('keeps the leading blank of a part number and takes discrete quantities as they are', () => {
    const r = readMessage(file('830', [...head('A'), ['FST', 100, 'C', 'W', '20270104'], ['FST', 200, 'D', 'T', '20270111']])); const s = first<DemandSchedule>(r);
    expect(s.items[0]!.customerPart).toBe(' 77 A');
    expect(demands(s)).toEqual([['firm', '2027-01-04', '2027-01-10', 100], ['planning', '2027-01-11', '2027-02-07', 200]]);
    expect(r.issues.map((i) => i.code)).toEqual([]);
  });
  it('says so when cumulative quantities have no start', () => {
    const r = readMessage(file('830', [...head('C'), ['FST', 900, 'C', 'D', '20270104'], ['FST', 1000, 'C', 'D', '20270105']]));
    expect(demands(first(r)).map((d) => (d as unknown[])[3])).toEqual([900, 100]);
    expect(r.issues.map((i) => [i.code, i.params?.count])).toEqual([['doc.no-cumulative', 1]]);
  });
  it('does not take a cancelled call-off for a new one', () => {
    const r = readMessage(file('830', [...head('A', '01'), ['FST', 900, 'C', 'D', '20270104']]));
    expect(r.documents[0]!.business).toEqual([]);
    expect(r.issues.map((i) => i.code)).toEqual(['doc.cancellation']);
  });
  it('takes periods that all start on the first day of the counter', () => {
    const s = first<DemandSchedule>(readMessage(file('830', [...head('C'), ['FST', 500, 'D', 'F', '20260803', '20270110'], ['FST', 700, 'D', 'F', '20260803', '20270117'], ['SHP', '02', 400, '011', '20260803', undefined, '20261222']])));
    expect(demands(s)).toEqual([['planning', '2026-08-03', '2027-01-10', 100], ['planning', '2027-01-11', '2027-01-17', 200]]);
  });
  it('spreads SDQ over the plants', () => {
    const s = first<DemandSchedule>(readMessage(file('830', [...head('A'), ['FST', 300, 'C', 'D', '20270104'], ['SDQ', 'EA', '92', 'P1', 100, 'P2', 200], ['FST', 50, 'C', 'D', '20270105'], ['SDQ', 'EA', '92', 'P2', 50]])));
    expect(s.items.map((i) => [i.plant, i.demands.map((d) => d.quantity)])).toEqual([['P1', [100, 0]], ['P2', [200, 50]]]);
  });
  it('reads an old version with six digit dates and segments in another order', () => {
    const text = [
      'ISA*00*          *00*          *ZZ*CUS            *ZZ*SUP            *261228*0815*U*00200*000000009*0*P*<', 'GS*PS*CUS*SUP*261228*0815*9*X*002001FORD', 'ST*830*0001', 'BFR*05**0009*DL*C*261228*270331*261228', 'N1*ST**92*AB12C',
      'LIN**BP* E1 5000 AB', 'UNT*EA', 'REF*DK*D4', 'NTE**CALL US', 'FST*480*C*W*270104', 'FST*11000*D*W*270111', 'FST*12000*D*W*270118', 'ATH*FI*270117*11000**260803', 'SHP*01*240*011*261221', 'SHP*02*10000*011*260803**261221', 'CTT*1', 'SE*15*0001', 'GE*1*9', 'IEA*1*000000009',
    ].join('\n');
    const r = readMessage(`${text}\n`); const s = first<DemandSchedule>(r);
    expect(r.issues.filter((i) => i.severity !== 'info')).toEqual([]);
    expect(r.issues.map((i) => i.code)).toContain('x12.order');
    expect(s.items[0]).toMatchObject({ customerPart: ' E1 5000 AB', plant: 'AB12C', unloadingPoint: 'D4', texts: ['CALL US'], cumReceived: 10000, unit: 'PCE' });
    // This version states firm weeks as net quantities, the later ones cumulative.
    expect(demands(s)).toEqual([['firm', '2027-01-04', '2027-01-10', 480], ['production', '2027-01-11', '2027-01-17', 520], ['planning', '2027-01-18', '2027-01-24', 1000]]);
  });
  it('compares two of them', () => {
    const a = first<DemandSchedule>(readMessage(sample('830-planning-schedule.x12'))); const b = structuredClone(a);
    b.items[0]!.demands[0]!.quantity += 48;
    expect(compareSchedules(a, b).map((x) => [x.status, x.delta])).toEqual([['changed', 48], ['same', 0]]);
  });
});

describe('X12 ship notices', () => {
  const rewrite = (name: string, set: (s: Shipment) => X12SetInput, ref: string): string =>
    writeX12({ sender: { id: '700800900', qualifier: '01' }, recipient: { id: 'MUSTERMOTORS', qualifier: 'ZZ' }, date: '2026-12-28', time: '08:15', ref, lineBreaks: true }, [set(first<Shipment>(readMessage(sample(name))))]).text.replaceAll('\r\n', '\n');
  it('reads and writes the two level structures without a difference', () => {
    // The short structure does not say which boxes stood on a mixed pallet, so only the count of the pallets differs.
    const rest = (t: string): string => t.replace(/TD1\*.*\n|SE\*.*\n/g, '');
    expect(rest(rewrite('856-ship-notice.x12', (s) => shipmentTo856(s, { shipped: [10128, 7248] }), '1301'))).toBe(rest(sample('856-ship-notice.x12')));
    expect(rewrite('856-ship-notice-packs.x12', (s) => shipmentTo856(s, { shipped: [10128, 7248], hierarchy: 'pack' }), '1302')).toBe(sample('856-ship-notice-packs.x12'));
  });
  it('reads the whole shipment', () => {
    const s = first<Shipment>(readMessage(sample('856-ship-notice-packs.x12')));
    expect(s).toMatchObject({
      shipmentNo: '1301', documentFunction: '9', despatchDate: '2026-12-28', despatchTime: '08:00', arrivalDate: '2027-01-04', plant: 'P010', unloadingPoint: 'T12', trailerPlate: '34DM123', transportOrderNo: 'BL-77120', incoterm: 'FCA', grossKg: 612.5, netKg: 480,
      customer: { id: 'MUSTERMOTORS' }, supplier: { id: '700800' }, carrier: { id: 'DEMO', name: 'Demo Lojistik' },
    });
    expect(s.items.map((i) => [i.itemNo, i.customerPart, i.quantity, i.deliveryNoteNo, i.orderItem, i.batch, i.originCountry])).toEqual([[1, '4711000815A', 528, '80001301', '10', 'L2612', 'TR'], [2, '4711000816A', 48, '80001301', '20', undefined, 'TR']]);
    expect(packedQuantities(s)).toEqual([528, 48]);
    expect(s.packages.map((u) => [u.kind, u.serial, u.children.length])).toEqual([['master', '600000201', 10], ['mixed', '500000202', 2]]);
  });
  it('lists the master label only for pallets of one part', () => {
    const s = first<Shipment>(readMessage(sample('856-ship-notice.x12')));
    expect(singlesOf(s.packages).map((u) => [u.serial, u.quantity])).toEqual([['600000201', 480], ['200000311', 48], ['200000312', 48]]);
  });
  it('writes a cancellation, DUNS numbers and the licence plate', () => {
    const s = first<Shipment>(readMessage(sample('856-ship-notice-packs.x12')));
    s.documentFunction = '1'; s.shipTo = { duns: '123456789' }; delete s.plant; s.packages[0]!.licencePlate = '6JUN700800900600000201';
    const w = writeX12(envelope, [shipmentTo856(s, { hierarchy: 'pack' })]); const back = first<Shipment>(readMessage(w.text));
    expect(w.issues).toEqual([]);
    expect(back).toMatchObject({ documentFunction: '1', shipTo: { duns: '123456789' } });
    expect(back.packages[0]).toMatchObject({ serial: '600000201', licencePlate: '6JUN700800900600000201' });
  });
  it('reads packages below their item, serial ranges and pounds', () => {
    const s = first<Shipment>(readMessage(file('856', [
      ['BSN', '00', 'A77', '20261228', '0800', '0002'], ['HL', '1', undefined, 'S'], ['TD1', 'PLT90', 2, undefined, undefined, undefined, 'G', 1000, 'LB'], ['N1', 'ST', undefined, '92', 'P1'],
      ['HL', '2', '1', 'O'], ['PRF', 'PO-9'], ['REF', 'PK', 'LS1'], ['HL', '3', '2', 'I'], ['LIN', undefined, 'BP', 'X1'], ['SN1', undefined, 60, 'EA'], ['HL', '4', '3', 'P'], ['TD1', 'CTN25', 3], ['MAN', 'CP', '0098', '0100'],
    ])));
    expect(s).toMatchObject({ grossKg: 453.592, items: [{ customerPart: 'X1', quantity: 60, orderNo: 'PO-9', deliveryNoteNo: 'LS1' }] });
    expect(s.packages.map((u) => [u.serial, u.quantity, u.item, u.packagingCustomer])).toEqual([['0098', 20, 0, 'CTN25'], ['0099', 20, 0, 'CTN25'], ['0100', 20, 0, 'CTN25']]);
  });
});

describe('X12 invoices', () => {
  it('reads and writes an invoice without a difference', () => {
    const i = first<Invoice>(readMessage(sample('810-invoice.x12')));
    expect(i).toMatchObject({ type: '380', no: 'F2026-0412', date: '2026-12-28', dueDate: '2027-01-27', paymentDays: 30, currency: 'USD', net: 2014.92, tax: 402.98, gross: 2417.9, supplier: { id: '700800', vatId: 'TR1234567890' }, shipTo: { id: 'P010' } });
    expect(i.lines.map((x) => [x.customerPart, x.unitPrice, x.priceBasis, x.amount, x.taxRate, x.deliveryNoteNo, x.deliveryNoteDate, x.orderItem])).toEqual([['4711000815A', 3.42, 1, 1805.76, 20, '80001301', '2026-12-28', '10'], ['4711000816A', 342, 100, 164.16, 20, '80001301', '2026-12-28', '20']]);
    expect(i.charges).toEqual([{ code: 'FC', amount: 45, taxRate: 20, taxCategory: 'S' }]);
    expect(writeX12({ sender: { id: '700800900', qualifier: '01' }, recipient: { id: 'MUSTERMOTORS', qualifier: 'ZZ' }, date: '2026-12-28', time: '08:15', ref: '412', lineBreaks: true }, [invoiceTo810(i)]).text.replaceAll('\r\n', '\n')).toBe(sample('810-invoice.x12'));
  });
  it('keeps a price basis that X12 has no code for, and a line amount that was agreed', () => {
    const i = first<Invoice>(readMessage(sample('810-invoice.x12')));
    Object.assign(i.lines[0]!, { unitPrice: 34.2, priceBasis: 10 }); i.lines[1]!.amount = 164.2;
    const back = first<Invoice>(readMessage(writeX12(envelope, [invoiceTo810(i)]).text));
    expect(back.lines.map((x) => [x.unitPrice, x.priceBasis, x.amount])).toEqual([[3.42, 1, 1805.76], [342, 100, 164.2]]);
  });
  it('reads credit notes, discounts and rates that are not decimal', () => {
    const i = first<Invoice>(readMessage(file('810', [['BIG', '20261228', 'C1', undefined, undefined, undefined, undefined, 'CR'], ['IT1', '1', 10, 'EA', 5, undefined, 'BP', 'A'], ['TXI', 'GS', 2.5, 5], ['TDS', '4250'], ['TXI', 'GS', 2.5, 5], ['SAC', 'A', 'C310', undefined, undefined, '1000']])));
    expect(i).toMatchObject({ type: '381', currency: 'USD', gross: 42.5, tax: 2.5, net: 40, charges: [{ amount: 10, deduction: true }], lines: [{ taxRate: 5 }] });
  });
});

describe('X12 acknowledgements', () => {
  it('reads 997, 824 and TA1', () => {
    expect(readMessage(sample('997-acknowledgement.x12')).documents[0]!.acknowledgement).toEqual({ kind: 'syntax', ref: '1301', status: 'accepted', messages: [{ ref: '0001', type: '856', accepted: true }], errors: [] });
    expect(readMessage(sample('824-application-advice.x12')).documents[0]!.acknowledgement).toEqual({
      kind: 'application', ref: '1301', status: 'rejected', messages: [{ ref: '1301', type: '856', accepted: false }], errors: [{ code: '848', text: 'Purchase order is closed Please send the notice again with the current order (5500012345)', segment: 24 }],
    });
    const ta1 = sample('997-acknowledgement.x12').replace(/GS\*[\s\S]*GE\*1\*52~\n/, 'TA1*000001301*261228*0815*R*009~\n').replace('IEA*1', 'IEA*0');
    const r = readMessage(ta1);
    expect(r.issues).toEqual([]);
    expect(r.documents).toMatchObject([{ type: 'TA1', ref: '000001301', business: [], acknowledgement: { status: 'rejected', errors: [{ code: '009', text: 'Unknown receiver ID' }] } }]);
  });
  it('accepts a good file and rejects a broken one with its position', () => {
    const answer = (text: string): SegmentInput[][] => { const r = readX12(text); return functionalAckFor(r.interchanges[0]!, r.issues).map((s) => [...s.segments]); };
    expect(answer(sample('830-planning-schedule.x12'))).toEqual([[['AK1', 'PS', '51'], ['AK2', '830', '0001'], ['AK5', 'A'], ['AK9', 'A', 1, 1, 1]]]);
    const broken = sample('862-shipping-schedule.x12').replace('UIT*PC~\n', '');
    expect(answer(broken)).toEqual([[['AK1', 'SS', '307'], ['AK2', '862', '0001'], ['AK3', 'UIT', '7', undefined, '3'], ['AK5', 'R', '4', '5'], ['AK9', 'R', 1, 1, 0]]]);
    expect(answer(sample('997-acknowledgement.x12'))).toEqual([]);
    // The partner reads the rejection with its place.
    const r = readX12(broken); const back = readMessage(writeX12(envelope, functionalAckFor(r.interchanges[0]!, r.issues)).text);
    expect(back.issues).toEqual([]);
    expect(back.documents[0]!.acknowledgement).toMatchObject({ status: 'rejected', ref: '307', errors: [{ code: '4', text: 'Wrong number of segments' }, { code: '5' }, { code: '3', text: 'Mandatory segment missing (UIT)', segment: 7 }] });
  });
  it('does not accept a call-off with a demand line that cannot be read', () => {
    const text = sample('862-shipping-schedule.x12').replace('FST*480', 'FST*4X0').replace('FST*240*C*D*20270104**010*0600', 'FST*240*C*D*20271304**010*0600'); const r = readMessage(text);
    expect(r.issues.filter((i) => i.code === 'doc.demand-lost').map((i) => [i.severity, i.line, i.params!.part, i.params!.value])).toEqual([['error', 12, '4711000815A', '20271304'], ['error', 14, '4711000815A', '4X0']]);
    expect(functionalAckFor(r.x12[0]!, r.issues)[0]!.segments.slice(2, -1)).toEqual([
      ['AK3', 'FST', '10', undefined, '8'], ['AK4', '4', '373', '8', '20271304'], ['AK3', 'FST', '12', undefined, '8'], ['AK4', '1', '380', '6', '4X0'], ['AK5', 'R', '5'],
    ]);
  });
  it('accepts part of a group', () => {
    const sets = [sample('862-shipping-schedule.x12')].flatMap((t) => { const { segments } = readX12(t).interchanges[0]!.groups[0]!.sets[0]!; return [segments, segments]; });
    const body = sets.map((s, i) => s.filter((x) => i === 0 || x.tag !== 'UIT').map((x) => x.raw).join('~').replace('ST*862*0001', `ST*862*000${i + 1}`).replace(/SE\*\d+\*0001/, `SE*${s.length - i}*000${i + 1}`)).join('~');
    const text = sample('862-shipping-schedule.x12').replace(/ST\*[\s\S]*GE\*1/, `${body}~GE*2`);
    const r = readX12(text);
    expect(functionalAckFor(r.interchanges[0]!, r.issues)[0]!.segments.at(-1)).toEqual(['AK9', 'P', 2, 2, 1]);
  });
});

describe('X12 files as they come', () => {
  const base = sample('862-shipping-schedule.x12');
  const variants: [string, string][] = [
    ['one line', base.replaceAll('\n', '')], ['CRLF', base.replaceAll('\n', '\r\n')], ['line ends as terminator', base.replaceAll('~\n', '\n')], ['CRLF as terminator', base.replaceAll('~\n', '\r\n')],
    ['other separators', base.replaceAll('*', '|').replaceAll('>', ':').replaceAll('~', '\u001c')], ['fixed line length', base.replaceAll('\n', '').replace(/.{80}/g, '$&\n')], ['a line in front', `\n\n${base}\n\n`],
  ];
  it.each(variants)('%s', (_, text) => {
    const r = readMessage(text);
    expect(r.issues.filter((i) => i.code !== 'edi.line-breaks')).toEqual([]);
    expect(first<DemandSchedule>(r)).toEqual(first<DemandSchedule>(readMessage(base)));
  });
  it('reads version 005010 with its repetition separator', () => {
    const r = readX12(file('862', [['BSS', '05', 'A', '20261228', 'DL', '20261228', '20270104', '1'], ['LIN', undefined, 'BP', 'A'], ['UIT', 'EA'], ['REF', 'ZZ', 'x'], ['FST', 1, 'C', 'D', '20270104']], { version: '005010' }).replace('REF*ZZ*x', 'REF*ZZ*x^y'));
    expect(r.interchanges[0]).toMatchObject({ version: '00501', separators: { repetition: '^' } });
    expect(r.lines.find((x) => x.tag === 'REF')!.fields.map((f) => [f.key, f.raw])).toEqual([['01 128', 'ZZ'], ['02 127', 'x'], ['02*2 127', 'y']]);
    expect(r.issues.map((i) => i.code)).toEqual(['x12.other-version']);
  });
  it('reads two interchanges and two groups', () => {
    const r = readMessage(base + sample('830-planning-schedule.x12'));
    expect(r.documents.map((d) => [d.type, d.interchangeRef])).toEqual([['862', '000000307'], ['830', '000000051']]);
    expect(r.issues).toEqual([]);
    const two = writeX12(envelope, [shipmentTo856(first(readMessage(sample('856-ship-notice.x12')))), invoiceTo810(first(readMessage(sample('810-invoice.x12'))))]);
    expect(two.issues).toEqual([]);
    expect(readX12(two.text).interchanges[0]!.groups.map((g) => [g.functional, g.ref])).toEqual([['SH', '71'], ['IN', '72']]);
  });
  it.each([
    ['wrong count', base.replace(/SE\*\d+/, 'SE*99'), ['x12.count@21']], ['wrong control number', base.replace(/(SE\*\d+)\*0001/, '$1*0002'), ['x12.reference@21']],
    ['no SE', base.replace(/SE\*.*\n/, ''), ['x12.no-end@21']], ['cut off', base.slice(0, base.indexOf('FST*480')), ['x12.no-end@13', 'x12.no-end@13', 'x12.no-end@']],
    ['wrong group count', base.replace('GE*1', 'GE*2'), ['x12.count@22']], ['bad date', base.replace('20261228*SH', '20261328*SH'), ['x12.bad-date@4']], ['bad number', base.replace('FST*480', 'FST*4X0'), ['x12.not-numeric@14']],
    ['unknown segment', base.replace('CTT*1', 'QQQ*1~\nCTT*1').replace(/SE\*19/, 'SE*20'), ['x12.not-allowed@20']], ['mandatory element', base.replace('BSS*05*862-00307*', 'BSS*05**'), ['x12.missing-element@4']],
    ['other text', `HELLO ${base}BYE`, ['edi.leading-text@', 'edi.trailing-text@']], ['no fixed widths', base.replace('MUSTERMOTORS   *01', 'MUSTERMOTORS*01'), ['x12.isa-length@1']],
  ])('%s', (_, text, expected) => { expect(bad(text).sort()).toEqual([...expected].sort()); });
  it('does not stumble over nonsense', () => {
    expect(bad('ISA*')).toEqual(['x12.isa-broken@']);
    expect(bad('ISA*00~')).toEqual(['x12.isa-broken@']);
    expect(readMessage(`ISA${'*x'.repeat(16)}>~`).issues.some((i) => i.severity === 'error')).toBe(true);
    for (let n = 0; n < base.length; n += 7) expect(() => readMessage(base.slice(0, n)), String(n)).not.toThrow();
    for (const name of readdirSync(dir)) { const t = sample(name); for (let n = 0; n < t.length; n += 23) expect(() => readMessage(t.slice(0, n) + t.slice(n + 11)), `${name} ${n}`).not.toThrow(); }
  });
  it('shows other sets segment by segment', () => {
    const r = readMessage(base.replace('ST*862', 'ST*850'));
    expect(r.documents[0]).toMatchObject({ type: '850', title: { en: 'Purchase order' }, business: [] });
    expect(r.issues.map((i) => i.code)).toEqual(['x12.unknown-set']);
    expect(r.lines).toHaveLength(23);
  });
  it('names the element in a finding', () => {
    const issue = readX12(base.replace('20261228*SH', '20261328*SH')).issues[0]!;
    expect(issueText(issue, 'tr')).toBe('Tarih (373) geçerli bir tarih değil: "20261328".');
  });
});

describe('X12 writer', () => {
  it('computes the envelope', () => {
    const { text, issues } = writeX12({ ...envelope, test: true, ackRequested: true, groupSender: 'APP', separators: { component: ':' } }, [{ type: '997', segments: [['AK1', 'SH', '1'], ['AK9', 'A', 1, 1, 1]] }]);
    expect(issues.map((i) => i.code)).toEqual([]);
    expect(text).toBe('ISA*00*          *00*          *ZZ*CUS            *ZZ*SUP            *261228*0815*U*00401*000000007*1*T*:~GS*FA*APP*SUP*20261228*0815*7*X*004010~ST*997*0001~AK1*SH*1~AK9*A*1*1*1~SE*4*0001~GE*1*7~IEA*1*000000007~');
  });
  it('replaces separators in the data and says so', () => {
    const s = first<Shipment>(readMessage(sample('856-ship-notice.x12'))); s.carrier.name = 'A*B ~ C>D';
    const w = writeX12(envelope, [shipmentTo856(s)]);
    expect(w.text).toContain('*M*A B   C D~');
    expect(w.issues.map((i) => [i.severity, i.code])).toEqual([['warning', 'x12.replaced']]);
  });
  it('does not let a file pass that the partner would reject', () => {
    const s = first<Shipment>(readMessage(sample('856-ship-notice.x12'))); s.items[0]!.orderNo = 'X'.repeat(23); s.trailerPlate = '12345678901';
    const w = writeX12({ ...envelope, ref: 'abc', recipient: { id: '', qualifier: 'ZZ' } }, [shipmentTo856(s)]);
    expect(w.issues.filter((i) => i.severity === 'error').map((i) => i.code).sort()).toEqual(expect.arrayContaining(['x12.bad-ref', 'x12.no-id', 'x12.too-long', 'x12.too-long']));
  });
});

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contrlFor, issueText, orderDifferences, orderState, readMessage } from '../src/index.ts';
import type { Order, ReadResult, Remittance, StockReport, TransportStatus } from '../src/index.ts';

const sample = (name: string): Uint8Array => readFileSync(new URL(`../../../samples/edifact/${name}.edi`, import.meta.url));
const message = (type: string, release: string, body: string): ReadResult => {
  const lines = body.trim().split('\n').map((x) => x.trim());
  return readMessage(`UNB+UNOC:3+BUYERID:ZZ+SUPPLIERID:ZZ+261230:0600+1'\nUNH+1+${type}:D:${release}:UN'\n${lines.join('\n')}\nUNT+${lines.length + 2}+1'\nUNZ+1+1'`);
};
const first = <T>(r: ReadResult): T => r.documents[0]!.business[0] as T;
const codes = (r: ReadResult): string[] => r.issues.map((i) => i.code);

describe('samples', () => {
  it.each([['invrpt-d13a', 'stock', []], ['iftsta-d01b', 'status', []], ['remadv-d04a', 'remittance', ['doc.remittance-deduction']], ['orders-d96a', 'order', []], ['ordchg-d96a', 'order', ['doc.order-change']]])('%s follows its structure', (name, kind, issues) => {
    const r = readMessage(sample(name));
    expect(r.documents[0]!.business.map((b) => b.kind)).toEqual([kind]); expect(codes(r)).toEqual(issues);
    expect(r.lines.every((l) => l.title.de !== 'Unbekanntes Segment')).toBe(true);
  });
});

describe('INVRPT', () => {
  it('separates movements and balances', () => {
    const s = first<StockReport>(readMessage(sample('invrpt-d13a')));
    expect(s).toMatchObject({ no: '300411', date: '2026-12-30', customer: { id: '1000' }, supplier: { id: '0000123456' }, warehouse: { id: 'LOG1' } });
    const [left, right] = s.items;
    expect(left).toMatchObject({ customerPart: '1K0123456A', supplierPart: 'EP-4711', orderNo: '5500001234' });
    expect(left!.rows.map((r) => [r.kind, r.direction, r.quantity, r.reason, r.stockType])).toEqual([['movement', 'in', 200, '1', '1'], ['movement', 'out', 150, '11', '1'], ['movement', 'out', 4, '3', '2'], ['balance', undefined, 646, undefined, '1'], ['balance', undefined, 24, undefined, '5']]);
    expect(left!.rows[0]).toMatchObject({ date: '2026-12-29', time: '10:15', place: 'HALL2', refs: [{ type: 'AAU', no: '80001300', date: '2026-12-28' }] });
    expect(left!.rows[2]!.notes).toEqual(['Surface scratched']);
    expect(right!.rows[0]).toMatchObject({ quantity: 310, previous: 310, previousDate: '2026-12-29' });
    // What came in and went out explains the difference of the usable stock.
    expect(left!.rows[3]!.quantity - left!.rows[3]!.previous!).toBe(200 - 150);
  });
  it('reads D.96A, where the quantity opens the group and names buyer and seller', () => {
    const r = message('INVRPT', '96A', `BGM+78+150421301'
      DTM+137:202004120000:203'
      NAD+GM+1665::91++INVENTORY OFFICE'
      NAD+WH+900129001::91++WAREHOUSE'
      LIN+1++A901128:IN'
      PIA+1+XRB300:SA'
      RFF+ON:5500270069'
      QTY+17:30:PCE'
      DTM+179:202004120000:203'
      NAD+SE+015565503::92++SELLER'
      NAD+BY+1234561::92++BUYER'
      LOC+11+DOCK'
      QTY+18:10:PCE'
      DTM+127:202004110000:203'
      QTY+1:20:PCE'
      INV+2+1+1'
      DTM+179:202004111225:203'
      NAD+SE+015565503::92++SELLER'
      RFF+AAK:333444'`);
    const s = first<StockReport>(r);
    expect(s).toMatchObject({ customer: { id: '1234561' }, supplier: { id: '015565503' }, warehouse: { id: '900129001' } });
    expect(s.items[0]!.rows).toMatchObject([{ kind: 'balance', what: '17', quantity: 30, previous: 10, previousDate: '2020-04-11' }, { kind: 'movement', direction: 'in', quantity: 20, reason: '1', refs: [{ type: 'AAK', no: '333444' }] }]);
    expect(codes(r)).toEqual([]);
  });
  it('says which quantity it could not read, and CONTRL rejects it', () => {
    const r = message('INVRPT', '07A', `BGM+35+1'
      DTM+137:20261230:102'
      LIN+1++P1:IN'
      INV++1'
      QTY+145:12O:PCE'
      INV++5'
      QTY+145:7:PCE'`);
    expect(first<StockReport>(r).items[0]!.rows.map((x) => x.quantity)).toEqual([7]);
    const lost = r.issues.find((i) => i.code === 'doc.stock-lost')!; expect(issueText(lost, 'en')).toContain('"12O"');
    expect(contrlFor(r.interchanges[0]!, r.issues).segments).toContainEqual(['UCS', '6', '37']);
  });
  it('knows the releases with the same structure', () => {
    const body = "BGM+35+1'\nDTM+137:20261230:102'\nLIN+1++P1:IN'\nINV++1'\nQTY+145:1'";
    for (const release of ['07A', '13A', '16A', '20B']) expect(codes(message('INVRPT', release, body))).toEqual([]);
    expect(codes(message('INVRPT', '05A', body))).toEqual(['edi.other-release']);
  });
  it('counts load carriers by their type', () => {
    const r = message('INVRPT', '07A', "BGM+35+1'\nDTM+137:20261230:102'\nCPS+1'\nPAC+1++KLT6428::92'\nQTY+145:85:PCE'\nDTM+179:20261230:102'");
    expect(first<StockReport>(r).items).toMatchObject([{ customerPart: 'KLT6428', packaging: true, rows: [{ quantity: 85, date: '2026-12-30' }] }]); expect(codes(r)).toEqual([]);
  });
});

describe('IFTSTA', () => {
  const one = (sts: string, release = '01B'): ReadResult => message('IFTSTA', release, `BGM+23+1'\nDTM+137:20261229:102'\nCNI+1+S1'\n${sts}'\nRFF+SRN:S1'\nDTM+334:202612290610:203'`);
  it('tells what happened, where and when', () => {
    const s = first<TransportStatus>(readMessage(sample('iftsta-d01b')));
    expect(s).toMatchObject({ customer: { id: '1000' }, supplier: { id: '0000123456' }, carrier: { name: 'EXAMPLE SPEDITION' } });
    expect(s.events.map((e) => [e.code, e.meaning?.en, e.tone, e.date, e.time, e.place])).toEqual([['13', 'Collected', 'good', '2026-12-28', '14:30', 'Beispielstadt'], ['20', 'Delayed', 'bad', '2026-12-29', '06:10', 'Rasthof Mitte'], ['21', 'Delivered', 'good', '2026-12-29', '11:20', 'Musterstadt']]);
    expect(s.events[1]).toMatchObject({ consignment: 'SHP4711', reasons: [{ code: '35', meaning: { en: 'Vehicle broken down' } }], vehicle: 'B-AB 1234', mode: '30', times: [{ what: 'arrival', kind: 'estimated', date: '2026-12-29', time: '11:00', place: 'Musterstadt' }], notes: ['Replacement truck is on its way'] });
    expect(s.events[2]!.packages).toBe(1);
  });
  it('takes the sender for the carrier when nobody is named', () => { expect(first<TransportStatus>(one('STS+1+21'))).toMatchObject({ customer: {}, supplier: { id: 'SUPPLIERID' }, carrier: { id: 'BUYERID' } }); });
  it('warns of a problem that is not solved in the same file', () => {
    const r = one('STS+1+20'); expect(r.issues).toMatchObject([{ code: 'doc.transport-problem', severity: 'warning', params: { ref: 'S1' } }]);
    expect(issueText(r.issues[0]!, 'de')).toContain('Verspätet'); expect(issueText(r.issues[0]!, 'tr')).toContain('Gecikti');
  });
  it('explains a code only when it comes from the public list', () => {
    const event = (r: ReadResult): TransportStatus['events'][number] => first<TransportStatus>(r).events[0]!; const title = (r: ReadResult): string => r.lines.find((l) => l.tag === 'STS')!.title.en;
    expect(event(one('STS+1+21', '96A')).meaning?.en).toBe('Delivered'); expect(event(one('STS+1+21::6')).meaning?.en).toBe('Delivered');
    // An own list of the sender: the same number may mean something else there.
    const own = one('STS+1+21:STATUS:92:Zug bereitgestellt'); expect(event(own)).toMatchObject({ code: '21', codeList: 'STATUS 92', text: 'Zug bereitgestellt' }); expect(event(own).meaning).toBeUndefined(); expect(event(own).tone).toBeUndefined(); expect(codes(own)).toEqual([]);
    expect(title(own)).toBe('Status: Zug bereitgestellt'); expect(title(one('STS+1+21'))).toBe('Status: Delivered'); expect(title(one('STS+1+DC::87'))).toBe('Status');
  });
  it('names the data element as the release does', () => {
    const key = (release: string): string => one('STS+1+21', release).lines.find((l) => l.tag === 'STS')!.fields[1]!.key;
    expect(key('96A')).toBe('02.1 9011'); expect(key('01B')).toBe('02.1 4405');
  });
  it('does not use the transport list for a stock status of a later release', () => {
    const stock = (release: string): ReadResult => message('INVRPT', release, release === '96A' ? "BGM+35+1'\nDTM+137:20261230:102'\nLIN+1++P:IN'\nQTY+145:1'\nSTS++21'" : "BGM+35+1'\nDTM+137:20261230:102'\nLIN+1++P:IN'\nINV++1'\nQTY+145:1'\nSTS++21'");
    expect(first<StockReport>(stock('07A')).items[0]!.rows[0]!.notes).toEqual(['21']); expect(first<StockReport>(stock('96A')).items[0]!.rows[0]!.notes).toEqual(['Delivered']);
  });
  it('reads the status of a container before the consignments (D.16A)', () => {
    const r = message('IFTSTA', '16A', "BGM+44+1'\nDTM+137:20261229:102'\nEQD+CN+MSCU1234567'\nRFF+BN:B77'\nSTS+1+1'\nLOC+175+DEHAM:139:6:Hamburg'\nDTM+334:202612290610:203'\nTDT+20++10'\nLOC+7+TRGEM:139:6:Gemlik'\nDTM+132:20270105:102'");
    expect(codes(r)).toEqual([]);
    expect(first<TransportStatus>(r).events).toMatchObject([{ code: '1', meaning: { en: 'Arrived' }, place: 'Hamburg', date: '2026-12-29', equipment: ['MSCU1234567'], refs: [{ type: 'BN', no: 'B77' }], times: [{ what: 'arrival', kind: 'estimated', date: '2027-01-05', place: 'Gemlik' }] }]);
  });
});

describe('REMADV', () => {
  const pay = (docs: string, end: string, release = '03A'): ReadResult => message('REMADV', release, `BGM+481+7'\nDTM+137:20270128:102'\nCUX+2:EUR:11'\n${docs}\nUNS+S'\n${end}'`);
  it('shows invoices, discount and deductions', () => {
    const p = first<Remittance>(readMessage(sample('remadv-d04a')));
    expect(p).toMatchObject({ no: '2000458877', date: '2027-01-28', valueDate: '2027-01-29', paymentRef: 'ZB-458877', currency: 'EUR', paid: 1677.8, original: 1725.5, discount: 35.7, account: 'DE00123456780000000000', bank: 'EXAMPLE BANK' });
    expect(p.documents[0]).toMatchObject({ type: '380', no: '5100000871', invoiceNo: '90001300', original: 595, discount: 11.9, paid: 571.1, deductions: [{ code: '4', amount: -12, text: '4 pieces missing on delivery note 80001300' }] });
    for (const d of p.documents) expect(d.original! - (d.discount ?? 0) + d.deductions.reduce((n, x) => n + (x.amount ?? 0), 0)).toBeCloseTo(d.paid, 2);
  });
  it('turns the sign of credit notes when only this gives the total', () => {
    const docs = "DOC+380+A'\nMOA+9:100:EUR'\nRFF+IV:1'\nDOC+381+B'\nMOA+9:30:EUR'";
    const r = pay(docs, 'MOA+12:70:EUR'); expect(first<Remittance>(r).documents.map((d) => d.paid)).toEqual([100, -30]); expect(codes(r)).toEqual([]);
    expect(first<Remittance>(pay(docs, 'MOA+12:130:EUR')).documents.map((d) => d.paid)).toEqual([100, 30]);
  });
  it('reports a total that does not add up and an amount it cannot read', () => {
    const r = pay("DOC+380+A'\nMOA+9:100:EUR'", 'MOA+12:90:EUR'); expect(r.issues).toMatchObject([{ code: 'doc.remittance-sum', params: { stated: '90', counted: '100' } }]);
    const lost = pay("DOC+380+A'\nMOA+9:1OO:EUR'", 'MOA+12:90:EUR'); expect(lost.issues.find((i) => i.code === 'doc.amount-lost')).toMatchObject({ severity: 'error', params: { ref: 'A', value: '1OO' } });
  });
  it('takes the total from the documents when the message has none', () => {
    const r = message('REMADV', '96A', "BGM+481+7'\nDTM+137:20270128:102'\nDOC+380+A'\nMOA+12:10.5:EUR'\nDOC+380+B'\nMOA+12:20.25:EUR'\nUNS+S'\nMOA+52:0:EUR'"); expect(first<Remittance>(r).paid).toBe(30.75); expect(codes(r)).toEqual([]);
  });
  it('finds deductions on the lines of an invoice', () => {
    const r = pay("DOC+380+A'\nMOA+9:90:EUR'\nRFF+IV:77'\nDLI+1+20'\nMOA+9:90:EUR'\nPIA+1+P1:IN'\nAJT+57'\nMOA+165:-10:EUR'", 'MOA+12:90:EUR');
    expect(first<Remittance>(r).documents[0]!.deductions).toEqual([{ code: '57', amount: -10, line: '20', part: 'P1' }]); expect(r.issues).toMatchObject([{ code: 'doc.remittance-deduction', params: { list: '77' } }]);
  });
});

describe('orders', () => {
  const order = first<Order>(readMessage(sample('orders-d96a'))); const change = first<Order>(readMessage(sample('ordchg-d96a')));
  it('reads order and change', () => {
    expect(order).toMatchObject({ step: 'order', orderNo: '4500238056', orderDate: '2026-12-03', currency: 'EUR', customer: { id: '1000' }, supplier: { id: '0000123456' }, shipTo: { id: '11' } });
    expect(order.lines[0]).toMatchObject({ no: '10', customerPart: '1K0123456A', supplierPart: 'EP-4711', quantity: 1000, price: 2.5, deliveries: [{ quantity: 1000, date: '2027-01-18' }] });
    expect(change).toMatchObject({ step: 'change', function: '4' }); expect(change.lines.map((l) => l.action)).toEqual(['3', '3', '2', '1']);
  });
  it('shows what a change does to the order', () => {
    const before = orderState([order]); const d = orderDifferences(before, change);
    expect(d.map((x) => [x.line.no, x.status])).toEqual([['10', 'changed'], ['20', 'changed'], ['30', 'deleted'], ['40', 'added']]);
    expect(d[0]).toMatchObject({ before: { quantity: 1000 }, line: { quantity: 1400 } }); expect(d[1]!.line.deliveries[0]!.date).toBe('2027-01-11'); expect(d[2]!.line.customerPart).toBe('1K0999001');
    expect(orderState([order, change]).map((x) => [x.no, x.quantity])).toEqual([['10', 1400], ['20', 1000], ['40', 200]]);
  });
  it('knows nothing about the lines when the order never came', () => { expect(orderDifferences([], change).map((x) => x.status)).toEqual(['unknown', 'unknown', 'deleted', 'added']); });
  it('takes a replacement as the whole order, and a cancellation as its end', () => {
    const whole: Order = { ...change, function: '5', lines: [change.lines[0]!] };
    expect(orderDifferences(orderState([order]), whole).map((x) => [x.line.no, x.status])).toEqual([['10', 'changed'], ['20', 'deleted'], ['30', 'deleted']]); expect(orderState([order, whole])).toHaveLength(1);
    const off: Order = { ...change, function: '1', lines: [] }; expect(orderDifferences(orderState([order]), off).every((x) => x.status === 'deleted')).toBe(true); expect(orderState([order, off])).toEqual([]);
  });
  it('reads codes with a leading zero, delivery dates per part quantity, and the answer', () => {
    const body = (bgm: string, line: string): string => `BGM+${bgm}'\nDTM+137:20261215:102'\nRFF+ON:4711'\n${line}\nUNS+S'`;
    const c = first<Order>(message('ORDCHG', '96A', body('230+9+05', "LIN+10+03+P1:IN'\nQTY+21:300:PCE'\nSCC+1'\nQTY+21:100:PCE'\nDTM+2:20270104:102'\nSCC+1'\nQTY+21:200:PCE'\nDTM+2:20270111:102'")));
    expect(c).toMatchObject({ orderNo: '4711', no: '9', function: '5', lines: [{ action: '3', quantity: 300, deliveries: [{ quantity: 100, date: '2027-01-04' }, { quantity: 200, date: '2027-01-11' }] }] });
    const a = first<Order>(message('ORDRSP', '96A', body('231+R1+29', "LIN+10+6+P1:IN'\nQTY+21:300:PCE'\nQTY+113:250:PCE'\nDTM+69:20270104:102'")));
    expect(a).toMatchObject({ step: 'answer', supplier: { id: 'BUYERID' }, lines: [{ quantity: 300, confirmed: 250, deliveries: [{ date: '2027-01-04' }] }] });
  });
});

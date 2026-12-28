/** What partners report is shown where it belongs: at the shipment, the invoice, the call-off and the order. */
import { readFileSync } from 'node:fs';
import type { Invoice } from '@webedi/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { collected, world } from './helpers.ts';
import type { World } from './helpers.ts';

const sample = (name: string): string => readFileSync(new URL(`../../../samples/edifact/${name}.edi`, import.meta.url), 'utf8');
let w: World; let partnerId: number; let itemId: number; let n = 0;
/** The samples with other numbers, so that they fit what this test has shipped. */
const put = async (name: string, change: Record<string, string> = {}): Promise<any> => {
  let text = sample(name); for (const [a, b] of Object.entries(change)) { if (!text.includes(a)) throw new Error(`${name}: ${a}`); text = text.replaceAll(a, b); }
  text = text.replace(/UNT\+\d+/, `UNT+${text.slice(text.indexOf('UNH+'), text.indexOf('UNT+')).split("'\n").length}`);
  const [r] = await w.admin.upload([{ name: `${name}-${++n}.edi`, bytes: Buffer.from(text) }]); expect(r.duplicate).toBe(false); return w.admin.get(`/api/messages/${r.id}`);
};
const codes = (m: any): string[] => m.issues.map((i: any) => i.code);
beforeAll(async () => {
  w = await world(); const m = await put('delfor-d04a'); const draft = await w.admin.get(`/api/messages/${m.id}/partner-draft`);
  partnerId = (await w.admin.send('POST', '/api/partners/setup', { ...draft, partner: { ...draft.partner, invoiceFormat: 'invoic-07A' }, packagings: [{ name: 'KLT', type: 'box', customerCode: 'KLT6428', tareKg: 1 }], parts: draft.parts.map((p: any) => ({ ...p, boxCode: 'KLT6428', perBox: 50, netWeightG: 100, price: 2.5, currency: 'EUR', taxRate: 19, taxCategory: 'S' })) })).partnerId;
  itemId = (await w.admin.get('/api/call-offs'))[0].itemId;
}, 60_000);
afterAll(async () => { await w.stop(); });

let shipment: any; let invoice: any; let note: string;
describe('transport status', () => {
  it('is shown at the shipment it names, even from a carrier nobody has entered yet', async () => {
    const { ids } = await w.admin.send('POST', '/api/shipments', { lines: [{ itemId, quantity: 200 }] }); const before = await w.admin.get(`/api/shipments/${ids[0]}`); expect(before.events).toEqual([]);
    await w.admin.send('POST', `/api/shipments/${ids[0]}/send`, {}); shipment = await w.admin.get(`/api/shipments/${ids[0]}`); note = shipment.deliveryNotes[0];
    const m = await put('iftsta-d01b', { SHP4711: shipment.shipmentNo, 80001300: note });
    expect(m).toMatchObject({ partnerId: null, status: 'attention', links: [{ kind: 'shipment', id: shipment.id, text: shipment.shipmentNo }] }); expect(codes(m)).toEqual(['doc.unknown-partner']);
    const s = await w.admin.get(`/api/shipments/${shipment.id}`);
    expect(s.events.map((e: any) => [e.event.code, e.at, e.carrier, e.messageId])).toEqual([['13', '2026-12-28T14:30', 'EXAMPLE SPEDITION', m.id], ['20', '2026-12-29T06:10', 'EXAMPLE SPEDITION', m.id], ['21', '2026-12-29T11:20', 'EXAMPLE SPEDITION', m.id]]);
    expect((await w.admin.get('/api/shipments')).find((x: any) => x.id === shipment.id).lastEvent.event.code).toBe('21');
  });
  it('makes a carrier from the file, and reading it again shows nothing twice', async () => {
    const [m] = (await w.admin.get('/api/messages?type=IFTSTA')).items; const draft = await w.admin.get(`/api/messages/${m.id}/partner-draft`);
    expect(draft).toMatchObject({ partner: { name: 'EXAMPLE SPEDITION', role: 'carrier', partnerEdiId: 'CARR1' }, plants: [], parts: [] }); expect(draft.partner).not.toHaveProperty('asnFormat'); expect(draft.partner).not.toHaveProperty('supplierNo');
    const made = await w.admin.send('POST', '/api/partners/setup', draft); expect(made.assigned).toBe(1);
    expect(await w.admin.get(`/api/messages/${m.id}`)).toMatchObject({ partnerId: made.partnerId, status: 'processed', issues: [] });
    // The carrier sends the same events again and one more, by the number of the delivery note only and with zeros in front.
    await put('iftsta-d01b', { SHP4711: 'TOUR-9', 80001300: `00${note}`, "STS+1+13'": "STS+1+74'", '202612281430': '202612291500', '+60001': '+60002' });
    expect((await w.admin.get(`/api/shipments/${shipment.id}`)).events.map((e: any) => e.event.code)).toEqual(['13', '20', '21', '74']);
  });
  it('says when no shipment fits, and does not guess between two customers', async () => {
    const strange = await put('iftsta-d01b', { SHP4711: 'SHP999', 80001300: '70009999', '+60001': '+60003' }); expect(codes(strange)).toEqual(['doc.unknown-shipment']); expect(strange.links).toEqual([]);
    const other = await w.admin.send('POST', '/api/master/partners', { name: 'Other Motors', role: 'customer', customerId: 'OTHER', asnFormat: 'desadv-07A', active: true }); const { ids: [id] } = await w.admin.send('POST', '/api/shipments', { partnerId: other.id });
    // The same number at another customer. The file of the carrier names neither of them.
    await w.app.ctx.db.run("UPDATE shipments SET shipment_no = ?, status = 'sent' WHERE id = ?", shipment.shipmentNo, id);
    const m = await put('iftsta-d01b', { "RFF+AAU:80001300'\n": '', SHP4711: shipment.shipmentNo, 'NAD+CN+1000': 'NAD+CN+5555', '+60001': '+60004' }); expect(m.links).toEqual([]);
    expect((await w.admin.get(`/api/shipments/${id}`)).events).toEqual([]);
    // With the customer it is clear again.
    expect((await put('iftsta-d01b', { SHP4711: shipment.shipmentNo, 80001300: note, '+60001': '+60005' })).links).toMatchObject([{ kind: 'shipment', id: shipment.id }]);
  });
});

describe('payment advice', () => {
  const pay = (change: Record<string, string> = {}): Promise<any> => put('remadv-d04a', { 90001300: invoice.invoiceNo, ...change });
  it('shows at the invoice what was paid and what was taken off', async () => {
    const { id } = await w.admin.send('POST', '/api/invoices', { shipmentIds: [shipment.id] }); const i = await w.admin.get(`/api/invoices/${id}`);
    const data: Invoice = { ...i.data, supplier: { ...i.data.supplier, vatId: 'DE222222222' }, customer: { ...i.data.customer, vatId: 'DE111111111' } }; await w.admin.send('PUT', `/api/invoices/${id}`, data); await w.admin.send('POST', `/api/invoices/${id}/send`, {});
    invoice = await w.admin.get(`/api/invoices/${id}`); expect(invoice.gross).toBe(595); expect(invoice).not.toHaveProperty('payment');
    const m = await pay(); expect(m).toMatchObject({ partnerId, status: 'attention', links: [{ kind: 'invoice', id, text: invoice.invoiceNo, no: invoice.invoiceNo }] }); expect(codes(m)).toEqual(['doc.remittance-deduction', 'doc.unknown-invoice']);
    const { payment } = await w.admin.get(`/api/invoices/${id}`);
    expect(payment).toMatchObject({ paid: 571.1, discount: 11.9, deducted: 12, rest: 0, state: 'reduced', payments: [{ messageId: m.id, no: '2000458877', paymentRef: 'ZB-458877', valueDate: '2027-01-29', document: { no: '5100000871', deductions: [{ code: '4', amount: -12 }] } }] });
    expect((await w.admin.get('/api/invoices?direction=out')).find((x: any) => x.id === id).payment.state).toBe('reduced');
  });
  it('counts a payment advice that was sent again only once, and a second payment on top', async () => {
    await pay({ '+70001': '+70002' }); expect((await w.admin.get(`/api/invoices/${invoice.id}`)).payment).toMatchObject({ paid: 571.1, payments: [{}] });
    await pay({ '+70001': '+70003', 2000458877: '2000458999' }); expect((await w.admin.get(`/api/invoices/${invoice.id}`)).payment).toMatchObject({ paid: 1142.2, state: 'over' });
  });
});

describe('stock report', () => {
  it('is shown at the part of the call-off, the newest per warehouse', async () => {
    const m = await put('invrpt-d13a', { 80001300: note }); expect(m).toMatchObject({ partnerId, status: 'processed', links: [{ kind: 'call-off', id: itemId, text: '1K0123456A' }] });
    const balance = async (): Promise<unknown[]> => (await w.admin.get(`/api/call-offs/${itemId}`)).stock.map((s: any) => [s.warehouse, s.at, s.item.rows.filter((r: any) => r.kind === 'balance').map((r: any) => r.quantity)]);
    expect(await balance()).toEqual([['EXAMPLE LOGISTIK GMBH', '2026-12-30T00:00', [646, 24]]]);
    await put('invrpt-d13a', { 80001300: note, 'QTY+145:646': 'QTY+145:500', '202612300000': '202612310000', '+50001': '+50002' }); await put('invrpt-d13a', { 80001300: note, 'QTY+145:646': 'QTY+145:900', '202612300000': '202612200000', '+50001': '+50003' });
    await put('invrpt-d13a', { 80001300: note, 'QTY+145:646': 'QTY+145:70', 'EXAMPLE LOGISTIK GMBH': 'SECOND STORE', '+50001': '+50004' });
    expect(await balance()).toEqual([['EXAMPLE LOGISTIK GMBH', '2026-12-31T00:00', [500, 24]], ['SECOND STORE', '2026-12-30T00:00', [70, 24]]]);
  });
});

describe('orders', () => {
  const order = (m: any): any => m.orders[0]; const lines = (m: any): unknown[] => order(m).before.map((x: any) => [x.no, x.quantity]);
  it('shows a change against the order as it stood', async () => {
    const change = await put('ordchg-d96a'); expect(codes(change)).toEqual(['doc.order-change', 'doc.unknown-order']); expect(order(change).before).toEqual([]);
    const first = await put('orders-d96a'); expect(first).toMatchObject({ partnerId, status: 'processed' });
    const now = await w.admin.get(`/api/messages/${change.id}`);
    // The order came later but is older.
    expect(lines(now)).toEqual([['10', 1000], ['20', 1000], ['30', 200]]); expect(order(now).messages.map((x: any) => [x.messageId, x.step])).toEqual([[first.id, 'order'], [change.id, 'change']]);
    expect(now.links).toEqual([{ kind: 'message', id: first.id, text: 'ORDERS 4500238056' }]);
    const second = await put('ordchg-d96a', { '20261215': '20261216', 'QTY+21:1400': 'QTY+21:1600', '+80002': '+80003' }); expect(lines(second)).toEqual([['10', 1400], ['20', 1000], ['40', 200]]); expect(codes(second)).toEqual(['doc.order-change']);
  });
  it('finds the order when the customer adds the number of the change to it', async () => {
    const change = await put('ordchg-d96a', { 4500238056: '4500238056-7', '20261215': '20261217', '+80002': '+80004' }); expect(codes(change)).toEqual(['doc.order-change']); expect(lines(change)).toEqual([['10', 1600], ['20', 1000], ['40', 200]]);
    // And the next one stands on this change.
    expect(order(await put('ordchg-d96a', { 4500238056: '4500238056-8', '20261215': '20261218', '+80002': '+80005' })).messages).toHaveLength(5);
  });
  it('makes a new customer with prices from an order', async () => {
    const m = await put('orders-d96a', { BUYERID: 'NEWBUYER', '+BY+1000': '+BY+2000', '0000123456': '0000777777', 'EXAMPLE OEM AG': 'NEW OEM AG', '+80001': '+80009' }); expect(m.partnerId).toBeNull();
    const draft = await w.admin.get(`/api/messages/${m.id}/partner-draft`); expect(draft).toMatchObject({ partner: { name: 'NEW OEM AG', role: 'customer', customerId: '2000', supplierNo: '0000777777' }, plants: [{ code: '11' }] });
    expect(draft.parts[2]).toEqual({ customerPart: '1K0999001', supplierPart: 'EP-9001', description: 'Cover', unit: 'PCE', orderNo: '4500238056', price: 4.1, priceBasis: 1, currency: 'EUR' });
    expect((await w.admin.send('POST', '/api/partners/setup', draft)).assigned).toBe(1); expect(order(await w.admin.get(`/api/messages/${m.id}`)).messages).toHaveLength(1);
  });
});

it('forgets a report together with its file', async () => {
  const count = (): number => w.app.ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM report_numbers')!.n; const before = count(); expect(before).toBeGreaterThan(0);
  const [m] = (await w.admin.get('/api/messages?type=REMADV')).items; await w.admin.send('POST', `/api/messages/${m.id}/reprocess`, {}); expect(count()).toBe(before);
  w.app.ctx.db.run('DELETE FROM messages WHERE id = ?', m.id); expect(count()).toBeLessThan(before);
});
it('logs no unexpected errors', () => { expect(collected).toEqual([]); });

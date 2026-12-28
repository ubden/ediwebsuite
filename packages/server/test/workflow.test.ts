/** One supplier day through the real server: call-off in, shipment, labels, despatch advice, invoice, counters. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readMessage } from '@webedi/core';
import type { Invoice, Shipment } from '@webedi/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { collected, world } from './helpers.ts';
import type { World } from './helpers.ts';

let w: World; let out: string;
beforeAll(async () => { w = await world({ demo: true }); out = join(w.dir, 'demo', 'out'); }, 60_000);
afterAll(async () => { await w.stop(); });

const today = new Date().toISOString().slice(0, 10);

describe('a day at a supplier', () => {
  it('reads the demo call-offs without errors and compares the versions', async () => {
    const inbox = await w.admin.get('/api/messages?direction=in');
    expect(inbox.items.map((m: any) => [m.types, m.status, m.errors])).toEqual([['IFTSTA', 'attention', 0], ['INVRPT', 'processed', 0], ['DELFOR', 'processed', 0], ['4905', 'processed', 0], ['DELFOR', 'processed', 0], ['4905', 'processed', 0]]);
    expect(inbox.items.slice(0, 3).map((m: any) => m.partnerName)).toEqual(['Demo Lojistik', 'Sample Motors (Demo)', 'Sample Motors (Demo)']);
    const list = await w.admin.get('/api/call-offs');
    expect(list).toHaveLength(5);
    const more = list.find((p: any) => p.customerPart === '4711000815A'); const same = list.find((p: any) => p.customerPart === '4711000816A'); const less = list.find((p: any) => p.customerPart === '8W0 145 299 C');
    expect(more.delta).toBeGreaterThan(0); expect(same.delta).toBe(0); expect(less.delta).toBeLessThan(0);
    // Yesterday's truck is still on its way.
    expect(more.inTransit).toBe(960);
    const detail = await w.admin.get(`/api/call-offs/${more.itemId}`);
    expect(detail.ledger.map((x: any) => x.kind)).toContain('shipment');
    expect(detail.history.length).toBe(2);
    // Its carrier reports where it is, and the other customer what is in stock.
    const [truck] = await w.admin.get('/api/shipments'); expect(truck.lastEvent.event).toMatchObject({ code: '31', times: [{ what: 'arrival', kind: 'estimated' }] });
    expect((await w.admin.get(`/api/shipments/${truck.id}`)).events.map((e: any) => e.event.code)).toEqual(['13', '20', '31']);
    const pin = await w.admin.get(`/api/call-offs/${list.find((p: any) => p.customerPart === 'SM-90377-A').itemId}`);
    expect(pin.stock).toHaveLength(1); expect(pin.stock[0].item.rows.map((r: any) => [r.stockType, r.quantity, r.previous])).toEqual([['1', 5200, 7200], ['5', 500, undefined]]);
  });

  let id: number;
  it('proposes a shipment with packages and finds what is missing', async () => {
    const list = await w.admin.get('/api/call-offs');
    const north = list.filter((p: any) => p.plant === '010');
    const { ids } = await w.admin.send('POST', '/api/shipments', { lines: north.map((p: any) => ({ itemId: p.itemId, quantity: 1920 })) });
    expect(ids).toHaveLength(1); id = ids[0];
    const s = await w.admin.get(`/api/shipments/${id}`);
    expect(s.status).toBe('draft');
    expect(s.data.items.map((i: any) => [i.customerPart, i.quantity])).toEqual([['4711000815A', 1920], ['4711000816A', 1920]]);
    // 16 boxes of 120 on one pallet for each part.
    expect(s.data.packages.map((p: any) => [p.kind, p.children.length, p.packagingCustomer])).toEqual([['master', 16, '0000PAL'], ['master', 16, '0000PAL']]);
    expect(s.grossKg).toBeCloseTo(2 * (16 * (120 * 0.085 + 2.9) + 22 + 7), 0);
    expect(s.issues.filter((i: any) => i.severity === 'error')).toEqual([]);
    // One box too few must be noticed.
    const broken = structuredClone(s.data); broken.packages[0].children.pop();
    const after = await w.admin.send('PUT', `/api/shipments/${id}`, broken);
    expect(after.issues.some((i: any) => i.severity === 'error')).toBe(true);
    expect((await w.admin.send('POST', `/api/shipments/${id}/send`, {}, 409)).code).toBe('has-errors');
    await w.admin.send('PUT', `/api/shipments/${id}`, { ...s.data, truckPlate: '16 ABC 123', trailerPlate: '16 DEF 456' });
  });

  it('prints labels from the same data', async () => {
    const labels = await w.admin.get(`/api/shipments/${id}/labels`);
    expect(labels).toHaveLength(34);
    expect(new Set(labels.map((l: any) => l.serial)).size).toBe(34);
    const pdf = await w.admin.raw('/api/labels/print', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ target: 'pdf', shipmentId: id }) });
    expect(pdf.status).toBe(200); expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-');
    const zpl = await w.admin.raw('/api/labels/print', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ target: 'zpl', shipmentId: id, serials: [labels[0].serial] }) });
    expect((await zpl.text()).match(/\^XZ/g)).toHaveLength(1);
    const jobs = await w.admin.get('/api/labels/jobs');
    expect(jobs.map((j: any) => [j.labels, j.reprint])).toEqual([[1, 1], [34, 0]]);
    for (const kind of ['delivery-note', 'transport']) {
      const r = await w.admin.raw(`/api/shipments/${id}/pdf/${kind}?lang=tr`);
      expect([r.status, r.headers.get('content-type')]).toEqual([200, 'application/pdf']);
    }
  });

  it('sends VDA 4913 into the folder and counts it as in transit', async () => {
    const before = readdirSync(out).length;
    const { messageId } = await w.admin.send('POST', `/api/shipments/${id}/send`, {});
    await w.app.idle();
    const m = await w.admin.get(`/api/messages/${messageId}`);
    expect([m.types, m.status, m.job.status]).toEqual(['4913', 'sent', 'done']);
    const files = readdirSync(out);
    expect(files.length).toBe(before + 1);
    const bytes = readFileSync(join(out, m.fileName));
    expect(Buffer.from(await (await w.admin.raw(`/api/messages/${messageId}/content`)).arrayBuffer()).equals(bytes)).toBe(true);
    const read = readMessage(bytes); const s = read.documents[0]!.business[0] as Shipment;
    expect(read.issues.filter((i) => i.severity !== 'info')).toEqual([]);
    expect(s.items.map((i) => [i.customerPart, i.quantity])).toEqual([['4711000815A', 1920], ['4711000816A', 1920]]);
    const list = await w.admin.get('/api/call-offs');
    expect(list.find((p: any) => p.customerPart === '4711000815A').inTransit).toBe(960 + 1920);
    await w.admin.send('PUT', `/api/shipments/${id}`, s, 409);
  });

  it('cancels a shipment and takes the quantity back', async () => {
    await w.admin.send('POST', `/api/shipments/${id}/cancel`, { notify: false });
    const list = await w.admin.get('/api/call-offs');
    expect(list.find((p: any) => p.customerPart === '4711000815A').inTransit).toBe(960);
  });

  it('sends DESADV D.20B, reads the CONTRL for it and sends the invoice', async () => {
    const list = await w.admin.get('/api/call-offs');
    const south = list.filter((p: any) => p.plant === 'PLT1');
    const { ids } = await w.admin.send('POST', '/api/shipments', { lines: south.map((p: any) => ({ itemId: p.itemId, quantity: 4000 })) });
    const asn = await w.admin.get(`/api/shipments/${ids[0]}/asn`);
    expect(asn.text).toContain('DESADV:D:20B:UN:GAVF30');
    const { messageId } = await w.admin.send('POST', `/api/shipments/${ids[0]}/send`, {});
    await w.app.idle();
    const m = await w.admin.get(`/api/messages/${messageId}`);
    expect(m.status).toBe('sent');
    const contrl = `UNB+UNOC:3+SAMPLEMOTORS:ZZ+TESTSUP+${today.slice(2).replaceAll('-', '')}:0900+77'UNH+1+CONTRL:4:1:UN'UCI+${m.interchangeRef}+TESTSUP+SAMPLEMOTORS:ZZ+7'UNT+3+1'UNZ+1+77'`;
    await w.admin.upload([{ name: 'contrl.edi', bytes: Buffer.from(contrl) }]);
    const after = await w.admin.get(`/api/messages/${messageId}`);
    expect(after.status).toBe('accepted'); expect(after.receipts.at(-1)).toMatchObject({ kind: 'syntax', status: 'accepted' });

    const { id: invoice } = await w.admin.send('POST', '/api/invoices', { shipmentIds: ids });
    const i = await w.admin.get(`/api/invoices/${invoice}`);
    expect(i.net).toBeCloseTo(4000 * 0.62 + 4000 * 0.19, 2);
    expect(i.issues.map((x: any) => x.code)).toContain('inv.no-vat-id');
    await w.admin.send('POST', `/api/invoices/${invoice}/send`, {}, 409);
    await w.admin.send('PUT', '/api/settings/company', { name: 'Test Metal', city: 'Bursa', country: 'TR', duns: '123456789', ediId: 'TESTSUP', vatId: 'TR1234567890' });
    await w.admin.send('PUT', `/api/invoices/${invoice}`, { ...i.data, supplier: { ...i.data.supplier, vatId: 'TR1234567890' }, customer: { ...i.data.customer, vatId: 'GB123456789' } });
    const sent = await w.admin.send('POST', `/api/invoices/${invoice}/send`, {}); await w.app.idle();
    const file = await (await w.admin.raw(`/api/messages/${sent.messageId}/content`)).text();
    expect(file).toContain('INVOIC:D:07A:UN:GAVA31'); expect(readMessage(Buffer.from(file)).documents[0]!.business[0]).toMatchObject({ no: i.invoiceNo, gross: i.gross });
  });

  it('shows everything on the start page', async () => {
    const t = await w.admin.get('/api/today');
    expect(t.setup).toEqual({ company: true, duns: true, partner: true, connection: true, callOff: true, parts: true });
    expect(t.due.length).toBeGreaterThan(0); expect(t.week).toHaveLength(10); expect(t.connections[0]).toMatchObject({ name: 'Demo', state: 'ok', error: null });
  });

  it('picks up files from the folder by itself', async () => {
    const { writeFileSync } = await import('node:fs');
    const sample = readFileSync(new URL('../../../samples/vda/4915-short-term.vda', import.meta.url));
    writeFileSync(join(w.dir, 'demo', 'in', '4915.vda'), sample);
    await expect.poll(async () => (await w.admin.get('/api/messages?type=4915')).total, { timeout: 15_000, interval: 200 }).toBe(1);
    await expect.poll(() => existsSync(join(w.dir, 'demo', 'in', 'ok', '4915.vda')), { timeout: 5000 }).toBe(true);
  }, 20_000);

  it('logs no unexpected errors', () => { expect(collected).toEqual([]); });
});

describe('types', () => { it('keeps the invoice model', () => { const x: Partial<Invoice> = { kind: 'invoice' }; expect(x.kind).toBe('invoice'); }); });

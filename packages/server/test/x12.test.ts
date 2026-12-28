/** A customer who works with ANSI X12: from the first call-off to the confirmed ship notice and the invoice. */
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readMessage } from '@webedi/core';
import type { Invoice, Shipment } from '@webedi/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { collected, world } from './helpers.ts';
import type { World } from './helpers.ts';

const sample = (name: string): Buffer => readFileSync(new URL(`../../../samples/x12/${name}.x12`, import.meta.url));
/** Something the customer sends, with new control numbers. */
const fromCustomer = (type: string, functional: string, no: number, segments: string[]): Buffer => Buffer.from([
  `ISA*00*          *00*          *ZZ*MUSTERMOTORS   *01*700800900      *261228*0900*U*00401*${String(no).padStart(9, '0')}*0*P*>`, `GS*${functional}*MUSTERMOTORS*700800900*20261228*0900*${no}*X*004010`, `ST*${type}*0001`, ...segments,
  `SE*${segments.length + 2}*0001`, `GE*1*${no}`, `IEA*1*${String(no).padStart(9, '0')}`, ''].join('~\n'));

let w: World; let partnerId: number; let out: string;
const put = async (name: string, bytes: Buffer): Promise<any> => { const [r] = await w.admin.upload([{ name, bytes }]); return w.admin.get(`/api/messages/${r.id}`); };
const contentOf = async (id: number): Promise<Buffer> => Buffer.from(await (await w.admin.raw(`/api/messages/${id}/content`)).arrayBuffer());
const outgoing = async (type: string): Promise<any[]> => (await w.admin.get(`/api/messages?direction=out&type=${type}`)).items;
beforeAll(async () => { w = await world(); out = join(w.dir, 'x12-out'); mkdirSync(out); }, 60_000);
afterAll(async () => { await w.stop(); });

describe('a customer with ANSI X12', () => {
  it('sets up the partner from its first 830', async () => {
    const m = await put('830.x12', sample('830-planning-schedule'));
    expect([m.format, m.types, m.status, m.partnerId]).toEqual(['x12', '830', 'attention', null]);
    const draft = await w.admin.get(`/api/messages/${m.id}/partner-draft`);
    expect(draft.partner).toMatchObject({
      name: 'Muster Motors', customerId: 'MM100', supplierNo: '700800', partnerEdiId: 'MUSTERMOTORS', partnerEdiQualifier: 'ZZ', ownEdiId: '700800900', ownEdiQualifier: '01', asnFormat: 'x12-856', x12Version: '004010',
    });
    expect(draft.plants).toEqual([{ code: 'P010', unloadingPoints: ['T12'] }]);
    expect(draft.parts.map((p: any) => [p.customerPart, p.perBox, p.orderNo])).toEqual([['4711000815A', 48, '5500012345'], ['4711000816A', 48, '5500012345']]);
    const made = await w.admin.send('POST', '/api/partners/setup', {
      ...draft, partner: { ...draft.partner, sendContrl: true, invoiceFormat: 'x12-810' }, connection: { kind: 'folder', name: 'Folder', outDir: out },
      packagings: [{ name: 'Carton', type: 'box', customerCode: 'CTN90', tareKg: 0.5 }], parts: draft.parts.map((p: any) => ({ ...p, boxCode: 'CTN90', netWeightG: 100, price: 1.5, currency: 'EUR', taxRate: 0 })),
    });
    partnerId = made.partnerId; expect(made.assigned).toBe(1);
    expect(await w.admin.get(`/api/messages/${m.id}`)).toMatchObject({ partnerId, status: 'processed', errors: 0 });
  });

  it('shows the call-offs with the cumulative position', async () => {
    await put('862.x12', sample('862-shipping-schedule'));
    const list = await w.admin.get('/api/call-offs');
    expect(list.map((p: any) => [p.customerPart, p.plant, p.unloadingPoint, p.cumReceived, p.unit, p.hasShortTerm])).toEqual([['4711000815A', 'P010', 'T12', 9600, 'PCE', true], ['4711000816A', 'P010', 'T12', 7200, 'PCE', false]]);
  });

  it('answers every call-off with one 997 and never answers a 997', async () => {
    await w.app.idle();
    const answers = await outgoing('997');
    expect(answers).toHaveLength(2); expect(answers.map((a) => a.test)).toEqual([false, false]);
    const texts = await Promise.all(answers.map(async (a) => (await contentOf(a.id)).toString()));
    expect(texts.map((x) => /AK1\*(\w+)\*(\d+)~/.exec(x)!.slice(1)).sort()).toEqual([['PS', '51'], ['SS', '307']]);
    for (const x of texts) { expect(x).toMatch(/^ISA\*00\* {10}\*00\* {10}\*01\*700800900 {6}\*ZZ\*MUSTERMOTORS {3}\*/); expect(x).toContain('AK9*A*1*1*1~'); expect(readMessage(Buffer.from(x)).issues.filter((i) => i.severity !== 'info')).toEqual([]); }
    // Reading the file again must not send a second answer.
    const [first] = (await w.admin.get('/api/messages?direction=in&type=862')).items;
    await w.admin.send('POST', `/api/messages/${first.id}/reprocess`, {});
    await put('997.x12', fromCustomer('997', 'FA', 900, ['AK1*FA*1', 'AK9*A*1*1*1']));
    // Our own file, taken in to look at it.
    expect((await put('own.x12', sample('856-ship-notice'))).partnerId).toBe(partnerId);
    await w.app.idle();
    expect(await outgoing('997')).toHaveLength(2);
  });

  it('answers the call-off in a file that starts with a receipt', async () => {
    const before = (await outgoing('997')).length;
    const m = await put('both.x12', Buffer.concat([fromCustomer('997', 'FA', 905, ['AK1*FA*2', 'AK9*A*1*1*1']), Buffer.from(sample('862-shipping-schedule').toString().replaceAll('000000307', '000000906').replaceAll('*307', '*906').replaceAll('P010', 'P998'))]));
    expect([m.types, m.status]).toEqual(['997, 862', 'processed']); await w.app.idle();
    const answers = await outgoing('997'); expect(answers).toHaveLength(before + 1);
    expect((await contentOf(answers[0].id)).toString()).toContain('AK1*SS*906~');
  });

  it('rejects a broken file with the place of the error', async () => {
    const m = await put('broken.x12', fromCustomer('862', 'SS', 901, ['BSS*05*862-00901*20261228*SH*20261228*20270110*00901', 'N1*ST*Plant*92*P999', 'LIN*1*BP*4711000815A', 'UIT*PC', 'FST*12X*C*D*20270104']));
    expect(m.status).toBe('attention');
    await w.app.idle();
    const [answer] = (await outgoing('997')).filter((a) => a.relatedId === m.id || a.id > m.id); const text = (await contentOf(answer.id)).toString();
    expect(text).toContain('AK2*862*0001~'); expect(text).toMatch(/AK3\*FST\*6\*\*8~\s*AK4\*1\*380\*6\*12X~/); expect(text).toMatch(/AK5\*R\*5~\s*AK9\*R\*1\*1\*0~/);
  });

  let shipment: number; let notice: any;
  it('sends an 856 with the cumulative quantity after this truck', async () => {
    const list = await w.admin.get('/api/call-offs').then((x: any[]) => x.filter((p) => p.plant === 'P010'));
    const { ids } = await w.admin.send('POST', '/api/shipments', { lines: list.map((p: any) => ({ itemId: p.itemId, quantity: 96 })) }); shipment = ids[0];
    const s = await w.admin.get(`/api/shipments/${shipment}`);
    expect(s.asnFormat).toBe('x12-856'); expect(s.issues.filter((i: any) => i.severity === 'error')).toEqual([]);
    const preview = await w.admin.get(`/api/shipments/${shipment}/asn`);
    expect(preview.text).toContain('SN1**96*PC*9696~');
    const { messageId } = await w.admin.send('POST', `/api/shipments/${shipment}/send`, {}); await w.app.idle();
    notice = await w.admin.get(`/api/messages/${messageId}`);
    expect([notice.format, notice.types, notice.status, notice.title]).toEqual(['x12', '856', 'sent', 'X12 856']);
    const bytes = await contentOf(messageId); expect(readFileSync(join(out, readdirSync(out).find((f) => f === notice.fileName)!)).equals(bytes)).toBe(true);
    // The preview counted this truck once, and so does the file.
    expect(bytes.toString()).toContain('SN1**96*PC*9696~'); expect(bytes.toString()).toContain('SN1**96*PC*7296~');
    const read = readMessage(bytes); expect(read.issues.filter((i) => i.severity !== 'info')).toEqual([]);
    const back = read.documents[0]!.business[0] as Shipment;
    expect(back.items.map((i) => [i.customerPart, i.quantity, i.orderNo])).toEqual([['4711000815A', 96, '5500012345'], ['4711000816A', 96, '5500012345']]);
    expect(back.packages.map((p) => p.serial)).toEqual(s.data.packages.map((p: any) => p.serial)); expect(back.packages).toHaveLength(4);
  });

  it('takes the 997 for it, also with leading zeros, and then the 824', async () => {
    const ref = Number(notice.interchangeRef);
    await put('997-other.x12', fromCustomer('997', 'FA', 902, ['AK1*SH*99999', 'AK9*R*1*1*0']));
    expect((await w.admin.get(`/api/messages/${notice.id}`)).status).toBe('sent');
    await put('997-ok.x12', fromCustomer('997', 'FA', 903, [`AK1*SH*${String(ref).padStart(9, '0')}`, 'AK2*856*0001', 'AK5*A', 'AK9*A*1*1*1']));
    const accepted = await w.admin.get(`/api/messages/${notice.id}`);
    expect(accepted.status).toBe('accepted'); expect(accepted.receipts.at(-1)).toMatchObject({ kind: 'syntax', status: 'accepted' });
    await put('824.x12', fromCustomer('824', 'AG', 904, ['BGN*11*824-0009*20261228*0940', `OTI*TR*SI*${notice.ref}*****${ref}*0001*856`, 'TED*848*Purchase order is closed']));
    const rejected = await w.admin.get(`/api/messages/${notice.id}`);
    expect(rejected.status).toBe('rejected'); expect(rejected.receipts.at(-1)).toMatchObject({ kind: 'application', status: 'rejected', text: '848 Purchase order is closed' });
  });

  it('sends the 810 for the shipment', async () => {
    const { id } = await w.admin.send('POST', '/api/invoices', { shipmentIds: [shipment] });
    const i = await w.admin.get(`/api/invoices/${id}`);
    expect(i.data.supplier.vatId).toBeUndefined(); expect(i.issues.filter((x: any) => x.severity === 'error')).toEqual([]);
    await w.admin.send('PUT', `/api/invoices/${id}`, { ...i.data, supplier: { ...i.data.supplier, vatId: 'TR1234567890' }, customer: { ...i.data.customer, vatId: 'GB123456789' } });
    const checked = await w.admin.get(`/api/invoices/${id}`); expect(checked.issues.filter((x: any) => x.severity === 'error')).toEqual([]);
    const sent = await w.admin.send('POST', `/api/invoices/${id}/send`, {}); await w.app.idle();
    expect(await w.admin.get(`/api/messages/${sent.messageId}`)).toMatchObject({ format: 'x12', types: '810', status: 'sent' });
    const read = readMessage(await contentOf(sent.messageId)); const back = read.documents[0]!.business[0] as Invoice;
    expect(read.issues.filter((x) => x.severity !== 'info')).toEqual([]);
    expect(back).toMatchObject({ no: i.invoiceNo, gross: 288 }); expect(back.lines.map((x) => [x.customerPart, x.quantity])).toEqual([['4711000815A', 96], ['4711000816A', 96]]);
  });

  it('cancels with purpose 01 and without a cumulative quantity', async () => {
    expect((await w.admin.get(`/api/shipments/${shipment}`)).canNotifyCancel).toBe(true);
    const { messageId } = await w.admin.send('POST', `/api/shipments/${shipment}/cancel`, { notify: true }); await w.app.idle();
    const text = (await contentOf(messageId)).toString();
    expect(text).toContain(`BSN*01*${notice.ref}*`); expect(text).toContain('SN1**96*PC~');
    expect((await w.admin.get('/api/call-offs')).filter((p: any) => p.plant === 'P010').map((p: any) => p.shipped)).toEqual([9600, 7200]);
  });

  it('follows the settings of the partner', async () => {
    const { data } = (await w.admin.get('/api/master/partners')).find((p: any) => p.id === partnerId);
    const save = (v: Record<string, unknown>, status?: number): Promise<any> => w.admin.send('PUT', `/api/master/partners/${partnerId}`, { ...data, ...v }, status);
    for (const x12Separators of ['**~', '*~', '*A~', '*>-']) expect((await save({ x12Separators }, 422)).fields).toHaveProperty('x12Separators');
    for (const x12Version of ['003060', '4010']) expect((await save({ x12Version }, 422)).fields).toHaveProperty('x12Version');
    await save({ x12Separators: "|<'", x12Version: '005010', x12Hierarchy: 'pack', x12Piece: 'EA', x12Cumulative: false, x12PartnerGroupId: 'MM-ASN', test: true, lineBreaks: false });
    const list = (await w.admin.get('/api/call-offs')).filter((p: any) => p.plant === 'P010');
    const { ids } = await w.admin.send('POST', '/api/shipments', { lines: [{ itemId: list[0].itemId, quantity: 96 }] });
    const { text } = await w.admin.get(`/api/shipments/${ids[0]}/asn`);
    expect(text).toMatch(/^ISA\|00\|.{10}\|00\|.{10}\|01\|700800900 {6}\|ZZ\|MUSTERMOTORS {3}\|\d{6}\|\d{4}\|\^\|00501\|\d{9}\|0\|T\|<'GS\|SH\|700800900\|MM-ASN\|/);
    expect(text).toContain("|X|005010'"); expect(text).toContain("SN1||48|EA'"); expect(text.match(/HL\|\d+\|1\|P\|1'/g)).toHaveLength(2);
  });

  it('logs no unexpected errors', () => { expect(collected).toEqual([]); });
});

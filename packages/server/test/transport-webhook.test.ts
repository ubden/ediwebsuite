/** Webhooks against a small HTTP server on this computer. */
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingHttpHeaders, IncomingMessage, RequestListener, ServerResponse } from 'node:http';
import { createServer as createSecure } from 'node:https';
import { toPem } from '@webedi/protocols';
import { ISSUING_CA, LEAF, LEAF_KEY, ROOT_CA } from '../../protocols/test/oftp2/tls-chain.ts';
import { createServer as createRaw } from 'node:net';
import type { Server } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { system } from '../src/context.ts';
import { receiveFile } from '../src/messages.ts';
import { queueWebhooks } from '../src/queue.ts';
import { collected, world } from './helpers.ts';
import type { World } from './helpers.ts';
import { hands, identity, listen, sample } from './transport-servers.ts';
import type { Tls } from './transport-servers.ts';

let w: World; let h: ReturnType<typeof hands>; let good: Tls; const stops: (() => unknown)[] = []; const ids: number[] = [];
const secret = 'bearer-geheim-1'; const signing = 'signing-secret-0123'; const vda = sample('vda/4905-call-off.vda'); const delfor = sample('edifact/delfor-d04a.edi');
let n = 0; const fresh = (): Buffer => Buffer.concat([delfor, Buffer.from(`\r\n${' '.repeat(++n)}`)]);
interface Call { headers: IncomingHttpHeaders; method: string; path: string; body: Buffer; json: any }
interface Web { port: number; calls: Call[]; answer: (r: ServerResponse, call: Call, m: IncomingMessage) => void }
async function web(tls?: Tls): Promise<Web> {
  const x: Web = { port: 0, calls: [], answer: (r) => { r.end('ok'); } };
  const listener: RequestListener = (q, r) => { const parts: Buffer[] = []; q.on('data', (b: Buffer) => parts.push(b)).on('end', () => { const body = Buffer.concat(parts); let json: unknown; try { json = JSON.parse(body.toString()); } catch { /* a file */ } const call = { headers: q.headers, method: q.method!, path: q.url!, body, json }; x.calls.push(call); x.answer(r, call, q); }); };
  const s = tls ? createSecure({ cert: tls.cert, key: tls.key }, listener) : createServer(listener); s.on('tlsClientError', () => undefined);
  x.port = await listen(s as Server); stops.push(() => { s.closeAllConnections(); s.close(); });
  return x;
}
const connect = async (x: { port: number }, more: Record<string, unknown> = {}): Promise<number> => { const id = await h.connection({ name: `Hook ${Math.random()}`, kind: 'webhook', url: `http://127.0.0.1:${x.port}/edi?key=1`, events: ['message.received'], auth: 'none', ...more }); ids.push(id); return id; };
const job = (connection: number, i = 0) => w.app.ctx.db.all<{ id: number; status: string; attempts: number; last_error: string | null }>('SELECT * FROM jobs WHERE connection_id = ? ORDER BY id', connection).map((j) => ({ status: j.status, attempts: j.attempts, code: j.last_error ? (JSON.parse(j.last_error) as { code: string }).code : undefined }))[i]!;
const receive = async (bytes = fresh()): Promise<number> => { const r = receiveFile(w.app.ctx, system, { bytes, fileName: 'Abruf ü.edi', source: 'upload' }); await w.app.idle(); return r.id; };

/** Events of later tests are not for this one any more. */
const off = (id: number): void => { w.app.ctx.db.run("UPDATE connections SET data = json_set(data, '$.active', json('false')) WHERE id = ?", id); };

beforeAll(async () => { w = await world({ demo: true }); h = hands(w); good = await identity(); await w.app.idle(); }, 60_000);
afterAll(async () => { await w.stop(); for (const s of stops) await s(); });
afterEach(async () => { for (const id of ids.splice(0)) off(id); expect(h.leaks([secret, signing, `edi:${secret}`])).toEqual([]); expect(collected).toEqual([]); });

describe('events', () => {
  it('sends a received message with its documents, signed', async () => {
    const x = await web(); const c = await connect(x, { auth: 'bearer', password: secret, signSecret: signing }); const id = await receive();
    expect(x.calls).toHaveLength(1); const { headers, method, path, body, json } = x.calls[0]!;
    expect([method, path, headers['content-type'], headers.authorization, headers['x-webedi-event'], headers['content-length']]).toEqual(['POST', '/edi?key=1', 'application/json; charset=utf-8', `Bearer ${secret}`, 'message.received', String(body.length)]);
    const at = String(headers['x-webedi-timestamp']); expect(Math.abs(Number(at) - Date.now() / 1000)).toBeLessThan(20);
    expect(headers['x-webedi-signature']).toBe(`sha256=${createHmac('sha256', signing).update(`${at}.${body.toString('utf8')}`).digest('hex')}`);
    const row = w.app.ctx.db.get<any>('SELECT * FROM messages WHERE id = ?', id)!;
    expect(json).toMatchObject({ event: 'message.received', id, message: { id, direction: 'in', fileName: 'Abruf ü.edi', format: 'edifact', types: 'DELFOR', ref: row.ref, status: row.status, partner: null } });
    expect(Array.isArray(json.message.issues)).toBe(true); expect(new Date(json.at).getTime()).toBeGreaterThan(0);
    expect(json.documents.length).toBeGreaterThan(0); expect(json.documents[0]).toMatchObject({ type: 'DELFOR', kind: 'schedule', data: { kind: 'schedule' } });
    expect([job(c).status, h.codes(c), h.state(c).state]).toEqual(['done', ['sent'], 'ok']);
  });
  it('sends the status of a message and a shipment', async () => {
    const x = await web(); const list = await w.admin.get('/api/call-offs'); const partner = (await w.admin.get('/api/master/partners')).find((p: any) => p.id === list[0].partnerId) ?? (await w.admin.get('/api/master/partners'))[0];
    const c = await connect(x, { events: ['message.status', 'shipment.sent'] });
    const message = w.app.ctx.db.get<{ id: number; partner_id: number }>("SELECT id, partner_id FROM messages WHERE direction = 'in' AND partner_id IS NOT NULL ORDER BY id LIMIT 1")!; w.app.ctx.db.run('UPDATE messages SET receipts = ? WHERE id = ?', JSON.stringify([{ at: '2026-01-01', kind: 'syntax', status: 'accepted' }]), message.id);
    const shipment = w.app.ctx.db.get<{ id: number; message_id: number; data: string }>('SELECT id, message_id, data FROM shipments ORDER BY id LIMIT 1')!;
    queueWebhooks(w.app.ctx, 'message.status', message.id); queueWebhooks(w.app.ctx, 'shipment.sent', shipment.id); await w.app.idle();
    const [a, b] = x.calls.map((y) => y.json); expect(a).toMatchObject({ event: 'message.status', id: message.id, message: { id: message.id, receipts: [{ kind: 'syntax', status: 'accepted' }], partner: { id: message.partner_id, name: partner.data.name } } }); expect(a.documents).toBeUndefined();
    expect(b).toEqual({ event: 'shipment.sent', id: shipment.id, at: expect.any(String), shipment: { ...JSON.parse(shipment.data), id: shipment.id, messageId: shipment.message_id } }); expect(b.shipment.items.length).toBeGreaterThan(0);
    expect([job(c).status, job(c, 1).status]).toEqual(['done', 'done']);
  });
  it('tries again after HTTP 500 with the same delivery number, not after HTTP 400', async () => {
    const x = await web(); let status = 500; x.answer = (r) => { r.writeHead(status).end('no luck'); }; const c = await connect(x); await receive();
    expect(job(c)).toEqual({ status: 'waiting', attempts: 1, code: 'net.http-busy' }); status = 200; await h.again(); expect(job(c)).toEqual({ status: 'done', attempts: 2, code: undefined });
    const [a, b] = x.calls.map((y) => y.headers['x-webedi-delivery']); expect(a).toBe(b); expect(a).toMatch(/^[\w-]{36}$/);
    for (const [answer, code, state] of [[400, 'net.http-refused', 'failed'], [401, 'net.sign-in', 'failed'], [404, 'net.http-not-found', 'failed'], [429, 'net.http-busy', 'waiting'], [408, 'net.http-busy', 'waiting'], [503, 'net.http-busy', 'waiting']] as const) {
      status = answer; off(c); const other = await connect(x); await receive(); expect([answer, job(other).code, job(other).status]).toEqual([answer, code, state]); off(other);
    }
  });
  it('does not follow a redirect', async () => {
    const x = await web(); const trap = await web(); x.answer = (r) => { r.writeHead(307, { location: `http://127.0.0.1:${trap.port}/` }).end(); }; const c = await connect(x, { auth: 'bearer', password: secret }); await receive();
    expect(job(c)).toMatchObject({ code: 'net.http-redirect', status: 'failed' }); expect(trap.calls).toEqual([]);
  });
  it('keeps secrets out of the log even when the server repeats them, and reads only the start of an answer', async () => {
    const x = await web(); let stopped = false;
    x.answer = (r, call) => { r.writeHead(400); r.write(`wrong: ${JSON.stringify(call.headers)}`); const more = setInterval(() => { r.write('x'.repeat(5000)); }, 1); r.on('close', () => { stopped = true; clearInterval(more); }).on('error', () => undefined); };
    const c = await connect(x, { auth: 'basic', user: 'edi', password: secret }); await receive();
    expect(x.calls[0]!.headers.authorization).toBe(`Basic ${Buffer.from(`edi:${secret}`).toString('base64')}`); expect(h.log(c)[0]!.detail).toContain('Basic •••"'); expect(h.log(c)[0]!.detail!.length).toBeLessThan(400); expect(stopped).toBe(true);
  });
  it('one bad event does not stop the others', async () => {
    const x = await web(); x.answer = (r, call) => { r.writeHead(call.json.id === bad ? 422 : 200).end(); }; const c = await connect(x, { active: false }); const ctx = w.app.ctx; const at = new Date().toISOString();
    const bad = await receive(); const fine = await receive(); await h.change(c, { active: true }); for (const id of [bad, 987_654, fine]) ctx.db.insert('jobs', { kind: 'webhook', connection_id: c, status: 'waiting', run_at: at, created_at: at, data: JSON.stringify({ event: 'message.received', id }), message_id: id === 987_654 ? null : id });
    await h.again(); expect([job(c).status, job(c, 1).status, job(c, 2).status]).toEqual(['failed', 'failed', 'done']);
  });
});

describe('files', () => {
  it('hands over the bytes of an outgoing message', async () => {
    const x = await web(); const c = await connect(x, { events: ['file'], signSecret: signing }); const m = await h.send(c, vda, 'Lieferung ü.edi', { type: '4913', ref: 'Nr. ş1' });
    expect(h.status(m.id)).toBe('sent'); const { headers, body } = x.calls[0]!; expect(body.equals(vda)).toBe(true);
    expect([headers['content-type'], headers['x-webedi-file-name'], headers['x-webedi-type'], headers['x-webedi-ref']]).toEqual(['application/octet-stream', encodeURIComponent('Lieferung ü.edi'), '4913', 'Nr. %C5%9F1']);
    expect(headers['x-webedi-signature']).toBe(`sha256=${createHmac('sha256', signing).update(`${String(headers['x-webedi-timestamp'])}.`).update(vda).digest('hex')}`);
  });
  it('waits when the server goes away, and does not try every file on a dead server', async () => {
    let calls = 0; const s = createRaw((c) => { calls++; c.on('error', () => undefined); c.once('data', () => c.destroy()); }); const port = await listen(s); const c = await connect({ port }); const m = await h.send(c, vda, 'a.edi');
    expect([h.job(m.id).status, h.job(m.id).error!.code, calls]).toEqual(['waiting', 'net.lost', 1]);
    await new Promise<void>((r) => { s.close(() => r()); }); const more = [h.queue(c, vda, 'b.edi'), h.queue(c, delfor, 'c.edi')]; await w.app.idle(); expect(more.map((x) => [h.job(x.id).status, h.job(x.id).error!.code])).toEqual([['waiting', 'net.refused'], ['waiting', 'net.refused']]);
  });
});

describe('the test of a connection', () => {
  it('sends a ping and reports every step', async () => {
    const x = await web(); const c = await connect(x, { url: `http://localhost:${x.port}/`, signSecret: signing });
    expect((await h.test(c)).map((y) => [y.step, y.state, y.code])).toEqual([['dns', 'ok', 'resolved'], ['tcp', 'ok', 'reachable'], ['tls', 'warning', 'net.not-encrypted'], ['answer', 'ok', 'event-accepted']]);
    expect([x.calls[0]!.json.event, x.calls[0]!.headers['x-webedi-event']]).toEqual(['ping', 'ping']); x.answer = (r) => { r.writeHead(500).end('broken'); };
    expect((await h.test(c)).at(-1)).toMatchObject({ step: 'answer', state: 'error', code: 'net.http-busy', detail: 'HTTP 500 broken' });
  });
  it('trusts a self-signed certificate only when it was chosen', async () => {
    const x = await web(good); const c = await connect(x, { url: `https://127.0.0.1:${x.port}/`, auth: 'bearer', password: secret });
    expect((await h.test(c)).map((y) => [y.step, y.code])).toEqual([['tcp', 'reachable'], ['tls', 'net.certificate']]); await receive(); expect(job(c)).toMatchObject({ status: 'failed', code: 'net.certificate' }); expect(x.calls).toEqual([]);
    w.app.ctx.db.run("UPDATE connections SET data = json_set(data, '$.serverCertificateId', ?) WHERE id = ?", await h.certificate(good.der), c);
    expect((await h.test(c)).map((y) => [y.step, y.code])).toEqual([['tcp', 'reachable'], ['tls', 'tls-ok'], ['answer', 'event-accepted']]);
  });
  it('trusts an authority that was chosen, and only for servers it has certified', async () => {
    const key = LEAF_KEY.export({ type: 'pkcs8', format: 'pem' }).toString(); const choose = async (der: Uint8Array, id: number) => w.app.ctx.db.run("UPDATE connections SET data = json_set(data, '$.serverCertificateId', ?) WHERE id = ?", await h.certificate(der), id);
    const chained = await web({ ...good, key, cert: toPem(LEAF) + toPem(ISSUING_CA) }); const c = await connect(chained, { url: `https://localhost:${chained.port}/`, auth: 'none' });
    const tls = async (id: number) => (await h.test(id)).find((y) => y.step === 'tls')!.code;
    expect(await tls(c)).toBe('net.certificate'); await choose(ROOT_CA, c); expect(await tls(c)).toBe('tls-ok'); await choose(ISSUING_CA, c); expect(await tls(c)).toBe('tls-ok'); await choose(good.der, c); expect(await tls(c)).toBe('net.certificate');
    const other = await web(good); const d = await connect(other, { url: `https://localhost:${other.port}/`, auth: 'none' }); await choose(ROOT_CA, d); expect(await tls(d)).toBe('net.certificate'); expect(other.calls).toEqual([]);
  });
});

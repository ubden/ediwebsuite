/** OFTP2 when things go wrong on the way: broken lines, lost ends, restarts of the program and calls at the same time. */
import { MemoryOftpStore, OftpListener, createReceipt, describeFile, runOftpClient } from '@webedi/protocols';
import type { OftpPartnerConfig, OftpTimers } from '@webedi/protocols';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { checkLate } from '../src/transport/as2-oftp2-common.ts';
import { collected } from './helpers.ts';
import { freePorts, fresh, line, site, until } from './links.ts';
import type { Site } from './links.ts';

/** Both sides listen without TLS here, the line is easier to break then. */
let a: Site; let b: Site; let ports: number[]; let clock = 0; let n = 0;
interface Pair { a: number; b: number; ssidA: string; ssidB: string }
function pair(settings: Record<string, unknown> = {}, other: Record<string, unknown> = {}): Pair {
  const k = String(++n).padStart(3, '0'); const ssidA = `O0177SUPPLIER${k}`; const ssidB = `O0013CUSTOMER${k}`; const base = { kind: 'oftp2', tls: false, bufferSize: 1024, credit: 5 };
  return {
    ssidA, ssidB,
    a: a.connect({ ...base, localSsid: ssidA, localPassword: 'SECRETA', remoteSsid: ssidB, remotePassword: 'SECRETB', host: '127.0.0.1', port: ports[1]!, ...settings }),
    b: b.connect({ ...base, localSsid: ssidB, localPassword: 'SECRETB', remoteSsid: ssidA, remotePassword: 'SECRETA', ...other }),
  };
}
const timers: OftpTimers = { connectMs: 2000, inactivityMs: 4000, closeMs: 500 };
/** The supplier as a program of somebody else. */
const supplier = (p: Pair): OftpPartnerConfig => ({ id: 'b', localSsid: p.ssidA, localPassword: 'SECRETA', remoteSsid: p.ssidB, remotePassword: 'SECRETB' });
const leftovers = (s: Site): string[] => readdirSync(join(s.dir, 'transfer'));

beforeAll(async () => {
  const p = await freePorts(4); ports = p; const now = (): Date => new Date(Date.now() + clock);
  // Port 6619 of the form is always opened with TLS, so it needs a certificate. Without one only the plain port works.
  [a, b] = await Promise.all([site({ oftpListen: true, oftpTlsPort: p[2]!, oftpPlainPort: p[0]! }, { now }), site({ oftpListen: true, oftpTlsPort: p[3]!, oftpPlainPort: p[1]! }, { now })]);
}, 60_000);
afterAll(async () => { await Promise.all([a.stop(), b.stop()]); });
afterEach(() => { expect(collected.splice(0)).toEqual([]); for (const s of [a, b]) expect(s.leaks(['SECRETA', 'SECRETB'])).toEqual([]); });

describe('a broken line', () => {
  it('a file goes on where it stopped', async () => {
    const l = await line(ports[1]!, { limit: 120_000 }); const p = pair({ port: l.port }); const bytes = fresh(400_000); const m = await a.send(p.a, bytes);
    expect([a.job(m.id).status, a.job(m.id).error!.code, a.message(m.id).status]).toEqual(['waiting', 'oftp.connection-lost', 'queued']);
    const [t] = a.transfers().filter((x) => x.message_id === m.id); expect(t!.data.uncertain).toBeFalsy();
    await until(() => leftovers(b).some((x) => x.endsWith('.keep')), () => [leftovers(b), b.log(p.b)]);
    l.rules.limit = Infinity; await a.again();
    expect(a.message(m.id).status).toBe('delivered'); expect(b.bytes(b.inbox(p.b)[0]!).equals(bytes)).toBe(true); expect(b.inbox(p.b)).toHaveLength(1);
    expect(a.codes(p.a)).toContain('oftp.restart-agreed'); expect(l.seen().at(-1)!.length).toBeLessThan(330_000);
    expect(a.transfers().filter((x) => x.message_id === m.id)).toHaveLength(1); expect([leftovers(a), leftovers(b)]).toEqual([[], []]);
    await l.close();
  });
  it('also after both programs were restarted, and without a restart position from the beginning', async () => {
    for (const restart of [true, false]) {
      const l = await line(ports[1]!, { limit: 60_000 }); const p = pair({ port: l.port, restart }, { restart }); const bytes = fresh(200_000); const m = await a.send(p.a, bytes);
      expect(a.job(m.id).status).toBe('waiting'); await until(() => b.codes(p.b).includes('oftp.session-ended'));
      await Promise.all([a.restart(), b.restart()]); l.rules.limit = Infinity; await a.again();
      expect(a.message(m.id).status).toBe('delivered'); expect(b.bytes(b.inbox(p.b)[0]!).equals(bytes)).toBe(true); expect(a.codes(p.a).includes('oftp.restart-agreed')).toBe(restart);
      await l.close();
    }
  });
  it('a partner that does not continue, but calls the second attempt a duplicate (mendelson OFTP2), gets a new file', async () => {
    const p = pair(); const known = new Set<string>(); const names: string[] = [];
    const store = new MemoryOftpStore({ partners: [{ id: 'a', localSsid: p.ssidB, localPassword: 'SECRETB', remoteSsid: p.ssidA, remotePassword: 'SECRETA', session: { restart: false } }] }); const open = store.openIncoming.bind(store);
    store.openIncoming = (partner, file, offered) => { const key = `${file.name} ${file.date} ${file.time}`; names.push(key); if (known.has(key)) return { accept: false, reason: 13, text: 'Such a transmission does already exist', retry: false }; known.add(key); return open(partner, file, offered); };
    const partner = new OftpListener({ store, host: '127.0.0.1', port: 0, timers }); const { port } = await partner.listen(); const l = await line(port, { limit: 60_000 }); a.change(p.a, { port: l.port });
    const bytes = fresh(200_000); const m = await a.send(p.a, bytes); expect(a.job(m.id)).toMatchObject({ status: 'waiting', error: { code: 'oftp.connection-lost' } });
    l.rules.limit = Infinity; await a.again(); expect([a.message(m.id).status, a.job(m.id).status, a.job(m.id).error!.code]).toEqual(['queued', 'waiting', 'oftp.piece-kept']);
    await a.again(); expect(a.message(m.id).status).toBe('delivered'); expect(names).toHaveLength(3); expect(names[1]).toBe(names[0]); expect(names[2]).not.toBe(names[0]);
    expect(store.received.map((x) => Buffer.from(x.content).equals(bytes))).toEqual([true]); expect(a.transfers().filter((t) => t.message_id === m.id && !t.closed_at)).toEqual([]);
    // A duplicate without a break before it is still the end, or the partner would get the same file again and again.
    known.clear(); const next = a.queue(p.a, fresh()); store.openIncoming = () => ({ accept: false, reason: 13, text: '', retry: false }); await a.app.idle(); expect(a.job(next.id)).toMatchObject({ status: 'failed', error: { code: 'oftp.file-refused-by-peer' } });
    await l.close(); await partner.close({ graceMs: 0 });
  });
  it('when only the end was lost, "duplicate" means that the file has arrived', async () => {
    const l = await line(ports[1]!); const p = pair({ port: l.port });
    // EFPA in its frame
    l.rules.stop = (x, way) => way === 'down' && x.includes(Buffer.from([0x10, 0, 0, 6, 0x34])); const m = await a.send(p.a, fresh(3000));
    expect(a.message(m.id).status).toBe('queued'); expect(a.transfers().find((t) => t.message_id === m.id)!.data.uncertain).toBe(true); await until(() => b.inbox(p.b).length === 1);
    l.rules.stop = undefined; await a.again(); expect(a.message(m.id).status).toBe('delivered'); expect(b.inbox(p.b)).toHaveLength(1); expect(a.job(m.id).status).toBe('done');
    await l.close();
  });
});

describe('receipts', () => {
  it('an EERP survives a restart and comes with the next session', async () => {
    const p = pair(); const content = fresh(500); const file = describeFile({ name: 'ORDER', originator: p.ssidA, destination: p.ssidB, bytes: content.length });
    const store = new MemoryOftpStore(); store.sendFile('b', file, content);
    // The line breaks as soon as the file is confirmed, so the receipt has no way back.
    const stop = new AbortController(); store.outgoingResult = () => stop.abort();
    await runOftpClient({ host: '127.0.0.1', port: ports[1]!, partner: supplier(p), store, timers, signal: stop.signal });
    await until(() => b.codes(p.b).includes('oftp.session-ended'), () => b.log(p.b)); expect(b.inbox(p.b)).toHaveLength(1); expect(b.jobs(p.b)).toMatchObject([{ status: 'waiting', attempts: 0 }]);
    await b.restart(); expect(b.jobs(p.b)[0]!.status).toBe('waiting');
    const next = new MemoryOftpStore(); const r = await runOftpClient({ host: '127.0.0.1', port: ports[1]!, partner: supplier(p), store: next, timers });
    expect(r).toMatchObject({ ok: true, receiptsReceived: 1 }); expect(next.receipts[0]!.receipt.kind).toBe('EERP'); await until(() => b.jobs(p.b)[0]!.status === 'done');
    // The same file once more is a duplicate, whatever its content.
    const twice = new MemoryOftpStore(); twice.sendFile('b', file, content); await runOftpClient({ host: '127.0.0.1', port: ports[1]!, partner: supplier(p), store: twice, timers });
    expect(b.inbox(p.b)).toHaveLength(1); expect(b.log(p.b).find((x) => x.code === 'oftp.file-refused')!.detail).toContain('reason=13');
  });
  it('a receipt that we have to bring makes us call', async () => {
    const p = pair({}, { host: '127.0.0.1', port: ports[0]! }); a.change(p.a, { host: undefined }); const m = a.queue(p.a, fresh()); await a.app.idle(); expect(a.message(m.id).status).toBe('queued');
    b.ctx.db.run('UPDATE connections SET next_poll_at = NULL WHERE id = ?', p.b); await b.admin.send('POST', `/api/connections/${p.b}/poll`, {}); await b.app.idle();
    expect(b.inbox(p.b)).toHaveLength(1); await until(() => a.message(m.id).status === 'delivered', () => [a.log(p.a), b.jobs(p.b)]);
  });
  it('is asked for once in the log when it does not come, unknown ones do no harm', async () => {
    const p = pair(); const silent = new MemoryOftpStore({ partners: [{ id: 'a', localSsid: p.ssidB, localPassword: 'SECRETB', remoteSsid: p.ssidA, remotePassword: 'SECRETA' }], receiptFor: () => null });
    const l = new OftpListener({ store: silent, host: '127.0.0.1', port: 0, timers }); const { port } = await l.listen(); a.change(p.a, { port }); const m = await a.send(p.a, fresh());
    expect([a.message(m.id).status, a.job(m.id).status]).toEqual(['sent', 'done']); expect(a.transfers().find((t) => t.message_id === m.id)).toMatchObject({ body_path: null, closed_at: null });
    clock = 3 * 3_600_000; checkLate(a.ctx); checkLate(a.ctx); clock = 0; expect(a.codes(p.a).filter((x) => x === 'oftp.eerp-late')).toHaveLength(1);
    // Days later both arrive: one for a file nobody knows, and the right one.
    const [t] = a.transfers().filter((x) => x.message_id === m.id); silent.sendReceipt('a', createReceipt({ file: { ...t!.data.file, name: 'NOBODY' } })); silent.sendReceipt('a', createReceipt({ file: t!.data.file }));
    await a.admin.send('POST', `/api/connections/${p.a}/poll`, {}); await a.app.idle();
    expect(a.codes(p.a)).toContain('oftp.receipt-unknown'); expect(a.message(m.id)).toMatchObject({ status: 'delivered', list: [{ status: 'accepted' }] }); await l.close({ graceMs: 0 });
  });
});

describe('two sessions at once', () => {
  it('never send a file twice', async () => {
    const p = pair({}, { host: '127.0.0.1', port: ports[0]! }); const list = Array.from({ length: 12 }, () => fresh(20_000));
    const sent = list.map((x) => a.queue(p.a, x)); const back = Array.from({ length: 12 }, () => b.queue(p.b, fresh(20_000)));
    await until(() => sent.every((m) => a.message(m.id).status === 'delivered') && back.every((m) => b.message(m.id).status === 'delivered'), () => [sent.map((m) => a.message(m.id).status), back.map((m) => b.message(m.id).status), a.log(p.a).filter((x) => x.level !== 'info')]);
    expect(b.inbox(p.b)).toHaveLength(12); expect(a.inbox(p.a)).toHaveLength(12); expect([...a.codes(p.a), ...b.codes(p.b)]).not.toContain('oftp.file-refused');
    expect(a.transfers().filter((t) => sent.some((m) => m.id === t.message_id))).toHaveLength(12);
  });
  it('the program can end in the middle of a file', async () => {
    const l = await line(ports[1]!); const p = pair({ port: l.port }); const bytes = fresh(3_000_000); const m = a.queue(p.a, bytes); await until(() => (l.seen().at(-1)?.length ?? 0) > 50_000);
    // While the partner still reads what was on its way, it refuses the same file with "try again".
    await a.restart(); await until(() => b.codes(p.b).includes('oftp.session-ended')); await a.again(); expect(a.message(m.id).status).toBe('delivered');
    expect(b.inbox(p.b)).toHaveLength(1); expect(b.bytes(b.inbox(p.b)[0]!).equals(bytes)).toBe(true); await l.close();
  });
});

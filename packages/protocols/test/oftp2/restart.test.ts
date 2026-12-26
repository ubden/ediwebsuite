import { describe, expect, it } from 'vitest';
import type { FileFormat, SessionParameters } from '../../src/oftp2/index.ts';
import { pattern, vRecords } from './helpers.ts';
import { cuttingProxy, fileInfo, RawPeer, ssid, startPair, until } from './net-helpers.ts';

const V = vRecords([100, 0, 1500, 63, 64, 1, 900, 0, 333, 1024, 2, 700, 1500, 1499, 0, 12, 800, 800, 800]);
const contents: [FileFormat, number, Buffer][] = [['U', 0, pattern(20_000)], ['T', 0, pattern(9000)], ['F', 80, pattern(80 * 200)], ['V', 1500, V]];

describe('restart after a lost connection', () => {
  // The SSID takes 65 octets and the SFID 169 + 4, so these limits hit the SFID, the first data buffer, the middle of
  // buffers, a border of a buffer and the time shortly before the end.
  const cuts = [100, 260, 700, 1500, 3000, 3001, 5555, 8000];
  it.each(contents.flatMap((c) => cuts.map((cut) => [...c, cut] as const)))('format %s (%i): cut after %4$i octets', async (format, recordLength, content, cut) => {
    const both: SessionParameters = { bufferSize: 512, credit: 3 };
    const pair = await startPair({ both });
    const file = fileInfo(content, { format, recordLength });
    pair.client.sendFile('server', file, content);
    const broken = await pair.run({ port: await cuttingProxy(pair.port, cut) });
    expect(broken).toMatchObject({ ok: false, code: 'connection-lost', origin: 'network' });
    await until(() => pair.ended.length === 1);
    expect(pair.server.received).toHaveLength(0);
    const kept = [...pair.server.partial.values()][0]?.length ?? 0;

    const second = await pair.run();
    expect(second).toMatchObject({ ok: true, filesSent: 1, receiptsReceived: 1 });
    expect(Buffer.compare(pair.server.received[0]!.content, content)).toBe(0);
    expect(pair.server.partial.size).toBe(0);
    // What was kept is really not sent again.
    const agreed = pair.serverTrace.find((e) => e.code === 'restart-agreed');
    if (kept > 0) expect(agreed?.fields?.['position']).toBeGreaterThan(0);
    else expect(agreed).toBeUndefined();
    if (cut >= 3000) expect(kept).toBeGreaterThan(1024);
  });

  it('survives several cuts in a row', async () => {
    const content = pattern(100_000, 4);
    const pair = await startPair({ both: { bufferSize: 1000, credit: 5 } });
    pair.client.sendFile('server', fileInfo(content), content);
    const positions: number[] = [];
    for (let i = 0; i < 4; i++) {
      await pair.run({ port: await cuttingProxy(pair.port, 9000 + i) });
      await until(() => pair.ended.length === i + 1);
      positions.push([...pair.server.partial.values()][0]?.length ?? 0);
    }
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(new Set(positions).size).toBe(4);
    expect(await pair.run()).toMatchObject({ ok: true, filesSent: 1 });
    expect(Buffer.compare(pair.server.received[0]!.content, content)).toBe(0);
  });

  it('starts from the beginning when one side does not support restart', async () => {
    const content = pattern(20_000);
    const pair = await startPair({ serverSession: { restart: false }, both: { bufferSize: 512 } });
    pair.client.sendFile('server', fileInfo(content), content);
    await pair.run({ port: await cuttingProxy(pair.port, 8000) });
    await until(() => pair.ended.length === 1);
    expect(pair.server.partial.size).toBe(0);
    expect(await pair.run()).toMatchObject({ ok: true, filesSent: 1 });
    expect(pair.clientTrace.some((e) => e.code === 'restart-agreed')).toBe(false);
    expect(Buffer.compare(pair.server.received[0]!.content, content)).toBe(0);
  });

  it('works for files that the listener side sends', async () => {
    const content = pattern(30_000, 2);
    const pair = await startPair({ both: { bufferSize: 700 } });
    pair.server.sendFile('client', fileInfo(content, { reverse: true }), content);
    expect(await pair.run({ port: await cuttingProxy(pair.port, 9000, 'down') })).toMatchObject({ ok: false, code: 'connection-lost' });
    await until(() => pair.ended.length === 1);
    expect(pair.client.partial.size).toBe(1);
    expect(await pair.run()).toMatchObject({ ok: true, filesReceived: 1 });
    expect(Buffer.compare(pair.client.received[0]!.content, content)).toBe(0);
  });

  it('a lost EFPA is resolved by the duplicate check of the receiver', async () => {
    const content = pattern(3000);
    const pair = await startPair();
    // Down: SSRM 23, SSID 65, SFPA 22 octets, each with its header. The cut is in front of EFPA.
    pair.client.sendFile('server', fileInfo(content), content);
    const first = await pair.run({ port: await cuttingProxy(pair.port, 23 + 65 + 22, 'down') });
    expect(first).toMatchObject({ ok: false, code: 'connection-lost' });
    await until(() => pair.ended.length === 1);
    expect(pair.client.results[0]!.result).toMatchObject({ status: 'interrupted', restartAt: 2, uncertain: true });
    expect(pair.server.received).toHaveLength(1);
    expect(await pair.run()).toMatchObject({ ok: true, filesRejected: 1, receiptsReceived: 1 });
    expect(pair.client.results.at(-1)!.result).toEqual({ status: 'sent' });
    expect(pair.server.received).toHaveLength(1);
  });

  it('the listener may go back further than offered, but not beyond it', async () => {
    const content = pattern(10_000);
    const pair = await startPair();
    pair.client.sendFile('server', fileInfo(content), content);
    const { port, peer } = await RawPeer.listen();
    pair.client.outgoingResult({} as never, pair.client.waiting[0]!, { status: 'interrupted', restartAt: 5, uncertain: false });
    const running = pair.run({ port });
    const p = await peer;
    p.send({ cmd: 'SSRM' });
    await p.expect('SSID');
    p.send(ssid({ code: 'O0177SUPPLIER', password: 'SERVERPW' }));
    expect(await p.expect('SFID')).toMatchObject({ restart: 5 });
    p.send({ cmd: 'SFPA', restart: 6 });
    expect(await p.expect('ESID')).toMatchObject({ reason: 2 });
    expect(await running).toMatchObject({ ok: false, code: 'protocol-violation' });
    // The next session with the real listener, which knows nothing of the file.
    expect(await pair.run()).toMatchObject({ ok: true, filesSent: 1 });
    expect(Buffer.compare(pair.server.received[0]!.content, content)).toBe(0);
  });
});

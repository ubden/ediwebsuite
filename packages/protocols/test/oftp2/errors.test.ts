import { connect } from 'node:net';
import { describe, expect, it } from 'vitest';
import type { OftpCommand, SfidCommand } from '../../src/oftp2/codec.ts';
import { formatTrace, type SessionParameters } from '../../src/oftp2/index.ts';
import { pattern } from './helpers.ts';
import { failure, fileInfo, RawPeer, serverPartner, ssid, startPair, THERE, TIMERS, until, type Pair } from './net-helpers.ts';

/** A connected raw client after the exchange of SSIDs. */
async function loggedIn(pair: Pair, more: Parameters<typeof ssid>[0] = {}): Promise<RawPeer> {
  const p = await RawPeer.connect(pair.port);
  if (more.level !== undefined) p.level = more.level;
  await p.expect('SSRM');
  p.send(ssid(more));
  await p.expect('SSID');
  return p;
}
const sfid = (size = 10, more: Partial<SfidCommand> = {}): SfidCommand => ({ cmd: 'SFID', ...fileInfo(pattern(size)), restart: 0, ...more });
const data = (...payload: number[]): OftpCommand => ({ cmd: 'DATA', payload: Uint8Array.from(payload) });
const ONE_OCTET = [0x81, 0x41];

describe('start of session', () => {
  it('unknown ID', async () => {
    const pair = await startPair({ clientPartner: { localSsid: 'O0013STRANGER' } });
    expect(failure(await pair.run())).toEqual({ ok: false, code: 'peer-ended', origin: 'peer', reason: 3, step: 'ssid' });
    expect(failure(pair.ended[0]!)).toEqual({ ok: false, code: 'unknown-partner', origin: 'local', reason: 3, step: 'ssid' });
  });

  it('wrong password, in both directions', async () => {
    const one = await startPair({ clientPartner: { localPassword: 'WRONG' } });
    expect(failure(await one.run())).toMatchObject({ code: 'peer-ended', reason: 4 });
    expect(failure(one.ended[0]!)).toMatchObject({ code: 'wrong-password', reason: 4 });
    const other = await startPair({ clientPartner: { remotePassword: 'WRONG' } });
    expect(failure(await other.run())).toMatchObject({ code: 'wrong-password', origin: 'local', reason: 4 });
    expect(failure(other.ended[0]!)).toMatchObject({ code: 'peer-ended', reason: 4 });
  });

  it('another ID than expected answers', async () => {
    const pair = await startPair({ clientPartner: { remoteSsid: 'O0177SOMEBODY' } });
    expect(failure(await pair.run())).toMatchObject({ code: 'unknown-partner', origin: 'local', reason: 3 });
  });

  it.each([
    ['both only send', { capability: 'S' }, { capability: 'S' }, 10],
    ['both only receive', { capability: 'R' }, { capability: 'R' }, 10],
    ['level', { level: 4 }, { minLevel: 5 }, 10],
  ] as [string, SessionParameters, SessionParameters, number][])('incompatible: %s', async (_, clientSession, serverSession, reason) => {
    const pair = await startPair({ clientSession, serverSession });
    expect(failure(await pair.run())).toMatchObject({ code: 'peer-ended', reason });
    expect(failure(pair.ended[0]!)).toMatchObject({ code: 'incompatible', reason });
  });

  it('refuses an answer with a higher level than offered', async () => {
    const pair = await startPair({ clientSession: { level: 4 } });
    const { port, peer } = await RawPeer.listen();
    const running = pair.run({ port });
    const p = await peer;
    p.send({ cmd: 'SSRM' });
    await p.expect('SSID');
    p.send(ssid({ code: THERE, password: 'SERVERPW', level: 5 }));
    expect(failure(await running)).toMatchObject({ code: 'incompatible', reason: 10 });
  });

  it('answers level 5 to a peer from the future, refuses level 2', async () => {
    const pair = await startPair();
    const p = await RawPeer.connect(pair.port);
    await p.expect('SSRM');
    p.send(ssid({ level: 7 }));
    expect(await p.expect('SSID')).toMatchObject({ level: 5 });
    const q = await RawPeer.connect(pair.port);
    q.level = 4;
    await q.expect('SSRM');
    q.send(ssid({ level: 2 }));
    expect(await q.expect('ESID')).toMatchObject({ reason: 10 });
  });

  it('never writes a password into the trace', async () => {
    const pair = await startPair({ client: { raw: true, data: true }, listener: { raw: true, data: true } });
    const c = pattern(500);
    pair.client.sendFile('server', fileInfo(c), c);
    await pair.run();
    const all = [...pair.clientTrace, ...pair.serverTrace];
    const log = all.map(formatTrace).join('\n') + JSON.stringify(all);
    for (const secret of ['CLIENTPW', 'SERVERPW']) {
      expect(log).not.toContain(secret);
      expect(log).not.toContain(Buffer.from(secret).toString('hex'));
    }
    expect(log.slice(0, 2000)).toMatch(/> SSID SSIDLEV=5 SSIDCODE=O0013000001VW SSIDPSWD=\*\*\* /);
  });
});

describe('end of session', () => {
  it('ESID 00 follows directly on CD, after own files comes another CD', async () => {
    const pair = await startPair();
    const c = pattern(10);
    pair.server.sendFile('client', fileInfo(c, { reverse: true }), c);
    const p = await loggedIn(pair);
    p.send({ cmd: 'CD' });
    await p.expect('SFID');
    p.send({ cmd: 'SFPA', restart: 0 });
    await p.expect('DATA');
    await p.expect('EFID');
    p.send({ cmd: 'EFPA', changeDirection: false });
    await p.expect('CD');
    p.send({ cmd: 'ESID', reason: 0, text: '' });
    await until(() => pair.ended.length === 1);
    expect(pair.ended[0]).toMatchObject({ ok: true, filesSent: 1 });
  });

  it('a requested turn is handed over at once, and handed back when there is nothing to send', async () => {
    const pair = await startPair();
    const c = pattern(10);
    for (let i = 0; i < 2; i++) pair.server.sendFile('client', fileInfo(c, { reverse: true }), c);
    const p = await loggedIn(pair);
    p.send({ cmd: 'CD' });
    await p.expect('SFID');
    p.send({ cmd: 'SFPA', restart: 0 });
    await p.expect('DATA');
    await p.expect('EFID');
    p.send({ cmd: 'EFPA', changeDirection: true });
    // The second file has to wait although it is ready.
    await p.expect('CD');
    p.send({ cmd: 'CD' });
    await p.expect('SFID');
  });

  it('answers a requested CD without anything to send with CD, not with ESID', async () => {
    const pair = await startPair({ serverStore: { receiptFor: () => null } });
    const open = pair.server.openIncoming.bind(pair.server);
    pair.server.openIncoming = (...args) => {
      const r = open(...args);
      if (r.accept) r.sink.commit = () => ({ ok: true, requestTurn: true });
      return r;
    };
    const p = await loggedIn(pair);
    p.send(sfid(1), data(...ONE_OCTET), { cmd: 'EFID', records: 0, bytes: 1 });
    await p.expect('SFPA');
    expect(await p.expect('EFPA')).toEqual({ cmd: 'EFPA', changeDirection: true });
    p.send({ cmd: 'CD' });
    await p.expect('CD');
    p.send({ cmd: 'CD' });
    expect(await p.expect('ESID')).toMatchObject({ reason: 0 });
  });
});

describe('violations of the protocol by a peer', () => {
  it.each([
    ['unknown command', Buffer.from('Z'), 1, 'unknown-command'],
    ['command of the other role', Buffer.from('P'), 2, 'protocol-violation'],
    ['letters where digits belong', Buffer.from(`H${'A/../../X'.padEnd(26)}   20260131../../../.${' '.repeat(140)}`), 6, 'invalid-field'],
    ['cut command', Buffer.from('HABC'), 7, 'buffer-size'],
  ])('%s', async (_, raw, reason, code) => {
    const pair = await startPair();
    const p = await loggedIn(pair);
    const header = Buffer.alloc(4);
    header.writeUInt32BE(0x10000000 + raw.length + 4);
    p.sendRaw(Buffer.concat([header, raw]));
    expect(await p.expect('ESID')).toMatchObject({ reason });
    await until(() => pair.ended.length === 1 && p.closed);
    expect(failure(pair.ended[0]!)).toMatchObject({ ok: false, code, reason });
  });

  it.each([
    ['DATA without SFID', () => [data(...ONE_OCTET)], 2],
    ['SFID while a file is open', () => [sfid(), sfid()], 2],
    ['more data than the credit', () => [sfid(), ...Array.from({ length: 4 }, () => data(...ONE_OCTET))], 2],
    ['a subrecord that is longer than the buffer', () => [sfid(), data(0x3f, 1, 2)], 6],
    ['a buffer that is larger than agreed', () => [sfid(), { cmd: 'DATA', payload: new Uint8Array(4096) } satisfies OftpCommand], 7],
    ['a restart that was not agreed', () => [sfid(10, { restart: 3 })], 2],
    ['CDT from the speaker', () => [sfid(), { cmd: 'CDT' } satisfies OftpCommand], 2],
  ] as [string, () => OftpCommand[], number][])('%s ends with ESID %3$i', async (_, commands, reason) => {
    const pair = await startPair({ serverSession: { credit: 3, restart: false } });
    const p = await loggedIn(pair);
    p.send(...commands());
    let c = await p.receive();
    while (c.cmd === 'SFPA' || c.cmd === 'CDT') c = await p.receive();
    expect(c).toMatchObject({ cmd: 'ESID', reason });
    expect(pair.server.received).toHaveLength(0);
  });

  it.each([
    ['octets', { records: 0, bytes: 2 }, 11], ['records', { records: 5, bytes: 1 }, null],
  ] as const)('wrong count of %s in EFID', async (_, totals, reason) => {
    const pair = await startPair();
    const p = await loggedIn(pair);
    p.send(sfid(1), data(...ONE_OCTET), { cmd: 'EFID', ...totals });
    await p.expect('SFPA');
    // For an unstructured file the count of records is not checked.
    const end = await p.receive();
    if (reason === null) expect(end.cmd).toBe('EFPA');
    else {
      expect(end).toMatchObject({ cmd: 'EFNA', reason });
      // The turn stays with the speaker.
      p.send({ cmd: 'CD' });
      expect(await p.expect('ESID')).toMatchObject({ reason: 0 });
    }
  });

  it('F file with an incomplete record is refused with 05, a wrong record count with 10', async () => {
    const pair = await startPair();
    const p = await loggedIn(pair);
    const file = { format: 'F', recordLength: 2 } as const;
    p.send(sfid(3, file), data(0x83, 1, 2, 3), { cmd: 'EFID', records: 1, bytes: 3 });
    await p.expect('SFPA');
    expect(await p.expect('EFNA')).toMatchObject({ reason: 5 });
    p.send(sfid(4, file), data(0x82, 1, 2, 0x82, 3, 4), { cmd: 'EFID', records: 3, bytes: 4 });
    await p.expect('SFPA');
    expect(await p.expect('EFNA')).toMatchObject({ reason: 10 });
  });

  it('ESID 00 in the middle of a file is not a normal end', async () => {
    const pair = await startPair();
    const p = await loggedIn(pair);
    p.send(sfid());
    await p.expect('SFPA');
    p.send({ cmd: 'ESID', reason: 0, text: '' });
    await until(() => pair.ended.length === 1);
    expect(failure(pair.ended[0]!)).toMatchObject({ ok: false, code: 'peer-ended', reason: 0, step: 'file' });
  });

  it('understands an ESID in the layout of the other level', async () => {
    const pair = await startPair();
    const p = await loggedIn(pair);
    p.level = 4;
    p.send({ cmd: 'ESID', reason: 99, text: '' });
    await until(() => pair.ended.length === 1);
    expect(failure(pair.ended[0]!)).toMatchObject({ code: 'peer-ended', reason: 99 });
  });

  it('a listener that sends CDT without need, or answers with nonsense', async () => {
    const pair = await startPair();
    const c = pattern(100);
    pair.client.sendFile('server', fileInfo(c), c);
    const { port, peer } = await RawPeer.listen();
    const running = pair.run({ port });
    const p = await peer;
    p.send({ cmd: 'SSRM' });
    await p.expect('SSID');
    p.send(ssid({ code: THERE, password: 'SERVERPW' }));
    await p.expect('SFID');
    p.send({ cmd: 'SFPA', restart: 0 }, { cmd: 'CDT' });
    let last = await p.receive();
    while (last.cmd !== 'ESID') last = await p.receive();
    expect(last.reason).toBe(2);
    expect(failure(await running)).toMatchObject({ code: 'protocol-violation' });
    expect(pair.client.results[0]!.result).toMatchObject({ status: 'interrupted' });
  });
});

describe('time and limits', () => {
  const short = { ...TIMERS, inactivityMs: 200, closeMs: 200 };

  it('a silent client gets ESID 09, also when it sends single octets', async () => {
    const pair = await startPair({ listener: { timers: short } });
    const p = await RawPeer.connect(pair.port);
    await p.expect('SSRM');
    const drip = setInterval(() => p.sendRaw(Buffer.from([0x10])), 60);
    const esid = await p.receive().finally(() => clearInterval(drip));
    // The dripping octets may complete a wrong header first.
    expect(esid).toMatchObject({ cmd: 'ESID' });
    await until(() => pair.ended.length === 1);
    const quiet = await loggedIn(pair);
    expect(await quiet.expect('ESID')).toMatchObject({ reason: 9 });
    await until(() => pair.ended.length === 2);
    expect(failure(pair.ended[1]!)).toMatchObject({ code: 'timeout', reason: 9 });
  });

  it('a silent server: no ESID before the ready message, and a hint in the result', async () => {
    const pair = await startPair();
    const { port, peer } = await RawPeer.listen();
    const result = await pair.run({ port, timers: short });
    expect(result).toMatchObject({ ok: false, code: 'timeout', step: 'ssid' });
    expect(result.detail).toContain('expects TLS');
    const p = await peer;
    await until(() => p.closed);
    expect(p.octets).toBe(0);
  });

  it('a server that talks another protocol', async () => {
    const pair = await startPair();
    const { port, peer } = await RawPeer.listen();
    void peer.then((p) => p.sendRaw(Buffer.from('220 mail.example ESMTP ready\r\n')));
    const result = await pair.run({ port });
    expect(result).toMatchObject({ ok: false, step: 'ssid', origin: 'local' });
    expect(result.detail).toContain('does not speak OFTP');
  });

  it('a peer that takes no data does not block for ever, and the file is not read into memory', async () => {
    const pair = await startPair({ clientSession: { bufferSize: 99_999, credit: 999 } });
    const file = fileInfo(new Uint8Array(1), { bytes: 90_000_000 });
    let read = 0;
    function* content(): Generator<Uint8Array> {
      for (; read < 90_000_000; read += 100_000) yield new Uint8Array(100_000);
    }
    pair.client.nextOutgoing = (_, { attempted }) => (attempted.has('big') ? null : { type: 'file', id: 'big', file, open: content });
    const { port, peer } = await RawPeer.listen();
    const running = pair.run({ port, timers: { ...short, inactivityMs: 500 }, defaults: {} });
    const p = await peer;
    p.send({ cmd: 'SSRM' });
    await p.expect('SSID');
    p.send(ssid({ code: THERE, password: 'SERVERPW', bufferSize: 99_999, credit: 999 }));
    await p.expect('SFID');
    p.send({ cmd: 'SFPA', restart: 0 });
    p.socket.pause();
    expect(failure(await running)).toMatchObject({ ok: false, code: 'timeout' });
    // The credit would allow 99 MB. What the operating system buffers is far less.
    expect(read).toBeLessThan(20_000_000);
  });

  it('too many sessions are told to come back later', async () => {
    const pair = await startPair({ listener: { limits: { maxSessions: 1 } } });
    const p = await loggedIn(pair);
    expect(failure(await pair.run())).toMatchObject({ code: 'peer-ended', reason: 8 });
    expect(failure(pair.ended[0]!)).toMatchObject({ code: 'busy', reason: 8 });
    p.send({ cmd: 'CD' });
    await p.expect('ESID');
    await until(() => pair.listener.sessionCount === 0);
    expect(await pair.run()).toMatchObject({ ok: true });
  });

  it('closes connections beyond the hard limit', async () => {
    const pair = await startPair({ listener: { limits: { maxSessions: 1, maxConnections: 2 } } });
    await loggedIn(pair);
    await RawPeer.connect(pair.port);
    const third = connect(pair.port, '127.0.0.1');
    await new Promise((resolve) => third.once('close', resolve).on('error', () => {}));
    expect(pair.serverTrace.some((e) => e.code === 'too-many-connections')).toBe(true);
  });

  it('20 sessions at the same time', async () => {
    const pair = await startPair({ listener: { limits: { maxSessionsPerAddress: 50 } } });
    const files = Array.from({ length: 20 }, (_, i) => pattern(50_000 + i, i + 1));
    for (const c of files) pair.client.sendFile('server', fileInfo(c), c);
    const results = await Promise.all(files.map(() => pair.run()));
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.reduce((n, r) => n + r.filesSent, 0)).toBe(20);
    await until(() => pair.server.received.length === 20);
    expect(new Set(pair.server.received.map((r) => r.content.length)).size).toBe(20);
  });

  it('shutdown: the file in progress is finished, an idle session gets ESID 05', async () => {
    const pair = await startPair();
    const idle = await loggedIn(pair);
    const c = pattern(3_000_000);
    pair.client.sendFile('server', fileInfo(c), c);
    const running = pair.run();
    await until(() => pair.serverTrace.some((e) => e.command === 'SFPA'));
    const closing = pair.listener.close({ graceMs: 1500 });
    expect(await running).toMatchObject({ ok: true, filesSent: 1 });
    expect(await idle.expect('ESID')).toMatchObject({ reason: 5 });
    await closing;
    expect(pair.listener.sessionCount).toBe(0);
    expect(failure(await pair.run())).toMatchObject({ code: 'tcp-refused', step: 'tcp' });
    // It can be started again.
    await pair.listener.listen();
    await pair.listener.close();
  });

  it('shutdown: files that have not started stay in the queue', async () => {
    const pair = await startPair({ listener: { onTrace: (e) => void (e.command === 'SFPA' && closing.push(pair.listener.close({ graceMs: 3000 }))) } });
    const closing: Promise<void>[] = [];
    const c = pattern(500_000);
    for (let i = 0; i < 3; i++) pair.server.sendFile('client', fileInfo(c, { reverse: true }), c);
    expect(await pair.run()).toMatchObject({ ok: true, filesReceived: 1 });
    expect(closing).toHaveLength(1);
    await closing[0];
    expect(pair.server.waiting.filter((i) => i.type === 'file')).toHaveLength(2);
  });

  it('the operator stops a running session', async () => {
    const pair = await startPair();
    const c = pattern(20_000_000);
    pair.client.sendFile('server', fileInfo(c), c);
    const stop = new AbortController();
    const running = pair.run({ signal: stop.signal });
    await until(() => pair.clientTrace.some((e) => e.command === 'SFPA'));
    stop.abort();
    expect(failure(await running)).toMatchObject({ code: 'cancelled', reason: 99 });
    expect(pair.client.results[0]!.result.status).toBe('interrupted');
    const before = new AbortController();
    before.abort();
    expect(failure(await pair.run({ signal: before.signal }))).toMatchObject({ code: 'cancelled', reason: null });
  });
});

describe('connection', () => {
  const run = async (more: object) => {
    const pair = await startPair();
    return failure(await pair.run({ partner: serverPartner(), ...more }));
  };
  it('explains a name that does not exist', async () => {
    expect(await run({ host: 'no-such-host.invalid', timers: { ...TIMERS, connectMs: 8000 } })).toMatchObject({ code: 'dns-failed', step: 'dns', origin: 'network' });
  });
  it('explains a closed port', async () => {
    expect(await run({ port: 1 })).toMatchObject({ code: 'tcp-refused', step: 'tcp' });
  });
  it('explains own parameters that do not fit', async () => {
    expect(await run({ partner: serverPartner({ localPassword: 'far too long' }) })).toMatchObject({ code: 'config-invalid', step: 'config', reason: 99 });
  });
});

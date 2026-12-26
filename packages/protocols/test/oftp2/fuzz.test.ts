/** Random and damaged input for the listener and the client: no crash, no hang, always a clean end. Bounded in time. */
import { connect } from 'node:net';
import { afterAll, describe, expect, it } from 'vitest';
import { decodeCommand, encodeCommand, OftpCodecError, type OftpCommand } from '../../src/oftp2/codec.ts';
import { decodeData } from '../../src/oftp2/data.ts';
import { frame } from '../../src/oftp2/framing.ts';
import { pattern } from './helpers.ts';
import { fileInfo, HERE, RawPeer, ssid, startPair, THERE, TIMERS, until } from './net-helpers.ts';

/** Printed when a run fails, so that it can be repeated. */
const SEED = Number(process.env['OFTP_FUZZ_SEED'] ?? Date.now() % 1_000_000);
let state = SEED || 1;
const random = (below: number): number => {
  state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0;
  return state % below;
};
const pick = <T>(list: readonly T[]): T => list[random(list.length)]!;
const bytes = (n: number): Buffer => Buffer.from(Array.from({ length: n }, () => random(256)));

const stray: unknown[] = [];
const note = (e: unknown): void => void stray.push(e);
process.on('unhandledRejection', note);
process.on('uncaughtExceptionMonitor', note);
afterAll(() => {
  process.off('unhandledRejection', note);
  process.off('uncaughtExceptionMonitor', note);
});

const sample = (): OftpCommand[] => {
  const { ...file } = fileInfo(pattern(1), { format: pick(['U', 'T', 'F', 'V']), recordLength: 1 + random(200) });
  const party = { name: 'X', date: '20260131', time: '1015300001', destination: HERE, originator: THERE, hash: bytes(random(30)), signature: bytes(random(200)) };
  return [
    ssid(), ssid({ level: 4 }), ssid({ authentication: true }), { cmd: 'SSRM' }, { cmd: 'SECD' }, { cmd: 'AUCH', challenge: bytes(random(300)) },
    { cmd: 'AURP', response: bytes(20) }, { cmd: 'SFID', ...file, restart: random(3) }, { cmd: 'SFPA', restart: random(3) },
    { cmd: 'SFNA', reason: random(100), retry: random(2) === 1, text: 'x' }, { cmd: 'DATA', payload: bytes(1 + random(100)) },
    { cmd: 'DATA', payload: Uint8Array.from([0x81, random(256)]) }, { cmd: 'CDT' }, { cmd: 'EFID', records: random(3), bytes: random(3) },
    { cmd: 'EFPA', changeDirection: random(2) === 1 }, { cmd: 'EFNA', reason: random(100), text: '' }, { cmd: 'CD' }, { cmd: 'RTR' },
    { cmd: 'EERP', ...party, user: '' }, { cmd: 'NERP', ...party, creator: THERE, reason: random(100), text: 'y' }, { cmd: 'ESID', reason: random(100), text: '' },
  ];
};

/** A speaker that knows the protocol: files with right totals, receipts, change of direction. */
function plausible(): OftpCommand[] {
  if (random(4) === 0) return [pick(sample().filter((c) => ['EERP', 'NERP', 'CD'].includes(c.cmd)))];
  const records = random(4);
  const content = Array.from({ length: records }, () => [0x82, random(256), random(256)]);
  const format = pick(['U', 'F', 'V'] as const);
  return [
    { cmd: 'SFID', ...fileInfo(pattern(1), { format, recordLength: 2 }), restart: 0 },
    ...content.map((r): OftpCommand => ({ cmd: 'DATA', payload: Uint8Array.from(r) })), { cmd: 'EFID', records: format === 'U' ? 0 : records, bytes: 2 * records },
  ];
}

/** Mostly sensible commands with something wild or damaged in between. */
function hostile(length: number): Buffer {
  const parts: Buffer[] = [];
  const commands: OftpCommand[] = [];
  while (commands.length < length) commands.push(...(random(4) === 0 ? [pick(sample())] : plausible()));
  for (const command of commands) {
    let wire: Buffer = Buffer.from(frame(encodeCommand(command, 5)));
    const damage = random(40);
    if (damage === 0) wire[random(wire.length)] = random(256);
    else if (damage === 1) wire = wire.subarray(0, 1 + random(wire.length));
    else if (damage === 2) wire = Buffer.concat([wire, bytes(random(20))]);
    else if (damage === 3) wire = bytes(random(400));
    parts.push(wire);
  }
  return Buffer.concat(parts);
}

const LIMIT = 5000;
/** Every connection occupies a local port for minutes, and Windows has only 16384 of them. */
const MAX_SESSIONS = 800;

describe(`fuzzing with OFTP_FUZZ_SEED=${SEED}`, () => {
  it('decoders either return a value or throw their own error', () => {
    const end = Date.now() + 1500;
    let n = 0;
    while (Date.now() < end) {
      for (let i = 0; i < 200; i++, n++) {
        const wire = encodeCommand(pick(sample()), 5);
        const kind = random(3);
        const input = kind === 0 ? bytes(random(300)) : kind === 1 ? wire.subarray(0, random(wire.length + 1)) : Buffer.from(wire);
        if (kind === 2) input[random(input.length)] = random(256);
        for (const level of [4, 5]) {
          try {
            const c = decodeCommand(input, level);
            if (c.cmd === 'DATA') decodeData(c.payload);
            // What was accepted can be written again.
            else if (c.cmd !== 'SSID' && c.cmd !== 'SSRM') encodeCommand(c, level);
          } catch (e) {
            if (!(e instanceof OftpCodecError)) throw e;
          }
        }
      }
    }
    expect(n).toBeGreaterThan(1000);
  });

  it('the listener survives hostile peers', async () => {
    const pair = await startPair({ listener: { timers: { ...TIMERS, inactivityMs: 150, closeMs: 100 }, limits: { maxSessions: 500, maxSessionsPerAddress: 500 } } });
    const end = Date.now() + LIMIT;
    let sessions = 0;
    const attack = async (): Promise<void> => {
      while (Date.now() < end && sessions < MAX_SESSIONS) {
        sessions++;
        const socket = connect(pair.port, '127.0.0.1');
        const closed = new Promise<void>((resolve) => socket.once('close', () => resolve()));
        socket.on('error', () => {});
        socket.resume();
        const login = random(3) > 0 ? frame(encodeCommand(ssid({ bufferSize: 128 + random(5000), credit: 1 + random(9) }), 5)) : Buffer.alloc(0);
        const all = Buffer.concat([login, hostile(1 + random(12))]);
        // In pieces of any size, some with a pause.
        for (let at = 0; at < all.length;) {
          const n = 1 + random(random(4) === 0 ? 5 : 2000);
          socket.write(all.subarray(at, at + n));
          at += n;
          if (random(20) === 0) await new Promise((resolve) => setTimeout(resolve, 1));
        }
        const goodbye = random(3);
        if (goodbye === 0) socket.end();
        else if (goodbye === 1) socket.destroy();
        const slow = setTimeout(() => stray.push(new Error('A session did not end in time')), 4000);
        await closed;
        clearTimeout(slow);
      }
    };
    await Promise.all(Array.from({ length: 12 }, attack));
    await until(() => pair.listener.sessionCount === 0);
    expect(stray).toEqual([]);
    expect(sessions).toBeGreaterThan(50);
    // The attacks reach deep into the protocol, not only its first step.
    expect(pair.server.received.length).toBeGreaterThan(10);
    expect(new Set(pair.ended.map((r) => r.code)).size).toBeGreaterThan(5);
    // Nothing ended because of an error in our own code.
    expect(pair.ended.filter((r) => r.code === 'internal' || r.code === 'storage-failed')).toEqual([]);
    // A good peer is still welcome.
    const c = pattern(1000);
    pair.client.sendFile('server', fileInfo(c), c);
    let result = await pair.run();
    for (let i = 0; i < 20 && result.detail.includes('EADDRINUSE'); i++) result = await pair.run();
    expect(result).toMatchObject({ ok: true, filesSent: 1 });
  });

  it('the client survives hostile servers', async () => {
    const pair = await startPair();
    const end = Date.now() + LIMIT / 2;
    let sessions = 0;
    while (Date.now() < end) {
      sessions++;
      const c = pattern(500);
      pair.client.sendFile('server', fileInfo(c), c);
      const { port, peer } = await RawPeer.listen();
      void peer.then((p) => {
        p.send({ cmd: 'SSRM' });
        if (random(4) > 0) p.send(ssid({ code: THERE, password: 'SERVERPW' }));
        if (random(3) > 0) p.send({ cmd: 'SFPA', restart: 0 });
        p.sendRaw(hostile(1 + random(8)));
        if (random(2)) p.socket.end();
      });
      const result = await pair.run({ port, timers: { ...TIMERS, inactivityMs: 100, closeMs: 50 } });
      expect(result.code).not.toBe('internal');
      expect(result.code).not.toBe('storage-failed');
    }
    expect(sessions).toBeGreaterThan(10);
    expect(stray).toEqual([]);
  });
});

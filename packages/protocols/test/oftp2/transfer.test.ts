import { describe, expect, it } from 'vitest';
import { createReceipt, type FileFormat, type OutgoingResult, type SessionParameters } from '../../src/oftp2/index.ts';
import { pattern, vRecords } from './helpers.ts';
import { fileInfo, startPair } from './net-helpers.ts';

/** Sends one file and checks that it arrives byte for byte, and that its EERP comes back. */
async function roundTrip(content: Buffer, format: FileFormat, recordLength: number, both: SessionParameters = {}): Promise<void> {
  const pair = await startPair({ both });
  const file = fileInfo(content, { format, recordLength });
  const id = pair.client.sendFile('server', file, content);
  const result = await pair.run();
  expect(result).toMatchObject({ ok: true, code: 'normal', filesSent: 1, receiptsReceived: 1 });
  expect(pair.ended[0]).toMatchObject({ ok: true, filesReceived: 1, receiptsSent: 1 });
  expect(pair.client.results).toEqual([{ id, result: { status: 'sent' } }]);
  expect(pair.server.received).toHaveLength(1);
  expect(pair.server.received[0]!.file).toEqual(file);
  expect(Buffer.compare(pair.server.received[0]!.content, content)).toBe(0);
  expect(pair.client.receipts[0]!.receipt).toMatchObject({ kind: 'EERP', file: { name: file.name, date: file.date, time: file.time } });
}

describe('file transfer over a socket', () => {
  // One buffer of 128 octets carries 127 octets of subrecords: 63 + 1, 61 + 1 and the command octet.
  it.each([0, 1, 62, 63, 64, 123, 124, 125, 126, 127, 128, 129, 1023, 1024, 1025, 100_000])('unstructured, %i octets', async (size) => {
    await roundTrip(pattern(size), 'U', 0, { bufferSize: 128 });
  });

  it.each([
    ['T', 0, pattern(5000)],
    ['F', 80, pattern(80 * 100)],
    ['F', 1, pattern(300)],
    ['F', 5000, pattern(5000 * 3)],
    ['F', 80, pattern(0)],
    ['V', 200, vRecords([0, 1, 63, 64, 126, 127, 200, 0, 0])],
    ['V', 65535, vRecords([65535, 0, 40_000])],
    ['V', 10, vRecords([])],
  ] as [FileFormat, number, Buffer][])('format %s with record length %i', async (format, recordLength, content) => {
    await roundTrip(content, format, recordLength);
    await roundTrip(content, format, recordLength, { bufferSize: 128, credit: 1, compression: true });
  });

  it.each([
    { bufferSize: 128, credit: 1 }, { bufferSize: 128, credit: 99 }, { bufferSize: 99_999, credit: 1 }, { bufferSize: 99_999, credit: 99 },
    { bufferSize: 2048, credit: 7, compression: true }, { bufferSize: 99_999, credit: 999, compression: true },
  ])('300 KB with %o', async (both) => {
    await roundTrip(pattern(300_000), 'U', 0, both);
  });

  it('5 MB', async () => {
    await roundTrip(pattern(5 * 1024 * 1024), 'U', 0);
    await roundTrip(pattern(5 * 1024 * 1024), 'U', 0, { bufferSize: 99_999, compression: true });
  });

  it('a size exactly at the credit border needs the last CDT before EFID', async () => {
    // 4 buffers of 128 octets with credit 2: 124 octets of content per buffer.
    for (const size of [124 * 2, 124 * 4, 124 * 4 + 1]) await roundTrip(pattern(size), 'U', 0, { bufferSize: 128, credit: 2 });
  });

  it('takes the smaller buffer and credit, and compression only if both want it', async () => {
    const pair = await startPair({
      clientSession: { bufferSize: 8192, credit: 5, compression: true, restart: true }, serverSession: { bufferSize: 1024, credit: 20, restart: false },
    });
    const result = await pair.run();
    const agreed = { level: 5, bufferSize: 1024, credit: 5, compression: false, restart: false, authentication: false, sendFiles: true, receiveFiles: true };
    expect(result.agreed).toEqual(agreed);
    expect(pair.ended[0]!.agreed).toEqual(agreed);
  });

  it('sends files and receipts in both directions in one session and ends without a loop', async () => {
    const pair = await startPair();
    const up = [pattern(3000, 5), pattern(10, 6), pattern(70_000, 7)];
    const down = [pattern(2000, 8), pattern(0), pattern(90_000, 9)];
    for (const c of up) pair.client.sendFile('server', fileInfo(c), c);
    for (const c of down) pair.server.sendFile('client', fileInfo(c, { reverse: true }), c);
    const result = await pair.run();
    expect(result).toMatchObject({ ok: true, filesSent: 3, filesReceived: 3, receiptsSent: 3, receiptsReceived: 3 });
    expect(pair.server.received.map((r) => Buffer.from(r.content))).toEqual(up);
    expect(pair.client.received.map((r) => Buffer.from(r.content))).toEqual(down);
    expect(pair.client.waiting).toEqual([]);
    expect(pair.server.waiting).toEqual([]);
  });

  it('an empty session is one change of direction and one end', async () => {
    const pair = await startPair();
    expect(await pair.run()).toMatchObject({ ok: true, filesSent: 0 });
    const commands = pair.clientTrace.filter((e) => e.code === 'command').map((e) => `${e.direction} ${e.command}`);
    expect(commands).toEqual(['in SSRM', 'out SSID', 'in SSID', 'out CD', 'in ESID']);
  });

  it('works at level 4 when one side only speaks OFTP 1.4', async () => {
    const pair = await startPair({ serverSession: { level: 4 } });
    const content = pattern(4000);
    pair.client.sendFile('server', fileInfo(content, { description: 'gets lost at level 4' }), content);
    expect(await pair.run()).toMatchObject({ ok: true, filesSent: 1, receiptsReceived: 1, agreed: { level: 4 } });
    expect(Buffer.from(pair.server.received[0]!.content)).toEqual(content);
    expect(pair.server.received[0]!.file.description).toBe('');
    expect(pair.clientTrace.some((e) => e.code === 'description-dropped')).toBe(true);
  });

  it('does not send a file that needs OFTP 2.0 to a level 4 peer', async () => {
    const pair = await startPair({ serverSession: { level: 4 } });
    const content = pattern(100);
    pair.client.sendFile('server', { ...fileInfo(content), security: 2, cipherSuite: 4, enveloped: true }, content);
    expect(await pair.run()).toMatchObject({ ok: true, filesSent: 0, filesRejected: 1 });
    expect(pair.client.results[0]!.result).toMatchObject({ status: 'rejected', phase: 'local', reason: 15 });
    expect(pair.server.received).toHaveLength(0);
  });

  it('does not ask for a signed receipt without a cipher suite', async () => {
    const pair = await startPair();
    const c = pattern(10);
    pair.client.sendFile('server', fileInfo(c, { signedReceipt: true }), c);
    pair.client.sendFile('server', fileInfo(c, { signedReceipt: true, cipherSuite: 4 }), c);
    expect(await pair.run()).toMatchObject({ ok: true, filesSent: 1, filesRejected: 1 });
    expect(pair.client.results[0]!.result).toMatchObject({ phase: 'local', reason: 15 });
  });

  it('respects a side that only sends or only receives', async () => {
    const pair = await startPair({ clientSession: { capability: 'S' } });
    const c = pattern(100);
    pair.client.sendFile('server', fileInfo(c), c);
    pair.server.sendFile('client', fileInfo(c, { reverse: true }), c);
    const result = await pair.run();
    // The EERP comes back all the same.
    expect(result).toMatchObject({ ok: true, filesSent: 1, filesReceived: 0, receiptsReceived: 1, agreed: { sendFiles: true, receiveFiles: false } });
    expect(pair.server.waiting).toHaveLength(1);
  });

  it('keeps a description in UTF-8 and the user data', async () => {
    const pair = await startPair();
    const c = pattern(10);
    const file = fileInfo(c, { description: 'Lieferabruf Größe 部品.edi', user: 'ABC' });
    pair.client.sendFile('server', file, c);
    await pair.run();
    expect(pair.server.received[0]!.file).toEqual(file);
    expect(pair.client.receipts[0]!.receipt.file.user).toBe('ABC');
  });
});

describe('receipts', () => {
  it('EERP in a later session', async () => {
    const pair = await startPair({ serverStore: { receiptFor: () => null } });
    const c = pattern(500);
    const file = fileInfo(c);
    pair.client.sendFile('server', file, c);
    expect(await pair.run()).toMatchObject({ ok: true, filesSent: 1, receiptsReceived: 0 });
    pair.server.sendReceipt('client', createReceipt({ file: pair.server.received[0]!.file }));
    expect(await pair.run()).toMatchObject({ ok: true, receiptsReceived: 1 });
    expect(pair.client.receipts[0]!.receipt).toEqual(createReceipt({ file }));
  });

  it('NERP with reason, text and creator', async () => {
    const pair = await startPair({
      serverStore: { receiptFor: ({ file }) => createReceipt({ file, failure: { reason: 34, text: 'Größe unbekannt', creator: 'O0177CLEARING' } }) },
    });
    const c = pattern(500);
    const file = fileInfo(c);
    pair.client.sendFile('server', file, c);
    expect(await pair.run()).toMatchObject({ ok: true, receiptsReceived: 1 });
    expect(pair.client.receipts[0]!.receipt).toMatchObject({
      kind: 'NERP', reason: 34, reasonText: 'Größe unbekannt', creator: 'O0177CLEARING',
      file: { name: file.name, date: file.date, time: file.time, originator: file.originator, destination: file.destination },
    });
  });

  it('a receipt that cannot be stored is not confirmed and comes again', async () => {
    const pair = await startPair();
    const c = pattern(500);
    pair.client.sendFile('server', fileInfo(c), c);
    const receipt = pair.client.receipt.bind(pair.client);
    pair.client.receipt = () => {
      throw new Error('disk full');
    };
    expect(await pair.run()).toMatchObject({ ok: false, code: 'storage-failed', reason: 99, filesSent: 1, receiptsReceived: 0 });
    expect(pair.ended[0]).toMatchObject({ ok: false, code: 'peer-ended', reason: 99 });
    expect(JSON.stringify(pair.serverTrace)).not.toContain('disk full');
    pair.client.receipt = receipt;
    expect(await pair.run()).toMatchObject({ ok: true, receiptsReceived: 1 });
  });
});

describe('refused files', () => {
  it('a reason that OFTP 1.4 does not know becomes 99 there', async () => {
    const pair = await startPair({ both: { level: 4 }, serverPartner: { policy: { encryption: 'require' } } });
    const c = pattern(10);
    pair.client.sendFile('server', fileInfo(c), c);
    expect(await pair.run()).toMatchObject({ ok: true, filesRejected: 1 });
    expect(pair.client.results[0]!.result).toMatchObject({ phase: 'start', reason: 99 });
  });

  it('a duplicate is refused and does not end the session', async () => {
    const pair = await startPair();
    const c = pattern(500);
    const file = fileInfo(c);
    pair.client.sendFile('server', file, c);
    pair.client.sendFile('server', file, c);
    const other = pattern(20, 9);
    pair.client.sendFile('server', fileInfo(other), other);
    // The receiver asks for the turn after the first file, the rest follows with the next turn.
    expect(await pair.run()).toMatchObject({ ok: true, filesSent: 2, filesRejected: 1 });
    expect(pair.client.results.map((r) => r.result)).toContainEqual({ status: 'rejected', phase: 'start', reason: 13, text: 'Duplicate file', retry: false } satisfies OutgoingResult);
    expect(pair.server.received).toHaveLength(2);
  });

  it('a file refused with "try again" waits for the next session', async () => {
    const pair = await startPair();
    const c = pattern(500);
    pair.client.sendFile('server', fileInfo(c), c);
    const open = pair.server.openIncoming.bind(pair.server);
    pair.server.openIncoming = () => ({ accept: false, reason: 6, text: 'Later', retry: true });
    expect(await pair.run()).toMatchObject({ ok: true, filesSent: 0, filesRejected: 1 });
    expect(pair.client.waiting).toHaveLength(1);
    pair.server.openIncoming = open;
    expect(await pair.run()).toMatchObject({ ok: true, filesSent: 1 });
  });

  it('a store that fails while writing leads to EFNA, the session goes on', async () => {
    const pair = await startPair({ both: { bufferSize: 128, credit: 3 } });
    const c = pattern(5000);
    const file = fileInfo(c);
    pair.client.sendFile('server', file, c);
    const open = pair.server.openIncoming.bind(pair.server);
    pair.server.openIncoming = (...args) => {
      const r = open(...args);
      if (r.accept) {
        let n = 0;
        r.sink.write = () => {
          if (++n === 4) throw new Error('No space left on C:\\secret');
        };
      }
      return r;
    };
    expect(await pair.run()).toMatchObject({ ok: true, filesSent: 0, filesRejected: 1 });
    expect(pair.client.results[0]!.result).toEqual({ status: 'rejected', phase: 'end', reason: 12, text: 'The file cannot be stored' });
    expect(pair.server.partial.size).toBe(0);
    // The failed attempt is cleaned up, the same file can come again.
    pair.server.openIncoming = open;
    pair.client.sendFile('server', file, c);
    expect(await pair.run()).toMatchObject({ ok: true, filesSent: 1 });
  });

  it('EFPA is only sent when the commit is done', async () => {
    const pair = await startPair();
    const c = pattern(500);
    pair.client.sendFile('server', fileInfo(c), c);
    const open = pair.server.openIncoming.bind(pair.server);
    let durable = false;
    pair.server.openIncoming = (...args) => {
      const r = open(...args);
      if (r.accept) {
        const commit = r.sink.commit.bind(r.sink);
        r.sink.commit = async () => {
          await new Promise((resolve) => setTimeout(resolve, 100));
          expect(pair.client.results).toHaveLength(0);
          durable = true;
          return commit();
        };
      }
      return r;
    };
    expect(await pair.run()).toMatchObject({ ok: true, filesSent: 1 });
    expect(durable).toBe(true);
  });

  it('content that does not fit its description ends the session before EFID', async () => {
    const pair = await startPair();
    const c = pattern(85);
    pair.client.sendFile('server', fileInfo(c, { format: 'F', recordLength: 10 }), c);
    expect(await pair.run()).toMatchObject({ ok: false, code: 'storage-failed', step: 'file' });
    expect(pair.client.results[0]!.result).toMatchObject({ status: 'rejected', phase: 'local' });
    expect(pair.server.received).toHaveLength(0);
  });

  it.each([
    [{ encryption: 'require' }, 17], [{ signature: 'require' }, 20],
  ] as const)('policy %o refuses a plain file with %i', async (policy, reason) => {
    const pair = await startPair({ serverPartner: { policy } });
    const c = pattern(100);
    pair.client.sendFile('server', fileInfo(c), c);
    expect(await pair.run()).toMatchObject({ ok: true, filesRejected: 1 });
    expect(pair.client.results[0]!.result).toMatchObject({ status: 'rejected', phase: 'start', reason });
  });
});

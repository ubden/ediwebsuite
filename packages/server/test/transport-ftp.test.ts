/** FTP and FTPS: ftp-srv with a folder on disk, and a small server for what ftp-srv cannot do. */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo, Server } from 'node:net';
import { join } from 'node:path';
import type { PeerCertificate } from 'node:tls';
import { FtpSrv } from 'ftp-srv';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { rowOf } from '../src/master.ts';
import { asTransportError, openConnection } from '../src/transport/driver.ts';
import { tlsOptions, withoutSecrets, within } from '../src/transport/remote.ts';
import { collected, temporary, world } from './helpers.ts';
import type { World } from './helpers.ts';
import { ftpServer, hands, identity, listen, sample } from './transport-servers.ts';
import type { FtpTest, Tls } from './transport-servers.ts';

let w: World; let h: ReturnType<typeof hands>; let good: Tls; let wrong: Tls; const stops: (() => unknown)[] = [];
const secret = 'Pa$$w0rd-geheim'; const vda = sample('vda/4905-call-off.vda'); const delfor = sample('edifact/delfor-d04a.edi');
let n = 0; const fresh = (): Buffer => Buffer.concat([delfor, Buffer.from(`\r\n${' '.repeat(++n)}`)]);

interface Disk { port: number; dir: string; tries: string[]; files(sub: string): string[] }
async function disk(tls?: Tls, implicit = false): Promise<Disk> {
  const dir = temporary(); for (const d of ['in', 'out']) mkdirSync(join(dir, d));
  const silent: Record<string, unknown> = Object.fromEntries(['trace', 'debug', 'info', 'warn', 'error'].map((k) => [k, () => undefined])); silent.child = () => silent;
  const server = new FtpSrv({ url: `${implicit ? 'ftps' : 'ftp'}://127.0.0.1:0`, pasv_url: '127.0.0.1', pasv_min: 20_000 + Math.floor(Math.random() * 20_000), log: silent, ...(tls ? { tls: { cert: tls.cert, key: tls.key } } : {}) });
  const d: Disk = { port: 0, dir, tries: [], files: (sub) => readdirSync(join(dir, sub)).sort() };
  server.on('login', ({ password }, resolve, reject) => { d.tries.push(password); if (password === secret) resolve({ root: dir }); else reject(new Error(`Login incorrect for ${password}`)); }).on('client-error', () => undefined);
  await server.listen(); d.port = ((server as unknown as { server: Server }).server.address() as AddressInfo).port;
  stops.push(async () => { await server.close(); rmSync(dir, { recursive: true, force: true }); });
  return d;
}
const settings = (port: number, more: Record<string, unknown> = {}): Record<string, unknown> => ({ name: `FTP ${Math.random()}`, kind: 'ftp', host: '127.0.0.1', port, security: 'explicit', user: 'edi', password: secret, outDir: 'in', inDir: '/out', afterRead: 'delete', ...more });

beforeAll(async () => { w = await world(); h = hands(w); [good, wrong] = await Promise.all([identity(), identity()]); }, 60_000);
afterAll(async () => { await w.stop(); for (const s of stops) await s(); });
afterEach(() => { expect(h.leaks([secret, 'other-secret-1'])).toEqual([]); expect(collected).toEqual([]); });

describe.each([['explicit'], ['implicit']])('FTPS, %s', (security) => {
  let d: Disk;
  beforeAll(async () => { d = await disk(good, security === 'implicit'); });
  it('sends and receives with a self-signed certificate that was chosen', async () => {
    // The certificate was issued for another name, but it is the very one that the user has chosen.
    const id = await h.connection(settings(d.port, { security, serverCertificateId: await h.certificate(good.der) })); writeFileSync(join(d.dir, 'in', 'a.edi'), 'there already');
    expect((await h.test(id)).map((x) => [x.step, x.state, x.code])).toEqual([['tcp', 'ok', 'reachable'], ['tls', 'ok', 'tls-ok'], ['sign-in', 'ok', 'signed-in'], ['receive', 'ok', 'folder-ok'], ['send', 'ok', 'folder-ok']]);
    const jobs = [h.queue(id, vda, 'a.edi'), h.queue(id, delfor, 'b.edi')]; await w.app.idle();
    expect(jobs.map((m) => [h.job(m.id).error, h.status(m.id)])).toEqual([[undefined, 'sent'], [undefined, 'sent']]);
    expect(d.files('in')).toEqual(['a.edi', 'a_1.edi', 'b.edi']); expect(readFileSync(join(d.dir, 'in', 'a_1.edi')).equals(vda)).toBe(true); expect(readFileSync(join(d.dir, 'in', 'a.edi'), 'utf8')).toBe('there already');
    const got = fresh(); writeFileSync(join(d.dir, 'out', 'c d.edi'), got); writeFileSync(join(d.dir, 'out', 'x.edi.tmp'), 'UNB'); mkdirSync(join(d.dir, 'out', 'sub.edi'), { recursive: true }); await h.poll(id);
    expect(h.inbox(id).map((m) => [m.file_name, m.types, m.size, m.source])).toEqual([['c d.edi', 'DELFOR', got.length, 'ftp']]); expect(d.files('out')).toEqual(['sub.edi', 'x.edi.tmp']);
  });
  it('does not trust another certificate and sends no password', async () => {
    d.tries.length = 0;
    for (const more of [{}, { serverCertificateId: await h.certificate(wrong.der) }]) {
      const id = await h.connection(settings(d.port, { security, ...more })); const m = await h.send(id, vda, 'x.edi');
      expect([h.job(m.id).error!.code, h.job(m.id).status]).toEqual(['net.certificate', 'failed']);
      expect((await h.test(id)).map((x) => [x.step, x.code])).toEqual([['tcp', 'reachable'], ['tls', 'net.certificate']]);
    }
    expect(d.tries).toEqual([]);
  });
});

describe('certificates', () => {
  it('that have expired are named as such, also when they were chosen', async () => {
    const old = await identity({ validFrom: new Date(Date.now() - 20 * 86_400_000), validTo: new Date(Date.now() - 86_400_000) }); const d = await disk(old);
    const id = await h.connection(settings(d.port, { serverCertificateId: await h.certificate(old.der) })); const m = await h.send(id, vda, 'x.edi'); expect([h.job(m.id).error!.code, d.tries]).toEqual(['net.certificate-expired', []]);
  });
  it('of an authority of the partner must fit the name, the chosen certificate itself need not', async () => {
    const id = await h.connection(settings(1, { host: 'ftp.customer.example', active: false, serverCertificateId: await h.certificate(good.der) })); const check = tlsOptions(w.app.ctx, openConnection(w.app.ctx, rowOf(w.app.ctx, 'connections', id)!), 'ftp.customer.example').checkServerIdentity!;
    const cert = (raw: Uint8Array, name: string): PeerCertificate => ({ raw: Buffer.from(raw), subject: { CN: name }, subjectaltname: `DNS:${name}` }) as unknown as PeerCertificate;
    expect(check('ftp.customer.example', cert(good.der, 'other.example'))).toBeUndefined(); expect(check('ftp.customer.example', cert(wrong.der, 'ftp.customer.example'))).toBeUndefined(); expect(asTransportError(check('ftp.customer.example', cert(wrong.der, 'other.example')))).toMatchObject({ code: 'net.certificate-host', retry: false });
  });
});

describe('FTP', () => {
  let d: Disk;
  beforeAll(async () => { d = await disk(); });
  it('sends no password when the server has no encryption but should', async () => {
    const id = await h.connection(settings(d.port)); const m = await h.send(id, vda, 'x.edi');
    expect([h.job(m.id).error!.code, h.job(m.id).status, d.tries]).toEqual(['net.tls-missing', 'failed', []]);
  });
  it('tries a wrong password only once', async () => {
    const { inDir: _, ...only } = settings(d.port, { security: 'none', password: 'other-secret-1' }); const id = await h.connection(only); const jobs = [h.queue(id, vda, 'x.edi'), h.queue(id, delfor, 'y.edi')]; await w.app.idle();
    expect(jobs.map((m) => [h.job(m.id).error!.code, h.job(m.id).status])).toEqual([['net.sign-in', 'failed'], ['net.sign-in', 'failed']]); expect(d.tries).toEqual(['other-secret-1']);
    expect((await h.test(id)).map((x) => [x.step, x.state, x.code])).toEqual([['tcp', 'ok', 'reachable'], ['tls', 'warning', 'net.not-encrypted'], ['sign-in', 'error', 'net.sign-in']]);
  });
  it('reports missing folders', async () => {
    const id = await h.connection(settings(d.port, { security: 'none', inDir: '/nowhere', outDir: '/nowhere' })); await h.poll(id);
    expect(h.codes(id).at(-1)).toBe('net.no-folder');
    expect((await h.test(id)).filter((x) => x.state === 'error').map((x) => [x.step, x.code])).toEqual([['receive', 'net.no-folder'], ['send', 'net.no-folder']]);
  });
  it('moves into the archive', async () => {
    const id = await h.connection(settings(d.port, { security: 'none', afterRead: 'move', archiveDir: '/out/done' }));
    for (const x of [fresh(), fresh()]) { writeFileSync(join(d.dir, 'out', 'a.edi'), x); await h.poll(id); }
    expect(h.inbox(id)).toHaveLength(2); expect(d.files('out/done')).toEqual(['a.edi', 'a_1.edi']); expect(existsSync(join(d.dir, 'out', 'a.edi'))).toBe(false);
  });
  it('without exact dates in the listing still notices a new file of the same size, and forgets nothing', async () => {
    const id = await h.connection(settings(d.port, { security: 'none', afterRead: 'keep' })); const [a, b] = [Buffer.from(vda), Buffer.from(vda)]; b[b.length - 5] = 0x39; a[a.length - 5] = 0x38; const path = join(d.dir, 'out', 'same.vda');
    const at = Math.floor(Date.now() / 60_000) * 60; // Both in the same minute: the listing looks the same.
    writeFileSync(path, a); utimesSync(path, at, at + 1); await h.poll(id); await h.poll(id); expect(h.codes(id)).toEqual(['received']);
    writeFileSync(path, b); utimesSync(path, at, at + 2); await h.poll(id); await h.poll(id); expect(h.codes(id)).toEqual(['received', 'received']);
    // An old date needs no second question.
    const keys = (): string[] => w.app.ctx.db.all<{ key: string }>('SELECT key FROM seen WHERE connection_id = ? ORDER BY key', id).map((x) => x.key.split(':')[0]!); expect(keys()).toEqual(['exact', 'exact']);
    utimesSync(path, at - 3600, at - 3600); await h.poll(id); expect(keys()).toEqual(['exact', 'exact', 'file']); expect(h.codes(id).at(-1)).toBe('duplicate');
  });
});

describe('a server with exact dates', () => {
  let t: FtpTest; const plain = (more: Record<string, unknown> = {}): Record<string, unknown> => settings(t.port, { security: 'none', outDir: '/in', ...more });
  beforeAll(async () => { t = await ftpServer(); stops.push(() => t.close()); });
  afterEach(() => { t.files.clear(); t.rules = {}; t.reads.length = 0; });
  const names = (): string[] => [...t.files.keys()].sort();
  it('gives every file once', async () => {
    const id = await h.connection(plain({ afterRead: 'keep' })); t.put('/out/a.edi', fresh()); await h.poll(id); await h.poll(id);
    expect(t.reads).toEqual(['/out/a.edi']); expect(h.codes(id)).toEqual(['received']); expect(t.commands.some((c) => c.startsWith('MDTM'))).toBe(false);
  });
  it('that goes away in the middle leaves no half file under its name', async () => {
    const id = await h.connection(plain()); const big = Buffer.alloc(2_000_000, 'EDI '); t.rules.onStore = (_p, size, cut) => { if (size > 100_000) cut(); };
    const m = await h.send(id, big, 'cut.edi'); expect(names()).toEqual(['/in/cut.edi.tmp']); expect([h.job(m.id).error!.code, h.job(m.id).status]).toEqual(['net.lost', 'waiting']);
    delete t.rules.onStore; await h.again(); expect(names()).toEqual(['/in/cut.edi']); expect(t.files.get('/in/cut.edi')!.bytes.equals(big)).toBe(true); expect(h.status(m.id)).toBe('sent');
  });
  it('may answer in the same way to a missing folder and a missing permission', async () => {
    const m = await h.send(await h.connection(plain({ outDir: '/nowhere' })), vda, 'x.edi'); expect([h.job(m.id).error!.code, h.job(m.id).status]).toEqual(['net.no-folder', 'waiting']);
  });
  it('may not know SIZE', async () => {
    t.rules.noSize = true; t.put('/in/a.edi', Buffer.from('old')); const m = await h.send(await h.connection(plain()), vda, 'a.edi');
    expect(h.status(m.id)).toBe('sent'); expect(names()).toEqual(['/in/a.edi', '/in/a_1.edi']); expect(t.files.get('/in/a.edi')!.bytes.toString()).toBe('old');
  });
  it('waits for a growing file', async () => {
    const id = await h.connection(plain()); const all = fresh(); t.put('/out/g.edi', all.subarray(0, 100)); let lists = 0; t.rules.onList = () => { if (++lists === 2) t.put('/out/g.edi', all); };
    await h.poll(id); expect(h.inbox(id)).toEqual([]); expect(names()).toEqual(['/out/g.edi']); await h.poll(id); expect(h.inbox(id).map((m) => m.size)).toEqual([all.length]); expect(names()).toEqual([]);
  });
});

it('nothing waits for ever, and no text shows a password', async () => {
  let stopped = false; await expect(within(20, new Promise(() => undefined), () => { stopped = true; })).rejects.toMatchObject({ code: 'net.timeout', retry: true }); expect(stopped).toBe(true); expect(await within(1000, Promise.resolve(1), () => undefined)).toBe(1);
  const c = { kind: 'ftp', config: { user: 'edi', password: 'a b+c/ü' } } as never; const b64 = (x: string): string => Buffer.from(x).toString('base64');
  expect(withoutSecrets(c, `530 a b+c/ü, ${encodeURIComponent('a b+c/ü')}, ${b64('a b+c/ü')}, ${b64('edi:a b+c/ü')}, ${b64('\0edi\0a b+c/ü')}\r\nedi`)).toBe('530 •••, •••, •••, •••, ••• edi');
  expect(withoutSecrets({ kind: 'ftp', config: { user: 'edi', password: 'b' } } as never, 'bad')).toBe('bad');
});

it('a server that is not there can be tried again', async () => {
  const silent = createServer(); const port = await listen(silent); silent.close(); await new Promise((r) => { silent.once('close', r); });
  const m = await h.send(await h.connection(settings(port)), vda, 'x.edi'); expect([h.job(m.id).error!.code, h.job(m.id).status]).toEqual(['net.refused', 'waiting']);
});

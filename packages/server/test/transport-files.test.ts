/** SFTP against a real SSH server on this computer. FTP is in transport-ftp.test.ts. */
import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { asTransportError } from '../src/transport/driver.ts';
import { knownNetCode } from '../src/netTexts.ts';
import { collected, world } from './helpers.ts';
import type { World } from './helpers.ts';
import { hands, newKey, sample, sftpServer } from './transport-servers.ts';
import type { SftpTest } from './transport-servers.ts';

let w: World; let h: ReturnType<typeof hands>; let s: SftpTest; const servers: SftpTest[] = [];
const secret = 'Pa$$w0rd "geheim" üğ'; const delfor = sample('edifact/delfor-d04a.edi'); const vda = sample('vda/4905-call-off.vda');
const server = async (...a: Parameters<typeof sftpServer>): Promise<SftpTest> => { const t = await sftpServer(...a); t.rules.password = secret; servers.push(t); return t; };
const settings = (t: SftpTest, more: Record<string, unknown> = {}): Record<string, unknown> => ({ name: `SFTP ${Math.random()}`, kind: 'sftp', host: '127.0.0.1', port: t.port, user: 'edi', auth: 'password', password: secret, hostKey: t.fingerprints.ed25519 ?? t.fingerprints.rsa, outDir: '/in', afterRead: 'delete', ...more });
const names = (t: SftpTest, dir: string): string[] => [...t.files.keys()].filter((f) => f.startsWith(`${dir}/`)).map((f) => f.slice(dir.length + 1)).sort();
/** Other bytes every time, because the same bytes are a duplicate. */
let n = 0; const fresh = (): Buffer => Buffer.concat([delfor, Buffer.from(`\r\n${' '.repeat(++n)}`)]);

beforeAll(async () => { w = await world(); h = hands(w); s = await server(); }, 60_000);
afterAll(async () => { await w.stop(); for (const t of servers) await t.close(); });
afterEach(() => { expect(h.leaks([secret, 'other-secret-1', 'passphrase-1'])).toEqual([]); expect(collected).toEqual([]); s.files.clear(); s.rules = { password: secret }; s.tries.length = 0; });

describe('sending', () => {
  it('writes under another name first and renames', async () => {
    const steps: string[] = [];
    s.rules.onWrite = (path) => { steps.push(`write ${path}`); }; s.rules.onRename = (a, b) => { steps.push(`rename ${a} ${b}`); return true; };
    const id = await h.connection(settings(s)); const m = await h.send(id, vda, 'asn.edi');
    expect(steps).toEqual(['write /in/asn.edi.tmp', 'rename /in/asn.edi.tmp /in/asn.edi']);
    expect(s.files.get('/in/asn.edi')!.bytes.equals(vda)).toBe(true);
    expect([h.status(m.id), h.job(m.id).status, h.state(id).state]).toEqual(['sent', 'done', 'ok']);
    expect(h.log(id)).toEqual([{ level: 'info', step: 'file', code: 'sent', detail: '/in/asn.edi' }]);
  });
  it('sends several files in one session and never replaces one', async () => {
    const id = await h.connection(settings(s)); s.put('/in/a.edi', Buffer.from('of somebody else')); const before = s.connections;
    const jobs = [h.queue(id, delfor, 'a.edi'), h.queue(id, vda, 'a.edi'), h.queue(id, vda, 'no-dot')]; await w.app.idle();
    expect(names(s, '/in')).toEqual(['a.edi', 'a_1.edi', 'a_2.edi', 'no-dot']);
    expect(s.files.get('/in/a.edi')!.bytes.toString()).toBe('of somebody else'); expect(s.files.get('/in/a_2.edi')!.bytes.equals(vda)).toBe(true);
    expect(jobs.map((m) => h.status(m.id))).toEqual(['sent', 'sent', 'sent']); expect(s.connections - before).toBe(1);
  });
  it('sends a big file completely', async () => {
    const id = await h.connection(settings(s)); const big = Buffer.alloc(3_000_000, "UNH+1+DELFOR'"); const m = await h.send(id, big, 'big.edi');
    expect(h.status(m.id)).toBe('sent'); expect(s.files.get('/in/big.edi')!.bytes.equals(big)).toBe(true);
  });
  it('leaves no half file under its name when the server goes away, and tries again', async () => {
    const id = await h.connection(settings(s)); const big = Buffer.alloc(400_000, 'EDI ');
    s.rules.onWrite = (_p, end, cut) => { if (end > 100_000) cut(); };
    const m = h.queue(id, big, 'cut.edi'); const other = h.queue(id, vda, 'other.edi'); await w.app.idle();
    expect(names(s, '/in')).toEqual(['cut.edi.tmp']);
    expect([h.status(m.id), h.job(m.id).status, h.job(m.id).error!.code, h.job(m.id).attempts]).toEqual(['queued', 'waiting', 'net.lost', 1]);
    expect(h.job(other.id).status).toBe('waiting'); expect(h.state(id).state).toBe('error');
    delete s.rules.onWrite; await h.again();
    expect(names(s, '/in')).toEqual(['cut.edi', 'other.edi']); expect(s.files.get('/in/cut.edi')!.bytes.equals(big)).toBe(true);
    expect([h.status(m.id), h.status(other.id), h.state(id).state]).toEqual(['sent', 'sent', 'ok']);
  });
  it('does not send twice when the connection ends during the renaming', async () => {
    const id = await h.connection(settings(s));
    s.rules.onRename = (from, to, cut) => { s.files.set(to, s.files.get(from)!); s.files.delete(from); cut(); return false; };
    const m = await h.send(id, vda, 'once.edi');
    expect([h.job(m.id).status, h.job(m.id).data.target]).toEqual(['waiting', '/in/once.edi']);
    delete s.rules.onRename; await h.again();
    expect(names(s, '/in')).toEqual(['once.edi']); expect(h.status(m.id)).toBe('sent'); expect(h.job(m.id).data).toEqual({});
  });
  it('one bad job does not stop the others', async () => {
    const id = await h.connection(settings(s)); s.rules.onRename = (from) => { if (from.includes('bad')) { s.files.delete(from); } return true; };
    const [bad, good] = [h.queue(id, delfor, 'bad.edi'), h.queue(id, vda, 'good.edi')]; await w.app.idle();
    expect([h.job(bad.id).status, h.job(good.id).status]).toEqual(['waiting', 'done']); expect(names(s, '/in')).toEqual(['good.edi']);
  });
  it('says what is wrong with the folder', async () => {
    const missing = await h.connection(settings(s, { outDir: '/nowhere' })); const a = await h.send(missing, vda, 'x.edi');
    expect(h.job(a.id).error!.code).toBe('net.no-folder'); expect(h.job(a.id).status).toBe('waiting');
    s.rules.forbidden = '/in'; const b = await h.send(await h.connection(settings(s)), vda, 'x.edi');
    expect(h.job(b.id).error!.code).toBe('net.no-access');
    const { outDir: _, ...none } = settings(s); const c = await h.send(await h.connection(none), vda, 'x.edi');
    expect([h.job(c.id).error!.code, h.job(c.id).status, h.status(c.id)]).toEqual(['net.no-out-folder', 'failed', 'failed']);
  });
});

describe('receiving', () => {
  it('stores the file and deletes it on the server', async () => {
    const id = await h.connection(settings(s, { inDir: '/out', inPattern: '*.edi, VDA*' }));
    const one = fresh(); s.put('/out/b.edi', one); s.put('/out/vda4905.txt', vda); s.put('/out/readme.md', Buffer.from('hello')); s.put('/out/half.edi.tmp', Buffer.from('UNB')); s.put('/out/empty.edi', Buffer.alloc(0)); s.put('/out/link.lnk', one); s.put('/out/.hidden.edi', one);
    await h.poll(id);
    expect(h.inbox(id).map((m) => [m.file_name, m.types, m.source])).toEqual([['b.edi', 'DELFOR', 'sftp'], ['vda4905.txt', '4905', 'sftp']]);
    expect(names(s, '/out')).toEqual(['.hidden.edi', 'empty.edi', 'half.edi.tmp', 'link.lnk', 'readme.md']);
    expect(h.codes(id)).toEqual(['received', 'received']); expect(h.state(id).state).toBe('ok');
    s.put('/out/again.edi', one); await h.poll(id);
    expect(h.codes(id).at(-1)).toBe('duplicate'); expect(h.inbox(id)).toHaveLength(2); expect(names(s, '/out')).not.toContain('again.edi');
  });
  it('waits for a file that is still growing', async () => {
    const id = await h.connection(settings(s, { inDir: '/out' })); const all = fresh(); s.put('/out/grows.edi', all.subarray(0, 200)); s.put('/out/ready.edi', fresh());
    let lists = 0; s.rules.onList = () => { if (++lists === 2) s.put('/out/grows.edi', all.subarray(0, 400)); };
    await h.poll(id);
    expect(h.inbox(id).map((m) => m.file_name)).toEqual(['ready.edi']); expect(names(s, '/out')).toEqual(['grows.edi']);
    delete s.rules.onList; s.put('/out/grows.edi', all); await h.poll(id);
    expect(h.inbox(id).map((m) => m.file_name)).toEqual(['ready.edi', 'grows.edi']); expect(h.inbox(id)[1]!.size).toBe(all.length); expect(names(s, '/out')).toEqual([]);
  });
  it('moves into an archive that it creates, and never replaces a file there', async () => {
    const id = await h.connection(settings(s, { inDir: '/out', afterRead: 'move', archiveDir: '/out/done' })); const [a, b] = [fresh(), fresh()];
    s.put('/out/a.edi', a); await h.poll(id); expect(s.dirs.has('/out/done')).toBe(true);
    s.put('/out/a.edi', b); await h.poll(id);
    expect(s.files.get('/out/done/a.edi')!.bytes.equals(a)).toBe(true); expect(s.files.get('/out/done/a_1.edi')!.bytes.equals(b)).toBe(true); expect(s.files.has('/out/a.edi')).toBe(false);
    s.dirs.delete('/out/done');
    await h.change(id, { archiveDir: '/out/' }); s.put('/out/c.edi', fresh()); await h.poll(id);
    expect(JSON.parse(h.state(id).last_error!).code).toBe('net.same-folder'); expect(h.inbox(id)).toHaveLength(2);
  });
  it('leaves files where they are and does not fetch them twice', async () => {
    const id = await h.connection(settings(s, { inDir: '/out', afterRead: 'keep' })); s.put('/out/k.edi', fresh()); s.reads.length = 0;
    await h.poll(id); await h.poll(id);
    expect(s.reads).toEqual(['/out/k.edi']); expect(h.inbox(id)).toHaveLength(1); expect(h.codes(id)).toEqual(['received']); expect(names(s, '/out')).toEqual(['k.edi']);
    s.files.set('/out/k.edi', { bytes: fresh(), mtime: s.files.get('/out/k.edi')!.mtime + 5 }); await h.poll(id);
    expect(h.inbox(id)).toHaveLength(2);
    // What is gone from the server is forgotten after a week, what is there is not.
    const rows = (): number => w.app.ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM seen WHERE connection_id = ?', id)!.n; expect(rows()).toBe(2);
    w.app.ctx.db.run('UPDATE seen SET at = ? WHERE connection_id = ?', '2020-01-01T00:00:00.000Z', id); await h.poll(id);
    expect(rows()).toBe(1); expect(h.inbox(id)).toHaveLength(2);
  });
  it('does not take what is too big, and says so once', async () => {
    const id = await h.connection(settings(s, { inDir: '/out' })); const old = await w.admin.get('/api/settings/general');
    await w.admin.send('PUT', '/api/settings/general', { ...(old.data ?? old), maxFileMb: 1 });
    s.put('/out/big.edi', Buffer.alloc(1_100_000, 'x')); s.put('/out/ok.edi', fresh()); s.reads.length = 0;
    await h.poll(id); await h.poll(id);
    expect(s.reads).toEqual(['/out/ok.edi']); expect(h.codes(id).sort()).toEqual(['net.too-big', 'received']); expect(names(s, '/out')).toEqual(['big.edi']);
  });
  it('reports a missing folder and one without permission', async () => {
    const id = await h.connection(settings(s, { inDir: '/nowhere' })); await h.poll(id);
    expect(h.codes(id)).toEqual(['net.no-folder']); expect(h.state(id).state).toBe('error');
    s.rules.forbidden = '/out'; await h.change(id, { inDir: '/out' }); await h.poll(id); expect(h.codes(id).at(-1)).toBe('net.no-access');
  });
});

describe('the fingerprint of the server', () => {
  it('is offered by the test, and nothing is sent before it is accepted', async () => {
    const { hostKey: _, ...unknown } = settings(s, { inDir: '/out' }); const id = await h.connection(unknown); s.put('/out/a.edi', fresh());
    const m = await h.send(id, vda, 'x.edi'); await h.poll(id);
    expect([h.job(m.id).error!.code, h.job(m.id).status, h.inbox(id).length]).toEqual(['net.host-key-new', 'failed', 0]);
    const steps = await h.test(id);
    expect(steps.map((x) => [x.step, x.state, x.code])).toEqual([['tcp', 'ok', 'reachable'], ['sign-in', 'warning', 'net.host-key-new']]);
    expect(steps[1]!.offer).toEqual({ field: 'hostKey', value: s.fingerprints.ed25519 }); expect(s.tries).toEqual([]);
    await h.change(id, { hostKey: steps[1]!.offer!.value });
    expect((await h.test(id)).map((x) => [x.step, x.state, x.code])).toEqual([['tcp', 'ok', 'reachable'], ['sign-in', 'ok', 'signed-in'], ['receive', 'ok', 'folder-ok'], ['send', 'ok', 'folder-ok']]);
    expect(names(s, '/in')).toEqual([]);
  });
  it('that changed stops everything, and the password stays here', async () => {
    const id = await h.connection(settings(s, { inDir: '/out' })); await h.poll(id); const { port } = s; await s.close();
    const fake = await server(['ed25519', 'rsa'], port); fake.put('/out/a.edi', fresh());
    const m = await h.send(id, vda, 'x.edi'); await h.poll(id);
    expect([h.job(m.id).error!.code, h.job(m.id).status, h.inbox(id).length]).toEqual(['net.host-key-changed', 'failed', 0]);
    const step = (await h.test(id)).at(-1)!; expect([step.state, step.code, step.offer]).toEqual(['error', 'net.host-key-changed', undefined]); expect(step.detail).toContain(fake.fingerprints.ed25519);
    expect(fake.tries).toEqual([]); expect(fake.connections).toBeGreaterThan(0); expect(names(fake, '/in')).toEqual([]);
    s = fake; // The old one is closed.
  });
  it('may belong to any of the keys of the server', async () => {
    const t = await server(['ed25519', 'ecdsa', 'rsa']);
    for (const type of ['rsa', 'ecdsa', 'ed25519']) { const m = await h.send(await h.connection(settings(t, { hostKey: t.fingerprints[type] })), vda, `${type}.edi`); expect([type, h.status(m.id)]).toEqual([type, 'sent']); }
    // The second time the right key is asked for at once.
    const before = t.connections; await h.send(await h.connection(settings(t, { hostKey: `${t.fingerprints.rsa}=` })), vda, 'again.edi'); expect(t.connections - before).toBe(1);
  });
});

describe('signing in', () => {
  it('tries a wrong password once per session and not again by itself', async () => {
    const id = await h.connection(settings(s, { password: 'other-secret-1' })); const jobs = [h.queue(id, vda, 'x.edi'), h.queue(id, delfor, 'y.edi')]; await w.app.idle();
    expect(jobs.map((m) => [h.job(m.id).error!.code, h.job(m.id).status])).toEqual([['net.sign-in', 'failed'], ['net.sign-in', 'failed']]);
    expect(s.tries.filter((t) => t.secret !== undefined)).toEqual([{ method: 'password', secret: 'other-secret-1' }]);
    expect((await h.test(id)).at(-1)).toMatchObject({ step: 'sign-in', state: 'error', code: 'net.sign-in' });
  });
  it('answers a server that asks instead of taking a password', async () => {
    s.rules.methods = ['keyboard-interactive']; const m = await h.send(await h.connection(settings(s)), vda, 'x.edi');
    expect(h.status(m.id)).toBe('sent'); expect(s.tries.map((t) => t.method)).toEqual(['none', 'keyboard-interactive', 'answer']);
    s.tries.length = 0; const bad = await h.send(await h.connection(settings(s, { password: 'other-secret-1' })), vda, 'y.edi');
    expect(h.job(bad.id).error!.code).toBe('net.sign-in'); expect(s.tries.filter((t) => t.method === 'answer')).toHaveLength(1);
  });
  it('uses keys in every common format, and key and password together', async () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }); const pkcs8 = rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(); const locked = rsa.privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'passphrase-1' }).toString();
    const pem = createPrivateKey(pkcs8).export({ type: 'pkcs1', format: 'pem' }).toString(); const lockedPem = createPrivateKey(pkcs8).export({ type: 'pkcs1', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'passphrase-1' }).toString();
    s.rules = { publicKey: pem };
    for (const [privateKey, passphrase] of [[pkcs8], [pem], [locked, 'passphrase-1'], [lockedPem, 'passphrase-1']]) {
      const { password: _, ...c } = settings(s, { auth: 'key', privateKey, ...(passphrase ? { passphrase } : {}) }); const m = await h.send(await h.connection(c), vda, 'k.edi'); expect([h.job(m.id).error, h.status(m.id)]).toEqual([undefined, 'sent']);
    }
    const open = newKey('ed25519'); s.rules = { publicKey: open.private, password: secret, bothNeeded: true };
    const m = await h.send(await h.connection(settings(s, { auth: 'both', privateKey: open.private })), vda, 'both.edi'); expect([h.job(m.id).error, h.status(m.id)]).toEqual([undefined, 'sent']);
    const problem = async (privateKey: string, passphrase?: string): Promise<string> => (await h.test(await h.connection(settings(s, { auth: 'key', privateKey, ...(passphrase ? { passphrase } : {}) })))).at(-1)!.code;
    expect([await problem(locked), await problem(lockedPem), await problem(locked, 'other-secret-1'), await problem(lockedPem, 'other-secret-1'), await problem('nonsense'), await problem(newKey('ed25519').private)])
      .toEqual(['cert.key-password-required', 'cert.key-password-required', 'cert.key-password-wrong', 'cert.key-password-wrong', 'cert.key-unsupported', 'net.sign-in']);
  });
});

describe('a server that cannot be reached', () => {
  it('is explained', async () => {
    const t = await server(); await t.close(); servers.pop();
    const id = await h.connection(settings(t)); expect((await h.test(id)).map((x) => [x.step, x.code])).toEqual([['tcp', 'net.refused']]);
    const m = await h.send(id, vda, 'x.edi'); expect([h.job(m.id).error!.code, h.job(m.id).status]).toEqual(['net.refused', 'waiting']);
  });
  it('turns the errors of the libraries into codes with a text', () => {
    const e = (message: string, more: object = {}): Error => Object.assign(new Error(message), more); const code = (x: unknown): [string, boolean] => { const t = asTransportError(x); return [t.code, t.retry]; };
    expect(code(new AggregateError([e('connect ECONNREFUSED ::1:22', { code: 'ECONNREFUSED' })]))).toEqual(['net.refused', true]);
    expect(code(e('getaddrinfo ENOTFOUND x', { code: 'EDNS' }))).toEqual(['net.dns', true]);
    expect(code(e('connect ETIMEDOUT', { code: 'ESOCKET', originalCode: 'ETIMEDOUT' }))).toEqual(['net.timeout', true]);
    expect(code(e('Permission denied', { code: 3 }))).toEqual(['net.no-access', true]); expect(code(e('/login/CERT: Permission denied', { code: 550 }))).toEqual(['net.no-access', true]);
    expect(code(e('/password/x: No such file', { code: 550 }))).toEqual(['net.no-folder', true]); expect(code(e('Login incorrect', { code: 530 }))).toEqual(['net.sign-in', false]);
    expect(code(e('Invalid login: 454 4.7.0', { code: 'EAUTH', responseCode: 454 }))).toEqual(['net.sign-in', true]);
    expect(code(e('certificate has expired', { code: 'CERT_HAS_EXPIRED' }))).toEqual(['net.certificate-expired', false]);
    expect(code(e('Hostname/IP does not match', { code: 'ERR_TLS_CERT_ALTNAME_INVALID' }))).toEqual(['net.certificate-host', false]);
    expect(code(e('Client network socket disconnected before secure TLS connection was established', { code: 'ECONNRESET' }))).toEqual(['net.lost', true]);
    expect(code(e('something else'))).toEqual(['net.failed', true]);
    for (const c of ['net.lost', 'net.tls', 'net.tls-missing', 'net.not-encrypted', 'net.certificate-expired', 'net.certificate-host', 'net.too-big', 'net.incomplete', 'net.storage', 'net.same-folder', 'net.no-smtp', 'net.no-edi', 'net.recipient', 'net.mail-refused', 'net.http-refused', 'net.http-not-found', 'net.http-busy', 'net.http-redirect', 'resolved', 'event-accepted']) expect([c, knownNetCode(c)]).toEqual([c, true]);
  });
});

describe('servers with their own rules', () => {
  it('writes under the final name when renaming is not allowed, and takes the same name again after a break', async () => {
    const steps: string[] = []; s.rules.onRename = () => { steps.push('rename'); return false; };
    const id = await h.connection(settings(s, { directName: true })); s.put('/in/asn.edi', Buffer.from('of somebody else')); const big = Buffer.alloc(400_000, 'EDI ');
    s.rules.onWrite = (_p, end, cut) => { if (end > 100_000) cut(); };
    const m = await h.send(id, big, 'asn.edi'); expect(h.job(m.id).status).toBe('waiting');
    delete s.rules.onWrite; await h.again();
    expect(names(s, '/in')).toEqual(['asn.edi', 'asn_1.edi']); expect(s.files.get('/in/asn_1.edi')!.bytes.equals(big)).toBe(true);
    expect([steps, h.status(m.id)]).toEqual([[], 'sent']);
  });
  it('stops fetching after a refused sign-in, until the connection is corrected', async () => {
    const id = await h.connection(settings(s, { inDir: '/out', password: 'other-secret-1' }));
    const due = async (): Promise<void> => { w.app.ctx.db.run('UPDATE connections SET next_poll_at = NULL WHERE id = ?', id); (await import('../src/queue.ts')).wakeQueue(w.app.ctx); await w.app.idle(); };
    await due(); const tries = s.tries.length; expect(tries).toBeGreaterThan(0);
    await due(); await due(); expect(s.tries.length).toBe(tries);
    const row = async (): Promise<{ paused: boolean }> => (await w.admin.get('/api/connections')).find((c: { id: number }) => c.id === id);
    expect((await row()).paused).toBe(true);
    const { data } = await w.admin.get(`/api/master/connections/${id}`); s.put('/out/new.edi', fresh());
    await w.admin.send('PUT', `/api/master/connections/${id}`, { ...data, password: secret }); await due();
    expect((await row()).paused).toBe(false); expect(names(s, '/out')).toEqual([]);
  });
});

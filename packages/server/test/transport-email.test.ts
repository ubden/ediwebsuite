/** E-mail against smtp-server and a small IMAP server on this computer. */
import type { AddressInfo } from 'node:net';
import { simpleParser } from 'mailparser';
import type { ParsedMail } from 'mailparser';
import { SMTPServer } from 'smtp-server';
import type { SMTPServerOptions } from 'smtp-server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { collected, world } from './helpers.ts';
import type { World } from './helpers.ts';
import { hands, identity, imapServer, sample } from './transport-servers.ts';
import type { ImapTest, Tls } from './transport-servers.ts';

let w: World; let h: ReturnType<typeof hands>; let good: Tls; const stops: (() => unknown)[] = [];
const secret = 'Pa$$w0rd-geheim'; const bad = 'other-secret-1'; const vda = sample('vda/4905-call-off.vda'); const delfor = sample('edifact/delfor-d04a.edi');
let n = 0; const fresh = (): Buffer => Buffer.concat([delfor, Buffer.from(`\r\n${' '.repeat(++n)}`)]);
/** The form has no field for it yet, the drivers know it already. */
const pin = (id: number, certificate: number): void => { w.app.ctx.db.run("UPDATE connections SET data = json_set(data, '$.serverCertificateId', ?) WHERE id = ?", certificate, id); };

beforeAll(async () => { w = await world(); h = hands(w); good = await identity(); }, 60_000);
afterAll(async () => { await w.stop(); for (const s of stops) await s(); });
afterEach(() => { expect(h.leaks([secret, bad, `edi:${secret}`, `\0edi\0${secret}`])).toEqual([]); expect(collected).toEqual([]); });

describe('sending', () => {
  interface Post { port: number; mails: (ParsedMail & { recipients: string[] })[]; tries: string[]; sessions: number }
  async function post(options: SMTPServerOptions = {}): Promise<Post> {
    const p: Post = { port: 0, mails: [], tries: [], sessions: 0 };
    const server = new SMTPServer({
      cert: good.cert, key: good.key, logger: false, disableReverseLookup: true, authOptional: false,
      onConnect: (_s, done) => { p.sessions++; done(); },
      onAuth: (a, _s, done) => { p.tries.push(a.password ?? ''); if (a.username === 'edi' && a.password === secret) done(null, { user: 'edi' }); else done(Object.assign(new Error(`Invalid login ${a.password}`), { responseCode: 535 })); },
      onData: (stream, session, done) => { void simpleParser(stream).then((m) => { p.mails.push(Object.assign(m, { recipients: session.envelope.rcptTo.map((r) => r.address) })); done(); }); },
      ...options,
    });
    server.on('error', () => undefined);
    p.port = await new Promise((r) => { const s = server.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)); });
    stops.push(() => new Promise<void>((r) => { server.close(() => r()); }));
    return p;
  }
  const settings = (port: number, more: Record<string, unknown> = {}): Record<string, unknown> => ({ name: `Mail ${Math.random()}`, kind: 'email', smtpHost: '127.0.0.1', smtpPort: port, smtpSecurity: 'starttls', smtpUser: 'edi', smtpPassword: secret, from: 'edi@supplier.example', to: ['edi@customer.example'], subject: '{type} {ref} {number}', ...more });
  const trusted = async (port: number, more: Record<string, unknown> = {}): Promise<number> => { const id = await h.connection(settings(port, more)); pin(id, await h.certificate(good.der)); return id; };

  it.each([['starttls', false], ['tls', true]])('delivers one mail per file, %s', async (smtpSecurity, secure) => {
    const p = await post({ secure }); const id = await trusted(p.port, { smtpSecurity });
    expect((await h.test(id)).map((x) => [x.step, x.state, x.code])).toEqual([['tcp', 'ok', 'reachable'], ['tls', 'ok', 'tls-ok'], ['sign-in', 'ok', 'signed-in'], ['receive', 'ok', 'not-set']]);
    const before = p.sessions; const [a, b] = [h.queue(id, vda, 'Lieferung ü 1.edi', { type: 'DESADV', ref: '4711' }), h.queue(id, delfor, 'b.edi', { ref: '4712' })]; await w.app.idle();
    expect([a, b].map((m) => [h.job(m.id).error, h.status(m.id)])).toEqual([[undefined, 'sent'], [undefined, 'sent']]); expect(p.sessions - before).toBe(1);
    const [m, second] = p.mails; expect(m!.subject).toBe(`DESADV 4711 ${String(a.id).padStart(5, '0')}`); expect(m!.text!.trim()).toBe('EDI: Lieferung ü 1.edi'); expect(m!.from!.text).toBe('edi@supplier.example');
    expect(m!.attachments.map((x) => [x.filename, x.contentDisposition, x.content.equals(vda)])).toEqual([['Lieferung ü 1.edi', 'attachment', true]]); expect(second!.attachments[0]!.content.equals(delfor)).toBe(true);
    expect(m!.messageId).toBe(h.job(a.id).data.messageId); expect(m!.messageId).toMatch(/^<[\w-]+@supplier\.example>$/); expect(second!.messageId).not.toBe(m!.messageId);
    expect(h.log(id).at(-1)).toEqual({ level: 'info', step: 'file', code: 'sent', detail: 'b.edi → edi@customer.example' });
  });
  it('repeats with the same identity after a temporary refusal, and one refused mail does not stop the next', async () => {
    let calls = 0; const ids: string[] = [];
    const p = await post({ onData: (stream, _s, done) => { void simpleParser(stream).then((m) => { ids.push(m.messageId!); calls++; done(calls === 1 ? Object.assign(new Error('try later'), { responseCode: 451 }) : calls === 2 ? Object.assign(new Error('looks like spam'), { responseCode: 554 }) : null); }); } });
    const id = await trusted(p.port); const list = [h.queue(id, vda, 'a.edi'), h.queue(id, delfor, 'b.edi'), h.queue(id, vda, 'c.edi')]; await w.app.idle();
    expect(list.map((m) => [h.job(m.id).status, h.job(m.id).error?.code])).toEqual([['waiting', 'net.mail-refused'], ['failed', 'net.mail-refused'], ['done', undefined]]); expect(h.job(list[1]!.id).error!.detail).toContain('looks like spam');
    await h.again(); expect(h.status(list[0]!.id)).toBe('sent'); expect(ids[3]).toBe(ids[0]);
  });
  it('goes on after a connection that broke in the middle of a mail', async () => {
    let first = true; const p = await post({ onData: (stream, session, done) => { stream.resume(); stream.on('end', () => { if (first) { first = false; for (const c of [...cut]) c.destroy(); } else done(); }); void session; } });
    const cut = new Set<{ destroy(): void }>(); const net = await import('node:net');
    const between = net.createServer((c) => { const s = net.connect(p.port, '127.0.0.1'); cut.add(c); c.on('error', () => undefined).on('close', () => { cut.delete(c); s.destroy(); }); s.on('error', () => undefined); c.pipe(s).pipe(c); });
    const port = await new Promise<number>((r) => { between.listen(0, '127.0.0.1', () => r((between.address() as AddressInfo).port)); }); stops.push(() => { between.close(); });
    const id = await trusted(port); const list = [h.queue(id, vda, 'a.edi'), h.queue(id, delfor, 'b.edi')]; await w.app.idle();
    expect(list.map((m) => [h.job(m.id).status, h.job(m.id).error?.code])).toEqual([['waiting', 'net.lost'], ['done', undefined]]);
  });
  it('tells which recipient is wrong', async () => {
    const p = await post({ onRcptTo: (a, _s, done) => { done(a.address.startsWith('gone') ? Object.assign(new Error('no such user'), { responseCode: 550 }) : null); } });
    const all = await h.send(await trusted(p.port, { to: ['gone@customer.example'] }), vda, 'a.edi'); expect([h.job(all.id).status, h.job(all.id).error!.code]).toEqual(['failed', 'net.recipient']);
    const id = await trusted(p.port, { to: ['gone@customer.example', 'edi@customer.example'] }); const one = await h.send(id, vda, 'a.edi');
    expect(h.status(one.id)).toBe('sent'); expect(p.mails.map((m) => m.recipients)).toEqual([['edi@customer.example']]); expect(h.log(id)[0]).toEqual({ level: 'warning', step: 'send', code: 'net.recipient', detail: 'a.edi: gone@customer.example' });
    const nobody = await h.send(await trusted(p.port, { from: '' }), vda, 'a.edi'); expect([h.job(nobody.id).status, h.job(nobody.id).error!.code]).toEqual(['failed', 'net.no-sender']);
    const none = await h.send(await trusted(p.port, { to: [] }), vda, 'a.edi'); expect([h.job(none.id).status, h.job(none.id).error!.code]).toEqual(['failed', 'net.no-recipient']);
  });
  it('tries a wrong password once', async () => {
    const p = await post(); const id = await trusted(p.port, { smtpPassword: bad }); const list = [h.queue(id, vda, 'a.edi'), h.queue(id, delfor, 'b.edi')]; await w.app.idle();
    expect(list.map((m) => [h.job(m.id).status, h.job(m.id).error!.code])).toEqual([['failed', 'net.sign-in'], ['failed', 'net.sign-in']]); expect(p.tries).toEqual([bad]);
    expect((await h.test(id)).find((x) => x.state === 'error')).toMatchObject({ step: 'sign-in', code: 'net.sign-in' });
  });
  it('sends no password without a trusted, encrypted connection', async () => {
    const p = await post(); const strange = await h.connection(settings(p.port)); const a = await h.send(strange, vda, 'a.edi'); expect([h.job(a.id).status, h.job(a.id).error!.code]).toEqual(['failed', 'net.certificate']);
    expect((await h.test(strange)).find((x) => x.state === 'error')).toMatchObject({ step: 'tls', code: 'net.certificate' });
    const open = await post({ hideSTARTTLS: true, disabledCommands: ['STARTTLS'], allowInsecureAuth: true }); const id = await trusted(open.port); const b = await h.send(id, vda, 'a.edi');
    expect([h.job(b.id).status, h.job(b.id).error!.code]).toEqual(['failed', 'net.tls-missing']); expect([...p.tries, ...open.tries]).toEqual([]);
    const plain = await trusted(open.port, { smtpSecurity: 'none' }); expect((await h.test(plain)).map((x) => x.code)).toEqual(['reachable', 'net.not-encrypted', 'signed-in', 'not-set']); expect(open.tries).toEqual([secret]);
  });
  it('only receives when there is no SMTP server', async () => { const m = await h.send(await h.connection({ name: 'in only', kind: 'email', imapHost: '', to: [] }), vda, 'a.edi'); expect([h.job(m.id).status, h.job(m.id).error!.code]).toEqual(['failed', 'net.no-smtp']); });
});

describe('receiving', () => {
  let t: ImapTest; let id: number;
  const settings = (port: number, more: Record<string, unknown> = {}): Record<string, unknown> => ({ name: `Mail ${Math.random()}`, kind: 'email', imapHost: '127.0.0.1', imapPort: port, imapSecurity: 'starttls', imapUser: 'edi', imapPassword: secret, allowedSenders: ['EDI@customer.example', '@Partner.example'], ...more });
  const server = async (tls: Tls | undefined = good, implicit = false): Promise<ImapTest> => { const x = await imapServer(tls, implicit); x.password = secret; stops.push(() => x.close()); return x; };
  const setup = async (more: Record<string, unknown> = {}): Promise<void> => { t = await server(); id = await h.connection({ ...settings(t.port, more), active: false }); pin(id, await h.certificate(good.der)); await h.change(id, { active: true }); pin(id, await h.certificate(good.der)); await w.app.idle(); };
  const part = (type: string, content: Buffer | string, more: string[] = []): string => [`Content-Type: ${type}`, 'Content-Transfer-Encoding: base64', ...more, '', Buffer.from(content).toString('base64').replace(/.{76}/g, '$&\r\n')].join('\r\n');
  const file = (name: string, content: Buffer | string, type = 'application/octet-stream', disposition = 'attachment'): string => part(`${type}; name="${name}"`, content, [`Content-Disposition: ${disposition}; filename="${name}"`]);
  const mail = (from: string, parts: string[], subject = 'EDI', type = 'multipart/mixed'): string => [`From: ${from}`, 'To: edi@supplier.example', `Subject: ${subject}`, `Message-ID: <${Math.random()}@x>`, 'MIME-Version: 1.0', `Content-Type: ${type}; boundary="b1"`, '', ...parts.flatMap((p) => ['--b1', p]), '--b1--', ''].join('\r\n');
  const words = 'Content-Type: text/plain; charset=utf-8\r\n\r\nHello,\r\nplease find the file attached.\r\n';
  const logo = file('logo.png', Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), 'image/png', 'inline'); const smime = file('smime.p7s', Buffer.from('3082010a0282010100', 'hex'), 'application/pkcs7-signature');
  const seen = (): boolean[] => t.mails.map((m) => m.seen);

  it('takes the EDI files and nothing else, and marks the mail afterwards', async () => {
    await setup(); const [a, b] = [fresh(), Buffer.concat([vda, Buffer.from(' ')])];
    t.add(mail('"Planning" <edi@Customer.example>', [words, file('call-off.edi', a), file('4905.txt', b, 'text/plain', 'inline'), logo, smime, file('price list.pdf', '%PDF-1.4 text'), file('contact.vcf', 'BEGIN:VCARD', 'text/vcard')]));
    await h.poll(id);
    expect(h.inbox(id).map((m) => [m.file_name, m.types, m.source, m.size])).toEqual([['call-off.edi', 'DELFOR', 'email', a.length], ['4905.txt', '4905', 'email', b.length]]);
    expect(seen()).toEqual([true]); expect(h.codes(id)).toEqual(['received', 'received']); expect(h.state(id).state).toBe('ok');
    t.add(mail('somebody@sub.partner.example', [words, file('no.edi', fresh())])); t.add(mail('x@partner.example', [words, file('again.edi', a)])); await h.poll(id);
    expect(h.codes(id).slice(2)).toEqual(['net.sender-refused', 'duplicate']); expect(seen()).toEqual([true, false, true]); expect(h.inbox(id)).toHaveLength(2);
  });
  it('leaves other mails unread and mentions each only once', async () => {
    await setup(); t.add(mail('spam@evil.example', [words, file('evil.edi', fresh())], 'Win a prize')); t.add(mail('edi@customer.example', [words, logo, smime], 'Holiday')); t.add(mail('edi@customer.example', [words, 'Content-Type: message/rfc822\r\n\r\nSubject: old\r\n\r\ntext', file('own.edi', fresh())], 'Undelivered', 'multipart/report'));
    await h.poll(id); const fetches = t.fetches.length; await h.poll(id);
    expect(h.log(id).map((x) => [x.level, x.code, x.detail])).toEqual([['warning', 'net.sender-refused', 'spam@evil.example, Win a prize'], ['warning', 'net.no-edi', 'edi@customer.example, Holiday'], ['warning', 'net.no-edi', 'edi@customer.example, Undelivered']]);
    expect(seen()).toEqual([false, false, false]); expect(h.inbox(id)).toEqual([]); expect(t.fetches.length).toBe(fetches); expect(t.fetches.filter((f) => f.startsWith('100 ') && f.includes('BODY.PEEK[]'))).toEqual([]);
    // The user allows the sender: now the mail counts.
    await h.change(id, { allowedSenders: ['@evil.example'] }); pin(id, await h.certificate(good.der)); await h.poll(id); expect(h.inbox(id).map((m) => m.file_name)).toEqual(['evil.edi']); expect(seen()[0]).toBe(true);
  });
  it('accepts everyone without a list, and takes EDI from the text of the mail', async () => {
    await setup({ allowedSenders: [] }); const edi = delfor.toString('latin1').replace(/\r?\n/g, '') + ' '.repeat(++n);
    const plain = (body: string, subject: string): string => `From: a@b.example\r\nSubject: ${subject}\r\nContent-Type: text/plain; charset=iso-8859-1\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(body, 'latin1').toString('base64')}\r\n`;
    t.add(plain(`${edi}\r\n`, 'in the text')); t.add(plain(vda.toString('latin1'), 'vda in the text')); t.add(plain('71111 Stuttgart\r\nis where we are', 'an address'));
    await h.poll(id);
    expect(h.inbox(id).map((m) => [m.file_name, m.types])).toEqual([['mail-100.edi', 'DELFOR'], ['mail-101.edi', '4905']]); expect(seen()).toEqual([true, true, false]); expect(h.codes(id).at(-1)).toBe('net.no-edi');
  });
  it('follows the file pattern', async () => {
    await setup({ inPattern: '*.csv, *.edi' }); t.add(mail('edi@customer.example', [words, file('a.csv', 'part;quantity\r\n4711;5'), file('b.dat', fresh()), file('c.EDI', fresh())])); await h.poll(id);
    expect(h.inbox(id).map((m) => m.file_name)).toEqual(['a.csv', 'c.EDI']);
  });
  it('does not download what is too big, but takes the small file next to it', async () => {
    await setup(); const old = await w.admin.get('/api/settings/general'); await w.admin.send('PUT', '/api/settings/general', { ...(old.data ?? old), maxFileMb: 1 });
    const small = fresh(); t.add(mail('edi@customer.example', [words, file('big.edi', Buffer.alloc(1_600_000, 'x')), file('small.edi', small)])); await h.poll(id); await h.poll(id);
    await w.admin.send('PUT', '/api/settings/general', old.data ?? old);
    expect(h.inbox(id).map((m) => [m.file_name, m.size])).toEqual([['small.edi', small.length]]); expect(h.codes(id)).toEqual(['received', 'net.too-big']); expect(h.log(id)[1]!.detail).toContain('big.edi'); expect(seen()).toEqual([false]);
    expect(t.fetches.filter((f) => /\[\]|\[2\]/.test(f))).toEqual([]);
  });
  it('is not confused when the connection ends before the mail is marked', async () => {
    await setup(); t.add(mail('edi@customer.example', [words, file('a.edi', fresh())])); t.rules.cutOnStore = true; await h.poll(id);
    expect([h.inbox(id).length, seen()[0], h.state(id).state]).toEqual([1, false, 'error']); const fetches = t.fetches.length;
    t.rules.cutOnStore = false; await h.poll(id); expect([h.inbox(id).length, seen()[0], h.state(id).state]).toEqual([1, true, 'ok']); expect(t.fetches.length).toBe(fetches);
  });
  it('tests every step, with TLS from the start and without any', async () => {
    const secure = await server(good, true); const a = await h.connection(settings(secure.port, { imapSecurity: 'tls' })); await w.app.idle();
    expect((await h.test(a)).map((x) => [x.step, x.state, x.code])).toEqual([['send', 'ok', 'not-set'], ['tcp', 'ok', 'reachable'], ['tls', 'error', 'net.certificate']]); expect(secure.tries).toEqual([]);
    pin(a, await h.certificate(good.der)); expect((await h.test(a)).map((x) => [x.step, x.state, x.code])).toEqual([['send', 'ok', 'not-set'], ['tcp', 'ok', 'reachable'], ['tls', 'ok', 'tls-ok'], ['sign-in', 'ok', 'signed-in'], ['receive', 'ok', 'folder-ok']]);
    await h.change(a, { mailbox: 'EDI' }); pin(a, await h.certificate(good.der)); expect((await h.test(a)).at(-1)).toMatchObject({ step: 'receive', state: 'error', code: 'net.no-folder', detail: 'EDI' });
    const open = await imapServer(); open.password = secret; stops.push(() => open.close()); const b = await h.connection(settings(open.port)); await w.app.idle();
    expect((await h.test(b)).at(-1)).toMatchObject({ step: 'tls', state: 'error', code: 'net.tls-missing' }); expect(open.tries).toEqual([]);
    await h.change(b, { imapSecurity: 'none', imapPassword: bad }); await w.app.idle(); expect((await h.test(b)).slice(2)).toMatchObject([{ step: 'sign-in', state: 'error', code: 'net.sign-in' }]); expect(new Set(open.tries)).toEqual(new Set([bad]));
  });
});

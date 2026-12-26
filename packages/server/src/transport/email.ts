/** EDI files as attachments of e-mails: SMTP for sending, IMAP for receiving. */
import { createHash, randomUUID } from 'node:crypto';
import { charsetOfUno, decodeBytes, detectFormat, detectVda, encodeText } from '@webedi/core';
import { ImapFlow } from 'imapflow';
import type { FetchMessageObject, MessageStructureObject } from 'imapflow';
import { simpleParser } from 'mailparser';
import { createTransport } from 'nodemailer';
import { localNow } from '../context.ts';
import type { Ctx } from '../context.ts';
import { fillName, messageBytes, safeFileName } from '../messages.ts';
import type { MessageRow } from '../messages.ts';
import { rowOf } from '../master.ts';
import { TransportError, asTransportError, logStep, matcher } from './driver.ts';
import type { Driver, JobRow, Open, Outcome, Report } from './driver.ts';
import { failed, failure, fixed, isSeen, markSeen, maxBytes, patience, pruneSeen, quiet, reach, reportError, store, tlsOptions, within } from './remote.ts';

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const lines = (v: unknown): string[] => [v].flat().flatMap((x) => text(x).split(/[\n,;]/)).map((x) => x.trim()).filter(Boolean);

// ------------------------------------------------------------ sending

function smtp(ctx: Ctx, c: Open) {
  const host = text(c.config.smtpHost); const security = c.config.smtpSecurity ?? 'starttls'; const user = text(c.config.smtpUser);
  const t = createTransport({
    // One session for all mails of a run. A mail that was cut off goes back to our own queue, not to the one of the library.
    pool: true, maxConnections: 1, maxRequeues: 0,
    host, port: Number(c.config.smtpPort ?? 587), secure: security === 'tls', requireTLS: security === 'starttls', ignoreTLS: security === 'none', tls: tlsOptions(ctx, c, host),
    ...(user ? { auth: { user, pass: String(c.config.smtpPassword ?? '') }, forceAuth: true } : {}),
    dnsTimeout: 15_000, connectionTimeout: 20_000, greetingTimeout: 20_000, socketTimeout: 60_000, disableFileAccess: true, disableUrlAccess: true,
  });
  t.on('error', quiet);
  return t;
}
function smtpError(e: unknown): TransportError {
  const x = e as { code?: string; command?: string; responseCode?: number; message: string };
  const retry = x.responseCode !== undefined && x.responseCode < 500;
  if (x.code === 'EENVELOPE' && x.responseCode === undefined) return new TransportError('net.no-recipient', x.message, false);
  if (x.code === 'EENVELOPE' && x.command === 'RCPT TO') return new TransportError('net.recipient', x.message, retry);
  if (x.code === 'EENVELOPE' || x.code === 'EMESSAGE') return new TransportError('net.mail-refused', x.message, retry);
  if (x.command === 'STARTTLS' && x.responseCode) return new TransportError('net.tls-missing', x.message, false);
  return asTransportError(e);
}
/** With these there is no point in trying the next mail: a wrong password must not be sent fifty times. */
const hopeless = /^net\.(dns|refused|timeout|certificate.*|tls.*|sign-in)$/;

async function sendMail(ctx: Ctx, c: Open, t: ReturnType<typeof smtp>, job: JobRow, m: MessageRow): Promise<string> {
  const from = text(c.config.from) || text(c.config.smtpUser); const to = lines(c.config.to);
  if (to.length === 0) throw new TransportError('net.no-recipient', c.name, false);
  if (!from.includes('@')) throw new TransportError('net.no-sender', from || c.name, false);
  const { date, time } = localNow({ ...ctx, now: () => new Date(m.created_at) });
  const subject = fillName(text(c.config.subject) || '{type} {ref}', { type: m.types, ref: m.ref ?? '', date: date.replaceAll('-', ''), time: time.replace(':', ''), number: String(m.id).padStart(5, '0'), partner: m.partner_id ? rowOf(ctx, 'partners', m.partner_id)?.data.name ?? '' : '' });
  const name = safeFileName(m.file_name); const bytes = messageBytes(ctx, m);
  // The same for every repetition, so that the partner can recognise it.
  const messageId = fixed(ctx, job, 'messageId', () => `<${randomUUID()}@${/@([\w.-]+)>?$/.exec(from)?.[1] ?? 'webedi.invalid'}>`);
  const info = await within(patience(bytes.length) + 60_000, t.sendMail({
    from, to, subject: subject.replace(/[\u0000-\u001f]+/g, ' ').trim() || name, messageId, text: `EDI: ${name}\r\n`,
    attachments: [{ filename: name, content: bytes, contentType: 'application/octet-stream', contentDisposition: 'attachment' }],
  }), () => t.close());
  const refused = info.rejected.map(String);
  // The others have it already, so sending it to everybody again would be wrong.
  if (refused.length > 0) logStep(ctx, c.id, { level: 'warning', step: 'send', code: 'net.recipient', detail: `${name}: ${refused.join(', ')}` });
  return `${name} → ${to.filter((a) => !refused.some((r) => a.includes(r))).join(', ')}`;
}

// ------------------------------------------------------------ receiving

function imap(ctx: Ctx, c: Open): ImapFlow {
  const host = text(c.config.imapHost); const security = c.config.imapSecurity ?? 'tls'; const limit = maxBytes(ctx);
  const client = new ImapFlow({
    host, port: Number(c.config.imapPort ?? 993), secure: security === 'tls', ...(security === 'tls' ? {} : { doSTARTTLS: security === 'starttls' }), tls: tlsOptions(ctx, c, host),
    auth: { user: text(c.config.imapUser), pass: String(c.config.imapPassword ?? '') }, logger: false, disableAutoIdle: true, disableBinary: true,
    connectionTimeout: 20_000, greetingTimeout: 20_000, socketTimeout: 60_000, maxLiteralSize: Math.ceil(limit * 1.5) + 1_000_000,
  });
  client.on('error', quiet);
  return client;
}
function imapError(e: unknown, mailbox: string): unknown {
  const x = e as { mailboxMissing?: boolean; responseText?: string; tlsFailed?: boolean; authenticationFailed?: boolean; message?: string };
  if (x.mailboxMissing) return new TransportError('net.no-folder', mailbox, false);
  if (x.tlsFailed && /STARTTLS/.test(x.message ?? '')) return new TransportError('net.tls-missing', x.message!, false);
  return x.responseText ? Object.assign(new Error(x.responseText), { authenticationFailed: x.authenticationFailed }) : e;
}

/** Never EDI, unless the user asks for these names. */
const other = /^(image|audio|video|font|multipart|message)\/|^text\/(html|calendar|x-vcard|vcard|css)|signature|pgp|pkcs|^application\/(pdf|zip|msword|rtf|ics|ms-tnef|vnd\.(ms-|openxml|oasis))/i;
/** Logos, signatures and price lists stay where they are. Everything that could be EDI is taken: a strange file in the inbox is better than a lost call-off. */
function isWanted(bytes: Uint8Array, name: string, attached: boolean, asked: boolean): boolean {
  if (bytes.length === 0) return false;
  const start = decodeBytes(bytes.subarray(0, 4000)).text;
  if (['edifact', 'vda', 'x12'].includes(detectFormat(start))) return true;
  if (/[\u0000-\u0008\u000b\u000e-\u0019\u001b\ufffd]/.test(start) || /^(%PDF|\{\\rtf|-----BEGIN)/.test(start)) return false;
  return asked || (attached && name !== '' && !/^att\d+\.|\.(html?|vcf|ics|asc|p7s)$/i.test(name));
}
/** Some partners write the message into the mail itself. */
function bodyAsFile(body: string): Uint8Array | undefined {
  const t = body.replace(/^[\uFEFF\s]+/, '');
  if (/^UN[AB]/.test(t) && detectFormat(t) === 'edifact') {
    const latin = encodeText(t, charsetOfUno(/UNB[^A-Za-z0-9](UNO[A-Z])/.exec(t.slice(0, 400))?.[1] ?? 'UNOC'));
    return latin.replaced.length === 0 ? latin.bytes : encodeText(t, 'utf-8').bytes;
  }
  // A postal code looks like the start of a VDA record, two of them in a row do not.
  const [first = '', second = ''] = t.split(/\r?\n/).filter((x) => x.trim() !== '');
  return detectVda(first) && detectVda(first.length >= 133 ? first.slice(128) : second) ? encodeText(t, 'iso-8859-1').bytes : undefined;
}

function leaves(n: MessageStructureObject | undefined): MessageStructureObject[] { return !n ? [] : /^message\//i.test(n.type) ? [] : n.childNodes?.length ? n.childNodes.flatMap(leaves) : [n]; }
const nameOf = (n: MessageStructureObject): string => n.dispositionParameters?.filename ?? n.parameters?.name ?? '';
const decodedSize = (n: MessageStructureObject): number => (n.encoding?.toLowerCase() === 'base64' ? Math.floor((n.size ?? 0) * 0.73) : n.size ?? 0);

/** One part of a mail with its own header, decoded. Apple Mail calls text files "inline", then they would count as text of the mail. */
async function decode(raw: Buffer, isFile: boolean): Promise<{ name: string; bytes: Uint8Array; body: string }> {
  const end = raw.indexOf('\r\n\r\n'); const head = raw.subarray(0, end < 0 ? raw.length : end).toString('latin1');
  const fixedHead = !isFile ? head : /^content-disposition:/im.test(head) ? head.replace(/^(content-disposition:\s*)[\w-]+/im, '$1attachment') : `Content-Disposition: attachment\r\n${head}`;
  const mail = await simpleParser(Buffer.concat([Buffer.from(fixedHead, 'latin1'), raw.subarray(head.length)]), { skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true, skipTextLinks: true });
  const a = mail.attachments[0];
  return { name: a?.filename ?? '', bytes: a?.content ?? new Uint8Array(), body: mail.text ?? '' };
}

async function poll(ctx: Ctx, c: Open): Promise<void> {
  if (!text(c.config.imapHost)) return;
  const mailbox = text(c.config.mailbox) || 'INBOX'; const limit = maxBytes(ctx); const pattern = text(c.config.inPattern) || '*'; const fits = matcher(pattern);
  const allowed = lines(c.config.allowedSenders).map((x) => x.toLowerCase().replace(/^\*@/, '@')); const mayWrite = (a: string): boolean => allowed.length === 0 || allowed.some((x) => (x.startsWith('@') ? a.endsWith(x) : a === x));
  const client = imap(ctx, c); const run = <T>(work: Promise<T>, bytes = 0): Promise<T> => within(patience(bytes), work, () => client.close());
  let problem: TransportError | undefined;
  try {
    await run(client.connect());
    const box = await run(client.mailboxOpen(mailbox));
    const found = await run(client.search({ seen: false }, { uid: true }));
    if (!found) throw new TransportError(client.usable ? 'net.failed' : 'net.lost', `SEARCH ${mailbox}`);
    const uids = found.sort((a, b) => a - b);
    // A mail that was left alone is looked at again when the settings that decided about it change.
    const rules = createHash('sha256').update(JSON.stringify([allowed.toSorted(), pattern, limit])).digest('hex').slice(0, 12);
    const key = (uid: number): string => `mail:${mailbox}|${box.uidValidity}|${uid}`; const left = (uid: number): string => `${key(uid)}|${rules}`;
    const there = new Set(uids.flatMap((u) => [key(u), left(u)]));
    pruneSeen(ctx, c, (k) => there.has(k));
    const markRead = async (uid: number): Promise<void> => {
      // In a mailbox where we may not mark anything, our own memory has to do.
      if (!await run(client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true })) && !client.usable) throw new TransportError('net.lost', 'connection closed');
    };

    const take = async (m: FetchMessageObject): Promise<void> => {
      const uid = m.uid; const from = (m.envelope?.from ?? []).map((a) => (a.address ?? '').toLowerCase()); const about = `${from.join(', ') || '?'}, ${m.envelope?.subject ?? ''}`.slice(0, 300);
      const leave = (code: string, detail: string): void => { logStep(ctx, c.id, { level: 'warning', step: 'receive', code, detail }); markSeen(ctx, c, left(uid), undefined); };
      if (allowed.length > 0 && (from.length === 0 || !from.every(mayWrite))) { leave('net.sender-refused', about); return; }
      // A bounce or a read receipt contains our own file.
      if (m.bodyStructure?.type.toLowerCase() === 'multipart/report') { leave('net.no-edi', about); return; }
      const nodes = leaves(m.bodyStructure); const asked = pattern !== '*';
      const load = async (n: MessageStructureObject, isFile: boolean): ReturnType<typeof decode> => {
        const whole = n === m.bodyStructure; const one = await run(client.fetchOne(String(uid), whole ? { source: true } : { bodyParts: [`${n.part}.mime`, n.part!] }, { uid: true }), n.size);
        const head = one ? one.bodyParts?.get(`${n.part}.mime`) : undefined; const content = one ? one.bodyParts?.get(n.part!) : undefined;
        const raw = whole ? (one ? one.source : undefined) : head && content ? Buffer.concat([head, content]) : undefined;
        if (!raw) throw new TransportError('net.incomplete', `mail ${uid}`);
        return decode(raw, isFile);
      };
      const isBody = (n: MessageStructureObject): boolean => !nameOf(n) && /^text\/plain$/i.test(n.type);
      const candidates = nodes.filter((n) => !isBody(n) && (/^application\/edi/i.test(n.type) || (asked ? fits(nameOf(n)) && nameOf(n) !== '' : !other.test(n.type)))); const big = candidates.filter((n) => decodedSize(n) > limit);
      const files: { name: string; bytes: Uint8Array }[] = [];
      for (const n of candidates) {
        if (big.includes(n)) continue;
        const f = await load(n, true); const name = f.name || nameOf(n);
        if (isWanted(f.bytes, name, n.disposition?.toLowerCase() === 'attachment', asked)) files.push({ name: name || `mail-${uid}.edi`, bytes: f.bytes });
      }
      if (files.length === 0) for (const n of nodes) if (isBody(n) && decodedSize(n) <= limit) { const bytes = bodyAsFile((await load(n, false)).body); if (bytes) { files.push({ name: `mail-${uid}.edi`, bytes }); break; } }
      let id: number | undefined;
      for (const f of files) id = store(ctx, c, f.bytes, f.name);
      if (big.length > 0) { leave('net.too-big', `${about}: ${big.map(nameOf).join(', ')}`); return; }
      if (id === undefined) { leave('net.no-edi', about); return; }
      markSeen(ctx, c, key(uid), id);
      await markRead(uid);
    };

    const open: number[] = [];
    for (const uid of uids) {
      if (isSeen(ctx, c, left(uid))) continue;
      // Stored, but the connection ended before the mail could be marked.
      if (isSeen(ctx, c, key(uid))) await markRead(uid); else open.push(uid);
    }
    for (let i = 0; i < open.length; i += 100) {
      for (const m of await run(client.fetchAll(open.slice(i, i + 100).join(','), { uid: true, envelope: true, size: true, bodyStructure: true }, { uid: true }))) {
        try { await take(m); } catch (e) {
          const t = failure(c, imapError(e, mailbox));
          if (!client.usable) throw t;
          logStep(ctx, c.id, { level: 'error', step: 'receive', code: t.code, detail: `${m.envelope?.subject ?? m.uid}: ${t.message}`.slice(0, 1000) });
          problem ??= t;
        }
      }
    }
    await within(5000, client.logout(), quiet).catch(quiet);
  } catch (e) { throw failure(c, imapError(e, mailbox)); } finally { client.close(); }
  if (problem) throw problem;
}

// ------------------------------------------------------------ test

const stepOf = (code: string): string => (/^net\.(tls|certificate)/.test(code) ? 'tls' : code === 'net.sign-in' ? 'sign-in' : code === 'net.no-folder' ? 'receive' : 'answer');
const tlsStep = (security: unknown, report: Report, detail: string): void => { report(security === 'none' ? { step: 'tls', state: 'warning', code: 'net.not-encrypted', detail } : { step: 'tls', state: 'ok', code: 'tls-ok', detail }); };

async function testSending(ctx: Ctx, c: Open, report: Report): Promise<void> {
  if (!text(c.config.smtpHost)) { report({ step: 'send', state: 'ok', code: 'not-set', detail: 'SMTP' }); return; }
  const socket = await reach(c, text(c.config.smtpHost), Number(c.config.smtpPort ?? 587), report);
  if (!socket) return;
  socket.destroy();
  const t = smtp(ctx, c);
  try {
    await within(60_000, t.verify(), () => t.close());
    tlsStep(c.config.smtpSecurity, report, 'SMTP');
    report({ step: 'sign-in', state: 'ok', ...(text(c.config.smtpUser) ? { code: 'signed-in', detail: `SMTP ${text(c.config.smtpUser)}` } : { code: 'not-set', detail: 'SMTP' }) });
    if (lines(c.config.to).length === 0) report({ step: 'send', state: 'warning', code: 'net.no-recipient' });
    else if (!`${text(c.config.from)}${text(c.config.smtpUser)}`.includes('@')) report({ step: 'send', state: 'error', code: 'net.no-sender' });
  } catch (e) { const x = smtpError(e); reportError(c, report, stepOf(x.code), x); } finally { t.close(); }
}
async function testReceiving(ctx: Ctx, c: Open, report: Report): Promise<void> {
  if (!text(c.config.imapHost)) { report({ step: 'receive', state: 'ok', code: 'not-set', detail: 'IMAP' }); return; }
  const socket = await reach(c, text(c.config.imapHost), Number(c.config.imapPort ?? 993), report);
  if (!socket) return;
  socket.destroy();
  const client = imap(ctx, c); const mailbox = text(c.config.mailbox) || 'INBOX';
  try {
    await within(60_000, client.connect(), () => client.close());
    tlsStep(c.config.imapSecurity ?? 'tls', report, 'IMAP');
    report({ step: 'sign-in', state: 'ok', code: 'signed-in', detail: `IMAP ${text(c.config.imapUser)}` });
    await within(30_000, client.mailboxOpen(mailbox, { readOnly: true }), () => client.close());
    report({ step: 'receive', state: 'ok', code: 'folder-ok', detail: mailbox });
    await within(5000, client.logout(), quiet).catch(quiet);
  } catch (e) { const x = asTransportError(imapError(e, mailbox)); reportError(c, report, stepOf(x.code), x); } finally { client.close(); }
}

export const email: Driver = {
  poll,
  async send(ctx, c, jobs) {
    const out = new Map<number, Outcome>();
    if (!text(c.config.smtpHost)) { for (const { job } of jobs) out.set(job.id, { ok: false, code: 'net.no-smtp', detail: c.name, retry: false }); return out; }
    const t = smtp(ctx, c);
    try {
      for (const { job, message } of jobs) {
        try { out.set(job.id, { ok: true, state: 'sent', text: await sendMail(ctx, c, t, job, message) }); } catch (e) {
          const x = smtpError(e); out.set(job.id, failed(c, x));
          if (hopeless.test(x.code)) { for (const j of jobs) if (!out.has(j.job.id)) out.set(j.job.id, failed(c, x)); break; }
        }
      }
    } finally { t.close(); }
    return out;
  },
  async test(ctx, c, report) { await testSending(ctx, c, report); await testReceiving(ctx, c, report); },
};

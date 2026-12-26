/** OFTP2: what sessions send and receive, kept in the database. Used for our own calls and for partners that call us. */
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { open, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { cms, createReceipt, fileKey, fileReasonKey, hashTransmittedFile, nerpReasonKey, restartPosition, verifyReceipt, wantsSignedReceipt } from '@webedi/protocols';
import type { CallingPeer, CommitResult, FilePosition, IncomingSink, NextContext, OftpPartnerConfig, OftpReceipt, OftpStore, OpenResult, OutgoingItem, OutgoingResult, VirtualFileInfo } from '@webedi/protocols';
import { certificatesOf, ownIdentity } from '../certificates.ts';
import { stamp, system } from '../context.ts';
import type { Ctx } from '../context.ts';
import { rowsOf } from '../master.ts';
import { addReceipt, messageRow, receiveFile, setMessageStatus } from '../messages.ts';
import type { MessageRow, Received } from '../messages.ts';
import { connectionState, finishJob } from '../queue.ts';
import { UserError } from '../texts.ts';
import { bodyPath, closeTransfer, dropBody, encryptionCertificate, findTransfer, markSent, maxBytes, noteStranger, ownCertificate, protocolError, saveTransferData, say, seldom, settingsOf, settleJobs, signerValidity, transferFolder } from './as2-oftp2-common.ts';
import type { Transfer } from './as2-oftp2-common.ts';
import { logStep, openConnection } from './driver.ts';
import type { JobRow, LogEntry, Open, Outcome } from './driver.ts';
import { encrypts, fromRecords, openReceived, ourSfid, prepareFile, signs, theirSfid } from './oftp2-files.ts';
import type { OftpSettings, SentOftp } from './oftp2-files.ts';

export interface Work { job: JobRow; message: MessageRow }
/** The partner of one session. The session hands this same object back with every call. */
export interface Link extends OftpPartnerConfig {
  c: Open; s: OftpSettings; sid: string;
  /** Jobs that the queue has given to this session. Undefined when the partner called us: then all waiting files are for it. */
  given: Map<number, JobRow> | undefined;
  /** Results of the given jobs, for the state of the connection. */
  outcomes: Map<number, Outcome>;
  tried: Set<number>;
  busy: Map<string, { job: JobRow; transfer?: Transfer<SentOftp> }>;
}
interface ReceiptData { receipt: Omit<OftpReceipt, 'hash' | 'signature'> & { hash: string; signature: string } }

/** Everything about the partner that a session needs. Throws when a certificate is missing. */
export function linkOf(ctx: Ctx, c: Open, sid: string, given: JobRow[] | undefined, tlsCertificates?: Uint8Array[]): Link {
  const s = settingsOf<OftpSettings>(c);
  return {
    c, s, sid, given: given && new Map(given.map((j) => [j.id, j])), outcomes: new Map(), tried: new Set(), busy: new Map(),
    id: String(c.id), localSsid: s.localSsid, localPassword: s.localPassword, remoteSsid: s.remoteSsid, remotePassword: s.remotePassword,
    session: {
      level: Number(s.level) as 4 | 5, bufferSize: s.bufferSize, credit: s.credit, compression: s.bufferCompression, restart: s.restart, user: s.userData ?? '',
      // RFC 5024 knows upper case only, but there are partners who give out other passwords. What the user has entered is sent as it is.
      relaxedText: /[^0-9A-Z/\-.&() ]/.test(s.localPassword + s.remotePassword),
    },
    ...(s.authentication ? { authentication: { own: [ownCertificate(ctx, s.ownCertificateId)], peerCertificate: encryptionCertificate(ctx, s.partnerCertificateIds), cipherSuite: Number(s.cipherSuite) } } : {}),
    ...(s.requireSecured && s.security !== 'none' ? { policy: { ...(signs(s) ? { signature: 'require' as const } : {}), ...(encrypts(s) ? { encryption: 'require' as const } : {}) } } : {}),
    ...(tlsCertificates && tlsCertificates.length > 0 ? { tlsCertificates } : {}),
  };
}

const log = (ctx: Ctx, l: Link, e: LogEntry): void => logStep(ctx, l.c.id, { session: l.sid, ...e });
const same = (a: string, b: string): boolean => a.trimEnd() === b.trimEnd();
const vfnOf = (f: { name: string; date: string; time: string }): string => `${f.name} ${f.date} ${f.time}`;

// ------------------------------------------------------------ sending

function finish(ctx: Ctx, l: Link, job: JobRow, o: Outcome): void {
  if (l.given?.has(job.id)) l.outcomes.set(job.id, o);
  finishJob(ctx, job, o);
}
/** The session ended before the job had a result. A job of the queue gets it from the end of the session. */
function release(ctx: Ctx, l: Link, job: JobRow): void {
  if (l.given?.has(job.id)) return;
  if (job.kind === 'send' && job.message_id) {
    // Not "sending" any more: its receipt came in another session.
    if (messageRow(ctx, job.message_id).status !== 'sending') return finishJob(ctx, job, { ok: false, code: 'oftp.connection-lost', detail: '', retry: true });
    setMessageStatus(ctx, job.message_id, 'queued');
  }
  ctx.db.run("UPDATE jobs SET status = 'waiting' WHERE id = ? AND status = 'running'", job.id);
}
/** Receipts first, the partner waits for them. Taking and marking is one step, so two sessions never get the same job. */
function take(ctx: Ctx, l: Link, files: boolean): JobRow | undefined {
  const given = [...(l.given?.values() ?? [])].filter((j) => !l.tried.has(j.id));
  const waiting = (kind: string): JobRow | undefined => ctx.db.all<JobRow>("SELECT * FROM jobs WHERE connection_id = ? AND kind = ? AND status = 'waiting' ORDER BY id", l.c.id, kind).find((j) => !l.tried.has(j.id));
  // Our own call brings what the queue has chosen. When the partner calls, also files are sent whose next try is later.
  const job = given.find((j) => j.kind !== 'send') ?? waiting('receipt') ?? (files ? given[0] ?? (l.given ? undefined : waiting('send')) : undefined);
  if (!job) return undefined;
  l.tried.add(job.id);
  if (l.given?.has(job.id)) return job;
  return ctx.db.tx(() => {
    ctx.db.run("UPDATE jobs SET status = 'running' WHERE id = ?", job.id);
    if (job.kind === 'send' && job.message_id) setMessageStatus(ctx, job.message_id, 'sending');
    return job;
  });
}

const packReceipt = (r: OftpReceipt): ReceiptData => ({ receipt: { ...r, hash: Buffer.from(r.hash).toString('base64'), signature: Buffer.from(r.signature).toString('base64') } });
const unpackReceipt = (data: string): OftpReceipt => { const { receipt: r } = JSON.parse(data) as ReceiptData; return { ...r, hash: new Uint8Array(Buffer.from(r.hash, 'base64')), signature: new Uint8Array(Buffer.from(r.signature, 'base64')) }; };

async function nextOutgoing(ctx: Ctx, l: Link, context: NextContext): Promise<OutgoingItem | null> {
  for (let job = take(ctx, l, context.files); job; job = take(ctx, l, context.files)) {
    const id = String(job.id);
    try {
      if (job.kind !== 'send') { l.busy.set(id, { job }); return { type: 'receipt', id, receipt: unpackReceipt(job.data) }; }
      const t = await prepareFile(ctx, l.c, l.s, messageRow(ctx, job.message_id!));
      t.data.uncertain = (t.data.uncertain ?? false) || (t.data.running ?? false); t.data.running = true; saveTransferData(ctx, t);
      l.busy.set(id, { job, transfer: t });
      const path = bodyPath(ctx, t);
      return { type: 'file', id, file: t.data.file, ...(t.data.restartAt ? { restartAt: t.data.restartAt } : {}), open: (offset) => createReadStream(path, { start: offset }) };
    } catch (e) { const t = protocolError('oftp', e); l.busy.delete(id); finish(ctx, l, job, { ok: false, code: t.code, detail: t.message, retry: t.retry }); }
  }
  return null;
}

/** EFNA has no field for "try again". These are problems of the transfer, not of the file. */
const passing = new Set([10, 11, 12]);
function outgoingResult(ctx: Ctx, l: Link, item: OutgoingItem, r: OutgoingResult): void {
  const b = l.busy.get(item.id);
  if (!b) return;
  l.busy.delete(item.id);
  const { job, transfer: t } = b;
  ctx.db.tx(() => {
    if (!t) {
      const name = item.type === 'receipt' ? `${item.receipt.kind} ${vfnOf(item.receipt.file)}` : '';
      if (r.status === 'interrupted') release(ctx, l, job);
      else finish(ctx, l, job, r.status === 'sent' ? { ok: true, state: 'sent', text: name } : { ok: false, code: 'oftp.receipt-not-sendable', detail: `${name}: ${r.text}`, retry: false });
      return;
    }
    const before = t.data.uncertain; t.data.running = false;
    const arrived = r.status === 'sent' || (r.status === 'rejected' && r.reason === 13 && before === true);
    if (r.status === 'interrupted') { t.data.restartAt = r.restartAt; t.data.uncertain = before === true || r.uncertain; }
    saveTransferData(ctx, t);
    if (r.status === 'interrupted') return release(ctx, l, job);
    const name = `${t.data.file.description} (${vfnOf(t.data.file)})`;
    if (arrived) {
      if (r.status === 'rejected') log(ctx, l, { level: 'warning', step: 'file', code: 'oftp.assumed-arrived', detail: name });
      markSent(ctx, t); dropBody(ctx, t);
      return finish(ctx, l, job, { ok: true, state: 'waiting', text: name });
    }
    // mendelson OFTP2 does not agree to a restart (SSIDREST=N), and still calls the second attempt a duplicate of the piece it has kept.
    // We have not sent the end yet, so the partner cannot have the whole file: it goes again as a new one, with a new time stamp.
    if (r.status === 'rejected' && r.reason === 13 && r.phase !== 'local' && t.data.restartAt !== undefined) {
      closeTransfer(ctx, t);
      return finish(ctx, l, job, { ok: false, code: 'oftp.piece-kept', detail: name, retry: true });
    }
    const retry = r.retry ?? passing.has(r.reason);
    // Without another try the next one is up to the user, and then it is a new file for the partner.
    if (!retry) closeTransfer(ctx, t);
    finish(ctx, l, job, { ok: false, code: r.phase === 'local' ? 'oftp.file-not-sendable' : 'oftp.file-refused-by-peer', detail: `${name}: ${r.reason} ${say(ctx, `reason.${fileReasonKey(r.reason)}`)}${r.text ? ` - ${r.text}` : ''}`, retry });
  });
}

// ------------------------------------------------------------ receipts of the partner

async function takeReceipt(ctx: Ctx, l: Link, r: OftpReceipt): Promise<void> {
  const t = findTransfer<SentOftp>(ctx, l.c.id, fileKey(r.file)); const name = `${r.kind} ${vfnOf(r.file)}`;
  // Confirmed all the same, or the partner would bring it again in every session.
  if (!t) return log(ctx, l, { level: 'warning', step: 'receipt', code: 'oftp.receipt-unknown', detail: name });
  if (t.closed_at) return;
  const check = verifyReceipt(cms, r, { file: t.data.file, ...(t.data.hash ? { hash: new Uint8Array(Buffer.from(t.data.hash, 'base64')) } : {}), trusted: certificatesOf(ctx, l.s.partnerCertificateIds) });
  const unsigned = !check.ok && check.code === 'unsigned';
  if (unsigned) log(ctx, l, { level: 'warning', step: 'receipt', code: 'oftp.receipt-unsigned', detail: name });
  if (!check.ok && !unsigned) {
    log(ctx, l, { level: 'error', step: 'receipt', code: 'oftp.receipt-invalid', detail: `${name}: ${check.detail}` });
    // It proves nothing, so the file stays without a receipt. A refusal, and a hash of other content, count in any case.
    if (r.kind === 'EERP' && check.code !== 'hash-mismatch') return;
  }
  const validity = check.ok && check.signed ? signerValidity(ctx, check.signer, l.s.partnerCertificateIds) : undefined;
  if (validity) log(ctx, l, { level: 'warning', step: 'receipt', code: 'partner-certificate-expired', detail: validity.detail });
  const good = r.kind === 'EERP' && (check.ok || unsigned);
  const text = good ? `EERP${check.ok && check.signed ? ' (signed)' : ''}` : r.kind === 'NERP' ? `NERP ${r.reason}: ${say(ctx, `reason.${nerpReasonKey(r.reason)}`)}${r.reasonText && r.reasonText !== nerpReasonKey(r.reason) ? ` - ${r.reasonText}` : ''}` : say(ctx, 'oftp.receipt-invalid');
  ctx.db.tx(() => {
    // It can come before our own session knows that the file has arrived.
    markSent(ctx, t); closeTransfer(ctx, t);
    addReceipt(ctx, t.message_id, { at: stamp(ctx), kind: 'transport', status: good ? 'accepted' : 'rejected', text });
    settleJobs(ctx, t);
  });
}

// ------------------------------------------------------------ receiving

const receiving = new WeakMap<Ctx, Set<string>>();
async function openIncoming(ctx: Ctx, l: Link, file: VirtualFileInfo, offered: number): Promise<OpenResult> {
  const no = (reason: number, text: string, retry = false): OpenResult => ({ accept: false, reason, text, retry });
  if (!same(file.destination, ourSfid(l.s))) return no(2, 'Destination not known here');
  if (!same(file.originator, theirSfid(l.s))) return no(3, 'Originator not known here');
  const key = fileKey(file);
  if (ctx.db.get('SELECT 1 FROM seen WHERE connection_id = ? AND key = ?', l.c.id, key)) return no(13, 'Duplicate file');
  const max = maxBytes(ctx);
  if (file.size * 1024 > max + 1024) return no(6, `At most ${Math.floor(max / 1024)} blocks`);

  // The name on the disk comes from a hash. Other attributes mean other content, so nothing is continued then.
  const { description: _, user: _u, ...form } = file;
  const base = join(transferFolder(ctx), createHash('sha256').update(JSON.stringify([l.c.id, form])).digest('hex')); const part = `${base}.part`; const keep = `${base}.keep`;
  let open_ = receiving.get(ctx); if (!open_) receiving.set(ctx, (open_ = new Set())); const active = open_;
  if (active.has(base)) return no(99, 'The same file is being received in another session', true);
  active.add(base);
  let restart: FilePosition | undefined;
  try {
    if (offered > 0 && existsSync(keep)) {
      const found = restartPosition(file, await readFile(keep), offered);
      if (found.units > 0) { restart = found; await rename(keep, part); }
    }
    const f = await open(part, restart ? 'r+' : 'w', 0o600);
    if (restart) await f.truncate(restart.bytes);
    let at = restart?.bytes ?? 0; let closed = false;
    const close = async (): Promise<void> => { if (!closed) { closed = true; await f.sync().finally(() => f.close()); } };
    const sink: IncomingSink = {
      async write(chunk) {
        if (at + chunk.length > max) throw new Error(`The file is larger than ${max} octets`);
        await f.write(chunk, 0, chunk.length, at); at += chunk.length;
      },
      async commit() { try { await close(); return await store(ctx, l, file, key, await readFile(part)); } finally { await rm(part, { force: true }); active.delete(base); } },
      async abort(position) {
        try {
          if (position) await f.truncate(position.bytes);
          await close();
          if (position) await rename(part, keep); else await rm(part, { force: true });
        } finally { active.delete(base); }
      },
    };
    return { accept: true, sink, ...(restart ? { restart } : {}) };
  } catch (e) { active.delete(base); throw e; }
}

/** Stores the file and its receipt in one step. When this returns, the partner may delete its copy. */
async function store(ctx: Ctx, l: Link, file: VirtualFileInfo, key: string, content: Buffer): Promise<CommitResult> {
  const own = ownIdentity(ctx, l.s.ownCertificateId); const wanted = wantsSignedReceipt(file);
  if (wanted && !own) log(ctx, l, { level: 'warning', step: 'receipt', code: 'no-certificate', detail: vfnOf(file) });
  const signer = wanted && own ? { signer: { cms, identity: own, hash: await hashTransmittedFile(file, content) } } : {};
  let bytes: Buffer | undefined; let failure: { reason: number; text: string } | undefined;
  const { result, old } = file.security !== 0 || file.compressed ? openReceived(ctx, l.s, file, content) : { result: { ok: true as const, content, signer: undefined }, old: false };
  if (old) log(ctx, l, { level: 'warning', step: 'file', code: 'as2.old-certificate' });
  const validity = result.ok ? signerValidity(ctx, result.signer, l.s.partnerCertificateIds) : undefined;
  if (!result.ok) failure = { reason: result.nerpReason, text: nerpReasonKey(result.nerpReason) };
  else if (validity?.refuse) failure = { reason: 31, text: 'certificate expired' };
  else bytes = fromRecords(result.content, file.format);
  if (validity && !validity.refuse) log(ctx, l, { level: 'warning', step: 'file', code: 'partner-certificate-expired', detail: validity.detail });

  // Many partners put the real file name into the description.
  const fileName = /\.\w{1,8}$/.test(file.description) ? file.description : file.name;
  ctx.db.tx(() => {
    let got: Received | undefined;
    if (bytes) try { got = receiveFile(ctx, system, { bytes, fileName, source: 'oftp2', connectionId: l.c.id, ...(l.c.partnerId ? { partnerId: l.c.partnerId } : {}) }); } catch (e) {
      if (!(e instanceof UserError)) throw e;
      failure = { reason: 34, text: e.message };
    }
    const at = stamp(ctx);
    ctx.db.insert('seen', { connection_id: l.c.id, key, at, message_id: got?.id });
    // The session sends it at once. The queue only takes it when that did not work.
    ctx.db.insert('jobs', { kind: 'receipt', connection_id: l.c.id, message_id: got?.id, status: 'waiting', created_at: at, run_at: new Date(ctx.now().getTime() + 60_000).toISOString(), data: JSON.stringify(packReceipt(createReceipt({ file, ...(failure ? { failure } : {}), ...signer }))) });
    if (got) log(ctx, l, { level: 'info', step: 'file', code: got.duplicate ? 'duplicate' : 'received', detail: `${fileName} (${vfnOf(file)})` });
    else log(ctx, l, { level: 'error', step: 'file', code: validity?.refuse ? 'partner-certificate-expired' : 'oftp.open-failed', detail: `${vfnOf(file)}: ${result.ok ? validity?.detail ?? failure?.text ?? '' : result.detail}` });
  });
  return { ok: true, requestTurn: true };
}

// ------------------------------------------------------------ who calls

/** The connection for a calling SSID. Two with the same one cannot be told apart by the protocol: the older one is used. */
function findPartner(ctx: Ctx, ssid: string, peer: CallingPeer): Link | null {
  const rows = rowsOf(ctx, 'connections').filter((c) => c.data.kind === 'oftp2' && c.data.active !== false && same(String(c.data.remoteSsid), ssid)).sort((a, b) => a.id - b.id);
  const c = rows[0] && openConnection(ctx, rows[0]);
  if (!c) { noteStranger(ctx, 'oftp.unknown-partner', ssid); return null; }
  if (rows.length > 1 && seldom(ctx, `ssid ${ssid}`)) logStep(ctx, c.id, { session: peer.sessionId, level: 'warning', step: 'ssid', code: 'oftp.ssid-twice', detail: rows.map((r) => r.data.name).join(', ') });
  try { return linkOf(ctx, c, peer.sessionId, undefined, peer.certificate ? certificatesOf(ctx, settingsOf<OftpSettings>(c).serverCertificateIds) : undefined); }
  catch (e) { const t = protocolError('oftp', e); logStep(ctx, c.id, { session: peer.sessionId, level: 'error', step: 'config', code: t.code, detail: t.message }); connectionState(ctx, c.id, { code: t.code, detail: t.message }); return null; }
}

/** `opened` hears of every session in which a partner calls us. */
export function oftpStore(ctx: Ctx, opened?: (l: Link) => void): OftpStore {
  return {
    async findPartner(ssid, peer) { await ctx.secrets.ready; const l = findPartner(ctx, ssid, peer); if (l) opened?.(l); return l; },
    openIncoming: (l, file, offered) => openIncoming(ctx, l as Link, file, offered),
    nextOutgoing: (l, context) => nextOutgoing(ctx, l as Link, context),
    outgoingResult: (l, item, r) => outgoingResult(ctx, l as Link, item, r),
    receipt: (l, r) => takeReceipt(ctx, l as Link, r),
  };
}
/** After a session: whatever it had taken without a result is free again, and receipts it could not send need not wait. */
export function endSession(ctx: Ctx, l: Link): void {
  for (const { job } of l.busy.values()) release(ctx, l, job);
  ctx.db.run("UPDATE jobs SET run_at = ? WHERE connection_id = ? AND kind = 'receipt' AND status = 'waiting' AND attempts = 0", stamp(ctx), l.c.id);
}

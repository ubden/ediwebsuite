/** Inbox and outbox: every file that comes in or goes out is stored first, then read. */
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { contrlFor, encodeText, functionalAckFor, readMessage, textOf, writeEdifact, writeX12 } from '@webedi/core';
import type { Acknowledgement, BusinessDocument, Issue, ReadOptions, ReadResult } from '@webedi/core';
import { storeSchedule } from './callOffs.ts';
import { audit, company, getSetting, localNow, stamp, system, takeNumbers } from './context.ts';
import type { Actor, Ctx } from './context.ts';
import { storeIncomingInvoice } from './invoices.ts';
import { findPartner, rowOf, rowsOf } from './master.ts';
import type { Partner, Stored } from './master.ts';
import { envelopeFor, ownX12Id, x12EnvelopeFor } from './outgoing.ts';
import { queueWebhooks, wakeQueue } from './queue.ts';
import { storeReport } from './reports.ts';
import { UserError } from './texts.ts';

export type MessageStatus = 'processed' | 'attention' | 'failed' | 'draft' | 'queued' | 'sending' | 'sent' | 'delivered' | 'accepted' | 'rejected' | 'held';
export interface MessageReceipt { at: string; kind: 'transport' | 'syntax' | 'application'; status: 'accepted' | 'rejected' | 'received'; text?: string; messageId?: number }
export interface MessageRow {
  id: number; direction: 'in' | 'out'; created_at: string; source: string; connection_id: number | null; partner_id: number | null; file_name: string; file_path: string; size: number; sha256: string;
  format: string; charset: string | null; status: MessageStatus; test: number; types: string; title: string; ref: string | null; interchange_ref: string | null; sender: string | null; recipient: string | null;
  issues: string; receipts: string; read_at: string | null; archived: number; related_id: number | null;
}

const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
/** Writes the file so that it survives a power cut. The name never comes from outside. */
export function storeFile(ctx: Ctx, bytes: Uint8Array): string {
  const path = `files/${stamp(ctx).slice(0, 7).replace('-', '/')}/${randomUUID()}.edi`;
  const full = join(ctx.dataDir, path);
  mkdirSync(dirname(full), { recursive: true });
  const fd = openSync(full, 'wx', 0o600);
  try { let at = 0; while (at < bytes.length) at += writeSync(fd, bytes, at); fsyncSync(fd); } finally { closeSync(fd); }
  return path;
}
/** Only the last part of a name, without characters that mean something to a file system. */
export const safeFileName = (name: string): string => (name.split(/[\\/]/).at(-1) ?? '').replace(/[\u0000-\u001f<>:"|?*]/g, '_').replace(/^\.+/, '').slice(0, 180) || 'message.edi';

export const messageRow = (ctx: Ctx, id: number): MessageRow => {
  const r = ctx.db.get<MessageRow>('SELECT * FROM messages WHERE id = ?', id);
  if (!r) throw new UserError('not-found', {}, 404);
  return r;
};
export const messageBytes = (ctx: Ctx, m: Pick<MessageRow, 'file_path'>): Buffer => readFileSync(join(ctx.dataDir, m.file_path));

/** How a file of this partner is read. The browser uses the same options for its explanation. */
export const readOptions = (p: Partner | undefined): ReadOptions => ({
  ...(p?.weekRule ? { weekRule: p.weekRule } : {}), ...(p?.unloadingLoc ? { unloadingLoc: p.unloadingLoc } : {}), ...(p?.pointOfUseLoc ? { pointOfUseLoc: p.pointOfUseLoc } : {}),
});

/** A transport status comes from the carrier. The customer it names must not be taken for the sender, who would then get our receipt. */
const partyIds = (b: BusinessDocument): (string | undefined)[] => (b.kind === 'status' ? [b.carrier.id, b.carrier.duns] : [b.customer.id, b.customer.duns, b.supplier.id, b.supplier.duns]);
const kindOf = (b: BusinessDocument): string => b.kind;

interface Read { result: ReadResult; partner: Stored<Partner> | undefined }
function readFor(ctx: Ctx, bytes: Uint8Array, partnerId: number | undefined): Read {
  const first = readMessage(bytes);
  const partner = rowOf(ctx, 'partners', partnerId) ?? findPartner(ctx, first.documents.flatMap((d) => [d.sender, ...d.business.flatMap(partyIds), d.recipient]));
  const options = readOptions(partner?.data);
  return { result: partner && (options.weekRule !== 'iso' || options.unloadingLoc !== '11' || options.pointOfUseLoc !== '159') ? readMessage(bytes, options) : first, partner };
}

export interface Incoming { bytes: Uint8Array; fileName: string; source: string; connectionId?: number; partnerId?: number }
export interface Received { id: number; duplicate: boolean; status: MessageStatus }

/** Takes a file in. When it returns, the file is safe on disk and in the database: only then may a receipt go out. */
export function receiveFile(ctx: Ctx, actor: Actor, file: Incoming): Received {
  if (file.bytes.length === 0) throw new UserError('file.empty');
  const hash = sha256(file.bytes);
  const twin = ctx.db.get<{ id: number; status: MessageStatus }>("SELECT id, status FROM messages WHERE direction = 'in' AND sha256 = ? ORDER BY id LIMIT 1", hash);
  if (twin) { audit(ctx, actor, 'duplicate', 'message', twin.id, file.fileName); return { ...twin, duplicate: true }; }
  const read = readFor(ctx, file.bytes, file.partnerId);
  const path = storeFile(ctx, file.bytes);
  const id = ctx.db.tx(() => {
    const newId = ctx.db.insert('messages', {
      direction: 'in', created_at: stamp(ctx), source: file.source, connection_id: file.connectionId, file_name: safeFileName(file.fileName), file_path: path, size: file.bytes.length, sha256: hash, format: read.result.format, status: 'attention',
    });
    process(ctx, newId, read);
    audit(ctx, actor, 'receive', 'message', newId, file.fileName);
    return newId;
  });
  afterReceive(ctx, id);
  return { id, duplicate: false, status: messageRow(ctx, id).status };
}
function afterReceive(ctx: Ctx, id: number): void {
  ctx.bus.emit('live', { type: 'message', id });
  queueWebhooks(ctx, 'message.received', id);
  wakeQueue(ctx);
}

/** Reads the stored file again, for example after its partner was created. */
export function reprocess(ctx: Ctx, actor: Actor, id: number, partnerId?: number): MessageRow {
  const m = messageRow(ctx, id);
  if (m.direction !== 'in') throw new UserError('not-found', {}, 404);
  const read = readFor(ctx, messageBytes(ctx, m), partnerId ?? m.partner_id ?? undefined);
  ctx.db.tx(() => {
    // Give the call-off before this one its place back, then store this one again.
    ctx.db.run('UPDATE call_off_items SET current = 1 WHERE id IN (SELECT i.previous_id FROM call_off_items i JOIN call_offs c ON c.id = i.call_off_id WHERE c.message_id = ? AND i.current = 1)', id);
    ctx.db.run('DELETE FROM documents WHERE message_id = ?', id);
    ctx.db.run('DELETE FROM call_offs WHERE message_id = ?', id);
    ctx.db.run("DELETE FROM invoices WHERE message_id = ? AND direction = 'in'", id);
    process(ctx, id, read);
    audit(ctx, actor, 'reprocess', 'message', id);
  });
  afterReceive(ctx, id);
  return messageRow(ctx, id);
}
/** After a partner was saved: files that nobody knew before may belong to it. */
export function assignWaiting(ctx: Ctx, actor: Actor): number {
  const waiting = ctx.db.all<{ id: number }>("SELECT id FROM messages WHERE direction = 'in' AND partner_id IS NULL AND archived = 0 ORDER BY id LIMIT 500");
  let n = 0;
  for (const { id } of waiting) {
    const m = messageRow(ctx, id);
    if (readFor(ctx, messageBytes(ctx, m), undefined).partner) { reprocess(ctx, actor, id); n++; }
  }
  return n;
}

function process(ctx: Ctx, id: number, { result, partner }: Read): void {
  const issues: Issue[] = [...result.issues];
  const docs = result.documents;
  if (docs.length > 0 && !partner) issues.push({ severity: 'warning', code: 'doc.unknown-partner', params: { id: docs[0]!.sender ?? '?' } });
  docs.forEach((d, i) => {
    const insert = (kind: string, data: unknown): number => ctx.db.insert('documents', { message_id: id, seq: i, type: d.type, ref: d.ref, kind, data: JSON.stringify(data) });
    for (const b of d.business) {
      const documentId = insert(kindOf(b), b);
      if (b.kind === 'status' || (partner && (b.kind === 'stock' || b.kind === 'remittance' || b.kind === 'order'))) issues.push(...storeReport(ctx, partner, documentId, b));
      if (partner && b.kind === 'schedule') issues.push(...storeSchedule(ctx, partner.id, id, documentId, b));
      if (partner && b.kind === 'invoice') storeIncomingInvoice(ctx, partner.id, id, b);
    }
    if (d.acknowledgement) { insert('acknowledgement', d.acknowledgement); applyAcknowledgement(ctx, id, d.acknowledgement, partner?.id, result.format); }
  });
  const failed = result.format === 'unknown';
  // Small deviations from the format are listed, but nobody has to act on them: real files are full of them.
  const attention = issues.some((i) => i.severity === 'error' || (i.severity === 'warning' && !/^(vda|edi|x12)\./.test(i.code)));
  const first = docs[0];
  ctx.db.update('messages', id, {
    partner_id: partner?.id, charset: result.charset, format: result.format, status: failed ? 'failed' : attention ? 'attention' : 'processed', test: docs.some((d) => d.test),
    types: [...new Set(docs.map((d) => d.type))].join(', '), title: first ? textOf(first.title, 'en') : '', ref: first?.ref, interchange_ref: first?.interchangeRef, sender: first?.sender, recipient: first?.recipient, issues: JSON.stringify(issues),
  });
  // A receipt is never answered with a receipt.
  if (partner?.data.sendContrl && result.format === 'edifact' && !docs.some((d) => d.type === 'CONTRL')) answerWithContrl(ctx, id, partner, result);
  if (partner?.data.sendContrl && result.format === 'x12') answerWith997(ctx, id, partner, result);
}

function answerWithContrl(ctx: Ctx, id: number, partner: Stored<Partner>, result: ReadResult): void {
  if (ctx.db.get("SELECT 1 FROM messages WHERE related_id = ? AND types = 'CONTRL'", id)) return;
  const [ref] = takeNumbers(ctx, `interchange:${partner.id}`);
  const messages = result.interchanges.map((ic) => contrlFor(ic, result.issues));
  const w = writeEdifact(envelopeFor(ctx, partner.data, ref!), messages);
  createOutgoing(ctx, system, { partner, bytes: encodeText(w.text, partner.data.charset ?? 'iso-8859-1').bytes, type: 'CONTRL', title: 'CONTRL', ref: ref!, interchangeRef: ref!, relatedId: id, format: 'edifact' });
}

function answerWith997(ctx: Ctx, id: number, partner: Stored<Partner>, result: ReadResult): void {
  // Our own files can be taken in as well, for example to look at them again.
  const theirs = result.x12.filter((ic) => ic.sender.id !== ownX12Id(company(ctx), partner.data).id);
  const sets = theirs.flatMap((ic) => functionalAckFor(ic, result.issues));
  if (sets.length === 0 || ctx.db.get("SELECT 1 FROM messages WHERE related_id = ? AND types = '997'", id)) return;
  const [ref] = takeNumbers(ctx, `interchange:${partner.id}`); const envelope = x12EnvelopeFor(ctx, partner.data, ref!);
  // The answer comes back to the one who was written to, in the version and with the test flag of the question.
  const test = theirs.some((ic) => ic.test); const version = theirs.flatMap((ic) => ic.groups).find((g) => g.functional !== 'FA')?.version ?? '';
  const w = writeX12({ ...envelope, ackRequested: false, test, ...(/^00[4-9]\d\d0/.test(version) ? { version: version.slice(0, 6) } : {}) }, sets);
  createOutgoing(ctx, system, { partner, bytes: encodeText(w.text, partner.data.charset ?? 'iso-8859-1').bytes, type: '997', title: 'X12 997', ref: ref!, interchangeRef: ref!, relatedId: id, format: 'x12', test, issues: w.issues });
}

/** A receipt of the partner changes the status of what we sent. */
function applyAcknowledgement(ctx: Ctx, id: number, a: Acknowledgement, partnerId: number | undefined, format: string): void {
  const sent = a.kind === 'syntax' && format === 'x12'
    // X12 writes the same number with leading zeros in one place and without them in another.
    ? ctx.db.get<MessageRow>("SELECT * FROM messages WHERE direction = 'out' AND format = 'x12' AND types <> '997' AND ltrim(interchange_ref, '0') = ? AND (partner_id = ? OR ? = 0) ORDER BY id DESC LIMIT 1", a.ref.replace(/^0+/, ''), partnerId, partnerId ?? 0)
    : a.kind === 'syntax'
    ? ctx.db.get<MessageRow>("SELECT * FROM messages WHERE direction = 'out' AND interchange_ref = ? AND (partner_id = ? OR ? = 0) ORDER BY id DESC LIMIT 1", a.ref, partnerId, partnerId ?? 0)
    : ctx.db.get<MessageRow>("SELECT * FROM messages WHERE direction = 'out' AND ref = ? AND (partner_id = ? OR ? = 0) ORDER BY id DESC LIMIT 1", a.ref, partnerId, partnerId ?? 0);
  if (!sent) return;
  ctx.db.update('messages', id, { related_id: sent.id });
  addReceipt(ctx, sent.id, { at: stamp(ctx), kind: a.kind, status: a.status, messageId: id, ...(a.errors.length > 0 ? { text: a.errors.map((e) => `${e.code} ${e.text}`.trim()).join('; ') } : {}) });
}
const statusRank: MessageStatus[] = ['draft', 'held', 'queued', 'sending', 'failed', 'sent', 'delivered', 'accepted', 'rejected'];
export function addReceipt(ctx: Ctx, id: number, r: MessageReceipt): void {
  const m = messageRow(ctx, id);
  const next: MessageStatus = r.status === 'rejected' ? 'rejected' : r.kind === 'transport' ? 'delivered' : r.status === 'accepted' ? 'accepted' : 'delivered';
  ctx.db.update('messages', id, { receipts: JSON.stringify([...(JSON.parse(m.receipts) as MessageReceipt[]), r]), ...(statusRank.indexOf(next) > statusRank.indexOf(m.status) ? { status: next } : {}) });
  ctx.bus.emit('live', { type: 'message', id });
  queueWebhooks(ctx, 'message.status', id);
}
export function setMessageStatus(ctx: Ctx, id: number, status: MessageStatus): void {
  const m = messageRow(ctx, id);
  // A receipt can be faster than the end of our own transfer.
  if (['delivered', 'accepted', 'rejected'].includes(m.status) && status === 'sent') return;
  if (m.status === status) return;
  ctx.db.update('messages', id, { status });
  ctx.bus.emit('live', { type: 'message', id });
  if (status === 'sent' || status === 'failed') queueWebhooks(ctx, 'message.status', id);
}

// ------------------------------------------------------------ outgoing

export interface Outgoing {
  partner: Stored<Partner> | undefined; bytes: Uint8Array; type: string; title: string; ref: string; interchangeRef?: string; relatedId?: number; format: string; /** Default is the setting of the partner. */ test?: boolean; fileName?: string; connectionId?: number; source?: string; issues?: Issue[];
}
export const fillName = (pattern: string, v: Record<string, string>): string => pattern.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? '');
/** Stores a file for sending and puts it into the queue. Without a connection it waits as a draft for a download. */
export function createOutgoing(ctx: Ctx, actor: Actor, o: Outgoing): MessageRow {
  const p = o.partner?.data;
  const connection = rowOf(ctx, 'connections', o.connectionId ?? p?.connectionId);
  const { date, time } = localNow(ctx);
  const [number] = takeNumbers(ctx, 'interchange:file');
  const name = o.fileName ?? fillName(p?.fileName ?? '{type}_{ref}_{date}{time}.edi', { type: o.type, ref: o.ref, date: date.replaceAll('-', ''), time: time.replace(':', ''), number: number!.padStart(5, '0'), partner: p?.name ?? '' });
  const path = storeFile(ctx, o.bytes);
  const queued = connection !== undefined && connection.data.active !== false;
  const id = ctx.db.insert('messages', {
    direction: 'out', created_at: stamp(ctx), source: o.source ?? 'form', connection_id: connection?.id, partner_id: o.partner?.id, file_name: safeFileName(name), file_path: path, size: o.bytes.length, sha256: sha256(o.bytes),
    format: o.format, charset: p?.charset ?? 'iso-8859-1', status: queued ? 'queued' : 'draft', test: o.test ?? p?.test ?? false, types: o.type, title: o.title, ref: o.ref, interchange_ref: o.interchangeRef, related_id: o.relatedId, issues: JSON.stringify(o.issues ?? []),
  });
  if (queued) ctx.db.insert('jobs', { kind: 'send', connection_id: connection.id, message_id: id, status: 'waiting', run_at: stamp(ctx), created_at: stamp(ctx) });
  audit(ctx, actor, 'create', 'message', id, `${o.type} ${o.ref}`);
  ctx.bus.emit('live', { type: 'message', id });
  wakeQueue(ctx);
  return messageRow(ctx, id);
}
/** Sends the same bytes again, or a draft for the first time. */
export function sendAgain(ctx: Ctx, actor: Actor, id: number): MessageRow {
  const m = messageRow(ctx, id);
  if (m.direction !== 'out') throw new UserError('not-found', {}, 404);
  const connection = rowOf(ctx, 'connections', m.connection_id ?? rowOf(ctx, 'partners', m.partner_id ?? undefined)?.data.connectionId);
  if (!connection) throw new UserError('no-connection', {}, 409);
  if (connection.data.active === false) throw new UserError('connection-off', { name: connection.data.name }, 409);
  ctx.db.tx(() => {
    const open = ctx.db.get<{ id: number }>("SELECT id FROM jobs WHERE message_id = ? AND kind = 'send' ORDER BY id DESC LIMIT 1", id);
    // The old job keeps the protocol identity, so the partner can recognise a repetition.
    if (open) ctx.db.update('jobs', open.id, { status: 'waiting', run_at: stamp(ctx), attempts: 0, done_at: null, connection_id: connection.id });
    else ctx.db.insert('jobs', { kind: 'send', connection_id: connection.id, message_id: id, status: 'waiting', run_at: stamp(ctx), created_at: stamp(ctx) });
    ctx.db.update('messages', id, { status: 'queued', connection_id: connection.id });
    audit(ctx, actor, 'send', 'message', id);
  });
  ctx.bus.emit('live', { type: 'message', id });
  wakeQueue(ctx);
  return messageRow(ctx, id);
}

/** Outgoing messages that should have been answered by now. */
export function overdueReceipts(ctx: Ctx): MessageRow[] {
  const minutes = getSetting<{ ackWarnMinutes: number }>(ctx, 'general').ackWarnMinutes;
  const before = new Date(ctx.now().getTime() - minutes * 60_000).toISOString();
  const withReceipt = rowsOf(ctx, 'connections').filter((c) => c.data.kind === 'oftp2' || (c.data.kind === 'as2' && c.data.mdn !== 'none')).map((c) => c.id);
  if (withReceipt.length === 0) return [];
  return ctx.db.all<MessageRow>(`SELECT * FROM messages WHERE direction = 'out' AND archived = 0 AND status = 'sent' AND created_at < ? AND connection_id IN (${withReceipt.map(() => '?').join(', ')}) ORDER BY id DESC LIMIT 50`, before, ...withReceipt);
}

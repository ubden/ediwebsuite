/** Sends and fetches in the background. The state is in the database, so a restart loses nothing. */
import { isAway } from './db.ts';
import { stamp } from './context.ts';
import type { Ctx } from './context.ts';
import { rowOf, rowsOf } from './master.ts';
import type { Connection, Stored } from './master.ts';
import { addReceipt, messageRow, setMessageStatus } from './messages.ts';
import { asTransportError, logStep, openConnection } from './transport/driver.ts';
import type { JobRow, Outcome, Report, TestStep } from './transport/driver.ts';
import { drivers } from './transport/index.ts';

/** Minutes until the next try. After the last one the user has to decide. */
const waits = [1, 2, 5, 10, 20, 30, 60, 60, 120, 240, 480, 720];

interface Queue { wake(): void; stop(): Promise<void>; idle(): Promise<void>; pollNow(id: number): void; rewatch(): void }
const queues = new WeakMap<Ctx, Queue>();
/** Harmless when the queue does not run, as in most tests. */
export const wakeQueue = (ctx: Ctx): void => queues.get(ctx)?.wake();
export const pollNow = (ctx: Ctx, id: number): void => queues.get(ctx)?.pollNow(id);

/**
 * Repeating a refused sign-in can lock the account at the partner. After one refusal nothing is fetched any more
 * until the connection was changed or tested. Files that are sent by hand are still tried.
 */
export const signInRefused = (ctx: Ctx, id: number): boolean => {
  const c = ctx.db.get<{ last_error: string | null }>("SELECT last_error FROM connections WHERE id = ? AND state = 'error' AND last_error_at >= updated_at", id);
  return Boolean(c?.last_error) && ['net.sign-in', 'net.host-key-new', 'net.host-key-changed'].includes((JSON.parse(c!.last_error!) as { code: string }).code);
};

export type WebhookEvent = 'message.received' | 'message.status' | 'shipment.sent';
export function queueWebhooks(ctx: Ctx, event: WebhookEvent, id: number): void {
  for (const c of rowsOf(ctx, 'connections')) {
    if (c.data.kind !== 'webhook' || c.data.active === false || !(c.data.events as string[] | undefined)?.includes(event)) continue;
    if (c.data.partnerId && event !== 'shipment.sent' && messageRow(ctx, id).partner_id !== c.data.partnerId) continue;
    ctx.db.insert('jobs', { kind: 'webhook', connection_id: c.id, status: 'waiting', run_at: stamp(ctx), created_at: stamp(ctx), data: JSON.stringify({ event, id }), message_id: event === 'shipment.sent' ? null : id });
  }
  wakeQueue(ctx);
}

const pollMinutes = (c: Stored<Connection>): number | undefined => {
  const k = c.data.kind;
  if (k === 'folder') return c.data.inDir ? 1 : undefined;
  if (k === 'sftp' || k === 'ftp') return c.data.inDir ? Number(c.data.pollMinutes ?? 10) : undefined;
  if (k === 'email') return c.data.imapHost ? Number(c.data.pollMinutes ?? 5) : undefined;
  if (k === 'oftp2') return c.data.host && Number(c.data.pollMinutes) > 0 ? Number(c.data.pollMinutes) : undefined;
  return undefined;
};

/** Without an address the partner has to call us. Its files wait, and the session it opens takes them (oftp2-store.ts). */
const weCall = (c: Stored<Connection>): boolean => c.data.kind !== 'oftp2' || Boolean(c.data.host);

export function connectionState(ctx: Ctx, id: number, error?: { code: string; detail: string }): void {
  const at = stamp(ctx);
  if (error) ctx.db.update('connections', id, { state: 'error', last_error_at: at, last_error: JSON.stringify(error) });
  else ctx.db.update('connections', id, { state: 'ok', last_ok_at: at, last_error: null });
  ctx.bus.emit('live', { type: 'connection', id });
}

/** Jobs that were finished while their driver was still busy with others. */
const finished = new WeakSet<JobRow>();
/** What the end of a try means for the job and its message. A driver may call it itself, to store the result together with its own notes. */
export function finishJob(ctx: Ctx, job: JobRow, o: Outcome): void {
  const at = stamp(ctx); finished.add(job);
  const status = job.kind === 'send' && job.message_id ? messageRow(ctx, job.message_id).status : undefined;
  // The receipt was faster than the end of our own try, which only looks like a failure.
  if (!o.ok && (status === 'delivered' || status === 'accepted')) o = { ok: true, state: 'sent' };
  ctx.db.tx(() => {
    if (o.ok) {
      ctx.db.update('jobs', job.id, { status: 'done', done_at: at, last_error: null, attempts: job.attempts + 1 });
      if (job.kind === 'send' && job.message_id) {
        setMessageStatus(ctx, job.message_id, 'sent');
        if (o.state === 'delivered') addReceipt(ctx, job.message_id, { at, kind: 'transport', status: 'accepted', ...(o.text ? { text: o.text } : {}) });
      }
      logStep(ctx, job.connection_id, { level: 'info', step: 'file', code: o.state === 'delivered' ? 'delivered' : 'sent', detail: o.text ?? (job.message_id ? messageRow(ctx, job.message_id).file_name : job.data) });
      return;
    }
    const wait = o.retry && status !== 'rejected' ? waits[job.attempts] : undefined;
    ctx.db.update('jobs', job.id, {
      status: wait === undefined ? 'failed' : 'waiting', attempts: job.attempts + 1, last_error: JSON.stringify({ code: o.code, detail: o.detail }), ...(wait === undefined ? { done_at: at } : { run_at: new Date(ctx.now().getTime() + wait * 60_000).toISOString() }),
    });
    // A refusal by the partner says more than "failed".
    if (job.kind === 'send' && job.message_id && status !== 'rejected') setMessageStatus(ctx, job.message_id, wait === undefined ? 'failed' : 'queued');
    logStep(ctx, job.connection_id, { level: wait === undefined ? 'error' : 'warning', step: 'file', code: o.code, detail: o.detail });
  });
  ctx.bus.emit('live', { type: 'job' });
}

export function startQueue(ctx: Ctx): Queue {
  // A job that was running when the program ended starts again with the same identity.
  ctx.db.run("UPDATE jobs SET status = 'waiting' WHERE status = 'running'");
  ctx.db.run("UPDATE messages SET status = 'queued' WHERE status = 'sending'");
  const busy = new Map<number, Promise<void>>(); const forced = new Set<number>(); const watchers = new Map<number, { key: string; stop(): void }>();
  let stopped = false; let soon: NodeJS.Timeout | undefined;
  /** The database could not be reached, so the result of some work may be missing. */
  let away = false;

  async function work(row: Stored<Connection>, poll: boolean): Promise<void> {
    await ctx.secrets.ready;
    const c = openConnection(ctx, row); const driver = drivers[c.kind];
    let problem: { code: string; detail: string } | undefined; let did = false;
    const jobs = weCall(row) ? ctx.db.all<JobRow>("SELECT * FROM jobs WHERE connection_id = ? AND status = 'waiting' AND run_at <= ? ORDER BY id LIMIT 50", c.id, stamp(ctx)) : [];
    if (jobs.length > 0 && driver.send) {
      did = true;
      ctx.db.tx(() => { for (const j of jobs) { ctx.db.update('jobs', j.id, { status: 'running' }); if (j.kind === 'send' && j.message_id) setMessageStatus(ctx, j.message_id, 'sending'); } });
      let results = new Map<number, Outcome>();
      try { results = await driver.send(ctx, c, jobs.map((job) => ({ job, message: job.message_id ? messageRow(ctx, job.message_id) : (undefined as never) }))); }
      catch (e) { const t = asTransportError(e); ctx.log.error(e, `connection ${c.name}`); for (const j of jobs) if (!results.has(j.id)) results.set(j.id, { ok: false, code: t.code, detail: t.message, retry: t.retry }); }
      for (const j of jobs) {
        const o = results.get(j.id) ?? { ok: false as const, code: 'net.failed', detail: 'no result', retry: true };
        if (!o.ok) problem = o;
        if (!finished.has(j)) finishJob(ctx, j, o);
      }
    }
    // An OFTP2 session that sends has also taken what the partner had for us.
    if (poll && driver.poll && !(did && c.kind === 'oftp2') && problem?.code !== 'net.sign-in') {
      did = true;
      try { await driver.poll(ctx, c); } catch (e) { const t = asTransportError(e); problem = { code: t.code, detail: t.message }; logStep(ctx, c.id, { level: 'error', step: 'receive', code: t.code, detail: t.message }); }
    }
    if (did && ctx.db.get('SELECT 1 FROM connections WHERE id = ?', c.id)) connectionState(ctx, c.id, problem);
  }

  /** Only for a while: nobody else must stop because of it. */
  function tick(): void { if (!stopped) try { if (away) release(); look(); } catch (e) { if (!away) ctx.log.error(e, 'queue'); away = true; } }
  /** As after a start: work without a result begins again with the same identity. */
  function release(): void {
    ctx.db.tx(() => {
      for (const j of ctx.db.all<JobRow>("SELECT * FROM jobs WHERE status = 'running'").filter((x) => !busy.has(x.connection_id!))) {
        ctx.db.update('jobs', j.id, { status: 'waiting' }); if (j.message_id) ctx.db.run("UPDATE messages SET status = 'queued' WHERE id = ? AND status = 'sending'", j.message_id);
      }
    });
    away = false;
  }
  function look(): void {
    const now = stamp(ctx);
    const due = new Set(ctx.db.all<{ connection_id: number }>("SELECT DISTINCT connection_id FROM jobs WHERE status = 'waiting' AND run_at <= ?", now).map((r) => r.connection_id));
    for (const row of rowsOf(ctx, 'connections')) {
      if (row.data.active === false || busy.has(row.id)) continue;
      const minutes = pollMinutes(row);
      const next = ctx.db.get<{ next_poll_at: string | null }>('SELECT next_poll_at FROM connections WHERE id = ?', row.id)?.next_poll_at;
      const poll = forced.delete(row.id) || (minutes !== undefined && (!next || next <= now) && !signInRefused(ctx, row.id));
      if (!poll && !(due.has(row.id) && weCall(row))) continue;
      if (poll) ctx.db.update('connections', row.id, { next_poll_at: new Date(ctx.now().getTime() + (minutes ?? 60) * 60_000).toISOString() });
      const p = work(row, poll).catch((e: unknown) => { ctx.log.error(e, 'queue'); if (isAway(e)) away = true; }).finally(() => { busy.delete(row.id); if (!stopped) wake(); });
      busy.set(row.id, p);
    }
  }
  function wake(): void { if (stopped || soon) return; soon = setTimeout(() => { soon = undefined; tick(); }, 20); }
  function rewatch(): void {
    const rows = new Map(rowsOf(ctx, 'connections').filter((c) => c.data.active !== false && drivers[c.data.kind].watch).map((c) => [c.id, c]));
    for (const [id, w] of watchers) if (!rows.has(id) || rows.get(id)!.updated_at !== w.key) { w.stop(); watchers.delete(id); }
    for (const [id, row] of rows) if (!watchers.has(id)) watchers.set(id, { key: row.updated_at, stop: drivers[row.data.kind].watch!(ctx, { id, name: row.data.name, kind: row.data.kind, config: row.data, row }, () => { forced.add(id); wake(); }) });
  }
  const changed = (e: { type: string }): void => { if (e.type === 'connection') rewatch(); };
  ctx.bus.on('live', changed);
  rewatch();
  const timer = setInterval(tick, 5000);
  const queue: Queue = {
    wake, rewatch, pollNow: (id) => { forced.add(id); wake(); },
    async idle() { for (let quiet = 0; quiet < 3;) { await Promise.all(busy.values()); await new Promise((r) => { setTimeout(r, 30); }); quiet = busy.size === 0 && !soon ? quiet + 1 : 0; } },
    async stop() { stopped = true; clearInterval(timer); clearTimeout(soon); ctx.bus.off('live', changed); for (const w of watchers.values()) w.stop(); await Promise.allSettled(busy.values()); queues.delete(ctx); },
  };
  queues.set(ctx, queue);
  wake();
  return queue;
}

/** Runs the test of a connection and collects its steps. */
export async function testConnection(ctx: Ctx, id: number, onStep?: Report): Promise<TestStep[]> {
  await ctx.secrets.ready;
  const row = rowOf(ctx, 'connections', id)!; const c = openConnection(ctx, row); const steps: TestStep[] = [];
  const report: Report = (s) => { steps.push(s); logStep(ctx, id, { level: s.state === 'ok' ? 'info' : s.state, step: s.step, code: s.code, ...(s.detail ? { detail: s.detail } : {}) }); onStep?.(s); };
  try { await drivers[c.kind].test(ctx, c, report); } catch (e) { const t = asTransportError(e); report({ step: 'end', state: 'error', code: t.code, detail: t.message }); }
  // A server nobody has confirmed yet is not a working connection.
  const bad = steps.find((s) => s.state === 'error') ?? steps.find((s) => s.offer);
  connectionState(ctx, id, bad ? { code: bad.code, detail: bad.detail ?? '' } : undefined);
  return steps;
}

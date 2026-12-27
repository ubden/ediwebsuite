/**
 * Instead of packages/server/src/transport/index.ts: a browser cannot reach a partner. Everything around it is real, the
 * queue, the states and the log, and every simulated step says that it is one.
 */
import type { ConnectionKind } from '../../../packages/server/src/forms/index.ts';
import type { Driver, Outcome } from '../../../packages/server/src/transport/driver.ts';

const pause = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
// Codes without a text are shown as they are, and in three languages when they have them.
const code = 'Demo: taklit edildi, bağlantı açılmadı|Demo: simulated, no connection was opened|Demo: simuliert, es wurde keine Verbindung geöffnet';
const encrypted = ['dns', 'tcp', 'tls', 'sign-in', 'file'];
const steps: Record<ConnectionKind, string[]> = { folder: ['config', 'file'], sftp: ['dns', 'tcp', 'sign-in', 'file'], ftp: encrypted, email: ['dns', 'tcp', 'tls', 'sign-in'], webhook: ['dns', 'tcp', 'tls', 'answer'], as2: ['dns', 'tcp', 'tls', 'send', 'receipt'], oftp2: ['dns', 'tcp', 'tls', 'ssid', 'auth'] };

const driver = (kind: ConnectionKind): Driver => ({
  async test(_ctx, _c, report) { for (const step of steps[kind]) { await pause(250); report({ step, state: 'ok', code }); } },
  async send(_ctx, _c, jobs) {
    await pause(900);
    // AS2 and OFTP2 end with a receipt of the partner, and a webhook with an answer.
    const o: Outcome = { ok: true, state: ['as2', 'oftp2', 'webhook'].includes(kind) ? 'delivered' : 'sent', text: 'Demo' };
    return new Map(jobs.map((j) => [j.job.id, o]));
  },
  async poll() { await pause(400); },
});
export const drivers = Object.fromEntries((Object.keys(steps) as ConnectionKind[]).map((k) => [k, driver(k)])) as Record<ConnectionKind, Driver>;

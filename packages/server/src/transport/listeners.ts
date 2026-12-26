/** Ports on which partners reach us: AS2 over HTTP and OFTP2. */
import type { Identity } from '@webedi/protocols';
import { ownIdentity } from '../certificates.ts';
import { getSetting } from '../context.ts';
import type { Ctx } from '../context.ts';
import { checkLate, stopTransfers, strangersOf, tidyTransfers } from './as2-oftp2-common.ts';
import type { Stranger } from './as2-oftp2-common.ts';
import { startAs2 } from './as2-receive.ts';
import { startOftp } from './oftp2-session.ts';

export interface ListenerState {
  kind: 'as2' | 'oftp2'; port: number; tls: boolean; ok: boolean; error?: { code: string; detail: string };
  /** The last callers that no connection fits, newest first. The usual reason is a typing error in an identifier. */
  strangers?: Stranger[];
}
export interface Listeners { state(): ListenerState[]; close(): Promise<void> }
interface Network { as2Listen: boolean; as2Port: number; as2Tls: boolean; oftpListen: boolean; oftpTlsPort: number; oftpPlainPort?: number; certificateId?: number }

/** Connections and certificates are looked up for every message and session, so only a change of the ports needs a new start. */
export async function startListeners(ctx: Ctx): Promise<Listeners> {
  const net = getSetting<Network>(ctx, 'network'); const states: ListenerState[] = []; const closers: (() => Promise<void>)[] = [];
  try { tidyTransfers(ctx); } catch (e) { ctx.log.error(e, 'transfers'); }
  async function start(kind: ListenerState['kind'], port: number, tls: boolean, run: (tls: Identity & { chain: Uint8Array[] } | undefined) => Promise<() => Promise<void>>): Promise<void> {
    const failed = (code: string, detail: string): void => { states.push({ kind, port, tls, ok: false, error: { code, detail } }); ctx.log.warn({ kind, port, detail }, code); };
    try {
      if (tls) await ctx.secrets.ready;
      const own = tls ? ownIdentity(ctx, net.certificateId) : undefined;
      if (tls && !own) return failed('no-certificate', '');
      closers.push(await run(own)); states.push({ kind, port, tls, ok: true });
    } catch (e) { failed('listen-failed', e instanceof Error ? e.message : String(e)); }
  }
  if (net.as2Listen) await start('as2', net.as2Port, net.as2Tls, async (tls) => { const s = await startAs2(ctx, { port: net.as2Port, ...(tls ? { tls } : {}) }); return () => s.close(); });
  const oftp = (port: number, secure: boolean): Promise<void> => start('oftp2', port, secure, async (tls) => { const s = await startOftp(ctx, { port, ...(tls ? { tls } : {}) }); return () => s.close({ graceMs: 3000 }); });
  if (net.oftpListen) await oftp(net.oftpTlsPort, true);
  if (net.oftpListen && net.oftpPlainPort) await oftp(net.oftpPlainPort, false);

  const look = (): void => { try { checkLate(ctx); } catch (e) { ctx.log.error(e, 'receipts'); } };
  look();
  const timer = setInterval(look, 60_000);
  return {
    state: () => states.map((s) => { const strangers = strangersOf(ctx, s.kind === 'as2' ? 'as2.' : 'oftp.'); return { ...s, ...(strangers.length > 0 ? { strangers } : {}) }; }),
    async close() { clearInterval(timer); stopTransfers(ctx); await Promise.all(closers.map((c) => c())); },
  };
}

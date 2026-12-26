/** OFTP2 (RFC 5024): one session carries files and receipts in both directions. */
import { randomUUID } from 'node:crypto';
import { probeOftp } from '@webedi/protocols';
import { getSetting } from '../context.ts';
import { certificateFindings, protocolError, settingsOf } from './as2-oftp2-common.ts';
import { TransportError } from './driver.ts';
import type { Driver, StepState } from './driver.ts';
import { encrypts, signs } from './oftp2-files.ts';
import type { OftpSettings } from './oftp2-files.ts';
import { boundTo, callPartner, clientOptions, failureOf, subjectOf, traceTo } from './oftp2-session.ts';
import { linkOf } from './oftp2-store.ts';

export const oftp2: Driver = {
  async send(ctx, c, jobs) {
    try { return (await callPartner(ctx, c, settingsOf<OftpSettings>(c), jobs.map((x) => x.job))).outcomes; } catch (e) {
      // A certificate that is not chosen. Anything else is a mistake of ours and belongs into the server log.
      if (!(e instanceof TransportError)) throw e;
      return new Map(jobs.map(({ job }) => [job.id, { ok: false, code: e.code, detail: e.message, retry: e.retry }]));
    }
  },
  async poll(ctx, c) {
    const s = settingsOf<OftpSettings>(c);
    if (!s.host) throw new TransportError('net.no-address', c.name, false);
    const { result } = await callPartner(ctx, c, s, []);
    if (result.ok) return;
    const f = failureOf(ctx, result);
    throw new TransportError(f.code, f.detail, f.retry);
  },
  async test(ctx, c, report) {
    const s = settingsOf<OftpSettings>(c);
    const findings = certificateFindings(ctx, { own: signs(s) || s.authentication, partner: encrypts(s) || s.authentication, ownId: s.ownCertificateId, partnerIds: s.partnerCertificateIds });
    if (!s.host && !getSetting<{ oftpListen: boolean }>(ctx, 'network').oftpListen) findings.push({ state: 'warning', code: 'oftp.listener-off', detail: '' });
    for (const f of findings) report({ step: 'config', state: f.state, code: f.code, ...(f.detail ? { detail: f.detail } : {}) });
    if (findings.some((f) => f.state === 'error')) return;
    if (!s.host) { if (findings.length === 0) report({ step: 'config', state: 'ok', code: 'settings-ok' }); return report({ step: 'tcp', state: 'ok', code: 'net.no-address' }); }
    try {
      const sid = randomUUID(); const options = clientOptions(ctx, c, s);
      // Without a store: files of the partner are put off and its receipts stay there, both come with the next real session.
      const { steps, session } = await probeOftp({ ...options, partner: linkOf(ctx, c, sid, [], boundTo(options.tls)), sessionId: sid, onTrace: (e) => { if (e.code === 'command') traceTo(ctx, c.id, e, true); } });
      for (const x of steps) {
        const state: StepState = x.status === 'failed' ? 'error' : x.status === 'warning' ? 'warning' : 'ok';
        if (x.step === 'config' && x.status === 'ok') { if (findings.length === 0) report({ step: 'config', state: 'ok', code: 'settings-ok' }); continue; }
        const detail = x.status === 'failed' ? failureOf(ctx, session).detail : x.detail;
        const foreign = x.step === 'tls' && (x.code === 'tls-untrusted' || x.code === 'tls-host-name') ? session.peerCertificate : null;
        report({
          step: x.step, state, code: `oftp.${x.code}`, ...(foreign ? { detail: subjectOf(foreign), offer: { field: 'peerCertificate', value: Buffer.from(foreign).toString('base64') } } : detail ? { detail } : {}),
        });
      }
    } catch (e) { const t = protocolError('oftp', e); report({ step: 'config', state: 'error', code: t.code, detail: t.message }); }
  },
};

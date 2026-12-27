/** Helpers for setting up: presets, tables from other programs, backup, restart. */
import { z } from 'zod';
import { createBackup, prepareRestore } from '../backup.ts';
import { audit, company, stamp } from '../context.ts';
import { idOf, nothing, values } from '../router.ts';
import type { Router } from '../router.ts';
import { importRows } from '../importRows.ts';
import type { ImportTable } from '../importRows.ts';
import { createPartner, draftFromMessage, progress } from '../onboarding.ts';
import { presets } from '../presets.ts';
import { UserError } from '../texts.ts';

const targets: ImportTable[] = ['partners', 'plants', 'packagings', 'parts'];
const targetOf = (name: string | undefined): ImportTable => { const t = targets.find((x) => x === name); if (!t) throw new UserError('not-found', {}, 404); return t; };

export function setupRoutes(r: Router): void {
  r.get('/api/presets', 'viewer', () => presets);

  r.get('/api/messages/:id/partner-draft', 'operator', ({ ctx, params }) => draftFromMessage(ctx, idOf(params.id)));
  r.post('/api/partners/setup', 'operator', z.object({ partner: values, plants: z.array(values).max(200), parts: z.array(values).max(5000), packagings: z.array(values).max(500).optional(), connection: values.optional() }), ({ ctx, actor, body }) => createPartner(ctx, actor, body));
  r.get('/api/partners/:id/progress', 'viewer', ({ ctx, params }) => progress(ctx, idOf(params.id)));

  // -------------------------------------------------------- tables from other programs
  r.get('/api/import/:table/maps', 'operator', ({ ctx, params }) => ctx.db.all<{ id: number; name: string; data: string }>('SELECT id, name, data FROM import_maps WHERE target = ? ORDER BY name', targetOf(params.table)).map((m) => ({ ...m, data: JSON.parse(m.data) as unknown })));
  r.put('/api/import/:table/maps', 'operator', z.object({ name: z.string().min(1).max(60), data: z.record(z.string().max(60), z.string().max(200)) }), ({ ctx, params, body }) => {
    ctx.db.run('INSERT INTO import_maps (target, name, data) VALUES (?, ?, ?) ON CONFLICT (target, name) DO UPDATE SET data = excluded.data', targetOf(params.table), body.name, JSON.stringify(body.data));
  });
  r.delete('/api/import/:table/maps/:name', 'operator', ({ ctx, params }) => { ctx.db.run('DELETE FROM import_maps WHERE target = ? AND name = ?', targetOf(params.table), params.name); });
  r.post('/api/import/:table', 'operator', z.object({ rows: z.array(z.record(z.string(), z.string().max(4000))).min(1).max(20_000), dryRun: z.boolean(), partnerId: z.number().int().optional() }), ({ ctx, actor, params, body }) => {
    const result = importRows(ctx, actor, targetOf(params.table), body.rows, body.dryRun, body.partnerId);
    if (!body.dryRun) ctx.bus.emit('live', { type: 'master' });
    return result;
  });

  // -------------------------------------------------------- backup
  r.post('/api/backup', 'admin', z.object({ password: z.string().min(10).max(200) }), async ({ ctx, actor, body, reply }) => {
    const stream = await createBackup(ctx, actor, body.password);
    const name = `${(company(ctx).name ?? 'webedi').replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 30)}-${stamp(ctx).slice(0, 10)}.webedi`;
    reply.header('content-type', 'application/octet-stream').header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
    return reply.send(stream);
  });
  r.post('/api/restore', 'admin', nothing, async ({ ctx, actor, req }) => {
    const part = await req.file({ limits: { fileSize: 20 * 1024 ** 3 } });
    const password = part?.fields.password as { value?: unknown } | undefined;
    if (!part || typeof password?.value !== 'string') throw new UserError('backup-password', {}, 422);
    const result = await prepareRestore(ctx, actor, part.file, password.value);
    audit(ctx, actor, 'restore', 'settings', undefined, result.createdAt);
    return { ...result, restart: ctx.restart !== undefined };
  });
  r.post('/api/restart', 'admin', nothing, ({ ctx, actor }) => {
    if (!ctx.restart) throw new UserError('restart-by-hand', {}, 409);
    audit(ctx, actor, 'restart', 'settings');
    // The answer has to leave first.
    setTimeout(() => ctx.restart?.(), 300);
  });
}

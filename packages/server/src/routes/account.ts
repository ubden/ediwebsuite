/** Setup, sign-in, users, settings, master data. */
import { z } from 'zod';
import { checkSetupCode, closeSession, createToken, hasUsers, listUsers, login, openSession, saveUser } from '../auth.ts';
import type { Role } from '../auth.ts';
import { acceptValues, audit, company, defaultRanges, getSetting, hideSecrets, setSetting, stamp, system } from '../context.ts';
import type { Ctx } from '../context.ts';
import { companyForm, forms, userForm } from '../forms/index.ts';
import { cookieName, idOf, nothing, values } from '../router.ts';
import type { Call, Router } from '../router.ts';
import { parseNetwork } from '../lan.ts';
import { deleteRow, needRow, rowsOf, saveRow, shown } from '../master.ts';
import type { MasterTable } from '../master.ts';
import { assignWaiting } from '../messages.ts';
import { loadDemo } from '../demo.ts';
import { UserError, errorText } from '../texts.ts';
import { newerVersion } from '../updates.ts';
import { version } from '../version.ts';

const settingNames = ['company', 'general', 'network', 'print'];
const tables: MasterTable[] = ['partners', 'plants', 'packagings', 'parts', 'connections'];
const tableOf = (name: string | undefined): MasterTable => { const t = tables.find((x) => x === name); if (!t) throw new UserError('not-found', {}, 404); return t; };
const lang = z.enum(['tr', 'en', 'de']);

const from = (c: Call): { ip: string; agent?: string } => ({ ip: c.req.ip, ...(c.req.headers['user-agent'] ? { agent: c.req.headers['user-agent'] } : {}) });
const setCookie = (c: Call, s: { token: string; maxAge: number }): void => {
  c.reply.setCookie(cookieName(c.req), s.token, { path: '/', httpOnly: true, sameSite: 'strict', secure: c.req.protocol === 'https', maxAge: s.maxAge });
};
const state = (ctx: Ctx, user: unknown): object => ({ ...(user && (user as { role?: string }).role === 'admin' && newerVersion(ctx) ? { update: newerVersion(ctx) } : {}), setUp: hasUsers(ctx), ...(ctx.server ? { hosted: true } : {}), version, user: user ?? null, lang: getSetting<{ defaultLang: string }>(ctx, 'general').defaultLang, company: user ? company(ctx).name ?? null : null });

export function accountRoutes(r: Router): void {
  r.get('/api/state', 'public', ({ ctx, user }) => state(ctx, user));
  r.get('/api/forms', 'public', () => forms);
  r.get('/api/devices', 'viewer', ({ ctx }) => ({ urls: ctx.devices?.urls ?? [], certificate: ctx.devices?.root !== undefined }));
  // A phone loads it before it trusts the address, so before anybody signs in. It is no secret: every connection shows it.
  r.get('/api/devices/certificate', 'public', ({ ctx, reply }) => {
    if (!ctx.devices?.root) throw new UserError('not-found', {}, 404);
    return reply.type('application/x-x509-ca-cert').header('content-disposition', 'inline; filename="webedi.crt"').send(Buffer.from(ctx.devices.root.replace(/-----[^-]+-----|\s/g, ''), 'base64'));
  });

  let settingUp = false;
  r.post('/api/setup', 'public', z.object({ user: z.object({ login: z.string(), name: z.string(), password: z.string(), lang }), company: values, demo: z.boolean(), setupCode: z.string().max(100).optional() }), async (c) => {
    const { ctx, body } = c;
    if (hasUsers(ctx) || settingUp) throw new UserError('set-up-done', {}, 409);
    checkSetupCode(ctx, body.setupCode ?? '', c.req.ip);
    settingUp = true;
    try {
      await ctx.secrets.ready;
      const own = acceptValues(ctx, companyForm, body.company);
      acceptValues(ctx, userForm, { ...body.user, role: 'admin' });
      const user = await saveUser(ctx, system, undefined, { ...body.user, role: 'admin', active: true });
      setSetting(ctx, 'company', own);
      setSetting(ctx, 'general', { ...getSetting<Record<string, unknown>>(ctx, 'general'), defaultLang: body.user.lang });
      // The account exists already, so a problem with the sample data must not stop the setup.
      let demoFailed = false;
      if (body.demo) try { ctx.db.tx(() => loadDemo(ctx)); } catch (e) { ctx.log.error(e, 'demo'); demoFailed = true; }
      const s = openSession(ctx, user.id, from(c)); setCookie(c, s);
      return { ...state(ctx, user), demoFailed };
    } finally { settingUp = false; }
  });
  r.post('/api/login', 'public', z.object({ login: z.string().max(100), password: z.string().max(500) }), async (c) => {
    const s = await login(c.ctx, c.body.login, c.body.password, from(c));
    setCookie(c, s);
    return state(c.ctx, s.user);
  });
  r.post('/api/logout', 'public', nothing, (c) => {
    const token = c.req.cookies[cookieName(c.req)];
    if (token) closeSession(c.ctx, token);
    c.reply.clearCookie(cookieName(c.req), { path: '/' });
  });
  r.put('/api/me', 'viewer', z.object({ lang: lang.optional(), password: z.string().min(10).max(200).optional(), oldPassword: z.string().optional() }), async (c) => {
    const { ctx, user, body } = c;
    if (!user) throw new UserError('no-right', {}, 403);
    if (body.password) await login(ctx, user.login, body.oldPassword ?? '', from(c));
    await saveUser(ctx, c.actor, user.id, { ...user, active: true, lang: body.lang ?? user.lang, ...(body.password ? { password: body.password } : {}) });
    if (body.password) setCookie(c, openSession(ctx, user.id, from(c)));
  });

  r.get('/api/users', 'admin', ({ ctx }) => listUsers(ctx));
  const saveUserFrom = (c: Call<Record<string, unknown>>, id?: number): Promise<unknown> => {
    // Passwords go straight to the hash, they are not kept as secrets.
    const v = acceptValues(c.ctx, userForm, { ...c.body, password: undefined }) as { login: string; name: string; role: Role; lang: 'tr' | 'en' | 'de'; active?: boolean };
    const password = typeof c.body.password === 'string' && c.body.password !== '' ? c.body.password : undefined;
    if (password !== undefined && password.length < 10) throw new UserError('invalid', {}, 422, { password: { tr: 'En az 10 karakter.', en: 'At least 10 characters.', de: 'Mindestens 10 Zeichen.' } });
    return saveUser(c.ctx, c.actor, id, { ...v, active: v.active ?? false, ...(password ? { password } : {}) });
  };
  r.post('/api/users', 'admin', values, (c) => saveUserFrom(c));
  r.put('/api/users/:id', 'admin', values, (c) => saveUserFrom(c, idOf(c.params.id)));

  r.get('/api/tokens', 'admin', ({ ctx }) => ctx.db.all('SELECT id, name, role, created_at, last_used_at FROM api_tokens ORDER BY id'));
  r.post('/api/tokens', 'admin', z.object({ name: z.string().min(1).max(60), role: z.enum(['operator', 'viewer']) }), ({ ctx, actor, body }) => createToken(ctx, actor, body.name, body.role));
  r.delete('/api/tokens/:id', 'admin', ({ ctx, actor, params }) => { ctx.db.run('DELETE FROM api_tokens WHERE id = ?', idOf(params.id)); audit(ctx, actor, 'delete', 'api-token', params.id); });

  r.get('/api/settings/:name', 'operator', ({ ctx, params }) => {
    const name = settingNames.find((n) => n === params.name);
    if (!name) throw new UserError('not-found', {}, 404);
    return hideSecrets(forms[name]!, getSetting(ctx, name));
  });
  r.put('/api/settings/:name', 'admin', values, ({ ctx, actor, params, body }) => {
    const name = settingNames.find((n) => n === params.name);
    if (!name) throw new UserError('not-found', {}, 404);
    const next = acceptValues(ctx, forms[name]!, body, getSetting(ctx, name));
    const wrong = name === 'network' ? ((next.allowFrom ?? []) as string[]).find((x) => !parseNetwork(x)) : undefined;
    if (wrong !== undefined) throw new UserError('invalid', {}, 422, { allowFrom: errorText('wrong-network', { value: wrong }) });
    // A switch that was turned off is not in the values, but must not fall back to its default.
    for (const f of forms[name]!.fields) if (f.kind === 'switch' && next[f.name] === undefined) next[f.name] = false;
    setSetting(ctx, name, next);
    audit(ctx, actor, 'change', 'settings', name);
    ctx.bus.emit('live', { type: 'master' });
    return hideSecrets(forms[name]!, next);
  });

  r.get('/api/ranges', 'operator', ({ ctx }) => {
    const stored = ctx.db.all<{ name: string }>('SELECT * FROM ranges ORDER BY name');
    const missing = Object.entries(defaultRanges).filter(([name]) => !stored.some((s) => s.name === name) && !['transmission', 'interchange'].includes(name)).map(([name, d]) => ({ name, prefix: '', next: d.first, ...d, used_year: null }));
    return [...stored, ...missing];
  });
  r.put('/api/ranges/:name', 'admin', z.object({ prefix: z.string().max(10).regex(/^[A-Z0-9-]*$/), next: z.number().int().min(0), first: z.number().int().min(0), last: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), width: z.number().int().min(0).max(20), reset: z.enum(['never', 'yearly']) }), ({ ctx, actor, params, body }) => {
    const name = params.name!;
    if (body.next < body.first || body.next > body.last) throw new UserError('invalid', {}, 422, { next: { tr: `${body.first} ile ${body.last} arasında olmalı.`, en: `Must be between ${body.first} and ${body.last}.`, de: `Muss zwischen ${body.first} und ${body.last} liegen.` } });
    if (name === 'serial') {
      const start = body.prefix.length; const top = ctx.db.all<{ serial: string }>('SELECT serial FROM serials WHERE substr(serial, 1, ?) = ?', start, body.prefix).reduce((n, r) => Math.max(n, Number.parseInt(r.serial.slice(start), 10) || 0), 0);
      if (top > 0 && body.next <= top) throw new UserError('invalid', {}, 422, { next: { tr: `${top} numarasına kadar kullanıldı. Etiket numarası tekrar edemez.`, en: `Numbers up to ${top} are used. A label number must not repeat.`, de: `Bis ${top} sind Nummern vergeben. Eine Etikettnummer darf sich nicht wiederholen.` } });
    }
    ctx.db.run('INSERT INTO ranges (name, prefix, next, first, last, width, reset) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (name) DO UPDATE SET prefix = excluded.prefix, next = excluded.next, first = excluded.first, last = excluded.last, width = excluded.width, reset = excluded.reset',
      name, body.prefix, body.next, body.first, body.last, body.width, body.reset);
    audit(ctx, actor, 'change', 'range', name, JSON.stringify(body));
  });

  r.get('/api/audit', 'admin', ({ ctx, query }) => ctx.db.all('SELECT * FROM audit WHERE (? = \'\' OR user_name LIKE ? OR object LIKE ? OR detail LIKE ?) AND id < ? ORDER BY id DESC LIMIT 100',
    query.q ?? '', `%${query.q ?? ''}%`, `%${query.q ?? ''}%`, `%${query.q ?? ''}%`, Number(query.before) || Number.MAX_SAFE_INTEGER));

  // -------------------------------------------------------- master data
  r.get('/api/master/:table', 'viewer', ({ ctx, params }) => { const t = tableOf(params.table); return rowsOf(ctx, t).map((x) => shown(t, x)); });
  r.get('/api/master/:table/:id', 'viewer', ({ ctx, params }) => { const t = tableOf(params.table); return shown(t, needRow(ctx, t, idOf(params.id))); });
  const save = async (c: Call<Record<string, unknown>>, id?: number): Promise<unknown> => {
    const t = tableOf(c.params.table);
    if (t === 'connections') { if (c.actor.role !== 'admin') throw new UserError('no-right', {}, 403); await c.ctx.secrets.ready; }
    const row = saveRow(c.ctx, c.actor, t, id, c.body);
    const assigned = t === 'partners' ? assignWaiting(c.ctx, c.actor) : 0;
    return { ...shown(t, row), assigned };
  };
  r.post('/api/master/:table', 'operator', values, (c) => save(c));
  r.put('/api/master/:table/:id', 'operator', values, (c) => save(c, idOf(c.params.id)));
  r.delete('/api/master/:table/:id', 'operator', ({ ctx, actor, params }) => {
    const t = tableOf(params.table);
    if (t === 'connections' && actor.role !== 'admin') throw new UserError('no-right', {}, 403);
    deleteRow(ctx, actor, t, idOf(params.id));
  });
  r.get('/api/time', 'viewer', ({ ctx }) => ({ now: stamp(ctx) }));
}

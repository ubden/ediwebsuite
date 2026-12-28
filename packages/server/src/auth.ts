/** Users, sessions, roles and API tokens. */
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { Lang } from '@webedi/core';
import { audit, stamp, system } from './context.ts';
import type { Actor, Ctx } from './context.ts';
import { UserError, errorText } from './texts.ts';

export type Role = 'admin' | 'operator' | 'viewer';
export interface User { id: number; login: string; name: string; role: Role; lang: Lang; active: number; last_login_at: string | null }
const userColumns = 'id, login, name, role, lang, active, last_login_at';
const rank: Record<Role, number> = { viewer: 0, operator: 1, admin: 2 };
export const mayActAs = (have: Role, need: Role): boolean => rank[have] >= rank[need];

const cost = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const derive = (password: string, salt: Buffer): Promise<Buffer> => new Promise((ok, no) => { scrypt(password.normalize('NFKC'), salt, 32, cost, (e, k) => (e ? no(e) : ok(k))); });
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt:15:8:1:${salt.toString('base64')}:${(await derive(password, salt)).toString('base64')}`;
}
async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [, , , , salt, hash] = stored.split(':');
  const expected = Buffer.from(hash ?? '', 'base64');
  const given = await derive(password, Buffer.from(salt ?? '', 'base64'));
  return expected.length === given.length && timingSafeEqual(expected, given);
}
const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

// ------------------------------------------------------------ sessions

const sessionHours = 12;
const attempts = new WeakMap<Ctx, Map<string, { count: number; until: number }>>();
/** Waits longer after each wrong password, per address and per user name. */
function guard(ctx: Ctx, keys: string[]): { failed(): void; passed(): void } {
  let map = attempts.get(ctx);
  if (!map) attempts.set(ctx, (map = new Map()));
  const now = ctx.now().getTime();
  for (const [k, a] of map) if (a.until < now - 3_600_000) map.delete(k);
  const wait = Math.max(0, ...keys.map((k) => (map.get(k)?.until ?? 0) - now));
  if (wait > 0) throw new UserError('slow-down', { seconds: Math.ceil(wait / 1000) }, 429);
  return {
    failed: () => { for (const k of keys) { const count = (map.get(k)?.count ?? 0) + 1; map.set(k, { count, until: count < 5 ? now : now + Math.min(900_000, 2 ** (count - 5) * 5000) }); } },
    passed: () => { for (const k of keys) map.delete(k); },
  };
}

const plainCode = (code: string): Buffer => createHash('sha256').update(code.replace(/[\s-]/g, '').toUpperCase()).digest();
/** On a server everybody who reaches it could make the first account. Only its owner can read the code in the log. */
export function checkSetupCode(ctx: Ctx, given: string, ip: string): void {
  if (!ctx.server) return;
  const g = guard(ctx, [`setup:${ip}`]);
  if (!timingSafeEqual(plainCode(given), plainCode(ctx.server.setupCode))) { g.failed(); throw new UserError('invalid', {}, 422, { setupCode: errorText('setup-code') }); }
  g.passed();
}

export async function login(ctx: Ctx, name: string, password: string, from: { ip: string; agent?: string }): Promise<{ user: User; token: string; maxAge: number }> {
  const g = guard(ctx, [`ip:${from.ip}`, `user:${name.toLowerCase()}`]);
  const row = ctx.db.get<User & { password: string }>(`SELECT ${userColumns}, password FROM users WHERE lower(login) = lower(?)`, name);
  // The same work for unknown names, so that the time does not tell which names exist.
  const ok = await verifyPassword(password, row?.password ?? 'scrypt:15:8:1:AAAAAAAAAAAAAAAAAAAAAA==:AAAA');
  if (!row || !ok || !row.active) { g.failed(); audit(ctx, { ...system, name }, 'login-failed', 'user', row?.id, from.ip); throw new UserError('login', {}, 401); }
  g.passed();
  return { user: publicUser(row), ...openSession(ctx, row.id, from) };
}
const publicUser = ({ id, login: name, name: full, role, lang, active, last_login_at }: User): User => ({ id, login: name, name: full, role, lang, active, last_login_at });

export function openSession(ctx: Ctx, userId: number, from: { ip: string; agent?: string }): { token: string; maxAge: number } {
  const token = randomBytes(32).toString('base64url');
  const at = ctx.now(); const expires = new Date(at.getTime() + sessionHours * 3_600_000).toISOString();
  ctx.db.tx(() => {
    ctx.db.run('DELETE FROM sessions WHERE expires_at < ?', at.toISOString());
    ctx.db.insert('sessions', { token_hash: hashToken(token), user_id: userId, created_at: at.toISOString(), expires_at: expires, ip: from.ip, agent: from.agent?.slice(0, 200) });
    ctx.db.update('users', userId, { last_login_at: at.toISOString() });
  });
  return { token, maxAge: sessionHours * 3600 };
}
/** The user behind a session cookie. The session lives on while it is used. */
export function sessionUser(ctx: Ctx, token: string): User | undefined {
  const hash = hashToken(token); const now = ctx.now();
  const row = ctx.db.get<User & { expires_at: string }>(`SELECT ${userColumns.split(', ').map((c) => `u.${c}`).join(', ')}, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`, hash, now.toISOString());
  if (!row) return undefined;
  if (Date.parse(row.expires_at) - now.getTime() < (sessionHours - 1) * 3_600_000) ctx.db.run('UPDATE sessions SET expires_at = ? WHERE token_hash = ?', new Date(now.getTime() + sessionHours * 3_600_000).toISOString(), hash);
  return publicUser(row);
}
export const closeSession = (ctx: Ctx, token: string): void => { ctx.db.run('DELETE FROM sessions WHERE token_hash = ?', hashToken(token)); };

// ------------------------------------------------------------ users

export const listUsers = (ctx: Ctx): User[] => ctx.db.all<User>(`SELECT ${userColumns} FROM users ORDER BY name`);
export const hasUsers = (ctx: Ctx): boolean => ctx.db.get('SELECT 1 FROM users LIMIT 1') !== undefined;

export async function saveUser(ctx: Ctx, actor: Actor, id: number | undefined, v: { login: string; name: string; role: Role; lang: Lang; active: boolean; password?: string }): Promise<User> {
  const password = v.password ? await hashPassword(v.password) : undefined;
  if (id === undefined && !password) throw new UserError('invalid', {}, 422, { password: { tr: 'Parola gerekli.', en: 'A password is required.', de: 'Ein Passwort ist erforderlich.' } });
  return ctx.db.tx(() => {
    if (ctx.db.get('SELECT 1 FROM users WHERE lower(login) = lower(?) AND id <> ?', v.login, id ?? 0)) throw new UserError('exists', {}, 409);
    const row = { login: v.login, name: v.name, role: v.role, lang: v.lang, active: v.active, ...(password ? { password } : {}) };
    if (id === undefined) id = ctx.db.insert('users', { ...row, created_at: stamp(ctx) });
    else {
      if (ctx.db.update('users', id, row) === 0) throw new UserError('not-found', {}, 404);
      if (password || !v.active) ctx.db.run('DELETE FROM sessions WHERE user_id = ?', id);
    }
    if (!ctx.db.get("SELECT 1 FROM users WHERE role = 'admin' AND active = 1")) throw new UserError('last-admin', {}, 409);
    audit(ctx, actor, 'save', 'user', id, v.login);
    return ctx.db.get<User>(`SELECT ${userColumns} FROM users WHERE id = ?`, id)!;
  });
}

// ------------------------------------------------------------ API tokens

export function createToken(ctx: Ctx, actor: Actor, name: string, role: 'operator' | 'viewer'): { id: number; token: string } {
  const token = `wes_${randomBytes(30).toString('base64url')}`;
  const id = ctx.db.insert('api_tokens', { name, role, token_hash: hashToken(token), created_at: stamp(ctx) });
  audit(ctx, actor, 'create', 'api-token', id, name);
  return { id, token };
}
export function tokenActor(ctx: Ctx, token: string): Actor | undefined {
  const row = ctx.db.get<{ id: number; name: string; role: Role }>('SELECT id, name, role FROM api_tokens WHERE token_hash = ?', hashToken(token));
  if (!row) return undefined;
  ctx.db.run('UPDATE api_tokens SET last_used_at = ? WHERE id = ?', stamp(ctx), row.id);
  return { name: `API ${row.name}`, role: row.role };
}

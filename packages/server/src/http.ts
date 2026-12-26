/** The web server: security checks, sign-in, routes, and the files of the user interface. */
import { existsSync } from 'node:fs';
import type { Socket } from 'node:net';
import { hostname, networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import fastify from 'fastify';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ZodType } from 'zod';
import { mayActAs, sessionUser, tokenActor } from './auth.ts';
import type { Role, User } from './auth.ts';
import { getSetting } from './context.ts';
import type { Actor, Ctx } from './context.ts';
import type { Allowed } from './lan.ts';
import { UserError, errorText } from './texts.ts';
import { registerRoutes } from './routes/index.ts';

/** With the port: cookies are shared by all ports of a host, and two installations must not sign each other out. */
export const cookieName = (req: FastifyRequest): string => `webedi-${req.socket.localPort}`;
const webDir = fileURLToPath(new URL('../../web/dist/', import.meta.url));

export interface Call<B = unknown> { ctx: Ctx; actor: Actor; user?: User; params: Record<string, string>; query: Record<string, string>; body: B; req: FastifyRequest; reply: FastifyReply }
type Handler<B> = (c: Call<B>) => unknown;
type Need = Role | 'public';

/** Short way to declare a route with its role and the shape of its body. */
export class Router {
  readonly app: FastifyInstance; readonly ctx: Ctx;
  constructor(app: FastifyInstance, ctx: Ctx) { this.app = app; this.ctx = ctx; }
  #add(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, need: Need, schema: ZodType | undefined, handler: Handler<never>): void {
    this.app.route({
      method, url,
      handler: async (req, reply) => {
        const { actor, user } = identify(this.ctx, req, need);
        const body = schema ? schema.parse(req.body ?? {}) : req.body;
        const result = await handler({ ctx: this.ctx, actor, ...(user ? { user } : {}), params: req.params as Record<string, string>, query: req.query as Record<string, string>, body: body as never, req, reply });
        return result === undefined && !reply.sent ? reply.code(204).send() : result;
      },
    });
  }
  get(url: string, need: Need, handler: Handler<unknown>): void { this.#add('GET', url, need, undefined, handler as Handler<never>); }
  post<T>(url: string, need: Need, schema: ZodType<T>, handler: Handler<T>): void { this.#add('POST', url, need, schema, handler as Handler<never>); }
  put<T>(url: string, need: Need, schema: ZodType<T>, handler: Handler<T>): void { this.#add('PUT', url, need, schema, handler as Handler<never>); }
  delete(url: string, need: Need, handler: Handler<unknown>): void { this.#add('DELETE', url, need, undefined, handler as Handler<never>); }
}
export const values = z.record(z.string(), z.unknown());
export const nothing = z.unknown();
/** Number in a path. */
export const idOf = (v: string | undefined): number => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new UserError('not-found', {}, 404); return n; };

function identify(ctx: Ctx, req: FastifyRequest, need: Need): { actor: Actor; user?: User } {
  const bearer = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
  if (bearer) {
    const actor = tokenActor(ctx, bearer);
    if (!actor) throw new UserError('signed-out', {}, 401);
    if (need !== 'public' && !mayActAs(actor.role, need)) throw new UserError('no-right', {}, 403);
    return { actor };
  }
  const token = req.cookies[cookieName(req)]; const user = token ? sessionUser(ctx, token) : undefined;
  if (need === 'public') return user ? { user, actor: { name: user.login, userId: user.id, role: user.role } } : { actor: { name: '-', role: 'viewer' } };
  if (!user) throw new UserError('signed-out', {}, 401);
  if (!mayActAs(user.role, need)) throw new UserError('no-right', {}, 403);
  return { user, actor: { name: user.login, userId: user.id, role: user.role } };
}

/** Names this computer may be called by. Anything else is an attack through a foreign DNS name. */
function ownNames(ctx: Ctx, lan: boolean): Set<string> {
  const names = new Set(['localhost', '127.0.0.1', '[::1]']);
  if (lan) {
    names.add(hostname().toLowerCase());
    for (const list of Object.values(networkInterfaces())) for (const a of list ?? []) names.add(a.family === 'IPv6' ? `[${a.address}]` : a.address);
    for (const n of getSetting<{ hostNames?: string[] }>(ctx, 'network').hostNames ?? []) names.add(n.toLowerCase());
  }
  return names;
}
const bareHost = (h: string | undefined): string => (h ?? '').toLowerCase().replace(/:\d+$/, '');

export interface HttpOptions { /** For the office network: who may come in. */ lan?: Allowed; https?: { key: string; cert: string }; logger?: boolean }

export async function createHttp(ctx: Ctx, options: HttpOptions = {}): Promise<FastifyInstance> {
  const maxMb = getSetting<{ maxFileMb: number }>(ctx, 'general').maxFileMb;
  const app = fastify({
    logger: options.logger ? { level: 'warn' } : false, bodyLimit: 20 * 1024 * 1024, trustProxy: false, forceCloseConnections: true,
    ...(options.https ? { https: { ...options.https, minVersion: 'TLSv1.2' as const } } : {}),
  } as object) as unknown as FastifyInstance;
  // Strangers are cut off before the TLS handshake.
  const allowed = options.lan; if (allowed) app.server.prependListener('connection', (s: Socket) => { if (!allowed(s.remoteAddress)) s.destroy(); });
  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: maxMb * 1024 * 1024, files: 200, fields: 20 } });

  const names = ownNames(ctx, options.lan !== undefined);
  app.addHook('onRequest', async (req, reply) => {
    reply.headers({
      'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'SAMEORIGIN', 'cross-origin-opener-policy': 'same-origin', 'permissions-policy': 'camera=(self), microphone=(), geolocation=()',
      'content-security-policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; frame-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'",
    });
    if (req.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
    if (options.lan && !options.lan(req.socket.remoteAddress)) throw new UserError('origin', {}, 403);
    if (!names.has(bareHost(req.headers.host))) throw new UserError('origin', {}, 421);
    if (req.method !== 'GET' && req.method !== 'HEAD' && !req.headers.authorization) {
      const origin = req.headers.origin; const site = req.headers['sec-fetch-site'];
      if ((origin !== undefined && URL.parse(origin)?.host !== req.headers.host) || (site !== undefined && site !== 'same-origin' && site !== 'none')) throw new UserError('origin', {}, 403);
    }
  });

  app.setErrorHandler((e: Error & { statusCode?: number; code?: string }, req, reply) => {
    if (e instanceof UserError) return reply.code(e.status).send({ code: e.code, text: e.text ?? errorText(e.code, e.params), ...(e.fields ? { fields: e.fields } : {}) });
    if (e instanceof z.ZodError) return reply.code(400).send({ code: 'bad-request', text: errorText('bad-request', { detail: e.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') }) });
    if (e.code === 'FST_REQ_FILE_TOO_LARGE') return reply.code(413).send({ code: 'too-large', text: errorText('too-large', { max: maxMb }) });
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ code: 'bad-request', text: errorText('bad-request', { detail: e.message }) });
    ctx.log.error(e, `${req.method} ${req.url}`);
    return reply.code(500).send({ code: 'internal', text: errorText('internal') });
  });

  registerRoutes(new Router(app, ctx));

  if (existsSync(webDir)) {
    await app.register(fastifyStatic, { root: webDir, cacheControl: false, setHeaders: (res, path) => { res.header('cache-control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache'); } });
  }
  app.setNotFoundHandler((req, reply) => {
    if (req.method === 'GET' && !req.url.startsWith('/api/') && !/\.\w{2,5}$/.test(req.url.split('?')[0]!) && existsSync(webDir)) return reply.sendFile('index.html');
    return reply.code(404).send({ code: 'not-found', text: errorText('not-found') });
  });
  return app;
}

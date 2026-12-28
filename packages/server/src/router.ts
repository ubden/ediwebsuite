/** Routes with their role and the shape of their body. Knows nothing about the web server behind them, so that the demo can run them inside a browser. */
import type {} from '@fastify/cookie';
import type {} from '@fastify/multipart';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ZodType } from 'zod';
import { mayActAs, sessionUser, tokenActor } from './auth.ts';
import type { Role, User } from './auth.ts';
import type { Actor, Ctx } from './context.ts';
import { isAway } from './db.ts';
import { UserError, errorText } from './texts.ts';

/** With the port: cookies are shared by all ports of a host, and two installations must not sign each other out. */
export const cookieName = (req: FastifyRequest): string => `webedi-${req.socket.localPort}`;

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

/** What the browser is told about a failure. Undefined when it is not the fault of the request. */
export function answerTo(e: unknown): { status: number; body: object } | undefined {
  if (e instanceof UserError) return { status: e.status, body: { code: e.code, text: e.text ?? errorText(e.code, e.params), ...(e.fields ? { fields: e.fields } : {}) } };
  if (e instanceof z.ZodError) return { status: 400, body: { code: 'bad-request', text: errorText('bad-request', { detail: e.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') }) } };
  if (isAway(e)) return { status: 503, body: { code: 'database-away', text: errorText('database-away') } };
  return undefined;
}

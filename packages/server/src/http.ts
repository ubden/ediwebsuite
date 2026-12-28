/** The web server: security checks, sign-in, routes, and the files of the user interface. */
import { existsSync } from 'node:fs';
import type { Socket } from 'node:net';
import { hostname, networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import { getSetting } from './context.ts';
import type { Ctx } from './context.ts';
import { officeNetwork } from './lan.ts';
import type { Allowed } from './lan.ts';
import { Router, answerTo } from './router.ts';
import { UserError, errorText } from './texts.ts';
import { registerRoutes } from './routes/index.ts';

const webDir = fileURLToPath(new URL('../../web/dist/', import.meta.url));

/** Names this computer may be called by. Anything else is an attack through a foreign DNS name. */
function ownNames(ctx: Ctx, lan: boolean): Set<string> {
  const names = new Set(['localhost', '127.0.0.1', '[::1]']);
  for (const u of ctx.server?.addresses ?? []) names.add(u.hostname);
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
  // Where something in front takes care of https, only that one can tell the address of the caller. It is on this computer or in the same private network.
  const near = officeNetwork();
  const behind = ctx.server?.addresses.some((u) => u.protocol === 'https:') ?? false;
  const app = fastify({
    logger: options.logger ? { level: 'warn' } : false, bodyLimit: 20 * 1024 * 1024, trustProxy: behind ? (address: string, hop: number) => hop === 0 && near(address) : false, forceCloseConnections: true,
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
    const known = answerTo(e); if (known) return reply.code(known.status).send(known.body);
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

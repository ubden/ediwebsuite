/** The server of the program inside the tab: the real routes and rules, answered by a function instead of a port. */
import { root } from './own-files.ts';
import { fontFiles } from '@webedi/label/node';
import * as pdfkit from 'pdfkit';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { createContext } from '../../packages/server/src/context.ts';
import type { LiveEvent, Log } from '../../packages/server/src/context.ts';
import { startQueue } from '../../packages/server/src/queue.ts';
import { Router, answerTo } from '../../packages/server/src/router.ts';
import { registerRoutes } from '../../packages/server/src/routes/index.ts';
import { errorText } from '../../packages/server/src/texts.ts';
import { notHere } from './instead/not-here.ts';
import { Buffer } from './node/buffer.ts';
import { loadSqlite } from './node/sqlite.ts';

interface Route { method: string; url: string; handler: (req: FastifyRequest, reply: FastifyReply) => Promise<unknown> }
export interface Server { handle(request: Request): Promise<Response>; onChange(f: (e: LiveEvent) => void): () => void }

/** Where the fonts of the PDF files are. */
const fonts = import.meta.glob('../../packages/label/fonts/*.ttf', { query: '?url', import: 'default', eager: true }) as Record<string, string>;
/** Only the version of pdfkit for browsers has it, the types describe the one for Node. */
const { registerFile } = pdfkit as unknown as { registerFile(path: string, data: Uint8Array): void };

class Reply {
  status = 200; sent = false; body: unknown; readonly headers = new Headers(); readonly #cookies: Map<string, string>;
  constructor(cookies: Map<string, string>) { this.#cookies = cookies; }
  code(n: number): this { this.status = n; return this; }
  header(name: string, value: string): this { this.headers.set(name, value); return this; }
  send(body?: unknown): this { this.sent = true; this.body = body; return this; }
  setCookie(name: string, value: string): this { this.#cookies.set(name, value); return this; }
  clearCookie(name: string): this { this.#cookies.delete(name); return this; }
}
const wrongAddress = { code: 'not-found', text: errorText('not-found') };
function answer(body: unknown, status: number, headers: Headers): Response {
  if (body === undefined || status === 204) return new Response(null, { status: 204, headers });
  if (body instanceof Uint8Array) return new Response(body as Uint8Array<ArrayBuffer>, { status, headers });
  if (typeof body === 'string') return new Response(body, { status, headers });
  headers.set('content-type', 'application/json; charset=utf-8'); return new Response(JSON.stringify(body), { status, headers });
}

export async function startServer(): Promise<Server> {
  await loadSqlite();
  let pdfReady: Promise<unknown> | undefined;
  /** The fonts are only fetched for the first PDF. */
  const pdf = (): Promise<unknown> => (pdfReady ??= Promise.all(Object.values(fontFiles).map(async (path) => {
    registerFile(path, new Uint8Array(await (await fetch(fonts[path.replace(root, '../../')]!)).arrayBuffer()));
  })).catch((e: unknown) => { pdfReady = undefined; throw e; }));

  const log: Log = { info: () => undefined, warn: (o, m) => console.warn(m, o), error: (o, m) => console.error(m, o) };
  const ctx = createContext({ dataDir: '/data', log });
  const routes: (Route & { path: RegExp; names: string[] })[] = []; const cookies = new Map<string, string>();
  registerRoutes(new Router({
    route: (r: Route) => { const names: string[] = []; routes.push({ ...r, names, path: new RegExp(`^${r.url.replace(/:(\w+)/g, (_, n: string) => { names.push(n); return '([^/]+)'; })}$`) }); },
    addContentTypeParser: () => undefined,
  } as never, ctx));
  // An address without a parameter wins, as in the real server.
  routes.sort((a, b) => a.names.length - b.names.length);
  startQueue(ctx);

  return {
    async handle(request) {
      const url = new URL(request.url); const reply = new Reply(cookies);
      const route = routes.find((r) => r.method === request.method && r.path.test(url.pathname));
      if (!route) return answer(wrongAddress, 404, reply.headers);
      try {
        const type = request.headers.get('content-type') ?? ''; const form = type.startsWith('multipart/form-data') ? await request.formData() : undefined;
        const body: unknown = form || request.method === 'GET' ? undefined : type.startsWith('application/json') ? await request.json() : Buffer.from(await request.arrayBuffer());
        const found = route.path.exec(url.pathname)!;
        const req = {
          ip: '127.0.0.1', protocol: 'https', socket: {}, headers: Object.fromEntries(request.headers), cookies: Object.fromEntries(cookies), body,
          params: Object.fromEntries(route.names.map((n, i) => [n, decodeURIComponent(found[i + 1]!)])), query: Object.fromEntries(url.searchParams),
          isMultipart: () => form !== undefined,
          async* files() { for (const f of form?.values() ?? []) if (f instanceof File) yield { filename: f.name, toBuffer: async () => Buffer.from(await f.arrayBuffer()) }; },
          // Only a backup comes in this way.
          file: () => Promise.reject(notHere()),
        };
        if (/\/pdf\/|\/labels\/print$/.test(url.pathname)) await pdf();
        const result = await route.handler(req as never, reply as never);
        return answer(result === reply ? reply.body : result, reply.status, reply.headers);
      } catch (e) {
        const known = answerTo(e); if (known) return answer(known.body, known.status, new Headers());
        log.error(e, `${request.method} ${url.pathname}`); return answer({ code: 'internal', text: errorText('internal') }, 500, new Headers());
      }
    },
    onChange(f) { ctx.bus.on('live', f); return () => { ctx.bus.off('live', f); }; },
  };
}

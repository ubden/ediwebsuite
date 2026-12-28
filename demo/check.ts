/**
 * Runs the server of the demo without a browser, as it is built for one: `node check.ts`. Goes once through what a visitor
 * would do, so that a change of the program that breaks the demo is noticed before it is published.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import type { Server } from './src/server.ts';
import { inBrowser } from './vite.config.ts';

const here = fileURLToPath(new URL('.', import.meta.url)); const out = mkdtempSync(join(tmpdir(), 'webedi-demo-'));
try {
  await build({ configFile: false, root: here, logLevel: 'error', publicDir: false, plugins: [inBrowser()], build: { outDir: out, emptyOutDir: true, minify: false, target: 'es2023', lib: { entry: 'src/server.ts', formats: ['es'], fileName: () => 'server.mjs' } } });
  const code = readFileSync(join(out, 'server.mjs'), 'utf8');
  assert.deepEqual([...new Set(code.match(/__vite-browser-external|from ["']node:\w+["']/g))], [], 'a module of Node has no stand-in');

  // SQLite looks for storage that only a browser has and that the demo does not use.
  const { warn } = console; console.warn = (...a: unknown[]) => { if (!String(a[0]).startsWith('Ignoring inability')) warn(...a); };
  const { startServer } = (await import(pathToFileURL(join(out, 'server.mjs')).href)) as { startServer(): Promise<Server> };
  const server = await startServer(); const events: string[] = []; server.onChange((e) => events.push(e.type));
  const ask = (path: string, method = 'GET', body?: unknown): Promise<Response> => server.handle(new Request(`https://demo.test${path}`, { method, ...(body === undefined ? {} : body instanceof FormData ? { body } : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) }));
  async function json<T = Record<string, unknown>>(path: string, method?: string, body?: unknown): Promise<T> { const r = await ask(path, method, body); assert.ok(r.ok, `${method ?? 'GET'} ${path}: ${r.status} ${r.ok ? '' : await r.text()}`); return (r.status === 204 ? undefined : await r.json()) as T; }
  const refused = async (status: number, path: string, method?: string, body?: unknown): Promise<string> => { const r = await ask(path, method, body); assert.equal(r.status, status, path); return ((await r.json()) as { code: string }).code; };
  const start = async (path: string, method?: string, body?: unknown): Promise<string> => { const r = await ask(path, method, body); assert.equal(r.status, 200, path); return Buffer.from(await r.arrayBuffer()).toString('latin1'); };

  assert.equal(await refused(401, '/api/today'), 'signed-out');
  const made = await json<{ demoFailed: boolean; version: string }>('/api/setup', 'POST', { user: { login: 'demo', name: 'Demo', password: 'webedi-demo', lang: 'en' }, company: { name: 'Demo', city: 'Bursa', country: 'TR', vatId: 'TR1234567890' }, demo: true });
  assert.equal(made.demoFailed, false); assert.match(made.version, /^\d+\.\d+\.\d+$/);
  assert.equal((await json<{ items: unknown[] }>('/api/messages')).items.length, 7);
  const [truck] = await json<{ id: number }[]>('/api/shipments'); assert.equal((await json<{ events: unknown[] }>(`/api/shipments/${truck!.id}`)).events.length, 3);

  const form = new FormData(); form.append('file', new File([readFileSync(new URL('../samples/edifact/delfor-d04a.edi', import.meta.url))], 'çağrı.edi'));
  const [taken] = await json<{ id: number; fileName: string }[]>('/api/messages', 'POST', form); assert.equal(taken!.fileName, 'çağrı.edi');
  assert.match(await start(`/api/messages/${taken!.id}/content?download=1`), /^UNA:\+\.\? '/);

  const [position] = await json<{ itemId: number }[]>('/api/call-offs'); const { ids } = await json<{ ids: number[] }>('/api/shipments', 'POST', { lines: [{ itemId: position!.itemId, quantity: 960 }] }); const id = ids[0]!;
  assert.match(await start(`/api/shipments/${id}/pdf/delivery-note?lang=de`), /^%PDF-/);
  assert.match(await start('/api/labels/print', 'POST', { shipmentId: id, target: 'pdf' }), /^%PDF-/);
  assert.match(await start('/api/labels/print', 'POST', { shipmentId: id, target: 'zpl', dpi: 203 }), /\^XA/);
  await json(`/api/shipments/${id}/send`, 'POST', {});
  const invoice = await json<{ id: number }>('/api/invoices', 'POST', { shipmentIds: [id] }); await json(`/api/invoices/${invoice.id}/send`, 'POST', {});
  const sent = async (): Promise<string[]> => (await json<{ items: { status: string }[] }>('/api/messages?direction=out')).items.map((m) => m.status);
  for (let i = 0; i < 40 && (await sent()).some((s) => s !== 'sent'); i++) await new Promise((r) => { setTimeout(r, 200); });
  assert.deepEqual(await sent(), ['sent', 'sent', 'sent']);

  const steps = await json<{ state: string; text: { en: string } }[]>('/api/connections/1/test', 'POST', {}); assert.ok(steps.length > 0 && steps.every((s) => s.state === 'ok' && s.text.en.startsWith('Demo: simulated')));
  assert.equal(await refused(409, '/api/backup', 'POST', { password: 'long enough' }), 'demo');
  assert.equal(await refused(409, '/api/certificates/generate', 'POST', { name: 'x', commonName: 'x', years: 1, dnsNames: [], keyBits: 2048 }), 'demo');
  assert.equal(await refused(404, '/api/nothing'), 'not-found');
  for (const name of ['license', 'notice', 'third-party', 'terms-tr', 'terms-en', 'terms-de']) assert.ok((await json<{ text: string }>(`/api/legal/${name}`)).text.length > 300, name);
  assert.ok(['message', 'job', 'shipment', 'invoice', 'call-off'].every((t) => events.includes(t)), String(events));
  console.log('The demo works.');
} finally { rmSync(out, { recursive: true, force: true }); }
// The queue of the server keeps running, as it does in the tab.
process.exit(process.exitCode ?? 0);

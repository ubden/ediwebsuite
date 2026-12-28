/**
 * Tries the installed app in a real Chrome or Edge: `node scripts/test/pwa.mjs http://localhost:4170`, after `smoke.mjs first` has made its account there.
 * Can it be installed, does a shared file arrive, what appears while the server is away, and does the device keep anything it should not?
 * The browser goes through a port of this script, which can be closed, so the server itself is left alone. CHROME names another browser.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const target = new URL(process.argv[2]); const user = { login: 'smoke', password: 'only-for-this-test' };
const browser = [process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/chromium', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((f) => f && existsSync(f));
assert.ok(browser, 'No Chrome found');
const until = async (what, test, seconds = 15) => { const end = Date.now() + seconds * 1000; for (;;) { const r = await Promise.resolve().then(test).catch(() => undefined); if (r) return r; assert.ok(Date.now() < end, `Waited in vain: ${what}`); await new Promise((f) => { setTimeout(f, 100); }); } };

const open = new Set(); let away = false;
const way = createServer((a) => {
  if (away) { a.destroy(); return; }
  const b = connect(Number(target.port || 80), target.hostname); for (const s of [a, b]) { open.add(s); s.on('close', () => { open.delete(s); a.destroy(); b.destroy(); }).on('error', () => undefined); }
  a.pipe(b).pipe(a);
});
await new Promise((f) => { way.listen(0, '127.0.0.1', f); });
const cut = (v) => { away = v; if (v) for (const s of open) s.destroy(); };
const base = `http://localhost:${way.address().port}`;

const profile = mkdtempSync(join(tmpdir(), 'webedi-pwa-'));
const process_ = spawn(browser, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });
try {
  const port = await until('the browser', () => readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
  const page = await until('a page', async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === 'page'));
  const socket = new WebSocket(page.webSocketDebuggerUrl); await new Promise((f) => { socket.onopen = f; });
  let id = 0; const waiting = new Map(); socket.onmessage = (m) => { const d = JSON.parse(m.data); const w = waiting.get(d.id); if (w) { waiting.delete(d.id); if (d.error) w.no(new Error(d.error.message)); else w.yes(d.result); } };
  const send = (method, params = {}) => new Promise((yes, no) => { waiting.set(++id, { yes, no }); socket.send(JSON.stringify({ id, method, params })); });
  const run = async (code) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
  const text = () => run('return document.body.innerText'); const go = (path) => send('Page.navigate', { url: base + path });
  await send('Page.enable');

  await go('/'); await until('the service worker', () => run("return navigator.serviceWorker.controller?.state === 'activated'"));
  const { url, errors } = await send('Page.getAppManifest'); assert.match(url, /app\.\w\w\.webmanifest$/); assert.deepEqual(errors, []);
  const { installabilityErrors } = await send('Page.getInstallabilityErrors'); assert.deepEqual(installabilityErrors, []);

  assert.equal(await run(`const r = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '${JSON.stringify(user)}' }); return r.status`), 200);
  await go('/'); await until('the bar at the bottom', () => run("return document.querySelectorAll('nav').length === 2 && document.querySelectorAll('nav')[1].offsetHeight > 40"));

  // As Android hands over a file from another app. The names of EDI files are not always plain letters.
  const file = readFileSync(new URL('../../samples/vda/4905-call-off.vda', import.meta.url)).toString('base64');
  await run(`const form = document.createElement('form'); form.method = 'POST'; form.action = '/read'; form.enctype = 'multipart/form-data'; const input = document.createElement('input'); input.type = 'file'; input.name = 'file';
    const list = new DataTransfer(); list.items.add(new File([Uint8Array.from(atob('${file}'), (c) => c.charCodeAt(0))], 'Çağrı 1.vda')); input.files = list.files; form.append(input); document.body.append(form); setTimeout(() => form.submit());`);
  await until('the shared file', async () => (await text()).includes('Çağrı 1.vda') && (await text()).includes('4905'));
  assert.equal(await run('return location.pathname + location.search'), '/read');

  // Only the program stays on the device.
  const kept = await run('const all = []; for (const n of await caches.keys()) for (const r of await (await caches.open(n)).keys()) all.push(new URL(r.url).pathname); return all');
  assert.ok(kept.length > 5 && kept.every((p) => p === '/' || p === '/icon.svg' || p.startsWith('/assets/')), kept.join(' '));

  cut(true); await go('/messages'); await until('the message that the server is away', async () => /WebEDI'ye ulaşılamıyor|WebEDI cannot be reached|WebEDI ist nicht erreichbar/.test(await text()));
  cut(false); await until('the way back without a hand', () => run("return location.pathname === '/messages' && document.querySelector('table') !== null"));

  // The app on an iPhone: a file goes to the menu of the phone, because a page that shows it would have no way back.
  await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148' });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "Object.defineProperty(navigator, 'standalone', { value: true }); navigator.canShare = () => true; let first = true; navigator.share = async ({ files }) => { if (first) { first = false; throw new DOMException('', 'NotAllowedError'); } window.shared = [files[0].name, files[0].size]; };" });
  await go('/messages/1'); const button = (what) => `[...document.querySelectorAll('a, button')].find((x) => ${what})`;
  await until('the link to the file', () => run(`const a = ${button("x.getAttribute('href')?.includes('download=1')")}; a?.click(); return Boolean(a)`));
  await until('the question to touch again', () => run(`const b = ${button("/^(Aç|Open|Öffnen)$/.test(x.textContent)")}; b?.click(); return Boolean(b)`));
  const [name, size] = await until('the menu of the phone', () => run('return window.shared')); assert.ok(name.includes('.') && size > 100, `${name} ${size}`); assert.equal(await run('return location.pathname'), '/messages/1');
  console.log(`installable, shared file read, ${kept.length} files kept, away and back`);
  socket.close();
} finally {
  const gone = new Promise((f) => { process_.once('exit', f); }); process_.kill(); await gone; cut(true); way.close();
  rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
}

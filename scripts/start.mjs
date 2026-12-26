// Prepares the program when needed (packages, user interface), starts it, and puts updates in place. Plain JavaScript, so that an old Node can at least say what is wrong.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)); const args = process.argv.slice(2);
const lang = ['tr', 'de'].find((l) => Intl.DateTimeFormat().resolvedOptions().locale.startsWith(l)) ?? 'en';
const say = (tr, en, de) => console.log({ tr, en, de }[lang]);
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 24 || (major === 24 && minor < 15)) {
  say(`Node.js 24.15 ya da yenisi gerekiyor, bu bilgisayarda ${process.versions.node} var. https://nodejs.org`, `Node.js 24.15 or newer is needed, this computer has ${process.versions.node}. https://nodejs.org`, `Node.js 24.15 oder neuer wird benötigt, dieser Computer hat ${process.versions.node}. https://nodejs.org`);
  process.exit(1);
}
if (args.includes('--version')) { console.log(version); process.exit(0); }
if (args.includes('--help')) {
  console.log('start [--no-browser] [--prepare] [--version]\n\n  --no-browser  do not open the browser\n  --prepare     install and build only, do not start\n  --version     show the version\n\nWEBEDI_DATA  folder for the data (default: data)\nWEBEDI_PORT  port of the user interface (default: 4170)\nWEBEDI_NO_BROWSER=1  same as --no-browser\nWEBEDI_UPDATE_API  another address than https://api.github.com to look for updates');
  process.exit(0);
}
// Only after the check above: these need a new Node.
const { applyUpdate, finishUpdate, rollBack, updateState } = await import('./swap.mjs'); const { build, isBuilt, lockHash } = await import('./build.mjs');

const run = (command, list, options = {}) => (spawnSync(command, list, { cwd: root, stdio: 'inherit', ...options }).status ?? 1);
const failed = (code) => { say('Hazırlık tamamlanamadı. Yukarıdaki iletiye bakın. İnternet bağlantısı gerekebilir.', 'The preparation failed. See the message above. An internet connection may be needed.', 'Die Vorbereitung ist fehlgeschlagen. Siehe Meldung oben. Eventuell wird eine Internetverbindung benötigt.'); process.exit(code || 1); };

function prepare() {
  // Packages: only when package-lock.json names others.
  const lock = lockHash(root); const stamp = join(root, 'node_modules', '.webedi-lock');
  if (!existsSync(stamp) || readFileSync(stamp, 'utf8') !== lock) {
    say('Gerekli paketler kuruluyor, ilk seferde bir iki dakika sürebilir…', 'Installing the packages, this can take a minute or two the first time…', 'Die Pakete werden installiert, beim ersten Mal kann das ein bis zwei Minuten dauern…');
    const here = dirname(process.execPath); const npm = [join(here, 'node_modules/npm/bin/npm-cli.js'), join(here, '../lib/node_modules/npm/bin/npm-cli.js')].find(existsSync);
    const list = ['ci', '--no-audit', '--no-fund', '--ignore-scripts', '--loglevel=error'];
    const code = npm ? run(process.execPath, [npm, ...list]) : run('npm', list, { shell: process.platform === 'win32' }); if (code !== 0) failed(code);
    writeFileSync(stamp, lock);
  }
  // User interface: only when it was built from other sources. A released version brings it along.
  if (!isBuilt(root)) {
    say('Arayüz hazırlanıyor…', 'Preparing the user interface…', 'Die Oberfläche wird vorbereitet…');
    const code = build(root); if (code !== 0) failed(code);
  }
}

let opened = false;
const open = (url) => {
  if (opened) return; opened = true;
  if (args.includes('--no-browser') || process.env.WEBEDI_NO_BROWSER) return;
  const [command, list] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(command, list, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
};
let child; let stopping = false;
const start = (list, env) => { child = spawn(process.execPath, list, { cwd: root, stdio: ['inherit', 'inherit', 'inherit', 'ipc'], env: { ...process.env, ...env } }); return child; };

/** The server ends with this code when an update is ready in `.update/next`. */
const updateCode = 10;
function launch() {
  let shown = false;
  const server = start(['--use-system-ca', join(root, 'packages/server/src/main.ts')], { WEBEDI_LAUNCHER: '1' });
  server.on('message', (m) => {
    if (!m.url || shown) return;
    shown = true; console.log(`\nWebEDI Suite ${version}  ·  Powered by Ubden®  ·  https://www.ubden.com`);
    say(`WebEDI hazır: ${m.url}  (kapatmak için Ctrl+C)`, `WebEDI is ready: ${m.url}  (Ctrl+C to stop)`, `WebEDI ist bereit: ${m.url}  (Beenden mit Strg+C)`);
    process.send?.({ url: m.url }); open(m.url);
  });
  server.on('exit', async (code) => {
    if (code === updateCode && !stopping) {
      say('Güncelleme yerine konuyor…', 'Putting the update in place…', 'Das Update wird eingespielt…');
      try { applyUpdate(root); } catch (e) { console.error(e); rollBack(root, e.message); return launch(); }
      return supervise();
    }
    if (code === 3) {
      // The port is taken. Most often the program is simply running already.
      const url = `http://localhost:${process.env.WEBEDI_PORT || 4170}/`;
      const mine = await fetch(`${url}api/state`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json()).then((s) => typeof s.version === 'string', () => false);
      if (mine) { say(`WebEDI zaten çalışıyor: ${url}`, `WebEDI is already running: ${url}`, `WebEDI läuft bereits: ${url}`); open(url); process.exit(0); }
    }
    process.exit(code ?? 0);
  });
}

/** Starts the new version with its own start script, and goes back to the old one when it does not come up. */
function supervise() {
  let up = false; const next = start([join(root, 'scripts/start.mjs'), '--no-browser'], { WEBEDI_UPDATING: '1' });
  const late = setTimeout(() => { if (next.connected) next.send('stop'); setTimeout(() => next.kill('SIGKILL'), 15_000).unref(); }, 15 * 60_000);
  next.on('message', (m) => { if (m.url && !up) { up = true; clearTimeout(late); finishUpdate(root); process.send?.(m); open(m.url); } });
  next.on('exit', (code) => {
    clearTimeout(late);
    // Stopped by the user: the next start looks after it.
    if (up || stopping) process.exit(code ?? 0);
    say('Yeni sürüm açılmadı, önceki sürüme dönülüyor…', 'The new version did not start, going back to the one before…', 'Die neue Version startet nicht, zurück zur vorherigen…');
    rollBack(root, `The new version ended with code ${code} before it was ready`); prepare(); launch();
  });
}

// Ctrl+C reaches all processes in a terminal. A service manager only tells this one, and a start script above sends a message.
const stop = () => { stopping = true; if (child?.connected) child.send('stop'); else if (!child) process.exit(0); };
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, stop);
process.on('message', (m) => { if (m === 'stop') stop(); }).on('disconnect', stop);

const pending = process.env.WEBEDI_UPDATING ? undefined : updateState(root); delete process.env.WEBEDI_UPDATING;
if (pending === 'moving') { say('Yarım kalan güncelleme geri alınıyor…', 'Taking back an interrupted update…', 'Ein unterbrochenes Update wird zurückgenommen…'); rollBack(root, 'The update was interrupted'); }
if (pending === 'starting' && !args.includes('--prepare')) supervise();
else { prepare(); if (args.includes('--prepare')) process.exit(0); launch(); }

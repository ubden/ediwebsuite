/**
 * Service worker: opens the program from the device when the server does not answer, so that a clear message appears instead of
 * the error page of the browser. Only the program itself is kept, never an answer of the server: partners, messages and labels stay there.
 * While building, pwa.ts puts in the list of files and a version.
 */
const files = ['/']; const kept = 'webedi-' + '0'; const shared = 'webedi-shared';

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(kept).then((c) => c.addAll(files.map((f) => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith('webedi-') && name !== kept && name !== shared) await caches.delete(name);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (e) => {
  const { request } = e; const { origin, pathname } = new URL(request.url);
  if (origin !== self.location.origin || pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') e.respondWith(request.method === 'POST' && pathname === '/read' ? take(request) : page(request));
  // Their names change with their content.
  else if (request.method === 'GET' && pathname.startsWith('/assets/') && files.includes(pathname)) e.respondWith(caches.match(pathname, { cacheName: kept }).then((r) => r ?? fetch(request)));
});

/** The server first, so that a new version is there at once. */
async function page(request) {
  let answer;
  try { answer = await Promise.race([fetch(request), new Promise((_, no) => { setTimeout(no, 6000); })]); } catch { /* not reachable */ }
  // 502 to 504 come from a web server in front, when the program behind it is away.
  if (answer && (answer.status < 502 || answer.status > 504)) return answer;
  return (await caches.match('/', { cacheName: kept })) ?? answer ?? Response.error();
}

/** Files shared from another app wait here until the page takes them (files.ts). Nothing goes to the server before the user says so. */
async function take(request) {
  await caches.delete(shared); const c = await caches.open(shared); let n = 0;
  for (const f of (await request.formData()).getAll('file')) if (typeof f !== 'string') await c.put(`/shared/${n++}`, new Response(f, { headers: { 'x-name': encodeURIComponent(f.name) } }));
  return Response.redirect('/read?shared', 303);
}

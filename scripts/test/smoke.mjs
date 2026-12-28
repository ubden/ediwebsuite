/**
 * Goes once through a running installation from outside: `node scripts/test/smoke.mjs first http://localhost:4170 ABCD-2345`,
 * and after a restart or an update `node scripts/test/smoke.mjs again http://localhost:4170`. The workflow Docker uses it for the image.
 * Without the setup code at the end it expects the installation on a computer (start.bat, start.sh).
 * It makes the first account and sample data, so it is only for an installation that is thrown away afterwards.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const [step, base, code] = process.argv.slice(2); const user = { login: 'smoke', password: 'only-for-this-test' }; let cookie = '';
const ask = async (method, path, body, status = 200) => {
  const json = body !== undefined && !(body instanceof FormData);
  const r = await fetch(base + path, { method, headers: { ...(cookie ? { cookie } : {}), ...(json ? { 'content-type': 'application/json' } : {}), ...(method === 'GET' ? {} : { origin: new URL(base).origin }) }, body: json ? JSON.stringify(body) : body });
  const set = r.headers.getSetCookie()[0]; if (set) cookie = set.split(';')[0];
  const bytes = Buffer.from(await r.arrayBuffer()); assert.equal(r.status, status, `${method} ${path}: ${r.status} ${bytes.toString('utf8', 0, 300)}`);
  return { headers: r.headers, bytes, set, json: () => JSON.parse(bytes.toString()) };
};
const form = (name, bytes) => { const f = new FormData(); f.append('file', new Blob([bytes]), name); return f; };

assert.match((await ask('GET', '/')).bytes.toString(), /<title>/); assert.match((await ask('GET', '/api/legal/terms-tr')).bytes.toString(), /WebEDI/);
const state = (await ask('GET', '/api/state')).json(); assert.equal(state.setUp, step !== 'first');
if (step === 'first') {
  assert.equal(state.hosted === true, code !== undefined);
  const setup = { user: { ...user, name: 'Smoke', lang: 'tr' }, company: { name: 'Smoke Metal', duns: '123456789' }, demo: true };
  if (code) await ask('POST', '/api/setup', setup, 422);
  const made = await ask('POST', '/api/setup', { ...setup, setupCode: code }); assert.equal(made.json().demoFailed, false); assert.equal(/; Secure/i.test(made.set), base.startsWith('https:'));
  await ask('POST', '/api/messages', form('4905.vda', readFileSync(new URL('../../samples/vda/4905-call-off.vda', import.meta.url))));
  const [shipment] = (await ask('GET', '/api/shipments')).json(); const pdf = (await ask('GET', `/api/shipments/${shipment.id}/pdf/note?lang=tr`)).bytes; assert.equal(pdf.toString('latin1', 0, 5), '%PDF-');
} else await ask('POST', '/api/login', { login: user.login.toUpperCase(), password: user.password });
const { total } = (await ask('GET', '/api/messages')).json(); assert.ok(total >= 6, `${total} messages`);
assert.ok((await ask('GET', '/api/today')).json().due.length > 0); assert.ok((await ask('GET', '/api/messages?q=4905')).json().total > 0);
if (state.hosted) assert.equal((await ask('GET', '/api/update')).json().by, 'docker');
const backup = (await ask('POST', '/api/backup', { password: 'only-for-this-test' })).bytes; assert.ok(backup.length > 20_000 && backup[0] === 0x1f, 'the backup');
console.log(`${step}: ${total} messages, backup of ${Math.round(backup.length / 1024)} KB`);

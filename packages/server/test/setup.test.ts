import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { checkForm, scheduleToVda4905, writeVda } from '@webedi/core';
import type { DemandSchedule, ScheduleItem } from '@webedi/core';
import { startApp } from '../src/app.ts';
import { nightly } from '../src/backup.ts';
import { forms } from '../src/forms/index.ts';
import { readNumber } from '../src/importRows.ts';
import { presets } from '../src/presets.ts';
import { client, password, world } from './helpers.ts';

test('presets fit the forms they fill', () => {
  for (const p of presets) {
    const partner = checkForm(forms.partner!, { name: 'x', role: 'customer', ...p.partner });
    expect(partner.errors, p.id).toEqual({});
    for (const c of p.connections) for (const key of Object.keys(c.values)) {
      const f = forms[c.kind]?.fields.find((x) => x.name === key);
      expect(f, `${p.id} ${c.kind} ${key}`).toBeDefined();
      if (f?.options) expect(f.options.map((o) => o.value), `${p.id} ${key}`).toContain(c.values[key]);
    }
    for (const s of p.sources) expect(s.url).toMatch(/^https:\/\//);
  }
});

test('numbers in tables are read in either notation', () => {
  expect(['1.234,5', '1,234.5', '1234.5', '1234,5', '1.234.567', '1 234', '0,085', '-3'].map(readNumber)).toEqual([1234.5, 1234.5, 1234.5, 1234.5, 1_234_567, 1234, 0.085, -3]);
  expect(readNumber('abc')).toBeNaN();
});

test('a table of parts is checked first, then taken over, then updated', async () => {
  const w = await world();
  try {
    await w.admin.send('POST', '/api/master/partners', { name: 'Örnek Otomotiv', role: 'customer', customerId: '4711' });
    await w.admin.send('POST', '/api/master/packagings', { name: 'KLT 6428', type: 'box', customerCode: '006428', tareKg: 1.9 });
    const rows = [
      { partnerId: '4711', customerPart: ' 1K0 123 456', description: 'Bracket', perBox: '20', boxId: '006428', price: '1.234,50', netWeightG: '85,5' },
      { partnerId: 'ÖRNEK OTOMOTİV', customerPart: 'B2', perBox: 'many' },
      { partnerId: 'nobody', customerPart: 'B3' },
      { partnerId: '4711', customerPart: '' },
    ];
    const dry = await w.admin.send('POST', '/api/import/parts', { rows, dryRun: true });
    expect(dry).toMatchObject({ created: 1, updated: 0 });
    expect(dry.errors.map((e: { row: number; field: string }) => [e.row, e.field])).toEqual([[3, 'perBox'], [4, 'partnerId'], [5, 'customerPart']]);
    expect(await w.admin.get('/api/master/parts')).toHaveLength(0);
    expect(await w.admin.send('POST', '/api/import/parts', { rows, dryRun: false })).toMatchObject({ created: 1 });
    const [part] = await w.admin.get('/api/master/parts');
    expect(part.data).toMatchObject({ customerPart: ' 1K0 123 456', perBox: 20, price: 1234.5, netWeightG: 85.5, currency: 'EUR', unit: 'PCE' });
    expect(await w.admin.send('POST', '/api/import/parts', { rows: [rows[0]], dryRun: false })).toMatchObject({ created: 0, updated: 0, same: 1 });
    expect(await w.admin.send('POST', '/api/import/parts', { rows: [{ ...rows[0], price: '7' }], dryRun: false })).toMatchObject({ updated: 1 });
    expect((await w.admin.get('/api/master/parts'))[0].data).toMatchObject({ price: 7, perBox: 20 });
    await w.admin.send('PUT', '/api/import/parts/maps', { name: 'ERP', data: { customerPart: 'Teilenummer' } });
    expect(await w.admin.get('/api/import/parts/maps')).toMatchObject([{ name: 'ERP', data: { customerPart: 'Teilenummer' } }]);
  } finally { await w.stop(); }
});

test('a backup brings everything back on another installation, with its secrets', async () => {
  const secret = 'a-long-backup-password'; const w = await world({ demo: true }); const dir = mkdtempSync(join(tmpdir(), 'webedi-test-'));
  let other: Awaited<ReturnType<typeof world>> | undefined; let again: Awaited<ReturnType<typeof startApp>> | undefined;
  try {
    await w.admin.send('POST', '/api/master/connections', { kind: 'webhook', name: 'ERP', url: 'http://127.0.0.1:9/x', auth: 'bearer', password: 'token-for-the-test', events: ['message.received'], active: false });
    const before = await w.admin.get('/api/messages'); const count = before.items.length; expect(count).toBeGreaterThan(0);
    const r = await w.admin.raw('/api/backup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: secret }) });
    expect(r.status).toBe(200);
    const bytes = Buffer.from(await r.arrayBuffer());
    expect(bytes.includes('token-for-the-test')).toBe(false);
    expect(readdirSync(w.dir).filter((f) => f.startsWith('backup-'))).toEqual([]);

    let restarted = 0;
    other = await world({ restart: () => { restarted++; } });
    const upload = (file: Uint8Array, pw: string): Promise<Response> => { const f = new FormData(); f.append('password', pw); f.append('file', new Blob([Buffer.from(file)]), 'x.webedi'); return other!.admin.raw('/api/restore', { method: 'POST', body: f }); };
    expect((await upload(bytes, 'wrong-password-123')).status).toBe(422);
    expect((await upload(bytes.subarray(0, 5000), secret)).status).toBe(422);
    expect((await upload(gzipSync(evilTar('../../evil.txt')), secret)).status).toBe(422);
    expect((await upload(gzipSync(evilTar('master.key')), secret)).status).toBe(422);
    expect(readdirSync(other.dir).filter((f) => f.startsWith('restore'))).toEqual([]);
    const ok = await upload(bytes, secret); expect(ok.status, await ok.clone().text()).toBe(200);
    expect(await ok.json()).toMatchObject({ restart: true });
    await other.admin.send('POST', '/api/restart'); await expect.poll(() => restarted).toBe(1);

    await other.app.close();
    again = await startApp({ dataDir: other.dir, port: 0, dpapi: false });
    const c = client(again);
    await c.send('POST', '/api/login', { login: 'admin', password });
    expect((await c.get('/api/messages')).items).toHaveLength(count);
    const [m] = (await c.get('/api/messages')).items;
    expect((await c.raw(`/api/messages/${m.id}/content`)).status).toBe(200);
    await again.ctx.secrets.ready;
    const stored = again.ctx.db.get<{ p: string }>("SELECT data ->> 'password' AS p FROM connections WHERE data ->> 'name' = 'ERP'")!.p;
    expect(again.ctx.secrets.decrypt(stored)).toBe('token-for-the-test');
    expect(readdirSync(other.dir).some((f) => f.startsWith('before-restore-'))).toBe(true);
  } finally { await again?.close(); await w.stop(); await other?.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 60_000);

function evilTar(name: string): Buffer {
  const h = Buffer.alloc(512); h.write(name, 0); h.write('0000600\0', 100); h.write('00000000004\0', 124); h.write('0', 156);
  return Buffer.concat([h, Buffer.from('evil'), Buffer.alloc(508), Buffer.alloc(1024)]);
}

test('the nightly run copies the database and removes only what no longer counts', async () => {
  const w = await world({ demo: true });
  try {
    const { ctx } = w.app; const all = ctx.db.all<{ id: number; file_path: string }>('SELECT id, file_path FROM messages');
    await nightly(ctx);
    expect(readdirSync(join(w.dir, 'backups'))).toHaveLength(1);
    expect(ctx.db.all('SELECT id FROM messages')).toHaveLength(all.length);
    ctx.db.run("UPDATE messages SET created_at = '2001-01-01T00:00:00.000Z'");
    rmSync(join(w.dir, 'backups'), { recursive: true });
    const general = await w.admin.get('/api/settings/general'); await w.admin.send('PUT', '/api/settings/general', { ...general, keepMonths: 12 });
    await nightly(ctx);
    const left = ctx.db.all<{ id: number; file_path: string }>('SELECT id, file_path FROM messages');
    expect(left.length).toBeLessThan(all.length);
    for (const m of left) expect(readFileSync(join(w.dir, m.file_path)).length).toBeGreaterThan(0);
    expect(ctx.db.all("SELECT 1 FROM call_off_items WHERE current = 1").length).toBeGreaterThan(0);
  } finally { await w.stop(); }
});

test('a call-off file is enough to set up its sender', async () => {
  const w = await world();
  try {
    const need = (customerPart: string, plant: string): ScheduleItem => ({ customerPart, plant, unloadingPoint: 'T1', unit: 'PCE', callOffNo: '7', callOffDate: '2026-12-01', cumReceived: 0, receipts: [], releases: [], packaging: [{ customer: '0000PAL', capacity: 1920 }, { customer: 'KLT6429', supplier: 'BOX', capacity: 120 }], texts: [], dateBasis: 'delivery', demands: [{ type: 'firm', period: 'day', from: '2026-12-20', to: '2026-12-20', quantity: 100 }] });
    const schedule: DemandSchedule = { kind: 'schedule', source: 'VDA 4905', scope: 'long-term', replaces: 'all', date: '2026-12-01', customer: { id: '000004711' }, supplier: { id: '000081234' }, items: [need('A 1', '020'), need('A 2', '020'), need('A 1', '031')] };
    const { text } = writeVda('4905', scheduleToVda4905(schedule, { transmissionOld: 0, transmissionNew: 1 })); const plants = 2; const parts = 2;
    const [up] = await w.admin.upload([{ name: 'call-off.txt', bytes: Buffer.from(text, 'latin1') }]); const { id } = up;
    const draft = await w.admin.get(`/api/messages/${id}/partner-draft`);
    expect(draft.partner).toMatchObject({ role: 'customer', asnFormat: '4913' }); expect(draft.plants).toHaveLength(plants); expect(draft.parts).toHaveLength(parts);
    const bad = await w.admin.raw('/api/partners/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...draft, connection: { kind: 'sftp', name: 'Line' } }) });
    expect(bad.status).toBe(422); expect(Object.keys(((await bad.json()) as { fields: object }).fields)).toContain('connection.host'); expect(await w.admin.get('/api/master/partners')).toHaveLength(0);
    const made = await w.admin.send('POST', '/api/partners/setup', { ...draft, partner: { ...draft.partner, name: 'New customer' }, connection: { kind: 'folder', name: 'Folder', active: false } });
    expect(made.assigned).toBe(1); expect((await w.admin.get(`/api/messages/${id}`)).partnerName).toBe('New customer');
    expect((await w.admin.get('/api/master/partners'))[0].data).toMatchObject({ connectionId: made.connectionId, name: 'New customer' });
    const steps = await w.admin.get(`/api/partners/${made.partnerId}/progress`); const done = (k: string): boolean => steps.find((s: { id: string }) => s.id === k).done;
    expect([done('plants'), done('parts'), done('received'), done('connection'), done('sent')]).toEqual([true, true, true, false, false]);
    expect((await w.admin.get(`/api/messages/${id}/partner-draft`)).knownAs).toMatchObject({ name: 'New customer' });
    const packed = (await w.admin.get('/api/master/parts')).find((p: { data: { partnerId: number } }) => p.data.partnerId === made.partnerId).data; const box = (await w.admin.get(`/api/master/packagings/${packed.boxId}`)).data;
    expect(packed.perBox).toBe(120); expect(packed.boxCode).toBeUndefined(); expect(box).toMatchObject({ type: 'box', partnerId: made.partnerId, customerCode: 'KLT6429' });
    expect(packed.boxesPerPallet).toBe(16); expect((await w.admin.get('/api/master/plants'))[0].data.name).toBe('New customer 020'); expect(await w.admin.get('/api/master/packagings')).toHaveLength(2);
  } finally { await w.stop(); }
});

test('what the test of a connection offers can be taken over, and the parameters for the partner contain no secret', async () => {
  const w = await world();
  try {
    const partner = await w.admin.send('POST', '/api/master/partners', { name: 'Örnek', role: 'customer', supplierNo: '4711' });
    const line = await w.admin.send('POST', '/api/master/connections', { kind: 'oftp2', name: 'Line', partnerId: partner.id, localSsid: 'O0013TEST', localPassword: 'SECRET01', remoteSsid: 'O0013PARTNER', remotePassword: 'SECRET02', host: '127.0.0.1' });
    const own = await w.admin.send('POST', '/api/certificates/generate', { name: 'Server', commonName: 'edi.example.com', years: 1, dnsNames: ['edi.example.com'], keyBits: 2048 });
    const der = Buffer.from(await (await w.admin.raw(`/api/certificates/${own.id}/file?form=der`)).arrayBuffer()).toString('base64');
    for (let i = 0; i < 2; i++) await w.admin.send('POST', `/api/connections/${line.id}/accept`, { field: 'peerCertificate', value: der });
    const saved = (await w.admin.get(`/api/master/connections/${line.id}`)).data;
    expect(saved.serverCertificateIds).toHaveLength(1); expect(saved.localPassword).not.toContain('SECRET');
    expect(w.app.ctx.secrets.decrypt(w.app.ctx.db.get<{ p: string }>("SELECT data ->> 'localPassword' AS p FROM connections")!.p)).toBe('SECRET01');
    const sheet = JSON.stringify(await w.admin.get(`/api/connections/${line.id}/sheet`)); expect(sheet).toContain('O0013TEST'); expect(sheet).toContain('4711'); expect(sheet).not.toContain('SECRET');
    const sftp = await w.admin.send('POST', '/api/master/connections', { kind: 'sftp', name: 'S', host: 'h', user: 'u', auth: 'password', password: 'SECRET03' });
    await w.admin.send('POST', `/api/connections/${sftp.id}/accept`, { field: 'hostKey', value: `SHA256:${'A'.repeat(43)}` });
    expect((await w.admin.get(`/api/master/connections/${sftp.id}`)).data.hostKey).toMatch(/^SHA256:A/);
  } finally { await w.stop(); }
});

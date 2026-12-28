/// <reference path="../../label/test/pngjs.d.ts" />
/** What the build adds for the installed app. How it behaves in a browser is tried by scripts/test/pwa.mjs. */
import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { expect, test } from 'vitest';
import { manifest, shell } from '../pwa.ts';

type App = Record<string, unknown> & { id: string; description: string; icons: { src: string; sizes: string; purpose?: string }[]; shortcuts: { name: string; url: string }[] };
const publicFile = (src: string): Buffer => readFileSync(new URL(`../public${src}`, import.meta.url));

test('the app is the same in every language, only its texts differ', () => {
  const [tr, en, de] = ['tr', 'en', 'de'].map((l) => manifest(l) as App) as [App, App, App];
  for (const other of [en, de]) expect({ ...other, lang: '', description: '', shortcuts: other.shortcuts.map((s) => s.url) }).toEqual({ ...tr, lang: '', description: '', shortcuts: tr.shortcuts.map((s) => s.url) });
  expect(new Set([tr, en, de].map((m) => m.description)).size).toBe(3); expect(JSON.stringify([tr, en, de])).not.toMatch(/undefined|null|\|/);
});
test('the icons have the size they claim, and phones may cut the maskable one', () => {
  for (const i of (manifest('en') as App).icons.filter((x) => x.src.endsWith('.png'))) {
    const png = PNG.sync.read(publicFile(i.src)); expect(`${png.width}x${png.height}`, i.src).toBe(i.sizes);
    const corner = [...png.data.subarray(0, 4)]; expect(corner[3], i.src).toBe(i.purpose === 'maskable' ? 255 : 0);
  }
  expect(PNG.sync.read(publicFile('/apple-touch-icon.png')).data[3]).toBe(255);
});
test('the device keeps what the first screen needs, and nothing that is loaded later', () => {
  const chunk = (fileName: string, isEntry: boolean, imports: string[] = []): object => ({ type: 'chunk', fileName, isEntry, imports }); const asset = (fileName: string): object => ({ type: 'asset', fileName });
  const bundle = [chunk('assets/index-1.js', true, ['assets/runtime-1.js']), chunk('assets/runtime-1.js', false), chunk('assets/Labels-1.js', false, ['assets/index-1.js']), asset('assets/index-1.css'), asset('assets/sans-latin-ext-wght-normal-x.woff2'), asset('assets/sans-cyrillic-wght-normal-x.woff2'), asset('assets/reader.wasm')];
  expect(shell(Object.fromEntries(bundle.map((f) => [(f as { fileName: string }).fileName, f])) as never)).toEqual(['/', '/icon.svg', '/assets/index-1.css', '/assets/index-1.js', '/assets/runtime-1.js', '/assets/sans-latin-ext-wght-normal-x.woff2']);
  const worker = readFileSync(new URL('../src/sw.js', import.meta.url), 'utf8'); expect(worker.split("['/']").length).toBe(2); expect(worker.split("'0'").length).toBe(2);
});

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as api from '../src/index.ts';
import { issue, issueCodes } from '../src/messages.ts';

/** Follows all value imports from a file. */
function reachable(file: string, seen = new Map<string, string[]>()): Map<string, string[]> {
  if (seen.has(file)) return seen;
  const code = readFileSync(file, 'utf8');
  const names = [...code.matchAll(/^(?:import|export)\s(?!type\s)[^;]*?from\s+'([^']+)'/gm)].map((m) => m[1]!);
  seen.set(file, names.filter((n) => !n.startsWith('.')));
  for (const n of names.filter((n) => n.startsWith('.'))) reachable(resolve(dirname(file), n), seen);
  return seen;
}

describe('package', () => {
  it('the main entry works in a browser: only bwip-js, no Node module, no PDF', () => {
    const files = reachable(fileURLToPath(new URL('../src/index.ts', import.meta.url)));
    expect(files.size).toBeGreaterThan(12);
    expect([...new Set([...files.values()].flat())]).toEqual(['bwip-js/generic']);
    expect([...files.keys()].some((f) => f.endsWith('node.ts'))).toBe(false);
  });
  it('exports the documented functions', () => {
    for (const name of ['buildLabel', 'renderSvg', 'renderZpl', 'parseScan', 'buildGtlPayload', 'buildPlate', 'placeOnSheets', 'fitBarcode', 'encodeBarcode'] as const) {
      expect(typeof api[name], name).toBe('function');
    }
  });
});

describe('messages', () => {
  it('every code has a text in three languages and all placeholders are filled', () => {
    const params = new Proxy({}, { has: () => true, get: () => 'x', ownKeys: () => [] });
    for (const code of issueCodes) {
      const { message } = issue(code, params);
      expect(Object.keys(message).sort(), code).toEqual(['de', 'en', 'tr']);
      for (const text of Object.values(message)) {
        expect(text.length, code).toBeGreaterThan(5);
        expect(text, code).not.toMatch(/undefined|[{}]/);
      }
    }
  });
});

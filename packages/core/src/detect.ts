/** Finds out what kind of file this is. */
import { looksLikeEdifact } from './edifact/syntax.ts';
import { detectVda } from './vda/engine.ts';

export type FileFormat = 'vda' | 'edifact' | 'x12' | 'xml' | 'json' | 'csv' | 'unknown';

export function detectFormat(text: string): FileFormat {
  const t = text.replace(/^[\uFEFF\s\u0000-\u001f]+/, '');
  if (/^UN[AB]/.test(t) && looksLikeEdifact(t)) return 'edifact';
  if (/^ISA[^A-Za-z0-9]/.test(t)) return 'x12';
  if (detectVda(t)) return 'vda';
  if (t.startsWith('<')) return 'xml';
  if (/^[[{]/.test(t)) return 'json';
  if (looksLikeEdifact(t)) return 'edifact';
  const [first = '', second = ''] = t.split(/\r?\n/);
  for (const sep of [';', '\t', ',']) {
    const n = first.split(sep).length;
    if (n > 1 && second.split(sep).length === n) return 'csv';
  }
  return 'unknown';
}

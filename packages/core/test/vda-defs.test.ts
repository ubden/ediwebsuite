import { describe, expect, it } from 'vitest';
import { vdaCodes, vdaFieldLabels, vdaLabel } from '../src/vda/codes.ts';
import { vdaMessages } from '../src/vda/defs.ts';

describe('VDA record tables', () => {
  for (const m of Object.values(vdaMessages)) {
    for (const r of Object.values(m.records)) {
      it(`${r.id} fits in 128 characters, has no overlap, every field is named`, () => {
        const used = new Set<number>([1, 2, 3, 4, 5]);
        const sets = [r.fields, ...(r.id === m.trailer ? Object.values(m.trailerVariants ?? {}).map((v) => v.fields) : [])];
        for (const fields of sets) {
          const seen = new Set(used);
          for (const f of fields) {
            expect(f.start + f.len - 1).toBeLessThanOrEqual(128);
            for (let i = f.start; i < f.start + f.len; i++) { expect(seen.has(i), `${r.id}.${f.key} col ${i}`).toBe(false); seen.add(i); }
            expect(vdaLabel(f.key).en, f.key).not.toBe(f.key);
            if (f.codes) expect(vdaCodes[f.codes], f.codes).toBeDefined();
          }
        }
      });
    }
  }
  it('has every label in three languages', () => {
    for (const [k, v] of Object.entries(vdaFieldLabels)) for (const x of [v.tr, v.en, v.de]) expect(x.length, k).toBeGreaterThan(0);
  });
});

import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { SqliteDb } from '../src/db.ts';
import { temporary } from './helpers.ts';

const at = '2026-01-01T00:00:00.000Z';
const names = (db: SqliteDb): unknown[] => db.all('SELECT user_name AS n FROM audit ORDER BY id').map((r) => (r as { n: string }).n);

test('a copy of the database succeeds while the program is writing, and contains only what is certain', async () => {
  const dir = temporary(); const db = new SqliteDb(join(dir, 'a.db')); const add = (n: string): void => { db.insert('audit', { at, user_name: n, action: 'x' }); };
  try {
    add('before');
    // The copy starts in the middle of a transaction that is still open when the first pages are read.
    let copy: Promise<void> | undefined;
    db.tx(() => { add('open'); copy = db.snapshot(join(dir, 'b.db')); const until = Date.now() + 150; while (Date.now() < until) { /* the transaction stays open */ } });
    await copy; const b = new SqliteDb(join(dir, 'b.db')); expect(names(b)).toEqual(['before']); b.close();

    // And again and again while one transaction follows the other.
    let on = true; let n = 0; const work = (): void => { if (!on) return; db.tx(() => { db.run("UPDATE audit SET user_name = ? WHERE action = 'x'", `w${n++}`); }); setImmediate(work); }; work();
    try {
      for (let i = 0; i < 20; i++) {
        const file = join(dir, `c${i}.db`); await db.snapshot(file); const c = new SqliteDb(file);
        expect(c.get('PRAGMA integrity_check')).toEqual({ integrity_check: 'ok' }); expect(new Set(names(c)).size).toBe(1); c.close();
      }
    } finally { on = false; }
    expect(n).toBeGreaterThan(20);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
}, 30_000);

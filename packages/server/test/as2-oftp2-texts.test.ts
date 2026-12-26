/** Every code of the protocol modules and of the two drivers has a text in three languages. */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { FILE_REASONS, NERP_REASONS, SESSION_REASONS } from '@webedi/protocols';
import { describe, expect, it } from 'vitest';
import { knownNetCode, netCodes, netText } from '../src/netTexts.ts';

const root = join(import.meta.dirname, '../..');
const sources = (dir: string, only = /\.ts$/): string => readdirSync(join(root, dir)).filter((f) => only.test(f)).map((f) => readFileSync(join(root, dir, f), 'utf8')).join('\n');
const found = (text: string, pattern: RegExp): string[] => [...new Set([...text.matchAll(pattern)].map((m) => (m[1] ?? m[2])!))];

describe('texts', () => {
  it('for everything AS2 can report', () => {
    const as2 = found(sources('protocols/src/as2'), /(?:As2Error|fail|failure)\('([a-z0-9-]+)'|code: '([a-z0-9-]+)'/g);
    const cms = found(sources('protocols/src/cms'), /CmsError\('([a-z0-9-]+)'/g); expect(as2.length).toBeGreaterThan(25); expect(cms.length).toBeGreaterThan(5);
    expect([...as2, ...cms, ...['digest-mismatch', 'signature-invalid', 'signature-malformed', 'signer-untrusted', 'signer-missing', 'unsupported-algorithm', 'message-malformed'].flatMap((x) => [x, `mdn-${x}`])].map((x) => `as2.${x}`).filter((x) => !knownNetCode(x))).toEqual([]);
  });
  it('for everything OFTP2 can report', () => {
    const ends = readFileSync(join(root, 'protocols/src/oftp2/types.ts'), 'utf8').match(/type OftpEndCode =([^;]*);/)![1]!;
    const events = found(sources('protocols/src/oftp2', /^(session|client|listener|tls)\.ts$/), /code: '([a-z0-9-]+)'/g); expect(events.length).toBeGreaterThan(25);
    const cms = found(sources('protocols/src/cms'), /CmsError\('([a-z0-9-]+)'/g); const security = found(sources('protocols/src/oftp2'), /OftpSecurityError\('([a-z0-9-]+)'/g);
    const steps = ['file-not-sent', 'receipt-not-in-session', 'not-reached', 'not-configured', 'tls-verified', 'tls-pinned', 'eerp-received', 'nerp-received', 'too-many-connections', 'connection-accepted'];
    expect([...found(ends, /'([a-z0-9-]+)'/g), ...events, ...cms, ...security, ...steps].map((x) => `oftp.${x}`).filter((x) => !knownNetCode(x))).toEqual([]);
    expect([SESSION_REASONS, FILE_REASONS, NERP_REASONS].flatMap((x) => Object.values(x as Record<number, string>)).map((x) => `reason.${x}`).filter((x) => !knownNetCode(x))).toEqual([]);
  });
  it('for everything the drivers report, without gaps to fill in', () => {
    const own = found(sources('server/src/transport', /^(as2|oftp2|listeners)/), /'((?:as2|oftp)\.[a-z0-9-]+)'/g); expect(own.length).toBeGreaterThan(25);
    expect(own.filter((x) => !knownNetCode(x))).toEqual([]);
    for (const code of netCodes().filter((x) => /^(as2|oftp)\./.test(x))) {
      const t = netText(code); expect([code, t.tr, t.en, t.de].every((x) => x.length > 3 && !x.includes('{') && !x.startsWith('@')), code).toBe(true); expect(t.en, code).not.toBe(code);
      expect(readFileSync(join(root, 'server/src/netTexts.ts'), 'utf8').split('\n').filter((l) => l.startsWith(`${code}=`)), code).toHaveLength(1);
    }
  });
});

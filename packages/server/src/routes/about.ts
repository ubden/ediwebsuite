/** Licence, terms of use, and new versions. */
import { readFileSync } from 'node:fs';
import { nothing } from '../router.ts';
import type { Router } from '../router.ts';
import { UserError } from '../texts.ts';
import { lookForUpdate, startUpdate, updateState } from '../updates.ts';

const root = new URL('../../../../', import.meta.url);
const papers: Record<string, string> = {
  license: 'LICENSE', notice: 'NOTICE', 'third-party': 'THIRD-PARTY.md', 'terms-en': 'docs/terms.md', 'terms-tr': 'docs/tr/kullanim-kosullari.md', 'terms-de': 'docs/de/nutzungsbedingungen.md',
};

export function aboutRoutes(r: Router): void {
  // Also for somebody who has not signed in yet.
  r.get('/api/legal/:name', 'public', ({ params }) => {
    const file = Object.hasOwn(papers, params.name ?? '') ? papers[params.name!] : undefined; if (!file) throw new UserError('not-found', {}, 404);
    return { text: readFileSync(new URL(file, root), 'utf8') };
  });
  r.get('/api/update', 'admin', ({ ctx }) => updateState(ctx));
  r.post('/api/update/check', 'admin', nothing, async ({ ctx }) => { await lookForUpdate(ctx); });
  r.post('/api/update/install', 'admin', nothing, ({ ctx, actor }) => startUpdate(ctx, actor));
}

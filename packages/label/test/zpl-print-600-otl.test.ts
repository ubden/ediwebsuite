import { describe, expect, it } from 'vitest';
import { templateIds } from '../src/templates/index.ts';
import { renderZpl } from '../src/zpl.ts';
import { contents, read, sampleLabel } from './helpers/zpl.ts';
// Large pictures, so this part has a file of its own and runs next to the others.

describe.each(templateIds.filter((id) => !id.startsWith('gtl')))('%s', (id) => {
  const dpi = 600;
  it('prints readable barcodes at 600 dpi', async () => {
    const doc = sampleLabel(id, dpi);
    expect(renderZpl(doc, { dpi }).issues.filter((i) => i.code !== 'zpl.printerFont')).toEqual([]);
    expect(await read(doc, { dpi })).toEqual(contents(doc));
  });
});

import { describe, expect, it } from 'vitest';
import { dotMm } from '../src/barcode.ts';
import { buildLabel } from '../src/templates/index.ts';
import { renderZpl, zplField } from '../src/zpl.ts';
import { payloadA } from './helpers/payloads.ts';
import { gtlSample, longSample, otlSample } from './helpers/sample.ts';
import { codes, contents, read } from './helpers/zpl.ts';

describe('ZPL details', () => {
  const doc = buildLabel('gtl-a5', gtlSample, { dpi: 300 });
  it('^BX native: control characters pass through ^FH', async () => {
    const { zpl } = renderZpl(doc, { dpi: 300, matrix: 'native' });
    expect(zpl).toContain('^BXN,5,200,52,52,6,~,1^FH_^FD[)>_1E0612PGTL3'.replace('06', '06_1D'));
    expect(zpl).toContain('_1D2PEC123_1E_04^FS');
    expect(await read(doc, { dpi: 300, matrix: 'native' })).toContain(payloadA);
  });
  it('^BX native: signs with a meaning in ZPL survive', async () => {
    const odd = buildLabel('gtl-a5', { ...gtlSample, customerPartNo: 'A_1D^B~C\\D' }, { dpi: 300 });
    for (const matrix of ['native', 'graphic'] as const) expect((await read(odd, { dpi: 300, matrix })).some((t) => t.includes('\x1dPA_1D^B~C\\D\x1d')), matrix).toBe(true);
  });
  it('everything as a picture works too', async () => {
    const otl = buildLabel('otl-a5', longSample, { dpi: 203 });
    expect(await read(otl, { dpi: 203, linear: 'graphic' })).toEqual(contents(otl));
  });
  it('Code 39 with a smaller ratio uses the matching ^BY step', async () => {
    const o = buildLabel('otl-a5', otlSample, { dpi: 300, profiles: { code39: { ratio: 2.4 } } });
    const { zpl } = renderZpl(o, { dpi: 300 });
    expect(zpl).toContain('^BY4,2.5,'); // 2.4 x 4 dots = 9.6, rounded to 10 dots
    expect(await read(o, { dpi: 300 })).toEqual(contents(o));
  });
  it('draws a bar over 10 dots and a > in Code 128 as a picture', async () => {
    const wide = buildLabel('gtl-a5', gtlSample, { dpi: 600 });
    expect(codes(wide)[0]!.moduleMm / dotMm(600)).toBeCloseTo(13, 9); // 0.55 mm, 12 dots would be below 0.51
    expect(renderZpl(wide, { dpi: 600 }).zpl).not.toContain('^BC');
    const sign = buildLabel('otl3-klt', { ...otlSample, customerPartNo: 'A>B' }, { dpi: 300 });
    expect(await read(sign, { dpi: 300 })).toContain('PA>B');
  });
  it('a document built without dpi is rounded down, never up, and refused when it gets too fine', () => {
    const plain = buildLabel('gtl-slc1', gtlSample);
    const { issues } = renderZpl(plain, { dpi: 203 });
    expect(issues.find((i) => i.field === 'D1')).toMatchObject({ code: 'zpl.moduleSnapped', params: { from: 0.423, to: 0.375 } });
    const fine = structuredClone(plain);
    for (const c of codes(fine)) c.moduleMm = 0.2;
    expect(renderZpl(fine, { dpi: 203 }).issues.filter((i) => i.severity === 'error').map((i) => i.code)).toEqual(['zpl.moduleTooSmall', 'zpl.moduleTooSmall']);
  });
  it('escapes text, warns about the built-in font and uses an own one', () => {
    expect(zplField('a^b~c_d\\e\x1df ŞÄ')).toBe('a_5Eb_7Ec_5Fd_5Ce_1Df ŞÄ');
    expect(renderZpl(doc, { dpi: 300 }).issues.map((i) => i.code)).toEqual(['zpl.printerFont']);
    const own = renderZpl(doc, { dpi: 300, fonts: { regular: 'E:R.TTF', bold: 'E:B.TTF' }, copies: 3 });
    expect(own.issues).toEqual([]);
    expect(own.zpl).toContain(',E:B.TTF^FH_^FDÖRNEK DÖKÜM SANAYİ A.Ş.^FS');
    expect(own.zpl).toContain('^PQ3\n^XZ');
  });
});

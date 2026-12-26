import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { charsetOfUno, decodeBytes, encodeText } from '../src/charset.ts';
import { detectFormat } from '../src/detect.ts';
import { ediCodes, ediElements, ediPeriod, ediSegments, findTree, flat, groups, messageTrees, parseEdifact, readEdifact, seg, val, writeEdifact } from '../src/edifact/index.ts';
import type { SegmentInput, TreeNode } from '../src/edifact/index.ts';

const dir = new URL('../../../samples/edifact/', import.meta.url);
const sample = (name: string): string => readFileSync(new URL(name, dir), 'utf8');
const bad = (text: string): string[] => readEdifact(text).issues.filter((x) => x.severity !== 'info').map((x) => `${x.code}@${x.line ?? ''}`);
const wrap = (body: string, id = 'DELFOR:D:97A:UN'): string => {
  const n = body.split("'").length - 1 + 2;
  return `UNB+UNOC:3+A+B+261226:0815+1'UNH+1+${id}'${body}UNT+${n}+1'UNZ+1+1'`;
};

describe('dictionaries', () => {
  it('knows every segment, element and code list that the trees use', () => {
    const tags = new Set<string>();
    const walk = (n: TreeNode): void => { tags.add(n.tag); if (n.kind === 'group') n.children.forEach(walk); };
    Object.values(messageTrees).forEach((t) => t.children.forEach(walk));
    expect([...tags].filter((t) => !ediSegments[t])).toEqual([]);
    const used = new Set(Object.values(ediSegments).flatMap((s) => s.layout.flat()));
    expect([...used].filter((e) => !ediElements[e])).toEqual([]);
    expect(Object.keys(ediCodes).filter((e) => !used.has(e))).toEqual([]);
  });
  it('has all three languages everywhere', () => {
    const texts = [...Object.values(ediElements).map((e) => e.label), ...Object.values(ediSegments).map((s) => s.title), ...Object.values(ediCodes).flatMap((c) => Object.values(c))];
    expect(texts.filter((t) => !t.tr || !t.en || !t.de)).toEqual([]);
    expect(texts.length).toBeGreaterThan(650);
  });
  it('finds the nearest older structure', () => {
    expect(findTree('DESADV', '07A')).toMatchObject({ exact: true });
    expect(findTree('DESADV', '10B')?.tree.release).toBe('07A');
    expect(findTree('DELFOR', '18A')?.tree.release).toBe('04A');
    expect(findTree('DELJIT', '99B')?.tree.release).toBe('97A');
    expect(findTree('XXXXXX', '96A')).toBeUndefined();
  });
});

describe('samples', () => {
  it.each(readdirSync(dir))('%s has no findings', (name) => {
    const r = readEdifact(sample(name));
    expect(r.issues).toEqual([]);
    expect(r.lines.every((x) => x.fields.every((f) => !/^\d/.test(f.label.en)))).toBe(true);
  });
  it('builds the packing tree of a DESADV', () => {
    const { root } = readEdifact(sample('desadv-d07a.edi')).messages[0]!;
    const cps = groups(root, 'CPS');
    expect(cps.map((c) => val(seg(c, 'CPS'), 3))).toEqual(['3', '1']);
    const inner = groups(cps[1]!, 'LIN')[0]!;
    expect(inner.path).toMatch(/^SG10\/SG17$/);
    expect(groups(inner, 'RFF').map((r) => val(seg(r, 'RFF'), 1, 2))).toEqual(['80001300', '5500001234']);
  });
  it('explains values', () => {
    const r = readEdifact(sample('delfor-d04a.edi'));
    const unh = r.lines.find((x) => x.tag === 'UNH')!;
    expect(unh.fields.find((f) => f.key.endsWith('0057'))?.meaning?.en).toBe('VDA 4984 v2.1');
    const dtm = r.lines.find((x) => x.raw === 'DTM+137:20261226:102')!;
    expect(dtm.title.tr).toBe('Tarih / saat: Belge tarihi');
    expect(dtm.fields.find((f) => f.key.endsWith('2380'))?.display).toBe('2026-12-26');
  });
});

describe('structure', () => {
  it('reads SCC after QTY in D.96A and before it from D.97A', () => {
    const old = readEdifact(wrap("BGM+241+1'DTM+137:20261226:102'UNS+D'NAD+ST+1'LIN+1++A:IN'QTY+113:5'SCC+1'DTM+2:20270101:102'QTY+113:6'SCC+4'DTM+2:20270102:102'UNS+S'", 'DELFOR:D:96A:UN'));
    expect(old.issues).toEqual([]);
    const lin = groups(groups(old.messages[0]!.root, 'NAD')[0]!, 'LIN')[0]!;
    expect(groups(lin, 'QTY').map((q) => flat(q).map((s) => s.tag).join())).toEqual(['QTY,SCC,DTM', 'QTY,SCC,DTM']);
    const next = readEdifact(wrap("BGM+241+1'DTM+137:20261226:102'GIS+37'NAD+ST+1'LIN+1++A:IN'QTY+70:9'SCC+1'QTY+113:5'DTM+2:20270101:102'SCC+4'QTY+113:6'DTM+2:20270102:102'"));
    expect(next.issues).toEqual([]);
    const scc = groups(groups(groups(next.messages[0]!.root, 'GIS')[0]!, 'LIN')[0]!, 'SCC');
    expect(scc.map((s) => flat(s).map((x) => x.tag).join())).toEqual(['SCC,QTY,DTM', 'SCC,QTY,DTM']);
  });
  it('reports missing, unexpected and repeated segments', () => {
    expect(bad(wrap("DTM+137:20261226:102'", 'APERAK:D:96A:UN'))).toEqual(['edi.missing-segment@2']);
    expect(bad(wrap("BGM+1'QTY+1:1'", 'APERAK:D:96A:UN'))).toEqual(['edi.not-allowed@4']);
    expect(bad(wrap("BGM+1'BGM+1'", 'APERAK:D:96A:UN'))).toEqual(['edi.too-many@4']);
  });
  it('only hints when it had to use another release', () => {
    const r = readEdifact(wrap("BGM+1'QTY+1:1'", 'APERAK:D:01B:UN'));
    expect(r.issues.map((x) => [x.severity, x.code])).toEqual([['info', 'edi.other-release'], ['info', 'edi.not-allowed']]);
  });
});

describe('damaged and unusual files', () => {
  const body = "BGM+1'";
  const ok = wrap(body, 'APERAK:D:96A:UN');
  it.each([
    ['line break after each segment', ok.replaceAll("'", "'\r\n"), []],
    ['no UNA and a leading blank line', `\r\n  ${ok}`, []],
    ['mail header before it', `Subject: x\r\n\r\n${ok}`, ['edi.leading-text@']],
    ['text after it', `${ok}\r\n-- end`, ['edi.trailing-text@']],
    ['trailing control characters', `${ok}\u0000\u001a\r\n`, []],
    ['wrong UNT count', ok.replace('UNT+3', 'UNT+9'), ['edi.count@4']],
    ['wrong UNZ count', ok.replace('UNZ+1', 'UNZ+2'), ['edi.count@5']],
    ['wrong UNT reference', ok.replace('UNT+3+1', 'UNT+3+7'), ['edi.reference@4']],
    ['cut before UNZ', ok.slice(0, ok.indexOf('UNZ')), ['edi.no-unz@']],
    ['cut inside a segment', ok.slice(0, ok.indexOf('UNT') + 4), ['edi.no-unz@', 'edi.unterminated@4', 'edi.count@4', 'edi.reference@4']],
    ['no message', "UNB+UNOC:3+A+B+261226:0815+1'UNZ+0+1'", ['edi.empty@1']],
    ['no EDIFACT at all', 'hello', ['edi.leading-text@', 'edi.no-interchange@']],
    ['wrong date', wrap("BGM+1'DTM+137:20261399:102'", 'APERAK:D:96A:UN'), ['edi.bad-value@4']],
    ['letters in a number', wrap("BGM+1'CNT+1:abc'", 'APERAK:D:96A:UN'), ['edi.not-numeric@4']],
    ['value too long', wrap("BGM+1'ERC+123456789'", 'APERAK:D:96A:UN'), ['edi.too-long@4']],
  ])('%s', (_name, text, expected) => {
    expect(bad(text)).toEqual(expected);
  });
  it('reads several interchanges with different separators', () => {
    const other = `UNA|^,\\ ~${ok.replaceAll('+', '^').replaceAll(':', '|').replaceAll("'", '~')}`;
    const r = parseEdifact(`${ok}\r\n${other}`);
    expect(r.issues).toEqual([]);
    expect(r.interchanges.map((i) => [i.separators.element, i.messages[0]?.type])).toEqual([['+', 'APERAK'], ['^', 'APERAK']]);
  });
  it('reads the information separators of UNOB', () => {
    const r = parseEdifact(ok.replaceAll('+', '\x1d').replaceAll(':', '\x1f').replaceAll("'", '\x1c'));
    expect(r.issues).toEqual([]);
    expect(r.interchanges[0]?.recipient.id).toBe('B');
  });
  it('accepts profile X with an eight digit date and keeps * as data', () => {
    const r = readEdifact("UNA:+.? 'UNB+UNOC:X+A+B+20261226:0815+1'UNH+1+APERAK:D:96A:UN'BGM+1+A*B'UNT+3+1'UNZ+1+1'");
    expect(r.issues).toEqual([]);
    expect(r.interchanges[0]?.date).toBe('2026-12-26');
    expect(val(r.messages[0]!.message.segments[1], 2)).toBe('A*B');
  });
  it('splits repetitions in syntax 4', () => {
    const r = parseEdifact("UNB+UNOC:4+A+B+20261226:0815+1'UNH+1+APERAK:D:96A:UN'BGM+1+A*B'UNT+3+1'UNZ+1+1'");
    expect(r.interchanges[0]?.messages[0]?.segments[1]).toMatchObject({ elements: [['1'], ['A']], repeats: { 1: [['B']] } });
  });
  it('honours the release character', () => {
    const r = parseEdifact(wrap("BGM+1+A?+B?:C?'D??'", 'APERAK:D:96A:UN').replace('UNT+4', 'UNT+3'));
    expect(val(r.interchanges[0]!.messages[0]!.segments[1], 2)).toBe("A+B:C'D?");
  });
});

describe('dates', () => {
  it.each([
    ['261226', '101', '2026-12-26', '2026-12-26'], ['20261226', '102', '2026-12-26', '2026-12-26'], ['202702', '610', '2027-02-01', '2027-02-28'],
    ['202701', '616', '2027-01-04', '2027-01-10'], ['20270118-20270124', '711', '2027-01-18', '2027-01-24'], ['2027011820270124', '718', '2027-01-18', '2027-01-24'],
    ['202701-202704', '716', '2027-01-04', '2027-01-31'], ['202612261430', '203', '2026-12-26', '2026-12-26'],
  ])('%s in format %s', (value, format, from, to) => {
    expect(ediPeriod(value, format)).toMatchObject({ from, to });
  });
  it('uses the partner week rule', () => {
    expect(ediPeriod('202701', '616', 'first-jan')?.from).toBe('2026-12-28');
  });
});

describe('writer', () => {
  const envelope = { sender: { id: 'O0013000001ABC', qualifier: 'OD' }, recipient: { id: 'B' }, date: '2026-12-26', time: '08:15', ref: '77' };
  const toInput = (text: string): SegmentInput[] => parseEdifact(text).interchanges[0]!.messages[0]!.segments.slice(1, -1).map((s) => [s.tag, ...s.elements] as SegmentInput);
  it.each(['delfor-d04a.edi', 'desadv-d07a.edi', 'invoic-d07a.edi'])('writes %s byte for byte as it was', (name) => {
    const text = sample(name);
    const ic = parseEdifact(text).interchanges[0]!;
    const m = ic.messages[0]!;
    const r = writeEdifact({ sender: ic.sender, recipient: ic.recipient, date: ic.date!, time: ic.time!, ref: ic.ref },
      [{ type: m.type, release: m.release, association: m.association, segments: toInput(text) }]);
    expect(r).toEqual({ text, issues: [] });
  });
  it('escapes, cuts trailing separators, and formats numbers', () => {
    const r = writeEdifact(envelope, [{ type: 'APERAK', release: '96A', segments: [['BGM', '1', "A+B'C:D?", undefined], ['CNT', ['1', 1234.5]], ['CNT', ['2', 0.1 + 0.2, undefined]]] }]);
    expect(r.text).toContain("BGM+1+A?+B?'C?:D??'CNT+1:1234.5'CNT+2:0.3'UNT+5+1'");
    expect(r.issues).toEqual([]);
  });
  it('writes an eight digit date for profile X', () => {
    expect(writeEdifact({ ...envelope, syntaxVersion: 'X' }, []).text).toContain('+20261226:0815+77');
  });
});

describe('charset', () => {
  const text = "UNB+UNOC:3+Müller+B+261226:0815+1'";
  it('reads Latin 1 and hidden UTF-8', () => {
    expect(decodeBytes(encodeText(text, 'iso-8859-1').bytes)).toEqual({ text, charset: 'iso-8859-1' });
    expect(decodeBytes(new TextEncoder().encode(text))).toEqual({ text, charset: 'utf-8', declared: 'iso-8859-1' });
  });
  it('reads Turkish as UNOK and lists what Latin 1 lacks', () => {
    const tr = "UNB+UNOK:3+Şişli Çağrı+B+261226:0815+1'";
    expect(charsetOfUno('UNOK')).toBe('iso-8859-9');
    expect(decodeBytes(encodeText(tr, 'iso-8859-9').bytes).text).toBe(tr);
    const r = encodeText('Şişli ß€', 'iso-8859-1');
    expect(new TextDecoder('latin1').decode(r.bytes)).toBe('Sisli ßEUR');
    expect(r.replaced).toEqual(['Ş', 'ş', '€']);
    expect(encodeText('ß€', 'us-ascii', { fixedWidth: true }).bytes).toHaveLength(2);
  });
  it('finds EBCDIC in VDA and EDIFACT files', () => {
    const vda = readFileSync(new URL('../../../samples/vda/4905-call-off.vda', import.meta.url), 'latin1');
    expect(decodeBytes(encodeText(vda, 'cp273').bytes)).toEqual({ text: vda, charset: 'cp273' });
    expect(decodeBytes(encodeText(text, 'cp273').bytes).text).toBe(text);
    expect([...encodeText("511UNA+:'4711 ÄÖÜß", 'cp500').bytes].map((b) => b.toString(16)).join(' ')).toBe('f5 f1 f1 e4 d5 c1 4e 7a 7d f4 f7 f1 f1 40 63 ec fc 59');
  });
});

describe('detection', () => {
  it.each([
    ['edifact', sample('delfor-d04a.edi')], ['edifact', `\uFEFF\r\n${sample('contrl-41.edi')}`], ['vda', '51102'.padEnd(128)], ['vda', '\r\n71103'.padEnd(130)],
    ['x12', 'ISA*00*   '], ['xml', '<?xml version="1.0"?>'], ['json', '{"a":1}'], ['csv', 'a;b;c\r\n1;2;3'], ['unknown', 'hello world'], ['unknown', ''],
  ])('%s', (format, text) => { expect(detectFormat(text)).toBe(format); });
});

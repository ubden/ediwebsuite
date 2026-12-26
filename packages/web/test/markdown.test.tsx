import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { Markdown } from '../src/ui/markdown.tsx';

const html = (text: string): string => renderToStaticMarkup(<Markdown text={text} />);
test('headings, lists, tables and links', () => {
  const x = html('# Title\n\n## Part\n\nSome **bold** and *thin* text with `code`\nover two lines.\n\n- one\n  goes on\n- [two](https://www.ubden.com)\n\n| A | B |\n|---|---|\n| 1 | 2 |\n');
  for (const part of ['<h2', '<h3', '<strong>bold</strong>', '<em>thin</em>', '>code</code>', 'over two lines.', '<li>one goes on</li>', 'href="https://www.ubden.com"', '<th>A</th>', '<td>2</td>']) expect(x).toContain(part);
});
test('nothing from a release note becomes active', () => {
  const x = html('<script>alert(1)</script> <img src=x onerror=alert(1)>\n\n[a](javascript:alert(1)) [b](http://example.org) [c](data:text/html,x)');
  expect(x).not.toMatch(/<script|<img|href=/); expect(x).toContain('&lt;script&gt;');
});
test('every line of any text ends', () => { for (const s of ['|', '| a', '#', '######', '```', '- ', '*', '**', '[](', '#x', '-', '| a |\nx']) expect(typeof html(s), s).toBe('string'); });
test('the three terms have the same parts, and links that work', () => {
  const texts = ['terms.md', 'tr/kullanim-kosullari.md', 'de/nutzungsbedingungen.md'].map((f) => readFileSync(new URL(`../../../docs/${f}`, import.meta.url), 'utf8'));
  const shape = (s: string): string[] => s.split('\n').filter((l) => /^(#|- )/.test(l)).map((l) => /^(#+ \d*|- )/.exec(l)![0]);
  expect(shape(texts[1]!)).toEqual(shape(texts[0]!)); expect(shape(texts[2]!)).toEqual(shape(texts[0]!));
  for (const s of texts) expect(html(s).match(/href="[^"]+"/g)).toEqual(['href="https://www.ubden.com"', 'href="mailto:support@ubden.com"', 'href="https://github.com/ubden/ediwebsuite/issues"']);
});

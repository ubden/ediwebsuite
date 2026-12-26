/** The small part of Markdown that our own texts and release notes use. Builds elements, never HTML, so a text from outside cannot bring anything along. */
import type { ReactNode } from 'react';

const link = 'font-medium text-brand-text underline underline-offset-2';
const safe = (url: string): boolean => /^(https:\/\/|mailto:)/.test(url);
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = []; let at = 0;
  for (const m of text.matchAll(/`([^`]+)`|\*\*([^*]+)\*\*|(?<![\w*])[*_]([^*_]+)[*_](?![\w*])|\[([^\]]+)\]\(([^)\s]+)\)|(https:\/\/[^\s<>()]+[^\s<>().,;:])/g)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    const [all, code, bold, italic, label, url, bare] = m; const key = m.index;
    out.push(code !== undefined ? <code key={key} className="code rounded-sm bg-sunken px-1">{code}</code> : bold !== undefined ? <strong key={key}>{inline(bold)}</strong> : italic !== undefined ? <em key={key}>{inline(italic)}</em>
      : bare !== undefined ? <a key={key} href={bare} target="_blank" rel="noreferrer" className={link}>{bare}</a> : safe(url!) ? <a key={key} href={url} target="_blank" rel="noreferrer" className={link}>{inline(label!)}</a> : <span key={key}>{inline(label!)}</span>);
    at = m.index + all.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}
const cellsOf = (row: string): string[] => row.trim().replace(/^\||\|$/g, '').split('|').map((x) => x.trim());

export function Markdown({ text, skipTitle }: { text: string; /** The page around it already has the title. */ skipTitle?: boolean }) {
  const lines = text.replaceAll('\r', '').split('\n'); const out: ReactNode[] = []; let i = 0;
  while (i < lines.length) {
    const line = lines[i]!; const start = i; const heading = /^(#{1,6})\s+(.*)/.exec(line);
    if (!line.trim() || line.startsWith('<!--')) { i++; continue; }
    if (heading) {
      i++; if (heading[1]!.length === 1) { if (!skipTitle) out.push(<h2 key={start} className="text-[1.3rem] font-semibold">{inline(heading[2]!)}</h2>); } else out.push(<h3 key={start} className="mt-5 text-[1.08rem] font-semibold first:mt-0">{inline(heading[2]!)}</h3>);
    } else if (line.startsWith('```')) {
      const code: string[] = []; i++; while (i < lines.length && !lines[i]!.startsWith('```')) code.push(lines[i++]!); i++;
      out.push(<pre key={start} className="code my-2 overflow-x-auto rounded-md border border-line bg-sunken p-3">{code.join('\n')}</pre>);
    } else if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && lines[i]!.trim() && !/^#/.test(lines[i]!)) { const x = /^\s*[-*]\s+(.*)/.exec(lines[i]!); if (x) items.push(x[1]!); else items[items.length - 1] += ` ${lines[i]!.trim()}`; i++; }
      out.push(<ul key={start} className="my-2 list-disc space-y-1 pl-5">{items.map((x, n) => <li key={n}>{inline(x)}</li>)}</ul>);
    } else if (line.startsWith('|') && /^\|[\s:|-]+\|?$/.test(lines[i + 1] ?? '')) {
      const head = cellsOf(line); const rows: string[][] = []; i += 2; while (i < lines.length && lines[i]!.startsWith('|')) rows.push(cellsOf(lines[i++]!));
      out.push(<div key={start} className="my-3 overflow-x-auto"><table className="table"><thead><tr>{head.map((x, n) => <th key={n}>{inline(x)}</th>)}</tr></thead><tbody>{rows.map((r, n) => <tr key={n}>{r.map((x, k) => <td key={k}>{inline(x)}</td>)}</tr>)}</tbody></table></div>);
    } else {
      const words: string[] = []; while (i < lines.length && lines[i]!.trim() && !/^(#{1,6}\s|```|\||\s*[-*]\s+)/.test(lines[i]!)) words.push(lines[i++]!.trim());
      // A line that only looks like the start of something else must not stop the page.
      if (words.length === 0) words.push(lines[i++]!);
      out.push(<p key={start} className="my-2">{inline(words.join(' '))}</p>);
    }
  }
  return <div className="max-w-[72ch]">{out}</div>;
}

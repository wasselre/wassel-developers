/**
 * The builder's rich text: a few marks a non-technical editor can type and read back.
 * A blank line separates paragraphs; "## " starts a heading, "- " a bullet, "1. " a
 * numbered item; **bold** and [text](link). Everything else is printed as text, and a
 * link is kept only when resolve() accepts its address, so stored text can never add
 * markup of its own to a page.
 */
import { esc } from './html.js';

export interface RichOptions {
  /** The address a link may use, or null to print the link as plain text. */
  resolve: (href: string) => string | null;
}

const INLINE = /\[([^\]\n]{1,200})\]\(([^)\s]{1,500})\)|\*\*([^*\n]{1,400})\*\*/g;

function inline(text: string, options: RichOptions): string {
  let out = '';
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    out += esc(text.slice(last, m.index));
    if (m[1] !== undefined) {
      const href = options.resolve(m[2]!);
      const external = !!href && /^https:\/\//.test(href);
      out += href ? `<a href="${esc(href)}"${external ? ' rel="noopener" target="_blank"' : ''}>${esc(m[1])}</a>` : esc(m[1]);
    } else {
      out += `<strong>${esc(m[3])}</strong>`;
    }
    last = (m.index ?? 0) + m[0].length;
  }
  return out + esc(text.slice(last));
}

const BULLET = /^\s*[-•*]\s+/;
const NUMBER = /^\s*\d{1,3}[.)]\s+/;

export function richText(source: string, options: RichOptions): string {
  const out: string[] = [];
  for (const chunk of source.replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    const lines = chunk.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim() !== '');
    let i = 0;
    while (i < lines.length) {
      const line = lines[i]!;
      const heading = /^\s*(#{2,3})\s+(.+)$/.exec(line);
      if (heading) {
        out.push(heading[1] === '##' ? `<h3>${inline(heading[2]!, options)}</h3>` : `<h4>${inline(heading[2]!, options)}</h4>`);
        i++;
        continue;
      }
      if (BULLET.test(line) || NUMBER.test(line)) {
        const ordered = NUMBER.test(line);
        const marker = ordered ? NUMBER : BULLET;
        const items: string[] = [];
        while (i < lines.length && marker.test(lines[i]!)) {
          items.push(`<li>${inline(lines[i]!.replace(marker, ''), options)}</li>`);
          i++;
        }
        out.push(ordered ? `<ol>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`);
        continue;
      }
      const para: string[] = [];
      while (i < lines.length && !/^\s*#{2,3}\s+/.test(lines[i]!) && !BULLET.test(lines[i]!) && !NUMBER.test(lines[i]!)) {
        para.push(inline(lines[i]!.trim(), options));
        i++;
      }
      out.push(`<p>${para.join('<br>')}</p>`);
    }
  }
  return out.join('');
}

/** The text without its marks, for descriptions and search results. */
export function plainText(source: string): string {
  return source
    .replace(/\[([^\]\n]{1,200})\]\([^)\s]{1,500}\)/g, '$1')
    .replace(/\*\*([^*\n]{1,400})\*\*/g, '$1')
    .replace(/^\s*(#{2,3}|[-•*]|\d{1,3}[.)])\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

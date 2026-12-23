// A small, safe Markdown reader for plans, documents and messages. It returns plain data (never HTML), and every block
// keeps the lines it came from, so a person can choose lines and comment on them.

export type Inline =
  | { t: 'text'; text: string }
  | { t: 'bold' | 'italic' | 'strike'; kids: Inline[] }
  | { t: 'code'; text: string }
  | { t: 'link'; href: string; text: string }
  | { t: 'ref'; kind: RefKind; id: string; part: string; text: string };
export type RefKind = 'person' | 'product' | 'goal' | 'doc' | 'discussion';
export type Block = { from: number; to: number } & (
  | { t: 'heading'; level: number; text: string }
  | { t: 'para'; text: string }
  | { t: 'item'; depth: number; mark: string; done: boolean | null; text: string }
  | { t: 'quote'; text: string }
  | { t: 'code'; text: string }
  | { t: 'row'; cells: string[]; head: boolean; first: boolean; last: boolean }
  | { t: 'rule' }
);

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const INLINE = new RegExp([
  '`([^`\\n]+)`',
  `\\[([^\\]\\n]{1,200})\\]\\(hq:(person|product|goal|doc|discussion)/(${UUID})(?:#([^)\\s]{1,200}))?\\)`,
  '\\[([^\\]\\n]{1,300})\\]\\((https?://[^)\\s]+)\\)',
  '\\*\\*([^*\\n]+(?:\\*[^*\\n]+)*)\\*\\*',
  '~~([^~\\n]+)~~',
  '(?<![\\w*])\\*([^*\\s][^*\\n]*)\\*(?![\\w*])',
  '(https?://[^\\s<>()\\[\\]]+[^\\s<>()\\[\\].,;:!?،؛؟])',
].join('|'), 'g');

export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) out.push({ t: 'text', text: text.slice(at, m.index) });
    if (m[1] !== undefined) out.push({ t: 'code', text: m[1] });
    else if (m[3] !== undefined) out.push({ t: 'ref', text: m[2]!, kind: m[3] as RefKind, id: m[4]!, part: m[5] ? safeDecode(m[5]) : '' });
    else if (m[7] !== undefined) out.push({ t: 'link', text: m[6]!, href: m[7] });
    else if (m[8] !== undefined) out.push({ t: 'bold', kids: inline(m[8]) });
    else if (m[9] !== undefined) out.push({ t: 'strike', kids: inline(m[9]) });
    else if (m[10] !== undefined) out.push({ t: 'italic', kids: inline(m[10]) });
    else out.push({ t: 'link', text: m[11]!, href: m[11]! });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ t: 'text', text: text.slice(at) });
  return out;
}

const safeDecode = (value: string) => { try { return decodeURIComponent(value); } catch { return value; } };

const ITEM = /^(\s*)([-*+•]|\d{1,4}[.)])\s+(.*)$/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const TABLE_LINE = /^\s*\|.*\|\s*$/;
const DIVIDER = /^\s*\|(?:\s*:?-{2,}:?\s*\|)+\s*$/;

export function blocks(source: string): Block[] {
  const lines = source.split('\n');
  const out: Block[] = [];
  let i = 0;
  const starts = (line: string) => !line.trim() || /^#{1,6}\s/.test(line) || ITEM.test(line) || RULE.test(line) || /^\s*>/.test(line) || /^\s*```/.test(line) || TABLE_LINE.test(line);
  while (i < lines.length) {
    const line = lines[i]!;
    const from = i + 1;
    if (!line.trim()) { i += 1; continue; }
    if (/^\s*```/.test(line)) {
      let end = i + 1;
      while (end < lines.length && !/^\s*```/.test(lines[end]!)) end += 1;
      out.push({ t: 'code', text: lines.slice(i + 1, end).join('\n'), from, to: Math.min(end + 1, lines.length) });
      i = end + 1;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) { out.push({ t: 'heading', level: heading[1]!.length, text: heading[2]!, from, to: from }); i += 1; continue; }
    if (RULE.test(line)) { out.push({ t: 'rule', from, to: from }); i += 1; continue; }
    if (TABLE_LINE.test(line)) {
      let end = i;
      while (end < lines.length && TABLE_LINE.test(lines[end]!)) end += 1;
      const head = end > i + 1 && DIVIDER.test(lines[i + 1]!);
      const rows = [];
      for (let n = i; n < end; n += 1) if (!DIVIDER.test(lines[n]!)) rows.push(n);
      rows.forEach((n, index) => out.push({
        t: 'row', cells: lines[n]!.trim().slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, '|').trim()),
        head: head && index === 0, first: index === 0, last: index === rows.length - 1, from: n + 1, to: n + 1,
      }));
      i = end;
      continue;
    }
    if (/^\s*>/.test(line)) {
      let end = i;
      while (end < lines.length && /^\s*>/.test(lines[end]!)) end += 1;
      out.push({ t: 'quote', text: lines.slice(i, end).map((l) => l.replace(/^\s*>\s?/, '')).join('\n'), from, to: end });
      i = end;
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      let end = i + 1;
      while (end < lines.length && !starts(lines[end]!) && /^\s{2,}/.test(lines[end]!)) end += 1;
      const box = /^\[([ xX])\]\s+/.exec(item[3]!);
      out.push({
        t: 'item', depth: Math.min(4, Math.floor(item[1]!.replace(/\t/g, '  ').length / 2)), mark: /\d/.test(item[2]!) ? item[2]!.replace(')', '.') : '•',
        done: box ? box[1] !== ' ' : null, text: [box ? item[3]!.slice(box[0].length) : item[3]!, ...lines.slice(i + 1, end).map((l) => l.trim())].join('\n'), from, to: end,
      });
      i = end;
      continue;
    }
    let end = i + 1;
    while (end < lines.length && !starts(lines[end]!)) end += 1;
    out.push({ t: 'para', text: lines.slice(i, end).join('\n'), from, to: end });
    i = end;
  }
  return out;
}

export type Section = { title: string; level: number; from: number; to: number };
/** The plan's own parts: its headings of the highest two levels used, each with the lines under it. */
export function sections(source: string): Section[] {
  const heads = blocks(source).filter((b): b is Block & { t: 'heading' } => b.t === 'heading');
  if (heads.length === 0) return [];
  const top = Math.min(...heads.map((h) => h.level));
  // A single title over everything is the document's name, not a section.
  const level = heads.filter((h) => h.level === top).length === 1 && heads.length > 1 ? Math.min(...heads.filter((h) => h.level > top).map((h) => h.level)) : top;
  const chosen = heads.filter((h) => h.level === level);
  const total = source.split('\n').length;
  return chosen.map((h, index) => ({ title: plain(h.text), level: h.level, from: h.from, to: (chosen[index + 1]?.from ?? total + 1) - 1 }));
}

export const plain = (text: string): string => text
  .replace(/\[([^\]\n]{1,300})\]\((?:hq:|https?:)[^)\s]+\)/g, '$1').replace(/(\*\*|~~|`)/g, '').replace(/^\s*#{1,6}\s+/gm, '').trim();

export type RefLink = { kind: RefKind; id: string };
export function refsIn(texts: readonly string[]): RefLink[] {
  const seen = new Map<string, RefLink>();
  for (const text of texts) for (const m of text.matchAll(new RegExp(`\\]\\(hq:(product|goal|doc|discussion)/(${UUID})`, 'g'))) seen.set(m[2]!, { kind: m[1] as RefKind, id: m[2]! });
  return [...seen.values()];
}

export type DiffLine = { t: 'same' | 'add' | 'del'; text: string };
/** What changed between two versions, by lines. */
export function diff(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.split('\n'); const b = after === '' ? [] : after.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length; let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1; }
  const x = a.slice(start, endA); const y = b.slice(start, endB);
  const middle: DiffLine[] = [];
  if (x.length * y.length > 6_000_000) {
    middle.push(...x.map((text) => ({ t: 'del' as const, text })), ...y.map((text) => ({ t: 'add' as const, text })));
  } else {
    const width = y.length + 1;
    const table = new Uint32Array((x.length + 1) * width);
    for (let i = x.length - 1; i >= 0; i -= 1) for (let j = y.length - 1; j >= 0; j -= 1) {
      table[i * width + j] = x[i] === y[j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
    let i = 0; let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { middle.push({ t: 'same', text: x[i]! }); i += 1; j += 1; }
      else if (i < x.length && (j === y.length || table[(i + 1) * width + j]! >= table[i * width + j + 1]!)) { middle.push({ t: 'del', text: x[i]! }); i += 1; }
      else { middle.push({ t: 'add', text: y[j]! }); j += 1; }
    }
  }
  return [...a.slice(0, start).map((text) => ({ t: 'same' as const, text })), ...middle, ...a.slice(endA).map((text) => ({ t: 'same' as const, text }))];
}

/** A link written in the text box: what the person sees («@سعد», «+منشئ المنشورات») and what is stored. */
export type Token = { shown: string; stored: string };
export const linkText = (kind: RefKind, id: string, name: string, part = '') =>
  `[${kind === 'person' ? '@' : ''}${name.replace(/[[\]\n]/g, ' ').trim().slice(0, 190)}](hq:${kind}/${id}${part ? `#${encodeURIComponent(part).replace(/[()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}` : ''})`;

/** Stored text as the person edits it: links become the words they see. */
export function toShown(stored: string): { text: string; tokens: Token[] } {
  const tokens: Token[] = [];
  const text = stored.replace(new RegExp(`\\[([^\\]\\n]{1,200})\\]\\(hq:(person|product|goal|doc|discussion)/${UUID}(?:#[^)\\s]{1,200})?\\)`, 'g'), (whole, name: string, kind: string) => {
    const token = addToken(tokens, kind === 'person' ? name : `+${name}`, whole);
    return token;
  });
  return { text, tokens };
}
/** Two different things with one name get different words, so each keeps its own link. */
export function addToken(tokens: Token[], wanted: string, stored: string): string {
  let shown = wanted;
  for (let n = 2; tokens.some((t) => t.shown === shown && t.stored !== stored); n += 1) shown = `${wanted} (${n})`;
  if (!tokens.some((t) => t.shown === shown)) tokens.push({ shown, stored });
  return shown;
}
export function toStored(text: string, tokens: readonly Token[]): string {
  if (tokens.length === 0) return text;
  // The longest words first, so «+منشئ المنشورات» is not read as «+منشئ».
  const known = [...tokens].sort((x, y) => y.shown.length - x.shown.length);
  const pattern = new RegExp(known.map((t) => t.shown.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');
  return text.replace(pattern, (shown) => known.find((t) => t.shown === shown)!.stored);
}

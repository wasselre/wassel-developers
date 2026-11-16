/**
 * Word (.docx) and PowerPoint (.pptx) contents: the text, and the pictures inside. Office files are
 * ZIP containers of XML; this reads them in-process (no Office or LibreOffice on the worker), so a
 * slide is its text plus the pictures placed on it, not a rendered image of the slide.
 */
import { listZip, readZipEntry, type ZipEntry } from './zip.js';

export interface OfficePart { index: number; text: string; pictures: Array<{ name: string; bytes: Buffer }> }

const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&amp;/g, '&');

/** Text of the runs (<w:t> or <a:t>) in one XML part, paragraph by paragraph. */
export function xmlText(xml: string, run: 'w' | 'a'): string {
  const paras = xml.split(new RegExp(`</${run}:p>`));
  const lines: string[] = [];
  for (const p of paras) {
    const parts = [...p.matchAll(new RegExp(`<${run}:t(?:\\s[^>]*)?>([^<]*)</${run}:t>`, 'g'))].map((m) => decode(m[1] ?? ''));
    const tabbed = p.includes(`<${run}:tab`) ? parts.join('\t') : parts.join('');
    if (tabbed.trim()) lines.push(tabbed.trim());
  }
  return lines.join('\n');
}

const isPicture = (name: string) => /\.(png|jpe?g|gif|bmp|tiff?|webp)$/i.test(name);

function entries(buf: Buffer): { all: ZipEntry[]; get: (name: string) => Buffer | null } {
  const all = listZip(buf);
  const byName = new Map(all.map((e) => [e.name, e]));
  return { all, get: (name) => { const e = byName.get(name); return e ? readZipEntry(buf, e) : null; } };
}

/** A Word file: its text in parts of about partCharacters (Word has no fixed pages), then its pictures. */
export function readDocx(buf: Buffer, partCharacters = 3000): OfficePart[] {
  const z = entries(buf);
  const doc = z.get('word/document.xml');
  if (!doc) throw new Error('not a Word file (no word/document.xml)');
  const xml = doc.toString('utf8');
  // An explicit page break starts a new part.
  const chunks = xml.split(/<w:br [^>]*w:type="page"[^>]*\/>/).map((c) => xmlText(c, 'w'));
  const parts: OfficePart[] = [];
  for (const chunk of chunks) {
    let rest = chunk;
    while (rest.length > 0) {
      let cut = rest.length <= partCharacters ? rest.length : rest.lastIndexOf('\n', partCharacters);
      if (cut <= 0) cut = Math.min(rest.length, partCharacters);
      parts.push({ index: parts.length + 1, text: rest.slice(0, cut).trim(), pictures: [] });
      rest = rest.slice(cut).trimStart();
    }
  }
  const pictures = z.all.filter((e) => e.name.startsWith('word/media/') && isPicture(e.name))
    .map((e) => ({ name: e.name, bytes: readZipEntry(buf, e) }));
  for (const pic of pictures) parts.push({ index: parts.length + 1, text: '', pictures: [pic] });
  if (parts.length === 0) parts.push({ index: 1, text: '', pictures: [] });
  return parts;
}

/** A PowerPoint file: one part per slide, in order, with the slide's text and the pictures it shows. */
export function readPptx(buf: Buffer): OfficePart[] {
  const z = entries(buf);
  const slides = z.all.map((e) => /^ppt\/slides\/slide(\d+)\.xml$/.exec(e.name)).filter((m): m is RegExpExecArray => Boolean(m))
    .map((m) => ({ n: Number(m[1]), name: m[0] })).sort((a, b) => a.n - b.n);
  if (slides.length === 0) throw new Error('not a PowerPoint file (no slides)');
  return slides.map((s, i) => {
    const xml = z.get(s.name)!.toString('utf8');
    const rels = z.get(`ppt/slides/_rels/slide${s.n}.xml.rels`)?.toString('utf8') ?? '';
    const used = new Set([...xml.matchAll(/r:embed="([^"]+)"/g)].map((m) => m[1]));
    const pictures: OfficePart['pictures'] = [];
    for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
      const id = /Id="([^"]+)"/.exec(m[0])?.[1];
      const target = /Target="([^"]+)"/.exec(m[0])?.[1];
      if (!id || !target || !used.has(id) || !isPicture(target)) continue;
      const path = target.startsWith('../') ? `ppt/${target.slice(3)}` : `ppt/slides/${target}`;
      const bytes = z.get(path);
      if (bytes) pictures.push({ name: path, bytes });
    }
    return { index: i + 1, text: xmlText(xml, 'a'), pictures };
  });
}

/** Word, PowerPoint or neither, from the bytes (the stored MIME type is not trusted). */
export function officeKind(buf: Buffer): 'docx' | 'pptx' | null {
  if (buf.length < 4 || buf.readUInt32LE(0) !== 0x04034b50) return null;
  try {
    const names = listZip(buf).map((e) => e.name);
    if (names.includes('word/document.xml')) return 'docx';
    if (names.some((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))) return 'pptx';
  } catch { return null; }
  return null;
}

/**
 * The S5 reading pipeline (docs/file-ai-configuration.md "How a file is read"):
 *   1. the PDF's own text, and OCR on pages without one (scans);
 *   2. each page to a small image;
 *   3. only the pages the text did not cover (no or little text, drawings, broken tables, pictures)
 *      to the cheap image model, a few per call;
 *   4. everything combined into the digest for the one structured call that fills the fields
 *      (fileAi/fill.ts);
 *   5. no size limit: pages are read in batches, and a digest too long for one call is first
 *      condensed batch by batch.
 * Word, PowerPoint and images take the same path; their parts are slides, text parts and pictures.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import type { FileAiProfile } from '../profile.js';
import { callTool, FileAiAnswerIncomplete, type MessagesApi } from '../modelCall.js';
import { visionReason } from './classify.js';
import { officeKind, readDocx, readPptx } from './office.js';
import type { ImageShrinker, OcrEngine, PageNote, PageUnit, PdfTools, ReadDocument, ReadStats, VisionReader } from './types.js';

export interface ReaderTools {
  pdf: PdfTools;
  ocr: OcrEngine;
  vision: VisionReader;
  shrink: ImageShrinker;
  /** The text-only condensing call for very long files. */
  notes: MessagesApi;
}

export interface ReadInput {
  bytes: Buffer;
  kind: 'pdf' | 'document' | 'image';
  language: 'ar' | 'en';
  profile: FileAiProfile;
  tools: ReaderTools;
  log?: (m: string) => void;
}

const isPdf = (b: Buffer) => b.subarray(0, 5).toString('latin1') === '%PDF-';

export async function readDocument(input: ReadInput): Promise<ReadDocument> {
  const started = Date.now();
  const stats: ReadStats = { pages: 0, textPages: 0, ocrPages: 0, visionPages: 0, visionCalls: 0, notesCalls: 0, skippedImages: 0, ms: 0 };
  const p = input.profile.pages;
  let pages: PageUnit[];
  if (input.kind === 'pdf' || (input.kind === 'document' && isPdf(input.bytes))) pages = await readPdf(input, stats);
  else if (input.kind === 'document') pages = await readOffice(input, stats);
  else pages = await readImage(input, stats);
  stats.pages = pages.length;

  // Step 3: the pages the text did not cover.
  const needing = pages.filter((pg) => pg.visionReason && pg.image);
  const attach: ReadDocument['attach'] = [];
  if (needing.length > 0 && needing.length <= p.attachToFillUpTo) {
    for (const pg of needing) attach.push({ page: pg.index, image: pg.image! });
  } else if (needing.length > 0) {
    for (let i = 0; i < needing.length; i += p.vision.pagesPerCall) {
      const notes = await visionBatch(input.tools.vision, needing.slice(i, i + p.vision.pagesPerCall), input.language, stats);
      for (const n of notes) { const pg = pages.find((x) => x.index === n.page); if (pg) pg.note = n; }
    }
    stats.visionPages = needing.length;
  }
  for (const pg of pages) if (!attach.some((a) => a.page === pg.index)) pg.image = null;

  // Step 4 and 5: the digest, condensed batch by batch when it would not fit one call.
  let digest = pages.map((pg) => section(pg, p.pageTextCharacters)).filter(Boolean).join('\n\n');
  if (digest.length > p.digestCharacters) digest = await condense(input, pages, stats);
  stats.ms = Date.now() - started;
  input.log?.(`[file-ai] read kind=${input.kind} pages=${stats.pages} text=${stats.textPages} ocr=${stats.ocrPages} vision=${stats.visionPages}/${stats.visionCalls} calls notes=${stats.notesCalls} skippedImages=${stats.skippedImages} digest=${digest.length}c attach=${attach.length}`);
  return { kind: input.kind, pages, attach, digest, stats };
}

async function visionBatch(vision: VisionReader, batch: PageUnit[], language: 'ar' | 'en', stats: ReadStats): Promise<PageNote[]> {
  try {
    stats.visionCalls += 1;
    return await vision.read(batch.map((pg) => ({ page: pg.index, image: pg.image!, text: pg.text, reason: pg.visionReason! })), language);
  } catch (e) {
    // A batch whose notes were cut off is read again in halves; a single page that still is fails the job.
    if (e instanceof FileAiAnswerIncomplete && e.why !== 'refused' && batch.length > 1) {
      const half = Math.ceil(batch.length / 2);
      return [...await visionBatch(vision, batch.slice(0, half), language, stats), ...await visionBatch(vision, batch.slice(half), language, stats)];
    }
    throw e;
  }
}

function section(pg: PageUnit, maxChars: number): string {
  const lines: string[] = [];
  const text = pg.text.replace(/\n{3,}/g, '\n\n').trim();
  if (text) lines.push(text.length > maxChars ? `${text.slice(0, maxChars)} …` : text);
  if (pg.note) {
    lines.push(`(ما تُظهره الصفحة: ${pg.note.kind} — ${pg.note.summary})`);
    if (pg.note.visible_text) lines.push(`(نص ظاهر في الصورة: ${pg.note.visible_text})`);
    if (pg.note.names.length) lines.push(`(أسماء ظاهرة: ${pg.note.names.join('، ')})`);
  }
  if (!lines.length) return '';
  return `[صفحة ${pg.index}${pg.textSource === 'ocr' ? ' — نص بالتعرف الضوئي' : ''}]\n${lines.join('\n')}`;
}

const NOTES_TOOL: Anthropic.Tool = {
  name: 'section_notes',
  description: 'Condensed notes of a run of pages of one file.',
  input_schema: {
    type: 'object',
    properties: {
      summary: { type: 'string', description: 'What these pages contain, in at most 120 words.' },
      facts: { type: 'array', items: { type: 'string' }, description: 'Up to 15 concrete facts: unit types, areas, prices, places, dates, as written.' },
      names: { type: 'array', items: { type: 'string' }, description: 'Every project, building, unit, company or person name, exactly as written.' },
    },
    required: ['summary'],
  },
};

async function condense(input: ReadInput, pages: PageUnit[], stats: ReadStats): Promise<string> {
  const p = input.profile.pages;
  const budget = Math.floor(p.digestCharacters * 0.8);
  const groups: PageUnit[][] = [];
  let cur: PageUnit[] = []; let size = 0;
  for (const pg of pages) {
    const s = section(pg, p.pageTextCharacters).length;
    if (cur.length && size + s > budget) { groups.push(cur); cur = []; size = 0; }
    cur.push(pg); size += s;
  }
  if (cur.length) groups.push(cur);
  const out: string[] = [];
  for (const g of groups) {
    stats.notesCalls += 1;
    const text = g.map((pg) => section(pg, p.pageTextCharacters)).filter(Boolean).join('\n\n');
    const answer = await callTool<{ summary?: string; facts?: string[]; names?: string[] }>(input.tools.notes, {
      model: p.vision.model, effort: p.vision.effort, maxTokens: p.notesMaxOutputTokens, retryTokens: p.notesMaxOutputTokens * 2, tool: NOTES_TOOL,
      content: [{ type: 'text', text: `${text}\n\nلخّص الصفحات ${g[0]!.index}–${g.at(-1)!.index} أعلاه عبر الأداة section_notes ب${input.language === 'en' ? 'الإنجليزية' : 'العربية'}. انسخ الأسماء والأرقام كما هي.` }],
    }, 'notes');
    const a = answer.input;
    out.push(`[الصفحات ${g[0]!.index}–${g.at(-1)!.index}]\n${a.summary ?? ''}` +
      (a.facts?.length ? `\n${a.facts.slice(0, 15).map((f) => `• ${f}`).join('\n')}` : '') +
      (a.names?.length ? `\n(أسماء ظاهرة: ${a.names.join('، ')})` : ''));
  }
  return out.join('\n\n');
}

async function ocrIfNeeded(input: ReadInput, text: string, image: Buffer | null, stats: ReadStats): Promise<{ text: string; source: PageUnit['textSource'] }> {
  const p = input.profile.pages;
  if (text.replace(/\s/g, '').length >= p.ocr.belowTextCharacters) { stats.textPages += 1; return { text, source: 'text' }; }
  if (image && input.tools.ocr.name !== 'none') {
    const read = await input.tools.ocr.recognize(image, p.ocr.languages);
    if (read.replace(/\s/g, '').length > 0) { stats.ocrPages += 1; return { text: read, source: 'ocr' }; }
  }
  return { text, source: text.trim() ? 'text' : 'none' };
}

async function readPdf(input: ReadInput, stats: ReadStats): Promise<PageUnit[]> {
  const p = input.profile.pages;
  const dir = await mkdtemp(join(tmpdir(), 'fileai-pdf-'));
  const path = join(dir, 'in.pdf');
  try {
    await writeFile(path, input.bytes);
    const count = await input.tools.pdf.pageCount(path);
    const pages: PageUnit[] = [];
    for (let first = 1; first <= count; first += p.batchPages) {
      const last = Math.min(count, first + p.batchPages - 1);
      const [texts, renders] = await Promise.all([input.tools.pdf.pageTexts(path, first, last), input.tools.pdf.renderPages(path, first, last, p.renderDpi)]);
      for (let i = 0; i <= last - first; i += 1) {
        const index = first + i;
        const small = renders[i] ? await input.tools.shrink(renders[i]!, p.pageLongEdgePx) : null;
        let ocrImage: Buffer | null = small?.jpeg ?? null;
        // OCR reads a sharper render of just this page.
        if ((texts[i] ?? '').replace(/\s/g, '').length < p.ocr.belowTextCharacters && input.tools.ocr.name !== 'none') {
          ocrImage = (await input.tools.pdf.renderPages(path, index, index, Math.max(150, p.renderDpi)))[0] ?? ocrImage;
        }
        const { text, source } = await ocrIfNeeded(input, texts[i] ?? '', ocrImage, stats);
        pages.push({ index, text, textSource: source, image: small?.jpeg ?? null,
          visionReason: visionReason(text, Boolean(small), p.triggers) });
      }
    }
    return pages;
  } finally { await rm(dir, { recursive: true, force: true }); }
}

async function readOffice(input: ReadInput, stats: ReadStats): Promise<PageUnit[]> {
  const p = input.profile.pages;
  const which = officeKind(input.bytes);
  if (!which) throw new Error('This document is not a Word (.docx) or PowerPoint (.pptx) file, so it could not be read. / هذا المستند ليس ملف Word أو PowerPoint فلم تتم قراءته.');
  const parts = which === 'docx' ? readDocx(input.bytes, p.pageTextCharacters) : readPptx(input.bytes);
  const pages: PageUnit[] = [];
  for (const part of parts) {
    let best: { jpeg: Buffer; area: number } | null = null;
    for (const pic of part.pictures) {
      const s = await input.tools.shrink(pic.bytes, p.pageLongEdgePx);
      if (!s || Math.max(s.width, s.height) < p.triggers.minImageEdgePx) { stats.skippedImages += 1; continue; }
      if (!best || s.width * s.height > best.area) best = { jpeg: s.jpeg, area: s.width * s.height };
    }
    const { text, source } = await ocrIfNeeded(input, part.text, best?.jpeg ?? null, stats);
    if (!text.trim() && !best) continue;
    const reason = visionReason(text, Boolean(best), p.triggers) ?? (best && which === 'docx' && !part.text ? 'picture' : null);
    pages.push({ index: pages.length + 1, text, textSource: source, image: best?.jpeg ?? null, visionReason: reason });
  }
  return pages;
}

async function readImage(input: ReadInput, stats: ReadStats): Promise<PageUnit[]> {
  const p = input.profile.pages;
  const s = await input.tools.shrink(input.bytes, input.profile.limits.imageLongEdgePx);
  if (!s) throw new Error('This picture could not be decoded, so it was not read. / تعذّر فتح هذه الصورة فلم تتم قراءتها.');
  const { text, source } = await ocrIfNeeded(input, '', s.jpeg, stats);
  // A picture is always looked at unless it is a page of text (its OCR covers it).
  const reason = visionReason(text, true, p.triggers) ?? (source === 'ocr' && text.length >= p.triggers.minTextCharacters * 3 ? null : 'picture');
  return [{ index: 1, text, textSource: source, image: s.jpeg, visionReason: reason }];
}

import type Anthropic from '@anthropic-ai/sdk';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { parseFileAiProfile } from '../profile.js';
import { FileAiAnswerIncomplete, type MessagesApi } from '../modelCall.js';
import { readDocument, type ReaderTools } from './pipeline.js';
import { readDocx, readPptx, officeKind } from './office.js';
import { visionReason } from './classify.js';
import { sharpShrinker } from './tools.js';
import { writeZip } from './zip.js';
import type { PageNote, PdfTools, VisionReader } from './types.js';
import shipped from '../../../../config/file-ai.json' with { type: 'json' };

const profile = (over: Record<string, unknown> = {}) => {
  const raw = structuredClone(shipped) as any;
  Object.assign(raw.analysis.pages, over);
  return parseFileAiProfile(raw);
};
const picture = (w = 800, h = 600) => sharp({ create: { width: w, height: h, channels: 3, background: '#88aacc' } }).jpeg().toBuffer();
const PROSE = 'يقع المشروع في حي النرجس شمال المدينة ويضم شققاً وفللاً بمساحات متنوعة، مع حدائق ومسارات مشي ومرافق خدمية للسكان. '.repeat(4);

function fakePdf(pages: Array<{ text: string }>, log: string[] = []): PdfTools {
  return {
    name: 'fake-pdf',
    pageCount: async () => pages.length,
    pageTexts: async (_p, f, l) => pages.slice(f - 1, l).map((x) => x.text),
    renderPages: async (_p, f, l, dpi) => { log.push(`render ${f}-${l}@${dpi}`); return Promise.all(pages.slice(f - 1, l).map(() => picture())); },
  };
}
function fakeVision(calls: number[][], cutOffBatchesOver = Infinity): VisionReader {
  return {
    name: 'fake-vision', model: 'fake',
    async read(pages) {
      calls.push(pages.map((p) => p.page));
      if (pages.length > cutOffBatchesOver) throw new FileAiAnswerIncomplete('cut_off', 'vision');
      return pages.map((p): PageNote => ({ page: p.page, kind: 'floor_plan', visible_text: `غرفة نوم ${p.page}`, names: ['برج الاختبار'], summary: `مخطط الصفحة ${p.page}` }));
    },
  };
}
const toolAnswer = (name: string, input: Record<string, unknown>, stop: Anthropic.Message['stop_reason'] = 'tool_use'): Anthropic.Message => ({
  id: 'm', type: 'message', role: 'assistant', model: 'fake', stop_reason: stop, stop_sequence: null,
  usage: { input_tokens: 10, output_tokens: 5 } as Anthropic.Usage,
  content: [{ type: 'tool_use', id: 't', name, input } as Anthropic.ToolUseBlock],
} as Anthropic.Message);
const notesApi = (log: string[]): MessagesApi => ({ async create(p) { log.push(String((p.messages[0]!.content as Anthropic.TextBlockParam[])[0]!.text.length)); return toolAnswer('section_notes', { summary: 'ملخص دفعة', facts: ['٣ غرف'], names: ['برج الاختبار'] }); } });
const tools = (over: Partial<ReaderTools>): ReaderTools => ({
  pdf: fakePdf([]), ocr: { name: 'fake-ocr', recognize: async () => '' }, vision: fakeVision([]), shrink: sharpShrinker, notes: notesApi([]), ...over,
});

describe('which pages need looking at', () => {
  const t = { minTextCharacters: 200, numericTokenShare: 0.45 };
  it('leaves prose alone and sends pictures, drawings, tables and empty pages', () => {
    expect(visionReason(PROSE, true, t)).toBeNull();
    expect(visionReason('', true, t)).toBe('no_text');
    expect(visionReason('صالة', true, t)).toBe('little_text');
    expect(visionReason('مسقط الدور الأول 3.40 4.20 2.10 5.00 3.60 2.80', true, t)).toBe('drawing');
    expect(visionReason(Array.from({ length: 40 }, (_, i) => `${i + 100}\n${(i * 3.5).toFixed(1)}`).join('\n'), true, t)).toBe('table');
    expect(visionReason('', false, t)).toBeNull();
  });
});

describe('the reading pipeline on a PDF', () => {
  it('uses the text layer, OCRs scans at a sharper render, and sends only uncovered pages in batches', async () => {
    const renders: string[] = []; const calls: number[][] = []; const ocrCalls: string[] = [];
    const pages = [{ text: PROSE }, { text: '' }, ...Array.from({ length: 7 }, () => ({ text: 'مسقط 3.40 4.20 2.10' })), { text: PROSE }];
    const doc = await readDocument({ bytes: Buffer.from('%PDF-1.7 fake'), kind: 'pdf', language: 'ar', profile: profile({ batchPages: 4 }),
      tools: tools({ pdf: fakePdf(pages, renders), vision: fakeVision(calls),
        ocr: { name: 'fake-ocr', recognize: async () => { ocrCalls.push('ocr'); return ocrCalls.length === 1 ? PROSE : ''; } } }) });
    expect(doc.stats.pages).toBe(10);
    expect(doc.stats.ocrPages).toBe(1);
    expect(renders).toContain('render 2-2@150');
    expect(renders.filter((r) => r.endsWith('@72'))).toEqual(['render 1-4@72', 'render 5-8@72', 'render 9-10@72']);
    expect(calls).toEqual([[3, 4, 5, 6, 7, 8], [9]]);
    expect(doc.stats.visionPages).toBe(7);
    expect(doc.digest).toContain('[صفحة 2 — نص بالتعرف الضوئي]');
    expect(doc.digest).toContain('مخطط الصفحة 5');
    expect(doc.attach).toEqual([]);
    expect(doc.pages.every((p) => p.image === null)).toBe(true);
  });

  it('hands one uncovered page straight to the fill call instead of a separate image call', async () => {
    const calls: number[][] = [];
    const doc = await readDocument({ bytes: Buffer.from('%PDF-'), kind: 'pdf', language: 'ar', profile: profile(),
      tools: tools({ pdf: fakePdf([{ text: PROSE }, { text: '' }]), vision: fakeVision(calls) }) });
    expect(calls).toEqual([]);
    expect(doc.attach.map((a) => a.page)).toEqual([2]);
  });

  it('reads a batch whose notes were cut off again in halves', async () => {
    const calls: number[][] = [];
    await readDocument({ bytes: Buffer.from('%PDF-'), kind: 'pdf', language: 'ar', profile: profile(),
      tools: tools({ pdf: fakePdf(Array.from({ length: 4 }, () => ({ text: '' }))), vision: fakeVision(calls, 2) }) });
    expect(calls).toEqual([[1, 2, 3, 4], [1, 2], [3, 4]]);
  });

  it('has no size limit: a digest too long for one call is condensed batch by batch', async () => {
    const log: string[] = [];
    const doc = await readDocument({ bytes: Buffer.from('%PDF-'), kind: 'pdf', language: 'ar', profile: profile({ digestCharacters: 4000, pageTextCharacters: 1000 }),
      tools: tools({ pdf: fakePdf(Array.from({ length: 30 }, () => ({ text: PROSE }))), notes: notesApi(log) }) });
    expect(doc.stats.notesCalls).toBeGreaterThanOrEqual(4);
    expect(log.every((n) => Number(n) < 4000)).toBe(true);
    expect(doc.digest).toContain('[الصفحات 1–');
    expect(doc.digest).toContain('ملخص دفعة');
  });
});

describe('Word and PowerPoint through the same pipeline', () => {
  const slide = (text: string, embed?: string) => `<p:sld><a:p><a:r><a:t>${text}</a:t></a:r></a:p>${embed ? `<a:blip r:embed="${embed}"/>` : ''}</p:sld>`;
  it('reads slide text in order, and looks only at the picture slide; tiny pictures are skipped', async () => {
    const pptx = writeZip([
      { name: 'ppt/slides/slide2.xml', data: slide('') + '<a:blip r:embed="rId2"/>' },
      { name: 'ppt/slides/slide1.xml', data: slide(PROSE, 'rId9') },
      { name: 'ppt/slides/slide10.xml', data: slide('الأسعار تبدأ من &amp; ٩٥٠ ألف') },
      { name: 'ppt/slides/_rels/slide2.xml.rels', data: '<Relationships><Relationship Id="rId2" Target="../media/image1.jpeg"/></Relationships>' },
      { name: 'ppt/slides/_rels/slide1.xml.rels', data: '<Relationships><Relationship Id="rId9" Target="../media/logo.png"/></Relationships>' },
      { name: 'ppt/media/image1.jpeg', data: await picture() },
      { name: 'ppt/media/logo.png', data: await sharp({ create: { width: 40, height: 40, channels: 3, background: '#000' } }).png().toBuffer() },
    ]);
    expect(officeKind(pptx)).toBe('pptx');
    expect(readPptx(pptx).map((s) => s.text.slice(0, 8))).toEqual([PROSE.slice(0, 8), '', 'الأسعار ']);
    const calls: number[][] = [];
    const doc = await readDocument({ bytes: pptx, kind: 'document', language: 'ar', profile: profile({ attachToFillUpTo: 0 }), tools: tools({ vision: fakeVision(calls) }) });
    expect(doc.stats.skippedImages).toBe(1);
    expect(calls).toEqual([[2]]);
    expect(doc.digest).toContain('& ٩٥٠');
  });

  it('reads a Word file in parts and its pictures', async () => {
    const body = `<w:document><w:body><w:p><w:r><w:t>${PROSE}</w:t></w:r></w:p><w:p><w:r><w:br w:type="page"/></w:r></w:p><w:p><w:r><w:t xml:space="preserve">جدول التسليم</w:t></w:r></w:p></w:body></w:document>`;
    const docx = writeZip([{ name: 'word/document.xml', data: body }, { name: 'word/media/image1.png', data: await sharp({ create: { width: 900, height: 700, channels: 3, background: '#fff' } }).png().toBuffer() }]);
    expect(officeKind(docx)).toBe('docx');
    const parts = readDocx(docx);
    expect(parts.map((p) => [p.text.slice(0, 5), p.pictures.length])).toEqual([[PROSE.slice(0, 5), 0], ['جدول ', 0], ['', 1]]);
    const calls: number[][] = [];
    const doc = await readDocument({ bytes: docx, kind: 'document', language: 'ar', profile: profile({ attachToFillUpTo: 0 }), tools: tools({ vision: fakeVision(calls) }) });
    expect(calls).toEqual([[3]]);
  });

  it('refuses a document that is neither, with a plain message (never a «brochure» guess)', async () => {
    await expect(readDocument({ bytes: Buffer.from('not office'), kind: 'document', language: 'ar', profile: profile(), tools: tools({}) }))
      .rejects.toThrow(/not a Word/);
  });

  it('reads a picture as one page that is always looked at', async () => {
    const doc = await readDocument({ bytes: await picture(2400, 1600), kind: 'image', language: 'ar', profile: profile(), tools: tools({}) });
    expect(doc.pages[0]!.visionReason).toBe('no_text');
    expect(doc.attach).toHaveLength(1);
    expect((await sharp(doc.attach[0]!.image).metadata()).width).toBe(1600);
  });
});

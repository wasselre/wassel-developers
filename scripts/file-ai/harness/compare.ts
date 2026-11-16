/**
 * Proof harness (Sales V1 S5): the old and the new File AI pipeline on the same sample files, with
 * cost, time and accuracy per file and in total. The OCR tool, the image model, the fill model and
 * the PDF tool are choices, so the owner's tests can pick them (docs/file-ai-configuration.md).
 *
 * "old" is the pipeline before S5: pictures and PDFs whole to analysis.model (PDFs over the limit and
 * Word/PowerPoint marked «brochure» unread). "new" is the pages pipeline.
 * Fake mode answers deterministically and spends nothing; live mode spends money and needs the
 * owner's approval (scripts/file-ai/compare-pipelines.mjs refuses it without --yes-spend).
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import { analyzeVisual } from '../../../worker/src/fileAi/analyze.js';
import { DEFAULT_SETTINGS, type Vocabulary } from '../../../worker/src/fileAi/enrichmentRequest.js';
import type { MessagesApi } from '../../../worker/src/fileAi/modelCall.js';
import { parseFileAiProfile, type FileAiProfile } from '../../../worker/src/fileAi/profile.js';
import type { ReaderTools } from '../../../worker/src/fileAi/reader/pipeline.js';
import { anthropicVision } from '../../../worker/src/fileAi/reader/vision.js';
import { noOcr, popplerTools, sharpShrinker, tesseractOcr } from '../../../worker/src/fileAi/reader/tools.js';
import type { OcrEngine, PdfTools } from '../../../worker/src/fileAi/reader/types.js';
import type { Expected } from './samples.js';

/** USD per million tokens (input, output), prompts up to 100K tokens; from docs/ai-billing.md's price book. */
export const PRICES: Record<string, [number, number]> = {
  'claude-haiku-4-5-20251001': [1, 5], 'claude-haiku-4-5': [1, 5], 'claude-haiku-5-5': [0.1, 0.5],
  'claude-sonnet-5-5': [2, 10], 'claude-opus-5-5': [4, 20], fake: [0.1, 0.5],
};
export const costUsd = (model: string, input: number, output: number) => {
  const [i, o] = PRICES[model] ?? PRICES[model.replace(/-\d{8}$/, '')] ?? [NaN, NaN];
  return (input * i + output * o) / 1e6;
};

export interface Choice { ocr: 'tesseract' | 'none' | OcrEngine; visionModel: string; fillModel: string; oldModel: string; pdf: 'poppler' | PdfTools }
export interface Meter { calls: Array<{ model: string; input: number; output: number }> }

/** A recording wrapper: every call's tokens, by model. */
export function metered(api: MessagesApi, meter: Meter): MessagesApi {
  return { async create(p) { const m = await api.create(p); meter.calls.push({ model: p.model, input: m.usage.input_tokens, output: m.usage.output_tokens }); return m; } };
}

/** Deterministic stand-in for the model: answers from what the prompt contains, tokens from its length. */
export function fakeModel(): MessagesApi {
  return {
    async create(p) {
      const tool = p.tools![0] as Anthropic.Tool;
      const text = JSON.stringify(p.messages);
      const images = (text.match(/"type":"image"/g) ?? []).length;
      const docs = (text.match(/"type":"document"/g) ?? []).length;
      let input: Record<string, unknown>;
      if (tool.name === 'page_notes') {
        const blocks = p.messages[0]!.content as Anthropic.ContentBlockParam[];
        const heads = blocks.filter((b): b is Anthropic.TextBlockParam => b.type === 'text' && /^الصفحة \d+/.test(b.text));
        input = { pages: heads.map((b) => {
          const page = Number(/^الصفحة (\d+)/.exec(b.text)![1]);
          return /plan/i.test(b.text) || /لا نص فيها/.test(b.text)
            ? { page, kind: 'floor_plan', visible_text: 'Ground floor plan, bedroom 3.40 x 4.20', names: [], summary: 'A unit floor plan with room dimensions.' }
            : { page, kind: 'text', visible_text: '', names: [], summary: 'A page of text about a residential project.' };
        }) };
      } else if (tool.name === 'section_notes') {
        input = { summary: 'Pages about a residential project.', facts: [], names: [] };
      } else {
        const plan = /floor plan/i.test(text);
        const prose = /residential project|handover/i.test(text);
        const primary = plan ? 'unit_plan' : docs ? 'brochure' : prose ? (/handover/.test(text) ? 'design' : 'brochure') : 'raw_photo';
        const names = /Synthetic Heights/.test(text) ? ['Synthetic Heights'] : [];
        input = { description: 'Synthetic description', primary_category: primary, asset_nature: plan ? 'graphic_design' : prose ? 'graphic_design' : 'real',
          acquisition_source: 'internal', usage_rights: 'needs_review', production_state: 'final', tags: ['synthetic'], detected_names: names };
      }
      const inputTokens = Math.ceil(text.length / 4) - images * 0 + images * 1200 + docs * 3000;
      return { id: 'fake', type: 'message', role: 'assistant', model: p.model, stop_reason: 'tool_use', stop_sequence: null,
        usage: { input_tokens: inputTokens, output_tokens: Math.ceil(JSON.stringify(input).length / 4) } as Anthropic.Usage,
        content: [{ type: 'tool_use', id: 't', name: tool.name, input } as Anthropic.ToolUseBlock] } as Anthropic.Message;
    },
  };
}

export const HARNESS_VOCAB: Vocabulary = {
  subjects: ['exterior', 'interior', 'plan', 'aerial', 'amenity', 'pool', 'facade', 'render', 'logo', 'text_card'].map((v) => ({ value: v, label_ar: v })),
  primary: ['raw_photo', 'design', 'unit_plan', 'brochure', 'hero_image'].map((v) => ({ value: v, label_ar: v })),
  nature: ['real', 'graphic_design', 'cgi_render', 'ai_generated', 'screenshot'].map((v) => ({ value: v, label_ar: v })),
  acquisition: ['internal', 'developer', 'competitor', 'client', 'public', 'unknown'].map((v) => ({ value: v, label_ar: v })),
  rights: ['approved', 'needs_review', 'do_not_use'].map((v) => ({ value: v, label_ar: v })),
  state: ['raw', 'edited', 'final'].map((v) => ({ value: v, label_ar: v })),
  targets: [{ model: 'all_projects', label_ar: 'المشاريع', label_en: 'Projects' }],
};

export interface FileRun { pipeline: 'old' | 'new'; ok: boolean; error?: string; ms: number; usd: number; calls: number; result?: Record<string, unknown>; names?: string[]; score: Score }
export interface Score { primary: boolean | null; nature: boolean | null; subjects: number | null; names: number | null }

export function score(exp: Expected, result: Record<string, unknown> | undefined, names: string[] = []): Score {
  if (!result) return { primary: false, nature: exp.asset_nature ? false : null, subjects: exp.subjects ? 0 : null, names: exp.names ? 0 : null };
  const subs = (result.subjects as string[] | undefined) ?? [];
  const jaccard = (a: string[], b: string[]) => { const u = new Set([...a, ...b]); return u.size ? a.filter((x) => b.includes(x)).length / u.size : 1; };
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
  return {
    primary: result.primary_category === exp.primary_category,
    nature: exp.asset_nature ? result.asset_nature === exp.asset_nature : null,
    subjects: exp.subjects ? jaccard(subs, exp.subjects) : null,
    names: exp.names ? exp.names.filter((n) => names.some((m) => norm(m).includes(norm(n)))).length / exp.names.length : null,
  };
}

export function profileFor(base: Record<string, any>, choice: Choice): FileAiProfile {
  const raw = structuredClone(base);
  raw.analysis.model = choice.oldModel;
  raw.analysis.pages.fillModel = choice.fillModel;
  raw.analysis.pages.vision.model = choice.visionModel;
  if (typeof choice.ocr === 'string') raw.analysis.pages.ocr.engine = choice.ocr;
  return parseFileAiProfile(raw);
}

export async function compare({ dir, expected, base, choice, api, toJpeg }: {
  dir: string; expected: Expected[]; base: Record<string, any>; choice: Choice; api: (op: string) => MessagesApi; toJpeg: (b: Buffer) => Promise<Buffer>;
}) {
  const runs: Array<{ file: string; kind: string; old: FileRun; new: FileRun }> = [];
  for (const exp of expected) {
    const bytes = await readFile(join(dir, exp.file));
    const one = async (pipeline: 'old' | 'new'): Promise<FileRun> => {
      const meter: Meter = { calls: [] };
      const profile = profileFor(base, choice);
      const tools: ReaderTools = {
        pdf: choice.pdf === 'poppler' ? popplerTools : choice.pdf,
        ocr: choice.ocr === 'tesseract' ? tesseractOcr : choice.ocr === 'none' ? noOcr : choice.ocr,
        vision: anthropicVision(metered(api('vision'), meter), profile.pages.vision.model, profile.pages.vision.effort, profile.pages.vision.maxOutputTokens),
        shrink: sharpShrinker, notes: metered(api('notes'), meter),
      };
      const started = Date.now();
      // Before S5 a Word or PowerPoint file, or a PDF over the limit, was marked «brochure» without being read.
      if (pipeline === 'old' && (exp.kind === 'document' || (exp.kind === 'pdf' && bytes.length > profile.limits.pdfBytes))) {
        const result = { primary_category: 'brochure', primary_category_fallback: true };
        return { pipeline, ok: true, ms: 0, usd: 0, calls: 0, result, names: [], score: score(exp, result) };
      }
      try {
        const out = await analyzeVisual({ bytes, kind: exp.kind, pipeline: pipeline === 'old' ? 'classic' : 'pages', profile, settings: { ...DEFAULT_SETTINGS, autoLink: true },
          vocab: HARNESS_VOCAB, fill: metered(api('fill'), meter), tools, toJpeg });
        const usd = meter.calls.reduce((s, c) => s + costUsd(c.model, c.input, c.output), 0);
        return { pipeline, ok: true, ms: Date.now() - started, usd, calls: meter.calls.length, result: out.result, names: out.names, score: score(exp, out.result, out.names) };
      } catch (e) {
        const usd = meter.calls.reduce((s, c) => s + costUsd(c.model, c.input, c.output), 0);
        return { pipeline, ok: false, error: e instanceof Error ? e.message : String(e), ms: Date.now() - started, usd, calls: meter.calls.length, score: score(exp, undefined) };
      }
    };
    runs.push({ file: exp.file, kind: exp.kind, old: await one('old'), new: await one('new') });
  }
  const total = (p: 'old' | 'new') => {
    const rs = runs.map((r) => r[p]);
    const avg = (xs: Array<number | boolean | null>) => { const v = xs.filter((x): x is number | boolean => x !== null).map(Number); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    return { usd: rs.reduce((s, r) => s + r.usd, 0), ms: rs.reduce((s, r) => s + r.ms, 0), failed: rs.filter((r) => !r.ok).length,
      primary: avg(rs.map((r) => r.score.primary)), nature: avg(rs.map((r) => r.score.nature)), subjects: avg(rs.map((r) => r.score.subjects)), names: avg(rs.map((r) => r.score.names)) };
  };
  return { choice: { ...choice, ocr: typeof choice.ocr === 'string' ? choice.ocr : choice.ocr.name, pdf: typeof choice.pdf === 'string' ? choice.pdf : choice.pdf.name }, runs, totals: { old: total('old'), new: total('new') } };
}

export function markdown(report: Awaited<ReturnType<typeof compare>>): string {
  const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`);
  const rows = report.runs.map((r) => `| ${r.file} | ${r.kind} | ${r.old.ok ? r.old.result?.primary_category ?? '—' : 'FAILED'} | ${r.new.ok ? r.new.result?.primary_category ?? '—' : `FAILED: ${r.new.error?.slice(0, 60)}`} | $${r.old.usd.toFixed(5)} / $${r.new.usd.toFixed(5)} | ${r.old.ms} / ${r.new.ms} ms |`);
  const t = report.totals;
  return [`Choices: OCR ${report.choice.ocr}, image model ${report.choice.visionModel}, fill model ${report.choice.fillModel}, old model ${report.choice.oldModel}, PDF tool ${report.choice.pdf}`, '',
    '| File | Kind | Old category | New category | Cost old / new | Time old / new |', '| --- | --- | --- | --- | --- | --- |', ...rows, '',
    `| Total | Cost | Time | Failed | Category right | Nature right | Subjects | Names found |`, '| --- | --- | --- | --- | --- | --- | --- | --- |',
    `| Old | $${t.old.usd.toFixed(4)} | ${t.old.ms} ms | ${t.old.failed} | ${pct(t.old.primary)} | ${pct(t.old.nature)} | ${pct(t.old.subjects)} | ${pct(t.old.names)} |`,
    `| New | $${t.new.usd.toFixed(4)} | ${t.new.ms} ms | ${t.new.failed} | ${pct(t.new.primary)} | ${pct(t.new.nature)} | ${pct(t.new.subjects)} | ${pct(t.new.names)} |`].join('\n');
}

/** A cost estimate before any call: from page counts and sizes, at the chosen models' prices. */
export function estimateUsd(files: Array<{ kind: string; pages: number; bytes: number }>, choice: Choice): { old: number; new: number } {
  let old = 0; let neu = 0;
  for (const f of files) {
    if (f.kind === 'image') old += costUsd(choice.oldModel, 1800, 400);
    else if (f.kind === 'pdf' && f.bytes <= 20 * 1024 * 1024) old += costUsd(choice.oldModel, 2400 * f.pages + 1500, 400);
    // Assume half the pages need the image model, ~1,300 input tokens a page image, 250 output tokens a note.
    const vision = Math.ceil(f.pages * 0.5);
    neu += costUsd(choice.visionModel, vision * 1300 + Math.ceil(vision / 6) * 400, vision * 250);
    neu += costUsd(choice.fillModel, Math.min(f.pages, 25) * 900 + 1500, 500);
  }
  return { old, new: neu };
}

/**
 * config/file-ai.json, read at run time (Sales V1 S5). Before S5 the worker copied the model, the token
 * limit and every size limit into code, so the settings file changed nothing. Every value the worker
 * uses comes from here now, validated once; a bad file stops the lane rather than run on guesses.
 */
import { readFileSync } from 'node:fs';

export type Pipeline = 'classic' | 'pages';
export type OcrEngineName = 'tesseract' | 'none';

export interface FileAiProfile {
  model: string;
  maxOutputTokens: number;
  /** One retry with this many output tokens when an answer is cut off; then the job fails visibly. */
  retryOutputTokens: number;
  /** effort for models that take it (Haiku 5.5 and later); omitted for Haiku 4.5. */
  effort: 'low' | 'medium' | 'high' | null;
  pipeline: Pipeline;
  limits: { pdfBytes: number; mediaBytes: number; videoFrames: number; imageLongEdgePx: number; transcriptPromptCharacters: number };
  pages: {
    /** Model of the final structured call that fills the fields in the pages pipeline. */
    fillModel: string;
    fillEffort: 'low' | 'medium' | 'high' | null;
    renderDpi: number;
    pageLongEdgePx: number;
    /** Pages read and rendered together; there is no limit on the number of batches. */
    batchPages: number;
    ocr: { engine: OcrEngineName; languages: string; belowTextCharacters: number };
    vision: { model: string; effort: 'low' | 'medium' | 'high' | null; pagesPerCall: number; maxOutputTokens: number };
    triggers: { minTextCharacters: number; numericTokenShare: number; minImageEdgePx: number };
    /** Page images attached straight to the fill call when at most this many need looking at. */
    attachToFillUpTo: number;
    pageTextCharacters: number;
    digestCharacters: number;
    notesMaxOutputTokens: number;
  };
}

type Raw = Record<string, any>;
const num = (v: unknown, name: string, min: number, max: number): number => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new Error(`config/file-ai.json: ${name} must be a number from ${min} to ${max}`);
  return v;
};
const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`config/file-ai.json: ${name} is required`);
  return v.trim();
};
const effortOf = (v: unknown, name: string): 'low' | 'medium' | 'high' | null => {
  if (v === undefined || v === null) return null;
  if (v === 'low' || v === 'medium' || v === 'high') return v;
  throw new Error(`config/file-ai.json: ${name} must be low, medium or high`);
};

export function parseFileAiProfile(raw: Raw): FileAiProfile {
  const a = raw?.analysis;
  if (!a || a.provider !== 'anthropic') throw new Error('config/file-ai.json: analysis.provider must be anthropic');
  const p = a.pages ?? {};
  const pipeline = a.pipeline ?? 'classic';
  if (pipeline !== 'classic' && pipeline !== 'pages') throw new Error('config/file-ai.json: analysis.pipeline must be classic or pages');
  const engine = p.ocr?.engine ?? 'tesseract';
  if (engine !== 'tesseract' && engine !== 'none') throw new Error('config/file-ai.json: analysis.pages.ocr.engine must be tesseract or none');
  const maxOutputTokens = num(a.maxOutputTokens, 'analysis.maxOutputTokens', 200, 16000);
  return {
    model: str(a.model, 'analysis.model'),
    maxOutputTokens,
    retryOutputTokens: num(a.retryOutputTokens ?? maxOutputTokens * 3, 'analysis.retryOutputTokens', maxOutputTokens, 16000),
    effort: effortOf(a.effort, 'analysis.effort'),
    pipeline,
    limits: {
      pdfBytes: num(a.limits?.pdfBytes, 'analysis.limits.pdfBytes', 1, 1e10),
      mediaBytes: num(a.limits?.mediaBytes, 'analysis.limits.mediaBytes', 1, 1e10),
      videoFrames: num(a.limits?.videoFrames, 'analysis.limits.videoFrames', 0, 20),
      imageLongEdgePx: num(a.limits?.imageLongEdgePx, 'analysis.limits.imageLongEdgePx', 256, 4096),
      transcriptPromptCharacters: num(a.limits?.transcriptPromptCharacters, 'analysis.limits.transcriptPromptCharacters', 100, 200000),
    },
    pages: {
      fillModel: str(p.fillModel ?? a.model, 'analysis.pages.fillModel'),
      fillEffort: effortOf(p.fillEffort, 'analysis.pages.fillEffort'),
      renderDpi: num(p.renderDpi ?? 72, 'analysis.pages.renderDpi', 36, 300),
      pageLongEdgePx: num(p.pageLongEdgePx ?? 1024, 'analysis.pages.pageLongEdgePx', 256, 2048),
      batchPages: num(p.batchPages ?? 20, 'analysis.pages.batchPages', 1, 200),
      ocr: {
        engine,
        languages: str(p.ocr?.languages ?? 'ara+eng', 'analysis.pages.ocr.languages'),
        belowTextCharacters: num(p.ocr?.belowTextCharacters ?? 40, 'analysis.pages.ocr.belowTextCharacters', 0, 10000),
      },
      vision: {
        model: str(p.vision?.model ?? 'claude-haiku-5-5', 'analysis.pages.vision.model'),
        effort: effortOf(p.vision?.effort, 'analysis.pages.vision.effort'),
        pagesPerCall: num(p.vision?.pagesPerCall ?? 6, 'analysis.pages.vision.pagesPerCall', 1, 20),
        maxOutputTokens: num(p.vision?.maxOutputTokens ?? 3000, 'analysis.pages.vision.maxOutputTokens', 256, 16000),
      },
      triggers: {
        minTextCharacters: num(p.triggers?.minTextCharacters ?? 200, 'analysis.pages.triggers.minTextCharacters', 0, 100000),
        numericTokenShare: num(p.triggers?.numericTokenShare ?? 0.45, 'analysis.pages.triggers.numericTokenShare', 0, 1),
        minImageEdgePx: num(p.triggers?.minImageEdgePx ?? 200, 'analysis.pages.triggers.minImageEdgePx', 0, 4096),
      },
      attachToFillUpTo: num(p.attachToFillUpTo ?? 1, 'analysis.pages.attachToFillUpTo', 0, 10),
      pageTextCharacters: num(p.pageTextCharacters ?? 2500, 'analysis.pages.pageTextCharacters', 200, 50000),
      digestCharacters: num(p.digestCharacters ?? 60000, 'analysis.pages.digestCharacters', 2000, 400000),
      notesMaxOutputTokens: num(p.notesMaxOutputTokens ?? 2000, 'analysis.pages.notesMaxOutputTokens', 256, 16000),
    },
  };
}

let cached: FileAiProfile | null = null;

/** The shipped profile, read once per process. */
export function fileAiProfile(): FileAiProfile {
  if (!cached) {
    const raw = JSON.parse(readFileSync(new URL('../../../config/file-ai.json', import.meta.url), 'utf8')) as Raw;
    cached = parseFileAiProfile(raw);
  }
  return cached;
}

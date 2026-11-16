/**
 * Reading a picture, a PDF or an Office document and filling its fields, by either pipeline.
 * Pure of the database: runEnrichmentJob supplies the bytes, the settings and the lists, and the
 * proof harness (scripts/file-ai/compare-pipelines.mjs) calls the same functions with its own tools.
 */
import type Anthropic from '@anthropic-ai/sdk';
import { buildEnrichmentRequest, detectedNames, normalizeAnswer, type CompanySettings, type Vocabulary } from './enrichmentRequest.js';
import { callTool, fileAiMessages, type MessagesApi } from './modelCall.js';
import type { FileAiProfile, Pipeline } from './profile.js';
import { readDocument, type ReaderTools } from './reader/pipeline.js';
import { anthropicVision } from './reader/vision.js';
import { noOcr, popplerTools, sharpShrinker, tesseractOcr } from './reader/tools.js';
import type { ReadStats } from './reader/types.js';

export interface FillOutcome {
  /** The result for file_enrichment_complete (links added by the caller). */
  result: Record<string, unknown>;
  names: string[];
  usage: Array<{ operation: string; model: string; input: number; output: number }>;
  read: ReadStats | null;
  pipeline: Pipeline;
}

export function defaultReaderTools(profile: FileAiProfile): ReaderTools {
  const vision = profile.pages.vision;
  return {
    pdf: popplerTools,
    ocr: profile.pages.ocr.engine === 'tesseract' ? tesseractOcr : noOcr,
    vision: anthropicVision(fileAiMessages('vision'), vision.model, vision.effort, vision.maxOutputTokens),
    shrink: sharpShrinker,
    notes: fileAiMessages('notes'),
  };
}

/** The one structured call. */
export async function fillFields({ kind, blocks, transcript, digest, model, effort, profile, settings, vocab, api }: {
  kind: string; blocks: Anthropic.ContentBlockParam[]; transcript: string; digest: string; model: string;
  effort: 'low' | 'medium' | 'high' | null; profile: FileAiProfile; settings: CompanySettings; vocab: Vocabulary; api: MessagesApi;
}): Promise<{ result: Record<string, unknown>; names: string[]; usage: Anthropic.Usage }> {
  const req = buildEnrichmentRequest({ kind, vocab, settings, transcript, digest });
  const answer = await callTool<Record<string, unknown>>(api, {
    model, effort, maxTokens: profile.maxOutputTokens, retryTokens: profile.retryOutputTokens, tool: req.tool,
    content: [...blocks, { type: 'text', text: req.prompt }],
  }, 'fill');
  return { result: normalizeAnswer(answer.input, kind, vocab, settings, answer.model), names: detectedNames(answer.input), usage: answer.usage };
}

/**
 * A picture, PDF or Office document. Word and PowerPoint always take the pages pipeline (the classic
 * one never read them; they were marked «brochure» unread). A PDF over the classic size limit takes
 * it too, instead of being marked «brochure» unread.
 */
export async function analyzeVisual({ bytes, kind, pipeline, profile, settings, vocab, fill, tools, toJpeg }: {
  bytes: Buffer; kind: 'image' | 'pdf' | 'document'; pipeline: Pipeline; profile: FileAiProfile; settings: CompanySettings;
  vocab: Vocabulary; fill: MessagesApi; tools: ReaderTools; toJpeg: (bytes: Buffer) => Promise<Buffer>;
}): Promise<FillOutcome> {
  const usePages = pipeline === 'pages' || kind === 'document' || (kind === 'pdf' && bytes.length > profile.limits.pdfBytes);
  const usage: FillOutcome['usage'] = [];
  if (!usePages) {
    const blocks: Anthropic.ContentBlockParam[] = kind === 'image'
      ? [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: (await toJpeg(bytes)).toString('base64') } }]
      : [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: bytes.toString('base64') } }];
    const out = await fillFields({ kind, blocks, transcript: '', digest: '', model: profile.model, effort: profile.effort, profile, settings, vocab, api: fill });
    usage.push({ operation: 'fill', model: profile.model, input: out.usage.input_tokens, output: out.usage.output_tokens });
    return { result: { ...out.result, pipeline: 'classic' }, names: out.names, usage, read: null, pipeline: 'classic' };
  }
  const doc = await readDocument({ bytes, kind, language: settings.language, profile, tools, log: (m) => console.log(m) });
  if (!doc.digest.trim() && doc.attach.length === 0) {
    throw new Error('Nothing readable was found in this file. / لم يُعثر على محتوى مقروء في هذا الملف.');
  }
  const blocks: Anthropic.ContentBlockParam[] = doc.attach.map((a) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: a.image.toString('base64') } }));
  const out = await fillFields({ kind, blocks, transcript: '', digest: doc.digest, model: profile.pages.fillModel, effort: profile.pages.fillEffort, profile, settings, vocab, api: fill });
  usage.push({ operation: 'fill', model: profile.pages.fillModel, input: out.usage.input_tokens, output: out.usage.output_tokens });
  return {
    result: { ...out.result, pipeline: 'pages', read: { pages: doc.stats.pages, ocr: doc.stats.ocrPages, vision: doc.stats.visionPages } },
    names: out.names, usage, read: doc.stats, pipeline: 'pages',
  };
}

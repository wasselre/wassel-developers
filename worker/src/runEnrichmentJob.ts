/**
 * File AI enrichment job (file_enrichment_jobs queue): image, PDF, Word, PowerPoint, video, audio.
 *
 * The company's settings (Settings → File AI) decide which types are read, which fields are filled,
 * which record types are linked and how sure a match must be. config/file-ai.json decides the models,
 * limits and the reading pipeline (fileAi/profile.ts):
 *   image, pdf → classic (the file whole to the model) or pages (fileAi/reader/pipeline.ts);
 *   document   → pages always (Word and PowerPoint were marked «brochure» unread before S5);
 *   video      → sampled frames + the spoken transcript (fal wizper, metered);
 *   audio      → the transcript only.
 * Results are applied directly (no AI review); file_enrichment_complete re-validates every value and
 * marks it as the AI's, guessed values as guessed. A file that yields nothing readable, or an AI answer
 * cut off twice, FAILS the job with a plain message: nothing is ever marked done on a guess.
 */
import Anthropic from '@anthropic-ai/sdk';
import { isAiBudgetRefusal } from './lib/aiUsage.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { WorkerEnv } from './env.js';
import { callRole } from './ai/roles.js';
import type { ProviderKind, RoleConfig, RoleParams } from './ai/types.js';
import {
  toTempFile, cleanup, probeDurationMs, hasAudioStream, extractAudio, sampleFrames,
  imageToBoundedJpeg,
} from './marketing/content/ffmpegMedia.js';
import { transcribeAudioUrl } from './marketing/content/falTranscribe.js';
import { withPrivateAudio } from './fileAi/privateAudio.js';
import { buildEnrichmentRequest, loadVocabulary, normalizeAnswer, readCompanySettings, type CompanySettings, type Vocabulary } from './fileAi/enrichmentRequest.js';
import { analyzeVisual, defaultReaderTools, fillFields } from './fileAi/analyze.js';
import { fileAiMessages, type MessagesApi } from './fileAi/modelCall.js';
import { fileAiProfile, type FileAiProfile } from './fileAi/profile.js';
import type { ReaderTools } from './fileAi/reader/pipeline.js';

export interface EnrichmentJob {
  id: string;
  fileId: string;
  attempts: number;
  storageBucket: string;
  storagePath: string;
  mimeType: string;
  kind: string;
  sizeBytes: number;
  originalName: string;
  documentType: string;
}

// ── Asset enrich v2 (Post Creative Director, ADDITIVE — 2026-09-02) ─────────
// Behind mos_settings.creative_writer.asset_enrich_v2. When on, IMAGE
// enrichment routes through the shared AI-role adapter (callRole) with an
// explicit RoleConfig resolved from mos_settings.ai_roles.asset_enrich_v2, and
// the model additionally proposes has_text / headline_space / ocr_text /
// scene_subjects, applied via the file_enrichment_apply_v2 RPC. When the flag
// is off — or the role row is absent/invalid — the original Haiku tool path
// below runs UNTOUCHED.

/** Closed scene-subject list (mirrors the _29 file_document_types seed). */
export const SCENE_SUBJECTS = [
  'exterior', 'interior', 'plan', 'aerial', 'lifestyle', 'people', 'amenity', 'pool',
  'kitchen', 'bedroom', 'majlis', 'facade', 'garden', 'street', 'render', 'logo', 'text_card',
] as const;
export type SceneSubject = (typeof SCENE_SUBJECTS)[number];

export const HEADLINE_SPACES = ['none', 'top', 'bottom', 'left', 'right', 'center'] as const;
export type HeadlineSpace = (typeof HEADLINE_SPACES)[number];

const V2_LLM_PROVIDERS = new Set<string>(['anthropic', 'openai_compat']);

/**
 * Resolve the asset_enrich_v2 RoleConfig, or null when the v2 path should NOT
 * run (flag off, role absent, role invalid — each logged, never silent).
 */
async function resolveAssetEnrichV2Role(supabase: SupabaseClient): Promise<RoleConfig | null> {
  const { data: cw, error: cwErr } = await supabase
    .from('mos_settings').select('value').eq('key', 'creative_writer').maybeSingle();
  if (cwErr) {
    console.error(`[enrich] mos_settings.creative_writer read failed: ${cwErr.message} — v2 disabled for this run`);
    return null;
  }
  const cwVal = (cw as { value?: unknown } | null)?.value;
  const flagOn = cwVal !== null && typeof cwVal === 'object' && !Array.isArray(cwVal)
    && (cwVal as Record<string, unknown>).asset_enrich_v2 === true;
  if (!flagOn) return null;

  const { data: ar, error: arErr } = await supabase
    .from('mos_settings').select('value').eq('key', 'ai_roles').maybeSingle();
  if (arErr) {
    console.error(`[enrich] mos_settings.ai_roles read failed: ${arErr.message} — v2 disabled for this run`);
    return null;
  }
  const roles = (ar as { value?: unknown } | null)?.value;
  const raw = roles !== null && typeof roles === 'object' && !Array.isArray(roles)
    ? (roles as Record<string, unknown>).asset_enrich_v2 : undefined;
  if (raw === undefined || raw === null) {
    console.error('[enrich] creative_writer.asset_enrich_v2 is ON but mos_settings.ai_roles.asset_enrich_v2 is absent — falling back to the Haiku tool path');
    return null;
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    console.error('[enrich] ai_roles.asset_enrich_v2 is not an object — falling back to the Haiku tool path');
    return null;
  }
  const o = raw as Record<string, unknown>;
  const provider = o.provider === undefined ? 'anthropic' : o.provider;
  if (typeof provider !== 'string' || !V2_LLM_PROVIDERS.has(provider)) {
    console.error(`[enrich] ai_roles.asset_enrich_v2.provider '${String(o.provider)}' is not an LLM provider — falling back to the Haiku tool path`);
    return null;
  }
  if (typeof o.model !== 'string' || !o.model.trim()) {
    console.error('[enrich] ai_roles.asset_enrich_v2.model is missing — falling back to the Haiku tool path');
    return null;
  }
  const cfg: RoleConfig = { provider: provider as ProviderKind, model: o.model.trim() };
  if (o.version !== undefined && o.version !== null) cfg.version = String(o.version);
  if (o.params !== null && typeof o.params === 'object' && !Array.isArray(o.params)) {
    cfg.params = o.params as RoleParams;
  }
  return cfg;
}

/** Extra fields the v2 vision pass proposes (parsed + validated before apply). */
interface EnrichV2Fields {
  has_text: boolean | null;
  headline_space: HeadlineSpace | null;
  ocr_text: string | null;
  scene_subjects: SceneSubject[];
}

function parseV2Fields(out: Record<string, unknown>): EnrichV2Fields {
  const has_text = typeof out.has_text === 'boolean' ? out.has_text : null;
  const headline_space = typeof out.headline_space === 'string'
    && (HEADLINE_SPACES as readonly string[]).includes(out.headline_space)
    ? (out.headline_space as HeadlineSpace) : null;
  const ocr_text = typeof out.ocr_text === 'string' && out.ocr_text.trim()
    ? out.ocr_text.trim().slice(0, 500) : null;
  const scene_subjects = Array.isArray(out.scene_subjects)
    ? ([...new Set(out.scene_subjects.filter(
        (s): s is SceneSubject => typeof s === 'string' && (SCENE_SUBJECTS as readonly string[]).includes(s),
      ))]) : [];
  return { has_text, headline_space, ocr_text, scene_subjects };
}

export interface RunEnrichmentJobArgs {
  supabase: SupabaseClient;
  env?: WorkerEnv;
  allowImageV2?: boolean;
  job: EnrichmentJob;
  /** Swapped by tests and the proof harness; production uses the shipped profile and metered calls. */
  deps?: { profile?: FileAiProfile; fill?: MessagesApi; tools?: ReaderTools };
}

/** A file the worker could not read: the job fails with this plain message. */
export class FileUnreadable extends Error {}

/** Returns the result jsonb for file_enrichment_complete. Throws on any failure — the lane records it. */
export async function runEnrichmentJob(
  { supabase, job, allowImageV2 = true, deps }: RunEnrichmentJobArgs,
): Promise<Record<string, unknown>> {
  const kind = job.kind;
  const profile = deps?.profile ?? fileAiProfile();
  if (!['image', 'pdf', 'document', 'video', 'audio'].includes(kind)) {
    throw new FileUnreadable(`This file type (${kind}) is not read by File AI. / هذا النوع من الملفات لا يقرؤه الذكاء الاصطناعي.`);
  }
  const settings = await readCompanySettings(supabase);
  if (!settings.readKinds.includes(kind)) {
    throw new FileUnreadable('This file type is switched off in Settings → File AI. / هذا النوع من الملفات موقوف في الإعدادات ← قراءة الملفات.');
  }
  const vocab = await loadVocabulary(supabase, kind, settings);
  const fill = deps?.fill ?? fileAiMessages('fill');

  let result: Record<string, unknown>;
  let names: string[] = [];
  if (kind === 'image' || kind === 'pdf' || kind === 'document') {
    const bytes = await download(supabase, job);
    const v2Role = allowImageV2 && kind === 'image' && profile.pipeline === 'classic' ? await resolveAssetEnrichV2Role(supabase) : null;
    if (v2Role) {
      const jpeg = await boundedJpeg(bytes, job.mimeType);
      result = await runImageV2(supabase, job, v2Role, jpeg, kind, vocab, settings);
    } else {
      const out = await analyzeVisual({
        bytes, kind, pipeline: profile.pipeline, profile, settings, vocab, fill,
        tools: deps?.tools ?? defaultReaderTools(profile), toJpeg: (b) => boundedJpeg(b, job.mimeType),
      });
      result = out.result; names = out.names;
    }
  } else {
    const media = await readMedia(supabase, job, kind, profile);
    const out = await fillFields({ kind, blocks: media.blocks, transcript: media.transcript, digest: '', model: profile.model,
      effort: profile.effort, profile, settings, vocab, api: fill });
    result = { ...out.result, pipeline: 'classic' }; names = out.names;
  }

  // Links: the names the AI read, matched to records of the types the settings allow (deterministic,
  // service-only file_ai_link_candidates). file_enrichment_complete applies them by each type's threshold.
  if (names.length > 0 && settings.autoLink && settings.linkTargets.length > 0) {
    const links = await linkCandidates(supabase, names, settings);
    if (links.length) result.links = links;
  }
  console.log(`[enrich] job=${job.id} kind=${kind} pipeline=${String(result.pipeline)} fields=${Object.keys(result).filter((k) => !['model', 'pipeline', 'read', 'guessed', 'links'].includes(k)).length} guessed=${(result.guessed as string[] | undefined)?.join('+') ?? '-'} names=${names.length} links=${(result.links as unknown[] | undefined)?.length ?? 0}`);
  return result;
}

async function boundedJpeg(bytes: Buffer, mimeType: string): Promise<Buffer> {
  // Always re-encode through ffmpeg: the stored mime_type often disagrees with the content.
  try { return await imageToBoundedJpeg(bytes, (mimeType || '').split('/')[1] || 'img'); }
  catch (e) {
    throw new FileUnreadable(`This picture could not be decoded (${e instanceof Error ? e.message : String(e)}). / تعذّر فتح هذه الصورة.`);
  }
}

async function linkCandidates(supabase: SupabaseClient, names: string[], settings: CompanySettings): Promise<unknown[]> {
  const models = settings.linkTargets.map((t) => t.model);
  const { data, error } = await supabase.rpc('file_ai_link_candidates', { p_names: names, p_models: models });
  if (!error) return Array.isArray(data) ? data : [];
  // A database before 20261116500000: the old project and developer matcher.
  if (error.code === 'PGRST202' || error.code === '42883') {
    const old = await supabase.rpc('file_link_suggest', { p_names: names });
    return !old.error && Array.isArray(old.data) ? old.data : [];
  }
  // A failed match is not a failed reading: the fields still apply, without links.
  console.error(`[enrich] link candidates failed: ${error.message}`);
  return [];
}

/** Video and audio: the transcript (kept on the file) and, for video, sampled frames. */
async function readMedia(supabase: SupabaseClient, job: EnrichmentJob, kind: string, profile: FileAiProfile): Promise<{ blocks: Anthropic.ContentBlockParam[]; transcript: string }> {
  if (job.sizeBytes > profile.limits.mediaBytes) {
    throw new FileUnreadable(`This file is larger than ${Math.round(profile.limits.mediaBytes / 1048576)} MB, so it was not read. / هذا الملف أكبر من الحد فلم تتم قراءته.`);
  }
  const blocks: Anthropic.ContentBlockParam[] = [];
  let transcript = '';
  const bytes = await download(supabase, job);
  const tmp = await toTempFile(bytes, kind === 'video' ? 'mp4' : 'm4a');
  try {
    const durationMs = await probeDurationMs(tmp.path).catch(() => 0);
    if (await hasAudioStream(tmp.path).catch(() => false)) {
      try {
        const audio = await extractAudio(tmp.path);
        const tx = await withPrivateAudio(supabase, audio, (url) => transcribeAudioUrl(url, durationMs || null, {
          track: { area: 'internal', callSite: 'worker/runEnrichmentJob', operation: 'transcribe', feature: 'file_tagging' },
          language: null, // auto-detect: Saudi Arabic stays Arabic, English stays English
        }));
        transcript = (tx.text ?? '').trim().slice(0, profile.limits.transcriptPromptCharacters);
        // Keep what was just paid for; never overwrite an existing transcript.
        const { error: txErr } = await supabase.from('file_transcripts').upsert(
          {
            file_id: job.fileId, provider: tx.provider, model: tx.model, language: tx.language,
            text: (tx.text ?? '').trim(), segments: tx.segments ?? [], duration_ms: durationMs || null,
            cost_usd: tx.costUsd ?? null, status: 'done', raw: { _source: 'worker/runEnrichmentJob' },
          },
          { onConflict: 'file_id', ignoreDuplicates: true },
        );
        if (txErr) console.error(`[enrich] job=${job.id} could not store transcript: ${txErr.message}`);
      } catch (e) {
        // A budget refusal is not a failed transcript: the whole job waits for AI budget.
        if (isAiBudgetRefusal(e)) throw e;
        console.log(`[enrich] job=${job.id} transcribe failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (kind === 'video' && durationMs && profile.limits.videoFrames > 0) {
      try {
        const frames = await sampleFrames(tmp.path, durationMs, profile.limits.videoFrames);
        for (const f of frames) blocks.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: f.jpeg.toString('base64') } });
      } catch (e) {
        console.log(`[enrich] job=${job.id} frames failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  } finally {
    await cleanup(tmp.dir).catch(() => {});
  }
  if (blocks.length === 0 && !transcript) {
    throw new FileUnreadable('No speech or pictures could be read from this file. / لم يُعثر على كلام أو صور مقروءة في هذا الملف.');
  }
  return { blocks, transcript };
}

/**
 * Asset enrich v2 (ADDITIVE 2026-09-02, generic worker only: the AI worker's lane passes
 * allowImageV2 false). Images through the shared role adapter, plus the visual fields applied by
 * file_enrichment_apply_v2.
 */
async function runImageV2(supabase: SupabaseClient, job: EnrichmentJob, v2Role: RoleConfig, jpeg: Buffer, kind: string,
  vocab: Vocabulary, settings: CompanySettings): Promise<Record<string, unknown>> {
  const req = buildEnrichmentRequest({ kind, vocab, settings, transcript: '', digest: '' });
  interface EnrichModelOutput extends Record<string, unknown> { has_text?: unknown; headline_space?: unknown; ocr_text?: unknown; scene_subjects?: unknown }
  const v2Schema: Record<string, unknown> = {
    type: 'object',
    properties: {
      ...(req.tool.input_schema.properties as Record<string, unknown>),
      has_text: { type: 'boolean', description: 'هل تحمل الصورة نصاً مقروءاً ذا معنى (عنوان، سعر، شعار نصي)؟' },
      headline_space: { type: 'string', enum: [...HEADLINE_SPACES], description: 'أين تتوفر مساحة فارغة تصلح لعنوان رئيسي فوق الصورة دون حجب عنصر مهم.' },
      ocr_text: { type: 'string', maxLength: 500, description: 'كل النص الظاهر في الصورة منسوخاً حرفياً (٥٠٠ حرف كحد أقصى؛ سلسلة فارغة إن لم يوجد نص).' },
      scene_subjects: { type: 'array', items: { type: 'string', enum: [...SCENE_SUBJECTS] }, description: 'تصنيف محتوى المشهد — من القائمة المغلقة فقط.' },
    },
    required: req.required,
    additionalProperties: false,
  };
  const call = await callRole<EnrichModelOutput>(v2Role, {
    system: 'أنت تصنّف ملفات عقارية لشركة تطوير عقاري. التزم بالمخطط المطلوب وبالقوائم المغلقة فقط.',
    user: req.prompt + `\n- scene_subjects: صنّف محتوى المشهد من هذه القائمة المغلقة فقط: ${SCENE_SUBJECTS.join('، ')}.`,
    images: [{ base64: jpeg.toString('base64'), mime: 'image/jpeg' }],
    schema: v2Schema,
  }, { sb: supabase, trackFeature: 'file_tagging' });
  if (!call.output) throw new FileUnreadable('The AI gave no answer for this picture. / لم يُرجع الذكاء الاصطناعي إجابة لهذه الصورة.');
  const out = call.output;
  const result = normalizeAnswer(out, kind, vocab, settings, call.model);
  const fields = parseV2Fields(out);
  const { error: v2Err } = await supabase.rpc('file_enrichment_apply_v2', {
    p_file_id: job.fileId, p_has_text: fields.has_text, p_headline_space: fields.headline_space,
    p_ocr_text: fields.ocr_text, p_subjects: fields.scene_subjects, p_model: call.model,
  });
  if (v2Err) throw new Error(`file_enrichment_apply_v2 failed: ${v2Err.message}`);
  result.enrich_v2 = { model: call.model, cost_usd: call.cost_usd, has_text: fields.has_text, headline_space: fields.headline_space,
    ocr_text: fields.ocr_text !== null, scene_subjects: fields.scene_subjects };
  result.pipeline = 'classic';
  return result;
}

async function download(supabase: SupabaseClient, job: EnrichmentJob): Promise<Buffer> {
  const { data: blob, error } = await supabase.storage.from(job.storageBucket).download(job.storagePath);
  if (error || !blob) throw new Error(`download failed: ${error?.message ?? 'no data'}`);
  return Buffer.from(await blob.arrayBuffer());
}

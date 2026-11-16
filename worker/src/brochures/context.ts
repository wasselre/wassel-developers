/**
 * What every brochure job has to hand (plan AI-24): the database, its job row, the heartbeat and one way to
 * call the AI. Every model call goes through `callRole`, which takes the AI budget's hold first and records
 * the call in ai_usage, a failed one included, under the feature 'brochure_design'.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { callRole, type AiContext, type JSONSchema, type RoleImage } from '../ai/index.js';
import { holdEstimateUsd, studioCall, type Effort } from '../ai/studioModels.js';
import { JobCancelled, newSpend, spentUsd, type Spend } from '../studioDesigner/context.js';

export { JobCancelled, newSpend, spentUsd, type Spend };

export type BrochureJobKind = 'brochure_ingest' | 'brochure_read' | 'brochure_profile' | 'brochure_make';
export const BROCHURE_KINDS: readonly BrochureJobKind[] = ['brochure_ingest', 'brochure_read', 'brochure_profile', 'brochure_make'];

export interface BrochureJobRow {
  id: string;
  kind: BrochureJobKind;
  input: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
  requested_by_user_id: string | null;
}

export interface BrochureSettings { is_enabled: boolean; reader_model: string; writer_model: string }

export interface JobCtx {
  sb: SupabaseClient;
  job: BrochureJobRow;
  /** Injected in tests: the provider, never a different code path. */
  ai: AiContext;
  spend: Spend;
  /** Sets the job's stage and heartbeat; throws JobCancelled when the job no longer owns its row. */
  step(stage: string): Promise<void>;
  log(message: string): void;
}

export interface Ask {
  model: string;
  operation: string;
  system: string;
  user: string;
  images?: RoleImage[];
  schema: JSONSchema;
  maxTokens: number;
  /** Required on every call (ai-rethink RT-02): low for reading and checking, medium for writing. */
  effort: Effort;
}

/**
 * One structured model call, added to the job's spend; its own cost too (null while unknown), and the
 * model it used. The brochures' model switches (config/studio-brochures.json `modelSwitches`, all off)
 * may move it to another model or effort; its hold is sized to the model it actually uses (RT-05).
 */
export async function askCost<T>(ctx: Pick<JobCtx, 'ai' | 'spend'>, asked: Ask): Promise<{ output: T; cost: number | null; model: string }> {
  const pick = studioCall('brochures', asked.operation, asked.model, asked.effort);
  const a: Ask = { ...asked, model: pick.model, effort: pick.effort };
  const res = await callRole<T>(
    { provider: 'anthropic', model: a.model, params: { max_tokens: a.maxTokens, effort: a.effort } },
    { system: a.system, user: a.user, schema: a.schema, cache: false, ...(a.images?.length ? { images: a.images } : {}) },
    // Every call is the company's brochure design use: held, capped and billed under that feature (docs/ai-billing.md).
    { ...ctx.ai, trackAs: `brochure_${a.operation}`, trackArea: 'marketing', trackFeature: 'brochure_design',
      estimateUsd: holdEstimateUsd(a.model, { ...a, images: a.images?.length ?? 0 }) },
  );
  if (typeof res.cost_usd === 'number') ctx.spend.usd += res.cost_usd;
  else ctx.spend.unknown += 1;
  return { output: res.output, cost: typeof res.cost_usd === 'number' ? res.cost_usd : null, model: a.model };
}

export async function ask<T>(ctx: Pick<JobCtx, 'ai' | 'spend'>, a: Ask): Promise<T> {
  return (await askCost<T>(ctx, a)).output;
}

export async function loadSettings(sb: SupabaseClient): Promise<BrochureSettings> {
  const { data, error } = await sb.from('mos_brochure_settings').select('is_enabled, reader_model, writer_model').eq('id', true).maybeSingle();
  if (error) throw new Error(`brochure settings read failed: ${error.message}`);
  if (!data) throw new Error('brochure settings row is missing');
  return data as BrochureSettings;
}

/** The library's page pictures: private, written only by the service role. */
export const LIBRARY_BUCKET = 'brochure-library';

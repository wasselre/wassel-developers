/**
 * What every writer job has to hand: the database, its job row, the heartbeat,
 * the company it writes for, and one way to call the AI. Every model call goes
 * through `callRole`, which records each call in ai_usage, a failed one included.
 */
import Anthropic from '@anthropic-ai/sdk';
import type { SupabaseClient } from '@supabase/supabase-js';
import { callRole, computeCostUsd, providerError, type AiContext, type JSONSchema } from '../ai/index.js';
import { trackedAnthropic, trackedAnthropicStream } from '../lib/aiUsage.js';
import { anthropicApiKey } from '../lib/providerKeys.js';
import { holdEstimateUsd, studioCall, type Effort } from '../ai/studioModels.js';
import { brandProblems, resolveBrand, type BrandSettings, type CompanyFacts, type WriterBrand } from './core/index.js';

export interface JobRow {
  id: string;
  kind: 'profile_read' | 'profile_build' | 'profile_samples' | 'write';
  card_id: string | null;
  input: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
  requested_by_user_id: string | null;
}

/** A job stops at its next step when this is thrown: it was cancelled or swept. */
export class JobCancelled extends Error {
  constructor() { super('The job was cancelled.'); this.name = 'JobCancelled'; }
}

export interface Spend { usd: number; unknown: number }
export const newSpend = (): Spend => ({ usd: 0, unknown: 0 });
/** What the spend is worth saying: unknown stays unknown, never zero. */
export const spentUsd = (s: Spend): number | null => (s.usd === 0 && s.unknown > 0 ? null : Math.round(s.usd * 10_000) / 10_000);

export interface WriterSettings { is_enabled: boolean; writer_model: string; reader_model: string }

export interface JobCtx {
  sb: SupabaseClient;
  job: JobRow;
  /** Injected in tests: the provider, never a different code path. */
  ai: AiContext;
  spend: Spend;
  /** Sets the job's stage and heartbeat; throws JobCancelled when the job no longer owns its row. */
  step(stage: string): Promise<void>;
  log(message: string): void;
  /** Injected in tests: the streaming client for calls above STREAM_ABOVE_TOKENS. */
  streamClient?: StreamClient;
}

/** The slice of the SDK the streamed call uses. */
export interface StreamClient {
  messages: { stream(params: Anthropic.MessageStreamParams): { finalMessage(): Promise<Anthropic.Message> } };
}

/**
 * A call that may write more than this goes out as a stream, metered by trackedAnthropicStream
 * (AI-12): a long generation on Vercel would otherwise hit the SDK's non-streaming ceiling, and a
 * stream that breaks part-way still records the tokens it used.
 */
export const STREAM_ABOVE_TOKENS = 16_000;

export interface Ask {
  model: string;
  operation: string;
  system: string;
  user: string;
  schema: JSONSchema;
  maxTokens: number;
  /** Required on every call (ai-rethink RT-02): low for reading and checking, medium for writing. */
  effort: Effort;
}

/**
 * One structured model call, added to the job's spend. The writer's model switches
 * (config/studio-writer.json `modelSwitches`, all off) may move it to another model; its hold is
 * sized to the model it actually uses (RT-05).
 */
export async function ask<T>(ctx: JobCtx, asked: Ask): Promise<T> {
  const pick = studioCall('writer', asked.operation, asked.model, asked.effort);
  const a: Ask = { ...asked, model: pick.model, effort: pick.effort };
  if (a.maxTokens > STREAM_ABOVE_TOKENS) return askStreamed<T>(ctx, a);
  const res = await callRole<T>(
    { provider: 'anthropic', model: a.model, params: { max_tokens: a.maxTokens, effort: a.effort } },
    { system: a.system, user: a.user, schema: a.schema },
    { ...ctx.ai, trackAs: `writer_${a.operation}`, trackArea: 'marketing', trackFeature: 'studio_writer', estimateUsd: holdEstimateUsd(a.model, a) },
  );
  if (typeof res.cost_usd === 'number') ctx.spend.usd += res.cost_usd;
  else ctx.spend.unknown += 1;
  return res.output;
}

/** The streamed form of `ask`: one attempt, the job's own retry handles a provider hiccup. */
async function askStreamed<T>(ctx: JobCtx, a: Ask): Promise<T> {
  const callSite = `role:writer_${a.operation}`;
  const client: StreamClient = ctx.streamClient
    ?? trackedAnthropic(new Anthropic({ apiKey: anthropicApiKey(), maxRetries: 0 }), { area: 'marketing', callSite, feature: 'studio_writer' });
  // NOT VERIFIED against docs: output_config.format (json_schema) is not in docs/ai/providers/anthropic.md;
  // it is the shape the role adapter (worker/src/ai/providers/anthropic.ts) already sends.
  const params = {
    model: a.model, max_tokens: a.maxTokens,
    system: [{ type: 'text', text: a.system, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: [{ type: 'text', text: a.user }] }],
    output_config: { effort: a.effort, format: { type: 'json_schema', schema: a.schema } },
  } as unknown as Anthropic.MessageStreamParams;
  const res = await trackedAnthropicStream(
    { area: 'marketing', callSite, feature: 'studio_writer', provider: 'anthropic', model: a.model, estimateUsd: holdEstimateUsd(a.model, a) },
    () => client.messages.stream(params),
  );
  const u = res.usage;
  const cost = computeCostUsd(a.model, { input: u.input_tokens, output: u.output_tokens, cache_read: u.cache_read_input_tokens ?? 0, cache_write_5m: u.cache_creation_input_tokens ?? 0, cache_write_1h: 0 });
  if (typeof cost === 'number') ctx.spend.usd += cost;
  else ctx.spend.unknown += 1;
  // Same refusal and cut-off handling as the role adapter, so the runner retries the same cases.
  if (res.stop_reason === 'refusal') throw providerError('anthropic', `refusal (model=${a.model})`);
  if (res.stop_reason === 'max_tokens') throw providerError('anthropic', `max_tokens reached before the JSON was complete (model=${a.model}, max_tokens=${a.maxTokens})`);
  const text = res.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map((b) => b.text).join('');
  if (!text.trim()) throw providerError('anthropic', `empty text response (model=${a.model})`);
  try {
    return JSON.parse(text) as T;
  } catch (err) {
    throw providerError('anthropic', `invalid JSON in structured output (model=${a.model}): ${err instanceof Error ? err.message : String(err)}`, err);
  }
}

export async function loadSettings(sb: SupabaseClient): Promise<WriterSettings> {
  const { data, error } = await sb.from('mos_writing_settings').select('is_enabled, writer_model, reader_model').eq('id', true).maybeSingle();
  if (error) throw new Error(`writer settings read failed: ${error.message}`);
  if (!data) throw new Error('writer settings row is missing');
  return data as WriterSettings;
}

/**
 * The company's public facts, when this deployment has the company profile. A
 * deployment without it writes from the marketing brand alone; any other failure
 * is reported, because a post must not go out under a guessed name.
 */
export async function loadCompanyFacts(sb: Pick<SupabaseClient, 'rpc'>): Promise<CompanyFacts | null> {
  const { data, error } = await sb.rpc('app_company_profile_public');
  if (!error) return (data ?? null) as CompanyFacts | null;
  const code = (error as { code?: string }).code;
  if (code === 'PGRST202' || code === '42883') return null;
  throw new Error(`company profile read failed: ${error.message}`);
}

/** Who the writer writes as. Throws when the company has no name yet. */
export async function loadBrand(sb: SupabaseClient): Promise<WriterBrand> {
  const b = await sb.from('app_marketing_brand').select('*').eq('id', true).maybeSingle();
  if (b.error) throw new Error(`brand read failed: ${b.error.message}`);
  const brand = resolveBrand(b.data as Partial<BrandSettings> | null, await loadCompanyFacts(sb));
  const missing = brandProblems(brand);
  if (missing.length) throw new Error('set the company name in the Studio\'s Brand page first');
  return brand;
}

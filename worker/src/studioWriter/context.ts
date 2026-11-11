/**
 * What every writer job has to hand: the database, its job row, the heartbeat,
 * the company it writes for, and one way to call the AI. Every model call goes
 * through `callRole`, which records each call in ai_usage, a failed one included.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { callRole, type AiContext, type JSONSchema } from '../ai/index.js';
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
}

export interface Ask {
  model: string;
  operation: string;
  system: string;
  user: string;
  schema: JSONSchema;
  maxTokens: number;
  effort?: 'low' | 'medium' | 'high';
}

/** One structured model call, added to the job's spend. */
export async function ask<T>(ctx: JobCtx, a: Ask): Promise<T> {
  const res = await callRole<T>(
    { provider: 'anthropic', model: a.model, params: { max_tokens: a.maxTokens, ...(a.effort ? { effort: a.effort } : {}) } },
    { system: a.system, user: a.user, schema: a.schema },
    { ...ctx.ai, trackAs: `writer_${a.operation}`, trackArea: 'marketing', trackFeature: 'studio_writer' },
  );
  if (typeof res.cost_usd === 'number') ctx.spend.usd += res.cost_usd;
  else ctx.spend.unknown += 1;
  return res.output;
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

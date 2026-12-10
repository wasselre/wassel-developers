/**
 * aiUsage — the single recorder for every AI call the app makes.
 *
 * ⚠ THIS FILE IS GENERATED FROM `api/_lib/aiUsage.ts` by
 * scripts/sync-ai-usage-copy.mjs. DO NOT EDIT IT DIRECTLY — edit the api copy
 * and re-run the script. The worker is a standalone npm package and cannot
 * import from api/_lib; same posture as worker/src/imageGen.ts.
 *
 * WHY: an audit on 2026-09-14 found only 9 of ~44 AI call sites recorded a
 * cost, all of them in Marketing. The whole Sales side, every translation call
 * and both Opus agents ran with no telemetry, so the AI bill could not be
 * attributed to a feature. This module + `ai_usage` (see
 * supabase/migrations/2026-09-14_ai_usage_ledger.sql) close that gap.
 *
 * TRANSPORT: a plain `fetch` POST to PostgREST with the service-role key —
 * deliberately NOT the Supabase SDK. The same source has to run on Vercel Edge,
 * on the Fly worker (Node) and in a Deno edge function; raw fetch is the one
 * thing all three have, and it keeps `worker/src/lib/aiUsage.ts` a verbatim
 * copy of this file.
 *
 * FAILURE POSTURE (read before "simplifying" it): a recording failure is
 * logged with console.error and then swallowed. This is a deliberate, scoped
 * silence, not the pattern CLAUDE.md bans:
 *   - It is scoped to ONE operation (inserting a metering row) and every
 *     failure mode is surfaced on stdout, never hidden.
 *   - It does not swallow the caller's error. `trackAnthropic` / `trackFetch`
 *     re-throw the provider error unchanged after recording it.
 *   - A lost usage row costs a metering gap; a thrown one would cost the user
 *     their actual request. Given that trade the request wins.
 * There is no retry queue: by the time the insert fails the isolate is often
 * about to be frozen, and a durable queue for telemetry is more machinery than
 * the data is worth. Gaps are visible — `v_ai_usage_daily` shows the hole.
 *
 * COST: nothing here prices anything. Tokens go to the database and the
 * `ai_usage_cost` trigger applies the operator-editable `ai_price_book`. That
 * way a provider whose rate we do not know still produces a complete token
 * record, and entering the rate later re-costs the whole history.
 *
 * BUDGET (docs/ai-billing.md): before a call, every wrapper here asks the
 * company's database for a hold on the month's AI budget (`app_ai_reserve`),
 * which also applies the feature's breaker and hourly cap, and carries the hold
 * into the call's ledger row, which settles it. A refusal throws
 * AiBudgetRefusal before any money is spent. Unlike recording, the check fails
 * closed: a call that cannot be checked is refused.
 */

/** Coarse business bucket a cost report groups by. */
export type AiArea =
  | 'sales'
  | 'translation'
  | 'marketing'
  | 'competitors'
  | 'internal'
  | 'website';

export type AiProvider =
  | 'anthropic'
  | 'deepseek'
  | 'moonshot'
  | 'fal'
  | 'elevenlabs'
  | 'modal'
  | 'gemini'
  | 'runner';

/**
 * The feature a company sees a call under on its AI usage page, and the unit its
 * breaker and hourly cap apply to (`app_ai_features`). Optional: without it the
 * database derives the feature from `callSite` (`app_private.ai_feature_of`).
 */
export type AiFeature =
  | 'whatsapp_assistant'
  | 'client_summary'
  | 'studio_writer'
  | 'file_tagging'
  | 'conversation_reading'
  | 'translation'
  | 'document_reader'
  | 'project_details'
  | 'marketing_research'
  | 'image_design'
  | 'transcription'
  | 'brochure_design'
  | 'other';

/**
 * Where a call came from. Every AI call site in the codebase passes one of
 * these; `callSite` is a STABLE slug (normally the module path) because it is
 * what a cost report groups by — renaming it splits the history in two.
 */
export interface AiCallRef {
  area: AiArea;
  callSite: string;
  operation?: string;
  feature?: AiFeature;
}

export interface AiTokenUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

export interface AiUsageInput extends AiCallRef, AiTokenUsage {
  provider: AiProvider;
  model: string;
  status?: 'ok' | 'error';
  error?: string | null;
  /** True when this is the fallback leg after another provider failed. */
  isFallback?: boolean;
  fallbackFrom?: AiProvider | null;
  /** Non-token billing: images generated, GPU seconds, audio minutes. */
  units?: number | null;
  unitKind?: 'image' | 'gpu_second' | 'minute' | 'video' | 'query' | null;
  latencyMs?: number;
  userId?: string | null;
  entityKind?: string | null;
  entityId?: string | null;
  requestId?: string | null;
  meta?: Record<string, unknown>;
  /**
   * Pre-computed cost, for a caller that already priced the call itself (the
   * role lanes get an exact figure back from the provider). When set, the
   * database trigger keeps it instead of re-deriving from the price book.
   * Leave unset everywhere else — pricing is the price book's job.
   */
  costUsd?: number | null;
}

const INSERT_TIMEOUT_MS = 3_000;

let warnedMissingEnv = false;

function serviceEnv(): { url: string; key: string } | null {
  const url = (process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? '').trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  if (!url || !key) {
    if (!warnedMissingEnv) {
      warnedMissingEnv = true;
      console.error(
        '[aiUsage] SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are not both set — AI usage is NOT being recorded in this environment. Every model call from here is invisible to cost reporting.',
      );
    }
    return null;
  }
  return { url: url.replace(/\/$/, ''), key };
}

function int(n: number | undefined): number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

// ---------------------------------------------------------------------------
// The budget check before a call
// ---------------------------------------------------------------------------

export type AiRefusalReason = 'budget_reached' | 'feature_paused' | 'hourly_cap' | 'budget_unavailable' | 'feature_not_offered';

/**
 * Thrown BEFORE a model call that the company's AI budget, the feature's
 * breaker, its hourly cap or its edition entitlement refuses. No provider was
 * called and nothing was spent. Callers hand the work to a person (the WhatsApp
 * assistant), put it back in its queue to wait, or skip unavailable work; they
 * never retry at once.
 */
export class AiBudgetRefusal extends Error {
  readonly reason: AiRefusalReason;
  readonly feature: string | null;
  /** When the feature may try again; null when that depends on a person or the next month. */
  readonly retryAt: string | null;
  constructor(reason: AiRefusalReason, feature: string | null, retryAt: string | null, detail?: string) {
    super(`ai_budget_refused:${reason}${feature ? ` (${feature})` : ''}${detail ? `: ${detail}` : ''}`);
    this.name = 'AiBudgetRefusal';
    this.reason = reason;
    this.feature = feature;
    this.retryAt = retryAt;
  }
}

/** True for a refusal from this module, also across a bundle boundary where `instanceof` fails. */
export function isAiBudgetRefusal(err: unknown): err is AiBudgetRefusal {
  return err instanceof AiBudgetRefusal || (err instanceof Error && err.message.startsWith('ai_budget_refused:'));
}

/** The hold a call took, carried into its ledger row so the database can settle it. */
export interface AiHold {
  holdId: string;
  feature: string;
}

export interface AiBudgetRequest {
  callSite: string;
  feature?: AiFeature;
  userId?: string | null;
  /** Expected cost of this call in USD, for a call much bigger than the feature's usual one. */
  estimateUsd?: number | null;
  meta?: Record<string, unknown>;
}

const RESERVE_TIMEOUT_MS = 5_000;
const REFUSAL_REASONS: readonly string[] = ['budget_reached', 'feature_paused', 'hourly_cap', 'feature_not_offered'];

export type AiQueueRefusalAction = 'wait' | 'skip';

/** Budget, pause and availability refusals wait for conditions to change; an edition refusal cannot change by retrying. */
export function aiQueueRefusalAction(reason: AiRefusalReason): AiQueueRefusalAction {
  return reason === 'feature_not_offered' ? 'skip' : 'wait';
}

/** Permanent skips tell the person what is unavailable; the technical refusal stays in error_kind. */
export function aiFeatureNotOfferedMessage(feature: 'studio_writer' | 'image_design' | 'file_tagging'): string {
  const text = {
    studio_writer: ['The content writer is not in your plan. Ask Wassel.', 'كاتب المحتوى ليس ضمن باقتك. تواصل مع وصل.'],
    image_design: ['Image design is not in your plan. Ask Wassel.', 'تصميم الصور ليس ضمن باقتك. تواصل مع وصل.'],
    file_tagging: ['File reading is not in your plan. Ask Wassel.', 'قراءة الملفات ليست ضمن باقتك. تواصل مع وصل.'],
  }[feature];
  return `${text[0]} / ${text[1]}`;
}

interface ReserveAnswer { ok?: boolean; hold_id?: string; feature?: string; reason?: string; retry_at?: string | null }

/**
 * Takes a hold on this month's AI budget before one call (`app_ai_reserve`),
 * which also applies the feature's breaker and hourly cap. Throws
 * AiBudgetRefusal when the answer is no.
 *
 * Fails closed: a hold the database cannot confirm is a refusal
 * ('budget_unavailable'), because a call that cannot be checked cannot be
 * capped either. Without database credentials (local work, tests) nothing can
 * be held or recorded, so the call goes ahead, as recordAiUsage warns.
 */
export async function reserveAiBudget(req: AiBudgetRequest): Promise<AiHold | null> {
  const env = serviceEnv();
  if (!env) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RESERVE_TIMEOUT_MS);
  let body: ReserveAnswer | null = null;
  try {
    const res = await fetch(`${env.url}/rest/v1/rpc/app_ai_reserve`, {
      method: 'POST',
      headers: {
        apikey: env.key,
        Authorization: `Bearer ${env.key}`,
        'Content-Type': 'application/json',
        'x-wassel-service': 'ai-budget',
      },
      body: JSON.stringify({
        p_feature: req.feature ?? null,
        p_call_site: req.callSite,
        p_user_id: req.userId ?? null,
        p_estimate_usd: typeof req.estimateUsd === 'number' && Number.isFinite(req.estimateUsd) ? req.estimateUsd : null,
        p_meta: req.meta ?? {},
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      console.error(`[aiUsage] budget check failed for ${req.callSite}: HTTP ${res.status} ${text.slice(0, 300)}`);
      throw new AiBudgetRefusal('budget_unavailable', req.feature ?? null, null, `HTTP ${res.status}`);
    }
    body = (await res.json()) as ReserveAnswer;
  } catch (err) {
    if (isAiBudgetRefusal(err)) throw err;
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    console.error(`[aiUsage] budget check threw for ${req.callSite}: ${msg}`);
    throw new AiBudgetRefusal('budget_unavailable', req.feature ?? null, null, msg);
  } finally {
    clearTimeout(timer);
  }
  if (body?.ok && body.hold_id) return { holdId: body.hold_id, feature: body.feature ?? req.feature ?? 'other' };
  const reason = REFUSAL_REASONS.includes(String(body?.reason)) ? (body?.reason as AiRefusalReason) : 'budget_unavailable';
  throw new AiBudgetRefusal(reason, body?.feature ?? req.feature ?? null, body?.retry_at ?? null);
}

/** Give an unused hold back when a caller aborts before a provider response can be metered. */
export async function releaseAiBudget(hold: AiHold | null): Promise<void> {
  if (!hold) return;
  const env = serviceEnv();
  if (!env) throw new AiBudgetRefusal('budget_unavailable', hold.feature, null, 'release has no database binding');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RESERVE_TIMEOUT_MS);
  try {
    const res = await fetch(`${env.url}/rest/v1/rpc/app_ai_release`, {
      method: 'POST',
      headers: {
        apikey: env.key,
        Authorization: `Bearer ${env.key}`,
        'Content-Type': 'application/json',
        'x-wassel-service': 'ai-budget',
      },
      body: JSON.stringify({ p_hold_id: hold.holdId }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      console.error(`[aiUsage] hold release failed for ${hold.holdId}: HTTP ${res.status} ${text.slice(0, 300)}`);
      throw new AiBudgetRefusal('budget_unavailable', hold.feature, null, `release HTTP ${res.status}`);
    }
  } catch (err) {
    if (isAiBudgetRefusal(err)) throw err;
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    console.error(`[aiUsage] hold release threw for ${hold.holdId}: ${msg}`);
    throw new AiBudgetRefusal('budget_unavailable', hold.feature, null, msg);
  } finally {
    clearTimeout(timer);
  }
}

/** The call's metadata with its hold, so its ledger row settles the hold under the same feature. */
export function withHold(meta: Record<string, unknown> | undefined, hold: AiHold | null): Record<string, unknown> | undefined {
  if (!hold) return meta;
  return { ...(meta ?? {}), ai_hold_id: hold.holdId, feature: hold.feature };
}

/**
 * Record ONE model call. Never throws — see the failure posture above.
 * Awaited by callers on purpose: on Vercel Edge the isolate can be frozen the
 * moment the response is returned, so a fire-and-forget insert would be lost.
 */
export async function recordAiUsage(input: AiUsageInput): Promise<void> {
  const env = serviceEnv();
  if (!env) return;

  const row = {
    area: input.area,
    call_site: input.callSite,
    operation: input.operation ?? null,
    provider: input.provider,
    model: input.model,
    status: input.status ?? 'ok',
    error: input.error ? String(input.error).slice(0, 2000) : null,
    is_fallback: input.isFallback ?? false,
    fallback_from: input.fallbackFrom ?? null,
    input_tokens: int(input.inputTokens),
    output_tokens: int(input.outputTokens),
    cache_read_tokens: int(input.cacheReadTokens),
    cache_write_tokens: int(input.cacheWriteTokens),
    units: typeof input.units === 'number' && Number.isFinite(input.units) ? input.units : null,
    unit_kind: input.unitKind ?? null,
    latency_ms: int(input.latencyMs) || null,
    user_id: input.userId ?? null,
    entity_kind: input.entityKind ?? null,
    entity_id: input.entityId ?? null,
    request_id: input.requestId ?? null,
    // The feature travels in meta, which every company's ledger already takes.
    meta: input.feature && !input.meta?.feature ? { ...(input.meta ?? {}), feature: input.feature } : (input.meta ?? {}),
    // cost_known distinguishes "priced at 0" from "we do not know" — a null
    // cost must never be written as a known zero.
    ...(typeof input.costUsd === 'number' && Number.isFinite(input.costUsd)
      ? { cost_usd: input.costUsd, cost_known: true }
      : {}),
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), INSERT_TIMEOUT_MS);
  try {
    const res = await fetch(`${env.url}/rest/v1/ai_usage`, {
      method: 'POST',
      headers: {
        apikey: env.key,
        Authorization: `Bearer ${env.key}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
        'x-wassel-service': 'ai-usage',
      },
      body: JSON.stringify(row),
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      console.error(
        `[aiUsage] insert failed for ${input.callSite} (${input.provider}/${input.model}): HTTP ${res.status} ${body.slice(0, 300)}`,
      );
    }
  } catch (err) {
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    console.error(`[aiUsage] insert threw for ${input.callSite} (${input.provider}/${input.model}): ${msg}`);
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Token extraction
// ---------------------------------------------------------------------------

/** The usage shape the Anthropic Messages API returns (Kimi's Anthropic-compatible endpoint matches it). */
interface AnthropicUsageShape {
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number | null;
    cache_creation_input_tokens?: number | null;
  } | null;
}

/**
 * Anthropic's server-side refusal fallback (docs/ai/providers/anthropic.md §4): the answer came from
 * another model. A `fallback` content block names both models; under sticky routing there is no
 * block, and `usage.iterations` has a `fallback_message` entry with the top-level `model` serving.
 */
export function anthropicServedFallback(res: unknown): { from: string | null; to: string | null; category: string | null } | null {
  const r = res as { model?: unknown; content?: unknown; usage?: { iterations?: unknown } | null } | null;
  const blocks = Array.isArray(r?.content) ? r!.content as Array<Record<string, unknown>> : [];
  const block = [...blocks].reverse().find((b) => b?.type === 'fallback') as
    { from?: { model?: unknown }; to?: { model?: unknown }; trigger?: { category?: unknown } } | undefined;
  const text = (v: unknown) => (typeof v === 'string' && v ? v : null);
  if (block) return { from: text(block.from?.model), to: text(block.to?.model) ?? text(r?.model), category: text(block.trigger?.category) };
  const iterations = Array.isArray(r?.usage?.iterations) ? r!.usage!.iterations as Array<Record<string, unknown>> : [];
  if (!iterations.some((i) => i?.type === 'fallback_message')) return null;
  return { from: text(iterations.find((i) => i?.type === 'message')?.model), to: text(r?.model), category: null };
}

export function anthropicTokens(res: unknown): AiTokenUsage {
  const u = (res as AnthropicUsageShape | null)?.usage;
  if (!u) return {};
  return {
    inputTokens: u.input_tokens ?? 0,
    outputTokens: u.output_tokens ?? 0,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
  };
}

/** The usage shape any OpenAI-compatible endpoint returns (DeepSeek included). */
interface OpenAiUsageShape {
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    /** DeepSeek splits the prompt into cache hit / miss; the hit half is billed at the cache rate. */
    prompt_cache_hit_tokens?: number;
    prompt_cache_miss_tokens?: number;
  } | null;
}

export function openAiCompatTokens(body: unknown): AiTokenUsage {
  const u = (body as OpenAiUsageShape | null)?.usage;
  if (!u) return {};
  const hit = u.prompt_cache_hit_tokens ?? 0;
  const prompt = u.prompt_tokens ?? 0;
  // Bill the cache-hit half at the cache-read rate and the rest as input, so
  // the row reflects what the provider actually charges rather than one flat
  // prompt number.
  return {
    inputTokens: hit > 0 ? Math.max(0, prompt - hit) : prompt,
    outputTokens: u.completion_tokens ?? 0,
    cacheReadTokens: hit,
  };
}

/**
 * The model an OpenAI-compatible provider actually served, falling back to the
 * name we asked for.
 *
 * Why this matters, found 2026-09-15: every DeepSeek call site sends the alias
 * `deepseek-chat`, and that is what the ledger stored. But DeepSeek's published
 * price list does not contain `deepseek-chat` — it prices `deepseek-flash` and
 * `deepseek-v4-pro`, which the alias resolves to. So 75 metered calls could
 * never be matched to a citable rate and sat permanently in
 * `v_ai_usage_unpriced`, which in turn made the DeepSeek credit balance an
 * upper bound rather than a figure.
 *
 * Recording the RESOLVED name fixes that at the source: the row then names a
 * model that appears on the vendor's price list. Rows written before this
 * change keep the alias, so seed `deepseek-chat` in `ai_price_book` too if you
 * want the historical ones costed.
 */
export function openAiCompatModel(body: unknown, requested: string): string {
  const served = (body as { model?: unknown } | null)?.model;
  return typeof served === 'string' && served.trim() ? served.trim() : requested;
}

// ---------------------------------------------------------------------------
// Wrappers — time the call, record success AND failure, re-throw unchanged
// ---------------------------------------------------------------------------

interface ProviderErrorShape {
  status?: unknown;
  error?: unknown;
  body?: unknown;
  headers?: { get?: (name: string) => unknown; 'retry-after'?: unknown } | Record<string, unknown>;
}

/** Preserve the provider status and structured body for the database breaker. */
export function providerErrorText(err: unknown): string {
  const shape = (err && typeof err === 'object' ? err : {}) as ProviderErrorShape;
  const status = typeof shape.status === 'number' && Number.isFinite(shape.status) ? `HTTP ${shape.status}` : '';
  const body = shape.error ?? shape.body;
  let detail = '';
  if (typeof body === 'string') detail = body;
  else if (body !== undefined) {
    try { detail = JSON.stringify(body); } catch { detail = ''; }
  }
  const message = err instanceof Error ? err.message : String(err);
  let retryAfter = '';
  try {
    const headers = shape.headers as ProviderErrorShape['headers'];
    const value = typeof headers?.get === 'function' ? headers.get('retry-after') : headers?.['retry-after'];
    if (value !== undefined && value !== null) retryAfter = `retry-after: ${String(value)}`;
  } catch { retryAfter = ''; }
  return [status, detail, message, retryAfter].filter(Boolean).join(' ').slice(0, 2000);
}

export interface TrackOptions extends AiCallRef {
  provider: AiProvider;
  model: string;
  isFallback?: boolean;
  fallbackFrom?: AiProvider | null;
  userId?: string | null;
  entityKind?: string | null;
  entityId?: string | null;
  meta?: Record<string, unknown>;
  /** See AiBudgetRequest.estimateUsd. */
  estimateUsd?: number | null;
}

/**
 * Wrap one Anthropic (or Anthropic-compatible, e.g. Kimi) call.
 *
 *   const res = await trackAnthropic(
 *     { area: 'sales', callSite: 'api/client-summary', provider: 'anthropic', model: MODEL },
 *     () => client.messages.create({ ... }),
 *   );
 *
 * A thrown provider error is recorded as a `status='error'` row and re-thrown
 * untouched, so the caller's own fallback logic is unaffected. Every wrapper
 * here first takes a budget hold (reserveAiBudget) and throws AiBudgetRefusal,
 * recording nothing, when the company's budget or the feature says no.
 */
export async function trackAnthropic<T>(opts: TrackOptions, run: () => Promise<T>): Promise<T> {
  const hold = await reserveAiBudget(opts);
  const meta = withHold(opts.meta, hold);
  const started = Date.now();
  try {
    const res = await run();
    await recordAiUsage({
      ...opts,
      meta,
      status: 'ok',
      latencyMs: Date.now() - started,
      ...anthropicTokens(res),
    });
    return res;
  } catch (err) {
    await recordAiUsage({
      ...opts,
      meta,
      status: 'error',
      error: providerErrorText(err),
      latencyMs: Date.now() - started,
    });
    throw err;
  }
}

export interface AnthropicFinalStream<T> {
  finalMessage(): Promise<T>;
}

interface AnthropicStreamEvents {
  on?(event: 'streamEvent', listener: (event: unknown, snapshot: unknown) => void): unknown;
}

export interface TrackAnthropicStreamOptions extends TrackOptions {
  signal?: AbortSignal;
}

function isStreamAbort(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (!err || typeof err !== 'object') return false;
  const shape = err as { name?: unknown; message?: unknown; constructor?: { name?: unknown } };
  // NOT VERIFIED against docs: the SDK's abort class names are not in the provider reference.
  return shape.name === 'AbortError'
    || shape.constructor?.name === 'APIUserAbortError'
    || String(shape.message ?? '').includes('FetchRequestCanceledException');
}

function collectStreamUsage(usage: AiTokenUsage, event: unknown): void {
  const shape = event as {
    type?: unknown;
    message?: unknown;
    usage?: { output_tokens?: unknown };
  };
  if (shape.type === 'message_start') {
    const tokens = anthropicTokens(shape.message);
    usage.inputTokens = tokens.inputTokens;
    usage.cacheReadTokens = tokens.cacheReadTokens;
    usage.cacheWriteTokens = tokens.cacheWriteTokens;
  } else if (shape.type === 'message_delta') {
    const output = shape.usage?.output_tokens;
    if (typeof output === 'number' && Number.isFinite(output)) usage.outputTokens = output;
  }
}

async function releasePreSendAbort(hold: AiHold | null, callSite: string): Promise<void> {
  try {
    await releaseAiBudget(hold);
  } catch (releaseError) {
    console.error(`[aiUsage] hold release after a pre-send abort failed for ${callSite}`, releaseError);
  }
}

/**
 * Hold and meter one Anthropic stream. `run` creates messages.stream (or its beta
 * equivalent); optional `consume` drains events without calling finalMessage.
 * Success uses only finalMessage usage. Once a stream exists, an error or abort
 * records an error row with message-start input/cache tokens and the latest
 * cumulative message-delta output. Only a pre-send abort releases its hold.
 */
export async function trackedAnthropicStream<S extends AnthropicFinalStream<unknown>>(
  opts: TrackAnthropicStreamOptions,
  run: () => S | Promise<S>,
  consume?: (stream: S) => Promise<unknown>,
): Promise<Awaited<ReturnType<S['finalMessage']>>> {
  const hold = await reserveAiBudget(opts);
  const meta = withHold(opts.meta, hold);
  const started = Date.now();
  let stream: S | null = null;
  const partialUsage: AiTokenUsage = {};
  try {
    stream = await run();
    const events = stream as S & AnthropicStreamEvents;
    events.on?.('streamEvent', (event) => { collectStreamUsage(partialUsage, event); });
    if (consume) await consume(stream);
    const res = await stream.finalMessage();
    await recordAiUsage({
      ...opts,
      meta,
      status: 'ok',
      latencyMs: Date.now() - started,
      ...anthropicTokens(res),
    });
    return res as Awaited<ReturnType<S['finalMessage']>>;
  } catch (err) {
    if (!stream && isStreamAbort(err, opts.signal)) {
      await releasePreSendAbort(hold, opts.callSite);
    } else {
      await recordAiUsage({
        ...opts,
        meta,
        status: 'error',
        error: providerErrorText(err),
        latencyMs: Date.now() - started,
        ...partialUsage,
      });
    }
    throw err;
  }
}

/**
 * Wrap one OpenAI-compatible call whose parsed JSON body carries `usage`
 * (DeepSeek). `run` must resolve to the PARSED body.
 */
export async function trackOpenAiCompat<T>(opts: TrackOptions, run: () => Promise<T>): Promise<T> {
  const hold = await reserveAiBudget(opts);
  const meta = withHold(opts.meta, hold);
  const started = Date.now();
  try {
    const body = await run();
    await recordAiUsage({
      ...opts,
      meta,
      status: 'ok',
      latencyMs: Date.now() - started,
      ...openAiCompatTokens(body),
    });
    return body;
  } catch (err) {
    await recordAiUsage({
      ...opts,
      meta,
      status: 'error',
      error: providerErrorText(err),
      latencyMs: Date.now() - started,
    });
    throw err;
  }
}

/**
 * Wrap an Anthropic SDK CLIENT so every `messages.create` through it is
 * recorded — model, tokens, latency, and failures — with no change at the call
 * sites themselves:
 *
 *   const client = trackedAnthropic(new Anthropic({ apiKey }), {
 *     area: 'sales', callSite: 'api/client-summary', isFallback: true, fallbackFrom: 'deepseek',
 *   });
 *
 * Preferred over `trackAnthropic` for an endpoint that makes one or more plain
 * (non-streaming) calls: a future call added to the same file is metered
 * automatically instead of being forgotten.
 *
 * `messages.stream` still passes through untouched here so callers can drain
 * events; use trackedAnthropicStream around it to hold and meter finalMessage().
 *
 * The casts below are the price of preserving the SDK's exact overloads at
 * every call site. They are confined to this function and assert only that the
 * wrapper forwards the same arguments and returns the same value.
 */
export function trackedAnthropic<T extends object>(client: T, ref: TrackedClientRef): T {
  const provider: AiProvider = ref.provider ?? 'anthropic';
  const inner = client as unknown as {
    messages: { create: (...args: unknown[]) => Promise<unknown> };
  };
  const originalCreate = inner.messages.create.bind(inner.messages);

  const wrappedCreate = async (...args: unknown[]): Promise<unknown> => {
    const params = (args[0] ?? {}) as { model?: string };
    const model = ref.modelOverride ?? params.model ?? 'unknown';
    // Inside the call, so a refusal reaches the caller where any provider error would.
    const hold = await reserveAiBudget(ref);
    const meta = withHold(ref.meta, hold);
    const started = Date.now();
    try {
      const res = await originalCreate(...args);
      // A refusal fallback is priced as the model that served it; the ledger says it was a fallback.
      // NOT VERIFIED against docs: whether the declined first attempt in usage.iterations is billed
      // depends on its category (§4 "Billing"), so it is not recorded as a second row.
      const served = provider === 'anthropic' ? anthropicServedFallback(res) : null;
      await recordAiUsage({
        area: ref.area,
        callSite: ref.callSite,
        operation: ref.operation,
        feature: ref.feature,
        provider,
        model: served?.to ?? model,
        status: 'ok',
        isFallback: served ? true : ref.isFallback,
        // fallback_from names a provider; the declined model and its category go in meta.
        fallbackFrom: served ? provider : ref.fallbackFrom,
        userId: ref.userId,
        entityKind: ref.entityKind,
        entityId: ref.entityId,
        meta: served ? { ...meta, fallback_from_model: served.from ?? model, fallback_category: served.category } : meta,
        latencyMs: Date.now() - started,
        ...anthropicTokens(res),
      });
      return res;
    } catch (err) {
      await recordAiUsage({
        area: ref.area,
        callSite: ref.callSite,
        operation: ref.operation,
        feature: ref.feature,
        provider,
        model,
        status: 'error',
        error: providerErrorText(err),
        isFallback: ref.isFallback,
        fallbackFrom: ref.fallbackFrom,
        userId: ref.userId,
        entityKind: ref.entityKind,
        entityId: ref.entityId,
        meta,
        latencyMs: Date.now() - started,
      });
      throw err;
    }
  };

  // Proxy rather than a spread copy: the SDK client carries getters and
  // prototype methods that a shallow `{...client}` would drop.
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop !== 'messages') return Reflect.get(target, prop, receiver);
      const messages = Reflect.get(target, prop, receiver) as object;
      return new Proxy(messages, {
        get(mTarget, mProp, mReceiver) {
          if (mProp === 'create') return wrappedCreate;
          const v = Reflect.get(mTarget, mProp, mReceiver);
          return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(mTarget) : v;
        },
      });
    },
  });
}

export interface TrackedClientRef extends AiCallRef {
  /** Defaults to 'anthropic'. Pass 'moonshot' for Kimi's Anthropic-compatible endpoint. */
  provider?: AiProvider;
  /** Use when the billed model name differs from `params.model`. */
  modelOverride?: string;
  isFallback?: boolean;
  fallbackFrom?: AiProvider | null;
  userId?: string | null;
  entityKind?: string | null;
  entityId?: string | null;
  meta?: Record<string, unknown>;
  /** See AiBudgetRequest.estimateUsd. */
  estimateUsd?: number | null;
}

/**
 * Wrap one unit-billed call (fal image edit, Modal GPU job, transcription).
 * `units` is how many billable units the call consumed — images produced,
 * GPU seconds, audio minutes.
 */
export async function trackUnits<T>(
  opts: TrackOptions & { unitKind: NonNullable<AiUsageInput['unitKind']> },
  run: () => Promise<T>,
  unitsOf: (result: T) => number,
): Promise<T> {
  const hold = await reserveAiBudget(opts);
  const meta = withHold(opts.meta, hold);
  const started = Date.now();
  try {
    const res = await run();
    let units = 0;
    try {
      units = unitsOf(res);
    } catch (err) {
      // A broken unit-counter must not lose the whole row: record the call with
      // zero units and say so, rather than dropping the evidence it happened.
      console.error(`[aiUsage] unit counter threw for ${opts.callSite}: ${err instanceof Error ? err.message : String(err)}`);
    }
    await recordAiUsage({ ...opts, meta, status: 'ok', units, latencyMs: Date.now() - started });
    return res;
  } catch (err) {
    await recordAiUsage({
      ...opts,
      meta,
      status: 'error',
      error: providerErrorText(err),
      units: 0,
      latencyMs: Date.now() - started,
    });
    throw err;
  }
}

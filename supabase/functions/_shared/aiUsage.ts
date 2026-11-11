/**
 * aiUsage — Deno port of `api/_lib/aiUsage.ts` for Supabase edge functions.
 *
 * A THIRD copy exists for the same reason the worker has a second one: a Deno
 * edge function cannot import from `api/_lib` (different runtime, different
 * module resolution), exactly as this directory's `anthropic.ts` and
 * `supabase.ts` already duplicate their api-side counterparts.
 *
 * Edge functions make one or two model calls each, so only the budget client
 * wrapper, recorder and token extractors are ported. If you add a capability
 * here, add it to `api/_lib/aiUsage.ts` first and keep the shapes identical;
 * the hold metadata and `ai_usage` row format are the contract all copies share.
 *
 * Same failure posture as the api copy: a recording failure is logged with
 * console.error and swallowed, and it never swallows the caller's own error.
 */

export type AiArea = 'sales' | 'translation' | 'marketing' | 'competitors' | 'internal' | 'website';
export type AiProvider = 'anthropic' | 'deepseek' | 'moonshot' | 'fal' | 'modal' | 'gemini' | 'runner';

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
  | 'other';

export interface AiCallRef {
  area: AiArea;
  callSite: string;
  operation?: string;
  feature?: AiFeature;
}

export interface AiUsageInput extends AiCallRef {
  provider: AiProvider;
  model: string;
  status?: 'ok' | 'error';
  error?: string | null;
  isFallback?: boolean;
  fallbackFrom?: AiProvider | null;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  latencyMs?: number;
  userId?: string | null;
  entityKind?: string | null;
  entityId?: string | null;
  meta?: Record<string, unknown>;
}

const INSERT_TIMEOUT_MS = 3_000;
let warnedMissingEnv = false;

function int(n: number | undefined): number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

export type AiRefusalReason = 'budget_reached' | 'feature_paused' | 'hourly_cap' | 'budget_unavailable';

export class AiBudgetRefusal extends Error {
  readonly reason: AiRefusalReason;
  readonly feature: string | null;
  readonly retryAt: string | null;
  constructor(reason: AiRefusalReason, feature: string | null, retryAt: string | null, detail?: string) {
    super(`ai_budget_refused:${reason}${feature ? ` (${feature})` : ''}${detail ? `: ${detail}` : ''}`);
    this.name = 'AiBudgetRefusal';
    this.reason = reason;
    this.feature = feature;
    this.retryAt = retryAt;
  }
}

export function isAiBudgetRefusal(err: unknown): err is AiBudgetRefusal {
  return err instanceof AiBudgetRefusal || (err instanceof Error && err.message.startsWith('ai_budget_refused:'));
}

export interface AiHold {
  holdId: string;
  feature: string;
}

export interface AiBudgetRequest {
  callSite: string;
  feature?: AiFeature;
  userId?: string | null;
  estimateUsd?: number | null;
  meta?: Record<string, unknown>;
}

interface ReserveAnswer { ok?: boolean; hold_id?: string; feature?: string; reason?: string; retry_at?: string | null }

function serviceEnv(): { url: string; key: string } | null {
  const url = (Deno.env.get('SUPABASE_URL') ?? '').trim().replace(/\/$/, '');
  const key = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
  if (!url || !key) {
    if (!warnedMissingEnv) {
      warnedMissingEnv = true;
      console.error(
        '[aiUsage] SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are not both set — AI usage is NOT being recorded from this edge function.',
      );
    }
    return null;
  }
  return { url, key };
}

/** Reserve one call's budget, failing closed when the database cannot confirm it. */
export async function reserveAiBudget(req: AiBudgetRequest): Promise<AiHold | null> {
  const env = serviceEnv();
  if (!env) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_000);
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
  const reasons: readonly string[] = ['budget_reached', 'feature_paused', 'hourly_cap'];
  const reason = reasons.includes(String(body?.reason)) ? (body?.reason as AiRefusalReason) : 'budget_unavailable';
  throw new AiBudgetRefusal(reason, body?.feature ?? req.feature ?? null, body?.retry_at ?? null);
}

export function withHold(meta: Record<string, unknown> | undefined, hold: AiHold | null): Record<string, unknown> | undefined {
  if (!hold) return meta;
  return { ...(meta ?? {}), ai_hold_id: hold.holdId, feature: hold.feature };
}

/** Record ONE model call. Never throws. */
export async function recordAiUsage(input: AiUsageInput): Promise<void> {
  const env = serviceEnv();
  if (!env) return;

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
      body: JSON.stringify({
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
        latency_ms: int(input.latencyMs) || null,
        user_id: input.userId ?? null,
        entity_kind: input.entityKind ?? null,
        entity_id: input.entityId ?? null,
        meta: input.feature && !input.meta?.feature ? { ...(input.meta ?? {}), feature: input.feature } : (input.meta ?? {}),
      }),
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
    console.error(`[aiUsage] insert threw for ${input.callSite}: ${msg}`);
  } finally {
    clearTimeout(timer);
  }
}

interface TokenFields {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/** Anthropic Messages API usage shape. */
export function anthropicTokens(res: unknown): TokenFields {
  const u = (res as { usage?: Record<string, number | null> } | null)?.usage;
  return {
    inputTokens: Number(u?.input_tokens ?? 0),
    outputTokens: Number(u?.output_tokens ?? 0),
    cacheReadTokens: Number(u?.cache_read_input_tokens ?? 0),
    cacheWriteTokens: Number(u?.cache_creation_input_tokens ?? 0),
  };
}

/** OpenAI-compatible usage shape (DeepSeek). */
export function openAiCompatTokens(body: unknown): TokenFields {
  const u = (body as { usage?: Record<string, number> } | null)?.usage;
  const prompt = Number(u?.prompt_tokens ?? 0);
  const hit = Number(u?.prompt_cache_hit_tokens ?? 0);
  return {
    inputTokens: hit > 0 ? Math.max(0, prompt - hit) : prompt,
    outputTokens: Number(u?.completion_tokens ?? 0),
    cacheReadTokens: hit,
    cacheWriteTokens: 0,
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

interface ProviderErrorShape {
  status?: unknown;
  error?: unknown;
  body?: unknown;
  headers?: { get?: (name: string) => unknown; 'retry-after'?: unknown } | Record<string, unknown>;
}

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

export interface TrackedClientRef extends AiCallRef {
  provider?: AiProvider;
  modelOverride?: string;
  isFallback?: boolean;
  fallbackFrom?: AiProvider | null;
  userId?: string | null;
  entityKind?: string | null;
  entityId?: string | null;
  meta?: Record<string, unknown>;
  estimateUsd?: number | null;
}

/** Wrap messages.create so every call has a budget hold and a terminal usage row. */
export function trackedAnthropic<T extends object>(client: T, ref: TrackedClientRef): T {
  const provider: AiProvider = ref.provider ?? 'anthropic';
  const inner = client as unknown as {
    messages: { create: (...args: unknown[]) => Promise<unknown> };
  };
  const originalCreate = inner.messages.create.bind(inner.messages);
  const wrappedCreate = async (...args: unknown[]): Promise<unknown> => {
    const params = (args[0] ?? {}) as { model?: string };
    const model = ref.modelOverride ?? params.model ?? 'unknown';
    const hold = await reserveAiBudget(ref);
    const meta = withHold(ref.meta, hold);
    const started = Date.now();
    try {
      const res = await originalCreate(...args);
      await recordAiUsage({
        area: ref.area,
        callSite: ref.callSite,
        operation: ref.operation,
        feature: ref.feature,
        provider,
        model,
        status: 'ok',
        isFallback: ref.isFallback,
        fallbackFrom: ref.fallbackFrom,
        userId: ref.userId,
        entityKind: ref.entityKind,
        entityId: ref.entityId,
        meta,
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
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop !== 'messages') return Reflect.get(target, prop, receiver);
      const messages = Reflect.get(target, prop, receiver) as object;
      return new Proxy(messages, {
        get(mTarget, mProp, mReceiver) {
          if (mProp === 'create') return wrappedCreate;
          const value = Reflect.get(mTarget, mProp, mReceiver);
          return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(mTarget) : value;
        },
      });
    },
  });
}

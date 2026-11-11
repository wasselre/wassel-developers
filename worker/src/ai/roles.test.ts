import Anthropic from '@anthropic-ai/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { callRole } from './roles.js';
import { createAnthropicProvider } from './providers/anthropic.js';
import { providerError, type CallRequest, type LlmProvider } from './types.js';

const DB = 'https://fakeproject0.supabase.co';
const HOLD_ID = '11111111-1111-4111-8111-111111111111';
const request: CallRequest = {
  system: 'Return a result.',
  user: 'Return {"ok":true}.',
  schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
};
const config = { provider: 'anthropic' as const, model: 'claude-sonnet-5-5' };
const capBody = {
  type: 'error',
  error: {
    type: 'rate_limit_error',
    message: "You have reached your API usage limits: your organization has crossed its monthly API usage threshold, set based on your organization's API tier. You will regain access on 2026-09-01 at 00:00 UTC.",
    details: { error_code: 'enforced_spend_limit_reached' },
  },
  request_id: 'req_018EeWyXxfu5pfWkrYcMdjWG',
};

describe('Anthropic role-lane metering', () => {
  let rows: Record<string, unknown>[];
  beforeEach(() => {
    rows = [];
    vi.stubEnv('SUPABASE_URL', DB);
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-key-for-tests');
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: { body?: string }) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith('/rpc/app_ai_reserve')) return Response.json({ ok: true, hold_id: HOLD_ID, feature: 'studio_writer' });
      if (url.endsWith('/ai_usage')) {
        rows.push(JSON.parse(init?.body ?? '{}'));
        return new Response(null, { status: 201 });
      }
      throw new Error(`Unexpected fake URL: ${url}`);
    }));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('records cache usage and leaves cost to the price book', async () => {
    const call = vi.fn().mockResolvedValue({
      output: { ok: true }, usage: { in: 2000, out: 100, cache_read: 1_000_000, cache_write: 5000 },
      cost_usd: 99, provider: 'anthropic', model: 'claude-sonnet-5-5', version: null, latency_ms: 10,
    });
    const provider: LlmProvider = { kind: 'anthropic', call };
    await callRole('script_reviewer', request, {
      roles: { script_reviewer: config }, providers: { llm: { anthropic: provider } }, trackFeature: 'studio_writer',
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      provider: 'anthropic', model: 'claude-sonnet-5-5', input_tokens: 2000, output_tokens: 100,
      cache_read_tokens: 1_000_000, cache_write_tokens: 5000,
    });
    expect(rows[0]).not.toHaveProperty('cost_usd');
    expect(rows[0]).not.toHaveProperty('cost_known');
  });

  it('records the nested provider body that carries a spend-cap stop', async () => {
    const cause = new Anthropic.RateLimitError(429, capBody, capBody.error.message, new Headers());
    const call = vi.fn().mockRejectedValue(providerError('anthropic', 'RateLimitError 429 rate_limit_error', cause));
    const provider: LlmProvider = { kind: 'anthropic', call };
    await expect(callRole('script_reviewer', request, {
      roles: { script_reviewer: config }, providers: { llm: { anthropic: provider } },
    })).rejects.toThrow('provider:anthropic');
    expect(rows[0]?.error).toContain('HTTP 429');
    expect(rows[0]?.error).toContain('enforced_spend_limit_reached');
    expect(rows[0]?.meta).toMatchObject({ ai_hold_id: HOLD_ID });
  });

  it('does not retry an organization spend-cap error', async () => {
    const failure = new Anthropic.RateLimitError(429, capBody, capBody.error.message, new Headers());
    const create = vi.fn().mockRejectedValue(failure);
    const provider = createAnthropicProvider({ client: { messages: { create } }, maxAttempts: 3, baseDelayMs: 0 });
    await expect(provider.call(config, request)).rejects.toThrow('provider:anthropic');
    expect(create).toHaveBeenCalledOnce();
  });

  it('keeps retrying an ordinary rate-limit error', async () => {
    const ordinary = { type: 'error', error: { type: 'rate_limit_error', message: 'Too many requests' } };
    const failure = new Anthropic.RateLimitError(429, ordinary, 'Too many requests', new Headers({ 'retry-after': '2' }));
    const create = vi.fn().mockRejectedValue(failure);
    const provider = createAnthropicProvider({ client: { messages: { create } }, maxAttempts: 2, baseDelayMs: 0 });
    await expect(provider.call(config, request)).rejects.toThrow('provider:anthropic');
    expect(create).toHaveBeenCalledTimes(2);
  });
});

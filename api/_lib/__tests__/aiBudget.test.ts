import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiBudgetRefusal, aiQueueRefusalAction, isAiBudgetRefusal, providerErrorText, reserveAiBudget, trackAnthropic, trackedAnthropic, trackedAnthropicStream, withHold } from '../aiUsage';

const URL_BASE = 'https://fakeproject0.supabase.co';
type Call = { url: string; body: Record<string, unknown> };

function stubDatabase(reserveAnswer: unknown, reserveStatus = 200, releaseStatus = 201) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body?: string }) => {
    const body = init?.body ? JSON.parse(init.body) : {};
    calls.push({ url, body });
    if (url.endsWith('/rpc/app_ai_reserve')) {
      return new Response(JSON.stringify(reserveAnswer), { status: reserveStatus, headers: { 'content-type': 'application/json' } });
    }
    if (url.endsWith('/rpc/app_ai_release')) return new Response('', { status: releaseStatus });
    return new Response('', { status: 201 });
  }));
  return calls;
}

describe('recorded Anthropic provider errors', () => {
  it('keeps the documented organization spend-cap status and complete structured body', () => {
    const body = {
      type: 'error',
      error: {
        type: 'rate_limit_error',
        message: "You have reached your API usage limits: your organization has crossed its monthly API usage threshold, set based on your organization's API tier. You will regain access on 2026-09-01 at 00:00 UTC.",
        details: { error_code: 'enforced_spend_limit_reached' },
      },
      request_id: 'req_018EeWyXxfu5pfWkrYcMdjWG',
    };
    const error = Object.assign(new Error(body.error.message), {
      status: 429,
      error: body,
      headers: new Headers(),
    });
    const text = providerErrorText(error);
    expect(text).toContain('HTTP 429');
    expect(text).toContain(JSON.stringify(body));
    expect(text).not.toContain('retry-after');
  });

  it('keeps organization and workspace API-usage-limit 400 bodies', () => {
    for (const scope of ['', 'workspace ']) {
      const message = `You have reached your specified ${scope}API usage limits. You will regain access next month.`;
      // NOT VERIFIED against docs: only the status, error type and message prefixes are documented.
      const error = Object.assign(new Error(message), {
        status: 400,
        error: { type: 'error', error: { type: 'invalid_request_error', message } },
      });
      expect(providerErrorText(error)).toContain('HTTP 400');
      expect(providerErrorText(error)).toContain(message);
    }
  });

  it('leaves an ordinary rate-limit 429 distinguishable, including retry-after', () => {
    // NOT VERIFIED against docs: the exact ordinary rate-limit body is not documented.
    const error = Object.assign(new Error('Too many requests'), {
      status: 429,
      error: { type: 'error', error: { type: 'rate_limit_error', message: 'Too many requests' } },
      headers: { get: (name: string) => name === 'retry-after' ? '2' : null },
    });
    const text = providerErrorText(error);
    expect(text).toContain('HTTP 429');
    expect(text).toContain('retry-after: 2');
    expect(text).not.toContain('enforced_spend_limit_reached');
  });
});

describe('the AI budget check before a call', () => {
  beforeEach(() => {
    vi.stubEnv('SUPABASE_URL', URL_BASE);
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-key-for-tests');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('takes a hold first and carries it into the ledger row', async () => {
    const calls = stubDatabase({ ok: true, hold_id: '11111111-1111-4111-8111-111111111111', feature: 'client_summary' });
    const run = vi.fn(async () => ({ usage: { input_tokens: 10, output_tokens: 2 } }));
    await trackAnthropic({ area: 'sales', callSite: 'api/client-summary', provider: 'moonshot', model: 'kimi-k3', userId: 'u1' }, run);
    expect(calls[0].url).toBe(`${URL_BASE}/rest/v1/rpc/app_ai_reserve`);
    expect(calls[0].body).toMatchObject({ p_call_site: 'api/client-summary', p_user_id: 'u1' });
    expect(run).toHaveBeenCalledTimes(1);
    const row = calls.find((c) => c.url.endsWith('/rest/v1/ai_usage'))!.body;
    expect(row.meta).toMatchObject({ ai_hold_id: '11111111-1111-4111-8111-111111111111', feature: 'client_summary' });
  });

  it('refuses before the provider is called, and records nothing', async () => {
    const calls = stubDatabase({ ok: false, reason: 'budget_reached', feature: 'whatsapp_assistant' });
    const run = vi.fn();
    const err = await trackAnthropic({ area: 'sales', callSite: 'api/_lib/appAgent', provider: 'anthropic', model: 'claude-opus-5-5' }, run).catch((e) => e);
    expect(err).toBeInstanceOf(AiBudgetRefusal);
    expect(err.reason).toBe('budget_reached');
    expect(err.feature).toBe('whatsapp_assistant');
    expect(run).not.toHaveBeenCalled();
    expect(calls.some((c) => c.url.endsWith('/ai_usage'))).toBe(false);
  });

  it('refuses an unavailable feature before the provider, records nothing, and marks its job to skip', async () => {
    const calls = stubDatabase({ ok: false, reason: 'feature_not_offered', feature: 'brochure_design' });
    const run = vi.fn();
    const err = await trackAnthropic({ area: 'marketing', callSite: 'worker/runBrochureJob', feature: 'brochure_design', provider: 'anthropic', model: 'claude-sonnet-5-5' }, run).catch((e) => e);
    expect(err).toBeInstanceOf(AiBudgetRefusal);
    expect(err.reason).toBe('feature_not_offered');
    expect(aiQueueRefusalAction(err.reason)).toBe('skip');
    expect(run).not.toHaveBeenCalled();
    expect(calls.map((call) => call.url)).toEqual([`${URL_BASE}/rest/v1/rpc/app_ai_reserve`]);
  });

  it.each(['budget_reached', 'feature_paused', 'hourly_cap', 'budget_unavailable'] as const)('keeps %s work waiting rather than permanently skipping it', (reason) => {
    expect(aiQueueRefusalAction(reason)).toBe('wait');
  });

  it('fails closed when the database cannot confirm the hold', async () => {
    stubDatabase({ message: 'function not found' }, 404);
    const err = await reserveAiBudget({ callSite: 'x' }).catch((e) => e);
    expect(isAiBudgetRefusal(err)).toBe(true);
    expect(err.reason).toBe('budget_unavailable');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    expect((await reserveAiBudget({ callSite: 'x' }).catch((e) => e)).reason).toBe('budget_unavailable');
  });

  it('passes the breaker\'s retry time on, and reads an unknown answer as unavailable', async () => {
    stubDatabase({ ok: false, reason: 'feature_paused', feature: 'file_tagging', retry_at: '2026-11-04T01:00:00Z' });
    const paused = await reserveAiBudget({ callSite: 'worker/runEnrichmentJob' }).catch((e) => e);
    expect(paused.reason).toBe('feature_paused');
    expect(paused.retryAt).toBe('2026-11-04T01:00:00Z');
    stubDatabase({ ok: false, reason: 'something_new' });
    expect((await reserveAiBudget({ callSite: 'x' }).catch((e) => e)).reason).toBe('budget_unavailable');
  });

  it('a wrapped client checks inside create, so a refusal reaches the caller like a provider error', async () => {
    stubDatabase({ ok: false, reason: 'hourly_cap', feature: 'whatsapp_assistant' });
    const create = vi.fn();
    const client = trackedAnthropic({ messages: { create } }, { area: 'sales', callSite: 'api/_lib/appAgent' });
    const err = await client.messages.create({ model: 'claude-opus-5-5' }).catch((e: unknown) => e);
    expect(isAiBudgetRefusal(err)).toBe(true);
    expect(create).not.toHaveBeenCalled();
  });

  it('a stream holds first, drains events, and meters only the final cumulative usage', async () => {
    const calls = stubDatabase({ ok: true, hold_id: '11111111-1111-4111-8111-111111111111', feature: 'studio_writer' });
    const messageStart = {
      type: 'message_start',
      message: {
        id: 'msg_1nZdL29xx5MUA1yADyHTEsnR8uuvGzszyY', type: 'message', role: 'assistant', content: [],
        model: 'claude-opus-5-5', stop_reason: null, stop_sequence: null,
        usage: { input_tokens: 25, output_tokens: 1 },
      },
    };
    const messageDelta = {
      type: 'message_delta',
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: { output_tokens: 15 },
    };
    // NOT VERIFIED against docs: this represents the SDK's finalMessage assembly from the verbatim events above.
    const final = {
      ...messageStart.message,
      content: [{ type: 'text', text: 'Hello!' }],
      stop_reason: messageDelta.delta.stop_reason,
      usage: { ...messageStart.message.usage, ...messageDelta.usage },
    };
    const turn = { finalMessage: vi.fn(async () => final) };
    const run = vi.fn(() => {
      expect(calls.map((c) => c.url)).toEqual([`${URL_BASE}/rest/v1/rpc/app_ai_reserve`]);
      return turn;
    });
    const consume = vi.fn(async (stream: typeof turn) => {
      expect(stream).toBe(turn);
    });
    const ref = { area: 'marketing' as const, callSite: 'worker/runDeckJob', provider: 'anthropic' as const, model: 'claude-opus-5-5' };
    await expect(trackedAnthropicStream(ref, run, consume)).resolves.toBe(final);
    expect(consume).toHaveBeenCalledOnce();
    expect(turn.finalMessage.mock.invocationCallOrder[0]).toBeGreaterThan(consume.mock.invocationCallOrder[0]);
    const row = calls.find((c) => c.url.endsWith('/ai_usage'))!.body;
    expect(row).toMatchObject({ input_tokens: 25, output_tokens: 15, status: 'ok' });
    expect(row.meta).toMatchObject({ ai_hold_id: '11111111-1111-4111-8111-111111111111', feature: 'studio_writer' });
    expect(calls.some((c) => c.url.endsWith('/rpc/app_ai_release'))).toBe(false);
  });

  it('settles a stream hold through the error ledger row', async () => {
    const calls = stubDatabase({ ok: true, hold_id: '11111111-1111-4111-8111-111111111111', feature: 'studio_writer' });
    const failure = Object.assign(new Error('Overloaded'), {
      error: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
    });
    const ref = { area: 'marketing' as const, callSite: 'worker/runDeckJob', provider: 'anthropic' as const, model: 'claude-opus-5-5' };
    const run = () => ({ finalMessage: async () => { throw failure; } });
    await expect(trackedAnthropicStream(ref, run)).rejects.toBe(failure);
    const row = calls.find((c) => c.url.endsWith('/ai_usage'))!.body;
    expect(row).toMatchObject({ status: 'error' });
    expect(row.error).toContain('overloaded_error');
    expect(row.meta).toMatchObject({ ai_hold_id: '11111111-1111-4111-8111-111111111111' });
    expect(calls.some((c) => c.url.endsWith('/rpc/app_ai_release'))).toBe(false);
  });

  const streamRef = { area: 'marketing' as const, callSite: 'worker/runDeckJob', provider: 'anthropic' as const, model: 'claude-opus-5-5' };

  function failingPartialStream(failure: Error) {
    const messageStart = {
      type: 'message_start',
      message: {
        id: 'msg_1nZdL29xx5MUA1yADyHTEsnR8uuvGzszyY', type: 'message', role: 'assistant', content: [],
        model: 'claude-opus-5-5', stop_reason: null, stop_sequence: null,
        // NOT VERIFIED against docs: cache counters are added to the verbatim message-start fixture.
        usage: { input_tokens: 25, output_tokens: 1, cache_read_input_tokens: 40, cache_creation_input_tokens: 5 },
      },
    };
    const messageDelta = {
      type: 'message_delta',
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: { output_tokens: 15 },
    };
    let emit: ((event: unknown, snapshot: unknown) => void) | undefined;
    const turn = {
      on: vi.fn((event: string, listener: (event: unknown, snapshot: unknown) => void) => {
        if (event === 'streamEvent') emit = listener;
      }),
      finalMessage: vi.fn(async () => ({})),
    };
    const consume = vi.fn(async () => {
      emit?.(messageStart, {});
      // NOT VERIFIED against docs: an earlier cumulative event proves deltas are replaced, not summed.
      emit?.({ ...messageDelta, usage: { output_tokens: 7 } }, {});
      emit?.(messageDelta, {});
      throw failure;
    });
    return { turn, consume };
  }

  it('settles a post-send stream error with its accumulated real usage', async () => {
    const calls = stubDatabase({ ok: true, hold_id: '11111111-1111-4111-8111-111111111111', feature: 'studio_writer' });
    const failure = Object.assign(new Error('Overloaded'), {
      error: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
    });
    const { turn, consume } = failingPartialStream(failure);
    await expect(trackedAnthropicStream(streamRef, () => turn, consume)).rejects.toBe(failure);
    expect(turn.on).toHaveBeenCalledWith('streamEvent', expect.any(Function));
    const row = calls.find((c) => c.url.endsWith('/ai_usage'))!.body;
    expect(row).toMatchObject({
      status: 'error', input_tokens: 25, output_tokens: 15, cache_read_tokens: 40, cache_write_tokens: 5,
    });
    expect(row.error).toContain('overloaded_error');
    expect(row.meta).toMatchObject({ ai_hold_id: '11111111-1111-4111-8111-111111111111', feature: 'studio_writer' });
    expect(calls.some((c) => c.url.endsWith('/rpc/app_ai_release'))).toBe(false);
  });

  it('settles a post-send abort with accumulated usage instead of releasing it', async () => {
    const calls = stubDatabase({ ok: true, hold_id: '11111111-1111-4111-8111-111111111111', feature: 'studio_writer' });
    // NOT VERIFIED against docs: this local AbortError represents the SDK's caller-abort path.
    const abort = Object.assign(new Error('Request was aborted.'), { name: 'AbortError' });
    const { turn, consume } = failingPartialStream(abort);
    await expect(trackedAnthropicStream(streamRef, () => turn, consume)).rejects.toBe(abort);
    const row = calls.find((c) => c.url.endsWith('/ai_usage'))!.body;
    expect(row).toMatchObject({
      status: 'error', input_tokens: 25, output_tokens: 15, cache_read_tokens: 40, cache_write_tokens: 5,
    });
    expect(calls.some((c) => c.url.endsWith('/rpc/app_ai_release'))).toBe(false);
  });

  it('releases a pre-send abort without inventing a usage row', async () => {
    const calls = stubDatabase({ ok: true, hold_id: '11111111-1111-4111-8111-111111111111', feature: 'studio_writer' });
    // NOT VERIFIED against docs: this local AbortError represents the SDK's caller-abort path.
    const abort = Object.assign(new Error('Request was aborted.'), { name: 'AbortError' });
    const run = vi.fn(() => { throw abort; });
    await expect(trackedAnthropicStream(streamRef, run)).rejects.toBe(abort);
    const release = calls.find((c) => c.url.endsWith('/rpc/app_ai_release'));
    expect(release?.body).toEqual({ p_hold_id: '11111111-1111-4111-8111-111111111111' });
    expect(calls.some((c) => c.url.endsWith('/ai_usage'))).toBe(false);
  });

  it('logs a failed pre-send release and rethrows the original abort', async () => {
    const calls = stubDatabase({ ok: true, hold_id: '11111111-1111-4111-8111-111111111111', feature: 'studio_writer' }, 200, 503);
    // NOT VERIFIED against docs: this local AbortError represents the SDK's caller-abort path.
    const abort = Object.assign(new Error('Request was aborted.'), { name: 'AbortError' });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(trackedAnthropicStream(streamRef, () => { throw abort; })).rejects.toBe(abort);
    expect(calls.some((c) => c.url.endsWith('/rpc/app_ai_release'))).toBe(true);
    expect(calls.some((c) => c.url.endsWith('/ai_usage'))).toBe(false);
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('pre-send abort'), expect.anything());
    consoleError.mockRestore();
  });

  it('a closed budget refuses a stream before stream creation or any provider network call', async () => {
    const calls = stubDatabase({ ok: false, reason: 'budget_reached', feature: 'studio_writer' });
    const run = vi.fn();
    const ref = { area: 'marketing' as const, callSite: 'worker/runDeckJob', provider: 'anthropic' as const, model: 'claude-opus-5-5' };
    const err = await trackedAnthropicStream(ref, run).catch((e) => e);
    expect(err).toBeInstanceOf(AiBudgetRefusal);
    expect(err.reason).toBe('budget_reached');
    expect(run).not.toHaveBeenCalled();
    expect(calls.map((c) => c.url)).toEqual([`${URL_BASE}/rest/v1/rpc/app_ai_reserve`]);
  });

  it('without database credentials nothing can be held, and the call goes ahead', async () => {
    vi.unstubAllEnvs();
    vi.stubEnv('SUPABASE_URL', '');
    vi.stubEnv('VITE_SUPABASE_URL', '');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    expect(await reserveAiBudget({ callSite: 'x' })).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(withHold({ a: 1 }, null)).toEqual({ a: 1 });
  });
});

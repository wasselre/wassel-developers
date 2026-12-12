/** Every model call is metered into ai_usage, failures included. The SDK is a stub: no real call. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const create = vi.hoisted(() => vi.fn());
const anthropicOptions = vi.hoisted(() => vi.fn());
vi.mock('@anthropic-ai/sdk', () => ({ default: class {
  messages = { create };
  constructor(options: unknown) { anthropicOptions(options); }
} }));
vi.mock('../../../config/runtimeBindings.js', () => ({ whatsappAgent: { enabled: true, providerEnabled: true, model: 'locked-model', effort: 'low', providerOrigin: 'https://api.anthropic.com', deadlineMs: 1000, maxOutputTokens: 100, maxRounds: 2, maxHistory: 10 } }));
import { createAgentGenerator, createMemoryGenerator, MEMORY_MODEL, modelActive } from './provider.js';

const request = { system: 's', messages: [], tools: [], signal: new AbortController().signal } as never;
const rows = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/rest/v1/ai_usage')).map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);

beforeEach(() => {
  create.mockReset();
  anthropicOptions.mockReset();
  vi.stubEnv('APP_ANTHROPIC_API_KEY', 'shared-key');
  vi.stubEnv('APP_WHATSAPP_ANTHROPIC_KEY', 'legacy-key');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-key');
  // The company's database: the budget hold is granted, ledger rows are accepted.
  vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).endsWith('/rpc/app_ai_reserve')
    ? Response.json({ ok: true, hold_id: '22222222-2222-4222-8222-222222222222', feature: 'whatsapp_assistant' })
    : new Response(null, { status: 201 }))));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('the assistant\'s model call', () => {
  it('uses the model locked in config and records the usage', async () => {
    create.mockResolvedValue({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Hello' }], usage: { input_tokens: 5, output_tokens: 7 } });
    const result = await createAgentGenerator('assistant_try', { kind: 'assistant_try', id: 't1' })(request);
    expect(result.content).toEqual([{ type: 'text', text: 'Hello' }]);
    expect(create.mock.calls[0]![0]).toMatchObject({ model: 'locked-model', max_tokens: 100 });
    expect(rows()).toEqual([expect.objectContaining({ area: 'sales', operation: 'assistant_try', provider: 'anthropic', model: 'locked-model', status: 'ok', input_tokens: 5, output_tokens: 7, entity_kind: 'assistant_try', entity_id: 't1' })]);
  });
  it('records a failure and passes it on', async () => {
    create.mockRejectedValue(new Error('provider down'));
    await expect(createAgentGenerator()(request)).rejects.toThrow('provider down');
    expect(rows()).toEqual([expect.objectContaining({ operation: 'whatsapp_agent_turn', status: 'error', error: 'provider down' })]);
  });
  it('keeps thinking blocks so they go back unchanged, and refuses a cut-off or refused turn', async () => {
    const thinking = { type: 'thinking', thinking: '', signature: 'x' };
    create.mockResolvedValue({ stop_reason: 'tool_use', content: [thinking, { type: 'tool_use', id: 't', name: 'find_project', input: { name: 'A' } }], usage: { input_tokens: 1, output_tokens: 1 } });
    expect((await createAgentGenerator()(request)).content).toEqual([{ type: 'other', block: thinking }, { type: 'tool_use', id: 't', name: 'find_project', input: { name: 'A' } }]);
    for (const stop_reason of ['refusal', 'max_tokens']) {
      create.mockResolvedValue({ stop_reason, content: [], usage: { input_tokens: 1, output_tokens: 1 } });
      await expect(createAgentGenerator()(request)).rejects.toThrow(`Model stopped: ${stop_reason}`);
    }
  });
  it('at the AI ceiling the model is never called, and the refusal reaches the brain as a failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: false, reason: 'budget_reached', feature: 'whatsapp_assistant' })));
    await expect(createAgentGenerator()(request)).rejects.toThrow(/ai_budget_refused:budget_reached/);
    expect(create).not.toHaveBeenCalled();
    expect(rows()).toEqual([]);
  });
  it('carries its budget hold into the ledger row', async () => {
    create.mockResolvedValue({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Hi' }], usage: { input_tokens: 1, output_tokens: 1 } });
    await createAgentGenerator()(request);
    expect(rows()[0]!.meta).toMatchObject({ ai_hold_id: '22222222-2222-4222-8222-222222222222', feature: 'whatsapp_assistant' });
  });
  it('prefers the shared key and retains the legacy fallback', async () => {
    create.mockResolvedValue({ stop_reason: 'end_turn', content: [], usage: { input_tokens: 1, output_tokens: 1 } });
    await createAgentGenerator()(request);
    expect(anthropicOptions.mock.calls[0]![0]).toMatchObject({ apiKey: 'shared-key' });
    vi.stubEnv('APP_ANTHROPIC_API_KEY', '');
    await createAgentGenerator()(request);
    expect(anthropicOptions.mock.calls[1]![0]).toMatchObject({ apiKey: 'legacy-key' });
  });
  it('stays off without its key', () => {
    vi.stubEnv('APP_ANTHROPIC_API_KEY', '');
    vi.stubEnv('APP_WHATSAPP_ANTHROPIC_KEY', '');
    expect(modelActive()).toBe(false);
    expect(() => createAgentGenerator()).toThrow(/not been activated/);
  });
});


describe('assistant feature ownership', () => {
  it('reserves the mapped whatsapp_assistant feature, never a null feature', async () => {
    create.mockResolvedValue({ stop_reason: 'end_turn', content: [], usage: { input_tokens: 1, output_tokens: 1 } });
    await createAgentGenerator()(request);
    const reserves = vi.mocked(fetch).mock.calls
      .filter(([url]) => String(url).endsWith('/rpc/app_ai_reserve'))
      .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
    expect(reserves).toHaveLength(1);
    expect(reserves[0]).toMatchObject({ p_call_site: 'api/_lib/appAgent', p_feature: 'whatsapp_assistant' });
  });
});

// docs/ai/providers/anthropic.md §4, "Fallback response [verbatim]".
const DOCUMENTED_FALLBACK = {
  id: 'msg_01XFUDYJgAACzvnptvVoYEL', type: 'message', role: 'assistant', model: 'claude-opus-4-8',
  content: [
    { type: 'fallback', from: { model: 'claude-fable-5' }, to: { model: 'claude-opus-4-8' }, trigger: { type: 'refusal', category: 'cyber' } },
    { type: 'text', text: 'Hi! How can I help you today?' },
  ],
  stop_reason: 'end_turn', stop_details: null,
  usage: {
    input_tokens: 412, output_tokens: 264, cache_read_input_tokens: 0, cache_creation_input_tokens: 0,
    iterations: [
      { type: 'message', model: 'claude-fable-5', input_tokens: 535, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      { type: 'fallback_message', model: 'claude-opus-4-8', input_tokens: 412, output_tokens: 264, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    ],
  },
};
// §4, "Refusal [verbatim]".
const DOCUMENTED_REFUSAL = {
  id: 'msg_01XFUDYJgAACzvnptvVoYEL', type: 'message', role: 'assistant', model: 'claude-fable-5', content: [], stop_reason: 'refusal',
  stop_details: { type: 'refusal', category: 'cyber', explanation: 'This request was declined because it could enable cyber harm.' },
  usage: { input_tokens: 412, output_tokens: 0 },
};

describe('the chat memory model', () => {
  const answer = (stop_reason: string) => ({ model: MEMORY_MODEL, stop_reason, content: [{ type: 'text', text: '{"summary":"x"' }], usage: { input_tokens: 3900, output_tokens: 1200 } });
  it('never thinks, has room for a long Arabic summary and can be stopped', async () => {
    create.mockResolvedValue(answer('end_turn'));
    const signal = new AbortController().signal;
    expect(await createMemoryGenerator()('system', 'user', signal)).toBe('{"summary":"x"');
    const [params, options] = create.mock.calls[0]! as [Record<string, unknown>, { signal: AbortSignal }];
    expect(params).toMatchObject({ model: MEMORY_MODEL, thinking: { type: 'disabled' }, max_tokens: 3000 });
    expect(options.signal).toBe(signal);
  });
  it('refuses a cut-off or declined answer by reason, and meters the call as before', async () => {
    create.mockResolvedValueOnce(answer('max_tokens')).mockResolvedValueOnce(answer('refusal'));
    await expect(createMemoryGenerator()('s', 'u')).rejects.toMatchObject({ reason: 'cut_off' });
    await expect(createMemoryGenerator()('s', 'u')).rejects.toMatchObject({ reason: 'refused' });
    expect(rows()).toEqual([expect.objectContaining({ status: 'ok', output_tokens: 1200 }), expect.objectContaining({ status: 'ok' })]);
  });
});

describe('the server-side refusal fallback', () => {
  it('asks for the default fallback with the documented beta header', async () => {
    create.mockResolvedValue({ stop_reason: 'end_turn', content: [], usage: { input_tokens: 1, output_tokens: 1 } });
    await createAgentGenerator()(request);
    const [params, options] = create.mock.calls[0]! as [Record<string, unknown>, { headers: Record<string, string>; signal: AbortSignal }];
    expect(params.fallbacks).toBe('default');
    expect(options.headers).toEqual({ 'anthropic-beta': 'server-side-fallback-2026-07-01' });
    expect(options.signal).toBeDefined();
  });
  it('reports a recorded fallback to the brain, keeps its block, and meters the serving model as a fallback', async () => {
    create.mockResolvedValue(DOCUMENTED_FALLBACK);
    const result = await createAgentGenerator()(request);
    expect(result.fallback).toEqual({ from: 'claude-fable-5', to: 'claude-opus-4-8', category: 'cyber' });
    expect(result.content).toEqual([{ type: 'other', block: DOCUMENTED_FALLBACK.content[0] }, { type: 'text', text: 'Hi! How can I help you today?' }]);
    expect(rows()).toEqual([expect.objectContaining({ model: 'claude-opus-4-8', is_fallback: true, fallback_from: 'anthropic', input_tokens: 412, output_tokens: 264, status: 'ok' })]);
    expect(rows()[0]!.meta).toMatchObject({ fallback_from_model: 'claude-fable-5', fallback_category: 'cyber', feature: 'whatsapp_assistant' });
  });
  it('detects sticky routing from usage.iterations when there is no fallback block', async () => {
    create.mockResolvedValue({ ...DOCUMENTED_FALLBACK, content: [{ type: 'text', text: 'Hi' }] });
    expect((await createAgentGenerator()(request)).fallback).toEqual({ from: 'claude-fable-5', to: 'claude-opus-4-8', category: null });
  });
  it('drops thinking and client tool_use before the last fallback block (mid-output decline)', async () => {
    create.mockResolvedValue({ ...DOCUMENTED_FALLBACK, content: [
      { type: 'thinking', thinking: '', signature: 'x' }, { type: 'tool_use', id: 't0', name: 'find_project', input: {} }, { type: 'text', text: 'Partial' },
      DOCUMENTED_FALLBACK.content[0], { type: 'text', text: 'Hi' },
    ] });
    const result = await createAgentGenerator()(request);
    expect(result.content.map((b) => b.type === 'other' ? (b.block as { type: string }).type : b.type)).toEqual(['text', 'fallback', 'text']);
  });
  it('still hands over when the refusal stands', async () => {
    create.mockResolvedValue(DOCUMENTED_REFUSAL);
    await expect(createAgentGenerator()(request)).rejects.toThrow('Model stopped: refusal');
  });
  it('says nothing about a fallback on an ordinary answer', async () => {
    create.mockResolvedValue({ model: 'locked-model', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Hi' }], usage: { input_tokens: 1, output_tokens: 1 } });
    expect((await createAgentGenerator()(request)).fallback).toBeUndefined();
    expect(rows()[0]).toMatchObject({ model: 'locked-model', is_fallback: false, fallback_from: null });
  });
});

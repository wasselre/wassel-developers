/** Try it sends nothing, records every outcome, and the capability switches stay config's. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Generate } from './brain.js';

const gateway = vi.hoisted(() => ({ sendOnLine: vi.fn(), uploadFile: vi.fn(), getSessionStatus: vi.fn() }));
vi.mock('../whatsappGateway.js', () => gateway);
import { runAssistantTry } from './runtime.js';
import { permitsAssistantModel, whatsappPathEnabled } from '../../../src/lib/isolation/whatsapp.js';
import { DEFAULT_ASSISTANT_SETTINGS } from '../../../src/lib/whatsappAgent/settings.js';

const claim = {
  id: 't', token: 'token', now: '2026-10-06T10:00:00+03:00', mode: 'off', reply_hours_open: true, inside_team_hours: true, settings: DEFAULT_ASSISTANT_SETTINGS,
  messages: [{ role: 'customer', text: 'I want a villa' }],
  projects: [{ id: 'p1', name: 'Test One', city: null, district: null, readiness: null, handover: null, knowledge: {}, revision: '1:1' }], units: [],
};
function database(row: unknown = claim) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const svc = { rpc: vi.fn(async (name: string, args: Record<string, unknown> = {}) => {
    calls.push([name, args]);
    return { data: name === 'app_wa_agent_try_claim' ? row : name === 'app_company_profile_public' ? { display_name_en: 'Test Developer' } : null, error: null };
  }) } as unknown as SupabaseClient;
  return { svc, calls, names: () => calls.map(([name]) => name) };
}
const finished = (calls: Array<[string, Record<string, unknown>]>) => calls.find(([name]) => name === 'app_wa_agent_try_finish')![1];

beforeEach(() => { vi.clearAllMocks(); });

describe('the Try it panel', () => {
  it('shows what the assistant would say, through the same brain, and sends nothing', async () => {
    const { svc, calls, names } = database();
    const generate = vi.fn<Generate>(async () => ({ content: [{ type: 'text', text: 'Which area do you prefer?' }] }));
    await runAssistantTry(svc, 't', generate);
    expect(finished(calls)).toMatchObject({ p_error: null, p_result: { reply: 'Which area do you prefer?', model_used: true, model_off: false, mode: 'off' } });
    expect((finished(calls).p_result as { opening: string }).opening).toContain('Test Developer');
    expect(gateway.sendOnLine).not.toHaveBeenCalled();
    expect(gateway.uploadFile).not.toHaveBeenCalled();
    expect(names().filter((n) => /commit|delivery|enqueue|outbox/.test(n))).toEqual([]);
  });
  it('shows a handover without doing it', async () => {
    const { svc, calls } = database({ ...claim, messages: [{ role: 'customer', text: 'I want to speak to a person' }] });
    const generate = vi.fn<Generate>();
    await runAssistantTry(svc, 't', generate);
    expect(generate).not.toHaveBeenCalled();
    expect(finished(calls).p_result).toMatchObject({ model_used: false, actions: [{ kind: 'handoff', reason: 'person_ask' }] });
  });
  it('says so when the model is not connected, and shows no made-up reply', async () => {
    const { svc, calls } = database();
    await runAssistantTry(svc, 't');
    expect(finished(calls).p_result).toMatchObject({ model_off: true, reply: null, actions: [], model_used: false });
  });
  it('records a failure on the row', async () => {
    const { svc, calls } = database({ ...claim, messages: null });
    await runAssistantTry(svc, 't', vi.fn<Generate>());
    expect(finished(calls)).toMatchObject({ p_result: null });
    expect(finished(calls).p_error).toBeTruthy();
  });
  it('does nothing for a try already taken', async () => {
    const { svc, names } = database(null);
    await runAssistantTry(svc, 't', vi.fn<Generate>());
    expect(names()).toEqual(['app_wa_agent_try_claim']);
  });
});

describe('capability switches stay on config', () => {
  const binding = { application: 'wassel-developers', proxyOrigin: 'https://gateway.invalid', salesSession: 'app_sales', pairingEnabled: true, aiRepliesEnabled: true };
  const off = { enabled: false, providerEnabled: false, model: 'claude-opus-5-5', providerOrigin: 'https://api.anthropic.com' };
  const on = { ...off, enabled: true, providerEnabled: true };
  it('keeps the turn route closed until the agent and AI replies are on', () => {
    expect(whatsappPathEnabled('/api/whatsapp/agent-turn', binding, off)).toBe(false);
    expect(whatsappPathEnabled('/api/whatsapp/agent-turn', { ...binding, aiRepliesEnabled: false }, on)).toBe(false);
    expect(whatsappPathEnabled('/api/whatsapp/agent-turn', binding, on)).toBe(true);
    expect(whatsappPathEnabled('/api/whatsapp/basic-reply', binding, on)).toBe(true);
  });
  it('leaves Try it open, because it cannot send', () => {
    expect(whatsappPathEnabled('/api/whatsapp/agent-try', binding, off)).toBe(true);
  });
  it('allows only the one model call, and only while the provider is on', () => {
    const url = new URL('https://api.anthropic.com/v1/messages');
    expect(permitsAssistantModel(url, 'POST', off)).toBe(false);
    expect(permitsAssistantModel(url, 'POST', on)).toBe(true);
    expect(permitsAssistantModel(url, 'GET', on)).toBe(false);
    expect(permitsAssistantModel(new URL('https://api.anthropic.com/v1/models'), 'POST', on)).toBe(false);
    expect(permitsAssistantModel(new URL('https://example.com/v1/messages'), 'POST', on)).toBe(false);
  });
});

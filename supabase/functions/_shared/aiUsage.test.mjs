import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiBudgetRefusal, trackedAnthropic } from './aiUsage.ts';

const DB = 'https://fakeproject0.supabase.co';
const HOLD_ID = '11111111-1111-4111-8111-111111111111';

function databaseStub(answer = { ok: true, hold_id: HOLD_ID, feature: 'project_details' }) {
  const calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : {};
    calls.push({ url, body });
    if (url.endsWith('/rpc/app_ai_reserve')) return Response.json(answer);
    return new Response(null, { status: 201 });
  }));
  return calls;
}

const ref = { area: 'website', callSite: 'edge/project-details-ai-v2', feature: 'project_details' };

describe('the Deno Anthropic budget client', () => {
  beforeEach(() => {
    vi.stubGlobal('Deno', {
      env: {
        get: (name) => ({
          SUPABASE_URL: DB,
          SUPABASE_SERVICE_ROLE_KEY: 'service-key-for-tests',
        })[name] ?? '',
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('holds before create and carries the hold and final usage into the ledger', async () => {
    const calls = databaseStub();
    const create = vi.fn(async () => ({ usage: { input_tokens: 10, output_tokens: 2 } }));
    const client = trackedAnthropic({ messages: { create } }, ref);
    await client.messages.create({ model: 'claude-sonnet-4-6' });
    expect(calls[0].url).toBe(`${DB}/rest/v1/rpc/app_ai_reserve`);
    expect(create).toHaveBeenCalledOnce();
    expect(calls[1].body).toMatchObject({ input_tokens: 10, output_tokens: 2, status: 'ok' });
    expect(calls[1].body.meta).toMatchObject({ ai_hold_id: HOLD_ID, feature: 'project_details' });
  });

  it('records the structured provider error with the hold and rethrows it unchanged', async () => {
    const calls = databaseStub();
    const failure = Object.assign(new Error('Overloaded'), {
      status: 529,
      error: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
    });
    const create = vi.fn(async () => { throw failure; });
    const client = trackedAnthropic({ messages: { create } }, ref);
    await expect(client.messages.create({ model: 'claude-sonnet-4-6' })).rejects.toBe(failure);
    expect(calls[1].body.status).toBe('error');
    expect(calls[1].body.error).toContain('HTTP 529');
    expect(calls[1].body.error).toContain('overloaded_error');
    expect(calls[1].body.meta).toMatchObject({ ai_hold_id: HOLD_ID, feature: 'project_details' });
  });

  it('refuses before create when the budget is closed', async () => {
    const calls = databaseStub({ ok: false, reason: 'budget_reached', feature: 'project_details' });
    const create = vi.fn();
    const client = trackedAnthropic({ messages: { create } }, ref);
    await expect(client.messages.create({ model: 'claude-sonnet-4-6' })).rejects.toBeInstanceOf(AiBudgetRefusal);
    expect(create).not.toHaveBeenCalled();
    expect(calls.map((call) => call.url)).toEqual([`${DB}/rest/v1/rpc/app_ai_reserve`]);
  });
});

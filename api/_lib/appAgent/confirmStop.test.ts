/** The assistant's own stop is confirmed to the customer: once the turn is saved, and only when the stop counted. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ confirm: vi.fn(async () => undefined), order: [] as string[], commit: {} as Record<string, unknown> }));
vi.mock('../whatsappStop.js', () => ({ confirmStop: f.confirm }));
vi.mock('../companyProfile.js', async (original) => ({ ...await original<object>(), loadCompanyProfile: async () => ({ display_name_ar: 'شركة الاختبار', display_name_en: 'Test Developer' }) }));

import { runClaimedAgent } from './runtime';

const CHAT = '12025550123@c.us';
const message = (id: string, role: 'customer' | 'agent', text: string) => ({ id, role, text, at: '2026-12-14T09:00:00Z' });
const snapshot = {
  session: 'app_sales', chat_wid: CHAT, client_id: '00000000-0000-4000-8000-000000000001', now: '2026-12-14T09:01:00Z', client: {}, calls: [], profiles: [], projects: [], tasks: [], commitments: [], asked: [], colleague_answers: [],
  main_project: null, original_attribution: {}, memory: null, messages: [message('m1', 'customer', 'Hello'), message('m2', 'agent', 'Welcome'), message('m3', 'customer', 'stop')],
};
const svc = { rpc: async (name: string) => {
  f.order.push(name);
  if (name === 'app_wa_agent_context') return { data: snapshot, error: null };
  if (name === 'app_wa_agent_turn_policy') return { data: { settings: {}, inside_team_hours: true, resumed_at: null }, error: null };
  if (name === 'app_wa_agent_commit') return { data: f.commit, error: null };
  return { data: null, error: null };
} } as never;
const turn = () => runClaimedAgent(svc, { id: 'job', token: 'token' }, async () => { throw new Error('No model is called for a stop'); });

beforeEach(() => { f.confirm.mockClear(); f.order.length = 0; });

describe('the assistant\'s own stop', () => {
  it('is confirmed on the same line and chat, for the customer\'s last message, after it is saved', async () => {
    f.commit = { committed: true, stopped: true };
    f.confirm.mockImplementationOnce(async () => { f.order.push('confirm'); return undefined; });
    expect(await turn()).toEqual({ committed: true, stopped: true });
    expect(f.confirm.mock.calls).toEqual([['app_sales', CHAT, 'm3']]);
    expect(f.order.slice(-2)).toEqual(['app_wa_agent_commit', 'confirm']);
  });
  it('is not confirmed when it did not count, or the turn was not saved', async () => {
    f.commit = { committed: true, stopped: false };
    await turn();
    f.commit = { committed: false, reason: 'changed_or_paused' };
    await turn();
    expect(f.confirm).not.toHaveBeenCalled();
  });
});

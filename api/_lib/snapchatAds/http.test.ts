import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { snapchatAdsHttp } from './http.js';

const NOW = Date.parse('2026-11-17T09:00:00Z');
const createBody = {
  action: 'create_paused', campaign_id: '00000000-0000-4000-8000-000000000001', ad_account_id: '497979f0-ea17-4971-8288-054883f1caca',
  lifetime_budget: 100, start_date_time: '2026-11-20 09:00:00', end_date_time: '2026-11-30 18:00:00', bid: 0.5,
  top_snap_media_id: 'a7bee653-1865-41cf-8cee-8ab85a205837', headline: 'Homes in Riyadh', profile_id: 'c0ea278b-0449-4369-88d6-636e5d925f70',
  call_to_action: 'BOOK_NOW', url: 'https://example.com/homes',
};

function fixture() {
  const functions = {
    lifecycle:vi.fn(async()=>({state:'confirmed'})), billing:vi.fn(async()=>({accounts:[],protection:[]})),billingAction:vi.fn(async()=>({accounts:[],protection:[]})),
    view: vi.fn(async () => ({ campaigns: [] })), creative: vi.fn(async () => ({ media: [], profiles: [], profiles_readable: true })), available: vi.fn(async () => ({ accounts: [] })),
    addAccount: vi.fn(async () => ({ id: 'a' })), create: vi.fn(async () => ({ state: 'confirmed', external_id: '1' })), sync: vi.fn(async () => ({ days: 0 })),
  };
  const authorize = vi.fn(async () => {});
  const verify = vi.fn(async () => ({ userId: 'verified-user', email: '' }));
  const database = vi.fn(() => ({}) as SupabaseClient);
  return { functions, authorize, verify, database, deps: { enabled: () => true, actions: vi.fn(() => functions), authorize, verify, module: vi.fn(async () => ({ ok: true as const })), database, caller: database, now: () => NOW } };
}
const post = (body: Record<string, unknown>) => new Request('https://app.invalid/api/snapchat-ads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

describe('Snapchat ads HTTP', () => {
  it('answers 503 before authentication while off', async () => {
    const f = fixture();
    expect((await snapchatAdsHttp(post(createBody), { ...f.deps, enabled: () => false })).status).toBe(503);
    expect(f.verify).not.toHaveBeenCalled();
  });

  it('checks each action’s permission and rejects unknown actions', async () => {
    const cases: [Request, unknown][] = [
      [post(createBody), [['marketing', 'campaigns.push']]],
      [post({ action: 'add_account', ad_account_id: 'acct_1' }), [['marketing', 'marketing.connections_manage']]],
      [post({ action: 'sync', external_id: 'camp_1' }), [['marketing', 'campaigns.view']]],
      [new Request('https://app.invalid/api/snapchat-ads?view=available'), [['marketing', 'marketing.connections_manage']]],
      [new Request('https://app.invalid/api/snapchat-ads?view=campaigns'), [['marketing', 'campaigns.view']]],
      [new Request('https://app.invalid/api/snapchat-ads?view=creative&ad_account_id=acct_1'), [['marketing', 'campaigns.push']]],
    ];
    for (const [request, needs] of cases) {
      const f = fixture();
      expect((await snapchatAdsHttp(request, f.deps)).status).toBe(200);
      expect(f.authorize).toHaveBeenCalledWith(expect.any(Request), needs);
    }
    for (const action of ['turn_on', 'set_budget']) expect((await snapchatAdsHttp(post({ action, external_id: '1' }), fixture().deps)).status).toBe(400);
  });

  it('validates the documented limits before anything runs', async () => {
    const f = fixture();
    await snapchatAdsHttp(post(createBody), f.deps);
    expect(f.functions.create).toHaveBeenCalledWith(expect.objectContaining({ bid: 0.5, start: '2026-11-20T06:00:00.000Z' }));
    for (const body of [
      { ...createBody, lifetime_budget: 19.99 }, { ...createBody, bid: 0.001 }, { ...createBody, bid: 501 }, { ...createBody, headline: 'x'.repeat(35) },
      { ...createBody, call_to_action: 'INSTALL_NOW' }, { ...createBody, url: 'http://example.com' }, { ...createBody, status: 'ACTIVE' },
    ]) {
      const g = fixture();
      expect((await snapchatAdsHttp(post(body), g.deps)).status).toBe(400);
      expect(g.functions.create).not.toHaveBeenCalled();
    }
  });
});

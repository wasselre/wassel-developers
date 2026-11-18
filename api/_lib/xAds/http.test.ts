import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { xAdsHttp } from './http';
import { AuthError } from '../auth';
const post = (body: Record<string, unknown>) => new Request('https://app.invalid/api/x-ads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
function fixture() {
  const functions = {
    view: vi.fn(async () => ({ campaigns: [] })), available: vi.fn(async () => ({ accounts: [] })), creative: vi.fn(async () => ({ funding: [], posts: [], locations: [] })),
    add: vi.fn(async () => ({})), connect: vi.fn(async () => 'https://api.x.com/oauth/authorize?oauth_token=synthetic'),
    create: vi.fn(async () => ({ state: 'confirmed' })), lifecycle: vi.fn(async () => ({ state: 'confirmed' })), sync: vi.fn(async () => ({ days: 1 })),
    billing: vi.fn(async () => ({ accounts: [], protection: [] })), billingAction: vi.fn(async () => ({ accounts: [], protection: [] })),
  };
  const authorize = vi.fn(async () => {}), verify = vi.fn(async () => ({ userId: 'actor', email: '' })), database = vi.fn(() => ({}) as SupabaseClient);
  return { functions, authorize, verify, database, deps: { enabled: () => true, verify, authorize, database, caller: database, module: async () => ({ ok: true as const }), actions: () => functions, now: () => Date.parse('2026-11-18T09:00:00Z') } };
}
const body = { action: 'create_paused', campaign_id: '00000000-0000-4000-8000-000000000001', ad_account_id: 'accepted-account', funding_instrument_id: 'funding', tweet_id: '1234567890123456789', location_id: 'sa-location', lifetime_budget: 100, daily_budget: 10, start_date_time: '2026-11-20 09:00:00', end_date_time: '2026-11-30 18:00:00' };
describe('X Ads HTTP boundaries', () => {
  it('refuses default-off before auth, database or action construction', async () => {
    const f = fixture(); expect((await xAdsHttp(post(body), { ...f.deps, enabled: () => false })).status).toBe(503);
    expect(f.verify).not.toHaveBeenCalled(); expect(f.database).not.toHaveBeenCalled();
  });
  it('enforces the action permission before database access', async () => {
    for (const [action, permission] of [['activate', 'campaigns.activate'], ['pause', 'campaigns.push'], ['end', 'campaigns.push'], ['recheck', 'campaigns.view'], ['sync', 'campaigns.view']]) {
      const f = fixture(); expect((await xAdsHttp(post({ action, external_id: 'campaign' }), f.deps)).status).toBe(200);
      expect(f.authorize).toHaveBeenCalledWith(expect.any(Request), [['marketing', permission]]);
    }
    const f = fixture(); f.authorize.mockRejectedValue(new AuthError(403, 'forbidden'));
    expect((await xAdsHttp(post({ action: 'activate', external_id: 'campaign' }), f.deps)).status).toBe(403); expect(f.database).not.toHaveBeenCalled();
  });
  it('protects connection and billing operations separately', async () => {
    const f = fixture(); await xAdsHttp(post({ action: 'connect_start' }), f.deps);
    expect(f.authorize).toHaveBeenCalledWith(expect.any(Request), [['marketing', 'marketing.connections_manage']]);
    const g = fixture(); await xAdsHttp(post({ action: 'billing_stop', account_id: 'account' }), g.deps);
    expect(g.authorize).toHaveBeenCalledWith(expect.any(Request), [['marketing', 'ads.billing_manage']]);
    expect(g.functions.billingAction).toHaveBeenCalledWith('stop', expect.objectContaining({ account_id: 'account' }));
  });
  it('preserves large post identifiers and converts Riyadh times once', async () => {
    const f = fixture(), response = await xAdsHttp(post(body), f.deps); expect(response.status).toBe(200);
    expect(f.functions.create).toHaveBeenCalledWith(expect.objectContaining({ tweet_id: body.tweet_id, start: '2026-11-20T06:00:00.000Z', end: '2026-11-30T15:00:00.000Z' }));
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
  it('rejects unsupported writes, malformed budgets/dates and extra query/body keys', async () => {
    for (const bad of [{ ...body, daily_budget: 101 }, { ...body, tweet_id: 123 }, { ...body, lifetime_budget: 100.001 }, { ...body, end_date_time: '2026-11-10 09:00:00' }, { ...body, entity_status: 'ACTIVE' }, { action: 'set_budget', external_id: 'campaign' }]) {
      const f = fixture(); expect((await xAdsHttp(post(bad), f.deps)).status).toBe(400); expect(f.functions.create).not.toHaveBeenCalled();
    }
    for (const query of ['?view=campaigns&extra=1', '?view=creative', '?view=campaigns&view=billing']) {
      const f = fixture(); expect((await xAdsHttp(new Request(`https://app.invalid/api/x-ads${query}`), f.deps)).status).toBe(400); expect(f.database).not.toHaveBeenCalled();
    }
  });
});

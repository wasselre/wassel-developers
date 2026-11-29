import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AuthError } from '../auth.js';
import { googleAdsHttp } from './http.js';
import { GoogleCampaignError } from './campaigns.js';
import { AdsProtectionError } from '../ads/protection.js';

const createBody = {
  action: 'create_paused', campaign_id: '00000000-0000-4000-8000-000000000001', lifetime_budget: 100.25,
  start_date_time: '2026-11-20 09:00:00', end_date_time: '2026-11-30 18:00:00',
  keywords: [{ text: 'synthetic homes', match_type: 'EXACT' }],
  headlines: ['First headline', 'Second headline', 'Third headline'],
  descriptions: ['First description', 'Second description'], final_url: 'https://example.com/homes',
};
const bodies: Record<string, Record<string, unknown>> = {
  create_paused: createBody,
  activate: { action: 'activate', external_id: '42' },
  pause: { action: 'pause', external_id: '42' },
  end_campaign: { action: 'end_campaign', external_id: '42' },
  recheck: { action: 'recheck', external_id: '42' },
  sync: { action: 'sync', external_id: '42' },
  billing_link: { action: 'billing_link' },
  billing_setup: { action: 'billing_setup' },
  billing_stop: { action: 'billing_stop' },
  billing_recheck: { action: 'billing_recheck' },
};
const needs: Record<string, unknown> = {
  create_paused: [['marketing', 'campaigns.push']], pause: [['marketing', 'campaigns.push']], end_campaign: [['marketing', 'campaigns.push']], recheck: [['marketing', 'campaigns.push']],
  activate: [['marketing', 'campaigns.activate']], sync: [['marketing', 'campaigns.view']],
  billing_link: [['marketing', 'ads.wassel_billing_setup']], billing_setup: [['marketing', 'ads.wassel_billing_setup']],
  billing_stop: [['marketing', 'ads.wassel_billing_setup']], billing_recheck: [['marketing', 'ads.wassel_billing_setup']],
};

function fixture() {
  const functions = {
    campaigns: vi.fn(async () => ({ campaigns: [] })), billingView: vi.fn(async () => ({ enabled: false })),
    create: vi.fn(async () => ({ state: 'confirmed' })), activate: vi.fn(async () => ({ state: 'confirmed' })),
    pause: vi.fn(async () => ({ state: 'confirmed' })), end: vi.fn(async () => ({ state: 'confirmed', status: 'ENDED' })),
    recheck: vi.fn(async () => ({ state: 'confirmed', status: 'ENABLED' })), sync: vi.fn(async () => ({ rows: [] })),
    billingLink: vi.fn(async () => ({ link_status: 'active' })), billingSetup: vi.fn(async () => ({ billing_status: 'pending' })),
    billingStop: vi.fn(async () => ({ billing_status: 'stop_requested' })), billingRecheck: vi.fn(async () => ({ link_status: 'active' })),
  };
  const actions = vi.fn(() => functions);
  const authorize = vi.fn(async () => {});
  const verify = vi.fn(async () => ({ userId: 'verified-user', email: '' }));
  const module = vi.fn(async () => ({ ok: true as const }));
  const database = vi.fn(() => ({ service: true }) as unknown as SupabaseClient);
  const caller = vi.fn(() => ({ caller: true }) as unknown as SupabaseClient);
  return { functions, actions, authorize, verify, module, database, caller, dependencies: { enabled: () => true, actions, authorize, verify, module, database, caller } };
}

const get = (view: string) => new Request(`https://app.invalid/api/google-ads?view=${view}`);
const post = (body: Record<string, unknown>) => new Request('https://app.invalid/api/google-ads', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

describe('Google Ads HTTP validation and access', () => {
  it('answers 503 before authentication, database construction, or an action while off', async () => {
    const f = fixture();
    const response = await googleAdsHttp(post(bodies.activate!), { ...f.dependencies, enabled: () => false });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'google_campaigns_disabled' });
    expect(f.verify).not.toHaveBeenCalled();
    expect(f.database).not.toHaveBeenCalled();
    expect(f.actions).not.toHaveBeenCalled();
  });

  it('uses campaigns.view for the campaign list and billing setup permission for its status', async () => {
    const f = fixture();
    expect((await googleAdsHttp(get('campaigns'), f.dependencies)).status).toBe(200);
    expect(f.authorize).toHaveBeenLastCalledWith(expect.any(Request), [['marketing', 'campaigns.view']]);
    expect((await googleAdsHttp(get('billing'), f.dependencies)).status).toBe(200);
    expect(f.authorize).toHaveBeenLastCalledWith(expect.any(Request), [['marketing', 'ads.wassel_billing_setup']]);
    expect(f.functions.campaigns).toHaveBeenCalledOnce();
    expect(f.functions.billingView).toHaveBeenCalledOnce();
  });

  it.each(Object.keys(bodies))('refuses %s without its permission before constructing an action', async action => {
    const f = fixture();
    const authorize = vi.fn(async () => { throw new AuthError(403, 'Workspace permission required.'); });
    const response = await googleAdsHttp(post(bodies[action]!), { ...f.dependencies, authorize });
    expect(response.status).toBe(403);
    expect(authorize).toHaveBeenCalledWith(expect.any(Request), needs[action]);
    expect(f.database).not.toHaveBeenCalled();
    expect(f.actions).not.toHaveBeenCalled();
  });

  it('refuses a caller without the paid_ads module before database or action work', async () => {
    const f = fixture();
    const module = vi.fn(async () => ({ ok: false as const, status: 403 as const, code: 'MODULE_NOT_IN_PLAN' as const }));
    const response = await googleAdsHttp(post(bodies.recheck!), { ...f.dependencies, module });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "This connection needs a module that is not in this company's plan.", code: 'MODULE_NOT_IN_PLAN' });
    expect(f.verify).toHaveBeenCalledOnce();
    expect(f.authorize).toHaveBeenCalledOnce();
    expect(f.database).not.toHaveBeenCalled();
    expect(f.actions).not.toHaveBeenCalled();
    for (const action of Object.values(f.functions)) expect(action).not.toHaveBeenCalled();
  });

  it.each(Object.keys(bodies))('dispatches %s with its exact permission and validated input', async action => {
    const f = fixture();
    const response = await googleAdsHttp(post(bodies[action]!), f.dependencies);
    expect(response.status).toBe(200);
    expect(f.authorize).toHaveBeenCalledWith(expect.any(Request), needs[action]);
    const called = action === 'create_paused' ? f.functions.create
      : action === 'activate' ? f.functions.activate
        : action === 'pause' ? f.functions.pause
          : action === 'end_campaign' ? f.functions.end
            : action === 'recheck' ? f.functions.recheck
              : action === 'sync' ? f.functions.sync
                : action === 'billing_link' ? f.functions.billingLink
                  : action === 'billing_setup' ? f.functions.billingSetup
                    : action === 'billing_stop' ? f.functions.billingStop : f.functions.billingRecheck;
    expect(called).toHaveBeenCalledOnce();
    if (action === 'create_paused') {
      const { action: _action, ...input } = createBody;
      expect(f.functions.create).toHaveBeenCalledWith(input);
    }
    if (['activate', 'pause', 'end_campaign', 'recheck', 'sync'].includes(action)) expect(called).toHaveBeenCalledWith('42');
  });

  it('returns campaign names, clear dates and hold outcomes in refusal payloads', async () => {
    const f = fixture();
    f.functions.activate.mockRejectedValueOnce(new GoogleCampaignError(409, 'outside_spend', {
      campaigns: [{ name: 'Direct campaign', cost_micros: '1000000', clears_on: '2026-12-16' }], hold_kept: true,
    }));
    const response = await googleAdsHttp(post(bodies.activate!), f.dependencies);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: 'outside_spend', campaigns: [{ name: 'Direct campaign', cost_micros: '1000000', clears_on: '2026-12-16' }], hold_kept: true,
    });
  });

  it('answers the spend watcher refusal as itself, not as Google being unavailable', async () => {
    const f = fixture();
    f.functions.activate.mockRejectedValueOnce(new AdsProtectionError());
    const response = await googleAdsHttp(post(bodies.activate!), f.dependencies);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'spending_protection_unavailable', code: 'spending_protection_unavailable' });
  });

  it('never accepts a customer from the request and enforces strict keys and an 8 KiB body limit', async () => {
    const f = fixture();
    const withCustomer = await googleAdsHttp(post({ ...createBody, customer_id: '9999999999' }), f.dependencies);
    expect(withCustomer.status).toBe(400);
    const wrongId = await googleAdsHttp(post({ action: 'activate', external_id: '42', customer_id: '9999999999' }), f.dependencies);
    expect(wrongId.status).toBe(400);
    const oversized = await googleAdsHttp(new Request('https://app.invalid/api/google-ads', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'billing_link', padding: 'x'.repeat(8200) }),
    }), f.dependencies);
    expect(oversized.status).toBe(413);
    expect(f.verify).toHaveBeenCalledTimes(2);
    for (const action of Object.values(f.functions)) expect(action).not.toHaveBeenCalled();
  });
});

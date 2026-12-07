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

  it('accepts any database-shaped campaign id, as the Meta routes do (a fixture id outside RFC versions 1–5)', async () => {
    const f = fixture();
    const fixtureId = '17dd3101-ec27-885a-d110-07641999f0c7';
    const response = await googleAdsHttp(post({ ...createBody, campaign_id: fixtureId }), f.dependencies);
    expect(response.status).toBe(200);
    expect(f.functions.create).toHaveBeenCalledWith(expect.objectContaining({ campaign_id: fixtureId }));
  });

  it.each([
    ['campaign_id', { campaign_id: 'not-an-id' }],
    ['lifetime_budget', { lifetime_budget: 10.555 }],
    ['start_date_time', { start_date_time: '2026-11-20T09:00' }],
    ['end_date_time', { end_date_time: '2026-11-20 08:00:00' }],
    ['keywords', { keywords: [] }],
    ['headlines', { headlines: ['Only one', 'Only two'] }],
    ['descriptions', { descriptions: ['Same', 'Same'] }],
    ['final_url', { final_url: 'http://example.com/homes' }],
  ])('names the refused create field %s, before any action', async (field, change) => {
    const f = fixture();
    const response = await googleAdsHttp(post({ ...createBody, ...change }), f.dependencies);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'invalid_request', code: 'invalid_request', field });
    expect(f.functions.create).not.toHaveBeenCalled();
  });

  it('refuses a total budget outside 4 to 90 whole days under End, before anything is read or sent (7 Dec)', async () => {
    // Google refused 3 whole days live on TEST on 7 Dec 2026; the form checks it, and a request that skips the form stops here.
    for (const [start, end, days] of [
      ['2026-12-10 00:00:00', '2026-12-13 00:00:00', 3],
      ['2026-12-10 09:00:00', '2026-12-14 18:00:00', 3],
      ['2026-12-10 10:00:00', '2026-12-11 09:00:00', 0],
      ['2026-12-10 00:00:00', '2027-03-11 00:00:00', 91],
    ] as const) {
      const f = fixture();
      const response = await googleAdsHttp(post({ ...createBody, start_date_time: start, end_date_time: end }), f.dependencies);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: 'invalid_request', code: 'invalid_request', field: 'end_date_time',
        rule: 'total_budget_days', whole_days: days, min_days: 4, max_days: 90 });
      for (const action of Object.values(f.functions)) expect(action).not.toHaveBeenCalled();
    }
    // Exactly 4 and exactly 90 whole days go through, and the route sends the chosen times as they were.
    for (const [start, end] of [['2026-12-10 00:00:00', '2026-12-14 00:00:00'], ['2026-12-10 00:00:00', '2027-03-09 23:59:59']] as const) {
      const f = fixture();
      const response = await googleAdsHttp(post({ ...createBody, start_date_time: start, end_date_time: end }), f.dependencies);
      expect(response.status).toBe(200);
      expect(f.functions.create).toHaveBeenCalledWith(expect.objectContaining({ start_date_time: start, end_date_time: end }));
    }
  });

  it('keeps a badly shaped request (an unknown key) without a field, since no form field caused it', async () => {
    const f = fixture();
    const response = await googleAdsHttp(post({ ...createBody, extra: true }), f.dependencies);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'invalid_request', code: 'invalid_request' });
  });
});

describe('Google Ads campaign edit routes', () => {
  const PUSH = [['marketing', 'campaigns.push']];
  const edits: Record<string, { body: Record<string, unknown>; need: unknown; fn: string; args: unknown[] }> = {
    edit_view: { body: { action: 'edit_view', external_id: '42' }, need: [['marketing', 'campaigns.view']], fn: 'editView', args: ['42'] },
    // Changing a budget changes what can be spent: its own permission, as on Meta.
    budget_change: { body: { action: 'budget_change', external_id: '42', lifetime_budget: 150.5 }, need: [['marketing', 'campaigns.budget']], fn: 'changeBudget', args: ['42', 150.5] },
    keywords_add: { body: { action: 'keywords_add', external_id: '42', keywords: [{ text: ' synthetic flats ', match_type: 'BROAD' }] }, need: PUSH, fn: 'addKeywords', args: ['42', [{ text: 'synthetic flats', match_type: 'BROAD' }]] },
    keyword_status: { body: { action: 'keyword_status', external_id: '42', criterion_id: '1001', status: 'PAUSED' }, need: PUSH, fn: 'keywordStatus', args: ['42', '1001', 'PAUSED'] },
    keyword_remove: { body: { action: 'keyword_remove', external_id: '42', criterion_id: '1001' }, need: PUSH, fn: 'removeKeyword', args: ['42', '1001'] },
    ad_edit: {
      body: { action: 'ad_edit', external_id: '42', ad_id: '555', headlines: [' First ', 'Second', 'Third'], descriptions: ['One description', 'Two description'] },
      need: PUSH, fn: 'editAd', args: ['42', '555', { headlines: ['First', 'Second', 'Third'], descriptions: ['One description', 'Two description'] }],
    },
  };
  function editFixture() {
    const f = fixture();
    const functions = Object.assign(f.functions, {
      editView: vi.fn(async () => ({ external_id: '42' })), changeBudget: vi.fn(async () => ({ state: 'confirmed' })),
      addKeywords: vi.fn(async () => ({ state: 'confirmed' })), keywordStatus: vi.fn(async () => ({ state: 'confirmed' })),
      removeKeyword: vi.fn(async () => ({ state: 'confirmed' })), editAd: vi.fn(async () => ({ state: 'confirmed' })),
    });
    return { ...f, functions: functions as typeof functions & Record<string, ReturnType<typeof vi.fn>> };
  }

  it.each(Object.keys(edits))('dispatches %s with its own permission and checked input', async action => {
    const f = editFixture();
    const edit = edits[action]!;
    const response = await googleAdsHttp(post(edit.body), f.dependencies);
    expect(response.status).toBe(200);
    expect(f.authorize).toHaveBeenCalledWith(expect.any(Request), edit.need);
    expect(f.functions[edit.fn]).toHaveBeenCalledWith(...edit.args);
  });

  it.each(Object.keys(edits))('refuses %s without its permission before any action', async action => {
    const f = editFixture();
    const authorize = vi.fn(async () => { throw new AuthError(403, 'Workspace permission required.'); });
    expect((await googleAdsHttp(post(edits[action]!.body), { ...f.dependencies, authorize })).status).toBe(403);
    expect(f.actions).not.toHaveBeenCalled();
  });

  it('refuses malformed edits with 400 before anything is read or sent', async () => {
    const f = editFixture();
    const bad: Record<string, unknown>[] = [
      { action: 'edit_view', external_id: '42', customer_id: '9999999999' },
      { action: 'budget_change', external_id: '42', lifetime_budget: 0 },
      { action: 'budget_change', external_id: '42', lifetime_budget: 10.005 },
      { action: 'budget_change', external_id: '42', lifetime_budget: '150' },
      { action: 'budget_change', external_id: 'abc', lifetime_budget: 150 },
      { action: 'keywords_add', external_id: '42', keywords: [] },
      { action: 'keywords_add', external_id: '42', keywords: [{ text: 'x'.repeat(81), match_type: 'EXACT' }] },
      { action: 'keywords_add', external_id: '42', keywords: [{ text: 'synthetic', match_type: 'EXPANDED' }] },
      { action: 'keywords_add', external_id: '42', keywords: [{ text: 'Synthetic', match_type: 'EXACT' }, { text: 'synthetic', match_type: 'EXACT' }] },
      { action: 'keywords_add', external_id: '42', keywords: Array.from({ length: 21 }, (_, index) => ({ text: `k${index}`, match_type: 'EXACT' })) },
      { action: 'keyword_status', external_id: '42', criterion_id: '1001', status: 'REMOVED' },
      { action: 'keyword_status', external_id: '42', criterion_id: '1001~9', status: 'PAUSED' },
      { action: 'keyword_remove', external_id: '42', criterion_id: '1001', ad_group_id: '9' },
      { action: 'ad_edit', external_id: '42', ad_id: '555', headlines: ['One', 'Two'], descriptions: ['A', 'B'] },
      { action: 'ad_edit', external_id: '42', ad_id: '555', headlines: ['x'.repeat(31), 'Two', 'Three'], descriptions: ['A', 'B'] },
      { action: 'ad_edit', external_id: '42', ad_id: '555', headlines: ['One', 'Two', 'Three'], descriptions: ['y'.repeat(91), 'B'] },
      { action: 'ad_edit', external_id: '42', ad_id: '555', headlines: ['One', 'One', 'Three'], descriptions: ['A', 'B'] },
      { action: 'ad_edit', external_id: '42', headlines: ['One', 'Two', 'Three'], descriptions: ['A', 'B'] },
    ];
    for (const body of bad) {
      const response = await googleAdsHttp(post(body), f.dependencies);
      expect(response.status, JSON.stringify(body).slice(0, 80)).toBe(400);
    }
    for (const fn of Object.values(f.functions)) expect(fn).not.toHaveBeenCalled();
  });

  it('passes Google’s reason back with a refused edit', async () => {
    const f = editFixture();
    f.functions.editAd.mockRejectedValueOnce(new GoogleCampaignError(502, 'edit_refused', { google_reason: 'POLICY_FINDING: Policy finding.' }));
    const response = await googleAdsHttp(post(edits.ad_edit!.body), f.dependencies);
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: 'edit_refused', code: 'edit_refused', google_reason: 'POLICY_FINDING: Policy finding.' });
  });
});

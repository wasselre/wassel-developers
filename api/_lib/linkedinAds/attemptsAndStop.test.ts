import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createPausedLinkedinCampaign, LinkedinCampaignError, nextLinkedinAttempt } from './campaigns.js';
import { linkedinBillingService } from './billingAdmin.js';
import { linkedinRequestKeys } from '../ads/adapters/linkedin.js';
import type { LinkedinAdsAdapter } from '../ads/adapters/linkedin.js';

const REF = '00000000-0000-4000-8000-000000000001';
const NOW = Date.parse('2026-11-17T12:00:00Z');

/** A table-keyed fake: every select resolves to that table's rows (filters are ignored except where noted). */
function fake(tables: Record<string, Record<string, unknown>[]>, rpcRow: Record<string, unknown> = {}, updateError: unknown = null) {
  const updates: { table: string; patch: Record<string, unknown>; key?: unknown }[] = [];
  const from = vi.fn((table: string) => {
    const filters: Record<string, unknown> = {};
    const rows = () => (tables[table] ?? []).filter(row => Object.entries(filters).every(([key, value]) => !(key in row) || row[key] === value));
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'not', 'is', 'order', 'limit', 'in', 'gte', 'lte']) builder[method] = vi.fn(() => builder);
    builder.eq = vi.fn((key: string, value: unknown) => { filters[key] = value; return builder; });
    builder.maybeSingle = vi.fn(async () => ({ data: rows()[0] ?? null, error: null }));
    builder.single = builder.maybeSingle;
    builder.update = vi.fn((patch: Record<string, unknown>) => {
      const entry: { table: string; patch: Record<string, unknown>; key?: unknown } = { table, patch };
      updates.push(entry);
      const chain: Record<string, unknown> = {};
      chain.eq = vi.fn((_key: string, value: unknown) => { entry.key = value; return chain; });
      chain.then = (resolve: (value: unknown) => unknown) => resolve({ error: updateError });
      return chain;
    });
    builder.then = (resolve: (value: unknown) => unknown) => resolve({ data: rows(), error: null });
    return builder;
  });
  const rpc = vi.fn(async (_name: string, args: Record<string, unknown>) => ({ data: { ...rpcRow, ad_account_id: args.p_ad_account, status: args.p_status }, error: null }));
  return { db: { from, rpc } as unknown as SupabaseClient, updates, rpc };
}

const keys = linkedinRequestKeys(REF, 0);
const row = (key: string, kind: string, status: string, extra: Record<string, unknown> = {}) => ({ request_key: key, kind, status, external_id: null, ends_at: '2099-01-01T00:00:00Z', ...extra });

describe('W-M1: one live LinkedIn campaign per Wassel campaign, retry after a refusal or an end', () => {
  it('starts at attempt 0', async () => {
    await expect(nextLinkedinAttempt(fake({ app_ad_platform_objects: [] }).db, REF, NOW)).resolves.toEqual({ attempt: 0, superseded: [] });
  });

  it('a live, complete campaign answers already_created', async () => {
    const f = fake({ app_ad_platform_objects: [
      row(keys.group, 'ad_group', 'created', { external_id: '1' }),
      row(keys.campaign, 'campaign', 'PAUSED', { external_id: '2' }),
      row(keys.creative, 'ad', 'DRAFT', { external_id: '3' }),
    ] });
    await expect(nextLinkedinAttempt(f.db, REF, NOW)).rejects.toMatchObject({ code: 'already_created' });
  });

  it('an unclear step keeps its attempt, so nothing is resent', async () => {
    const f = fake({ app_ad_platform_objects: [row(keys.group, 'ad_group', 'created', { external_id: '1' }), row(keys.campaign, 'campaign', 'uncertain')] });
    await expect(nextLinkedinAttempt(f.db, REF, NOW)).resolves.toEqual({ attempt: 0, superseded: [] });
  });

  it('a definite refusal starts a fresh attempt and retires the half-made campaign', async () => {
    const refusedGroup = fake({ app_ad_platform_objects: [row(keys.group, 'ad_group', 'refused')] });
    await expect(nextLinkedinAttempt(refusedGroup.db, REF, NOW)).resolves.toEqual({ attempt: 1, superseded: [] });
    const refusedCreative = fake({ app_ad_platform_objects: [
      row(keys.group, 'ad_group', 'created', { external_id: '1' }), row(keys.campaign, 'campaign', 'creative_pending', { external_id: '2' }),
      row(keys.creative, 'ad', 'refused'),
    ] });
    await expect(nextLinkedinAttempt(refusedCreative.db, REF, NOW)).resolves.toEqual({ attempt: 1, superseded: [keys.campaign] });
  });

  it('an ended campaign starts a fresh attempt; attempts count up', async () => {
    const second = linkedinRequestKeys(REF, 1);
    expect(second.campaign).toBe(`linkedin:${REF}:a1:campaign`);
    const f = fake({ app_ad_platform_objects: [
      row(keys.campaign, 'campaign', 'ENDED', { external_id: '2' }), row(keys.creative, 'ad', 'ACTIVE', { external_id: '3' }),
      row(second.campaign, 'campaign', 'ENDED', { external_id: '4' }), row(second.creative, 'ad', 'ACTIVE', { external_id: '5' }),
    ] });
    await expect(nextLinkedinAttempt(f.db, REF, NOW)).resolves.toEqual({ attempt: 2, superseded: [] });
    const pastEnd = fake({ app_ad_platform_objects: [row(keys.campaign, 'campaign', 'PAUSED', { external_id: '2', ends_at: '2026-11-01T00:00:00Z' }), row(keys.creative, 'ad', 'DRAFT', { external_id: '3' })] });
    await expect(nextLinkedinAttempt(pastEnd.db, REF, NOW)).resolves.toMatchObject({ attempt: 1 });
  });

  it('create answers already_created with the Wassel campaign name and never calls LinkedIn', async () => {
    const f = fake({
      app_ad_platform_objects: [row(keys.campaign, 'campaign', 'ENABLED', { external_id: '2' }), row(keys.creative, 'ad', 'ACTIVE', { external_id: '3' })],
      app_linkedin_ads_campaign_account: [{ connection_id: 'login', ad_account_id: '516986977', name: 'x', currency: 'SAR', account_status: 'ACTIVE', test: false }],
      app_social_connections: [{ id: 'login', health: 'connected', scopes: ['rw_ads', 'r_ads_reporting'], mode: 'client_owned', token_expires_at: null }],
    });
    const caller = fake({ mos_campaigns: [{ id: REF, name: 'Spring launch', archived_at: null }] }).db;
    const adapter = { createPaused: vi.fn() } as unknown as LinkedinAdsAdapter;
    const failure = await createPausedLinkedinCampaign(f.db, caller, 'u', {
      campaign_id: REF, lifetime_budget: 100, start_ms: NOW + 1, end_ms: NOW + 86_400_000, locale: 'ar', location_urns: ['urn:li:geo:1'], post_urn: 'urn:li:share:1',
    }, { enabled: () => true, adapter, now: () => NOW }).catch(error => error);
    expect(failure).toBeInstanceOf(LinkedinCampaignError);
    expect(failure).toMatchObject({ code: 'already_created', extra: { name: 'Spring launch' } });
    expect(adapter.createPaused).not.toHaveBeenCalled();
  });

  const account = {
    app_linkedin_ads_campaign_account: [{ connection_id: 'login', ad_account_id: '516986977', name: 'x', currency: 'SAR', account_status: 'ACTIVE', test: false }],
    app_social_connections: [{ id: 'login', health: 'connected', scopes: ['rw_ads', 'r_ads_reporting'], mode: 'client_owned', token_expires_at: null }],
  };
  const input = { campaign_id: REF, lifetime_budget: 100, start_ms: NOW + 1, end_ms: NOW + 86_400_000, locale: 'ar' as const, location_urns: ['urn:li:geo:1'], post_urn: 'urn:li:share:1' };

  it.each([
    ['a closed hold after the campaign ended', { status: 'closed' }, row(keys.campaign, 'campaign', 'ENDED', { external_id: '2' })],
    ['an open hold past the campaign end', { status: 'open' }, row(keys.campaign, 'campaign', 'PAUSED', { external_id: '2', ends_at: '2026-11-01T00:00:00Z' })],
  ])('refuses campaign_used with %s, sending nothing to LinkedIn', async (_label, hold, campaign) => {
    const f = fake({
      ...account,
      app_ad_holds: [{ id: 'hold-1', platform: 'linkedin', campaign_ref: REF, ...hold }],
      app_ad_platform_objects: [campaign, row(keys.creative, 'ad', 'ACTIVE', { external_id: '3' })],
    });
    const caller = fake({ mos_campaigns: [{ id: REF, name: 'Spring launch', archived_at: null }] }).db;
    const adapter = { createPaused: vi.fn() } as unknown as LinkedinAdsAdapter;
    const failure = await createPausedLinkedinCampaign(f.db, caller, 'u', input, { enabled: () => true, adapter, now: () => NOW }).catch(error => error);
    expect(failure).toMatchObject({ status: 409, code: 'campaign_used', extra: { name: 'Spring launch' } });
    expect(adapter.createPaused).not.toHaveBeenCalled();
  });

  it('a live LinkedIn campaign answers already_created even when it holds wallet money', async () => {
    const f = fake({
      ...account,
      app_ad_holds: [{ id: 'hold-1', platform: 'linkedin', campaign_ref: REF, status: 'open' }],
      app_ad_platform_objects: [row(keys.campaign, 'campaign', 'ENABLED', { external_id: '2' }), row(keys.creative, 'ad', 'ACTIVE', { external_id: '3' })],
    });
    const caller = fake({ mos_campaigns: [{ id: REF, name: 'Spring launch', archived_at: null }] }).db;
    const adapter = { createPaused: vi.fn() } as unknown as LinkedinAdsAdapter;
    await expect(createPausedLinkedinCampaign(f.db, caller, 'u', input, { enabled: () => true, adapter, now: () => NOW }))
      .rejects.toMatchObject({ code: 'already_created', extra: { name: 'Spring launch' } });
    expect(adapter.createPaused).not.toHaveBeenCalled();
  });

  it('create passes the fresh attempt to the adapter after a refusal', async () => {
    const f = fake({
      app_ad_platform_objects: [row(keys.group, 'ad_group', 'refused')],
      app_linkedin_ads_campaign_account: [{ connection_id: 'login', ad_account_id: '516986977', name: 'x', currency: 'SAR', account_status: 'ACTIVE', test: false }],
      app_social_connections: [{ id: 'login', health: 'connected', scopes: ['rw_ads', 'r_ads_reporting'], mode: 'client_owned', token_expires_at: null }],
    });
    const caller = fake({ mos_campaigns: [{ id: REF, name: 'Spring launch', archived_at: null }] }).db;
    const adapter = { createPaused: vi.fn(async () => ({ state: 'confirmed', externalCampaignId: '9' })) } as unknown as LinkedinAdsAdapter;
    await createPausedLinkedinCampaign(f.db, caller, 'u', {
      campaign_id: REF, lifetime_budget: 100, start_ms: NOW + 1, end_ms: NOW + 86_400_000, locale: 'ar', location_urns: ['urn:li:geo:1'], post_urn: 'urn:li:share:1',
    }, { enabled: () => true, adapter, now: () => NOW });
    expect(adapter.createPaused).toHaveBeenCalledWith(expect.objectContaining({ settings: expect.objectContaining({ attempt: 1 }) }), expect.anything());
  });
});

describe('W-M2/W-M3: stop Wassel paying', () => {
  const billingRow = { ad_account_id: '516986977', status: 'unreadable', serving_statuses: [], wassel_since: '2026-11-10T00:00:00Z', stop_requested_at: null };
  const options = (extra: Record<string, unknown> = {}) => ({
    guideEnabled: () => true, billingEnabled: () => false, wasselPerson: () => 'urn:li:person:x',
    pauseCampaign: vi.fn(async () => ({ state: 'confirmed' })),
    requestEarlyClose: vi.fn(async () => ({ ok: true })),
    resolveAccount: async (id: string) => ({ externalId: id, token: 't', mode: 'client_owned' as const }),
    transport: vi.fn(async () => ({ status: 200, body: { elements: [] }, restliId: null })),
    permit: async () => true,
    ...extra,
  });

  it('after the client disconnected, stops on the billing-admin row: pauses, requests early close on open holds, records the stop', async () => {
    const f = fake({
      app_linkedin_ads_campaign_account: [],
      app_linkedin_ads_billing_admin: [billingRow],
      app_ad_platform_objects: [
        { external_id: '360035215', status: 'ENABLED', campaign_ref: REF, request_key: 'k1', parent: '516986977' },
        { external_id: '360035216', status: 'ENDED', campaign_ref: REF, request_key: 'k2', parent: '516986977' },
      ],
      mos_campaigns: [{ id: REF, name: 'Spring launch' }],
      app_ad_holds: [{ id: 'hold-1', status: 'open', external_campaign_id: '360035215' }],
    });
    const o = options({ chosen: async () => null });
    await linkedinBillingService(f.db, 'u', o).stop();
    expect(o.pauseCampaign).toHaveBeenCalledTimes(1);
    expect(o.pauseCampaign).toHaveBeenCalledWith('360035215');
    expect(o.requestEarlyClose).toHaveBeenCalledWith(f.db, 'hold-1');
    expect(f.updates).toContainEqual({ table: 'app_ad_platform_objects', patch: { status: 'ending' }, key: 'k1' });
    expect(f.rpc).toHaveBeenCalledWith('app_linkedin_ads_billing_admin_record', expect.objectContaining({ p_ad_account: '516986977', p_status: 'stop_requested' }));
  });

  it('counts a campaign whose ending state could not be saved as unconfirmed, by name', async () => {
    const f = fake({
      app_linkedin_ads_billing_admin: [billingRow],
      app_ad_platform_objects: [{ external_id: '360035215', status: 'ENABLED', campaign_ref: REF, request_key: 'k1', parent: '516986977' }],
      mos_campaigns: [{ id: REF, name: 'Spring launch' }],
      app_ad_holds: [{ id: 'hold-1', status: 'open', external_campaign_id: '360035215' }],
    }, {}, { message: 'write failed' });
    await expect(linkedinBillingService(f.db, 'u', options({ chosen: async () => null })).stop()).rejects.toMatchObject({
      code: 'pause_unconfirmed', extra: { campaigns: [{ name: 'Spring launch', external_id: '360035215' }] },
    });
  });

  it('names unconfirmed campaigns by their Wassel name, not a numeric id', async () => {
    const f = fake({
      app_linkedin_ads_billing_admin: [billingRow],
      app_ad_platform_objects: [{ external_id: '360035215', status: 'ENABLED', campaign_ref: REF, request_key: 'k1', parent: '516986977' }],
      mos_campaigns: [{ id: REF, name: 'Spring launch' }],
      app_ad_holds: [],
    });
    const o = options({ chosen: async () => null, pauseCampaign: vi.fn(async () => ({ state: 'unknown' })) });
    await expect(linkedinBillingService(f.db, 'u', o).stop()).rejects.toMatchObject({
      code: 'pause_unconfirmed', extra: { campaigns: [{ name: 'Spring launch', external_id: '360035215' }] },
    });
  });

  it('offers the stop whenever Wassel was billing admin and nothing is stopped, whatever the latest read or switch', async () => {
    const f = fake({ app_linkedin_ads_billing_admin: [billingRow] });
    const view = await linkedinBillingService(f.db, 'u', options({ chosen: async () => null })).view();
    expect(view).toMatchObject({ enabled: true, billing_enabled: false, can_stop: true, billing_admin: { status: 'unreadable' } });
    const stopped = fake({ app_linkedin_ads_billing_admin: [{ ...billingRow, stop_requested_at: '2026-11-17T00:00:00Z' }] });
    const chosen = { connectionId: 'c', adAccountId: '516986977', name: 'x', currency: 'SAR', status: 'ACTIVE', type: null, test: false, role: null, connected: true, adsScopes: true };
    expect(await linkedinBillingService(stopped.db, 'u', options({ chosen: async () => chosen })).view()).toMatchObject({ can_stop: false });
  });
});

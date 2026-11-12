import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { metaAds } from '../../../../src/lib/isolation/deployment';
import { applyChange, type ChangeStore, type MetaNode } from '../../meta/management';
import { getAdsAdapter } from './registry';
import { createMetaAdsAdapter, type MetaAdsClient, type MetaAdsDependencies } from './meta';
import { AdapterNotEnabled, type AdsAdapterContext, type AdsAdapterPlatform } from './types';

const ID = '1234567';
const db = {} as SupabaseClient;
const ctx: AdsAdapterContext = { db, actorId: 'user-1' };
const node = (patch: Partial<MetaNode> = {}): MetaNode => ({
  id: ID, account_id: metaAds.adAccountId, name: 'Synthetic', status: 'PAUSED', lifetime_budget: '10000', ...patch,
});

function fixture(before = node(), after = before) {
  let reads = 0;
  const store: ChangeStore = {
    level: vi.fn(async () => 'campaign' as const),
    unresolved: vi.fn(async () => null),
    stale: vi.fn(async () => []),
    open: vi.fn(async () => 'change-1'),
    finish: vi.fn(async () => undefined),
    mirror: vi.fn(async () => undefined),
    change: vi.fn(async () => null),
  };
  const client: MetaAdsClient = {
    readNode: vi.fn(async () => (reads++ === 0 ? before : after)),
    manageNode: vi.fn(async () => ({ success: true })),
    getAdAccount: vi.fn(async () => ({ id: `act_${metaAds.adAccountId}`, name: 'Synthetic', currency: 'SAR', account_status: 1 })),
    listObjects: vi.fn(async () => [{ id: '7654321', account_id: metaAds.adAccountId, campaign_id: ID, status: 'PAUSED', end_time: '2099-01-01T00:00:00Z' }]),
    insightRows: vi.fn(async () => []),
  };
  const spendingGuard = { activate: vi.fn(async () => undefined), increase: vi.fn(async () => undefined) };
  const deps = {
    campaignRequest: vi.fn(),
    applyChange,
    changeStore: () => store,
    spendingGuard: () => spendingGuard,
    client: () => client,
    workflowService: vi.fn(),
    runWorkflowStep: vi.fn(),
  } as unknown as MetaAdsDependencies;
  return { store, client, deps, adapter: createMetaAdsAdapter(deps) };
}

beforeEach(() => {
  vi.stubEnv('APP_META_MANAGE_ENABLED', 'true');
  vi.stubEnv('APP_META_SPENDING_ENABLED', 'true');
});
afterEach(() => vi.unstubAllEnvs());

describe('Meta AdsAdapter', () => {
  it('wraps paused campaign creation and preserves its reconciliation state', async () => {
    const f = fixture();
    vi.mocked(f.deps.campaignRequest).mockResolvedValue({ campaignId: 'local-1', state: 'created', metaId: ID, advertisingEnabled: false });
    await expect(f.adapter.createPaused({ campaignRef: 'local-1' }, ctx)).resolves.toEqual({ state: 'confirmed', externalCampaignId: ID });
    expect(f.deps.campaignRequest).toHaveBeenCalledWith(db, 'local-1', 'create');
    vi.mocked(f.deps.campaignRequest).mockResolvedValue({ campaignId: 'local-1', state: 'uncertain', metaId: ID, reason: 'verification_unavailable', advertisingEnabled: false });
    await expect(f.adapter.createPaused({ campaignRef: 'local-1' }, ctx)).resolves.toEqual({ state: 'unknown', externalCampaignId: ID, detail: 'verification_unavailable' });
  });
  it('uses the existing receipt-based management flow to pause and activate', async () => {
    const paused = fixture(node({ status: 'ACTIVE' }), node({ status: 'PAUSED' }));
    await expect(paused.adapter.pause(ID, ctx)).resolves.toEqual({ state: 'confirmed', changeId: 'change-1' });
    expect(paused.client.manageNode).toHaveBeenCalledWith(ID, { status: 'PAUSED' });
    const active = fixture(node({ status: 'PAUSED' }), node({ status: 'ACTIVE' }));
    await expect(active.adapter.activate(ID, ctx)).resolves.toEqual({ state: 'confirmed', changeId: 'change-1' });
    expect(active.client.manageNode).toHaveBeenCalledWith(ID, { status: 'ACTIVE' });
  });
  it('sends a lifetime budget in Meta minor units and confirms it by reading back', async () => {
    const f = fixture(node({ lifetime_budget: '10000' }), node({ lifetime_budget: '12050' }));
    await expect(f.adapter.setLifetimeBudget(ID, 120.5, ctx)).resolves.toEqual({ state: 'confirmed', changeId: 'change-1' });
    expect(f.client.manageNode).toHaveBeenCalledOnce();
    expect(f.client.manageNode).toHaveBeenCalledWith(ID, { lifetime_budget: 12_050 });
    expect(f.store.open).toHaveBeenCalledWith(expect.objectContaining({ requested: { lifetime_budget: 12_050 } }));
    expect(f.client.manageNode).not.toHaveBeenCalledWith(ID, expect.objectContaining({ daily_budget: expect.anything() }));
  });
  it('refuses a daily-budget object before recording or sending a change', async () => {
    const f = fixture(node({ daily_budget: '10000', lifetime_budget: undefined }));
    await expect(f.adapter.setLifetimeBudget(ID, 120.5, ctx)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('Daily budgets') });
    expect(f.store.open).not.toHaveBeenCalled();
    expect(f.client.manageNode).not.toHaveBeenCalled();
  });
  it('keeps an unconfirmed lifetime-budget result unknown and never sends it twice', async () => {
    const f = fixture(node({ lifetime_budget: '10000' }), node({ lifetime_budget: '10000' }));
    await expect(f.adapter.setLifetimeBudget(ID, 120.5, ctx)).resolves.toEqual({ state: 'unknown', changeId: 'change-1', detail: 'change_not_confirmed' });
    expect(f.client.manageNode).toHaveBeenCalledOnce();
    expect(f.store.mirror).not.toHaveBeenCalled();
  });
  it('reads and normalizes daily spend for only the requested campaign', async () => {
    const f = fixture();
    vi.mocked(f.client.insightRows).mockResolvedValue([
      { campaign_id: ID, date_start: '2026-11-01', date_stop: '2026-11-01', spend: '5339.5', impressions: '361324', clicks: '42', account_currency: 'SAR' },
      { campaign_id: '7654321', date_start: '2026-11-01', date_stop: '2026-11-01', spend: '10', impressions: '5', clicks: '1', account_currency: 'SAR' },
    ]);
    await expect(f.adapter.readSpend(ID, { from: '2026-11-01', to: '2026-11-01' }, ctx)).resolves.toEqual([
      { day: '2026-11-01', spend: 5339.5, impressions: 361324, clicks: 42, currency: 'SAR' },
    ]);
    expect(f.client.insightRows).toHaveBeenCalledWith({
      level: 'campaign', fields: 'campaign_id,spend,impressions,clicks,date_start,date_stop,account_currency',
      time_range: { since: '2026-11-01', until: '2026-11-01' }, time_increment: 1,
    });
  });
  it('reads campaign insights and refuses currencies without a reviewed conversion rule', async () => {
    const f = fixture();
    const row = { campaign_id: ID, spend: '12.5', impressions: '100', clicks: '4' };
    vi.mocked(f.client.insightRows).mockResolvedValue([row, { campaign_id: '7654321', spend: '99' }]);
    await expect(f.adapter.readInsights(ID, ctx)).resolves.toEqual({ externalCampaignId: ID, currency: 'SAR', rows: [row] });
    vi.mocked(f.client.getAdAccount).mockResolvedValue({ id: `act_${metaAds.adAccountId}`, name: 'Synthetic', currency: 'USD', account_status: 1 });
    await expect(f.adapter.readSpend(ID, { from: '2026-11-01', to: '2026-11-02' }, ctx)).rejects.toMatchObject({ status: 409 });
  });
  it('keeps the full paused workflow behind the same adapter', async () => {
    const f = fixture();
    const view = { plan: null, steps: [], advertisingEnabled: false as const };
    vi.mocked(f.deps.workflowService).mockResolvedValue(view);
    await expect(f.adapter.workflow(db, 'local-1', 'status')).resolves.toBe(view);
    expect(f.deps.workflowService).toHaveBeenCalledWith(db, 'local-1', 'status', undefined);
  });
});

describe('ads adapter registry', () => {
  it('selects Meta and keeps every unimplemented platform disabled', async () => {
    expect(getAdsAdapter('meta').platform).toBe('meta');
    const platforms: AdsAdapterPlatform[] = ['tiktok', 'snapchat', 'google_ads', 'linkedin', 'x'];
    for (const platform of platforms) {
      const adapter = getAdsAdapter(platform);
      expect(adapter.platform).toBe(platform);
      await expect(adapter.createPaused({ campaignRef: 'local-1' }, ctx)).rejects.toBeInstanceOf(AdapterNotEnabled);
      await expect(adapter.readInsights(ID, ctx)).rejects.toBeInstanceOf(AdapterNotEnabled);
    }
  });
});

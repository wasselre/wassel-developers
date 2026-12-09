import { describe, expect, it, vi } from 'vitest';
import { runDirectAdsContract } from './adsContract';
import { syntheticTikTokAds, syntheticTikTokCampaign, tiktokCampaignId } from './fakes/tiktok';
import { createTikTokAdsAdapter, TIKTOK_RETIRED_OBJECTIVES, tiktokAdsAdapter } from './tiktok';
import { tiktokSchema } from '../../../../src/lib/marketingOS/adPlatforms/tiktok';
import { AdapterNotEnabled } from './types';
import { memoryAdObjectStore } from './fakes/objects';

runDirectAdsContract('tiktok', syntheticTikTokAds, 'DISABLE');

describe('TikTok ads details', () => {
  it('checks provider errors returned with HTTP 200 and does not recreate', async () => {
    const f = syntheticTikTokAds();
    f.useProviderCode(40105);
    await expect(f.adapter.createPaused(f.campaign, f.ctx)).resolves.toMatchObject({ state: 'failed' });
    await expect(f.adapter.createPaused(f.campaign, f.ctx)).resolves.toMatchObject({ state: 'failed' });
    expect(f.createCalls()).toBe(1);
  });
  it('uses decimal SAR budgets and makes paused Spark creatives ads-only', async () => {
    const f = syntheticTikTokAds();
    await f.adapter.createPaused(syntheticTikTokCampaign({ dark_post_status: 'OFF' }), f.ctx);
    const [campaign, group, ad] = f.requests;
    expect(campaign?.body).toMatchObject({ budget: 100, budget_mode: 'BUDGET_MODE_TOTAL', operation_status: 'DISABLE' });
    expect(group?.body).toMatchObject({ budget: 100, operation_status: 'DISABLE' });
    expect(ad?.body).toMatchObject({ operation_status: 'DISABLE' });
    expect((ad?.body?.creatives as Array<Record<string, unknown>>)[0]).toMatchObject({
      identity_type: 'TT_USER', identity_id: 'linked_synthetic', dark_post_status: 'ON',
    });
    await expect(createTikTokAdsAdapter({ enabled: () => true }).createPaused(syntheticTikTokCampaign({ budget: 49.999 }), f.ctx)).rejects.toThrow(/two decimal/);
    await expect(createTikTokAdsAdapter({ enabled: () => true }).createPaused(syntheticTikTokCampaign({ identity_type: 'AUTH_CODE' }), f.ctx)).rejects.toThrow(/Spark/);
  });
  it.each(['LEAD_GENERATION', 'APP_PROMOTION', 'WEB_CONVERSIONS', 'PRODUCT_SALES'])('refuses the %s objective TikTok retires on 1 Jan 2027 before any call', async objective => {
    const f = syntheticTikTokAds();
    await expect(f.adapter.createPaused(syntheticTikTokCampaign({ objective_type: objective }), f.ctx)).rejects.toThrow(/retired 1 Jan 2027/);
    expect(f.requests).toHaveLength(0);
  });
  it('offers only objectives TikTok still creates in the campaign form', () => {
    const objective = tiktokSchema.sections.flatMap(section => section.fields).find(field => field.key === 'objective_type');
    const offered = (objective?.options ?? []).map(option => option.value);
    expect(offered).toEqual(['REACH', 'TRAFFIC', 'VIDEO_VIEWS', 'ENGAGEMENT']);
    for (const retired of TIKTOK_RETIRED_OBJECTIVES) expect(Object.keys(tiktokSchema.goalsByObjective ?? {})).not.toContain(retired);
  });
  it('bills before activation, pauses with operation_status, and reads string metrics', async () => {
    const f = syntheticTikTokAds();
    await f.adapter.createPaused(f.campaign, f.ctx);
    await expect(f.adapter.activate(tiktokCampaignId, f.ctx)).resolves.toMatchObject({ state: 'confirmed', changeId: 'status_request_synthetic' });
    expect(f.beforeActivate).toHaveBeenCalledWith(expect.objectContaining({ platform: 'tiktok', lifetimeBudgetSar: 100, externalCampaignId: tiktokCampaignId }));
    await expect(f.adapter.pause(tiktokCampaignId, f.ctx)).resolves.toMatchObject({ state: 'confirmed' });
    const status = f.requests.find(request => request.url.endsWith('/campaign/status/update/'));
    expect(status?.body).toMatchObject({ operation_status: 'ENABLE' });
    expect(status?.body).not.toHaveProperty('opt_status');
    await expect(f.adapter.readSpend(tiktokCampaignId, { from: '2026-11-10', to: '2026-11-10' }, f.ctx)).resolves.toEqual([{ day: '2026-11-10', spend: 14.68, impressions: 1079, clicks: 42, currency: 'SAR' }]);
    await expect(f.adapter.readSpend(tiktokCampaignId, { from: '2026-10-01', to: '2026-11-10' }, f.ctx)).rejects.toThrow(/30/);
  });
  it('selects the reviewed sandbox host only when configured', async () => {
    const f = syntheticTikTokAds();
    const permit = vi.fn(async () => true);
    const adapter = createTikTokAdsAdapter({ enabled: () => true, sandbox: () => true, transport: f.transport, store: memoryAdObjectStore(), permit, resolveAccount: async id => ({ externalId: id, token: 'synthetic', mode: 'wassel_managed' }) });
    await adapter.createPaused(f.campaign, f.ctx);
    expect(permit.mock.calls[0]?.[0].origin).toBe('https://sandbox-ads.tiktok.com');
  });
  it('keeps all operations off by default and leaves unverified budget updates refused', async () => {
    await expect(tiktokAdsAdapter.createPaused(syntheticTikTokCampaign(), syntheticTikTokAds().ctx)).rejects.toBeInstanceOf(AdapterNotEnabled);
    const f = syntheticTikTokAds();
    await f.adapter.createPaused(f.campaign, f.ctx);
    await expect(f.adapter.setLifetimeBudget(tiktokCampaignId, 120, f.ctx)).rejects.toBeInstanceOf(AdapterNotEnabled);
  });
  it('refuses activation when the provider budget changed after the paused draft', async () => {
    const f = syntheticTikTokAds(); await f.adapter.createPaused(f.campaign, f.ctx);
    const original = f.transport.getMockImplementation()!;
    f.transport.mockImplementation(async request => {
      const result = await original(request);
      if(request.method === 'GET' && request.url.endsWith('/campaign/get/')) {
        const body = result.body as { data: { list: Record<string, unknown>[] } }; body.data.list[0]!.budget = 500;
      }
      return result;
    });
    await expect(f.adapter.activate(tiktokCampaignId, f.ctx)).rejects.toThrow('campaign_budget_changed');
    expect(f.beforeActivate).not.toHaveBeenCalled();
    expect(f.requests.some(row => row.url.endsWith('/status/update/'))).toBe(false);
  });

});

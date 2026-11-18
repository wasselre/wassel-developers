import { describe, expect, it } from 'vitest';
import { runDirectAdsContract } from './adsContract';
import { syntheticSnapchatAds, syntheticSnapchatCampaign, snapchatCampaignId } from './fakes/snapchat';
import { createSnapchatThrottle, snapchatAdsAdapter } from './snapchat';
import { AdapterNotEnabled } from './types';

runDirectAdsContract('snapchat', syntheticSnapchatAds, 'PAUSED');

describe('Snapchat ads details', () => {
  it('converts the form’s SAR values to micro-currency and requires housing signals', async () => {
    const f = syntheticSnapchatAds();
    await f.adapter.createPaused(f.campaign, f.ctx);
    const campaign = f.requests[0]?.body?.campaigns as Array<Record<string, unknown>>;
    const squad = f.requests[1]?.body?.adsquads as Array<Record<string, unknown>>;
    const creative = f.requests[2]?.body?.creatives as Array<Record<string, unknown>>;
    expect(campaign[0]).toMatchObject({ lifetime_spend_cap_micro: 100250000, status: 'PAUSED', regulations: { restricted_delivery_signals: true } });
    expect(squad[0]).toMatchObject({ lifetime_budget_micro: 100250000, bid_micro: 20000, delivery_constraint: 'LIFETIME_BUDGET', status: 'PAUSED' });
    expect(creative[0]).toMatchObject({ headline: 'Synthetic headline', profile_properties: { profile_id: 'profile_synthetic' } });
  });
  it('bills activation and a lifetime increase, and maps swipes with a three-day reread', async () => {
    const f = syntheticSnapchatAds();
    await f.adapter.createPaused(f.campaign, f.ctx);
    await expect(f.adapter.activate(snapchatCampaignId, f.ctx)).resolves.toMatchObject({ state: 'confirmed' });
    expect(f.beforeActivate).toHaveBeenCalledWith(expect.objectContaining({ lifetimeBudgetSar: 100.25 }));
    await expect(f.adapter.setLifetimeBudget(snapchatCampaignId, 120.5, f.ctx)).resolves.toMatchObject({ state: 'confirmed' });
    expect(f.beforeBudgetIncrease).toHaveBeenCalledWith(expect.objectContaining({ lifetimeBudgetSar: 120.5, previousLifetimeBudgetSar: 100.25 }));
    await expect(f.adapter.setLifetimeBudget(snapchatCampaignId, 100, f.ctx)).rejects.toThrow(/decreases/);
    await expect(f.adapter.pause(snapchatCampaignId, f.ctx)).resolves.toMatchObject({ state: 'confirmed' });
    await expect(f.adapter.readSpend(snapchatCampaignId, { from: '2026-11-10', to: '2026-11-10' }, f.ctx)).resolves.toEqual([{ day: '2026-11-10', spend: 14.68, impressions: 1079, clicks: 42, currency: 'SAR' }]);
    await f.adapter.readInsights(snapchatCampaignId, f.ctx);
    const stats = f.requests.filter(request => request.url.endsWith('/stats')).at(-1);
    expect(stats?.query).toMatchObject({ start_time: '2026-11-10T00:00:00.000Z', end_time: '2026-11-13T00:00:00.000Z', fields: 'impressions,swipes,spend' });
    expect(f.throttle).toHaveBeenCalled();
  });
  it('lets a test: true account draft in its documented currency, but keeps every money path on SAR (B14, S-R4)', async () => {
    const f = syntheticSnapchatAds();
    await expect(f.adapter.createPaused({ ...f.campaign, settings: { ...f.campaign.settings, currency: 'USD' } }, f.ctx)).rejects.toThrow(/SAR ad account, or a test ad account/);
    await expect(f.adapter.createPaused({ ...f.campaign, settings: { ...f.campaign.settings, currency: 'AED', test_account: true } }, f.ctx)).rejects.toThrow(/test ad account/);
    expect(f.requests).toHaveLength(0);
    await f.adapter.createPaused({ ...f.campaign, settings: { ...f.campaign.settings, currency: 'USD', test_account: true } }, f.ctx);
    expect([...f.store.rows.values()].every(row => row.currency === 'USD')).toBe(true);
    await expect(f.adapter.readSpend(snapchatCampaignId, { from: '2026-11-10', to: '2026-11-10' }, f.ctx)).resolves.toEqual([expect.objectContaining({ currency: 'USD' })]);
    await expect(f.adapter.activate(snapchatCampaignId, f.ctx)).rejects.toThrow(/SAR currency/);
    await expect(f.adapter.setLifetimeBudget(snapchatCampaignId, 200, f.ctx)).rejects.toThrow(/SAR currency/);
    expect(f.beforeActivate).not.toHaveBeenCalled();
  });
  it('checkpoints the creative and never sends a second creative or ad after an unclear ad answer', async () => {
    const f = syntheticSnapchatAds();
    f.useUnclearAdResponse();
    await expect(f.adapter.createPaused(f.campaign, f.ctx)).resolves.toMatchObject({ state: 'unknown' });
    expect([...f.store.rows.values()].find(row => row.kind === 'ad')).toMatchObject({ creative_external_id: 'creative-synthetic', status: 'ad_attempted' });
    const calls = f.requests.length;
    await expect(f.adapter.createPaused(f.campaign, f.ctx)).resolves.toMatchObject({ state: 'unknown' });
    expect(f.requests).toHaveLength(calls);
    expect(f.requests.filter(request => request.url.endsWith('/creatives'))).toHaveLength(1);
    expect(f.requests.filter(request => request.url.endsWith('/ads'))).toHaveLength(1);
  });
  it('spaces calls at 50 ms per app and 100 ms per token', async () => {
    let time = 0;
    const waits: number[] = [];
    const throttle = createSnapchatThrottle(() => time, async ms => { waits.push(ms); time += ms; });
    await throttle('token-a');
    await throttle('token-a');
    await throttle('token-b');
    expect(waits).toEqual([100, 50]);
  });
  it('stays off by default', async () => {
    await expect(snapchatAdsAdapter.createPaused(syntheticSnapchatCampaign(), syntheticSnapchatAds().ctx)).rejects.toBeInstanceOf(AdapterNotEnabled);
  });
  it('refuses activation when the provider end date changed after the paused draft', async () => {
    const f = syntheticSnapchatAds(); await f.adapter.createPaused(f.campaign, f.ctx);
    const original = f.transport.getMockImplementation()!;
    f.transport.mockImplementation(async request => {
      const result = await original(request);
      if(request.method === 'GET' && request.url.endsWith(`/campaigns/${snapchatCampaignId}`)) {
        const body = result.body as { campaigns: { campaign: Record<string, unknown> }[] }; body.campaigns[0]!.campaign.end_time = '2027-01-01T00:00:00Z';
      }
      return result;
    });
    await expect(f.adapter.activate(snapchatCampaignId, f.ctx)).rejects.toThrow('campaign_schedule_changed');
    expect(f.beforeActivate).not.toHaveBeenCalled();
    expect(f.requests.some(row => row.method === 'PUT')).toBe(false);
  });

});

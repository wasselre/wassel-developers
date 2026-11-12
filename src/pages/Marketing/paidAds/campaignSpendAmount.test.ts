import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/paidAds/client', async (importOriginal) => ({ ...(await importOriginal<object>()) }));
import { campaignSpendAmount } from './PaidAdsPage';
import type { PaidAds, PaidObject } from '@/lib/paidAds/client';

const obj = (patch: Partial<PaidObject>): PaidObject => ({
  meta_id: 'x', level: 'campaign', name: null, status: 'PAUSED', effective_status: null, objective: null, optimization_goal: null,
  daily_budget: null, lifetime_budget: null, budget_remaining: null, campaign_meta_id: null, adset_meta_id: null, issues: [],
  app_campaign_id: 'local-1', open_change: null, ...patch,
} as PaidObject);
const campaign = obj({ meta_id: 'c1', level: 'campaign' });
const a1 = obj({ meta_id: 'a1', level: 'adset', campaign_meta_id: 'c1', lifetime_budget: 3000 });
const a2 = obj({ meta_id: 'a2', level: 'adset', campaign_meta_id: 'c1', lifetime_budget: 3000 });
const ad = obj({ meta_id: 'ad1', level: 'ad', campaign_meta_id: 'c1', adset_meta_id: 'a1' });
const ads = { campaigns: [campaign], adsets: [a1, a2], ads: [ad] } as unknown as PaidAds;

describe('campaignSpendAmount', () => {
  it('judges the whole campaign when its budget sits on the ad sets, from any level', () => {
    expect(campaignSpendAmount(ads, campaign, null)).toBe(6000);
    expect(campaignSpendAmount(ads, a1, null)).toBe(6000);
    expect(campaignSpendAmount(ads, ad, null)).toBe(6000);
  });
  it('swaps the raised ad set into the total, as the server does', () => {
    expect(campaignSpendAmount(ads, a1, 4000)).toBe(7000);
  });
  it('uses the campaign budget when it has one', () => {
    const own = { campaigns: [obj({ meta_id: 'c1', lifetime_budget: 9000 })], adsets: [], ads: [] } as unknown as PaidAds;
    expect(campaignSpendAmount(own, own.campaigns[0]!, null)).toBe(9000);
    expect(campaignSpendAmount(own, own.campaigns[0]!, 12000)).toBe(12000);
  });
});

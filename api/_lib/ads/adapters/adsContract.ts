import { describe, expect, it } from 'vitest';
import type { AdsAdapter, AdsAdapterContext, AdsCampaign } from './types';
import type { DirectTransportRequest } from './direct';

export interface AdsAdapterContractFixture {
  adapter: AdsAdapter;
  campaign: AdsCampaign;
  ctx: AdsAdapterContext;
  requests: DirectTransportRequest[];
  useConfirmedResponse(): void;
  useUnclearResponse(): void;
  createCalls(): number;
  pausedStates(): unknown[];
}

export function runDirectAdsContract(name: string, fixture: () => AdsAdapterContractFixture, paused: string): void {
  describe(`direct AdsAdapter contract: ${name}`, () => {
    it('creates the campaign, ad group and ad paused', async () => {
      const f = fixture();
      f.useConfirmedResponse();
      await expect(f.adapter.createPaused(f.campaign, f.ctx)).resolves.toMatchObject({ state: 'confirmed', externalCampaignId: expect.any(String) });
      expect(f.createCalls()).toBe(1);
      expect(f.pausedStates().length).toBeGreaterThanOrEqual(3);
      expect(f.pausedStates().every(status => status === paused)).toBe(true);
    });
    it('never creates twice after an unclear answer with the same durable store', async () => {
      const f = fixture();
      f.useUnclearResponse();
      await expect(f.adapter.createPaused(f.campaign, f.ctx)).resolves.toMatchObject({ state: 'unknown' });
      await expect(f.adapter.createPaused(f.campaign, f.ctx)).resolves.toMatchObject({ state: 'unknown' });
      expect(f.createCalls()).toBe(1);
    });
    it('refuses daily budgets before any provider create', async () => {
      const f = fixture();
      f.campaign.settings!.budget_mode = name === 'tiktok' ? 'BUDGET_MODE_DAY' : 'DAILY';
      await expect(f.adapter.createPaused(f.campaign, f.ctx)).rejects.toThrow(/lifetime/i);
      expect(f.requests).toHaveLength(0);
    });
    it('refuses non-SAR account currencies before any provider create', async () => {
      const f = fixture();
      f.campaign.settings!.currency = 'USD';
      await expect(f.adapter.createPaused(f.campaign, f.ctx)).rejects.toThrow(/SAR/);
      expect(f.requests).toHaveLength(0);
    });
  });
}

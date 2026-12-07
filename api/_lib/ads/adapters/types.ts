import type { SupabaseClient } from '@supabase/supabase-js';
import { AdapterNotEnabled } from '../../social/adapters/types.js';

export { AdapterNotEnabled } from '../../social/adapters/types.js';

export const ADS_ADAPTER_PLATFORMS = ['meta', 'tiktok', 'snapchat', 'google_ads', 'linkedin', 'x'] as const;
export type AdsAdapterPlatform = (typeof ADS_ADAPTER_PLATFORMS)[number];
export type AdsResultState = 'confirmed' | 'pending' | 'unknown' | 'failed';

export interface AdsCampaign {
  campaignRef: string;
  name?: string;
  objective?: string;
  settings?: Record<string, unknown>;
}

export interface AdsAdapterContext {
  db: SupabaseClient;
  actorId?: string | null;
  level?: 'campaign' | 'adset' | 'ad';
}

export interface AdsCreateResult {
  state: AdsResultState;
  externalCampaignId?: string;
  detail?: string;
  /** The platform's own words when it refused the create (Google today), for the person to act on. */
  reason?: string;
}

export interface AdsMutationResult {
  state: AdsResultState;
  changeId?: string;
  detail?: string;
}

export interface AdsSpendRow {
  day: string;
  spend: number;
  impressions: number;
  clicks: number;
  currency: string;
}

export interface AdsInsights {
  externalCampaignId: string;
  currency: string;
  rows: Record<string, unknown>[];
}

export interface AdsDeliveryState {
  complete: boolean;
  status: 'active' | 'paused' | 'mixed';
  components: { kind: string; externalId: string; status: string }[];
}
export interface AdsAdapter {
  readDelivery?(id: string, ctx: AdsAdapterContext): Promise<AdsDeliveryState>;
  protectAccount?(accountId: string, ctx: AdsAdapterContext, stopAll?: boolean): Promise<void>;
  platform: AdsAdapterPlatform;
  createPaused(campaign: AdsCampaign, ctx: AdsAdapterContext): Promise<AdsCreateResult>;
  activate(id: string, ctx: AdsAdapterContext): Promise<AdsMutationResult>;
  pause(id: string, ctx: AdsAdapterContext): Promise<AdsMutationResult>;
  setLifetimeBudget(id: string, amountSar: number, ctx: AdsAdapterContext): Promise<AdsMutationResult>;
  readSpend(id: string, range: { from: string; to: string }, ctx: AdsAdapterContext): Promise<AdsSpendRow[]>;
  readInsights(id: string, ctx: AdsAdapterContext): Promise<AdsInsights>;
}

export function disabledAdsAdapter(platform: AdsAdapterPlatform): AdsAdapter {
  const fail = (operation: string): never => { throw new AdapterNotEnabled(platform, operation); };
  return {
    platform,
    createPaused: async () => fail('createPaused'),
    activate: async () => fail('activate'),
    pause: async () => fail('pause'),
    setLifetimeBudget: async () => fail('setLifetimeBudget'),
    readSpend: async () => fail('readSpend'),
    readInsights: async () => fail('readInsights'),
  };
}

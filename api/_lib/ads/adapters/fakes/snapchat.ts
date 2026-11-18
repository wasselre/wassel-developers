import { vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createSnapchatAdsAdapter } from '../snapchat';
import type { AdsAdapterContext, AdsCampaign } from '../types';
import type { DirectTransport, DirectTransportRequest } from '../direct';
import { memoryAdObjectStore } from './objects';

export const snapchatAdAccountId = 'ad-account-synthetic';
export const snapchatCampaignId = 'campaign-synthetic';

export function syntheticSnapchatCampaign(patch: Record<string, unknown> = {}): AdsCampaign {
  return {
    campaignRef: 'synthetic-campaign-1', name: 'Synthetic Snapchat campaign',
    settings: {
      ad_account_id: snapchatAdAccountId, profile_id: 'profile_synthetic', currency: 'SAR', budget_mode: 'LIFETIME', lifetime_budget_micro: '100.25',
      objective_v2_type: 'TRAFFIC', start_time: '2026-11-13T00:00:00Z', end_time: '2026-11-20T00:00:00Z',
      ad_squad_type: 'SNAP_ADS', country_code: ['sa'], min_age: '18', placement_config: 'AUTOMATIC', brand_safety_inventory: 'LIMITED_INVENTORY',
      bid_micro: '0.02', bid_strategy: 'LOWEST_COST_WITH_MAX_BID', optimization_goal: 'IMPRESSIONS', pacing_type: 'STANDARD',
      creative_type: 'WEB_VIEW', top_snap_media_id: 'media_synthetic', headline: 'Synthetic headline', call_to_action: 'VIEW', url: 'https://example.com/property',
      ...patch,
    },
  };
}

function envelope(key: string, singular: string, value: Record<string, unknown>) {
  return { request_status: 'success', request_id: 'request-synthetic', [key]: [{ sub_request_status: 'success', [singular]: value }] };
}

export function syntheticSnapchatAds() {
  const requests: DirectTransportRequest[] = [];
  const store = memoryAdObjectStore();
  const throttle = vi.fn(async () => undefined);
  const beforeActivate = vi.fn(async () => null);
  const beforeBudgetIncrease = vi.fn(async () => null);
  let unclear = false;
  let adUnclear = false;
  let campaign: Record<string, unknown> = {};
  let squad:Record<string,unknown>={};
  let ad:Record<string,unknown>={};
  const transport: DirectTransport = vi.fn(async request => {
    requests.push(request);
    if (unclear && request.url.endsWith('/campaigns') && request.method === 'POST') return { status: 500, body: null };
    if (request.method === 'POST' && request.url.endsWith(`/adaccounts/${snapchatAdAccountId}/campaigns`)) {
      campaign = { ...(request.body?.campaigns as Array<Record<string, unknown>>)[0], id: snapchatCampaignId };
      return { status: 200, body: envelope('campaigns', 'campaign', campaign) };
    }
    if (request.method === 'POST' && request.url.endsWith(`/campaigns/${snapchatCampaignId}/adsquads`)) {
      squad = { ...(request.body?.adsquads as Array<Record<string, unknown>>)[0], id: 'ad-squad-synthetic' };
      return { status: 200, body: envelope('adsquads', 'adsquad', squad) };
    }
    if (request.method === 'POST' && request.url.endsWith(`/adaccounts/${snapchatAdAccountId}/creatives`)) return { status: 200, body: envelope('creatives', 'creative', { id: 'creative-synthetic', type: 'WEB_VIEW' }) };
    if (request.method === 'POST' && request.url.endsWith('/adsquads/ad-squad-synthetic/ads')) {
      if (adUnclear) return { status: 500, body: null };
      ad={...(request.body?.ads as Record<string,unknown>[])[0],id:'ad-synthetic'};
      return { status: 200, body: envelope('ads', 'ad', ad) };
    }
    if(request.method==='GET'&&request.url.endsWith('/adsquads/ad-squad-synthetic'))return {status:200,body:envelope('adsquads','adsquad',squad)};
    if(request.method==='GET'&&request.url.endsWith('/ads/ad-synthetic'))return {status:200,body:envelope('ads','ad',ad)};
    if(request.method==='PUT'&&request.url.endsWith(`/campaigns/${snapchatCampaignId}/adsquads`)){squad={...(request.body?.adsquads as Record<string,unknown>[])[0]};return {status:200,body:envelope('adsquads','adsquad',squad)};}
    if(request.method==='PUT'&&request.url.endsWith('/adsquads/ad-squad-synthetic/ads')){ad={...(request.body?.ads as Record<string,unknown>[])[0]};return {status:200,body:envelope('ads','ad',ad)};}
    if (request.method === 'GET' && request.url.endsWith(`/campaigns/${snapchatCampaignId}`)) return { status: 200, body: envelope('campaigns', 'campaign', campaign) };
    if (request.method === 'PUT' && request.url.endsWith(`/adaccounts/${snapchatAdAccountId}/campaigns`)) {
      campaign = { ...(request.body?.campaigns as Array<Record<string, unknown>>)[0] };
      return { status: 200, body: envelope('campaigns', 'campaign', campaign) };
    }
    if (request.method === 'GET' && request.url.endsWith(`/campaigns/${snapchatCampaignId}/stats`)) return { status: 200, body: { request_status: 'success', request_id: 'request-synthetic', timeseries_stats: [{ sub_request_status: 'success', timeseries_stat: { id: snapchatCampaignId, type: 'CAMPAIGN', granularity: 'DAY', timeseries: [{ start_time: '2026-11-10T00:00:00.000Z', end_time: '2026-11-11T00:00:00.000Z', stats: { impressions: 1079, swipes: 42, spend: 14680000 } }] } }] } };
    throw new Error(`Unexpected synthetic Snapchat request: ${request.method} ${request.url}`);
  });
  const adapter = createSnapchatAdsAdapter({
    enabled: () => true, activationEnabled:()=>true, transport, store, throttle, beforeActivate, beforeBudgetIncrease,
    permit: async () => true, permitProfile: async () => true,
    resolveAccount: async id => ({ externalId: id, token: 'synthetic-registry-token', mode: 'wassel_managed', timezone: 'UTC' }),
    now: () => Date.parse('2026-11-12T12:00:00Z'),
  });
  const ctx: AdsAdapterContext = { db: {} as SupabaseClient, actorId: 'synthetic-user' };
  return {
    adapter, ctx, requests, store, throttle, beforeActivate, beforeBudgetIncrease, transport,
    campaign: syntheticSnapchatCampaign(),
    useConfirmedResponse: () => { unclear = false; },
    useUnclearResponse: () => { unclear = true; },
    useUnclearAdResponse: () => { adUnclear = true; },
    createCalls: () => requests.filter(request => request.method === 'POST' && request.url.endsWith(`/adaccounts/${snapchatAdAccountId}/campaigns`)).length,
    pausedStates: () => requests.flatMap(request => {
      for (const key of ['campaigns', 'adsquads', 'ads']) {
        const values = request.body?.[key];
        if (Array.isArray(values)) return values.map(value => (value as Record<string, unknown>).status);
      }
      return [];
    }).filter(Boolean),
  };
}

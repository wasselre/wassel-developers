import { vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createTikTokAdsAdapter } from '../tiktok';
import type { AdsAdapterContext, AdsCampaign } from '../types';
import type { DirectTransport, DirectTransportRequest } from '../direct';
import { memoryAdObjectStore } from './objects';

export const tiktokAdvertiserId = 'advertiser_synthetic';
export const tiktokCampaignId = 'campaign_synthetic';

export function syntheticTikTokCampaign(patch: Record<string, unknown> = {}): AdsCampaign {
  return {
    campaignRef: 'synthetic-campaign-1', name: 'Synthetic TikTok campaign', objective: 'TRAFFIC',
    settings: {
      ad_account_id: tiktokAdvertiserId, currency: 'SAR', budget_mode: 'BUDGET_MODE_TOTAL', budget: 100,
      objective_type: 'TRAFFIC', promotion_type: 'WEBSITE', placement_type: 'PLACEMENT_TYPE_NORMAL', placements: ['PLACEMENT_TIKTOK'],
      video_download_disabled: false, location_ids: ['location_synthetic'], gender: 'GENDER_UNLIMITED', operating_systems: ['ANDROID'],
      schedule_start_time: '2026-11-13T00:00:00Z', schedule_end_time: '2026-11-20T00:00:00Z',
      optimization_goal: 'CLICK', billing_event: 'CPC', bid_type: 'BID_TYPE_NO_BID', pacing: 'PACING_MODE_SMOOTH',
      identity_type: 'TT_USER', identity_id: 'linked_synthetic', ad_format: 'SINGLE_VIDEO', video_id: 'video_synthetic',
      ad_text: 'Synthetic property video', call_to_action: 'LEARN_MORE', landing_page_url: 'https://example.com/property',
      ...patch,
    },
  };
}

export function syntheticTikTokAds() {
  const requests: DirectTransportRequest[] = [];
  const store = memoryAdObjectStore();
  let unclear = false;
  let providerCode = 0;
  const statuses:Record<string,string>={campaign:'DISABLE',adgroup:'DISABLE',ad:'DISABLE'};
  const transport: DirectTransport = vi.fn(async request => {
    requests.push(request);
    if (unclear && request.url.endsWith('/campaign/create/')) return { status: 500, body: null };
    if (providerCode && request.url.endsWith('/campaign/create/')) return { status: 200, body: { code: providerCode, message: 'Synthetic refusal', request_id: 'request_synthetic', data: {} } };
    if (request.url.endsWith('/campaign/create/')) return { status: 200, body: { code: 0, message: 'OK', request_id: 'request_synthetic', data: { campaign_id: tiktokCampaignId, operation_status: 'DISABLE' } } };
    if (request.url.endsWith('/adgroup/create/')) return { status: 200, body: { code: 0, message: 'OK', request_id: 'request_synthetic', data: { adgroup_id: 'adgroup_synthetic', operation_status: 'DISABLE' } } };
    if (request.url.endsWith('/ad/create/')) return { status: 200, body: { code: 0, message: 'OK', request_id: 'request_synthetic', data: { ad_ids: ['ad_synthetic'], creatives: [{ operation_status: 'DISABLE' }] } } };
    const kind=request.url.match(/\/(campaign|adgroup|ad)\/(?:get|status\/update)\/$/)?.[1];
    if(kind&&request.method==='POST'){
      statuses[kind]=String(request.body?.operation_status);
      return {status:200,body:{code:0,request_id:'status_request_synthetic',data:{status:statuses[kind]}}};
    }
    if(kind&&request.method==='GET')return {status:200,body:{code:0,data:{list:[{[`${kind}_id`]:kind==='campaign'?tiktokCampaignId:`${kind}_synthetic`,operation_status:statuses[kind],budget_mode:'BUDGET_MODE_TOTAL',budget:100,schedule_end_time:'2026-11-20 00:00:00',campaign_id:tiktokCampaignId,adgroup_id:'adgroup_synthetic'}]}}};
    if (request.url.endsWith('/report/integrated/get/')) return { status: 200, body: { code: 0, message: 'OK', request_id: 'request_synthetic', data: { page_info: { page: 1, page_size: 1000, total_page: 1, total_number: 1 }, list: [{ dimensions: { campaign_id: tiktokCampaignId, stat_time_day: '2026-11-10 00:00:00' }, metrics: { spend: '14.68', impressions: '1079', clicks: '42' } }] } } };
    throw new Error(`Unexpected synthetic TikTok request: ${request.method} ${request.url}`);
  });
  const beforeActivate = vi.fn(async () => null);
  const adapter = createTikTokAdsAdapter({
    enabled: () => true, activationEnabled:()=>true, transport, store, permit: async () => true, beforeActivate,
    resolveAccount: async id => ({ externalId: id, token: 'synthetic-registry-token', mode: 'wassel_managed' }),
    now: () => Date.parse('2026-11-12T12:00:00Z'),
  });
  const ctx: AdsAdapterContext = { db: {} as SupabaseClient, actorId: 'synthetic-user' };
  return {
    adapter, ctx, requests, store, beforeActivate, transport,
    campaign: syntheticTikTokCampaign(),
    useConfirmedResponse: () => { unclear = false; providerCode = 0; },
    useUnclearResponse: () => { unclear = true; },
    useProviderCode: (code: number) => { providerCode = code; },
    createCalls: () => requests.filter(request => request.url.endsWith('/campaign/create/')).length,
    pausedStates: () => requests.flatMap(request => request.url.endsWith('/ad/create/')
      ? [(request.body?.creatives as Array<Record<string, unknown>>)[0]?.operation_status, request.body?.operation_status]
      : request.body ? [request.body.operation_status] : []).filter(Boolean),
  };
}

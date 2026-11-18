import { supabase } from '@/lib/supabase';

/** B14: the client's own TikTok and Snapchat ad accounts and the paused campaigns created on them. */
export interface AdAccount {
  id: string;
  name: string;
  currency: string | null;
  timezone: string | null;
  status: string | null;
  test_account: boolean;
  organization_name: string | null;
  connected: boolean;
  payer?: string | null;
}

export type DraftState = 'paused' | 'active' | 'ending' | 'ended' | 'incomplete' | 'needs_checking' | 'refused';

export interface DraftCampaign {
  campaign_id: string;
  external_id: string | null;
  name: string;
  account_id: string | null;
  state: DraftState;
  lifetime_budget: number;
  currency: string;
  created_at: string;
  spend: number;
  impressions: number;
  clicks: number;
  days_read: number;
}

export interface TurnOn {
  available: boolean;
  reason: 'payment_answer_pending' | null;
}

export interface TikTokAdsView {
  advertiser_auth_enabled: boolean;
  campaigns_enabled: boolean;
  advertisers: AdAccount[];
  campaigns: DraftCampaign[];
  turn_on: TurnOn;
}

export interface SnapchatAdsView {
  campaigns_enabled: boolean;
  login_connected: boolean;
  accounts: AdAccount[];
  campaigns: DraftCampaign[];
  turn_on: TurnOn;
}

export interface SnapchatAvailableAccount {
  id: string;
  name: string;
  currency: string | null;
  timezone: string | null;
  status: string | null;
  organization_name: string | null;
  roles: string[];
  added: boolean;
}

export interface CreateTikTokCampaignInput {
  campaign_id: string;
  advertiser_id: string;
  lifetime_budget: number;
  start_date_time: string;
  end_date_time: string;
  location_id: string;
  identity_id: string;
  video_id: string;
  ad_text: string;
  call_to_action: string;
  landing_page_url: string;
}

export interface CreateSnapchatCampaignInput {
  campaign_id: string;
  ad_account_id: string;
  lifetime_budget: number;
  start_date_time: string;
  end_date_time: string;
  bid: number;
  top_snap_media_id: string;
  headline: string;
  profile_id: string;
  call_to_action: string;
  url: string;
}

export interface TikTokCreativeChoices {
  identities: { id: string; display_name: string; username: string | null }[];
  videos: { id: string; name: string; duration: number | null }[];
}

export interface SnapchatCreativeChoices {
  media: { id: string; name: string }[];
  profiles: { id: string; display_name: string }[];
  profiles_readable: boolean;
}

export interface CreateResult {
  state: 'confirmed' | 'pending' | 'unknown' | 'failed';
  external_id: string | null;
}

export class AdRouteRequestError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
    this.name = 'AdRouteRequestError';
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!supabase) throw new AdRouteRequestError(503, 'backend_unavailable');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new AdRouteRequestError(401, 'sign_in_required');
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: { Authorization: `Bearer ${session.access_token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      signal: AbortSignal.timeout(65_000),
    });
  } catch {
    throw new AdRouteRequestError(0, 'network');
  }
  const result = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    const code = typeof result.code === 'string' ? result.code
      : response.status === 403 ? 'permission_required' : response.status === 401 ? 'sign_in_required' : 'request_failed';
    throw new AdRouteRequestError(response.status, code);
  }
  return result as T;
}

const post = <T>(path: string, body: Record<string, unknown>) => request<T>(path, { method: 'POST', body: JSON.stringify(body) });

export type LifecycleAction = 'activate' | 'pause' | 'end' | 'recheck';
export interface PlatformBillingView {
  accounts: {account_id:string;payer:'wassel'|'client';verified_at:string;verification_ref:string;stopped_at:string|null;removal_confirmed_at:string|null}[];
  protection: {account_id:string;last_success_at:string|null;last_attempt_at:string|null;last_error:string|null}[];
}
export interface LifecycleApi {
  lifecycle(action:LifecycleAction,id:string):Promise<unknown>;
  billing():Promise<PlatformBillingView>;
  billingAction(action:'verify'|'stop'|'removed',input:{account_id:string;payer?:'wassel'|'client';reference?:string}):Promise<PlatformBillingView>;
}

export interface TikTokAdsApi extends LifecycleApi {
  view(): Promise<TikTokAdsView>;
  connectStart(): Promise<{ url: string }>;
  creative(advertiserId: string): Promise<TikTokCreativeChoices>;
  create(input: CreateTikTokCampaignInput): Promise<CreateResult>;
  sync(externalId: string): Promise<{ days: number }>;
}

export const tiktokAdsApi: TikTokAdsApi = {
  lifecycle:(action,id) => post('/api/tiktok-ads',{action,external_id:id}),
  billing:() => request('/api/tiktok-ads?view=billing'),
  billingAction:(action,input) => post('/api/tiktok-ads',{action:`billing_${action}`,...input}),
  view: () => request<TikTokAdsView>('/api/tiktok-ads?view=campaigns'),
  connectStart: () => post('/api/tiktok-ads', { action: 'connect_start' }),
  creative: advertiserId => request(`/api/tiktok-ads?view=creative&advertiser_id=${encodeURIComponent(advertiserId)}`),
  create: input => post('/api/tiktok-ads', { action: 'create_paused', ...input }),
  sync: externalId => post('/api/tiktok-ads', { action: 'sync', external_id: externalId }),
};

export interface SnapchatAdsApi extends LifecycleApi {
  view(): Promise<SnapchatAdsView>;
  available(): Promise<{ accounts: SnapchatAvailableAccount[] }>;
  creative(adAccountId: string): Promise<SnapchatCreativeChoices>;
  addAccount(id: string): Promise<{ id: string; name: string; currency: string | null; test_account: boolean }>;
  create(input: CreateSnapchatCampaignInput): Promise<CreateResult>;
  sync(externalId: string): Promise<{ days: number }>;
}

export const snapchatAdsApi: SnapchatAdsApi = {
  lifecycle:(action,id) => post('/api/snapchat-ads',{action,external_id:id}),
  billing:() => request('/api/snapchat-ads?view=billing'),
  billingAction:(action,input) => post('/api/snapchat-ads',{action:`billing_${action}`,...input}),
  view: () => request<SnapchatAdsView>('/api/snapchat-ads?view=campaigns'),
  available: () => request('/api/snapchat-ads?view=available'),
  creative: adAccountId => request(`/api/snapchat-ads?view=creative&ad_account_id=${encodeURIComponent(adAccountId)}`),
  addAccount: id => post('/api/snapchat-ads', { action: 'add_account', ad_account_id: id }),
  create: input => post('/api/snapchat-ads', { action: 'create_paused', ...input }),
  sync: externalId => post('/api/snapchat-ads', { action: 'sync', external_id: externalId }),
};

export interface XAdsView {auth_enabled:boolean;campaigns_enabled:boolean;accounts:AdAccount[];campaigns:DraftCampaign[];turn_on:TurnOn}
export interface XCreativeChoices {funding:{id:string;name:string;currency:string}[];posts:{id:string;text:string}[];locations:{id:string;name:string}[]}
export interface XAdsApi extends LifecycleApi {
 view():Promise<XAdsView>;
 connectStart():Promise<{url:string}>;
 available():Promise<{accounts:{id:string;name:string;login_id:string;login_name:string}[]}>;
 add(loginId:string,id:string):Promise<XAdsView>;
 creative(id:string):Promise<XCreativeChoices>;
 create(input:{campaign_id:string;ad_account_id:string;funding_instrument_id:string;tweet_id:string;location_id:string;lifetime_budget:number;daily_budget:number;start_date_time:string;end_date_time:string}):Promise<CreateResult>;
 sync(id:string):Promise<{days:number}>;
}
export const xAdsApi:XAdsApi={
 view:()=>request('/api/x-ads?view=campaigns'),connectStart:()=>post('/api/x-ads',{action:'connect_start'}),available:()=>request('/api/x-ads?view=available'),
 add:(login_id,ad_account_id)=>post('/api/x-ads',{action:'add_account',login_id,ad_account_id}),creative:id=>request(`/api/x-ads?view=creative&ad_account_id=${encodeURIComponent(id)}`),
 create:input=>post('/api/x-ads',{action:'create_paused',...input}),sync:external_id=>post('/api/x-ads',{action:'sync',external_id}),
 lifecycle:(action,external_id)=>post('/api/x-ads',{action,external_id}),billing:()=>request('/api/x-ads?view=billing'),billingAction:(action,input)=>post('/api/x-ads',{action:`billing_${action}`,...input}),
};


export interface SpendingProtectionView {
  enabled: boolean;
  accounts: { id: string; stopped: boolean; removed: boolean; healthy: boolean; last_success_at: string | null; last_error: string | null }[];
}
export interface SpendingProtectionApi {
  view(): Promise<SpendingProtectionView>;
  action(action: 'stop' | 'check', id: string): Promise<SpendingProtectionView>;
}
export function spendingProtectionApi(platform: 'google_ads' | 'linkedin'): SpendingProtectionApi {
  const path = platform === 'google_ads' ? '/api/google-ads' : '/api/linkedin-ads';
  return {
    view: () => request(`${path}?view=protection`),
    action: (action, id) => post(path, { action: `protection_${action}`, account_id: id }),
  };
}

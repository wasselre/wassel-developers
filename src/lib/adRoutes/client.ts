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
}

export type DraftState = 'paused' | 'incomplete' | 'needs_checking' | 'refused';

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
  available: false;
  reason: 'payment_answer_pending';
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

export interface TikTokAdsApi {
  view(): Promise<TikTokAdsView>;
  connectStart(): Promise<{ url: string }>;
  creative(advertiserId: string): Promise<TikTokCreativeChoices>;
  create(input: CreateTikTokCampaignInput): Promise<CreateResult>;
  sync(externalId: string): Promise<{ days: number }>;
}

export const tiktokAdsApi: TikTokAdsApi = {
  view: () => request<TikTokAdsView>('/api/tiktok-ads?view=campaigns'),
  connectStart: () => post('/api/tiktok-ads', { action: 'connect_start' }),
  creative: advertiserId => request(`/api/tiktok-ads?view=creative&advertiser_id=${encodeURIComponent(advertiserId)}`),
  create: input => post('/api/tiktok-ads', { action: 'create_paused', ...input }),
  sync: externalId => post('/api/tiktok-ads', { action: 'sync', external_id: externalId }),
};

export interface SnapchatAdsApi {
  view(): Promise<SnapchatAdsView>;
  available(): Promise<{ accounts: SnapchatAvailableAccount[] }>;
  creative(adAccountId: string): Promise<SnapchatCreativeChoices>;
  addAccount(id: string): Promise<{ id: string; name: string; currency: string | null; test_account: boolean }>;
  create(input: CreateSnapchatCampaignInput): Promise<CreateResult>;
  sync(externalId: string): Promise<{ days: number }>;
}

export const snapchatAdsApi: SnapchatAdsApi = {
  view: () => request<SnapchatAdsView>('/api/snapchat-ads?view=campaigns'),
  available: () => request('/api/snapchat-ads?view=available'),
  creative: adAccountId => request(`/api/snapchat-ads?view=creative&ad_account_id=${encodeURIComponent(adAccountId)}`),
  addAccount: id => post('/api/snapchat-ads', { action: 'add_account', ad_account_id: id }),
  create: input => post('/api/snapchat-ads', { action: 'create_paused', ...input }),
  sync: externalId => post('/api/snapchat-ads', { action: 'sync', external_id: externalId }),
};

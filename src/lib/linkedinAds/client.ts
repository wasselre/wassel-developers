import { supabase } from '@/lib/supabase';
import type { GoogleFeeNotice } from '@/lib/googleAds/client';

export interface LinkedinAccountSummary {
  ad_account_id: string;
  name: string;
  currency: string | null;
  status: string | null;
  connected: boolean;
  ads_scopes: boolean;
}

export type LinkedinBillingAdminStatus = 'unknown' | 'not_wassel' | 'wassel' | 'unreadable' | 'stop_requested';

export interface LinkedinBillingAdminState {
  ad_account_id: string;
  status: LinkedinBillingAdminStatus;
  serving_statuses: string[];
  detail: string | null;
  checked_at: string | null;
  wassel_since: string | null;
  stop_requested_at: string | null;
  last_read?: LinkedinBillingAdminStatus | null;
  removed_confirmed_at?: string | null;
}

export interface LinkedinBillingAdminView {
  enabled: boolean;
  billing_enabled?: boolean;
  can_stop?: boolean;
  account?: LinkedinAccountSummary | null;
  billing_admin?: LinkedinBillingAdminState | null;
  wassel_member_name?: string | null;
}

export interface LinkedinAccountChoice {
  ad_account_id: string;
  name: string;
  currency: string | null;
  status: string | null;
  type: string | null;
  test: boolean;
  role: string;
  serving_statuses: string[];
  usable: boolean;
}

export interface LinkedinAccountsView {
  /** false when the billing-admin guide is switched off: no data is sent. */
  enabled?: boolean;
  /** Whether the billing-admin steps (B24) are switched on. */
  guide?: boolean;
  login: boolean;
  ads_scopes: boolean;
  accounts: LinkedinAccountChoice[];
}

export interface LinkedinCampaign {
  external_id: string;
  campaign_id: string;
  name: string;
  status: string;
  lifetime_budget: number;
  ends_at: string;
  hold: { amount_held: number; amount_settled: number; status: string } | null;
  linkedin_cost: number;
  impressions: number;
  clicks: number;
}

export interface LinkedinOutsideSpendEvent {
  campaign_name: string;
  cost: number;
  window_from: string;
  window_to: string;
  clears_on: string;
  paused: boolean;
  detail: string | null;
  created_at: string;
}

export interface LinkedinCampaignsView {
  account: LinkedinAccountSummary | null;
  fee_notice: GoogleFeeNotice;
  fee_notice_enabled: boolean;
  billing_enabled: boolean;
  billing_admin: LinkedinBillingAdminState | null;
  outside_spend_events: LinkedinOutsideSpendEvent[];
  campaigns: LinkedinCampaign[];
}

export interface CreateLinkedinCampaignInput {
  campaign_id: string;
  lifetime_budget: number;
  start_ms: number;
  end_ms: number;
  locale: 'ar' | 'en';
  location_urns: string[];
  post_urn: string;
}

export interface LinkedinLocation { urn: string; name: string }

export interface LinkedinActionResult {
  state?: 'confirmed' | 'unknown' | 'failed';
  external_id?: string;
  status?: string;
  detail?: string;
  [key: string]: unknown;
}

export interface LinkedinErrorCampaign { name: string; external_id?: string; clears_on?: string }

export class LinkedinRequestError extends Error {
  readonly campaigns: LinkedinErrorCampaign[];
  readonly holdReleased: boolean;
  readonly holdKept: boolean;
  /** The Wassel campaign's name, for already_created. */
  readonly campaignName: string | null;

  constructor(readonly status: number, readonly code: string, readonly neededSar?: number, details: Record<string, unknown> = {}) {
    super(code);
    this.name = 'LinkedinRequestError';
    this.campaigns = Array.isArray(details.campaigns) ? details.campaigns.flatMap(value => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
      const row = value as Record<string, unknown>;
      return typeof row.name === 'string' ? [{
        name: row.name,
        ...(typeof row.external_id === 'string' ? { external_id: row.external_id } : {}),
        ...(typeof row.clears_on === 'string' ? { clears_on: row.clears_on } : {}),
      }] : [];
    }) : [];
    this.holdReleased = details.hold_released === true;
    this.holdKept = details.hold_kept === true;
    this.campaignName = typeof details.name === 'string' ? details.name : null;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!supabase) throw new LinkedinRequestError(503, 'backend_unavailable');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new LinkedinRequestError(401, 'sign_in_required');
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: { Authorization: `Bearer ${session.access_token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      signal: AbortSignal.timeout(65_000),
    });
  } catch {
    throw new LinkedinRequestError(0, 'network');
  }
  const result = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    const code = typeof result.code === 'string' ? result.code
      : typeof result.error === 'string' && /^[A-Za-z0-9_]+$/.test(result.error) ? result.error
        : response.status === 403 ? 'permission_required' : response.status === 401 ? 'sign_in_required' : 'request_failed';
    throw new LinkedinRequestError(response.status, code, typeof result.needed_sar === 'number' ? result.needed_sar : undefined, result);
  }
  return result as T;
}

function post<T>(body: Record<string, unknown>): Promise<T> {
  return request<T>('/api/linkedin-ads', { method: 'POST', body: JSON.stringify(body) });
}

export interface LinkedinAdsApi {
  campaigns(): Promise<LinkedinCampaignsView>;
  accounts(): Promise<LinkedinAccountsView>;
  billingAdmin(): Promise<LinkedinBillingAdminView>;
  locations(query: string): Promise<{ locations: LinkedinLocation[] }>;
  chooseAccount(adAccountId: string): Promise<unknown>;
  checkBillingAdmin(): Promise<{ billing_admin: LinkedinBillingAdminState }>;
  stopBilling(): Promise<{ billing_admin: LinkedinBillingAdminState }>;
  create(input: CreateLinkedinCampaignInput): Promise<LinkedinActionResult>;
  activate(externalId: string): Promise<LinkedinActionResult>;
  pause(externalId: string): Promise<LinkedinActionResult>;
  end(externalId: string): Promise<LinkedinActionResult>;
  recheck(externalId: string): Promise<LinkedinActionResult>;
  sync(externalId: string): Promise<LinkedinActionResult>;
}

export const linkedinAdsApi: LinkedinAdsApi = {
  campaigns: () => request('/api/linkedin-ads?view=campaigns'),
  accounts: () => request('/api/linkedin-ads?view=accounts'),
  billingAdmin: () => request('/api/linkedin-ads?view=billing_admin'),
  locations: query => request(`/api/linkedin-ads?view=locations&query=${encodeURIComponent(query)}`),
  chooseAccount: adAccountId => post({ action: 'choose_account', ad_account_id: adAccountId }),
  checkBillingAdmin: () => post({ action: 'billing_admin_check' }),
  stopBilling: () => post({ action: 'billing_stop' }),
  create: input => post({ action: 'create_paused', ...input }),
  activate: externalId => post({ action: 'activate', external_id: externalId }),
  pause: externalId => post({ action: 'pause', external_id: externalId }),
  end: externalId => post({ action: 'end_campaign', external_id: externalId }),
  recheck: externalId => post({ action: 'recheck', external_id: externalId }),
  sync: externalId => post({ action: 'sync', external_id: externalId }),
};

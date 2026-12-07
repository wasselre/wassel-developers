import { supabase } from '@/lib/supabase';
import type { AdFeeRoute } from '@/lib/isolation/adsFeeNotice';

export interface GoogleCustomer {
  id: string;
  customer_id_dashed: string;
  display_name: string;
  currency: string | null;
  connected: boolean;
}

export interface GoogleFeeNotice {
  route: AdFeeRoute;
  version: string;
  fee_pct: number;
  terms_url: string;
  accepted: boolean;
  accepted_at: string | null;
  accepted_by_name: string | null;
}

export interface GoogleBillingState {
  customer_id: string;
  manager_id: string;
  manager_link_id: string | null;
  link_status: 'none' | 'pending' | 'active' | 'refused' | 'inactive' | 'failed';
  billing_setup_id: string | null;
  billing_status: 'none' | 'pending' | 'approved_held' | 'approved' | 'cancelled' | 'failed' | 'stop_requested';
  billing_start_date_time: string | null;
  payments_account: string | null;
  detail: string | null;
  checked_at: string | null;
  updated_by: string | null;
  updated_at: string | null;
  wassel_payer: boolean;
}

export interface GoogleCampaign {
  external_id: string;
  campaign_id: string;
  name: string;
  status: string;
  lifetime_budget: number;
  ends_at: string;
  /** Google's own words when it refused this campaign's create (status 'refused'); null when none was kept. */
  google_reason?: string | null;
  hold: { amount_held: number; amount_settled: number; status: string } | null;
  google_cost: number;
  impressions: number;
  clicks: number;
}

export interface GoogleOutsideSpendEvent {
  customer_id: string;
  campaign_name: string;
  cost_micros: string;
  window_from: string;
  window_to: string;
  clears_on: string;
  paused: boolean;
  detail: string | null;
  created_at: string;
}

export interface GoogleCampaignsView {
  customer: GoogleCustomer | null;
  fee_notice: GoogleFeeNotice;
  fee_notice_enabled: boolean;
  billing: GoogleBillingState | null;
  /** Who pays Google for this customer's turn-ons: Wassel (fee, payer check, hold) or the customer's own billing. */
  payer?: 'wassel' | 'client' | 'none';
  client_pays_enabled?: boolean;
  outside_spend_events: GoogleOutsideSpendEvent[];
  campaigns: GoogleCampaign[];
}

export interface GoogleBillingView {
  enabled: boolean;
  manager_id?: string;
  manager_id_dashed?: string;
  customer?: GoogleCustomer | null;
  billing?: GoogleBillingState | null;
}

export interface CreateGoogleCampaignInput {
  campaign_id: string;
  lifetime_budget: number;
  start_date_time: string;
  end_date_time: string;
  keywords: { text: string; match_type: 'EXACT' | 'PHRASE' | 'BROAD' }[];
  headlines: string[];
  descriptions: string[];
  final_url: string;
}

/** Google's limits for a Wassel Search campaign, the same for create and edits (api/_lib/ads/adapters/google.ts). */
export const GOOGLE_SEARCH_LIMITS = Object.freeze({
  keywords: 20, keywordLength: 80,
  headlinesMin: 3, headlinesMax: 15, headlineLength: 30,
  descriptionsMin: 2, descriptionsMax: 4, descriptionLength: 90,
});

export type GoogleMatchType = 'EXACT' | 'PHRASE' | 'BROAD';

export interface GoogleKeywordRow {
  criterion_id: string;
  text: string;
  match_type: GoogleMatchType;
  status: 'ENABLED' | 'PAUSED';
  approval_status: string | null;
}

export interface GoogleCampaignChange {
  id: string;
  action: 'budget' | 'keyword_add' | 'keyword_pause' | 'keyword_enable' | 'keyword_remove' | 'ad_edit';
  status: 'attempted' | 'confirmed' | 'rejected' | 'uncertain';
  reason: string | null;
  created_at: string;
  finished_at: string | null;
  before: Record<string, unknown>;
  requested: Record<string, unknown>;
}

/** One Google campaign as the edit screen shows it: read live from Google. */
export interface GoogleCampaignEditView {
  external_id: string;
  customer_id: string;
  status: string;
  ends_at: string;
  lifetime_budget: number;
  budget: { budget_id: string; amount_sar: number };
  ad_group_id: string;
  keywords: GoogleKeywordRow[];
  ad: {
    ad_id: string;
    headlines: string[];
    descriptions: string[];
    final_url: string | null;
    review_status: string | null;
    approval_status: string | null;
  };
  changes: GoogleCampaignChange[];
}

export interface GoogleActionResult {
  state?: 'confirmed' | 'unknown' | 'failed';
  external_id?: string;
  detail?: string;
  [key: string]: unknown;
}

export interface GoogleErrorCampaign {
  name: string;
  external_id?: string;
  source?: 'wassel' | 'outside';
  cost_micros?: string;
  clears_on?: string;
}

export class GoogleRequestError extends Error {
  readonly campaigns: GoogleErrorCampaign[];
  readonly holdReleased: boolean;
  readonly holdKept: boolean;

  constructor(readonly status: number, readonly code: string, readonly neededSar?: number, readonly details: Record<string, unknown> = {}) {
    super(code);
    this.name = 'GoogleRequestError';
    this.campaigns = Array.isArray(details.campaigns)
      ? details.campaigns.flatMap(value => {
        if (typeof value === 'string') return [{ name: value }];
        if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
        const row = value as Record<string, unknown>;
        return typeof row.name === 'string' ? [{
          name: row.name,
          ...(typeof row.external_id === 'string' ? { external_id: row.external_id } : {}),
          ...(row.source === 'wassel' || row.source === 'outside' ? { source: row.source } : {}),
          ...(typeof row.cost_micros === 'string' ? { cost_micros: row.cost_micros } : {}),
          ...(typeof row.clears_on === 'string' ? { clears_on: row.clears_on } : {}),
        }] : [];
      })
      : [];
    this.holdReleased = details.hold_released === true;
    this.holdKept = details.hold_kept === true;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!supabase) throw new GoogleRequestError(503, 'backend_unavailable');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new GoogleRequestError(401, 'sign_in_required');
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: { Authorization: `Bearer ${session.access_token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      signal: AbortSignal.timeout(65_000),
    });
  } catch {
    throw new GoogleRequestError(0, 'network');
  }
  const result = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    const code = typeof result.code === 'string' ? result.code
      : typeof result.error === 'string' && /^[A-Za-z0-9_]+$/.test(result.error) ? result.error
        : response.status === 403 ? 'permission_required' : response.status === 401 ? 'sign_in_required' : 'request_failed';
    throw new GoogleRequestError(response.status, code, typeof result.needed_sar === 'number' ? result.needed_sar : undefined, result);
  }
  return result as T;
}

function post<T>(body: Record<string, unknown>): Promise<T> {
  return request<T>('/api/google-ads', { method: 'POST', body: JSON.stringify(body) });
}

export interface GoogleAdsApi {
  campaigns(): Promise<GoogleCampaignsView>;
  billing(): Promise<GoogleBillingView>;
  create(input: CreateGoogleCampaignInput): Promise<GoogleActionResult>;
  activate(externalId: string): Promise<GoogleActionResult>;
  pause(externalId: string): Promise<GoogleActionResult>;
  end(externalId: string): Promise<GoogleActionResult>;
  recheck(externalId: string): Promise<GoogleActionResult>;
  sync(externalId: string): Promise<GoogleActionResult>;
  editView(externalId: string): Promise<GoogleCampaignEditView>;
  changeBudget(externalId: string, lifetimeBudget: number): Promise<GoogleActionResult>;
  addKeywords(externalId: string, keywords: { text: string; match_type: GoogleMatchType }[]): Promise<GoogleActionResult>;
  keywordStatus(externalId: string, criterionId: string, status: 'ENABLED' | 'PAUSED'): Promise<GoogleActionResult>;
  removeKeyword(externalId: string, criterionId: string): Promise<GoogleActionResult>;
  editAd(externalId: string, adId: string, copy: { headlines: string[]; descriptions: string[] }): Promise<GoogleActionResult>;
  billingLink(): Promise<{ billing: GoogleBillingState }>;
  billingSetup(): Promise<{ billing: GoogleBillingState }>;
  billingStop(): Promise<{ billing: GoogleBillingState }>;
  billingRecheck(): Promise<{ billing: GoogleBillingState }>;
  feeNotice(route: AdFeeRoute): Promise<GoogleFeeNotice>;
  acceptFeeNotice(route: AdFeeRoute, version: string, feePct: number): Promise<GoogleFeeNotice>;
}

export const googleAdsApi: GoogleAdsApi = {
  campaigns: () => request<GoogleCampaignsView>('/api/google-ads?view=campaigns'),
  billing: () => request<GoogleBillingView>('/api/google-ads?view=billing'),
  create: input => post({ action: 'create_paused', ...input }),
  activate: externalId => post({ action: 'activate', external_id: externalId }),
  pause: externalId => post({ action: 'pause', external_id: externalId }),
  end: externalId => post({ action: 'end_campaign', external_id: externalId }),
  recheck: externalId => post({ action: 'recheck', external_id: externalId }),
  sync: externalId => post({ action: 'sync', external_id: externalId }),
  editView: externalId => post({ action: 'edit_view', external_id: externalId }),
  changeBudget: (externalId, lifetimeBudget) => post({ action: 'budget_change', external_id: externalId, lifetime_budget: lifetimeBudget }),
  addKeywords: (externalId, keywords) => post({ action: 'keywords_add', external_id: externalId, keywords }),
  keywordStatus: (externalId, criterionId, status) => post({ action: 'keyword_status', external_id: externalId, criterion_id: criterionId, status }),
  removeKeyword: (externalId, criterionId) => post({ action: 'keyword_remove', external_id: externalId, criterion_id: criterionId }),
  editAd: (externalId, adId, copy) => post({ action: 'ad_edit', external_id: externalId, ad_id: adId, headlines: copy.headlines, descriptions: copy.descriptions }),
  billingLink: () => post({ action: 'billing_link' }),
  billingSetup: () => post({ action: 'billing_setup' }),
  billingStop: () => post({ action: 'billing_stop' }),
  billingRecheck: () => post({ action: 'billing_recheck' }),
  feeNotice: route => request<GoogleFeeNotice>(`/api/ads-fee-notice?route=${encodeURIComponent(route)}`),
  acceptFeeNotice: (route, version, feePct) => request<GoogleFeeNotice>('/api/ads-fee-notice', {
    method: 'POST', body: JSON.stringify({ route, version, fee_pct: feePct }),
  }),
};

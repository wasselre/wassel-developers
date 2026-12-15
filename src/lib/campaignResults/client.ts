/**
 * Each campaign's cost per signed reservation (docs/campaign-results.md; migration
 * 20261103400300). Every number comes from app_campaign_cost_report; the browser adds nothing
 * up and never fills a missing spend. Local QA injects a stand-in through CostReportApiContext.
 */
import { createContext } from 'react';
import { supabase } from '@/lib/supabase';

export type AttributionModel = 'last' | 'first';
export type SpendStatus = 'known' | 'partial' | 'unknown';
export type SpendReason = 'no_meta_campaign' | 'never_imported' | 'meta_campaign_not_in_account' | 'outside_import';
export type CostReason = 'spend_unknown' | 'spend_partial' | 'no_signed_reservations';
export type CoverageState = 'covered' | 'outside_import' | 'never_imported';

export interface CampaignLine {
  campaign_id: string; name: string; status: string | null; meta_campaign_ids: string[];
  /** Known: the spend. Partial: the part we know (at least this much). Unknown: null. */
  spend: number | string | null; spend_status: SpendStatus; spend_reason: SpendReason | null;
  arrivals: number; visits: number; signed: number; cancelled_after_signing: number; signed_time_unknown: number; sold: number;
  cost_per_signed: number | string | null; cost_reason: CostReason | null;
}
export interface UnlinkedMetaLine {
  meta_campaign_id: string; name: string | null; spend: number | string | null; spend_known_part: number | string; spend_status: SpendStatus; signed: number;
}
export interface TouchIdentity {
  campaign_id?: string | null; campaign_name?: string | null; meta_campaign_id?: string | null; meta_adset_id?: string | null; meta_ad_id?: string | null;
  ad_row_id?: string | null; content_id?: string | null; content_round?: number | null; occurred_at?: string; corrected?: boolean; override_id?: string;
}
export interface ReportReservation {
  record_id: string; number: string | null; project: string | null; unit: string | null; status: string | null; signed_at: string | null; sold_at: string | null;
  touch: TouchIdentity | null; stamped: TouchIdentity | null;
  corrections: Array<{ id: string; touch: TouchIdentity; reason: string; at: string; by: string | null }>;
}
export interface CostReport {
  from: string; to: string; model: AttributionModel; currency: string | null; stamped_now: number;
  coverage: { state: CoverageState; covered_from: string | null; covered_to: string | null; last_success_at: string | null; enabled: boolean | null };
  campaigns: CampaignLine[]; unlinked_meta: UnlinkedMetaLine[]; unattributed: { signed: number; signed_total: number };
  reservations: ReportReservation[] | null; can_correct: boolean;
}

export interface CostReportApi {
  /** client: a marketing client, or none for every client the person sees (20261220900000). */
  report: (from: string, to: string, model: AttributionModel, campaign?: string | null, metaCampaign?: string | null, client?: string | null) => Promise<CostReport>;
  correct: (recordId: string, model: AttributionModel, payload: { campaign_id?: string | null; meta_campaign_id?: string | null; reason: string }) => Promise<void>;
}

const client = () => { if (!supabase) throw new Error('Supabase is not configured'); return supabase; };
export const supabaseCostReportApi: CostReportApi = {
  report: async (from, to, model, campaign = null, metaCampaign = null, mktClient = null) => {
    const { data, error } = await client().rpc('app_campaign_cost_report', { p_from: from, p_to: to, p_model: model, p_campaign: campaign, p_meta_campaign: metaCampaign, p_client: mktClient });
    if (error) throw new Error(error.message);
    return data as CostReport;
  },
  correct: async (recordId, model, payload) => {
    const { error } = await client().rpc('app_attribution_correct', { p_record: recordId, p_model: model, p_payload: payload });
    if (error) throw new Error(error.message);
  },
};
export const CostReportApiContext = createContext<CostReportApi>(supabaseCostReportApi);

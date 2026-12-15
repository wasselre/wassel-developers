/**
 * Marketing «السوق» (docs/marketing/market.md): the database functions of 20261220300000_marketing_market.sql.
 * Every check lives in the database; these calls only carry what a person chose. Readers take the chosen Marketing
 * client (null = every client the person sees) and the database narrows to the clients the person may see.
 */
import { supabase } from '@/lib/supabase';

export type CompetitorKind = 'developer' | 'marketer' | 'broker' | 'other';
export type ProjectStage = 'off_plan' | 'building' | 'ready' | 'sold_out';
export type ObservationKind = 'price' | 'message' | 'ad' | 'offer' | 'launch' | 'other';
export type OpportunityKind = 'competitor_cheaper' | 'we_are_cheaper' | 'price_change' | 'competitor_launch' | 'competitor_offer' | 'competitor_quiet' | 'manual';
export type OpportunityAction = 'content' | 'campaign' | 'plan';
export type OpportunityStatus = 'open' | 'done' | 'dismissed';
export type Measure = 'sale_price_per_metre' | 'deals_count' | 'deals_value' | 'rent_average' | 'price_index';
export type Channel = 'meta' | 'google' | 'tiktok' | 'snapchat' | 'x' | 'linkedin' | 'youtube' | 'website' | 'listing'
  | 'billboard' | 'exhibition' | 'sales_office' | 'sms' | 'other';

export interface MarketCan {
  competitors_view: boolean; competitors_manage: boolean; observations_add: boolean;
  opportunities_view: boolean; opportunities_add: boolean; opportunities_decide: boolean; settings: boolean;
  indicators_view: boolean; indicators_add: boolean;
  make_content: boolean; make_campaign: boolean; change_plan: boolean;
  /** False where «الخطط» is not in this company yet: a plan change cannot be approved. */
  plans_ready?: boolean;
}

export interface Competitor {
  id: string;
  client_id: string;
  name_ar: string | null;
  name_en: string | null;
  kind: CompetitorKind;
  website: string | null;
  accounts: { platform: string; url: string }[];
  cities: string[];
  licence: string | null;
  note: string | null;
  archived_at: string | null;
  created_at: string;
  projects: number;
  observations_30: number;
  last_seen_on: string | null;
  price_from: number | null;
  ads_30: number;
  /** Null when the person may not see opportunities. */
  open_opportunities: number | null;
  /** Our projects it competes with: linked to one of its projects, else in the same city and district. */
  competes_with: string[];
}

export interface CompetitorList {
  can: MarketCan;
  figures: { competitors: number; observations_30: number; ads_30: number; open_opportunities: number | null; archived: number };
  competitors: Competitor[];
  our_project_options: { id: string; name: string; client_id: string }[];
}

export interface CompetitorProject {
  id: string;
  name: string;
  city: string | null;
  district: string | null;
  unit_types: string[];
  stage: ProjectStage | null;
  licence: string | null;
  url: string | null;
  note: string | null;
  archived_at: string | null;
  our_projects: { id: string; name: string }[];
  latest_price: { price_from: number | null; price_to: number | null; price_per_metre: number | null; observed_on: string } | null;
  /** Null when there is no figure or the person may not see district figures. */
  district_price_per_metre: { value: number; period_end: string; source_key: string } | null;
  prices: { observed_on: string; price_from: number }[];
}

export interface Observation {
  id: string;
  kind: ObservationKind;
  observed_on: string;
  channel: Channel | null;
  project_id: string | null;
  project_name: string | null;
  price_from: number | null;
  price_to: number | null;
  price_per_metre: number | null;
  unit_type: string | null;
  message: string | null;
  offer: string | null;
  ad_licence: string | null;
  ad_last_seen: string | null;
  source_key: string;
  source_url: string | null;
  note: string | null;
  recorded_by_name_ar: string | null;
  recorded_by_name_en: string | null;
  created_at: string;
  mine: boolean;
}

export interface OurProject { id: string; name: string; city?: string | null; district?: string | null; client_id?: string }

export interface OpportunityBrief {
  id: string;
  kind: OpportunityKind;
  action: OpportunityAction;
  facts: Record<string, unknown>;
  title: string | null;
  created_at: string;
}

export interface CompetitorFile extends Competitor {
  can: MarketCan;
  project_list: CompetitorProject[];
  observation_list: Observation[];
  our_project_options: OurProject[];
  /** Null when the person may not see opportunities. */
  opportunities: OpportunityBrief[] | null;
}

export interface Proposal {
  purpose?: 'organic' | 'paid';
  focus?: string;
  cta?: string;
  writer_note?: string;
  name?: string;
  objective?: string;
  audience?: string;
  goal?: string;
  offer?: string;
  note?: string;
  change?: string;
}

export interface Opportunity extends OpportunityBrief {
  client_id: string;
  why: string | null;
  project_id: string | null;
  project_name: string | null;
  competitor_id: string | null;
  competitor_name: string | null;
  proposal: Proposal;
  status: OpportunityStatus;
  origin: 'agent' | 'person';
  decided_at: string | null;
  decided_by_name_ar: string | null;
  decided_by_name_en: string | null;
  decision_note: string | null;
  result_subject: 'writing_card' | 'campaign' | 'plan' | null;
  result_id: string | null;
}

export interface MarketSettings {
  client_id: string;
  agent_on: boolean;
  price_gap_pct: number;
  price_change_pct: number;
  quiet_days: number;
  recent_days: number;
  scanned_at: string | null;
}

export interface OpportunityList {
  can: MarketCan;
  counts: { open: number; content: number; campaign: number; plan: number; done: number; dismissed: number };
  /** Only when one client is in view. */
  settings: MarketSettings | null;
  opportunities: Opportunity[];
  our_project_options: OurProject[];
  competitor_options: { id: string; name: string; client_id: string }[];
  /** Null without content.plan. */
  plan_options: { id: string; name: string; starts_on: string; ends_on: string; client_id: string }[] | null;
}

export interface MarketSource {
  key: string;
  name_ar: string;
  name_en: string;
  access: 'manual' | 'open_data' | 'official_api';
  covers: string[];
  url: string | null;
  how_ar: string;
  how_en: string;
  in_use: boolean;
  sort: number;
}

export interface IndicatorLatest { value: number; period_start: string; period_end: string; property_type: string | null; source_key: string }
export interface IndicatorPlace { city: string; district: string | null; latest: Partial<Record<Measure, IndicatorLatest>> }
export interface IndicatorRow {
  id: string; city: string; district: string | null; property_type: string | null; measure: Measure; value: number;
  period_start: string; period_end: string; source_key: string; source_url: string | null; batch_id: string | null;
  created_at: string; mine: boolean;
}
export interface IndicatorList { can: MarketCan; places: IndicatorPlace[]; rows: IndicatorRow[] }
export interface IndicatorInput {
  city: string; district?: string | null; property_type?: string | null; measure: Measure; value: number | string;
  period_start: string; period_end?: string | null;
}

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('backend_unavailable');
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return data as T;
}

export const marketApi = {
  competitors: (clientId: string | null, archived = false) =>
    call<CompetitorList>('app_mkt_market_competitors', { p_client: clientId, p_archived: archived }),
  competitorFile: (id: string) => call<CompetitorFile>('app_mkt_market_competitor_file', { p_id: id }),
  saveCompetitor: (p: Record<string, unknown>) => call<Competitor>('app_mkt_market_competitor_save', { p }),
  archiveCompetitor: (id: string, archived: boolean) => call<Competitor>('app_mkt_market_competitor_archive', { p_id: id, p_archived: archived }),
  saveProject: (p: Record<string, unknown>) => call<CompetitorProject>('app_mkt_market_project_save', { p }),
  addObservation: (p: Record<string, unknown>) => call<{ id: string }>('app_mkt_market_observation_add', { p }),
  removeObservation: (id: string, removed: boolean) => call('app_mkt_market_observation_remove', { p_id: id, p_removed: removed }),
  /** Asks the agent to look: on reading (at most hourly per client) or now (force). */
  scan: (clientId: string | null, force = false) => call<{ looked: number; found: number }>('app_mkt_market_scan', { p_client: clientId, p_force: force }),
  opportunities: (clientId: string | null, status: OpportunityStatus) =>
    call<OpportunityList>('app_mkt_market_opportunities', { p_client: clientId, p_status: status }),
  addOpportunity: (p: Record<string, unknown>) => call<Opportunity>('app_mkt_market_opportunity_add', { p }),
  dismissOpportunity: (id: string, dismissed: boolean, note?: string | null) =>
    call<Opportunity>('app_mkt_market_opportunity_dismiss', { p_id: id, p_dismissed: dismissed, p_note: note ?? null }),
  approveOpportunity: (id: string, p: { proposal?: Proposal; project_id?: string | null; plan_id?: string | null; note?: string | null }) =>
    call<Opportunity>('app_mkt_market_opportunity_approve', { p_id: id, p }),
  saveSettings: (clientId: string, p: Partial<MarketSettings>) => call<MarketSettings>('app_mkt_market_settings_save', { p_client: clientId, p }),
  sources: () => call<MarketSource[]>('app_mkt_market_sources'),
  indicators: (city: string | null, district: string | null) =>
    call<IndicatorList>('app_mkt_market_indicators', { p_city: city, p_district: district }),
  addIndicators: (rows: IndicatorInput[], sourceKey: string, sourceUrl: string | null) =>
    call<{ batch_id: string; added: number }>('app_mkt_market_indicators_add', { p_rows: rows, p_source_key: sourceKey, p_source_url: sourceUrl }),
  removeIndicators: (id: string, batch: boolean, removed: boolean) =>
    call<{ changed: number }>('app_mkt_market_indicators_remove', { p_id: id, p_batch: batch, p_removed: removed }),
};

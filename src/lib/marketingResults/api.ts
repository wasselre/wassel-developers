/**
 * Marketing «النتائج» (docs/marketing/results.md): the database functions of 20261220900000_marketing_results.sql.
 * Every number and every access check comes from the database; these calls only carry what a person chose. A number
 * the database does not know arrives as null with its status, and stays unknown on screen: never zero.
 */
import { supabase } from '@/lib/supabase';

export type ResultsModel = 'first' | 'last';
/** period: what happened in the period. cohort: the clients who arrived in it, followed through to today. */
export type ResultsBasis = 'period' | 'cohort';
export type ResultsGroup = 'campaign' | 'source' | 'project' | 'month';
export type SpendStatus = 'known' | 'partial' | 'unknown' | 'none';
export type ValueStatus = 'known' | 'partial' | 'unknown';
export type RoasStatus = 'known' | 'at_least' | 'unknown';
export type CoverageState = 'covered' | 'outside_import' | 'never_imported';

export interface ResultsLine {
  /** A campaign id, `meta:<id>`, a source key, a project id, a month (YYYY-MM), `none` or `total`. */
  key: string;
  label?: string | null;
  interested: number;
  visits: number;
  bookings: number;
  cancelled: number;
  sales: number;
  /** Null when no sale's price is known. */
  sales_value: number | null;
  value_status: ValueStatus;
  value_unknown: number;
  /** Null when unknown; with `partial` it is the part that is known. */
  spend: number | null;
  spend_status: SpendStatus;
  cost_per_booking: number | null;
  cost_per_sale: number | null;
  roas: number | null;
  roas_status: RoasStatus;
}

export interface ResultsCoverage {
  state: CoverageState;
  covered_from: string | null;
  covered_to: string | null;
  last_success_at: string | null;
}

export interface ResultsReport {
  from: string;
  to: string;
  model: ResultsModel;
  basis: ResultsBasis;
  group: ResultsGroup;
  client: string | null;
  project: string | null;
  currency: string | null;
  coverage: ResultsCoverage;
  totals: ResultsLine;
  rows: ResultsLine[];
  previous: { from: string; to: string; totals: ResultsLine; rows: ResultsLine[] } | null;
}

export interface ResultsQuery {
  from: string;
  to: string;
  model?: ResultsModel;
  basis?: ResultsBasis;
  group?: ResultsGroup;
  /** A marketing client, or null for every client the person sees. */
  client?: string | null;
  project?: string | null;
  compare?: boolean;
}

export interface SourcePair { first: string; last: string; clients: number; changed_campaign: number }
export interface SourcesReport {
  from: string;
  to: string;
  currency: string | null;
  coverage: ResultsCoverage;
  first: ResultsLine[];
  last: ResultsLine[];
  totals: ResultsLine;
  pairs: SourcePair[];
}

export type JourneyStep = 'interest' | 'visit' | 'booking' | 'sale';
export interface ClientLabel { name: string | null; masked: boolean; code: string }
export interface JourneyLine {
  client_id: string;
  label: ClientLabel;
  added_at: string;
  first: string;
  first_campaign: string | null;
  last: string;
  last_campaign: string | null;
  project: string | null;
  reached: JourneyStep;
  days_to_sale: number | null;
  value: number | null;
}
export interface JourneyPattern { first: string; reached: JourneyStep; clients: number; median_days_to_sale: number | null }
export interface JourneysReport {
  from: string;
  to: string;
  step: 'any' | 'visit' | 'booking' | 'sale';
  total: number;
  limit: number;
  offset: number;
  journeys: JourneyLine[];
  patterns: JourneyPattern[];
}
export interface JourneysQuery {
  from: string;
  to: string;
  client?: string | null;
  project?: string | null;
  step?: JourneysReport['step'];
  limit?: number;
  offset?: number;
}

export type JourneyEventKind = 'ad_arrival' | 'touch' | 'added' | 'visit' | 'booking' | 'sale';
export interface JourneyEvent {
  at: string | null;
  kind: JourneyEventKind;
  channel?: string | null;
  source?: string | null;
  touch_type?: 'first' | 'last' | null;
  campaign_id?: string | null;
  campaign?: string | null;
  note?: string | null;
  ad?: string | null;
  new_client?: boolean | null;
  how?: string | null;
  answer?: string | null;
  project?: string | null;
  number?: string | null;
  status?: string | null;
  time_known?: boolean;
  value?: number | null;
}
export interface ClientJourney {
  client_id: string;
  label: ClientLabel;
  added_at: string;
  first: string;
  last: string;
  /** The person may open the client in Sales. */
  can_open: boolean;
  steps: JourneyEvent[];
}

export type ReportAudience = 'management' | 'client';
export type ReportScope = 'client' | 'all_clients';
export type ReportPeriod = 'last_7' | 'last_30' | 'this_month' | 'last_month' | 'last_quarter' | 'custom';
export type ReportSection = 'summary' | 'funnel' | 'campaigns' | 'sources' | 'projects' | 'journeys';
export const REPORT_SECTIONS: ReportSection[] = ['summary', 'funnel', 'campaigns', 'sources', 'projects', 'journeys'];
export type IssueStatus = 'waiting' | 'issued' | 'withdrawn';

export interface ReportIssueSummary { id: string; from: string; to: string; status: IssueStatus; returned?: boolean; made_at: string; issued_at: string | null }
export interface ResultsReportDef {
  id: string;
  name: string;
  audience: ReportAudience;
  scope: ReportScope;
  period: ReportPeriod;
  model: ResultsModel;
  basis: ResultsBasis;
  project_id: string | null;
  sections: ReportSection[];
  intro: string | null;
  client_id: string;
  identity_id: string;
  updated_at: string;
  archived_at: string | null;
  issues: ReportIssueSummary[];
}
export interface ReportsList { can_manage: boolean; reports: ResultsReportDef[] }
export interface ReportSave {
  id?: string;
  name?: string;
  audience?: ReportAudience;
  scope?: ReportScope;
  period?: ReportPeriod;
  model?: ResultsModel;
  basis?: ResultsBasis;
  project_id?: string | null;
  sections?: ReportSection[];
  intro?: string | null;
  client_id?: string | null;
  archived?: boolean;
}
export interface ApprovalStep {
  who: 'role' | 'person' | 'client';
  role_id?: string | null;
  user_id?: string | null;
  label?: string | null;
  step_no: number;
  decision: 'approved' | 'changes' | null;
  decided_at: string | null;
  note: string | null;
}
export interface ApprovalState { round: number; next_step: number | null; done: boolean; can_decide: boolean; steps: ApprovalStep[] }
export interface ReportIssue {
  id: string;
  report: ResultsReportDef;
  from: string;
  to: string;
  numbers: {
    campaigns: ResultsReport;
    projects: ResultsReport | null;
    months: ResultsReport;
    sources: SourcesReport | null;
    journeys: JourneyPattern[] | null;
    report: {
      name: string; audience: ReportAudience; scope: ReportScope; sections: ReportSection[]; intro: string | null;
      client: { id: string; is_default: boolean; name_ar: string | null; name_en: string | null } | null;
      project: string | null;
    };
  };
  note: string | null;
  status: IssueStatus;
  /** Withdrawn because the client asked for changes, not by a person's own withdrawal. */
  returned?: boolean;
  made_at: string;
  issued_at: string | null;
  withdrawn_at: string | null;
  made_by: string | null;
  approval: ApprovalState | null;
  changes_asked?: { note: string | null; at: string; by: string | null } | null;
  can_manage: boolean;
}

export interface ProjectMarketing {
  project_id: string;
  visible: boolean;
  name?: string | null;
  client?: { id: string; is_default: boolean; name_ar: string | null; name_en: string | null } | null;
  publishing?: { publish_as: string } | null;
  demand?: { months: { month: string; interested: number }[]; sources_90_days: { key: string; clients: number }[] };
  campaigns?: { id: string; name: string; status: string | null; kind: string | null; starts_on: string | null; ends_on: string | null; budget_total: number | null; archived: boolean }[];
  results?: { last_90_days: ResultsReport } | null;
  facts?: ProjectFacts | null;
  plan?: ProjectBrief | null;
  competition?: ProjectBrief | null;
  /** The project's units as the shared unit reads them (sale part of app_unit_parts); only with the facts. */
  units?: { total: number; available: number; open: number; requested: number } | null;
  can?: { results: boolean; facts: boolean; plans: boolean; market: boolean; campaigns: boolean };
  /** Whether Plans and Market watch answered (their summary is installed and did not fail); null then means «none». */
  read?: { plan: boolean; competition: boolean };
}

/** The facts marketing quotes, live from the project, and whether they were approved as they stand. */
export interface ProjectFacts {
  quotable: Record<string, unknown>;
  counts: { available_units?: unknown; unit_count?: unknown } | null;
  approved_version: number | null;
  approved_at: string | null;
  current: boolean;
}

/** A short summary another Marketing area gives for a project (its plan, its competitor comparison). */
export interface ProjectBrief {
  title_ar?: string | null; title_en?: string | null;
  status_ar?: string | null; status_en?: string | null;
  /** `kind` says how to show the value: money (SAR), count, percent, period («YYYY-MM-DD/YYYY-MM-DD») or text. */
  items: { label_ar: string; label_en: string; kind?: 'money' | 'count' | 'percent' | 'period' | 'text' | null; value: string | number | null; as_of?: string | null }[];
  link?: string | null;
}

export interface SourceSettings { required: boolean; ask_campaign: boolean; can_change: boolean; updated_at: string | null }
export interface SourceCampaign { id: string; name: string; kind: string | null; project_id: string | null }

const db = () => { if (!supabase) throw new Error('Supabase is not configured'); return supabase; };
async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db().rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}
const clean = <T extends object>(value: T) => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined));

export interface MarketingResultsApi {
  results: (q: ResultsQuery) => Promise<ResultsReport>;
  sources: (q: ResultsQuery) => Promise<SourcesReport>;
  journeys: (q: JourneysQuery) => Promise<JourneysReport>;
  clientJourney: (clientId: string) => Promise<ClientJourney>;
  reports: (client: string | null) => Promise<ReportsList>;
  saveReport: (p: ReportSave) => Promise<ResultsReportDef>;
  issueReport: (reportId: string, p?: { from?: string; to?: string; note?: string }) => Promise<ReportIssue>;
  issue: (issueId: string) => Promise<ReportIssue>;
  issueAct: (issueId: string, action: 'note' | 'issue' | 'withdraw', note?: string | null) => Promise<ReportIssue>;
  decide: (issueId: string, decision: 'approved' | 'changes', note?: string | null) => Promise<void>;
  projectMarketing: (projectId: string) => Promise<ProjectMarketing>;
  sourceSettings: () => Promise<SourceSettings>;
  saveSourceSettings: (p: Partial<Pick<SourceSettings, 'required' | 'ask_campaign'>>) => Promise<SourceSettings>;
  sourceCampaigns: () => Promise<SourceCampaign[]>;
  setSourceCampaign: (clientId: string, campaignId: string) => Promise<void>;
}

export const marketingResultsApi: MarketingResultsApi = {
  results: (q) => call('app_mkt_results', { p: clean(q) }),
  sources: (q) => call('app_mkt_sources', { p: clean(q) }),
  journeys: (q) => call('app_mkt_journeys', { p: clean(q) }),
  clientJourney: (clientId) => call('app_mkt_client_journey', { p_client: clientId }),
  reports: (client) => call('app_mkt_reports_list', { p_client: client }),
  saveReport: (p) => call('app_mkt_report_save', { p: clean(p) }),
  issueReport: (reportId, p = {}) => call('app_mkt_report_issue', { p_report: reportId, p: clean(p) }),
  issue: (issueId) => call('app_mkt_report_issue_get', { p_issue: issueId }),
  issueAct: (issueId, action, note = null) => call('app_mkt_report_issue_act', { p_issue: issueId, p_action: action, p_note: note }),
  decide: async (issueId, decision, note = null) => {
    await call('app_mkt_approval_decide', { p_subject: 'report', p_id: issueId, p_decision: decision, p_note: note });
  },
  projectMarketing: (projectId) => call('app_mkt_project_marketing', { p_project: projectId }),
  sourceSettings: () => call('app_sales_source_settings'),
  saveSourceSettings: (p) => call('app_sales_source_settings_save', { p }),
  sourceCampaigns: () => call('app_sales_source_campaigns'),
  setSourceCampaign: async (clientId, campaignId) => { await call('app_sales_source_campaign_set', { p_client: clientId, p_campaign: campaignId }); },
};

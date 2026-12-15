/**
 * Marketing «الحملات» (docs/marketing/campaigns.md): the database functions of 20261220100000_marketing_campaigns.sql.
 * Every check lives in the database; these calls only carry what a person chose. Readers take the marketing client
 * chosen in the picker (useMarketingClient().clientId; null means every client the person sees).
 */
import { supabase } from '@/lib/supabase';

export type Platform = 'meta' | 'google_ads' | 'tiktok' | 'snapchat' | 'linkedin' | 'x';
export const PLATFORMS: readonly Platform[] = ['meta', 'google_ads', 'tiktok', 'snapchat', 'linkedin', 'x'];
export type OfflineMedium = 'billboard' | 'exhibition' | 'brochure' | 'sms' | 'print' | 'radio' | 'event' | 'other';
export const OFFLINE_MEDIA: readonly OfflineMedium[] = ['billboard', 'exhibition', 'brochure', 'sms', 'print', 'radio', 'event', 'other'];
export type CampaignStatus = 'planning' | 'active' | 'paused' | 'done' | 'cancelled';
export type SpendStatus = 'known' | 'partial' | 'unknown' | 'none';

export interface Spend {
  /** Per platform (and "offline" for recorded costs). spend is null when not known. */
  platforms: Record<string, { spend: number | null; status: SpendStatus }>;
  /** null when any part is unknown: never shown as zero. */
  total: number | null;
  known_part: number | null;
  status: SpendStatus;
}

export interface Funnel {
  interested: number; visits: number; bookings: number; sales: number;
  /** null when a sale has no price recorded. */
  value: number | null; value_known_part: number | null; value_missing: number; open_bookings: number;
}

export interface Measures {
  cost_per_interested: number | null; cost_per_visit: number | null; cost_per_booking: number | null; cost_per_sale: number | null;
  /** Value of sales over spend; not profit. */
  roas: number | null;
}

export interface CampaignRow {
  id: string; ref: string | null; name: string; kind: 'paid' | 'offline'; status: CampaignStatus; origin: 'person' | 'agent';
  platforms: Platform[]; offline_medium: OfflineMedium | null; objective: string; goal: string | null;
  project_id: string | null; project_name: string | null; mkt_client_id: string; mkt_identity_id: string | null; mkt_plan_id: string | null;
  starts_on: string | null; ends_on: string | null; budget_planned: number | null; budget_approved: number | null;
  agent_state: 'off' | 'on' | 'stopped'; agent_limits: AgentLimits; archived: boolean; meta_campaign_ids: string[];
  proposal: { id: string; status: 'proposed' | 'approved'; created_at: string } | null;
  budget_request: { id: string; amount: number; kind: 'initial' | 'increase'; source: string } | null;
  waiting_actions: number;
  spend: Spend; spent_to_date: Spend; funnel: Partial<Funnel>; measures: Measures;
}

export interface AgentLimits {
  max_total?: number; shift_pct?: number; pause_cost_per_visit?: number | null; pause_after_visits?: number; stop_units_left?: number | null;
}

export interface Coverage { state: 'covered' | 'outside_import' | 'never_imported'; [k: string]: unknown }

/** Where the client's spend approval stands in the shared approvals list (Home). NULL: no client approval is asked.
 *  unopened: the list exists but refused to open it; nothing can be approved until the request is withdrawn and asked again. */
export type ApprovalStatus = 'waiting' | 'approved' | 'changes' | 'rejected' | 'withdrawn' | 'unopened';

export interface Attention {
  kind: 'proposal' | 'budget_request' | 'action'; id?: string; campaign_id: string; campaign: string; at: string;
  amount?: number | null; action?: ActionKind; platform?: string | null; reason_ar?: string | null; reason_en?: string | null;
  /** proposal and budget_request: false while the client's spend approval is not complete. */
  path_done?: boolean; approval_status?: ApprovalStatus | null;
  /** action: 'proposed' waits for a decision; 'waiting' could not run yet and may be tried again. */
  status?: 'proposed' | 'waiting';
}

export interface CampaignsCan { manage: boolean; offline: boolean; agent_request: boolean; agent_approve: boolean; actions_decide: boolean; budget_plan: boolean }

export interface CampaignList {
  from: string; to: string; coverage: Coverage; currency: string | null;
  campaigns: CampaignRow[];
  totals: Partial<Funnel> & Measures & { spend: number | null; spend_known_part: number; spend_complete: boolean; budget_approved: number };
  attention: Attention[];
  can: CampaignsCan;
}

export type ActionKind = 'pause' | 'resume' | 'shift_budget' | 'raise_budget' | 'stop_campaign' | 'launch' | 'note';
export type ActionStatus = 'proposed' | 'approved' | 'waiting' | 'done' | 'failed' | 'refused' | 'cancelled';
export type WaitingFor = 'platform_changes_off' | 'spending_off' | 'launch_by_person' | 'not_supported_on_platform' | 'budget_approval' | 'no_platform_object';

export interface CampaignAction {
  id: string; kind: ActionKind; source: 'agent' | 'rule' | 'person'; mode: 'act' | 'suggest' | 'log'; status: ActionStatus;
  platform: string | null; target: Record<string, unknown>; reason_ar: string; reason_en: string; evidence: Record<string, unknown>;
  waiting_for: WaitingFor | null; rule_id: string | null; rule: string | null;
  created_at: string; decided_at: string | null; done_at: string | null; result: Record<string, unknown> | null; decided_by: string | null;
}

export interface CampaignLink {
  id: string; code: string; label: string; placement: string; destination: 'website' | 'whatsapp' | 'url';
  target_url: string | null; whatsapp_phone: string | null; whatsapp_text: string | null; active: boolean;
  hits: number; last_hit_at: string | null; hits_in_period: number; messages: number; interested: number;
  days: { day: string; hits: number }[];
}

export interface CampaignCost { id: string; day: string; amount: number; kind: 'media' | 'print' | 'production' | 'event' | 'sms' | 'other'; note: string | null; reference: string | null; by: string | null }

export interface BudgetRequest {
  id: string; amount: number; kind: 'initial' | 'increase'; source: 'person' | 'agent' | 'rule'; status: 'pending' | 'approved' | 'refused' | 'withdrawn';
  reason_ar: string | null; reason_en: string | null; requested_at: string; decided_at: string | null; decision_note: string | null;
  requested_by: string | null; decided_by: string | null;
  approval_status: ApprovalStatus | null; path_done: boolean;
  /** The person who asked, or a budget holder, may withdraw a pending request and ask again. */
  can_withdraw: boolean;
}

export interface ProposalPlatform { platform: Platform | 'reserve'; amount: number; share: number; reason_ar: string; reason_en: string; cost_per_visit_seen?: number | null }
export interface ProposalTier { budget: number; visits_low: number | null; visits_high: number | null; sales_low: number | null; sales_high: number | null; chosen: boolean }
export interface ProposalMessage { angle: string; title_ar: string; title_en: string; line_ar: string; line_en: string; platforms: Platform[] }

export interface ProposalPlan {
  engine: string; project_id: string; project_name: string | null;
  goal_kind: GoalKind; goal_count: number | null; goal_text: string | null;
  budget: number; starts_on: string; ends_on: string; weeks: number;
  inventory: { available_units: number | null; price: unknown; area: unknown; unit_types: unknown; sold_out: boolean | null };
  history: { campaigns: number; spend: number | null; visits: number | null; sales: number | null; cost_per_visit: number | null; visit_to_sale: number | null; per_platform: Record<string, number> };
  platforms: ProposalPlatform[]; connected: Platform[]; tiers: ProposalTier[];
  audiences: { ar: string; en: string; kind: string }[]; messages: ProposalMessage[];
  landing: { kind: 'website' | 'whatsapp'; ar: string; en: string };
  limits: AgentLimits;
  question: { expected_weekly_visits: number; current_weekly_visits: number; ar: string; en: string } | null;
  steps: { ar: string; en: string; detail: unknown }[];
  edited_by_person?: boolean;
}

export interface Proposal { id: string; status: 'proposed' | 'approved'; approval_status: ApprovalStatus | null; path_done: boolean; input: Record<string, unknown>; plan: ProposalPlan; feasibility: Record<string, unknown>; created_at: string; approved_at: string | null; versions: number }

export interface AdRow { meta_id: string; name: string; status: string | null; platform: 'meta'; spend: number | null; interested: number; visits: number; bookings: number; sales: number; cost_per_visit: number | null; paused_by_agent: boolean }

export interface CampaignDetailData {
  from: string; to: string; coverage: Coverage; currency: string | null;
  campaign: CampaignRow & { note: string | null; audience: string | null; offer: string | null; destination_url: string | null; spend_path_done: boolean };
  weeks: { week: string; visits: number }[];
  ads: AdRow[];
  platforms: Spend['platforms'];
  links: CampaignLink[];
  costs: CampaignCost[];
  actions: CampaignAction[];
  proposal: Proposal | null;
  budget_requests: BudgetRequest[];
  quality: { interested: number };
  /** The company's paired WhatsApp numbers, digits only, to point a code at. */
  whatsapp_lines: string[];
  can: CampaignsCan & { push: boolean };
}

export type GoalKind = 'sell_units' | 'visits' | 'waitlist' | 'awareness';

export interface BudgetView {
  from: string; to: string; coverage: Coverage; currency: string | null;
  totals: { approved: number | null; spend: number | null; spend_known_part: number | null; remaining: number | null; waiting: number };
  campaigns: Array<{ id: string; name: string; kind: 'paid' | 'offline'; status: CampaignStatus; platforms: Platform[]; project_id: string | null; project_name: string | null;
    mkt_plan_id: string | null; mkt_client_id: string; budget_planned: number | null; budget_approved: number | null; spend: Spend; spent_to_date: Spend;
    remaining: number | null; pending: number | null; proposal_budget: number | null }>;
  platforms: Record<string, { spend: number; complete: boolean }>;
  plans: { plan_id: string | null; plan_name: string | null; approved: number; spend: number; campaigns: number }[];
  projects: { project_id: string | null; project_name: string | null; approved: number; spend: number; campaigns: number }[];
  requests: Array<{ id: string; campaign_id: string; campaign: string; amount: number; kind: 'initial' | 'increase'; source: string; reason_ar: string | null; reason_en: string | null; requested_at: string; path_done: boolean; approval_status: ApprovalStatus | null }>;
  can: { budget_plan: boolean; export: boolean };
}

export interface RuleAction { id: string; kind: ActionKind; status: ActionStatus; mode: string; campaign_id: string | null; campaign: string | null; target: Record<string, unknown>; reason_ar: string; reason_en: string; waiting_for: WaitingFor | null; created_at: string; done_at: string | null }

/** The database's message, without its code prefix ("budget_request_open: …" → its key and text). */
export class CampaignError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new CampaignError('backend_unavailable', 'backend_unavailable');
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    const m = /^([a-z_]+)(?::\s*(.*))?$/s.exec(error.message ?? '');
    throw new CampaignError(m?.[1] ?? 'failed', m?.[2] || error.message || 'failed');
  }
  return data as T;
}

const scope = (client: string | null | undefined, p: Record<string, unknown> = {}) => (client ? { ...p, client } : p);

export interface ListFilter { from?: string; to?: string; project?: string; platform?: Platform | 'offline'; status?: 'running' | 'approval' | 'planning' | 'ended' | 'all'; kind?: string }

export const campaignsApi = {
  list: (client: string | null, f: ListFilter = {}) => call<CampaignList>('app_mkt_campaigns', { p: scope(client, { ...f }) }),
  get: (id: string, period: { from?: string; to?: string } = {}) => call<CampaignDetailData>('app_mkt_campaign', { p_id: id, p: period }),
  save: (p: Record<string, unknown>) => call<{ id: string }>('app_mkt_campaign_save', { p }),
  propose: (p: Record<string, unknown>) => call<{ campaign_id: string; proposal_id: string }>('app_mkt_campaign_propose', { p }),
  editProposal: (campaignId: string, plan: Partial<ProposalPlan>) => call<{ proposal_id: string }>('app_mkt_campaign_proposal_edit', { p_campaign: campaignId, p_plan: plan }),
  decideProposal: (campaignId: string, decision: 'approve' | 'discard') => call<{ status: string }>('app_mkt_campaign_proposal_decide', { p: { campaign_id: campaignId, decision } }),
  setAgent: (campaignId: string, state: 'on' | 'stopped', limits?: AgentLimits) =>
    call<{ state: string; limits: AgentLimits }>('app_mkt_campaign_agent_set', { p: { campaign_id: campaignId, state, ...(limits ? { limits } : {}) } }),
  decideAction: (id: string, decision: 'approve' | 'refuse' | 'done') => call<{ status: string }>('app_mkt_campaign_action_decide', { p: { id, decision } }),
  requestBudget: (campaignId: string, amount: number, reason?: string) => call<{ id: string }>('app_mkt_campaign_budget_request', { p: { campaign_id: campaignId, amount, reason } }),
  decideBudget: (id: string, decision: 'approve' | 'refuse', note?: string) => call<{ id: string; status: string }>('app_mkt_campaign_budget_decide', { p: { id, decision, note } }),
  withdrawBudget: (id: string) => call<{ id: string; status: string }>('app_mkt_campaign_budget_withdraw', { p: { id } }),
  saveCost: (p: { campaign_id: string; amount: number; kind: CampaignCost['kind']; day?: string; note?: string; reference?: string }) => call<{ id: string }>('app_mkt_campaign_cost_save', { p }),
  deleteCost: (id: string) => call<{ deleted: boolean }>('app_mkt_campaign_cost_save', { p: { id, delete: 'true' } }),
  saveLink: (p: Record<string, unknown>) => call<{ id: string; code: string }>('app_mkt_campaign_link_save', { p }),
  budget: (client: string | null, f: { from?: string; to?: string; project?: string; platform?: string } = {}) => call<BudgetView>('app_mkt_budget', { p: scope(client, f) }),
  rules: (client: string | null) => call<Record<string, unknown> & { rules: Array<Record<string, unknown>>; campaigns: { id: string; name: string; mkt_client_id: string }[]; can_act: boolean }>('app_mkt_rules_view', { p_action: 'rules', p: scope(client) }),
  rule: (id: string) => call<Record<string, unknown> & { actions: RuleAction[]; can_act: boolean }>('app_mkt_rules_view', { p_action: 'rule', p: { id } }),
  ruleAct: (action: 'rule_save' | 'rule_enable' | 'rule_disable' | 'rule_archive' | 'rule_check', p: Record<string, unknown>) =>
    call<Record<string, unknown>>('app_mkt_rules_act', { p_action: action, p }),
};
export type CampaignsApi = typeof campaignsApi;

/** The public address printed on a billboard or stand. */
export const campaignLinkUrl = (code: string, origin = typeof window === 'undefined' ? '' : window.location.origin) => `${origin}/c/${code}`;

/**
 * Marketing plans, approvals and the agent's log (docs/marketing/plans.md, docs/marketing/home.md): the database
 * functions of 20261220400000_marketing_plans_home.sql. Every check lives in the database; these calls only carry what a
 * person chose, and every read names the marketing client it is for (null: every client the person sees).
 */
import { supabase } from '@/lib/supabase';

export type PlanKind = 'annual' | 'launch' | 'seasonal' | 'monthly';
export type PlanStatus = 'draft' | 'pending' | 'approved' | 'changes' | 'archived';
export type ItemKind = 'post' | 'campaign' | 'event' | 'shoot' | 'series' | 'other';
export type ItemStatus = 'idea' | 'planned' | 'doing' | 'done' | 'cancelled';

export interface PlanGoal {
  /** What the plan is for, in the person's words. */
  text?: string;
  /** Reservations, visits or leads the plan aims at; left out when nobody set it. */
  reservations?: number | null;
  visits?: number | null;
  leads?: number | null;
}
export interface PlanTheme { theme: string; how_often?: string; about?: string }

export interface PlanSummary {
  id: string;
  kind: PlanKind;
  name: string | null;
  status: PlanStatus;
  starts_on: string;
  ends_on: string;
  /** A monthly plan's first day. */
  month: string | null;
  parent_id: string | null;
  project_id: string | null;
  project_ids: string[];
  project_name: string | null;
  goal: PlanGoal;
  budget: number | null;
  idea: string | null;
  /** Posts a week per platform. */
  cadence: Record<string, number>;
  themes: PlanTheme[];
  version: number;
  approved_version: number | null;
  drafted_by_agent: boolean;
  mkt_client_id: string;
  mkt_identity_id: string | null;
  created_at: string;
  updated_at: string;
  approved_at: string | null;
  archived_at: string | null;
  /** Its campaigns' budgets and its own lines' budgets, each counted once. */
  committed: number;
  /** An annual plan: what the plans under it take (their budget, else what their work costs). */
  allocated: number | null;
  /** Its campaigns with no budget yet, left out of committed. */
  unpriced?: number;
  /** What its campaigns spent; null when nothing was recorded (never a false zero). */
  spent: number | null;
  counts: { posts: number; campaigns: number; items: number };
  request: { id: string; status: RequestStatus; requested_at: string } | null;
}

export type WarningKind = 'date_clash' | 'launch_overlap' | 'over_parent' | 'over_plan' | 'shares_over' | 'item_outside' | 'posts_outside' | 'outside_parent';
export interface PlanWarning {
  kind: WarningKind;
  plan_id: string;
  other_id?: string;
  client_id: string;
  plan_name: string | null;
  other_name?: string | null;
  month?: string | null;
  project_id?: string | null;
  date?: string;
  other_from?: string;
  other_to?: string;
  /** The agent's suggested new start (date_clash). */
  suggested?: string;
  budget?: number;
  used?: number;
  item_id?: string;
  campaign_id?: string;
  /** posts_outside: how many of the plan's posts are dated outside it. */
  count?: number;
  item_title?: string;
  from?: string;
  to?: string;
}

export type ChangeKind = 'created' | 'edited' | 'sent' | 'approved' | 'changes' | 'rejected' | 'archived' | 'suggested' | 'moved' | 'gathered' | 'market_suggestion';
export interface PlanChange {
  id: string;
  plan_id?: string;
  plan_kind?: PlanKind;
  plan_name?: string | null;
  month?: string | null;
  version: number;
  kind: ChangeKind;
  /** A code: «dates,budget», «dates:14», «posts:6», «agent_draft», «from_batches»… (changeText reads it). */
  summary: string;
  reason: string | null;
  by_agent: boolean;
  by_name: string | null;
  by_name_en: string | null;
  at: string;
  has_snapshot?: boolean;
}

export interface PlanCan { manage: boolean; budget: boolean; suggest: boolean; approve: boolean }

export interface PlansList {
  from: string;
  to: string;
  plans: PlanSummary[];
  warnings: PlanWarning[];
  changes: PlanChange[];
  can: PlanCan;
}

export interface PlanStage {
  id: string; plan_id: string; ord: number; name: string; starts_on: string; ends_on: string;
  purpose: string | null; budget: number | null;
}
export interface PlanShare {
  id: string; plan_id: string; project_id: string | null; project_name: string | null; role: string | null; budget: number | null;
}
export interface PlanItem {
  id: string;
  plan_id: string;
  stage_id: string | null;
  kind: ItemKind;
  title: string;
  starts_on: string | null;
  ends_on: string | null;
  channels: string[];
  budget: number | null;
  spent: number | null;
  status: ItemStatus;
  project_id: string | null;
  content_id: string | null;
  campaign_id: string | null;
  note: string | null;
  linked_title: string | null;
  linked_status: string | null;
  /** Gathered into a monthly plan: the plan it belongs to. */
  plan_kind?: PlanKind;
  plan_name?: string | null;
  plan_month?: string | null;
}
export interface PlanPost {
  id: string; title: string; at: string | null; project_id: string | null; platforms: string[];
  plan_id?: string | null; plan_kind?: PlanKind | null; plan_name?: string | null; plan_month?: string | null; purpose?: string;
}
export interface PlanCampaign {
  id: string; name: string; starts_on: string | null; ends_on: string | null; budget: number | null; status: string;
  project_id: string | null; spent?: number | null;
  plan_id?: string | null; plan_kind?: PlanKind | null; plan_name?: string | null; plan_month?: string | null;
  /** The part of its budget that falls in the month, by its days. */
  month_share?: number | null;
}
export interface PlanBatch { id: string; name: string; starts_on: string; ends_on: string; created_at: string }

export interface PlanFile extends PlanSummary {
  stages: PlanStage[];
  shares: PlanShare[];
  items: PlanItem[];
  posts: PlanPost[];
  campaigns: PlanCampaign[];
  children: PlanSummary[];
  parent: { id: string; name: string | null; budget: number | null } | null;
  changes: PlanChange[];
  warnings: PlanWarning[];
  /** A monthly plan: the month's work from every plan of its client. */
  gathered: {
    items: PlanItem[];
    posts: PlanPost[];
    campaigns: PlanCampaign[];
    spent: number | null;
    published: Record<string, number>;
  } | null;
  batches: PlanBatch[];
  can: PlanCan;
}

export interface PlanVersion { version: number; kind: ChangeKind; at: string; snapshot: PlanFile }

export type RequestSubject = 'plan' | 'content' | 'publishing' | 'spend' | 'report';
export type RequestStatus = 'waiting' | 'approved' | 'changes' | 'rejected' | 'withdrawn' | 'returned';
export interface RequestStep {
  who: 'role' | 'person' | 'client';
  name: string | null;
  name_en: string | null;
  decision?: string | null;
  decided_by_name?: string | null;
  decided_at?: string | null;
}
export interface ApprovalRequest {
  id: string;
  subject: RequestSubject;
  subject_id: string;
  title: string;
  summary: string | null;
  /** What is approved, line by line, and what is not. */
  scope: string[];
  excludes: string[];
  reason: string | null;
  amount: number | null;
  project_id: string | null;
  project_name: string | null;
  link: string | null;
  status: RequestStatus;
  by_agent: boolean;
  requested_by: string | null;
  requested_by_name: string | null;
  requested_by_name_en: string | null;
  requested_at: string;
  decided_by: string | null;
  decided_by_name: string | null;
  decided_by_name_en: string | null;
  decided_at: string | null;
  decision_note: string | null;
  mkt_client_id: string;
  state: { path: boolean; steps: RequestStep[]; next_step?: number | null; round?: number; key?: string; can_decide: boolean };
  plan: { kind: PlanKind; name: string | null; month: string | null; version: number; budget: number | null; starts_on: string; ends_on: string } | null;
}
export interface ApprovalsInbox { waiting: ApprovalRequest[]; decided: ApprovalRequest[]; me: string }

export type AgentArea = 'plans' | 'presence' | 'studio' | 'market' | 'campaigns' | 'engagement' | 'results';
export type AgentOutcome = 'done' | 'proposed' | 'held' | 'failed';
export interface AgentEntry {
  id: string;
  area: AgentArea;
  outcome: AgentOutcome;
  summary_ar: string;
  summary_en: string;
  reason_ar: string | null;
  reason_en: string | null;
  subject: string | null;
  subject_id: string | null;
  project_id: string | null;
  project_name: string | null;
  request_id: string | null;
  request_status: RequestStatus | null;
  link: string | null;
  at: string;
  mkt_client_id: string;
}
export interface AgentLog { entries: AgentEntry[]; since_yesterday: number }

export interface PlanInput {
  id?: string;
  kind?: PlanKind;
  name?: string | null;
  starts_on?: string;
  ends_on?: string;
  month?: string;
  parent_id?: string | null;
  project_id?: string | null;
  project_ids?: string[];
  goal?: PlanGoal;
  budget?: number | null;
  idea?: string | null;
  cadence?: Record<string, number>;
  themes?: PlanTheme[];
  client_id?: string | null;
  reason?: string | null;
}
export interface StageInput { id?: string; plan_id?: string; ord?: number; name?: string; starts_on?: string; ends_on?: string; purpose?: string | null; budget?: number | null; delete?: boolean }
export interface ShareInput { plan_id: string; project_id: string | null; role?: string | null; budget?: number | null; delete?: boolean }
export interface ItemInput {
  id?: string; plan_id?: string; stage_id?: string | null; kind?: ItemKind; title?: string; starts_on?: string | null; ends_on?: string | null;
  channels?: string[]; budget?: number | null; status?: ItemStatus; project_id?: string | null; content_id?: string | null;
  campaign_id?: string | null; note?: string | null; move?: boolean; delete?: boolean;
}

type Rpc = (fn: string, args?: Record<string, unknown>) => Promise<unknown>;
let previewRpc: Rpc | null = null;
/** DEV previews only (src/dev/screens/mktplans): answers these calls with synthetic data. Never set in the app. */
export function setPlansPreviewRpc(rpc: Rpc) { if (import.meta.env.DEV) previewRpc = rpc; }

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  if (previewRpc) return previewRpc(fn, args) as Promise<T>;
  if (!supabase) throw new Error('backend_unavailable');
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return data as T;
}

export const plansApi = {
  list: (q: { client: string | null; from?: string | null; to?: string | null; project?: string | null; archived?: boolean }) =>
    call<PlansList>('app_mkt_plans_list', { p_client: q.client, p_from: q.from ?? null, p_to: q.to ?? null, p_project: q.project ?? null, p_archived: q.archived ?? false }),
  file: (id: string) => call<PlanFile>('app_mkt_plan_file', { p_id: id }),
  version: (changeId: string) => call<PlanVersion>('app_mkt_plan_version', { p_change: changeId }),
  save: (p: PlanInput) => call<PlanSummary>('app_mkt_plan_save', { p }),
  move: (id: string, startsOn: string, reason?: string | null) => call<PlanSummary>('app_mkt_plan_move', { p_id: id, p_starts_on: startsOn, p_reason: reason ?? null }),
  archive: (id: string, reason?: string | null) => call<PlanSummary>('app_mkt_plan_archive', { p_id: id, p_reason: reason ?? null }),
  saveStage: (p: StageInput) => call<unknown>('app_mkt_plan_stage_save', { p }),
  saveShare: (p: ShareInput) => call<unknown>('app_mkt_plan_share_save', { p }),
  saveItem: (p: ItemInput) => call<unknown>('app_mkt_plan_item_save', { p }),
  attach: (p: { plan_id: string; content_ids?: string[]; batch_id?: string; move?: boolean; detach?: boolean }) => call<{ attached?: number; detached?: number }>('app_mkt_plan_attach', { p }),
  send: (id: string, note?: string | null) => call<ApprovalRequest>('app_mkt_plan_send', { p_id: id, p_note: note ?? null }),
  suggest: (p: PlanInput) => call<PlanFile>('app_mkt_plan_suggest', { p }),
  /** Of these projects, the ones that belong to the client. */
  clientProjects: (client: string, projects: string[]) => call<string[]>('app_mkt_plan_client_projects', { p_client: client, p_projects: projects }),
};

export const approvalsApi = {
  inbox: (client: string | null) => call<ApprovalsInbox>('app_mkt_approvals_inbox', { p_client: client }),
  decide: (id: string, decision: 'approved' | 'changes' | 'rejected', note?: string | null) =>
    call<ApprovalRequest>('app_mkt_approval_request_decide', { p_id: id, p_decision: decision, p_note: note ?? null }),
  withdraw: (id: string) => call<ApprovalRequest>('app_mkt_approval_request_withdraw', { p_id: id }),
};

/** Work sent back to the signed-in person with a note (a turned-down request, a report returned with changes). */
export interface ReturnedItem { id: string; title_ar: string; title_en: string | null; note: string | null; url: string | null; at: string }

export const returnedApi = {
  mine: () => call<ReturnedItem[]>('app_mkt_returned_mine', {}),
  done: (id: string) => call<{ ok: true }>('app_mkt_returned_done', { p_id: id }),
};

export const agentLogApi = {
  list: (q: { client: string | null; project?: string | null; area?: AgentArea | null; before?: string | null; limit?: number }) =>
    call<AgentLog>('app_mkt_agent_log_list', { p_client: q.client, p_area: q.area ?? null, p_before: q.before ?? null, p_limit: q.limit ?? 30,
      ...(q.project ? { p_project: q.project } : {}) }),
};

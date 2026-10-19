/**
 * Customers who come from an ad (docs/ad-attribution.md, migration
 * 20261019180000): each ad's ManyChat tag linked to its Meta ad, the arrivals
 * the app recorded, and the sales results per ad. The database decides
 * everything; this module loads, saves and labels.
 */
import { supabase } from '@/lib/supabase';
import { dashboardsApi, type CardResult, type CardSpec } from '@/lib/dashboards/client';

export type AdLeadOutcome = 'task_created' | 'task_updated' | 'recently_called' | 'capture_off' | 'no_evidence' | 'no_client'
  | 'test_number' | 'ignored' | 'error';

export interface AdLink {
  id: string; tag_id: string; tag_name: string | null; meta_ad_id: string; label: string; active: boolean;
  project_id: string | null; project_name: string | null; campaign_id: string | null; campaign_name: string | null;
  /** The ad as the app holds it (mos_execution_ads with this Meta ad ID), if it does. */
  ad_row_id: string | null; ad_name: string | null; ad_set_name: string | null; in_app: boolean;
  updated_at: string; leads: number; contacts: number; new_clients: number; tasks: number; last_at: string | null;
}
export interface AdLinks { can_manage: boolean; links: AdLink[] }
export interface AdLeadRow {
  id: string; event_at: string; received_at: string; source: 'manychat_request' | 'mirror'; outcome: AdLeadOutcome; detail: string | null;
  label: string | null; meta_ad_id: string | null; new_client: boolean; client_id: string | null; client_name: string | null; phone: string | null;
  task_id: string | null; task_status: string | null; task_result: string | null; task_rep: string | null;
}
export interface AdLinkInput {
  id?: string; tag_id: string; tag_name?: string | null; meta_ad_id: string; label: string;
  campaign_id?: string | null; project_id?: string | null; active?: boolean;
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Backend is not configured.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** The funnel steps of a group of clients, as the Sales dashboards count them. */
export const FUNNEL_STEPS = ['1_in_group', '2_contacted', '3_reached', '4_interested', '5_booked', '6_visited', '7_reserved'] as const;
export type FunnelStep = (typeof FUNNEL_STEPS)[number];

export function adFunnelCard(group: { ad_tag_ids?: string[]; campaign_ids?: string[] }, from: string): CardSpec {
  return { id: 'ad-funnel', title: 'Ad funnel', group: { kind: 'ads', ...group }, period: { preset: 'custom', from },
    measure: 'funnel', breakdown: 'none', view: 'funnel' };
}

export const adAttributionApi = {
  links: (from?: string | null, to?: string | null) => rpc<AdLinks>('alk_ad_tags_list', { p_from: from ?? null, p_to: to ?? null }),
  save: (link: AdLinkInput) => rpc<AdLink>('alk_ad_tags_save', { p: link }),
  recent: (opts: { tagId?: string | null; campaignId?: string | null; limit?: number } = {}) =>
    rpc<AdLeadRow[]>('alk_ad_leads_recent', { p_tag: opts.tagId ?? null, p_campaign: opts.campaignId ?? null, p_limit: opts.limit ?? 100 }),
  /** Clients from these ads (or this campaign's ads) since `from`, step by step. */
  funnel: async (group: { ad_tag_ids?: string[]; campaign_ids?: string[] }, from: string): Promise<Record<FunnelStep, number>> => {
    const r: CardResult = await dashboardsApi.card(adFunnelCard(group, from));
    return Object.fromEntries(FUNNEL_STEPS.map((k) => [k, r.rows.find((x) => x.key === k)?.clients ?? 0])) as Record<FunnelStep, number>;
  },
};
export type AdAttributionApi = typeof adAttributionApi;

const STEP_LABEL: Record<FunnelStep, [string, string]> = {
  '1_in_group': ['Leads', 'العملاء'],
  '2_contacted': ['Contacted', 'تم التواصل'],
  '3_reached': ['Reached', 'تم الوصول'],
  '4_interested': ['Interested', 'مهتم'],
  '5_booked': ['Booked', 'حجز موعد'],
  '6_visited': ['Visited', 'زار'],
  '7_reserved': ['Reserved', 'حجز وحدة'],
};
export const stepLabel = (k: FunnelStep, isAr: boolean) => STEP_LABEL[k][isAr ? 1 : 0];

const OUTCOME_LABEL: Record<AdLeadOutcome, [string, string]> = {
  task_created: ['Call task created', 'أُنشئت مهمة اتصال'],
  task_updated: ['Open call task brought forward', 'قُدّمت مهمة الاتصال المفتوحة'],
  recently_called: ['Answered call in the last hours — no task', 'رُدّ على مكالمة معه مؤخراً — لا مهمة'],
  capture_off: ['Recorded; tasks are off (Level Zero capture)', 'سُجّل؛ المهام متوقفة (الالتقاط)'],
  no_evidence: ['ManyChat does not show a linked ad tag', 'لا يظهر وسم إعلان مربوط في ManyChat'],
  no_client: ['No WhatsApp number — no client', 'لا رقم واتساب — لا عميل'],
  test_number: ['Test number — no task', 'رقم تجربة — لا مهمة'],
  ignored: ['Tagged «تجاهل» — no task', 'موسوم «تجاهل» — لا مهمة'],
  error: ['Error (logged)', 'خطأ (مسجّل)'],
};
export const outcomeLabel = (o: AdLeadOutcome, isAr: boolean) => OUTCOME_LABEL[o]?.[isAr ? 1 : 0] ?? o;
export const outcomeTone = (o: AdLeadOutcome) =>
  o === 'task_created' || o === 'task_updated' ? 'success' : o === 'error' || o === 'no_client' ? 'danger' : o === 'no_evidence' ? 'attention' : 'neutral';

/** A ManyChat tag ID and a Meta ad ID are numbers; a label is 1–120 characters. */
export function linkProblems(l: Pick<AdLinkInput, 'tag_id' | 'meta_ad_id' | 'label'>, isAr: boolean): string[] {
  const out: string[] = [];
  if (!/^[0-9]{1,20}$/.test(l.tag_id.trim())) out.push(isAr ? 'رقم وسم ManyChat أرقام فقط.' : 'The ManyChat tag ID is digits only.');
  if (!/^[0-9]{5,25}$/.test(l.meta_ad_id.trim())) out.push(isAr ? 'رقم إعلان Meta أرقام فقط.' : 'The Meta ad ID is digits only.');
  const n = l.label.trim().length;
  if (n < 1 || n > 120) out.push(isAr ? 'اكتب اسماً للإعلان (حتى 120 حرفاً).' : 'Give the ad a name (up to 120 characters).');
  return out;
}

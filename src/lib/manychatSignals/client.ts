/**
 * ManyChat signals (docs/manychat-signals.md, migration 20261011093000): the
 * mapping from ManyChat tags/fields to meanings, projects and interest
 * levels; project interest, sales requests and the ManyChat timeline of a
 * client; ManyChat users matched to members by ManyChat email; the sales
 * request report. The database computes everything; this module only loads,
 * saves and labels it.
 */
import { supabase } from '@/lib/supabase';

export type SignalMeaning = 'project_view' | 'location' | 'register_interest' | 'visit_request' | 'sales_request'
  | 'maintenance' | 'campaign' | 'registration_name' | 'registration_phone' | 'ignore';

export interface Signal {
  id: string; source_kind: 'tag' | 'field'; source_id: string; field_value: string; label: string; meaning: SignalMeaning;
  project_id: string | null; model: string | null; campaign: string | null; active: boolean; events: number; updated_at: string;
}
export interface UnmappedTag { tag_id: string; name: string | null; contacts: number }
export interface ManyChatField { field_id: string; caption: string | null; type: string | null; contacts: number }
export interface ManyChatAgent { manychat_user_id: string; name: string | null; email: string | null; last_seen_at: string | null; user_id: string | null }
export interface MemberEmail { user_id: string; manychat_email: string | null; manychat_user_id: string | null; maqsam_email?: string | null; maqsam_enabled?: boolean }
export interface Duplicates {
  registration: Array<{ id: string; client_id: string; client_name: string | null; other_client_id: string; other_client_name: string | null; phone: string; detected_at: string }>;
  shared_phone: Array<{ phone: string; clients: Array<{ id: string; name: string | null }> }>;
}
export interface ManyChatSettings {
  signals: Signal[]; unmapped_tags: UnmappedTag[]; fields: ManyChatField[]; projects: Array<{ id: string; name: string | null }>;
  agents: ManyChatAgent[]; members: MemberEmail[]; duplicates: Duplicates; team_list_at: string | null;
}
export type SignalDraft = Partial<Signal> & Pick<Signal, 'source_kind' | 'source_id' | 'meaning'>;
export type SettingsAction = 'signal_save' | 'signal_delete' | 'member_email_save' | 'member_maqsam_save' | 'duplicate_dismiss';

export interface Interest {
  client_id: string; project_id: string; project_name: string | null; level: 1 | 2 | 3 | 4 | 5; level_at: Record<string, string>;
  first_at: string; last_at: string; model: string | null; campaign: string | null; sales_requests: number; signals: number;
}
export interface SalesRequest {
  id: string; requested_at: string; repeats: number; project_name: string | null; signal_label: string | null; due_at: string | null;
  inside_hours: boolean | null; first_reply_at: string | null; reply_via: 'manychat' | 'call_tap' | 'call' | null; replied_by: string | null;
  replier_label: string | null; assigned_user_id: string | null; task_id: string | null; task_status: string | null; task_result: string | null;
}
export interface TimelineItem {
  at: string; kind: SignalMeaning | 'reply'; project_name?: string | null; label?: string | null; value?: string | null;
  model?: string | null; campaign?: string | null; minutes?: number | null;
}
export interface ClientManyChat {
  interest: Interest[]; requests: SalesRequest[]; timeline: TimelineItem[];
  fields: Array<{ caption: string | null; value: string | null }>; tags: Array<{ tag_id: string; name: string | null }>;
}
export interface SalesRequestsReport {
  target_pct: number; count: number; replied: number; on_time: number; measured: number; median_minutes: number | null; waiting: number;
  by_person: Array<{ user_id: string | null; name: string | null; count: number; on_time: number; median_minutes: number | null }>;
  by_project: Array<{ project_id: string | null; name: string | null; count: number; on_time: number }>;
  late: Array<{ id: string; client_id: string | null; client_name: string | null; requested_at: string; due_at: string | null; first_reply_at: string | null; task_id: string | null; person: string | null }>;
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Sales backend is not configured.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const manychatSignalsApi = {
  settings: (workspaceId: string) => rpc<ManyChatSettings>('alk_manychat_settings', { p_workspace: workspaceId }),
  save: (workspaceId: string, action: SettingsAction, payload: Record<string, unknown>) =>
    rpc<ManyChatSettings>('alk_manychat_settings_save', { p_workspace: workspaceId, p_action: action, p_payload: payload }),
  client: (clientId: string) => rpc<ClientManyChat>('alk_client_manychat', { p_client: clientId }),
  report: (from: string, to: string) => rpc<SalesRequestsReport>('alk_sales_requests_report', { p_from: from, p_to: to }),
};
export type ManyChatSignalsApi = typeof manychatSignalsApi;

export const MEANINGS: SignalMeaning[] = ['project_view', 'location', 'register_interest', 'visit_request', 'sales_request',
  'maintenance', 'campaign', 'registration_name', 'registration_phone', 'ignore'];

const MEANING_LABEL: Record<SignalMeaning, [string, string]> = {
  project_view: ['Viewed the project (level 1)', 'شاهد المشروع (المستوى 1)'],
  location: ['Opened the location (level 2)', 'فتح الموقع (المستوى 2)'],
  register_interest: ['Registered interest (level 3)', 'سجّل اهتمامه (المستوى 3)'],
  visit_request: ['Asked for a visit (level 4)', 'طلب زيارة (المستوى 4)'],
  sales_request: ['Asked for a salesperson (level 5)', 'طلب موظف مبيعات (المستوى 5)'],
  maintenance: ['Maintenance request', 'طلب صيانة'],
  campaign: ['Campaign or broadcast', 'حملة أو بث'],
  registration_name: ['Registration form — name', 'نموذج التسجيل — الاسم'],
  registration_phone: ['Registration form — phone', 'نموذج التسجيل — رقم التواصل'],
  ignore: ['Ignore (no meaning for sales)', 'تجاهل (لا معنى له في المبيعات)'],
};
export const meaningLabel = (m: SignalMeaning, isAr: boolean) => MEANING_LABEL[m]?.[isAr ? 1 : 0] ?? m;

const LEVEL_LABEL: Record<number, [string, string]> = {
  1: ['Viewed', 'شاهد'], 2: ['Location', 'الموقع'], 3: ['Registered', 'سجّل اهتمامه'], 4: ['Visit request', 'طلب زيارة'], 5: ['Asked for sales', 'طلب المبيعات'],
};
export const levelLabel = (level: number, isAr: boolean) => LEVEL_LABEL[level]?.[isAr ? 1 : 0] ?? String(level);

/** One timeline line in plain words, e.g. "Asked for a salesperson — سما". */
export function timelineText(item: TimelineItem, isAr: boolean): string {
  const project = item.project_name ? ` — ${item.project_name}` : '';
  switch (item.kind) {
    case 'project_view': return (isAr ? 'شاهد المشروع' : 'Viewed the project') + project;
    case 'location': return (isAr ? 'فتح موقع المشروع' : 'Opened the location') + project;
    case 'register_interest': return (isAr ? 'سجّل اهتمامه' : 'Registered interest') + project + (item.model ? ` · ${isAr ? 'النموذج' : 'model'} ${item.model}` : '');
    case 'visit_request': return (isAr ? 'طلب زيارة المشروع' : 'Asked for a visit') + project;
    case 'sales_request': return (isAr ? 'طلب موظف مبيعات' : 'Asked for a salesperson') + project;
    case 'maintenance': return (isAr ? 'طلب صيانة' : 'Maintenance request') + project;
    case 'campaign': return (isAr ? 'حملة: ' : 'Campaign: ') + (item.campaign ?? item.label ?? '');
    case 'registration_name': return (isAr ? 'كتب اسمه: ' : 'Gave the name: ') + (item.value ?? '');
    case 'registration_phone': return (isAr ? 'كتب رقم التواصل: ' : 'Gave the phone: ') + (item.value ?? '');
    case 'reply': {
      const who = item.label ? (isAr ? ` من ${item.label}` : ` by ${item.label}`) : '';
      const via = item.value === 'call_tap' || item.value === 'call' ? (isAr ? ' (اتصال)' : ' (call)') : '';
      const mins = item.minutes == null ? '' : isAr ? ` بعد ${item.minutes} دقيقة` : ` after ${item.minutes} min`;
      return (isAr ? 'تم الرد' : 'Replied') + who + via + mins;
    }
    default: return item.label ?? item.kind;
  }
}

/** Minutes between two instants, one decimal (null when either is missing). */
export function minutesBetween(from: string | null, to: string | null): number | null {
  if (!from || !to) return null;
  return Math.round((new Date(to).getTime() - new Date(from).getTime()) / 6000) / 10;
}

/** The ManyChat email a member types: trimmed, lower case; '' clears it. */
export function normalizeManyChatEmail(value: string): { email: string | null; valid: boolean } {
  const email = value.trim().toLowerCase();
  if (!email) return { email: null, valid: true };
  return { email, valid: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) };
}

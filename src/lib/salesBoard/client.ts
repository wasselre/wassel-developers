/**
 * The manager board's calls and types (docs/sales/manager-board.md). The database computes every
 * number and enforces every zone's permission; this module only carries them to the screen.
 */
import { supabase } from '@/lib/supabase';
import type { HealthRow, LevelZeroReport, UserRef } from '@/lib/levelZero/report';

export type AlarmUrgency = 'now' | 'today' | 'watch' | 'system';
export type AlarmStatus = 'open' | 'snoozed' | 'disputed' | 'closed';
export type ViewScope = 'own' | 'team' | 'all';

export interface BoardAlarm {
  id: string; rule: string; status: AlarmStatus; urgency: AlarmUrgency; is_deal: boolean;
  client_id: string | null; client_name: string | null; phone: string | null;
  subject_type: 'task' | 'obligation' | 'appointment' | 'reservation' | 'client' | 'contact'; subject_id: string | null;
  owner: UserRef | null; occurred_at: string | null; opened_at: string; last_seen_at: string;
  detail: Record<string, unknown>;
  escalated_at: string | null; escalation_reason: 'time' | 'repeat_client' | null;
  exception: { reason: string; note: string | null; until: string | null; by: UserRef | null; at: string; ruling: 'approved' | 'rejected' | null } | null;
  dispute: { reason: string; by: UserRef | null; at: string; ruling: 'accepted' | 'stands' | null; ruling_note: string | null } | null;
  closed_at: string | null; closed_kind: 'cleared' | 'dispute_accepted' | 'rule_off' | null;
  fix: Record<string, unknown> | null;
}
export interface OverdueRow { task_id: string; client_id: string | null; client_name: string | null; type: string; due_at: string; age_minutes: number; assignee: UserRef | null }
export interface Attention {
  generated_at: string; last_sweep_at: string | null; answers_enabled: boolean; capture_enabled: boolean; escalation_mode: 'log_only' | 'live'; scope: ViewScope;
  rulings: BoardAlarm[]; escalations: BoardAlarm[]; overdue: OverdueRow[];
  faults: { channels: Array<Pick<HealthRow, 'channel_key' | 'label_en' | 'label_ar' | 'status' | 'last_ok_at' | 'error'>>; alerts: Array<{ id: number; kind: string; severity: string; created_at: string; detail: Record<string, unknown> }> };
}
export interface AlarmBoard {
  generated_at: string; scope: ViewScope; last_sweep_at: string | null; answers_enabled: boolean; exception_max_days: number;
  active: BoardAlarm[]; resolved: BoardAlarm[]; resolved_total: number; opened_in_period: number; offset: number;
}

export type StageKey = 'new_leads' | 'qualified' | 'visit' | 'reservation' | 'sale';
export interface PipelineStage { key: StageKey; clients: number; moved_on: number; where_now: Record<string, number> }
export interface Outcomes {
  new_leads: number; leads_called: number; appointments: number; appointments_cancelled: number; visits: number;
  attendance: { due: number; attended: number; no_show: number; awaiting: number; decided: number; pct: number | null };
  reservations_requested: number; reservations: number; sales: number;
  tasks: { due: number; on_time: number; late: number; not_done: number; pending: number; counted: number; pct: number | null };
}
export interface Measure { value: number | null; target: number | null }
export interface PersonRow {
  user: UserRef; new_leads: Measure; appointments: Measure; visits: Measure; reservations: Measure; sales: Measure; tasks_on_time: Measure; service_misses: number;
}
export interface Performance {
  from: string; to: string; now: string; timezone: string; scope: ViewScope; previous: { from: string; to: string };
  person: UserRef | null; show_cohort: boolean; report: LevelZeroReport; pipeline: PipelineStage[];
  outcomes: Outcomes; previous_outcomes: Outcomes; targets: Record<string, number | null>;
  open_work: { unassigned_tasks: number; appointments_ahead: number }; people: PersonRow[];
}
export interface DrillRow { metric: string; id: string; client_id: string | null; client_name: string | null; at: string; status: string | null; person: UserRef | null }
export interface DrillPage { key: string; total: number; offset: number; page_size: number; rows: DrillRow[] }
export interface BoardPeople { timezone: string; people: UserRef[] }

export interface AlarmRuleSetting { rule: string; enabled: boolean; threshold: number; unit: 'minutes' | 'hours' | 'days' | 'times'; urgency: AlarmUrgency; escalate_after_minutes: number | null }
export interface TargetRow { id: string; metric: string; subject: 'team' | 'role' | 'person'; role_id: string | null; user_id: string | null; value: number }
export interface BoardSettings {
  answers_enabled: boolean; repeat_alarms: number; repeat_days: number; dispute_exclusion_days: number; exception_max_days: number;
  rules: AlarmRuleSetting[]; metrics: Array<{ metric: string; kind: 'count' | 'pct'; team_default: number | null }>; targets: TargetRow[];
  roles: Array<{ id: string; en: string; ar: string }>; people: UserRef[];
}

type Rpc = (name: string, args: Record<string, unknown>) => unknown;
let previewRpc: Rpc | null = null;
/** Used only by the dev preview and tests, with synthetic data. */
export function installBoardPreviewRpc(fn: Rpc) {
  if (!import.meta.env.DEV && import.meta.env.MODE !== 'test') throw new Error('Preview fixtures are development-only');
  previewRpc = fn;
}
async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  if (previewRpc) return await previewRpc(name, args) as T;
  if (!supabase) throw new Error('Sales backend is not configured.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const loadBoardPeople = () => rpc<BoardPeople>('app_sales_board_people');
export const loadAttention = () => rpc<Attention>('app_sales_board_attention');
export const loadPerformance = (from: string, to: string, person: string | null) => rpc<Performance>('app_sales_board_performance', { p_from: from, p_to: to, p_person: person });
export const loadDrill = (key: string, from: string, to: string, person: string | null, offset: number) =>
  rpc<DrillPage>('app_sales_board_drill', { p_key: key, p_from: from, p_to: to, p_person: person, p_offset: offset });
export const loadAlarmBoard = (from: string, to: string, person: string | null, offset = 0) =>
  rpc<AlarmBoard>('app_sales_alarm_board', { p_from: from, p_to: to, p_person: person, p_offset: offset });
export const alarmAction = (id: string, action: 'exception' | 'dispute' | 'rule', payload: Record<string, unknown>) =>
  rpc<BoardAlarm>('app_sales_alarm_action', { p_alarm: id, p_action: action, p_payload: payload });
export const loadBoardSettings = () => rpc<BoardSettings>('app_sales_board_settings');
export const saveBoardSettings = (action: 'rule_save' | 'board_save' | 'target_save', payload: Record<string, unknown>) =>
  rpc<BoardSettings>('app_sales_board_settings_save', { p_action: action, p_payload: payload });

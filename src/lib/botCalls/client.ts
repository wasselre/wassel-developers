/**
 * Call tasks from the WhatsApp bot (docs/bot-call-tasks.md, migration
 * 20261013140000): the switches and the log of what ManyChat and the sync
 * reported. The database decides everything; this module loads, saves and labels.
 */
import { supabase } from '@/lib/supabase';

export type BotCallEvent = 'location' | 'register_interest' | 'visit_request' | 'call_request';
export type BotCallOutcome = 'task_created' | 'task_updated' | 'recently_called' | 'has_appointment' | 'disabled' | 'capture_off'
  | 'no_evidence' | 'no_client' | 'error' | 'test_number';

export interface BotCallSettings {
  enabled: boolean;
  events: Record<BotCallEvent, boolean>;
  handled_hours: number;
  call_request_tag_id: string | null;
}
export interface BotCallRow {
  id: string; received_at: string; event_at: string; event: BotCallEvent; source: 'manychat_request' | 'mirror'; outcome: BotCallOutcome;
  detail: string | null; contact_id: string; client_id: string | null; client_name: string | null; phone: string | null; project_name: string | null;
  broadcast_label: string | null; task_id: string | null; task_status: string | null; task_rep: string | null;
}
export interface BotCalls {
  settings: BotCallSettings; capture_on: boolean;
  /** Numbers that never get tasks (staff testing the bot and phones). */
  test_numbers: { phone: string; label: string | null; created_at: string }[]; last_7_days: Partial<Record<BotCallOutcome, number>>; recent: BotCallRow[];
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Sales backend is not configured.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const botCallsApi = {
  load: (workspaceId: string) => rpc<BotCalls>('alk_bot_calls', { p_workspace: workspaceId }),
  save: (workspaceId: string, payload: Partial<BotCallSettings>) => rpc<BotCalls>('alk_bot_calls_save', { p_workspace: workspaceId, p_payload: payload }),
  /** Adds (and cancels its open tasks) or removes a test number. */
  testNumber: (workspaceId: string, action: 'add' | 'remove', phone: string, label?: string) =>
    rpc<BotCalls & { cancelled: number }>('alk_task_exclusions_save', { p_workspace: workspaceId, p_action: action, p_phone: phone, p_label: label ?? null }),
};
export type BotCallsApi = typeof botCallsApi;

export const BOT_CALL_EVENTS: BotCallEvent[] = ['location', 'register_interest', 'visit_request', 'call_request'];

const EVENT_LABEL: Record<BotCallEvent, [string, string, string, string]> = {
  location: ['Opened the project location', 'فتح موقع المشروع', 'The location link in the project information.', 'رابط الموقع في بيانات المشروع.'],
  register_interest: ['Registered interest', 'سجّل اهتمامه', 'Name and phone in «سجّل اهتمامك»; the call goes to the number they wrote.', 'الاسم والرقم في «سجّل اهتمامك»؛ الاتصال على الرقم الذي كتبه.'],
  visit_request: ['Asked to book a visit', 'طلب حجز موعد', 'The «حجز موعد» button.', 'زر «حجز موعد».'],
  call_request: ['Staff asked for a call', 'طلب اتصال من الموظف', 'A salesperson adds the tag below in ManyChat Live Chat.', 'يضيف الموظف الوسم أدناه في محادثة ManyChat.'],
};
export const eventLabel = (e: BotCallEvent, isAr: boolean) => EVENT_LABEL[e]?.[isAr ? 1 : 0] ?? e;
export const eventHint = (e: BotCallEvent, isAr: boolean) => EVENT_LABEL[e]?.[isAr ? 3 : 2] ?? '';

const OUTCOME_LABEL: Record<BotCallOutcome, [string, string]> = {
  task_created: ['Call task created', 'أُنشئت مهمة اتصال'],
  task_updated: ['Open call task brought forward', 'قُدّمت مهمة الاتصال المفتوحة'],
  recently_called: ['Answered call in the last hours — no task', 'رُدّ على مكالمة معه مؤخراً — لا مهمة'],
  has_appointment: ['Has an upcoming appointment — no task', 'لديه موعد قادم — لا مهمة'],
  disabled: ['Switched off — no task', 'مطفأ — لا مهمة'],
  capture_off: ['Capture is off — no task', 'الالتقاط مطفأ — لا مهمة'],
  no_evidence: ['ManyChat did not confirm it', 'لم يؤكده ManyChat'],
  no_client: ['No client could be found or created', 'تعذّر إيجاد العميل أو إنشاؤه'],
  error: ['Error', 'خطأ'],
  test_number: ['Test number — never gets tasks', 'رقم اختبار — لا مهام له'],
};
export const outcomeLabel = (o: BotCallOutcome, isAr: boolean) => OUTCOME_LABEL[o]?.[isAr ? 1 : 0] ?? o;
export const outcomeMadeTask = (o: BotCallOutcome) => o === 'task_created' || o === 'task_updated';

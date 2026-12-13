/**
 * «تسجيل نتيجة المكالمة» — the incoming-call task (docs/call-result.md).
 * The database decides everything (app_call_result_save): who called, whether a
 * client profile is created, and how the task closes. This module only calls it,
 * translates its reasons, and puts the rows it changed back in the store.
 */
import { salesRpc } from '@/lib/appSales/client';
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/stores/appStore';
import type { AppRecord } from '@/types';

export const CALL_RESULT_TYPE = 'register_call_result';

export type CallerKind = 'client' | 'supplier' | 'contractor' | 'other';
export type NotClientKind = Exclude<CallerKind, 'client'>;
export type ClientNeed = 'maintenance' | 'interested';
export type CallResultAction = 'linked_person' | 'not_client' | 'maintenance' | 'interested' | 'unreached';

export const CALLER_KINDS: { value: CallerKind; ar: string; en: string }[] = [
  { value: 'client', ar: 'عميل', en: 'Client' },
  { value: 'supplier', ar: 'مورد', en: 'Supplier' },
  { value: 'contractor', ar: 'مقاول', en: 'Contractor' },
  { value: 'other', ar: 'أخرى', en: 'Other' },
];

export interface CallResultPayload {
  caller_kind?: NotClientKind;
  caller_name?: string;
  note?: string;
  project_id?: string;
  unit_id?: string;
  retry_at?: string;
  /** linked_person: the client the caller is linked to. */
  client_id?: string;
}

export interface CallResultSaved {
  status: 'completed' | 'open' | 'rescheduled';
  call_result?: string;
  client_id?: string | null;
  client_created?: boolean;
  scheduled_datetime?: string;
}

export const saveCallResult = (taskId: string, action: CallResultAction, payload: CallResultPayload = {}) =>
  salesRpc<CallResultSaved>('app_call_result_save', { p_task: taskId, p_action: action, p_payload: payload });

/** The task still waits for "who called" (or, for a client, what they want). */
export function needsClassification(data: Record<string, unknown>): boolean {
  return data.call_kind !== 'interested';
}

const REASONS: [RegExp, string, string][] = [
  [/client this person is linked to/, 'اختر العميل الذي يرتبط به المتصل. ربما أُزيل الربط قبل قليل.', 'Choose the client the caller is linked to. The link may have just been removed.'],
  [/Choose the project and the unit/, 'اختر المشروع والوحدة.', 'Choose the project and the unit.'],
  [/not in the chosen project/, 'هذه الوحدة ليست في المشروع المختار.', 'This unit is not in the chosen project.'],
  [/Choose a project from the list/, 'اختر مشروعاً من القائمة.', 'Choose a project from the list.'],
  [/belongs to a client/, 'هذا الرقم لعميل مسجل.', 'This number belongs to a client.'],
  [/already recorded/, 'سُجّلت نتيجة هذه المكالمة من قبل.', 'This call result is already recorded.'],
  [/Multiple clients match/, 'الرقم مسجل لأكثر من عميل — يلزم تدخل المدير.', 'More than one client has this number — a manager must review it.'],
  [/within the coming month/, 'اختر وقتاً خلال الشهر القادم.', 'Choose a time within the coming month.'],
  [/number is missing/, 'رقم المتصل غير موجود.', 'The caller\'s number is missing.'],
  [/denied|membership/i, 'لا تملك صلاحية تسجيل هذه المكالمة.', 'You cannot record this call.'],
];

/** The database's reason, in the reader's language. */
export function callResultMessage(message: string, isAr: boolean): string {
  const hit = REASONS.find(([re]) => re.test(message));
  return hit ? (isAr ? hit[1] : hit[2]) : message;
}

/** Re-read rows the database just changed (the task, a new client) into the store. */
export async function refreshRecords(ids: (string | null | undefined)[]): Promise<AppRecord[]> {
  const wanted = [...new Set(ids.filter((x): x is string => !!x))];
  if (!wanted.length || !supabase) return [];
  const { data, error } = await supabase.from('records').select('*').in('id', wanted);
  if (error) throw new Error(error.message);
  const fresh = (data ?? []) as AppRecord[];
  useAppStore.setState((st) => {
    const next = { ...st.records };
    for (const r of fresh) {
      const list = next[r.model_id] ?? [];
      next[r.model_id] = list.some((x) => x.id === r.id) ? list.map((x) => (x.id === r.id ? r : x)) : [...list, r];
    }
    return { records: next };
  });
  return fresh;
}

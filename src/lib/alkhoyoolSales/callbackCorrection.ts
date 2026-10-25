/**
 * «تسجيل اتصال عميل من خارج الرقم الموحد» (docs/callback-correction.md).
 * A client called back on a salesperson's own phone: find the client by
 * number, pick the closed follow-up, record the callback's result. The
 * database cancels what the old result created and applies the new one.
 */
import { supabase } from '@/lib/supabase';

export interface CreatedWork {
  tasks: Array<{ id: string; type: string | null; due_at: string | null; status: string }>;
  sequences: Array<{ id: string; sequence: string }>;
}
export interface ClosedFollowup {
  id: string; type: string | null; result: string | null; notes: string | null; at: string | null; by: string | null;
  corrected_by: string | null; created: CreatedWork;
}
export interface CallbackLookup {
  client: { id: string; name: string | null; phone: string | null; stage: string | null; status: string | null } | null;
  /** Not the caller's client: only their own call, the client's latest result, is listed. */
  own_call_only?: boolean;
  followups?: ClosedFollowup[];
}
export interface CorrectionResult {
  replayed: boolean; correction_id: string; corrected?: string; from?: string | null; to?: string;
  cancelled_tasks?: string[]; cancelled_sequences?: string[]; created: CreatedWork;
}
export interface CorrectionFields { outcome_notes?: string; lost_reason?: string; reschedule_contact_date?: string }

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Sales backend is not configured.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const callbackApi = {
  lookup: (phone: string) => rpc<CallbackLookup>('alk_callback_lookup', { p_phone: phone }),
  correct: (followupId: string, result: string, fields: CorrectionFields, reference: string) =>
    rpc<CorrectionResult>('alk_callback_correct', { p_followup: followupId, p_result: result, p_fields: fields, p_reference: reference }),
};
export type CallbackApi = typeof callbackApi;

/** One reference per press; pressing again with it never records twice. */
export const newCorrectionReference = () => `cb_${crypto.randomUUID().replace(/-/g, '')}`;

/** Results this tool offers for a follow-up type: a booked appointment uses «حجز موعد» instead. */
export const CALLBACK_EXCLUDED_RESULTS = new Set(['appointment_booked']);

/** The database's refusals, as the salesperson should read them; anything else is shown as sent. */
const ERRORS: Record<string, [ar: string, en: string]> = {
  'You cannot see this client': ['لا يمكنك تسجيل اتصال هذا العميل: ليس من عملائك، وآخر نتيجة له ليست من اتصالك. اطلب من صاحب العميل أو مدير المبيعات تسجيله.',
    'You cannot record this client\'s call: they are not your client and their latest result is not from your call. Ask the client\'s owner or a sales manager to record it.'],
  'Sales membership required': ['هذه الأداة لفريق المبيعات فقط.', 'This tool is for the sales team only.'],
  'Enter a valid phone number': ['أدخل رقم جوال صحيحاً.', 'Enter a valid phone number.'],
  'Choose a closed follow-up': ['اختر متابعة مغلقة.', 'Choose a closed follow-up.'],
  'This follow-up was already corrected; choose the newer one': ['صُحّحت هذه المتابعة من قبل — ابحث مرة أخرى واختر الأحدث.',
    'This follow-up was already corrected — search again and choose the newer one.'],
  'Outcome is not allowed for this task type': ['هذه النتيجة غير متاحة لهذا النوع من المتابعات.', 'This result is not allowed for this follow-up type.'],
  'Choose a different result': ['اختر نتيجة غير النتيجة السابقة.', 'Choose a result other than the previous one.'],
};
export function callbackErrorText(message: string, isAr: boolean): string {
  const known = ERRORS[message.trim().replace(/\.$/, '')];
  return known ? known[isAr ? 0 : 1] : message;
}

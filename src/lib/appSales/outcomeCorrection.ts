/**
 * «تصحيح النتيجة» Correct outcome (docs/correct-outcome.md). The database decides everything: who may correct, what goes
 * back and what comes next. The preview is the real correction, made and taken back, so this file draws no conclusions.
 */
import { supabase } from '@/lib/supabase';

export type CorrectionValues = Record<string, string>;
export interface CorrectionChoices { times?: Record<string, string>; appointments?: Record<string, 'back' | 'leave'>; stage?: string }
export interface CorrectionGate {
  mode: 'direct' | 'request' | 'blocked';
  blocked: 'corrected' | 'deal' | 'retired' | null;
  why: Array<'day' | 'deal_since'>;
  recorded_at: string;
  approver: boolean;
}
export interface StageChoice { now: string | null; stage: string | null; ours: boolean; confirm: boolean; allowed: string[] | null }
export interface CorrectionRequest {
  id: string; result: string; fields: CorrectionValues; choices: CorrectionChoices; note: string | null; why: string[];
  requested_by: string; requested_at: string; mine: boolean;
}
export interface CorrectionStart {
  gate: CorrectionGate;
  later_outcome: boolean;
  stage: StageChoice | null;
  followup: { id: string; type: string | null; result: string | null; lost_reason: string | null; notes: string | null; at: string; by: string | null };
  client: { id: string; name: string | null; stage: string | null; status: string | null };
  appointments: Array<{ id: string; at: string; project_id: string | null }>;
  request: CorrectionRequest | null;
}
export interface CorrectionTask { id: string; type: string; due_at: string | null; person: string | null; how: 'back' | 'new' | 'kept'; needs_time: boolean }
export interface CorrectionAppointment {
  id: string; at: string | null; now_at: string | null; now_status: string | null; project_id: string | null; back: boolean;
  why: 'booked' | 'changed_since' | 'time_passed' | 'choose' | 'left' | 'not_now' | null; issues: Array<'unit_sold' | 'employee_busy'>;
}
export interface CorrectionReport {
  gate: CorrectionGate;
  to: string;
  later_outcome: boolean;
  needs: Array<'time' | 'appointment' | 'stage'>;
  stage_choice: StageChoice;
  client: { stage: [string | null, string | null]; status: [string | null, string | null]; lost_reason: [string | null, string | null] };
  open: CorrectionTask[];
  stopped: Array<{ id: string; type: string; due_at: string | null }>;
  stays_cancelled: Array<{ id: string; type: string; due_at: string | null; why: 'series' | 'newer_task' | 'appointment' }>;
  appointments: CorrectionAppointment[];
  messages: { back: number; left: number; stopped: number };
  series: Array<{ sequence: string; change: 'stopped' | 'started' | 'back' }>;
}
export interface CorrectionSaved extends Partial<Omit<CorrectionReport, 'to'>> {
  status: 'corrected' | 'requested' | 'approved' | 'rejected' | 'withdrawn';
  replayed: boolean;
  correction_id?: string;
  request_id?: string;
}
export interface WaitingCorrection {
  id: string; followup_id: string; client_id: string; client_name: string | null; from: string | null; to: string; why: string[]; note: string | null;
  requested_by: string; requested_at: string; mine: boolean;
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Sales backend is not configured.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const correctionApi = {
  open: (followupId: string) => rpc<CorrectionStart>('app_outcome_open', { p_followup: followupId }),
  preview: (followupId: string, result: string, fields: CorrectionValues, choices: CorrectionChoices) =>
    rpc<CorrectionReport>('app_outcome_preview', { p_followup: followupId, p_result: result, p_fields: fields, p_choices: choices }),
  correct: (followupId: string, result: string, fields: CorrectionValues, choices: CorrectionChoices, reference: string, note: string | null) =>
    rpc<CorrectionSaved>('app_outcome_correct', { p_followup: followupId, p_result: result, p_fields: fields, p_choices: choices, p_reference: reference, p_note: note }),
  decide: (requestId: string, action: 'approve' | 'reject' | 'withdraw', note: string | null, choices: CorrectionChoices | null) =>
    rpc<CorrectionSaved>('app_outcome_decide', { p_request: requestId, p_action: action, p_note: note, p_choices: choices }),
  waiting: (clientId: string | null) => rpc<{ approver: boolean; requests: WaitingCorrection[] }>('app_outcome_requests', { p_client: clientId }),
};
export type CorrectionApi = typeof correctionApi;

/** One reference per window; pressing again with it never corrects twice. */
export const newOutcomeReference = () => `oc_${crypto.randomUUID().replace(/-/g, '')}`;

/** Outcomes about a deal's money or sale. The database has the same list in app_private.outcome_about_deal. */
const DEAL_OUTCOMES = new Set(['sale_completed', 'payment_received', 'instalment_paid_reported']);

/** May this follow-up show «تصحيح النتيجة»? The database still decides when the window opens. */
export function canOfferCorrection(data: Record<string, unknown>): boolean {
  return data.followup_status === 'completed' && typeof data.call_result === 'string' && data.call_result !== ''
    && !data.result_corrected_by && !isDealOutcome(data.call_result) && data.financing_next_step !== 'switch_to_cash';
}
export const isDealOutcome = (value: string) => DEAL_OUTCOMES.has(value);

/** What this window can fill in. A reservation is made in its own tool. */
const FILLABLE = new Set(['actual_datetime', 'outcome_notes', 'lost_reason', 'reschedule_contact_date', 'new_appointment_datetime', 'appointment_id', 'appointment_created']);
export const canFill = (requires: object | undefined) => Object.entries(requires ?? {}).every(([key, value]) => !value || FILLABLE.has(key));

/** The database's refusals, as the employee should read them. Null: not a known one. */
const ERRORS: Record<string, [ar: string, en: string]> = {
  'You cannot see this client': ['لا يمكنك تصحيح هذه النتيجة: العميل ليس من عملائك.', 'You can’t correct this outcome: the client isn’t one of yours.'],
  'Sales membership required': ['تصحيح النتيجة لفريق المبيعات فقط.', 'Only the sales team can correct an outcome.'],
  'This follow-up was already corrected; choose the newer one': ['صُحّحت هذه النتيجة من قبل. افتح المتابعة الأحدث إذا احتاجت تصحيحاً.', 'This outcome was already corrected. Open the newer follow-up if it needs correcting.'],
  'A correction of this follow-up is already waiting for the manager': ['يوجد طلب تصحيح لهذه النتيجة بانتظار المدير.', 'A correction of this outcome is already waiting for the manager.'],
  'This request was already decided': ['حُسم هذا الطلب من قبل.', 'This request was already decided.'],
  'Choose a different result': ['اختر نتيجة غير المسجّلة.', 'Choose an outcome other than the recorded one.'],
  'Choose a time before the appointment': ['اختر وقتاً قبل الموعد.', 'Choose a time before the appointment.'],
  'Choose a time that is still ahead for the follow-up that comes back': ['اختر وقتاً لم يمضِ بعد.', 'Choose a time that hasn’t passed.'],
  'Choose a new time for the follow-ups that come back': ['مضى وقت متابعة ستعود. اختر لها وقتاً جديداً.', 'The time of a follow-up that comes back has passed. Choose a new one.'],
  'Choose what happens to the appointment': ['اختر هل يعود الموعد.', 'Choose whether the appointment goes back.'],
  'This client is retired; bring them back first': ['أُوقف التعامل مع هذا العميل. أعِده أولاً ثم صحّح النتيجة.', 'This client is retired. Bring them back first, then correct the outcome.'],
  'Outcomes about a deal are corrected on the deal': ['تُصحَّح هذه النتيجة من صفحة الصفقة.', 'This outcome is corrected on the deal.'],
};
const refusal = (message: string) => ERRORS[message.trim().replace(/\.$/, '')];
export const isKnownRefusal = (message: string) => Boolean(refusal(message));
export function correctionErrorText(message: string, isAr: boolean): string {
  const known = refusal(message);
  if (known) return known[isAr ? 0 : 1];
  return isAr ? 'لم يصلنا تأكيد. حاول مرة أخرى؛ لا تُصحَّح النتيجة مرتين.' : 'We got no confirmation. Try again; an outcome is never corrected twice.';
}

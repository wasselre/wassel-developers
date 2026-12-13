/**
 * Level Zero response engine — client side (docs/level-zero.md).
 *
 * The database owns every rule (deadlines, routing, escalation). This module
 * only loads what the caller may see, calls the two people-facing actions and
 * offers small pure helpers for the screens (countdown, labels, validation,
 * the "data may be incomplete" banner).
 */
import { supabase } from '@/lib/supabase';

export type ObligationStatus = 'open' | 'late_open' | 'responded' | 'late_responded' | 'no_reply_needed';
export type NoReplyReason = 'thanks_or_emoji' | 'spam' | 'duplicate' | 'not_sales' | 'other';
export type HealthStatus = 'ok' | 'stale' | 'error' | 'off';

export interface Obligation {
  id: string;
  channel: 'whatsapp' | 'call';
  company_number: string;
  customer_phone: string;
  client_id: string | null;
  client_name: string | null;
  client_stage: string | null;
  owner_user_id: string | null;
  first_arrival_at: string;
  last_arrival_at: string;
  due_at: string | null;
  status: ObligationStatus;
  coverage: 'customer_service' | 'sales' | null;
  outside_hours: boolean;
  assigned_user_id: string | null;
  backup_user_id: string | null;
  messages: number;
  preview: string | null;
  chat_record_id: string | null;
  exception: string | null;
  mine: boolean;
}

export interface LateItem { id: string; client_id: string | null; customer_phone: string; client_name: string | null; due_at: string | null; responded_at: string | null; status: ObligationStatus; assigned_user_id: string | null }
export interface MissedCallback { contact_id: string; task_id: string; client_id: string | null; customer_phone: string | null; client_name: string | null; arrived_at: string; due_at: string | null; sales_rep: string | null }
export interface ChannelHealth { channel_key: string; label_en: string; label_ar: string; enabled: boolean; last_ok_at: string | null; error: string | null; status: HealthStatus; detail: Record<string, unknown> }

export interface ResponseBoard {
  now: string;
  timezone: string;
  is_manager: boolean;
  capture_enabled: boolean;
  targets: { message_response_minutes: number; missed_call_callback_minutes: number };
  obligations: Obligation[];
  late_today: LateItem[];
  missed_callbacks: MissedCallback[];
  health: ChannelHealth[];
}

let previewRpc: ((name: string, args: Record<string, unknown>) => unknown) | null = null;
/** Used exclusively by dev-only, synthetic-data previews and tests. */
export function installResponsePreviewRpc(fn: NonNullable<typeof previewRpc>) {
  if (!import.meta.env.DEV && import.meta.env.MODE !== 'test') throw new Error('Preview fixtures are development-only');
  previewRpc = fn;
}

export async function responseRpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  if (previewRpc) return await previewRpc(name, args) as T;
  if (!supabase) throw new Error('Sales backend is not configured.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** Open obligations the caller handles (or, for managers with all=true, everyone's), plus overview figures. */
export const loadResponseBoard = (all = false) => responseRpc<ResponseBoard>('app_response_board', { p_all: all });
export const markNoReplyNeeded = (id: string, reason: NoReplyReason, note: string | null) =>
  responseRpc<Obligation>('app_obligation_no_reply_needed', { p_id: id, p_reason: reason, p_note: note });
export const promiseAnswer = (id: string, dueAtIso: string, note: string) =>
  responseRpc<Obligation>('app_obligation_promise', { p_id: id, p_due_at: dueAtIso, p_note: note });

export const NO_REPLY_REASONS: Array<[NoReplyReason, string, string]> = [
  ['thanks_or_emoji', 'Thanks or an emoji', 'شكر أو رمز تعبيري'],
  ['spam', 'Spam', 'رسالة مزعجة'],
  ['duplicate', 'Duplicate of another conversation', 'مكررة مع محادثة أخرى'],
  ['not_sales', 'Not a sales enquiry', 'ليست استفساراً للمبيعات'],
  ['other', 'Other (note required)', 'أخرى (ملاحظة مطلوبة)'],
];

/** Mirrors the database check so the dialog can explain before saving. */
export function noReplyError(reason: NoReplyReason | '' | null, note: string, isAr: boolean): string | null {
  if (!reason) return isAr ? 'اختر سبب عدم الحاجة للرد.' : 'Choose why no reply is needed.';
  if (reason === 'other' && !note.trim()) return isAr ? 'اكتب ملاحظة عند اختيار «أخرى».' : 'Add a note when the reason is "other".';
  if (note.length > 1000) return isAr ? 'الملاحظة طويلة جداً.' : 'The note is too long.';
  return null;
}

export function promiseError(dueAtIso: string | null, note: string, nowMs: number, isAr: boolean): string | null {
  const due = dueAtIso ? Date.parse(dueAtIso) : NaN;
  if (Number.isNaN(due) || due <= nowMs) return isAr ? 'اختر وقتاً قادماً للرد.' : 'Choose a future time for the answer.';
  if (!note.trim()) return isAr ? 'اكتب ما الذي ستعود به للعميل.' : 'Say what you will get back with.';
  if (note.length > 1000) return isAr ? 'الملاحظة طويلة جداً.' : 'The note is too long.';
  return null;
}

export interface Countdown { overdue: boolean; label: string; seconds: number }
/** Time left until (or past) the deadline as m:ss, or h:mm:ss beyond an hour. */
export function countdown(dueIso: string | null, nowMs: number): Countdown | null {
  const due = dueIso ? Date.parse(dueIso) : NaN;
  if (Number.isNaN(due)) return null;
  const diff = Math.round((due - nowMs) / 1000);
  const abs = Math.abs(diff);
  const h = Math.floor(abs / 3600), m = Math.floor((abs % 3600) / 60), s = abs % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  const label = h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  return { overdue: diff <= 0, label, seconds: diff };
}

/** Late or not: by status, or by the clock when the escalation tick has not run yet. */
export const isLate = (o: Pick<Obligation, 'status' | 'due_at'>, nowMs: number) =>
  o.status === 'late_open' || (o.status === 'open' && !!o.due_at && Date.parse(o.due_at) <= nowMs);

/** Ordering for the top of My Work: late first, then by deadline, then oldest message. */
export function byUrgency(nowMs: number) {
  return (a: Obligation, b: Obligation) =>
    Number(isLate(b, nowMs)) - Number(isLate(a, nowMs))
    || (a.due_at ? Date.parse(a.due_at) : Infinity) - (b.due_at ? Date.parse(b.due_at) : Infinity)
    || Date.parse(a.first_arrival_at) - Date.parse(b.first_arrival_at);
}

export const unhealthy = (health: ChannelHealth[]) => health.filter((h) => h.enabled && (h.status === 'stale' || h.status === 'error'));

/** "Data may be incomplete since HH:MM" — the earliest last good update of an enabled, unhealthy channel. */
export function incompleteSince(health: ChannelHealth[], timeZone: string, isAr: boolean): string | null {
  const bad = unhealthy(health);
  if (!bad.length) return null;
  const times = bad.map((h) => (h.last_ok_at ? Date.parse(h.last_ok_at) : NaN)).filter((t) => !Number.isNaN(t));
  if (!times.length) return isAr ? 'قد تكون البيانات ناقصة.' : 'Data may be incomplete.';
  const at = new Date(Math.min(...times)).toLocaleTimeString(isAr ? 'ar-SA' : 'en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false });
  return isAr ? `قد تكون البيانات ناقصة منذ ${at}` : `Data may be incomplete since ${at}`;
}

export const HEALTH_LABELS: Record<HealthStatus, [string, string]> = {
  ok: ['Working', 'يعمل'], stale: ['Not updating', 'لا يتحدث'], error: ['Error', 'خطأ'], off: ['Off', 'متوقف'],
};

/** WhatsApp unified-inbox link for an unlinked conversation. */
export const inboxUrl = (contactId: string | null) =>
  contactId ? `/sales-workspace/whatsapp?source=unified&contact=${encodeURIComponent(contactId)}` : null;

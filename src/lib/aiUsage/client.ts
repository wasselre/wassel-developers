/**
 * The browser's reads and writes for a company's AI use and billing (docs/ai-billing.md). The
 * database checks each permission and every value: ai.usage_view reads, ai.usage_manage sets the
 * ceiling and alerts, ai.billing_pay pays by card. Everything here names features, never
 * suppliers or models. Every read throws when it fails: an empty page must only ever mean no use.
 */
import { supabase } from '@/lib/supabase';

export type AiFeatureState = 'on' | 'paused';
export type AiPauseReason = 'failures' | 'rejected_key' | 'quota' | 'manual';
export type AiCallClass = 'billable' | 'failed' | 'unknown' | 'wassel' | 'blocked' | null;

export interface AiFeatureUse {
  key: string;
  label_ar: string;
  label_en: string;
  state: AiFeatureState;
  paused_reason: AiPauseReason | null;
  paused_at: string | null;
  retry_at: string | null;
  calls: number;
  sar: number;
  failed: number;
}

export interface AiPersonUse { user_id: string | null; name_ar: string | null; name_en: string | null; calls: number; sar: number }
export interface AiDayUse { day: string; calls: number; sar: number }
export interface AiInvoiceRef { id: string; number: string; status: 'issued' | 'paid' | 'void'; total_sar: number; due_on: string }
export interface AiMonthRef { month: string; used_sar: number; allowance_sar: number; closed: boolean; invoice: AiInvoiceRef | null }
export interface AiPerson { id: string; name_ar: string; name_en: string }

export interface AiUsage {
  month: string;
  current_month: string;
  is_current: boolean;
  closed: boolean;
  time_zone: string;
  plan: { key: string; label_ar: string | null; label_en: string | null };
  allowance_sar: number;
  /** Where AI stops this month; empty for a past month. */
  ceiling_sar: number | null;
  admin_ceiling_sar: number;
  ceiling_is_allowance: boolean;
  prepaid_sar: number;
  used_sar: number;
  held_sar: number;
  remaining_sar: number | null;
  over_sar: number;
  reached_at: string | null;
  vat_pct: number;
  waiting: Partial<Record<string, number>>;
  calls: { billable: number; failed: number; unknown: number; free: number; refused: number };
  features: AiFeatureUse[];
  people: AiPersonUse[];
  days: AiDayUse[];
  months: AiMonthRef[];
  invoice: (AiInvoiceRef & { net_sar: number; vat_sar: number }) | null;
  open_invoices: (AiInvoiceRef & { month: string })[];
  can_manage: boolean;
  can_pay: boolean;
  topup: { min_sar: number; max_sar: number };
  settings: { ceiling_sar: number | null; alert_pcts: number[]; alert_user_ids: string[]; version: number; people: AiPerson[] } | null;
}

export interface AiAction {
  id: string;
  at: string;
  feature: string;
  feature_ar: string | null;
  feature_en: string | null;
  user_id: string | null;
  name_ar: string | null;
  name_en: string | null;
  operation: string | null;
  class: AiCallClass;
  sar: number | null;
}

export interface AiInvoice {
  id: string;
  number: string;
  month: string;
  status: 'issued' | 'paid' | 'void';
  issued_at: string;
  due_on: string;
  currency: 'SAR';
  net_sar: number;
  vat_pct: number;
  vat_sar: number;
  total_sar: number;
  lines: { description_ar: string; description_en: string; quantity: number; unit_sar: number; net_sar: number }[];
  issuer: Record<string, string>;
  buyer: Record<string, string>;
  connector_status: 'not_connected' | 'pending' | 'sent' | 'failed';
  connector_url: string | null;
  paid_at: string | null;
  paid_method: 'bank_transfer' | 'card' | null;
  statement: {
    allowance_sar: number; used_sar: number; over_sar: number; prepaid_sar: number; extra_sar: number;
    by_feature: { feature: string; label_ar: string | null; label_en: string | null; calls: number; sar: number }[];
  } | null;
  can_pay: boolean;
}

export interface AiEstimate {
  feature: string;
  label_ar: string;
  label_en: string;
  units: number;
  basis: 'history' | 'limit';
  calls_seen: number;
  per_unit_sar: number;
  estimate_sar: number;
  fits: boolean;
  paused: boolean;
  remaining_sar: number | null;
}

export interface AiNotice {
  id: string;
  title_ar: string;
  title_en: string | null;
  body_ar: string | null;
  body_en: string | null;
  url: string | null;
  created_at: string;
}

export interface AiPayment { id: string; purpose: 'topup' | 'invoice'; status: 'started' | 'paid' | 'failed'; amount_sar: number; vat_sar: number; total_sar: number; paid_at: string | null; invoice_id: string | null }

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new Error('The database is not configured.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

async function authHeader(): Promise<Record<string, string>> {
  if (!supabase) return {};
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** A card payment goes through the server, which talks to the payment provider. */
async function post<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await authHeader()) }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
  return json;
}

export const aiUsageApi = {
  load: (month: string | null) => rpc<AiUsage>('app_ai_usage', { p_month: month }),
  actions: (month: string, feature: string | null, userId: string | null, before: AiAction | null, limit = 50) => rpc<AiAction[]>('app_ai_usage_actions', {
    p_month: month, p_feature: feature, p_user_id: userId, p_before: before?.at ?? null, p_before_id: before?.id ?? null, p_limit: limit,
  }),
  saveSettings: (ceilingSar: number | null, alertPcts: number[], alertUserIds: string[], version: number) => rpc<AiUsage>('app_ai_settings_save', {
    p_ceiling_sar: ceilingSar, p_alert_pcts: alertPcts, p_alert_user_ids: alertUserIds, p_version: version,
  }),
  setFeature: (feature: string, on: boolean) => rpc<AiUsage>('app_ai_feature_set', { p_feature: feature, p_on: on }),
  invoice: (id: string) => rpc<AiInvoice>('app_ai_invoice', { p_id: id }),
  estimate: (feature: string, units: number) => rpc<AiEstimate>('app_ai_estimate', { p_feature: feature, p_units: units }),
  paymentStatus: (id: string) => rpc<AiPayment>('app_ai_payment_status', { p_id: id }),
  startTopup: (amountSar: number) => post<{ payment_id: string; url: string }>('/api/ai-billing/pay', { purpose: 'topup', amount_sar: amountSar }),
  payInvoice: (invoiceId: string) => post<{ payment_id: string; url: string }>('/api/ai-billing/pay', { purpose: 'invoice', invoice_id: invoiceId }),
  confirmPayment: (paymentId: string) => post<AiPayment>('/api/ai-billing/confirm', { payment_id: paymentId }),
};
export type AiUsageApi = typeof aiUsageApi;

export async function loadAiNotices(): Promise<AiNotice[]> {
  if (!supabase) return [];
  return (await rpc<AiNotice[] | null>('app_ai_notices')) ?? [];
}

export const markAiNoticeRead = (id: string) => rpc<void>('app_ai_notice_read', { p_id: id });

/** Share of the ceiling used, 0 to 100, or null when there is no ceiling to measure against. */
export function usedShare(u: Pick<AiUsage, 'used_sar' | 'ceiling_sar'>): number | null {
  if (u.ceiling_sar === null || u.ceiling_sar === undefined) return null;
  if (u.ceiling_sar <= 0) return u.used_sar > 0 ? 100 : 0;
  return Math.min(100, Math.max(0, (u.used_sar / u.ceiling_sar) * 100));
}

/** What a paused feature's reason means to the company, in its words. */
export function pauseText(reason: AiPauseReason | null, isAr: boolean): string {
  switch (reason) {
    case 'rejected_key': return isAr ? 'رفض مزوّد الذكاء الاصطناعي مفتاح وصل؛ تُعاد المحاولة كل ساعة' : 'The AI provider refused Wassel\'s key; it tries again every hour';
    case 'quota': return isAr ? 'بلغ حساب المزوّد حدّه؛ تُعاد المحاولة كل ساعة' : 'The provider account hit its limit; it tries again every hour';
    case 'failures': return isAr ? 'فشلت عدة طلبات متتالية؛ تُعاد المحاولة بعد قليل' : 'Several calls failed in a row; it tries again shortly';
    case 'manual': return isAr ? 'أوقفه أحد المشرفين' : 'Paused by an admin';
    default: return '';
  }
}

/** How an AI action shows on the page: billed, or why it was not. */
export function classText(c: AiCallClass, isAr: boolean): string {
  switch (c) {
    case 'billable': return isAr ? 'محتسب' : 'Charged';
    case 'failed': return isAr ? 'فشل، غير محتسب' : 'Failed, not charged';
    case 'unknown': return isAr ? 'تكلفة غير معروفة بعد، غير محتسب' : 'Cost not known yet, not charged';
    case 'wassel': return isAr ? 'عمل وصل، غير محتسب' : 'Wassel\'s own work, not charged';
    case 'blocked': return isAr ? 'مرفوض، غير محتسب' : 'Refused, not charged';
    default: return isAr ? 'قيد المراجعة' : 'Being checked';
  }
}

/** The label of a month (YYYY-MM-01), read in the middle of the month so it never slips. */
export function monthText(month: string, isAr: boolean): string {
  const when = new Date(`${month.slice(0, 7)}-15T12:00:00+03:00`);
  return Number.isNaN(when.getTime()) ? month : when.toLocaleDateString(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'Asia/Riyadh' });
}

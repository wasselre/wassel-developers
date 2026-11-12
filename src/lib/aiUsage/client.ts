/**
 * The browser's reads and writes for a company's AI use and billing (docs/ai-billing.md). The
 * database checks each permission and every value: ai.usage_view reads, ai.usage_manage sets the
 * ceiling and alerts, ai.billing_pay pays by card. Everything here names features, never
 * suppliers or models. Every read throws when it fails: an empty page must only ever mean no use.
 */
import { supabase } from '@/lib/supabase';
import { sar } from '@/lib/commerce/format';

export type AiFeatureState = 'on' | 'paused';
export type AiPauseReason = 'failures' | 'rejected_key' | 'quota' | 'manual';
export type AiCallClass = 'billable' | 'failed' | 'unknown' | 'priced_late' | 'wassel' | 'blocked' | null;
/** Why a feature that is on cannot start a call now: the ceiling, too little left for its usual call, its hourly limit. */
export type AiBlocked = 'budget_reached' | 'budget_tight' | 'hourly_cap' | 'feature_paused';
/** This month: open, close to the ceiling (larger tasks wait), or closed (nothing fits). */
export type AiBudgetState = 'open' | 'tight' | 'closed';

export interface AiFeatureUse {
  key: string;
  label_ar: string;
  label_en: string;
  state: AiFeatureState;
  paused_reason: AiPauseReason | null;
  paused_at: string | null;
  retry_at: string | null;
  /** Server-classified Wassel-side organization spend-cap pause. */
  paused_kind?: 'spend_cap' | null;
  /** Undefined while an older server does not expose edition entitlements yet. */
  in_plan?: boolean;
  /** False while this registry row has no product lane to show yet. */
  shown?: boolean;
  /** Current month only: why its next call would wait, if it would. */
  blocked: AiBlocked | null;
  /** Items of this feature waiting in their queues for AI budget. */
  waiting: number;
  calls: number;
  sar: number;
  failed: number;
}

export function featureVisible(feature: Pick<AiFeatureUse, 'shown' | 'calls' | 'sar'>): boolean {
  return feature.shown !== false || Number(feature.calls) > 0 || Number(feature.sar) !== 0;
}

export interface AiPersonUse { user_id: string | null; name_ar: string | null; name_en: string | null; calls: number; sar: number }
export interface AiDayUse { day: string; calls: number; sar: number }
export interface AiInvoiceRef { id: string; number: string; status: 'issued' | 'paid' | 'void'; total_sar: number; due_on: string }
export interface AiMonthRef {
  month: string; used_sar: number; allowance_sar: number; closed: boolean;
  /** Closed months: beyond the allowance, what credit paid, what was invoiced, and what Wassel took on. */
  from_credit_sar: number; extra_sar: number; absorbed_sar: number;
  invoice: AiInvoiceRef | null;
}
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
  /** Current month only. */
  budget_state: AiBudgetState | null;
  over_sar: number;
  /** Beyond the allowance: paid from prepaid credit, to be invoiced (up to the approved ceiling), and above it (never charged). */
  from_credit_sar: number;
  extra_sar: number;
  absorbed_sar: number;
  /** Current month: the most the ceiling lets be invoiced, before VAT. */
  max_extra_sar: number | null;
  reached_at: string | null;
  vat_pct: number;
  waiting: Partial<Record<string, number>>;
  calls: { billable: number; failed: number; unknown: number; free: number; refused: number; priced_late: number };
  /** Whether this company sends push notifications, so alerts reach phones too. */
  push_on: boolean;
  /** About where Wassel's provider limit for the company stops its Anthropic-powered AI, in riyals billed; null when unknown. */
  provider_ceiling_sar: number | null;
  /** Who manages AI use (can raise the ceiling), for viewers to ask. */
  admins: { name_ar: string | null; name_en: string | null }[];
  /** Wassel's stored support contact; older rows can contain malformed values, checked before display. */
  support: { email?: unknown; phone?: unknown };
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
  credit_note_ref: string | null;
  credit_note_url: string | null;
  credit_note_at: string | null;
  paid_at: string | null;
  paid_method: 'bank_transfer' | 'card' | null;
  statement: AiStatement | null;
  can_pay: boolean;
}

/** A month's statement as the company sees it: features, never suppliers, models or cost. */
export interface AiStatement {
  month: string;
  allowance_sar: number;
  approved_ceiling_sar?: number;
  used_sar: number;
  over_sar: number;
  prepaid_sar: number;
  extra_sar: number;
  absorbed_sar?: number;
  vat_pct: number;
  vat_sar: number;
  total_sar: number;
  by_feature: { feature: string; label_ar: string | null; label_en: string | null; calls: number; sar: number }[];
  closed?: boolean;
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

interface AiFeaturePlan { key: string; in_plan: boolean; shown?: boolean }
let lastFeaturePlans: AiFeaturePlan[] | null = null;

function readRpcNotInstalled(error: unknown, name: string): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /\b(?:PGRST202|42883)\b/.test(message)
    || (message.includes(name) && /could not find|does not exist|not found/i.test(message));
}

function featurePlansNotInstalled(error: unknown): boolean {
  return readRpcNotInstalled(error, 'app_ai_features_in_plan');
}

function mergeFeaturePlans(usage: AiUsage, plans: AiFeaturePlan[] | null): AiUsage {
  if (plans === null) return usage;
  const byKey = new Map(plans.map((plan) => [plan.key, plan]));
  return { ...usage, features: usage.features.map((feature) => {
    const plan = byKey.get(feature.key);
    if (!plan) return feature;
    return { ...feature, in_plan: plan.in_plan, ...(typeof plan.shown === 'boolean' ? { shown: plan.shown } : {}) };
  }) };
}

async function withFeaturePlans(read: Promise<AiUsage>, strict = true): Promise<AiUsage> {
  const usage = await read;
  try {
    const plans = await rpc<AiFeaturePlan[] | null>('app_ai_features_in_plan');
    lastFeaturePlans = plans ?? [];
    return mergeFeaturePlans(usage, lastFeaturePlans);
  } catch (error) {
    // During a rolling deploy, an older database keeps its previous feature controls.
    if (featurePlansNotInstalled(error)) return usage;
    if (strict) throw error;
    // A successful write stays successful when its companion plan read fails.
    return mergeFeaturePlans(usage, lastFeaturePlans);
  }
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
  load: (month: string | null) => withFeaturePlans(rpc<AiUsage>('app_ai_usage', { p_month: month })),
  billingMode: async (): Promise<string> => {
    try { return await rpc<string>('app_ai_billing_mode'); }
    catch (error) {
      if (readRpcNotInstalled(error, 'app_ai_billing_mode')) return 'ai_postpaid';
      throw error;
    }
  },
  actions: (month: string, feature: string | null, userId: string | null, before: AiAction | null, limit = 50) => rpc<AiAction[]>('app_ai_usage_actions', {
    p_month: month, p_feature: feature, p_user_id: userId, p_before: before?.at ?? null, p_before_id: before?.id ?? null, p_limit: limit,
  }),
  saveSettings: (ceilingSar: number | null, alertPcts: number[], alertUserIds: string[], version: number) => withFeaturePlans(rpc<AiUsage>('app_ai_settings_save', {
    p_ceiling_sar: ceilingSar, p_alert_pcts: alertPcts, p_alert_user_ids: alertUserIds, p_version: version,
  }), false),
  setFeature: (feature: string, on: boolean) => withFeaturePlans(rpc<AiUsage>('app_ai_feature_set', { p_feature: feature, p_on: on }), false),
  invoice: (id: string) => rpc<AiInvoice>('app_ai_invoice', { p_id: id }),
  statement: (month: string) => rpc<AiStatement>('app_ai_statement', { p_month: month }),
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

/** Wassel's usable contact as one printable line; the phone's own spaces never wrap. */
export function aiSupportContact(support: AiUsage['support'] | null | undefined): string {
  const storedEmail = support?.email;
  const storedPhone = support?.phone;
  const trimmedEmail = typeof storedEmail === 'string' ? storedEmail.trim() : '';
  const trimmedPhone = typeof storedPhone === 'string' ? storedPhone.trim() : '';
  const email = /^[^\s@]+@[^\s@]+$/.test(trimmedEmail) ? trimmedEmail : '';
  const phone = /\d/.test(trimmedPhone) ? trimmedPhone.replace(/ /g, '\u{00a0}') : '';
  return [email, phone].filter(Boolean).join(' · ');
}

/** What an ordinary paused feature's reason means to the company, in its words. */
export function pauseText(reason: AiPauseReason | null, isAr: boolean, contact?: string): string {
  const oneLine = contact?.replace(/ /g, '\u{00a0}');
  const at = oneLine ? (isAr ? ` على \u2068${oneLine}\u2069` : ` at ${oneLine}`) : '';
  switch (reason) {
    case 'rejected_key': return isAr ? `مشكلة من جهة وصل. تُعاد المحاولة كل ساعة، وإن بقيت متوقفة فتواصل مع وصل${at}` : `a problem on Wassel's side. It tries again every hour; if it stays paused, contact Wassel${at}`;
    case 'quota': return isAr ? `مشكلة من جهة وصل: بلغ حسابها لدى المزوّد حدّه. تُعاد المحاولة كل ساعة، وإن بقيت متوقفة فتواصل مع وصل${at}` : `a problem on Wassel's side: its provider account hit its limit. It tries again every hour; if it stays paused, contact Wassel${at}`;
    case 'failures': return isAr ? 'فشلت عدة طلبات متتالية، وتُعاد المحاولة بعد قليل' : 'several AI actions failed in a row; it tries again shortly';
    case 'manual': return isAr ? 'أوقفها أحد المشرفين' : 'Paused by an admin';
    default: return '';
  }
}

/** An unavailable feature explains the next step; true or unknown plan data adds no warning. */
export function featurePlanText(inPlan: boolean | undefined, isAr: boolean, canManage = false, contact = ''): string {
  if (inPlan !== false) return '';
  if (!canManage) return isAr ? 'ليست ضمن باقتك. اطلب من أحد المشرفين.' : 'Not in your plan. Ask an admin.';
  const at = contact ? (isAr ? ` على \u2068${contact}\u2069` : ` at ${contact}`) : '';
  return isAr ? `ليست ضمن باقتك. تواصل مع وصل${at}.` : `Not in your plan. Ask Wassel${at}.`;
}

/** Only Wassel can fix a refused key or a provider account: the company has nothing to resume. */
export function canResume(reason: AiPauseReason | null): boolean {
  return reason === 'manual' || reason === 'failures';
}

/** Why a feature that is on would wait now; for the WhatsApp assistant, what that means for chats. */
export function blockedText(b: AiBlocked | null, isAr: boolean, feature?: string): string {
  if (feature === 'whatsapp_assistant' && (b === 'budget_reached' || b === 'budget_tight')) {
    return isAr ? 'تتحوّل المحادثات إلى فريقك حتى يُرفع السقف' : 'Chats go to your team until the ceiling is raised';
  }
  if (feature === 'whatsapp_assistant' && b === 'hourly_cap') {
    return isAr ? 'تتحوّل المحادثات إلى فريقك حتى تنتهي الساعة' : 'Chats go to your team until the hour is over';
  }
  switch (b) {
    case 'budget_reached': return isAr ? 'تنتظر: بلغ الاستخدام سقف هذا الشهر' : 'Waiting: this month\'s ceiling is reached';
    case 'budget_tight': return isAr ? 'تنتظر: المتبقي هذا الشهر لا يكفي لمهمتها المعتادة' : 'Waiting: too little is left this month for its usual task';
    case 'hourly_cap': return isAr ? 'تنتظر: بلغت الحد المسموح في الساعة' : 'Waiting: its hourly limit is reached';
    default: return '';
  }
}

/** Known settings-save refusals in the reader's language; null leaves the server's words visible. */
export function aiSaveRefusal(message: string, isAr: boolean): string | null {
  if (message.includes('version_mismatch')) return isAr ? 'غيّر شخص آخر هذه الإعدادات. حدّث الصفحة وحاول مرة أخرى.' : 'Someone else changed this. Refresh and try again.';
  if (message.startsWith('Permission required')) return isAr ? 'لم يُحفظ: صلاحية إدارة استخدام الذكاء الاصطناعي مطلوبة.' : 'Not saved: permission to manage AI use is required.';
  if (message === 'The ceiling is 0 to 10,000,000 riyals, to the halala') return isAr ? 'السقف من 0 إلى 10,000,000 ريال، حتى الهللة.' : `${message}.`;
  if (message === 'Choose active people only') return isAr ? 'اختر أشخاصًا نشطين فقط.' : `${message}.`;
  return null;
}

export type AiReadSubject = 'usage' | 'invoice' | 'actions' | 'payment';

/** People get a safe next step, never transport or database diagnostics. Call at render time so a language switch translates an existing failure. */
export function aiReadError(error: unknown, isAr: boolean, subject: AiReadSubject = 'usage'): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (/permission required|permission denied|not authorized/i.test(message)) {
    return isAr
      ? 'لا تملك صلاحية قراءة هذه البيانات. اطلب من مشرف منحك الوصول أو فتحها لك.'
      : 'You do not have permission to read this. Ask an admin to grant access or open it for you.';
  }
  if (subject === 'invoice' && /no[ _-]such[ _-]invoice|invoice not found/i.test(message)) {
    return isAr
      ? 'لم نجد هذه الفاتورة. تحقّق من الرابط، أو اطلب من مشرف مراجعة قائمة الكشوف والفواتير.'
      : 'This invoice was not found. Check the link, or ask an admin to review Statements and invoices.';
  }
  const what = subject === 'invoice'
    ? isAr ? 'الفاتورة' : 'The invoice'
    : subject === 'actions'
      ? isAr ? 'عمليات الذكاء الاصطناعي' : 'The AI actions'
      : subject === 'payment'
        ? isAr ? 'حالة الدفع' : 'The payment status'
        : isAr ? 'بيانات استخدام الذكاء الاصطناعي' : 'The AI usage information';
  return isAr
    ? `تعذّرت قراءة ${what}. تحقّق من اتصالك ثم أعد المحاولة؛ إن استمرت المشكلة فاطلب مساعدة مشرف أو تواصل مع وصل.`
    : `${what} could not be read. Check your connection and retry; if this continues, ask an admin for help or contact Wassel.`;
}

/** Raw failures remain available to developers without putting them in front of people. */
export function reportAiReadError(context: string, error: unknown): void {
  console.error(`[AI billing] ${context}`, error);
}

/** How an AI action shows on the page: billed, or why it was not. */
export function classText(c: AiCallClass, isAr: boolean): string {
  switch (c) {
    case 'billable': return isAr ? 'محتسب' : 'Charged';
    case 'failed': return isAr ? 'فشل، غير محتسب' : 'Failed, not charged';
    case 'unknown': return isAr ? 'تكلفة غير معروفة بعد، غير محتسب' : 'Cost not known yet, not charged';
    case 'priced_late': return isAr ? 'لم تُعرف تكلفته وقتها، غير محتسب' : 'Cost not known at the time, not charged';
    case 'wassel': return isAr ? 'عمل وصل، غير محتسب' : 'Wassel\'s own work, not charged';
    case 'blocked': return isAr ? 'مرفوض، غير محتسب' : 'Refused, not charged';
    default: return isAr ? 'قيد المراجعة' : 'Being checked';
  }
}

/** Riyals as the AI pages show them: a real amount below one halala reads as such, never as 0. */
export function aiSar(v: unknown, isAr: boolean): string {
  const n = Number(v);
  if (v !== null && v !== undefined && v !== '' && Number.isFinite(n) && n > 0 && n < 0.005) return isAr ? 'أقل من 0.01\u00a0ر.س' : 'under 0.01\u00a0SAR';
  // A non-breaking space keeps the amount and its currency on one line.
  return sar(v, isAr).replace(' ', '\u00a0');
}

/** A count with thousands separators, in the page's digits. */
export function countText(n: number | null | undefined, isAr: boolean): string {
  return Number(n ?? 0).toLocaleString(isAr ? 'ar-SA-u-nu-latn' : 'en-US');
}

/** The day of an instant in Riyadh (an invoice's issue time), never the UTC date. */
export function instantDay(at: string | null | undefined, isAr: boolean): string {
  if (!at) return '—';
  const when = new Date(at);
  return Number.isNaN(when.getTime()) ? String(at) : when.toLocaleDateString(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { dateStyle: 'medium', timeZone: 'Asia/Riyadh' });
}

/** The label of a month (YYYY-MM-01), read in the middle of the month so it never slips. */
export function monthText(month: string, isAr: boolean): string {
  const when = new Date(`${month.slice(0, 7)}-15T12:00:00+03:00`);
  return Number.isNaN(when.getTime()) ? month : when.toLocaleDateString(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'Asia/Riyadh' });
}

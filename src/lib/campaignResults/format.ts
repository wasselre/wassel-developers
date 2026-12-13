/**
 * Words and figures for the cost per signed reservation report (docs/campaign-results.md).
 * Pure: the report's numbers come from SQL; this only says them, and never turns an unknown
 * spend into a number.
 */
import { money } from '@/components/ui/standard/format';
import type { AttributionModel, CampaignLine, CostReason, SpendReason, SpendStatus } from './client';

type Words = [string, string];

export const SPEND_STATUS_LABEL: Record<SpendStatus, Words> = {
  known: ['معروف', 'Known'],
  partial: ['جزئي', 'Partial'],
  unknown: ['غير معروف', 'Unknown'],
};

export const SPEND_REASON_LABEL: Record<SpendReason, Words> = {
  no_meta_campaign: ['لا توجد حملة ميتا مرتبطة بهذه الحملة', 'No Meta campaign is linked to this campaign'],
  never_imported: ['لم تُستورد أرقام ميتا بعد', 'Meta’s numbers have never been imported'],
  meta_campaign_not_in_account: ['حملة ميتا المرتبطة ليست في حساب الإعلانات المربوط', 'A linked Meta campaign is not in the connected ad account'],
  outside_import: ['الفترة أطول مما استُورد من أرقام ميتا', 'The period reaches beyond the Meta numbers imported'],
};

export const COST_REASON_LABEL: Record<CostReason, Words> = {
  spend_unknown: ['الإنفاق غير معروف', 'Spend unknown'],
  spend_partial: ['الإنفاق معروف جزئياً', 'Spend only partly known'],
  no_signed_reservations: ['لا حجوزات موقّعة', 'No signed reservations'],
};

export const MODEL_LABEL: Record<AttributionModel, Words> = {
  last: ['آخر تواصل قبل الحجز', 'Last touch before the record'],
  first: ['أول تواصل للعميل', 'The client’s first touch'],
};

export const MODEL_DEFINITION: Record<AttributionModel, Words> = {
  last: [
    'تُنسب الزيارة أو الحجز إلى آخر حملة تواصل منها العميل قبل إنشائه، كما كانت معروفة وقتها.',
    'A visit or reservation is credited to the last campaign that touched the client before it was made, as known at that moment.',
  ],
  first: [
    'تُنسب الزيارة أو الحجز إلى أول حملة جاء منها العميل، كما كانت معروفة وقت إنشائه.',
    'A visit or reservation is credited to the first campaign the client came from, as known when it was made.',
  ],
};

export const SIGNED_DEFINITION: Words = [
  'الحجز الموقّع: وقّعه العميل عبر الرابط، أو أرفق الموظف النموذج الموقّع ورقياً. يُحسب في يوم توقيعه.',
  'A signed reservation: the client signed on the link, or the agent attached the paper-signed form. It counts on the day it was signed.',
];

export const RESERVATION_STATUS_LABEL: Record<string, Words> = {
  draft: ['طلب حجز', 'Requested'],
  confirmed: ['مؤكد', 'Confirmed'],
  sold: ['مباع', 'Sold'],
  cancelled: ['ملغي', 'Cancelled'],
  expired: ['منتهٍ', 'Expired'],
};

/** A reservation's status in words; an unknown value is shown as it is, never hidden. */
export function reservationStatusText(status: string | null, isAr: boolean): string {
  const words = status ? RESERVATION_STATUS_LABEL[status] : undefined;
  return words ? words[isAr ? 0 : 1] : status ?? '—';
}

const number = (v: number | string | null | undefined): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Money in the account's currency, or null when there is no amount to say. */
export function moneyText(v: number | string | null | undefined, currency: string | null, isAr: boolean): string | null {
  const n = number(v);
  if (n === null) return null;
  // Latin digits in both languages (B6.1).
  if (currency === 'SAR' || !currency) return money(n, isAr ? 'ar' : 'en');
  return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n)} ${currency}`;
}

/** The spend cell: the amount when known, "at least" the known part when partial, a dash when unknown. */
export function spendText(line: Pick<CampaignLine, 'spend' | 'spend_status'>, currency: string | null, isAr: boolean): string {
  if (line.spend_status === 'unknown') return '—';
  const m = moneyText(line.spend, currency, isAr);
  if (!m) return '—';
  return line.spend_status === 'partial' ? (isAr ? `${m} على الأقل` : `at least ${m}`) : m;
}

/** The cost cell: the cost per signed reservation, or why there is none. */
export function costText(line: Pick<CampaignLine, 'cost_per_signed' | 'cost_reason'>, currency: string | null, isAr: boolean): string {
  const m = moneyText(line.cost_per_signed, currency, isAr);
  if (m) return m;
  return line.cost_reason ? COST_REASON_LABEL[line.cost_reason][isAr ? 0 : 1] : '—';
}

/** A period ending today (Riyadh) of the given length in days, as the report takes it. */
export function periodEndingToday(days: number, today: string): { from: string; to: string } {
  const end = Date.parse(`${today}T12:00:00Z`);
  return { from: new Date(end - (days - 1) * 86_400_000).toISOString().slice(0, 10), to: today };
}

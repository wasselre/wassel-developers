/**
 * Words for Marketing «النتائج» (docs/marketing/results.md). Pure: the numbers come from the database; this only says
 * them. An unknown number is said as unknown, never as zero, and «ما الذي تغيّر» is built from the numbers alone.
 * Digits are Latin in both languages (design standard B6.1).
 */
import { money } from '@/components/ui/standard/format';
import type { JourneyEventKind, JourneyStep, ReportPeriod, ReportSection, ResultsLine, ResultsReport, RoasStatus, SpendStatus } from './api';

type Lang = 'ar' | 'en';
const fmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
export const num = (n: number) => fmt.format(n);

/** Arabic counting: 1 «عميل واحد», 2 «عميلان», 3–10 «3 عملاء», 11–99 «11 عميلًا», 100, 101, 102… «100 عميل». */
export function countAr(n: number, one: string, two: string, few: string, many: string): string {
  if (n === 0) return `لا ${few}`;
  if (n === 1) return `${one} واحد`;
  if (n === 2) return two;
  if (n % 100 >= 3 && n % 100 <= 10) return `${num(n)} ${few}`;
  if (n >= 100 && n % 100 <= 2) return `${num(n)} ${one}`;
  return `${num(n)} ${many}`;
}
/** «وصل 5 عملاء جدد» with the adjective agreeing: 1 «عميل جديد واحد», 2 «عميلان جديدان», 11+ «12 عميلًا جديدًا». */
export function newClientsAr(n: number): string {
  if (n === 0) return 'لم يصل عملاء جدد';
  if (n === 1) return 'وصل عميل جديد واحد';
  if (n === 2) return 'وصل عميلان جديدان';
  if (n % 100 >= 3 && n % 100 <= 10) return `وصل ${num(n)} عملاء جدد`;
  return `وصل ${num(n)} عميلًا جديدًا`;
}
const clientsEn = (n: number, adjective = '') => `${num(n)} ${adjective}${n === 1 ? 'client' : 'clients'}`;

// ---------------------------------------------------------------- sources
const CHANNEL: Record<string, [string, string]> = {
  paid_ad: ['إعلان مدفوع', 'Paid ad'],
  organic: ['منشورات الحسابات', 'Organic posts'],
  referral: ['توصية', 'Referral'],
  direct: ['تواصل مباشر', 'Direct'],
  // Campaign links and WhatsApp codes credit as `offline` (Campaigns); a named exhibition or billboard as `other`.
  offline: ['حملة ميدانية', 'Field campaign'],
  other: ['مصدر آخر', 'Other source'],
};
const ANSWER: Record<string, [string, string]> = {
  exhibition: ['معرض', 'Exhibition'],
  billboard: ['لوحة إعلانية', 'Billboard'],
  referral: ['توصية', 'Referral'],
  ad: ['إعلان', 'Ad'],
  broker: ['وسيط', 'Broker'],
  other: ['غير ذلك', 'Other'],
};

export interface SourceWords { label: string; hint: string | null }
/** A source key from the database: `channel:<x>` (a recorded touch), `answer:<x>` (what the client said) or `not_recorded`. */
export function sourceWords(key: string, lang: Lang): SourceWords {
  const i = lang === 'ar' ? 0 : 1;
  if (key.startsWith('channel:')) {
    const c = key.slice(8);
    return { label: CHANNEL[c]?.[i] ?? c, hint: lang === 'ar' ? 'مسجّل في الحملات' : 'Recorded by a campaign' };
  }
  if (key.startsWith('answer:')) {
    const a = key.slice(7);
    return { label: ANSWER[a]?.[i] ?? a, hint: lang === 'ar' ? 'حسب إجابة العميل' : 'As the client said' };
  }
  return { label: lang === 'ar' ? 'غير مسجّل' : 'Not recorded', hint: null };
}
export const sourceLabel = (key: string, lang: Lang) => sourceWords(key, lang).label;

// ---------------------------------------------------------------- steps
const STEP: Record<JourneyStep, [string, string]> = {
  interest: ['مهتم', 'Interested'],
  visit: ['زار', 'Visited'],
  booking: ['وقّع حجزًا', 'Signed a reservation'],
  sale: ['اشترى', 'Bought'],
};
export const stepLabel = (step: JourneyStep, lang: Lang) => STEP[step][lang === 'ar' ? 0 : 1];

const EVENT: Record<JourneyEventKind, [string, string]> = {
  ad_arrival: ['وصل من إعلان', 'Arrived from an ad'],
  touch: ['تواصل من حملة', 'Campaign touch'],
  added: ['أُضيف إلى المبيعات', 'Added to Sales'],
  visit: ['زيارة', 'Visit'],
  booking: ['حجز موقّع', 'Signed reservation'],
  sale: ['بيع', 'Sale'],
};
export const eventLabel = (kind: JourneyEventKind, lang: Lang) => EVENT[kind][lang === 'ar' ? 0 : 1];

// ---------------------------------------------------------------- money and return
export function moneyWords(value: number | null, currency: string | null, lang: Lang): string {
  if (value === null) return lang === 'ar' ? 'غير معروف' : 'Unknown';
  if (!currency || currency === 'SAR') return money(value, lang);
  return `${num(value)} ${currency}`;
}

/** The spend cell: known, «at least» the known part, unknown, or «—» when nothing could be spent (a source, a month). */
export function spendWords(line: Pick<ResultsLine, 'spend' | 'spend_status'>, currency: string | null, lang: Lang): string {
  const s: SpendStatus = line.spend_status;
  if (s === 'none') return '—';
  // Partial with nothing known yet is unknown, never «at least 0» (P13.S3.5).
  if (s === 'unknown' || line.spend === null || (s === 'partial' && !line.spend)) return lang === 'ar' ? 'غير معروف' : 'Unknown';
  const amount = moneyWords(line.spend, currency, lang);
  return s === 'partial' ? (lang === 'ar' ? `${amount} على الأقل` : `At least ${amount}`) : amount;
}

/** Sales value: known, «at least» when some sales have no price, unknown when none has. */
export function valueWords(line: Pick<ResultsLine, 'sales' | 'sales_value' | 'value_status'>, currency: string | null, lang: Lang): string {
  if (line.sales === 0) return '—';
  if (line.value_status === 'unknown' || line.sales_value === null) return lang === 'ar' ? 'السعر غير مسجّل' : 'Price not recorded';
  const amount = moneyWords(line.sales_value, currency, lang);
  return line.value_status === 'partial' ? (lang === 'ar' ? `${amount} على الأقل` : `At least ${amount}`) : amount;
}

/** Return on ad spend: «×4.2» (sales value for each riyal spent), «at least» when some prices are missing, else why not. */
export function roasWords(line: Pick<ResultsLine, 'roas' | 'roas_status' | 'spend_status' | 'spend' | 'sales' | 'value_status'>, lang: Lang): string {
  const status: RoasStatus = line.roas_status;
  if (line.roas !== null && status !== 'unknown') {
    const x = `×${num(line.roas)}`;
    return status === 'at_least' ? (lang === 'ar' ? `${x} على الأقل` : `At least ${x}`) : x;
  }
  return roasWhyNot(line, lang);
}
export function roasWhyNot(line: Pick<ResultsLine, 'spend_status' | 'spend' | 'sales' | 'value_status'>, lang: Lang): string {
  const ar = lang === 'ar';
  if (line.spend_status === 'none') return '—';
  if (line.spend_status !== 'known') return ar ? 'لا يُحسب: الإنفاق غير مكتمل' : 'Not worked out: spend incomplete';
  if (!line.spend) return ar ? 'لا إنفاق' : 'No spend';
  if (line.sales === 0) return ar ? 'لا مبيعات بعد' : 'No sales yet';
  return ar ? 'لا يُحسب: أسعار البيع غير مسجّلة' : 'Not worked out: sale prices not recorded';
}

export function costWords(value: number | null, line: Pick<ResultsLine, 'spend_status' | 'spend'>, count: number, currency: string | null, lang: Lang): string {
  if (value !== null) return moneyWords(value, currency, lang);
  const ar = lang === 'ar';
  if (line.spend_status === 'none') return '—';
  if (line.spend_status !== 'known') return ar ? 'لا تُحسب: الإنفاق غير مكتمل' : 'Not worked out: spend incomplete';
  return count === 0 ? '—' : ar ? 'لا إنفاق' : 'No spend';
}

/** «من الاهتمام إلى البيع»: the share of one step that reached the next, or null when nobody was at the first. */
export function rate(from: number, to: number): number | null {
  return from > 0 ? Math.round((to / from) * 1000) / 10 : null;
}
export const rateWords = (r: number | null) => (r === null ? '—' : `${num(r)}%`);

// ---------------------------------------------------------------- what changed and why
interface ChangeLabels { label: (line: ResultsLine) => string }
function delta(now: number, before: number) { return now - before; }
function pct(now: number, before: number): number | null { return before > 0 ? Math.round(((now - before) / before) * 100) : null; }

/**
 * Up to four short sentences: how the new interest, signed reservations and sales moved against the same length just
 * before, the line that moved them most, and what keeps the return from being worked out. Nothing is said that the
 * numbers do not show.
 */
export function whatChanged(report: ResultsReport, lang: Lang, labels: ChangeLabels): string[] {
  const ar = lang === 'ar';
  const now = report.totals;
  const out: string[] = [];
  const prev = report.previous?.totals ?? null;
  if (!prev) {
    out.push(ar ? `${newClientsAr(now.interested)} في هذه الفترة.` : `${clientsEn(now.interested, 'new ')} in this period.`);
  } else {
    const d = delta(now.interested, prev.interested);
    const p = pct(now.interested, prev.interested);
    if (ar) {
      const head = newClientsAr(now.interested);
      const tail = d === 0 ? '، كما في الفترة السابقة' : `، مقابل ${num(prev.interested)} في الفترة السابقة${p !== null ? ` (${d > 0 ? '+' : ''}${num(p)}%)` : ''}`;
      out.push(`${head}${tail}.`);
    } else {
      const tail = d === 0 ? ', the same as the period before' : `, against ${num(prev.interested)} in the period before${p !== null ? ` (${d > 0 ? '+' : ''}${num(p)}%)` : ''}`;
      out.push(`${clientsEn(now.interested, 'new ')}${tail}.`);
    }
    // The line that moved the most, by new clients.
    const before = new Map((report.previous?.rows ?? []).map((r) => [r.key, r]));
    const moved = report.rows.map((r) => ({ r, d: r.interested - (before.get(r.key)?.interested ?? 0) }))
      .concat((report.previous?.rows ?? []).filter((r) => !report.rows.some((x) => x.key === r.key)).map((r) => ({ r, d: -r.interested })))
      .filter((x) => x.d !== 0 && x.r.key !== 'none')
      .sort((a, b) => Math.abs(b.d) - Math.abs(a.d) || a.r.key.localeCompare(b.r.key))[0];
    if (moved && d !== 0 && Math.sign(moved.d) === Math.sign(d)) {
      const name = labels.label(moved.r);
      out.push(ar ? `أكثر ما ${d > 0 ? 'زاد' : 'نقص'}: ${name} (${moved.d > 0 ? '+' : ''}${num(moved.d)}).`
        : `What moved it most: ${name} (${moved.d > 0 ? '+' : ''}${num(moved.d)}).`);
    }
    if (now.bookings !== prev.bookings || now.sales !== prev.sales) {
      out.push(ar
        ? `الحجوزات الموقّعة ${num(now.bookings)} مقابل ${num(prev.bookings)}، والمبيعات ${num(now.sales)} مقابل ${num(prev.sales)}.`
        : `Signed reservations ${num(now.bookings)} against ${num(prev.bookings)}; sales ${num(now.sales)} against ${num(prev.sales)}.`);
    }
  }
  if (now.sales > 0 && now.roas === null) out.push(`${roasWhyNot(now, lang)}.`.replace(/^لا يُحسب/, 'العائد لا يُحسب').replace(/^Not worked out/, 'Return not worked out'));
  return out;
}

// ---------------------------------------------------------------- periods and reports
export const PERIOD_LABEL: Record<ReportPeriod, [string, string]> = {
  last_7: ['آخر 7 أيام', 'Last 7 days'],
  last_30: ['آخر 30 يومًا', 'Last 30 days'],
  this_month: ['هذا الشهر حتى اليوم', 'This month to date'],
  last_month: ['الشهر الماضي', 'Last month'],
  last_quarter: ['الربع الماضي', 'Last quarter'],
  custom: ['فترة أختارها عند الإصدار', 'A period chosen when issuing'],
};
export const SECTION_LABEL: Record<ReportSection, [string, string]> = {
  summary: ['الملخص وما الذي تغيّر', 'Summary and what changed'],
  funnel: ['من الاهتمام إلى البيع', 'From interest to sale'],
  campaigns: ['الحملات', 'Campaigns'],
  sources: ['المصادر', 'Sources'],
  projects: ['المشاريع', 'Projects'],
  journeys: ['مسارات العملاء', 'Client paths'],
};

/** The period ending today, for a choice of days: from (days − 1) days ago to today. */
export function lastDays(days: number, today: string): { from: string; to: string } {
  const end = Date.parse(`${today}T12:00:00Z`);
  return { from: new Date(end - (days - 1) * 86_400_000).toISOString().slice(0, 10), to: today };
}
/** A month key (YYYY-MM) in words: «نوفمبر 2026». */
export function monthWords(month: string, lang: Lang): string {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return month;
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(y, m - 1, 15)));
}
/** A day (YYYY-MM-DD) in words: «3 ديسمبر 2026». */
export function dayWords(day: string | null, lang: Lang): string {
  if (!day) return '—';
  const d = new Date(`${day.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d);
}

import type { FactChange, Freshness, FreshnessState, RuleCondition, RuleMetric } from './api';

/** Riyadh's calendar day of an instant, as YYYY-MM-DD. */
export function riyadhDay(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/** A Riyadh day at the given hour as an instant with its zone (Riyadh has no daylight saving). */
export const riyadhInstant = (day: string, hour = 9) => `${day}T${String(hour).padStart(2, '0')}:00:00+03:00`;

/** The weeks of a month as Sunday-to-Saturday rows of days (Saudi week), with the days outside the month. */
export function monthWeeks(year: number, month: number): string[][] {
  const first = new Date(Date.UTC(year, month, 1));
  const start = new Date(first);
  start.setUTCDate(1 - first.getUTCDay());
  const weeks: string[][] = [];
  const cursor = new Date(start);
  do {
    const week: string[] = [];
    for (let i = 0; i < 7; i++) { week.push(cursor.toISOString().slice(0, 10)); cursor.setUTCDate(cursor.getUTCDate() + 1); }
    weeks.push(week);
  } while (cursor.getUTCMonth() === month && cursor.getUTCFullYear() === year);
  return weeks;
}

const number = (ar: boolean, value: number) => new Intl.NumberFormat(ar ? 'ar-SA' : 'en-SA', { maximumFractionDigits: 2 }).format(value);

export const FACT_LABELS: Record<string, [string, string]> = {
  project_name: ['اسم المشروع', 'Project name'], project_status: ['حالة المشروع', 'Project status'],
  construction_status: ['حالة البناء', 'Construction'], price: ['أسعار الوحدات المتاحة', 'Available unit prices'],
  area: ['مساحات الوحدات المتاحة', 'Available unit areas'], bedrooms: ['غرف النوم', 'Bedrooms'], unit_types: ['أنواع الوحدات', 'Unit types'],
  handover_date: ['موعد التسليم', 'Handover'], down_payment_percent: ['الدفعة الأولى', 'Down payment'],
  during_construction_percent: ['أثناء البناء', 'During construction'], on_handover_percent: ['عند التسليم', 'On handover'],
  post_handover_months: ['أشهر بعد التسليم', 'Months after handover'], payment_plan_summary: ['خطة الدفع', 'Payment plan'],
  location: ['الموقع', 'Location'], city_name: ['المدينة', 'City'], features: ['المزايا', 'Features'], services: ['الخدمات', 'Services'],
  sold_out: ['بيعت كل الوحدات', 'Sold out'],
};
export const factLabel = (key: string, ar: boolean) => FACT_LABELS[key]?.[ar ? 0 : 1] ?? key;

const PERCENT_KEYS = new Set(['down_payment_percent', 'during_construction_percent', 'on_handover_percent']);
const STATUS_WORDS: Record<string, [string, string]> = {
  off_plan: ['على الخارطة', 'Off-plan'], ready: ['جاهز', 'Ready'], under_construction: ['تحت الإنشاء', 'Under construction'],
  completed: ['مكتمل', 'Completed'], planned: ['مخطط', 'Planned'], sold_out: ['مباع بالكامل', 'Sold out'],
};

/** A fact as it reads on screen. Ranges keep their unit; nothing missing turns into a zero. */
export function factValue(key: string, value: unknown, ar: boolean): string {
  if (value === null || value === undefined || value === '') return '—';
  if ((key === 'project_status' || key === 'construction_status') && typeof value === 'string' && STATUS_WORDS[value]) return STATUS_WORDS[value][ar ? 0 : 1];
  if (key === 'handover_date' && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    return new Intl.DateTimeFormat(ar ? 'ar-SA-u-ca-gregory' : 'en-GB', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${value.slice(0, 10)}T00:00:00Z`));
  }
  if (typeof value === 'boolean') return value ? (ar ? 'نعم' : 'Yes') : (ar ? 'لا' : 'No');
  const unit = key === 'price' ? (ar ? ' ر.س' : ' SAR') : key === 'area' ? (ar ? ' م²' : ' m²') : '';
  if (typeof value === 'object' && !Array.isArray(value)) {
    const r = value as Record<string, unknown>;
    const lo = Number(r.min ?? r.from), hi = Number(r.max ?? r.to);
    if (Number.isFinite(lo) && Number.isFinite(hi)) return lo === hi ? `${number(ar, lo)}${unit}` : `${number(ar, lo)} – ${number(ar, hi)}${unit}`;
    const named = r.name_ar ?? r.name_en ?? r.name ?? r.label;
    if (typeof named === 'string') return named;
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return value.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(ar ? '، ' : ', ');
  const percent = ar ? '٪' : '%';
  if (typeof value === 'number') return PERCENT_KEYS.has(key) ? `${number(ar, value)}${percent}` : `${number(ar, value)}${unit}`;
  if (PERCENT_KEYS.has(key) && /^[0-9.]+$/.test(String(value))) return `${number(ar, Number(value))}${percent}`;
  return String(value);
}

/** One line per changed fact: "Available unit prices: 850,000 – 1,200,000 SAR → 900,000 – 1,200,000 SAR". */
export const changeLines = (changes: FactChange[] | null | undefined, ar: boolean) =>
  (changes ?? []).map((c) => `${factLabel(c.key, ar)}: ${factValue(c.key, c.before, ar)}${ar ? ' ← ' : ' → '}${factValue(c.key, c.after, ar)}`);

export const FRESHNESS: Record<FreshnessState, { ar: string; en: string; tone: 'good' | 'warning' | 'danger' | 'neutral' }> = {
  current: { ar: 'يطابق حقائق المشروع', en: 'Matches the project’s facts', tone: 'good' },
  confirmed: { ar: 'تأكّد أنه ما زال صحيحًا', en: 'Confirmed still true', tone: 'good' },
  stale: { ar: 'تغيّرت حقائق المشروع', en: 'Project facts changed', tone: 'danger' },
  project_missing: { ar: 'المشروع غير متاح', en: 'Project unavailable', tone: 'danger' },
  unchecked: { ar: 'اعتُمد قبل حفظ الحقائق', en: 'Approved before facts were kept', tone: 'neutral' },
  no_project: { ar: 'غير مرتبط بمشروع', en: 'Not tied to a project', tone: 'neutral' },
  not_approved: { ar: 'لم يُعتمد بعد', en: 'Not approved yet', tone: 'neutral' },
};
export const blocksRelease = (f: Freshness | undefined) => f?.state === 'stale' || f?.state === 'project_missing';

export const METRIC_LABELS: Record<RuleMetric, [string, string]> = {
  spend: ['الإنفاق', 'Spend'], impressions: ['مرات الظهور', 'Impressions'], link_clicks: ['النقرات على الرابط', 'Link clicks'],
  ctr: ['نسبة النقر ٪', 'Click-through %'], conversations: ['المحادثات', 'Conversations'],
  cost_per_conversation: ['تكلفة المحادثة', 'Cost per conversation'], leads: ['العملاء من الإعلان', 'People from the ad'],
  cost_per_lead: ['تكلفة العميل', 'Cost per person'],
};
const OP_TEXT: Record<string, [string, string]> = { '>': ['أكثر من', 'above'], '>=': ['لا يقل عن', 'at least'], '<': ['أقل من', 'below'], '<=': ['لا يزيد على', 'at most'] };

/** "Cost per conversation above 40 over the last 7 days". */
export function conditionText(c: RuleCondition, windowDays: number, ar: boolean): string {
  const [ma, me] = METRIC_LABELS[c.metric] ?? [c.metric, c.metric];
  const [oa, oe] = OP_TEXT[c.op] ?? [c.op, c.op];
  return ar ? `${ma} ${oa} ${number(true, c.value)} خلال آخر ${number(true, windowDays)} أيام` : `${me} ${oe} ${number(false, c.value)} over the last ${windowDays} days`;
}

import { riyalFirst, withRiyal } from '@/components/ui/standard/format';
import { formatDate } from '@/components/ui/standard/dates';
import type { FactChange, Freshness, FreshnessState, RuleCondition, RuleMetric } from './api';
import { displayNumber } from '../lib/displayNumber';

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

const number = (_ar: boolean, value: unknown) => displayNumber(value, 2);

/**
 * A count with its noun, as Arabic says it: one and two have their own words, 3 to 10 take the
 * plural, 11 to 99 the singular in the accusative, 100 and more the singular. English: one or many.
 *   counted(true, 7, ARABIC.unit) → "7 وحدات"; counted(true, 14, ARABIC.day) → "14 يومًا".
 */
export interface Counted { one: string; two: string; few: string; many: string; hundred?: string; en: [string, string] }
export function counted(ar: boolean, n: number, w: Counted): string {
  if (!ar) return `${number(false, n)} ${n === 1 ? w.en[0] : w.en[1]}`;
  if (n === 1) return w.one;
  if (n === 2) return w.two;
  const mod = n % 100;
  if (mod >= 3 && mod <= 10) return `${number(true, n)} ${w.few}`;
  if (mod >= 11 && mod <= 99) return `${number(true, n)} ${w.many}`;
  return `${number(true, n)} ${w.hundred ?? w.many}`;
}
export const WORDS = {
  unit: { one: 'وحدة واحدة', two: 'وحدتان', few: 'وحدات', many: 'وحدة', en: ['unit', 'units'] },
  day: { one: 'يوم واحد', two: 'يومان', few: 'أيام', many: 'يومًا', hundred: 'يوم', en: ['day', 'days'] },
  campaign: { one: 'حملة واحدة', two: 'حملتان', few: 'حملات', many: 'حملة', en: ['campaign', 'campaigns'] },
  piece: { one: 'عمل واحد', two: 'عملان', few: 'أعمال', many: 'عملًا', hundred: 'عمل', en: ['piece', 'pieces'] },
  step: { one: 'خطوة واحدة', two: 'خطوتان', few: 'خطوات', many: 'خطوة', en: ['step', 'steps'] },
  person: { one: 'شخص واحد', two: 'شخصان', few: 'أشخاص', many: 'شخصًا', hundred: 'شخص', en: ['person', 'people'] },
} satisfies Record<string, Counted>;

/** The order facts are read in, the project's name first; anything new goes last. */
export const FACT_ORDER = ['project_name', 'project_status', 'construction_status', 'city_name', 'location', 'price', 'area', 'bedrooms', 'unit_types',
  'sold_out', 'handover_date', 'down_payment_percent', 'during_construction_percent', 'on_handover_percent', 'post_handover_months', 'payment_plan_summary',
  'features', 'services'];
export const orderFacts = (keys: string[]) => [...new Set(keys)].sort((a, b) => {
  const i = FACT_ORDER.indexOf(a), j = FACT_ORDER.indexOf(b);
  return (i < 0 ? 999 : i) - (j < 0 ? 999 : j) || a.localeCompare(b);
});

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
// Used only when the project's own field has no label for a value (useFactNames reads those first).
const STATUS_WORDS: Record<string, [string, string]> = {
  off_plan: ['على الخارطة', 'Off-plan'], ready: ['جاهز', 'Ready'], under_construction: ['تحت الإنشاء', 'Under construction'],
  completed: ['مكتمل', 'Completed'], planned: ['مخطط', 'Planned'], sold_out: ['مباع بالكامل', 'Sold out'],
  available: ['متاح للبيع', 'For sale'], available_on_map: ['متاح على الخارطة', 'For sale off-plan'], upcoming: ['قريبًا', 'Coming soon'],
  excavation: ['الحفر', 'Excavation'], foundations: ['القواعد', 'Foundations'], structure: ['الهيكل الإنشائي', 'Structure'],
  finishing: ['التشطيبات', 'Finishing'], facade_installation: ['تركيب الواجهات', 'Facades'],
};
const UNIT_WORDS: Record<string, [string, string]> = {
  apartment: ['شقة', 'Apartment'], villa: ['فيلا', 'Villa'], townhouse: ['تاون هاوس', 'Townhouse'], floor: ['دور', 'Floor'],
  duplex: ['دوبلكس', 'Duplex'], penthouse: ['بنتهاوس', 'Penthouse'], studio: ['استوديو', 'Studio'],
};
const OPTION_KEYS = new Set(['project_status', 'construction_status', 'unit_types']);
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * How a screen names what the project stores as a key or an id: the project's own option labels (its field's
 * options in the company's model) and the names of its city and district. `useFactNames()` gives the app's.
 */
export interface FactNames {
  option: (key: string, value: string, ar: boolean) => string | null;
  place: (model: 'cities' | 'districts', id: string, ar: boolean) => string | null;
}

/** One stored option value in words: the project's label, else a known word; a key or an id is never shown. */
function optionWord(key: string, value: unknown, ar: boolean, names?: FactNames): string | null {
  if (typeof value !== 'string' || !value.trim() || ID.test(value)) return null;
  const own = names?.option(key, value, ar);
  if (own) return own;
  const known = (key === 'unit_types' ? UNIT_WORDS : STATUS_WORDS)[value];
  if (known) return known[ar ? 0 : 1];
  // Typed by hand (not a key): shown as typed.
  return /^[a-z0-9]+(?:[_-][a-z0-9]+)*$/.test(value) ? null : value;
}

/** A fact as it reads on screen. Ranges keep their unit; nothing missing turns into a zero; a key or an id is never shown. */
export function factValue(key: string, value: unknown, ar: boolean, names?: FactNames): string {
  if (value === null || value === undefined || value === '') return '—';
  const sep = ar ? '، ' : ', ';
  if (OPTION_KEYS.has(key)) {
    const words = (Array.isArray(value) ? value : [value]).map((v) => optionWord(key, v, ar, names)).filter((w): w is string => !!w);
    return words.length ? words.join(sep) : '—';
  }
  if (key === 'location' && typeof value === 'object' && !Array.isArray(value)) {
    const loc = value as Record<string, unknown>;
    const place = (model: 'cities' | 'districts', id: unknown) => (typeof id === 'string' && id ? names?.place(model, id, ar) ?? null : null);
    const parts = [place('districts', loc.district), place('cities', loc.city)].filter(Boolean);
    return parts.length ? parts.join(sep) : '—';
  }
  if (typeof value === 'string' && ID.test(value)) {
    return (key === 'city_name' || key === 'location' ? names?.place('cities', value, ar) : null) ?? '—';
  }
  if (key === 'handover_date' && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    try { return formatDate(value.slice(0, 10), new Date(), ar ? 'ar' : 'en'); } catch { return value.slice(0, 10); }
  }
  if (typeof value === 'boolean') return value ? (ar ? 'نعم' : 'Yes') : (ar ? 'لا' : 'No');
  const unit = key === 'price' ? (ar ? ' ر.س' : ' SAR') : key === 'area' ? (ar ? ' م²' : ' m²') : '';
  if (typeof value === 'object' && !Array.isArray(value)) {
    const r = value as Record<string, unknown>;
    const lo = Number(r.min ?? r.from), hi = Number(r.max ?? r.to);
    if (Number.isFinite(lo) && Number.isFinite(hi)) return riyalFirst(lo === hi ? `${number(ar, lo)}${unit}` : `${number(ar, lo)} – ${number(ar, hi)}${unit}`);
    const named = r.name_ar ?? r.name_en ?? r.name ?? r.label;
    if (typeof named === 'string') return named;
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return value.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(ar ? '، ' : ', ');
  const percent = '%';
  if (typeof value === 'number') return PERCENT_KEYS.has(key) ? `${number(ar, value)}${percent}` : riyalFirst(`${number(ar, value)}${unit}`);
  if (PERCENT_KEYS.has(key) && /^[0-9.]+$/.test(String(value))) return `${number(ar, Number(value))}${percent}`;
  return String(value);
}

/** One line per changed fact: "Available unit prices: 850,000 – 1,200,000 SAR → 900,000 – 1,200,000 SAR". */
export const changeLines = (changes: FactChange[] | null | undefined, ar: boolean, names?: FactNames) =>
  (changes ?? []).map((c) => `${factLabel(c.key, ar)}: ${factValue(c.key, c.before, ar, names)}${ar ? ' ← ' : ' → '}${factValue(c.key, c.after, ar, names)}`);

export const FRESHNESS: Record<FreshnessState, { ar: string; en: string; tone: 'good' | 'warning' | 'danger' | 'neutral' }> = {
  current: { ar: 'يطابق حقائق المشروع', en: 'Matches the project’s facts', tone: 'good' },
  confirmed: { ar: 'أُكّد أنه ما زال صحيحًا', en: 'Confirmed still true', tone: 'good' },
  stale: { ar: 'تغيّرت حقائق المشروع', en: 'Project facts changed', tone: 'danger' },
  project_missing: { ar: 'المشروع غير متاح', en: 'Project unavailable', tone: 'danger' },
  unchecked: { ar: 'اعتُمد قبل حفظ الحقائق: لم يُطابق بعد', en: 'Approved before facts were kept: not checked yet', tone: 'warning' },
  no_project: { ar: 'غير مرتبط بمشروع', en: 'Not tied to a project', tone: 'neutral' },
  not_approved: { ar: 'لم يُعتمد بعد', en: 'Not approved yet', tone: 'neutral' },
};
export const blocksRelease = (f: Freshness | undefined) => f?.state === 'stale' || f?.state === 'project_missing';

export const METRIC_LABELS: Record<RuleMetric, [string, string]> = {
  spend: ['الإنفاق', 'Spend'], impressions: ['مرات الظهور', 'Impressions'], link_clicks: ['النقرات على الرابط', 'Link clicks'],
  ctr: ['نسبة النقر %', 'Click-through %'], conversations: ['المحادثات', 'Conversations'],
  cost_per_conversation: ['تكلفة المحادثة', 'Cost per conversation'], leads: ['من وصلوا من الإعلان', 'People who came from the ad'],
  cost_per_lead: ['تكلفة من وصل من الإعلان', 'Cost per person who came'],
  visits: ['الزيارات', 'Visits'], cost_per_visit: ['تكلفة الزيارة', 'Cost per visit'],
  budget_used_pct: ['المصروف من الميزانية المعتمدة %', 'Approved budget used %'],
  pace_pct: ['وتيرة الصرف مقابل الخطة %', 'Spend pace against plan %'],
  units_left: ['الوحدات المتبقية في المشروع', 'Units left in the project'],
  interested: ['المهتمون', 'Interested people'], bookings: ['الحجوزات', 'Bookings'],
  cost_per_booking: ['تكلفة الحجز', 'Cost per booking'], cost_per_interested: ['تكلفة المهتم', 'Cost per interested person'],
};
const OP_TEXT: Record<string, [string, string]> = { '>': ['أكثر من', 'above'], '>=': ['لا يقل عن', 'at least'], '<': ['أقل من', 'below'], '<=': ['لا يزيد على', 'at most'] };
/** Metrics that are money, in the ad account's currency (riyals for every company today). */
export const MONEY_METRICS = new Set<RuleMetric>(['spend', 'cost_per_conversation', 'cost_per_lead', 'cost_per_visit', 'cost_per_booking', 'cost_per_interested']);
/** A rule metric's value as it reads: riyals for money, a percent for click-through, a count otherwise. */
export function metricValue(metric: string, value: number, ar: boolean): string {
  if (MONEY_METRICS.has(metric as RuleMetric)) {
    const amount = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
    return withRiyal(amount, ar ? 'ar' : 'en');
  }
  if (metric === 'ctr' || metric === 'budget_used_pct' || metric === 'pace_pct') return `${number(ar, value)}%`;
  return number(ar, value);
}

/** "Cost per conversation above SAR 40 over the last 7 days". */
export function conditionText(c: RuleCondition, windowDays: number, ar: boolean): string {
  const [ma, me] = METRIC_LABELS[c.metric] ?? [c.metric, c.metric];
  const [oa, oe] = OP_TEXT[c.op] ?? [c.op, c.op];
  const value = metricValue(c.metric, c.value, ar);
  if (!ar) return `${me} ${oe} ${value} over the last ${windowDays === 1 ? 'day' : `${windowDays} days`}`;
  const days = windowDays === 1 ? 'يوم' : windowDays === 2 ? 'يومين' : counted(true, windowDays, WORDS.day);
  return `${ma} ${oa} ${value} خلال آخر ${days}`;
}

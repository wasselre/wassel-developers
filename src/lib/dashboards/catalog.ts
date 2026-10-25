/**
 * Every ready-made dashboard, by tab, most important first (owner request,
 * 18 October 2026). A tab shows all of its dashboards at once; any of them can
 * be added to «لوحاتي». A dashboard is either cards from the dashboard builder
 * (counted for the tab's period) or one of the app's existing reports.
 * Ids are stored in people's «لوحاتي» lists ('std:<id>'), so never rename one.
 */
import type { CardSpec } from './client';

export type TabKey = 'overview' | 'mine' | 'sales' | 'broadcasts' | 'marketing' | 'service';
export type ComponentKey = 'sales_results' | 'calls' | 'whatsapp' | 'recent_broadcasts' | 'paid_ads' | 'organic' | 'waiting' | 'ads_overview' | 'ads_per_ad' | 'ads_daily' | 'today' | 'key_service' | 'key_sales' | 'key_marketing';
export type PresetPeriod = 'today' | '7d' | '30d' | '90d';
/** A preset, or exact days (Riyadh, both included): 'range:2026-10-01:2026-10-15'. */
export type TabPeriod = PresetPeriod | `range:${string}:${string}`;

export interface CatalogDashboard {
  id: string; tab: Exclude<TabKey, 'mine' | 'overview'>; en: string; ar: string; aboutEn: string; aboutAr: string;
  cards?: CardSpec[]; component?: ComponentKey;
  /** Also shown on «الأهم», the main dashboard (the departments' headline numbers). */
  overview?: boolean;
}

export const TABS: { key: TabKey; en: string; ar: string }[] = [
  { key: 'overview', en: 'Key numbers', ar: 'الأهم' },
  { key: 'mine', en: 'My dashboards', ar: 'لوحاتي' },
  { key: 'sales', en: 'Sales', ar: 'المبيعات' },
  { key: 'broadcasts', en: 'Broadcasts', ar: 'البث' },
  { key: 'marketing', en: 'Marketing', ar: 'التسويق' },
  { key: 'service', en: 'Customer service', ar: 'خدمة العملاء' },
];

const card = (id: string, title: string, c: Omit<CardSpec, 'id' | 'title' | 'period'>): CardSpec => ({ id, title, period: { preset: '30d' }, ...c });
const arrivals = { kind: 'new_arrivals' as const, channel: 'any' as const };
const broadcasts = { kind: 'broadcasts' as const, in_period: true };
const campaigns = { kind: 'campaigns' as const, in_period: true };
const active = { kind: 'all' as const, active: true };
const all = { kind: 'all' as const };
const ads = { kind: 'ads' as const, in_period: true };

export const CATALOG: CatalogDashboard[] = [
  // ---------------------------------------------------------------- the main dashboard («الأهم»), first in each department's tab
  {
    id: 'key-service', tab: 'service', overview: true, en: 'Customer service key numbers', ar: 'أهم أرقام خدمة العملاء', component: 'key_service',
    aboutEn: 'Call answer rate, WhatsApp reply time and rate, and random chats and calls to review.', aboutAr: 'نسبة الرد على المكالمات، وزمن ونسبة الرد على واتساب، ومحادثات ومكالمات عشوائية للمراجعة.',
  },
  {
    id: 'key-sales', tab: 'sales', overview: true, en: 'Sales key numbers', ar: 'أهم أرقام المبيعات', component: 'key_sales',
    aboutEn: 'Task completion, interested clients, appointments, visits, reservations and closes, and every interested client.', aboutAr: 'إنجاز المهام، والمهتمون، والمواعيد، والزيارات، والحجوزات، والمغلق الناجح، وكل عميل مهتم.',
  },
  {
    id: 'key-marketing', tab: 'marketing', overview: true, en: 'Marketing key numbers', ar: 'أهم أرقام التسويق', component: 'key_marketing',
    aboutEn: 'Leads, spend, CTR, cost per lead and the best ads.', aboutAr: 'العملاء، والصرف، ونسبة النقر، وتكلفة العميل، وأفضل الإعلانات.',
  },
  // ---------------------------------------------------------------- sales
  {
    id: 'sales-today', tab: 'sales', en: 'Today at a glance', ar: 'ملخص اليوم', component: 'today',
    aboutEn: 'What needs attention now, today or the week against the one before, sources, the team, hot clients, visits and projects.',
    aboutAr: 'ما يحتاج انتباهك الآن، واليوم أو الأسبوع مقارنة بما قبله، والمصادر، والفريق، والعملاء الساخنون، والزيارات، والمشاريع.',
  },
  {
    id: 'sales-pipeline', tab: 'sales', en: 'Sales pipeline', ar: 'مسار المبيعات',
    aboutEn: 'Clients someone did something with in the period: how far they got, and where they are now.', aboutAr: 'العملاء الذين حدث معهم شيء في الفترة: إلى أين وصلوا، وأين هم الآن.',
    cards: [
      card('sp-funnel', 'مسار التحويل', { group: active, measure: 'funnel', breakdown: 'none', view: 'funnel' }),
      card('sp-stage', 'العملاء النشطون حسب المرحلة', { group: active, measure: 'clients', breakdown: 'stage', view: 'bars' }),
      card('sp-owner', 'العملاء النشطون حسب المسؤول', { group: active, measure: 'clients', breakdown: 'owner', view: 'bars' }),
      card('sp-results', 'نتائج المهام', { group: active, measure: 'task_results', breakdown: 'result', view: 'bars' }),
    ],
  },
  {
    id: 'sales-new-arrivals', tab: 'sales', en: 'New arrivals follow-up', ar: 'متابعة العملاء الجدد',
    aboutEn: 'Clients whose first contact was in the period, and what we did for them.', aboutAr: 'العملاء الذين تواصلوا أول مرة في الفترة، وماذا فعلنا لهم.',
    cards: [
      card('sn-days', 'العملاء الجدد يوماً بيوم', { group: arrivals, measure: 'clients', breakdown: 'day', view: 'trend' }),
      card('sn-tasks', 'مهامهم: منجزة، مفتوحة، متأخرة، ملغاة', { group: arrivals, measure: 'tasks', breakdown: 'status', view: 'bars' }),
      card('sn-results', 'نتائج مهامهم', { group: arrivals, measure: 'task_results', breakdown: 'result', view: 'bars' }),
      card('sn-report', 'ماذا ضغطوا وماذا حدث لهم', { group: arrivals, measure: 'report', breakdown: 'none', view: 'report' }),
      card('sn-journey', 'رحلة العملاء الجدد', { group: arrivals, measure: 'journey', breakdown: 'none', view: 'journey' }),
    ],
  },
  {
    id: 'sales-team', tab: 'sales', en: 'Team activity', ar: 'أداء الفريق',
    aboutEn: 'Tasks and results in the period, by person and by day.', aboutAr: 'المهام ونتائجها في الفترة، حسب الموظف واليوم.',
    cards: [
      card('st-person', 'المهام حسب الموظف', { group: all, measure: 'tasks', breakdown: 'person', view: 'bars' }),
      card('st-results', 'النتائج حسب الموظف', { group: all, measure: 'task_results', breakdown: 'person', view: 'bars' }),
      card('st-status', 'المهام حسب الحالة', { group: all, measure: 'tasks', breakdown: 'status', view: 'bars' }),
      card('st-days', 'المهام يوماً بيوم', { group: all, measure: 'tasks', breakdown: 'day', view: 'trend' }),
      card('st-events', 'ماذا حدث', { group: all, measure: 'events', breakdown: 'kind', view: 'bars' }),
    ],
  },
  {
    id: 'sales-results', tab: 'sales', en: 'Sales results and client progress', ar: 'نتائج المبيعات وتقدم العملاء', component: 'sales_results',
    aboutEn: 'Stages, appointments, visit results, reservations, staff performance and lost reasons.', aboutAr: 'المراحل والمواعيد ونتائج الزيارات والحجوزات وأداء الموظفين وأسباب الخسارة.',
  },
  // ---------------------------------------------------------------- broadcasts
  {
    id: 'bc-report', tab: 'broadcasts', en: 'Broadcast report', ar: 'تقرير البث',
    aboutEn: 'Every broadcast sent in the period: what clients tapped, the tasks created, and how they ended.', aboutAr: 'كل بث أُرسل في الفترة: ماذا ضغط العملاء، والمهام التي أنشئت، ونتائجها.',
    cards: [card('br-report', 'عملاء البث: ماذا ضغطوا وماذا حدث لهم', { group: broadcasts, measure: 'report', breakdown: 'none', view: 'report' })],
  },
  {
    id: 'bc-funnel', tab: 'broadcasts', en: 'Broadcast funnel', ar: 'مسار تحويل البث',
    aboutEn: 'From receiving a broadcast to being contacted, reached, booked and visiting.', aboutAr: 'من وصول البث إلى التواصل والوصول والحجز والزيارة.',
    cards: [
      card('bf-funnel', 'مسار التحويل', { group: broadcasts, measure: 'funnel', breakdown: 'none', view: 'funnel' }),
      card('bf-results', 'نتائج المهام', { group: broadcasts, measure: 'task_results', breakdown: 'result', view: 'bars' }),
    ],
  },
  {
    id: 'bc-recent', tab: 'broadcasts', en: 'Recent broadcasts', ar: 'آخر البثوث', component: 'recent_broadcasts',
    aboutEn: 'Each broadcast with ManyChat delivery, reads and responses.', aboutAr: 'كل بث مع أرقام التسليم والقراءة في ManyChat والاستجابة.',
  },
  // ---------------------------------------------------------------- marketing
  {
    id: 'mk-ads-overview', tab: 'marketing', en: 'Paid ads campaigns', ar: 'الحملات الإعلانية', component: 'ads_overview',
    aboutEn: 'Meta spend, reach and WhatsApp conversations, the people the ads brought, and what each cost, against the period before.',
    aboutAr: 'صرف Meta والظهور ومحادثات واتساب، والعملاء الذين جاؤوا من الإعلانات، وتكلفة كل منهم، مقارنة بالفترة السابقة.',
  },
  {
    id: 'mk-ads-per-ad', tab: 'marketing', en: 'Each ad', ar: 'كل إعلان', component: 'ads_per_ad',
    aboutEn: 'Every ad with its spend, clicks, conversations, leads, bookings and cost per lead.', aboutAr: 'كل إعلان مع صرفه والنقرات والمحادثات والعملاء والمواعيد وتكلفة العميل.',
  },
  {
    id: 'mk-ads-funnel', tab: 'marketing', en: 'Ad clients funnel', ar: 'مسار عملاء الإعلانات',
    aboutEn: 'People who came from an ad in the period: contacted, reached, interested, booked; what they tapped and how their tasks ended.',
    aboutAr: 'من جاء من إعلان في الفترة: تواصلنا، وصلنا، مهتم، حجز؛ وماذا ضغطوا وما نتائج مهامهم.',
    cards: [
      card('ma-funnel', 'مسار التحويل وتكلفة كل خطوة', { group: ads, measure: 'funnel', breakdown: 'none', view: 'funnel' }),
      card('ma-report', 'ماذا ضغطوا وماذا حدث لهم', { group: ads, measure: 'report', breakdown: 'none', view: 'report' }),
      card('ma-results', 'نتائج المهام', { group: ads, measure: 'task_results', breakdown: 'result', view: 'bars' }),
    ],
  },
  {
    id: 'mk-ads-daily', tab: 'marketing', en: 'Ads day by day', ar: 'الإعلانات يوماً بيوم', component: 'ads_daily',
    aboutEn: 'Spend, WhatsApp conversations and leads each day.', aboutAr: 'الصرف ومحادثات واتساب والعملاء كل يوم.',
  },
  {
    id: 'mk-campaigns', tab: 'marketing', en: 'ManyChat campaign results', ar: 'نتائج حملات ManyChat',
    aboutEn: 'Clients who tapped a ManyChat campaign in the period, and what happened to them.', aboutAr: 'العملاء الذين ضغطوا في حملة ManyChat خلال الفترة، وماذا حدث لهم.',
    cards: [
      card('mc-funnel', 'مسار التحويل', { group: campaigns, measure: 'funnel', breakdown: 'none', view: 'funnel' }),
      card('mc-report', 'ماذا ضغطوا وماذا حدث لهم', { group: campaigns, measure: 'report', breakdown: 'none', view: 'report' }),
      card('mc-results', 'نتائج المهام', { group: campaigns, measure: 'task_results', breakdown: 'result', view: 'bars' }),
    ],
  },
  {
    id: 'mk-paid', tab: 'marketing', en: 'Marketing workspace analytics', ar: 'تحليلات مساحة التسويق', component: 'paid_ads',
    aboutEn: 'Spend, leads and cost per lead in the period, from the marketing workspace.', aboutAr: 'الإنفاق والعملاء المحتملون وتكلفة العميل في الفترة، من مساحة التسويق.',
  },
  {
    id: 'mk-organic', tab: 'marketing', en: 'Social accounts pulse', ar: 'نبض المنصات', component: 'organic',
    aboutEn: 'Followers, reach and engagement per social account.', aboutAr: 'المتابعون والوصول والتفاعل لكل حساب.',
  },
  // ---------------------------------------------------------------- customer service
  {
    id: 'cs-waiting', tab: 'service', en: 'Waiting for us', ar: 'ينتظر رداً', component: 'waiting',
    aboutEn: 'Clients waiting over an hour for a WhatsApp reply, and missed calls not returned.', aboutAr: 'عملاء ينتظرون رداً على واتساب أكثر من ساعة، ومكالمات فائتة بلا رد.',
  },
  {
    id: 'cs-calls', tab: 'service', en: 'Calls', ar: 'المكالمات', component: 'calls',
    aboutEn: 'Answered and unanswered calls, trends, sentiment, busy hours and each agent.', aboutAr: 'المجابة وغير المجابة، والاتجاهات، والانطباع، وأوقات الذروة، وكل موظف.',
  },
  {
    id: 'cs-whatsapp', tab: 'service', en: 'WhatsApp', ar: 'واتساب', component: 'whatsapp',
    aboutEn: 'Who wrote, how fast sales replied, and what clients ask about.', aboutAr: 'من تواصل، وسرعة رد المبيعات، وعن ماذا يسأل العملاء.',
  },
];

export const catalogItem = (id: string) => CATALOG.find((d) => d.id === id);

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const riyadhDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });
export const MAX_RANGE_DAYS = 400;

/** Exact days as a period; null unless both are days, in order, at most 400 days apart. */
export function rangePeriod(from: string, to: string): TabPeriod | null {
  if (!DAY.test(from) || !DAY.test(to) || from > to) return null;
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
  return days <= MAX_RANGE_DAYS ? `range:${from}:${to}` : null;
}
/** A stored value back as a period (a preset or a valid range), else null. */
export function parsePeriod(v: string | null | undefined): TabPeriod | null {
  if (v === 'today' || v === '7d' || v === '30d' || v === '90d') return v;
  const m = /^range:(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2})$/.exec(v ?? '');
  return m ? rangePeriod(m[1]!, m[2]!) : null;
}
/** The first and last day of the period (Riyadh, both included). */
export function periodDays(p: TabPeriod, now = new Date()): { from: string; to: string } {
  if (p.startsWith('range:')) { const [, from = '', to = ''] = p.split(':'); return { from, to }; }
  const back = p === 'today' ? 0 : p === '7d' ? 6 : p === '30d' ? 29 : 89;
  return { from: riyadhDay(new Date(now.getTime() - back * 86_400_000)), to: riyadhDay(now) };
}
/** The period as times: from the first day's midnight to the end of the last day (or now). */
export function periodTimes(p: TabPeriod, now = new Date()): { from: string; to: string } {
  const { from, to } = periodDays(p, now);
  return { from: `${from}T00:00:00+03:00`, to: p.startsWith('range:') ? `${to}T23:59:59+03:00` : now.toISOString() };
}

/** The tab's period as a card period (today = since midnight in Riyadh; a range = its exact days). */
export function cardPeriod(p: TabPeriod, now = new Date()): CardSpec['period'] {
  if (p.startsWith('range:')) { const t = periodTimes(p, now); return { preset: 'custom', from: t.from, to: t.to }; }
  if (p !== 'today') return { preset: p as Exclude<PresetPeriod, 'today'> };
  return { preset: 'custom', from: `${riyadhDay(now)}T00:00:00+03:00` };
}

/** A catalog dashboard's cards, counted for this period. */
export const cardsFor = (d: CatalogDashboard, p: TabPeriod, now = new Date()): CardSpec[] =>
  (d.cards ?? []).map((c) => ({ ...c, period: cardPeriod(p, now) }));

/** A copy of cards for someone's own dashboard (new ids, so their changes are theirs). */
export const copyCards = <T extends { id: string }>(cards: T[]): T[] =>
  cards.map((c) => ({ ...c, id: crypto.randomUUID(), ...('group' in c ? { group: { ...(c.group as object) } } : {}) }));

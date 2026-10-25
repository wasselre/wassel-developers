/**
 * Dashboards made by business type (owner request, 25 October 2026; see
 * docs/sales/dashboard-creation.md). A dashboard is sales, marketing,
 * broadcasts, customer service or mixed; its blocks come from this library and
 * follow the dashboard's own filters (its settings); each card can be edited
 * (name, what it shows, its own filter). Block keys are stored in
 * dashboards, so never rename one.
 */
import type { Breakdown, CardSpec, GroupKind, Measure, View } from './client';
import { BREAKDOWNS_FOR, VIEWS_FOR } from './labels';
import { cardPeriod, parsePeriod, type ComponentKey, type TabPeriod } from './catalog';

export type Segment = 'sales' | 'marketing' | 'broadcasts' | 'service';
export type DashType = Segment | 'mixed';
/** Sales: which clients the blocks count. */
export type Audience = 'active' | 'all' | 'new' | 'ads' | 'broadcasts';
/** A dashboard filter a block can follow. */
export type Filter = 'period' | 'owners' | 'audience' | 'campaign' | 'broadcasts';

/** What a dashboard (or one block of a mixed dashboard) is filtered by. */
export interface DashSettings {
  type?: DashType;
  period?: TabPeriod;
  /** Client owners (sales reps); empty = everyone. */
  owners?: string[];
  audience?: Audience;
  /** A Meta campaign; null = every campaign. Its linked ads are kept with it for the people blocks. */
  campaign?: string | null;
  campaign_name?: string | null;
  campaign_tags?: string[];
  /** Chosen broadcasts; empty = every broadcast in the period. */
  broadcast_ids?: string[];
}

export type BlockKey =
  | 'sales_key' | 'sales_funnel' | 'sales_stage' | 'sales_owner' | 'sales_tasks' | 'sales_results' | 'sales_person_tasks' | 'sales_person_results'
  | 'sales_days' | 'sales_report' | 'sales_journey' | 'sales_today' | 'sales_detailed'
  | 'mk_key' | 'mk_ads_overview' | 'mk_ads_per_ad' | 'mk_ads_daily' | 'mk_ad_funnel' | 'mk_ad_report' | 'mk_ad_results' | 'mk_manychat' | 'mk_paid' | 'mk_organic'
  | 'bc_report' | 'bc_funnel' | 'bc_results' | 'bc_journey' | 'bc_recent'
  | 'cs_key' | 'cs_waiting' | 'cs_calls' | 'cs_whatsapp';

/**
 * A block placed on a dashboard. Edits made on this card: its own `title`,
 * what a card block shows (`measure`, `breakdown`, `view`) and its own filter
 * (`settings`, instead of the dashboard's).
 */
export interface BlockItem { kind: 'block'; id: string; block: BlockKey; settings?: DashSettings; title?: string; measure?: Measure; breakdown?: Breakdown; view?: View }
export type DashItem = CardSpec | BlockItem;
export const isBlock = (x: DashItem): x is BlockItem => (x as BlockItem).kind === 'block';

/** The small picture next to a block in the list. */
export type Sketch = 'numbers' | 'bars' | 'funnel' | 'trend' | 'table' | 'report' | 'journey';
/** Which clients a card block counts: from the dashboard's choice, or a fixed group. */
type CardGroup = 'audience' | 'ads' | 'broadcasts' | 'campaigns' | 'all';

export interface BlockDef {
  key: BlockKey; segment: Segment; en: string; ar: string; aboutEn: string; aboutAr: string; sketch: Sketch;
  /** The filters it follows; a report that keeps its own filters follows none. */
  uses: Filter[];
  component?: ComponentKey;
  card?: { group: CardGroup; measure: CardSpec['measure']; breakdown: CardSpec['breakdown']; view: CardSpec['view'] };
  /** Ticked when a dashboard of its type is created. */
  starter?: boolean;
}

const c = (group: CardGroup, measure: CardSpec['measure'], breakdown: CardSpec['breakdown'], view: CardSpec['view']) => ({ group, measure, breakdown, view });
const P: Filter[] = ['period'];
const SALES: Filter[] = ['period', 'audience', 'owners'];
const ADS_PEOPLE: Filter[] = ['period', 'campaign', 'owners'];
const BC: Filter[] = ['period', 'broadcasts', 'owners'];

export const BLOCKS: BlockDef[] = [
  // ---------------------------------------------------------------- sales
  { key: 'sales_key', segment: 'sales', component: 'key_sales', uses: P, sketch: 'numbers', starter: true, en: 'Sales key numbers', ar: 'أهم أرقام المبيعات',
    aboutEn: 'Task completion, interested, appointments, visits, reservations, closes and the interested list.', aboutAr: 'إنجاز المهام، المهتمون، المواعيد، الزيارات، الحجوزات، المغلق، وقائمة المهتمين.' },
  { key: 'sales_funnel', segment: 'sales', card: c('audience', 'funnel', 'none', 'funnel'), uses: SALES, sketch: 'funnel', starter: true, en: 'Conversion funnel', ar: 'مسار التحويل',
    aboutEn: 'How far the clients got: contacted, reached, interested, booked, visited, reserved.', aboutAr: 'إلى أين وصل العملاء: تواصلنا، وصلنا، مهتم، موعد، زيارة، حجز.' },
  { key: 'sales_stage', segment: 'sales', card: c('audience', 'clients', 'stage', 'bars'), uses: SALES, sketch: 'bars', en: 'Clients by stage', ar: 'العملاء حسب المرحلة',
    aboutEn: 'Where the clients are now.', aboutAr: 'أين العملاء الآن.' },
  { key: 'sales_owner', segment: 'sales', card: c('audience', 'clients', 'owner', 'bars'), uses: SALES, sketch: 'bars', en: 'Clients by owner', ar: 'العملاء حسب المسؤول',
    aboutEn: 'How many clients each person owns.', aboutAr: 'كم عميلاً لكل موظف.' },
  { key: 'sales_tasks', segment: 'sales', card: c('audience', 'tasks', 'status', 'bars'), uses: SALES, sketch: 'bars', starter: true, en: 'Tasks by status', ar: 'المهام حسب الحالة',
    aboutEn: 'Done, open, late and cancelled.', aboutAr: 'منجزة، مفتوحة، متأخرة، ملغاة.' },
  { key: 'sales_results', segment: 'sales', card: c('audience', 'task_results', 'result', 'bars'), uses: SALES, sketch: 'bars', starter: true, en: 'Task results', ar: 'نتائج المهام',
    aboutEn: 'How the tasks ended: reached, no answer, booked…', aboutAr: 'كيف انتهت المهام: تم الوصول، لم يرد، حجز موعد…' },
  { key: 'sales_person_tasks', segment: 'sales', card: c('audience', 'tasks', 'person', 'bars'), uses: SALES, sketch: 'bars', en: 'Tasks by person', ar: 'المهام حسب الموظف',
    aboutEn: 'Each person’s tasks in the period.', aboutAr: 'مهام كل موظف في الفترة.' },
  { key: 'sales_person_results', segment: 'sales', card: c('audience', 'task_results', 'person', 'bars'), uses: SALES, sketch: 'bars', en: 'Results by person', ar: 'النتائج حسب الموظف',
    aboutEn: 'Each person’s finished tasks.', aboutAr: 'المهام المنجزة لكل موظف.' },
  { key: 'sales_days', segment: 'sales', card: c('audience', 'tasks', 'day', 'trend'), uses: SALES, sketch: 'trend', en: 'Tasks day by day', ar: 'المهام يوماً بيوم',
    aboutEn: 'Tasks each day of the period.', aboutAr: 'المهام في كل يوم من الفترة.' },
  { key: 'sales_report', segment: 'sales', card: c('audience', 'report', 'none', 'report'), uses: SALES, sketch: 'report', en: 'What they tapped and what happened', ar: 'ماذا ضغطوا وماذا حدث لهم',
    aboutEn: 'One row per client: bot taps, tasks and how they ended.', aboutAr: 'سطر لكل عميل: ضغطات البوت، والمهام، ونتائجها.' },
  { key: 'sales_journey', segment: 'sales', card: c('audience', 'journey', 'none', 'journey'), uses: SALES, sketch: 'journey', en: 'Client journey', ar: 'رحلة العملاء',
    aboutEn: 'Clients → the tasks created for them → what happened.', aboutAr: 'العملاء ← المهام التي أنشئت لهم ← ماذا حدث.' },
  { key: 'sales_today', segment: 'sales', component: 'today', uses: [], sketch: 'numbers', en: 'Today at a glance', ar: 'ملخص اليوم',
    aboutEn: 'What needs attention now, the team, hot clients and visits.', aboutAr: 'ما يحتاج انتباهك الآن، والفريق، والعملاء الساخنون، والزيارات.' },
  { key: 'sales_detailed', segment: 'sales', component: 'sales_results', uses: [], sketch: 'table', en: 'Detailed sales report', ar: 'تقرير المبيعات التفصيلي',
    aboutEn: 'Stages, appointments, visits, reservations, staff and lost reasons, with its own filters.', aboutAr: 'المراحل والمواعيد والزيارات والحجوزات والموظفون وأسباب الخسارة، بفلاتره الخاصة.' },
  // ---------------------------------------------------------------- marketing
  { key: 'mk_key', segment: 'marketing', component: 'key_marketing', uses: P, sketch: 'numbers', en: 'Marketing key numbers', ar: 'أهم أرقام التسويق',
    aboutEn: 'Leads, spend, CTR, cost per lead and the best ads.', aboutAr: 'العملاء، والصرف، ونسبة النقر، وتكلفة العميل، وأفضل الإعلانات.' },
  { key: 'mk_ads_overview', segment: 'marketing', component: 'ads_overview', uses: ['period', 'campaign'], sketch: 'numbers', starter: true, en: 'Paid ads at a glance', ar: 'الإعلانات بنظرة',
    aboutEn: 'Meta spend, impressions, conversations, leads and cost each, against the period before.', aboutAr: 'صرف Meta والظهور والمحادثات والعملاء وتكلفة كل منهم، مقارنة بالفترة السابقة.' },
  { key: 'mk_ads_per_ad', segment: 'marketing', component: 'ads_per_ad', uses: ['period', 'campaign'], sketch: 'table', starter: true, en: 'Each ad', ar: 'كل إعلان',
    aboutEn: 'Every ad with spend, CTR, conversations, leads and cost per lead.', aboutAr: 'كل إعلان مع الصرف ونسبة النقر والمحادثات والعملاء وتكلفة العميل.' },
  { key: 'mk_ads_daily', segment: 'marketing', component: 'ads_daily', uses: ['period', 'campaign'], sketch: 'trend', en: 'Ads day by day', ar: 'الإعلانات يوماً بيوم',
    aboutEn: 'Spend, conversations and leads each day.', aboutAr: 'الصرف والمحادثات والعملاء كل يوم.' },
  { key: 'mk_ad_funnel', segment: 'marketing', card: c('ads', 'funnel', 'none', 'funnel'), uses: ADS_PEOPLE, sketch: 'funnel', starter: true, en: 'Ad clients funnel', ar: 'مسار عملاء الإعلانات',
    aboutEn: 'People from the ads: contacted, reached, interested, booked, and what each step cost.', aboutAr: 'من جاء من الإعلانات: تواصلنا، وصلنا، مهتم، موعد، وتكلفة كل خطوة.' },
  { key: 'mk_ad_report', segment: 'marketing', card: c('ads', 'report', 'none', 'report'), uses: ADS_PEOPLE, sketch: 'report', en: 'Ad clients: taps and tasks', ar: 'عملاء الإعلانات: الضغطات والمهام',
    aboutEn: 'One row per person from the ads: bot taps, tasks and results.', aboutAr: 'سطر لكل من جاء من الإعلانات: ضغطات البوت، والمهام، ونتائجها.' },
  { key: 'mk_ad_results', segment: 'marketing', card: c('ads', 'task_results', 'result', 'bars'), uses: ADS_PEOPLE, sketch: 'bars', en: 'Ad clients: task results', ar: 'عملاء الإعلانات: نتائج المهام',
    aboutEn: 'How the tasks of the people from the ads ended.', aboutAr: 'كيف انتهت مهام من جاء من الإعلانات.' },
  { key: 'mk_manychat', segment: 'marketing', card: c('campaigns', 'funnel', 'none', 'funnel'), uses: ['period', 'owners'], sketch: 'funnel', en: 'ManyChat campaigns funnel', ar: 'مسار حملات ManyChat',
    aboutEn: 'Clients who tapped a ManyChat campaign in the period, and how far they got.', aboutAr: 'العملاء الذين ضغطوا في حملة ManyChat خلال الفترة، وإلى أين وصلوا.' },
  { key: 'mk_paid', segment: 'marketing', component: 'paid_ads', uses: P, sketch: 'numbers', en: 'Marketing workspace analytics', ar: 'تحليلات مساحة التسويق',
    aboutEn: 'Spend, leads and cost per lead from the marketing workspace.', aboutAr: 'الإنفاق والعملاء المحتملون وتكلفة العميل من مساحة التسويق.' },
  { key: 'mk_organic', segment: 'marketing', component: 'organic', uses: [], sketch: 'bars', en: 'Social accounts pulse', ar: 'نبض المنصات',
    aboutEn: 'Followers, reach and engagement per account.', aboutAr: 'المتابعون والوصول والتفاعل لكل حساب.' },
  // ---------------------------------------------------------------- broadcasts
  { key: 'bc_report', segment: 'broadcasts', card: c('broadcasts', 'report', 'none', 'report'), uses: BC, sketch: 'report', starter: true, en: 'Broadcast report', ar: 'تقرير البث',
    aboutEn: 'Every recipient: what they tapped, the tasks created and how they ended.', aboutAr: 'كل مستلم: ماذا ضغط، والمهام التي أنشئت، ونتائجها.' },
  { key: 'bc_funnel', segment: 'broadcasts', card: c('broadcasts', 'funnel', 'none', 'funnel'), uses: BC, sketch: 'funnel', starter: true, en: 'Broadcast funnel', ar: 'مسار تحويل البث',
    aboutEn: 'From receiving the broadcast to contacted, reached, booked and visited.', aboutAr: 'من وصول البث إلى التواصل والوصول والموعد والزيارة.' },
  { key: 'bc_results', segment: 'broadcasts', card: c('broadcasts', 'task_results', 'result', 'bars'), uses: BC, sketch: 'bars', starter: true, en: 'Broadcast task results', ar: 'نتائج مهام البث',
    aboutEn: 'How the tasks of the recipients ended.', aboutAr: 'كيف انتهت مهام المستلمين.' },
  { key: 'bc_journey', segment: 'broadcasts', card: c('broadcasts', 'journey', 'none', 'journey'), uses: BC, sketch: 'journey', en: 'Recipients’ journey', ar: 'رحلة المستلمين',
    aboutEn: 'Recipients → the tasks created for them → what happened.', aboutAr: 'المستلمون ← المهام التي أنشئت لهم ← ماذا حدث.' },
  { key: 'bc_recent', segment: 'broadcasts', component: 'recent_broadcasts', uses: [], sketch: 'table', en: 'Recent broadcasts', ar: 'آخر البثوث',
    aboutEn: 'Each broadcast with ManyChat delivery, reads and responses.', aboutAr: 'كل بث مع أرقام التسليم والقراءة والاستجابة في ManyChat.' },
  // ---------------------------------------------------------------- customer service
  { key: 'cs_key', segment: 'service', component: 'key_service', uses: P, sketch: 'numbers', starter: true, en: 'Customer service key numbers', ar: 'أهم أرقام خدمة العملاء',
    aboutEn: 'Call answer rate, WhatsApp reply time and rate, random chats and calls.', aboutAr: 'نسبة الرد على المكالمات، وزمن ونسبة الرد على واتساب، ومحادثات ومكالمات عشوائية.' },
  { key: 'cs_waiting', segment: 'service', component: 'waiting', uses: [], sketch: 'table', starter: true, en: 'Waiting for us', ar: 'ينتظر رداً',
    aboutEn: 'Clients waiting over an hour on WhatsApp, and missed calls not returned.', aboutAr: 'عملاء ينتظرون رداً على واتساب أكثر من ساعة، ومكالمات فائتة بلا رد.' },
  { key: 'cs_calls', segment: 'service', component: 'calls', uses: [], sketch: 'trend', en: 'Calls report', ar: 'تقرير المكالمات',
    aboutEn: 'Answered and missed calls, busy hours and each agent, with its own filters.', aboutAr: 'المجابة والفائتة، وأوقات الذروة، وكل موظف، بفلاتره الخاصة.' },
  { key: 'cs_whatsapp', segment: 'service', component: 'whatsapp', uses: [], sketch: 'bars', en: 'WhatsApp report', ar: 'تقرير واتساب',
    aboutEn: 'Who wrote, how fast we replied and what clients ask, with its own filters.', aboutAr: 'من تواصل، وسرعة الرد، وعن ماذا يسأل العملاء، بفلاتره الخاصة.' },
];

export const SEGMENTS: { key: Segment; en: string; ar: string }[] = [
  { key: 'sales', en: 'Sales', ar: 'المبيعات' }, { key: 'marketing', en: 'Marketing', ar: 'التسويق' },
  { key: 'broadcasts', en: 'Broadcasts', ar: 'البث' }, { key: 'service', en: 'Customer service', ar: 'خدمة العملاء' },
];
export const DASH_TYPES: { key: DashType; en: string; ar: string; aboutEn: string; aboutAr: string }[] = [
  { key: 'sales', en: 'Sales', ar: 'مبيعات', aboutEn: 'Clients, tasks and results, for chosen reps and clients.', aboutAr: 'العملاء والمهام والنتائج، لموظفين وعملاء تختارهم.' },
  { key: 'marketing', en: 'Marketing', ar: 'تسويق', aboutEn: 'Meta ads and the people they brought, for one campaign or all.', aboutAr: 'إعلانات Meta ومن جاء منها، لحملة واحدة أو للجميع.' },
  { key: 'broadcasts', en: 'Broadcasts', ar: 'بث', aboutEn: 'What recipients did, for chosen broadcasts or every one in the period.', aboutAr: 'ماذا فعل المستلمون، لبثوث تختارها أو لكل بث في الفترة.' },
  { key: 'service', en: 'Customer service', ar: 'خدمة عملاء', aboutEn: 'Calls, WhatsApp replies and who is waiting.', aboutAr: 'المكالمات والرد على واتساب ومن ينتظر رداً.' },
  { key: 'mixed', en: 'Mixed', ar: 'مختلطة', aboutEn: 'Blocks from every department on one page.', aboutAr: 'بطاقات من كل الأقسام في صفحة واحدة.' },
];

export const blockDef = (key: string) => BLOCKS.find((b) => b.key === key);
/** The card's name: the one given on it, else the block's. */
export const blockTitle = (item: BlockItem, isAr: boolean) => {
  const def = blockDef(item.block);
  return item.title?.trim() || (def ? (isAr ? def.ar : def.en) : item.block);
};
/** What a card block shows: the block's measure, breakdown and view unless changed on this card (an unfitting choice falls back). */
export function blockLook(item: BlockItem, def: BlockDef): { measure: Measure; breakdown: Breakdown; view: View } | null {
  if (!def.card) return null;
  const measure = item.measure ?? def.card.measure;
  const same = measure === def.card.measure;
  const breakdown = item.breakdown && BREAKDOWNS_FOR[measure].includes(item.breakdown) ? item.breakdown : same ? def.card.breakdown : BREAKDOWNS_FOR[measure][0]!;
  const view = item.view && VIEWS_FOR[measure].includes(item.view) ? item.view : same ? def.card.view : VIEWS_FOR[measure][0]!;
  return { measure, breakdown, view };
}
export const FILTER_LABELS: Record<Filter, [string, string]> = {
  period: ['period', 'الفترة'], owners: ['reps', 'الموظفون'], audience: ['which clients', 'أي عملاء'], campaign: ['campaign', 'الحملة'], broadcasts: ['broadcasts', 'البثوث'],
};
export const AUDIENCES: Record<Audience, [string, string]> = {
  active: ['Clients active in the period', 'النشطون في الفترة'], new: ['New clients', 'العملاء الجدد'], ads: ['From ads', 'من الإعلانات'],
  broadcasts: ['From broadcasts', 'من البث'], all: ['Everyone', 'الجميع'],
};

/** The filters a new dashboard of this type starts with. */
export function defaultSettings(type: DashType): DashSettings {
  return { type, period: '30d', ...(type === 'sales' ? { audience: 'active' as const, owners: [] } : {}), ...(type === 'marketing' ? { campaign: null } : {}),
    ...(type === 'broadcasts' ? { broadcast_ids: [] } : {}) };
}

/** The filters every block on the dashboard follows. */
export function filtersOf(items: DashItem[]): Filter[] {
  const used = new Set<Filter>();
  items.forEach((x) => { if (isBlock(x)) blockDef(x.block)?.uses.forEach((f) => used.add(f)); });
  return (['period', 'audience', 'owners', 'campaign', 'broadcasts'] as Filter[]).filter((f) => used.has(f));
}

/** A block's settings: its own filter on a mixed dashboard, else the dashboard's. */
export const blockSettings = (item: BlockItem, dash: DashSettings): DashSettings => (item.settings ? { ...dash, ...item.settings } : dash);
export const dashPeriod = (s: DashSettings, fallback: TabPeriod = '30d'): TabPeriod => parsePeriod(s.period) ?? fallback;

function groupOf(g: CardGroup, s: DashSettings): CardSpec['group'] {
  if (g === 'audience') {
    const a = s.audience ?? 'active';
    const kind: GroupKind = a === 'new' ? 'new_arrivals' : a === 'ads' ? 'ads' : a === 'broadcasts' ? 'broadcasts' : 'all';
    return kind === 'new_arrivals' ? { kind, channel: 'any' } : kind === 'all' ? { kind, ...(a === 'active' ? { active: true } : {}) } : { kind, in_period: true };
  }
  if (g === 'ads') return s.campaign ? { kind: 'ads', ad_tag_ids: s.campaign_tags ?? [] } : { kind: 'ads', in_period: true };
  if (g === 'broadcasts') return s.broadcast_ids?.length ? { kind: 'broadcasts', broadcast_ids: s.broadcast_ids } : { kind: 'broadcasts', in_period: true };
  if (g === 'campaigns') return { kind: 'campaigns', in_period: true };
  return { kind: 'all' };
}

/** A card block as the card the database counts, for these settings. Null for a report block. */
export function blockCard(item: BlockItem, s: DashSettings, isAr: boolean, now = new Date()): CardSpec | null {
  const def = blockDef(item.block);
  if (!def?.card) return null;
  const owners = def.uses.includes('owners') && s.owners?.length ? s.owners : undefined;
  return { id: item.id, title: blockTitle(item, isAr), group: groupOf(def.card.group, s), period: cardPeriod(dashPeriod(s), now),
    ...blockLook(item, def)!, ...(owners ? { filters: { owners } } : {}) };
}

/** The chosen blocks, keeping the ones already placed (with their edits) in their order and adding the rest in the library's order. */
export const syncBlocks = (items: BlockItem[], keys: BlockKey[]): BlockItem[] =>
  [...items.filter((x) => keys.includes(x.block)), ...newBlocks(keys.filter((k) => !items.some((x) => x.block === k)))];

/** New block items for these keys, in the library's order. */
export const newBlocks = (keys: BlockKey[]): BlockItem[] =>
  BLOCKS.filter((b) => keys.includes(b.key)).map((b) => ({ kind: 'block', id: crypto.randomUUID(), block: b.key }));

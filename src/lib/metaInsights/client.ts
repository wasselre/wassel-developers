/**
 * Meta's own numbers in the app (docs/ad-attribution.md, migration
 * 20261019230000): what the campaign's «Ad leads» tab reads, «تحديث الآن», and
 * the Sales dashboards' spend. The database holds the numbers (imported
 * through the day by /api/meta-insights); this module loads, computes rates
 * from the sums, and labels.
 */
import { supabase } from '@/lib/supabase';

export interface MetaSums {
  days: number; spend: number; impressions: number; clicks: number; link_clicks: number; outbound_clicks: number | null;
  conversations: number; first_replies: number; depth2: number; depth3: number;
  post_engagement: number; reactions: number; comments: number; saves: number; shares: number; profile_visits: number;
  video_plays: number; video_p25: number; video_p50: number; video_p75: number; video_p95: number; video_p100: number; thruplays: number;
  video_watch_seconds: number; actions: Record<string, number>;
}
/** Since-start totals: reach and frequency only make sense here. */
export interface MetaTotal extends Partial<Omit<MetaSums, 'days' | 'video_watch_seconds'>> {
  reach: number | null; frequency: number | null; video_avg_seconds?: number | null; date_start: string | null; date_stop: string | null;
  quality_ranking: string | null; engagement_rate_ranking: string | null; conversion_rate_ranking: string | null; fetched_at: string;
}
export interface MetaIssue { summary: string | null; message: string | null }
export interface MetaObject {
  meta_id: string; level: 'campaign' | 'adset' | 'ad'; name: string | null; campaign_meta_id: string | null; adset_meta_id: string | null;
  status: string | null; effective_status: string | null; objective: string | null; optimization_goal: string | null;
  daily_budget: number | null; lifetime_budget: number | null; budget_remaining: number | null; learning_stage: string | null;
  issues: MetaIssue[]; listed_at: string | null;
  period: MetaSums | null; today: MetaSums | null; total: MetaTotal | null;
  link: { id: string; label: string; tag_id: string; tag_name: string | null } | null;
}
export interface MetaRun { id: string; trigger: 'schedule' | 'manual'; started_at: string; finished_at: string | null;
  status: 'running' | 'ok' | 'partial' | 'rate_limited' | 'error' | 'expired'; error: string | null; warnings: string[] }
export interface MetaCampaignNumbers {
  enabled: boolean; timezone: string | null; currency: string | null; today: string; from: string; to: string;
  updated_at: string | null; running: boolean; next_allowed_at: string | null; last_run: MetaRun | null;
  meta_campaign_ids: string[]; objects: MetaObject[]; days: (MetaSums & { day: string })[];
  placements: { platform: string; position: string; spend: number; impressions: number; clicks: number; link_clicks: number; conversations: number }[];
}
export type RefreshOutcome = 'ok' | 'partial' | 'rate_limited' | 'error' | 'disabled' | 'running' | 'not_due' | 'spacing' | 'backoff';
export interface MetaSpend { spend: number; days: number; currency: string | null; updated_at: string | null; covered: boolean; scope: 'account' | 'chosen' }

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Backend is not configured.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const metaInsightsApi = {
  /** The campaign's Meta numbers for account days [from, to] (to: today). */
  campaign: (campaignId: string, from: string | null, to: string | null = null) =>
    rpc<MetaCampaignNumbers>('alk_meta_insights_campaign', { p_campaign: campaignId, p_from: from, p_to: to }),
  /** «تحديث الآن»: import now (the database spaces requests a minute apart). */
  refresh: async (): Promise<{ outcome: RefreshOutcome; next_at?: string; error?: string }> => {
    const session = await supabase?.auth.getSession();
    if (!session?.data.session) throw new Error('Sign in again.');
    const r = await fetch('/api/meta-insights', { method: 'POST', signal: AbortSignal.timeout(65000),
      headers: { Authorization: `Bearer ${session.data.session.access_token}` } });
    const body = await r.json().catch(() => ({}));
    if (r.status === 503 && body.code === 'CAPABILITY_DISABLED') return { outcome: 'disabled' };
    if (!r.ok && !body.outcome) throw new Error(body.error ?? 'The import could not start.');
    return body;
  },
  /** Meta spend behind a dashboards «ads» group. */
  spend: (group: { ad_tag_ids?: string[]; campaign_ids?: string[] }, from: string | null, to: string | null) =>
    rpc<MetaSpend>('alk_meta_spend', { p_ad_tag_ids: group.ad_tag_ids ?? null, p_campaign_ids: group.campaign_ids ?? null, p_from: from, p_to: to }),
};
export type MetaInsightsApi = typeof metaInsightsApi;

// ---------------------------------------------------------------- arithmetic
const div = (a: number | null | undefined, b: number | null | undefined, k = 1) => (a == null || !b ? null : (a / b) * k);
/** Rates from sums, so any period adds up correctly. */
export function rates(s: Partial<MetaSums> | null | undefined) {
  if (!s) return { ctr: null, link_ctr: null, cpc: null, cost_per_link_click: null, cpm: null, cost_per_conversation: null, reply_rate: null, avg_video_seconds: null };
  return {
    ctr: div(s.clicks, s.impressions, 100),
    link_ctr: div(s.link_clicks, s.impressions, 100),
    cpc: div(s.spend, s.clicks),
    cost_per_link_click: div(s.spend, s.link_clicks),
    cpm: div(s.spend, s.impressions, 1000),
    cost_per_conversation: div(s.spend, s.conversations),
    reply_rate: div(s.depth2, s.conversations, 100),
    avg_video_seconds: div(s.video_watch_seconds, s.video_plays),
  };
}
/** Spend per result; null when there is no result to divide by. */
export const costPer = (spend: number | null | undefined, count: number | null | undefined) => div(spend, count);

/** Add up several sums (e.g. a campaign's Meta campaigns). */
export function addSums(list: (MetaSums | null | undefined)[]): MetaSums | null {
  const xs = list.filter((x): x is MetaSums => !!x);
  const [first] = xs;
  if (!first) return null;
  const out: MetaSums = { ...first, actions: { ...first.actions } };
  for (const x of xs.slice(1)) {
    for (const [k, v] of Object.entries(x)) {
      if (k === 'actions') for (const [a, n] of Object.entries(v as Record<string, number>)) out.actions[a] = (out.actions[a] ?? 0) + n;
      else if (typeof v === 'number') (out as unknown as Record<string, number>)[k] = ((out as unknown as Record<string, number>)[k] ?? 0) + v;
    }
  }
  out.days = Math.max(...xs.map((x) => x.days));
  return out;
}

/** The account day of an ISO moment (Riyadh unless Meta says otherwise). */
export function accountDay(iso: string, timeZone = 'Asia/Riyadh'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

// ---------------------------------------------------------------- labels
const STATUS: Record<string, [string, string, string]> = {
  ACTIVE: ['Active', 'يعمل', 'success'],
  PAUSED: ['Paused', 'متوقف', 'neutral'],
  CAMPAIGN_PAUSED: ['Campaign paused', 'الحملة متوقفة', 'neutral'],
  ADSET_PAUSED: ['Ad set paused', 'المجموعة متوقفة', 'neutral'],
  IN_PROCESS: ['Processing', 'قيد المعالجة', 'attention'],
  WITH_ISSUES: ['With issues', 'فيه مشكلة', 'danger'],
  PENDING_REVIEW: ['In review', 'قيد المراجعة', 'attention'],
  DISAPPROVED: ['Rejected', 'مرفوض', 'danger'],
  PREAPPROVED: ['Pre-approved', 'موافقة مبدئية', 'attention'],
  PENDING_BILLING_INFO: ['Waiting for billing', 'بانتظار الدفع', 'danger'],
  ARCHIVED: ['Archived', 'مؤرشف', 'neutral'],
  DELETED: ['Deleted', 'محذوف', 'neutral'],
};
export const deliveryLabel = (s: string | null, ar: boolean) => (s ? STATUS[s]?.[ar ? 1 : 0] ?? s : ar ? 'غير معروف' : 'Unknown');
export const deliveryTone = (s: string | null) => (s ? STATUS[s]?.[2] ?? 'neutral' : 'neutral');

const LEARNING: Record<string, [string, string]> = {
  LEARNING: ['Learning', 'في مرحلة التعلّم'], SUCCESS: ['Learning complete', 'اكتمل التعلّم'], FAIL: ['Learning limited', 'تعلّم محدود'],
};
export const learningLabel = (s: string | null, ar: boolean) => (s ? LEARNING[s]?.[ar ? 1 : 0] ?? s : null);

const RANKING: Record<string, [string, string]> = {
  ABOVE_AVERAGE: ['Above average', 'فوق المتوسط'], AVERAGE: ['Average', 'متوسط'],
  BELOW_AVERAGE_10: ['Bottom 10%', 'أدنى ١٠٪'], BELOW_AVERAGE_20: ['Bottom 20%', 'أدنى ٢٠٪'], BELOW_AVERAGE_35: ['Bottom 35%', 'أدنى ٣٥٪'],
};
export const rankingLabel = (s: string | null | undefined, ar: boolean) => (s ? RANKING[s]?.[ar ? 1 : 0] ?? s : null);

const ACTION: Record<string, [string, string]> = {
  'onsite_conversion.messaging_conversation_started_7d': ['Conversations started', 'محادثات بدأت'],
  'onsite_conversion.messaging_first_reply': ['First replies', 'أول رد'],
  'onsite_conversion.messaging_user_depth_2_message_send': ['Replied twice', 'ردّ مرتين'],
  'onsite_conversion.messaging_user_depth_3_message_send': ['Replied 3 times', 'ردّ ٣ مرات'],
  'onsite_conversion.total_messaging_connection': ['Messaging contacts', 'جهات تواصل'],
  'onsite_conversion.messaging_block': ['Blocked', 'حظر'],
  post_engagement: ['Post engagement', 'تفاعل مع المنشور'], page_engagement: ['Page engagement', 'تفاعل مع الصفحة'],
  post_reaction: ['Reactions', 'تفاعلات'], comment: ['Comments', 'تعليقات'], 'onsite_conversion.post_save': ['Saves', 'حفظ'], post: ['Shares', 'مشاركات'],
  link_click: ['Link clicks', 'نقرات الرابط'], video_view: ['3-second video plays', 'مشاهدات ٣ ثوانٍ'], like: ['Page likes', 'إعجابات الصفحة'],
  photo_view: ['Photo views', 'مشاهدات الصورة'],
};
export const actionLabel = (k: string, ar: boolean) => ACTION[k]?.[ar ? 1 : 0] ?? k;

const POSITION: Record<string, [string, string]> = {
  feed: ['Feed', 'الصفحة الرئيسية'], instagram_stories: ['Stories', 'القصص'], instagram_reels: ['Reels', 'ريلز'], facebook_reels: ['Facebook Reels', 'ريلز فيسبوك'],
  instagram_explore: ['Explore', 'استكشاف'], instagram_explore_grid_home: ['Explore home', 'الاستكشاف'], instagram_profile_feed: ['Profile feed', 'صفحة الحساب'],
  facebook_stories: ['Facebook Stories', 'قصص فيسبوك'], marketplace: ['Marketplace', 'ماركت بليس'], video_feeds: ['Video feeds', 'فيديوهات'],
  messenger_inbox: ['Messenger', 'ماسنجر'], an_classic: ['Audience Network', 'شبكة الجمهور'], search: ['Search', 'البحث'],
};
const PLATFORM: Record<string, [string, string]> = {
  instagram: ['Instagram', 'إنستغرام'], facebook: ['Facebook', 'فيسبوك'], messenger: ['Messenger', 'ماسنجر'], audience_network: ['Audience Network', 'شبكة الجمهور'],
};
export const placementLabel = (platform: string, position: string, ar: boolean) =>
  `${PLATFORM[platform]?.[ar ? 1 : 0] ?? platform} · ${POSITION[position]?.[ar ? 1 : 0] ?? position.replace(/_/g, ' ')}`;

const OUTCOME: Record<RefreshOutcome, [string, string]> = {
  ok: ['Updated.', 'تم التحديث.'], partial: ['Updated; the rest follows in the next update.', 'تم التحديث؛ الباقي في التحديث التالي.'],
  rate_limited: ['Meta asked to wait; the next update will try again.', 'طلبت Meta الانتظار؛ سيُعاد المحاولة في التحديث التالي.'],
  error: ['The update failed (logged).', 'تعذّر التحديث (مسجّل).'], disabled: ['Importing Meta numbers is not switched on yet.', 'استيراد أرقام Meta غير مفعّل بعد.'],
  running: ['An update is already running.', 'يجري تحديث الآن.'], not_due: ['Up to date.', 'محدّث.'],
  spacing: ['Updated less than a minute ago.', 'حُدّث قبل أقل من دقيقة.'], backoff: ['Meta asked to wait before the next update.', 'طلبت Meta الانتظار قبل التحديث التالي.'],
};
export const refreshLabel = (o: RefreshOutcome, ar: boolean) => OUTCOME[o]?.[ar ? 1 : 0] ?? o;

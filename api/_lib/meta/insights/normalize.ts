/**
 * Meta's Insights rows → the rows alk_meta_insights_* store
 * (supabase/migrations/20261019230000_alkhoyool_meta_insights.sql). Pure.
 *
 * Every action Meta reports is kept ({action_type: value}); the ones the tab
 * names get their own columns. Rates (CTR, CPC, CPM, cost per conversation) are
 * computed again from the sums when shown, so a period adds up correctly; Meta's
 * own rates for the row stay in `extra`.
 */
import type { MetaInsightLevel } from '../../marketing/metaMarketingApi.js';

export type Raw = Record<string, unknown>;
type ActionList = Array<{ action_type?: unknown; value?: unknown }>;

/** The fields read per row. Rankings exist only at ad level and without daily breakdown. */
export const CORE_FIELDS = ['campaign_id', 'campaign_name', 'adset_id', 'adset_name', 'ad_id', 'ad_name', 'date_start', 'date_stop',
  'spend', 'impressions', 'reach', 'frequency', 'clicks', 'unique_clicks', 'inline_link_clicks', 'unique_inline_link_clicks',
  'ctr', 'unique_ctr', 'inline_link_click_ctr', 'cpc', 'cost_per_inline_link_click', 'cpm', 'actions', 'cost_per_action_type'];
export const EXTRA_FIELDS = ['outbound_clicks', 'video_play_actions', 'video_p25_watched_actions', 'video_p50_watched_actions',
  'video_p75_watched_actions', 'video_p95_watched_actions', 'video_p100_watched_actions', 'video_avg_time_watched_actions',
  'video_thruplay_watched_actions'];
export const RANKING_FIELDS = ['quality_ranking', 'engagement_rate_ranking', 'conversion_rate_ranking'];
export const PLACEMENT_FIELDS = ['campaign_id', 'adset_id', 'ad_id', 'date_start', 'spend', 'impressions', 'reach', 'clicks', 'inline_link_clicks', 'actions'];
export const PLACEMENT_BREAKDOWNS = 'publisher_platform,platform_position';

/** Objects: what the tab shows of each campaign, ad set and ad. */
export const OBJECT_FIELDS = {
  campaigns: 'id,name,status,configured_status,effective_status,objective,daily_budget,lifetime_budget,budget_remaining,issues_info,created_time,updated_time,start_time,stop_time',
  adsets: 'id,name,campaign_id,status,configured_status,effective_status,optimization_goal,daily_budget,lifetime_budget,budget_remaining,learning_stage_info,issues_info,created_time,updated_time,start_time,end_time',
  ads: 'id,name,campaign_id,adset_id,status,configured_status,effective_status,issues_info,ad_review_feedback,created_time,updated_time',
} as const;
/** If Meta refuses a field, the object list is read with these. */
export const OBJECT_FIELDS_CORE = {
  campaigns: 'id,name,status,effective_status,objective,daily_budget,lifetime_budget,budget_remaining',
  adsets: 'id,name,campaign_id,status,effective_status,optimization_goal,daily_budget,lifetime_budget,budget_remaining',
  ads: 'id,name,campaign_id,adset_id,status,effective_status',
} as const;

const ACTION = {
  conversations: 'onsite_conversion.messaging_conversation_started_7d',
  first_replies: 'onsite_conversion.messaging_first_reply',
  depth2: 'onsite_conversion.messaging_user_depth_2_message_send',
  depth3: 'onsite_conversion.messaging_user_depth_3_message_send',
  post_engagement: 'post_engagement',
  reactions: 'post_reaction',
  comments: 'comment',
  saves: 'onsite_conversion.post_save',
  shares: 'post',
  link_click: 'link_click',
} as const;

const ID = /^[0-9]{5,25}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function num(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(v.trim())) return Number(v);
  return null;
}
const int = (v: unknown) => { const n = num(v); return n == null ? null : Math.round(n); };

/** {action_type: value} from an action list; repeated types add up. */
export function actionMap(list: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!Array.isArray(list)) return out;
  for (const a of list as ActionList) {
    const k = typeof a?.action_type === 'string' ? a.action_type : null;
    const v = num(a?.value);
    if (k && v != null) out[k] = (out[k] ?? 0) + v;
  }
  return out;
}
const total = (list: unknown) => Object.values(actionMap(list)).reduce((a, b) => a + b, 0);

/** The numbers of one Insights row, as the stored columns. */
export function metrics(row: Raw): Raw {
  const actions = actionMap(row.actions);
  const costs = actionMap(row.cost_per_action_type);
  const pick = (k: string) => Math.round(actions[k] ?? 0);
  const profileVisits = Object.entries(actions).filter(([k]) => /profile_visit/i.test(k)).reduce((a, [, v]) => a + v, 0);
  const linkClicks = int(row.inline_link_clicks) ?? pick(ACTION.link_click);
  const avg = actionMap(row.video_avg_time_watched_actions);
  const avgSeconds = Object.keys(avg).length ? Object.values(avg).reduce((a, b) => a + b, 0) / Object.keys(avg).length : null;
  const extra: Raw = {};
  for (const k of ['ctr', 'unique_ctr', 'inline_link_click_ctr', 'cpc', 'cost_per_inline_link_click', 'cpm']) {
    const v = num(row[k]);
    if (v != null) extra[k] = v;
  }
  return {
    spend: num(row.spend) ?? 0,
    impressions: int(row.impressions) ?? 0,
    reach: int(row.reach),
    frequency: num(row.frequency),
    clicks: int(row.clicks) ?? 0,
    unique_clicks: int(row.unique_clicks),
    link_clicks: linkClicks,
    unique_link_clicks: int(row.unique_inline_link_clicks),
    outbound_clicks: Array.isArray(row.outbound_clicks) ? Math.round(total(row.outbound_clicks)) : null,
    conversations: pick(ACTION.conversations),
    first_replies: pick(ACTION.first_replies),
    depth2: pick(ACTION.depth2),
    depth3: pick(ACTION.depth3),
    post_engagement: pick(ACTION.post_engagement),
    reactions: pick(ACTION.reactions),
    comments: pick(ACTION.comments),
    saves: pick(ACTION.saves),
    shares: pick(ACTION.shares),
    profile_visits: Math.round(profileVisits),
    video_plays: Math.round(total(row.video_play_actions)),
    video_p25: Math.round(total(row.video_p25_watched_actions)),
    video_p50: Math.round(total(row.video_p50_watched_actions)),
    video_p75: Math.round(total(row.video_p75_watched_actions)),
    video_p95: Math.round(total(row.video_p95_watched_actions)),
    video_p100: Math.round(total(row.video_p100_watched_actions)),
    thruplays: Math.round(total(row.video_thruplay_watched_actions)),
    video_avg_seconds: avgSeconds,
    actions,
    costs,
    extra,
  };
}

const idOf = (row: Raw, level: MetaInsightLevel) => {
  const v = row[level === 'campaign' ? 'campaign_id' : level === 'adset' ? 'adset_id' : 'ad_id'];
  return typeof v === 'string' && ID.test(v) ? v : null;
};
const idOrNull = (v: unknown) => (typeof v === 'string' && ID.test(v) ? v : null);

/** A daily row (time_increment=1); null when Meta's row has no usable ID or day. */
export function dailyRow(row: Raw, level: MetaInsightLevel): Raw | null {
  const id = idOf(row, level);
  const day = typeof row.date_start === 'string' && DAY.test(row.date_start) ? row.date_start : null;
  if (!id || !day) return null;
  return { meta_id: id, day, campaign_meta_id: idOrNull(row.campaign_id), adset_meta_id: idOrNull(row.adset_id), ...metrics(row) };
}

/** A since-start row (date_preset=maximum). */
export function totalRow(row: Raw, level: MetaInsightLevel): Raw | null {
  const id = idOf(row, level);
  if (!id) return null;
  const rank = (k: string) => (typeof row[k] === 'string' && row[k] !== 'UNKNOWN' ? String(row[k]).slice(0, 60) : null);
  return { meta_id: id, campaign_meta_id: idOrNull(row.campaign_id), adset_meta_id: idOrNull(row.adset_id),
    date_start: typeof row.date_start === 'string' && DAY.test(row.date_start) ? row.date_start : null,
    date_stop: typeof row.date_stop === 'string' && DAY.test(row.date_stop) ? row.date_stop : null,
    quality_ranking: rank('quality_ranking'), engagement_rate_ranking: rank('engagement_rate_ranking'), conversion_rate_ranking: rank('conversion_rate_ranking'),
    ...metrics(row) };
}

/** An ad's day on one platform and position. */
export function placementRow(row: Raw): Raw | null {
  const id = idOrNull(row.ad_id);
  const day = typeof row.date_start === 'string' && DAY.test(row.date_start) ? row.date_start : null;
  const platform = typeof row.publisher_platform === 'string' ? row.publisher_platform.slice(0, 60) : '';
  const position = typeof row.platform_position === 'string' ? row.platform_position.slice(0, 60) : '';
  if (!id || !day || !platform || !position) return null;
  const actions = actionMap(row.actions);
  return { meta_id: id, day, platform, position, campaign_meta_id: idOrNull(row.campaign_id), adset_meta_id: idOrNull(row.adset_id),
    spend: num(row.spend) ?? 0, impressions: int(row.impressions) ?? 0, reach: int(row.reach), clicks: int(row.clicks) ?? 0,
    link_clicks: int(row.inline_link_clicks) ?? Math.round(actions[ACTION.link_click] ?? 0), conversations: Math.round(actions[ACTION.conversations] ?? 0) };
}

/** Budgets come in the currency's minor units (SAR: halalas). */
const money = (v: unknown, offset: number) => { const n = num(v); return n == null ? null : n / offset; };

/** A listed campaign, ad set or ad. */
export function objectRow(o: Raw, level: MetaInsightLevel, offset = 100): Raw | null {
  const id = idOrNull(o.id);
  if (!id) return null;
  const learning = (o.learning_stage_info && typeof o.learning_stage_info === 'object') ? (o.learning_stage_info as Raw).status : null;
  const issues = Array.isArray(o.issues_info) ? (o.issues_info as Raw[]).slice(0, 20).map((i) => ({
    level: i.level ?? null, summary: typeof i.error_summary === 'string' ? i.error_summary.slice(0, 300) : null,
    message: typeof i.error_message === 'string' ? i.error_message.slice(0, 600) : null, type: i.error_type ?? null, code: i.error_code ?? null,
  })) : [];
  const info: Raw = {};
  for (const k of ['start_time', 'stop_time', 'end_time', 'learning_stage_info', 'ad_review_feedback']) if (o[k] != null) info[k] = o[k];
  return {
    meta_id: id, level, listed: true, name: typeof o.name === 'string' ? o.name : null,
    campaign_meta_id: level === 'campaign' ? id : idOrNull(o.campaign_id), adset_meta_id: level === 'ad' ? idOrNull(o.adset_id) : level === 'adset' ? id : null,
    status: o.status ?? null, configured_status: o.configured_status ?? null, effective_status: o.effective_status ?? null,
    objective: o.objective ?? null, optimization_goal: o.optimization_goal ?? null,
    daily_budget: money(o.daily_budget, offset), lifetime_budget: money(o.lifetime_budget, offset), budget_remaining: money(o.budget_remaining, offset),
    learning_stage: typeof learning === 'string' ? learning : null, issues, info,
    created_time: typeof o.created_time === 'string' ? o.created_time : null, updated_time: typeof o.updated_time === 'string' ? o.updated_time : null,
  };
}

/** Objects named in Insights rows but not (yet) in the object lists: names and parents only. */
export function objectsFromInsights(rows: Raw[]): Raw[] {
  const out = new Map<string, Raw>();
  for (const r of rows) {
    const c = idOrNull(r.campaign_id), s = idOrNull(r.adset_id), a = idOrNull(r.ad_id);
    if (c && !out.has(c)) out.set(c, { meta_id: c, level: 'campaign', name: r.campaign_name ?? null, campaign_meta_id: c, listed: false });
    if (s && !out.has(s)) out.set(s, { meta_id: s, level: 'adset', name: r.adset_name ?? null, campaign_meta_id: c, adset_meta_id: s, listed: false });
    if (a && !out.has(a)) out.set(a, { meta_id: a, level: 'ad', name: r.ad_name ?? null, campaign_meta_id: c, adset_meta_id: s, listed: false });
  }
  return [...out.values()];
}

/** YYYY-MM-DD of `at` in the account's time zone. */
export function dayIn(timeZone: string, at: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** [since, until] split into windows of at most `size` days, newest first. */
export function windows(since: string, until: string, size: number): Array<{ since: string; until: string }> {
  const out: Array<{ since: string; until: string }> = [];
  let end = until;
  while (end >= since) {
    const start = addDays(end, -(size - 1)) < since ? since : addDays(end, -(size - 1));
    out.push({ since: start, until: end });
    end = addDays(start, -1);
  }
  return out;
}

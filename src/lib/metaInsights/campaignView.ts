/**
 * The campaign page (docs/marketing-campaign-view.md): whether the campaign
 * runs in Meta, and every campaign, ad set and ad with its numbers. Meta gives
 * delivery, spend, impressions, clicks and the rest; the app gives the people:
 * who messaged from an ad, the leads and the new leads. Meta's own
 * «conversations» also count people who never reached WhatsApp, so they are
 * never shown as people.
 */
import type { AdLink } from '@/lib/adAttribution/client';
import type { AdRow, MarketingAds } from '@/lib/dashboards/client';
import { costPer, rates, type MetaCampaignNumbers, type MetaObject, type MetaSums } from './client';

// ---------------------------------------------------------------- periods
export type CampaignPeriod = 'all' | 'today' | 'yesterday' | '7d' | '30d';
export const CAMPAIGN_PERIODS: CampaignPeriod[] = ['all', 'today', 'yesterday', '7d', '30d'];

export const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** The period's account days; `from` null means since the campaign started. */
export function periodRange(p: CampaignPeriod, today: string): { from: string | null; to: string } {
  if (p === 'today') return { from: today, to: today };
  if (p === 'yesterday') return { from: addDays(today, -1), to: addDays(today, -1) };
  if (p === '7d') return { from: addDays(today, -6), to: today };
  if (p === '30d') return { from: addDays(today, -29), to: today };
  return { from: null, to: today };
}

/** An account day's first and last moment (Riyadh, +03:00 all year). */
export const dayStart = (day: string) => `${day}T00:00:00+03:00`;
export const dayEnd = (day: string) => `${day}T23:59:59.999+03:00`;

/** The first day Meta reports spend for these campaigns, or null. */
export function firstDay(meta: MetaCampaignNumbers | null): string | null {
  const days = (meta?.days ?? []).filter((d) => d.spend > 0 || d.impressions > 0).map((d) => d.day).sort();
  return days[0] ?? null;
}

// ---------------------------------------------------------------- running or not
export type RunKey = 'running' | 'idle' | 'no_ads' | 'paused' | 'issue' | 'review' | 'archived' | 'waiting' | 'created_paused' | 'not_in_meta';
export type Tone = 'success' | 'attention' | 'danger' | 'neutral';
export interface RunState {
  key: RunKey; tone: Tone;
  sets: number; activeSets: number; ads: number; activeAds: number;
  /** What the campaign spent today (account day), null when Meta has not reported today. */
  todaySpend: number | null;
}

const PROBLEM = ['WITH_ISSUES', 'DISAPPROVED', 'PENDING_BILLING_INFO'];
const REVIEW = ['IN_PROCESS', 'PENDING_REVIEW', 'PREAPPROVED'];
const GONE = ['ARCHIVED', 'DELETED'];
const TONE: Record<RunKey, Tone> = {
  running: 'success', idle: 'attention', no_ads: 'attention', paused: 'neutral', issue: 'danger',
  review: 'attention', archived: 'neutral', waiting: 'neutral', created_paused: 'neutral', not_in_meta: 'neutral',
};

/**
 * Running in Meta: the campaign is on, at least one ad delivers under an ad
 * set that is on (Meta's effective status carries the parents), and it spent
 * today. On without spend today, or on with no ad running, says so.
 */
export function runState(meta: MetaCampaignNumbers | null, linked: boolean, createdPaused = false): RunState {
  const objects = meta?.objects ?? [];
  const campaigns = objects.filter((o) => o.level === 'campaign');
  const sets = objects.filter((o) => o.level === 'adset');
  const ads = objects.filter((o) => o.level === 'ad');
  const on = (o: MetaObject) => o.effective_status === 'ACTIVE';
  const today = campaigns.some((c) => c.today) ? campaigns.reduce((a, c) => a + (c.today?.spend ?? 0), 0) : null;
  const base = { sets: sets.length, activeSets: sets.filter(on).length, ads: ads.length, activeAds: ads.filter(on).length, todaySpend: today };
  const state = (key: RunKey): RunState => ({ key, tone: TONE[key], ...base });
  // The paused campaign exists in Meta before the app links it (the link is saved with the ad plan), so the
  // label follows the campaign box (StudioMetaCampaign) until then instead of saying it is not in Meta.
  if (!linked) return state(createdPaused ? 'created_paused' : 'not_in_meta');
  if (!campaigns.length) return state('waiting');
  const statuses = campaigns.map((c) => c.effective_status ?? '');
  if (statuses.some((s) => PROBLEM.includes(s)) || campaigns.some((c) => c.issues.length)) return state('issue');
  if (statuses.every((s) => GONE.includes(s))) return state('archived');
  if (!campaigns.some(on)) return state(statuses.some((s) => REVIEW.includes(s)) ? 'review' : 'paused');
  if (!base.activeAds) {
    if (ads.some((a) => REVIEW.includes(a.effective_status ?? ''))) return state('review');
    if (ads.some((a) => PROBLEM.includes(a.effective_status ?? ''))) return state('issue');
    return state('no_ads');
  }
  return state(today ? 'running' : 'idle');
}

const RUN_LABEL: Record<RunKey, [string, string]> = {
  running: ['Running now', 'تعمل الآن'],
  idle: ['On · no spend today yet', 'مفعّلة · لم تصرف اليوم بعد'],
  no_ads: ['On · no ad is running', 'مفعّلة · لا إعلان يعمل'],
  paused: ['Paused', 'متوقفة'],
  issue: ['Has a problem in Meta', 'فيها مشكلة في Meta'],
  review: ['In review at Meta', 'قيد المراجعة في Meta'],
  archived: ['Archived', 'مؤرشفة'],
  waiting: ['Linked · Meta has not reported it yet', 'مربوطة · لم تصل أرقامها من Meta بعد'],
  created_paused: ['Created in Meta · paused', 'أُنشئت في Meta · متوقفة'],
  not_in_meta: ['Not in Meta', 'ليست في Meta'],
};
export const runLabel = (k: RunKey, ar: boolean) => RUN_LABEL[k][ar ? 1 : 0];

// ---------------------------------------------------------------- the app's people
/** What the app recorded from ads; Meta never supplies these. */
export interface AppNumbers { messaged: number; leads: number; newLeads: number; booked: number; visited: number }
const ZERO: AppNumbers = { messaged: 0, leads: 0, newLeads: 0, booked: 0, visited: 0 };
const plus = (a: AppNumbers, b: AppNumbers): AppNumbers => ({
  messaged: a.messaged + b.messaged, leads: a.leads + b.leads, newLeads: a.newLeads + b.newLeads, booked: a.booked + b.booked, visited: a.visited + b.visited,
});

/** app_marketing_ads rows also carry their ad set and campaign. */
type AppAdRow = AdRow & { campaign_meta_id?: string | null; adset_meta_id?: string | null };

export interface ViewRow {
  key: string; level: 'campaign' | 'adset' | 'ad';
  /** Meta's object; null for a linked ad Meta has not reported. */
  obj: MetaObject | null;
  name: string; setId: string | null;
  /** The ad's link: who messaged from the ad is counted through it. */
  link: AdLink | null;
  /** The app's people for the period; null when the app cannot count this ad (no link). */
  app: AppNumbers | null;
}
export interface CampaignView {
  campaigns: ViewRow[]; sets: ViewRow[]; ads: ViewRow[];
  /** The whole campaign's people (leads and new leads distinct), null when the app's numbers are not available. */
  total: AppNumbers | null;
}

const spendOf = (r: ViewRow) => r.obj?.period?.spend ?? -1;
const bySpend = (a: ViewRow, b: ViewRow) => spendOf(b) - spendOf(a) || a.name.localeCompare(b.name);

/**
 * Meta's campaign → ad sets → ads for this app campaign, each with the app's
 * people for the same period: who messaged (the ad's link), leads,
 * new leads, bookings and visits (app_marketing_ads, as the dashboards count
 * them). An ad set adds up its ads; the campaign total counts each person once.
 */
export function buildView(meta: MetaCampaignNumbers | null, apps: MarketingAds[] | null, links: AdLink[] | null): CampaignView {
  const objects = meta?.objects ?? [];
  const linkOf = new Map<string, AdLink>();
  for (const l of [...(links ?? [])].sort((a, b) => Number(a.active) - Number(b.active))) linkOf.set(l.meta_ad_id, l);
  const appOf = new Map<string, AppAdRow>();
  for (const a of apps ?? []) for (const r of a.ads as AppAdRow[]) appOf.set(r.meta_id, r);

  const adRow = (o: MetaObject | null, metaId: string, link: AdLink | null): ViewRow => {
    const r = appOf.get(metaId);
    const counted = !!link || !!r?.leads;
    const app: AppNumbers | null = apps && counted
      ? { messaged: link?.contacts ?? 0, leads: r?.leads ?? 0, newLeads: r?.new_clients ?? 0, booked: r?.booked ?? 0, visited: r?.visited ?? 0 }
      : null;
    return { key: metaId, level: 'ad', obj: o, name: o?.name ?? link?.label ?? metaId, setId: o?.adset_meta_id ?? r?.adset_meta_id ?? null, link, app };
  };
  const ads = objects.filter((o) => o.level === 'ad').map((o) => adRow(o, o.meta_id, linkOf.get(o.meta_id) ?? null));
  // Linked ads Meta does not list (yet) still show, without Meta's numbers.
  for (const l of links ?? []) if (!ads.some((a) => a.key === l.meta_ad_id)) ads.push(adRow(null, l.meta_ad_id, l));
  ads.sort(bySpend);

  const sum = (rows: ViewRow[]) => {
    const counted = rows.filter((r) => r.app);
    return counted.length ? counted.reduce((a, r) => plus(a, r.app!), ZERO) : null;
  };
  const sets = objects.filter((o) => o.level === 'adset').map((o): ViewRow => ({
    key: o.meta_id, level: 'adset', obj: o, name: o.name ?? o.meta_id, setId: o.meta_id, link: null,
    app: apps ? sum(ads.filter((a) => a.setId === o.meta_id)) : null,
  })).sort(bySpend);
  const campaigns = objects.filter((o) => o.level === 'campaign').map((o): ViewRow => ({
    key: o.meta_id, level: 'campaign', obj: o, name: o.name ?? o.meta_id, setId: null, link: null, app: null,
  })).sort(bySpend);

  let total: AppNumbers | null = null;
  if (apps) {
    const t = apps.reduce((a, x) => plus(a, {
      messaged: 0, leads: x.totals.now.leads, newLeads: x.totals.now.new_clients, booked: x.totals.now.booked, visited: x.totals.now.visited,
    }), ZERO);
    total = { ...t, messaged: ads.reduce((a, r) => a + (r.app?.messaged ?? 0), 0) };
  }
  return { campaigns, sets, ads, total };
}

/** Meta's day sums for the campaign next to the app's leads that day, newest first. */
export function dayRows(meta: MetaCampaignNumbers | null, apps: MarketingAds[] | null): { day: string; meta: MetaSums | null; leads: number | null }[] {
  const leads = new Map<string, number>();
  for (const a of apps ?? []) for (const d of a.daily) leads.set(d.day, (leads.get(d.day) ?? 0) + d.leads);
  const days = new Set<string>([...(meta?.days ?? []).map((d) => d.day), ...[...leads].filter(([, n]) => n > 0).map(([d]) => d)]);
  return [...days].sort().reverse().map((day) => ({
    day, meta: meta?.days.find((d) => d.day === day) ?? null, leads: apps ? leads.get(day) ?? 0 : null,
  }));
}

/** Meta's budget where it is set: on the campaign or on each ad set (Meta sends 0 on the other). */
export function budgetOf(o: MetaObject | null): { kind: 'daily' | 'lifetime'; amount: number } | null {
  if (o?.daily_budget) return { kind: 'daily', amount: o.daily_budget };
  if (o?.lifetime_budget) return { kind: 'lifetime', amount: o.lifetime_budget };
  return null;
}

// ---------------------------------------------------------------- sorting and filtering the tables
/** The columns of the ad sets and ads tables. */
export type ColumnKey = 'name' | 'spend' | 'impressions' | 'link_clicks' | 'ctr' | 'cpm' | 'messaged' | 'leads' | 'new_leads' | 'cost_per_lead' | 'booked';
export type NumberColumn = Exclude<ColumnKey, 'name'>;
export interface Range { min: number | null; max: number | null }
export interface TableFilters {
  /** Text a word of the name starts with, any case. */
  text: string;
  /** Meta's delivery statuses to keep ('' for a row Meta has not reported); none keeps every row. */
  statuses: string[];
  /** Limits per number column, both included; a row without that number is left out. */
  ranges: Partial<Record<NumberColumn, Range>>;
}
export interface TableState { sort: { key: ColumnKey; dir: 'asc' | 'desc' }; filters: TableFilters }
/** The order the tables open in (biggest spend first), nothing filtered. */
export const TABLE_START: TableState = { sort: { key: 'spend', dir: 'desc' }, filters: { text: '', statuses: [], ranges: {} } };

/** A row's number in a column, as the table shows it: Meta's sums are 0 for a row Meta lists without numbers; null shows «—». */
export function columnValue(r: ViewRow, key: NumberColumn): number | null {
  const p = r.obj?.period ?? null;
  const sum = (v: number | undefined) => v ?? (r.obj ? 0 : null);
  switch (key) {
    case 'spend': return sum(p?.spend);
    case 'impressions': return sum(p?.impressions);
    case 'link_clicks': return sum(p?.link_clicks);
    case 'ctr': return rates(p).link_ctr;
    case 'cpm': return rates(p).cpm;
    case 'messaged': return r.app?.messaged ?? null;
    case 'leads': return r.app?.leads ?? null;
    case 'new_leads': return r.app?.newLeads ?? null;
    case 'cost_per_lead': return costPer(p?.spend ?? null, r.app?.leads);
    case 'booked': return r.app?.booked ?? null;
  }
}

/** The name has the text at the start of one of its words, any case: "G1" finds «… - G1 - …» but not «IG1». */
export function nameHas(name: string, text: string, locale: string): boolean {
  const n = name.toLocaleLowerCase(locale);
  const q = text.trim().toLocaleLowerCase(locale);
  if (!q) return true;
  for (let i = n.indexOf(q); i >= 0; i = n.indexOf(q, i + 1)) if (i === 0 || !/[\p{L}\p{N}]/u.test(n[i - 1]!)) return true;
  return false;
}

/** The status a row is filtered by: Meta's delivery status, '' for a row Meta has not reported. */
export const rowStatus = (r: ViewRow) => r.obj?.effective_status ?? '';

const rangeOn = (x: Range | undefined): x is Range => !!x && (x.min != null || x.max != null);

/** How many filters are set: the name, the statuses and each limited number column. */
export const filterCount = (f: TableFilters) =>
  (f.text.trim() ? 1 : 0) + (f.statuses.length ? 1 : 0) + Object.values(f.ranges).filter(rangeOn).length;

/**
 * The rows a table shows: its filters, then its sort. Numbers are compared as
 * the table shows them (two decimals), so a limit typed from the screen keeps
 * that row. A row without the sorted number goes last either way; ties keep
 * the order they came in.
 */
export function tableRows(rows: ViewRow[], s: TableState, locale: string): ViewRow[] {
  const ranges = (Object.entries(s.filters.ranges) as [NumberColumn, Range | undefined][]).filter((e): e is [NumberColumn, Range] => rangeOn(e[1]));
  const kept = rows.filter((r) => {
    if (!nameHas(r.name, s.filters.text, locale)) return false;
    if (s.filters.statuses.length && !s.filters.statuses.includes(rowStatus(r))) return false;
    return ranges.every(([key, { min, max }]) => {
      const v = columnValue(r, key);
      if (v == null) return false;
      const shown = Math.round(v * 100) / 100;
      return (min == null || shown >= min) && (max == null || shown <= max);
    });
  });
  const { key, dir } = s.sort;
  const sign = dir === 'asc' ? 1 : -1;
  if (key === 'name') return kept.sort((a, b) => a.name.localeCompare(b.name, locale) * sign);
  return kept.sort((a, b) => {
    const x = columnValue(a, key);
    const y = columnValue(b, key);
    if (x == null || y == null) return x == null && y == null ? 0 : x == null ? 1 : -1;
    return (x - y) * sign;
  });
}

/** A number typed in a filter: Arabic or Latin digits, «٫» or «.» for decimals; thousands marks and % are ignored. Null when empty or not a number. */
export function parseAmount(text: string): number | null {
  const s = text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .replace(/[٬,%\s]/g, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

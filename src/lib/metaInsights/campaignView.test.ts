import { describe, expect, it } from 'vitest';
import type { AdLink } from '../adAttribution/client';
import type { MarketingAds } from '../dashboards/client';
import type { MetaCampaignNumbers, MetaObject, MetaSums } from './client';
import {
  TABLE_START, budgetOf, buildView, columnValue, dayRows, filterCount, firstDay, nameHas, parseAmount, periodRange, rowStatus, runLabel, runState, tableRows,
  type TableFilters, type TableState, type ViewRow,
} from './campaignView';

const sums = (spend: number, extra: Partial<MetaSums> = {}): MetaSums => ({ days: 1, spend, impressions: 1000, clicks: 20, link_clicks: 10, outbound_clicks: null,
  conversations: 4, first_replies: 3, depth2: 2, depth3: 1, post_engagement: 0, reactions: 0, comments: 0, saves: 0, shares: 0, profile_visits: 0,
  video_plays: 0, video_p25: 0, video_p50: 0, video_p75: 0, video_p95: 0, video_p100: 0, thruplays: 0, video_watch_seconds: 0, actions: {}, ...extra });
const obj = (id: string, level: MetaObject['level'], set: string | null, spend: number, extra: Partial<MetaObject> = {}): MetaObject => ({
  meta_id: id, level, name: id, campaign_meta_id: level === 'campaign' ? null : 'C', adset_meta_id: set, status: 'ACTIVE', effective_status: 'ACTIVE',
  objective: null, optimization_goal: null, daily_budget: null, lifetime_budget: null, budget_remaining: null, learning_stage: null, issues: [], listed_at: null,
  period: sums(spend), today: sums(spend / 10), total: null, link: null, ...extra });
const meta = (objects: MetaObject[], days: (MetaSums & { day: string })[] = []): MetaCampaignNumbers => ({
  enabled: true, timezone: 'Asia/Riyadh', currency: 'SAR', today: '2026-10-25', from: '2000-01-01', to: '2026-10-25', updated_at: '2026-10-25T10:00:00Z',
  running: false, next_allowed_at: null, last_run: null, meta_campaign_ids: ['C'], objects, days, placements: [] });
const link = (meta_ad_id: string, contacts: number, active = true) => ({ id: 'l-' + meta_ad_id, meta_ad_id, label: 'L ' + meta_ad_id, contacts, active }) as unknown as AdLink;
const app = (rows: { id: string; set: string; leads: number; fresh: number }[], total: { leads: number; fresh: number }): MarketingAds => ({
  currency: 'SAR', updated_at: null, from: '2026-10-19', to: '2026-10-25', before_from: '2026-10-12', before_to: '2026-10-18',
  totals: {
    now: { spend: 0, impressions: 0, link_clicks: 0, conversations: 0, first_replies: 0, leads: total.leads, new_clients: total.fresh, booked: 2, visited: 1, reach: 0, reserved: 0 },
    before: { spend: 0, impressions: 0, link_clicks: 0, conversations: 0, first_replies: 0, leads: 0, new_clients: 0, booked: 0, visited: 0, reach: 0, reserved: 0 },
  },
  campaigns: [],
  ads: rows.map((r) => ({ meta_id: r.id, name: r.id, status: 'ACTIVE', adset_meta_id: r.set, campaign_meta_id: 'C', spend: 0, impressions: 0, link_clicks: 0,
    conversations: 99, first_replies: 0, leads: r.leads, new_clients: r.fresh, booked: 1, visited: 0 })),
  daily: [{ day: '2026-10-24', spend: 600, conversations: 29, leads: 10 }, { day: '2026-10-25', spend: 200, conversations: 6, leads: 2 }],
});

describe('campaign periods', () => {
  it('turns a period into account days', () => {
    expect(periodRange('today', '2026-10-25')).toEqual({ from: '2026-10-25', to: '2026-10-25' });
    expect(periodRange('yesterday', '2026-10-01')).toEqual({ from: '2026-09-30', to: '2026-09-30' });
    expect(periodRange('7d', '2026-10-25')).toEqual({ from: '2026-10-19', to: '2026-10-25' });
    expect(periodRange('30d', '2026-10-25')).toEqual({ from: '2026-09-26', to: '2026-10-25' });
    expect(periodRange('all', '2026-10-25')).toEqual({ from: null, to: '2026-10-25' });
  });
  it('finds the first day with delivery', () => {
    expect(firstDay(meta([], [{ ...sums(0, { impressions: 0 }), day: '2026-10-17' }, { ...sums(300), day: '2026-10-19' }, { ...sums(10), day: '2026-10-18' }]))).toBe('2026-10-18');
    expect(firstDay(meta([]))).toBeNull();
  });
});

describe('running or not', () => {
  const tree = (c: Partial<MetaObject> = {}, ad: Partial<MetaObject> = {}) => meta([obj('C', 'campaign', null, 100, c), obj('S', 'adset', null, 100), obj('A', 'ad', 'S', 100, ad)]);
  it('runs when on, an ad delivers and it spent today', () => {
    expect(runState(tree(), true)).toMatchObject({ key: 'running', tone: 'success', sets: 1, activeSets: 1, ads: 1, activeAds: 1, todaySpend: 10 });
  });
  it('on without spend today, or without a running ad, says so', () => {
    expect(runState(tree({ today: sums(0) }), true).key).toBe('idle');
    expect(runState(tree({}, { effective_status: 'PAUSED' }), true).key).toBe('no_ads');
    expect(runState(tree({}, { effective_status: 'PENDING_REVIEW' }), true).key).toBe('review');
    expect(runState(tree({}, { effective_status: 'DISAPPROVED' }), true).key).toBe('issue');
  });
  it('paused, problems, archived, not linked, not reported', () => {
    expect(runState(tree({ effective_status: 'PAUSED' }, { effective_status: 'CAMPAIGN_PAUSED' }), true).key).toBe('paused');
    expect(runState(tree({ effective_status: 'WITH_ISSUES' }), true).tone).toBe('danger');
    expect(runState(tree({ issues: [{ summary: 'x' } as never] }), true).key).toBe('issue');
    expect(runState(tree({ effective_status: 'ARCHIVED' }), true).key).toBe('archived');
    expect(runState(tree(), false).key).toBe('not_in_meta');
    // Created as paused in Meta but not linked yet (the link is saved with the ad plan): not "Not in Meta".
    expect(runState(tree(), false, true)).toMatchObject({ key: 'created_paused', tone: 'neutral' });
    expect(runLabel('created_paused', false)).toBe('Created in Meta · paused');
    expect(runLabel('created_paused', true)).toBe('أُنشئت في Meta · متوقفة');
    expect(runState(tree(), true, true).key).toBe('running');
    expect(runState(meta([]), true).key).toBe('waiting');
    expect(runState(null, true).key).toBe('waiting');
  });
});

describe('Meta numbers next to the app people', () => {
  const m = meta([obj('C', 'campaign', null, 500), obj('S1', 'adset', null, 300), obj('S2', 'adset', null, 200),
    obj('A1', 'ad', 'S1', 200), obj('A2', 'ad', 'S1', 100), obj('A3', 'ad', 'S2', 200)]);
  const links = [link('A1', 6), link('A2', 2), link('A9', 1), link('A1', 99, false)];
  const v = buildView(m, [app([{ id: 'A1', set: 'S1', leads: 5, fresh: 4 }, { id: 'A2', set: 'S1', leads: 2, fresh: 1 }], { leads: 6, fresh: 5 })], links);
  it('takes people from the app, never from Meta', () => {
    const a1 = v.ads.find((a) => a.key === 'A1')!;
    expect(a1.app).toEqual({ messaged: 6, leads: 5, newLeads: 4, booked: 1, visited: 0 });
    expect(a1.link?.active).toBe(true);
    // An ad no customer arrived from yet is not counted by the app (not shown as zero people).
    expect(v.ads.find((a) => a.key === 'A3')!.app).toBeNull();
  });
  it('keeps linked ads Meta has not reported', () => {
    expect(v.ads.find((a) => a.key === 'A9')).toMatchObject({ obj: null, app: { messaged: 1, leads: 0 } });
  });
  it('an ad set adds up its ads; the campaign counts each person once', () => {
    expect(v.sets.map((s) => s.key)).toEqual(['S1', 'S2']);
    expect(v.sets[0]!.app).toEqual({ messaged: 8, leads: 7, newLeads: 5, booked: 2, visited: 0 });
    expect(v.sets[1]!.app).toBeNull();
    expect(v.total).toEqual({ messaged: 9, leads: 6, newLeads: 5, booked: 2, visited: 1 });
  });
  it('without the app numbers, people are unknown rather than zero', () => {
    const none = buildView(m, null, null);
    expect(none.total).toBeNull();
    expect(none.ads.every((a) => a.app === null)).toBe(true);
    expect(none.ads.map((a) => a.key)).toEqual(['A1', 'A3', 'A2']);
  });
  it('day by day joins Meta and the app', () => {
    const rows = dayRows(meta([], [{ ...sums(600), day: '2026-10-24' }]), [app([], { leads: 0, fresh: 0 })]);
    expect(rows.map((r) => [r.day, r.meta?.spend ?? null, r.leads])).toEqual([['2026-10-25', null, 2], ['2026-10-24', 600, 10]]);
    expect(dayRows(meta([], [{ ...sums(1), day: '2026-10-24' }]), null)[0]!.leads).toBeNull();
  });
  it('budget where Meta sets it', () => {
    expect(budgetOf(obj('S', 'adset', null, 0, { daily_budget: 200 }))).toEqual({ kind: 'daily', amount: 200 });
    expect(budgetOf(obj('S', 'adset', null, 0, { daily_budget: 0, lifetime_budget: 1500 }))).toEqual({ kind: 'lifetime', amount: 1500 });
    expect(budgetOf(null)).toBeNull();
  });
});

describe('sorting and filtering the tables', () => {
  // A1 spent 200.02 for 5 leads (40.004 a lead, shown 40.00), A2 100 for 2, A3 200 with no customer yet (no people),
  // A4 paused with 50 and no lead, A9 linked but not reported by Meta.
  const m = meta([obj('C', 'campaign', null, 550), obj('S1', 'adset', null, 550),
    obj('A1', 'ad', 'S1', 200.02, { name: 'Waha Ad1' }), obj('A2', 'ad', 'S1', 100, { name: 'Waha Ad2' }),
    obj('A3', 'ad', 'S1', 200, { name: 'Other Ad3' }), obj('A4', 'ad', 'S1', 50, { name: 'Waha Ad4', effective_status: 'PAUSED' })]);
  const v = buildView(m, [app([{ id: 'A1', set: 'S1', leads: 5, fresh: 4 }, { id: 'A2', set: 'S1', leads: 2, fresh: 1 }, { id: 'A4', set: 'S1', leads: 0, fresh: 0 }],
    { leads: 7, fresh: 5 })], [link('A1', 6), link('A2', 2), link('A4', 0), link('A9', 1)]);
  const keys = (rows: ViewRow[]) => rows.map((r) => r.key);
  const state = (key: TableState['sort']['key'], dir: 'asc' | 'desc', filters: Partial<TableFilters> = {}): TableState =>
    ({ sort: { key, dir }, filters: { ...TABLE_START.filters, ...filters } });

  it('opens biggest spend first, as before', () => {
    expect(keys(tableRows(v.ads, TABLE_START, 'en'))).toEqual(['A1', 'A3', 'A2', 'A4', 'A9']);
  });
  it('sorts a number column either way; a row without the number goes last', () => {
    expect(keys(tableRows(v.ads, state('cost_per_lead', 'asc'), 'en'))).toEqual(['A1', 'A2', 'A3', 'A4', 'A9']);
    expect(keys(tableRows(v.ads, state('cost_per_lead', 'desc'), 'en'))).toEqual(['A2', 'A1', 'A3', 'A4', 'A9']);
    expect(keys(tableRows(v.ads, state('leads', 'desc'), 'en'))).toEqual(['A1', 'A2', 'A4', 'A9', 'A3']);
    expect(keys(tableRows(v.ads, state('spend', 'asc'), 'en'))).toEqual(['A4', 'A2', 'A3', 'A1', 'A9']);
  });
  it('sorts by name', () => {
    expect(keys(tableRows(v.ads, state('name', 'asc'), 'en'))).toEqual(['A9', 'A3', 'A1', 'A2', 'A4']);
    expect(keys(tableRows(v.ads, state('name', 'desc'), 'en'))).toEqual(['A4', 'A2', 'A1', 'A3', 'A9']);
  });
  it('filters by part of the name and by Meta status', () => {
    expect(keys(tableRows(v.ads, state('spend', 'desc', { text: '  WAHA ' }), 'en'))).toEqual(['A1', 'A2', 'A4']);
    expect(keys(tableRows(v.ads, state('spend', 'desc', { statuses: ['PAUSED'] }), 'en'))).toEqual(['A4']);
    expect(keys(tableRows(v.ads, state('spend', 'desc', { statuses: [''] }), 'en'))).toEqual(['A9']);
    expect(rowStatus(v.ads.find((a) => a.key === 'A1')!)).toBe('ACTIVE');
  });
  it('limits a number column, both ends included, as the table shows it', () => {
    expect(keys(tableRows(v.ads, state('spend', 'desc', { ranges: { leads: { min: 1, max: null } } }), 'en'))).toEqual(['A1', 'A2']);
    // 40.004 shows as 40.00, so «at most 40» keeps it.
    expect(keys(tableRows(v.ads, state('spend', 'desc', { ranges: { cost_per_lead: { min: null, max: 40 } } }), 'en'))).toEqual(['A1']);
    expect(keys(tableRows(v.ads, state('spend', 'desc', { ranges: { spend: { min: 100, max: 200 } } }), 'en'))).toEqual(['A3', 'A2']);
    expect(keys(tableRows(v.ads, state('spend', 'desc', { text: 'waha', ranges: { leads: { min: 1, max: null } } }), 'en'))).toEqual(['A1', 'A2']);
  });
  it('counts the filters that are set', () => {
    expect(filterCount(TABLE_START.filters)).toBe(0);
    expect(filterCount({ text: ' x ', statuses: ['ACTIVE'], ranges: { spend: { min: 1, max: null }, leads: { min: null, max: null } } })).toBe(3);
  });
  it('reads a row as the table shows it', () => {
    const a4 = v.ads.find((a) => a.key === 'A4')!;
    expect(columnValue(a4, 'cost_per_lead')).toBeNull();
    expect(columnValue({ ...a4, obj: { ...a4.obj!, period: null } }, 'spend')).toBe(0);
    expect(columnValue(v.ads.find((a) => a.key === 'A9')!, 'spend')).toBeNull();
    expect(columnValue(v.ads.find((a) => a.key === 'A2')!, 'ctr')).toBe(1);
  });
  it('finds the name text at the start of a word', () => {
    expect(nameHas('Waha - IG1 - G1 - Ad1', 'g1', 'en')).toBe(true);
    expect(nameHas('Waha - IG1 - Option1 - Ad1', 'g1', 'en')).toBe(false);
    expect(nameHas('Waha - IG1 - Option1 Olaya+Nafel', 'opt', 'en')).toBe(true);
    expect(nameHas('Waha - IG1 - Option1 Olaya+Nafel', 'nafel', 'en')).toBe(true);
    expect(nameHas('Waha - IG1 - G1 - Ad1', 'g1 - ad1', 'en')).toBe(true);
    expect(nameHas('اختبار ربط Meta — متوقف دون إنفاق', 'متوقف', 'ar')).toBe(true);
    expect(nameHas('اختبار ربط Meta — متوقف دون إنفاق', 'وقف', 'ar')).toBe(false);
    expect(nameHas('anything', '  ', 'en')).toBe(true);
  });
  it('reads numbers typed in Arabic or Latin digits', () => {
    expect(parseAmount('١٢٣٫٥')).toBe(123.5);
    expect(parseAmount('۱۲')).toBe(12);
    expect(parseAmount(' 1,250 ')).toBe(1250);
    expect(parseAmount('٣٬٠٠٩')).toBe(3009);
    expect(parseAmount('0.75%')).toBe(0.75);
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
    expect(parseAmount('.')).toBeNull();
  });
});

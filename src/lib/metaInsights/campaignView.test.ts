import { describe, expect, it } from 'vitest';
import type { AdLink } from '../adAttribution/client';
import type { MarketingAds } from '../dashboards/client';
import type { MetaCampaignNumbers, MetaObject, MetaSums } from './client';
import { budgetOf, buildView, dayRows, firstDay, periodRange, runState } from './campaignView';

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
    // An ad without a ManyChat link is not counted by the app (not shown as zero people).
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

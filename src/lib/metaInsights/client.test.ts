import { describe, expect, it } from 'vitest';
import { accountDay, addSums, costPer, deliveryLabel, placementLabel, rates, type MetaSums } from './client';
import { adGroups } from '../../pages/Marketing/StudioMetaNumbers';
import type { AdLink } from '../adAttribution/client';

const sums = (spend: number, extra: Partial<MetaSums> = {}): MetaSums => ({ days: 1, spend, impressions: 1000, clicks: 20, link_clicks: 10, outbound_clicks: null,
  conversations: 4, first_replies: 3, depth2: 2, depth3: 1, post_engagement: 0, reactions: 0, comments: 0, saves: 0, shares: 0, profile_visits: 0,
  video_plays: 10, video_p25: 0, video_p50: 0, video_p75: 0, video_p95: 0, video_p100: 0, thruplays: 0, video_watch_seconds: 50, actions: { a: 1 }, ...extra });

describe('Meta numbers arithmetic', () => {
  it('rates come from sums', () => {
    expect(rates(sums(20))).toMatchObject({ ctr: 2, link_ctr: 1, cpc: 1, cost_per_link_click: 2, cpm: 20, cost_per_conversation: 5, reply_rate: 50, avg_video_seconds: 5 });
    expect(rates(sums(20, { impressions: 0, conversations: 0 }))).toMatchObject({ ctr: null, cpm: null, cost_per_conversation: null });
    expect(rates(null).cpm).toBeNull();
  });
  it('cost per result only when there is a result', () => {
    expect(costPer(100, 4)).toBe(25);
    expect(costPer(100, 0)).toBeNull();
    expect(costPer(null, 4)).toBeNull();
  });
  it('adds sums and their actions', () => {
    const s = addSums([sums(10), null, sums(5, { actions: { a: 2, b: 1 }, days: 3 })])!;
    expect(s).toMatchObject({ spend: 15, impressions: 2000, days: 3, actions: { a: 3, b: 1 } });
    expect(addSums([null])).toBeNull();
  });
  it('labels and days', () => {
    expect(deliveryLabel('CAMPAIGN_PAUSED', true)).toBe('الحملة متوقفة');
    expect(deliveryLabel('SOMETHING_NEW', false)).toBe('SOMETHING_NEW');
    expect(placementLabel('instagram', 'instagram_stories', false)).toBe('Instagram · Stories');
    expect(accountDay('2026-10-18T22:30:00Z')).toBe('2026-10-19');
  });
});

describe('ads grouped by ad set, joined to their links', () => {
  const ad = (id: string, set: string, spend: number) => ({ meta_id: id, level: 'ad' as const, name: id, campaign_meta_id: 'C', adset_meta_id: set, status: null,
    effective_status: 'ACTIVE', objective: null, optimization_goal: null, daily_budget: null, lifetime_budget: null, budget_remaining: null, learning_stage: null,
    issues: [], listed_at: null, period: sums(spend), today: null, total: null, link: null });
  const set = (id: string) => ({ ...ad(id, id, 0), level: 'adset' as const });
  const link = (id: string, meta: string) => ({ id, meta_ad_id: meta, label: id, contacts: 2 }) as unknown as AdLink;
  it('puts linked ads Meta does not report at the end and sorts by spend', () => {
    const meta = { objects: [set('S1'), ad('A1', 'S1', 5), ad('A2', 'S1', 50), ad('A3', 'S9', 1)] } as never;
    const g = adGroups(meta, [link('L1', 'A1'), link('L2', 'GONE')], { L1: null });
    expect(g.map((x) => [x.set?.meta_id ?? null, x.rows.map((r) => r.key)])).toEqual([['S1', ['A2', 'A1']], [null, ['A3', 'link-L2']]]);
    expect(g[0].rows[1].link?.id).toBe('L1');
    expect(adGroups(null, [link('L1', 'A1')], {})[0].rows[0].ad).toBeNull();
  });
});

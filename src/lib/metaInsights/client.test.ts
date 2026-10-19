import { describe, expect, it } from 'vitest';
import { accountDay, addSums, costPer, deliveryLabel, placementLabel, rates, type MetaSums } from './client';
import { buildTree, linksBySet, type TreeNode } from '../../pages/Marketing/StudioMetaNumbers';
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

describe('campaign → ad set → ad tree', () => {
  const obj = (id: string, level: 'campaign' | 'adset' | 'ad', set: string | null, spend: number, campaign = 'C') => ({ meta_id: id, level, name: id,
    campaign_meta_id: campaign, adset_meta_id: set, status: null, effective_status: 'ACTIVE', objective: null, optimization_goal: null, daily_budget: null,
    lifetime_budget: null, budget_remaining: null, learning_stage: null, issues: [], listed_at: null, period: sums(spend), today: null, total: null, link: null });
  const link = (id: string, meta: string, contacts: number, fresh = 1) =>
    ({ id, meta_ad_id: meta, label: 'L-' + id, contacts, new_clients: fresh, last_at: `2026-10-1${contacts}T09:00:00Z`, active: true }) as unknown as AdLink;
  const funnel = (n: number) => ({ '1_in_group': n, '2_contacted': n, '3_reached': n, '4_interested': 0, '5_booked': 1, '6_visited': 0, '7_reserved': 0 });
  const meta = { objects: [obj('C', 'campaign', null, 80), obj('S1', 'adset', 'S1', 20), obj('S2', 'adset', 'S2', 60),
    obj('A1', 'ad', 'S1', 5), obj('A2', 'ad', 'S1', 15), obj('A3', 'ad', 'S2', 60), obj('A9', 'ad', 'S-gone', 0)] } as never;

  it('nests by Meta, biggest spend first, with app results at every level', () => {
    const links = [link('L1', 'A1', 3), link('L2', 'A2', 4, 2), link('L3', 'GONE', 1)];
    expect(linksBySet(meta, links)).toEqual({ S1: ['L1', 'L2'] });
    const tree = buildTree(meta, links, { byKey: { L1: funnel(3), 'set:S1': funnel(6) }, total: funnel(7) }, false);
    const shape = (n: TreeNode): unknown => [n.key, n.children.map(shape)];
    expect(tree.map(shape)).toEqual([
      ['C', [['S2', [['A3', []]]], ['S1', [['A2', []], ['A1', []]]], ['A9', []]]],
      ['rest', [['link-L3', []]]],
    ]);
    const [c] = tree;
    const s1 = c.children.find((n) => n.key === 'S1')!;
    // The set counts distinct clients from its own funnel; new clients and the last arrival add up from its ads.
    expect([s1.customers, s1.newClients, s1.lastAt, s1.funnel?.['5_booked']]).toEqual([6, 3, '2026-10-14T09:00:00Z', 1]);
    expect([c.customers, c.funnel?.['1_in_group']]).toEqual([7, 7]);
    expect(c.children.find((n) => n.key === 'S2')!.customers).toBeNull();
    expect(s1.children.find((n) => n.key === 'A1')!.name).toBe('L-L1');
  });

  it('without Meta numbers, the linked ads still show', () => {
    const tree = buildTree(null, [link('L1', 'A1', 2)], { byKey: {}, total: null }, true);
    expect(tree).toHaveLength(1);
    expect(tree[0].children[0]).toMatchObject({ obj: null, customers: 2 });
  });
});

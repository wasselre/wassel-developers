import { describe, expect, it } from 'vitest';
import { BLOCKS, DASH_TYPES, blockCard, blockSettings, defaultSettings, filtersOf, isBlock, newBlocks, syncBlocks, type BlockItem, type DashSettings } from './blocks';
import { cardPeriod } from './catalog';
import type { CardSpec } from './client';

const now = new Date('2026-10-25T09:00:00Z');
const item = (block: BlockItem['block'], settings?: DashSettings): BlockItem => ({ kind: 'block', id: `i-${block}`, block, settings });

describe('dashboard blocks', () => {
  it('has unique keys, a type for each segment, and either a report or a card', () => {
    expect(new Set(BLOCKS.map((b) => b.key)).size).toBe(BLOCKS.length);
    BLOCKS.forEach((b) => expect(!!b.component !== !!b.card).toBe(true));
    expect(DASH_TYPES.map((d) => d.key)).toEqual(['sales', 'marketing', 'broadcasts', 'service', 'mixed']);
    // every type except mixed starts with something ticked
    (['sales', 'marketing', 'broadcasts', 'service'] as const).forEach((s) => expect(BLOCKS.some((b) => b.segment === s && b.starter)).toBe(true));
  });
  it('turns the sales choice of clients into the group the database counts', () => {
    const s = (audience: DashSettings['audience']) => blockCard(item('sales_funnel'), { audience, period: '7d' }, true, now)!.group;
    expect(s('active')).toEqual({ kind: 'all', active: true });
    expect(s('all')).toEqual({ kind: 'all' });
    expect(s('new')).toEqual({ kind: 'new_arrivals', channel: 'any' });
    expect(s('ads')).toEqual({ kind: 'ads', in_period: true });
    expect(s('broadcasts')).toEqual({ kind: 'broadcasts', in_period: true });
  });
  it('applies the period and reps to card blocks, in the reader’s language', () => {
    const c = blockCard(item('sales_results'), { period: '7d', owners: ['u1'] }, true, now) as CardSpec;
    expect(c).toMatchObject({ id: 'i-sales_results', title: 'نتائج المهام', period: cardPeriod('7d', now), measure: 'task_results', breakdown: 'result', filters: { owners: ['u1'] } });
    expect(blockCard(item('sales_results'), { period: 'today' }, false, now)).toMatchObject({ title: 'Task results', period: cardPeriod('today', now) });
    expect(blockCard(item('sales_results'), {}, false, now)!.filters).toBeUndefined();
    expect(blockCard(item('sales_key'), {}, false, now)).toBeNull(); // a report, not a card
  });
  it('follows the chosen campaign’s linked ads, or every ad in the period', () => {
    expect(blockCard(item('mk_ad_funnel'), { campaign: 'c1', campaign_tags: ['t1'] }, true, now)!.group).toEqual({ kind: 'ads', ad_tag_ids: ['t1'] });
    expect(blockCard(item('mk_ad_funnel'), { campaign: null }, true, now)!.group).toEqual({ kind: 'ads', in_period: true });
  });
  it('follows chosen broadcasts, or every broadcast in the period', () => {
    expect(blockCard(item('bc_report'), { broadcast_ids: ['b1'] }, true, now)!.group).toEqual({ kind: 'broadcasts', broadcast_ids: ['b1'] });
    expect(blockCard(item('bc_report'), { broadcast_ids: [] }, true, now)!.group).toEqual({ kind: 'broadcasts', in_period: true });
  });
  it('lets one block of a mixed dashboard have its own filter', () => {
    const dash: DashSettings = { type: 'mixed', period: '30d' };
    expect(blockSettings(item('bc_funnel'), dash)).toBe(dash);
    expect(blockSettings(item('bc_funnel', { period: '7d', broadcast_ids: ['b2'] }), dash)).toEqual({ type: 'mixed', period: '7d', broadcast_ids: ['b2'] });
  });
  it('shows only the filters the dashboard’s blocks follow, and keeps builder cards as they were', () => {
    const old: CardSpec = { id: 'x', title: 'old', group: { kind: 'all' }, period: { preset: '7d' }, measure: 'tasks', breakdown: 'status', view: 'bars' };
    expect(filtersOf([old])).toEqual([]);
    expect(isBlock(old)).toBe(false);
    expect(filtersOf([old, ...newBlocks(['cs_waiting'])])).toEqual([]);
    expect(filtersOf(newBlocks(['mk_ads_per_ad', 'sales_tasks']))).toEqual(['period', 'audience', 'owners', 'campaign']);
  });
  it('starts each type with its questions', () => {
    expect(defaultSettings('sales')).toEqual({ type: 'sales', period: '30d', audience: 'active', owners: [] });
    expect(defaultSettings('marketing')).toEqual({ type: 'marketing', period: '30d', campaign: null });
    expect(defaultSettings('broadcasts')).toEqual({ type: 'broadcasts', period: '30d', broadcast_ids: [] });
    expect(defaultSettings('mixed')).toEqual({ type: 'mixed', period: '30d' });
  });
  it('uses what was changed on a card: name, measure, breakdown, view', () => {
    const edited = blockCard({ ...item('sales_tasks'), title: '  مهام أحمد ', breakdown: 'person', view: 'table' }, {}, true, now)!;
    expect(edited).toMatchObject({ title: 'مهام أحمد', measure: 'tasks', breakdown: 'person', view: 'table' });
    // another measure takes its own first breakdown and view unless chosen
    expect(blockCard({ ...item('sales_tasks'), measure: 'task_results' }, {}, true, now)).toMatchObject({ measure: 'task_results', breakdown: 'result', view: 'bars' });
    // a choice that does not fit the measure falls back
    expect(blockCard({ ...item('sales_funnel'), breakdown: 'person', view: 'table' }, {}, true, now)).toMatchObject({ breakdown: 'none', view: 'funnel' });
    expect(blockCard({ ...item('sales_tasks'), title: ' ' }, {}, false, now)!.title).toBe('Tasks by status');
  });
  it('keeps edited cards when the ticked blocks change', () => {
    const cur = [{ ...item('sales_tasks'), title: 'x' }, item('sales_funnel')];
    const next = syncBlocks(cur, ['sales_tasks', 'sales_key']);
    expect(next.map((x) => x.block)).toEqual(['sales_tasks', 'sales_key']);
    expect(next[0]).toBe(cur[0]);
  });
  it('adds blocks in the library’s order with new ids', () => {
    const b = newBlocks(['sales_results', 'sales_key']);
    expect(b.map((x) => x.block)).toEqual(['sales_key', 'sales_results']);
    expect(b[0]!.id).not.toBe(b[1]!.id);
  });
});

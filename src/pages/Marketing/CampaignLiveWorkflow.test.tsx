import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { MetaCampaignNumbers } from '@/lib/metaInsights/client';

const actor = vi.hoisted(() => ({ authUid: 'actor-one' as string | null, language: 'en', addToast: vi.fn() }));
vi.mock('@/stores/appStore', () => ({ useAppStore: Object.assign((select: (state: typeof actor) => unknown) => select(actor), { getState: () => actor }) }));
vi.mock('@/lib/studioWriter/client', () => ({ useWriterApi: () => ({}) }));
vi.mock('@/lib/studioDesigner/client', () => ({ useDesignerApi: () => ({}) }));

import { Tabs } from '@/components/ui/standard/Tabs';
import { MarketingFilterRow } from './MarketingFilterRow';
import { formats } from './StudioMetaNumbers';
import { adOutSince, adStats, CampaignLive, type CampaignApis, type Creative } from './StudioCampaignView';

const numbers = (linked: boolean): MetaCampaignNumbers => ({
  enabled: true, timezone: 'Asia/Riyadh', currency: 'SAR', today: '2026-11-28', from: '2026-11-01', to: '2026-11-28',
  updated_at: '2026-11-28T09:00:00.000Z', running: false, next_allowed_at: null, last_run: null,
  meta_campaign_ids: linked ? ['120200000000000154'] : [], objects: [], days: [], placements: [],
} as unknown as MetaCampaignNumbers);
const apis = (linked: boolean): CampaignApis => ({
  meta: { campaign: vi.fn(async () => numbers(linked)), refresh: vi.fn(async () => ({ outcome: 'ok' })) } as unknown as CampaignApis['meta'],
  ads: vi.fn(async () => {
    const none = { leads: 0, new_clients: 0, booked: 0, visited: 0, reach: 0, reserved: 0 };
    return { currency: 'SAR', updated_at: null, from: '2026-11-01', to: '2026-11-28', before_from: '2026-10-01', before_to: '2026-10-31', totals: { now: none, before: none }, campaigns: [], ads: [], daily: [] };
  }) as unknown as CampaignApis['ads'],
  attribution: { links: vi.fn(async () => ({ links: [], can_manage: false })), recent: vi.fn(async () => []), save: vi.fn() } as unknown as CampaignApis['attribution'],
});

let tree: ReactTestRenderer | undefined;
afterEach(() => { if (tree) act(() => tree!.unmount()); tree = undefined; vi.unstubAllGlobals(); });

async function render(linked: boolean, given = apis(linked), metaCreated?: boolean, creativeOf?: (id: string) => Creative | null, steps?: (running: boolean) => JSX.Element) {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal('addEventListener', () => undefined);
  vi.stubGlobal('removeEventListener', () => undefined);
  vi.stubGlobal('window', globalThis);
  await act(async () => {
    tree = create(<CampaignLive campaignId="00000000-0000-4000-8000-000000000154" projectId="p" ar={false} apis={given}
      content={<p>content</p>} contentCount={0} setup={<p data-testid="setup">setup</p>} workflow={steps ?? <p data-testid="workflow">workflow</p>} metaCreated={metaCreated} creativeOf={creativeOf} />);
  });
  await act(async () => { await Promise.resolve(); });
  return tree!;
}
const has = (t: ReactTestRenderer, id: string) => t.root.findAll((node) => node.props['data-testid'] === id).length > 0;
const textOf = (node: ReactTestRenderer['root']): string => node.children.map((child) => typeof child === 'string' ? child : textOf(child)).join('');

describe('A campaign page and its paused ad steps', () => {
  it('shows the ad steps on a campaign linked in Meta, where the set-up is gone', async () => {
    const t = await render(true);
    expect(has(t, 'workflow')).toBe(true);
    expect(has(t, 'setup')).toBe(false);
  });

  it('keeps the ad steps mounted while a new period reloads the numbers', async () => {
    const given = apis(true);
    const t = await render(true, given);
    const workflow = () => t.root.findAll((node) => node.props['data-testid'] === 'workflow');
    expect(workflow()).toHaveLength(1);
    const first = workflow()[0]!;
    // The next read never answers, as while a slow reload runs.
    vi.mocked(given.meta.campaign).mockImplementation(() => new Promise(() => undefined));
    const periods = t.root.find((node) => node.props.label === 'Period' && typeof node.props.onChange === 'function');
    await act(async () => { periods.props.onChange('7d'); });
    expect(workflow()).toHaveLength(1);
    expect(workflow()[0]).toBe(first);
  });

  it('leaves them inside the set-up while the campaign is not in Meta', async () => {
    const t = await render(false);
    expect(has(t, 'setup')).toBe(true);
    expect(has(t, 'workflow')).toBe(false);
    expect(textOf(t.root)).toContain('Not in Meta');
  });

  it('says the paused campaign is created in Meta before it is linked, keeping the set-up (C-156)', async () => {
    const t = await render(false, apis(false), true);
    expect(textOf(t.root)).toContain('Created in Meta · paused');
    expect(textOf(t.root)).not.toContain('Not in Meta');
    expect(has(t, 'setup')).toBe(true);
    expect(has(t, 'workflow')).toBe(false);
  });

  it('follows Meta once the campaign is linked, whatever the set-up box said', async () => {
    const t = await render(true, apis(true), true);
    expect(textOf(t.root)).not.toContain('Created in Meta · paused');
    expect(has(t, 'workflow')).toBe(true);
  });
});

describe('The counts under the ad shown beside the results', () => {
  const obj = { total: { reactions: 281, comments: 14, shares: 9 }, period: null } as unknown as Parameters<typeof adStats>[2];
  const ran = (...platforms: string[]) => platforms.map((platform) => ({ platform }));
  it('are given only when the campaign ran on one platform since it started', () => {
    expect(adStats(ran('instagram', 'instagram'), 'all', obj)).toEqual({ likes: 281, comments: 14, shares: 9 });
    // Meta's total covers both: it is not one Instagram post's likes.
    expect(adStats(ran('instagram', 'facebook'), 'all', obj)).toBeUndefined();
    // Unknown, or known only for a shorter period than the total.
    expect(adStats([], 'all', obj)).toBeUndefined();
    expect(adStats(ran('instagram'), '7d', obj)).toBeUndefined();
    expect(adStats(ran('audience_network'), 'all', obj)).toBeUndefined();
  });
});

describe('The date under an ad that is out', () => {
  const seen = { total: { reach: 920 }, period: null } as unknown as Parameters<typeof adOutSince>[0];
  const unseen = { total: { reach: 0 }, period: { impressions: 0 } } as unknown as Parameters<typeof adOutSince>[0];
  it('is the campaign\'s first day with numbers, and none for an ad nobody has seen or a campaign that has not started', () => {
    expect(adOutSince(seen, '2026-12-05')).toBe('2026-12-05');
    expect(adOutSince(unseen, '2026-12-05')).toBeUndefined();
    expect(adOutSince(null, '2026-12-05')).toBeUndefined();
    expect(adOutSince(seen, null)).toBeUndefined();
  });

  it('stays the first day since the start while a shorter period shows', async () => {
    const meta = (from: string | null) => ({ ...numbers(true), placements: [{ platform: 'instagram', position: 'feed', spend: 1, impressions: 1, clicks: 0, link_clicks: 0, conversations: 0 }],
      objects: [{ meta_id: 'ad1', level: 'ad', name: 'Ad', campaign_meta_id: 'c', adset_meta_id: null, effective_status: 'ACTIVE', issues: [], period: { spend: 5, impressions: 9 }, today: null, total: { reach: 9, reactions: 3 }, link: null }],
      days: ['2026-11-28', '2026-11-20', '2026-11-12'].filter((day) => !from || day >= from).map((day) => ({ day, spend: 2, impressions: 3 })) }) as unknown as MetaCampaignNumbers;
    const given = apis(true);
    vi.mocked(given.meta.campaign).mockImplementation(async (_id, from) => meta(from));
    const t = await render(true, given, undefined, () => ({ title: 'Design', images: [], approved: { caption: 'Words', images: [{ fileId: null, kind: 'design', role: 'final', thumbUrl: 'data:,x' }] } }));
    const preview = () => t.root.find((node) => node.props.kind === 'ad' && 'publishedAt' in node.props).props;
    expect(preview()).toMatchObject({ publishedAt: '2026-11-12', stats: { likes: 3 } });
    const periods = t.root.find((node) => node.props.label === 'Period' && typeof node.props.onChange === 'function');
    await act(async () => { periods.props.onChange('7d'); });
    await act(async () => { await Promise.resolve(); });
    expect(preview().publishedAt).toBe('2026-11-12');
    expect(preview().stats).toBeUndefined();
  });
});

it('writes the plan\'s budget as the page writes money', () => {
  expect(formats(false, 'SAR').money(100).replace(/\s/g, ' ')).toBe('SAR 100.00');
  expect(formats(true, 'SAR').money(100).replace(/\s/g, ' ')).toContain('100.00');
  expect(formats(true, 'SAR').money(100)).toContain('ريال');
});

it('tells the ad steps when the campaign is on at Meta', async () => {
  const seen: boolean[] = [];
  const on = (effective_status: string) => ({ ...numbers(true), objects: [{ meta_id: 'c', level: 'campaign', name: 'C', effective_status, issues: [], period: null, today: null, total: null }] }) as unknown as MetaCampaignNumbers;
  for (const status of ['ACTIVE', 'PAUSED']) {
    const given = apis(true);
    vi.mocked(given.meta.campaign).mockImplementation(async () => on(status));
    await render(true, given, undefined, undefined, (running) => { seen.push(running); return <p>steps</p>; });
    const last = seen.at(-1);
    expect(last).toBe(status === 'ACTIVE');
    act(() => tree!.unmount()); tree = undefined;
  }
});

it('clearing the ad set filter shows the ads of every ad set again', async () => {
  const row = (meta_id: string, level: string, adset_meta_id: string | null) => ({ meta_id, level, name: meta_id, campaign_meta_id: 'c', adset_meta_id, effective_status: 'ACTIVE', issues: [], period: null, today: null, total: null, link: null });
  const given = apis(true);
  vi.mocked(given.meta.campaign).mockImplementation(async () => ({ ...numbers(true), objects: [row('set-a', 'adset', null), row('set-b', 'adset', null), row('ad-a', 'ad', 'set-a'), row('ad-b', 'ad', 'set-b')] }) as unknown as MetaCampaignNumbers);
  const t = await render(true, given);
  await act(async () => { t.root.findByType(Tabs).props.onChange('ads'); });
  const ads = () => t.root.findAllByType('strong').map(textOf).filter((name) => name.startsWith('ad-'));
  const row_ = () => t.root.findByType(MarketingFilterRow).props;
  expect(ads()).toEqual(['ad-a', 'ad-b']);
  await act(async () => { row_().filters![0]!.onChange('set-b'); });
  expect(ads()).toEqual(['ad-b']);
  await act(async () => { row_().onClear(); });
  expect(ads()).toEqual(['ad-a', 'ad-b']);
  expect(row_().filters![0]!.value).toBe('');
});

it('says the state could not be read when the read failed', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const given = apis(true);
  vi.mocked(given.meta.campaign).mockRejectedValue(new Error('offline'));
  const t = await render(true, given);
  expect(textOf(t.root)).toContain('The state at Meta could not be read.');
  expect(textOf(t.root)).not.toContain('not available to your account');
});

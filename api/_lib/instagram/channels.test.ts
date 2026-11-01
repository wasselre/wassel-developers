import { afterEach, describe, expect, it, vi } from 'vitest';
import { instagramAccount as account } from '../../../src/lib/isolation/deployment';
import { preflightPublishSet } from '../../../src/lib/marketingOS/platformRules';
import { buildPlatformData } from '../marketing/bundleSocial';
import { channelsView, refreshResults } from './http';
import * as provider from './provider';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const instagram = { id: account.bundleAccountId, type: 'INSTAGRAM', externalId: account.externalId, username: account.handle };
const team = (...extra: provider.Team['socialAccounts']): provider.Team => ({ id: account.teamId, organizationId: account.organizationId, socialAccounts: [instagram, ...extra] });
const tiktok = { id: uuid(1), type: 'TIKTOK', externalId: 't1', username: 'co_tt' };
const snapchat = { id: uuid(2), type: 'SNAPCHAT', externalId: 's1', username: 'co_sc' };

describe('one team, one account per platform', () => {
  it('finds each platform\'s account', () => {
    expect(provider.channelOf(team(tiktok), 'tiktok')).toMatchObject({ platform: 'tiktok', type: 'TIKTOK', accountId: tiktok.id, handle: 'co_tt' });
    expect(provider.channelOf(team(), 'tiktok')).toBeNull();
    expect(provider.verifyTeam(team(snapchat), 'snapchat')).toBe(true);
    expect(provider.verifyTeam(team(), 'snapchat')).toBe(false);
  });
  it('refuses two accounts of a type, and one on its way out', () => {
    expect(provider.channelOf(team(tiktok, { ...tiktok, id: uuid(3) }), 'tiktok')).toBeNull();
    expect(provider.channelOf(team({ ...tiktok, deletedAt: '2026-01-01' }), 'tiktok')).toBeNull();
    expect(provider.channelOf(team({ ...tiktok, deleteOn: '2026-01-01' }), 'tiktok')).toBeNull();
  });
  it('refuses a team that is not this company\'s', () => {
    expect(() => provider.verifyTeam({ ...team(), id: uuid(9) }, 'tiktok')).toThrow(/team/i);
  });
  it('sends a post to exactly the platform it was checked for', async () => {
    const channel = provider.channelOf(team(tiktok), 'tiktok')!;
    await expect(provider.create(uuid(4), '2030-01-01T00:00:00Z', { INSTAGRAM: {} }, channel)).rejects.toThrow(/exactly one/);
  });
  it('checks a post against that platform\'s account', () => {
    const channel = provider.channelOf(team(tiktok), 'tiktok')!;
    const post = { id: uuid(5), teamId: account.teamId, organizationId: account.organizationId, referenceKey: 'k', status: 'SCHEDULED', socialAccounts: [{ socialAccountId: tiktok.id }] };
    expect(() => provider.verifyPost(post, 'k', channel)).not.toThrow();
    expect(() => provider.verifyPost({ ...post, socialAccounts: [{ socialAccountId: uuid(6) }] }, 'k', channel)).toThrow();
  });
});

describe('what each platform takes', () => {
  const up = (kind: string, n = 1) => Array.from({ length: n }, (_, i) => ({ id: uuid(i), kind })) as never;
  const data = (platform: string, uploads: never, placement?: 'feed' | 'story') => buildPlatformData(platform, { text: 'نص', uploads, placement })?.data as Record<string, { type: string }>;
  it('Instagram feed, carousel, Reel and Story', () => {
    expect(data('instagram', up('photo')).INSTAGRAM?.type).toBe('POST');
    expect(data('instagram', up('photo', 3)).INSTAGRAM?.type).toBe('POST');
    expect(data('instagram', up('video')).INSTAGRAM?.type).toBe('REEL');
    expect(data('instagram', up('photo'), 'story').INSTAGRAM?.type).toBe('STORY');
  });
  it('TikTok video and images', () => {
    expect(data('tiktok', up('video')).TIKTOK?.type).toBe('VIDEO');
    expect(data('tiktok', up('photo', 3)).TIKTOK?.type).toBe('IMAGE');
  });
  it('Snapchat, one file as a Story', () => {
    expect(data('snapchat', up('photo')).SNAPCHAT?.type).toBe('STORY');
    const two = preflightPublishSet('snapchat', [{ kind: 'photo', mime_type: 'image/jpeg', size_bytes: 10 }, { kind: 'photo', mime_type: 'image/jpeg', size_bytes: 10 }] as never, '');
    expect(two.ok).toBe(false);
  });
});

describe('the accounts screen', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
  const live = (): void => {
    vi.stubEnv('BUNDLE_SOCIAL_API_KEY', 'synthetic');
  };
  it('says not configured before anything is set', async () => {
    vi.stubEnv('BUNDLE_SOCIAL_API_KEY', '');
    const getTeam = vi.fn();
    const view = await channelsView({ getTeam, verifyTeam: provider.verifyTeam, channelOf: provider.channelOf } as never);
    expect(view.team).toBe('not_configured');
    expect(view.channels.map((c) => c.state)).toEqual(['not_connected', 'not_connected', 'not_connected']);
    expect(getTeam).not.toHaveBeenCalled();
  });
  it('shows each platform\'s state', async () => {
    live();
    const view = await channelsView({ getTeam: async () => team(tiktok), verifyTeam: provider.verifyTeam, channelOf: provider.channelOf } as never);
    expect(view).toMatchObject({ team: 'ok', activated: false });
    expect(view.channels).toEqual([
      { platform: 'instagram', state: 'connected', handle: account.handle },
      { platform: 'tiktok', state: 'connected', handle: 'co_tt' },
      { platform: 'snapchat', state: 'not_connected', handle: null },
    ]);
  });
  it('tells an outage from a wrong team', async () => {
    live();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fail = async (e: unknown) => channelsView({ getTeam: async () => { throw e; }, verifyTeam: provider.verifyTeam, channelOf: provider.channelOf } as never);
    expect((await fail(new provider.ProviderError(500))).team).toBe('unreachable');
    expect((await channelsView({ getTeam: async () => ({ ...team(), id: uuid(9) }), verifyTeam: provider.verifyTeam, channelOf: provider.channelOf } as never)).team).toBe('mismatch');
  });
});

describe('post results', () => {
  const posts = [{ id: uuid(1), platform: 'instagram', bundle_post_id: uuid(2) }, { id: uuid(3), platform: 'website', bundle_post_id: uuid(4) }, { id: uuid(5), platform: 'tiktok', bundle_post_id: uuid(6) }];
  function db() {
    const inserted: Record<string, unknown>[] = [];
    const client = {
      from: (table: string) => (table === 'mos_publications'
        ? { select: () => ({ eq: () => ({ not: () => ({ order: () => ({ limit: async () => ({ data: posts, error: null }) }) }) }) }) }
        : { insert: async (row: Record<string, unknown>) => { inserted.push(row); return { error: null }; } }),
    };
    return { client, inserted };
  }
  it('keeps a missing number missing, and saves nothing for a reading with no numbers', async () => {
    const d = db();
    const api = { postAnalytics: vi.fn(async (_id: string, type: string) => (type === 'INSTAGRAM' ? { items: [{ impressions: 120, createdAt: '2026-10-01T00:00:00Z' }] } : { items: [{ createdAt: '2026-10-01T00:00:00Z' }] })) };
    const out = await refreshResults(d.client as never, api as never);
    expect(api.postAnalytics).toHaveBeenCalledTimes(2);
    expect(out.checked).toBe(3);
    expect(out.updated).toBeLessThanOrEqual(1);
    for (const row of d.inserted) expect(row.publication_id).toBe(uuid(1));
  });
});

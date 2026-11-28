import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  classifyMetaError,
  FACEBOOK_RESULT_METRICS,
  INSTAGRAM_RESULT_METRICS,
  INSTAGRAM_STORY_RESULT_METRICS,
  metaFacebookPostResultsEnabled,
  metaInsightsUrl,
  metaPostResultsEnabled,
  parseMetaInsights,
  parseMetaResultCandidate,
  permitsMetaPostResults,
  refreshMetaPostResults,
  type MetaResultCandidate,
} from './metaPostResults';

const connectionId = '00000000-0000-4000-8000-000000000001';
const publicationId = '00000000-0000-4000-8000-000000000002';
const now = Date.parse('2026-11-16T09:00:00Z');
const candidate: MetaResultCandidate = {
  publicationId, providerId: '17841405822304914', platform: 'instagram', placement: 'instagram_feed',
  publishedAt: '2026-11-15T09:00:00Z', connectionId, externalId: '17841400000000001',
};
const facebook: MetaResultCandidate = {
  ...candidate, publicationId: '00000000-0000-4000-8000-000000000003', providerId: '134895793791914_123456789012345',
  platform: 'facebook', placement: 'facebook_feed', externalId: '134895793791914',
};
const row = (item: MetaResultCandidate) => ({
  publication_id: item.publicationId, provider_id: item.providerId, platform: item.platform,
  placement: item.placement, published_at: item.publishedAt, connection_id: item.connectionId, external_id: item.externalId,
});
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const enabled = { configEnabled: true, env: { APP_META_POST_RESULTS_ENABLED: 'true' } };
const withFacebook = {
  configEnabled: true, facebookConfigEnabled: true,
  env: { APP_META_POST_RESULTS_ENABLED: 'true', APP_META_FACEBOOK_POST_RESULTS_ENABLED: 'true' },
};

function fakeDb(candidates: MetaResultCandidate[]) {
  const writes: Record<string, unknown>[] = [];
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === 'app_meta_result_candidates') {
      expect(args).toEqual({ p_limit: 50 });
      return { data: candidates.map(row), error: null };
    }
    if (name === 'app_meta_result_record') { writes.push(args); return { data: null, error: null }; }
    throw new Error(`Unexpected RPC ${name}`);
  });
  return { db: { rpc } as unknown as SupabaseClient, rpc, writes };
}

const account = (item: MetaResultCandidate) => ({ connectionId: item.connectionId, externalId: item.externalId, token: 'synthetic-token' });

describe('Meta organic insight response contract', () => {
  it('maps the documented Facebook values shape and sums every reaction type', () => {
    const body = { data: [
      { name: 'post_media_view', period: 'lifetime', values: [{ value: 1200 }], title: 'Media views', description: 'synthetic', id: `${facebook.providerId}/insights/post_media_view/lifetime` },
      { name: 'post_total_media_view_unique', period: 'lifetime', values: [{ value: 900 }] },
      { name: 'post_reactions_by_type_total', period: 'lifetime', values: [{ value: { like: 10, love: 4, wow: 2, care: 1 } }] },
      { name: 'post_clicks', period: 'lifetime', total_value: { value: 73 } },
    ] };
    expect(parseMetaInsights(body, facebook)).toEqual({ state: 'ok', metrics: {
      views: 1200, reach: 900, likes: 17, comments: null, saves: null, shares: null, clicks: 73, engagement: null,
    } });
  });

  it.each([
    ['instagram_feed', INSTAGRAM_RESULT_METRICS],
    ['instagram_reels', INSTAGRAM_RESULT_METRICS],
    ['instagram_story', INSTAGRAM_STORY_RESULT_METRICS],
  ] as const)('uses the exact metrics for %s and maps both value shapes', (_placement, metrics) => {
    const item = { ...candidate, placement: _placement };
    const body = { data: metrics.map((name, index) => ({
      name, period: 'lifetime', ...(index % 2 ? { total_value: { value: index + 1 } } : { values: [{ value: index + 1 }] }),
    })) };
    const parsed = parseMetaInsights(body, item);
    expect(metaInsightsUrl(item).searchParams.get('metric')).toBe(metrics.join(','));
    expect(parsed.state).toBe('ok');
    if (parsed.state !== 'ok') return;
    expect(parsed.metrics.views).toBe(1);
    expect(parsed.metrics.reach).toBe(2);
    expect(parsed.metrics.shares).toBe(_placement === 'instagram_story' ? 3 : 6);
    expect(parsed.metrics.engagement).toBe(_placement === 'instagram_story' ? 4 : 7);
    expect(parsed.metrics.clicks).toBeNull();
    if (_placement === 'instagram_story') {
      expect(parsed.metrics.likes).toBeNull();
      expect(parsed.metrics.comments).toBeNull();
      expect(parsed.metrics.saves).toBeNull();
    } else {
      expect(parsed.metrics.likes).toBe(3);
      expect(parsed.metrics.comments).toBe(4);
      expect(parsed.metrics.saves).toBe(5);
    }
  });

  it('keeps absent metrics null, preserves a real zero, and treats an empty answer as no data', () => {
    const parsed = parseMetaInsights({ data: [{ name: 'views', values: [{ value: 0 }] }] }, candidate);
    expect(parsed).toMatchObject({ state: 'ok', metrics: { views: 0, reach: null, likes: null, engagement: null } });
    expect(parseMetaInsights({ data: [] }, candidate)).toEqual({ state: 'no_data' });
    expect(parseMetaInsights({ data: [{ name: 'views', values: [{ value: null }] }] }, candidate)).toEqual({ state: 'no_data' });
  });

  it('classifies Story viewers separately from permission and rate failures', () => {
    expect(classifyMetaError(400, { error: { code: 10, message: '(#10) Not enough viewers for the media to show insights' } }, 'instagram').kind).toBe('story_viewers');
    expect(classifyMetaError(400, { error: { code: 10, message: 'Permission denied' } }, 'instagram').kind).toBe('permission');
    expect(classifyMetaError(400, { error: { code: 190, message: 'Expired' } }).kind).toBe('expired');
    for (const code of [4, 17, 32, 613, 80001]) expect(classifyMetaError(400, { error: { code } }).kind).toBe('rate_limit');
  });
});

describe('Meta post results egress', () => {
  const options = (item = candidate) => ({
    ...withFacebook, now: () => now,
    findCandidate: vi.fn(async (id: string) => id === item.providerId ? item : null),
    permitConnection: vi.fn(async (bound: MetaResultCandidate) => bound.connectionId === item.connectionId && bound.externalId === item.externalId),
  });

  it('allows only the exact Facebook, Instagram and Story URLs', async () => {
    for (const item of [candidate, { ...candidate, placement: 'instagram_story' }, facebook]) {
      const o = options(item);
      const url = metaInsightsUrl(item);
      await expect(permitsMetaPostResults(url, 'GET', o)).resolves.toBe(true);
      expect(url.origin).toBe('https://graph.facebook.com');
      expect(url.pathname).toBe(`/v26.0/${item.providerId}/insights`);
      expect([...url.searchParams.keys()]).toEqual(['metric', 'period']);
      expect(url.searchParams.get('period')).toBe('lifetime');
      expect(url.searchParams.has('access_token')).toBe(false);
    }
  });

  it('refuses off switches, unknown objects, unapproved connections and database failures', async () => {
    const url = metaInsightsUrl(candidate);
    await expect(permitsMetaPostResults(url, 'GET', { ...options(), configEnabled: false })).resolves.toBe(false);
    await expect(permitsMetaPostResults(url, 'GET', { ...options(), env: {} })).resolves.toBe(false);
    await expect(permitsMetaPostResults(url, 'GET', options({ ...candidate, providerId: '999999999999999' }))).resolves.toBe(false);
    await expect(permitsMetaPostResults(url, 'GET', { ...options(), permitConnection: async () => false })).resolves.toBe(false);
    await expect(permitsMetaPostResults(url, 'GET', { ...options(), findCandidate: async () => { throw new Error('registry unavailable'); } })).resolves.toBe(false);
    await expect(permitsMetaPostResults(url, 'GET', { ...options(), now: () => now + 31 * 86400000 })).resolves.toBe(false);
  });

  it('refuses altered queries, duplicates, methods, versions, hosts, userinfo and fragments', async () => {
    const base = metaInsightsUrl(candidate);
    const candidates = [
      new URL(`${base}&access_token=synthetic`), new URL(`${base}&metric=views`),
      new URL(`${base}&period=day`), new URL(base.href.replace('period=lifetime', 'period=day')),
      new URL(base.href.replace(/metric=[^&]+/, 'metric=views%2Creach%2Cviews')),
      new URL(base.href.replace('/v26.0/', '/v25.0/')), new URL(base.href.replace('graph.facebook.com', 'graph.instagram.com')),
      new URL(base.href.replace('https://', 'https://user:pass@')), new URL(`${base}#fragment`),
      new URL(base.href.replace('/insights', '/media')), new URL(base.href.replace(candidate.providerId, 'container:123')),
    ];
    for (const url of candidates) await expect(permitsMetaPostResults(url, 'GET', options())).resolves.toBe(false);
    await expect(permitsMetaPostResults(base, 'POST', options())).resolves.toBe(false);
  });

  it('refuses Facebook Page-post insights while the Facebook switch is off, and still allows Instagram', async () => {
    const facebookUrl = metaInsightsUrl(facebook);
    for (const off of [
      { ...options(facebook), facebookConfigEnabled: false },
      { ...options(facebook), env: { APP_META_POST_RESULTS_ENABLED: 'true' } },
      { ...options(facebook), ...enabled },
    ]) await expect(permitsMetaPostResults(facebookUrl, 'GET', off)).resolves.toBe(false);
    await expect(permitsMetaPostResults(facebookUrl, 'GET', options(facebook))).resolves.toBe(true);
    await expect(permitsMetaPostResults(metaInsightsUrl(candidate), 'GET', { ...options(), ...enabled })).resolves.toBe(true);
  });

  it('does not look up a candidate while the capability is off', async () => {
    const findCandidate = vi.fn(async () => candidate);
    await expect(permitsMetaPostResults(metaInsightsUrl(candidate), 'GET', { ...enabled, configEnabled: false, findCandidate })).resolves.toBe(false);
    expect(findCandidate).not.toHaveBeenCalled();
  });
});

describe('Meta results refresh', () => {
  it('needs both Meta results gates and both Facebook gates for Facebook Page posts', () => {
    const env = withFacebook.env;
    expect(metaFacebookPostResultsEnabled(env, true, true)).toBe(true);
    expect(metaFacebookPostResultsEnabled(env, true, false)).toBe(false);
    expect(metaFacebookPostResultsEnabled(env, false, true)).toBe(false);
    expect(metaFacebookPostResultsEnabled({ APP_META_POST_RESULTS_ENABLED: 'true' }, true, true)).toBe(false);
    expect(metaFacebookPostResultsEnabled({ APP_META_FACEBOOK_POST_RESULTS_ENABLED: 'true' }, true, true)).toBe(false);
    expect(metaFacebookPostResultsEnabled({})).toBe(false);
    // The config switch alone (on for the TEST recordings) never turns results on for a deployment.
    expect(metaPostResultsEnabled({})).toBe(false);
    expect(metaPostResultsEnabled({ APP_META_POST_RESULTS_ENABLED: 'false' })).toBe(false);
  });

  it('skips Facebook Page posts while the Facebook switch is off and reads Instagram alone', async () => {
    const d = fakeDb([facebook, candidate]);
    const fetcher = vi.fn(async () => response({ data: [{ name: 'views', values: [{ value: 42 }] }] }));
    const resolveAccount = vi.fn(async (item: MetaResultCandidate) => account(item));
    const result = await refreshMetaPostResults(d.db, { ...enabled, fetch: fetcher as typeof fetch, resolveAccount, now: () => now });
    expect(result).toMatchObject({ outcome: 'ok', checked: 1, updated: 1, errors: 0 });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(fetcher).mock.calls[0]![0])).toContain(`/${candidate.providerId}/insights`);
    expect(resolveAccount).not.toHaveBeenCalledWith(facebook);
    expect(d.writes).toHaveLength(1);
    expect(d.writes[0]).toMatchObject({ p_publication_id: candidate.publicationId, p_state: 'ok' });
  });

  it('reads Facebook Page posts too once the Facebook switch is on', async () => {
    const d = fakeDb([facebook, candidate]);
    const fetcher = vi.fn(async () => response({ data: [{ name: 'views', values: [{ value: 42 }] }, { name: 'post_media_view', values: [{ value: 7 }] }] }));
    const result = await refreshMetaPostResults(d.db, { ...withFacebook, fetch: fetcher as typeof fetch, resolveAccount: async (item: MetaResultCandidate) => account(item), now: () => now });
    expect(result).toMatchObject({ checked: 2, updated: 2 });
    expect(d.writes.map(write => write.p_publication_id)).toEqual([facebook.publicationId, candidate.publicationId]);
  });

  it('returns disabled before reading candidates, resolving a token or fetching', async () => {
    const d = fakeDb([candidate]);
    const fetcher = vi.fn();
    const resolveAccount = vi.fn(async (item: MetaResultCandidate) => account(item));
    await expect(refreshMetaPostResults(d.db, { ...enabled, configEnabled: false, fetch: fetcher as typeof fetch, resolveAccount })).resolves.toMatchObject({ outcome: 'disabled' });
    expect(d.rpc).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
    expect(resolveAccount).not.toHaveBeenCalled();
  });

  it('stores a per-post provider error and continues with the next post', async () => {
    const second = { ...candidate, publicationId: '00000000-0000-4000-8000-000000000004', providerId: '17841405822304915' };
    const d = fakeDb([candidate, second]);
    const fetcher = vi.fn(async (url: URL | RequestInfo) => String(url).includes(candidate.providerId)
      ? response({ error: { code: 200, message: 'Insights permission missing' } }, 400)
      : response({ data: [{ name: 'views', total_value: { value: 42 } }] }));
    const result = await refreshMetaPostResults(d.db, { ...enabled, fetch: fetcher as typeof fetch, resolveAccount: async (item: MetaResultCandidate) => account(item), now: () => now });
    expect(result).toMatchObject({ checked: 2, updated: 1, errors: 1, stopped: false });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(d.writes[0]).toMatchObject({ p_state: 'error', p_error: { kind: 'permission', code: '200' }, p_metrics: {} });
    expect(d.writes[1]).toMatchObject({ p_state: 'ok', p_metrics: { views: 42, reach: null } });
    expect(d.writes[0]!.p_publication_id).not.toBe(d.writes[1]!.p_publication_id);
  });

  it('stores a rate failure and stops before the remaining posts', async () => {
    const second = { ...candidate, publicationId: '00000000-0000-4000-8000-000000000004', providerId: '17841405822304915' };
    const third = { ...candidate, publicationId: '00000000-0000-4000-8000-000000000005', providerId: '17841405822304916' };
    const d = fakeDb([candidate, second, third]);
    const fetcher = vi.fn(async (url: URL | RequestInfo) => String(url).includes(second.providerId)
      ? response({ error: { code: 17, message: 'Rate limit' } }, 400)
      : response({ data: [{ name: 'views', values: [{ value: 42 }] }] }));
    const result = await refreshMetaPostResults(d.db, { ...enabled, fetch: fetcher as typeof fetch, resolveAccount: async (item: MetaResultCandidate) => account(item) });
    expect(result).toMatchObject({ checked: 2, updated: 1, errors: 1, stopped: true, error: { kind: 'rate_limit', code: '17' } });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(d.writes).toHaveLength(2);
    expect(d.writes[1]).toMatchObject({ p_state: 'error', p_error: { kind: 'rate_limit', code: '17' } });
  });

  it('stores no_data with empty metrics and no fabricated zero snapshot', async () => {
    const d = fakeDb([candidate]);
    const result = await refreshMetaPostResults(d.db, { ...enabled, fetch: vi.fn(async () => response({ data: [] })) as typeof fetch, resolveAccount: async (item: MetaResultCandidate) => account(item) });
    expect(result).toMatchObject({ checked: 1, updated: 0, noData: 1, errors: 0 });
    expect(d.writes[0]).toMatchObject({ p_state: 'no_data', p_metrics: {}, p_error: {} });
  });

  it('does not fetch if the resolved account differs from the persisted publishing connection', async () => {
    const d = fakeDb([candidate]);
    const fetcher = vi.fn();
    const result = await refreshMetaPostResults(d.db, { ...enabled, fetch: fetcher as typeof fetch, resolveAccount: async () => ({ ...account(candidate), connectionId: '00000000-0000-4000-8000-000000000099' }) });
    expect(result.errors).toBe(1);
    expect(fetcher).not.toHaveBeenCalled();
    expect(d.writes[0]).toMatchObject({ p_state: 'error', p_error: { kind: 'expired' } });
  });
});

describe('persisted candidate validation', () => {
  it('requires valid in-house platform ids and a known placement', () => {
    expect(parseMetaResultCandidate(row(candidate))).toEqual(candidate);
    expect(parseMetaResultCandidate(row({ ...candidate, providerId: 'container:123' }))).toBeNull();
    expect(parseMetaResultCandidate(row({ ...candidate, connectionId: 'not-a-connection' }))).toBeNull();
    expect(parseMetaResultCandidate(row({ ...candidate, placement: 'unknown' }))).toBeNull();
    expect(parseMetaResultCandidate(row({ ...facebook, externalId: '999' }))).toBeNull();
  });

  it('matches supported placements case-insensitively and excludes every Story on Facebook', () => {
    for (const placement of ['INSTAGRAM_STORY', 'story', 'FEED', 'INSTAGRAM_REEL', 'REELS', 'CaRoUsEl']) {
      expect(parseMetaResultCandidate(row({ ...candidate, placement }))).not.toBeNull();
    }
    expect(parseMetaResultCandidate(row({ ...facebook, placement: 'video' }))).not.toBeNull();
    for (const placement of ['story', 'FACEBOOK_STORY', 'instagram_story']) {
      expect(parseMetaResultCandidate(row({ ...facebook, placement }))).toBeNull();
    }
  });
});

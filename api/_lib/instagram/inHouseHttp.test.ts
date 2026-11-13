import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The publish route with no bundle.social at all (B1): automatic publishing on, Wassel's own
// Instagram and TikTok connections switched on, one healthy connection each, no bridge settings.
const m = vi.hoisted(() => ({
  service: [] as { action: string; payload: Record<string, unknown> }[],
  userRpc: vi.fn(),
  connections: {} as Record<string, Record<string, unknown>[]>,
  getTeam: vi.fn(),
  canPublish: true,
  rows: {} as Record<string, Record<string, unknown> | null>,
}));

vi.mock('../../../src/lib/isolation/instagramConfig.js', async importOriginal => {
  const real = await importOriginal<typeof import('../../../src/lib/isolation/instagramConfig.js')>();
  return { ...real, instagramBinding: { ...real.instagramBinding, automaticPublishingEnabled: true } };
});
vi.mock('../../../config/runtimeBindings.js', async importOriginal => {
  const real = await importOriginal<typeof import('../../../config/runtimeBindings.js')>();
  return {
    ...real,
    socialAdapters: { ...real.socialAdapters, metaOrganicEnabled: true },
    adPlatforms: { ...real.adPlatforms, platforms: { ...real.adPlatforms.platforms, tiktok: { ...real.adPlatforms.platforms.tiktok, organicEnabled: true } } },
  };
});
// B7's Meta picker is on (the Meta own connection needs it), with the Instagram account chosen.
vi.mock('../../../src/lib/isolation/socialConnect.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/lib/isolation/socialConnect.js')>(),
  metaAdAccountPickerEnabled: () => true,
}));
vi.mock('../auth.js', () => ({ verifySupabaseJWT: vi.fn(async () => ({ userId: '00000000-0000-4000-8000-000000000077', email: 'synthetic@example.com' })) }));
vi.mock('../workspaceAccess.js', () => ({
  hasAnyPermission: vi.fn(async (_db: unknown, needs: [string, string][]) => m.canPublish || !needs.some(n => n[1] === 'publishing.publish')),
}));
vi.mock('../marketingCompliance/assertPreflight.js', () => ({ assertPreflight: vi.fn(async () => undefined) }));
vi.mock('@supabase/supabase-js', async importOriginal => ({
  ...await importOriginal<typeof import('@supabase/supabase-js')>(),
  createClient: () => ({ rpc: m.userRpc }),
}));
vi.mock('./provider.js', async importOriginal => ({ ...await importOriginal<typeof import('./provider.js')>(), getTeam: m.getTeam }));
vi.mock('../serviceClient.js', () => ({
  makeServiceClient: () => {
    const db = {
      rpc: async (_name: string, args: { p_action: string; p_payload: Record<string, unknown> }) => {
        m.service.push({ action: args.p_action, payload: args.p_payload });
        if (args.p_action === 'account') return { data: { account_id: `acct-${String(args.p_payload.platform)}` }, error: null };
        if (args.p_action === 'enqueue') return { data: { id: 'job-1' }, error: null };
        if (args.p_action === 'claim') return { data: null, error: null };
        return { data: {}, error: null };
      },
      from: (table: string) => {
        let platform = '';
        const query = {
          select: () => query,
          eq: (key: string, value: string) => { if (key === 'platform') platform = value; return query; },
          neq: () => query,
          limit: async () => ({
            data: table === 'app_social_connections' ? m.connections[platform] ?? []
              : table === 'app_meta_campaign_identity' ? [{ page_connection_id: null, ig_connection_id: '00000000-0000-4000-8000-000000000001' }] : [],
            error: null,
          }),
          maybeSingle: async () => ({ data: table === 'app_instagram_jobs' ? m.rows.job ?? null : null, error: null }),
          single: async () => ({ data: m.rows[table] ?? { status: 'scheduled', error: null, provider_status: 'WAITING' }, error: null }),
        };
        return query;
      },
    };
    return db;
  },
}));

import { instagramHttp, runtimeReady, tiktokSettingsData } from './http';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const request = (body?: Record<string, unknown>) => new Request('https://app.invalid/api/instagram', {
  method: body ? 'POST' : 'GET',
  headers: { authorization: 'Bearer synthetic', 'content-type': 'application/json' },
  body: body ? JSON.stringify(body) : undefined,
});
const tiktokChoices = { privacyLevel: 'SELF_ONLY', musicConfirmed: true, allowComment: true, allowDuet: false, allowStitch: false, commercialContent: false, brandOrganic: false, brandContent: false, brandedPolicyConfirmed: false };

beforeEach(() => {
  m.service.length = 0;
  m.canPublish = true;
  m.rows = {};
  m.userRpc.mockReset().mockResolvedValue({ data: { id: uuid(4) }, error: null });
  m.getTeam.mockReset();
  m.connections = {
    instagram: [{ id: uuid(1), external_id: '17841400000000001', display_name: 'Synthetic Brand', health: 'connected', token_expires_at: null, scopes: [] }],
    tiktok: [{ id: uuid(2), external_id: 'open_synthetic', display_name: 'Synthetic Creator', health: 'connected', token_expires_at: null, scopes: ['video.publish'] }],
  };
  vi.stubEnv('APP_INSTAGRAM_ENABLED', 'true');
  vi.stubEnv('APP_META_ORGANIC_ENABLED', 'true');
  vi.stubEnv('APP_TIKTOK_ENABLED', 'true');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'synthetic-service');
  vi.stubEnv('APP_PROJECT_REF', 'fakeabcdefghijklmno1');
  vi.stubEnv('VITE_APP_PROJECT_REF', 'fakeabcdefghijklmno1');
  vi.stubEnv('SUPABASE_URL', 'https://fakeabcdefghijklmno1.supabase.co');
  vi.stubEnv('SUPABASE_ANON_KEY', 'synthetic-anon');
  vi.stubEnv('CRON_SECRET', 'x'.repeat(32));
  vi.stubEnv('BUNDLE_SOCIAL_API_KEY', '');
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('publishing without bundle.social', () => {
  it('is ready with no bridge settings at all', () => {
    expect(runtimeReady()).toBe(true);
  });

  it('shows each platform\'s route, and never asks the bridge', async () => {
    const response = await instagramHttp(request());
    const body = await response.json() as { ready: boolean; routes: { platform: string; route: string | null; reason: string | null; accountId: string | null }[] };
    expect(response.status).toBe(200);
    expect(m.getTeam).not.toHaveBeenCalled();
    expect(body.ready).toBe(true);
    expect(body.routes.map(r => [r.platform, r.route, r.reason])).toEqual([
      ['instagram', 'in_house', null],
      ['facebook', null, 'connect_account'],
      ['tiktok', 'in_house', null],
      ['snapchat', null, 'not_available'],
      ['linkedin', null, 'not_available'],
      ['x', null, 'not_available'],
    ]);
    expect(m.service.filter(s => s.action === 'account').map(s => s.payload)).toEqual([
      { connected: true, platform: 'instagram', handle: 'Synthetic Brand', bundle_account_id: `inhouse:${uuid(1)}` },
      { connected: true, platform: 'tiktok', handle: 'Synthetic Creator', bundle_account_id: `inhouse:${uuid(2)}` },
    ]);
  });

  it('schedules an Instagram post through Wassel\'s own connection and queues it on that route', async () => {
    const response = await instagramHttp(request({ action: 'schedule', platform: 'instagram', content_id: uuid(3), account_id: 'acct-instagram', scheduled_at: new Date(Date.now() + 3_600_000).toISOString() }));
    expect(response.status).toBe(200);
    expect(m.getTeam).not.toHaveBeenCalled();
    const enqueue = m.service.find(s => s.action === 'enqueue');
    expect(enqueue?.payload).toEqual({
      publication_id: uuid(4), platform: 'instagram', handle: 'Synthetic Brand',
      bundle_account_id: `inhouse:${uuid(1)}`, external_id: '17841400000000001', connection_id: uuid(1),
    });
  });

  it('carries the TikTok panel\'s choices with the schedule, and refuses without them', async () => {
    const at = new Date(Date.now() + 3_600_000).toISOString();
    const missing = await instagramHttp(request({ action: 'schedule', platform: 'tiktok', content_id: uuid(3), account_id: 'acct-tiktok', scheduled_at: at }));
    expect(missing.status).toBe(400);
    expect((await missing.json()).error).toContain('TikTok posting panel');
    const response = await instagramHttp(request({ action: 'schedule', platform: 'tiktok', content_id: uuid(3), account_id: 'acct-tiktok', scheduled_at: at, tiktok: tiktokChoices }));
    expect(response.status).toBe(200);
    expect(m.service.find(s => s.action === 'enqueue')?.payload.data).toEqual({
      privacy_level: 'SELF_ONLY', allow_comment: true, allow_duet: false, allow_stitch: false,
      commercial_content: false, brand_organic_toggle: false, brand_content_toggle: false,
    });
  });

  it('refuses a platform with no route, in plain words, before anything is scheduled', async () => {
    const response = await instagramHttp(request({ action: 'schedule', platform: 'linkedin', content_id: uuid(3), account_id: 'acct-linkedin', scheduled_at: new Date(Date.now() + 3_600_000).toISOString() }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ reason: 'not_available', error: "LinkedIn is waiting for its approval of Wassel's own connection." });
    expect(m.userRpc).not.toHaveBeenCalled();
  });
});

describe('TikTok panel choices', () => {
  it('needs an audience and the music confirmation, and checks the disclosure rules', () => {
    expect(() => tiktokSettingsData(undefined)).toThrow(/panel/);
    expect(() => tiktokSettingsData({ ...tiktokChoices, privacyLevel: null })).toThrow(/who can watch/i);
    expect(() => tiktokSettingsData({ ...tiktokChoices, musicConfirmed: false })).toThrow(/music/);
    expect(() => tiktokSettingsData({ ...tiktokChoices, commercialContent: true })).toThrow(/commercial content type/);
    expect(() => tiktokSettingsData({ ...tiktokChoices, privacyLevel: 'PUBLIC_TO_EVERYONE', commercialContent: true, brandContent: true })).toThrow(/Branded Content Policy/);
    expect(() => tiktokSettingsData({ ...tiktokChoices, commercialContent: true, brandContent: true, brandedPolicyConfirmed: true })).toThrow(/cannot be private/);
    expect(tiktokSettingsData({ ...tiktokChoices, privacyLevel: 'PUBLIC_TO_EVERYONE', commercialContent: true, brandOrganic: true })).toMatchObject({ brand_organic_toggle: true, brand_content_toggle: false });
  });
});

describe('a held TikTok post keeps its choices for release', () => {
  const at = () => new Date(Date.now() + 3_600_000).toISOString();
  it('keeps the checked choices with the held post', async () => {
    m.canPublish = false;
    const response = await instagramHttp(request({ action: 'schedule', platform: 'tiktok', content_id: uuid(3), account_id: 'acct-tiktok', scheduled_at: at(), tiktok: tiktokChoices }));
    expect(await response.json()).toMatchObject({ status: 'waiting_release' });
    expect(m.service.find(s => s.action === 'hold')?.payload).toEqual({ publication_id: uuid(4), data: tiktokSettingsData(tiktokChoices) });
    expect(m.service.some(s => s.action === 'enqueue')).toBe(false);
  });

  it('releases with the saved choices once the releaser confirms them, and refuses without', async () => {
    m.rows.mos_publications = { platform: 'tiktok', content_id: uuid(3), post_settings: tiktokSettingsData(tiktokChoices) };
    const unconfirmed = await instagramHttp(request({ action: 'publish', publication_id: uuid(4) }));
    expect(unconfirmed.status).toBe(400);
    expect(await unconfirmed.json()).toMatchObject({ reason: 'tiktok_choices_unconfirmed' });
    const sent = await instagramHttp(request({ action: 'publish', publication_id: uuid(4), confirm_settings: true }));
    expect(sent.status).toBe(200);
    expect(m.service.find(s => s.action === 'enqueue')?.payload.data).toEqual(tiktokSettingsData(tiktokChoices));
  });

  it('refuses to release an in-house TikTok post with no saved choices', async () => {
    m.rows.mos_publications = { platform: 'tiktok', content_id: uuid(3), post_settings: null };
    const response = await instagramHttp(request({ action: 'publish', publication_id: uuid(4), confirm_settings: true }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ reason: 'tiktok_choices_missing' });
    expect(m.service.some(s => s.action === 'enqueue')).toBe(false);
  });
});

describe('settling an unclear post by hand', () => {
  const unclear = (platform: string, destination = `inhouse:${uuid(2)}`) => {
    m.rows.app_marketing_execution = { publication_id: uuid(4), kind: 'organic' };
    m.rows.job = { id: uuid(9), status: 'uncertain', snapshot: { platform, destination: { bundle_account_id: destination } } };
  };
  it('records who said it was published, with a link on the platform itself', async () => {
    unclear('snapchat');
    const response = await instagramHttp(request({ action: 'resolve', id: uuid(8), outcome: 'published', external_url: 'https://www.snapchat.com/p/abc' }));
    expect(response.status).toBe(200);
    expect(m.service.find(s => s.action === 'resolve')?.payload).toEqual({ id: uuid(9), outcome: 'published', user_id: '00000000-0000-4000-8000-000000000077', external_url: 'https://www.snapchat.com/p/abc' });
  });
  it('refuses a link to another site, a platform that reports its own result, and a bridge post', async () => {
    unclear('x');
    expect((await instagramHttp(request({ action: 'resolve', id: uuid(8), outcome: 'published', external_url: 'https://evil.example/p' }))).status).toBe(400);
    unclear('instagram');
    expect((await instagramHttp(request({ action: 'resolve', id: uuid(8), outcome: 'not_published' }))).status).toBe(409);
    unclear('snapchat', uuid(5));
    expect((await instagramHttp(request({ action: 'resolve', id: uuid(8), outcome: 'not_published' }))).status).toBe(409);
    expect(m.service.some(s => s.action === 'resolve')).toBe(false);
  });
});

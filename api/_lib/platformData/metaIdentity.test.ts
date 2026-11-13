import { describe, expect, it, vi } from 'vitest';
import { metaAds } from '../../../config/runtimeBindings';
import { linkMetaIdentity, metaAppScopedUserId, permitsMetaIdentity } from './metaIdentity';

const on = {
  env: { APP_CONNECT_ENABLED: 'true', APP_PLATFORM_DATA_DELETION_ENABLED: 'true' },
  connect: {
    connectEnabled: true,
    relayOrigin: 'https://connect.wassel.re',
    platforms: {
      meta: { enabled: true }, tiktok: { enabled: false }, snapchat: { enabled: false },
      google_ads: { enabled: false }, linkedin: { enabled: false }, x: { enabled: false },
    },
  },
  deletion: { enabled: true, apiPaths: ['/api/platform-data/deletion', '/api/connect/erase'] },
};
const meUrl = () => new URL(`https://graph.facebook.com/${metaAds.graphVersion}/me?fields=id`);

describe('permitsMetaIdentity', () => {
  it('allows exactly GET /me?fields=id while Meta Connect and data deletion are on', () => {
    expect(permitsMetaIdentity(meUrl(), 'GET', on)).toBe(true);
    expect(permitsMetaIdentity(meUrl(), 'POST', on)).toBe(false);
    expect(permitsMetaIdentity(new URL(`https://graph.facebook.com/${metaAds.graphVersion}/me?fields=id,name`), 'GET', on)).toBe(false);
    expect(permitsMetaIdentity(new URL(`https://graph.facebook.com/${metaAds.graphVersion}/me?fields=id&x=1`), 'GET', on)).toBe(false);
    expect(permitsMetaIdentity(new URL(`https://graph.facebook.com/${metaAds.graphVersion}/me/accounts?fields=id`), 'GET', on)).toBe(false);
    expect(permitsMetaIdentity(new URL('https://example.test/me?fields=id'), 'GET', on)).toBe(false);
  });

  it('is off when any switch is off', () => {
    expect(permitsMetaIdentity(meUrl(), 'GET', { ...on, env: { ...on.env, APP_PLATFORM_DATA_DELETION_ENABLED: 'false' } })).toBe(false);
    expect(permitsMetaIdentity(meUrl(), 'GET', { ...on, env: { ...on.env, APP_CONNECT_ENABLED: 'false' } })).toBe(false);
    expect(permitsMetaIdentity(meUrl(), 'GET', { ...on, deletion: { ...on.deletion, enabled: false } })).toBe(false);
    expect(permitsMetaIdentity(meUrl(), 'GET', { ...on, connect: { ...on.connect, platforms: { ...on.connect.platforms, meta: { enabled: false } } } })).toBe(false);
    // The product defaults: everything off.
    expect(permitsMetaIdentity(meUrl(), 'GET', { env: on.env })).toBe(false);
  });
});

describe('linkMetaIdentity', () => {
  it('reads the app-scoped id with the login token and links the stored rows to it', async () => {
    const fetcher = vi.fn(async () => Response.json({ id: '218471' }));
    const rpc = vi.fn(async () => ({ data: 2, error: null }));
    const ids = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'];
    expect(await linkMetaIdentity({ rpc } as never, 'fixture-token', [...ids, ids[0]!], { ...on, fetch: fetcher as unknown as typeof fetch })).toBe(true);
    const [url, init] = fetcher.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.toString()).toBe(meUrl().toString());
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer fixture-token');
    expect(rpc).toHaveBeenCalledWith('app_social_identity_link', { p_platform: 'meta', p_provider_user_id: '218471', p_connection_ids: ids });
  });

  it('never calls Meta or the database when off, and never fails on a bad answer', async () => {
    const fetcher = vi.fn(async () => Response.json({ id: '218471' }));
    const rpc = vi.fn();
    expect(await linkMetaIdentity({ rpc } as never, 'fixture-token', ['00000000-0000-4000-8000-000000000001'], { env: on.env, fetch: fetcher as unknown as typeof fetch })).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
    for (const answer of [Response.json({ id: 'abc' }), Response.json({}), new Response('no', { status: 400 })]) {
      expect(await metaAppScopedUserId('fixture-token', { ...on, fetch: vi.fn(async () => answer) as unknown as typeof fetch })).toBeNull();
    }
    expect(await metaAppScopedUserId('fixture-token', { ...on, fetch: vi.fn(async () => { throw new Error('offline'); }) as unknown as typeof fetch })).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });
});

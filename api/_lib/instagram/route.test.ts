import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { instagramAccount as account } from '../../../src/lib/isolation/deployment';
import * as provider from './provider';
import {
  bridgeSelected, inHouseSwitchOn, isInHouseDestination, MetaChoiceNeeded, PUBLISH_PLATFORMS, registryConnections, resolveRoutes,
  type PublishPlatform, type RouteAccount, type RouteOptions,
} from './route';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
// Instagram is the deployment-bound account; the others are one account per type.
const team = (...types: string[]): provider.Team => ({
  id: account.teamId, organizationId: account.organizationId,
  socialAccounts: types.map((type, i) => type === 'INSTAGRAM'
    ? { id: account.bundleAccountId || uuid(i + 1), type, externalId: account.externalId, username: account.handle }
    : { id: uuid(i + 1), type, externalId: `ext-${type}`, username: `co_${type.toLowerCase()}` }),
});
const own = (platform: string): RouteAccount => ({ accountId: `inhouse:${uuid(50)}`, connectionId: uuid(50), externalId: `own-${platform}`, handle: `Own ${platform}` });

function options(patch: Partial<RouteOptions> & { on?: PublishPlatform[]; connected?: PublishPlatform[]; bridge?: PublishPlatform[]; teamTypes?: string[] } = {}): RouteOptions {
  const { on = [], connected = [], bridge = [], teamTypes = [], ...rest } = patch;
  return {
    publishingOn: true,
    switchOn: p => on.includes(p),
    blocked: () => null,
    selected: p => bridge.includes(p),
    configured: () => bridge.length > 0,
    connections: async p => (connected.includes(p) ? [own(p)] : []),
    team: async () => team(...teamTypes),
    verifyTeam: () => true,
    channelOf: provider.channelOf,
    ...rest,
  };
}
const routeOf = async (opts: RouteOptions, platform: PublishPlatform) => (await resolveRoutes(opts, [platform]))[0]!;

describe('per-platform route selection (B1)', () => {
  it('lists every platform, in order, all closed while automatic publishing is off', async () => {
    const routes = await resolveRoutes(options({ publishingOn: false, on: ['instagram'], connected: ['instagram'] }));
    expect(routes.map(r => r.platform)).toEqual(['instagram', 'facebook', 'tiktok', 'snapchat', 'linkedin', 'x']);
    expect(routes.every(r => r.route === null && r.reason === 'publishing_off')).toBe(true);
  });

  it('uses Wassel\'s own connection when its switch is on and one healthy account is connected, even with the bridge set up', async () => {
    const r = await routeOf(options({ on: ['tiktok'], connected: ['tiktok'], bridge: ['tiktok'], teamTypes: ['TIKTOK'] }), 'tiktok');
    expect(r).toMatchObject({ route: 'in_house', reason: null, inHouseOn: true, bridgeOn: true, account: { accountId: `inhouse:${uuid(50)}` } });
  });

  it('falls back to the bridge while the own connection has no account yet', async () => {
    const r = await routeOf(options({ on: ['instagram'], bridge: ['instagram'], teamTypes: ['INSTAGRAM'] }), 'instagram');
    expect(r).toMatchObject({ route: 'bundle', reason: null, account: { accountId: account.bundleAccountId || uuid(1) } });
  });

  it('uses the bridge when the own connection is off', async () => {
    const r = await routeOf(options({ bridge: ['snapchat'], teamTypes: ['SNAPCHAT'] }), 'snapchat');
    expect(r).toMatchObject({ route: 'bundle', inHouseOn: false });
  });

  it('says to connect the account when the own connection is on, nothing is connected, and there is no bridge', async () => {
    expect(await routeOf(options({ on: ['linkedin'] }), 'linkedin')).toMatchObject({ route: null, reason: 'connect_account' });
  });

  it('refuses to guess between two connected accounts', async () => {
    const opts = options({ on: ['facebook'], connections: async () => [own('a'), own('b')] });
    expect(await routeOf(opts, 'facebook')).toMatchObject({ route: null, reason: 'several_accounts' });
  });

  it('names a spec gap that stops the own sign-in', async () => {
    const opts = options({ on: ['x'], blocked: p => (p === 'x' ? 'X code exchange is incomplete' : null) });
    expect(await routeOf(opts, 'x')).toMatchObject({ route: null, reason: 'in_house_blocked' });
  });

  it('says what the bridge needs when the own connection is stopped by a spec gap', async () => {
    const opts = options({ on: ['x'], bridge: ['x'], teamTypes: [], blocked: () => 'X code exchange is incomplete' });
    expect(await routeOf(opts, 'x')).toMatchObject({ route: null, reason: 'bridge_account_missing' });
  });

  it('tells a missing bridge account from a bridge that did not answer', async () => {
    expect(await routeOf(options({ bridge: ['tiktok'], teamTypes: ['INSTAGRAM'] }), 'tiktok')).toMatchObject({ reason: 'bridge_account_missing' });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const down = options({ bridge: ['tiktok'], team: async () => { throw new provider.ProviderError(500); } });
    expect(await routeOf(down, 'tiktok')).toMatchObject({ reason: 'bridge_unreachable' });
  });

  it('is not available when neither route is on', async () => {
    expect(await routeOf(options(), 'x')).toMatchObject({ route: null, reason: 'not_available', inHouseOn: false, bridgeOn: false });
  });

  it('reads the bridge team once for all platforms, and not at all when no platform needs it', async () => {
    const read = vi.fn(async () => team('INSTAGRAM', 'TIKTOK'));
    await resolveRoutes(options({ bridge: ['instagram', 'tiktok', 'snapchat'], team: read }));
    expect(read).toHaveBeenCalledOnce();
    const unused = vi.fn(async () => team());
    await resolveRoutes(options({ on: [...PUBLISH_PLATFORMS], connected: [...PUBLISH_PLATFORMS], team: unused }));
    expect(unused).not.toHaveBeenCalled();
  });

  it('a lookup failure for one platform does not stop the others', async () => {
    const opts = options({ on: ['instagram', 'tiktok'], connections: async p => { if (p === 'instagram') throw new Error('down'); return [own(p)]; } });
    const routes = await resolveRoutes(opts, ['instagram', 'tiktok']);
    expect(routes.map(r => r.route)).toEqual([null, 'in_house']);
  });
});

describe('switches and markers', () => {
  it('keeps every other non-Meta own connection off by default, whatever the environment says', () => {
    const env = { APP_META_ORGANIC_ENABLED: 'true', APP_TIKTOK_ENABLED: 'true', APP_SNAPCHAT_ENABLED: 'true', APP_LINKEDIN_ENABLED: 'true', APP_X_ENABLED: 'true' };
    for (const platform of PUBLISH_PLATFORMS.filter(item => item !== 'instagram' && item !== 'facebook' && item !== 'tiktok')) expect(inHouseSwitchOn(platform, env)).toBe(false);
  });

  it('turns the own TikTok connection on only on a deployment with APP_TIKTOK_ENABLED=true', () => {
    // TikTok organicEnabled is on in config since 30 Nov (TEST sign-in and private posts); each deployment still decides by its env.
    expect(inHouseSwitchOn('tiktok', {})).toBe(false);
    expect(inHouseSwitchOn('tiktok', { APP_TIKTOK_ENABLED: 'false' })).toBe(false);
    expect(inHouseSwitchOn('tiktok', { APP_TIKTOK_ENABLED: 'true' })).toBe(true);
  });

  it('keeps the own Meta connection off on a deployment without APP_META_ORGANIC_ENABLED or the picker', () => {
    // metaOrganicEnabled is on in config for the TEST recordings (28 Nov); each deployment still decides by its env.
    for (const platform of ['instagram', 'facebook'] as const) {
      expect(inHouseSwitchOn(platform, {}, { picker: () => true })).toBe(false);
      expect(inHouseSwitchOn(platform, { APP_META_ORGANIC_ENABLED: 'false' }, { picker: () => true })).toBe(false);
      expect(inHouseSwitchOn(platform, { APP_META_ORGANIC_ENABLED: 'true' }, { picker: () => false })).toBe(false);
      expect(inHouseSwitchOn(platform, { APP_META_ORGANIC_ENABLED: 'true' }, { picker: () => true })).toBe(true);
      expect(inHouseSwitchOn(platform, { APP_META_ORGANIC_ENABLED: 'true' }, { organic: false, picker: () => true })).toBe(false);
    }
  });

  it('selects the bridge only for the platforms the config names', () => {
    expect(PUBLISH_PLATFORMS.filter(bridgeSelected)).toEqual(['instagram', 'tiktok', 'snapchat']);
  });

  it('marks an in-house destination so the post is followed on the same route', () => {
    expect(isInHouseDestination({ bundle_account_id: `inhouse:${uuid(1)}` })).toBe(true);
    expect(isInHouseDestination({ bundle_account_id: uuid(1) })).toBe(false);
    expect(isInHouseDestination(undefined)).toBe(false);
  });

  it('counts only healthy, unexpired connections that grant the posting scopes', async () => {
    const rows = [
      { id: uuid(1), external_id: 'a', display_name: 'Fresh', health: 'connected', token_expires_at: null, scopes: ['video.publish'] },
      { id: uuid(2), external_id: 'b', display_name: 'Expired', health: 'connected', token_expires_at: '2020-01-01T00:00:00Z', scopes: ['video.publish'] },
      { id: uuid(3), external_id: 'c', display_name: 'No scope', health: 'connected', token_expires_at: null, scopes: ['user.info.basic'] },
    ];
    const filters: unknown[][] = [];
    const query = { select: () => query, eq: (...args: unknown[]) => { filters.push(args); return query; }, limit: async () => ({ data: rows, error: null }) };
    const db = { from: () => query } as unknown as SupabaseClient;
    const found = await registryConnections(db, Date.now, () => false)('tiktok');
    expect(found).toEqual([{ accountId: `inhouse:${uuid(1)}`, connectionId: uuid(1), externalId: 'a', handle: 'Fresh' }]);
    expect(filters).toEqual([['platform', 'tiktok'], ['account_kind', 'profile'], ['health', 'connected']]);
  });

  it('keeps renewable client-owned TikTok profiles eligible after expiry, but not unscoped, managed or undated ones', async () => {
    const row = { id: uuid(1), external_id: 'creator', display_name: 'TikTok creator', health: 'connected',
      token_expires_at: '2020-01-01T00:00:00Z', scopes: ['video.publish', 'user.info.basic'], mode: 'client_owned' };
    const rows = [
      row,
      { ...row, id: uuid(2), external_id: 'without-scope', scopes: ['user.info.basic'] },
      { ...row, id: uuid(3), external_id: 'not-client-owned', mode: 'wassel_managed' },
      { ...row, id: uuid(4), external_id: 'invalid-expiry', token_expires_at: 'invalid' },
    ];
    const query = { select: () => query, eq: () => query, limit: async () => ({ data: rows, error: null }) };
    const db = { from: () => query } as unknown as SupabaseClient;
    const found = await registryConnections(db, Date.now, () => false)('tiktok');
    expect(found).toEqual([{ accountId: `inhouse:${uuid(1)}`, connectionId: uuid(1), externalId: 'creator', handle: 'TikTok creator' }]);
  });

  it('still drops an expired Instagram connection: only TikTok profiles renew here', async () => {
    const rows = [{ id: uuid(1), external_id: 'ig', display_name: 'IG', health: 'connected',
      token_expires_at: '2020-01-01T00:00:00Z', scopes: [], mode: 'client_owned' }];
    const query = { select: () => query, eq: () => query, limit: async () => ({ data: rows, error: null }) };
    const db = { from: () => query } as unknown as SupabaseClient;
    expect(await registryConnections(db, Date.now, () => false)('instagram')).toEqual([]);
  });
});

describe('Facebook and Instagram use the Page and account chosen for campaigns (B7)', () => {
  const page = (id: number, external: string, mode: string) => ({ id: uuid(id), external_id: external, display_name: `Page ${external}`, health: 'connected', token_expires_at: null, scopes: [], mode });
  function registry(rows: Record<string, unknown>[], identity: Record<string, unknown> | null) {
    const db = {
      from: (table: string) => {
        if (table === 'app_meta_campaign_identity') {
          const q = { select: () => q, limit: async () => ({ data: identity ? [identity] : [], error: null }) };
          return q;
        }
        const q = { select: () => q, eq: () => q, limit: async () => ({ data: rows, error: null }) };
        return q;
      },
    } as unknown as SupabaseClient;
    return db;
  }

  it('counts a Page registered both as Wassel-managed and client-owned once, the client-owned row first', async () => {
    const db = registry([page(1, '111', 'wassel_managed'), page(2, '111', 'client_owned')], null);
    const found = await registryConnections(db, Date.now, () => false)('facebook');
    expect(found).toEqual([{ accountId: `inhouse:${uuid(2)}`, connectionId: uuid(2), externalId: '111', handle: 'Page 111' }]);
  });

  it('with the picker off, two different Pages still ask for a choice', async () => {
    const db = registry([page(1, '111', 'client_owned'), page(2, '222', 'client_owned')], null);
    const routes = await resolveRoutes(options({ on: ['facebook'], connections: registryConnections(db, Date.now, () => false) }), ['facebook']);
    expect(routes[0]).toMatchObject({ route: null, reason: 'several_accounts' });
  });

  it('with the picker on, posts go to the chosen Page and Instagram account', async () => {
    const db = registry([page(1, '111', 'client_owned'), page(2, '222', 'client_owned')], { page_connection_id: uuid(2), ig_connection_id: uuid(1) });
    const lookup = registryConnections(db, Date.now, () => true);
    expect((await lookup('facebook')).map(a => a.connectionId)).toEqual([uuid(2)]);
    expect((await lookup('instagram')).map(a => a.connectionId)).toEqual([uuid(1)]);
    const routes = await resolveRoutes(options({ on: ['facebook'], connections: lookup }), ['facebook']);
    expect(routes[0]).toMatchObject({ route: 'in_house', account: { connectionId: uuid(2), externalId: '222' } });
  });

  it('with the picker on and nothing chosen, asks to choose the Page and Instagram account', async () => {
    const db = registry([page(1, '111', 'client_owned')], null);
    const lookup = registryConnections(db, Date.now, () => true);
    await expect(lookup('instagram')).rejects.toBeInstanceOf(MetaChoiceNeeded);
    const routes = await resolveRoutes(options({ on: ['instagram'], connections: lookup }), ['instagram']);
    expect(routes[0]).toMatchObject({ route: null, reason: 'several_accounts' });
  });

  it('the Meta own connection does not switch on without the picker, so several Pages are never a dead end', async () => {
    const env = { APP_META_ORGANIC_ENABLED: 'true' };
    expect(inHouseSwitchOn('facebook', env, { organic: true, picker: () => false })).toBe(false);
    expect(inHouseSwitchOn('instagram', env, { organic: true, picker: () => false })).toBe(false);
    expect(inHouseSwitchOn('facebook', env, { organic: true, picker: () => true })).toBe(true);
    const db = registry([page(1, '111', 'client_owned'), page(2, '222', 'client_owned')], null);
    const switchOn = (p: PublishPlatform) => inHouseSwitchOn(p, env, { organic: true, picker: () => false });
    const noBridge = await resolveRoutes(options({ switchOn, connections: registryConnections(db, Date.now, () => false) }), ['facebook']);
    expect(noBridge[0]).toMatchObject({ inHouseOn: false, route: null, reason: 'not_available' });
    const bridged = await resolveRoutes(options({ switchOn, bridge: ['instagram'], teamTypes: ['INSTAGRAM'], connections: registryConnections(db, Date.now, () => false) }), ['instagram']);
    expect(bridged[0]).toMatchObject({ inHouseOn: false, route: 'bundle' });
  });

  it('with the picker on and the chosen Page not usable now, asks to reconnect it', async () => {
    const expired = { ...page(2, '222', 'client_owned'), token_expires_at: '2020-01-01T00:00:00Z' };
    const db = registry([page(1, '111', 'client_owned'), expired], { page_connection_id: uuid(2), ig_connection_id: null });
    const routes = await resolveRoutes(options({ on: ['facebook'], connections: registryConnections(db, Date.now, () => true) }), ['facebook']);
    expect(routes[0]).toMatchObject({ route: null, reason: 'reconnect_meta' });
  });

  it('with the picker on and no account connected at all, says to connect one', async () => {
    const routes = await resolveRoutes(options({ on: ['facebook'], connections: registryConnections(registry([], null), Date.now, () => true) }), ['facebook']);
    expect(routes[0]).toMatchObject({ route: null, reason: 'connect_account' });
  });
});

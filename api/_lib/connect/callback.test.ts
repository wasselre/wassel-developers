import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { socialConnectCapability } from '../../../src/lib/isolation/socialConnect';
import { createConnectState } from './state';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), upsert: vi.fn(), exchange: vi.fn(), discover: vi.fn(), setHealth: vi.fn() }));
vi.mock('../supabaseServer.js', () => ({ getServiceSupabase: () => ({ rpc: mocks.rpc }) }));
vi.mock('../socialConnections/index.js', () => ({ upsertConnection: mocks.upsert, setHealth: mocks.setHealth }));
vi.mock('./platforms.js', async importOriginal => ({
  ...await importOriginal<typeof import('./platforms.js')>(),
  exchangePlatformCode: mocks.exchange,
  discoverAccounts: mocks.discover,
}));

import { connectCallbackHandler } from '../../connect/callback.js';

const secret = 'fixture-state-secret-with-at-least-32-bytes';
const origin = 'https://example.app.wassel.re';
const uid = '00000000-0000-4000-8000-000000000010';
const nonce = 'AAAAAAAAAAAAAAAAAAAAAA';

async function request(platform: 'meta' | 'tiktok' = 'meta', statePlatform = platform, stateOrigin = origin, suffix = '&code=documented-code') {
  const state = await createConnectState({ origin: stateOrigin, platform: statePlatform, uid }, secret, undefined, nonce);
  return new Request(`${origin}/api/connect/callback?platform=${platform}&state=${encodeURIComponent(state)}${suffix}`);
}

describe('GET /api/connect/callback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('APP_CONNECT_ENABLED', 'true');
    vi.stubEnv('APP_CONNECT_STATE_SECRET', secret);
    vi.stubEnv('APP_ORIGIN', origin);
    socialConnectCapability.connectEnabled = true;
    for (const platform of Object.values(socialConnectCapability.platforms)) platform.enabled = true;
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    mocks.upsert.mockResolvedValue('connection-id');
    mocks.exchange.mockResolvedValue({ token: 'access-token', expiresAt: null, scopes: ['scope'], externalId: null });
    mocks.discover.mockResolvedValue([]);
    mocks.setHealth.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    socialConnectCapability.connectEnabled = false;
    for (const platform of Object.values(socialConnectCapability.platforms)) platform.enabled = false;
  });

  it('burns the nonce once and refuses a replay before token exchange', async () => {
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    const response = await connectCallbackHandler(await request());
    expect(response.status).toBe(302);
    expect(new URL(response.headers.get('Location')!).searchParams.get('error')).toBe('replayed_nonce');
    expect(mocks.exchange).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('refuses the wrong company origin and wrong platform before touching the database', async () => {
    const wrongOrigin = await connectCallbackHandler(await request('meta', 'meta', 'https://other.app.wassel.re'));
    expect(new URL(wrongOrigin.headers.get('Location')!).searchParams.get('error')).toBe('wrong_origin');
    const wrongPlatform = await connectCallbackHandler(await request('meta', 'tiktok'));
    expect(new URL(wrongPlatform.headers.get('Location')!).searchParams.get('error')).toBe('wrong_platform');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('stores the token and discovered Page and Instagram accounts through the registry', async () => {
    mocks.discover.mockResolvedValue([
      { kind: 'page', externalId: '134895793791914', displayName: 'Documented Page', scopes: ['pages_show_list'], token: 'page_access_token', expiresAt: null, parent: null, health: 'connected', healthDetail: 'Instagram not linked.' },
      { kind: 'ig_account', externalId: '17841405822304914', displayName: 'Instagram business account', scopes: ['instagram_basic'], token: 'page_access_token', expiresAt: null, parent: '134895793791914', health: 'connected', healthDetail: null },
    ]);
    const response = await connectCallbackHandler(await request());
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get('Location')!);
    expect(location.origin).toBe(origin);
    expect(location.pathname).toBe('/marketing/connections');
    expect(location.searchParams.get('connected')).toBe('meta');
    expect(mocks.rpc).toHaveBeenCalledWith('app_connect_nonce_use', expect.objectContaining({ p_nonce: nonce }));
    expect(mocks.upsert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      platform: 'meta', kind: 'business', externalId: uid, token: 'access-token', connectedBy: uid, mode: 'wassel_managed',
    }));
    expect(mocks.upsert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ platform: 'facebook', kind: 'page', externalId: '134895793791914', token: 'page_access_token' }));
    expect(mocks.upsert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ platform: 'instagram', kind: 'ig_account', externalId: '17841405822304914', parent: '134895793791914', token: 'page_access_token' }));
    expect(mocks.setHealth).toHaveBeenCalledWith(expect.anything(), 'connection-id', 'connected', 'Instagram not linked.');
  });

  it('names missing granted scopes without discarding the connection', async () => {
    const response = await connectCallbackHandler(await request('meta', 'meta', origin, '&code=documented-code&granted_scopes=pages_show_list%2Cinstagram_basic'));
    expect(new URL(response.headers.get('Location')!).searchParams.get('connected')).toBe('meta');
    expect(mocks.setHealth).toHaveBeenCalledWith(expect.anything(), 'connection-id', 'needs_reconnect', expect.stringContaining('pages_manage_posts'));
    expect(mocks.discover).toHaveBeenCalledWith('meta', 'access-token', expect.objectContaining({ grantedScopes: ['pages_show_list', 'instagram_basic'] }));
  });

  it('uses the platform identity when the token response supplies one', async () => {
    mocks.exchange.mockResolvedValue({ token: 'access-token', expiresAt: '2027-01-01T00:00:00.000Z', scopes: ['video.publish'], externalId: 'documented-open-id' });
    const response = await connectCallbackHandler(await request('tiktok'));
    expect(new URL(response.headers.get('Location')!).searchParams.get('connected')).toBe('tiktok');
    expect(mocks.upsert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ platform: 'tiktok', kind: 'profile', externalId: 'documented-open-id' }));
  });

  it('forwards a provider denial as a safe error code and burns the nonce', async () => {
    const response = await connectCallbackHandler(await request('meta', 'meta', origin, '&error=access_denied&error_description=not+echoed'));
    expect(new URL(response.headers.get('Location')!).searchParams.get('error')).toBe('access_denied');
    expect(response.headers.get('Location')).not.toContain('not+echoed');
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.exchange).not.toHaveBeenCalled();
  });

  it('refuses all callback work while a switch is off', async () => {
    socialConnectCapability.connectEnabled = false;
    expect((await connectCallbackHandler(await request())).status).toBe(503);
    socialConnectCapability.connectEnabled = true;
    vi.stubEnv('APP_CONNECT_ENABLED', 'false');
    expect((await connectCallbackHandler(await request())).status).toBe(503);
    vi.stubEnv('APP_CONNECT_ENABLED', 'true');
    socialConnectCapability.platforms.meta.enabled = false;
    expect((await connectCallbackHandler(await request())).status).toBe(503);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

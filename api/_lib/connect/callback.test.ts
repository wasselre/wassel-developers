import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { socialConnectCapability } from '../../../src/lib/isolation/socialConnect';
import { createConnectState } from './state';
import { __setModuleReaderForTests } from '../modules.js';
import type { ModuleRow } from '../../../src/lib/modules/state.js';
import { HEALTH_DETAIL_AD_ACCOUNTS_UNREADABLE } from '../../../src/lib/socialConnections/healthDetails.js';
import { socialAdapters } from '../../../config/runtimeBindings.js';

let originalCapability: typeof socialConnectCapability;
// The shipped adapter switches; tests that flip them are put back after each test.
const shippedAdapters = { ...socialAdapters };
beforeAll(() => {
  originalCapability = structuredClone(socialConnectCapability);
});

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), upsert: vi.fn(), exchange: vi.fn(), discover: vi.fn(), setHealth: vi.fn(), portfolios: vi.fn(), linkIdentity: vi.fn() }));
vi.mock('../platformData/metaIdentity.js', () => ({ linkMetaIdentity: mocks.linkIdentity }));
vi.mock('../supabaseServer.js', () => ({ getServiceSupabase: () => ({ rpc: mocks.rpc }) }));
vi.mock('../socialConnections/index.js', () => ({ upsertConnection: mocks.upsert, setHealth: mocks.setHealth }));
vi.mock('./platforms.js', async importOriginal => ({
  ...await importOriginal<typeof import('./platforms.js')>(),
  exchangePlatformCode: mocks.exchange,
  discoverAccounts: mocks.discover,
  discoverMetaAdAccounts: mocks.portfolios,
}));

import { connectCallbackHandler } from '../../connect/callback.js';

const secret = 'fixture-state-secret-with-at-least-32-bytes';
const origin = 'https://example.app.wassel.re';
const uid = '00000000-0000-4000-8000-000000000010';
const nonce = 'AAAAAAAAAAAAAAAAAAAAAA';

async function request(platform: 'meta' | 'tiktok' | 'google_ads' | 'x' = 'meta', statePlatform = platform, stateOrigin = origin, suffix = '&code=documented-code') {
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
    socialConnectCapability.metaAdAccountPickerEnabled = false;
    for (const platform of Object.values(socialConnectCapability.platforms)) platform.enabled = true;
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    mocks.upsert.mockResolvedValue('connection-id');
    mocks.exchange.mockResolvedValue({ token: 'access-token', expiresAt: null, scopes: ['scope'], externalId: null });
    mocks.discover.mockResolvedValue([]);
    mocks.setHealth.mockResolvedValue(undefined);
  });

  afterEach(() => {
    __setModuleReaderForTests(null);
    vi.unstubAllEnvs();
    Object.assign(socialConnectCapability, structuredClone(originalCapability));
    Object.assign(socialAdapters, shippedAdapters);
  });

  it('hands TikTok advertiser authorization (platform=tiktok_ads) to its own handler, which stores nothing while off (B14)', async () => {
    const state = await createConnectState({ origin, platform: 'tiktok_ads', uid }, secret, undefined, nonce);
    const response = await connectCallbackHandler(new Request(`${origin}/api/connect/callback?platform=tiktok_ads&state=${encodeURIComponent(state)}&auth_code=documented-auth-code`));
    const location = new URL(response.headers.get('Location')!);
    expect(location.pathname).toBe('/m/campaigns');
    expect(location.searchParams.get('tiktok_ads_error')).toBe('tiktok_auth_disabled');
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.exchange).not.toHaveBeenCalled();
  });

  it('reads no portfolios or ad accounts while the picker switch is off', async () => {
    await connectCallbackHandler(await request());
    expect(mocks.portfolios).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalledWith('app_meta_ad_account_choices_replace', expect.anything());
  });

  it('keys the business to the client portfolio, saves the ad accounts and Pages, and retires older logins', async () => {
    socialConnectCapability.metaAdAccountPickerEnabled = true;
    const choice = { businessId: '1122334455', businessName: 'Client Developer Co', relation: 'owned', adAccountId: 'act_101', name: 'Riyadh launches', currency: 'SAR', accountStatus: 1, hasFundingSource: true };
    mocks.portfolios.mockResolvedValue({ clientBusinessId: '1122334455', choices: [choice], complete: true });
    mocks.discover.mockResolvedValue([
      { kind: 'page', externalId: '134895793791914', displayName: 'Documented Page', scopes: [], token: 'page_access_token', expiresAt: null, parent: null },
      { kind: 'ig_account', externalId: '17841405822304914', displayName: 'Instagram', scopes: [], token: 'page_access_token', expiresAt: null, parent: '134895793791914' },
    ]);
    mocks.upsert.mockImplementation(async (_client: unknown, input: { kind: string }) => `${input.kind}-row`);
    const response = await connectCallbackHandler(await request());
    expect(new URL(response.headers.get('Location')!).searchParams.get('connected')).toBe('meta');
    expect(mocks.portfolios).toHaveBeenCalledWith('access-token', expect.objectContaining({ grantedScopes: ['scope'] }));
    expect(mocks.upsert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ platform: 'meta', kind: 'business', externalId: '1122334455', mode: 'client_owned' }));
    expect(mocks.rpc).toHaveBeenCalledWith('app_meta_ad_account_choices_replace', { p_business_connection: 'business-row', p_choices: [choice], p_complete: true });
    expect(mocks.rpc).toHaveBeenCalledWith('app_meta_login_assets_replace', { p_business_connection: 'business-row', p_pages: ['page-row'], p_instagram: ['ig_account-row'] });
    expect(mocks.rpc).toHaveBeenCalledWith('app_meta_login_supersede', { p_business_connection: 'business-row' });
    // R1 / R2: B12 records the person for the login, its Pages and Instagram rows, then the chosen account follows.
    expect(mocks.linkIdentity).toHaveBeenCalledWith(expect.anything(), 'access-token', ['business-row', 'page-row', 'ig_account-row']);
    const followCall = mocks.rpc.mock.calls.findIndex(([name]) => name === 'app_meta_login_identity_follow');
    const supersedeCall = mocks.rpc.mock.calls.findIndex(([name]) => name === 'app_meta_login_supersede');
    expect(followCall).toBeGreaterThan(supersedeCall);
    expect(mocks.linkIdentity.mock.invocationCallOrder[0]).toBeLessThan(mocks.rpc.mock.invocationCallOrder[followCall]!);
    expect(mocks.rpc).not.toHaveBeenCalledWith('app_meta_login_refresh', expect.anything());
    for (const [, input] of mocks.upsert.mock.calls) expect(input.kind).not.toBe('ad_account');
  });

  it('logs which read failed and Meta\'s error when the ad accounts cannot be read', async () => {
    socialConnectCapability.metaAdAccountPickerEnabled = true;
    const { MetaDiscoveryError } = await import('./platforms.js');
    mocks.portfolios.mockRejectedValue(new MetaDiscoveryError('refused', {
      step: 'owned_ad_accounts', reason: 'http', status: 400, code: 100, subcode: 33, type: 'GraphMethodException', message: 'Unsupported get request.',
    }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const response = await connectCallbackHandler(await request('meta', 'meta', origin, '&code=documented-code'));
      expect(new URL(response.headers.get('Location')!).searchParams.get('connected')).toBe('meta');
      const lines = warn.mock.calls.map(([line]) => String(line));
      expect(lines).toContain('[connect] meta ad account discovery failed: {"step":"owned_ad_accounts","reason":"http","status":400,"code":100,"subcode":33,"type":"GraphMethodException","message":"Unsupported get request."}');
      expect(lines.join('\n')).not.toContain('access-token');
    } finally {
      warn.mockRestore();
    }
  });

  it('keeps the list and the chosen account when the ad accounts cannot be read, and says so', async () => {
    socialConnectCapability.metaAdAccountPickerEnabled = true;
    const { MetaDiscoveryError } = await import('./platforms.js');
    mocks.portfolios.mockRejectedValue(new MetaDiscoveryError('refused'));
    const response = await connectCallbackHandler(await request('meta', 'meta', origin, `&code=documented-code&granted_scopes=${encodeURIComponent('pages_show_list,pages_read_engagement,read_insights,pages_manage_posts,pages_manage_ads,instagram_basic,instagram_content_publish,instagram_manage_insights,business_management,ads_management,ads_read')}`));
    expect(new URL(response.headers.get('Location')!).searchParams.get('connected')).toBe('meta');
    expect(mocks.upsert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'business', externalId: uid }));
    expect(mocks.rpc).toHaveBeenCalledWith('app_meta_login_refresh', { p_business_connection: 'connection-id' });
    expect(mocks.rpc).not.toHaveBeenCalledWith('app_meta_ad_account_choices_replace', expect.anything());
    expect(mocks.setHealth).toHaveBeenCalledWith(expect.anything(), 'connection-id', 'connected', HEALTH_DETAIL_AD_ACCOUNTS_UNREADABLE);
  });

  it('keeps the earlier Pages when the Page list cannot be read', async () => {
    socialConnectCapability.metaAdAccountPickerEnabled = true;
    const { MetaDiscoveryError } = await import('./platforms.js');
    mocks.portfolios.mockResolvedValue({ clientBusinessId: null, choices: [], complete: true });
    mocks.discover.mockRejectedValue(new MetaDiscoveryError('refused'));
    await connectCallbackHandler(await request());
    expect(mocks.rpc).toHaveBeenCalledWith('app_meta_login_assets_replace', { p_business_connection: 'connection-id', p_pages: null, p_instagram: null });
  });

  it('never turns a Wassel-managed business into the client\'s login', async () => {
    socialConnectCapability.metaAdAccountPickerEnabled = true;
    mocks.portfolios.mockResolvedValue({ clientBusinessId: '999', choices: [], complete: true });
    mocks.upsert.mockRejectedValueOnce(new Error('app_social_connection_upsert failed: managed_row_protected'));
    const response = await connectCallbackHandler(await request());
    expect(new URL(response.headers.get('Location')!).searchParams.get('error')).toBe('managed_business');
    expect(mocks.rpc).not.toHaveBeenCalledWith('app_meta_ad_account_choices_replace', expect.anything());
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
      platform: 'meta', kind: 'business', externalId: uid, token: 'access-token', connectedBy: uid, mode: 'client_owned',
    }));
    expect(mocks.upsert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ platform: 'facebook', kind: 'page', externalId: '134895793791914', token: 'page_access_token', mode: 'client_owned' }));
    expect(mocks.upsert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ platform: 'instagram', kind: 'ig_account', externalId: '17841405822304914', parent: '134895793791914', token: 'page_access_token', mode: 'client_owned' }));
    expect(mocks.setHealth).toHaveBeenCalledWith(expect.anything(), 'connection-id', 'connected', 'Instagram not linked.');
  });

  it('names missing granted scopes without discarding the connection', async () => {
    const response = await connectCallbackHandler(await request('meta', 'meta', origin, '&code=documented-code&granted_scopes=pages_show_list%2Cinstagram_basic'));
    expect(new URL(response.headers.get('Location')!).searchParams.get('connected')).toBe('meta');
    expect(mocks.setHealth).toHaveBeenCalledWith(expect.anything(), 'connection-id', 'needs_reconnect', expect.stringContaining('pages_manage_posts'));
    expect(mocks.discover).toHaveBeenCalledWith('meta', 'access-token', expect.objectContaining({ grantedScopes: ['pages_show_list', 'instagram_basic'] }));
  });

  it('writes no callback health for instagram_manage_insights while Meta post results are off', async () => {
    const { socialAdapters } = await import('../../../config/runtimeBindings.js');
    const { META_REQUIRED_SCOPES } = await import('./discovery/meta.js');
    socialAdapters.metaPostResultsEnabled = true;
    try {
      for (const enabled of [false, true]) {
        vi.stubEnv('APP_META_POST_RESULTS_ENABLED', String(enabled));
        mocks.setHealth.mockClear();
        const granted = META_REQUIRED_SCOPES.filter(item => item !== 'instagram_manage_insights').join(',');
        await connectCallbackHandler(await request('meta', 'meta', origin, `&code=documented-code&granted_scopes=${encodeURIComponent(granted)}`));
        if (enabled) {
          expect(mocks.setHealth).toHaveBeenCalledWith(expect.anything(), 'connection-id', 'needs_reconnect', 'Missing scopes: instagram_manage_insights');
        } else {
          expect(mocks.setHealth).not.toHaveBeenCalled();
        }
      }
    } finally {
      Object.assign(socialAdapters, shippedAdapters);
    }
  });

  it('asks for read_insights only while Facebook post results are on, as well as Meta post results', async () => {
    const { socialAdapters } = await import('../../../config/runtimeBindings.js');
    // What Facebook Login for Business configuration 1761920818632709 grants today: ten, without read_insights.
    const granted = [
      'pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'pages_manage_ads',
      'instagram_basic', 'instagram_content_publish', 'instagram_manage_insights',
      'business_management', 'ads_management', 'ads_read',
    ].join(',');
    socialAdapters.metaPostResultsEnabled = true;
    vi.stubEnv('APP_META_POST_RESULTS_ENABLED', 'true');
    vi.stubEnv('APP_META_FACEBOOK_POST_RESULTS_ENABLED', 'true');
    try {
      for (const facebook of [false, true]) {
        socialAdapters.metaFacebookPostResultsEnabled = facebook;
        mocks.setHealth.mockClear();
        const response = await connectCallbackHandler(await request('meta', 'meta', origin, `&code=documented-code&granted_scopes=${encodeURIComponent(granted)}`));
        expect(new URL(response.headers.get('Location')!).searchParams.get('connected')).toBe('meta');
        if (facebook) {
          expect(mocks.setHealth).toHaveBeenCalledWith(expect.anything(), 'connection-id', 'needs_reconnect', 'Missing scopes: read_insights');
        } else {
          expect(mocks.setHealth).not.toHaveBeenCalled();
        }
      }
    } finally {
      Object.assign(socialAdapters, shippedAdapters);
    }
  });

  it.each([false, true])('stores one health detail when ad accounts are unreadable and insights are missing (enabled=%s)', async enabled => {
    const { socialAdapters } = await import('../../../config/runtimeBindings.js');
    const { MetaDiscoveryError } = await import('./platforms.js');
    const { META_REQUIRED_SCOPES } = await import('./discovery/meta.js');
    socialAdapters.metaPostResultsEnabled = true;
    socialAdapters.metaFacebookPostResultsEnabled = true;
    socialConnectCapability.metaAdAccountPickerEnabled = true;
    vi.stubEnv('APP_META_POST_RESULTS_ENABLED', String(enabled));
    vi.stubEnv('APP_META_FACEBOOK_POST_RESULTS_ENABLED', 'true');
    mocks.portfolios.mockRejectedValue(new MetaDiscoveryError('refused'));
    try {
      const granted = META_REQUIRED_SCOPES.join(',');
      await connectCallbackHandler(await request('meta', 'meta', origin, `&code=documented-code&granted_scopes=${encodeURIComponent(granted)}`));
      expect(mocks.setHealth).toHaveBeenCalledTimes(1);
      expect(mocks.setHealth).toHaveBeenCalledWith(
        expect.anything(), 'connection-id', enabled ? 'needs_reconnect' : 'connected',
        enabled ? 'Missing scopes: read_insights' : HEALTH_DETAIL_AD_ACCOUNTS_UNREADABLE,
      );
    } finally {
      Object.assign(socialAdapters, shippedAdapters);
    }
  });

  it('stores TikTok\'s discovered open_id and display_name, and reads the profile only once', async () => {
    mocks.exchange.mockResolvedValue({ token: 'access-token', expiresAt: '2027-01-01T00:00:00.000Z', scopes: ['video.publish'], externalId: 'token-open-id' });
    mocks.discover.mockResolvedValue([{ kind: 'profile', externalId: 'discovered-open-id', displayName: 'Documented TikTok', scopes: ['video.publish'], parent: null }]);
    const response = await connectCallbackHandler(await request('tiktok'));
    expect(new URL(response.headers.get('Location')!).searchParams.get('connected')).toBe('tiktok');
    expect(mocks.discover).toHaveBeenCalledOnce();
    expect(mocks.discover).toHaveBeenCalledWith('tiktok', 'access-token', expect.objectContaining({ env: process.env }));
    expect(mocks.upsert).toHaveBeenCalledOnce();
    expect(mocks.upsert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      platform: 'tiktok', kind: 'profile', externalId: 'discovered-open-id', displayName: 'Documented TikTok',
    }));
  });

  it('stores the discovered X identity and refresh token, never a local-user placeholder', async () => {
    mocks.exchange.mockResolvedValue({ token: 'x-access-token', refreshToken: 'x-refresh-token', expiresAt: null, scopes: ['users.read'], externalId: null });
    mocks.discover.mockResolvedValue([{ kind: 'profile', externalId: '2244994945', displayName: '@DocumentedUser', scopes: ['users.read'], parent: null }]);
    const response = await connectCallbackHandler(await request('x'));
    expect(new URL(response.headers.get('Location')!).searchParams.get('connected')).toBe('x');
    expect(mocks.discover).toHaveBeenCalledWith('x', 'x-access-token', expect.objectContaining({ env: process.env }));
    expect(mocks.upsert).toHaveBeenCalledOnce();
    expect(mocks.upsert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      platform: 'x', kind: 'profile', externalId: '2244994945', displayName: '@DocumentedUser',
      token: 'x-access-token', refreshToken: 'x-refresh-token', mode: 'client_owned', connectedBy: uid,
    }));
  });

  it('stores one Google login holding the token bundle and its customers as tokenless children', async () => {
    const sub = '110169484474386276334';
    mocks.exchange.mockResolvedValue({ token: 'google-access-token', refreshToken: 'google-refresh-token', expiresAt: '2027-01-01T00:00:00.000Z', scopes: ['https://www.googleapis.com/auth/adwords', 'openid'], externalId: sub });
    mocks.discover.mockResolvedValue([
      { kind: 'customer', externalId: '1234567890', displayName: 'Riyadh Launches (123-456-7890)', scopes: [], parent: null, google: { name: 'Riyadh Launches', manager: false, currency: 'SAR', readable: true } },
      { kind: 'customer', externalId: '9876543210', displayName: 'Agency MCC (987-654-3210)', scopes: [], parent: null, google: { name: 'Agency MCC', manager: true, currency: 'USD', readable: true } },
    ]);
    mocks.upsert.mockResolvedValue('login-row');
    const response = await connectCallbackHandler(await request('google_ads'));
    expect(new URL(response.headers.get('Location')!).searchParams.get('connected')).toBe('google_ads');
    // One stored grant per Google user, not one copy per customer.
    expect(mocks.upsert).toHaveBeenCalledOnce();
    expect(mocks.upsert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      platform: 'google_ads', kind: 'login', externalId: sub, token: 'google-access-token', refreshToken: 'google-refresh-token',
      expiresAt: '2027-01-01T00:00:00.000Z', parent: null, mode: 'client_owned', connectedBy: uid,
    }));
    expect(mocks.rpc).toHaveBeenCalledWith('app_google_ads_login_customers_replace', {
      p_login: 'login-row',
      p_customers: [
        { customerId: '1234567890', displayName: 'Riyadh Launches (123-456-7890)', name: 'Riyadh Launches', manager: false, currency: 'SAR', readable: true },
        { customerId: '9876543210', displayName: 'Agency MCC (987-654-3210)', name: 'Agency MCC', manager: true, currency: 'USD', readable: true },
      ],
    });
    expect(mocks.linkIdentity).not.toHaveBeenCalled();
  });

  it.each([
    ['no_accessible_customers', 'google_ads'],
    ['account_discovery_failed', 'google_ads'],
    ['x_profile_failed', 'x'],
    ['tiktok_profile_failed', 'tiktok'],
  ] as const)('redirects with %s and stores nothing when %s discovery fails', async (code, platform) => {
    const { ConnectDiscoveryError } = await import('./platforms.js');
    mocks.exchange.mockResolvedValue({ token: 'access-token', refreshToken: 'refresh-token', expiresAt: null, scopes: ['scope'], externalId: '110169484474386276334' });
    mocks.discover.mockRejectedValue(new ConnectDiscoveryError(code));
    const response = await connectCallbackHandler(await request(platform));
    expect(new URL(response.headers.get('Location')!).searchParams.get('error')).toBe(code);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('reports a failed customer store as a store failure', async () => {
    mocks.exchange.mockResolvedValue({ token: 'access-token', refreshToken: 'refresh-token', expiresAt: null, scopes: ['scope'], externalId: '110169484474386276334' });
    mocks.discover.mockResolvedValue([{ kind: 'customer', externalId: '1234567890', displayName: '123-456-7890', scopes: [], parent: null }]);
    mocks.rpc.mockImplementation(async (name: string) => name === 'app_google_ads_login_customers_replace'
      ? { data: null, error: { message: 'down' } } : { data: true, error: null });
    const response = await connectCallbackHandler(await request('google_ads'));
    expect(new URL(response.headers.get('Location')!).searchParams.get('error')).toBe('connection_store_failed');
  });

  it('forwards a provider denial as a safe error code and burns the nonce', async () => {
    const response = await connectCallbackHandler(await request('meta', 'meta', origin, '&error=access_denied&error_description=not+echoed'));
    expect(new URL(response.headers.get('Location')!).searchParams.get('error')).toBe('access_denied');
    expect(response.headers.get('Location')).not.toContain('not+echoed');
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.exchange).not.toHaveBeenCalled();
  });

  it.each([
    ['the person cancels at Meta', '&error=access_denied', 'access_denied'],
    ['Meta reports a fault', '&error=server_error', 'platform_error'],
    ['Meta sends no code', '', 'missing_code'],
  ])('a healthy Meta connection stays as it is when %s', async (_case, suffix, code) => {
    socialConnectCapability.metaAdAccountPickerEnabled = true;
    const response = await connectCallbackHandler(await request('meta', 'meta', origin, suffix));
    expect(new URL(response.headers.get('Location')!).searchParams.get('error')).toBe(code);
    expect(mocks.rpc.mock.calls.map(call => call[0])).toEqual(['app_connect_nonce_use']);
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.setHealth).not.toHaveBeenCalled();
  });

  it('a healthy Meta connection stays as it is when the sign-in fails after Meta', async () => {
    socialConnectCapability.metaAdAccountPickerEnabled = true;
    mocks.exchange.mockRejectedValue(new Error('refused'));
    const response = await connectCallbackHandler(await request());
    expect(new URL(response.headers.get('Location')!).searchParams.get('error')).toBe('token_exchange_failed');
    expect(mocks.rpc.mock.calls.map(call => call[0])).toEqual(['app_connect_nonce_use']);
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.setHealth).not.toHaveBeenCalled();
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

  it('stores every account found through the client\'s own login as client_owned, never wassel_managed', async () => {
    mocks.discover.mockResolvedValueOnce([
      { kind: 'page', externalId: '134895793791914', displayName: 'Documented Page', scopes: ['pages_show_list'], token: 'page_access_token', expiresAt: null, parent: null },
    ]);
    await connectCallbackHandler(await request());
    mocks.exchange.mockResolvedValue({ token: 'access-token', expiresAt: null, scopes: ['video.publish'], externalId: 'documented-open-id' });
    mocks.discover.mockResolvedValueOnce([
      { kind: 'profile', externalId: 'documented-open-id', displayName: 'Documented TikTok', scopes: ['video.publish'], parent: null },
    ]);
    await connectCallbackHandler(await request('tiktok'));
    expect(mocks.upsert).toHaveBeenCalledTimes(3);
    for (const [, input] of mocks.upsert.mock.calls) expect(input).toMatchObject({ mode: 'client_owned' });
  });

  it('refuses a login whose module is off before the nonce, the exchange or any write', async () => {
    const row = (key: string, entitled: boolean): ModuleRow => ({ key, kind: 'service', workspace_kind: null, name_en: key, name_ar: key, always_on: false, entitled, source: 'edition', paid_until: null, on: entitled });
    // Meta asks for ad scopes, so paid_ads off refuses it even with social publishing on.
    __setModuleReaderForTests(async () => [row('social_publishing', true), row('paid_ads', false)]);
    const meta = await connectCallbackHandler(await request());
    expect(meta.status).toBe(302);
    expect(new URL(meta.headers.get('Location')!).searchParams.get('error')).toBe('module_not_in_plan');
    // TikTok asks only for organic scopes, so social_publishing off refuses it.
    __setModuleReaderForTests(async () => [row('social_publishing', false), row('paid_ads', true)]);
    const tiktok = await connectCallbackHandler(await request('tiktok'));
    expect(new URL(tiktok.headers.get('Location')!).searchParams.get('error')).toBe('module_not_in_plan');
    __setModuleReaderForTests(async () => { throw new Error('module state down'); });
    const unavailable = await connectCallbackHandler(await request('tiktok'));
    expect(new URL(unavailable.headers.get('Location')!).searchParams.get('error')).toBe('module_state_unavailable');
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.exchange).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
});

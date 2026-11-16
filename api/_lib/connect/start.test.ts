import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { socialConnectCapability } from '../../../src/lib/isolation/socialConnect';
import { connectCodeChallenge, deriveConnectCodeVerifier, verifyConnectState } from './state';
import { __setModuleReaderForTests } from '../modules.js';
import type { ModuleRow } from '../../../src/lib/modules/state.js';

let originalCapability: typeof socialConnectCapability;
beforeAll(() => {
  originalCapability = structuredClone(socialConnectCapability);
});

const mocks = vi.hoisted(() => ({ requirePermission: vi.fn() }));
vi.mock('../workspaceAccess.js', () => ({ requirePermission: mocks.requirePermission }));
vi.mock('../auth.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../auth.js')>();
  return {
    ...actual,
    withAuth: async (_req: Request, handler: (user: { userId: string; email: string }) => Promise<Response>) => {
      try {
        return await handler({ userId: '00000000-0000-4000-8000-000000000010', email: '' });
      } catch (error) {
        if (error instanceof actual.AuthError) return actual.jsonError(error.status, error.message);
        return actual.jsonError(500, 'request failed');
      }
    },
  };
});

import { AuthError } from '../auth.js';
import { connectStartHandler } from '../../connect/start.js';

const secret = 'fixture-state-secret-with-at-least-32-bytes';
const origin = 'https://example.app.wassel.re';
const request = (platform = 'meta') => new Request(`${origin}/api/connect/start`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ platform }),
});

describe('POST /api/connect/start', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('APP_CONNECT_ENABLED', 'true');
    vi.stubEnv('APP_CONNECT_STATE_SECRET', secret);
    vi.stubEnv('APP_ORIGIN', origin);
    for (const platform of ['META', 'TIKTOK', 'SNAPCHAT', 'GOOGLE_ADS', 'LINKEDIN', 'X']) {
      vi.stubEnv(`APP_${platform}_CLIENT_ID`, `${platform.toLowerCase()}-id`);
      vi.stubEnv(`APP_${platform}_CLIENT_SECRET`, `${platform.toLowerCase()}-secret`);
    }
    vi.stubEnv('APP_META_CONFIG_ID', 'meta-config');
  });

  afterEach(() => {
    __setModuleReaderForTests(null);
    vi.unstubAllEnvs();
    Object.assign(socialConnectCapability, structuredClone(originalCapability));
  });

  it('refuses a caller without marketing.connections_manage', async () => {
    socialConnectCapability.connectEnabled = true;
    socialConnectCapability.platforms.meta.enabled = true;
    mocks.requirePermission.mockRejectedValue(new AuthError(403, 'Workspace permission required.'));
    const response = await connectStartHandler(request());
    expect(response.status).toBe(403);
    expect(mocks.requirePermission).toHaveBeenCalledWith(expect.any(Request), [['marketing', 'marketing.connections_manage']]);
  });

  it('returns a signed Meta authorize URL for a permitted caller', async () => {
    socialConnectCapability.connectEnabled = true;
    socialConnectCapability.platforms.meta.enabled = true;
    vi.stubEnv('APP_META_CLIENT_ID', 'meta-id');
    vi.stubEnv('APP_META_CLIENT_SECRET', 'meta-secret');
    vi.stubEnv('APP_META_CONFIG_ID', 'meta-config');
    mocks.requirePermission.mockResolvedValue(undefined);
    const response = await connectStartHandler(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const { url } = await response.json() as { url: string };
    const authorize = new URL(url);
    const state = authorize.searchParams.get('state')!;
    await expect(verifyConnectState(state, secret, { origin, platform: 'meta' })).resolves.toMatchObject({ uid: '00000000-0000-4000-8000-000000000010' });
    expect(authorize.searchParams.get('redirect_uri')).toBe('https://connect.wassel.re/callback/meta');
  });

  it.each(['x', 'google_ads'] as const)('puts only the derived PKCE challenge in the %s authorize URL', async platform => {
    socialConnectCapability.connectEnabled = true;
    socialConnectCapability.platforms[platform].enabled = true;
    mocks.requirePermission.mockResolvedValue(undefined);
    const response = await connectStartHandler(request(platform));
    expect(response.status).toBe(200);
    const { url } = await response.json() as { url: string };
    const authorize = new URL(url);
    const state = authorize.searchParams.get('state')!;
    const payload = await verifyConnectState(state, secret, { origin, platform });
    const verifier = await deriveConnectCodeVerifier(secret, payload.nonce);
    expect(authorize.searchParams.get('code_challenge')).toBe(await connectCodeChallenge(verifier));
    expect(url).not.toContain(verifier);
    if (platform === 'google_ads') {
      expect(authorize.searchParams.get('access_type')).toBe('offline');
      expect(authorize.searchParams.get('prompt')).toBe('consent');
    }
  });

  it('returns a not_configured code while preserving the plain server error', async () => {
    socialConnectCapability.connectEnabled = true;
    socialConnectCapability.platforms.meta.enabled = true;
    mocks.requirePermission.mockResolvedValue(undefined);
    vi.stubEnv('APP_META_CONFIG_ID', '');
    const response = await connectStartHandler(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'Social account Connect is not configured.', code: 'not_configured' });
  });

  it('refuses everything while the global, env or per-platform switch is off', async () => {
    socialConnectCapability.connectEnabled = false;
    expect((await connectStartHandler(request())).status).toBe(503);
    socialConnectCapability.connectEnabled = true;
    socialConnectCapability.platforms.meta.enabled = true;
    vi.stubEnv('APP_CONNECT_ENABLED', 'false');
    expect((await connectStartHandler(request())).status).toBe(503);
    vi.stubEnv('APP_CONNECT_ENABLED', 'true');
    socialConnectCapability.platforms.meta.enabled = false;
    expect((await connectStartHandler(request())).status).toBe(503);
  });

  it('refuses a platform whose module is off: ads scopes need paid_ads, organic scopes social_publishing', async () => {
    const row = (key: string, entitled: boolean): ModuleRow => ({ key, kind: 'service', workspace_kind: null, name_en: key, name_ar: key, always_on: false, entitled, source: 'edition', paid_until: null, on: entitled });
    socialConnectCapability.connectEnabled = true;
    for (const platform of Object.values(socialConnectCapability.platforms)) platform.enabled = true;
    mocks.requirePermission.mockResolvedValue(undefined);

    __setModuleReaderForTests(async () => [row('social_publishing', true), row('paid_ads', false)]);
    const googleAds = await connectStartHandler(request('google_ads'));
    expect(googleAds.status).toBe(403);
    expect(await googleAds.json()).toMatchObject({ code: 'MODULE_NOT_IN_PLAN' });
    expect((await connectStartHandler(request('meta'))).status).toBe(403);
    expect((await connectStartHandler(request('tiktok'))).status).toBe(200);

    __setModuleReaderForTests(async () => [row('social_publishing', false), row('paid_ads', true)]);
    expect((await connectStartHandler(request('tiktok'))).status).toBe(403);
    expect((await connectStartHandler(request('x'))).status).toBe(403);
    expect((await connectStartHandler(request('meta'))).status).toBe(403);
    expect((await connectStartHandler(request('google_ads'))).status).toBe(200);

    __setModuleReaderForTests(async () => { throw new Error('module state down'); });
    const unavailable = await connectStartHandler(request('tiktok'));
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toMatchObject({ code: 'MODULE_STATE_UNAVAILABLE' });
  });
});

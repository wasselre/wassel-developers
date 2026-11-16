import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { socialConnectCapability } from '../../../src/lib/isolation/socialConnect';

let originalCapability: typeof socialConnectCapability;
beforeAll(() => {
  originalCapability = structuredClone(socialConnectCapability);
});

const mocks = vi.hoisted(() => ({
  requirePermission: vi.fn(), disconnect: vi.fn(), connectionOAuthToken: vi.fn(), from: vi.fn(), fetch: vi.fn(),
}));
vi.mock('../workspaceAccess.js', () => ({ requirePermission: mocks.requirePermission }));
vi.mock('../socialConnections/index.js', () => ({ disconnect: mocks.disconnect, connectionOAuthToken: mocks.connectionOAuthToken }));
vi.mock('../supabaseServer.js', () => ({ getServiceSupabase: () => ({ service: true, from: mocks.from }) }));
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
import { connectDisconnectHandler, disconnectWith } from '../../connect/disconnect.js';

const connectDisconnectHandlerWithRevoke = (req: Request) => disconnectWith(req, { googleRevokeOnDisconnect: true });
const id = '00000000-0000-4000-8000-000000000011';
const request = (body: unknown = { id }) => new Request('https://example.app.wassel.re/api/connect/disconnect', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const service = { service: true, from: mocks.from };
let registryRow: { platform: string; account_kind: string; mode: string } | null = null;

describe('POST /api/connect/disconnect', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('APP_CONNECT_ENABLED', 'true');
    socialConnectCapability.connectEnabled = true;
    socialConnectCapability.platforms.google_ads.enabled = false;
    registryRow = null;
    mocks.requirePermission.mockResolvedValue(undefined);
    mocks.disconnect.mockResolvedValue(undefined);
    mocks.connectionOAuthToken.mockResolvedValue(null);
    mocks.from.mockImplementation(() => ({
      select: () => ({ eq: () => ({ single: async () => ({ data: registryRow, error: null }) }) }),
    }));
    mocks.fetch.mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', mocks.fetch);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    Object.assign(socialConnectCapability, structuredClone(originalCapability));
  });

  it('requires the connection-management permission before disconnecting', async () => {
    mocks.requirePermission.mockRejectedValue(new AuthError(403, 'Workspace permission required.'));
    expect((await connectDisconnectHandlerWithRevoke(request())).status).toBe(403);
    expect(mocks.requirePermission).toHaveBeenCalledWith(expect.any(Request), [['marketing', 'marketing.connections_manage']]);
    expect(mocks.disconnect).not.toHaveBeenCalled();
  });

  it('disconnects only a validated registry id through the service registry', async () => {
    const response = await connectDisconnectHandlerWithRevoke(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ disconnected: true, providerRevoked: false });
    expect(mocks.disconnect).toHaveBeenCalledWith(service, id);
    await expect(connectDisconnectHandlerWithRevoke(request({ id: 'page-id' }))).resolves.toMatchObject({ status: 400 });
    expect(mocks.disconnect).toHaveBeenCalledTimes(1);
  });

  it('stays off when either runtime or config switch is off', async () => {
    socialConnectCapability.connectEnabled = false;
    expect((await connectDisconnectHandlerWithRevoke(request())).status).toBe(503);
    socialConnectCapability.connectEnabled = true;
    vi.stubEnv('APP_CONNECT_ENABLED', 'false');
    expect((await connectDisconnectHandlerWithRevoke(request())).status).toBe(503);
    expect(mocks.disconnect).not.toHaveBeenCalled();
  });

  it('keeps the legacy disconnect response without reading or revoking a Google login while provider revoke is off', async () => {
    socialConnectCapability.platforms.google_ads.enabled = true;
    registryRow = { platform: 'google_ads', account_kind: 'login', mode: 'client_owned' };
    mocks.connectionOAuthToken.mockResolvedValue({ token: 'access-token', refreshToken: 'refresh-token' });
    const response = await connectDisconnectHandler(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ disconnected: true });
    expect(mocks.disconnect).toHaveBeenCalledWith(service, id);
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.connectionOAuthToken).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('reads a Google login token, disconnects locally, then revokes the refresh token at Google', async () => {
    socialConnectCapability.platforms.google_ads.enabled = true;
    registryRow = { platform: 'google_ads', account_kind: 'login', mode: 'client_owned' };
    const events: string[] = [];
    mocks.connectionOAuthToken.mockImplementation(async () => { events.push('token'); return { token: 'access-token', refreshToken: 'refresh-token' }; });
    mocks.disconnect.mockImplementation(async () => { events.push('disconnect'); });
    mocks.fetch.mockImplementation(async () => { events.push('revoke'); return new Response(null, { status: 200 }); });

    const response = await connectDisconnectHandlerWithRevoke(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ disconnected: true, providerRevoked: true });
    expect(events).toEqual(['token', 'disconnect', 'revoke']);
    expect(mocks.from).toHaveBeenCalledWith('app_social_connections');
    expect(mocks.connectionOAuthToken).toHaveBeenCalledWith(service, id);
    expect(mocks.fetch).toHaveBeenCalledOnce();
    const [url, init] = mocks.fetch.mock.calls[0]!;
    expect(url).toBe('https://oauth2.googleapis.com/revoke');
    expect(new URL(String(url)).search).toBe('');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({ 'Content-Type': 'application/x-www-form-urlencoded' });
    expect(new URLSearchParams(String(init?.body)).get('token')).toBe('refresh-token');
  });

  it('falls back to the access token when a Google login has no refresh token', async () => {
    socialConnectCapability.platforms.google_ads.enabled = true;
    registryRow = { platform: 'google_ads', account_kind: 'login', mode: 'client_owned' };
    mocks.connectionOAuthToken.mockResolvedValue({ token: 'access-token', refreshToken: null });
    const response = await connectDisconnectHandlerWithRevoke(request());
    expect(await response.json()).toEqual({ disconnected: true, providerRevoked: true });
    expect(new URLSearchParams(String(mocks.fetch.mock.calls[0]![1]?.body)).get('token')).toBe('access-token');
  });

  it.each([
    ['failure', new Error('provider unavailable')],
    ['timeout', new DOMException('timed out', 'TimeoutError')],
  ])('still disconnects locally after a revoke %s', async (_name, error) => {
    socialConnectCapability.platforms.google_ads.enabled = true;
    registryRow = { platform: 'google_ads', account_kind: 'login', mode: 'client_owned' };
    mocks.connectionOAuthToken.mockResolvedValue({ token: 'access-token', refreshToken: 'refresh-token' });
    mocks.fetch.mockRejectedValue(error);
    const response = await connectDisconnectHandlerWithRevoke(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ disconnected: true, providerRevoked: false });
    expect(mocks.disconnect).toHaveBeenCalledWith(service, id);
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });

  it('never revokes the shared login grant when disconnecting one Google customer', async () => {
    socialConnectCapability.platforms.google_ads.enabled = true;
    registryRow = { platform: 'google_ads', account_kind: 'customer', mode: 'client_owned' };
    const response = await connectDisconnectHandlerWithRevoke(request());
    expect(await response.json()).toEqual({ disconnected: true, providerRevoked: false });
    expect(mocks.disconnect).toHaveBeenCalledWith(service, id);
    expect(mocks.connectionOAuthToken).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('does not read or revoke a Google token while the platform switch is off', async () => {
    registryRow = { platform: 'google_ads', account_kind: 'login', mode: 'client_owned' };
    mocks.connectionOAuthToken.mockResolvedValue({ token: 'access-token', refreshToken: 'refresh-token' });
    const response = await connectDisconnectHandlerWithRevoke(request());
    expect(await response.json()).toEqual({ disconnected: true, providerRevoked: false });
    expect(mocks.disconnect).toHaveBeenCalledWith(service, id);
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.connectionOAuthToken).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('does not call Google and answers 503 when the local disconnect fails', async () => {
    socialConnectCapability.platforms.google_ads.enabled = true;
    registryRow = { platform: 'google_ads', account_kind: 'login', mode: 'client_owned' };
    mocks.connectionOAuthToken.mockResolvedValue({ token: 'access-token', refreshToken: 'refresh-token' });
    mocks.disconnect.mockRejectedValue(new Error('database unavailable'));
    const response = await connectDisconnectHandlerWithRevoke(request());
    expect(response.status).toBe(503);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});

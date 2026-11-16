import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { socialConnectCapability } from '../../../src/lib/isolation/socialConnect';
import { __setModuleReaderForTests } from '../modules.js';
import type { ModuleRow } from '../../../src/lib/modules/state.js';

let originalCapability: typeof socialConnectCapability;
beforeAll(() => {
  originalCapability = structuredClone(socialConnectCapability);
});

const mocks = vi.hoisted(() => ({ requirePermission: vi.fn(), rpc: vi.fn() }));
vi.mock('../workspaceAccess.js', () => ({ requirePermission: mocks.requirePermission }));
vi.mock('../supabaseServer.js', () => ({ getServiceSupabase: () => ({ rpc: mocks.rpc }) }));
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
import { googleAdsAccountHandler } from '../../connect/google-ads-account.js';

const id = '00000000-0000-4000-8000-000000000021';
const url = 'https://example.app.wassel.re/api/connect/google-ads-account';
const post = (body: unknown = { id }) => new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const listRow = { id, customer_id: '1234567890', display_name: 'Riyadh Launches (123-456-7890)', manager: false, currency: 'SAR', readable: true, health: 'connected', login_health: 'connected', chosen: false };

describe('/api/connect/google-ads-account (B13)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('APP_CONNECT_ENABLED', 'true');
    socialConnectCapability.connectEnabled = true;
    socialConnectCapability.platforms.google_ads.enabled = true;
    mocks.requirePermission.mockResolvedValue(undefined);
    mocks.rpc.mockImplementation(async (name: string) => ({ data: name === 'app_google_ads_customer_choices_list' ? [listRow] : null, error: null }));
  });

  afterEach(() => {
    __setModuleReaderForTests(null);
    vi.unstubAllEnvs();
    Object.assign(socialConnectCapability, structuredClone(originalCapability));
  });

  it('is off unless Connect, Google Ads and the runtime flag are on', async () => {
    socialConnectCapability.platforms.google_ads.enabled = false;
    expect((await googleAdsAccountHandler(new Request(url))).status).toBe(503);
    socialConnectCapability.platforms.google_ads.enabled = true;
    vi.stubEnv('APP_CONNECT_ENABLED', 'false');
    expect((await googleAdsAccountHandler(post())).status).toBe(503);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('lists the customers for people who manage connections or view campaigns', async () => {
    const response = await googleAdsAccountHandler(new Request(url));
    expect(response.status).toBe(200);
    expect(mocks.requirePermission).toHaveBeenCalledWith(expect.any(Request), [['marketing', 'marketing.connections_manage'], ['marketing', 'campaigns.view']]);
    expect(await response.json()).toEqual({ accounts: [{
      id, customerId: '1234567890', displayName: 'Riyadh Launches (123-456-7890)', manager: false, currency: 'SAR', readable: true, connected: true, chosen: false,
    }] });
  });

  it('chooses only with the manage permission, passes the person, and maps refusals to plain codes', async () => {
    expect((await googleAdsAccountHandler(post())).status).toBe(200);
    expect(mocks.requirePermission).toHaveBeenCalledWith(expect.any(Request), [['marketing', 'marketing.connections_manage']]);
    expect(mocks.rpc).toHaveBeenCalledWith('app_google_ads_customer_choose', { p_connection: id, p_chosen_by: '00000000-0000-4000-8000-000000000010' });
    expect((await googleAdsAccountHandler(post({ id: '1234567890' }))).status).toBe(400);
    for (const [code, status] of [['manager_account', 409], ['campaigns_active', 409], ['choice_not_found', 404], ['something else', 503]] as const) {
      mocks.rpc.mockResolvedValue({ data: null, error: { message: code } });
      const refused = await googleAdsAccountHandler(post());
      expect(refused.status).toBe(status);
      expect(await refused.json()).toEqual({ error: status === 503 ? 'unavailable' : code });
    }
    mocks.requirePermission.mockRejectedValue(new AuthError(403, 'Workspace permission required.'));
    mocks.rpc.mockClear();
    expect((await googleAdsAccountHandler(post())).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('refuses when the plan has no paid ads', async () => {
    const row = (key: string, entitled: boolean): ModuleRow => ({ key, kind: 'service', workspace_kind: null, name_en: key, name_ar: key, always_on: false, entitled, source: 'edition', paid_until: null, on: entitled });
    __setModuleReaderForTests(async () => [row('social_publishing', true), row('paid_ads', false)]);
    expect((await googleAdsAccountHandler(new Request(url))).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('marks one customer for re-add, validates the action, and maps a missing choice', async () => {
    const response = await googleAdsAccountHandler(post({ id, action: 'readd' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ readd: true });
    expect(mocks.requirePermission).toHaveBeenCalledWith(expect.any(Request), [['marketing', 'marketing.connections_manage']]);
    expect(mocks.rpc).toHaveBeenCalledWith('app_google_ads_customer_readd', { p_connection: id });

    mocks.rpc.mockClear();
    expect((await googleAdsAccountHandler(post({ id: '1234567890', action: 'readd' }))).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('app_google_ads_customer_readd_by_external_id', { p_customer: '1234567890' });

    mocks.rpc.mockClear();
    expect((await googleAdsAccountHandler(post({ id, action: 'replace' }))).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();

    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'choice_not_found' } });
    const missing = await googleAdsAccountHandler(post({ id, action: 'readd' }));
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: 'choice_not_found' });
  });

  it('unmarks after a failed callback through the same permission and module gates', async () => {
    const response = await googleAdsAccountHandler(post({ id, action: 'unmark' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ unmark: true });
    expect(mocks.requirePermission).toHaveBeenCalledWith(expect.any(Request), [['marketing', 'marketing.connections_manage']]);
    expect(mocks.rpc).toHaveBeenCalledWith('app_google_ads_customer_unmark', { p_connection: id });

    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'database unavailable' } });
    const unavailable = await googleAdsAccountHandler(post({ id, action: 'unmark' }));
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toEqual({ error: 'unavailable' });

    mocks.requirePermission.mockRejectedValue(new AuthError(403, 'Workspace permission required.'));
    mocks.rpc.mockClear();
    expect((await googleAdsAccountHandler(post({ id, action: 'unmark' }))).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();

    mocks.requirePermission.mockResolvedValue(undefined);
    __setModuleReaderForTests(async () => [{ key: 'paid_ads', kind: 'service', workspace_kind: null, name_en: 'Paid ads', name_ar: 'Paid ads', always_on: false, entitled: false, source: 'edition', paid_until: null, on: false }]);
    expect((await googleAdsAccountHandler(post({ id, action: 'unmark' }))).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { socialConnectCapability } from '../../../src/lib/isolation/socialConnect';
import { __setModuleReaderForTests } from '../modules.js';
import type { ModuleRow } from '../../../src/lib/modules/state.js';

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
import { metaAdAccountsHandler } from '../../connect/ad-accounts.js';
import { adAccountStatus } from './adAccounts.js';

const choiceId = '00000000-0000-4000-8000-000000000021';
const url = 'https://example.app.wassel.re/api/connect/ad-accounts';
const post = (body: unknown = { id: choiceId }) => new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const listRow = {
  id: choiceId, business_id: '1122334455', business_name: 'Client Developer Co', relation: 'owned', ad_account_id: 'act_101',
  account_name: 'Riyadh launches', currency: 'SAR', account_status: 1, has_funding_source: true,
  discovered_at: '2026-11-13T10:00:00Z', chosen: false, chosen_health: null, managed_present: false,
};

describe('/api/connect/ad-accounts (B7)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('APP_CONNECT_ENABLED', 'true');
    socialConnectCapability.connectEnabled = true;
    socialConnectCapability.platforms.meta.enabled = true;
    socialConnectCapability.metaAdAccountPickerEnabled = true;
    mocks.requirePermission.mockResolvedValue(undefined);
    mocks.rpc.mockResolvedValue({ data: [listRow], error: null });
  });

  afterEach(() => {
    __setModuleReaderForTests(null);
    vi.unstubAllEnvs();
    socialConnectCapability.connectEnabled = false;
    socialConnectCapability.metaAdAccountPickerEnabled = false;
    socialConnectCapability.platforms.meta.enabled = false;
  });

  it('is off unless Connect, Meta, the picker switch and the runtime flag are all on', async () => {
    socialConnectCapability.metaAdAccountPickerEnabled = false;
    expect((await metaAdAccountsHandler(new Request(url))).status).toBe(503);
    socialConnectCapability.metaAdAccountPickerEnabled = true;
    socialConnectCapability.platforms.meta.enabled = false;
    expect((await metaAdAccountsHandler(new Request(url))).status).toBe(503);
    socialConnectCapability.platforms.meta.enabled = true;
    vi.stubEnv('APP_CONNECT_ENABLED', 'false');
    expect((await metaAdAccountsHandler(post())).status).toBe(503);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('lists the saved accounts without tokens or ids beyond the account number', async () => {
    const response = await metaAdAccountsHandler(new Request(url));
    expect(response.status).toBe(200);
    expect(mocks.requirePermission).toHaveBeenCalledWith(expect.any(Request), [['marketing', 'marketing.connections_manage'], ['marketing', 'campaigns.view']]);
    expect(mocks.rpc).toHaveBeenCalledWith('app_meta_ad_account_choices_list');
    const body = await response.json();
    expect(body).toEqual({ managedPresent: false, accounts: [{
      id: choiceId, businessName: 'Client Developer Co', relation: 'owned', accountName: 'Riyadh launches', accountNumber: '101',
      currency: 'SAR', status: 'active', hasFundingSource: true, chosen: false, chosenHealth: null,
    }] });
    expect(JSON.stringify(body)).not.toContain('1122334455');
  });

  it('chooses only with the connection-management permission and passes the person as connected_by', async () => {
    mocks.rpc.mockResolvedValue({ data: '00000000-0000-4000-8000-000000000031', error: null });
    expect((await metaAdAccountsHandler(post())).status).toBe(200);
    expect(mocks.requirePermission).toHaveBeenCalledWith(expect.any(Request), [['marketing', 'marketing.connections_manage']]);
    expect(mocks.rpc).toHaveBeenCalledWith('app_meta_ad_account_choose', { p_choice: choiceId, p_connected_by: '00000000-0000-4000-8000-000000000010' });
    mocks.requirePermission.mockRejectedValue(new AuthError(403, 'Workspace permission required.'));
    mocks.rpc.mockClear();
    expect((await metaAdAccountsHandler(post())).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('refuses anything but a listed choice id, and maps database refusals to plain codes', async () => {
    expect((await metaAdAccountsHandler(post({ id: 'act_101' }))).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'account_not_active' } });
    const inactive = await metaAdAccountsHandler(post());
    expect(inactive.status).toBe(409);
    expect(await inactive.json()).toEqual({ error: 'account_not_active' });
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'connection reset' } });
    expect((await metaAdAccountsHandler(post())).status).toBe(503);
  });

  it('needs the paid ads module', async () => {
    const row = (key: string, entitled: boolean): ModuleRow => ({ key, kind: 'service', workspace_kind: null, name_en: key, name_ar: key, always_on: false, entitled, source: 'edition', paid_until: null, on: entitled });
    __setModuleReaderForTests(async () => [row('paid_ads', false), row('social_publishing', true)]);
    expect((await metaAdAccountsHandler(post())).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('maps every documented account_status', () => {
    expect([1, 2, 3, 7, 8, 9, 100, 101, 201, 202, 55, null].map(adAccountStatus)).toEqual(
      ['active', 'disabled', 'unsettled', 'review', 'review', 'grace', 'closing', 'closed', 'unknown', 'closed', 'unknown', 'unknown']);
  });
});

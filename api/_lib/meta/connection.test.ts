import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearMetaRegistryBinding } from '../../../src/lib/isolation/deployment.js';
import { checkMetaConnection } from './connection.js';
import type { MetaRegistryClient } from './managed.js';
import { socialConnectCapability } from '../../../src/lib/isolation/socialConnect.js';

const TOKEN = 'MANAGED-TOKEN-SENTINEL';
const business = {
  id: 'business-registry-id', account_kind: 'business', external_id: '111',
  parent_external_id: null, health: 'connected', token_expires_at: null,
};
const account = {
  id: 'account-registry-id', account_kind: 'ad_account', external_id: '222',
  parent_external_id: '111', health: 'connected', token_expires_at: null,
};
const env = {
  META_APP_ID: 'app-1', META_APP_SECRET: 'fake-app-secret', META_SYSTEM_USER_TOKEN: 'legacy-token',
  META_AD_ACCOUNT_ID: 'act_999', META_PAGE_ID: 'page-1', META_INSTAGRAM_ID: 'ig-1',
  META_INSTAGRAM_HANDLE: 'company', META_GRAPH_VERSION: 'v26.0',
} as NodeJS.ProcessEnv;

function database(rows: unknown[], token: string | null = TOKEN) {
  const query: Record<string, unknown> = {};
  query.select = vi.fn(() => query);
  query.eq = vi.fn(() => query);
  query.then = (resolve: (value: unknown) => unknown) => resolve({ data: rows, error: null });
  const rpc = vi.fn(async () => ({ data: token, error: null }));
  return { client: { from: vi.fn(() => query), rpc } as unknown as MetaRegistryClient, rpc };
}

function provider(id = 'act_222') {
  return {
    verifySystemUserToken: vi.fn(async () => true),
    getAdAccount: vi.fn(async () => ({ id, name: 'Managed account', account_status: 1 })),
    getInstagramIdentities: vi.fn(async () => [{ id: 'ig-1', username: 'company' }]),
  };
}

afterEach(() => {
  clearMetaRegistryBinding();
  vi.unstubAllEnvs();
});

describe('company-managed Meta connection', () => {
  it('uses the managed business Vault token and managed ad account instead of the legacy account', async () => {
    const { client, rpc } = database([business, account]);
    const clientFactory = vi.fn(() => provider());
    const status = await checkMetaConnection(env, clientFactory as never, client);
    expect(status).toMatchObject({ configured: true, connected: true, adAccount: { id: '222' }, pageId: 'page-1' });
    expect(rpc).toHaveBeenCalledWith('app_social_connection_token', { p_id: business.id });
    expect(clientFactory).toHaveBeenCalledWith(expect.objectContaining({ token: TOKEN, adAccountId: '222' }));
    expect(JSON.stringify(status)).not.toContain(TOKEN);
    expect(JSON.stringify(status)).not.toContain('legacy-token');
    expect(JSON.stringify(status)).not.toContain('fake-app-secret');
  });

  it.each([
    ['no managed rows', []],
    ['a discovered business without a managed ad account', [business]],
    ['a provisional business id without a managed ad account', [{ ...business, external_id: '00000000-0000-4000-8000-000000000010' }]],
  ])('preserves the old environment behavior with %s', async (_name, rows) => {
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, String(value));
    const { client } = database(rows);
    const clientFactory = vi.fn(() => provider('act_999'));
    const status = await checkMetaConnection(env, clientFactory as never, client);
    expect(status).toMatchObject({ configured: true, connected: true, adAccount: { id: '999' } });
    expect(clientFactory).toHaveBeenCalledWith(expect.objectContaining({ token: 'legacy-token', adAccountId: '999' }));
  });

  it.each([
    ['partial', [account]],
    ['ambiguous', [business, { ...business, id: 'other-business' }, account]],
    ['expired', [business, { ...account, token_expires_at: '2020-01-01T00:00:00Z' }]],
    ['unhealthy', [{ ...business, health: 'needs_reconnect' }, account]],
    ['unlinked', [business, { ...account, parent_external_id: '999' }]],
  ])('fails closed for %s managed configuration', async (_name, rows) => {
    const { client } = database(rows);
    const clientFactory = vi.fn(() => provider());
    const status = await checkMetaConnection(env, clientFactory as never, client);
    expect(status).toMatchObject({ configured: false, connected: false, reason: 'managed_unavailable' });
    expect(clientFactory).not.toHaveBeenCalled();
    expect(JSON.stringify(status)).not.toContain(TOKEN);
  });

  it('does not put a provider token or registry detail in a failed status', async () => {
    const { client } = database([business, account], null);
    const status = await checkMetaConnection(env, vi.fn() as never, client);
    expect(status.reason).toBe('managed_unavailable');
    expect(JSON.stringify(status)).not.toContain(TOKEN);
    expect(JSON.stringify(status)).not.toContain('registry-id');
  });
});

describe('client-owned Meta ad account chosen through the picker (B7)', () => {
  const clientBusiness = { ...business, id: 'client-business-row', external_id: '1122334455', mode: 'client_owned' };
  const chosen = { ...account, id: 'chosen-account-row', external_id: 'act_101', parent_external_id: '1122334455', mode: 'client_owned' };
  const page = { id: 'page-row', account_kind: 'page', external_id: '134895793791914', parent_external_id: null, health: 'connected', token_expires_at: null, mode: 'client_owned' };

  // Applies the .eq() filters, so the Wassel-managed and client-owned reads see different rows.
  function filtered(rows: Record<string, unknown>[], token: string | null = TOKEN) {
    const from = vi.fn(() => {
      const filters: [string, unknown][] = [];
      const query: Record<string, unknown> = {};
      query.select = vi.fn(() => query);
      query.eq = vi.fn((column: string, value: unknown) => { filters.push([column, value]); return query; });
      query.then = (resolve: (value: unknown) => unknown) => resolve({
        data: rows.filter(row => filters.every(([column, value]) => (row[column] ?? (column === 'platform' ? 'meta' : undefined)) === value)),
        error: null,
      });
      return query;
    });
    const rpc = vi.fn(async () => ({ data: token, error: null }));
    return { client: { from, rpc } as unknown as MetaRegistryClient, rpc };
  }

  afterEach(() => {
    socialConnectCapability.metaAdAccountPickerEnabled = false;
    socialConnectCapability.connectEnabled = false;
    socialConnectCapability.platforms.meta.enabled = false;
  });
  const pickerOn = () => {
    socialConnectCapability.connectEnabled = true;
    socialConnectCapability.platforms.meta.enabled = true;
    socialConnectCapability.metaAdAccountPickerEnabled = true;
  };

  it('runs campaigns on the chosen account with its own Vault token copy', async () => {
    pickerOn();
    const { client, rpc } = filtered([clientBusiness, chosen, page]);
    const clientFactory = vi.fn(() => provider('act_101'));
    const status = await checkMetaConnection(env, clientFactory as never, client);
    expect(status).toMatchObject({ configured: true, connected: true, adAccount: { id: '101' } });
    expect(rpc).toHaveBeenCalledWith('app_social_connection_token', { p_id: chosen.id });
    expect(clientFactory).toHaveBeenCalledWith(expect.objectContaining({ token: TOKEN, adAccountId: '101' }));
  });

  it('ignores a chosen account while the picker switch is off', async () => {
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, String(value));
    const { client } = filtered([clientBusiness, chosen]);
    const clientFactory = vi.fn(() => provider('act_999'));
    const status = await checkMetaConnection(env, clientFactory as never, client);
    expect(status).toMatchObject({ adAccount: { id: '999' } });
  });

  it('keeps a Wassel-managed account first when one is registered', async () => {
    pickerOn();
    const managedBusiness = { ...business, mode: 'wassel_managed' };
    const managedAccount = { ...account, mode: 'wassel_managed' };
    const { client } = filtered([managedBusiness, managedAccount, clientBusiness, chosen]);
    const clientFactory = vi.fn(() => provider('act_222'));
    const status = await checkMetaConnection(env, clientFactory as never, client);
    expect(status).toMatchObject({ connected: true, adAccount: { id: '222' } });
  });

  it('falls back to the old environment when the client has connected but chosen nothing', async () => {
    pickerOn();
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, String(value));
    const { client } = filtered([clientBusiness, page, { ...chosen, health: 'revoked' }]);
    const clientFactory = vi.fn(() => provider('act_999'));
    const status = await checkMetaConnection(env, clientFactory as never, client);
    expect(status).toMatchObject({ adAccount: { id: '999' } });
  });

  it.each([
    ['two chosen accounts', [clientBusiness, chosen, { ...chosen, id: 'second', external_id: 'act_102' }]],
    ['a chosen account without its login', [chosen]],
    ['a login that needs reconnecting', [{ ...clientBusiness, health: 'needs_reconnect' }, chosen]],
    ['an expired token copy', [clientBusiness, { ...chosen, token_expires_at: '2020-01-01T00:00:00Z' }]],
  ])('fails closed for %s', async (_name, rows) => {
    pickerOn();
    const { client } = filtered(rows);
    const clientFactory = vi.fn(() => provider());
    const status = await checkMetaConnection(env, clientFactory as never, client);
    expect(status).toMatchObject({ configured: false, connected: false, reason: 'managed_unavailable' });
    expect(clientFactory).not.toHaveBeenCalled();
  });
});

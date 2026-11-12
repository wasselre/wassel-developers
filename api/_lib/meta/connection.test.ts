import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearMetaRegistryBinding } from '../../../src/lib/isolation/deployment.js';
import { checkMetaConnection } from './connection.js';
import type { MetaRegistryClient } from './managed.js';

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

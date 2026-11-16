import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearMetaRegistryBinding } from '../../../src/lib/isolation/deployment.js';
import { checkMetaConnection } from './connection.js';
import { resolveMetaConnectionConfig, type MetaRegistryClient } from './managed.js';
import { socialConnectCapability } from '../../../src/lib/isolation/socialConnect.js';

let originalCapability: typeof socialConnectCapability;
beforeAll(() => {
  originalCapability = structuredClone(socialConnectCapability);
});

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
  const clientBusiness = { ...business, id: 'client-business-row', external_id: '1122334455', mode: 'client_owned', platform: 'meta' };
  const chosen = { ...account, id: 'chosen-account-row', external_id: 'act_101', parent_external_id: '1122334455', mode: 'client_owned', platform: 'meta' };
  const page = { id: 'page-row', account_kind: 'page', external_id: '134895793791914', parent_external_id: null, health: 'connected', token_expires_at: null, mode: 'client_owned', platform: 'facebook' };
  const ig = { id: 'ig-row', account_kind: 'ig_account', external_id: '17841405822304914', parent_external_id: '134895793791914', health: 'connected', token_expires_at: null, mode: 'client_owned', platform: 'instagram' };
  const identity = [{ page_connection_id: 'page-row', ig_connection_id: 'ig-row' }];
  const assets = [{ connection_id: 'page-row', kind: 'page', business_connection_id: 'client-business-row' }, { connection_id: 'ig-row', kind: 'ig_account', business_connection_id: 'client-business-row' }];

  // Applies the .eq() filters per table, so the Wassel-managed and client-owned reads see different rows.
  function filtered(connections: Record<string, unknown>[], tables: { identity?: unknown[]; assets?: unknown[] } = {}, token: string | null = TOKEN) {
    const source: Record<string, Record<string, unknown>[]> = {
      app_social_connections: connections,
      app_meta_campaign_identity: (tables.identity ?? identity) as Record<string, unknown>[],
      app_meta_login_assets: (tables.assets ?? assets) as Record<string, unknown>[],
    };
    const from = vi.fn((table: string) => {
      const filters: [string, unknown][] = [];
      const query: Record<string, unknown> = {};
      query.select = vi.fn(() => query);
      query.eq = vi.fn((column: string, value: unknown) => { filters.push([column, value]); return query; });
      query.then = (resolve: (value: unknown) => unknown) => resolve({
        data: (source[table] ?? []).filter(row => filters.every(([column, value]) => (row[column] ?? (column === 'platform' ? 'meta' : undefined)) === value)),
        error: null,
      });
      return query;
    });
    const rpc = vi.fn(async () => ({ data: token, error: null }));
    return { client: { from, rpc } as unknown as MetaRegistryClient, rpc };
  }

  beforeEach(() => {
    socialConnectCapability.metaAdAccountPickerEnabled = false;
    socialConnectCapability.connectEnabled = false;
    socialConnectCapability.platforms.meta.enabled = false;
  });
  afterEach(() => {
    Object.assign(socialConnectCapability, structuredClone(originalCapability));
  });
  const pickerOn = () => {
    vi.stubEnv('APP_CONNECT_ENABLED', 'true');
    socialConnectCapability.connectEnabled = true;
    socialConnectCapability.platforms.meta.enabled = true;
    socialConnectCapability.metaAdAccountPickerEnabled = true;
  };

  it('runs campaigns on the chosen account, Page and Instagram account, with the account\'s own Vault token copy', async () => {
    pickerOn();
    const { client, rpc } = filtered([clientBusiness, chosen, page, ig]);
    const clientFactory = vi.fn(() => ({ ...provider('act_101'), getInstagramIdentities: vi.fn(async () => [{ id: ig.external_id, username: 'client_handle' }]) }));
    const status = await checkMetaConnection(env, clientFactory as never, client);
    expect(status).toMatchObject({ configured: true, connected: true, adAccount: { id: '101' }, pageId: page.external_id, instagram: { id: ig.external_id, connected: true } });
    expect(rpc).toHaveBeenCalledWith('app_social_connection_token', { p_id: chosen.id });
    expect(clientFactory).toHaveBeenCalledWith(expect.objectContaining({ token: TOKEN, adAccountId: '101', pageId: page.external_id, instagramId: ig.external_id }));
    const resolved = await resolveMetaConnectionConfig(env, client);
    expect(resolved).toMatchObject({ kind: 'managed', mode: 'client_owned' });
  });

  it('ignores a chosen account while the picker switch is off', async () => {
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, String(value));
    const { client } = filtered([clientBusiness, chosen, page, ig]);
    const clientFactory = vi.fn(() => provider('act_999'));
    const status = await checkMetaConnection(env, clientFactory as never, client);
    expect(status).toMatchObject({ adAccount: { id: '999' } });
  });

  it('keeps a Wassel-managed account first when one is registered', async () => {
    pickerOn();
    const managedBusiness = { ...business, mode: 'wassel_managed' };
    const managedAccount = { ...account, mode: 'wassel_managed' };
    const { client } = filtered([managedBusiness, managedAccount, clientBusiness, chosen, page, ig]);
    const clientFactory = vi.fn(() => provider('act_222'));
    const status = await checkMetaConnection(env, clientFactory as never, client);
    expect(status).toMatchObject({ connected: true, adAccount: { id: '222' } });
  });

  it('ignores revoked Wassel-managed rows, as the database does (release F1)', async () => {
    pickerOn();
    const revokedBusiness = { ...business, mode: 'wassel_managed', health: 'revoked' };
    const revokedAccount = { ...account, mode: 'wassel_managed', health: 'revoked' };
    const { client } = filtered([revokedBusiness, revokedAccount, clientBusiness, chosen, page, ig]);
    const resolved = await resolveMetaConnectionConfig(env, client);
    expect(resolved).toMatchObject({ kind: 'managed', mode: 'client_owned', config: { adAccountId: '101' } });
  });

  it('never falls back to the environment account while a client Meta login is live (BW-3)', async () => {
    pickerOn();
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, String(value));
    const clientFactory = vi.fn(() => provider('act_999'));
    const nothingChosen = filtered([clientBusiness, page, ig, { ...chosen, health: 'revoked' }]);
    expect(await checkMetaConnection(env, clientFactory as never, nothingChosen.client))
      .toMatchObject({ configured: false, connected: false, reason: 'choice_required', choiceNeeded: 'ad_account' });
    const noIdentity = filtered([clientBusiness, chosen, page, ig], { identity: [] });
    expect(await checkMetaConnection(env, clientFactory as never, noIdentity.client))
      .toMatchObject({ reason: 'choice_required', choiceNeeded: 'page_and_instagram' });
    const pageFromAnotherLogin = filtered([clientBusiness, chosen, page, ig], { assets: [] });
    expect(await checkMetaConnection(env, clientFactory as never, pageFromAnotherLogin.client))
      .toMatchObject({ reason: 'choice_required', choiceNeeded: 'page_and_instagram' });
    const unlinkedInstagram = filtered([clientBusiness, chosen, page, { ...ig, parent_external_id: '999' }]);
    expect(await checkMetaConnection(env, clientFactory as never, unlinkedInstagram.client))
      .toMatchObject({ reason: 'choice_required', choiceNeeded: 'page_and_instagram' });
    expect(clientFactory).not.toHaveBeenCalled();
  });

  it('keeps the environment fallback when no client Meta login exists', async () => {
    pickerOn();
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, String(value));
    const { client } = filtered([{ ...clientBusiness, health: 'revoked' }, page]);
    const clientFactory = vi.fn(() => provider('act_999'));
    expect(await checkMetaConnection(env, clientFactory as never, client)).toMatchObject({ adAccount: { id: '999' } });
  });

  it.each([
    ['two chosen accounts', [clientBusiness, chosen, { ...chosen, id: 'second', external_id: 'act_102' }, page, ig]],
    ['a chosen account without its login', [chosen, page, ig]],
    ['a login that needs reconnecting', [{ ...clientBusiness, health: 'needs_reconnect' }, chosen, page, ig]],
    ['an expired token copy', [clientBusiness, { ...chosen, token_expires_at: '2020-01-01T00:00:00Z' }, page, ig]],
    ['a Page that needs reconnecting', [clientBusiness, chosen, { ...page, health: 'needs_reconnect' }, ig]],
  ])('fails closed for %s', async (_name, rows) => {
    pickerOn();
    const { client } = filtered(rows as Record<string, unknown>[]);
    const clientFactory = vi.fn(() => provider());
    const status = await checkMetaConnection(env, clientFactory as never, client);
    expect(status).toMatchObject({ configured: false, connected: false, reason: 'managed_unavailable' });
    expect(clientFactory).not.toHaveBeenCalled();
  });
});

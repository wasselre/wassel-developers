import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearMetaRegistryBinding } from '../../../src/lib/isolation/deployment.js';
import { guardedFetch } from '../../../src/lib/isolation/network.js';
import { guardMetaAdAccountEgress, metaAdAccountPathId, permitsMetaAdAccount } from './egress.js';
import type { MetaRegistryClient } from './managed.js';

const business = {
  id: 'business-a', account_kind: 'business', external_id: '111',
  parent_external_id: null, health: 'connected', token_expires_at: null,
};
const account = {
  id: 'account-a', account_kind: 'ad_account', external_id: '222',
  parent_external_id: '111', health: 'connected', token_expires_at: null,
};
const url = (id: string) => new URL(`https://graph.facebook.com/v25.0/act_${id}/campaigns`);

function database(rows: unknown[], permitted = true) {
  const query: Record<string, unknown> = {};
  query.select = vi.fn(() => query);
  query.eq = vi.fn(() => query);
  query.then = (resolve: (value: unknown) => unknown) => resolve({ data: rows, error: null });
  const rpc = vi.fn(async () => ({ data: permitted, error: null }));
  return { client: { from: vi.fn(() => query), rpc } as unknown as MetaRegistryClient, rpc };
}

afterEach(() => {
  clearMetaRegistryBinding();
  vi.unstubAllEnvs();
});

describe('Meta ad-account egress', () => {
  beforeEach(() => {
    vi.stubEnv('APP_CONNECT_ENABLED', 'true');
  });

  it('parses only versioned act_ paths', () => {
    expect(metaAdAccountPathId(url('123'))).toBe('123');
    expect(metaAdAccountPathId(new URL('https://graph.facebook.com/v25.0/act_/campaigns'))).toBeNull();
    expect(metaAdAccountPathId(new URL('https://graph.facebook.com/act_123/campaigns'))).toBeNull();
    expect(metaAdAccountPathId(new URL('https://example.com/v25.0/act_123'))).toBeNull();
  });

  it('allows company A\'s healthy registered account but never company B\'s', async () => {
    const { client, rpc } = database([business, account]);
    await expect(permitsMetaAdAccount(url('222'), client)).resolves.toBe(true);
    await expect(permitsMetaAdAccount(url('333'), client)).resolves.toBe(false);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('app_social_connection_permits', { p_platform: 'meta', p_external_id: '222' });
  });

  it('refuses an unhealthy or expired registered account', async () => {
    const { client } = database([business, { ...account, health: 'error' }]);
    await expect(permitsMetaAdAccount(url('222'), client)).resolves.toBe(false);
    const expired = database([business, { ...account, token_expires_at: '2020-01-01T00:00:00Z' }]);
    await expect(permitsMetaAdAccount(url('222'), expired.client)).resolves.toBe(false);
  });

  it('allows only the environment-pinned account when no managed rows exist', async () => {
    vi.stubEnv('META_AD_ACCOUNT_ID', 'act_999');
    const { client } = database([]);
    await expect(permitsMetaAdAccount(url('999'), client)).resolves.toBe(true);
    await expect(permitsMetaAdAccount(url('222'), client)).resolves.toBe(false);
  });

  it('runs outside an inner rule that would otherwise permit every origin', async () => {
    const transport = vi.fn(async () => new Response('{}'));
    const { client } = database([business, account]);
    const fetch = guardMetaAdAccountEgress(guardedFetch(transport, undefined, () => true), target => permitsMetaAdAccount(target, client));
    await expect(fetch(url('333'))).rejects.toThrow('registered managed account');
    expect(transport).not.toHaveBeenCalled();
    await expect(fetch(url('222'))).resolves.toBeInstanceOf(Response);
    expect(transport).toHaveBeenCalledTimes(1);
  });
});

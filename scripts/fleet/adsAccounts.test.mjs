import { afterEach, describe, expect, it, vi } from 'vitest';
import { runAdsAccounts } from './ads-accounts.mjs';
import {
  approvedProviderRequest, createAdsAccountPlan, executeAdsAccountPlan, planAdsAccount, planAdsAccountRemoval,
} from '../../api/_lib/ads/provisionCore.mjs';

const company = { slug: 'example', nameEn: 'Example company', ref: 'fakeexampleproject00' };
const row = (kind, id) => ({
  id: `${kind}-registry-id`, platform: 'meta', mode: 'wassel_managed', account_kind: kind,
  external_id: id, parent_external_id: kind === 'ad_account' ? 'business-1' : null,
  display_name: 'safe display name', health: 'connected', token_expires_at: null,
});

function registryClient(rows) {
  const rpc = vi.fn();
  const query = {
    eq: vi.fn(() => query),
    select: vi.fn(() => query),
  };
  query.eq.mockImplementation(() => query);
  query.select.mockImplementation(() => query);
  query.then = resolve => resolve({ data: rows, error: null });
  return { client: { from: vi.fn(() => query), rpc }, query };
}

function run({ args = ['plan', '--company', 'example', '--platform', 'meta'], env = {}, rows = [] } = {}) {
  const logs = [];
  const plan = vi.fn(createAdsAccountPlan);
  const { client } = registryClient(rows);
  const secretsFor = vi.fn(() => ({ supabaseServiceRoleKey: 'fake-service-key', token: 'TOKEN-SENTINEL' }));
  const makeClient = vi.fn(() => client);
  const execute = runAdsAccounts({
    args, env, companies: [company], secretsFor, makeClient, plan,
    log: line => logs.push(line),
  });
  return { execute, logs, plan, secretsFor, makeClient };
}

afterEach(() => vi.restoreAllMocks());

describe('fleet ads account plans', () => {
  it('prints every Meta provider object and registry write without any provider call or write', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const { execute, logs, plan, makeClient } = run();
    const [result] = await execute;
    expect(result.mode).toBe('dry-run');
    expect(result.providerOperations.map(item => item.key)).toEqual([
      'meta.child_business', 'meta.system_user', 'meta.application', 'meta.ad_account',
      'meta.assignment', 'meta.system_user_token',
    ]);
    expect(result.providerOperations.map(item => item.path)).toEqual(expect.arrayContaining([
      '/{META_PARENT_BUSINESS_ID}/owned_businesses', '/{child_business_id}/system_users',
      '/{system_user_id}/applications', '/{child_business_id}/adaccount',
      '/act_{ad_account_id}/assigned_users', '/{system_user_id}/access_tokens',
    ]));
    expect(result.registryWrites.map(item => item.kind)).toEqual(['business', 'ad_account']);
    expect(result.registryWrites.every(item => item.tokenSource.includes('Vault'))).toBe(true);
    expect(result.registryWrites.some(item => item.kind === 'system_user')).toBe(false);
    expect(plan).toHaveBeenCalledWith(expect.objectContaining({ slug: 'example', platform: 'meta', action: 'plan' }));
    expect(fetch).not.toHaveBeenCalled();
    expect(makeClient.mock.results[0].value.rpc).not.toHaveBeenCalled();
    expect(logs.join('\n')).toContain('"mode": "dry-run"');
  });

  it('is idempotent when complete registry rows already exist', async () => {
    const rows = [row('business', 'business-1'), row('ad_account', 'act_123')];
    const { execute, logs } = run({ rows });
    const [first] = await execute;
    const second = await planAdsAccount({ slug: 'example', platform: 'meta', rows });
    expect(first.providerOperations).toEqual([]);
    expect(first.registryWrites).toEqual([]);
    expect(second).toEqual(first);
    expect(logs.join('\n')).toContain('no operations or writes');
  });

  it.each([
    ['tiktok', '/open_api/v1.3/bc/advertiser/create/', 'ad_account'],
    ['snapchat', '/v1/organizations/{SNAPCHAT_ORGANIZATION_ID}/adaccounts', 'ad_account'],
    ['google_ads', '/v26/customers/{GOOGLE_ADS_MANAGER_CUSTOMER_ID}:createCustomerClient', 'customer'],
    ['linkedin', '/rest/adAccounts', 'ad_account'],
  ])('plans the documented %s account', async (platform, path, kind) => {
    const { execute } = run({ args: ['plan', '--company', 'example', '--platform', platform] });
    const [result] = await execute;
    expect(result.providerOperations[0].path).toBe(path);
    expect(result.registryWrites[0].kind).toBe(kind);
  });

  it('plans TikTok ad accounts with industry_id, not the industry field TikTok retires on 1 Feb 2027', () => {
    const result = planAdsAccount({ slug: 'example', platform: 'tiktok', rows: [] });
    const fields = result.providerOperations[0].fields;
    expect(fields.some(field => field.startsWith('customer_info.industry_id'))).toBe(true);
    expect(fields).not.toContain('customer_info.industry');
    expect(result.requirements.some(item => item.startsWith('TIKTOK_CUSTOMER_INDUSTRY_ID'))).toBe(true);
    expect(result.requirements).not.toContain('TIKTOK_CUSTOMER_INDUSTRY');
  });

  it('keeps the X production creation spec gap closed', () => {
    const result = planAdsAccount({ slug: 'example', platform: 'x', rows: [] });
    expect(result.providerOperations[0]).toMatchObject({ method: 'UNAVAILABLE', path: null });
    expect(() => approvedProviderRequest({ platform: 'x', path: '/invented', token: 'fake', body: {} })).toThrow('SPEC GAP');
  });

  it('refuses execution before credentials unless the environment opt-in is present, then requires the owner', async () => {
    await expect(run({ args: ['apply', '--company', 'example', '--execute'] }).execute).rejects.toThrow('ADS_ACCOUNTS_EXECUTE=yes');
    const attempted = run({ args: ['apply', '--company', 'example', '--execute'], env: { ADS_ACCOUNTS_EXECUTE: 'yes' } });
    await expect(attempted.execute).rejects.toThrow('owner approval required: Phase 0 approvals not in place');
    expect(attempted.secretsFor).not.toHaveBeenCalled();
    expect(attempted.makeClient).not.toHaveBeenCalled();
    expect(attempted.logs).toEqual([]);
  });

  it('never emits tokens or raw registry fields', async () => {
    const rows = [{ ...row('business', 'business-1'), token_secret_name: 'TOKEN-SENTINEL' }];
    const { execute, logs } = run({ env: { META_PARENT_SYSTEM_USER_TOKEN: 'TOKEN-SENTINEL' }, rows });
    const [result] = await execute;
    expect(JSON.stringify(result)).not.toContain('TOKEN-SENTINEL');
    expect(logs.join('\n')).not.toContain('TOKEN-SENTINEL');
    expect(logs.join('\n')).not.toContain('fake-service-key');
    expect(JSON.stringify(result)).not.toContain('token_secret_name');
  });

  it('plans provider offboarding and registry disconnects only for removal', async () => {
    const rows = [row('business', 'business-1'), row('ad_account', 'act_123')];
    const result = planAdsAccountRemoval({ slug: 'example', platform: 'meta', rows });
    expect(result.providerOperations.map(item => item.method)).toEqual(['DELETE', 'DELETE']);
    expect(result.registryWrites.every(item => item.action === 'disconnect')).toBe(true);
    expect(result.registryWrites.some(item => item.action === 'upsert')).toBe(false);
    expect(result.summary).toContain('Removal is plan-only');
  });

  it('does not recreate a recorded Meta child business in a partial plan', async () => {
    const { execute } = run({ rows: [row('business', 'business-1')] });
    const [result] = await execute;
    expect(result.providerOperations.some(item => item.key === 'meta.child_business')).toBe(false);
    expect(result.registryWrites.map(item => item.kind)).toEqual(['ad_account']);
  });

  it('keeps the real-call executor behind both refusals before preparation or fetch', async () => {
    const prepare = vi.fn();
    const fetchImpl = vi.fn();
    await expect(executeAdsAccountPlan({ env: {}, prepare, fetchImpl })).rejects.toThrow('ADS_ACCOUNTS_EXECUTE=yes');
    await expect(executeAdsAccountPlan({ env: { ADS_ACCOUNTS_EXECUTE: 'yes' }, prepare, fetchImpl })).rejects.toThrow('owner approval required: Phase 0 approvals not in place');
    expect(prepare).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('requires a single valid company and rejects unknown platforms', async () => {
    await expect(run({ args: ['plan', '--platform', 'meta'] }).execute).rejects.toThrow('--company is required');
    await expect(run({ args: ['plan', '--company', 'example', '--platform', 'other'] }).execute).rejects.toThrow('--platform');
  });
});

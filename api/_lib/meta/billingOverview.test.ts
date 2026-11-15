import { describe, expect, it, vi } from 'vitest';
import { MetaApiError, type MetaConfig } from '../marketing/metaMarketingApi';
import { ACCOUNT_BILLING_FIELDS, ACCOUNT_BILLING_FIELDS_WITHOUT_DETAILS } from '../../../src/lib/isolation/metaBilling';
import { metaBillingOverview, type BillingOverviewDependencies } from './billingOverview';
import type { ResolvedMetaConfig } from './managed';

const on = { overviewEnabled: true, paymentDialogEnabled: false, metaClientFeeEnabled: false };
const env = { APP_META_BILLING_ENABLED: 'true' };
const config: MetaConfig = { appId: '1', appSecret: 's', token: 't', adAccountId: '1234567890', pageId: null, instagramId: null, graphVersion: 'v26.0' } as MetaConfig;
const clientOwned: ResolvedMetaConfig = { kind: 'managed', config, mode: 'client_owned' };

function database(campaigns: unknown[] = [], totals: unknown[] = [], extra: Record<string, unknown[]> = {}) {
  const calls: Array<{ table: string; filters: unknown[][] }> = [];
  const from = vi.fn((table: string) => {
    const entry = { table, filters: [] as unknown[][] };
    calls.push(entry);
    const chain: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'order', 'limit', 'in', 'or']) {
      chain[name] = (...args: unknown[]) => { entry.filters.push([name, ...args]); return chain; };
    }
    chain.then = (resolve: (value: unknown) => void) => resolve({ data: extra[table] ?? (table === 'app_meta_objects' ? campaigns : totals), error: null });
    return chain;
  });
  return { client: { from, rpc: vi.fn() } as unknown as BillingOverviewDependencies['client'], calls, from };
}

const overview = (deps: Partial<BillingOverviewDependencies>) => metaBillingOverview({ env, capability: on, now: () => new Date('2026-11-15T12:00:00Z'), ...deps });

describe('Meta billing overview (B23)', () => {
  it('is off without a registry read or a Graph call', async () => {
    const resolve = vi.fn();
    const readAccount = vi.fn();
    await expect(metaBillingOverview({ env, resolve, readAccount })).resolves.toEqual({ state: 'off' });
    await expect(metaBillingOverview({ env: {}, capability: on, resolve, readAccount })).resolves.toEqual({ state: 'off' });
    expect(resolve).not.toHaveBeenCalled();
    expect(readAccount).not.toHaveBeenCalled();
  });

  it('says what is missing before reading Meta', async () => {
    const readAccount = vi.fn();
    const { client } = database();
    await expect(overview({ client, readAccount, resolve: async () => ({ kind: 'choice_required', need: 'ad_account' }) })).resolves.toEqual({ state: 'choice_required', need: 'ad_account' });
    await expect(overview({ client, readAccount, resolve: async () => ({ kind: 'legacy', config, mode: 'wassel_managed' }) })).resolves.toEqual({ state: 'not_client_owned' });
    await expect(overview({ client, readAccount, resolve: async () => ({ kind: 'managed', config, mode: 'wassel_managed' }) })).resolves.toEqual({ state: 'not_client_owned' });
    await expect(overview({ client, readAccount, resolve: async () => ({ kind: 'managed_unavailable' }) })).resolves.toEqual({ state: 'unavailable', reason: 'reconnect' });
    await expect(overview({ client, readAccount, resolve: async () => { throw new Error('down'); } })).resolves.toEqual({ state: 'unavailable', reason: 'reconnect' });
    expect(readAccount).not.toHaveBeenCalled();
  });

  it('reads the account money, payment state and active campaigns of the chosen account', async () => {
    const { client, calls } = database(
      [{ meta_id: '120200000000001', name: 'حملة', daily_budget: null, lifetime_budget: 3000, effective_status: 'ACTIVE' }],
      [{ meta_id: '120200000000001', spend: '812.40', fetched_at: '2026-11-15T09:30:00Z' }],
    );
    const readAccount = vi.fn(async () => ({ currency: 'SAR', amount_spent: '123456', spend_cap: '0', balance: '2500', account_status: 1, funding_source: '6012345678', funding_source_details: { id: '6012345678', type: 1, display_string: 'Visa *1234' } }));
    const result = await overview({ client, readAccount, resolve: async () => clientOwned });
    expect(readAccount).toHaveBeenCalledWith(config, ACCOUNT_BILLING_FIELDS);
    expect(result).toEqual({
      state: 'ok',
      account: { id: 'act_1234567890', currency: 'SAR', amountSpent: 1234.56, spendCap: null, balance: 25, accountStatus: 1, disableReason: null },
      payment: 'has_payment_method', paymentLabel: 'Visa *1234',
      campaigns: [{ metaId: '120200000000001', name: 'حملة', dailyBudget: null, lifetimeBudget: 3000, spend: 812.4 }],
      readAt: '2026-11-15T12:00:00.000Z',
      spendReadAt: '2026-11-15T09:30:00.000Z',
      feeOnSpend: false,
    });
    expect(calls[0]?.filters).toContainEqual(['eq', 'ad_account_id', 'act_1234567890']);
    expect(calls[0]?.filters).toContainEqual(['eq', 'effective_status', 'ACTIVE']);
  });

  it('says none when Meta answers with neither funding field', async () => {
    const { client } = database();
    const result = await overview({ client, resolve: async () => clientOwned, readAccount: async () => ({ currency: 'SAR', amount_spent: '0', spend_cap: '500000', account_status: 1 }) });
    expect(result).toMatchObject({ state: 'ok', payment: 'none', account: { spendCap: 5000 }, campaigns: [], spendReadAt: null });
    const withFee = await overview({ client, capability: { ...on, metaClientFeeEnabled: true }, env: { ...env, APP_META_CLIENT_FEE_ENABLED: 'true' },
      resolve: async () => clientOwned, readAccount: async () => ({ currency: 'SAR', account_status: 2, disable_reason: 3 }) });
    expect(withFee).toMatchObject({ state: 'ok', payment: 'unknown', paymentNote: 'account_closed', feeOnSpend: true, account: { accountStatus: 2, disableReason: 3 } });
  });

  it('retries once without the details when the MANAGE task is missing, and then says unknown', async () => {
    const { client } = database([], [], {
      app_social_connections: [{ display_name: 'Client Developer Co', connected_by: '00000000-0000-4000-8000-000000000001', health: 'connected' }],
      users: [{ name_ar: 'سارة', name_en: 'Sara' }],
    });
    const readAccount = vi.fn()
      .mockRejectedValueOnce(new MetaApiError('Permissions error', 200, null, 'OAuthException', null, 400, {}))
      .mockResolvedValueOnce({ currency: 'SAR', account_status: 1 });
    const result = await overview({ client, readAccount, resolve: async () => clientOwned });
    expect(readAccount.mock.calls.map(call => call[1])).toEqual([ACCOUNT_BILLING_FIELDS, ACCOUNT_BILLING_FIELDS_WITHOUT_DETAILS]);
    expect(result).toMatchObject({ state: 'ok', payment: 'unknown', paymentNote: 'manage_task_missing',
      connection: { name: 'Client Developer Co', connectedBy: { ar: 'سارة', en: 'Sara' } } });
  });

  it('asks to reconnect on an expired token and reports other Meta failures plainly', async () => {
    const { client } = database();
    await expect(overview({ client, resolve: async () => clientOwned, readAccount: async () => { throw new MetaApiError('expired', 190, null, null, null, 400, {}); } }))
      .resolves.toEqual({ state: 'unavailable', reason: 'reconnect' });
    await expect(overview({ client, resolve: async () => clientOwned, readAccount: async () => { throw new Error('network'); } }))
      .resolves.toEqual({ state: 'unavailable', reason: 'meta' });
    await expect(overview({ client, resolve: async () => clientOwned, readAccount: async () => ({ account_status: 1 }) }))
      .resolves.toEqual({ state: 'unavailable', reason: 'meta' });
  });
});

import { describe, expect, it, vi } from 'vitest';
import { spendingProtectionView } from './operator';
import { fakeDb } from '../adRoutes/fakes';
import { googleBillingService } from '../googleAds/billingLink';
import { linkedinBillingService } from '../linkedinAds/billingAdmin';
const manager = '1234567890', customer = '2222222222', payments = '1234-5678-9012-3456';
const row = { customer_id: customer, manager_id: manager, manager_link_id: '11', link_status: 'active', billing_status: 'approved', billing_setup_id: '22', billing_start_date_time: '2026-11-01 00:00:00', payments_account: `customers/${customer}/paymentsAccounts/${payments}`, removal_confirmed_at: null };
describe('payer account operations after client erasure', () => {
  it('lists historical financial accounts without any social identity or campaign choice', async () => {
    const f = fakeDb({ app_google_ads_billing_links: [{ ...row }, { ...row, customer_id: '3333333333', billing_status: 'stop_requested' }], app_ads_monitor_accounts: [] });
    expect((await spendingProtectionView(f.db, 'google_ads')).accounts.map(account => account.id)).toEqual([customer, '3333333333']);
    expect(f.calls.some(call => call.table === 'app_social_connections')).toBe(false);
  });
  it('checks a known historical Google payer with the manager token and confirms expiry without a client grant', async () => {
    const f = fakeDb({ app_google_ads_billing_links: [{ ...row }] });
    const transport = vi.fn(async request => ({ status: 200, body: request.url.includes(`/customers/${manager}/`) ? { results: [{ customerClientLink: { clientCustomer: `customers/${customer}`, managerLinkId: '11', status: 'ACTIVE' } }] } : { results: [] } }));
    const service = googleBillingService(f.db, 'actor', { enabled: () => true, targetCustomer: customer, env: { APP_GOOGLE_ADS_MANAGER_ID: manager, APP_GOOGLE_ADS_PAYMENTS_ACCOUNT_ID: payments }, token: async () => 'independent-manager', permit: async () => true, transport });
    const actual = await service.recheck(true);
    expect(actual.removal_confirmed_at).toBeTruthy(); expect(transport).toHaveBeenCalledTimes(2);
    expect(transport.mock.calls.every(([request]) => request.token === 'independent-manager')).toBe(true);
  });
  it('retains a Google stop before a provider outage and refuses unknown historical accounts', async () => {
    const f = fakeDb({ app_google_ads_billing_links: [{ ...row }] });
    const transport = vi.fn(async () => { throw new Error('offline'); });
    const options = { enabled: () => true, targetCustomer: customer, env: { APP_GOOGLE_ADS_MANAGER_ID: manager, APP_GOOGLE_ADS_PAYMENTS_ACCOUNT_ID: payments }, token: async () => 'independent-manager', permit: async () => true, transport, pauseOutsideCampaigns: async () => [] };
    // The tiny fake need not support campaign enumeration to prove that the preceding stop is durable.
    await expect(googleBillingService(f.db, 'actor', options).stop()).rejects.toBeTruthy();
    expect(f.tables.app_google_ads_billing_links![0]!.billing_status).toBe('stop_requested');
    await expect(googleBillingService(f.db, 'actor', { ...options, targetCustomer: '9999999999' }).recheck(true)).rejects.toHaveProperty('code', 'customer_not_connected');
  });
  it('uses LinkedIn independent billing-admin access for the selected historical account', async () => {
    const f = fakeDb({}, { app_linkedin_ads_billing_admin_record: args => ({ ad_account_id: args.p_ad_account, status: args.p_status, serving_statuses: args.p_serving, last_read: args.p_status }) });
    const chosen = vi.fn(), token = vi.fn(), resolveWasselAccount = vi.fn(async id => ({ externalId: id, token: 'independent-billing-admin', mode: 'client_owned' as const, wassel: true }));
    const transport = vi.fn(async request => ({ status: 200, body: request.url.includes('/adAccountUsers?') ? { elements: [{ account: `urn:li:sponsoredAccount:${customer}`, user: 'urn:li:person:operator', role: 'ACCOUNT_BILLING_ADMIN' }] } : { id: Number(customer), servingStatuses: ['RUNNABLE'] } }));
    const service = linkedinBillingService(f.db, 'actor', { guideEnabled: () => true, wasselPerson: () => 'urn:li:person:operator', chosen, token, resolveWasselAccount, wasselPermit: async () => true, transport });
    expect(await service.check(customer)).toMatchObject({ ad_account_id: customer, status: 'wassel' });
    expect(chosen).not.toHaveBeenCalled(); expect(token).not.toHaveBeenCalled(); expect(resolveWasselAccount).toHaveBeenCalledWith(customer);
    expect(transport.mock.calls.every(([request]) => request.token === 'independent-billing-admin')).toBe(true);
  });
});

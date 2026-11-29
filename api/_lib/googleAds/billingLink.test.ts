import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { registryGoogleAccount, type GoogleTransportRequest } from '../ads/adapters/google.js';
import {
  billingSetupQuery, googleBillingService, managerLinkQuery, mapBillingStatus, mapLinkStatus,
  parseManagerLinkId, selectBillingSetup, selectPaymentsAccount, type BillingLinkRow,
} from './billingLink.js';
import { chosenGoogleCustomer } from './account.js';
import { GoogleOutsideSpendError, type OutsideSpendEvent } from './outsideSpend.js';
import type { ManagerPauseResult } from './managerPause.js';

vi.mock('../ads/adapters/google.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../ads/adapters/google.js')>();
  return { ...actual, registryGoogleAccount: vi.fn() };
});
vi.mock('./account.js', () => ({
  chosenGoogleCustomer: vi.fn(),
  requireChosenGoogleCustomer: (value: unknown) => value,
}));

const MANAGER = '1234567890';
const CLIENT = '123456789012';
const PAYMENTS = '1234-5678-9012-3456';
const RESOURCE = `customers/${CLIENT}/paymentsAccounts/${PAYMENTS}`;
const NOW = Date.parse('2026-11-16T12:00:00Z');
const CURRENT_SCHEDULE = { startDateTime: '2026-11-16 00:00:00', endDateTime: null, endTimeType: 'FOREVER' };
const env = { APP_GOOGLE_ADS_MANAGER_ID: MANAGER, APP_GOOGLE_ADS_PAYMENTS_ACCOUNT_ID: PAYMENTS };
const chosen = {
  connectionId: 'customer-row', customerId: CLIENT, displayName: 'Synthetic client', currency: 'SAR', connected: true,
  manager: false, readable: true, mode: 'client_owned' as const,
};

function fixture(campaignObjects: { external_id: string; status?: string }[] = [{ external_id: '42' }]) {
  let row: BillingLinkRow | null = null;
  let linkResults: Record<string, unknown>[] = [];
  let billingResults: Record<string, unknown>[] = [];
  let inviteRefused = false;
  const objectUpdates: { patch: Record<string, unknown>; filters: Record<string, unknown> }[] = [];
  const upsert = vi.fn(async (value: BillingLinkRow) => { row = { ...value }; return { error: null }; });
  const from = vi.fn((table: string) => {
    if (table === 'app_google_ads_billing_links') return { upsert };
    if (table === 'app_ad_platform_objects') {
      const builder: Record<string, unknown> = {};
      builder.select = vi.fn(() => builder);
      builder.eq = vi.fn(() => builder);
      builder.not = vi.fn(() => builder);
      builder.in = vi.fn(() => builder);
      builder.update = vi.fn((patch: Record<string, unknown>) => { objectUpdates.push({ patch, filters: builder }); return builder; });
      builder.then = (resolve: (value: unknown) => unknown) => resolve({ data: campaignObjects, error: null });
      return builder;
    }
    throw new Error(`Unexpected table ${table}`);
  });
  const rpc = vi.fn((name: string) => {
    if (name !== 'app_google_ads_billing_link_state') throw new Error(`Unexpected RPC ${name}`);
    return { maybeSingle: async () => ({ data: row, error: null }) };
  });
  const db = { from, rpc } as unknown as SupabaseClient;
  const transport = vi.fn(async (request: GoogleTransportRequest) => {
    const path = new URL(request.url).pathname;
    if (path.endsWith('/customerClientLinks:mutate')) {
      if (inviteRefused) {
        linkResults = [{ customerClientLink: { clientCustomer: `customers/${CLIENT}`, managerLinkId: '7788', status: 'PENDING' } }];
        return { status: 400, body: { error: { message: 'documented fake: existing link' } } };
      }
      return { status: 200, body: { result: { resourceName: `customers/${MANAGER}/customerClientLinks/${CLIENT}~7788` } } };
    }
    if (path.endsWith('/customerManagerLinks:mutate')) {
      linkResults = [{ customerClientLink: { clientCustomer: `customers/${CLIENT}`, managerLinkId: '7788', status: 'ACTIVE' } }];
      return { status: 200, body: { results: [{ resourceName: `customers/${CLIENT}/customerManagerLinks/${MANAGER}~7788` }] } };
    }
    if (path.endsWith('/paymentsAccounts')) {
      return { status: 200, body: { paymentsAccounts: [{ resourceName: RESOURCE, paymentsAccountId: PAYMENTS, name: 'Synthetic SAR profile', currencyCode: 'SAR', paymentsProfileId: '123456789012', payingManagerCustomer: `customers/${MANAGER}` }] } };
    }
    if (path.endsWith('/billingSetups:mutate')) {
      billingResults = [{ billingSetup: { id: '8899', status: 'PENDING', paymentsAccount: RESOURCE } }];
      return { status: 200, body: { result: { resourceName: `customers/${CLIENT}/billingSetups/8899` } } };
    }
    if (path === `/v26/customers/${MANAGER}/googleAds:search`) return { status: 200, body: { results: linkResults } };
    if (path === `/v26/customers/${CLIENT}/googleAds:search`) return { status: 200, body: { results: billingResults } };
    throw new Error(`Unexpected fake path ${path}`);
  });
  const permit = vi.fn(async () => true);
  const protection = { on: true };
  const runningCheck = vi.fn(async () => {});
  const pauseCampaigns = vi.fn(async (_customerId: string, _externalIds: string[]): Promise<ManagerPauseResult[] | void> => {});
  const pauseOutsideCampaigns = vi.fn(async (_customerId: string): Promise<OutsideSpendEvent[]> => []);
  const service = googleBillingService(db, 'actor', { enabled: () => true, protectionEnabled: () => protection.on, env, transport, token: async () => 'synthetic-manager-token', permit, runningCheck, pauseCampaigns, pauseOutsideCampaigns, now: () => NOW });
  return {
    db, from, rpc, upsert, transport, permit, runningCheck, pauseCampaigns, pauseOutsideCampaigns, service, objectUpdates,
    setLink: (status: string) => { linkResults = [{ customerClientLink: { clientCustomer: `customers/${CLIENT}`, managerLinkId: '7788', status } }]; },
    setBilling: (status: string, paymentsAccount = RESOURCE, schedule: Record<string, unknown> = {}) => {
      billingResults = [{ billingSetup: { id: '8899', status, paymentsAccount, ...CURRENT_SCHEDULE, ...schedule } }];
    },
    refuseInvite: () => { inviteRefused = true; },
    protection,
  };
}

beforeEach(() => {
  vi.mocked(chosenGoogleCustomer).mockReset();
  vi.mocked(chosenGoogleCustomer).mockResolvedValue(chosen);
  vi.mocked(registryGoogleAccount).mockReset();
  vi.mocked(registryGoogleAccount).mockResolvedValue({ externalId: CLIENT, token: 'synthetic-client-token', mode: 'client_owned' });
});

describe('Google manager and payments contracts', () => {
  it('parses only the documented manager-link resource and maps only known statuses', () => {
    expect(parseManagerLinkId(`customers/${MANAGER}/customerClientLinks/${CLIENT}~7788`, MANAGER, CLIENT)).toBe('7788');
    for (const invalid of [`customers/${MANAGER}/customerClientLinks/${CLIENT}~abc`, `customers/${MANAGER}/customerClientLinks/${CLIENT}`, `customers/${CLIENT}/customerClientLinks/${CLIENT}~7788`]) {
      expect(() => parseManagerLinkId(invalid, MANAGER, CLIENT)).toThrow();
    }
    expect(mapLinkStatus('ACTIVE')).toEqual({ status: 'active', detail: null });
    expect(mapLinkStatus('UNKNOWN')).toMatchObject({ status: 'failed', detail: expect.stringContaining('UNKNOWN') });
    expect(mapBillingStatus('APPROVED_HELD')).toEqual({ status: 'approved_held', detail: null });
    expect(mapBillingStatus('CANCELLED')).toEqual({ status: 'cancelled', detail: null });
  });

  it('selects exactly the configured SAR payments account owned by the manager', () => {
    const account = { resourceName: RESOURCE, paymentsAccountId: PAYMENTS, payingManagerCustomer: `customers/${MANAGER}`, currencyCode: 'SAR' };
    expect(selectPaymentsAccount({ paymentsAccounts: [{ ...account, currencyCode: 'USD' }, account] }, CLIENT, MANAGER, env)).toBe(RESOURCE);
    for (const wrong of [
      { ...account, paymentsAccountId: '9999-9999-9999-9999' },
      { ...account, payingManagerCustomer: 'customers/9999999999' },
      { ...account, currencyCode: 'USD' },
    ]) expect(() => selectPaymentsAccount({ paymentsAccounts: [wrong] }, CLIENT, MANAGER, env)).toThrow('payments_account_missing');
  });

  it('invites as the manager, accepts as the client, and becomes active only after readback', async () => {
    const f = fixture();
    await expect(f.service.link()).resolves.toMatchObject({ link_status: 'active', manager_link_id: '7788' });
    expect(f.transport).toHaveBeenCalledTimes(6);
    const invite = f.transport.mock.calls[2]![0];
    expect(invite).toMatchObject({
      url: `https://googleads.googleapis.com/v26/customers/${MANAGER}/customerClientLinks:mutate`, method: 'POST',
      token: 'synthetic-manager-token', loginCustomerId: MANAGER,
      body: { operation: { create: { clientCustomer: `customers/${CLIENT}`, status: 'PENDING' } } },
    });
    const accept = f.transport.mock.calls[3]![0];
    expect(accept).toMatchObject({
      url: `https://googleads.googleapis.com/v26/customers/${CLIENT}/customerManagerLinks:mutate`, method: 'POST',
      token: 'synthetic-client-token', loginCustomerId: CLIENT,
      body: { operations: [{ updateMask: 'status', update: { resourceName: `customers/${CLIENT}/customerManagerLinks/${MANAGER}~7788`, status: 'ACTIVE' } }] },
    });
    expect(f.transport.mock.calls[0]![0].body).toEqual({ query: managerLinkQuery(CLIENT) });
    expect(f.transport.mock.calls[1]![0].body).toEqual({ query: billingSetupQuery });
    expect(f.permit).toHaveBeenCalledWith(expect.any(URL), 'POST', CLIENT);
  });

  it('rechecks an already-existing link instead of inviting a second time', async () => {
    const f = fixture();
    f.refuseInvite();
    await expect(f.service.link()).resolves.toMatchObject({ link_status: 'active', manager_link_id: '7788' });
    expect(f.transport.mock.calls.filter(call => call[0].url.endsWith('/customerClientLinks:mutate'))).toHaveLength(1);
    expect(f.transport.mock.calls.filter(call => call[0].url.endsWith('/customerManagerLinks:mutate'))).toHaveLength(1);
  });

  it('checks for other running campaigns before listing payments or creating a setup', async () => {
    const f = fixture();
    f.setLink('ACTIVE');
    await expect(f.service.setup()).resolves.toMatchObject({ link_status: 'active', billing_status: 'pending', payments_account: RESOURCE });
    expect(f.runningCheck).toHaveBeenCalledWith(f.db, 'actor', CLIENT, expect.objectContaining({ transport: f.transport }));
    const list = f.transport.mock.calls[2]![0];
    expect(list).toMatchObject({ url: `https://googleads.googleapis.com/v26/customers/${CLIENT}/paymentsAccounts`, method: 'GET', token: 'synthetic-manager-token', loginCustomerId: MANAGER });
    expect(list.body).toBeUndefined();
    const setup = f.transport.mock.calls[3]![0];
    expect(setup).toMatchObject({
      url: `https://googleads.googleapis.com/v26/customers/${CLIENT}/billingSetups:mutate`, method: 'POST', loginCustomerId: MANAGER,
      body: { operation: { create: { paymentsAccount: RESOURCE, startTimeType: 'NOW' } } },
    });
    expect(setup.body).not.toHaveProperty('operation.create.paymentsAccountInfo');
  });

  it('refuses to make Wassel the payer while the spend watcher is off, before any Google call', async () => {
    const f = fixture();
    f.setLink('ACTIVE');
    f.protection.on = false;
    await expect(f.service.setup()).rejects.toMatchObject({ status: 409, code: 'spending_protection_unavailable' });
    expect(f.transport).not.toHaveBeenCalled();
    expect(f.runningCheck).not.toHaveBeenCalled();
    expect(f.upsert).not.toHaveBeenCalled();
    f.protection.on = true;
    await expect(f.service.setup()).resolves.toMatchObject({ billing_status: 'pending' });
  });

  it('refuses setup with running-campaign names before payments or billing mutation', async () => {
    const f = fixture();
    f.setLink('ACTIVE');
    f.runningCheck.mockRejectedValueOnce(new GoogleOutsideSpendError(409, 'other_campaigns_running', { campaigns: ['Direct campaign'] }));
    await expect(f.service.setup()).rejects.toMatchObject({ status: 409, code: 'other_campaigns_running', extra: { campaigns: ['Direct campaign'] } });
    expect(f.transport.mock.calls.some(call => call[0].url.endsWith('/paymentsAccounts'))).toBe(false);
    expect(f.transport.mock.calls.some(call => call[0].url.endsWith('/billingSetups:mutate'))).toBe(false);
  });

  it('requires a live APPROVED setup and persists its billing start for the outside-spend window', async () => {
    const f = fixture();
    f.setLink('ACTIVE');
    f.setBilling('APPROVED');
    await expect(f.service.requirePayer()).resolves.toMatchObject({ wassel_payer: true, billing_status: 'approved', billing_start_date_time: CURRENT_SCHEDULE.startDateTime });
    expect(f.transport.mock.calls[0]![0]).toMatchObject({ loginCustomerId: MANAGER, body: { query: managerLinkQuery(CLIENT) } });
    expect(f.transport.mock.calls[1]![0]).toMatchObject({ loginCustomerId: MANAGER, body: { query: billingSetupQuery } });
    expect(f.upsert.mock.lastCall?.[0]).toMatchObject({ billing_start_date_time: CURRENT_SCHEDULE.startDateTime });
    expect(billingSetupQuery).toBe('SELECT billing_setup.id, billing_setup.status, billing_setup.payments_account, billing_setup.start_date_time, billing_setup.end_date_time, billing_setup.end_time_type FROM billing_setup');
    f.setBilling('APPROVED', `customers/${CLIENT}/paymentsAccounts/9999-9999-9999-9999`);
    await expect(f.service.recheck()).resolves.toMatchObject({
      wassel_payer: false, billing_status: 'none', billing_setup_id: null, payments_account: null,
      detail: 'The account is billed to another payments account.',
    });
    await expect(f.service.requirePayer()).rejects.toMatchObject({ status: 409, code: 'wassel_not_payer' });
  });

  it('accepts only an approved Wassel setup whose Riyadh start and end window includes now', async () => {
    const f = fixture();
    f.setLink('ACTIVE');
    f.setBilling('APPROVED', RESOURCE, { startDateTime: '2026-11-16 15:00:01' });
    await expect(f.service.recheck()).resolves.toMatchObject({ wassel_payer: false, billing_status: 'none' });
    await expect(f.service.requirePayer()).rejects.toMatchObject({ code: 'wassel_not_payer' });

    f.setBilling('APPROVED', RESOURCE, { endTimeType: null, endDateTime: '2026-11-16 15:00:00' });
    await expect(f.service.requirePayer()).rejects.toMatchObject({ code: 'wassel_not_payer' });
    f.setBilling('APPROVED', RESOURCE, { endTimeType: null, endDateTime: '2026-11-16 15:00:01' });
    await expect(f.service.requirePayer()).resolves.toMatchObject({ wassel_payer: true, billing_status: 'approved' });

    f.setBilling('APPROVED', RESOURCE, { startDateTime: null });
    await expect(f.service.requirePayer()).rejects.toMatchObject({ code: 'wassel_not_payer' });
  });

  it('selects only configured setups, preferring a current approved one over pending setups', () => {
    const legacy = { billingSetup: { id: '1100', status: 'APPROVED', paymentsAccount: `customers/${CLIENT}/paymentsAccounts/9999-9999-9999-9999` } };
    const pending = { billingSetup: { id: '8899', status: 'PENDING', paymentsAccount: RESOURCE } };
    const approved = { billingSetup: { id: '9900', status: 'APPROVED', paymentsAccount: RESOURCE, ...CURRENT_SCHEDULE } };
    expect(selectBillingSetup({ results: [legacy] }, CLIENT, env)).toBeUndefined();
    expect(selectBillingSetup({ results: [legacy, pending] }, CLIENT, env)).toEqual(pending.billingSetup);
    expect(selectBillingSetup({ results: [legacy, pending, approved] }, CLIENT, env)).toEqual(approved.billingSetup);
  });

  it('saves PAUSED for Wassel campaigns whose manager pause Google confirmed, and only those', async () => {
    const f = fixture([{ external_id: '42', status: 'ENABLED' }, { external_id: '43', status: 'ENABLED' }]);
    f.setLink('ACTIVE');
    f.setBilling('PENDING');
    f.pauseCampaigns.mockResolvedValueOnce([{ externalId: '42', state: 'confirmed' }, { externalId: '43', state: 'unknown' }]);
    await expect(f.service.stop()).rejects.toMatchObject({ code: 'pause_unconfirmed' });
    expect(f.objectUpdates).toHaveLength(1);
    expect(f.objectUpdates[0]!.patch).toEqual({ status: 'PAUSED' });
    const filters = f.objectUpdates[0]!.filters as { eq: ReturnType<typeof vi.fn>; in: ReturnType<typeof vi.fn> };
    expect(filters.eq).toHaveBeenCalledWith('status', 'ENABLED');
    expect(filters.in).toHaveBeenCalledWith('external_id', ['42']);
  });

  it('pauses all Wassel campaigns before removing a pending billing setup', async () => {
    const f = fixture();
    f.setLink('ACTIVE');
    f.setBilling('PENDING');
    await expect(f.service.stop()).resolves.toMatchObject({ billing_status: 'cancelled' });
    expect(f.pauseCampaigns).toHaveBeenCalledWith(CLIENT, ['42']);
    expect(f.pauseOutsideCampaigns).toHaveBeenCalledWith(CLIENT);
    const removeIndex = f.transport.mock.calls.findIndex(call => call[0].url.endsWith('/billingSetups:mutate'));
    const remove = f.transport.mock.calls[removeIndex]?.[0];
    expect(remove).toMatchObject({
      url: `https://googleads.googleapis.com/v26/customers/${CLIENT}/billingSetups:mutate`, method: 'POST',
      token: 'synthetic-manager-token', loginCustomerId: MANAGER,
      body: { operation: { remove: `customers/${CLIENT}/billingSetups/8899` } },
    });
    expect(f.pauseCampaigns.mock.invocationCallOrder[0]).toBeLessThan(f.transport.mock.invocationCallOrder[removeIndex]!);
  });

  it('removes an APPROVED setup whose start is still in the future', async () => {
    const f = fixture();
    f.setLink('ACTIVE');
    f.setBilling('APPROVED', RESOURCE, { startDateTime: '2026-11-17 00:00:00' });
    await expect(f.service.stop()).resolves.toMatchObject({ billing_status: 'cancelled' });
    const remove = f.transport.mock.calls.find(call => call[0].url.endsWith('/billingSetups:mutate'))?.[0];
    expect(remove?.body).toEqual({ operation: { remove: `customers/${CLIENT}/billingSetups/8899` } });
  });

  it('keeps stop_requested, attempts outside campaigns and reports every unconfirmed pause without touching billing again', async () => {
    const f = fixture([{ external_id: '41', status: 'ENABLED' }, { external_id: '42', status: 'PAUSED' }]);
    f.setLink('ACTIVE');
    f.setBilling('PENDING');
    f.pauseCampaigns.mockResolvedValueOnce([
      { externalId: '41', state: 'unknown', detail: 'documented fake unclear pause' },
      { externalId: '42', state: 'confirmed' },
    ]);
    f.pauseOutsideCampaigns.mockResolvedValueOnce([{
      customer_id: CLIENT, campaign_id: '99', campaign_name: 'Direct campaign', cost_micros: '0',
      window_from: '2026-10-18', window_to: '2026-11-16', clears_on: '2026-11-16', paused: false,
      detail: 'Manager pause was not confirmed.',
    }]);
    await expect(f.service.stop()).rejects.toMatchObject({
      status: 409, code: 'pause_unconfirmed', extra: {
        hold_kept: true,
        campaigns: [
          { external_id: '41', name: '41', source: 'wassel' },
          { external_id: '99', name: 'Direct campaign', source: 'outside' },
        ],
      },
    });
    expect(f.pauseCampaigns).toHaveBeenCalledWith(CLIENT, ['41', '42']);
    expect(f.pauseOutsideCampaigns).toHaveBeenCalledWith(CLIENT);
    expect(f.upsert).toHaveBeenLastCalledWith(expect.objectContaining({ billing_status: 'stop_requested' }), { onConflict: 'customer_id' });
    expect(f.transport.mock.calls.filter(call => call[0].body?.query === billingSetupQuery)).toHaveLength(1);
    expect(f.transport.mock.calls.some(call => call[0].url.endsWith('/billingSetups:mutate'))).toBe(false);
  });

  it('skips ended, removed and ending campaigns but still pauses outside campaigns', async () => {
    const f = fixture([
      { external_id: '40', status: 'ENDED' }, { external_id: '41', status: 'REMOVED' }, { external_id: '42', status: 'ending' },
    ]);
    f.setLink('ACTIVE');
    f.setBilling('PENDING');
    await expect(f.service.stop()).resolves.toMatchObject({ billing_status: 'cancelled' });
    expect(f.pauseCampaigns).not.toHaveBeenCalled();
    expect(f.pauseOutsideCampaigns).toHaveBeenCalledWith(CLIENT);
  });

  it('reports unconfirmed pause ids even when the outside campaign read also fails', async () => {
    const f = fixture();
    f.setLink('ACTIVE');
    f.setBilling('PENDING');
    f.pauseCampaigns.mockResolvedValueOnce([{ externalId: '42', state: 'unknown' }]);
    f.pauseOutsideCampaigns.mockRejectedValueOnce(new Error('documented fake outside read failure'));
    await expect(f.service.stop()).rejects.toMatchObject({
      code: 'pause_unconfirmed', extra: { campaigns: [{ external_id: '42', name: '42', source: 'wassel' }] },
    });
    expect(f.upsert).toHaveBeenLastCalledWith(expect.objectContaining({ billing_status: 'stop_requested' }), { onConflict: 'customer_id' });
    expect(f.transport.mock.calls.some(call => call[0].url.endsWith('/billingSetups:mutate'))).toBe(false);
  });

  it('records a sticky stop for an active APPROVED setup without inventing an API termination', async () => {
    const f = fixture();
    f.setLink('ACTIVE');
    f.setBilling('APPROVED');
    await expect(f.service.stop()).resolves.toMatchObject({ billing_status: 'stop_requested', detail: expect.stringContaining('Google Ads billing settings') });
    expect(f.transport.mock.calls.some(call => call[0].url.endsWith('/billingSetups:mutate'))).toBe(false);
    await expect(f.service.requirePayer()).rejects.toMatchObject({ status: 409, code: 'billing_stop_requested' });
    await expect(f.service.setup()).rejects.toMatchObject({ status: 409, code: 'billing_stop_requested' });
  });

  it('can record an active-approved stop after the client connection is revoked', async () => {
    const f = fixture();
    vi.mocked(chosenGoogleCustomer).mockResolvedValue({ ...chosen, connected: false });
    f.setLink('ACTIVE');
    f.setBilling('APPROVED');
    await expect(f.service.stop()).resolves.toMatchObject({ billing_status: 'stop_requested' });
    expect(f.pauseCampaigns).toHaveBeenCalledWith(CLIENT, ['42']);
    expect(f.transport.mock.calls.some(call => call[0].url.endsWith('/billingSetups:mutate'))).toBe(false);
  });

  it('reports disabled without reading a customer, database or transport', async () => {
    const f = fixture();
    const service = googleBillingService(f.db, 'actor', { enabled: () => false, env, transport: f.transport });
    await expect(service.view()).resolves.toEqual({ enabled: false });
    await expect(service.current()).resolves.toBeNull();
    expect(chosenGoogleCustomer).not.toHaveBeenCalled();
    expect(f.from).not.toHaveBeenCalled();
    expect(f.rpc).not.toHaveBeenCalled();
    expect(f.transport).not.toHaveBeenCalled();
  });
});

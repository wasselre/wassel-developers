import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { GoogleAccount, GoogleTransportRequest } from '../ads/adapters/google.js';
import { billingSetupQuery } from './billingLink.js';
import { GoogleClientBillingError, requireClientBilling, wasselBillingStarted } from './clientBilling.js';

const CUSTOMER = '1234567890';
const WASSEL_ACCOUNT = `customers/${CUSTOMER}/paymentsAccounts/9999-8888-7777-6666`;
const OWN_ACCOUNT = `customers/${CUSTOMER}/paymentsAccounts/1111-2222-3333-4444`;
// 2026-11-29 09:00:00 in Riyadh.
const NOW = Date.parse('2026-11-29T06:00:00Z');
const env = { APP_GOOGLE_ADS_PAYMENTS_ACCOUNT_ID: '9999-8888-7777-6666' } as NodeJS.ProcessEnv;

function database(link: Record<string, unknown> | null = null, error: unknown = null) {
  const eq = vi.fn(() => ({ maybeSingle: vi.fn(async () => ({ data: link, error })) }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  return { db: { from } as unknown as SupabaseClient, from, eq };
}

const setup = (patch: Record<string, unknown> = {}) => ({
  billingSetup: { id: '555', status: 'APPROVED', paymentsAccount: OWN_ACCOUNT, startDateTime: '2026-11-01 00:00:00', endTimeType: 'FOREVER', ...patch },
});

function fixture({ results = [setup()], status = 200, body, account }: {
  results?: unknown[]; status?: number; body?: unknown; account?: GoogleAccount;
} = {}) {
  const resolveAccount = vi.fn(async (): Promise<GoogleAccount> => account ?? { externalId: CUSTOMER, token: 'synthetic-client-token', mode: 'client_owned' });
  const transport = vi.fn(async (_request: GoogleTransportRequest) => ({ status, body: body === undefined ? { results } : body }));
  const permit = vi.fn(async () => true);
  return { resolveAccount, transport, permit, options: { resolveAccount, transport, permit, env, now: () => NOW } };
}

describe("Customer pays Google: the customer's own billing check", () => {
  it("reads billing_setup with the customer's own sign-in and no manager login-customer-id", async () => {
    const d = database();
    const f = fixture();
    await expect(requireClientBilling(d.db, 'actor', CUSTOMER, f.options)).resolves.toEqual({
      billing_setup_id: '555', payments_account: OWN_ACCOUNT, start_date_time: '2026-11-01 00:00:00',
    });
    expect(f.resolveAccount).toHaveBeenCalledWith(CUSTOMER, { db: d.db, actorId: 'actor' });
    expect(f.permit).toHaveBeenCalledWith(new URL(`https://googleads.googleapis.com/v26/customers/${CUSTOMER}/googleAds:search`), 'POST', CUSTOMER);
    const request = f.transport.mock.calls[0]![0];
    expect(request).toEqual({
      url: `https://googleads.googleapis.com/v26/customers/${CUSTOMER}/googleAds:search`, method: 'POST',
      token: 'synthetic-client-token', body: { query: billingSetupQuery },
    });
    expect(request.loginCustomerId).toBeUndefined();
    expect(request.managerId).toBeUndefined();
  });

  it('accepts a current setup with an end date still ahead', async () => {
    const f = fixture({ results: [setup({ endTimeType: undefined, endDateTime: '2026-12-31 23:59:59' })] });
    await expect(requireClientBilling(database().db, 'actor', CUSTOMER, f.options)).resolves.toMatchObject({ billing_setup_id: '555' });
  });

  it.each([
    ['no billing setup', []],
    ['only a pending setup', [setup({ status: 'PENDING' })]],
    ['an approved setup that has not started', [setup({ startDateTime: '2026-12-01 00:00:00' })]],
    ['an approved setup that has ended', [setup({ endTimeType: undefined, endDateTime: '2026-11-20 00:00:00' })]],
    ['a cancelled setup', [setup({ status: 'CANCELLED' })]],
    ['an approved-held setup', [setup({ status: 'APPROVED_HELD' })]],
    ['a setup with no numeric id', [setup({ id: 'x' })]],
  ])('refuses client_billing_missing for %s', async (_name, results) => {
    const f = fixture({ results });
    const refusal = await requireClientBilling(database().db, 'actor', CUSTOMER, f.options).catch(error => error);
    expect(refusal).toBeInstanceOf(GoogleClientBillingError);
    expect(refusal).toMatchObject({ status: 409, code: 'client_billing_missing' });
  });

  it("refuses wassel_billing_active when Google shows Wassel's payments account paying now", async () => {
    const f = fixture({ results: [setup({ paymentsAccount: WASSEL_ACCOUNT }), setup({ id: '556' })] });
    await expect(requireClientBilling(database().db, 'actor', CUSTOMER, f.options)).rejects.toMatchObject({ status: 409, code: 'wassel_billing_active' });
  });

  it("refuses wassel_billing_active from Wassel's own record before calling Google, until the removal is confirmed", async () => {
    for (const billing_status of ['pending', 'approved_held', 'approved', 'stop_requested', 'failed']) {
      const f = fixture();
      await expect(requireClientBilling(database({ billing_status, removal_confirmed_at: null }).db, 'actor', CUSTOMER, f.options))
        .rejects.toMatchObject({ code: 'wassel_billing_active' });
      expect(f.resolveAccount).not.toHaveBeenCalled();
      expect(f.transport).not.toHaveBeenCalled();
    }
    for (const link of [{ billing_status: 'approved', removal_confirmed_at: '2026-11-20T00:00:00Z' }, { billing_status: 'cancelled', removal_confirmed_at: null }, { billing_status: 'none' }]) {
      await expect(requireClientBilling(database(link).db, 'actor', CUSTOMER, fixture().options)).resolves.toMatchObject({ billing_setup_id: '555' });
    }
  });

  it('refuses customer_not_connected without a Google call when only a manager login could open the account', async () => {
    const failing = fixture();
    failing.resolveAccount.mockRejectedValueOnce(new Error('The Google Ads customer needs reconnection.'));
    await expect(requireClientBilling(database().db, 'actor', CUSTOMER, failing.options)).rejects.toMatchObject({ status: 409, code: 'customer_not_connected' });
    expect(failing.transport).not.toHaveBeenCalled();
    for (const account of [
      { externalId: CUSTOMER, token: 'manager-token', mode: 'client_owned' as const, managerFallback: true, managerId: '9525123282' },
      { externalId: CUSTOMER, token: 'managed-token', mode: 'wassel_managed' as const, managerId: '9525123282' },
      { externalId: '1111111111', token: 'other-token', mode: 'client_owned' as const },
    ]) {
      const f = fixture({ account: account as GoogleAccount });
      await expect(requireClientBilling(database().db, 'actor', CUSTOMER, f.options)).rejects.toMatchObject({ code: 'customer_not_connected' });
      expect(f.transport).not.toHaveBeenCalled();
    }
    await expect(requireClientBilling(database().db, 'actor', '123-456-7890', fixture().options)).rejects.toMatchObject({ code: 'customer_not_connected' });
  });

  it('asks to try again, not to reconnect, when the sign-in renewal is only temporarily unavailable', async () => {
    const f = fixture();
    f.resolveAccount.mockRejectedValueOnce(new Error('Google could not be reached; this will be retried.'));
    await expect(requireClientBilling(database().db, 'actor', CUSTOMER, f.options)).rejects.toMatchObject({ status: 503, code: 'client_billing_unavailable' });
    expect(f.transport).not.toHaveBeenCalled();
  });

  it('refuses egress_refused when the reviewed permit says no, and sends nothing', async () => {
    const f = fixture();
    f.permit.mockResolvedValueOnce(false);
    await expect(requireClientBilling(database().db, 'actor', CUSTOMER, f.options)).rejects.toMatchObject({ status: 503, code: 'egress_refused' });
    expect(f.transport).not.toHaveBeenCalled();
  });

  it('refuses client_billing_unavailable when Google cannot be read clearly', async () => {
    const thrown = fixture();
    thrown.transport.mockRejectedValueOnce(new Error('socket closed'));
    for (const f of [thrown, fixture({ status: 403, body: { error: { code: 403 } } }), fixture({ status: 200, body: null }), fixture({ status: 200, body: { error: { message: 'x' } } })]) {
      await expect(requireClientBilling(database().db, 'actor', CUSTOMER, f.options)).rejects.toMatchObject({ status: 503, code: 'client_billing_unavailable' });
    }
  });

  it("refuses billing_link_unavailable when Wassel's own record cannot be read", async () => {
    await expect(wasselBillingStarted(database(null, { message: 'down' }).db, CUSTOMER)).rejects.toMatchObject({ status: 503, code: 'billing_link_unavailable' });
    await expect(wasselBillingStarted(database(null).db, CUSTOMER)).resolves.toBe(false);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const PAYMENT_ID = '11111111-1111-4111-8111-111111111111';
const INVOICE_ID = '22222222-2222-4222-8222-222222222222';
const state = vi.hoisted(() => ({
  enabled: true,
  permitted: true,
  payment: null as any,
  creditCount: 0,
  updates: [] as any[],
  jwtRpc: vi.fn(),
  serviceRpc: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock('../isolation.js', () => ({ isolatedHandler: (handler: unknown) => handler }));
vi.mock('../../../src/lib/isolation/billing.js', async (original) => {
  const actual = await original<typeof import('../../../src/lib/isolation/billing.js')>();
  const capability = { ...actual.billingCapability, walletEnabled: true, subscriptionsEnabled: true, cardTopupsEnabled: true };
  return { ...actual, billingCapability: capability, billingPathEnabled: (path: string) => state.enabled && actual.billingPathEnabled(path, capability) };
});
vi.mock('../../../src/lib/isolation/deployment.js', async (original) => {
  const actual = await original<typeof import('../../../src/lib/isolation/deployment.js')>();
  return { ...actual, deploymentOrigin: () => 'https://app.invalid' };
});
vi.mock('../auth.js', async (original) => {
  const actual = await original<typeof import('../auth.js')>();
  return { ...actual, withAuth: async (_req: Request, handler: (user: { userId: string; email: string }) => Promise<Response>) => {
    try { return await handler({ userId: 'synthetic-user', email: 'person@example.invalid' }); } catch (error) {
      return error instanceof actual.AuthError ? actual.jsonError(error.status, error.message) : actual.jsonError(500, String(error));
    }
  } };
});
vi.mock('../workspaceAccess.js', async () => {
  const { AuthError } = await import('../auth.js');
  return { requirePermission: async (_req: Request, needs: Array<[string, string]>) => {
    expect(needs.some(([, key]) => key === 'billing.pay' || key === 'billing.view')).toBe(true);
    if (!state.permitted) throw new AuthError(403, 'Workspace permission required.');
  } };
});
vi.mock('../files.js', () => ({ getJwtClient: () => ({ rpc: state.jwtRpc }) }));
vi.mock('../supabaseServer.js', () => ({
  getServiceSupabase: () => ({
    from: (table: string) => {
      expect(table).toBe('app_wallet_payments');
      return {
        select: () => ({
          eq: (column: string, value: string) => ({
            maybeSingle: async () => ({
              data: state.payment && (column === 'id' ? state.payment.id === value : state.payment.provider_ref === value) ? { ...state.payment } : null,
              error: null,
            }),
          }),
        }),
        update: (values: unknown) => {
          const filters: Array<[string, string]> = [];
          const query = {
            eq: (column: string, value: string) => {
              filters.push([column, value]);
              return query;
            },
            then: (onFulfilled: (value: { error: null }) => unknown, onRejected?: (reason: unknown) => unknown) => {
              state.updates.push({ values, column: filters[0][0], value: filters[0][1] });
              if (state.payment && filters.every(([column, value]) => state.payment[column] === value)) Object.assign(state.payment, values);
              return Promise.resolve({ error: null }).then(onFulfilled, onRejected);
            },
          };
          return query;
        },
      };
    },
    rpc: state.serviceRpc,
  }),
}));

const { default: pay } = await import('../../billing/pay');
const { default: confirm } = await import('../../billing/confirm');
const { default: webhook } = await import('../../billing/moyasar-webhook');

vi.stubGlobal('fetch', state.fetch);

const paidInvoice = (amount = 11500, paymentAmount = amount) => ({
  id: INVOICE_ID,
  status: 'paid',
  url: 'https://pay.moyasar.com/invoice/synthetic',
  amount,
  currency: 'SAR',
  payments: [{ id: 'synthetic-paid-payment', status: 'paid', amount: paymentAmount }],
});
const providerResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const postPay = () => pay(new Request('https://app.invalid/api/billing/pay', {
  method: 'POST', headers: { Authorization: 'Bearer synthetic' }, body: JSON.stringify({ amount_sar: 100 }),
}));
const getConfirm = (method = 'GET') => confirm(new Request(`https://app.invalid/api/billing/confirm?payment=${PAYMENT_ID}`, {
  method, headers: { Authorization: 'Bearer synthetic' }, ...(method === 'POST' ? { body: JSON.stringify({}) } : {}),
}));
const postWebhook = (token = 'synthetic-webhook-token') => webhook(new Request(`https://app.invalid/api/billing/moyasar-webhook?token=${encodeURIComponent(token)}`, {
  method: 'POST', body: JSON.stringify({
    id: INVOICE_ID,
    status: 'paid',
    amount: 1,
    metadata: { payment_id: PAYMENT_ID, purpose: 'wallet_topup' },
  }),
}));

beforeEach(() => {
  vi.stubEnv('APP_BILLING_ENABLED', 'true');
  vi.stubEnv('APP_MOYASAR_SECRET_KEY', 'sk_test_synthetic');
  vi.stubEnv('APP_MOYASAR_WEBHOOK_TOKEN', 'synthetic-webhook-token');
  vi.stubEnv('APP_MOYASAR_LIVE_OK', 'false');
  state.enabled = true;
  state.permitted = true;
  state.creditCount = 0;
  state.updates = [];
  state.payment = {
    id: PAYMENT_ID,
    status: 'started',
    net_sar: '100.00',
    vat_sar: '15.00',
    gross_sar: '115.00',
    method: 'card',
    provider_ref: INVOICE_ID,
    paid_at: null,
  };
  state.jwtRpc.mockReset();
  state.jwtRpc.mockResolvedValue({ data: { id: PAYMENT_ID, payment_id: PAYMENT_ID, purpose: 'wallet_topup', amount_halalas: 11500, currency: 'SAR' }, error: null });
  state.serviceRpc.mockReset();
  state.serviceRpc.mockImplementation(async (name: string, args: unknown) => {
    expect(name).toBe('app_wallet_payment_paid');
    const already = state.payment.status === 'paid';
    if (!already) {
      state.creditCount += 1;
      state.payment.status = 'paid';
      state.payment.paid_at = '2026-11-11T12:00:00Z';
      state.payment.provider_ref = (args as { p_provider_ref: string }).p_provider_ref;
    }
    return { data: { ok: true, already, args }, error: null };
  });
  state.fetch.mockReset();
});

afterEach(() => vi.unstubAllEnvs());

describe('wallet card top-up routes', () => {
  it('answers 503 for every payment route while its capability is off', async () => {
    state.enabled = false;
    expect((await postPay()).status).toBe(503);
    expect((await getConfirm()).status).toBe(503);
    expect((await postWebhook()).status).toBe(503);
    expect(state.fetch).not.toHaveBeenCalled();
    expect(state.jwtRpc).not.toHaveBeenCalled();
  });

  it('answers 403 to a person without billing.pay and opens no payment', async () => {
    state.permitted = false;
    expect((await postPay()).status).toBe(403);
    expect(state.jwtRpc).not.toHaveBeenCalled();
    expect(state.fetch).not.toHaveBeenCalled();
  });

  it('starts under the caller JWT and creates a one-day gross-SAR invoice on this origin', async () => {
    state.fetch.mockResolvedValue(providerResponse({ ...paidInvoice(), status: 'initiated', payments: [] }, 201));
    const response = await postPay();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ payment_id: PAYMENT_ID, url: 'https://pay.moyasar.com/invoice/synthetic' });
    expect(state.jwtRpc).toHaveBeenCalledWith('app_wallet_topup_start', { p_amount_sar: 100 });
    const [url, init] = state.fetch.mock.calls[0];
    expect(url).toBe('https://api.moyasar.com/v1/invoices');
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({
      amount: 11500,
      currency: 'SAR',
      description: 'شحن المحفظة · Wallet top-up',
      success_url: `https://app.invalid/settings/plan?payment=${PAYMENT_ID}`,
      back_url: 'https://app.invalid/settings/plan',
      metadata: { payment_id: PAYMENT_ID, purpose: 'wallet_topup' },
    });
    expect(new URL(body.callback_url).searchParams.get('token')).toBe('synthetic-webhook-token');
    expect(Date.parse(body.expired_at) - Date.now()).toBeGreaterThan(23 * 60 * 60 * 1000);
    expect(state.updates).toEqual([{ values: { provider_ref: INVOICE_ID }, column: 'id', value: PAYMENT_ID }]);
  });

  it('refuses a live Moyasar key without the separate live approval', async () => {
    vi.stubEnv('APP_MOYASAR_SECRET_KEY', 'sk_live_synthetic');
    const response = await postPay();
    expect(response.status).toBe(503);
    expect(await response.text()).toContain('APP_MOYASAR_LIVE_OK');
    expect(state.jwtRpc).not.toHaveBeenCalled();
    expect(state.fetch).not.toHaveBeenCalled();
  });

  it('answers 503 without a webhook token before starting a payment or trusting a callback', async () => {
    vi.stubEnv('APP_MOYASAR_WEBHOOK_TOKEN', '');
    const payResponse = await postPay();
    expect(payResponse.status).toBe(503);
    expect(await payResponse.text()).toContain('APP_MOYASAR_WEBHOOK_TOKEN');
    expect(state.jwtRpc).not.toHaveBeenCalled();
    expect(state.fetch).not.toHaveBeenCalled();

    const webhookResponse = await postWebhook();
    expect(webhookResponse.status).toBe(503);
    expect(await webhookResponse.text()).toContain('APP_MOYASAR_WEBHOOK_TOKEN');
    expect(state.serviceRpc).not.toHaveBeenCalled();
    expect(state.fetch).not.toHaveBeenCalled();
  });

  it('returns a clear conflict when the wallet is not active for top-ups', async () => {
    state.jwtRpc.mockResolvedValue({ data: { ok: false, reason: 'wallet_not_active' }, error: null });
    const response = await postPay();
    expect(response.status).toBe(409);
    expect(await response.text()).toContain('wallet_not_active');
    expect(state.fetch).not.toHaveBeenCalled();
    expect(state.updates).toEqual([]);
  });

  it('does not credit an invoice or paid payment whose amount differs from the gross', async () => {
    state.fetch.mockResolvedValue(providerResponse(paidInvoice(11500, 11499)));
    const response = await getConfirm();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ payment_id: PAYMENT_ID, status: 'started' });
    expect(state.serviceRpc).not.toHaveBeenCalled();
    expect(state.creditCount).toBe(0);
  });

  it('credits once when confirm, the webhook, and another confirm all arrive', async () => {
    state.fetch.mockResolvedValue(providerResponse(paidInvoice()));
    const confirmed = await getConfirm();
    expect(confirmed.status).toBe(200);
    expect(await confirmed.json()).toMatchObject({ status: 'paid' });
    expect(state.serviceRpc).toHaveBeenCalledWith('app_wallet_payment_paid', {
      p_payment_id: PAYMENT_ID,
      p_paid_halalas: 11500,
      p_provider_ref: 'synthetic-paid-payment',
    });
    expect(state.payment.provider_ref).toBe('synthetic-paid-payment');
    const repeatedWebhook = await postWebhook();
    expect(repeatedWebhook.status).toBe(200);
    expect(await repeatedWebhook.json()).toMatchObject({ status: 'paid' });
    expect((await getConfirm('POST')).status).toBe(200);
    expect(state.creditCount).toBe(1);
    // Credited once; the dispute evidence is kept once, from the same read-back (docs/payments-disputes.md).
    expect(state.serviceRpc.mock.calls.filter(([name]) => name === 'app_wallet_payment_paid')).toHaveLength(1);
    expect(state.serviceRpc.mock.calls.filter(([name]) => name === 'app_payment_evidence_capture')).toHaveLength(1);
    expect(state.serviceRpc).toHaveBeenCalledWith('app_payment_evidence_capture', { p_kind: 'wallet_topup', p_payment_id: PAYMENT_ID,
      p_provider: { invoice_id: INVOICE_ID, amount: 11500 } });
    expect(state.fetch).toHaveBeenCalledTimes(1);
  });

  it('still credits once a payment expired just after the cutoff when Moyasar says it was paid (RV-14)', async () => {
    state.payment.status = 'expired';
    state.fetch.mockResolvedValue(providerResponse(paidInvoice()));
    const confirmed = await getConfirm();
    expect(confirmed.status).toBe(200);
    expect(await confirmed.json()).toMatchObject({ status: 'paid' });
    expect(state.creditCount).toBe(1);
    expect((await postWebhook()).status).toBe(200);
    expect(state.creditCount).toBe(1);
  });

  it('does not read back an expired payment that never got an invoice', async () => {
    state.payment.status = 'expired';
    state.payment.provider_ref = null as unknown as string;
    const confirmed = await getConfirm();
    expect(await confirmed.json()).toMatchObject({ status: 'expired' });
    expect(state.fetch).not.toHaveBeenCalled();
    expect(state.creditCount).toBe(0);
  });

  it('rejects a bad webhook token and treats every body money field as untrusted', async () => {
    const response = await postWebhook('wrong-token');
    expect(response.status).toBe(401);
    expect(state.fetch).not.toHaveBeenCalled();
    expect(state.serviceRpc).not.toHaveBeenCalled();
    expect(state.creditCount).toBe(0);
  });

  it('requires billing.pay or billing.view to confirm a payment', async () => {
    state.permitted = false;
    expect((await getConfirm()).status).toBe(403);
    expect(state.fetch).not.toHaveBeenCalled();
  });
});

describe('wallet terminal invoices', () => {
  it.each(['failed', 'expired'])('records a fetched %s invoice without crediting it', async (status) => {
    state.fetch.mockResolvedValue(providerResponse({ ...paidInvoice(), status, payments: [] }));
    const response = await getConfirm();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ payment_id: PAYMENT_ID, status: 'failed' });
    expect(state.serviceRpc).not.toHaveBeenCalled();
    expect(state.creditCount).toBe(0);
    expect(state.updates).toEqual([{
      values: { status: 'failed', failed_reason: `Moyasar invoice ${status}` },
      column: 'id',
      value: PAYMENT_ID,
    }]);
  });
});

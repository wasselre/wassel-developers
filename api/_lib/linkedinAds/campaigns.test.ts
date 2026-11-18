import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { LinkedinAdsAdapter } from '../ads/adapters/linkedin.js';
import { activateLinkedinCampaign, endLinkedinCampaign, LinkedinCampaignError, recheckLinkedinCampaign } from './campaigns.js';
import { LinkedinBillingError, billingAdminFrom } from './billingAdmin.js';
import { LinkedinOutsideSpendError, checkLinkedinOutsideSpend, outsideWindow } from './outsideSpend.js';
import type { LinkedinRequest, LinkedinResponse } from './transport.js';

const ACCOUNT = '516986977';
const REF = '00000000-0000-4000-8000-000000000001';
const object = {
  external_id: '360035215', parent: ACCOUNT, campaign_ref: REF, status: 'PAUSED', lifetime_budget: 1000,
  currency: 'SAR', ends_at: '2099-01-01T00:00:00.000Z', request_key: 'linkedin:ref:campaign',
};

function database({ status = 'PAUSED', hold = { id: 'hold-1', external_campaign_id: '360035215', opened_at: '2026-11-10T00:00:00Z', status: 'open', amount_settled: 0 } as Record<string, unknown> | null,
  own = ['360035215'], wasselSince = '2026-11-01T00:00:00Z' } = {}) {
  let objectStatus = status;
  const upserts: { table: string; value: unknown }[] = [];
  const from = vi.fn((table: string) => {
    const builder: Record<string, unknown> = {};
    const result = (single: boolean) => {
      if (table === 'app_linkedin_ads_campaign_account') return { data: { connection_id: 'login-row', ad_account_id: ACCOUNT, name: 'Synthetic', currency: 'SAR', account_status: 'ACTIVE', account_type: 'BUSINESS', test: false, member_role: 'ACCOUNT_MANAGER' }, error: null };
      if (table === 'app_social_connections') return { data: { id: 'login-row', health: 'connected', scopes: ['rw_ads', 'r_ads_reporting'], mode: 'client_owned', token_expires_at: null }, error: null };
      if (table === 'app_ad_platform_objects') return { data: single ? { ...object, status: objectStatus } : own.map(id => ({ external_id: id })), error: null };
      if (table === 'app_ad_holds') return { data: hold, error: null };
      if (table === 'app_linkedin_ads_billing_admin') return { data: { wassel_since: wasselSince }, error: null };
      throw new Error(`Unexpected table ${table}`);
    };
    for (const method of ['select', 'eq', 'is', 'not', 'in', 'order', 'gte', 'lte']) builder[method] = vi.fn(() => builder);
    builder.limit = vi.fn(async () => result(false));
    builder.maybeSingle = vi.fn(async () => result(true));
    builder.single = vi.fn(async () => result(true));
    builder.update = vi.fn((value: Record<string, unknown>) => { if (typeof value.status === 'string') objectStatus = value.status; return builder; });
    builder.upsert = vi.fn(async (value: unknown) => { upserts.push({ table, value }); return { error: null }; });
    builder.then = (resolve: (value: unknown) => unknown) => resolve(result(false));
    return builder;
  });
  return { db: { from, rpc: vi.fn(async () => ({ data: null, error: null })) } as unknown as SupabaseClient, upserts, status: () => objectStatus };
}

function fixture(state: Parameters<typeof database>[0] = {}) {
  const events: string[] = [];
  const d = database(state);
  const adapter = {
    platform: 'linkedin',
    changeStatus: vi.fn(async () => { events.push('enable'); return { state: 'confirmed', status: 'ENABLED' }; }),
    readStatus: vi.fn(async () => ({ state: 'confirmed', status: 'PAUSED' })),
    pause: vi.fn(async () => { events.push('pause'); return { state: 'confirmed', status: 'PAUSED' }; }),
    readSpend: vi.fn(async () => []),
  } as unknown as LinkedinAdsAdapter;
  const options = {
    protection: async () => undefined,
    enabled: () => true,
    adapter,
    feeEnabled: () => true,
    readFee: vi.fn(async () => { events.push('fee'); return { accepted: true, fee_pct: 15 } as never; }),
    payerEnabled: () => true,
    requireBillingAdmin: vi.fn(async () => { events.push('billing_admin'); }),
    outsideCheck: vi.fn(async () => { events.push('outside'); return []; }),
    beforeActivate: vi.fn(async (_db: unknown, input: { lifetimeBudgetSar: number; payer?: string; platform: string }) => {
      events.push(`hold:${input.platform}:${input.payer}:${input.lifetimeBudgetSar}`);
      return { ok: true as const, holdId: 'hold-1', amountHeld: 1150, required: true, mode: 'wallet' };
    }),
    cancelHold: vi.fn(async () => { events.push('cancel'); return { ok: true }; }),
    requestEarlyClose: vi.fn(async () => ({ ok: true })),
    settle: vi.fn(async () => []),
    close: vi.fn(async () => []),
    now: () => Date.parse('2026-11-17T12:00:00Z'),
  };
  return { ...d, events, adapter, options };
}

describe('LinkedIn turn-on', () => {
  it('checks fee, billing admin, account and outside spend, then holds budget x (1 + fee) as Wassel-paid, then turns on', async () => {
    const f = fixture();
    await expect(activateLinkedinCampaign(f.db, 'user-1', '360035215', f.options as never)).resolves.toMatchObject({ state: 'confirmed', hold: { amount_held: 1150 } });
    expect(f.events).toEqual(['fee', 'billing_admin', 'outside', 'hold:linkedin:wassel:1000', 'enable']);
  });

  it('refuses without the fee notice switch or acceptance and holds nothing', async () => {
    const off = fixture();
    await expect(activateLinkedinCampaign(off.db, 'u', '360035215', { ...off.options, feeEnabled: () => false } as never)).rejects.toMatchObject({ code: 'fee_notice_required' });
    const unaccepted = fixture();
    unaccepted.options.readFee = vi.fn(async () => ({ accepted: false }) as never);
    await expect(activateLinkedinCampaign(unaccepted.db, 'u', '360035215', unaccepted.options as never)).rejects.toMatchObject({ code: 'fee_notice_required' });
    expect([...off.events, ...unaccepted.events].some(event => event.startsWith('hold'))).toBe(false);
  });

  it('refuses while Wassel billing is off or Wassel is not billing admin', async () => {
    const off = fixture();
    await expect(activateLinkedinCampaign(off.db, 'u', '360035215', { ...off.options, payerEnabled: () => false } as never)).rejects.toMatchObject({ code: 'wassel_not_billing_admin' });
    const notAdmin = fixture();
    notAdmin.options.requireBillingAdmin = vi.fn(async () => { throw new LinkedinBillingError(409, 'wassel_not_billing_admin'); });
    await expect(activateLinkedinCampaign(notAdmin.db, 'u', '360035215', notAdmin.options as never)).rejects.toMatchObject({ code: 'wassel_not_billing_admin' });
    expect(notAdmin.events.some(event => event.startsWith('hold'))).toBe(false);
  });

  it('outside spend blocks before any hold', async () => {
    const f = fixture();
    f.options.outsideCheck = vi.fn(async () => { throw new LinkedinOutsideSpendError(409, 'outside_spend'); });
    await expect(activateLinkedinCampaign(f.db, 'u', '360035215', f.options as never)).rejects.toMatchObject({ code: 'outside_spend' });
    expect(f.events.some(event => event.startsWith('hold'))).toBe(false);
  });

  it('a refused turn-on releases the hold; an unclear one keeps it', async () => {
    const refused = fixture();
    (refused.adapter.changeStatus as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ state: 'failed' });
    await expect(activateLinkedinCampaign(refused.db, 'u', '360035215', refused.options as never)).rejects.toMatchObject({ code: 'enable_refused', extra: { hold_released: true } });
    const unclear = fixture();
    (unclear.adapter.changeStatus as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ state: 'unknown' });
    await expect(activateLinkedinCampaign(unclear.db, 'u', '360035215', unclear.options as never)).rejects.toMatchObject({ code: 'enable_unconfirmed', extra: { hold_kept: true } });
    expect(unclear.events).not.toContain('cancel');
  });

  it('a campaign from a fresh attempt (after a definite create refusal, no hold yet) still turns on', async () => {
    const f = fixture();
    (f.db.from as unknown as ReturnType<typeof vi.fn>).mockClear();
    Object.assign(object, { request_key: `linkedin:${REF}:a1:campaign` });
    try {
      await expect(activateLinkedinCampaign(f.db, 'u', '360035215', f.options as never)).resolves.toMatchObject({ state: 'confirmed' });
      expect(f.events).toEqual(['fee', 'billing_admin', 'outside', 'hold:linkedin:wassel:1000', 'enable']);
    } finally { Object.assign(object, { request_key: 'linkedin:ref:campaign' }); }
  });

  it('switch off: nothing is read or called', async () => {
    const f = fixture();
    await expect(activateLinkedinCampaign(f.db, 'u', '360035215', { ...f.options, enabled: () => false } as never)).rejects.toBeInstanceOf(LinkedinCampaignError);
    expect(f.events).toEqual([]);
  });
});

describe('LinkedIn end early and recheck', () => {
  it('pauses, marks early close, syncs with the outside check, and leaves the hold for the 24-hour close', async () => {
    const f = fixture();
    await expect(endLinkedinCampaign(f.db, 'u', '360035215', f.options as never)).resolves.toMatchObject({ status: 'ending' });
    expect(f.options.requestEarlyClose).toHaveBeenCalledWith(f.db, 'hold-1');
    expect(f.options.outsideCheck).toHaveBeenCalledWith(f.db, ACCOUNT, 'pause', expect.anything());
    expect(f.options.close).not.toHaveBeenCalled();
    expect(f.status()).toBe('ending');
  });

  it('an unconfirmed pause stops before any marker', async () => {
    const f = fixture();
    (f.adapter.pause as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ state: 'unknown' });
    await expect(endLinkedinCampaign(f.db, 'u', '360035215', f.options as never)).rejects.toMatchObject({ code: 'pause_unconfirmed' });
    expect(f.options.requestEarlyClose).not.toHaveBeenCalled();
  });

  it('recheck releases an unconfirmed turn-on hold only after three hours with zero cost', async () => {
    const f = fixture({ status: 'enable_unclear' });
    await expect(recheckLinkedinCampaign(f.db, 'u', '360035215', f.options as never)).resolves.toMatchObject({ hold_released: true });
    const fresh = fixture({ status: 'enable_unclear', hold: { id: 'hold-1', external_campaign_id: '360035215', opened_at: '2026-11-17T11:00:00Z', status: 'open', amount_settled: 0 } });
    await expect(recheckLinkedinCampaign(fresh.db, 'u', '360035215', fresh.options as never)).resolves.toMatchObject({ hold_released: false, hold_kept: true });
  });
});

describe('billing admin read (documented q=accounts sample)', () => {
  const sample = { elements: [
    { account: 'urn:li:sponsoredAccount:516986977', changeAuditStamps: { created: { time: 1509484815000 }, lastModified: { time: 1509484815000 } }, role: 'CAMPAIGN_MANAGER', user: 'urn:li:person:AeioYvX34u' },
    { account: 'urn:li:sponsoredAccount:516986977', changeAuditStamps: { created: { time: 1505858342000 }, lastModified: { time: 1509750585000 } }, role: 'ACCOUNT_BILLING_ADMIN', user: 'urn:li:person:K1RwyVNukt' },
  ], paging: { count: 2, links: [], start: 0, total: 2 } };

  it('is Wassel only when Wassel’s member is the one billing admin', () => {
    expect(billingAdminFrom(sample, ACCOUNT, 'urn:li:person:K1RwyVNukt')).toEqual({ status: 'wassel', detail: null });
    expect(billingAdminFrom(sample, ACCOUNT, 'urn:li:person:AeioYvX34u').status).toBe('not_wassel');
    expect(billingAdminFrom({ elements: [] }, ACCOUNT, 'urn:li:person:K1RwyVNukt').status).toBe('not_wassel');
    expect(billingAdminFrom(sample, '1', 'urn:li:person:K1RwyVNukt').status).toBe('unreadable');
    expect(billingAdminFrom({}, ACCOUNT, 'urn:li:person:K1RwyVNukt').status).toBe('unreadable');
  });
});

describe('LinkedIn outside spend', () => {
  const report = { elements: [
    { pivotValues: ['urn:li:sponsoredCampaign:360035215'], dateRange: { start: { year: 2026, month: 11, day: 15 }, end: { year: 2026, month: 11, day: 15 } }, costInLocalCurrency: '40.0' },
    { pivotValues: ['urn:li:sponsoredCampaign:777'], dateRange: { start: { year: 2026, month: 11, day: 14 }, end: { year: 2026, month: 11, day: 14 } }, costInLocalCurrency: '12.5' },
    { pivotValues: ['urn:li:sponsoredCampaign:888'], dateRange: { start: { year: 2026, month: 11, day: 14 }, end: { year: 2026, month: 11, day: 14 } }, costInLocalCurrency: '0.0' },
  ] };
  function options(responses: Record<string, unknown>) {
    const sent: LinkedinRequest[] = [];
    return {
      sent,
      opts: {
        now: () => Date.parse('2026-11-17T12:00:00Z'),
        resolveAccount: async (id: string) => ({ externalId: id, token: 'client', mode: 'client_owned' as const }),
        permit: async () => true,
        transport: vi.fn(async (request: LinkedinRequest): Promise<LinkedinResponse> => {
          sent.push(request);
          const key = Object.keys(responses).find(prefix => request.url.includes(prefix))!;
          return { status: 200, body: responses[key], restliId: null };
        }),
        wasselPause: vi.fn(async (_db: unknown, _account: string, ids: string[]) => ids.map(externalId => ({ externalId, state: 'confirmed' as const }))),
      },
    };
  }

  it('the window starts no earlier than when Wassel became billing admin', () => {
    expect(outsideWindow(Date.parse('2026-11-17T12:00:00Z'), null)).toEqual({ from: '2026-10-19', to: '2026-11-17' });
    expect(outsideWindow(Date.parse('2026-11-17T12:00:00Z'), '2026-11-10T08:00:00Z')).toEqual({ from: '2026-11-10', to: '2026-11-17' });
  });

  it('refuses turn-on, naming only campaigns Wassel did not create that spent', async () => {
    const d = database();
    const { opts } = options({ adAnalytics: report, 'adCampaigns/777': { id: 777, name: 'Spring push' } });
    await expect(checkLinkedinOutsideSpend(d.db, ACCOUNT, 'refuse', opts)).rejects.toMatchObject({
      code: 'outside_spend', extra: { campaigns: [{ name: 'Spring push', cost: 12.5, clears_on: '2026-12-14' }] },
    });
  });

  it('during sync, pauses them with Wassel’s access and writes the audit row', async () => {
    const d = database();
    const { opts } = options({ adAnalytics: report, 'adCampaigns/777': { id: 777, name: 'Spring push' } });
    const events = await checkLinkedinOutsideSpend(d.db, ACCOUNT, 'pause', opts);
    expect(opts.wasselPause).toHaveBeenCalledWith(d.db, ACCOUNT, ['777'], expect.anything());
    expect(events).toMatchObject([{ campaign_id: '777', paused: true }]);
    expect(d.upserts).toMatchObject([{ table: 'app_linkedin_ads_outside_spend_events', value: { campaign_id: '777', paused: true } }]);
  });

  it('an unreadable report fails closed', async () => {
    const d = database();
    const { opts } = options({ adAnalytics: { elements: [{ pivotValues: ['bad'] }] } });
    await expect(checkLinkedinOutsideSpend(d.db, ACCOUNT, 'refuse', opts)).rejects.toMatchObject({ code: 'outside_spend_unavailable' });
  });
});

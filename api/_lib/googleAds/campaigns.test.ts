import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { registryGoogleAccount, type GoogleAdsAdapter, type GoogleTransportRequest } from '../ads/adapters/google.js';
import { activateGoogleCampaign, createPausedGoogleCampaign, endGoogleCampaign, GoogleCampaignError, googleCampaignsView, googlePayerFor, pauseGoogleCampaign, recheckGoogleCampaign } from './campaigns.js';
import { GoogleClientBillingError } from './clientBilling.js';
import { GoogleBillingError } from './billingLink.js';
import { outsideSpendQuery, outsideSpendWindow } from './outsideSpend.js';

vi.mock('../ads/adapters/google.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../ads/adapters/google.js')>();
  return { ...actual, registryGoogleAccount: vi.fn() };
});

const CUSTOMER = '1234567890';
const CAMPAIGN_REF = '00000000-0000-4000-8000-000000000001';
const object = {
  external_id: '42', parent: CUSTOMER, campaign_ref: CAMPAIGN_REF, status: 'PAUSED', lifetime_budget: 100,
  currency: 'SAR', ends_at: '2099-01-01T00:00:00.000Z', request_key: 'google_ads:synthetic:search_atomic',
};

function database({ connected = true, currency = 'SAR', settled = 0, status = 'PAUSED', openedAt = '2026-11-10T00:00:00Z', holdStatus = 'open', hasHold = true, rows }: {
  connected?: boolean; currency?: string; settled?: number; status?: string; openedAt?: string; holdStatus?: string; hasHold?: boolean; rows?: Record<string, unknown>[];
} = {}) {
  const insightUpsert = vi.fn(async () => ({ error: null }));
  const updates: { table: string; patch: Record<string, unknown> }[] = [];
  let objectStatus = status;
  const from = vi.fn((table: string) => {
    const filters: Record<string, unknown> = {};
    const builder: Record<string, unknown> = {};
    const result = (single: boolean) => {
      if (table === 'app_google_ads_campaign_account') return { data: single ? { connection_id: 'customer-row' } : [], error: null };
      if (table === 'app_social_connections') {
        if (filters.account_kind === 'login') return { data: single ? { health: connected ? 'connected' : 'revoked' } : [], error: null };
        return { data: single ? {
          id: 'customer-row', external_id: CUSTOMER, display_name: 'Synthetic client', health: connected ? 'connected' : 'revoked',
          parent_external_id: 'google-login', mode: 'client_owned',
        } : [], error: null };
      }
      if (table === 'app_google_ads_customer_details') return { data: single ? {
        descriptive_name: 'Synthetic client', manager: false, currency, readable: true,
      } : [], error: null };
      if (table === 'app_google_ads_billing_links') return { data: single ? { billing_start_date_time: null } : [], error: null };
      if (table === 'app_ad_platform_objects') return { data: single ? { ...object, status: objectStatus } : rows ?? [{ external_id: '42' }], error: null };
      if (table === 'app_ad_holds') return { data: single && hasHold ? {
        id: 'hold-1', external_campaign_id: '42', opened_at: openedAt, status: holdStatus, amount_settled: settled,
      } : single ? null : [], error: null };
      if (table === 'mos_campaigns') return { data: single ? { id: CAMPAIGN_REF, name: 'Synthetic local campaign', archived_at: null } : [{ id: CAMPAIGN_REF, name: 'Synthetic local campaign' }], error: null };
      if (table === 'app_ad_insights_daily') return { data: [], error: null };
      throw new Error(`Unexpected table ${table}`);
    };
    builder.select = vi.fn(() => builder);
    builder.eq = vi.fn((key: string, value: unknown) => { filters[key] = value; return builder; });
    builder.is = vi.fn(() => builder);
    builder.not = vi.fn(() => builder);
    builder.in = vi.fn(() => builder);
    builder.gte = vi.fn(() => builder);
    builder.lte = vi.fn(() => builder);
    builder.order = vi.fn(() => builder);
    builder.limit = vi.fn(async () => result(false));
    builder.maybeSingle = vi.fn(async () => result(true));
    builder.single = vi.fn(async () => result(true));
    builder.update = vi.fn((value: Record<string, unknown>) => {
      updates.push({ table, patch: value });
      if (table === 'app_ad_platform_objects' && typeof value.status === 'string') objectStatus = value.status;
      return builder;
    });
    builder.upsert = insightUpsert;
    builder.then = (resolve: (value: unknown) => unknown) => resolve(result(false));
    return builder;
  });
  const rpc = vi.fn(async () => ({ data: [], error: null }));
  return { db: { from, rpc } as unknown as SupabaseClient, from, rpc, insightUpsert, updates };
}

function fixture(state: Parameters<typeof database>[0] = {}) {
  const events: string[] = [];
  const d = database(state);
  const changeStatus = vi.fn(async (): Promise<{ state: 'confirmed' | 'failed' | 'unknown'; status?: 'ENABLED' | 'PAUSED'; detail?: string }> => {
    events.push('enable');
    return { state: 'confirmed', status: 'ENABLED' };
  });
  const readStatus = vi.fn(async (): Promise<{ state: 'confirmed' | 'failed' | 'unknown'; status?: 'ENABLED' | 'PAUSED'; detail?: string }> => ({ state: 'confirmed', status: 'ENABLED' }));
  const readSpend = vi.fn(async (): Promise<Awaited<ReturnType<GoogleAdsAdapter['readSpend']>>> => []);
  const createPaused = vi.fn(async () => ({ state: 'confirmed' as const, externalCampaignId: '42' }));
  const pause = vi.fn(async () => ({ state: 'confirmed' as const }));
  const adapter = { changeStatus, createPaused, readStatus, readSpend, pause } as unknown as GoogleAdsAdapter;
  const requirePayer = vi.fn(async () => { events.push('payer'); });
  const beforeActivate = vi.fn(async () => { events.push('hold'); return { ok: true as const, holdId: 'hold-1', amountHeld: 130, required: true, mode: 'wallet' }; });
  const cancelHold = vi.fn(async () => { events.push('cancel'); return { ok: true }; });
  const requestEarlyClose = vi.fn(async () => { events.push('early-marker'); return { ok: true, early_close_requested_at: '2026-11-16T21:30:00.000Z' }; });
  const settle = vi.fn(async () => []);
  const close = vi.fn(async () => []);
  const readFee = vi.fn(async () => {
    events.push('fee');
    return { route: 'google_ads' as const, version: '2026-11-17', fee_pct: 30, terms_url: 'https://wassel.re/terms', accepted: true, accepted_at: null, accepted_by_name: null };
  });
  const transport = vi.fn(async (_request: GoogleTransportRequest) => {
    events.push('outside');
    return { status: 200, body: { results: [{ campaign: { id: '42', name: 'Synthetic local campaign' }, segments: { date: '2026-11-16' }, metrics: { costMicros: '0' } }] } };
  });
  const options = {
    protection: async () => undefined,
    enabled: () => true, adapter, feeEnabled: () => true, readFee, payerEnabled: () => true, requirePayer,
    beforeActivate, cancelHold, requestEarlyClose, settle, close, transport, permit: async () => true, now: () => Date.parse('2026-11-16T21:30:00Z'),
  };
  return { ...d, events, adapter, changeStatus, createPaused, readStatus, readSpend, pause, requirePayer, beforeActivate, cancelHold, requestEarlyClose, settle, close, readFee, transport, options };
}

beforeEach(() => {
  vi.mocked(registryGoogleAccount).mockReset();
  vi.mocked(registryGoogleAccount).mockResolvedValue({ externalId: CUSTOMER, token: 'synthetic-client-token', mode: 'client_owned' });
});

describe('Google campaign activation safety order', () => {
  it('checks fee, live payer and outside spend, then holds before the only ENABLED call', async () => {
    const f = fixture();
    await expect(activateGoogleCampaign(f.db, 'actor', '42', f.options)).resolves.toMatchObject({ state: 'confirmed', hold: { id: 'hold-1', amount_held: 130 } });
    expect(f.events).toEqual(['fee', 'payer', 'outside', 'hold', 'enable']);
    const window = outsideSpendWindow(f.options.now(), null);
    expect(f.transport.mock.calls[0]?.[0].body).toEqual({ query: outsideSpendQuery(window.from, window.to) });
    expect(outsideSpendQuery(window.from, window.to)).toBe("SELECT campaign.id, campaign.name, segments.date, metrics.cost_micros FROM campaign WHERE segments.date BETWEEN '2026-10-19' AND '2026-11-17'");
    expect(f.beforeActivate).toHaveBeenCalledWith(f.db, expect.objectContaining({ lifetimeBudgetSar: 100, payer: 'wassel', connectionMode: 'client_owned' }));
    expect(f.cancelHold).not.toHaveBeenCalled();
  });

  it('refuses an unaccepted fee before payer, wallet, outside-spend or Google work', async () => {
    const f = fixture();
    f.options.readFee = vi.fn(async () => ({ ...await f.readFee(), accepted: false }));
    await expect(activateGoogleCampaign(f.db, 'actor', '42', f.options)).rejects.toMatchObject({ status: 409, code: 'fee_notice_required' });
    expect(f.requirePayer).not.toHaveBeenCalled();
    expect(f.transport).not.toHaveBeenCalled();
    expect(f.beforeActivate).not.toHaveBeenCalled();
    expect(f.changeStatus).not.toHaveBeenCalled();
  });

  it('refuses activation when the fee notice is switched off, without reading, holding or calling Google', async () => {
    const f = fixture();
    f.options.feeEnabled = () => false;
    await expect(activateGoogleCampaign(f.db, 'actor', '42', f.options)).rejects.toMatchObject({ status: 409, code: 'fee_notice_required' });
    expect(f.readFee).not.toHaveBeenCalled();
    expect(f.requirePayer).not.toHaveBeenCalled();
    expect(f.transport).not.toHaveBeenCalled();
    expect(f.beforeActivate).not.toHaveBeenCalled();
    expect(f.changeStatus).not.toHaveBeenCalled();
    expect(f.cancelHold).not.toHaveBeenCalled();
  });

  it('refuses a disabled or unconfirmed Wassel payer before outside-spend, hold or enable', async () => {
    const off = fixture();
    off.options.payerEnabled = () => false;
    await expect(activateGoogleCampaign(off.db, 'actor', '42', off.options)).rejects.toMatchObject({ status: 409, code: 'wassel_not_payer' });
    expect(off.requirePayer).not.toHaveBeenCalled();
    expect(off.transport).not.toHaveBeenCalled();
    expect(off.beforeActivate).not.toHaveBeenCalled();

    const f = fixture();
    f.options.requirePayer = vi.fn(async () => { throw new GoogleBillingError(409, 'wassel_not_payer'); });
    await expect(activateGoogleCampaign(f.db, 'actor', '42', f.options)).rejects.toMatchObject({ status: 409, code: 'wassel_not_payer' });
    expect(f.transport).not.toHaveBeenCalled();
    expect(f.beforeActivate).not.toHaveBeenCalled();
    expect(f.changeStatus).not.toHaveBeenCalled();
  });

  it('refuses named cost on any campaign Wassel does not own before opening a hold', async () => {
    const f = fixture();
    f.transport.mockResolvedValueOnce({ status: 200, body: { results: [{ campaign: { id: '99', name: 'Direct campaign' }, segments: { date: '2026-11-16' }, metrics: { costMicros: '1' } }] } });
    await expect(activateGoogleCampaign(f.db, 'actor', '42', f.options)).rejects.toMatchObject({
      status: 409, code: 'outside_spend', extra: { campaigns: [{ name: 'Direct campaign', cost_micros: '1', clears_on: '2026-12-16' }] },
    });
    expect(f.beforeActivate).not.toHaveBeenCalled();
    expect(f.changeStatus).not.toHaveBeenCalled();
  });

  it('cancels the hold after a definite enable refusal', async () => {
    const failed = fixture();
    failed.changeStatus.mockImplementationOnce(async () => { failed.events.push('enable'); return { state: 'failed', detail: 'refused' }; });
    await expect(activateGoogleCampaign(failed.db, 'actor', '42', failed.options)).rejects.toMatchObject({ status: 502, code: 'enable_refused', extra: { hold_released: true, hold_kept: false } });
    expect(failed.cancelHold).toHaveBeenCalledWith(failed.db, 'google_ads', CAMPAIGN_REF);
    expect(failed.events).toEqual(['fee', 'payer', 'outside', 'hold', 'enable', 'cancel']);
  });

  it('reports hold_kept when a definite enable refusal cannot cancel the hold', async () => {
    const failed = fixture();
    failed.changeStatus.mockResolvedValueOnce({ state: 'failed', detail: 'refused' });
    failed.cancelHold.mockResolvedValueOnce({ ok: false });
    await expect(activateGoogleCampaign(failed.db, 'actor', '42', failed.options)).rejects.toMatchObject({
      status: 502, code: 'enable_refused', extra: { hold_released: false, hold_kept: true },
    });
  });

  it('keeps the hold after an unclear enable and sends no second enable', async () => {
    const unclear = fixture();
    unclear.changeStatus.mockImplementationOnce(async () => { unclear.events.push('enable'); return { state: 'unknown', detail: 'unclear' }; });
    await expect(activateGoogleCampaign(unclear.db, 'actor', '42', unclear.options)).rejects.toMatchObject({ status: 409, code: 'enable_unconfirmed', extra: { hold_kept: true } });
    expect(unclear.cancelHold).not.toHaveBeenCalled();
    expect(unclear.changeStatus).toHaveBeenCalledOnce();
    expect(unclear.events).toEqual(['fee', 'payer', 'outside', 'hold', 'enable']);
  });

  it('keeps the hold when an adapter throws without proving the provider refused', async () => {
    const thrown = fixture();
    thrown.changeStatus.mockRejectedValueOnce(new Error('synthetic pre-send failure'));
    await expect(activateGoogleCampaign(thrown.db, 'actor', '42', thrown.options)).rejects.toMatchObject({ code: 'enable_unconfirmed', extra: { hold_kept: true } });
    expect(thrown.cancelHold).not.toHaveBeenCalled();
  });

  it('never tries to cancel money after a thrown provider write', async () => {
    const thrown = fixture();
    thrown.changeStatus.mockRejectedValueOnce(new Error('synthetic pre-send failure'));
    thrown.cancelHold.mockResolvedValueOnce({ ok: false });
    await expect(activateGoogleCampaign(thrown.db, 'actor', '42', thrown.options)).rejects.toMatchObject({
      status: 409, code: 'enable_unconfirmed', extra: { hold_released: false, hold_kept: true },
    });
  });

  it('refuses stale spending protection before opening a hold or enabling', async () => {
    const f = fixture();
    f.options.protection = async () => { throw new GoogleCampaignError(409, 'spending_protection_unavailable'); };
    await expect(activateGoogleCampaign(f.db, 'actor', '42', f.options)).rejects.toMatchObject({ code: 'spending_protection_unavailable' });
    expect(f.beforeActivate).not.toHaveBeenCalled(); expect(f.changeStatus).not.toHaveBeenCalled();
  });

  it('does not enable or cancel a hold that failed to open', async () => {
    const f = fixture();
    f.options.beforeActivate = vi.fn(async () => { throw new GoogleCampaignError(402, 'wallet_insufficient'); });
    await expect(activateGoogleCampaign(f.db, 'actor', '42', f.options)).rejects.toMatchObject({ status: 402, code: 'wallet_insufficient' });
    expect(f.changeStatus).not.toHaveBeenCalled();
    expect(f.cancelHold).not.toHaveBeenCalled();
  });

  it('does no database or Google work while the campaign switch is off', async () => {
    const f = fixture();
    f.options.enabled = () => false;
    await expect(activateGoogleCampaign(f.db, 'actor', '42', f.options)).rejects.toMatchObject({ status: 503, code: 'google_campaigns_disabled' });
    expect(f.from).not.toHaveBeenCalled();
    expect(f.transport).not.toHaveBeenCalled();
  });
});

describe('Google campaign enable recheck', () => {
  it('confirms ENABLED without touching the hold', async () => {
    const f = fixture();
    await expect(recheckGoogleCampaign(f.db, 'actor', '42', f.options)).resolves.toMatchObject({ state: 'confirmed', status: 'ENABLED', hold_released: false });
    expect(f.readStatus).toHaveBeenCalledWith('42', expect.objectContaining({ actorId: 'actor' }));
    expect(f.cancelHold).not.toHaveBeenCalled();
    expect(f.from).not.toHaveBeenCalledWith('app_ad_holds');
  });

  it('keeps a previously ENABLED campaign hold on PAUSED without trusting the unsettled ledger', async () => {
    const f = fixture({ status: 'ENABLED', settled: 0 });
    f.readStatus.mockResolvedValueOnce({ state: 'confirmed', status: 'PAUSED' });
    await expect(recheckGoogleCampaign(f.db, 'actor', '42', f.options)).resolves.toMatchObject({
      state: 'confirmed', status: 'PAUSED', hold_released: false, hold_kept: false,
    });
    expect(f.readSpend).not.toHaveBeenCalled();
    expect(f.settle).not.toHaveBeenCalled();
    expect(f.cancelHold).not.toHaveBeenCalled();
  });

  it('cancels an enable_unclear hold only after a fresh zero-spend read from its opening Riyadh day', async () => {
    const f = fixture({ status: 'enable_unclear', openedAt: '2026-01-01T00:00:00Z' });
    f.readStatus.mockResolvedValueOnce({ state: 'confirmed', status: 'PAUSED' });
    f.readSpend.mockResolvedValueOnce([{ day: '2026-01-01', spend: 0, impressions: 0, clicks: 0, currency: 'SAR' }]);
    await expect(recheckGoogleCampaign(f.db, 'actor', '42', f.options)).resolves.toMatchObject({
      state: 'confirmed', status: 'PAUSED', hold_released: true, hold_kept: false,
    });
    expect(f.readSpend).toHaveBeenCalledWith('42', { from: '2026-01-01', to: '2026-11-17' }, expect.objectContaining({ actorId: 'actor' }));
    expect(f.insightUpsert).toHaveBeenCalledWith([
      { platform: 'google_ads', external_id: '42', day: '2026-01-01', spend: 0, impressions: 0, clicks: 0, currency: 'SAR' },
    ], { onConflict: 'platform,external_id,day' });
    expect(f.settle).not.toHaveBeenCalled();
    expect(f.close).not.toHaveBeenCalled();
    expect(f.cancelHold).toHaveBeenCalledWith(f.db, 'google_ads', CAMPAIGN_REF);
  });

  it('keeps and settles an enable_unclear hold when the fresh PAUSED read finds spend', async () => {
    const f = fixture({ status: 'enable_unclear' });
    f.readStatus.mockResolvedValueOnce({ state: 'confirmed', status: 'PAUSED' });
    f.readSpend.mockResolvedValueOnce([{ day: '2026-11-10', spend: 2.5, impressions: 10, clicks: 2, currency: 'SAR' }]);
    await expect(recheckGoogleCampaign(f.db, 'actor', '42', f.options)).resolves.toMatchObject({
      state: 'confirmed', status: 'PAUSED', hold_released: false, hold_kept: true,
    });
    expect(f.insightUpsert).toHaveBeenCalledOnce();
    expect(f.settle).toHaveBeenCalledWith(f.db, 'hold-1', [
      { day: '2026-11-10', spend: 2.5, impressions: 10, clicks: 2, externalCampaignId: '42' },
    ], { pause: expect.any(Function) });
    expect(f.close).toHaveBeenCalledWith(f.db, f.options.now());
    expect(f.cancelHold).not.toHaveBeenCalled();
  });

  it('keeps the hold when the fresh spend read is unclear', async () => {
    const f = fixture({ status: 'enabling' });
    f.readStatus.mockResolvedValueOnce({ state: 'confirmed', status: 'PAUSED' });
    f.readSpend.mockRejectedValueOnce(new Error('synthetic unclear spend read'));
    await expect(recheckGoogleCampaign(f.db, 'actor', '42', f.options)).rejects.toThrow('synthetic unclear spend read');
    expect(f.insightUpsert).not.toHaveBeenCalled();
    expect(f.settle).not.toHaveBeenCalled();
    expect(f.cancelHold).not.toHaveBeenCalled();
  });

  it('leaves state and hold alone when the status readback is unclear', async () => {
    const f = fixture();
    f.readStatus.mockResolvedValueOnce({ state: 'unknown', detail: 'not found yet' });
    await expect(recheckGoogleCampaign(f.db, 'actor', '42', f.options)).resolves.toMatchObject({ state: 'unknown', detail: 'not found yet' });
    expect(f.cancelHold).not.toHaveBeenCalled();
    expect(f.from).not.toHaveBeenCalledWith('app_ad_holds');
  });
});

describe('Google campaign recheck and early ending', () => {
  it('keeps a zero-spend enable_unclear hold for at least three hours after it opened', async () => {
    const f = fixture({ status: 'enable_unclear', openedAt: '2026-11-16T19:00:00Z' });
    f.readStatus.mockResolvedValueOnce({ state: 'confirmed', status: 'PAUSED' });
    f.readSpend.mockResolvedValueOnce([]);
    await expect(recheckGoogleCampaign(f.db, 'actor', '42', f.options)).resolves.toMatchObject({ hold_released: false, hold_kept: true });
    expect(f.cancelHold).not.toHaveBeenCalled();
  });

  it('reports hold_kept when recheck finds no spend but cancellation fails', async () => {
    const f = fixture({ status: 'enable_unclear', openedAt: '2026-01-01T00:00:00Z' });
    f.readStatus.mockResolvedValueOnce({ state: 'confirmed', status: 'PAUSED' });
    f.readSpend.mockResolvedValueOnce([]);
    f.cancelHold.mockResolvedValueOnce({ ok: false });
    await expect(recheckGoogleCampaign(f.db, 'actor', '42', f.options)).resolves.toMatchObject({ hold_released: false, hold_kept: true });
  });

  it('pauses, marks early close and syncs real spend, then leaves durable ending without closing', async () => {
    const f = fixture({ status: 'ENABLED' });
    f.pause.mockImplementationOnce(async () => { f.events.push('pause'); return { state: 'confirmed' }; });
    f.readSpend.mockResolvedValueOnce([{ day: '2026-11-16', spend: 1.25, impressions: 10, clicks: 2, currency: 'SAR' }]);
    f.settle.mockImplementationOnce(async () => { f.events.push('settle'); return []; });
    await expect(endGoogleCampaign(f.db, 'actor', '42', f.options)).resolves.toMatchObject({
      state: 'confirmed', status: 'ending', hold_closed: false,
    });
    expect(f.events).toEqual(['pause', 'early-marker', 'outside', 'settle']);
    expect(f.requestEarlyClose).toHaveBeenCalledWith(f.db, 'hold-1');
    expect(f.close).not.toHaveBeenCalled();
    expect(f.rpc).not.toHaveBeenCalledWith('app_ad_hold_close', expect.anything());
    expect(f.updates.at(-1)).toEqual({ table: 'app_ad_platform_objects', patch: { status: 'ending' } });
    expect(f.beforeActivate).not.toHaveBeenCalled();
    expect(f.changeStatus).not.toHaveBeenCalled();
  });

  it('stops before the marker or sync when pause is unclear and leaves campaign state unchanged', async () => {
    const f = fixture({ status: 'ENABLED' });
    const pause = vi.fn(async () => ({ state: 'unknown' as const, detail: 'documented fake unclear pause' }));
    f.options.adapter = { ...f.adapter, pause } as GoogleAdsAdapter;
    await expect(endGoogleCampaign(f.db, 'actor', '42', f.options)).rejects.toMatchObject({
      status: 409, code: 'pause_unconfirmed', extra: { hold_kept: true },
    });
    expect(f.requestEarlyClose).not.toHaveBeenCalled();
    expect(f.readSpend).not.toHaveBeenCalled();
    expect(f.settle).not.toHaveBeenCalled();
    expect(f.close).not.toHaveBeenCalled();
    expect(f.updates).toEqual([]);
  });

  it('keeps an ending campaign and its hold when settlement fails after the marker', async () => {
    const f = fixture();
    f.readSpend.mockRejectedValueOnce(new Error('documented fake spend failure'));
    await expect(endGoogleCampaign(f.db, 'actor', '42', f.options)).rejects.toThrow('documented fake spend failure');
    expect(f.requestEarlyClose).toHaveBeenCalledWith(f.db, 'hold-1');
    expect(f.close).not.toHaveBeenCalled();
    expect(f.updates.at(-1)).toEqual({ table: 'app_ad_platform_objects', patch: { status: 'ending' } });
  });

  it('refuses to turn on a durable ENDED campaign', async () => {
    const f = fixture({ status: 'ENDED' });
    await expect(activateGoogleCampaign(f.db, 'actor', '42', f.options)).rejects.toMatchObject({ status: 409, code: 'campaign_state_unclear' });
    expect(f.requirePayer).not.toHaveBeenCalled();
    expect(f.beforeActivate).not.toHaveBeenCalled();
    expect(f.changeStatus).not.toHaveBeenCalled();
  });
});

describe('Google campaign creation customer binding', () => {
  const input = {
    campaign_id: CAMPAIGN_REF, lifetime_budget: 100.25, start_date_time: '2026-11-20 09:00:00', end_date_time: '2026-11-30 18:00:00',
    keywords: [{ text: 'synthetic homes', match_type: 'EXACT' as const }], headlines: ['One', 'Two', 'Three'],
    descriptions: ['First description', 'Second description'], final_url: 'https://example.com/homes',
  };

  it('selects the customer, SAR currency and Riyadh time zone on the server', async () => {
    const f = fixture();
    await expect(createPausedGoogleCampaign(f.db, f.db, 'actor', input, f.options)).resolves.toMatchObject({ state: 'confirmed' });
    expect(f.createPaused).toHaveBeenCalledWith(expect.objectContaining({
      campaignRef: CAMPAIGN_REF,
      settings: expect.objectContaining({ customer_id: CUSTOMER, currency: 'SAR', time_zone: 'Asia/Riyadh', budget_mode: 'CUSTOM_PERIOD' }),
    }), expect.objectContaining({ actorId: 'actor' }));
  });

  it('creates for a readable campaign whose id is outside RFC versions 1–5, like the TEST fixture', async () => {
    const f = fixture();
    const fixtureId = '17dd3101-ec27-885a-d110-07641999f0c7';
    await expect(createPausedGoogleCampaign(f.db, f.db, 'actor', { ...input, campaign_id: fixtureId }, f.options)).resolves.toMatchObject({ state: 'confirmed' });
    expect(f.createPaused).toHaveBeenCalledWith(expect.objectContaining({ campaignRef: fixtureId }), expect.anything());
  });

  it('answers a refused create with Google’s reason as google_reason, and a confirmed one without it (7 Dec)', async () => {
    const f = fixture();
    f.createPaused.mockResolvedValueOnce({ state: 'failed', detail: 'Google Ads refused this request.', reason: 'DURATION_TOO_LONG_FOR_TOTAL_BUDGET: Too long.' } as never);
    const refused = await createPausedGoogleCampaign(f.db, f.db, 'actor', input, f.options);
    expect(refused).toMatchObject({ state: 'failed', google_reason: 'DURATION_TOO_LONG_FOR_TOTAL_BUDGET: Too long.' });
    expect(refused).not.toHaveProperty('reason');
    const created = await createPausedGoogleCampaign(f.db, f.db, 'actor', input, f.options);
    expect(created).toEqual({ state: 'confirmed', externalCampaignId: '42' });
  });

  it('lists a refused campaign with the reason Google gave, and null where none was kept', async () => {
    const f = fixture({ hasHold: false, rows: [
      { external_id: null, parent: CUSTOMER, campaign_ref: CAMPAIGN_REF, status: 'refused', lifetime_budget: 100, ends_at: '2026-12-11T20:59:59Z', created_at: '2026-12-07T05:00:00Z', refusal_reason: 'POLICY_FINDING: Policy. (policy: PUNCTUATION)' },
      { external_id: null, parent: CUSTOMER, campaign_ref: CAMPAIGN_REF, status: 'refused', lifetime_budget: 100, ends_at: '2026-12-11T20:59:59Z', created_at: '2026-12-06T05:00:00Z', refusal_reason: null },
      { external_id: '42', parent: CUSTOMER, campaign_ref: CAMPAIGN_REF, status: 'PAUSED', lifetime_budget: 100, ends_at: '2099-01-01T00:00:00Z', created_at: '2026-12-05T05:00:00Z', refusal_reason: 'stale' },
    ] });
    const view = await googleCampaignsView(f.db, 'actor', f.options);
    expect(view.campaigns.map(row => [row.status, row.google_reason])).toEqual([
      ['refused', 'POLICY_FINDING: Policy. (policy: PUNCTUATION)'], ['refused', null], ['PAUSED', null],
    ]);
    const select = f.from.mock.results.map(result => result.value as { select: { mock: { calls: unknown[][] } } })
      .flatMap(builder => builder.select.mock.calls.map(call => String(call[0])));
    expect(select).toContain('external_id,parent,campaign_ref,status,lifetime_budget,ends_at,created_at,refusal_reason');
  });

  it('refuses an unconnected or non-SAR chosen customer before adapter or transport work', async () => {
    const unconnected = database({ connected: false });
    const f = fixture();
    await expect(createPausedGoogleCampaign(unconnected.db, unconnected.db, 'actor', input, f.options)).rejects.toMatchObject({ code: 'customer_not_connected' });
    expect(f.createPaused).not.toHaveBeenCalled();
    const nonSar = database({ currency: 'USD' });
    await expect(createPausedGoogleCampaign(nonSar.db, nonSar.db, 'actor', input, f.options)).rejects.toMatchObject({ code: 'currency_not_sar' });
    expect(f.createPaused).not.toHaveBeenCalled();
    expect(f.transport).not.toHaveBeenCalled();
  });
});

/** Customer pays Google (decision C, 29 Nov 2026): the customer's own Google Ads billing, no fee, no hold. */
function clientFixture(state: Parameters<typeof database>[0] = {}) {
  const f = fixture(state);
  const clientBilling = vi.fn(async () => {
    f.events.push('client-billing');
    return { billing_setup_id: '555', payments_account: 'customers/1234567890/paymentsAccounts/1111-2222-3333-4444', start_date_time: '2026-11-01 00:00:00' };
  });
  const protection = vi.fn(async () => { f.events.push('watcher'); });
  const beforeActivate = vi.fn(async () => { f.events.push('ad-check'); return null; });
  const wasselBillingStarted = vi.fn(async () => false);
  const options = {
    ...f.options, payerEnabled: () => false, clientEnabled: () => true, clientBilling, protection, beforeActivate, wasselBillingStarted,
  };
  return { ...f, clientBilling, protection, beforeActivate, wasselBillingStarted, options };
}

describe('Google campaign turn-on when the customer pays Google', () => {
  it("reads the customer's own billing, then turns on with no fee, Wassel payer, watcher, outside spend or hold", async () => {
    const f = clientFixture();
    await expect(activateGoogleCampaign(f.db, 'actor', '42', f.options)).resolves.toEqual({
      state: 'confirmed', status: 'ENABLED', external_id: '42', payer: 'client', hold: null,
    });
    expect(f.events).toEqual(['client-billing', 'ad-check', 'enable']);
    expect(f.clientBilling).toHaveBeenCalledWith(f.db, 'actor', CUSTOMER, f.options);
    expect(f.beforeActivate).toHaveBeenCalledWith(f.db, expect.objectContaining({ payer: 'client', connectionMode: 'client_owned', externalCampaignId: '42' }));
    expect(f.readFee).not.toHaveBeenCalled();
    expect(f.requirePayer).not.toHaveBeenCalled();
    expect(f.protection).not.toHaveBeenCalled();
    expect(f.transport).not.toHaveBeenCalled();
    expect(f.cancelHold).not.toHaveBeenCalled();
    expect(f.changeStatus).toHaveBeenCalledTimes(1);
  });

  it.each(['client_billing_missing', 'client_billing_unavailable', 'wassel_billing_active', 'customer_not_connected', 'egress_refused'])(
    'refuses %s before the ad check or any Google write', async code => {
      const f = clientFixture();
      f.options.clientBilling = vi.fn(async () => {
        throw new GoogleClientBillingError(code === 'client_billing_unavailable' || code === 'egress_refused' ? 503 : 409, code);
      });
      const refusal = await activateGoogleCampaign(f.db, 'actor', '42', f.options).catch(error => error);
      expect(refusal).toBeInstanceOf(GoogleCampaignError);
      expect(refusal).toMatchObject({ code, extra: { payer: 'client' } });
      expect(f.beforeActivate).not.toHaveBeenCalled();
      expect(f.changeStatus).not.toHaveBeenCalled();
      expect(f.cancelHold).not.toHaveBeenCalled();
    });

  it('refuses a customer that is not the connected chosen SAR customer before reading billing', async () => {
    for (const state of [{ connected: false }, { currency: 'USD' }]) {
      const f = clientFixture(state);
      await expect(activateGoogleCampaign(f.db, 'actor', '42', f.options)).rejects.toBeTruthy();
      expect(f.clientBilling).not.toHaveBeenCalled();
      expect(f.changeStatus).not.toHaveBeenCalled();
    }
  });

  it('says nothing was held when Google refuses or leaves the turn-on unclear, and sends no second enable', async () => {
    const refused = clientFixture();
    refused.changeStatus.mockResolvedValueOnce({ state: 'failed', detail: 'refused' });
    await expect(activateGoogleCampaign(refused.db, 'actor', '42', refused.options)).rejects.toMatchObject({ status: 502, code: 'enable_refused_client_pays' });

    const unclear = clientFixture();
    unclear.changeStatus.mockResolvedValueOnce({ state: 'unknown', detail: 'timeout' });
    await expect(activateGoogleCampaign(unclear.db, 'actor', '42', unclear.options)).rejects.toMatchObject({ status: 409, code: 'enable_unconfirmed_client_pays' });

    const thrown = clientFixture();
    thrown.changeStatus.mockRejectedValueOnce(new Error('socket closed'));
    await expect(activateGoogleCampaign(thrown.db, 'actor', '42', thrown.options)).rejects.toMatchObject({ status: 409, code: 'enable_unconfirmed_client_pays' });
    for (const f of [refused, unclear, thrown]) {
      expect(f.changeStatus).toHaveBeenCalledTimes(1);
      expect(f.cancelHold).not.toHaveBeenCalled();
    }
  });

  it('turns nothing on and releases the hold if a hold appears anyway', async () => {
    const f = clientFixture();
    f.options.beforeActivate = vi.fn(async () => ({ ok: true as const, holdId: 'hold-x', amountHeld: 100, required: true, mode: 'wallet' }));
    await expect(activateGoogleCampaign(f.db, 'actor', '42', f.options)).rejects.toMatchObject({ code: 'connection_mode_unavailable' });
    expect(f.cancelHold).toHaveBeenCalledWith(f.db, 'google_ads', CAMPAIGN_REF);
    expect(f.changeStatus).not.toHaveBeenCalled();
  });

  it('keeps paused-first: an ENDED or unclear campaign is refused before billing is read', async () => {
    for (const status of ['ENDED', 'enable_unclear', 'ending']) {
      const f = clientFixture({ status });
      await expect(activateGoogleCampaign(f.db, 'actor', '42', f.options)).rejects.toMatchObject({ code: 'campaign_state_unclear' });
      expect(f.clientBilling).not.toHaveBeenCalled();
    }
  });
});

describe('Google payer choice between the two switches', () => {
  it('follows the only switch that is on, and refuses with both off', async () => {
    const f = clientFixture();
    await expect(googlePayerFor(f.db, CUSTOMER, { ...f.options, payerEnabled: () => false, clientEnabled: () => true })).resolves.toBe('client');
    await expect(googlePayerFor(f.db, CUSTOMER, { ...f.options, payerEnabled: () => true, clientEnabled: () => false })).resolves.toBe('wassel');
    await expect(googlePayerFor(f.db, CUSTOMER, { ...f.options, payerEnabled: () => false, clientEnabled: () => false })).resolves.toBe('none');
    expect(f.wasselBillingStarted).not.toHaveBeenCalled();

    const off = fixture();
    await expect(activateGoogleCampaign(off.db, 'actor', '42', { ...off.options, payerEnabled: () => false, clientEnabled: () => false }))
      .rejects.toMatchObject({ code: 'wassel_not_payer' });
    expect(off.changeStatus).not.toHaveBeenCalled();
  });

  it('with both on, keeps a customer whose Wassel billing started on the Wassel path and lets the rest pay Google', async () => {
    const started = fixture();
    const startedOptions = { ...started.options, clientEnabled: () => true, wasselBillingStarted: vi.fn(async () => true), clientBilling: vi.fn() };
    await expect(activateGoogleCampaign(started.db, 'actor', '42', startedOptions)).resolves.toMatchObject({ hold: { id: 'hold-1' } });
    expect(started.events).toEqual(['fee', 'payer', 'outside', 'hold', 'enable']);
    expect(startedOptions.clientBilling).not.toHaveBeenCalled();

    const fresh = clientFixture();
    const freshOptions = { ...fresh.options, payerEnabled: () => true };
    await expect(activateGoogleCampaign(fresh.db, 'actor', '42', freshOptions)).resolves.toMatchObject({ payer: 'client', hold: null });
    expect(fresh.wasselBillingStarted).toHaveBeenCalledWith(fresh.db, CUSTOMER);
    expect(fresh.requirePayer).not.toHaveBeenCalled();
  });

  it("refuses when Wassel's billing record cannot be read with both switches on", async () => {
    const f = clientFixture();
    const options = {
      ...f.options, payerEnabled: () => true,
      wasselBillingStarted: vi.fn(async (): Promise<boolean> => { throw new GoogleClientBillingError(503, 'billing_link_unavailable'); }),
    };
    await expect(activateGoogleCampaign(f.db, 'actor', '42', options)).rejects.toMatchObject({ status: 503, code: 'billing_link_unavailable' });
    expect(f.changeStatus).not.toHaveBeenCalled();
  });
});

describe('Google campaigns the customer pays for after turn-on', () => {
  it('pauses with no hold work', async () => {
    const f = clientFixture({ status: 'ENABLED', hasHold: false });
    await expect(pauseGoogleCampaign(f.db, 'actor', '42', f.options)).resolves.toMatchObject({ state: 'confirmed', external_id: '42' });
    expect(f.requestEarlyClose).not.toHaveBeenCalled();
    expect(f.settle).not.toHaveBeenCalled();
  });

  it('ends straight away with nothing to settle, close or return', async () => {
    const f = clientFixture({ status: 'ENABLED', hasHold: false });
    await expect(endGoogleCampaign(f.db, 'actor', '42', f.options)).resolves.toEqual({ state: 'confirmed', status: 'ENDED', external_id: '42', hold_closed: false });
    expect(f.pause).toHaveBeenCalledTimes(1);
    expect(f.requestEarlyClose).not.toHaveBeenCalled();
    expect(f.settle).not.toHaveBeenCalled();
    expect(f.close).not.toHaveBeenCalled();
    expect(f.cancelHold).not.toHaveBeenCalled();
    expect(f.updates).toContainEqual({ table: 'app_ad_platform_objects', patch: { status: 'ENDED' } });
  });

  it('rechecks an unclear turn-on without looking for money to release', async () => {
    const f = clientFixture({ status: 'enable_unclear', hasHold: false });
    f.readStatus.mockResolvedValueOnce({ state: 'confirmed', status: 'PAUSED' });
    await expect(recheckGoogleCampaign(f.db, 'actor', '42', f.options)).resolves.toMatchObject({ state: 'confirmed', status: 'PAUSED', hold_released: false, hold_kept: false });
    expect(f.readSpend).not.toHaveBeenCalled();
    expect(f.cancelHold).not.toHaveBeenCalled();
  });

  it('tells the screen who pays, with no Wassel billing read while only the customer pays', async () => {
    const f = clientFixture({ hasHold: false });
    const view = await googleCampaignsView(f.db, 'actor', f.options);
    expect(view).toMatchObject({ payer: 'client', client_pays_enabled: true, billing: null });
    expect(view.campaigns[0]).toMatchObject({ external_id: '42', hold: null });
    const none = fixture({ hasHold: false });
    await expect(googleCampaignsView(none.db, 'actor', { ...none.options, payerEnabled: () => false, clientEnabled: () => false }))
      .resolves.toMatchObject({ payer: 'none', client_pays_enabled: false });
  });
});

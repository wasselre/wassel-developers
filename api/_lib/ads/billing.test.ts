import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertPreflight } from '../marketingCompliance/assertPreflight.js';
import { beforeActivate, beforeBudgetIncrease, closeHold, recordDailySpend, type ActivationBillingInput, type BillingClient } from './billing';
import { adsHoldsEnabled, adsSettlementEnabled } from '../../../src/lib/isolation/adsBilling.js';

vi.mock('../marketingCompliance/assertPreflight.js', () => ({ assertPreflight: vi.fn() }));
vi.mock('../../../src/lib/isolation/adsBilling.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../src/lib/isolation/adsBilling.js')>();
  return { ...actual, adsHoldsEnabled: vi.fn(actual.adsHoldsEnabled), adsSettlementEnabled: vi.fn(actual.adsSettlementEnabled) };
});

const input: ActivationBillingInput = {
  platform: 'meta', campaignRef: 'campaign-1', lifetimeBudgetSar: 100, endsAt: '2099-01-01T00:00:00Z',
  subject: { kind: 'campaign', subjectRef: 'campaign-1', platform: 'meta' }, connectionMode: 'client_owned',
};
const subjectRow = { id: 'hold-1', platform: 'meta', external_campaign_id: '1234567' };

function fake({ hold = null, responses = {} as Record<string, Record<string, unknown> | Record<string, unknown>[]> } = {}) {
  const rpc = vi.fn(async (name: string) => {
    const value = responses[name];
    return { data: Array.isArray(value) ? value.shift() : value, error: null };
  });
  const from = vi.fn((table: string) => {
    if (table !== 'app_ad_holds') throw new Error(`Unexpected table ${table}`);
    const builder = {
      select: vi.fn(() => builder), eq: vi.fn(() => builder), in: vi.fn(() => builder),
      maybeSingle: vi.fn(async () => ({ data: hold, error: null })),
    };
    return builder;
  });
  return { client: { from, rpc } as unknown as BillingClient, from, rpc };
}

beforeEach(() => {
  vi.mocked(adsHoldsEnabled).mockReturnValue(false);
  vi.mocked(adsSettlementEnabled).mockReturnValue(false);
  vi.mocked(assertPreflight).mockResolvedValue({ blocked: [], warnings: [], needsWasselReview: false });
});
afterEach(() => vi.unstubAllEnvs());

describe('activation billing', () => {
  it('keeps client-owned activation working without a hold but never skips REGA', async () => {
    const f = fake();
    await expect(beforeActivate(f.client, input)).resolves.toBeNull();
    expect(assertPreflight).toHaveBeenCalledWith(f.client, expect.objectContaining({ subjectRef: 'campaign-1', amountSar: 100 }));
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('refuses on REGA even when holds are off, before any wallet call', async () => {
    const f = fake();
    vi.mocked(assertPreflight).mockRejectedValue(new Error('أضف رقم ترخيص الإعلان العقاري'));
    await expect(beforeActivate(f.client, input)).rejects.toThrow('أضف رقم ترخيص الإعلان العقاري');
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('refuses Wassel-managed activation without holds with the exact explanation', async () => {
    const f = fake();
    await expect(beforeActivate(f.client, { ...input, connectionMode: 'wassel_managed' })).rejects.toMatchObject({
      status: 503, code: 'managed_holds_disabled', message: 'تفعيل الإعلانات المدفوعة من وصل غير مفعّل بعد',
    });
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('refuses activation when the wallet cannot hold the required amount', async () => {
    vi.mocked(adsHoldsEnabled).mockReturnValue(true);
    const f = fake({ responses: { app_ad_hold_open: { ok: false, reason: 'wallet_insufficient', needed: 130 } } });
    await expect(beforeActivate(f.client, input)).rejects.toMatchObject({
      status: 402, code: 'wallet_insufficient', neededSar: 130, message: 'الرصيد لا يكفي: تحتاج 130 ر.س في المحفظة لتفعيل هذه الحملة',
    });
    expect(f.rpc).toHaveBeenCalledWith('app_ad_hold_open', {
      p_platform: 'meta', p_campaign_ref: 'campaign-1', p_lifetime_budget: 100, p_ends_at: input.endsAt,
    });
  });

  it('holds lifetime budget ×1.30, treats shadow as success, and adds no VAT', async () => {
    vi.mocked(adsHoldsEnabled).mockReturnValue(true);
    const f = fake({ responses: { app_ad_hold_open: { ok: true, hold_id: 'hold-1', amount_held: 130, mode: 'shadow' } } });
    await expect(beforeActivate(f.client, { ...input, externalCampaignId: '1234567' })).resolves.toMatchObject({ holdId: 'hold-1', amountHeld: 130, mode: 'shadow' });
    expect(f.rpc).toHaveBeenCalledWith('app_ad_hold_bind', { p_hold: 'hold-1', p_external_campaign_id: '1234567' });
    expect(JSON.stringify(f.rpc.mock.calls)).not.toMatch(/vat|VAT/);
  });

  it('requires an end date for a lifetime-budget campaign', async () => {
    const f = fake();
    await expect(beforeActivate(f.client, { ...input, endsAt: undefined })).rejects.toMatchObject({ code: 'campaign_end_required' });
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('increases an open hold by only the budget difference ×1.30', async () => {
    vi.mocked(adsHoldsEnabled).mockReturnValue(true);
    const f = fake({
      hold: { id: 'hold-1', status: 'open', lifetime_budget: 100, amount_held: 130, wallet_mode: 'shadow' },
      responses: { app_ad_hold_increase: { ok: true, hold_id: 'hold-1', amount_held: 195, additional_held: 65, mode: 'shadow' } },
    });
    await expect(beforeBudgetIncrease(f.client, { ...input, lifetimeBudgetSar: 150, previousLifetimeBudgetSar: 100 })).resolves.toMatchObject({ amountHeld: 195 });
    expect(f.rpc).toHaveBeenCalledWith('app_ad_hold_increase', { p_hold: 'hold-1', p_lifetime_budget: 150, p_ends_at: input.endsAt });
  });
});

describe('daily settlement', () => {
  beforeEach(() => vi.mocked(adsSettlementEnabled).mockReturnValue(true));
  const row = { day: '2026-11-10', platformSpend: 40, impressions: 100, clicks: 10 };

  it('settles each day once and records an identical re-import with no additional charge', async () => {
    const f = fake({ hold: subjectRow, responses: { app_ad_spend_record: [
      { ok: true, amount_settled: 52, total_settled: 52, over_budget: false, mode: 'shadow' },
      { ok: true, amount_settled: 0, total_settled: 52, over_budget: false, mode: 'shadow' },
    ] } });
    const first = await recordDailySpend(f.client, 'hold-1', [row], { enabled: true });
    const repeated = await recordDailySpend(f.client, 'hold-1', [row], { enabled: true });
    expect(first[0]).toMatchObject({ amountSettled: 52, mode: 'shadow' });
    expect(repeated[0]).toMatchObject({ amountSettled: 0 });
    expect(f.rpc).toHaveBeenCalledTimes(2);
    expect(f.rpc).toHaveBeenCalledWith('app_ad_spend_record', { p_hold: 'hold-1', p_day: row.day, p_platform_spend: 40, p_impressions: 100, p_clicks: 10 });
  });

  it('settles only the delta when Meta revises a day upward', async () => {
    const f = fake({ hold: subjectRow, responses: { app_ad_spend_record: [
      { ok: true, amount_settled: 52, total_settled: 52, over_budget: false },
      { ok: true, amount_settled: 1.3, total_settled: 53.3, over_budget: false },
    ] } });
    await recordDailySpend(f.client, 'hold-1', [row], { enabled: true });
    const revised = await recordDailySpend(f.client, 'hold-1', [{ ...row, platformSpend: 41 }], { enabled: true });
    expect(revised[0]).toMatchObject({ amountSettled: 1.3, totalSettled: 53.3 });
  });

  it('pauses the campaign when its hold ceiling is reached', async () => {
    const f = fake({ hold: subjectRow, responses: { app_ad_spend_record: { ok: true, amount_settled: 52, total_settled: 130, over_budget: true } } });
    const pause = vi.fn(async () => ({ state: 'confirmed' as const }));
    await recordDailySpend(f.client, 'hold-1', [row], { enabled: true, pause });
    expect(pause).toHaveBeenCalledWith('1234567', 'meta');
  });

  it('fails visibly when a binding or confirmed pause is missing', async () => {
    const unbound = fake({ hold: { ...subjectRow, external_campaign_id: null }, responses: { app_ad_spend_record: { ok: true, over_budget: true } } });
    await expect(recordDailySpend(unbound.client, 'hold-1', [row], { enabled: true })).rejects.toMatchObject({ code: 'campaign_binding_required' });
    const f = fake({ hold: subjectRow, responses: { app_ad_spend_record: { ok: true, over_budget: true } } });
    await expect(recordDailySpend(f.client, 'hold-1', [row], { enabled: true, pause: async () => ({ state: 'unknown' as const }) })).rejects.toMatchObject({ code: 'pause_unconfirmed' });
  });

  it('does no wallet work while either billing switch is off', async () => {
    vi.mocked(adsSettlementEnabled).mockReturnValue(false);
    const f = fake();
    await expect(recordDailySpend(f.client, 'hold-1', [row])).resolves.toEqual([]);
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('closes through the final settlement RPC', async () => {
    const f = fake({ responses: { app_ad_hold_close: { ok: true, total_settled: 52, released_sar: 78, mode: 'shadow' } } });
    await expect(closeHold(f.client, 'hold-1')).resolves.toMatchObject({ ok: true, total_settled: 52 });
    expect(f.rpc).toHaveBeenCalledWith('app_ad_hold_close', { p_hold: 'hold-1' });
  });
});

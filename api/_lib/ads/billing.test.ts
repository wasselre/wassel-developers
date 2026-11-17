import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertPreflight } from '../marketingCompliance/assertPreflight.js';
import { beforeActivate, beforeBudgetIncrease, cancelHold, closeDueHolds, closeHold, recordDailySpend, settleMetaDailyRows, type ActivationBillingInput, type BillingClient } from './billing';
import { adsHoldsEnabled, adsSettlementEnabled } from '../../../src/lib/isolation/adsBilling.js';
import { googleCampaignsEnabled } from '../../../src/lib/isolation/googleAdsWasselPays.js';

vi.mock('../marketingCompliance/assertPreflight.js', () => ({ assertPreflight: vi.fn() }));
vi.mock('../../../src/lib/isolation/adsBilling.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../src/lib/isolation/adsBilling.js')>();
  return { ...actual, adsHoldsEnabled: vi.fn(actual.adsHoldsEnabled), adsSettlementEnabled: vi.fn(actual.adsSettlementEnabled) };
});
vi.mock('../../../src/lib/isolation/googleAdsWasselPays.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../src/lib/isolation/googleAdsWasselPays.js')>();
  return { ...actual, googleCampaignsEnabled: vi.fn(actual.googleCampaignsEnabled) };
});

const input: ActivationBillingInput = {
  platform: 'meta', campaignRef: 'campaign-1', lifetimeBudgetSar: 100, endsAt: '2099-01-01T00:00:00Z',
  subject: { kind: 'campaign', subjectRef: 'campaign-1', platform: 'meta' }, connectionMode: 'client_owned',
};
const managed: ActivationBillingInput = { ...input, connectionMode: 'wassel_managed' };
const subjectRow = { id: 'hold-1', platform: 'meta', external_campaign_id: '1234567' };

function fake({ hold = null as Record<string, unknown> | null, list = [] as Record<string, unknown>[], responses = {} as Record<string, Record<string, unknown> | Record<string, unknown>[]> } = {}) {
  const updates: { table: string; value: Record<string, unknown> }[] = [];
  const ors: string[] = [];
  const rpc = vi.fn(async (name: string) => {
    const value = responses[name];
    return { data: Array.isArray(value) ? value.shift() : value, error: null };
  });
  const from = vi.fn((table: string) => {
    if (!['app_ad_holds', 'app_ad_platform_objects'].includes(table)) throw new Error(`Unexpected table ${table}`);
    const builder = {
      select: vi.fn(() => builder), eq: vi.fn(() => builder), in: vi.fn(() => builder), lte: vi.fn(() => builder),
      or: vi.fn((value: string) => { ors.push(value); return builder; }),
      update: vi.fn((value: Record<string, unknown>) => { updates.push({ table, value }); return builder; }),
      limit: vi.fn(async () => ({ data: list, error: null })),
      maybeSingle: vi.fn(async () => ({ data: table === 'app_ad_platform_objects' ? { request_key: 'google-request' } : hold, error: null })),
      then: (resolve: (value: unknown) => unknown) => resolve({ data: list, error: null }),
    };
    return builder;
  });
  return { client: { from, rpc } as unknown as BillingClient, from, rpc, updates, ors };
}

beforeEach(() => {
  vi.mocked(assertPreflight).mockClear();
  vi.mocked(adsHoldsEnabled).mockReturnValue(false);
  vi.mocked(adsSettlementEnabled).mockReturnValue(false);
  vi.mocked(googleCampaignsEnabled).mockReturnValue(false);
  vi.mocked(assertPreflight).mockResolvedValue({ blocked: [], warnings: [] });
});
afterEach(() => vi.unstubAllEnvs());

describe('activation billing', () => {
  it('keeps client-owned activation working without a hold, after the copy check', async () => {
    const f = fake();
    await expect(beforeActivate(f.client, input)).resolves.toBeNull();
    expect(assertPreflight).toHaveBeenCalledWith(f.client, expect.objectContaining({ subjectRef: 'campaign-1', amountSar: 100 }));
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('refuses a blocked copy check even when holds are off, before any wallet call', async () => {
    const f = fake();
    vi.mocked(assertPreflight).mockRejectedValue(new Error('احذف العبارة الدعائية المحظورة'));
    await expect(beforeActivate(f.client, input)).rejects.toThrow('احذف العبارة الدعائية المحظورة');
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('refuses Wassel-managed activation without holds with the exact explanation', async () => {
    const f = fake();
    await expect(beforeActivate(f.client, { ...input, connectionMode: 'wassel_managed' })).rejects.toMatchObject({
      status: 503, code: 'managed_holds_disabled', message: 'تفعيل الإعلانات المدفوعة من وصل غير مفعّل بعد',
    });
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('requires holds for Wassel-paid Google even though the customer is client-owned', async () => {
    const f = fake();
    const google = { ...input, platform: 'google_ads' as const, payer: 'wassel' as const };
    await expect(beforeActivate(f.client, google)).rejects.toMatchObject({ code: 'managed_holds_disabled' });
    expect(f.rpc).not.toHaveBeenCalled();

    vi.mocked(adsHoldsEnabled).mockReturnValue(true);
    await expect(beforeActivate(f.client, google)).rejects.toMatchObject({ code: 'platform_billing_unavailable' });
    expect(f.rpc).not.toHaveBeenCalled();

    vi.mocked(googleCampaignsEnabled).mockReturnValue(true);
    const held = fake({ responses: { app_ad_hold_open: { ok: true, hold_id: 'google-hold', amount_held: 130, mode: 'wallet' } } });
    await expect(beforeActivate(held.client, google)).resolves.toMatchObject({ holdId: 'google-hold', amountHeld: 130 });
    expect(held.rpc).toHaveBeenCalledWith('app_ad_hold_open', {
      p_platform: 'google_ads', p_campaign_ref: 'campaign-1', p_lifetime_budget: 100, p_ends_at: input.endsAt,
    });
  });

  it('keeps a client-paid client-owned Google account on the existing no-hold behavior', async () => {
    const f = fake();
    await expect(beforeActivate(f.client, { ...input, platform: 'google_ads', payer: 'client' })).resolves.toBeNull();
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('refuses activation when the wallet cannot hold the required amount', async () => {
    vi.mocked(adsHoldsEnabled).mockReturnValue(true);
    const f = fake({ responses: { app_ad_hold_open: { ok: false, reason: 'wallet_insufficient', needed: 130 } } });
    await expect(beforeActivate(f.client, managed)).rejects.toMatchObject({
      status: 402, code: 'wallet_insufficient', neededSar: 130, message: 'الرصيد لا يكفي: تحتاج 130 ر.س في المحفظة لتفعيل هذه الحملة',
    });
    expect(f.rpc).toHaveBeenCalledWith('app_ad_hold_open', {
      p_platform: 'meta', p_campaign_ref: 'campaign-1', p_lifetime_budget: 100, p_ends_at: input.endsAt,
    });
  });

  it('holds lifetime budget ×1.30, treats shadow as success, and adds no VAT', async () => {
    vi.mocked(adsHoldsEnabled).mockReturnValue(true);
    const f = fake({ responses: { app_ad_hold_open: { ok: true, hold_id: 'hold-1', amount_held: 130, mode: 'shadow' } } });
    await expect(beforeActivate(f.client, { ...managed, externalCampaignId: '1234567' })).resolves.toMatchObject({ holdId: 'hold-1', amountHeld: 130, mode: 'shadow' });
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
    await expect(beforeBudgetIncrease(f.client, { ...managed, lifetimeBudgetSar: 150, previousLifetimeBudgetSar: 100 })).resolves.toMatchObject({ amountHeld: 195 });
    expect(assertPreflight).not.toHaveBeenCalled();
    expect(f.rpc).toHaveBeenCalledWith('app_ad_hold_increase', { p_hold: 'hold-1', p_lifetime_budget: 150, p_ends_at: input.endsAt });
  });

  it('holds nothing for a client-owned account even with holds on (no double charge)', async () => {
    vi.mocked(adsHoldsEnabled).mockReturnValue(true);
    const f = fake();
    await expect(beforeActivate(f.client, input)).resolves.toBeNull();
    await expect(beforeBudgetIncrease(f.client, { ...input, lifetimeBudgetSar: 150, previousLifetimeBudgetSar: 100 })).resolves.toBeNull();
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('raises a budget past SAR 5,000 with no Wassel review (owner, 13 November 2026)', async () => {
    const f = fake();
    vi.mocked(assertPreflight).mockRejectedValue(new Error('must not be called'));
    await expect(beforeBudgetIncrease(f.client, { ...input, lifetimeBudgetSar: 40000, previousLifetimeBudgetSar: 4000 })).resolves.toBeNull();
    expect(assertPreflight).not.toHaveBeenCalled();
  });

  it('opens no Wassel hold on a platform whose spend is not settled', async () => {
    vi.mocked(adsHoldsEnabled).mockReturnValue(true);
    const f = fake();
    await expect(beforeActivate(f.client, { ...managed, platform: 'tiktok' })).rejects.toMatchObject({ code: 'platform_billing_unavailable' });
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('explains a closed hold instead of a wallet failure', async () => {
    vi.mocked(adsHoldsEnabled).mockReturnValue(true);
    const f = fake({ responses: { app_ad_hold_open: { ok: false, reason: 'hold_closed', hold_id: 'hold-1' } } });
    await expect(beforeActivate(f.client, managed)).rejects.toMatchObject({ status: 409, code: 'hold_closed' });
  });

  it('cancels an open hold when the platform refuses the turn-on', async () => {
    const f = fake({ hold: { id: 'hold-1', status: 'open' }, responses: { app_ad_hold_cancel: { ok: true, released_sar: 130 } } });
    await expect(cancelHold(f.client, 'meta', 'campaign-1')).resolves.toMatchObject({ ok: true });
    expect(f.rpc).toHaveBeenCalledWith('app_ad_hold_cancel', { p_hold: 'hold-1' });
    const none = fake();
    await expect(cancelHold(none.client, 'meta', 'campaign-1')).resolves.toBeNull();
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

  it('closes every hold that ended 3 days ago and keeps going after a failure', async () => {
    const f = fake({ list: [{ id: 'hold-1' }, { id: 'hold-2' }], responses: { app_ad_hold_close: [
      { ok: false, reason: 'wallet_unavailable' }, { ok: true, total_settled: 52 },
    ] } });
    const now = Date.parse('2026-11-20T00:00:00Z');
    await expect(closeDueHolds(f.client, now, true)).resolves.toEqual([
      { holdId: 'hold-1', ok: false, reason: 'wallet_unavailable' }, { holdId: 'hold-2', ok: true },
    ]);
    await expect(closeDueHolds(f.client, now, false)).resolves.toEqual([]);
  });

  it('selects due early-close holds, syncs Google before closing and marks only Google ENDED', async () => {
    const google = { id: 'google-hold', platform: 'google_ads', campaign_ref: 'campaign-google', external_campaign_id: '42', opened_at: '2026-11-01T00:00:00Z', status: 'open' };
    const meta = { id: 'meta-hold', platform: 'meta', campaign_ref: 'campaign-meta', external_campaign_id: '43', opened_at: '2026-11-01T00:00:00Z', status: 'open' };
    const f = fake({ list: [google, meta], responses: { app_ad_hold_close: [{ ok: true, released_sar: 50 }, { ok: true, released_sar: 60 }] } });
    const syncGoogleHold = vi.fn(async () => []);
    const now = Date.parse('2026-11-20T00:00:00Z');
    await expect(closeDueHolds(f.client, now, true, { syncGoogleHold })).resolves.toEqual([
      { holdId: 'google-hold', ok: true }, { holdId: 'meta-hold', ok: true },
    ]);
    expect(f.ors).toEqual(['ends_at.lte.2026-11-17T00:00:00.000Z,early_close_requested_at.lte.2026-11-19T00:00:00.000Z']);
    expect(syncGoogleHold).toHaveBeenCalledOnce();
    expect(syncGoogleHold).toHaveBeenCalledWith(f.client, google, now);
    expect(syncGoogleHold.mock.invocationCallOrder[0]).toBeLessThan(f.rpc.mock.invocationCallOrder[0]!);
    expect(f.rpc).toHaveBeenNthCalledWith(1, 'app_ad_hold_close', { p_hold: 'google-hold' });
    expect(f.rpc).toHaveBeenNthCalledWith(2, 'app_ad_hold_close', { p_hold: 'meta-hold' });
    expect(f.updates).toEqual([{ table: 'app_ad_platform_objects', value: { status: 'ENDED' } }]);
  });

  it('keeps a Google hold open when its pre-close sync fails and still closes a Meta hold', async () => {
    const google = { id: 'google-hold', platform: 'google_ads', campaign_ref: 'campaign-google', external_campaign_id: '42', opened_at: '2026-11-01T00:00:00Z', status: 'open' };
    const meta = { id: 'meta-hold', platform: 'meta', campaign_ref: 'campaign-meta', external_campaign_id: '43', opened_at: '2026-11-01T00:00:00Z', status: 'open' };
    const f = fake({ list: [google, meta], responses: { app_ad_hold_close: { ok: true, released_sar: 60 } } });
    await expect(closeDueHolds(f.client, Date.parse('2026-11-20T00:00:00Z'), true, {
      syncGoogleHold: async () => { throw new Error('documented fake Google sync failure'); },
    })).resolves.toEqual([{ holdId: 'google-hold', ok: false, reason: 'close_failed' }, { holdId: 'meta-hold', ok: true }]);
    expect(f.rpc).toHaveBeenCalledOnce();
    expect(f.rpc).toHaveBeenCalledWith('app_ad_hold_close', { p_hold: 'meta-hold' });
    expect(f.updates).toEqual([]);
  });

  it('syncs a due LinkedIn early-close hold before closing it and marks the LinkedIn campaign ENDED', async () => {
    const linkedin = { id: 'linkedin-hold', platform: 'linkedin', campaign_ref: 'campaign-linkedin', external_campaign_id: '360035215', opened_at: '2026-11-01T00:00:00Z', status: 'open' };
    const f = fake({ list: [linkedin], responses: { app_ad_hold_close: { ok: true, released_sar: 40 } } });
    const syncLinkedinHold = vi.fn(async () => []);
    const syncGoogleHold = vi.fn(async () => []);
    const now = Date.parse('2026-11-20T00:00:00Z');
    await expect(closeDueHolds(f.client, now, true, { syncGoogleHold, syncLinkedinHold })).resolves.toEqual([{ holdId: 'linkedin-hold', ok: true }]);
    expect(syncLinkedinHold).toHaveBeenCalledWith(f.client, linkedin, now);
    expect(syncGoogleHold).not.toHaveBeenCalled();
    expect(syncLinkedinHold.mock.invocationCallOrder[0]).toBeLessThan(f.rpc.mock.invocationCallOrder[0]!);
    expect(f.updates).toEqual([{ table: 'app_ad_platform_objects', value: { status: 'ENDED' } }]);
  });

  it('keeps an unbound Google hold open without syncing or closing it', async () => {
    const google = { id: 'google-hold', platform: 'google_ads', campaign_ref: 'campaign-google', external_campaign_id: null, opened_at: '2026-11-01T00:00:00Z', status: 'open' };
    const f = fake({ list: [google] });
    const syncGoogleHold = vi.fn(async () => []);
    await expect(closeDueHolds(f.client, Date.parse('2026-11-20T00:00:00Z'), true, { syncGoogleHold })).resolves.toEqual([
      { holdId: 'google-hold', ok: false, reason: 'campaign_binding_required' },
    ]);
    expect(syncGoogleHold).not.toHaveBeenCalled();
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('keeps importing other campaigns when one hold cannot settle', async () => {
    const f = fake({ list: [{ id: 'hold-1', external_campaign_id: '111' }, { id: 'hold-2', external_campaign_id: '222' }], hold: subjectRow,
      responses: { app_ad_spend_record: [{ ok: false, reason: 'wallet_unavailable' }, { ok: true, amount_settled: 52, total_settled: 52, over_budget: false }] } });
    const rows = [{ meta_id: '111', day: '2026-11-10', spend: 40, impressions: 1, clicks: 1 }, { meta_id: '222', day: '2026-11-10', spend: 40, impressions: 1, clicks: 1 }];
    const results = await settleMetaDailyRows(f.client, rows, { enabled: true });
    expect(results.map(r => r.ok)).toEqual([false, true]);
  });
});

describe('Meta connection mode from the registry (B7, BW-4)', () => {
  function registry(rows: Record<string, unknown>[], extra: Record<string, Record<string, unknown>[]> = {}) {
    const tables: Record<string, Record<string, unknown>[]> = { app_social_connections: rows, ...extra };
    const from = vi.fn((table: string) => {
      const filters: [string, unknown][] = [];
      const builder: Record<string, unknown> = {};
      builder.select = vi.fn(() => builder);
      builder.eq = vi.fn((column: string, value: unknown) => { filters.push([column, value]); return builder; });
      builder.then = (resolve: (value: unknown) => unknown) => resolve({
        data: (tables[table] ?? []).filter(row => filters.every(([column, value]) => (row[column] ?? (column === 'platform' ? 'meta' : undefined)) === value)),
        error: null,
      });
      return builder;
    });
    return { from, rpc: vi.fn() } as unknown as BillingClient;
  }
  const row = (kind: string, external: string, mode: string, parent: string | null = null, platform = 'meta') => ({
    id: `${kind}-${external}`, account_kind: kind, external_id: external, parent_external_id: parent,
    health: 'connected', token_expires_at: null, mode, platform,
  });
  const noMode: ActivationBillingInput = { ...input, connectionMode: undefined };

  it('holds for a Wassel-managed account stored as act_<id> (refused while holds are off)', async () => {
    const client = registry([row('business', '111', 'wassel_managed'), row('ad_account', 'act_123', 'wassel_managed', '111')]);
    await expect(beforeActivate(client, noMode)).rejects.toMatchObject({ code: 'managed_holds_disabled' });
  });

  it('treats the environment account with no registry row as Wassel\'s own: a hold is required', async () => {
    await expect(beforeActivate(registry([]), noMode)).rejects.toMatchObject({ code: 'managed_holds_disabled' });
  });

  it('holds nothing for the client\'s own chosen account', async () => {
    const { socialConnectCapability } = await import('../../../src/lib/isolation/socialConnect.js');
    const originalCapability = structuredClone(socialConnectCapability);
    socialConnectCapability.connectEnabled = true;
    socialConnectCapability.platforms.meta.enabled = true;
    socialConnectCapability.metaAdAccountPickerEnabled = true;
    vi.stubEnv('APP_CONNECT_ENABLED', 'true');
    try {
      const client = registry([
        row('business', '555', 'client_owned'), row('ad_account', 'act_101', 'client_owned', '555'),
        row('page', '134895793791914', 'client_owned', null, 'facebook'), row('ig_account', '17841405822304914', 'client_owned', '134895793791914', 'instagram'),
      ], {
        app_meta_campaign_identity: [{ page_connection_id: 'page-134895793791914', ig_connection_id: 'ig_account-17841405822304914' }],
        app_meta_login_assets: [
          { business_connection_id: 'business-555', connection_id: 'page-134895793791914', kind: 'page' },
          { business_connection_id: 'business-555', connection_id: 'ig_account-17841405822304914', kind: 'ig_account' },
        ],
      });
      await expect(beforeActivate(client, noMode)).resolves.toBeNull();
      // A client login with nothing chosen refuses instead of guessing.
      const unchosen = registry([row('business', '555', 'client_owned')]);
      await expect(beforeActivate(unchosen, noMode)).rejects.toMatchObject({ code: 'connection_mode_unavailable' });
    } finally {
      Object.assign(socialConnectCapability, structuredClone(originalCapability));
    }
  });
});

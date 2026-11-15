import { describe, expect, it, vi } from 'vitest';
import { chargeMetaClientFees } from './clientFee';
import type { ManagedMetaRegistry } from './managed';

const row = { meta_id: '120200000000001', day: '2026-11-14', spend: 100, impressions: 10, clicks: 1 };
const account = (mode: 'client_owned' | 'wassel_managed'): ManagedMetaRegistry => ({
  mode,
  business: { id: 'b', account_kind: 'business', external_id: '111', parent_external_id: null, health: 'connected', token_expires_at: null },
  adAccount: { id: 'a', account_kind: 'ad_account', external_id: 'act_1234567890', parent_external_id: '111', health: 'connected', token_expires_at: null },
});

describe('Meta client fee on real spend (B23)', () => {
  it('charges nothing and reads nothing while metaClientFeeEnabled is off (as shipped)', async () => {
    const rpc = vi.fn();
    const registry = vi.fn();
    const client = { rpc, from: vi.fn() } as never;
    await expect(chargeMetaClientFees(client, [row], { registry })).resolves.toEqual([]);
    await expect(chargeMetaClientFees(client, [row], { enabled: false, registry })).resolves.toEqual([]);
    expect(registry).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('charges only on a client-owned account, never on a Wassel-paid one', async () => {
    const rpc = vi.fn();
    await expect(chargeMetaClientFees({ rpc, from: vi.fn() } as never, [row], { enabled: true, registry: async () => account('wassel_managed') })).resolves.toEqual([]);
    await expect(chargeMetaClientFees({ rpc, from: vi.fn() } as never, [row], { enabled: true, registry: async () => null })).resolves.toEqual([]);
    await expect(chargeMetaClientFees({ rpc, from: vi.fn() } as never, [row], { enabled: true, registry: async () => { throw new Error('down'); } })).resolves.toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('records each campaign day through the database, which charges only the fee', async () => {
    const rpc = vi.fn(async (name: string) => ({ data: name === 'app_ad_client_fee_retry' ? { tried: 0, ok: 0, reasons: {} } : { ok: true, fee_sar: 30, charged_sar: 30, mode: 'wallet' }, error: null }));
    const log = vi.fn();
    const results = await chargeMetaClientFees({ rpc, from: vi.fn() } as never, [row, { ...row, meta_id: 'x' }], { enabled: true, registry: async () => account('client_owned'), log });
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenLastCalledWith('app_ad_client_fee_retry', { p_limit: 200 });
    expect(rpc).toHaveBeenCalledWith('app_ad_client_fee_record', {
      p_platform: 'meta', p_ad_account: 'act_1234567890', p_external_campaign_id: '120200000000001', p_day: '2026-11-14', p_platform_spend: 100,
    });
    expect(results).toEqual([
      { campaign: '120200000000001', day: '2026-11-14', ok: true, feeSar: 30, chargedSar: 30 },
      { campaign: 'x', day: '2026-11-14', ok: false, reason: 'invalid_row' },
    ]);
    expect(log).toHaveBeenCalledWith('Meta client fee: not every day was charged.', expect.objectContaining({ days: 1, reasons: { invalid_row: 1 } }));
  });

  it('stays quiet for campaigns outside the fee scope', async () => {
    const rpc = vi.fn(async (name: string) => ({ data: name === 'app_ad_client_fee_retry' ? { tried: 0, ok: 0, reasons: {} } : { ok: false, reason: 'not_wassel_campaign' }, error: null }));
    const log = vi.fn();
    await chargeMetaClientFees({ rpc, from: vi.fn() } as never, [row], { enabled: true, registry: async () => account('client_owned'), log });
    expect(log).not.toHaveBeenCalled();
  });

  it('keeps going after one refused day', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: { ok: false, reason: 'wallet_insufficient', fee_sar: 30, not_charged_sar: 30 }, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'down' } })
      .mockResolvedValueOnce({ data: { tried: 1, ok: 0, reasons: { wallet_insufficient: 1 } }, error: null });
    const log = vi.fn();
    const results = await chargeMetaClientFees({ rpc, from: vi.fn() } as never, [row, { ...row, day: '2026-11-13' }], { enabled: true, registry: async () => account('client_owned'), log });
    expect(results.map(result => result.reason)).toEqual(['wallet_insufficient', 'database_unavailable']);
    expect(log).toHaveBeenCalledWith('Meta client fee: not every day was charged.', expect.objectContaining({ days: 2, notChargedSar: 30 }));
  });
});

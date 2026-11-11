import { describe, expect, it, vi } from 'vitest';
import { canSpend, holdOpen, holdRelease, holdSettle, meterRecord, subscriptionActivate, subscriptionEnd, WALLET_SERVICES, WALLET_UNAVAILABLE, type WalletResult } from './wallet';

const success: WalletResult = { ok: true, mode: 'wallet', allowed: true };
const fakeDb = (result: { data?: unknown; error?: { message: string } | null } = { data: success }) => {
  const rpc = vi.fn(async () => ({ data: result.data ?? null, error: result.error ?? null }));
  return { db: { rpc }, rpc };
};

describe('wallet service-role wrappers', () => {
  it('names every meter and subscription service in the contract', () => {
    expect(WALLET_SERVICES).toEqual(expect.arrayContaining(['ai', 'ads_spend', 'pitr', 'calling_minute', 'whatsapp_official_marketing']));
    expect(WALLET_SERVICES).not.toContain('calling_seat');
    expect(new Set(WALLET_SERVICES).size).toBe(WALLET_SERVICES.length);
  });

  it('records a meter with its idempotency ref, optional hold and metadata', async () => {
    const { db, rpc } = fakeDb();
    await expect(meterRecord(db, 'ai', 2.5, 'event-1', { source: 'test' }, 'hold-1')).resolves.toEqual(success);
    expect(rpc).toHaveBeenCalledWith('app_meter_record', {
      p_service: 'ai', p_quantity: 2.5, p_ref: 'event-1', p_meta: { source: 'test' }, p_hold_ref: 'hold-1',
    });
  });

  it('opens, settles and releases holds', async () => {
    const { db, rpc } = fakeDb();
    await holdOpen(db, 'ads', 1300, 'campaign-1', '2026-11-12T00:00:00Z', { campaign: 'synthetic' });
    await holdSettle(db, 'campaign-1', 400, true, { source: 'synthetic' });
    await holdRelease(db, 'campaign-1', 'cancelled');
    expect(rpc.mock.calls).toEqual([
      ['app_wallet_hold_open', { p_service: 'ads', p_amount_sar: 1300, p_ref: 'campaign-1', p_expires_at: '2026-11-12T00:00:00Z', p_meta: { campaign: 'synthetic' } }],
      ['app_wallet_hold_settle', { p_ref: 'campaign-1', p_settled_total_sar: 400, p_final: true, p_meta: { source: 'synthetic' } }],
      ['app_wallet_hold_release', { p_ref: 'campaign-1', p_reason: 'cancelled' }],
    ]);
  });

  it('checks spending and activates or ends subscriptions', async () => {
    const { db, rpc } = fakeDb();
    await canSpend(db, 'ai', 12.3456);
    await subscriptionActivate(db, 'pitr', 1, 'pitr:synthetic', { request_id: 'request-1' });
    await subscriptionEnd(db, 'pitr:synthetic');
    expect(rpc.mock.calls).toEqual([
      ['app_wallet_can_spend', { p_service: 'ai', p_amount_sar: 12.3456 }],
      ['app_subscription_activate', { p_item: 'pitr', p_quantity: 1, p_ref: 'pitr:synthetic', p_meta: { request_id: 'request-1' } }],
      ['app_subscription_end', { p_ref: 'pitr:synthetic', p_at_period_end: true }],
    ]);
  });

  it.each([
    ['database error', { data: null, error: { message: 'offline' } }],
    ['empty answer', { data: null }],
    ['malformed answer', { data: { ok: 'yes', allowed: true } }],
    ['success without a mode', { data: { ok: true, allowed: true } }],
    ['business refusal without a mode', { data: { ok: false, reason: 'insufficient_funds' } }],
  ])('fails closed on %s', async (_name, answer) => {
    const { db } = fakeDb(answer);
    await expect(canSpend(db, 'ai', 1)).resolves.toEqual(WALLET_UNAVAILABLE);
  });

  it('fails closed with an explicit unavailable mode when the client throws', async () => {
    const db = { rpc: vi.fn(async () => { throw new Error('offline'); }) };
    await expect(canSpend(db, 'ai', 1)).resolves.toEqual({ ok: false, mode: 'unavailable', reason: 'wallet_unavailable' });
  });

  it('preserves a database business refusal instead of allowing it', async () => {
    const { db } = fakeDb({ data: { ok: false, mode: 'wallet', reason: 'insufficient_balance' } });
    await expect(canSpend(db, 'ai', 1)).resolves.toEqual({ ok: false, mode: 'wallet', reason: 'insufficient_balance' });
  });
});

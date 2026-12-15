import { describe, expect, it, vi } from 'vitest';
import { whatsappCloudCapability } from '../../../src/lib/isolation/whatsappCloud';
import { estimateCloudBroadcast, scheduleCloudBroadcast, unscheduleCloudBroadcast } from './broadcastBilling';

function backend(overrides: Record<string, unknown> = {}) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const database = {
    calls,
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      if (name === 'app_whatsapp_broadcast_estimate') return { data: { count: 3, price_sar: 0.2, total_sar: 0.6, currency: 'SAR', ...(overrides.estimate as object ?? {}) }, error: null };
      if (name === 'app_wallet_hold_open') return { data: overrides.hold ?? { ok: true, mode: 'shadow', charged_sar: 0 }, error: null };
      if (name === 'app_wallet_hold_release') return { data: { ok: true }, error: null };
      if (name === 'app_whatsapp_broadcast_unschedule') return overrides.unscheduleError ? { data: null, error: overrides.unscheduleError } : { data: { broadcast: { id: args.p_id, status: 'draft' }, hold: overrides.unscheduleHold ?? null }, error: null };
      if (name === 'app_whatsapp_broadcast_schedule') return { data: { id: args.p_id, status: 'scheduled' }, error: overrides.scheduleError ?? null };
      return { data: null, error: null };
    }),
  };
  return database;
}
const input = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', version: 1, at: null };

describe('broadcast wallet boundary', () => {
  it('makes no wallet call with route 3, the default', async () => {
    const db = backend();
    await scheduleCloudBroadcast(input, db, db);
    expect(db.calls.map((call) => call.name)).toEqual(['app_whatsapp_broadcast_schedule']);
  });

  it('refuses scheduling when the opt-in wallet hold fails', async () => {
    const db = backend({ hold: { ok: false, reason: 'insufficient_funds' } });
    await expect(scheduleCloudBroadcast(input, db, db, { ...whatsappCloudCapability, walletMetaBillingEnabled: true }))
      .rejects.toMatchObject({ status: 402, body: { code: 'WALLET_HOLD_REFUSED' } });
    expect(db.calls.some((call) => call.name === 'app_whatsapp_broadcast_schedule')).toBe(false);
  });

  it('opens the exact hold before scheduling and uses the database estimate', async () => {
    const db = backend();
    await scheduleCloudBroadcast(input, db, db, { ...whatsappCloudCapability, walletMetaBillingEnabled: true });
    expect(db.calls.map((call) => call.name)).toEqual([
      'app_whatsapp_broadcast_estimate', 'app_wallet_hold_open', 'app_whatsapp_broadcast_hold', 'app_whatsapp_broadcast_schedule',
    ]);
    expect(db.calls[1]?.args).toMatchObject({ p_service: 'whatsapp_official_marketing', p_amount_sar: 0.6, p_ref: expect.stringMatching(new RegExp(`^wa_bcast:${input.id}:[0-9a-f]{8}$`)) });
    // The same reference is recorded on the broadcast, and a second scheduling gets a new one.
    expect(db.calls[2]?.args.p_ref).toBe(db.calls[1]?.args.p_ref);
    const again = backend();
    await scheduleCloudBroadcast(input, again, again, { ...whatsappCloudCapability, walletMetaBillingEnabled: true });
    expect(again.calls[1]?.args.p_ref).not.toBe(db.calls[1]?.args.p_ref);
  });

  it('releases the hold when scheduling fails', async () => {
    const db = backend({ scheduleError: { message: 'version_mismatch' } });
    await expect(scheduleCloudBroadcast(input, db, db, { ...whatsappCloudCapability, walletMetaBillingEnabled: true })).rejects.toThrow('version_mismatch');
    expect(db.calls.some((call) => call.name === 'app_wallet_hold_release')).toBe(true);
    expect(db.calls.some((call) => call.name === 'app_whatsapp_broadcast_hold_clear')).toBe(true);
  });

  it('refuses an unavailable estimate before opening a hold', async () => {
    const db = backend({ estimate: { price_sar: null, total_sar: null } });
    await expect(scheduleCloudBroadcast(input, db, db, { ...whatsappCloudCapability, walletMetaBillingEnabled: true }))
      .rejects.toMatchObject({ body: { code: 'ESTIMATE_UNAVAILABLE' } });
    expect(db.calls.some((call) => call.name === 'app_wallet_hold_open')).toBe(false);
  });
});

describe('broadcast estimate basis (S2 BW-S2-1)', () => {
  it("route 3 shows Meta's list rate, never Wassel's resale price", async () => {
    const db = backend({ estimate: { meta_price_usd: 0.05, meta_price_sar: 0.1875, meta_total_sar: 0.56 } });
    await expect(estimateCloudBroadcast(input.id, db)).resolves.toEqual({ count: 3, basis: 'meta_list', price_sar: 0.1875, total_sar: 0.56, price_usd: 0.05, currency: 'SAR' });
  });

  it('route 3 without a recorded list rate gives the count only (also against a database before the change)', async () => {
    const db = backend();
    await expect(estimateCloudBroadcast(input.id, db)).resolves.toEqual({ count: 3, basis: 'meta_list', price_sar: null, total_sar: null, price_usd: null, currency: 'SAR' });
  });

  it('route 1 keeps the wallet price the hold uses', async () => {
    const db = backend({ estimate: { meta_price_sar: 0.1875, meta_total_sar: 0.56 } });
    await expect(estimateCloudBroadcast(input.id, db, { ...whatsappCloudCapability, walletMetaBillingEnabled: true }))
      .resolves.toMatchObject({ basis: 'wallet', price_sar: 0.2, total_sar: 0.6 });
  });
});

describe('back to drafts', () => {
  const back = { id: input.id, version: 3 };

  it('returns the draft and makes no wallet call when nothing was held (route 3)', async () => {
    const db = backend();
    expect(await unscheduleCloudBroadcast(back, db)).toEqual({ id: input.id, status: 'draft' });
    expect(db.calls).toEqual([{ name: 'app_whatsapp_broadcast_unschedule', args: { p_id: input.id, p_version: 3 } }]);
  });

  it('releases the hold the function handed back', async () => {
    const db = backend({ unscheduleHold: `wa_bcast:${input.id}` });
    await unscheduleCloudBroadcast(back, db);
    const release = db.calls.find((call) => call.name === 'app_wallet_hold_release');
    expect(release?.args).toMatchObject({ p_ref: `wa_bcast:${input.id}` });
  });

  it.each([
    ['broadcast_started', 409, 'BROADCAST_STARTED'], ['broadcast_changed', 409, 'BROADCAST_CHANGED'],
    ['broadcast_not_scheduled', 409, 'BROADCAST_NOT_SCHEDULED'], ['broadcast_not_found', 404, 'BROADCAST_NOT_FOUND'],
  ])('says %s plainly', async (message, status, code) => {
    const db = backend({ unscheduleError: { message } });
    await expect(unscheduleCloudBroadcast(back, db)).rejects.toMatchObject({ status, body: { code } });
  });
});

import { whatsappCloudCapability, type CloudBinding } from '../../../src/lib/isolation/whatsappCloud.js';
import { WHATSAPP_OFFICIAL_METERS, waWalletHoldOpen, waWalletHoldRelease, walletAccepted, type WalletClient } from '../whatsappBilling.js';
import { HaberchatError } from '../whatsappTypes.js';

export interface BroadcastEstimate {
  count: number;
  price_sar: number | null;
  total_sar: number | null;
  currency: 'SAR';
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('The broadcast request returned no result.');
  return value as Record<string, unknown>;
}

export async function estimateCloudBroadcast(id: string, database: WalletClient): Promise<BroadcastEstimate> {
  const { data, error } = await database.rpc('app_whatsapp_broadcast_estimate', { p_id: id });
  if (error) throw new Error(`Broadcast estimate failed: ${error.message}`);
  const result = object(data);
  const count = Number(result.count);
  const price = result.price_sar === null ? null : Number(result.price_sar);
  const total = result.total_sar === null ? null : Number(result.total_sar);
  if (!Number.isInteger(count) || count < 0 || (price !== null && (!Number.isFinite(price) || price < 0)) || (total !== null && (!Number.isFinite(total) || total < 0))) {
    throw new Error('Broadcast estimate is unavailable.');
  }
  return { count, price_sar: price, total_sar: total, currency: 'SAR' };
}

export async function scheduleCloudBroadcast(
  input: { id: string; version: number; at: string | null },
  caller: WalletClient,
  service: WalletClient,
  binding: CloudBinding = whatsappCloudCapability,
): Promise<unknown> {
  const ref = `wa_bcast:${input.id}`;
  let held = false;
  if (binding.walletMetaBillingEnabled) {
    const estimate = await estimateCloudBroadcast(input.id, caller);
    if (estimate.total_sar === null) throw new HaberchatError(409, 'The broadcast cost estimate is unavailable.', { code: 'ESTIMATE_UNAVAILABLE' });
    const result = await waWalletHoldOpen(service, WHATSAPP_OFFICIAL_METERS.marketing, estimate.total_sar, ref);
    if (!walletAccepted(result)) throw new HaberchatError(402, 'The wallet refused this broadcast hold. Nothing was scheduled.', { code: 'WALLET_HOLD_REFUSED' });
    held = true;
    const { error } = await service.rpc('app_whatsapp_broadcast_hold', { p_id: input.id, p_amount: estimate.total_sar });
    if (error) {
      await waWalletHoldRelease(service, ref, 'broadcast_hold_not_recorded').catch(() => ({ ok: false }));
      throw new Error(`Broadcast hold could not be recorded: ${error.message}`);
    }
  }
  const { data, error } = await caller.rpc('app_whatsapp_broadcast_schedule', { p_id: input.id, p_at: input.at, p_version: input.version });
  if (error) {
    if (held) {
      await waWalletHoldRelease(service, ref, 'broadcast_not_scheduled').catch(() => ({ ok: false }));
      await service.rpc('app_whatsapp_broadcast_hold_clear', { p_id: input.id });
    }
    throw new Error(`Broadcast was not scheduled: ${error.message}`);
  }
  return data;
}

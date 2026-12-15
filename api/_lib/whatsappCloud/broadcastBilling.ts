import { randomUUID } from 'node:crypto';
import { whatsappCloudCapability, type CloudBinding } from '../../../src/lib/isolation/whatsappCloud.js';
import { WHATSAPP_OFFICIAL_METERS, waWalletHoldOpen, waWalletHoldRelease, walletAccepted, type WalletClient } from '../whatsappBilling.js';
import { HaberchatError } from '../whatsappTypes.js';

/**
 * `basis` says what the price is. Route 3 (the default, the client's card pays Meta): `meta_list`, Meta's list
 * rate as recorded in the price list, with no Wassel margin; null when none is recorded. Route 1 (wallet-paid
 * Meta, opt-in): `wallet`, Wassel's wallet price, which the hold uses.
 */
export interface BroadcastEstimate {
  count: number;
  basis: 'meta_list' | 'wallet';
  price_sar: number | null;
  total_sar: number | null;
  price_usd: number | null;
  currency: 'SAR';
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('The broadcast request returned no result.');
  return value as Record<string, unknown>;
}

const amount = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) throw new Error('Broadcast estimate is unavailable.');
  return number;
};

export async function estimateCloudBroadcast(id: string, database: WalletClient, binding: CloudBinding = whatsappCloudCapability): Promise<BroadcastEstimate> {
  const { data, error } = await database.rpc('app_whatsapp_broadcast_estimate', { p_id: id });
  if (error) throw new Error(`Broadcast estimate failed: ${error.message}`);
  const result = object(data);
  const count = Number(result.count);
  if (!Number.isInteger(count) || count < 0) throw new Error('Broadcast estimate is unavailable.');
  if (binding.walletMetaBillingEnabled) {
    return { count, basis: 'wallet', price_sar: amount(result.price_sar), total_sar: amount(result.total_sar), price_usd: null, currency: 'SAR' };
  }
  // Route 3 never shows Wassel's resale price: only Meta's list rate, or nothing.
  return { count, basis: 'meta_list', price_sar: amount(result.meta_price_sar), total_sar: amount(result.meta_total_sar), price_usd: amount(result.meta_price_usd), currency: 'SAR' };
}

export async function scheduleCloudBroadcast(
  input: { id: string; version: number; at: string | null },
  caller: WalletClient,
  service: WalletClient,
  binding: CloudBinding = whatsappCloudCapability,
): Promise<unknown> {
  // Each scheduling holds under its own reference: after going back to drafts the old one is released, and the wallet
  // keeps a released reference, so reusing it would answer «already open» and hold nothing.
  const ref = `wa_bcast:${input.id}:${randomUUID().slice(0, 8)}`;
  let held = false;
  if (binding.walletMetaBillingEnabled) {
    const estimate = await estimateCloudBroadcast(input.id, caller, binding);
    if (estimate.total_sar === null) throw new HaberchatError(409, 'The broadcast cost estimate is unavailable.', { code: 'ESTIMATE_UNAVAILABLE' });
    const result = await waWalletHoldOpen(service, WHATSAPP_OFFICIAL_METERS.marketing, estimate.total_sar, ref);
    if (!walletAccepted(result)) throw new HaberchatError(402, 'The wallet refused this broadcast hold. Nothing was scheduled.', { code: 'WALLET_HOLD_REFUSED' });
    held = true;
    const { error } = await service.rpc('app_whatsapp_broadcast_hold', { p_id: input.id, p_amount: estimate.total_sar, p_ref: ref });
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
    if (error.message === 'template_values_changed') {
      throw new HaberchatError(409, 'The template now asks for different values. Open the broadcast, check its values and save it, then schedule it.', { code: 'TEMPLATE_VALUES_CHANGED' });
    }
    throw new Error(`Broadcast was not scheduled: ${error.message}`);
  }
  return data;
}

const UNSCHEDULE_REFUSALS: Record<string, [number, string, string]> = {
  broadcast_not_found: [404, 'BROADCAST_NOT_FOUND', 'This broadcast no longer exists.'],
  broadcast_not_scheduled: [409, 'BROADCAST_NOT_SCHEDULED', 'Only a scheduled broadcast goes back to drafts.'],
  broadcast_changed: [409, 'BROADCAST_CHANGED', 'The broadcast changed since you opened it. Reload and try again.'],
  broadcast_started: [409, 'BROADCAST_STARTED', 'Sending has started, so it cannot go back to drafts. Stop it instead.'],
};

/**
 * A scheduled broadcast that has not started goes back to drafts so it can be edited before it is sent. The caller
 * holds whatsapp.broadcasts.send (the endpoint checks it); the function runs as the service under the claim's lock and
 * hands back the wallet hold (wallet-paid Meta only), which is released here, with one retry. A release that still
 * fails is logged with its reference, not thrown: the broadcast is already a draft, and the hold (which has no expiry)
 * must be released from the log.
 */
export async function unscheduleCloudBroadcast(input: { id: string; version: number }, service: WalletClient): Promise<unknown> {
  const { data, error } = await service.rpc('app_whatsapp_broadcast_unschedule', { p_id: input.id, p_version: input.version });
  if (error) {
    const refusal = UNSCHEDULE_REFUSALS[error.message];
    if (refusal) throw new HaberchatError(refusal[0], refusal[2], { code: refusal[1] });
    throw new Error(`Broadcast did not go back to drafts: ${error.message}`);
  }
  const result = object(data);
  const hold = typeof result.hold === 'string' && result.hold ? result.hold : null;
  if (hold) {
    const release = () => waWalletHoldRelease(service, hold, 'broadcast_unscheduled').catch(() => null);
    let released = await release();
    if (!walletAccepted(released)) released = await release();
    if (!walletAccepted(released)) console.error(`[whatsapp-cloud] broadcast ${input.id} hold ${hold} was not released after going back to drafts`);
  }
  return result.broadcast;
}

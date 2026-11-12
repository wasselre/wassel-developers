import { whatsappCloudCapability, type CloudBinding } from '../../../src/lib/isolation/whatsappCloud.js';
import { waMeterRecord, walletAccepted, type WalletClient } from '../whatsappBilling.js';
import { cloudLineByNumber } from './lines.js';
import type { CloudStatus } from './webhook.js';

export function billableFromPricingType(type: string | null): boolean | null {
  if (type === 'regular') return true;
  if (type?.startsWith('free_')) return false;
  // Other values are not documented by Meta (spec file); record them without charging.
  return null;
}

export interface CloudUsageResult {
  recorded: boolean;
  message_id: string;
  status: string;
  meter: string | null;
  billable: boolean | null;
  send_source: string | null;
  hold_ref: string | null;
  wallet_completed: boolean;
  charged_sar: number | null;
}

export async function meterCloudStatus(
  status: CloudStatus,
  options: { binding?: CloudBinding; lineSession?: string; database?: WalletClient } = {},
): Promise<CloudUsageResult | null> {
  const binding = options.binding ?? whatsappCloudCapability;
  if (!binding.usageMeteringEnabled) return null;
  if (status.pricingCategory === null && status.pricingModel === null && status.pricingType === null && status.billable === null) return null;
  const line = options.lineSession ?? (await cloudLineByNumber(status.phoneNumberId))?.session;
  if (!line) return null;
  const database = options.database ?? (await import('../supabaseServer.js')).getServiceSupabase();
  const { data, error } = await database.rpc('app_whatsapp_cloud_usage_prepare', {
    p_message_id: status.messageId,
    p_status: status.status,
    p_line: line,
    p_happened_at: status.at,
    p_category: status.pricingCategory,
    p_model: status.pricingModel,
    p_type: status.pricingType,
    p_deprecated_billable: status.billable,
  });
  if (error) throw new Error(`Meta usage recording failed: ${error.message}`);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Meta usage recording returned no result.');
  const event = data as unknown as CloudUsageResult;
  if (!binding.walletMetaBillingEnabled || event.billable !== true || !event.meter || event.wallet_completed) return event;
  let result = await waMeterRecord(database, event.meter, 1, status.messageId, event.hold_ref);
  if (!walletAccepted(result) && event.hold_ref && result.reason === 'hold_closed') {
    // The broadcast hold closed after prepare: detach the event and record the message as plain usage.
    // The wallet keeps the refused hold attempt under the message id, so the plain entry has its own ref.
    const { error: unholdError } = await database.rpc('app_whatsapp_cloud_usage_unhold', { p_message_id: status.messageId, p_status: status.status });
    if (unholdError) throw new Error(`Meta usage hold detach failed: ${unholdError.message}`);
    result = await waMeterRecord(database, event.meter, 1, `${status.messageId}:late`, null);
  }
  if (!walletAccepted(result)) throw new Error('Meta usage wallet metering was refused.');
  const charged = result.mode === 'shadow' ? 0 : Number(result.charged_sar);
  if (!Number.isFinite(charged) || charged < 0) throw new Error('Meta usage wallet metering returned no valid charge.');
  const { error: doneError } = await database.rpc('app_whatsapp_cloud_usage_wallet_done', {
    p_message_id: status.messageId,
    p_status: status.status,
    p_charged: charged,
  });
  if (doneError) throw new Error(`Meta usage completion failed: ${doneError.message}`);
  return { ...event, wallet_completed: true, charged_sar: charged };
}

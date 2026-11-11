import { getServiceSupabase } from './supabaseServer.js';
import { listCalls, getCall, resolveApiMaqsamConnection } from './maqsam.js';
import { ingestMaqsamCall } from './maqsamIngest.js';

export interface SyncResult { ingested: number; pendingRecordings: number; recordingFailures: number; complete: boolean; busy?: boolean; errors: string[] }
export async function syncMaqsam(phone?: string, agentEmail?: string): Promise<SyncResult> {
  const service = getServiceSupabase(); const connection = await resolveApiMaqsamConnection(); const deadline = Date.now() + 45_000;
  const result: SyncResult = { ingested: 0, pendingRecordings: 0, recordingFailures: 0, complete: false, errors: [] };
  let lease: string | null = null; let page = 1;
  let scanError: string | null = null;
  let start = Math.floor(Date.now() / 1000) - 48 * 3600; let end = Math.floor(Date.now() / 1000);
  if (!phone && !agentEmail) {
    const { data, error } = await service.rpc('app_maqsam_sync_claim');
    if (error) throw new Error('Sync cursor could not be claimed.');
    if (!data) return { ...result, busy: true };
    lease = data.lease; page = data.page;
    start = Math.floor(Date.parse(data.window_start) / 1000); end = Math.floor(Date.parse(data.window_end) / 1000);
  }
  const ingest = async (call: Parameters<typeof ingestMaqsamCall>[0]) => {
    const saved = await ingestMaqsamCall(call, undefined, connection);
    if (!saved.skipped) result.ingested++;
    if (saved.recording === 'pending' || saved.recording === 'fetching') result.pendingRecordings++;
    if (saved.recording === 'error') result.recordingFailures++;
  };
  try {
    // Refresh long calls and old audio outside the advancing creation-time window.
    // Bound this work so a slow archive cannot starve new call discovery.
    if (!phone && !agentEmail) {
      const retryDeadline = Math.min(deadline, Date.now() + 10_000);
      const { data: active, error: activeError } = await service.from('call_logs').select('raw_event').eq('provider', 'maqsam').in('status', ['active', 'ringing']).order('updated_at').limit(3);
      if (activeError) result.errors.push('Active call refresh unavailable.');
      for (const call of active ?? []) {
        if (Date.now() >= retryDeadline) break;
        try { await ingest(await getCall({ id: call.raw_event.maqsamId }, connection)); } catch { result.errors.push('Active call refresh failed.'); }
      }
      const { data: assets, error } = await service.from('app_maqsam_assets').select('provider_id').neq('state', 'ready').lte('next_retry_at', new Date().toISOString()).order('next_retry_at').limit(10);
      if (error) result.errors.push('Recording retry queue unavailable.');
      for (const asset of assets ?? []) {
        if (Date.now() >= retryDeadline) break;
        try { await ingest(await getCall({ id: asset.provider_id }, connection)); } catch { result.errors.push('Recording retry failed.'); }
      }
    }
    const maxPage = page + (phone || agentEmail ? 3 : 10);
    while (page < maxPage && Date.now() < deadline) {
      const calls = await listCalls({ page, ...(phone ? { phone } : {}), ...(agentEmail ? { email: agentEmail } : {}), start_time: start, end_time: end }, connection);
      let pageComplete = true;
      for (const call of calls) {
        if (Date.now() >= deadline) { pageComplete = false; break; }
        try { await ingest(call); } catch { scanError = 'Call ingest failed.'; result.errors.push(scanError); pageComplete = false; }
      }
      if (!pageComplete) break; // Replay this page; successful rows/archives are idempotent.
      page++;
      if (calls.length < 100) { result.complete = true; break; }
    }
  } catch { scanError = 'Maqsam call sync failed.'; result.errors.push(scanError); }
  finally {
    if (lease) {
      const { error } = await service.rpc('app_maqsam_sync_finish', { p_lease: lease, p_page: page, p_complete: result.complete, p_error: scanError });
      if (error) throw new Error('Sync progress could not be saved.');
    }
  }
  return result;
}

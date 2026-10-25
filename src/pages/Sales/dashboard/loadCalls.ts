import type { SupabaseClient } from '@supabase/supabase-js';
import type { AppModel, AppRecord } from '@/types';
import type { IgnoredClients } from '@/lib/sales/ignoredClients';
import { phoneKey } from './callMetrics';

/** Use the caller's JWT/RLS, never the inherited unified view or a service key.
 * Keyset pagination avoids the server's 1,000-row cap and partial KPI totals.
 * Pages are as large as that cap allows: each page is a ~0.5 s round trip. */
const PAGE = 1000;
/** Only the fields the dashboard reads. The raw Maqsam payload, segments and
 * transcript are ~90% of a call record (7.5 MB of 8.3 MB for 1,326 calls); the
 * drill-down loads one call's transcript when it is opened (CallTranscript). */
export const CALL_FIELDS = ['call_time','direction','maqsam_type','agent_name','maqsam_agents','maqsam_caller','maqsam_callee','customer_phone','maqsam_state','status','maqsam_tags','maqsam_auto_tags','sentiment','maqsam_waiting_seconds','maqsam_ringing_seconds','maqsam_handling_seconds','maqsam_hold_seconds','duration_seconds','maqsam_recording_status','recording_url','maqsam_call_id','ai_summary'] as const;
const SELECT = `id,model_id,created_at,updated_at,created_by_user_id,${CALL_FIELDS.map(f => `${f}:data->${f}`).join(',')}`;
/** A projected field missing from the record arrives as null; it is kept as a
 * present null (the Maqsam import writes every one of these keys). */
const toRecord = (row: Record<string, unknown>): AppRecord => ({
  id: row.id as string, model_id: row.model_id as string, created_at: row.created_at as string, updated_at: row.updated_at as string,
  created_by_user_id: row.created_by_user_id as string | null,
  data: Object.fromEntries(CALL_FIELDS.map(f => [f, row[f] ?? null])),
});
export async function loadCalls(client: SupabaseClient, model: AppModel, signal: AbortSignal): Promise<AppRecord[]> {
  if (model.is_hardcoded) throw Error('The Calls model storage has changed. Refresh the dashboard integration.');
  const records: AppRecord[] = [];
  let cursor: string | null = null, expected: number | null = null;
  for (;;) {
    let query = client.from('records').select(SELECT, { count: cursor === null ? 'exact' : undefined }).eq('model_id',model.id).order('id').limit(PAGE).abortSignal(signal);
    if (cursor !== null) query = query.gt('id',cursor);
    const result = await query;
    if (result.error) throw result.error;
    if (cursor === null) expected = result.count;
    if (!Array.isArray(result.data)) throw Error('Calls data is unavailable.');
    const rows = result.data as unknown as Record<string, unknown>[];
    records.push(...rows.map(toRecord));
    if (records.length > 50_000) throw Error('This call history requires server-side aggregation before it can be displayed.');
    if (rows.length < PAGE) break;
    const next = rows[rows.length-1]?.id as string | undefined;
    if (!next || next === cursor) throw Error('Calls pagination did not advance.');
    cursor = next;
  }
  if (expected !== null && records.length !== expected) throw Error('Call history changed while loading. Refresh to get complete totals.');
  return records;
}
/** Calls with the phone of a «تجاهل» client or a test number are never counted
 * (owner, 2026-10-20 and 2026-10-25).
 * Any of the call's customer phone fields counts; the company numbers are
 * never in the set. */
export function withoutIgnoredCalls(records: AppRecord[], ignored: IgnoredClients): AppRecord[] {
  if (!ignored.phones.size) return records;
  return records.filter(r => ![r.data.maqsam_caller, r.data.maqsam_callee, r.data.customer_phone].some(v => { const p = phoneKey(v); return !!p && ignored.phones.has(p); }));
}

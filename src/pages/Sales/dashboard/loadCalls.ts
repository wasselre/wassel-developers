import type { SupabaseClient } from '@supabase/supabase-js';
import type { AppModel, AppRecord } from '@/types';

/** Use the caller's JWT/RLS, never the inherited unified view or a service key.
 * Keyset pagination avoids the server's 1,000-row cap and partial KPI totals.
 * Pages are as large as that cap allows: each page is a ~0.5 s round trip. */
const PAGE = 1000;
export async function loadCalls(client: SupabaseClient, model: AppModel, signal: AbortSignal): Promise<AppRecord[]> {
  if (model.is_hardcoded) throw Error('The Calls model storage has changed. Refresh the dashboard integration.');
  const records: AppRecord[] = [];
  let cursor: string | null = null, expected: number | null = null;
  for (;;) {
    let query = client.from('records').select('id,model_id,data,created_at,updated_at,created_by_user_id', { count: cursor === null ? 'exact' : undefined }).eq('model_id',model.id).order('id').limit(PAGE).abortSignal(signal);
    if (cursor !== null) query = query.gt('id',cursor);
    const result = await query;
    if (result.error) throw result.error;
    if (cursor === null) expected = result.count;
    if (!Array.isArray(result.data)) throw Error('Calls data is unavailable.');
    records.push(...result.data as AppRecord[]);
    if (records.length > 50_000) throw Error('This call history requires server-side aggregation before it can be displayed.');
    if (result.data.length < PAGE) break;
    const next = result.data[result.data.length-1]?.id as string | undefined;
    if (!next || next === cursor) throw Error('Calls pagination did not advance.');
    cursor = next;
  }
  if (expected !== null && records.length !== expected) throw Error('Call history changed while loading. Refresh to get complete totals.');
  return records;
}

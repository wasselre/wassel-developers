/**
 * Browser-side helpers for reading Hatif call logs.
 *
 * Reads go directly to Supabase (with RLS letting any authenticated staff
 * read all rows). Any future write/trigger paths (IVR, outbound-bridge)
 * route through `/api/hatif/*` proxies so the Hatif client-secret stays
 * server-side.
 */

import { supabase } from '@/lib/supabase';
import type { CallLog } from '@/types';
import { normalizePhone } from '@/lib/phone';

export interface CallHistoryCursor { time: string; id: string }
export const CALL_HISTORY_PAGE_SIZE = 50;

/** One bounded page across a client's phone numbers. A unique-id tiebreaker
 * preserves calls sharing an identical creation timestamp. */
export async function listCallsPage(phones: string[], before?: CallHistoryCursor) {
  const normalized = [...new Set(phones.map(normalizePhone).filter((p): p is string => !!p))];
  if (!supabase || !normalized.length) return { calls: [] as CallLog[], hasMore: false };
  let q = supabase.from('call_logs').select('*').in('contact_phone', normalized)
    .order('creation_time', { ascending: false }).order('id', { ascending: false })
    .limit(CALL_HISTORY_PAGE_SIZE + 1);
  if (before) q = q.or(`creation_time.lt.${before.time},and(creation_time.eq.${before.time},id.lt.${before.id})`);
  const { data, error } = await q;
  if (error) throw new Error('Call history could not be loaded.');
  const rows = (data ?? []) as CallLog[];
  return { calls: rows.slice(0, CALL_HISTORY_PAGE_SIZE), hasMore: rows.length > CALL_HISTORY_PAGE_SIZE };
}

/**
 * Fetch call history for a single phone number. Matches on `contact_phone`
 * (the normalized E.164 stored by the webhook). Most-recent first.
 * Returns [] when Supabase is not configured (offline mode).
 */
export async function listCallsForPhone(phone: string | null | undefined): Promise<CallLog[]> {
  return (await listCallsPage(phone ? [phone] : [])).calls;
}

/**
 * Subscribe to live `call_logs` inserts/updates for a given phone number.
 * Returns an unsubscribe function; call it on unmount.
 */
export function subscribeToCallsForPhone(
  phone: string | null | undefined,
  onChange: () => void,
): () => void {
  const client = supabase;
  if (!client) return () => { /* noop */ };
  const normalized = normalizePhone(phone);
  if (!normalized) return () => { /* noop */ };
  const channel = client
    .channel(`call_logs:${normalized}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'call_logs', filter: `contact_phone=eq.${normalized}` },
      () => onChange(),
    )
    .subscribe();
  return () => { void client.removeChannel(channel); };
}

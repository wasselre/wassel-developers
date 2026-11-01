import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

/**
 * Clients tagged «تجاهل» in ManyChat (not qualified, owner 2026-10-20) and test
 * numbers (Settings → Sales → «مهام الاتصال من البوت», owner 2026-10-25) are
 * never counted in any dashboard. The database functions leave them out
 * themselves; the reports that count in the browser (calls, sales results)
 * drop them with this set first. Phones are 966XXXXXXXXX, like the calls
 * dashboard's phoneKey. docs/sales/ignored-clients.md
 */
export interface IgnoredClients { clients: ReadonlySet<string>; phones: ReadonlySet<string> }

/** One answer is shared by every report on the page for a few minutes. */
const KEEP_MS = 5 * 60_000;
let cached: { at: number; value: Promise<IgnoredClients> } | null = null;

async function fetchIgnored(client: SupabaseClient): Promise<IgnoredClients> {
  const { data, error } = await client.rpc('app_dashboard_ignored');
  if (error) throw new Error(error.message);
  const body = data as { clients?: unknown; phones?: unknown } | null;
  if (!body || !Array.isArray(body.clients) || !Array.isArray(body.phones)) throw new Error('The «تجاهل» clients could not be read.');
  return { clients: new Set(body.clients.map(String)), phones: new Set(body.phones.map(String)) };
}

/** The ignored clients and their phones. A failed read is not kept. */
export function loadIgnoredClients(client: SupabaseClient | null = supabase, now = Date.now()): Promise<IgnoredClients> {
  if (!client) return Promise.reject(new Error('Sales backend is not configured.'));
  if (cached && now - cached.at < KEEP_MS) return cached.value;
  const entry = { at: now, value: fetchIgnored(client) };
  cached = entry;
  entry.value.catch(() => { if (cached === entry) cached = null; });
  return entry.value;
}

/** For tests and sign-out: the next read asks the server again. */
export function forgetIgnoredClients() { cached = null; }

/** The set for a component: `null` until it has loaded; `failed` when it could not be read. */
export function useIgnoredClients(): { ignored: IgnoredClients | null; failed: boolean } {
  const [state, setState] = useState<{ ignored: IgnoredClients | null; failed: boolean }>({ ignored: null, failed: false });
  useEffect(() => {
    let live = true;
    loadIgnoredClients().then(ignored => { if (live) setState({ ignored, failed: false }); }, () => { if (live) setState({ ignored: null, failed: true }); });
    return () => { live = false; };
  }, []);
  return state;
}

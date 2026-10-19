// ─────────────────────────────────────────────────────────────────
// Device caches — the two server switches, read once per boot.
//
// Not through featureFlags.loadFeatureFlags(): that read is cached for the
// tab's lifetime and fails open, so a read made before sign-in (anon sees no
// rows) would keep reporting "no flag" after it. These two are fail-CLOSED
// (missing or false = off) and are read again at every boot, so switching one
// off takes effect from each device's next load. Signed-in users may read
// exactly these two rows (migration 20261019200000).
// ─────────────────────────────────────────────────────────────────

import { supabase } from '@/lib/supabase';

export const RECORD_CACHE_FLAG = 'record_cache';
export const CONFIG_CACHE_FLAG = 'config_cache';

let current: Promise<Record<string, boolean>> | null = null;

/** The device-cache flags this boot. `{}` when the read failed (decide
 *  nothing on it); a key is present only when the server answered for it. */
export function loadDeviceCacheFlags(): Promise<Record<string, boolean>> {
  if (current) return current;
  current = (async () => {
    if (!supabase) return {};
    try {
      const { data, error } = await supabase
        .from('feature_flags')
        .select('key, enabled')
        .in('key', [RECORD_CACHE_FLAG, CONFIG_CACHE_FLAG]);
      if (error || !data) {
        if (error) console.warn('[deviceCache] flag read failed:', error.message);
        return {};
      }
      const out: Record<string, boolean> = {};
      for (const row of data as Array<{ key: string; enabled: boolean }>) out[row.key] = row.enabled === true;
      return out;
    } catch (err) {
      console.warn('[deviceCache] flag read failed:', err);
      return {};
    }
  })();
  return current;
}

/** A new boot (initialize() or a sign-in) reads the flags afresh. */
export function resetDeviceCacheFlags(): void {
  current = null;
}

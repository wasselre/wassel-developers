// ─────────────────────────────────────────────────────────────────
// Device caches — per-device switches, shared by the record cache, the
// config copy (src/lib/configCache) and the pre-render prefetch, which must
// decide exactly as the sessions do.
//
// Each cache has a server flag (feature_flags) the device remembers after
// every boot, and a per-device override (both in this app's namespaced
// localStorage, src/lib/isolation/storage.ts):
//   override '0'        off (and the device's copies are cleared)
//   override '1'        always on ('forced', no flag check)
//   remembered flag '1' 'candidate': paint from the device, the flag is
//                        re-checked against the server
//   otherwise           'probe': boot from the network; the flag read after
//                        boot decides whether to start keeping a copy
// ─────────────────────────────────────────────────────────────────

import { appLocalStorage } from '@/lib/isolation/storage';

export const RECORD_CACHE_OVERRIDE_KEY = 'wassell_record_cache';
/** Last value of the `record_cache` server flag this device saw. */
export const RECORD_CACHE_FLAG_MEMO_KEY = 'wassell_record_cache_flag';
export const CONFIG_CACHE_OVERRIDE_KEY = 'wassell_config_cache';
/** Last value of the `config_cache` server flag this device saw. */
export const CONFIG_CACHE_FLAG_MEMO_KEY = 'wassell_config_cache_flag';

/** Per-device list of model names read a moment AFTER the first paint,
 *  replacing PAINT_DEFERRED_MODEL_NAMES (comma-separated; '' = none: every
 *  model is read before the paint, as before). For measuring, or to undo the
 *  deferral on one device. */
export const PAINT_DEFERRED_OVERRIDE_KEY = 'wassell_paint_deferred';

/** The model names read after the first paint on this device. */
export function paintDeferredNames(defaults: ReadonlySet<string>, key: string = PAINT_DEFERRED_OVERRIDE_KEY): ReadonlySet<string> {
  const override = readLocal(key);
  if (override === null) return defaults;
  return new Set(override.split(',').map((s) => s.trim()).filter(Boolean));
}

export type CacheMode = 'off' | 'forced' | 'candidate' | 'probe';

export function cacheMode(override: string | null, rememberedFlag: string | null): CacheMode {
  if (override === '0') return 'off';
  if (override === '1') return 'forced';
  return rememberedFlag === '1' ? 'candidate' : 'probe';
}

/** The record cache's mode on this device right now (no network). */
export function recordCacheMode(): CacheMode {
  return cacheMode(readLocal(RECORD_CACHE_OVERRIDE_KEY), readLocal(RECORD_CACHE_FLAG_MEMO_KEY));
}

export function readLocal(key: string): string | null {
  try {
    return appLocalStorage.getItem(key);
  } catch (err) {
    console.warn(`[deviceCache] localStorage read of ${key} failed:`, err);
    return null;
  }
}

export function writeLocal(key: string, value: string | null): void {
  try {
    if (value === null) appLocalStorage.removeItem(key);
    else appLocalStorage.setItem(key, value);
  } catch (err) {
    console.warn(`[deviceCache] localStorage write of ${key} failed:`, err);
  }
}

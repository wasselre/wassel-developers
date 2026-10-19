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

/**
 * Per person on this device (keyed by auth user id, timestamps only): when the
 * record cache last verified a copy against the server (`ok`), when the
 * server last ran out of time doing so (`slow`: statement timeout), and how
 * many verifications in a row failed for any other reason (`fails`).
 *
 * The digest pays the person's row security for every record they could see.
 * For a sales rep held to their own scope that is about 5 ms per record
 * (measured 2026-10-19: ~150 s over every record, far past the 8 s statement
 * timeout), so their copy could never be verified. A copy is painted only
 * where a verification has already succeeded for that person.
 */
export const RECORD_CACHE_VERIFY_KEY = 'wassell_record_cache_verify';
/** After a statement timeout the device tries again a day later. */
export const SLOW_RETRY_MS = 24 * 60 * 60 * 1000;
/** Copies are not painted after this many failed verifications in a row. */
export const MAX_FAILED_VERIFICATIONS = 3;
const VERIFY_MEMO_PEOPLE = 8;

export interface VerifyMemo { ok?: number; slow?: number; fails?: number }
export type VerifyVerdict = 'paint' | 'unproven' | 'slow' | 'failing';

function readVerifyMemos(): Record<string, VerifyMemo> {
  try {
    const parsed: unknown = JSON.parse(readLocal(RECORD_CACHE_VERIFY_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, VerifyMemo> : {};
  } catch {
    return {};
  }
}

export function readVerifyMemo(uid: string): VerifyMemo {
  const m = readVerifyMemos()[uid];
  return m && typeof m === 'object' ? m : {};
}

export function noteVerifyResult(uid: string, result: 'ok' | 'slow' | 'failed', now: number = Date.now()): VerifyMemo {
  const all = readVerifyMemos();
  const prev = all[uid] && typeof all[uid] === 'object' ? all[uid]! : {};
  // A success supersedes any earlier timeout, so it clears `slow` rather than
  // relying on timestamps: two results can land in the same millisecond.
  const { slow: _supersededSlow, ...prevWithoutSlow } = prev;
  const next: VerifyMemo = result === 'ok'
    ? { ...prevWithoutSlow, ok: now, fails: 0 }
    : { ...prev, ...(result === 'slow' ? { slow: now } : {}), fails: (prev.fails ?? 0) + 1 };
  delete all[uid];
  all[uid] = next;
  const people = Object.keys(all);
  for (const k of people.slice(0, Math.max(0, people.length - VERIFY_MEMO_PEOPLE))) delete all[k];
  writeLocal(RECORD_CACHE_VERIFY_KEY, JSON.stringify(all));
  return next;
}

/** Whether this device may paint this person's copy: a verification has
 *  succeeded here, the server has not run out of time since (or a day has
 *  passed), and fewer than MAX_FAILED_VERIFICATIONS in a row failed. */
export function verifyVerdict(m: VerifyMemo, now: number = Date.now()): VerifyVerdict {
  // `>=`: a timeout recorded in the same millisecond as a success is the newer
  // result (a success clears `slow` when it is recorded).
  if (m.slow && (!m.ok || m.slow >= m.ok) && now - m.slow < SLOW_RETRY_MS) return 'slow';
  if (!m.ok || (m.slow && m.slow >= m.ok)) return 'unproven';
  if ((m.fails ?? 0) >= MAX_FAILED_VERIFICATIONS) return 'failing';
  return 'paint';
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

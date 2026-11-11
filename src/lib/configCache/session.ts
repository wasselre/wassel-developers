// ─────────────────────────────────────────────────────────────────
// Device config copy — one boot's lifecycle (IndexedDB + flag).
//
//   beginConfigBoot(authUid)    top of initialize(): decides the mode and,
//        when this device may paint from its copy, starts reading it.
//   boot.read(authUid, email)   the copy to paint from (and its app user), or
//        null — then the boot loads its config from the network as before.
//   boot.serverApplied(...)     once the server's answer is in the store:
//        remembers the `config_cache` flag and, in idle time, stores that
//        answer for the next boot — or clears every copy when the flag is off.
//   configCacheSignOut()        sign-out: delete every copy on this device.
//
// The copy lives in the record cache's IndexedDB database (`config` store,
// one row per auth user), so the record cache's scope cleanup — another
// user's data at boot, everything on sign-out or when `record_cache` is
// switched off — removes it too. See core.ts for what the copy may do.
// ─────────────────────────────────────────────────────────────────

import { supabase } from '@/lib/supabase';
import { markEvent } from '@/lib/perfMarkers';
import { CONFIG_CACHE_FLAG, loadDeviceCacheFlags } from '@/lib/recordCache/flags';
import { clearConfigRows, openCacheDb, readConfigRow, writeConfigRow } from '@/lib/recordCache/idb';
import { CONFIG_CACHE_FLAG_MEMO_KEY, CONFIG_CACHE_OVERRIDE_KEY, cacheMode, readLocal, writeLocal } from '@/lib/recordCache/mode';
import { takeConfigPrefetch } from '@/lib/recordCache/prefetch';
import { appSessionStorage } from '@/lib/isolation/storage';
import type { User } from '@/types';
import { getModuleState } from '@/lib/modules/state';
import type { ModuleRow } from '@/lib/modules/state';
import { CONFIG_FORMAT, judgeConfigRow } from './core';
import type { BootConfig, ConfigRow } from './core';

export { CONFIG_CACHE_OVERRIDE_KEY, CONFIG_CACHE_FLAG };
/** Set once this device has stored a copy, so "off" / sign-out know to clear. */
const USED_KEY = 'wassell_config_cache_used';
/** sessionStorage: painting from the copy failed in this tab — boot it from
 *  the network until the tab closes (see disableConfigCacheForThisTab). */
const TAB_OFF_KEY = 'wassell_config_cache_tab_off';
/** How long after boot the copy is written at the latest (idle time first). */
const WRITE_IDLE_TIMEOUT_MS = 3_000;

type Mode = 'forced' | 'candidate' | 'probe';

interface Stats {
  mode: Mode;
  /** Where this boot's config painted from. */
  source: 'device' | 'network';
  /** Why the device copy was not used (null when it was). */
  reason: string | null;
  readMs: number | null;
  writes: number;
  lastWriteMs: number | null;
  errors: string[];
}

export interface DeviceConfig {
  config: BootConfig;
  /** The app user the copy resolves the signed-in account to. */
  user: User;
  /** The workspace access stored with the copy (app_access_me). */
  access: unknown;
  modules?: ModuleRow[] | null;
}

let activeBoot: ConfigBoot | null = null;

function idle(timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    const ric = (globalThis as unknown as {
      requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number;
    }).requestIdleCallback;
    if (typeof ric === 'function') ric(() => resolve(), { timeout: timeoutMs });
    else setTimeout(resolve, 0);
  });
}

/**
 * Called at the top of initialize(). Returns null when the copy is off for
 * this device (override '0', no auth user, no Supabase). Never throws.
 */
export function beginConfigBoot(authUid: string | null): ConfigBoot | null {
  activeBoot?.cancel();
  activeBoot = null;
  const mode = cacheMode(readLocal(CONFIG_CACHE_OVERRIDE_KEY), readLocal(CONFIG_CACHE_FLAG_MEMO_KEY));
  if (mode === 'off') {
    if (readLocal(USED_KEY) === '1') void wipeConfigCopies('device override off');
    return null;
  }
  if (!supabase || !authUid || tabDisabled()) return null;
  const boot = new ConfigBoot(authUid, mode);
  activeBoot = boot;
  return boot;
}

/** Painting from the copy failed in this tab: initialize() reloads, and this
 *  tab boots from the network until it is closed (no reload loop). */
export function disableConfigCacheForThisTab(): void {
  try {
    appSessionStorage.setItem(TAB_OFF_KEY, '1');
  } catch (err) {
    console.warn('[configCache] could not turn the device copy off for this tab:', err);
  }
}

function tabDisabled(): boolean {
  try {
    return appSessionStorage.getItem(TAB_OFF_KEY) === '1';
  } catch (err) {
    console.warn('[configCache] sessionStorage unavailable:', err);
    return false;
  }
}

/** Sign-out: forget the pending write and delete every copy on this device. */
export async function configCacheSignOut(): Promise<void> {
  activeBoot?.cancel();
  activeBoot = null;
  if (readLocal(USED_KEY) === '1') await wipeConfigCopies('signed out');
}

async function wipeConfigCopies(reason: string): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  try {
    await clearConfigRows(db);
    writeLocal(USED_KEY, null);
    console.info(`[configCache] cleared the device config copies (${reason})`);
  } catch (err) {
    console.error(`[configCache] could not clear the device config copies (${reason}):`, err);
  }
}

export class ConfigBoot {
  readonly mode: Mode;
  private readonly scope: string;
  /** undefined = nothing stored, null = IndexedDB unavailable / read failed. */
  private readonly rowP: Promise<ConfigRow | undefined | null>;
  private cancelled = false;
  private applied = false;
  private stats: Stats;

  constructor(scope: string, mode: Mode) {
    this.scope = scope;
    this.mode = mode;
    this.stats = { mode, source: 'network', reason: null, readMs: null, writes: 0, lastWriteMs: null, errors: [] };
    (globalThis as unknown as { __wasselConfigCache?: () => Stats }).__wasselConfigCache = () => ({ ...this.stats });
    if (mode === 'probe') {
      // This device has not seen the flag on yet: no IndexedDB at boot. The
      // flag read after the server's answer decides whether to store it.
      this.rowP = Promise.resolve(undefined);
      this.stats.reason = 'flag not seen on yet';
      return;
    }
    this.rowP = takeConfigPrefetch(scope) ?? (async () => {
      const db = await openCacheDb();
      if (!db) return null;
      try {
        return await readConfigRow<ConfigRow>(db, scope);
      } catch (err) {
        this.noteError('read failed', err);
        return null;
      }
    })();
  }

  /** The device copy to paint from, or null. Never rejects. */
  async read(authUid: string | null, authEmail: string | null): Promise<DeviceConfig | null> {
    if (this.mode === 'probe') return null;
    const t0 = performance.now();
    try {
      const row = await this.rowP;
      this.stats.readMs = Math.round(performance.now() - t0);
      if (this.cancelled) return null;
      if (row === null) {
        this.stats.reason = 'IndexedDB unavailable';
        return null;
      }
      const verdict = judgeConfigRow(row, this.scope, authUid, authEmail, Date.now());
      if (!verdict.ok) {
        this.stats.reason = verdict.reason;
        if (row) console.info(`[configCache] not painting from the device config copy: ${verdict.reason}`);
        return null;
      }
      this.stats.source = 'device';
      this.stats.reason = null;
      markEvent('init:config-from-device');
      return { config: verdict.config, user: verdict.user, access: verdict.access, modules: verdict.modules };
    } catch (err) {
      this.noteError('read failed', err);
      return null;
    }
  }

  /**
   * The boot's config step is done. `config` is exactly what was applied
   * when every config read came from the server this boot (and `access` what
   * app_access_me answered), else null (then nothing is stored). Remembers
   * the flag; when it is on, stores the answer for the next boot in idle
   * time, else clears every copy. Runs once per boot; a cancelled boot
   * (sign-out, a newer boot) writes nothing.
   */
  serverApplied(config: BootConfig | null, userId: string | null, access: unknown = null): void {
    if (this.applied || this.cancelled) return;
    this.applied = true;
    void (async () => {
      const flags = await loadDeviceCacheFlags();
      // An empty answer is a failed read: decide nothing on it — an offline
      // boot must not delete the copy it may need next time.
      if (!(CONFIG_CACHE_FLAG in flags)) return;
      writeLocal(CONFIG_CACHE_FLAG_MEMO_KEY, flags[CONFIG_CACHE_FLAG] === true ? '1' : '0');
      const on = this.mode === 'forced' || flags[CONFIG_CACHE_FLAG] === true;
      if (!on) {
        // Missing or false = off: drop what earlier boots stored.
        if (readLocal(USED_KEY) === '1') await wipeConfigCopies('flag off');
        return;
      }
      if (!config || !userId || access === null || access === undefined || this.cancelled) return;
      await idle(WRITE_IDLE_TIMEOUT_MS);
      if (this.cancelled) return;
      const db = await openCacheDb();
      if (!db || this.cancelled) return;
      const t0 = performance.now();
      const row: ConfigRow = { scope: this.scope, f: CONFIG_FORMAT, writtenAt: Date.now(), userId, config, access, modules: getModuleState() };
      await writeConfigRow(db, row);
      writeLocal(USED_KEY, '1');
      this.stats.writes += 1;
      this.stats.lastWriteMs = Math.round(performance.now() - t0);
    })().catch((err: unknown) => this.noteError('storing the server config failed', err));
  }

  /** Stop: nothing more is written by this boot. */
  cancel(): void {
    this.cancelled = true;
  }

  private noteError(what: string, err: unknown): void {
    const msg = `${what}: ${err instanceof Error ? err.message : String(err)}`;
    this.stats.errors = [...this.stats.errors.slice(-9), msg];
    console.error(`[configCache] ${msg}`);
  }
}

// ─────────────────────────────────────────────────────────────────
// Device caches — start reading before React renders.
//
// On a phone the app reaches initialize() a few hundred milliseconds after
// the navigation starts: the entry bundle runs, React renders the shell, the
// auth session is restored. Reading the device copies only then puts their
// IndexedDB reads behind all of that. startDevicePrefetch() runs from the
// entry bundle's first modules instead: for the account in the stored Supabase
// session, and only for the caches this device would read anyway (same mode
// rules as the sessions, ./mode.ts), it opens IndexedDB and starts reading the
// config copy, the record cache's meta row and its before-the-paint buckets.
// The sessions adopt those reads for the same user (takeConfigPrefetch /
// takeRecordPrefetch); for anyone else they are dropped. Reading never changes
// anything, so a dropped prefetch costs only the read.
// ─────────────────────────────────────────────────────────────────

import type { ConfigRow } from '@/lib/configCache/core';
import { appLocalStorage } from '@/lib/isolation/storage';
import { CACHE_FORMAT } from './core';
import { openCacheDb, readConfigRow, readMeta, readModelBuckets } from './idb';
import type { CacheBucket, CacheMeta } from './idb';
import {
  CONFIG_CACHE_FLAG_MEMO_KEY,
  CONFIG_CACHE_OVERRIDE_KEY,
  RECORD_CACHE_FLAG_MEMO_KEY,
  RECORD_CACHE_OVERRIDE_KEY,
  cacheMode,
  readLocal,
  readVerifyMemo,
  verifyVerdict,
} from './mode';

export interface RecordPrefetch {
  dbP: Promise<IDBDatabase | null>;
  /** The meta row (null: IndexedDB unavailable or the read failed). When it
   *  resolves, the before-the-paint bucket reads are already in `readers`. */
  metaP: Promise<CacheMeta | undefined | null>;
  readers: Map<string, Promise<CacheBucket[]>>;
}

interface Prefetch {
  scope: string;
  record: RecordPrefetch | null;
  config: Promise<ConfigRow | undefined | null> | null;
}

let pending: Prefetch | null = null;
let started = false;

/** The auth user id in the stored Supabase session (src/lib/supabase.ts keeps
 *  it under this app's namespaced `auth` key), or null. Only a hint: the boot
 *  adopts the prefetch only for the uid the restored session reports. */
function storedAuthUid(): string | null {
  try {
    const raw = appLocalStorage.getItem('auth');
    if (!raw) return null;
    const id = (JSON.parse(raw) as { user?: { id?: unknown } } | null)?.user?.id;
    return typeof id === 'string' && id.length > 0 ? id : null;
  } catch (err) {
    console.warn('[deviceCache] could not read the stored session for the prefetch:', err);
    return null;
  }
}

function logged<T>(p: Promise<T>, what: string): Promise<T> {
  // Marks the promise handled; whoever adopts it still sees the rejection.
  p.catch((err: unknown) => console.warn(`[deviceCache] prefetched ${what} failed:`, err));
  return p;
}

/** Same naming as perfMarkers.markEvent, without importing it this early. */
function mark(name: string): void {
  try {
    performance.mark(`wassell:${name}`);
  } catch (err) {
    console.warn('[deviceCache] performance.mark failed:', err);
  }
}

/** Per-device switch for the prefetch alone: '0' = the sessions read the
 *  device copies themselves, at the top of initialize(). */
const PREFETCH_OVERRIDE_KEY = 'wassell_device_prefetch';

/** Start the device reads for the signed-in account. Once per page load. */
export function startDevicePrefetch(): void {
  if (started) return;
  started = true;
  if (readLocal(PREFETCH_OVERRIDE_KEY) === '0') return;
  const scope = storedAuthUid();
  if (!scope) return;
  const reads = (mode: string) => mode === 'forced' || mode === 'candidate';
  // Only a boot that paints from the config copy can use the records this
  // early (otherwise the plan waits for the network's config anyway), so the
  // whole prefetch rides on the config copy's switch.
  const wantConfig = reads(cacheMode(readLocal(CONFIG_CACHE_OVERRIDE_KEY), readLocal(CONFIG_CACHE_FLAG_MEMO_KEY)));
  if (!wantConfig) return;
  // Records only where this person's copy may be painted (mode.ts verifyVerdict).
  const wantRecords = reads(cacheMode(readLocal(RECORD_CACHE_OVERRIDE_KEY), readLocal(RECORD_CACHE_FLAG_MEMO_KEY)))
    && verifyVerdict(readVerifyMemo(scope)) === 'paint';
  mark('prefetch:start');
  const dbP = openCacheDb();
  const config = logged(dbP.then(async (db) => {
    const row = db ? await readConfigRow<ConfigRow>(db, scope) : null;
    mark('prefetch:config');
    return row;
  }), 'config read');
  let record: RecordPrefetch | null = null;
  if (wantRecords) {
    const readers = new Map<string, Promise<CacheBucket[]>>();
    const metaP = dbP.then(async (db) => {
      if (!db) return null;
      try {
        const meta = await readMeta(db, scope);
        if (meta && meta.f === CACHE_FORMAT) {
          const wave1 = Object.entries(meta.models).filter(([, m]) => m.w === 1).map(([id]) => id);
          for (const [id, p] of readModelBuckets(db, scope, wave1)) readers.set(id, logged(p, `read of model ${id}`));
          void Promise.allSettled([...readers.values()]).then(() => mark('prefetch:wave1'));
        }
        return meta;
      } catch (err) {
        console.warn('[recordCache] prefetched meta read failed:', err);
        return null;
      }
    });
    record = { dbP, metaP, readers };
  }
  pending = { scope, record, config };
}

/** The record cache's prefetched reads, if they were started for `scope`. */
export function takeRecordPrefetch(scope: string): RecordPrefetch | null {
  if (!pending || pending.scope !== scope || !pending.record) return null;
  const out = pending.record;
  pending.record = null;
  return out;
}

/** The prefetched config row read, if it was started for `scope`. */
export function takeConfigPrefetch(scope: string): Promise<ConfigRow | undefined | null> | null {
  if (!pending || pending.scope !== scope || !pending.config) return null;
  const out = pending.config;
  pending.config = null;
  return out;
}

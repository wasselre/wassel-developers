// ─────────────────────────────────────────────────────────────────
// Device record cache — the IndexedDB layer (no library).
//
// Three object stores in one database per origin and Supabase project:
//   meta     keyPath 'scope'                  one row per signed-in auth user
//   buckets  keyPath ['scope','modelId','b']  ≤16 arrays of rows per model
//   config   keyPath 'scope'                  the device config copy
//                                             (src/lib/configCache/), one row
//                                             per signed-in auth user
//
// Rows are stored as plain objects (structured clone), bucketed per model:
// measured in Chromium on 50k synthetic rows, bucketed objects read in about
// half the time of JSON strings and a third of one-entry-per-row.
//
// Every failure here is logged and turns the cache off for the session; the
// app then loads from the network exactly as it did before the cache existed.
// ─────────────────────────────────────────────────────────────────

import { CACHE_NAMESPACE } from '@/lib/isolation/policy';
import type { AppRecord } from '@/types';
import type { CacheCursor } from './core';

/** Namespaced like every other browser store of this app (drafts, offline). */
export const RECORD_CACHE_DB = CACHE_NAMESPACE + 'record-cache';
const DB_VERSION = 1;
const STORE_META = 'meta';
const STORE_BUCKETS = 'buckets';
const STORE_CONFIG = 'config';

export interface CacheModelMeta {
  /** modelFingerprint() the rows were loaded under. */
  fp: string;
  /** 1 = read before the first paint, 2 = after it (the second boot wave and
   *  the models painted a moment after `initialized`). */
  w: 1 | 2;
  /** Rows stored for the model (diagnostics). */
  n: number;
}

export interface CacheMeta {
  scope: string;
  f: number;
  /** userFingerprint() the rows were loaded under. */
  uf: string;
  userId: string;
  /** The browser session that wrote this row (multi-tab: see persist()). */
  writer?: string;
  /** Every stored row is complete up to this server position (see core.ts). */
  cursor: CacheCursor | null;
  writtenAt: number;
  verifiedAt: number;
  models: Record<string, CacheModelMeta>;
}

export interface CacheBucket {
  scope: string;
  modelId: string;
  b: string;
  f: number;
  fp: string;
  uf: string;
  rows: AppRecord[];
}

export function idbAvailable(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch (err) {
    // Some privacy modes throw on the mere property access.
    console.warn('[recordCache] IndexedDB unavailable:', err);
    return false;
  }
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

/** Open (or create) the cache database. Resolves null — never rejects — when
 *  IndexedDB is unavailable, errors, or hangs past `timeoutMs` (old Safari). */
export function openCacheDb(timeoutMs = 2500): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  if (!idbAvailable()) return Promise.resolve(null);
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) {
        db?.close();
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (!db) dbPromise = null;
      resolve(db);
    };
    const timer = setTimeout(() => {
      console.warn(`[recordCache] IndexedDB open took over ${timeoutMs} ms — loading from the network instead`);
      finish(null);
    }, timeoutMs);
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(RECORD_CACHE_DB, DB_VERSION);
    } catch (err) {
      console.warn('[recordCache] IndexedDB open threw:', err);
      finish(null);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_META)) db.createObjectStore(STORE_META, { keyPath: 'scope' });
      if (!db.objectStoreNames.contains(STORE_BUCKETS)) db.createObjectStore(STORE_BUCKETS, { keyPath: ['scope', 'modelId', 'b'] });
      if (!db.objectStoreNames.contains(STORE_CONFIG)) db.createObjectStore(STORE_CONFIG, { keyPath: 'scope' });
    };
    req.onsuccess = () => {
      const db = req.result;
      // Another tab deleting/upgrading the database: let it, and stop using ours.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      finish(db);
    };
    req.onerror = () => {
      console.warn('[recordCache] IndexedDB open failed:', req.error);
      finish(null);
    };
  });
  return dbPromise;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/** Key range covering every bucket of a scope (or of one model in it). */
function bucketRange(scope: string, modelId?: string): IDBKeyRange {
  if (modelId === undefined) return IDBKeyRange.bound([scope], [scope, []]);
  return IDBKeyRange.bound([scope, modelId], [scope, modelId, []]);
}

export async function readMeta(db: IDBDatabase, scope: string): Promise<CacheMeta | undefined> {
  const tx = db.transaction(STORE_META, 'readonly');
  return request<CacheMeta | undefined>(tx.objectStore(STORE_META).get(scope) as IDBRequest<CacheMeta | undefined>);
}

/**
 * Start reading several models' buckets in one read-only transaction. Requests
 * are issued in the given order and each resolves on its own, so the main
 * thread deserializes one model at a time instead of the whole copy at once.
 */
export function readModelBuckets(
  db: IDBDatabase,
  scope: string,
  modelIds: string[],
): Map<string, Promise<CacheBucket[]>> {
  const out = new Map<string, Promise<CacheBucket[]>>();
  if (modelIds.length === 0) return out;
  const tx = db.transaction(STORE_BUCKETS, 'readonly');
  const store = tx.objectStore(STORE_BUCKETS);
  for (const id of modelIds) {
    out.set(id, request<CacheBucket[]>(store.getAll(bucketRange(scope, id)) as IDBRequest<CacheBucket[]>));
  }
  return out;
}

export interface CacheWrite {
  scope: string;
  /** Models whose stored buckets are dropped before `puts` (full rewrite / removed). */
  dropModels: string[];
  /** Built lazily, one per put, so building and cloning big arrays never
   *  happens in one long main-thread task. A bucket with no rows is deleted. */
  puts: Array<() => CacheBucket>;
  /** The meta row to store with these buckets, given the one stored now;
   *  null refuses the whole write (another tab synced further). */
  meta: (stored: CacheMeta | undefined) => CacheMeta | null;
}

export type CacheWriteResult = 'written' | 'skipped_behind';

/**
 * Write some buckets and the meta row in ONE read-write transaction (all or
 * nothing). Puts are chained — each is issued from the previous one's success
 * callback — which keeps the transaction alive while yielding to the event
 * loop between buckets.
 */
export function writeCache(db: IDBDatabase, w: CacheWrite): Promise<CacheWriteResult> {
  return new Promise<CacheWriteResult>((resolve, reject) => {
    let result: CacheWriteResult = 'written';
    let tx: IDBTransaction;
    try {
      tx = db.transaction([STORE_META, STORE_BUCKETS], 'readwrite');
    } catch (err) {
      reject(err);
      return;
    }
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted'));
    const metaStore = tx.objectStore(STORE_META);
    const buckets = tx.objectStore(STORE_BUCKETS);

    const metaReq = metaStore.get(w.scope) as IDBRequest<CacheMeta | undefined>;
    metaReq.onsuccess = () => {
      const meta = w.meta(metaReq.result);
      if (!meta) {
        result = 'skipped_behind';
        return; // nothing queued → the transaction commits empty
      }
      for (const modelId of w.dropModels) buckets.delete(bucketRange(w.scope, modelId));
      const putNext = (i: number) => {
        if (i >= w.puts.length) {
          metaStore.put(meta);
          return;
        }
        const value = w.puts[i]!();
        const req = value.rows.length > 0
          ? buckets.put(value)
          : buckets.delete([value.scope, value.modelId, value.b]);
        req.onsuccess = () => putNext(i + 1);
      };
      putNext(0);
    };
  });
}

/** Delete every scope except `keepScope` (null = delete everything), in all
 *  three stores — the device config copy too. Used at sign-in (another user's
 *  data must not stay on a shared device), at sign-out, and when the feature
 *  flag is turned off. */
export async function clearScopes(db: IDBDatabase, keepScope: string | null): Promise<void> {
  const tx = db.transaction([STORE_META, STORE_BUCKETS, STORE_CONFIG], 'readwrite');
  const metaStore = tx.objectStore(STORE_META);
  const buckets = tx.objectStore(STORE_BUCKETS);
  const config = tx.objectStore(STORE_CONFIG);
  if (keepScope === null) {
    metaStore.clear();
    buckets.clear();
    config.clear();
  } else {
    // Every key sorts either below [keepScope] or above [keepScope, []], unless
    // it belongs to keepScope — so two range deletes per store remove all other
    // users' rows, including buckets orphaned by an interrupted write.
    metaStore.delete(IDBKeyRange.upperBound(keepScope, true));
    metaStore.delete(IDBKeyRange.lowerBound(keepScope, true));
    buckets.delete(IDBKeyRange.upperBound([keepScope], true));
    buckets.delete(IDBKeyRange.lowerBound([keepScope, []], true));
    config.delete(IDBKeyRange.upperBound(keepScope, true));
    config.delete(IDBKeyRange.lowerBound(keepScope, true));
  }
  await transactionDone(tx);
}

/** Drop one scope's cached records (its meta and buckets). The config copy is
 *  separate: it stays valid server data when the records are discarded. */
export async function clearScope(db: IDBDatabase, scope: string): Promise<void> {
  const tx = db.transaction([STORE_META, STORE_BUCKETS], 'readwrite');
  tx.objectStore(STORE_META).delete(scope);
  tx.objectStore(STORE_BUCKETS).delete(bucketRange(scope));
  await transactionDone(tx);
}

// ─── Device config copy (src/lib/configCache/) ───────────────────

/** The config row of one scope, or undefined. The value's shape is owned by
 *  src/lib/configCache/core.ts; this layer only stores it. */
export async function readConfigRow<T extends { scope: string }>(db: IDBDatabase, scope: string): Promise<T | undefined> {
  const tx = db.transaction(STORE_CONFIG, 'readonly');
  return request<T | undefined>(tx.objectStore(STORE_CONFIG).get(scope) as IDBRequest<T | undefined>);
}

/** Replace one scope's config row and delete every other scope's in the same
 *  transaction (a shared device keeps only the signed-in user's copy). */
export async function writeConfigRow<T extends { scope: string }>(db: IDBDatabase, row: T): Promise<void> {
  const tx = db.transaction(STORE_CONFIG, 'readwrite');
  const store = tx.objectStore(STORE_CONFIG);
  store.delete(IDBKeyRange.upperBound(row.scope, true));
  store.delete(IDBKeyRange.lowerBound(row.scope, true));
  store.put(row);
  await transactionDone(tx);
}

/** Delete the config rows of every scope (sign-out, flag off). */
export async function clearConfigRows(db: IDBDatabase): Promise<void> {
  const tx = db.transaction(STORE_CONFIG, 'readwrite');
  tx.objectStore(STORE_CONFIG).clear();
  await transactionDone(tx);
}

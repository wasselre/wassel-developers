// ─────────────────────────────────────────────────────────────────
// Device record cache — one boot / session of the browser record cache.
//
// Lifecycle (driven by appStore.initialize()):
//
//   beginRecordCacheBoot(authUid)   top of initialize(): decides the mode,
//        opens IndexedDB and starts reading the device copy of the models
//        read before the first paint while the network loads run.
//   boot.hasCopy()                  whether this device holds a copy at all
//        (a device without one starts its network load at once).
//   boot.plan(...)                  once models / users / profiles / access
//        arrive: which models can be painted from the device. Everything else
//        (no copy yet, a changed model, changed permissions) loads from the
//        network exactly as before.
//        With the device config copy (src/lib/configCache) the plan is made
//        PROVISIONALLY from that copy, so nothing waits on the network, and
//   boot.confirm(...)               re-checks it once the server's models /
//        users / profiles / access and the flag arrive: painted models whose
//        definition or permissions changed are handed back to be reloaded.
//   boot.read(ids)                  the cached rows, per model.
//   boot.noteNetworkRows(...)       rows the boot loaded from the network.
//   boot.start(host)                after `initialized`: catch up with the
//        server (delta by cursor), verify per-model digests under the
//        person's row security (deletes, rows that left their scope), repair
//        mismatches, and write the result back. Afterwards the same catch-up
//        runs on focus / online, realtime `records` events keep the device
//        copy fresh, and every write is batched and yields between buckets.
//
// The device copy is fed ONLY by server data — full loads, deltas, digest
// repairs and realtime payloads — never by the store's optimistic local
// edits, so a stored row is always a row the server actually had. Every
// server call here goes to the PRIMARY database (supabaseReadRouting.ts,
// PRIMARY_READ_RPCS): the Frankfurt replica runs about half a second behind,
// and a digest compared against it would "repair" rows backwards.
// ─────────────────────────────────────────────────────────────────

import { supabase } from '@/lib/supabase';
import { markEvent } from '@/lib/perfMarkers';
import {
  PAINT_DEFERRED_MODEL_NAMES,
  isBootDeferredModelName,
  isLazyModelName,
  isSummaryModelName,
} from '@/lib/lazyModels';
import { upsertRow as upsertCachedRow, removeRow as removeCachedRow } from '@/lib/recordsCache';
import { bootSlimKeys } from '@/lib/bootRecords';
import type { PaginatedRecordsByModel } from '@/lib/recordsCache';
import { invalidateEntityTranslations } from '@/lib/recordTranslation/store';
import type { AppModel, AppRecord, AppState, Profile, User } from '@/types';
import {
  CACHE_FORMAT,
  MAX_CACHE_AGE_MS,
  ZERO_UUID,
  advanceCursor,
  bucketOf,
  compareCursor,
  cursorAfterFullLoad,
  deltaStart,
  diffAgainstServer,
  digestOf,
  mismatchedModels,
  minCursor,
  modelFingerprint,
  resolveCacheUser,
  shouldReplace,
  userFingerprint,
  withoutServerKeys,
} from './core';
import type { CacheCursor, ModelDigest } from './core';
import { RECORD_CACHE_FLAG, loadDeviceCacheFlags } from './flags';
import { clearScope, clearScopes, openCacheDb, readMeta, readModelBuckets, writeCache } from './idb';
import type { CacheBucket, CacheMeta, CacheModelMeta } from './idb';
import {
  MAX_FAILED_VERIFICATIONS,
  RECORD_CACHE_FLAG_MEMO_KEY as FLAG_MEMO_KEY,
  RECORD_CACHE_OVERRIDE_KEY,
  cacheMode,
  noteVerifyResult,
  paintDeferredNames,
  readLocal,
  readVerifyMemo,
  verifyVerdict,
  writeLocal,
} from './mode';
import type { VerifyVerdict } from './mode';
import { takeRecordPrefetch } from './prefetch';

type SetState = (
  partial: AppState | Partial<AppState> | ((s: AppState) => AppState | Partial<AppState>),
  replace?: boolean,
) => void;

/** Per-device override: '1' always on, '0' always off (and cleared). */
export { RECORD_CACHE_OVERRIDE_KEY };
/** Set once this device has written a copy, so a later "off" knows to clear. */
const USED_KEY = 'wassell_record_cache_used';
export { RECORD_CACHE_FLAG };

const DELTA_PAGE = 1000;
/** A delta longer than this many pages is abandoned for a full reload next boot. */
const MAX_DELTA_PAGES = 40;
const ROWS_BATCH = 1000;
const SYNC_THROTTLE_MS = 5_000;
const DIGEST_INTERVAL_MS = 30 * 60 * 1000;
const PERSIST_DEBOUNCE_MS = 3_000;
/** Rows from a full network load are saved almost at once: a phone user may
 *  close the app within seconds, and the next open would load them again. */
const LOAD_PERSIST_DELAY_MS = 300;
/** Changed buckets of already-stored models written per transaction. */
const DIRTY_CHUNK = 32;
/** How long the first sync waits for the store to request every planned model. */
const PLANNED_READ_TIMEOUT_MS = 15_000;
/** A boot that loaded everything from the network verifies once, this long
 *  after it started, when no verification has succeeded for this person on
 *  this device yet: the next boot paints from the copy only if it did. */
const PROOF_DELAY_MS = 2_000;
const SLOW_REASON = 'the server ran out of time verifying this copy (row security); retried after a day';
const VERDICT_REASON: Record<Exclude<VerifyVerdict, 'paint'>, string> = {
  unproven: 'not verified against the server on this device yet',
  slow: SLOW_REASON,
  failing: `the last ${MAX_FAILED_VERIFICATIONS} verifications failed`,
};

/** A failed record_cache_* call, with PostgREST's error code. */
class CacheRpcError extends Error {
  readonly code: string | undefined;
  constructor(fn: string, error: { message?: string; code?: string }) {
    super(`${fn}: ${error.message ?? 'failed'}`);
    this.name = 'CacheRpcError';
    this.code = error.code;
  }
}

/** The database cancelled the call at its statement timeout (57014). */
export function isStatementTimeout(err: unknown): boolean {
  if (err instanceof CacheRpcError && err.code === '57014') return true;
  const message = err instanceof Error ? err.message : String(err);
  return /statement timeout/i.test(message);
}

type Mode = 'forced' | 'candidate' | 'probe';

export interface RecordCachePlanInput {
  models: AppModel[] | null;
  users: User[] | null;
  profiles: Profile[] | null;
  /** What alk_access_me reported for the signed-in person (workspace access:
   *  part of what row security reads). null = could not be read. */
  access: unknown;
  authUid: string | null;
  authEmail: string | null;
}

export interface RecordCachePlan {
  /** Model ids painted from the device this boot (their rows come from read()).
   *  The session's own set: confirm() removes the models it hands back. */
  cached: Set<string>;
}

export interface RecordCachePlanOptions {
  /** The input is the device config copy, not the server's answer: don't wait
   *  for the flag, and expect confirm() with the server's data. */
  provisional?: boolean;
}

export interface RecordCacheHost {
  setState: SetState;
  getState: () => AppState;
  /** Record ids with a local write in flight or queued for replay. The cache
   *  never overwrites or removes those rows in the store. */
  dirtyRecordIds: () => Set<string>;
  /** The signed-in person's workspace access right now (alk_access_me), for
   *  the permission check before every write; undefined = not known yet. */
  currentAccess: () => unknown;
  /** The same, once it has been read (null when it could not be). */
  whenAccess: () => Promise<unknown>;
}

interface SyncSummary {
  reason: string;
  at: string;
  deltaRows: number;
  deltaPages: number;
  digestModels: number;
  mismatched: string[];
  repairedRows: number;
  removedRows: number;
  ms: number;
  error: string | null;
}

interface Stats {
  mode: Mode;
  state: 'booting' | 'running' | 'stopped';
  stoppedReason: string | null;
  plannedCached: number;
  trackedModels: number;
  trackedRows: number;
  /** Changes not yet saved to IndexedDB (0 = the device copy is up to date). */
  pendingPersist: number;
  cursor: CacheCursor | null;
  lastSync: SyncSummary | null;
  writes: number;
  writeSkippedBehind: number;
  lastWriteMs: number | null;
  errors: string[];
  /** Whether a copy may be painted for this person (mode.ts verifyVerdict). */
  verdict: VerifyVerdict | null;
}

/** Remember the server flag for the next boot (only a definite answer). */
function rememberFlag(flags: Record<string, boolean>): boolean {
  const on = flags[RECORD_CACHE_FLAG] === true;
  if (RECORD_CACHE_FLAG in flags) writeLocal(FLAG_MEMO_KEY, on ? '1' : '0');
  return on;
}

/** Model names this device reads a moment after `initialized`
 *  (PAINT_DEFERRED_MODEL_NAMES, or the per-device override). */
export function recordCachePaintDeferredNames(): ReadonlySet<string> {
  return paintDeferredNames(PAINT_DEFERRED_MODEL_NAMES);
}

/** Models whose rows the boot keeps fully in memory — the only ones cached.
 *  Summary (market_listings) and lazy models never are. */
export function isCacheableModel(m: Pick<AppModel, 'name'>): boolean {
  return !isSummaryModelName(m.name) && !isLazyModelName(m.name);
}

function idle(fn: () => void, timeout = 100): void {
  const ric = (globalThis as unknown as {
    requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number;
  }).requestIdleCallback;
  if (typeof ric === 'function') ric(fn, { timeout });
  else setTimeout(fn, 0);
}

const dirtyKey = (modelId: string, b: string): string => `${modelId}\u0000${b}`;
const splitKey = (k: string): [string, string] => k.split('\u0000') as [string, string];

let activeSession: RecordCacheSession | null = null;

/**
 * Called at the top of initialize(). Returns null when the cache is off for
 * this device (override '0', no auth user, no Supabase). Never throws.
 */
export function beginRecordCacheBoot(authUid: string | null): RecordCacheSession | null {
  if (activeSession && !activeSession.isStopped && activeSession.scopeKey === authUid) {
    // A second, concurrent initialize() for the same user (React StrictMode
    // mounts the app twice in dev): leave the running session alone; that
    // boot loads from the network exactly as it did before the cache existed.
    return null;
  }
  activeSession?.stop('superseded by a new boot');
  activeSession = null;
  const mode = cacheMode(readLocal(RECORD_CACHE_OVERRIDE_KEY), readLocal(FLAG_MEMO_KEY));
  if (mode === 'off') {
    if (readLocal(USED_KEY) === '1') void wipeAllRecordCaches('device override off');
    return null;
  }
  if (!supabase || !authUid) return null;
  const session = new RecordCacheSession(authUid, mode);
  activeSession = session;
  return session;
}

/** The running session, if any (realtime tap). */
export function activeRecordCache(): RecordCacheSession | null {
  return activeSession && !activeSession.isStopped ? activeSession : null;
}

/** Sign-out: stop syncing and delete every cached record on this device. */
export async function recordCacheSignOut(): Promise<void> {
  const hadSession = !!activeSession && activeSession.usesStorage;
  activeSession?.stop('signed out');
  activeSession = null;
  // A device that never wrote a copy has nothing to delete — don't create an
  // empty database just to clear it.
  if (hadSession || readLocal(USED_KEY) === '1') await wipeAllRecordCaches('signed out');
}

async function wipeAllRecordCaches(reason: string): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  try {
    await clearScopes(db, null);
    writeLocal(USED_KEY, null);
    console.info(`[recordCache] cleared every cached record on this device (${reason})`);
  } catch (err) {
    console.error(`[recordCache] could not clear the cache (${reason}):`, err);
  }
}

/** Snapshot mutations, applied in order by drainSlice(). A 'load' carries the
 *  complete rows of `modelIds` (a cache read or a full network load); for a
 *  network load `loadMs` is set and its cursor floor is recorded once applied. */
type Op =
  | { kind: 'load'; modelIds: string[]; rows: AppRecord[]; at: number; loadMs: number | null }
  | { kind: 'row'; row: AppRecord }
  | { kind: 'delete'; id: string };

export class RecordCacheSession {
  readonly mode: Mode;
  private readonly scope: string;
  private dbP: Promise<IDBDatabase | null>;
  private readonly metaP: Promise<CacheMeta | undefined | null>;
  private readonly flagsP: Promise<Record<string, boolean>> | null;
  private readonly clockP: Promise<string | null>;
  private readonly bootStartedAt = performance.now();
  /** Tags the meta rows this session writes, so its own earlier write is
   *  never mistaken for another tab that synced further. */
  private readonly writerId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  private readers = new Map<string, Promise<CacheBucket[]>>();
  private host: RecordCacheHost | null = null;
  private stopped = false;
  private storageOpened = false;
  /** 'probe' sessions do no work until the flag check in run() says on. */
  private adopted: boolean;

  // Identity / plan
  private uf: string | null = null;
  private userId: string | null = null;
  private fps = new Map<string, string>();
  private waves = new Map<string, 1 | 2>();
  private plannedCached = new Set<string>();
  /** Models whose stored buckets are complete and valid for the current
   *  fingerprints — what a meta row may list. Seeded by the plan, extended as
   *  each fully loaded model is written. */
  private persisted = new Map<string, CacheModelMeta>();
  private requested = new Set<string>();
  private plannedReadsDone: Promise<void>;
  private resolvePlannedReads: () => void = () => {};
  /** Settles when plan() has finished (or the session stopped): start()
   *  needs the identity it computes before anything is written. */
  private planSettled: Promise<void>;
  private resolvePlanSettled: () => void = () => {};
  private dropModels = new Set<string>();
  /** Identity a provisional plan was made under (device config copy), until
   *  confirm() compares it with the server's. */
  private provisional: { uf: string | null; fps: Map<string, string> } | null = null;

  // Device copy of server rows: model → bucket → id → row.
  private snapshot = new Map<string, Map<string, Map<string, AppRecord>>>();
  /** Models stored in their own (frozen) table rather than `records`. */
  private frozen = new Set<string>();
  /** Per model, the display-only keys records_boot leaves out (bootRecords.
   *  BOOT_SLIM_KEYS): the device copy keeps rows exactly as the login read
   *  returns them, so a realtime row has them dropped too. */
  private slimKeys = new Map<string, readonly string[]>();
  private tracked = new Set<string>();
  private ops: Op[] = [];
  private draining = false;
  private drainWaiters: Array<() => void> = [];
  private pendingReads = new Set<Promise<void>>();
  /** Record id → when a realtime event last touched it (performance.now()).
   *  A digest repair never overrides or removes a row realtime delivered
   *  after the repair asked the server: that copy is at least as new. */
  private touched = new Map<string, number>();

  /** Rows of every tracked model are complete up to here (server clock). */
  private cursor: CacheCursor | null = null;
  /** Full loads this session that no completed delta has covered yet: the
   *  newest row they saw and the longest time since boot one took. */
  private coldGen = 0;
  private coldCoveredGen = 0;
  private coldNewest: CacheCursor | null = null;
  private coldWindowMs = 0;
  /** The database clock read at boot (undefined until it answers). */
  private clock: string | null | undefined = undefined;
  private verifiedAt = 0;
  private lastDigestAt = 0;
  /** May this person's copy be painted on this device (mode.ts verifyVerdict). */
  private verdict: VerifyVerdict = 'unproven';
  private proofTimer: ReturnType<typeof setTimeout> | null = null;

  // Persistence
  private dirty = new Map<string, number>();
  private rewrite = new Map<string, number>();
  private gen = 0;
  private metaChanged = true;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private writing = false;
  private writeAgain = false;

  // Sync
  private syncing: Promise<void> | null = null;
  private lastSyncAt = 0;
  private detach: Array<() => void> = [];

  private stats: Stats;

  constructor(scope: string, mode: Mode) {
    this.scope = scope;
    this.mode = mode;
    this.adopted = mode !== 'probe';
    this.stats = {
      mode,
      state: 'booting',
      stoppedReason: null,
      plannedCached: 0,
      trackedModels: 0,
      trackedRows: 0,
      pendingPersist: 0,
      cursor: null,
      lastSync: null,
      writes: 0,
      writeSkippedBehind: 0,
      lastWriteMs: null,
      errors: [],
      verdict: null,
    };
    this.plannedReadsDone = new Promise<void>((resolve) => {
      this.resolvePlannedReads = resolve;
    });
    this.planSettled = new Promise<void>((resolve) => {
      this.resolvePlanSettled = resolve;
    });
    (globalThis as unknown as { __wasselRecordCache?: () => Stats }).__wasselRecordCache = () => ({
      ...this.stats,
      trackedModels: this.tracked.size,
      trackedRows: this.trackedRowCount(),
      pendingPersist: this.rewrite.size + this.dirty.size + this.ops.length
        + (this.metaChanged ? 1 : 0) + (this.writing || this.persistTimer ? 1 : 0),
      cursor: this.effectiveCursor(),
    });
    if (mode === 'probe') {
      // This device has not seen the flag on yet: boot exactly as before (no
      // extra requests, no IndexedDB) and decide in start() whether to keep
      // what the boot loaded.
      this.flagsP = null;
      this.clockP = Promise.resolve(null);
      this.clock = null;
      this.dbP = Promise.resolve(null);
      this.metaP = Promise.resolve(undefined);
      return;
    }
    // In 'candidate' mode the plan must not paint a copy the operator just
    // switched off, so the flag read starts now, alongside the boot's loads.
    this.flagsP = mode === 'candidate' ? loadDeviceCacheFlags() : null;
    // The database's own clock at boot: a full load started after this is
    // complete as of (at least) this moment.
    this.clockP = (async () => {
      try {
        const { data, error } = await supabase!.rpc('record_cache_clock');
        if (error || typeof data !== 'string') {
          console.warn('[recordCache] server clock unavailable:', error?.message ?? data);
          return null;
        }
        return data;
      } catch (err) {
        console.warn('[recordCache] server clock request failed:', err);
        return null;
      }
    })();
    void this.clockP.then((c) => {
      this.clock = c;
    });
    this.storageOpened = true;
    // Started before React rendered (prefetch.ts) for this same user: adopt
    // those reads instead of issuing them again.
    const pre = takeRecordPrefetch(scope);
    if (pre) {
      this.dbP = pre.dbP;
      this.metaP = pre.metaP.then((meta) => {
        for (const [id, p] of pre.readers) this.readers.set(id, p);
        return meta;
      });
      return;
    }
    this.dbP = openCacheDb();
    this.metaP = this.dbP.then(async (db) => {
      if (!db) return null;
      try {
        const meta = await readMeta(db, scope);
        if (meta && meta.f === CACHE_FORMAT && verifyVerdict(readVerifyMemo(scope)) === 'paint') {
          // Read the models painted first now, while the network loads run.
          // The second wave and the models read after the first paint are
          // read later (as the pre-render prefetch does).
          const wave1 = Object.entries(meta.models).filter(([, m]) => m.w === 1).map(([id]) => id);
          for (const [id, p] of readModelBuckets(db, scope, wave1)) this.readers.set(id, p);
        }
        return meta;
      } catch (err) {
        this.noteError('meta read failed', err);
        return null;
      }
    });
  }

  get isStopped(): boolean {
    return this.stopped;
  }

  /** The auth user this session's copy belongs to. */
  get scopeKey(): string {
    return this.scope;
  }

  /** Whether this session opened IndexedDB (and so may have written to it). */
  get usesStorage(): boolean {
    return this.storageOpened;
  }

  // ─── Boot ──────────────────────────────────────────────────────

  /** Whether this device holds a copy in the current format for this user —
   *  answered from the meta row alone, before the identity is known, so a
   *  device without one starts its network load at once. */
  async hasCopy(): Promise<boolean> {
    if (this.stopped || this.mode === 'probe') return false;
    // A copy this device may not paint for this person (never verified here,
    // or the server ran out of time verifying it): the network load starts at
    // once and plan() drops the copy in the background.
    if (verifyVerdict(readVerifyMemo(this.scope)) !== 'paint') return false;
    try {
      const meta = await this.metaP;
      return !!meta && meta.f === CACHE_FORMAT && !!meta.cursor && Object.keys(meta.models).length > 0;
    } catch {
      return false;
    }
  }

  /** Rows the device copy held per model when it was last written (any
   *  format or fingerprint): sizes the network loads of models it cannot
   *  paint. Empty when there is no copy. */
  async storedRowCounts(): Promise<Map<string, number>> {
    try {
      const meta = await this.metaP;
      return new Map(Object.entries(meta?.models ?? {}).map(([id, m]) => [id, m.n]));
    } catch {
      return new Map();
    }
  }

  async plan(input: RecordCachePlanInput, opts: RecordCachePlanOptions = {}): Promise<RecordCachePlan> {
    const none: RecordCachePlan = { cached: new Set() };
    try {
      if (this.stopped || this.mode === 'probe') return none;
      if (!this.computeIdentity(input)) return none;
      // A provisional plan does not wait for the flag: confirm() checks it
      // (and the server's identity) before anything syncs or is written.
      if (opts.provisional) this.provisional = { uf: this.uf, fps: new Map(this.fps) };
      if (this.flagsP && !opts.provisional) {
        const flags = await this.flagsP;
        if (!rememberFlag(flags)) {
          if (RECORD_CACHE_FLAG in flags) await wipeAllRecordCaches('flag switched off');
          this.stop('flag off');
          return none;
        }
      }
      this.noteVerdict(verifyVerdict(readVerifyMemo(this.scope)));
      const meta = await this.metaP;
      if (meta === null) {
        this.stop('IndexedDB unavailable');
        return none;
      }
      if (!meta) {
        this.resolvePlannedReads();
        return none;
      }
      if (this.verdict !== 'paint') {
        console.info(`[recordCache] not painting the device copy: ${VERDICT_REASON[this.verdict]}`);
        this.readers.clear();
        await this.clearOwnScope();
        this.resolvePlannedReads();
        return none;
      }
      const stale = Date.now() - meta.writtenAt > MAX_CACHE_AGE_MS;
      if (meta.f !== CACHE_FORMAT || meta.uf !== this.uf || !meta.cursor || stale) {
        const why = meta.f !== CACHE_FORMAT
          ? 'cache format changed'
          : meta.uf !== this.uf
            ? 'permissions changed'
            : stale ? 'older than 14 days' : 'no cursor';
        console.info(`[recordCache] discarding the device copy: ${why}`);
        this.readers.clear();
        await this.clearOwnScope();
        this.resolvePlannedReads();
        return none;
      }
      const cached = new Set<string>();
      for (const [id, m] of Object.entries(meta.models)) {
        if (this.fps.get(id) === m.fp) cached.add(id);
        else {
          // Model edited / frozen since, or no longer cached at all.
          this.dropModels.add(id);
          this.readers.delete(id);
        }
      }
      this.cursor = meta.cursor;
      this.verifiedAt = meta.verifiedAt;
      this.plannedCached = cached;
      for (const id of cached) this.persisted.set(id, meta.models[id]!);
      this.stats.plannedCached = cached.size;
      if (cached.size === 0) this.resolvePlannedReads();
      markEvent('init:cache-plan');
      return { cached };
    } catch (err) {
      this.noteError('plan failed', err);
      this.stop('plan failed');
      return none;
    } finally {
      this.resolvePlanSettled();
    }
  }

  /**
   * Re-check a provisional plan against the server: the `record_cache` flag
   * (candidate mode), and the user and model fingerprints computed from the
   * server's models / users / profiles / access. Returns the planned models
   * whose painted rows are not valid for the server's state — the caller
   * removes them from the store and reloads them from the network
   * (noteNetworkRows). Every other planned model stays painted and is caught
   * up by start(). A plan that was not provisional returns an empty set.
   */
  async confirm(input: RecordCachePlanInput): Promise<Set<string>> {
    const prov = this.provisional;
    this.provisional = null;
    if (!prov) return new Set();
    const planned = new Set(this.plannedCached);
    try {
      if (this.stopped) return planned;
      if (this.flagsP) {
        const flags = await this.flagsP;
        if (!rememberFlag(flags)) {
          if (RECORD_CACHE_FLAG in flags) await wipeAllRecordCaches('flag switched off');
          this.stop('flag off');
          return planned;
        }
      }
      // From here on the session runs on the server's identity (fps, waves,
      // frozen models, user fingerprint), as a plan from server data would.
      if (!this.computeIdentity(input)) return planned;
      // Nothing painted: the session simply runs on the server's identity.
      if (planned.size === 0) return planned;
      if (this.uf !== prov.uf) {
        console.info('[recordCache] permissions changed since the device config copy: every painted model reloads');
        this.forget(planned);
        this.cursor = null;
        this.verifiedAt = 0;
        this.persisted.clear();
        await this.clearOwnScope();
        return planned;
      }
      const invalid = new Set<string>();
      for (const id of planned) {
        if (this.fps.get(id) !== prov.fps.get(id)) invalid.add(id);
      }
      if (invalid.size > 0) {
        console.info(`[recordCache] ${invalid.size} painted model(s) changed on the server since the device config copy; reloading them`);
        this.forget(invalid);
      }
      return invalid;
    } catch (err) {
      this.noteError('confirm failed', err);
      this.stop('confirm failed');
      return planned;
    } finally {
      this.checkPlannedReads();
      markEvent('init:cache-confirmed');
    }
  }

  /** Take models out of this session's plan and device copy: their painted
   *  rows are being reloaded from the network (which re-tracks them through
   *  noteNetworkRows), and their stored buckets are dropped on the next write. */
  private forget(ids: Set<string>): void {
    if (ids.size === 0) return;
    for (const id of ids) {
      this.plannedCached.delete(id);
      this.persisted.delete(id);
      this.dropModels.add(id);
      this.tracked.delete(id);
      this.snapshot.delete(id);
      this.readers.delete(id);
    }
    // Cache reads of those models not yet applied to the device copy.
    this.ops = this.ops.filter((op) => op.kind !== 'load' || op.loadMs !== null || !op.modelIds.every((m) => ids.has(m)));
    this.stats.plannedCached = this.plannedCached.size;
  }

  private checkPlannedReads(): void {
    if ([...this.plannedCached].every((id) => this.requested.has(id))) this.resolvePlannedReads();
  }

  /** Rows of cached models, keyed by model id (models with no rows omitted).
   *  Models no longer planned (handed back by confirm()) are skipped. */
  async read(modelIds: string[]): Promise<Record<string, AppRecord[]>> {
    const out: Record<string, AppRecord[]> = {};
    if (this.stopped || modelIds.length === 0) return out;
    for (const id of modelIds) this.requested.add(id);
    const job = (async () => {
      const db = await this.dbP;
      if (!db) throw new Error('IndexedDB unavailable');
      // Issue every bucket read not started yet (one transaction), then take
      // the results model by model, in order.
      const missing = modelIds.filter((id) => this.plannedCached.has(id) && !this.readers.has(id));
      for (const [id, p] of readModelBuckets(db, this.scope, missing)) this.readers.set(id, p);
      for (const id of modelIds) {
        const reader = this.readers.get(id);
        this.readers.delete(id);
        if (!reader || !this.plannedCached.has(id)) continue;
        const buckets = await reader;
        // Handed back by confirm() while its buckets were being read.
        if (!this.plannedCached.has(id)) continue;
        const fp = this.fps.get(id);
        const rows: AppRecord[] = [];
        let rejected = 0;
        for (const b of buckets) {
          if (b.f !== CACHE_FORMAT || b.fp !== fp || b.uf !== this.uf) {
            // Written by a tab running an older model definition or older
            // permissions. Leave those rows out; the digest repairs the gap.
            rejected += b.rows.length;
            this.markDirty(id, b.b);
            continue;
          }
          for (const r of b.rows) rows.push(r);
        }
        if (rejected > 0) {
          console.warn(`[recordCache] left out ${rejected} cached rows of model ${id} written by another tab's older state`);
        }
        if (rows.length > 0) out[id] = rows;
        this.ops.push({ kind: 'load', modelIds: [id], rows, at: 0, loadMs: null });
        this.tracked.add(id);
      }
    })();
    this.pendingReads.add(job);
    try {
      await job;
    } catch (err) {
      this.noteError('cache read failed', err);
      this.stop('cache read failed');
      return {};
    } finally {
      this.pendingReads.delete(job);
    }
    this.checkPlannedReads();
    if (this.host) this.scheduleDrain();
    markEvent('init:cache-read');
    return out;
  }

  /**
   * Rows the boot loaded from the network for `modelIds` (one full load).
   * `rows === null` means that load failed: those models stay untracked and
   * load from the network again next time. `loadMs` is the load's duration.
   */
  noteNetworkRows(modelIds: string[], rows: AppRecord[] | null, loadMs: number): void {
    if (this.stopped || rows === null || modelIds.length === 0) return;
    // O(models) here — this runs on the boot's critical path. The rows are
    // walked later, in idle slices (drainSlice).
    this.ops.push({
      kind: 'load',
      modelIds,
      rows,
      at: 0,
      // Rows touched while the boot ran may have been read before the touch.
      loadMs: Math.max(loadMs, performance.now() - this.bootStartedAt),
    });
    for (const id of modelIds) {
      this.tracked.add(id);
      this.rewrite.set(id, ++this.gen);
    }
    if (this.host) {
      this.scheduleDrain();
      this.schedulePersist(LOAD_PERSIST_DELAY_MS);
    }
  }

  /** A full load's rows are complete as of the load's start: prefer the
   *  database clock read at boot (before any load began); fall back to the
   *  newest row minus the time since boot. */
  private recordColdFloor(rows: AppRecord[], loadMs: number): void {
    this.coldNewest = advanceCursor(this.coldNewest, rows);
    this.coldWindowMs = Math.max(this.coldWindowMs, loadMs);
    this.coldGen += 1;
    this.metaChanged = true;
  }

  /** Where the full loads not yet covered by a delta are complete from. All
   *  of a boot's loads ran between boot start and now, so the newest row any
   *  of them saw, moved back by the longest window, is at or before boot
   *  start even when one model has not changed for days. */
  private coldFloor(): CacheCursor | null {
    if (this.coldGen === this.coldCoveredGen) return null;
    if (this.clock) return { ts: this.clock, id: ZERO_UUID };
    if (!this.coldNewest) return null;
    return cursorAfterFullLoad([{ id: this.coldNewest.id, updated_at: this.coldNewest.ts }], this.coldWindowMs);
  }

  /** After `initialized`: catch up, verify, persist, and keep syncing. */
  start(host: RecordCacheHost): void {
    if (this.stopped) return;
    this.host = host;
    void this.run().catch((err) => {
      this.noteError('start failed', err);
      this.stop('start failed');
    });
  }

  /** Abandon the boot (deactivated user, sign-out mid-boot). */
  abort(reason: string): void {
    this.stop(reason);
  }

  private async run(): Promise<void> {
    if (this.mode !== 'probe') {
      // A device without a copy planned in the background, while its network
      // load ran: what it stores is tied to the identity that plan computes.
      const settled = await Promise.race([
        this.planSettled.then(() => true),
        new Promise<boolean>((r) => setTimeout(() => r(false), PLANNED_READ_TIMEOUT_MS)),
      ]);
      if (this.stopped) return;
      if (!settled || !this.uf) {
        this.stop('identity unknown');
        return;
      }
    }
    // The plan (if any) is settled before start(): nothing more to wait for
    // when it painted nothing from the device.
    if (this.plannedCached.size === 0) this.resolvePlannedReads();
    if (this.mode === 'probe') {
      const on = rememberFlag(await loadDeviceCacheFlags());
      if (!on) {
        if (readLocal(USED_KEY) === '1') void wipeAllRecordCaches('flag off');
        this.stop('flag off');
        return;
      }
      // The flag is on but this boot did not read a copy: keep what it loaded.
      const access = await this.host!.whenAccess();
      if (this.stopped) return;
      const s = this.host!.getState();
      if (!this.computeIdentity({ models: s.models, users: s.users, profiles: s.profiles, access, authUid: s.authUid, authEmail: s.authEmail })) return;
      this.noteVerdict(verifyVerdict(readVerifyMemo(this.scope)));
      if (this.verdict === 'slow') {
        this.stop(SLOW_REASON);
        return;
      }
      this.dbP = openCacheDb();
      this.storageOpened = true;
      this.adopted = true;
      this.resolvePlannedReads();
    }
    const db = await this.dbP;
    if (this.stopped) return;
    if (!db) {
      this.stop('IndexedDB unavailable');
      return;
    }
    if (this.verdict === 'slow') {
      // This person's copy cannot be verified in time: keep none (the boot
      // loaded from the network, as without the cache).
      await this.clearOwnScope();
      this.stop(SLOW_REASON);
      return;
    }
    // Another user's rows must not stay on a shared device.
    try {
      await clearScopes(db, this.scope);
    } catch (err) {
      this.noteError('clearing other users failed', err);
    }
    this.stats.state = 'running';
    this.attachListeners();
    this.scheduleDrain();
    if (this.plannedCached.size > 0) {
      await this.sync('boot', true);
    } else {
      // Everything came from full loads just now: verified by construction.
      this.verifiedAt = Date.now();
      this.lastDigestAt = Date.now();
      this.lastSyncAt = Date.now();
      markEvent('cache:verified');
      // Whether a verification fits in time for this person is unknown (or
      // failed last time): find out now, so the next boot paints only a copy
      // the server can check.
      if (this.verdict !== 'paint') this.proveSoon();
    }
    this.schedulePersist(PERSIST_DEBOUNCE_MS);
  }

  // ─── Identity ──────────────────────────────────────────────────

  private computeIdentity(input: RecordCachePlanInput): boolean {
    const { models, users, profiles } = input;
    if (!models || !users || !profiles || models.length === 0) {
      this.stop('critical data unavailable');
      return false;
    }
    if (input.access === null || input.access === undefined) {
      // Without the workspace access the copy cannot be tied to what row
      // security lets this person see: load from the network this time.
      this.stop('workspace access unavailable');
      return false;
    }
    const user = resolveCacheUser(users, input.authUid, input.authEmail);
    if (!user || user.is_active === false) {
      void this.clearOwnScope();
      this.stop('no active app user');
      return false;
    }
    const accessUser = (input.access as { user_id?: unknown }).user_id;
    if (typeof accessUser === 'string' && accessUser !== user.id) {
      // Workspace access of another account (a sign-in switch in this tab):
      // never tie this person's copy to it.
      this.stop('workspace access of another account');
      return false;
    }
    this.uf = userFingerprint(user, profiles.find((p) => p.id === user.profile_id), input.access);
    this.userId = user.id;
    this.fps.clear();
    this.waves.clear();
    this.frozen.clear();
    this.slimKeys.clear();
    // Wave 1 = read before the first paint (prefetch / constructor); wave 2 =
    // read after it: the second boot wave, and the models painted a moment
    // after `initialized` (lazyModels.PAINT_DEFERRED_MODEL_NAMES).
    const paintLater = recordCachePaintDeferredNames();
    for (const m of models) {
      if (!isCacheableModel(m)) continue;
      this.fps.set(m.id, modelFingerprint(m));
      this.waves.set(m.id, isBootDeferredModelName(m.name) || paintLater.has(m.name) ? 2 : 1);
      if (m.is_hardcoded) this.frozen.add(m.id);
      const slim = bootSlimKeys(m.name);
      if (slim.length > 0) this.slimKeys.set(m.id, slim);
    }
    return true;
  }

  // ─── Device copy (snapshot) ────────────────────────────────────

  private markDirty(modelId: string, b: string): void {
    this.dirty.set(dirtyKey(modelId, b), ++this.gen);
  }

  private scheduleDrain(): void {
    if (this.draining || this.ops.length === 0 || !this.adopted) return;
    this.draining = true;
    this.nextSlice();
  }

  /** In idle time normally; while a sync or a write is waiting for the copy
   *  (drainWaiters), in a plain task at once — on a phone, waiting for many
   *  idle periods of 8 ms each held "caught up" back by about a second. */
  private nextSlice(): void {
    if (this.drainWaiters.length > 0) setTimeout(() => this.drainSlice(), 0);
    else idle(() => this.drainSlice());
  }

  /** Apply queued ops to the snapshot in ~8 ms slices (~40 ms while a sync or
   *  write waits for them: still yielding, but in far fewer turns). */
  private drainSlice(): void {
    if (this.stopped) return;
    const t0 = performance.now();
    const budget = this.drainWaiters.length > 0 ? 40 : 8;
    while (this.ops.length > 0 && performance.now() - t0 < budget) {
      const op = this.ops[0]!;
      if (op.kind === 'delete') {
        this.ops.shift();
        // Realtime deletes come from the `records` table only, whose ids are
        // unique — but the same id can also exist in a frozen table, so only
        // models stored in `records` lose it.
        for (const modelId of this.snapshot.keys()) {
          if (!this.frozen.has(modelId)) this.removeFromSnapshot(modelId, op.id);
        }
      } else if (op.kind === 'row') {
        this.ops.shift();
        this.putInSnapshot(op.row, true);
      } else {
        if (op.at === 0) {
          for (const id of op.modelIds) if (!this.snapshot.has(id)) this.snapshot.set(id, new Map());
        }
        const end = Math.min(op.rows.length, op.at + 2000);
        for (let i = op.at; i < end; i++) this.putInSnapshot(op.rows[i]!, false);
        op.at = end;
        if (op.at >= op.rows.length) {
          this.ops.shift();
          if (op.loadMs !== null) this.recordColdFloor(op.rows, op.loadMs);
        }
      }
    }
    if (this.ops.length > 0) this.nextSlice();
    else {
      this.draining = false;
      for (const fn of this.drainWaiters.splice(0)) fn();
    }
  }

  private async drained(): Promise<void> {
    while (this.pendingReads.size > 0) await Promise.allSettled([...this.pendingReads]);
    if ((this.ops.length === 0 && !this.draining) || !this.adopted) return;
    await new Promise<void>((resolve) => {
      this.drainWaiters.push(resolve);
      if (this.draining) {
        // A slice is already queued in idle time: add a prompt one (an extra
        // turn finds the queue empty or continues it — slices are idempotent).
        setTimeout(() => this.drainSlice(), 0);
      } else {
        this.scheduleDrain();
      }
    });
  }

  /** Insert/replace a server row; true when the snapshot changed. Rows are
   *  keyed by (model, id): ids are unique per table, not across models. */
  private putInSnapshot(input: AppRecord, markDirty: boolean, force = false): boolean {
    const model = this.snapshot.get(input.model_id);
    if (!model) return false;
    const row = withoutServerKeys(input, this.slimKeys.get(input.model_id));
    const b = bucketOf(row.id);
    let bucket = model.get(b);
    const prev = bucket?.get(row.id);
    if (prev && !force && !shouldReplace(prev, row)) return false;
    if (!bucket) model.set(b, (bucket = new Map()));
    bucket.set(row.id, row);
    if (markDirty) this.markDirty(row.model_id, b);
    return true;
  }

  private removeFromSnapshot(modelId: string, id: string): boolean {
    const b = bucketOf(id);
    if (this.snapshot.get(modelId)?.get(b)?.delete(id)) {
      this.markDirty(modelId, b);
      return true;
    }
    return false;
  }

  private trackedRowCount(): number {
    let n = 0;
    for (const model of this.snapshot.values()) for (const bucket of model.values()) n += bucket.size;
    return n;
  }

  private modelRows(modelId: string): AppRecord[] {
    const out: AppRecord[] = [];
    for (const bucket of this.snapshot.get(modelId)?.values() ?? []) for (const r of bucket.values()) out.push(r);
    return out;
  }

  /** Realtime `records` payloads are server rows: keep the device copy fresh.
   *  Called for echoes of this tab's own writes too — they carry the server's
   *  copy of the row (triggers applied). Never moves the cursor. */
  noteRealtime(event: 'INSERT' | 'UPDATE' | 'DELETE', payload: { new?: AppRecord; old?: Partial<AppRecord> }): void {
    if (this.stopped || !this.host) return;
    if (event === 'DELETE') {
      const id = payload.old?.id;
      if (!id) return;
      this.touched.set(id, performance.now());
      this.ops.push({ kind: 'delete', id });
    } else {
      const row = payload.new;
      if (!row?.id || !row.model_id || !this.tracked.has(row.model_id)) return;
      this.touched.set(row.id, performance.now());
      this.ops.push({ kind: 'row', row });
    }
    this.scheduleDrain();
    this.schedulePersist(PERSIST_DEBOUNCE_MS);
  }

  // ─── Sync ──────────────────────────────────────────────────────

  private effectiveCursor(): CacheCursor | null {
    return minCursor(this.cursor, this.coldFloor());
  }

  /** Catch up with the server (and verify when `digest`). Single-flight. */
  sync(reason: string, digest: boolean): Promise<void> {
    if (this.stopped || !this.host || !supabase) return Promise.resolve();
    if (this.syncing) return this.syncing;
    this.syncing = this.doSync(reason, digest).finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }

  private async doSync(reason: string, digest: boolean): Promise<void> {
    const t0 = performance.now();
    this.lastSyncAt = Date.now();
    const verifying = digest || Date.now() - this.lastDigestAt > DIGEST_INTERVAL_MS;
    const summary: SyncSummary = {
      reason,
      at: new Date().toISOString(),
      deltaRows: 0,
      deltaPages: 0,
      digestModels: 0,
      mismatched: [],
      repairedRows: 0,
      removedRows: 0,
      ms: 0,
      error: null,
    };
    try {
      // Every planned model must be in the device copy before the cursor
      // moves: its rows are only complete up to the cursor it was stored with.
      const waited = await Promise.race([
        this.plannedReadsDone.then(() => true),
        new Promise<boolean>((r) => setTimeout(() => r(false), PLANNED_READ_TIMEOUT_MS)),
      ]);
      if (!waited) {
        for (const id of this.plannedCached) {
          if (this.requested.has(id)) continue;
          this.dropModels.add(id);
          this.persisted.delete(id);
        }
        console.warn('[recordCache] some planned models were never read; they reload from the network next time');
        // Nothing waits on them any more (later syncs, persist()).
        this.resolvePlannedReads();
      }
      await this.drained();
      await this.clockP;
      const modelIds = [...this.tracked].filter((id) => this.fps.has(id));
      const coveredGen = this.coldGen;
      const start = this.effectiveCursor();
      if (modelIds.length === 0 || !start) return;

      // 1. Delta: every visible row changed since the cursor (minus margin).
      let page = deltaStart(start);
      let newest: CacheCursor | null = start;
      for (;;) {
        const { data, error } = await supabase!.rpc('record_cache_delta', {
          p_model_ids: modelIds,
          p_after_ts: page.ts,
          p_after_id: page.id,
          p_limit: DELTA_PAGE,
        });
        if (error) throw new CacheRpcError('record_cache_delta', error);
        if (this.stopped) return;
        const rows = (data ?? []) as AppRecord[];
        summary.deltaPages += 1;
        summary.deltaRows += rows.length;
        this.applyServerRows(rows, new Map(), null);
        newest = advanceCursor(newest, rows);
        if (rows.length < DELTA_PAGE) break;
        const last = rows[rows.length - 1]!;
        page = { ts: last.updated_at, id: last.id };
        if (summary.deltaPages >= MAX_DELTA_PAGES) {
          // Far behind: cheaper to load everything fresh next boot.
          await this.clearOwnScope();
          this.stop('delta too large');
          return;
        }
      }
      this.cursor = newest;
      this.coldCoveredGen = coveredGen;
      this.metaChanged = true;
      markEvent('cache:delta-applied');

      // 2. Digest: count + sum(version) per model under the person's row security.
      if (verifying) {
        const { data, error } = await supabase!.rpc('record_cache_digest', { p_model_ids: modelIds });
        if (error) throw new CacheRpcError('record_cache_digest', error);
        if (this.stopped) return;
        await this.drained();
        const server = new Map<string, ModelDigest>();
        for (const r of (data ?? []) as Array<{ model_id: string; n: number | string; v: number | string }>) {
          server.set(r.model_id, { n: Number(r.n), v: Number(r.v) });
        }
        const local = new Map<string, ModelDigest>();
        for (const id of modelIds) local.set(id, digestOf(this.modelRows(id)));
        summary.digestModels = modelIds.length;
        const bad = mismatchedModels(local, server, modelIds);
        summary.mismatched = bad;
        for (const modelId of bad) {
          const fixed = await this.repairModel(modelId);
          if (this.stopped) return;
          summary.repairedRows += fixed.fetched;
          summary.removedRows += fixed.removed;
        }
        this.lastDigestAt = Date.now();
        this.verifiedAt = Date.now();
        this.metaChanged = true;
        noteVerifyResult(this.scope, 'ok');
        this.noteVerdict('paint');
        markEvent('cache:verified');
      }
      this.schedulePersist(0);
    } catch (err) {
      // The cursor only moves after a complete delta, so a failure skips
      // nothing; the next focus / boot retries.
      summary.error = err instanceof Error ? err.message : String(err);
      this.noteError(`sync (${reason}) failed`, err);
      if (isStatementTimeout(err)) {
        // Row security too slow for this person: a copy that cannot be
        // verified must not be painted. Drop it; a day later the device
        // tries again.
        noteVerifyResult(this.scope, 'slow');
        this.noteVerdict('slow');
        await this.clearOwnScope();
        this.stop(SLOW_REASON);
      } else if (verifying) {
        noteVerifyResult(this.scope, 'failed');
      }
    } finally {
      summary.ms = Math.round(performance.now() - t0);
      this.stats.lastSync = summary;
      if (summary.deltaRows > 0 || summary.mismatched.length > 0) {
        console.info(
          `[recordCache] ${reason}: ${summary.deltaRows} changed rows, ` +
          `${summary.mismatched.length} models repaired (+${summary.repairedRows} / −${summary.removedRows}) in ${summary.ms} ms`,
        );
      }
    }
  }

  /** Bring one model back in line with the server's visible [id, version] list. */
  private async repairModel(modelId: string): Promise<{ fetched: number; removed: number }> {
    // Realtime events after this moment are at least as new as anything the
    // two reads below return.
    const askedAt = performance.now();
    const { data, error } = await supabase!.rpc('record_cache_ids', { p_model_id: modelId });
    if (error) throw new CacheRpcError('record_cache_ids', error);
    await this.drained();
    const fresh = (id: string) => (this.touched.get(id) ?? -Infinity) > askedAt;
    const diff = diffAgainstServer(this.modelRows(modelId), (data ?? []) as Array<[string, number | null]>);
    const remove = diff.remove.filter((id) => !fresh(id));
    const fetched: AppRecord[] = [];
    for (let i = 0; i < diff.fetch.length; i += ROWS_BATCH) {
      const res = await supabase!.rpc('record_cache_rows', { p_model_id: modelId, p_ids: diff.fetch.slice(i, i + ROWS_BATCH) });
      if (res.error) throw new CacheRpcError('record_cache_rows', res.error);
      for (const r of (res.data ?? []) as AppRecord[]) fetched.push(r);
    }
    await this.drained();
    const removals = new Map<string, Set<string>>();
    if (remove.length > 0) removals.set(modelId, new Set(remove));
    // The server's copy wins outright here — the local one disagreed with it
    // — except over a copy realtime delivered after the server was asked.
    this.applyServerRows(fetched, removals, (id) => !fresh(id));
    if (remove.length > 0 || diff.fetch.length > 0) {
      console.info(`[recordCache] model ${modelId}: removed ${remove.length}, refreshed ${fetched.length} of ${diff.fetch.length} rows`);
    }
    return { fetched: fetched.length, removed: remove.length };
  }

  /** Apply server rows / removals to the device copy and to the store. Rows
   *  with a local write in flight or queued are left alone in the store.
   *  `force(id)` true: replace even at the same or a lower version. */
  private applyServerRows(rows: AppRecord[], removals: Map<string, Set<string>>, force: ((id: string) => boolean) | null): void {
    if (!this.host) return;
    const accepted: AppRecord[] = [];
    const forced = new Set<string>();
    for (const input of rows) {
      if (!this.tracked.has(input.model_id)) continue;
      const r = withoutServerKeys(input, this.slimKeys.get(input.model_id));
      const f = force ? force(r.id) : false;
      if (this.putInSnapshot(r, true, f)) {
        accepted.push(r);
        if (f) forced.add(r.id);
      }
    }
    for (const [modelId, ids] of removals) for (const id of ids) this.removeFromSnapshot(modelId, id);
    if (accepted.length === 0 && removals.size === 0) return;
    applyToStore(this.host.setState, accepted, removals, this.host.dirtyRecordIds(), forced);
  }

  // ─── Persistence ───────────────────────────────────────────────

  private schedulePersist(delayMs: number): void {
    if (this.stopped || !this.host) return;
    if (this.persistTimer) {
      if (delayMs > 0) return;
      clearTimeout(this.persistTimer);
    }
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.persist();
    }, delayMs);
  }

  /**
   * Save the device copy incrementally, so a page closed half-way keeps what
   * was written: one transaction per fully loaded model, then changed buckets
   * in small chunks, then the meta row with the new cursor. Every
   * intermediate meta keeps the cursor at or behind what is already stored
   * (rows written so far may be newer than it, never older); only the last
   * write advances it.
   */
  async persist(): Promise<void> {
    if (this.stopped || !this.host || !this.uf || !this.userId) return;
    if (this.writing) {
      this.writeAgain = true;
      return;
    }
    this.writing = true;
    try {
      await this.plannedReadsDone;
      await this.drained();
      await this.clockP;
      const finalCursor = this.effectiveCursor();
      if (!finalCursor || this.stopped) return;
      // Permissions changed while the tab was open: the device copy may hold
      // rows this person may no longer see. Stop writing and drop it.
      const s = this.host.getState();
      const user = resolveCacheUser(s.users, s.authUid, s.authEmail);
      const access = this.host.currentAccess();
      if (access === undefined) {
        // Being read again right now (a forced reload of workspace access):
        // decide on the answer, a moment later.
        this.writeAgain = true;
        return;
      }
      if (access === null) {
        // Unreadable: nothing more is written this session (what is stored
        // stays valid as of its last write; the next boot checks it again).
        this.stop('workspace access unavailable');
        return;
      }
      const nowUf = user ? userFingerprint(user, s.profiles.find((p) => p.id === user.profile_id), access) : null;
      if (nowUf !== this.uf) {
        await this.clearOwnScope();
        this.stop('permissions changed during the session');
        return;
      }
      const persistedDirty = () => [...this.dirty].filter(([k]) => {
        const m = splitKey(k)[0];
        return this.persisted.has(m) && !this.rewrite.has(m) && this.tracked.has(m);
      });
      if (this.rewrite.size === 0 && persistedDirty().length === 0 && this.dropModels.size === 0 && !this.metaChanged) return;
      const db = await this.dbP;
      if (!db || this.stopped) return;
      const uf = this.uf;
      const userId = this.userId;
      // "Behind" compares with how far THIS tab has synced: a full load in
      // this session moves the written cursor back, and this tab's own
      // earlier write must not block it.
      const synced = this.cursor ?? finalCursor;
      const t0 = performance.now();
      let wrote = false;

      const rowsOf = (modelId: string): number => {
        let n = 0;
        for (const bucket of this.snapshot.get(modelId)?.values() ?? []) n += bucket.size;
        return n;
      };
      const modelsMeta = (extra?: [string, CacheModelMeta]): Record<string, CacheModelMeta> => {
        const out: Record<string, CacheModelMeta> = {};
        for (const [id, m] of this.persisted) {
          // The wave follows this session's rules (a model moved to after the
          // first paint stops being read before it on the next boot).
          const w = this.waves.get(id) ?? m.w;
          out[id] = this.tracked.has(id) ? { ...m, w, n: rowsOf(id) } : { ...m, w };
        }
        if (extra) out[extra[0]] = extra[1];
        return out;
      };
      const metaRow = (stored: CacheMeta | undefined, models: Record<string, CacheModelMeta>, final: boolean): CacheMeta | null => {
        const sameUser = !!stored && stored.uf === uf;
        const ours = !!stored && stored.writer === this.writerId;
        if (sameUser && !ours && stored!.cursor && compareCursor(stored!.cursor, synced) > 0) return null;
        const cursor = final ? finalCursor : (minCursor(sameUser ? stored!.cursor : null, finalCursor) ?? finalCursor);
        return { scope: this.scope, f: CACHE_FORMAT, uf, userId, writer: this.writerId, cursor, writtenAt: Date.now(), verifiedAt: this.verifiedAt, models };
      };
      const make = (modelId: string, b: string) => (): CacheBucket => ({
        scope: this.scope,
        modelId,
        b,
        f: CACHE_FORMAT,
        fp: this.fps.get(modelId) ?? '',
        uf,
        rows: [...(this.snapshot.get(modelId)?.get(b)?.values() ?? [])],
      });
      const behind = (): void => {
        // Another tab synced further and wrote a newer copy; ours waits for
        // the next sync (which moves our cursor) and tries again.
        this.stats.writeSkippedBehind += 1;
        this.metaChanged = true;
      };
      const pause = () => new Promise<void>((r) => setTimeout(r, 0));

      // 1. Models no longer cached (or edited since): drop their buckets.
      const drops = [...this.dropModels].filter((m) => !this.rewrite.has(m));
      if (drops.length > 0) {
        const res = await writeCache(db, { scope: this.scope, dropModels: drops, puts: [], meta: (st) => metaRow(st, modelsMeta(), false) });
        if (res === 'skipped_behind') return behind();
        for (const m of drops) this.dropModels.delete(m);
        wrote = true;
      }

      // 2. Models loaded in full this session, one transaction each.
      for (const [modelId, gen] of [...this.rewrite]) {
        if (this.stopped) return;
        const fp = this.fps.get(modelId);
        if (!fp || !this.tracked.has(modelId)) {
          this.rewrite.delete(modelId);
          continue;
        }
        const genAtStart = this.gen;
        const entry: CacheModelMeta = { fp, w: this.waves.get(modelId) ?? 1, n: rowsOf(modelId) };
        const puts = [...(this.snapshot.get(modelId)?.keys() ?? [])].map((b) => make(modelId, b));
        const res = await writeCache(db, {
          scope: this.scope,
          dropModels: [modelId],
          puts,
          meta: (st) => metaRow(st, modelsMeta([modelId, entry]), false),
        });
        if (res === 'skipped_behind') return behind();
        this.persisted.set(modelId, entry);
        this.dropModels.delete(modelId);
        if (this.rewrite.get(modelId) === gen) this.rewrite.delete(modelId);
        for (const [k, g] of [...this.dirty]) if (splitKey(k)[0] === modelId && g <= genAtStart) this.dirty.delete(k);
        wrote = true;
        await pause();
      }

      // 3. Changed buckets of stored models, a few per transaction.
      const chunks = persistedDirty();
      for (let i = 0; i < chunks.length; i += DIRTY_CHUNK) {
        if (this.stopped) return;
        const chunk = chunks.slice(i, i + DIRTY_CHUNK);
        const res = await writeCache(db, {
          scope: this.scope,
          dropModels: [],
          puts: chunk.map(([k]) => make(...splitKey(k))),
          meta: (st) => metaRow(st, modelsMeta(), false),
        });
        if (res === 'skipped_behind') return behind();
        for (const [k, g] of chunk) if (this.dirty.get(k) === g) this.dirty.delete(k);
        wrote = true;
        await pause();
      }
      // Marks on models that are neither stored nor being rewritten have
      // nothing to write (their rows reload from the network next time).
      for (const k of [...this.dirty.keys()]) {
        const m = splitKey(k)[0];
        if (!this.persisted.has(m) && !this.rewrite.has(m)) this.dirty.delete(k);
      }

      // 4. Everything written: store the new cursor.
      if (this.rewrite.size === 0 && persistedDirty().length === 0) {
        const res = await writeCache(db, { scope: this.scope, dropModels: [], puts: [], meta: (st) => metaRow(st, modelsMeta(), true) });
        if (res === 'skipped_behind') return behind();
        this.metaChanged = false;
        wrote = true;
      } else {
        this.writeAgain = true;
      }
      if (wrote) {
        this.stats.writes += 1;
        this.stats.lastWriteMs = Math.round(performance.now() - t0);
        writeLocal(USED_KEY, '1');
      }
    } catch (err) {
      this.metaChanged = true;
      this.noteError('write failed', err);
      if ((err as { name?: string } | null)?.name === 'QuotaExceededError') {
        // Out of space: drop the copy rather than keep a half-updated one.
        await this.clearOwnScope();
        this.stop('storage quota exceeded');
      }
    } finally {
      this.writing = false;
      if (this.writeAgain && !this.stopped) {
        this.writeAgain = false;
        this.schedulePersist(LOAD_PERSIST_DELAY_MS);
      }
    }
  }

  // ─── Listeners ─────────────────────────────────────────────────

  private attachListeners(): void {
    if (typeof window === 'undefined') return;
    const onFocus = () => {
      if (Date.now() - this.lastSyncAt < SYNC_THROTTLE_MS) return;
      void this.sync('focus', false);
    };
    const onOnline = () => void this.sync('online', false);
    const onHide = () => {
      if (document.visibilityState === 'hidden') void this.persist();
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    this.detach.push(() => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
    });
    (globalThis as unknown as { __wasselRecordCacheSync?: () => Promise<void> }).__wasselRecordCacheSync =
      () => this.sync('manual', true);
  }

  // ─── Teardown ──────────────────────────────────────────────────

  stop(reason: string): void {
    if (this.stopped) return;
    this.stopped = true;
    this.stats.state = 'stopped';
    this.stats.stoppedReason = reason;
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = null;
    if (this.proofTimer) clearTimeout(this.proofTimer);
    this.proofTimer = null;
    for (const fn of this.detach.splice(0)) fn();
    this.ops = [];
    for (const fn of this.drainWaiters.splice(0)) fn();
    this.resolvePlannedReads();
    this.resolvePlanSettled();
    if (activeSession === this) activeSession = null;
    if (reason !== 'superseded by a new boot') console.info(`[recordCache] off for this session: ${reason}`);
  }

  private noteVerdict(v: VerifyVerdict): void {
    this.verdict = v;
    this.stats.verdict = v;
  }

  /** Verify once, shortly after a boot that loaded everything from the network. */
  private proveSoon(): void {
    if (this.proofTimer || this.stopped) return;
    this.proofTimer = setTimeout(() => {
      this.proofTimer = null;
      void this.sync('proof', true);
    }, PROOF_DELAY_MS);
  }

  private async clearOwnScope(): Promise<void> {
    const db = await this.dbP;
    if (!db) return;
    try {
      await clearScope(db, this.scope);
    } catch (err) {
      this.noteError('clearing the cache failed', err);
    }
  }

  private noteError(what: string, err: unknown): void {
    const msg = `${what}: ${err instanceof Error ? err.message : String(err)}`;
    this.stats.errors = [...this.stats.errors.slice(-9), msg];
    console.error(`[recordCache] ${msg}`);
  }
}

/**
 * Merge server rows into the store in ONE update. A row in `forced` replaces
 * the store's copy even at the same or a lower version (digest repair: the
 * server's copy disagreed); others replace it only when newer (shouldReplace).
 * Rows with a local write in flight or queued (`dirty`) are left alone.
 * Exported for tests.
 */
export function applyToStore(
  setState: SetState,
  rows: AppRecord[],
  removals: Map<string, Set<string>>,
  dirty: Set<string>,
  forced: ReadonlySet<string> = new Set(),
): void {
  const byModel = new Map<string, AppRecord[]>();
  for (const r of rows) {
    if (dirty.has(r.id)) continue;
    let list = byModel.get(r.model_id);
    if (!list) byModel.set(r.model_id, (list = []));
    list.push(r);
  }
  if (byModel.size === 0 && removals.size === 0) return;
  const changedIds: string[] = [];
  setState((s) => {
    let records: Record<string, AppRecord[]> | null = null;
    let pages: PaginatedRecordsByModel | null = null;
    const touched = new Set<string>([...byModel.keys(), ...removals.keys()]);
    for (const modelId of touched) {
      if (!s.models.some((m) => m.id === modelId)) continue;
      const list = s.records[modelId] ?? [];
      const pos = new Map<string, number>();
      list.forEach((r, i) => pos.set(r.id, i));
      let next: AppRecord[] | null = null;
      const upserted: AppRecord[] = [];
      for (const row of byModel.get(modelId) ?? []) {
        const i = pos.get(row.id);
        if (i === undefined) {
          next ??= list.slice();
          pos.set(row.id, next.length);
          next.push(row);
          upserted.push(row);
        } else if (forced.has(row.id) || shouldReplace((next ?? list)[i], row)) {
          next ??= list.slice();
          next[i] = row;
          upserted.push(row);
        }
      }
      const removedIds: string[] = [];
      const gone = removals.get(modelId);
      if (gone && gone.size > 0) {
        const base = next ?? list;
        const kept = base.filter((r) => {
          if (!gone.has(r.id) || dirty.has(r.id)) return true;
          removedIds.push(r.id);
          return false;
        });
        if (removedIds.length > 0) next = kept;
      }
      if (!next) continue;
      records ??= { ...s.records };
      records[modelId] = next;
      for (const r of upserted) changedIds.push(r.id);
      const cache = s.recordsByModel[modelId];
      if (cache) {
        let c = cache;
        for (const r of upserted) c = upsertCachedRow(c, r);
        for (const id of removedIds) c = removeCachedRow(c, id);
        if (c !== cache) {
          pages ??= { ...s.recordsByModel };
          pages[modelId] = c;
        }
      }
    }
    if (!records && !pages) return s;
    const out: Partial<AppState> = {};
    if (records) out.records = records;
    if (pages) out.recordsByModel = pages;
    return out;
  });
  // A changed record's server translations were cleared by the capture
  // trigger; drop the client copies too (same as the realtime handler).
  for (const id of changedIds) invalidateEntityTranslations(id);
}

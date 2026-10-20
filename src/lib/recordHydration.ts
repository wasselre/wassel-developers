// ─────────────────────────────────────────────────────────────────
// Display-only keys, read when needed (2026-10-20, migration 20261020150000).
//
// The login read (records_boot), the device record cache and its catch-up
// leave out a few heavy keys the app shows but rarely needs all at once
// (bootRecords.BOOT_SLIM_KEYS: clients' notes, the two call transcripts) — a
// third of the compressed login read. A row from those paths simply lacks
// them; it never means "no notes". A row from realtime, a save's refresh, the
// focus sweep or a read here carries them.
//
// Readers ask for them here:
//   useDisplayKeysPending(model, record)   one record (a client or call page,
//       a form, a cell): read from `records` in small batches; true while
//       loading, so the screen shows «…» / waits instead of "no notes".
//   whenModelDisplayKeysRead(modelId)      a whole model, before a search,
//       sort or export that needs them (one keyed read of just those keys).
//
// Merged into the store row only at the same `version` (or replacing a row the
// store holds at an older version, unless it has a write in flight), so a
// stored row is never a mix of two versions. Saves are safe either way: a key
// a save leaves out keeps its stored value on the server, and clients' notes
// only ever gain entries (saveRecord and the database apply the same rule).
// ─────────────────────────────────────────────────────────────────

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { BOOT_SERVER_ONLY_KEYS, BOOT_SLIM_KEYS, bootShardCount, bootSlimKeys } from '@/lib/bootRecords';
import { rowById } from '@/lib/records/largeCollections';
import { bulkReadBudget, readKeysetRows, readShardedKeysetRows, type KeysetPage } from '@/lib/volumeReadiness/loading';
import { recordHasPendingWrite, useAppStore } from '@/stores/appStore';
import type { AppModel, AppRecord } from '@/types';

/** Every display-only key of any model: a quick "could this field be one?". */
const ANY_SLIM_KEY = new Set<string>(Object.values(BOOT_SLIM_KEYS).flat());

/** Record id → the version whose display-only keys this tab has read (keys
 *  absent at that version included: "this version has no notes"). */
const readAt = new Map<string, number>();
/** Models whose display-only keys were read in full at least once this tab. */
const modelReads = new Map<string, Promise<boolean>>();

function versionOf(r: Pick<AppRecord, 'version'>): number {
  return typeof r.version === 'number' ? r.version : 0;
}

/** Whether this row carries its model's display-only keys (or they are known
 *  to be absent at its version). Rows of models without such keys: true. */
export function displayKeysLoaded(record: Pick<AppRecord, 'id' | 'data' | 'version'>, keys: readonly string[]): boolean {
  if (keys.length === 0) return true;
  const data = record.data as Record<string, unknown> | null | undefined;
  if (data && keys.every((k) => k in data)) return true;
  return readAt.get(record.id) === versionOf(record);
}

/** For tests: forget what this tab has read and asked for. */
export function resetDisplayKeyReads(): void {
  readAt.clear();
  modelReads.clear();
  queued.clear();
  inFlight.clear();
  retryAfter.clear();
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
}

type Fetched = { id: string; version?: number | null; data?: Record<string, unknown> | null } & Record<string, unknown>;

/**
 * Merge rows read from `records` into the store. `full`: each row's whole
 * `data` (one row per record page), else only `keys` as columns (a whole
 * model). Same version → the keys are copied in; the store behind (an older
 * version) and no write in flight → a full row replaces it, as realtime would;
 * the store ahead (a replica a moment behind) → left alone, read again later.
 */
function mergeRead(modelId: string, keys: readonly string[], rows: Fetched[], full: boolean): void {
  if (rows.length === 0) return;
  useAppStore.setState((s) => {
    const list = s.records[modelId];
    if (!list || list.length === 0) return {};
    const byId = new Map(rows.map((r) => [r.id, r] as const));
    let changed = false;
    const next = list.map((cur) => {
      const got = byId.get(cur.id);
      if (!got) return cur;
      const gotVersion = typeof got.version === 'number' ? got.version : 0;
      const source = full ? (got.data ?? {}) : got;
      if (gotVersion === versionOf(cur)) {
        readAt.set(cur.id, gotVersion);
        const data = { ...cur.data };
        for (const k of keys) {
          const v = source[k];
          // A column read gives null for "absent"; null and absent show the same.
          if (k in source && !(v === null && !full)) data[k] = v;
          else delete data[k];
        }
        changed = true;
        return { ...cur, data };
      }
      if (full && gotVersion > versionOf(cur) && !recordHasPendingWrite(cur.id)) {
        readAt.set(cur.id, gotVersion);
        const data: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(got.data ?? {})) if (!BOOT_SERVER_ONLY_KEYS.includes(k)) data[k] = v;
        changed = true;
        return { ...cur, data, version: gotVersion, updated_at: typeof got.updated_at === 'string' ? got.updated_at : cur.updated_at };
      }
      return cur;
    });
    return changed ? { records: { ...s.records, [modelId]: next } } : {};
  });
}

// ─── One record at a time, batched ───────────────────────────────

const BATCH_MAX = 100;
const BATCH_WAIT_MS = 25;
const queued = new Map<string, Set<string>>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
const inFlight = new Set<string>();
/** Record id → when its last read failed or came back older (retry after a pause). */
const retryAfter = new Map<string, number>();
const RETRY_MS = 3_000;

function flush(): void {
  flushTimer = null;
  const work = [...queued.entries()];
  queued.clear();
  for (const [modelId, idSet] of work) {
    const ids = [...idSet];
    for (let i = 0; i < ids.length; i += BATCH_MAX) void readRecords(modelId, ids.slice(i, i + BATCH_MAX));
  }
}

async function readRecords(modelId: string, ids: string[]): Promise<void> {
  if (!supabase || ids.length === 0) return;
  const keys = keysOfModelId(modelId);
  for (const id of ids) inFlight.add(id);
  try {
    const { data, error } = await supabase
      .from('records')
      .select('id,version,updated_at,data')
      .in('id', ids);
    if (error) throw new Error(error.message);
    mergeRead(modelId, keys, (data ?? []) as Fetched[], true);
  } catch (err) {
    console.warn('[recordHydration] reading display-only keys failed:', err);
  } finally {
    for (const id of ids) inFlight.delete(id);
    // Whatever is still not loaded (a failed read, a replica a moment behind,
    // a row gone) waits a little before the next try.
    const list = useAppStore.getState().records[modelId];
    for (const id of ids) {
      const row = rowById(list, id);
      if (row && !displayKeysLoaded(row, keys)) retryAfter.set(id, Date.now() + RETRY_MS);
    }
  }
}

function keysOfModelId(modelId: string): readonly string[] {
  return bootSlimKeys(useAppStore.getState().models.find((m) => m.id === modelId)?.name);
}

/** Ask for one record's display-only keys (batched with others asked for in
 *  the same moment). No-op when they are loaded or already on their way. */
export function requestDisplayKeys(modelId: string, recordId: string): void {
  const keys = keysOfModelId(modelId);
  if (keys.length === 0 || inFlight.has(recordId)) return;
  const row = rowById(useAppStore.getState().records[modelId], recordId);
  if (!row || displayKeysLoaded(row, keys)) return;
  const wait = retryAfter.get(recordId);
  if (wait !== undefined && Date.now() < wait) return;
  retryAfter.delete(recordId);
  let ids = queued.get(modelId);
  if (!ids) queued.set(modelId, (ids = new Set()));
  ids.add(recordId);
  if (!flushTimer) flushTimer = setTimeout(flush, BATCH_WAIT_MS);
}

/**
 * React hook: true while `record`'s display-only keys are not loaded yet (and
 * asks for them). False for a new record, a record not in the store, or a
 * model without such keys — nothing to wait for. Re-asks after a failed or
 * stale read, so a screen never waits forever on a flaky network.
 */
export function useDisplayKeysPending(model: Pick<AppModel, 'id' | 'name'> | null | undefined, recordId: string | null | undefined): boolean {
  const keys = bootSlimKeys(model?.name);
  const modelId = model?.id ?? '';
  const pending = useAppStore((s) => {
    if (keys.length === 0 || !recordId) return false;
    const row = rowById(s.records[modelId], recordId);
    return !!row && !displayKeysLoaded(row, keys);
  });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!pending || !recordId) return;
    requestDisplayKeys(modelId, recordId);
    // Ask again after a pause if it is still not loaded (failed or stale read).
    const t = setTimeout(() => setTick((n) => n + 1), RETRY_MS + 100);
    return () => clearTimeout(t);
  }, [pending, modelId, recordId, tick]);
  return pending;
}

/** The field's value is one of its record's display-only keys and has not been
 *  read yet (and asks for it). For generic renderers that only know the field
 *  name and record id: false at once for every other field. */
export function useDisplayFieldPending(fieldName: string, modelId: string | null | undefined, recordId: string | null | undefined): boolean {
  const model = useAppStore((s) => (ANY_SLIM_KEY.has(fieldName) && modelId ? s.models.find((m) => m.id === modelId) ?? null : null));
  const isKey = !!model && bootSlimKeys(model.name).includes(fieldName);
  return useDisplayKeysPending(isKey ? model : null, recordId);
}

/** For renderers outside React's hooks (map labels and popups): true when
 *  this record's display-only key `fieldName` has not been read yet — and asks
 *  for it, so the next render has it. False for any other field. */
export function displayValueUnread(model: Pick<AppModel, 'id' | 'name'>, recordId: string, fieldName: string): boolean {
  const keys = bootSlimKeys(model.name);
  if (!keys.includes(fieldName)) return false;
  const row = rowById(useAppStore.getState().records[model.id], recordId);
  if (!row || displayKeysLoaded(row, keys)) return false;
  requestDisplayKeys(model.id, recordId);
  return true;
}

/** `useDisplayFieldPending` for renderers that know only the record id (a
 *  cell): the record is looked up in the models that have this key. */
export function useDisplayCellPending(fieldName: string, recordId: string | null | undefined): boolean {
  const model = useAppStore((s) => {
    if (!ANY_SLIM_KEY.has(fieldName) || !recordId) return null;
    for (const m of s.models) {
      if (bootSlimKeys(m.name).includes(fieldName) && rowById(s.records[m.id], recordId)) return m;
    }
    return null;
  });
  return useDisplayKeysPending(model, recordId);
}

// ─── A whole model ───────────────────────────────────────────────

/**
 * Read a whole model's display-only keys into the store, for a search, sort
 * or export that needs every row's value. Resolves true once every row the
 * store holds at the read's version has them (rows changed meanwhile are read
 * one by one), false when the read failed. One read per model per tab;
 * `force` reads again.
 */
export function whenModelDisplayKeysRead(modelId: string, opts: { force?: boolean } = {}): Promise<boolean> {
  const keys = keysOfModelId(modelId);
  if (keys.length === 0 || !supabase) return Promise.resolve(true);
  const existing = modelReads.get(modelId);
  if (existing && !opts.force) {
    return existing.then(async (ok) => {
      if (!ok) return false;
      // Read before: only the rows that changed since are read again.
      const missing = rowsMissingKeys(modelId, keys);
      for (let i = 0; i < missing.length; i += BATCH_MAX) await readRecords(modelId, missing.slice(i, i + BATCH_MAX));
      return true;
    });
  }
  const run = (async (): Promise<boolean> => {
    try {
      const select = ['id', 'version', ...keys.map((k) => `${k}:data->${k}`)].join(',');
      const page = async ({ after, through, limit }: KeysetPage): Promise<Fetched[]> => {
        const { data, error } = await bulkReadBudget(async () => {
          let q = supabase!.from('records').select(select).eq('model_id', modelId).order('id', { ascending: true }).limit(limit);
          if (after) q = q.gt('id', after);
          if (through) q = q.lte('id', through);
          return await q;
        });
        if (error) throw new Error(error.message);
        return (data ?? []) as unknown as Fetched[];
      };
      const known = useAppStore.getState().records[modelId]?.length ?? 0;
      const shards = bootShardCount(known);
      const rows = shards > 0
        ? await readShardedKeysetRows<Fetched>(page, (r) => r.id, shards)
        : await readKeysetRows<Fetched>(page, (r) => r.id);
      mergeRead(modelId, keys, rows, false);
      // Rows that changed between the store's copy and this read: one by one.
      const missing = rowsMissingKeys(modelId, keys);
      for (let i = 0; i < missing.length; i += BATCH_MAX) await readRecords(modelId, missing.slice(i, i + BATCH_MAX));
      return true;
    } catch (err) {
      console.warn('[recordHydration] reading a model\'s display-only keys failed:', err);
      modelReads.delete(modelId);
      return false;
    }
  })();
  modelReads.set(modelId, run);
  return run;
}

function rowsMissingKeys(modelId: string, keys: readonly string[]): string[] {
  const out: string[] = [];
  for (const r of useAppStore.getState().records[modelId] ?? []) if (!displayKeysLoaded(r, keys)) out.push(r.id);
  return out;
}

/** React hook: while `active`, reads the model's display-only keys; true while
 *  they are still loading (a search or sort that needs them shows that). */
export function useModelDisplayKeysPending(model: Pick<AppModel, 'id' | 'name'> | null | undefined, active: boolean): boolean {
  const keys = bootSlimKeys(model?.name);
  const modelId = model?.id ?? '';
  const missing = useAppStore((s) => {
    if (!active || keys.length === 0) return false;
    for (const r of s.records[modelId] ?? []) if (!displayKeysLoaded(r, keys)) return true;
    return false;
  });
  useEffect(() => {
    if (!active || !missing || !modelId) return;
    void whenModelDisplayKeysRead(modelId);
  }, [active, missing, modelId]);
  return missing;
}

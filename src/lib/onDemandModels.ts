// ─────────────────────────────────────────────────────────────────
// Late model loads — pure helpers.
//
// A model loaded after `initialized` (lazyModels.PAINT_DEFERRED_MODEL_NAMES,
// read from the device or from the network) may meet rows that realtime
// already put in the store, and while the load runs a row may change or be
// deleted. `mergeLoadedRows` combines the loaded snapshot with what the store
// holds by `version` (the server moves it on every update), and drops rows
// that a realtime DELETE removed during the load, so a deleted row is never
// brought back by a snapshot read just before the delete.
// ─────────────────────────────────────────────────────────────────

import type { AppRecord } from '@/types';
import { shouldReplace } from '@/lib/recordCache/core';

/** Record ids deleted (realtime `records` DELETE) while loads are running. */
const openWindows = new Set<Set<string>>();

/** Start collecting deleted record ids for one load; call `end()` after the merge. */
export function beginDeleteWindow(): { deleted: Set<string>; end: () => void } {
  const deleted = new Set<string>();
  openWindows.add(deleted);
  return { deleted, end: () => openWindows.delete(deleted) };
}

/** Realtime tap (RealtimeOrchestrator) and this tab's own deletes. */
export function noteRecordDeleted(id: string): void {
  for (const w of openWindows) w.add(id);
}

/**
 * The model's rows after a full load: the snapshot, minus rows deleted during
 * the load, with any row the store already holds at a newer version (a
 * realtime update that landed meanwhile) kept instead, plus rows the store
 * holds that the snapshot did not have yet (inserted after it was read).
 */
export function mergeLoadedRows(
  existing: readonly AppRecord[] | undefined,
  snapshot: readonly AppRecord[],
  deleted: ReadonlySet<string>,
): AppRecord[] {
  const out: AppRecord[] = [];
  const pos = new Map<string, number>();
  for (const r of snapshot) {
    if (deleted.has(r.id) || pos.has(r.id)) continue;
    pos.set(r.id, out.length);
    out.push(r);
  }
  for (const r of existing ?? []) {
    const i = pos.get(r.id);
    if (i === undefined) {
      if (deleted.has(r.id)) continue;
      pos.set(r.id, out.length);
      out.push(r);
    } else if (shouldReplace(out[i], r)) {
      out[i] = r;
    }
  }
  return out;
}

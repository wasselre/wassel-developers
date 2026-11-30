/**
 * Saving a reading, and undoing it. Units are saved through the app's own record save
 * (`saveRecord`), so the units model's permissions, versions and its automatic `U-` code apply
 * exactly as for a unit added by hand. Each save is recorded as a run; undo restores the values
 * before, or removes the units it added, only while nobody has changed those units since.
 */
import { deleteOnServer } from '@/pages/Records/salesRouted';
import { useAppStore } from '@/stores/appStore';
import type { AppRecord } from '@/types';
import { blockingFlags, unitDataOf } from './apply';
import { importStatus, markRunUndone, recordRun, unitVersions, type ReaderRun, type RunChange } from './data';
import type { ReaderRow } from './rows';

export function unitsModelId(): string | null {
  return useAppStore.getState().models.find((m) => m.name === 'units')?.id ?? null;
}

/** Rows that will be saved: included, free of open decisions, and adding or changing something. */
export function savableRows(rows: readonly ReaderRow[]): ReaderRow[] {
  return rows.filter((r) => r.include && blockingFlags(r).length === 0 && (!r.unitId || Object.keys(r.changes).some((k) => k !== 'status')));
}

export interface SaveOutcome { added: number; updated: number; failedAt: number | null; reason: string | null; runId: string | null }

export async function saveReading(input: { projectId: string; rows: readonly ReaderRow[]; files: { name: string }[]; onProgress?: (done: number, total: number) => void }): Promise<SaveOutcome> {
  const modelId = unitsModelId();
  if (!modelId) return { added: 0, updated: 0, failedAt: 1, reason: 'units model not loaded', runId: null };
  const rows = savableRows(input.rows);
  const changes: RunChange[] = [];
  let added = 0;
  let updated = 0;
  let failedAt: number | null = null;
  let reason: string | null = null;
  for (const [i, row] of rows.entries()) {
    const state = useAppStore.getState();
    const existing = row.unitId ? (state.records[modelId] ?? []).find((r) => r.id === row.unitId) : undefined;
    const now = new Date().toISOString();
    const record: AppRecord = existing
      ? { ...existing, data: unitDataOf(row, input.projectId, existing.data) }
      : { id: crypto.randomUUID(), model_id: modelId, data: unitDataOf(row, input.projectId), created_at: now, updated_at: now };
    const result = await state.saveRecord(record);
    if (result.status !== 'saved') {
      failedAt = i + 1;
      reason = 'message' in result && typeof result.message === 'string' ? result.message : result.status;
      break;
    }
    // The version undo compares against comes from the server: a new unit's local copy has none until it is read
    // back (B11, 29 Nov: all 22 units of a reading were recorded with no version, so undo never saw later edits).
    let afterVersion = (await unitVersions([record.id])).get(record.id) ?? null;
    // A new unit the file calls sold or reserved takes that status at once. If it cannot, the unit is removed
    // again, so it is never left on sale (owner, 17 Nov: "added with their status").
    const status = 'status' in row.edits ? row.edits.status : row.values.status;
    if (!existing && (status === 'sold' || status === 'reserved')) {
      try {
        const set = await importStatus(record.id, status);
        afterVersion = set.version;
        await useAppStore.getState().refreshRecordById(record.id);
      } catch (err) {
        await removeUnit(modelId, record.id);
        failedAt = i + 1;
        reason = err instanceof Error ? err.message : String(err);
        break;
      }
    }
    changes.push(existing
      ? { unit_id: record.id, action: 'update', before: existing.data, after_version: afterVersion }
      : { unit_id: record.id, action: 'insert', after_version: afterVersion });
    if (existing) updated += 1; else added += 1;
    input.onProgress?.(i + 1, rows.length);
  }
  const runId = changes.length ? await recordRun(input.projectId, input.files, changes) : null;
  return { added, updated, failedAt, reason, runId };
}

/** Removes a unit on the server first, and from this browser only once the server confirms it is gone. */
async function removeUnit(modelId: string, unitId: string): Promise<boolean> {
  const outcome = await deleteOnServer({ id: modelId, is_hardcoded: isHardcoded(modelId) }, unitId);
  if (outcome.kind !== 'deleted') return false;
  useAppStore.getState().deleteRecord(modelId, unitId);
  return true;
}

function isHardcoded(modelId: string): boolean {
  return useAppStore.getState().models.find((m) => m.id === modelId)?.is_hardcoded === true;
}

/**
 * A unit changed since the reading saved it. Read from the server, never this browser's copy (a stale copy refused an
 * undo on 29 Nov). A unit added by an older reading that recorded no version counts as changed once it is past its
 * first version, so undo can never remove a unit someone edited (B11).
 */
export function changedSinceSave(change: RunChange, current: AppRecord | undefined): boolean {
  if (!current) return change.action === 'update';
  if (current.version == null) return false;
  if (change.after_version != null) return current.version !== change.after_version;
  return change.action === 'insert' && current.version > 1;
}

/** The same check against the server's versions (absent from the map = the unit is gone). */
function changedOnServer(change: RunChange, versions: Map<string, number | null>): boolean {
  if (!versions.has(change.unit_id)) return change.action === 'update';
  return changedSinceSave(change, { version: versions.get(change.unit_id) ?? undefined } as AppRecord);
}

export interface UndoOutcome { done: boolean; changedSince: string[]; refused: string[] }

/**
 * Undoes a run whole, or not at all: a unit changed since (its version moved) blocks it and is named. Units it added
 * are deleted on the server first; the run is marked undone only when every one is really gone (B12, 29 Nov: undo said
 * "Undone" while the units stayed, because the row rules turned the browser's delete into nothing).
 */
export async function undoRun(run: ReaderRun): Promise<UndoOutcome> {
  const modelId = unitsModelId();
  if (!modelId) return { done: false, changedSince: [], refused: [] };
  const store = useAppStore.getState();
  const versions = await unitVersions(run.changes.map((c) => c.unit_id));
  const changedSince = run.changes.filter((c) => changedOnServer(c, versions)).map((c) => c.unit_id);
  if (changedSince.length) return { done: false, changedSince, refused: [] };
  await Promise.all(run.changes.map((c) => store.refreshRecordById(c.unit_id)));
  const refused: string[] = [];
  for (const c of [...run.changes].reverse()) {
    const state = useAppStore.getState();
    const current = (state.records[modelId] ?? []).find((r) => r.id === c.unit_id);
    if (c.action === 'insert') {
      if (versions.has(c.unit_id) && !(await removeUnit(modelId, c.unit_id))) refused.push(c.unit_id);
    } else if (current && c.before) {
      const result = await state.saveRecord({ ...current, data: c.before });
      if (result.status !== 'saved') refused.push(c.unit_id);
    }
  }
  if (refused.length) return { done: false, changedSince: [], refused };
  await markRunUndone(run.id);
  return { done: true, changedSince: [], refused: [] };
}

/**
 * Saving a reading, and undoing it. Units are saved through the app's own record save
 * (`saveRecord`), so the units model's permissions, versions and its automatic `U-` code apply
 * exactly as for a unit added by hand. Each save is recorded as a run; undo restores the values
 * before, or removes the units it added, only while nobody has changed those units since.
 */
import { useAppStore } from '@/stores/appStore';
import type { AppRecord } from '@/types';
import { blockingFlags, unitDataOf } from './apply';
import { markRunUndone, recordRun, type ReaderRun, type RunChange } from './data';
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
    const after = (useAppStore.getState().records[modelId] ?? []).find((r) => r.id === record.id);
    changes.push(existing
      ? { unit_id: record.id, action: 'update', before: existing.data, after_version: after?.version ?? null }
      : { unit_id: record.id, action: 'insert', after_version: after?.version ?? null });
    if (existing) updated += 1; else added += 1;
    input.onProgress?.(i + 1, rows.length);
  }
  const runId = changes.length ? await recordRun(input.projectId, input.files, changes) : null;
  return { added, updated, failedAt, reason, runId };
}

/** Undoes a run whole, or not at all: a unit changed since (its version moved) blocks it and is named. */
export async function undoRun(run: ReaderRun): Promise<{ done: boolean; changedSince: string[] }> {
  const modelId = unitsModelId();
  if (!modelId) return { done: false, changedSince: [] };
  const records = useAppStore.getState().records[modelId] ?? [];
  const changedSince = run.changes.filter((c) => {
    const current = records.find((r) => r.id === c.unit_id);
    if (!current) return c.action === 'update';
    return c.after_version != null && current.version != null && current.version !== c.after_version;
  }).map((c) => c.unit_id);
  if (changedSince.length) return { done: false, changedSince };
  for (const c of [...run.changes].reverse()) {
    const state = useAppStore.getState();
    const current = (state.records[modelId] ?? []).find((r) => r.id === c.unit_id);
    if (c.action === 'insert') {
      if (current) state.deleteRecord(modelId, c.unit_id);
    } else if (current && c.before) {
      const result = await state.saveRecord({ ...current, data: c.before });
      if (result.status !== 'saved') return { done: false, changedSince: [c.unit_id] };
    }
  }
  await markRunUndone(run.id);
  return { done: true, changedSince: [] };
}

/** The reader's stored state, through its database functions (migration 20261116700000). */
import { supabase } from '@/lib/supabase';
import { DEFAULT_RULES, type ReaderRules } from './rules';
import type { ReaderFileState, ReaderRow } from './rows';

export interface ReaderAccess { is_enabled: boolean; can_use: boolean; can_manage: boolean }
export interface ReaderRun {
  id: string;
  created_at: string;
  created_by: string | null;
  files: { name: string }[];
  changes: RunChange[];
  undone_at: string | null;
}
export interface RunChange {
  unit_id: string;
  action: 'insert' | 'update';
  /** The unit's data before the reading changed it (updates only). */
  before?: Record<string, unknown>;
  /** The unit's version right after the reading saved it, so undo knows nobody changed it since. */
  after_version?: number | null;
}

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new Error('The database is not connected.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const readerAccess = (): Promise<ReaderAccess | null> => rpc<ReaderAccess | null>('app_reader_settings_get');
export const setReaderEnabled = (enabled: boolean): Promise<boolean> => rpc<boolean>('app_reader_settings_save', { p_enabled: enabled });

export async function projectRules(projectId: string): Promise<ReaderRules> {
  const stored = (await rpc<Partial<ReaderRules> | null>('app_project_reader_rules_get', { p_project: projectId })) ?? {};
  return { ...DEFAULT_RULES, ...stored };
}
export const saveProjectRules = (projectId: string, rules: ReaderRules): Promise<Partial<ReaderRules>> =>
  rpc('app_project_reader_rules_save', { p_project: projectId, p_rules: rules });

export interface ReaderDraft { files: ReaderFileState[]; rows: ReaderRow[]; updated_at: string }
export const readDraft = (projectId: string): Promise<ReaderDraft | null> => rpc<ReaderDraft | null>('app_reader_draft_get', { p_project: projectId });
export const saveDraft = (projectId: string, files: ReaderFileState[], rows: ReaderRow[]): Promise<string> =>
  rpc<string>('app_reader_draft_save', { p_project: projectId, p_files: files, p_rows: rows });
export const discardDraft = (projectId: string): Promise<boolean> => rpc<boolean>('app_reader_draft_discard', { p_project: projectId });

/** Gives a unit just added by this reading the sold or reserved status its file printed (owner, 17 Nov). */
export const importStatus = (unitId: string, status: 'sold' | 'reserved'): Promise<{ status: string; version: number }> =>
  rpc<{ status: string; version: number }>('app_reader_import_status', { p_unit: unitId, p_status: status });

export const recordRun = (projectId: string, files: { name: string }[], changes: RunChange[]): Promise<string> =>
  rpc<string>('app_reader_run_record', { p_project: projectId, p_files: files, p_changes: changes });
export const listRuns = (projectId: string): Promise<ReaderRun[]> => rpc<ReaderRun[] | null>('app_reader_runs_list', { p_project: projectId }).then((r) => r ?? []);
export const markRunUndone = (runId: string): Promise<boolean> => rpc<boolean>('app_reader_run_mark_undone', { p_id: runId });

export interface Building { id: string; name: string; phase: string | null; floors: number | null; handover_date: string | null; sort: number }
export const listBuildings = (projectId: string): Promise<Building[]> => rpc<Building[] | null>('app_project_buildings_list', { p_project: projectId }).then((r) => r ?? []);
export const saveBuilding = (projectId: string, b: { id: string | null; name: string; phase: string | null; floors: number | null; handover_date: string | null }): Promise<string> =>
  rpc<string>('app_project_building_save', { p_project: projectId, p_id: b.id, p_name: b.name, p_phase: b.phase, p_floors: b.floors, p_handover: b.handover_date });
export const deleteBuilding = (id: string): Promise<boolean> => rpc<boolean>('app_project_building_delete', { p_id: id });

export interface TypePlan { unit_model: string; file_id: string }
export const listTypePlans = (projectId: string): Promise<TypePlan[]> => rpc<TypePlan[] | null>('app_project_type_plans_list', { p_project: projectId }).then((r) => r ?? []);
export const setTypePlan = (projectId: string, model: string, fileId: string | null): Promise<boolean> =>
  rpc<boolean>('app_project_type_plan_set', { p_project: projectId, p_model: model, p_file: fileId });

/**
 * The server's current version of each unit (missing ids are gone). Read directly, never through the store: the store
 * may skip a read-back of a row it just wrote, so a reading's last unit was recorded with no version (B11, 30 Nov).
 */
export async function unitVersions(ids: readonly string[]): Promise<Map<string, number | null>> {
  if (!supabase) throw new Error('The database is not connected.');
  if (!ids.length) return new Map();
  const { data, error } = await supabase.from('unified_records').select('id, version').in('id', [...ids]);
  if (error) throw new Error(error.message);
  return new Map((data ?? []).map((r: { id: string; version: number | null }) => [r.id, r.version ?? null]));
}

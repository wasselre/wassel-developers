/** Synthetic stand-in for src/lib/reader/data.ts in the reader fixture: the draft and saved readings live in localStorage. */
import { DEFAULT_RULES, type ReaderRules } from '@/lib/reader/rules';
import type { ReaderFileState, ReaderRow } from '@/lib/reader/rows';
import { setFixtureStatus } from './fixtureUnits';

export interface ReaderAccess { is_enabled: boolean; can_use: boolean; can_manage: boolean }
export interface RunChange { unit_id: string; action: 'insert' | 'update'; before?: Record<string, unknown>; after_version?: number | null }
export interface ReaderRun { id: string; created_at: string; created_by: string | null; files: { name: string }[]; changes: RunChange[]; undone_at: string | null }
export interface ReaderDraft { files: ReaderFileState[]; rows: ReaderRow[]; updated_at: string }
export interface Building { id: string; name: string; phase: string | null; floors: number | null; handover_date: string | null; sort: number }
export interface TypePlan { unit_model: string; file_id: string }

const get = <T>(key: string, fallback: T): T => { try { return (JSON.parse(localStorage.getItem(`wd-reader-fixture:${key}`) ?? 'null') as T) ?? fallback; } catch { return fallback; } };
const put = (key: string, value: unknown): void => { if (value === null) localStorage.removeItem(`wd-reader-fixture:${key}`); else localStorage.setItem(`wd-reader-fixture:${key}`, JSON.stringify(value)); };

export const readerAccess = async (): Promise<ReaderAccess | null> => ({ is_enabled: true, can_use: true, can_manage: true });
export const setReaderEnabled = async (): Promise<boolean> => true;
export const projectRules = async (): Promise<ReaderRules> => DEFAULT_RULES;
export const saveProjectRules = async (_p: string, rules: ReaderRules): Promise<Partial<ReaderRules>> => rules;
export const readDraft = async (p: string): Promise<ReaderDraft | null> => get<ReaderDraft | null>(`draft:${p}`, null);
/** `&draftDelay=<ms>` makes every draft save slow, as on a poor connection, to test ordering with Discard. */
const draftDelay = Number(new URLSearchParams(location.search).get('draftDelay') ?? 0) || 0;
export const saveDraft = async (p: string, files: ReaderFileState[], rows: ReaderRow[]): Promise<string> => {
  if (draftDelay) await new Promise((r) => setTimeout(r, draftDelay));
  put(`draft:${p}`, { files, rows, updated_at: new Date().toISOString() }); return p; };
export const discardDraft = async (p: string): Promise<boolean> => { put(`draft:${p}`, null); return true; };
export const importStatus = async (unitId: string, status: 'sold' | 'reserved'): Promise<{ status: string; version: number }> => ({ status, version: setFixtureStatus(unitId, status) });
export const recordRun = async (p: string, files: { name: string }[], changes: RunChange[]): Promise<string> => {
  const id = `run-${Date.now()}`;
  put(`runs:${p}`, [{ id, created_at: new Date().toISOString(), created_by: null, files, changes, undone_at: null }, ...get<ReaderRun[]>(`runs:${p}`, [])]);
  return id;
};
export const listRuns = async (p: string): Promise<ReaderRun[]> => get<ReaderRun[]>(`runs:${p}`, []);
export const markRunUndone = async (id: string): Promise<boolean> => {
  for (const key of Object.keys(localStorage).filter((k) => k.startsWith('wd-reader-fixture:runs:'))) {
    const runs = JSON.parse(localStorage.getItem(key) ?? '[]') as ReaderRun[];
    localStorage.setItem(key, JSON.stringify(runs.map((r) => (r.id === id ? { ...r, undone_at: new Date().toISOString() } : r))));
  }
  return true;
};
export const listBuildings = async (): Promise<Building[]> => [];
export const saveBuilding = async (): Promise<string> => 'b1';
export const deleteBuilding = async (): Promise<boolean> => true;
export const listTypePlans = async (): Promise<TypePlan[]> => [];
export const setTypePlan = async (): Promise<boolean> => true;

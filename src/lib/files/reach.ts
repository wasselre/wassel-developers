/**
 * How far a file may go (files.reach), and the library shelves' own reads.
 * Migration 20261104950000_library_reach.sql; the model is in docs/library.md.
 *
 * The database decides: it sets a file's label from its type when the file is added, refuses a
 * looser label from someone who may not approve it, and every way out (chat links, the broker
 * portal) asks the same question. This module only names the labels and calls the functions.
 * Every call throws on failure after a toast, so a refused change is never shown as done.
 */
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/stores/appStore';
import type { FileReach } from '@/types/files';
import { errorText } from './library';

export interface ReachLevel {
  reach: FileReach;
  label_ar: string;
  label_en: string;
  /** Who sees it and where it can go, in one line. */
  hint_ar: string;
  hint_en: string;
  /** Badge colours: the tint and the text on it. */
  tone: 'public' | 'clients' | 'staff' | 'named';
}

/** Widest first. */
export const REACH_LEVELS: readonly ReachLevel[] = [
  { reach: 'public', label_ar: 'عام', label_en: 'Public', tone: 'public',
    hint_ar: 'يراه أي شخص: الموقع والإعلانات', hint_en: 'Anyone: the website and ads' },
  { reach: 'clients', label_ar: 'للعملاء والوسطاء', label_en: 'Clients and brokers', tone: 'clients',
    hint_ar: 'يُرسل للعملاء في الروابط وللوسطاء في البوابة', hint_en: 'Can go to clients in links and to brokers in the portal' },
  { reach: 'staff', label_ar: 'للموظفين فقط', label_en: 'Staff only', tone: 'staff',
    hint_ar: 'يراه من يرى ما أُرفق به، ولا يخرج من الشركة', hint_en: 'Seen by whoever sees what it is attached to; never leaves' },
  { reach: 'named', label_ar: 'لأشخاص محددين', label_en: 'Named people', tone: 'named',
    hint_ar: 'فريق الصفقة أو العقد فقط، ومن يخصه عبر بوابته', hint_en: 'Only the deal or lease team, and the person it belongs to through their portal' },
];

const RANK: Record<FileReach, number> = { named: 0, staff: 1, clients: 2, public: 3 };

export function reachLevel(reach: FileReach | null | undefined): ReachLevel | undefined {
  return REACH_LEVELS.find((l) => l.reach === reach);
}

export function reachLabel(reach: FileReach | null | undefined, isAr: boolean): string {
  const l = reachLevel(reach);
  if (!l) return isAr ? 'غير معروف' : 'Unknown';
  return isAr ? l.label_ar : l.label_en;
}

/** True when moving from one label to the other lets the file go further. */
export function loosens(from: FileReach, to: FileReach): boolean {
  return RANK[to] > RANK[from];
}

/** A file with this label may be sent to a client or shown to a broker. */
export function mayLeave(reach: FileReach | null | undefined): boolean {
  return reach === 'clients' || reach === 'public';
}

/** Tailwind classes for a label's badge, readable in both themes. */
export function reachBadgeClass(reach: FileReach | null | undefined, waiting = false): string {
  if (waiting) return 'bg-amber-50 text-amber-800 border-amber-200';
  switch (reach) {
    case 'public': return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'clients': return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'named': return 'bg-rose-50 text-rose-800 border-rose-200';
    default: return 'bg-stone-100 text-stone-700 border-stone-200';
  }
}

function fail(scope: string, err: unknown): Error {
  const msg = errorText(err);
  console.error(`[library] ${scope} failed:`, err);
  try {
    useAppStore.getState().addToast(`${scope}: ${msg}`, 'error');
  } catch (toastError) {
    // Before the store mounts there is no toast queue; the console line above and the throw stay.
    console.error('[library] toast unavailable:', toastError);
  }
  return new Error(msg);
}

function db(scope: string) {
  if (!supabase) throw fail(scope, new Error('Supabase is not configured'));
  return supabase;
}

/** The database's refusals start with a code word; show the sentence after it. */
export function refusalText(err: unknown): string {
  const msg = errorText(err);
  const m = /^[a-z_]+:\s*(.+)$/.exec(msg);
  return m?.[1] ?? msg;
}

export interface ReachChange { id: string; reach: FileReach; reach_waiting: boolean; reach_set_at: string | null }

/** Approve a file (a wider label) or tighten it. The database checks who may. */
export async function setFileReach(fileId: string, reach: FileReach): Promise<ReachChange> {
  const { data, error } = await db('change who sees a file').rpc('app_file_reach_set', { p_file: fileId, p_reach: reach });
  if (error) throw fail('change who sees a file', refusalText(error));
  return data as ReachChange;
}

// ─── where a file is used ─────────────────────────────────────────────────

export type FileUse =
  | { kind: 'record'; model: string; id: string; role: string | null }
  | { kind: 'property'; entity: string; id: string; role: string | null }
  | { kind: 'brokers'; id: string; role: string | null }
  | { kind: 'content'; id: string; title: string | null; role: string | null };

export interface FileUses { uses: FileUse[]; total: number }

/** Every place a file is attached that the caller can see, and how many there are in all. */
export async function fetchFileUses(fileId: string): Promise<FileUses> {
  const { data, error } = await db('load where a file is used').rpc('app_file_uses', { p_file: fileId });
  if (error) throw fail('load where a file is used', refusalText(error));
  const out = (data ?? {}) as Partial<FileUses>;
  return { uses: Array.isArray(out.uses) ? out.uses : [], total: typeof out.total === 'number' ? out.total : 0 };
}

// ─── Projects & Inventory: project material ───────────────────────────────

export interface ProjectMaterialRow {
  id: string;
  name: string;
  photos: number;
  videos: number;
  brochure: boolean;
  price_list: 'ok' | 'waiting' | 'expired' | 'none';
  units: number;
  units_without_plan: number;
  waiting: number;
}

export async function fetchProjectMaterial(): Promise<ProjectMaterialRow[]> {
  const { data, error } = await db('load project material').rpc('app_project_material');
  if (error) throw fail('load project material', refusalText(error));
  return (Array.isArray(data) ? data : []) as ProjectMaterialRow[];
}

/** What a project is missing before its material is complete, in priority order. */
export function materialGaps(row: ProjectMaterialRow): Array<'brochure' | 'photos' | 'price_list' | 'plans' | 'waiting'> {
  const gaps: Array<'brochure' | 'photos' | 'price_list' | 'plans' | 'waiting'> = [];
  if (!row.brochure) gaps.push('brochure');
  if (row.photos === 0) gaps.push('photos');
  if (row.price_list !== 'ok') gaps.push('price_list');
  if (row.units_without_plan > 0) gaps.push('plans');
  if (row.waiting > 0) gaps.push('waiting');
  return gaps;
}

// ─── Property management: papers ──────────────────────────────────────────

export interface PmPaper {
  file_id: string;
  name: string;
  mime_type: string;
  kind: string;
  document_type: string | null;
  reach: FileReach;
  entity: string;
  entity_id: string;
  role: string | null;
  added_at: string;
  label: string | null;
}

export async function fetchPmPapers(): Promise<PmPaper[]> {
  const { data, error } = await db('load property papers').rpc('app_pm_papers');
  if (error) throw fail('load property papers', refusalText(error));
  return (Array.isArray(data) ? data : []) as PmPaper[];
}

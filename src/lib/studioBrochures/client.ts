/**
 * The Studio's brochure designer in the browser (plan AI-24). Every read and write goes to
 * /api/marketing-studio, which checks each action's own permission (studio.brochure_make or
 * studio.brochure_release). AI work is a job the endpoint queues: the page follows the rows through
 * Realtime, so nothing waits on a request. Previews and PDFs are private and shown through short signed
 * links the endpoint makes.
 */
import { writerApi } from '@/lib/studioWriter/client';

export type BrochureStatus = 'queued' | 'running' | 'ready' | 'failed' | 'cancelled';
export type SourceStatus = 'ingesting' | 'ready' | 'failed' | 'archived';
export type RunStatus = 'queued' | 'reading' | 'types_ready' | 'failed' | 'cancelled';
export type ProfileStatus = 'building' | 'draft' | 'approved' | 'archived' | 'failed';
/** Why something failed (app_private.brochure_reason); the page turns it into words. Never the worker's text. */
export type ReasonKind = 'not_in_plan' | 'stopped' | 'no_brand' | 'budget' | 'no_pictures' | 'too_little' | 'bad_pdf' | 'too_few_read' | 'provider' | 'other';

export interface BrochureIssue { page: number | null; kind: string; name_ar: string; name_en: string; note: string }
export interface BrochureRow {
  id: string; brochure_no: number; project_id: string; profile_id: string | null; profile_version: number | null;
  orientation: 'portrait' | 'landscape'; language: 'ar' | 'ar_en'; is_sample: boolean; note: string | null;
  status: BrochureStatus; stage: string | null; progress: Record<string, unknown>; pages: { page: number; path: string; layout: string }[];
  issues: BrochureIssue[]; pdf_file_id: string | null; error_kind: ReasonKind | null; released_at: string | null; created_at: string; finished_at: string | null;
  blocked: 'old_maker' | 'no_contact' | null;
}
export interface SourceRow { id: string; file_id: string; company_label: string | null; project_name: string | null; status: SourceStatus; error_kind: ReasonKind | null; pages: number; orientation: string | null; created_at: string }
export interface RunRow { id: string; label: string | null; source_ids: string[]; budget_usd: number; status: RunStatus; stage: string | null; progress: Record<string, number | boolean>; cost_usd: number; error_kind: ReasonKind | null; created_at: string }
export interface ProfileRow {
  id: string; profile_no: number; run_id: string | null; writing_type_id: string | null; name_ar: string; name_en: string; summary_ar: string | null; summary_en: string | null;
  status: ProfileStatus; error_kind: ReasonKind | null; current_version: number | null; approved_version: number | null; sample_project_id: string | null;
}
export interface TypeRow { id: string; kind: 'writing' | 'page'; key: string; name_ar: string; name_en: string; definition_ar: string | null; definition_en: string | null; member_count: number }

export interface BrochureSwitch { enabled: boolean; in_plan: boolean | null; switched_on: boolean }
export interface BrochureOverview extends BrochureSwitch {
  /** The company profile has a phone, email or address for the back cover. */
  has_contact: boolean;
  /** The most a reading may be given, in riyals. */
  budget_max_sar: number | null;
  sources: SourceRow[]; runs: RunRow[]; profiles: ProfileRow[]; brochures: BrochureRow[]; covers: Record<string, string>;
}

export const brochureApi = {
  /** With a client id, that marketing client's only; without, every client the person sees. */
  overview: (clientId?: string | null) => writerApi.act<BrochureOverview>('brochure_overview', clientId ? { client_id: clientId } : {}),
  /** The switch and the plan, for someone who may only release brochures. */
  status: () => writerApi.act<BrochureSwitch>('brochure_status'),
  waiting: () => writerApi.act<{ brochures: BrochureRow[]; covers: Record<string, string> }>('brochure_waiting'),
  run: (runId: string) => writerApi.act<{ run: RunRow; types: TypeRow[] }>('brochure_run_get', { run_id: runId }),
  brochure: (id: string, review = false) => writerApi.act<{ brochure: BrochureRow; previews: Record<string, string>; pdf_url: string | null }>(review ? 'brochure_review_get' : 'brochure_get', { brochure_id: id }),
  act: <T = Record<string, unknown>>(action: string, payload: Record<string, unknown> = {}) => writerApi.act<T>(action, payload),
  subscribe: (onChange: () => void) => writerApi.subscribe(['mos_brochure_sources', 'mos_brochure_learn_runs', 'mos_brochure_profiles', 'mos_brochures'], onChange),
};

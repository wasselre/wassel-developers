/**
 * Prototype 5 reads and the note write (migration 20261206173000). Kept beside the screens so the shared PM api module
 * stays unchanged; a local QA stand-in injects the same methods on its PmApiContext value under `repairs`.
 */
import { supabase } from '@/lib/supabase';
import type { PmApi, Row } from '@/lib/propertyManagement/api';

export type NoteAudience = 'internal' | 'tenant' | 'owner';
export interface RepairNote { id: string; audience: NoteAudience; body: string; at: string; author: { id: string; name: string | null; name_en?: string | null } | null }
export interface RepairsApi {
  requestNotes: (id: string) => Promise<{ notes: RepairNote[]; can: { note: boolean } }>;
  noteAdd: (id: string, audience: NoteAudience, body: string, key: string) => Promise<{ ok: boolean; id: string; repeated?: boolean }>;
  contractorWork: (party: string) => Promise<Row>;
  billSplitPreview: (payload: Row) => Promise<{ parts: Row[] }>;
  /** The statement the PDF is drawn from; the server checks pm.finance.statement_pdf. */
  statementPdf: (owner: string, from: string, to: string) => Promise<Row>;
  /** One save from report to office approval (migration 20261206190000); each step keeps its own key on the server. */
  report: (payload: Row) => Promise<Row>;
  /** One save from after photo to paid bill; the same request_key never repeats a step. */
  finish: (payload: Row) => Promise<Row>;
  /** The office's repair limit for a unit, read before approving; the server checks pm.maintenance.approve. */
  repairLimit: (unit: string) => Promise<number | null>;
}

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Supabase is not configured');
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const supabaseRepairsApi: RepairsApi = {
  requestNotes: (id) => call('app_pm_request_notes', { p_id: id }),
  noteAdd: (id, audience, body, key) => call('app_pm_request_note_add', { p_id: id, p_audience: audience, p_body: body, p_key: key }),
  contractorWork: (party) => call('app_pm_contractor_work', { p_party: party }),
  billSplitPreview: (payload) => call('app_pm_bill_split_preview', { p_payload: payload }),
  statementPdf: (owner, from, to) => call('app_pm_owner_statement_pdf', { p_owner: owner, p_from: from, p_to: to }),
  report: (payload) => call('app_pm_repair_report', { p_payload: payload }),
  finish: (payload) => call('app_pm_repair_finish', { p_payload: payload }),
  repairLimit: (unit) => call('app_pm_repair_limit', { p_unit: unit }),
};

/** The context's stand-in when it carries one (local QA), otherwise the database. */
export function repairsApi(api: PmApi): RepairsApi {
  return (api as PmApi & { repairs?: RepairsApi }).repairs ?? supabaseRepairsApi;
}

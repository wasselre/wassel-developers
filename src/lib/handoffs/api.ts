/**
 * Handoffs between workspaces (docs/shared-groundwork.md): one per source record, version and
 * type, with a frozen copy of what was passed. A workspace opens and answers them inside its
 * own checked database functions; browsers only read them and, while the receiving workspace
 * is switched off, record dated evidence instead of an answer.
 */
import { supabase } from '@/lib/supabase';
import type { PersonRef } from '@/lib/parties/api';

export type HandoffType =
  | 'pm_repair_buying' | 'pm_repair_cost' | 'pm_agreement_review'
  | 'proc_funding' | 'proc_order_issued' | 'proc_receipt' | 'proc_legal'
  | 'legal_hold' | 'hr_terms_review' | 'hr_access'
  // A workspace may add its own types in its migration.
  | (string & {});

export type HandoffStatus = 'open' | 'accepted' | 'answered' | 'refused' | 'withdrawn' | 'superseded';

export interface Handoff {
  id: string;
  type: HandoffType;
  label_ar: string;
  label_en: string;
  from_kind: string;
  to_kind: string;
  source_table: string;
  source_id: string;
  source_version: number;
  payload: Record<string, unknown>;
  status: HandoffStatus;
  outcome: string | null;
  answer: Record<string, unknown>;
  target_table: string | null;
  target_id: string | null;
  answered_mode: 'workspace' | 'manual' | null;
  evidence: { by: PersonRef | null; date: string; note: string; file_id: string | null } | null;
  refusal_code: string | null;
  reason: string | null;
  opened_by: PersonRef | null;
  opened_at: string;
  closed_by: PersonRef | null;
  closed_at: string | null;
  version: number;
  /** False when the receiving workspace is switched off. */
  receiver_on: boolean;
  can: { record_evidence: boolean };
}

export interface HandoffEvent {
  at: string;
  action: string;
  from: HandoffStatus | null;
  to: HandoffStatus;
  details: Record<string, unknown>;
  by: PersonRef | null;
}

export interface WorkspaceSwitch { kind: string; enabled: boolean; reason: string | null; changed_at: string | null }

const client = () => { if (!supabase) throw new Error('Supabase is not configured'); return supabase; };
async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await client().rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const handoffsApi = {
  /** kind: a workspace kind; direction 'in' (to it), 'out' (from it) or null (either). */
  list: (q: { kind?: string | null; direction?: 'in' | 'out' | null; status?: HandoffStatus[] | null; limit?: number } = {}) =>
    call<Handoff[]>('app_handoffs_list', { p_kind: q.kind ?? null, p_direction: q.direction ?? null,
      p_status: q.status ?? null, p_limit: q.limit ?? 100 }),
  get: (id: string) => call<Handoff & { events: HandoffEvent[] }>('app_handoff_get', { p_id: id }),
  /** Only while the receiving workspace is off, by a holder of the type's manual key. */
  recordEvidence: (id: string, date: string, note: string, fileId: string | null = null) =>
    call<Handoff & { repeated: boolean }>('app_handoff_record_evidence',
      { p_id: id, p_evidence_date: date, p_note: note, p_file_id: fileId }),
  switches: () => call<WorkspaceSwitch[]>('app_workspace_switches'),
};

/** Words for each status, Arabic and English. */
export const HANDOFF_STATUS_WORDS: Record<HandoffStatus, [string, string]> = {
  open: ['بانتظار الاستلام', 'Waiting'],
  accepted: ['قيد العمل', 'In progress'],
  answered: ['تم الرد', 'Answered'],
  refused: ['مرفوضة', 'Refused'],
  withdrawn: ['مسحوبة', 'Withdrawn'],
  superseded: ['حلّت محلها نسخة أحدث', 'Replaced by a newer version'],
};

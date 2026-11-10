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
  /** False when the receiving workspace is switched off or not set up yet (its receiving permission does not exist). */
  receiver_on: boolean;
  /**
   * answer: the reader may act on it here as the receiving side: take it on, answer or refuse it while it is open
   * or accepted, and update the answer once answered. False for its sender, while the receiver is off, and for a
   * reader whose receiving key does not reach it (seen through another key, or a receiving key below «الكل»).
   * record_evidence: the reader may record outside evidence (receiver off; the evidence key reaches it; not its sender).
   */
  can: { record_evidence: boolean; answer: boolean };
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

/** Words for each event in a handoff's history (app_handoff_get().events[].action). */
export const HANDOFF_EVENT_WORDS: Record<string, [ar: string, en: string]> = {
  opened: ['أُرسلت', 'Sent'],
  accepted: ['استُلمت', 'Taken on'],
  answered: ['تم الرد', 'Answered'],
  answer_updated: ['حُدّث الرد', 'Answer updated'],
  refused: ['رُفضت', 'Refused'],
  withdrawn: ['سُحبت', 'Withdrawn'],
  superseded: ['حلّت محلها نسخة أحدث', 'Replaced by a newer version'],
  evidence_recorded: ['سُجّل إثبات يدوي', 'Evidence recorded by hand'],
};

/** How a handoff was settled: in the receiving workspace, or by dated evidence while it was off. */
export const HANDOFF_MODE_WORDS: Record<'workspace' | 'manual', [ar: string, en: string]> = {
  workspace: ['داخل التطبيق', 'In the app'],
  manual: ['يدوياً أثناء إيقاف مساحة العمل', 'By hand while the workspace was off'],
};

/** The line a screen shows when the workspace a handoff goes to is switched off or not set up yet. */
export const RECEIVER_OFF_WORDS: [ar: string, en: string] = [
  'مساحة العمل المستلمة متوقفة أو لم تُجهَّز بعد، فيُسجِّل زميلٌ لدى الجهة المرسِلة ما تم خارج التطبيق مع تاريخه.',
  'The receiving workspace is switched off or not set up yet, so a colleague on the sending side records what happened outside the app, with its date.',
];

/**
 * For the sender while its handoff waits for outside evidence (receiver off or not set up): the
 * sender never records it; a colleague holding the evidence key does. Most evidence keys have no
 * levels (Roles saves them at «الكل»); for one that has, use EVIDENCE_BY_COLLEAGUE_SCOPED_WORDS.
 */
export const EVIDENCE_BY_COLLEAGUE_WORDS: [ar: string, en: string] = [
  'يسجّل الإثبات زميلٌ غيرك لديه صلاحيته. إن لم يكن لدى أحد غيرك هذه الصلاحية فاطلب منحها لزميل، أو اسحب الإحالة.',
  'A colleague other than you who holds the evidence permission records this. If nobody else does, ask for it to be given to a colleague, or withdraw the handoff.',
];

/** As EVIDENCE_BY_COLLEAGUE_WORDS, for an evidence key that has levels: at «الخاص» a colleague never sees the sender's handoff (D-6). */
export const EVIDENCE_BY_COLLEAGUE_SCOPED_WORDS: [ar: string, en: string] = [
  'يسجّل الإثبات زميلٌ غيرك لديه صلاحيته بمستوى «الفريق» (في فريقك) أو «الكل». إن لم يكن لدى أحد غيرك هذه الصلاحية فاطلب منحها لزميل بأحد هذين المستويين، أو اسحب الإحالة.',
  'A colleague other than you records this, holding the evidence permission at “Team” (in your team) or “All”. If nobody else does, ask for it to be given to a colleague at one of those, or withdraw the handoff.',
];

/**
 * Above an incoming list for a person whose receiving permission has levels and is held at «الفريق»:
 * they see only the handoffs they or their team already worked on (D-6). At «الخاص» use
 * INCOMING_SCOPE_OWN_WORDS. Not for someone who sees the handoffs through the sending key.
 */
export const INCOMING_SCOPE_WORDS: [ar: string, en: string] = [
  'تظهر هنا الإحالات التي عملتَ عليها أنت أو فريقك فقط. لرؤية كل الإحالات الواردة الجديدة يحتاج دورك صلاحية الاستلام بمستوى «الكل».',
  'Only handoffs you or your team already worked on show here. To see every new incoming handoff, your role needs the receiving permission at “All”.',
];

/** As INCOMING_SCOPE_WORDS, for a receiving permission held at «الخاص». */
export const INCOMING_SCOPE_OWN_WORDS: [ar: string, en: string] = [
  'تظهر هنا الإحالات التي عملتَ عليها فقط. لرؤية كل الإحالات الواردة الجديدة يحتاج دورك صلاحية الاستلام بمستوى «الكل».',
  'Only handoffs you already worked on show here. To see every new incoming handoff, your role needs the receiving permission at “All”.',
];

/** Under the evidence form: what evidence is for (an outside refusal is a withdrawal with its reason). */
export const EVIDENCE_HINT_WORDS: [ar: string, en: string] = [
  'سجّل هنا موافقةً أو إنجازاً تم خارج التطبيق فقط. إن رُفض الطلب خارج التطبيق فتسحب الجهة المرسِلة الإحالة وتذكر السبب.',
  'Record here only an approval or completion that happened outside the app. If it was refused outside the app, the sending side withdraws the handoff and gives the reason.',
];

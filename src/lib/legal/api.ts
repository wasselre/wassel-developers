/**
 * Legal (docs/legal.md). The database keeps every request, version, decision and lock and
 * decides who sees what (migrations *_legal_foundations.sql and *_legal_functions.sql); this module is the typed door to
 * its checked functions. Local QA injects a stand-in through LegalApiContext.
 */
import { createContext } from 'react';
import { signDownloadUrl, uploadFile } from '@/lib/files/client';
import { handoffsApi, type Handoff } from '@/lib/handoffs/api';
import { supabase } from '@/lib/supabase';

export type Row = Record<string, unknown> & { id?: string };
export interface Person { id: string; name: string | null; name_en?: string | null }
export interface PartyLabel { id: string; name_ar: string | null; name_en: string | null; cr_number?: string | null; status?: string }
export interface Amounts { before_vat: string; vat_rate: string; vat: string; total: string }

export type RequestStatus = 'new' | 'needs_info' | 'in_review' | 'answered' | 'closed' | 'withdrawn';
export type AgreementStatus = 'draft' | 'in_review' | 'changes_required' | 'cleared' | 'refused' | 'executed' | 'signed' | 'cancelled';
export type Decision = 'cleared' | 'cleared_with_conditions' | 'changes_required';

export interface LegalFile { id: string; file_id: string; kind: string; sha256: string | null; note: string | null; name: string | null; added_by: Person | null; added_at: string }

export interface LegalRequest {
  id: string; number: string; kind: string; subject: string; status: RequestStatus;
  origin: { kind: string; table: string | null; id: string | null; version: number | null; handoff_id: string | null };
  requester: Person | null; assigned_to: Person | null; due_on: string | null; mine: boolean; assigned_to_me: boolean;
  agreement_id: string | null; created_at: string; updated_at: string; version: number;
}
export interface LegalRequestDetail extends LegalRequest {
  question: string; info_question: string | null; info_reply: string | null; summary: string | null;
  summary_released_by: Person | null; summary_released_at: string | null; close_reason: string | null; party: PartyLabel | null;
  decision: { decision: Decision; conditions: string | null; notes: string | null; version_no: number; decided_at: string } | null;
  agreement: { id: string; number: string; title: string; status: AgreementStatus } | null;
  handoff: Handoff | null; files: LegalFile[]; notes: Note[] | null; history: HistoryRow[] | null; staff: boolean;
  can: Record<'assign' | 'ask_info' | 'reply' | 'release' | 'close' | 'withdraw' | 'note' | 'attach' | 'create_agreement', boolean>;
  repeated?: boolean;
}
export interface Note { id: string; body: string; by: Person | null; at: string }
export interface HistoryRow { at: string; by: Person | null; entity: string; action: string; details: Row; reason: string | null }

export interface Agreement {
  id: string; number: string; title: string; kind: string; status: AgreementStatus; party: PartyLabel | null; counterparty: string | null;
  origin: { kind: string; table: string | null; id: string | null; version: number | null; handoff_id: string | null };
  owner: Person | null; reviewer: Person | null; execution_required: boolean; version_no: number | null; on_hold: boolean; amends_id: string | null;
  updated_at: string; version: number;
}
export interface Version {
  id: string; version_no: number; file_id: string; file_name: string | null; sha256: string; base_version_no: number | null; redline_file_id: string | null;
  amounts: Amounts | null; note: string | null; uploaded_by: Person | null; uploaded_at: string; annexes: LegalFile[]; issues_open: number;
}
export interface Clearance {
  id: string; version_no: number; origin_version: number | null; decision: Decision; conditions: string | null; notes: string | null;
  pack_sha256: string; decided_by: Person | null; decided_at: string; superseded_at: string | null; current_pack: boolean;
}
export interface DecisionLink {
  id: string; version_id: string; version_no: number; kind: 'business' | 'finance'; source: 'handoff' | 'manual';
  handoff: { id: string; type: string; label_ar: string; label_en: string; status: string; outcome: string | null; answered_mode: string | null; source_version: number } | null;
  decided_by_name: string | null; decided_on: string | null; note: string | null; evidence_file_id: string | null;
  recorded_by: Person | null; recorded_at: string; voided_at: string | null; void_reason: string | null;
}
export interface Execution {
  id: string; version_no: number; clearance_id: string; pack_sha256: string; decision: 'accepted' | 'refused'; reason: string | null;
  decided_by: Person | null; decided_at: string; voided_at: string | null; void_reason: string | null;
}
export interface SignedCopy {
  id: string; execution_id: string; version_no: number; file_id: string; file_name: string | null; sha256: string;
  status: 'reconciliation' | 'verified' | 'rejected'; note: string | null; corrects_id: string | null; correction_reason: string | null;
  checks: { complete?: boolean; signatures?: boolean; matches_version?: boolean } | null; check_note: string | null;
  uploaded_by: Person | null; uploaded_at: string; verified_by: Person | null; verified_at: string | null;
  rejected_by: Person | null; rejected_at: string | null; reject_reason: string | null; version: number;
  /** The reader may check this waiting copy: holds the verify permission and did not upload it. */
  can_check: boolean;
}
export interface Issue {
  id: string; version_no: number; clause: string; issue: string; severity: 'low' | 'medium' | 'high'; status: 'open' | 'resolved' | 'accepted_risk';
  resolution: string | null; raised_by: Person | null; raised_at: string; resolved_by: Person | null; resolved_at: string | null; version: number;
}
export interface Obligation {
  id: string; title: string; detail: string | null; owner: Person | null; mine: boolean; due_on: string; status: 'open' | 'done' | 'waived';
  overdue: boolean; due_soon: boolean; agreement: { id: string; number: string; title: string } | null; matter: { id: string; number: string; title: string } | null;
  done_note: string | null; evidence_file_id: string | null; closed_by: Person | null; closed_at: string | null; version: number;
  can: { edit: boolean; done: boolean; waive: boolean };
}
export interface Hold {
  id: string; party: PartyLabel | null; agreement: { id: string; number: string; title: string } | null; matter_id: string | null;
  reason: string; state: 'on' | 'lifted'; lift_reason: string | null; version: number; placed_by: Person | null; placed_at: string;
  lifted_by: Person | null; lifted_at: string | null; handoff: Handoff | null;
  can: { lift: boolean };
}
export interface AgreementDetail extends Agreement {
  request: { id: string; number: string; subject: string; status: RequestStatus; summary: string | null } | null;
  handoff: Handoff | null; pack: Row | null; pack_sha256: string | null;
  /** A verified signed copy exists: the agreement no longer changes; a change is an amendment. */
  signed: boolean;
  amends: { id: string; number: string; title: string } | null;
  amendments: Array<{ id: string; number: string; title: string; status: AgreementStatus }>;
  versions: Version[]; issues: Issue[]; clearances: Clearance[]; links: DecisionLink[]; executions: Execution[]; signed_copies: SignedCopy[];
  badges: { version_no: number | null; legal: Clearance | null; business: DecisionLink | null; finance: DecisionLink | null; execution: Execution | null };
  obligations: Obligation[]; holds: Hold[]; files: LegalFile[]; notes: Note[] | null; history: HistoryRow[] | null;
  can: Record<'edit' | 'edit_pack' | 'amend' | 'assign' | 'add_version' | 'issue' | 'raise_issue' | 'clear' | 'link' | 'link_business' | 'decide' | 'add_signed_copy' | 'verify'
    | 'note' | 'attach' | 'hold' | 'obligation' | 'cancel', boolean> & { decide_blocked: string | null; cancel_blocked?: string | null };
  repeated?: boolean;
}
export interface Matter {
  id: string; number: string; title: string; kind: string; status: 'open' | 'closed'; party: PartyLabel | null; project_id: string | null;
  my_role: 'lead' | 'member' | null; people_count: number; updated_at: string; version: number;
}
export interface MatterDetail extends Matter {
  summary: string | null; close_reason: string | null; closed_at: string | null; created_by: Person | null; created_at: string;
  people: Array<Person & { role: 'lead' | 'member'; added_at: string; opens_matters: boolean }>;
  notes: Note[]; files: LegalFile[]; obligations: Obligation[]; holds: Hold[]; history: HistoryRow[] | null; owners_can_open: boolean;
  can: Record<'edit' | 'people' | 'note' | 'attach' | 'close' | 'hold' | 'obligation', boolean>;
}
export interface StandardTerms {
  id: string; version_no: number; title: string; file_id: string; file_name: string | null; sha256: string; note: string | null;
  status: 'draft' | 'approved' | 'retired'; created_by: Person | null; created_at: string; approved_by: Person | null; approved_at: string | null;
  retired_by: Person | null; retired_at: string | null; retire_reason: string | null;
  can_approve: boolean; can_retire: boolean;
}
export interface Today {
  today: string; notice_days: number; legal_on: boolean; system_owner: boolean;
  my_requests: LegalRequest[]; assigned: LegalRequest[]; reviewing: Agreement[];
  to_triage: { requests: number; handoffs: number } | null; to_clear: Agreement[] | null; to_sign: Agreement[] | null;
  to_verify: Array<{ agreement: Agreement; copy: SignedCopy }> | null; obligations: Obligation[]; can: { ask: boolean };
}
/** What HR shows Legal's reviewer for an hr_terms_review handoff (app_hr_terms_for_review). */
export interface HrTermsForReview {
  handoff_id: string;
  case: { id: string; kind: string; reason: string | null; contested: boolean | null; target_date: string | null; note: string | null } | null;
  employee: Row | null; employer: string | null;
  terms: { id: string; version: number; effective_from: string | null; file_id: string | null; file_name: string | null; summary_ar: string | null; summary_en: string | null } | null;
}
export interface LegalSettings {
  settings: { obligation_notice_days: number; request_due_days: number }; enabled: boolean;
  switch: { enabled: boolean; reason: string | null; changed_by: Person | null; changed_at: string } | null;
}

export interface LegalApi {
  today: () => Promise<Today>;
  requests: (q?: { status?: RequestStatus[] | null; scope?: 'mine' | 'assigned' | 'unassigned' | null; search?: string | null }) =>
    Promise<{ requests: LegalRequest[]; can: { create: boolean; triage: boolean; staff: boolean } }>;
  request: (id: string) => Promise<LegalRequestDetail>;
  submitRequest: (fields: Row, requestKey: string) => Promise<LegalRequestDetail>;
  requestAct: (id: string, version: number, action: string, fields?: Row) => Promise<LegalRequestDetail>;
  incoming: () => Promise<Handoff[]>;
  intake: (handoffId: string) => Promise<LegalRequestDetail & { joined?: boolean }>;
  intakeRefuse: (handoffId: string, reason: string) => Promise<Handoff>;
  agreements: (q?: { status?: AgreementStatus[] | null; search?: string | null }) =>
    Promise<{ agreements: Agreement[]; holds: Hold[] | null; can: { create: boolean; hold: boolean } }>;
  agreement: (id: string) => Promise<AgreementDetail>;
  saveAgreement: (id: string | null, version: number | null, fields: Row, requestKey?: string | null) => Promise<AgreementDetail>;
  addVersion: (id: string, version: number, fields: Row) => Promise<AgreementDetail>;
  setAnnex: (id: string, version: number, fileId: string, sha256: string | null, remove: boolean) => Promise<AgreementDetail>;
  saveIssue: (id: string, version: number, issueId: string | null, fields: Row) => Promise<AgreementDetail>;
  clear: (id: string, version: number, packSha: string, decision: Decision, conditions: string | null, notes: string | null) => Promise<AgreementDetail>;
  addLink: (id: string, version: number, fields: Row) => Promise<AgreementDetail>;
  voidLink: (linkId: string, reason: string) => Promise<AgreementDetail>;
  decide: (id: string, version: number, packSha: string, decision: 'accepted' | 'refused', reason: string | null) => Promise<AgreementDetail>;
  addSignedCopy: (id: string, version: number, fields: Row) => Promise<AgreementDetail>;
  checkSignedCopy: (copyId: string, version: number, outcome: 'verify' | 'incomplete' | 'reject', checks: Row, note: string | null) => Promise<AgreementDetail>;
  addNote: (entity: 'request' | 'agreement' | 'matter', id: string, body: string) => Promise<Note>;
  attach: (entity: 'request' | 'agreement' | 'matter' | 'obligation', id: string, fileId: string, sha256: string | null, note: string | null) => Promise<LegalFile>;
  removeFile: (legalFileId: string) => Promise<LegalFile>;
  matters: () => Promise<{ matters: Matter[]; system_owner: boolean; can: { create: boolean } }>;
  matter: (id: string) => Promise<MatterDetail>;
  saveMatter: (id: string | null, version: number | null, fields: Row, requestKey?: string | null) => Promise<MatterDetail>;
  setMatterPerson: (id: string, version: number, userId: string, role: 'lead' | 'member' | null, remove: boolean) => Promise<MatterDetail>;
  obligations: (q?: { status?: string[] | null; mine?: boolean }) => Promise<{ obligations: Obligation[]; today: string; notice_days: number; can: { create: boolean } }>;
  saveObligation: (id: string | null, version: number | null, fields: Row, requestKey?: string | null) => Promise<Obligation>;
  closeObligation: (id: string, version: number, outcome: 'done' | 'waived', note: string | null, evidenceFileId: string | null) => Promise<Obligation>;
  standardTerms: () => Promise<{ terms: StandardTerms[]; current: { id: string; version: number; sha256: string; approved_at: string } | null; can: { add: boolean; approve: boolean } }>;
  addStandardTerms: (fields: Row, requestKey: string) => Promise<StandardTerms>;
  decideStandardTerms: (id: string, action: 'approve' | 'retire', reason: string | null) => Promise<StandardTerms>;
  holds: (state?: 'on' | 'lifted' | null) => Promise<Hold[]>;
  placeHold: (fields: Row, requestKey: string) => Promise<Hold>;
  liftHold: (id: string, version: number, reason: string) => Promise<Hold>;
  recordEvidence: (handoffId: string, date: string, note: string, fileId: string | null) => Promise<Handoff>;
  settings: () => Promise<LegalSettings>;
  saveSettings: (fields: Row, enabled: boolean | null, reason: string | null) => Promise<LegalSettings>;
  people: (purpose: 'reviewer' | 'anyone') => Promise<Person[]>;
  parties: (search: string | null) => Promise<PartyLabel[]>;
  /** Which workspaces are switched on (shared groundwork). */
  switches: () => Promise<Array<{ kind: string; enabled: boolean; reason: string | null }>>;
  /** HR's reader for the terms under an hr_terms_review handoff (HR's checked function). */
  hrTerms: (handoffId: string) => Promise<HrTermsForReview>;
  /** Uploads a file for Legal and returns its id and the fingerprint worked out on this device. */
  upload: (file: File) => Promise<{ id: string; sha256: string }>;
  openFile: (fileId: string) => Promise<void>;
}

const client = () => { if (!supabase) throw new Error('Supabase is not configured'); return supabase; };
async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await client().rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** A key a dropped connection may repeat: the database returns the first result. */
export function requestKey(prefix = 'legal'): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

/** SHA-256 of a file's bytes, worked out on this device, as 64 lower-case hex digits. */
export async function sha256Hex(data: Blob | ArrayBuffer): Promise<string> {
  const bytes = data instanceof Blob ? await data.arrayBuffer() : data;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const supabaseLegalApi: LegalApi = {
  today: () => call('app_legal_today'),
  requests: (q = {}) => call('app_legal_requests_list', { p_status: q.status ?? null, p_scope: q.scope ?? null, p_search: q.search ?? null, p_limit: 200 }),
  request: (id) => call('app_legal_request_get', { p_id: id }),
  submitRequest: (fields, key) => call('app_legal_request_submit', { p_fields: fields, p_request_key: key }),
  requestAct: (id, version, action, fields = {}) => call('app_legal_request_act', { p_id: id, p_version: version, p_action: action, p_fields: fields }),
  incoming: () => handoffsApi.list({ kind: 'legal', direction: 'in', status: ['open'], limit: 200 }),
  intake: (id) => call('app_legal_intake', { p_handoff: id }),
  intakeRefuse: (id, reason) => call('app_legal_intake_refuse', { p_handoff: id, p_reason: reason }),
  agreements: (q = {}) => call('app_legal_agreements_list', { p_status: q.status ?? null, p_search: q.search ?? null, p_limit: 200 }),
  agreement: (id) => call('app_legal_agreement_get', { p_id: id }),
  saveAgreement: (id, version, fields, key = null) => call('app_legal_agreement_save', { p_id: id, p_version: version, p_fields: fields, p_request_key: key }),
  addVersion: (id, version, fields) => call('app_legal_version_add', { p_agreement: id, p_version: version, p_fields: fields }),
  setAnnex: (id, version, fileId, sha, remove) => call('app_legal_annex_set', { p_agreement: id, p_version: version, p_file: fileId, p_sha256: sha, p_remove: remove }),
  saveIssue: (id, version, issueId, fields) => call('app_legal_issue_save', { p_agreement: id, p_version: version, p_issue: issueId, p_fields: fields }),
  clear: (id, version, pack, decision, conditions, notes) => call('app_legal_clear', { p_agreement: id, p_version: version, p_pack_sha256: pack,
    p_decision: decision, p_conditions: conditions, p_notes: notes }),
  addLink: (id, version, fields) => call('app_legal_decision_link_add', { p_agreement: id, p_version: version, p_fields: fields }),
  voidLink: (linkId, reason) => call('app_legal_decision_link_void', { p_link: linkId, p_reason: reason }),
  decide: (id, version, pack, decision, reason) => call('app_legal_execution_decide', { p_agreement: id, p_version: version, p_pack_sha256: pack,
    p_decision: decision, p_reason: reason }),
  addSignedCopy: (id, version, fields) => call('app_legal_signed_copy_add', { p_agreement: id, p_version: version, p_fields: fields }),
  checkSignedCopy: (copyId, version, outcome, checks, note) => call('app_legal_signed_copy_check', { p_id: copyId, p_version: version, p_outcome: outcome,
    p_checks: checks, p_note: note }),
  addNote: (entity, id, body) => call('app_legal_note_add', { p_entity: entity, p_id: id, p_body: body }),
  attach: (entity, id, fileId, sha, note) => call('app_legal_file_attach', { p_entity: entity, p_id: id, p_file: fileId, p_sha256: sha, p_note: note }),
  removeFile: (id) => call('app_legal_file_remove', { p_legal_file: id }),
  matters: () => call('app_legal_matters_list'),
  matter: (id) => call('app_legal_matter_get', { p_id: id }),
  saveMatter: (id, version, fields, key = null) => call('app_legal_matter_save', { p_id: id, p_version: version, p_fields: fields, p_request_key: key }),
  setMatterPerson: (id, version, userId, role, remove) => call('app_legal_matter_person_set', { p_matter: id, p_version: version, p_user: userId,
    p_role: role, p_remove: remove }),
  obligations: (q = {}) => call('app_legal_obligations_list', { p_status: q.status ?? null, p_mine: q.mine ?? false, p_limit: 300 }),
  saveObligation: (id, version, fields, key = null) => call('app_legal_obligation_save', { p_id: id, p_version: version, p_fields: fields, p_request_key: key }),
  closeObligation: (id, version, outcome, note, file) => call('app_legal_obligation_close', { p_id: id, p_version: version, p_outcome: outcome,
    p_note: note, p_evidence_file_id: file }),
  standardTerms: () => call('app_legal_standard_terms_list'),
  addStandardTerms: (fields, key) => call('app_legal_standard_terms_add', { p_fields: fields, p_request_key: key }),
  decideStandardTerms: (id, action, reason) => call('app_legal_standard_terms_decide', { p_id: id, p_action: action, p_reason: reason }),
  holds: (state = null) => call('app_legal_holds_list', { p_state: state }),
  placeHold: (fields, key) => call('app_legal_hold_place', { p_fields: fields, p_request_key: key }),
  liftHold: (id, version, reason) => call('app_legal_hold_lift', { p_id: id, p_version: version, p_reason: reason }),
  recordEvidence: (id, date, note, file) => handoffsApi.recordEvidence(id, date, note, file),
  settings: () => call('app_legal_settings_get'),
  saveSettings: (fields, enabled, reason) => call('app_legal_settings_save', { p_fields: fields, p_enabled: enabled, p_reason: reason }),
  people: (purpose) => call('app_legal_people', { p_purpose: purpose }),
  parties: (search) => call('app_legal_parties', { p_search: search }),
  // Until it is attached a new upload opens only to its uploader. Marked here as uploaded for Legal
  // (R16-B-3), Legal's attach then names it (restricted) and keeps it; from then on it opens only to
  // whoever sees its Legal row (docs/legal.md#files). A file uploaded elsewhere is never marked.
  upload: async (file) => {
    const sha256 = await sha256Hex(file);
    const row = await uploadFile(file, {});
    // The file is stored either way: a refused mark leaves it unmarked, so it keeps its own label (R18-B-3).
    try { await call('app_legal_upload_mark', { p_file: row.id }); } catch { /* not marked */ }
    return { id: row.id, sha256 };
  },
  switches: () => handoffsApi.switches(),
  hrTerms: (id) => call('app_hr_terms_for_review', { p_handoff: id }),
  openFile: async (fileId) => { window.open((await signDownloadUrl(fileId)).url, '_blank', 'noopener'); },
};
export const LegalApiContext = createContext<LegalApi>(supabaseLegalApi);

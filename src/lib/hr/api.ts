/**
 * HR (docs/hr.md). The database keeps every fact and does the leave arithmetic: the days a
 * request counts, its default end, the annual balance and the sick-pay tiers
 * (migrations *_hr_workspace.sql and *_hr_functions.sql). This module is the typed door to its checked
 * functions; local QA injects a stand-in through HrApiContext (src/dev/hrPreview.tsx).
 */
import { createContext } from 'react';
import { signDownloadUrl, uploadFile } from '@/lib/files/client';
import { supabase } from '@/lib/supabase';
import type { Handoff } from '@/lib/handoffs/api';

/** Rows come back as the database built them; screens read the fields they show. */
export type Row = Record<string, unknown> & { id?: string };
export interface Person { id: string; name: string | null; name_en?: string | null }
export interface EmployeeBrief { id: string; employee_number: string; name: string | null; name_ar: string | null; name_en: string | null; status: EmployeeStatus }

export type EmployeeStatus = 'joining' | 'active' | 'leaving' | 'left';
export type CaseKind = 'joining' | 'leaving' | 'change';
export type LeaveStatus = 'requested' | 'approved' | 'validated' | 'rejected' | 'cancelled';
export type PackStatus = 'frozen' | 'superseded' | 'accepted' | 'rejected';
/** What an HR file is: it decides who opens it (docs/hr.md, Files). */
export type HrFileKind = 'document' | 'identity' | 'contract' | 'health' | 'evidence' | 'leave' | 'pack';

export interface Balance {
  year_start: string; year_end: string; entitlement: number; adjustments: number; used: number;
  balance: number; pending: number; available: number;
}

export interface Employee extends EmployeeBrief {
  employer: string | null; job_title: string | null; department: string | null; email: string | null; phone: string | null;
  manager: EmployeeBrief | null; has_sign_in: boolean; service_start: string | null; version: number; is_me: boolean;
}

export interface LeaveRequest extends Row {
  id: string; employee: EmployeeBrief; category: 'annual' | 'other'; starts_on: string; ends_on: string; days: number;
  status: LeaveStatus; version: number;
  /** True when the reader sees the type, reason, papers and pay (the employee and HR's checkers). */
  full: boolean;
  type_key?: string; type_name_ar?: string; type_name_en?: string; pay?: string; pay_split?: Record<string, number>;
  event_date?: string | null; reason?: string | null; warnings?: string[]; close_reason?: string | null;
  files?: Array<{ id: string; file_id: string; name: string }>;
  approved_by: Person | null; validated_by: Person | null;
  can: { approve: boolean; reject: boolean; validate: boolean; cancel: boolean };
}

export interface LeaveCheck {
  type: string; starts_on: string; ends_on: string; default_ends_on: string; days: number; pay: string;
  pay_split: Record<string, number | boolean | string>; warnings: string[]; balance: Balance | null;
}

export interface CaseTask extends Row {
  id: string; key: string; title_ar: string; title_en: string; required: boolean; needs_evidence: boolean;
  link: 'none' | 'access' | 'legal' | 'final_pay'; owner: Person | null; due_on: string | null; status: 'open' | 'done' | 'not_needed';
  done: boolean; via: string; done_by: Person | null; done_at: string | null; note: string | null; mine: boolean;
  files: Array<{ id: string; file_id: string; name: string }>;
  handoff: null | { id: string; status: string; outcome: string | null; answer: Row; answered_mode: string | null; refusal_code: string | null;
    reason: string | null; source_version: number; closed_at: string | null; closed_by: Person | null; evidence_by: string | null;
    evidence_date?: string | null; evidence_note?: string | null; evidence_file_id?: string | null;
    can_record_evidence: boolean; can_withdraw?: boolean; receiver_on: boolean };
}

export interface HrCase extends Row {
  id: string; kind: CaseKind; employee: EmployeeBrief; job: Row | null; target_date: string; reason: string | null; contested: boolean;
  note: string | null; status: 'open' | 'done' | 'cancelled'; tasks: CaseTask[]; open_required: number; ready: boolean; version: number;
  terms: Array<{ id: string; version: number; effective_from: string | null; summary_ar: string | null; summary_en: string | null; file_id: string | null;
    review: null | { id: string; status: string; outcome: string | null; answer: Row; answered_mode: string | null; refusal_code: string | null;
      reason: string | null; receiver_on: boolean; can_record_evidence: boolean; can_withdraw?: boolean } }>;
  can?: { manage: boolean; terms: boolean };
  /** Read by an item's owner who does not run checklists: kind, date, person and their own items only. */
  limited?: boolean;
}

export interface Pack extends Row {
  id: string; period: string; period_start: string; revision: number; kind: 'regular' | 'adjustment'; adjusts: { id: string; revision: number } | null;
  status: PackStatus; row_count: number; rows_sha256: string; totals: Record<string, number>; warnings: string[];
  export_file_id: string | null; export_name: string | null; frozen_by: Person | null; frozen_at: string;
  received_by: Person | null; received_at: string | null; receipt_reference: string | null; receipt_note: string | null; version: number;
  can: { export: boolean; receive: boolean }; rows?: Row[]; repeated?: boolean; nothing_changed?: boolean;
}

export type AccessRequest = Handoff & { employee: EmployeeBrief | null; sign_in: Person | null };

const client = () => { if (!supabase) throw new Error('Supabase is not configured'); return supabase; };
async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await client().rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** A request key for adds a dropped connection may repeat: the database returns the first result. */
export function requestKey(): string {
  return `hr-${crypto.randomUUID()}`;
}

/** The file type HR uploads under, so the file starts named (restricted) and opens only by HR's rules. */
export const UPLOAD_TYPE: Record<'terms' | 'document' | 'health' | 'pack', string> = {
  terms: 'hr_terms', document: 'hr_document', health: 'hr_health', pack: 'hr_pay_pack',
};

export interface HrApi {
  today: () => Promise<Row>;
  settings: () => Promise<Row>;
  saveSettings: (s: Row, enabled?: boolean | null, reason?: string | null) => Promise<Row>;
  leaveTypes: () => Promise<Row[]>;
  saveLeaveType: (key: string, version: number, fields: Row) => Promise<Row>;
  people: (filters: Row) => Promise<{ people: Employee[]; can: Record<string, boolean> }>;
  person: (id: string) => Promise<Row>;
  savePerson: (id: string | null, version: number | null, fields: Row, key?: string | null) => Promise<Row>;
  saveSensitive: (employee: string, version: number, fields: Row) => Promise<Row>;
  addFile: (employee: string, kind: HrFileKind, file: string) => Promise<Row>;
  removeFile: (id: string, reason: string) => Promise<Row>;
  /** sees_items: whether a checklist item given to them shows anywhere they can open (My HR or the checklists). */
  staff: () => Promise<Array<Person & { email: string | null; employee_id: string | null; sees_items?: boolean }>>;
  places: () => Promise<{ projects: Array<{ id: string; name: string }>; buildings: Array<{ id: string; name: string; name_en: string | null }> }>;
  jobs: (filters: Row) => Promise<{ jobs: Row[]; can: Record<string, boolean> }>;
  jobAction: (action: string, payload: Row) => Promise<Row>;
  cases: (filters: Row) => Promise<{ cases: HrCase[] }>;
  caseGet: (id: string) => Promise<HrCase>;
  caseAction: (action: string, payload: Row) => Promise<HrCase>;
  accessRequests: (status?: string[] | null) => Promise<AccessRequest[]>;
  accessAnswer: (handoff: string, outcome: 'done' | 'refused', note: string | null) => Promise<Row>;
  recordEvidence: (handoff: string, date: string, note: string, file: string | null) => Promise<Row>;
  assignments: (filters: Row) => Promise<{ assignments: Row[]; can: Record<string, boolean> }>;
  assignmentAction: (action: string, payload: Row) => Promise<Row>;
  availability: (from: string, to: string) => Promise<Row>;
  coverDecide: (id: string, version: number, status: 'accepted' | 'replacement_needed', cover: string | null, note: string | null) => Promise<Row>;
  leave: (filters: Row) => Promise<{ requests: LeaveRequest[]; can: Record<string, boolean> }>;
  leavePreview: (employee: string | null, type: string, from: string | null, to: string | null, event: string | null) => Promise<LeaveCheck>;
  leaveAction: (action: string, payload: Row) => Promise<Row>;
  time: (filters: Row) => Promise<{ entries: Row[]; corrections: Row[] }>;
  timeAction: (action: string, payload: Row) => Promise<Row>;
  packs: () => Promise<{ packs: Pack[]; can: Record<string, boolean> }>;
  pack: (id: string) => Promise<Pack>;
  packFreeze: (period: string, key?: string | null) => Promise<Pack>;
  packExport: (id: string, file: string) => Promise<Pack>;
  packReceive: (id: string, outcome: 'accepted' | 'rejected', reference: string, note: string | null) => Promise<Pack>;
  my: () => Promise<Row>;
  history: (entity: string, id: string | null) => Promise<Row[]>;
  /** Uploads a file as a named (restricted) HR file and returns its id. */
  upload: (file: File, type: keyof typeof UPLOAD_TYPE) => Promise<string>;
  openFile: (fileId: string) => Promise<void>;
}

export const supabaseHrApi: HrApi = {
  today: () => call('app_hr_today'),
  settings: () => call('app_hr_settings'),
  saveSettings: (s, enabled = null, reason = null) => call('app_hr_settings_save', { p_settings: s, p_enabled: enabled, p_reason: reason }),
  leaveTypes: () => call('app_hr_leave_types'),
  saveLeaveType: (key, version, fields) => call('app_hr_leave_type_save', { p_key: key, p_version: version, p_fields: fields }),
  people: (filters) => call('app_hr_people', { p_filters: filters }),
  person: (id) => call('app_hr_person', { p_id: id }),
  savePerson: (id, version, fields, key = null) => call('app_hr_person_save', { p_id: id, p_version: version, p_fields: fields, p_request_key: key }),
  saveSensitive: (employee, version, fields) => call('app_hr_sensitive_save', { p_employee: employee, p_version: version, p_fields: fields }),
  addFile: (employee, kind, file) => call('app_hr_file_add', { p_employee: employee, p_kind: kind, p_file: file }),
  removeFile: (id, reason) => call('app_hr_file_remove', { p_id: id, p_reason: reason }),
  staff: () => call('app_hr_staff'),
  places: () => call('app_hr_places'),
  jobs: (filters) => call('app_hr_jobs', { p_filters: filters }),
  jobAction: (action, payload) => call('app_hr_job_action', { p_action: action, p_payload: payload }),
  cases: (filters) => call('app_hr_cases', { p_filters: filters }),
  caseGet: (id) => call('app_hr_case', { p_id: id }),
  caseAction: (action, payload) => call('app_hr_case_action', { p_action: action, p_payload: payload }),
  accessRequests: (status = null) => call('app_hr_access_requests', { p_status: status }),
  accessAnswer: (handoff, outcome, note) => call('app_hr_access_answer', { p_handoff: handoff, p_outcome: outcome, p_note: note }),
  recordEvidence: (handoff, date, note, file) => call('app_handoff_record_evidence', { p_id: handoff, p_evidence_date: date, p_note: note, p_file_id: file }),
  assignments: (filters) => call('app_hr_assignments', { p_filters: filters }),
  assignmentAction: (action, payload) => call('app_hr_assignment_action', { p_action: action, p_payload: payload }),
  availability: (from, to) => call('app_hr_availability', { p_from: from, p_to: to }),
  coverDecide: (id, version, status, cover, note) => call('app_hr_cover_decide', { p_id: id, p_version: version, p_status: status, p_cover_employee: cover, p_note: note }),
  leave: (filters) => call('app_hr_leave', { p_filters: filters }),
  leavePreview: (employee, type, from, to, event) => call('app_hr_leave_preview', { p_employee: employee, p_type: type, p_from: from, p_to: to, p_event: event }),
  leaveAction: (action, payload) => call('app_hr_leave_action', { p_action: action, p_payload: payload }),
  time: (filters) => call('app_hr_time', { p_filters: filters }),
  timeAction: (action, payload) => call('app_hr_time_action', { p_action: action, p_payload: payload }),
  packs: () => call('app_hr_packs'),
  pack: (id) => call('app_hr_pack', { p_id: id }),
  packFreeze: (period, key = null) => call('app_hr_pack_freeze', { p_period: period, p_request_key: key }),
  packExport: (id, file) => call('app_hr_pack_export', { p_id: id, p_file: file }),
  packReceive: (id, outcome, reference, note) => call('app_hr_pack_receive', { p_id: id, p_outcome: outcome, p_reference: reference, p_note: note }),
  my: () => call('app_hr_my'),
  history: (entity, id) => call('app_hr_history', { p_entity: entity, p_id: id, p_limit: 100 }),
  upload: async (file, type) => (await uploadFile(file, { documentType: UPLOAD_TYPE[type] })).id,
  openFile: async (fileId) => { window.open((await signDownloadUrl(fileId)).url, '_blank', 'noopener'); },
};
export const HrApiContext = createContext<HrApi>(supabaseHrApi);

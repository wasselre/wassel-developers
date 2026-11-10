/**
 * Finance (docs/finance.md). The database keeps every fact, checks every permission and works out
 * every amount (migrations *_finance_foundations.sql, *_finance_bills.sql, *_finance_payments.sql);
 * this module is the typed door to its functions and never computes money. Amounts arrive as strings
 * with two decimals. Local QA injects a stand-in through FinApiContext.
 */
import { createContext } from 'react';
import { signDownloadUrl, uploadFile } from '@/lib/files/client';
import { supabase } from '@/lib/supabase';
import { partiesApi, type PersonRef } from '@/lib/parties/api';
import { handoffsApi, type Handoff, type WorkspaceSwitch } from '@/lib/handoffs/api';

/** An amount in four parts, each a string with two decimals (SAR). */
export interface Amount { before_vat: string; vat_rate: string; vat: string; total: string }
/** A figure on both parts. */
export interface Pair { before_vat: string; total: string }
export type Basis = 'total' | 'before_vat';

export interface CostCode { id: string; code: string; name_ar: string | null; name_en: string | null; status: 'active' | 'retired'; retire_reason?: string | null; version?: number }
export interface ProjectRef { id: string; name: string | null }
export interface PartyLabel { id: string; name_ar: string | null; name_en: string | null; cr_number: string | null; vat_number: string | null; status: string }

export type CostFigure = 'budget' | 'reserved' | 'committed' | 'approved_not_posted' | 'posted' | 'paid' | 'billed_outside_orders';
export interface CostLine extends Record<CostFigure, Pair> {
  cost_code: CostCode;
  available: Pair;
  available_on_basis: string;
  over_budget: boolean;
}
export interface Costs {
  project: ProjectRef;
  basis: Basis;
  basis_source: 'company' | 'project';
  lines: CostLine[];
  totals: Record<CostFigure, Pair>;
  can: { basis: boolean; budget: boolean };
}
export interface ProjectRow { id: string; name: string | null; basis: Basis; has_budget: boolean; draft: boolean }

export interface BudgetLine extends Amount { id: string; cost_code: CostCode; note: string | null }
export interface BudgetVersion {
  id: string; version_no: number; status: 'draft' | 'approved' | 'replaced' | 'discarded'; note: string | null;
  prepared_by: PersonRef | null; prepared_at: string; approved_by: PersonRef | null; approved_at: string | null; discard_reason: string | null;
  version: number; lines: BudgetLine[]; totals: { before_vat: string; vat: string; total: string };
}
export interface Budget {
  project: ProjectRef; basis: Basis; basis_source: 'company' | 'project'; versions: BudgetVersion[];
  can: { draft: boolean; approve: boolean; basis: boolean; me: string };
}

export interface Reservation {
  id: string; handoff_id: string; order_id: string; order_number: string | null; order_version: number; project: ProjectRef | null;
  cost_code: CostCode | null; supplier: PartyLabel | null; amount: Amount; basis: Basis; status: 'reserved' | 'held' | 'committed' | 'released';
  hold_reason: string | null; release_reason: string | null; decided_by: PersonRef | null; decided_at: string; released_at: string | null; version: number;
}
export interface Commitment {
  id: string; handoff_id: string; reservation_id: string | null; order_id: string; order_number: string | null; order_version: number;
  project: ProjectRef | null; cost_code: CostCode | null; supplier: PartyLabel | null; amount: Amount; released_remainder: Pair;
  lines: Array<Record<string, unknown>>; funding_by_evidence: boolean; status: 'open' | 'replaced'; created_by: PersonRef | null; created_at: string;
}
export interface HandoffFile { file_id: string; name: string | null; can_open: boolean }
export type FundingRequest = Handoff & {
  reservation: Reservation | null; project: ProjectRef | null; supplier: PartyLabel | null; cost_code_known: boolean;
  available: (Pair & { basis: Basis }) | null;
};
/** can_commit: no commitment yet, open or settled by evidence while Finance was off, and the reader may commit it. */
export type IssuedOrder = Handoff & { commitment: Commitment | null; files: HandoffFile[]; can_commit: boolean };
export interface Funding { requests: FundingRequest[]; orders: IssuedOrder[]; commitments: Commitment[]; can: { decide: boolean } }

export type BillStatus = 'registered' | 'on_hold' | 'ready' | 'approved' | 'exported' | 'posted' | 'part_paid' | 'paid' | 'cancelled';
export type BillSource = 'order' | 'repair' | 'manual' | 'other';
export type HoldKind = 'quantity' | 'price' | 'no_order' | 'duplicate' | 'legal';
export interface BillRow {
  id: string; ref: string; supplier: PartyLabel | null; bill_number: string; bill_date: string; due_date: string | null; project: ProjectRef | null;
  cost_code: CostCode | null; source: BillSource; manual: boolean; order_id: string | null; order_number: string | null; status: BillStatus;
  amount: Amount; version_no: number; open_holds: number; hold_kinds: HoldKind[]; paid: string; registered_by: PersonRef | null; registered_at: string; version: number;
  /** Property management's latest approved total for a repair whose bill was approved before it, and whether it is below the bill. */
  repair_cost_now?: string | null; repair_cost_below?: boolean;
}
export interface Hold {
  id: string; version_id: string; kind: HoldKind; line_key: string; details: Record<string, unknown>; owner_kind: 'finance' | 'procurement' | 'property' | 'legal';
  owner: PersonRef | null; status: 'open' | 'resolved' | 'void'; opened_at: string; resolved_by: PersonRef | null; resolved_at: string | null;
  resolution: string | null; auto_resolved: boolean; resolvable: boolean;
}
export interface BillLine { line_no: number; order_line_id: string | null; description: string | null; qty: number; unit: string | null; unit_price: string; amount: string }
export interface BillVersion { id: string; version_no: number; status: 'current' | 'replaced'; file_id: string; note: string | null; created_by: PersonRef | null; created_at: string; amount: Amount; lines: BillLine[] }
export interface OrderLineMatch {
  order_line_id: string; line_no: number | null; description: string | null; unit: string | null; ordered_qty: string | null; order_unit_price: string | null;
  accepted_qty: number; billed_qty: number; billed_unit_price: string | null; billed_elsewhere: number;
}
export interface ApprovalLimit { limit: string | null; roles: string[] }
export interface BillDetail extends BillRow {
  versions: BillVersion[];
  order_lines: OrderLineMatch[];
  repair: { handoff_id: string; payload: Record<string, unknown>; status: string; outcome: string | null; files: HandoffFile[] } | null;
  holds: Hold[];
  approvals: Array<{ version_id: string; by: PersonRef | null; at: string; total: string; limit: string | null; roles: string[] }>;
  files: Array<{ file_id: string; kind: string; name: string | null; added_at: string }>;
  cancel_reason: string | null;
  can: { correct: boolean; cancel: boolean; resolve: boolean; approve: boolean; approve_blocked_by: string | null; limit: ApprovalLimit };
}
export interface BillList { bills: BillRow[]; can: { register: boolean; resolve: boolean; approve: boolean; procurement_live: boolean; limit: ApprovalLimit } }
/** A delivery line with its order line's number and description, from the issued order. */
export interface DeliveryLine { order_line_id: string; accepted_qty: string | null; line_no: number | null; description: string | null; unit: string | null }
export type DeliveryIn = Handoff & { files: HandoffFile[]; order_known: boolean; lines?: DeliveryLine[]; bills: Array<{ id: string; ref: string; status: BillStatus }> };
/** A repair's bill is found by the repair: `this_version` is false when it was registered against an earlier approved cost. */
export type RepairIn = Handoff & { files: HandoffFile[]; contractor: PartyLabel | null; project: ProjectRef | null;
  bill: { id: string; ref: string; status: BillStatus; this_version?: boolean } | null };
export type LegalHoldIn = Handoff & { party: PartyLabel | null; in_force: boolean };
export interface BillInbox { receipts: DeliveryIn[]; repairs: RepairIn[]; legal_holds: LegalHoldIn[]; can: { take: boolean; legal: boolean } }

export interface BillLineInput { order_line_id?: string | null; description?: string | null; qty: string; unit?: string | null; unit_price: string }
export interface BillFields {
  source: BillSource; party_id: string; bill_number: string; bill_date: string; due_date?: string | null; cost_code?: string | null;
  project_id?: string | null; order_id?: string | null; repair_handoff_id?: string | null; order_file_id?: string | null; receipt_file_id?: string | null;
  file_id: string; vat_rate?: string; before_vat?: string; lines?: BillLineInput[]; note?: string | null;
}

export interface ExportColumn { key: string; header: string }
export interface ExportLayout { version: number; file_type: 'csv' | 'xlsx'; delimiter: string; date_format: 'YYYY-MM-DD' | 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'DD-MM-YYYY'; columns: ExportColumn[] }
export interface ExportBatch {
  id: string; ref: string; layout_version: number; layout: ExportLayout; file_id: string; file_name: string | null; row_count: number;
  totals: { before_vat: string; vat: string; total: string }; created_by: PersonRef | null; created_at: string;
  bills: Array<{ id: string; ref: string; status: BillStatus; posted: boolean }>;
}
export type ExportRow = Record<string, string | null>;
export interface ExportPrepared { existing: ExportBatch | null; set_key: string; layout?: ExportLayout; rows?: ExportRow[]; totals?: { before_vat: string; vat: string; total: string } }
export interface Reconcile {
  closed_until: string | null;
  approved_not_exported: BillRow[];
  exported_not_posted: Array<BillRow & { export: string; exported_at: string; days: number }>;
  posted_not_paid: Array<BillRow & { outstanding: string; accounting_number: string; posting_date: string }>;
  closed_period_postings: Array<{ bill: BillRow; accounting_number: string; posting_date: string; recorded_at: string; recorded_by: PersonRef | null }>;
  payments_without_evidence: Array<{ payment_id: string; bill: BillRow; amount: string; paid_on: string; reference: string }>;
  deliveries_not_billed: Array<{ handoff_id: string; order_number: string | null; order_id: string; opened_at: string }>;
  can: { export: boolean; post: boolean };
}
export interface ImportResult { rows: Array<{ row: number; reference: string; bill_id: string | null; result: 'posted' | 'repeated' | 'refused'; code?: string; in_closed_period?: boolean }> }

export interface PaymentRequest {
  id: string; ref: string; bill: BillRow; amount: string; status: 'requested' | 'approved' | 'rejected' | 'paid' | 'cancelled'; note: string | null;
  bank: { id: string; bank_name: string; account_name: string; iban: string; iban_masked: boolean; status: string;
    also_on_parties?: Array<{ id: string; name_ar: string | null; name_en: string | null }> } | null; bank_still_verified: boolean;
  requested_by: PersonRef | null; requested_at: string; decided_by: PersonRef | null; decided_at: string | null; decision_reason: string | null;
  payment: { id: string; amount: string; paid_on: string; reference: string; evidence_file_id: string | null; recorded_by: PersonRef | null; recorded_at: string } | null;
  legal_hold: boolean; version: number;
}
export type PayableBill = BillRow & { outstanding: string; askable: string; has_verified_bank: boolean; legal_hold: boolean };
export interface Payments { requests: PaymentRequest[]; payable: PayableBill[]; can: { request: boolean; approve: boolean; record: boolean; on: boolean; me: string } }

export interface FinanceSettings {
  budget_basis: Basis; default_vat_rate: string; approval_limits: Record<string, string>; closed_until: string | null; currency: string;
  price_tolerance: string; export_layout: ExportLayout; enabled: boolean;
  roles: Array<{ key: string; name_ar: string; name_en: string; approves: boolean }>;
  can: { settings: boolean; limits: boolean; cost_codes: boolean };
}
export interface HistoryEntry { at: string; entity: string; entity_id: string | null; action: string; details: Record<string, unknown>; reason: string | null; by: PersonRef | null }
export type Today = Record<string, unknown> & { as_of: string; enabled: boolean; scope: string };

const client = () => { if (!supabase) throw new Error('Supabase is not configured'); return supabase; };
async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await client().rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** A request key for writes a dropped connection may repeat (a bill, a budget draft, a payment request). */
export function finRequestKey(kind: string): string {
  return `fin-${kind}-${crypto.randomUUID()}`;
}

export interface FinApi {
  today: () => Promise<Today>;
  settings: () => Promise<FinanceSettings>;
  saveSettings: (patch: Partial<Pick<FinanceSettings, 'budget_basis' | 'default_vat_rate' | 'approval_limits' | 'closed_until' | 'price_tolerance'>> & { export_layout?: Omit<ExportLayout, 'version'> }) => Promise<FinanceSettings>;
  switchFinance: (on: boolean, reason: string | null) => Promise<unknown>;
  projectBasis: (project: string, basis: Basis | null) => Promise<unknown>;
  costCodes: (includeRetired?: boolean) => Promise<{ codes: CostCode[]; can: { manage: boolean } }>;
  saveCostCode: (id: string | null, version: number | null, fields: Record<string, unknown>, requestKey?: string | null) => Promise<CostCode>;
  projects: (search?: string | null) => Promise<ProjectRow[]>;
  costs: (project: string) => Promise<Costs>;
  budget: (project: string) => Promise<Budget>;
  saveBudgetDraft: (project: string, draft: string | null, version: number | null, lines: Array<{ cost_code: string; before_vat: string; vat_rate: string; note?: string | null }>, note: string | null, requestKey: string | null) => Promise<BudgetVersion>;
  approveBudget: (draft: string, version: number) => Promise<BudgetVersion>;
  discardBudget: (draft: string, reason: string) => Promise<BudgetVersion>;
  funding: (openOnly?: boolean) => Promise<Funding>;
  decideFunding: (handoff: string, decision: 'reserve' | 'hold', reason: string | null, costCode: string | null) => Promise<Reservation>;
  commit: (handoff: string) => Promise<Commitment>;
  bills: (filters?: Record<string, unknown>) => Promise<BillList>;
  bill: (id: string) => Promise<BillDetail>;
  registerBill: (fields: BillFields, requestKey: string) => Promise<BillDetail>;
  correctBill: (id: string, version: number, fields: Partial<BillFields>) => Promise<BillDetail>;
  rematchBill: (id: string) => Promise<BillDetail>;
  cancelBill: (id: string, version: number, reason: string) => Promise<BillDetail>;
  resolveHold: (hold: string, note: string) => Promise<BillDetail>;
  approveBill: (id: string, version: number) => Promise<BillDetail>;
  billInbox: () => Promise<BillInbox>;
  takeReceipt: (handoff: string) => Promise<unknown>;
  takeRepair: (handoff: string) => Promise<unknown>;
  takeLegalHold: (handoff: string) => Promise<unknown>;
  exportCandidates: () => Promise<{ layout: ExportLayout; bills: BillRow[]; exports: ExportBatch[]; can: { run: boolean; post: boolean } }>;
  prepareExport: (bills: string[]) => Promise<ExportPrepared>;
  recordExport: (bills: string[], layoutVersion: number, fileId: string, fileName: string) => Promise<ExportBatch & { repeated: boolean }>;
  recordPosting: (bill: string, number: string, date: string) => Promise<BillDetail & { in_closed_period: boolean }>;
  importPostings: (rows: Array<{ reference: string; accounting_number: string; posting_date: string }>, fileId: string | null) => Promise<ImportResult>;
  reconcile: () => Promise<Reconcile>;
  payments: (filters?: Record<string, unknown>) => Promise<Payments>;
  requestPayment: (bill: string, amount: string, note: string | null, requestKey: string) => Promise<PaymentRequest>;
  decidePayment: (request: string, decision: 'approve' | 'reject', reason: string | null, version: number | null) => Promise<PaymentRequest>;
  recordPayment: (request: string, paidOn: string, reference: string, fileId: string | null) => Promise<PaymentRequest>;
  cancelPayment: (request: string, reason: string) => Promise<PaymentRequest>;
  history: (entity: string | null, id: string | null) => Promise<HistoryEntry[]>;
  /** The shared party list (Finance owns bank details; docs/shared-groundwork.md). */
  parties: Pick<typeof partiesApi, 'list' | 'get' | 'similar' | 'save' | 'addBank' | 'verifyBank' | 'retireBank'>;
  /** Which workspaces are switched on. */
  switches: () => Promise<WorkspaceSwitch[]>;
  /** Uploads a file through the normal upload and returns its id. */
  upload: (file: File) => Promise<string>;
  openFile: (fileId: string) => Promise<void>;
}

export const supabaseFinApi: FinApi = {
  today: () => call('app_fin_today'),
  settings: () => call('app_fin_settings'),
  saveSettings: (patch) => call('app_fin_settings_save', { p_patch: patch }),
  switchFinance: (on, reason) => call('app_fin_switch', { p_on: on, p_reason: reason }),
  projectBasis: (project, basis) => call('app_fin_project_basis_set', { p_project: project, p_basis: basis }),
  costCodes: (includeRetired = false) => call('app_fin_cost_codes', { p_include_retired: includeRetired }),
  saveCostCode: (id, version, fields, requestKey = null) => call('app_fin_cost_code_save', { p_id: id, p_version: version, p_fields: fields, p_request_key: requestKey }),
  projects: (search = null) => call('app_fin_projects', { p_search: search }),
  costs: (project) => call('app_fin_costs', { p_project: project }),
  budget: (project) => call('app_fin_budget', { p_project: project }),
  saveBudgetDraft: (project, draft, version, lines, note, requestKey) => call('app_fin_budget_draft_save',
    { p_project: project, p_draft: draft, p_version: version, p_lines: lines, p_note: note, p_request_key: requestKey }),
  approveBudget: (draft, version) => call('app_fin_budget_approve', { p_draft: draft, p_version: version }),
  discardBudget: (draft, reason) => call('app_fin_budget_discard', { p_draft: draft, p_reason: reason }),
  funding: (openOnly = true) => call('app_fin_funding', { p_open_only: openOnly }),
  decideFunding: (handoff, decision, reason, costCode) => call('app_fin_funding_decide', { p_handoff: handoff, p_decision: decision, p_reason: reason, p_cost_code: costCode }),
  commit: (handoff) => call('app_fin_commit', { p_handoff: handoff }),
  bills: (filters = {}) => call('app_fin_bills', { p_filters: filters }),
  bill: (id) => call('app_fin_bill', { p_id: id }),
  registerBill: (fields, requestKey) => call('app_fin_bill_register', { p_fields: fields, p_request_key: requestKey }),
  correctBill: (id, version, fields) => call('app_fin_bill_correct', { p_bill: id, p_version: version, p_fields: fields }),
  rematchBill: (id) => call('app_fin_bill_rematch', { p_bill: id }),
  cancelBill: (id, version, reason) => call('app_fin_bill_cancel', { p_bill: id, p_version: version, p_reason: reason }),
  resolveHold: (hold, note) => call('app_fin_hold_resolve', { p_hold: hold, p_note: note }),
  approveBill: (id, version) => call('app_fin_bill_approve', { p_bill: id, p_version: version }),
  billInbox: () => call('app_fin_bill_inbox'),
  takeReceipt: (handoff) => call('app_fin_receipt_take', { p_handoff: handoff }),
  takeRepair: (handoff) => call('app_fin_repair_take', { p_handoff: handoff }),
  takeLegalHold: (handoff) => call('app_fin_legal_hold_take', { p_handoff: handoff }),
  exportCandidates: () => call('app_fin_export_candidates'),
  prepareExport: (bills) => call('app_fin_export_prepare', { p_bills: bills }),
  recordExport: (bills, layoutVersion, fileId, fileName) => call('app_fin_export_record', { p_bills: bills, p_layout_version: layoutVersion, p_file_id: fileId, p_file_name: fileName }),
  recordPosting: (bill, number, date) => call('app_fin_posting_record', { p_bill: bill, p_number: number, p_date: date }),
  importPostings: (rows, fileId) => call('app_fin_postings_import', { p_rows: rows, p_file_id: fileId }),
  reconcile: () => call('app_fin_reconcile'),
  payments: (filters = {}) => call('app_fin_payments', { p_filters: filters }),
  requestPayment: (bill, amount, note, requestKey) => call('app_fin_payment_request', { p_bill: bill, p_amount: amount, p_note: note, p_request_key: requestKey }),
  decidePayment: (request, decision, reason, version) => call('app_fin_payment_decide', { p_request: request, p_decision: decision, p_reason: reason, p_version: version }),
  recordPayment: (request, paidOn, reference, fileId) => call('app_fin_payment_record', { p_request: request, p_paid_on: paidOn, p_reference: reference, p_file_id: fileId }),
  cancelPayment: (request, reason) => call('app_fin_payment_cancel', { p_request: request, p_reason: reason }),
  history: (entity, id) => call('app_fin_history', { p_entity: entity, p_id: id, p_limit: 100 }),
  parties: partiesApi,
  switches: () => handoffsApi.switches(),
  upload: async (file) => (await uploadFile(file, {})).id,
  openFile: async (fileId) => { window.open((await signDownloadUrl(fileId)).url, '_blank', 'noopener'); },
};
export const FinApiContext = createContext<FinApi>(supabaseFinApi);

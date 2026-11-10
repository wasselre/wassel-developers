/**
 * Procurement (docs/procurement.md). The database keeps every fact, works out every state and
 * adds up every amount (migrations *_procurement_*.sql); this module is the typed door to its
 * checked functions and never computes money. Local QA injects a stand-in through ProcApiContext.
 */
import { createContext } from 'react';
import { signDownloadUrl, uploadFile } from '@/lib/files/client';
import { supabase } from '@/lib/supabase';
import { handoffsApi, type Handoff, type HandoffEvent } from '@/lib/handoffs/api';
import { partiesApi, type Party, type PartyDetail, type PartyFields, type SimilarParty, type PersonRef } from '@/lib/parties/api';

/** Rows come back as the database built them; screens read the fields they show. */
export type Row = Record<string, unknown> & { id?: string };

/** Every amount, as every handoff carries it: SAR as strings with two decimals. */
export interface Amount { before_vat: string; vat_rate: string; vat: string; total: string }

export interface Supplier { id: string; name_ar: string | null; name_en: string | null; cr_number: string | null; vat_number: string | null; status: string; trade_status: TradeStatus }
export type TradeStatus = 'approved' | 'provisional' | 'suspended';
export interface ProjectRef { id: string; name: string | null }

export type RequestStatus = 'draft' | 'submitted' | 'approved' | 'rejected' | 'cancelled';
export type RequestStage = RequestStatus | 'packaged' | 'ordered' | 'received';

export interface RequestLine { id: string; line_no: number; description: string; qty: string; unit: string; notes: string | null }
export interface ProcRequest {
  id: string; number: string; title: string; origin: 'site' | 'repair'; project: ProjectRef | null; building: string | null; unit_label: string | null;
  cost_code: string | null; need_by: string | null; status: RequestStatus; stage: RequestStage; version: number;
  requested_by: PersonRef | null; created_by: PersonRef | null; created_at: string; submitted_at: string | null;
  approved_by: PersonRef | null; approved_at: string | null; approval_mode: 'procurement' | 'property' | null; decision_note: string | null;
  cancel_reason: string | null; lines: RequestLine[];
  package?: { id: string; number: string } | null; order?: { id: string; number: string; status: string } | null;
  repair: { repair_id: string; handoff_id: string; handoff_status: string; outcome: string | null; wanted: string; pending_update: boolean } | null;
  notes?: string | null; files?: ProcFile[];
  can?: { edit: boolean; set_cost: boolean; submit: boolean; approve: boolean; cancel: boolean; sync_repair: boolean; history: boolean };
}

export interface ProcFile { id: string; file_id: string; kind: string; name: string | null; mime_type: string | null; added_by: PersonRef | null; added_at: string }

export interface ComparisonLine { request_line_id: string; request_id: string; request_number: string; line_no: number; description: string; qty: string; unit: string }
export interface ComparedQuote {
  quote_id: string; supplier: Supplier; version_no: number; scope_version: number; on_current_scope: boolean; vat_basis: 'exclusive' | 'inclusive';
  lead_time_days: number | null; valid_until: string | null; received_on: string; reference: string | null; exclusions: string | null;
  original_file_id: string | null; amount: Amount; adjustments_total: string; compared_before_vat: string; missing_lines: number; lowest: boolean;
  adjustments: Array<{ id: string; request_line_id: string | null; amount: string; reason: string; by: PersonRef | null; at: string; withdrawn_at: string | null; withdraw_reason: string | null }>;
  lines: Record<string, { unit_price_quoted: string | null; unit_price: string | null; amount: string | null; note: string | null }>;
}
export interface Award {
  id: string; package_id: string; scope_version: number; quote_id: string; quote_version: number; supplier: Supplier;
  status: 'recommended' | 'approved' | 'rejected' | 'void'; reason: string; single_source: boolean; single_source_reason: string | null;
  recommended_by: PersonRef | null; recommended_at: string; decided_by: PersonRef | null; decided_at: string | null; decision_note: string | null;
  void_reason: string | null; current: boolean;
}
export interface ProcPackage {
  id: string; number: string; title: string; project: ProjectRef | null; cost_code: string | null; scope_version: number;
  status: 'open' | 'ordered' | 'cancelled'; version: number; cancel_reason: string | null;
  requests: Array<{ id: string; number: string; title: string; origin: string; requested_by: PersonRef | null }>;
  quotes_count: number; award: Award | null; order: { id: string; number: string; status: string; version: number } | null;
  created_by: PersonRef | null; created_at: string;
  scopes?: Array<{ version: number; file_id: string | null; note: string | null; reason: string | null; request_ids: string[]; by: PersonRef | null; at: string }>;
  comparison?: { lines: ComparisonLine[]; quotes: ComparedQuote[] };
  quote_history?: Array<{ id: string; supplier: Supplier; version_no: number; scope_version: number; status: string; received_on: string; amount: Amount; withdraw_reason: string | null; recorded_by: PersonRef | null; recorded_at: string }>;
  awards?: Award[]; files?: ProcFile[];
  can?: { edit: boolean; quote: boolean; recommend: boolean; withdraw_award: boolean; decide_award: boolean; draft_order: boolean; cancel: boolean; history: boolean };
}

/** What blocks an order's issue, by code (labels.ts words them). */
export type Blocker = 'award_not_current' | 'funding_not_sent' | 'awaiting_finance' | 'finance_held' | 'funding_closed'
  | 'legal_not_sent' | 'awaiting_legal' | 'legal_changes_required' | 'legal_closed' | 'awaiting_file';
export interface GateHandoff { id: string; status: string; outcome: string | null; answer: Row; answered_mode: 'workspace' | 'manual' | null; receiver_on: boolean; evidence_by: PersonRef | null; evidence_date: string | null; reason: string | null }
export interface Gates {
  award: 'approved' | 'not_current'; funding: string; legal: string; exemption: { exempt: boolean; why: string; limit?: string };
  blockers: Blocker[]; ready: boolean; funding_handoff: GateHandoff | null; legal_handoff: GateHandoff | null;
}
export interface OrderLine {
  id: string; line_no: number; request_line_id: string | null; description: string; qty: string; issued_qty: string; unit: string;
  unit_price: string | null; amount: string | null; delivered: string; accepted: string; held: string; rejected: string; open: string;
}
export interface Variation {
  id: string; base_version: number; changes: Row[]; reason: string; delta_before_vat: string; priced: boolean;
  status: 'proposed' | 'approved' | 'rejected' | 'withdrawn' | 'void'; proposed_by: PersonRef | null; proposed_at: string;
  decided_by: PersonRef | null; decided_at: string | null; decision_note: string | null; applied_version: number | null;
}
export interface ProcOrder {
  id: string; number: string; status: 'draft' | 'issued' | 'cancelled'; version: number; issued_version: number | null; reissue_needed: boolean;
  receiving: 'not_delivered' | 'partly_received' | 'received' | null; package_id: string; award_id: string; supplier: Supplier; project: ProjectRef | null;
  cost_code: string | null; amount: Amount; terms_mode: 'standard' | 'custom'; deliver_by: string | null; gates: Gates;
  issued_at: string | null; issued_by: PersonRef | null; created_at: string; created_by: PersonRef | null;
  standard_terms?: { id: string; version: string; sha256: string; approved_at: string } | null;
  current_standard_terms?: { id: string; version: string; sha256: string; approved_at: string } | null;
  terms_file_id?: string | null; delivery_note?: string | null; funding_mode?: string | null; legal_mode?: string | null; issued_file_id?: string | null;
  /** False while Finance or Legal hold a request for this order that someone outside your reach sent. */
  sent_reached?: boolean;
  cancel_reason?: string | null; issued_handoff?: { id: string; status: string; outcome: string | null; answered_mode: string | null; version: number } | null;
  lines?: OrderLine[]; versions?: Array<{ version: number; reason: string | null; by: PersonRef | null; at: string; amount: Amount }>;
  variations?: Variation[];
  receipts?: Array<{ id: string; number: string; status: string; version: number; delivered_on: string; finalised_at: string | null; finance: { status: string; outcome: string | null; answered_mode: string | null } | null }>;
  files?: ProcFile[];
  can?: { edit: boolean; send: boolean; issue: boolean; revise: boolean; cancel: boolean; propose_variation: boolean; decide_variation: boolean; history: boolean };
}

export interface DeliveryOrder {
  id: string; number: string; issued_version: number; supplier: Supplier; project: ProjectRef | null; deliver_by: string | null; delivery_note: string | null;
  lines: OrderLine[]; complete: boolean; receipts: Array<{ id: string; number: string; status: string; version: number; delivered_on: string }>;
}
export interface ReceiptLine { order_line_id: string; line_no: number; description: string; unit: string; issued_qty: string; delivered: string; accepted: string; held: string; rejected: string; reason: string | null }
export interface Receipt {
  id: string; number: string; order: { id: string; number: string; supplier: Supplier; project: ProjectRef | null }; order_version: number;
  status: 'draft' | 'final' | 'void'; version: number; delivered_on: string; delivery_ref: string | null; note: string | null;
  created_by: PersonRef | null; created_at: string; finalised_by: PersonRef | null; finalised_at: string | null;
  finance: { handoff_id: string; status: string; outcome: string | null; answered_mode: string | null; version: number; receiver_on: boolean } | null;
  lines: ReceiptLine[]; files?: ProcFile[]; versions?: Array<{ version: number; reason: string | null; by: PersonRef | null; at: string; lines: ReceiptLine[] }>;
  can?: { edit: boolean; finalise: boolean; correct: boolean; history: boolean };
}

export interface HistoryEntry { id: number; at: string; by: PersonRef | null; entity: string; entity_id: string | null; action: string; details: Row; reason: string | null }

export interface ProcSettings {
  legal_exemption_limit: string | null; single_source_reason_required: boolean; order_prefix: string; request_prefix: string; package_prefix: string;
  receipt_prefix: string; default_vat_rate: string; enabled: boolean;
  switch: { reason: string | null; changed_at: string; changed_by: PersonRef | null } | null;
  standard_terms: { id: string; version: string; sha256: string; approved_at: string } | null;
  history: Array<{ at: string; by: PersonRef | null; action: string; details: Row; reason: string | null }>;
}

export interface ProcToday {
  scope: 'own' | 'team' | 'all';
  workspaces: { procurement: boolean; finance: boolean; legal: boolean };
  my_requests: Partial<Record<RequestStage, number>>;
  to_approve: { requests: number; awards: number; variations: number };
  incoming_repairs: number; repair_updates_waiting: number; ready_to_package: number;
  orders_waiting: Array<{ id: string; number: string; version: number; supplier: Supplier; blockers: Blocker[] }>;
  deliveries_open: number; held_lines: number; draft_receipts: number;
}

/** Procurement's trade details on a party (app_parties.trade). */
export interface TradeDetails {
  status: TradeStatus; status_reason?: string; categories?: string[]; lead_time_days?: number; payment_terms_days?: number;
  contact_name?: string; contact_phone?: string; notes?: string;
}

const client = () => { if (!supabase) throw new Error('Supabase is not configured'); return supabase; };
async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await client().rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** A request key for an add that a dropped connection may repeat: pass the same key again when retrying. */
export function procRequestKey(): string {
  return `proc-${crypto.randomUUID()}`;
}

export interface ProcApi {
  today: () => Promise<ProcToday>;
  settings: () => Promise<ProcSettings>;
  saveSettings: (s: Row) => Promise<ProcSettings>;
  projects: (query: string) => Promise<ProjectRef[]>;
  requests: (filters: Row) => Promise<{ requests: ProcRequest[]; incoming: Row[]; can: { create: boolean; take_repairs: boolean; on: boolean } }>;
  request: (id: string) => Promise<ProcRequest>;
  requestAction: (action: 'save' | 'submit' | 'approve' | 'reject' | 'cancel' | 'take_repair' | 'refuse_repair' | 'sync_repair', payload: Row) => Promise<Row>;
  packages: (filters: Row) => Promise<{ packages: ProcPackage[]; ready_requests: ProcRequest[]; can: { create: boolean; on: boolean } }>;
  package: (id: string) => Promise<ProcPackage>;
  packageAction: (action: 'save' | 'cancel' | 'quote_save' | 'quote_withdraw' | 'adjust' | 'recommend' | 'award_decide' | 'award_withdraw', payload: Row) => Promise<ProcPackage>;
  approvals: () => Promise<{ requests: ProcRequest[]; awards: Array<Award & { package: ProcPackage; comparison: ProcPackage['comparison']; mine: boolean }>;
    variations: Array<Row & { id: string; order: ProcOrder; mine: boolean }>; can: { requests: boolean; awards: boolean; on: boolean } }>;
  orders: (filters: Row) => Promise<{ orders: ProcOrder[]; can: { issue: boolean; on: boolean } }>;
  order: (id: string) => Promise<ProcOrder>;
  orderAction: (action: 'draft' | 'update' | 'revise' | 'send' | 'issue' | 'cancel' | 'variation_propose' | 'variation_decide', payload: Row) => Promise<ProcOrder>;
  deliveries: (filters: Row) => Promise<{ orders: DeliveryOrder[]; can: { receive: boolean; correct: boolean; on: boolean } }>;
  receipt: (id: string) => Promise<Receipt>;
  receiptAction: (action: 'save' | 'finalise' | 'correct' | 'discard', payload: Row) => Promise<Receipt>;
  fileAction: (action: 'attach' | 'remove', payload: Row) => Promise<ProcFile[]>;
  history: (entity: string, id: string) => Promise<HistoryEntry[]>;
  saveTrade: (partyId: string, version: number, trade: TradeDetails) => Promise<Row>;
  /** The shared list of outside parties (docs/shared-groundwork.md), through its own functions. */
  parties: (search: string | null) => Promise<{ parties: Party[]; can: { create: boolean; trade: boolean; bank: boolean } }>;
  party: (id: string) => Promise<PartyDetail>;
  saveParty: (id: string | null, version: number | null, fields: PartyFields, requestKey: string | null) => Promise<PartyDetail & { repeated: boolean; similar: SimilarParty[] }>;
  /** A handoff Procurement sent, and outside evidence for it while the receiving workspace is off. */
  handoff: (id: string) => Promise<Handoff & { events: HandoffEvent[] }>;
  recordEvidence: (id: string, date: string, note: string, fileId: string | null) => Promise<Handoff>;
  /** Uploads a document or photo and returns its file id. */
  upload: (file: File) => Promise<string>;
  openFile: (fileId: string) => Promise<void>;
}

export const supabaseProcApi: ProcApi = {
  today: () => call('app_proc_today'),
  settings: () => call('app_proc_settings'),
  saveSettings: (s) => call('app_proc_settings_save', { p_settings: s }),
  projects: (query) => call('app_proc_projects', { p_query: query }),
  requests: (filters) => call('app_proc_requests', { p_filters: filters }),
  request: (id) => call('app_proc_request', { p_id: id }),
  requestAction: (action, payload) => call('app_proc_request_action', { p_action: action, p_payload: payload }),
  packages: (filters) => call('app_proc_packages', { p_filters: filters }),
  package: (id) => call('app_proc_package', { p_id: id }),
  packageAction: (action, payload) => call('app_proc_package_action', { p_action: action, p_payload: payload }),
  approvals: () => call('app_proc_approvals'),
  orders: (filters) => call('app_proc_orders', { p_filters: filters }),
  order: (id) => call('app_proc_order', { p_id: id }),
  orderAction: (action, payload) => call('app_proc_order_action', { p_action: action, p_payload: payload }),
  deliveries: (filters) => call('app_proc_deliveries', { p_filters: filters }),
  receipt: (id) => call('app_proc_receipt', { p_id: id }),
  receiptAction: (action, payload) => call('app_proc_receipt_action', { p_action: action, p_payload: payload }),
  fileAction: (action, payload) => call('app_proc_file_action', { p_action: action, p_payload: payload }),
  history: (entity, id) => call('app_proc_history', { p_entity: entity, p_id: id }),
  saveTrade: (partyId, version, trade) => call('app_proc_supplier_trade_save', { p_party: partyId, p_version: version, p_trade: trade }),
  parties: (search) => partiesApi.list(search, false, 300),
  party: (id) => partiesApi.get(id),
  saveParty: (id, version, fields, requestKey) => partiesApi.save(id, version, fields, requestKey),
  handoff: (id) => handoffsApi.get(id),
  recordEvidence: (id, date, note, fileId) => handoffsApi.recordEvidence(id, date, note, fileId),
  upload: async (file) => (await uploadFile(file, {})).id,
  openFile: async (fileId) => { window.open((await signDownloadUrl(fileId)).url, '_blank', 'noopener'); },
};
export const ProcApiContext = createContext<ProcApi>(supabaseProcApi);

/** The trade details of a party as Procurement reads them: unknown or missing values become the defaults. */
export function tradeOf(trade: Record<string, unknown> | null | undefined): TradeDetails {
  const t = trade ?? {};
  const status = t.status === 'approved' || t.status === 'suspended' ? t.status : 'provisional';
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined);
  return {
    status,
    status_reason: str(t.status_reason),
    categories: Array.isArray(t.categories) ? t.categories.filter((c): c is string => typeof c === 'string') : [],
    lead_time_days: num(t.lead_time_days),
    payment_terms_days: num(t.payment_terms_days),
    contact_name: str(t.contact_name),
    contact_phone: str(t.contact_phone),
    notes: str(t.notes),
  };
}

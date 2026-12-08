/**
 * Property management (docs/property-management.md). The database keeps every fact,
 * works out every state and adds up every amount (migrations 20261103100000-100500);
 * this module is the typed door to its functions and never computes money. Local QA
 * injects a stand-in through PmApiContext.
 */
import { createContext } from 'react';
import { signDownloadUrl, uploadFile } from '@/lib/files/client';
import { supabase } from '@/lib/supabase';
import { handoffsApi, type Handoff, type HandoffEvent, type HandoffStatus } from '@/lib/handoffs/api';
import { partiesApi, type Party } from '@/lib/parties/api';

/** Rows come back as the database built them; screens read the fields they show. */
export type Row = Record<string, unknown> & { id?: string };
export interface Person { id: string; name: string | null; name_en?: string | null }

export type Occupancy = 'vacant' | 'occupied' | 'unknown';
export type LeaseState = 'none' | 'draft' | 'pending' | 'active' | 'ended';
export type Readiness = 'inspection_required' | 'repair' | 'cleaning' | 'ready' | 'blocked';
export type Marketing = 'not_authorised' | 'approved' | 'published' | 'paused' | 'withdrawn';
export type KeysWith = 'office' | 'tenant' | 'owner' | 'unknown';

export interface Unit extends Row {
  id: string;
  label: string;
  unit_number: string | null;
  floor: string | null;
  area: number | null;
  bedrooms: number | null;
  unit_type: string | null;
  building: { id: string; name: string | null; name_en: string | null; number: string | null } | null;
  project: { id: string; name: string | null } | null;
  inventory: { id: string; code: string | null; sales_status: string | null } | null;
  occupancy: Occupancy;
  lease_state: LeaseState;
  readiness: Readiness;
  marketing: Marketing;
  keys_with: KeysWith;
  manager: Person | null;
  owners: Array<{ ownership_id: string; party_id: string; name: string | null; share: number; since: string; until: string | null }>;
  agreement: { id: string; number: string; terms: Row | null } | null;
  alerts: string[];
  version: number;
}
export interface UnitDetail extends Unit {
  ownership_history: Row[];
  agreements: Row[];
  blockers: { ready: string[]; approve: string[]; publish: string[] };
  files: Row[];
  can: Record<string, boolean>;
}
export interface Portfolio {
  total: number;
  units: Unit[];
  counts: Record<'occupancy' | 'readiness' | 'marketing' | 'lease_state', Record<string, number>> & { total: number };
  buildings: Row[];
  can: Record<string, boolean>;
}

/** A likely duplicate of a new building or unit (app_pm_property_matches); one the person may not open is counted, not named. */
export interface PropertyMatch {
  kind: 'building' | 'unit';
  why: 'building_number' | 'name_district' | 'unit_number' | 'unit_name';
  visible: boolean;
  id?: string;
  name?: string | null;
  name_en?: string | null;
  number?: string | null;
  city?: string | null;
  district?: string | null;
  label?: string | null;
  unit_number?: string | null;
  building?: { id: string; name: string | null; name_en: string | null; number: string | null } | null;
}
/** Who will be in charge of a unit and who sees every unit (app_pm_unit_viewers). */
export interface UnitViewers {
  manager: Person | null;
  from_building: boolean;
  people: Array<Person & { system_owner: boolean }>;
  /** The workspace's default role shows every unit: the whole company sees it. */
  everyone: boolean;
  /** Whether the person saving sees every unit, so will still see this one. */
  you_see: boolean;
}
/** The buyer on a sold developer's unit (app_pm_sold_buyer), named only to someone who sees that client in Sales. */
export interface SoldBuyer {
  found: boolean;
  visible?: boolean;
  client?: { id: string; name: string | null; phone: string | null };
  sold_on?: string | null;
  /** The day the buyer's share starts unless changed: the sale day in Riyadh, else today. */
  from?: string;
  party?: { id: string; name: string | null } | null;
  /** Someone already in People with the buyer's phone: the user says whether it is the buyer. */
  phone_match?: { id: string; name: string | null; linked_elsewhere: boolean } | null;
  /** Owners recorded from the sale day, whose shares can end the day before. */
  owners?: Array<{ ownership_id: string; name: string | null; share: number; since: string; until: string | null }>;
  free_share?: number;
  owner?: boolean;
  can?: { add: boolean };
}

/**
 * A handoff as a repair or an agreement lists it (part 2 of the November 2026 fixes). Whoever may
 * not see the handoff itself (its type's keys at the role's scope) gets its state and, for a
 * repair, only the request and order numbers of the answer.
 */
export interface PmHandoff {
  id: string;
  type?: string;
  status: HandoffStatus;
  outcome: string | null;
  answer: Row;
  answered_mode: 'workspace' | 'manual' | null;
  source_version: number;
  opened_at: string;
  opened_by: Person | null;
  evidence_date: string | null;
  evidence_by: Person | null;
  reason: string | null;
  /** The reader may open the handoff itself (handoffsApi.get): its evidence form, history and files. */
  visible: boolean;
  /** A repair's: it still holds the repair (waiting, or answered and not cancelled by the receiver; R21-B-2). */
  live?: boolean;
  /** A repair's: the receiver cancelled the request or bill it made from it. */
  receiver_cancelled?: boolean;
  /** A repair's: Procurement ordered it or Finance approved its bill, so the repair stays and is completed (R24-U-2). */
  committed?: boolean;
  /** An agreement review's: the agreement's version it was sent with (each send is the handoff's next version). */
  agreement_version?: number;
}

/** A repair's way out of Property Management: Procurement or Finance, the warranty, or the tenant. */
export interface RepairRouting {
  cost_bearer: string | null;
  handoffs: PmHandoff[];
  warranty: Array<Row & { id: string; status: 'open' | 'accepted' | 'refused' | 'closed'; against: 'contractor' | 'developer' | 'supplier' }>;
  /** Only while rent is on and the reader sees rent or manages finance. */
  tenant_charge: { id: string; amount: number; allocated: number; due_on: string } | null;
  receiver_on: { procurement: boolean; finance: boolean };
  can: { route: boolean; warranty: boolean; charge: boolean };
}

/** An agreement's reviews by Legal, newest first. */
export interface AgreementReview {
  version: number;
  handoffs: PmHandoff[];
  /** Why activation waits for Legal, for this reader; null when it does not. */
  hold: 'open' | 'refused' | 'stale' | 'changes_required' | 'recorder' | null;
  /** The latest live review covers the agreement's version and terms: nothing to send again. */
  current: boolean;
  receiver_on: boolean;
  can: { send: boolean };
}

const client = () => { if (!supabase) throw new Error('Supabase is not configured'); return supabase; };
async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await client().rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** A request key for writes a dropped connection may repeat (receipts, Ejar steps, building and unit saves). */
export function requestKey(): string {
  return `pm-${crypto.randomUUID()}`;
}

/** What can be done to a contract request (app_pm_contract_request_action). */
export type ContractRequestAction = 'create' | 'edit' | 'send' | 'withdraw' | 'sign' | 'decline' | 'approve' | 'start' | 'start_step';

export interface PmApi {
  today: () => Promise<Row>;
  settings: () => Promise<Row>;
  saveSettings: (s: Row) => Promise<Row>;
  portfolio: (filters: Row, offset?: number) => Promise<Portfolio>;
  unit: (id: string) => Promise<UnitDetail>;
  property: (action: string, payload: Row) => Promise<Row>;
  staff: () => Promise<Person[]>;
  inventorySearch: (q: string) => Promise<Row[]>;
  /** Likely duplicates to show before a new building or unit in no inventory is saved. */
  propertyMatches: (kind: 'building' | 'unit', fields: Row) => Promise<PropertyMatch[]>;
  unitViewers: (building: string | null, manager: string | null) => Promise<UnitViewers>;
  soldBuyer: (inventoryUnit: string) => Promise<SoldBuyer>;
  /** The people a repair can be assigned to: property staff who can open Today. */
  assignees: () => Promise<Person[]>;
  /** Finance's list of repairs with an approved, owner-paid quote not yet billed in full. */
  repairsToBill: () => Promise<Row[]>;
  /** Posted bills still owed on a cancelled repair, for Finance to correct. */
  cancelledRepairBills: () => Promise<Row[]>;
  /** Corrects a posted, unpaid bill on a cancelled repair: its entry is reversed and it is marked corrected (R13-B-1). */
  billCorrect: (bill: string, note: string) => Promise<Row>;
  parties: (filters: Row, offset?: number) => Promise<{ total: number; parties: Row[]; can: Record<string, boolean> }>;
  party: (id: string) => Promise<Row>;
  partyAction: (action: string, payload: Row) => Promise<Row>;
  clientSearch: (q: string) => Promise<Row[]>;
  portalLink: (party: string, user: string, audiences: string[]) => Promise<Row>;
  portalUnlink: (party: string, reason: string) => Promise<Row>;
  agreements: (filters: Row) => Promise<{ agreements: Row[]; can: Record<string, boolean> }>;
  agreement: (id: string) => Promise<Row>;
  agreementAction: (action: string, payload: Row) => Promise<Row>;
  history: (entity: string, id: string) => Promise<Row[]>;
  leasing: (filters: Row) => Promise<{ enquiries: Row[]; viewings: Row[]; applications: Row[]; leases: Row[]; can: Record<string, boolean> }>;
  lease: (id: string) => Promise<Row>;
  leasingAction: (action: string, payload: Row) => Promise<Row>;
  inspection: (id: string) => Promise<Row>;
  inspectionAction: (action: string, payload: Row) => Promise<Row>;
  templates: () => Promise<Row[]>;
  importPreview: (name: string, rows: Row[]) => Promise<Row>;
  importApply: (id: string) => Promise<Row>;
  importRevert: (id: string) => Promise<Row>;
  imports: () => Promise<Row[]>;
  rent: (filters: Row) => Promise<Row>;
  reminders: () => Promise<Row>;
  rentAction: (action: string, payload: Row) => Promise<Row>;
  /** A cancelled lease's paid due: refunded to the tenant or kept for the owner, with a note (app_pm_due_refund_decide,
   * pm.finance.manage). «refunded» also sends the amount, the day the tenant was paid, the transfer reference and, when VAT
   * goes back, the credit note (20261208910000). Optional: a preview without it says the decision is not available here. */
  refundDecide?: (payload: { id: string; decision: string; note: string; amount?: string; paid_on?: string; reference?: string; credit_note?: string }) => Promise<Row>;
  /** What «refunded» does with all of a flagged due's paid money: { paid, fee, vat, total, rent_vat, owners: [{ party_id, name,
   * rent, fee }] } (app_pm_due_fee_back, pm.rent.view). Optional: a preview without it leaves the lines out. */
  refundFeeBack?: (id: string) => Promise<Row>;
  /** Daily money (docs/pm-daily-money.md): Today's money figures and cards, read only. */
  todayMoney: () => Promise<Row>;
  /** Each visible lease's account: late since, this month, next due, last payment, open promise. */
  rentAccounts: (lease?: string) => Promise<Row>;
  /** A lease's promises and logged contacts, newest first. */
  rentFollowups: (lease: string) => Promise<Row>;
  /** Logs one contact with a tenant (no message is sent). */
  rentContactLog: (payload: Row) => Promise<Row>;
  /** A verified receipt's facts for the tenant receipt document. */
  rentReceiptDocument: (receipt: string) => Promise<Row>;
  finance: (filters: Row) => Promise<Row>;
  financeAction: (action: string, payload: Row) => Promise<Row>;
  ownerStatement: (owner: string, from: string, to: string) => Promise<Row>;
  reconcile: () => Promise<Row>;
  maintenance: (filters: Row) => Promise<Row>;
  request: (id: string) => Promise<Row>;
  maintenanceAction: (action: string, payload: Row) => Promise<Row>;
  deposits: () => Promise<Row[]>;
  depositAction: (action: string, payload: Row) => Promise<Row>;
  ejar: () => Promise<Row>;
  ejarAction: (action: string, payload: Row) => Promise<Row>;
  portal: () => Promise<Row>;
  portalAction: (action: string, payload: Row) => Promise<Row>;
  /** The files the signed-in person's open portals show, each with the row it hangs on. */
  portalFiles: () => Promise<Row[]>;
  /** Part 2: a repair goes to Procurement (send_buying) or Finance (send_cost) by who pays; withdraw takes it back. */
  routeAction: (action: 'send_buying' | 'send_cost' | 'withdraw', payload: Row) => Promise<Row>;
  routing: (requestId: string) => Promise<RepairRouting>;
  warrantyAction: (action: 'open' | 'answer' | 'close', payload: Row) => Promise<Row>;
  /** Links a contractor to its party on the shared supplier list, or unlinks it (null). */
  contractorLink: (party: string, shared: string | null) => Promise<Row>;
  /** The shared supplier list, for whoever may read it. */
  sharedParties: (search: string) => Promise<Party[]>;
  agreementReview: (agreementId: string) => Promise<AgreementReview>;
  agreementReviewAction: (action: 'send' | 'withdraw', payload: Row) => Promise<Row>;
  /** Contract requests for an owner not yet in the system (20261205140000); `ready: 'me'` lists the approved ones whose management the person starts. */
  contractRequests: (filters: Row) => Promise<{ requests: Row[]; can: Record<string, boolean> }>;
  contractRequest: (id: string) => Promise<Row>;
  contractRequestAction: (action: ContractRequestAction, payload: Row) => Promise<Row>;
  /** The handoff itself and its history, for a reader who may see it. */
  handoff: (id: string) => Promise<Handoff & { events: HandoffEvent[] }>;
  /** Dated evidence while the receiving workspace is off, by a colleague of the sender. */
  recordEvidence: (id: string, date: string, note: string, fileId: string | null) => Promise<Row>;
  /** Uploads a photo or document and returns its file id. */
  upload: (file: File) => Promise<string>;
  openFile: (fileId: string) => Promise<void>;
}

export const supabasePmApi: PmApi = {
  today: () => call('app_pm_today'),
  settings: () => call('app_pm_settings'),
  saveSettings: (s) => call('app_pm_settings_save', { p_settings: s }),
  portfolio: (filters, offset = 0) => call('app_pm_portfolio', { p_filters: filters, p_limit: 200, p_offset: offset }),
  unit: (id) => call('app_pm_unit', { p_id: id }),
  property: (action, payload) => call('app_pm_property_action', { p_action: action, p_payload: payload }),
  staff: () => call('app_pm_staff'),
  inventorySearch: (q) => call('app_pm_inventory_search', { p_query: q }),
  propertyMatches: (kind, fields) => call('app_pm_property_matches', { p_kind: kind, p_fields: fields }),
  unitViewers: (building, manager) => call('app_pm_unit_viewers', { p_building: building, p_manager: manager }),
  soldBuyer: (inventoryUnit) => call('app_pm_sold_buyer', { p_inventory_unit: inventoryUnit }),
  assignees: () => call('app_pm_assignees'),
  repairsToBill: () => call('app_pm_repairs_to_bill'),
  cancelledRepairBills: () => call('app_pm_cancelled_repair_bills'),
  billCorrect: (bill, note) => call('app_pm_bill_correct', { p_bill: bill, p_note: note }),
  parties: (filters, offset = 0) => call('app_pm_parties', { p_filters: filters, p_limit: 200, p_offset: offset }),
  party: (id) => call('app_pm_party', { p_id: id }),
  partyAction: (action, payload) => call('app_pm_party_action', { p_action: action, p_payload: payload }),
  clientSearch: (q) => call('app_pm_client_search', { p_query: q }),
  portalLink: (party, user, audiences) => call('app_pm_portal_link', { p_party: party, p_user: user, p_audiences: audiences }),
  portalUnlink: (party, reason) => call('app_pm_portal_unlink', { p_party: party, p_reason: reason }),
  agreements: (filters) => call('app_pm_agreements', { p_filters: filters }),
  agreement: (id) => call('app_pm_agreement', { p_id: id }),
  agreementAction: (action, payload) => call('app_pm_agreement_action', { p_action: action, p_payload: payload }),
  history: (entity, id) => call('app_pm_history', { p_entity: entity, p_id: id, p_limit: 100 }),
  leasing: (filters) => call('app_pm_leasing', { p_filters: filters }),
  lease: (id) => call('app_pm_lease', { p_id: id }),
  leasingAction: (action, payload) => call('app_pm_leasing_action', { p_action: action, p_payload: payload }),
  inspection: (id) => call('app_pm_inspection', { p_id: id }),
  inspectionAction: (action, payload) => call('app_pm_inspection_action', { p_action: action, p_payload: payload }),
  templates: () => call('app_pm_inspection_templates'),
  importPreview: (name, rows) => call('app_pm_import_preview', { p_source_name: name, p_rows: rows }),
  importApply: (id) => call('app_pm_import_apply', { p_id: id }),
  importRevert: (id) => call('app_pm_import_revert', { p_id: id }),
  imports: () => call('app_pm_imports'),
  rent: (filters) => call('app_pm_rent', { p_filters: filters }),
  reminders: () => call('app_pm_reminders'),
  rentAction: (action, payload) => call('app_pm_rent_action', { p_action: action, p_payload: payload }),
  refundDecide: (payload) => call('app_pm_due_refund_decide', { p_payload: payload }),
  refundFeeBack: (id) => call('app_pm_due_fee_back', { p_due: id }),
  todayMoney: () => call('app_pm_today_money'),
  rentAccounts: (lease) => call('app_pm_rent_accounts', lease ? { p_lease: lease } : {}),
  rentFollowups: (lease) => call('app_pm_rent_followups', { p_lease: lease }),
  rentContactLog: (payload) => call('app_pm_rent_contact_log', { p_payload: payload }),
  rentReceiptDocument: (receipt) => call('app_pm_rent_receipt_document', { p_receipt: receipt }),
  finance: (filters) => call('app_pm_finance', { p_filters: filters }),
  financeAction: (action, payload) => call('app_pm_finance_action', { p_action: action, p_payload: payload }),
  ownerStatement: (owner, from, to) => call('app_pm_owner_statement', { p_owner: owner, p_from: from, p_to: to }),
  reconcile: () => call('app_pm_reconcile'),
  maintenance: (filters) => call('app_pm_maintenance', { p_filters: filters }),
  request: (id) => call('app_pm_request', { p_id: id }),
  maintenanceAction: (action, payload) => call('app_pm_maintenance_action', { p_action: action, p_payload: payload }),
  deposits: () => call('app_pm_deposits'),
  depositAction: (action, payload) => call('app_pm_deposit_action', { p_action: action, p_payload: payload }),
  ejar: () => call('app_pm_ejar'),
  ejarAction: (action, payload) => call('app_pm_ejar_action', { p_action: action, p_payload: payload }),
  portal: () => call('app_pm_portal'),
  portalAction: (action, payload) => call('app_pm_portal_action', { p_action: action, p_payload: payload }),
  portalFiles: () => call('app_pm_portal_files'),
  routeAction: (action, payload) => call('app_pm_route_action', { p_action: action, p_payload: payload }),
  routing: (requestId) => call('app_pm_request_routing', { p_id: requestId }),
  warrantyAction: (action, payload) => call('app_pm_warranty_action', { p_action: action, p_payload: payload }),
  contractorLink: (party, shared) => call('app_pm_contractor_link', { p_party: party, p_shared: shared }),
  sharedParties: async (search) => (await partiesApi.list(search || null, false, 50)).parties,
  agreementReview: (agreementId) => call('app_pm_agreement_review', { p_id: agreementId }),
  agreementReviewAction: (action, payload) => call('app_pm_agreement_review_action', { p_action: action, p_payload: payload }),
  contractRequests: (filters) => call('app_pm_contract_requests', { p_filters: filters }),
  contractRequest: (id) => call('app_pm_contract_request', { p_id: id }),
  contractRequestAction: (action, payload) => call('app_pm_contract_request_action', { p_action: action, p_payload: payload }),
  handoff: (id) => handoffsApi.get(id),
  recordEvidence: async (id, date, note, fileId) => handoffsApi.recordEvidence(id, date, note, fileId) as unknown as Row,
  // A property paper (lease, deed, ID, proxy) is marked at upload, so File AI never queues it
  // (20261201100000_file_ai_skips_pm_papers.sql).
  upload: async (file) => (await uploadFile(file, { origin: 'property_management' })).id,
  openFile: async (fileId) => { window.open((await signDownloadUrl(fileId)).url, '_blank', 'noopener'); },
};
export const PmApiContext = createContext<PmApi>(supabasePmApi);

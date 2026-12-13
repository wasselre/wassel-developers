/**
 * Brokers, registrations and commissions (docs/sales/brokers-and-collections.md).
 * The database keeps the facts and decides access (migration 20261102200000); this
 * module is the typed door to its RPCs and the labels. Local QA injects a stand-in
 * through BrokersApiContext.
 */
import { createContext } from 'react';
import { supabase } from '@/lib/supabase';
import type { DealRow } from '@/lib/deals/deals';

export type BrokerStatus = 'active' | 'suspended' | 'inactive';
export const BROKER_STATUSES: BrokerStatus[] = ['active', 'suspended', 'inactive'];
export const BROKER_STATUS_LABEL: Record<BrokerStatus, [string, string]> = {
  active: ['نشط', 'Active'],
  suspended: ['موقوف', 'Suspended'],
  inactive: ['غير نشط', 'Inactive'],
};

export interface Broker {
  id: string;
  name: string;
  company: string | null;
  phone: string;
  fal_licence: string | null;
  status: BrokerStatus;
  /** NULL follows the workspace's default commission. */
  commission_percent: number | string | null;
  version: number;
  updated_at: string;
  live_registrations: number;
}
/** When a commission may be paid: once the reservation is confirmed, or once the title transfer is recorded. */
export type CommissionDue = 'confirmation' | 'title_transfer';
export interface BrokerRules {
  registration_valid_days: number; multiple_brokers: boolean; default_commission_percent: number;
  /** Absent where the database does not have the setting yet: the screen then does not offer it. */
  commission_due?: CommissionDue;
  /** Unpaid commissions waiting for each moment; only for whoever may change the rules. */
  unpaid?: Record<CommissionDue, number>;
  /** After a save: how many unpaid commissions took the new moment. */
  applied?: number;
}
/** What a save sends. `apply_to_unpaid` absent means no. */
export type BrokerRulesSave = Omit<BrokerRules, 'unpaid' | 'applied'> & { apply_to_unpaid?: boolean };
export interface BrokerDirectory { rules: BrokerRules; brokers: Broker[] }
export interface BrokerInput {
  id?: string; name: string; company: string; phone: string; fal_licence: string; status: BrokerStatus;
  commission_percent: string; expected_version?: number;
}

export type RegistrationState = 'active' | 'expired' | 'ended';
export const REGISTRATION_STATES: RegistrationState[] = ['active', 'expired', 'ended'];
export const REGISTRATION_STATE_LABEL: Record<RegistrationState, [string, string]> = {
  active: ['سارٍ', 'Active'],
  expired: ['انتهت مدته', 'Expired'],
  ended: ['أُنهي', 'Ended'],
};
export interface Registration {
  id: string;
  state: RegistrationState;
  registered_at: string;
  expires_at: string;
  note: string | null;
  ended_at: string | null;
  end_reason: string | null;
  broker: { id: string; name: string; company: string | null };
  client: { id: string | null; name: string | null; phone: string | null };
  project: { id: string | null; name: string | null };
  commission_status: CommissionStatus | null;
}
export interface RegistrationList {
  total: number;
  registrations: Registration[];
  rules: BrokerRules;
  brokers: Array<{ id: string; name: string; company: string | null }>;
  projects: Array<{ id: string; name: string | null }>;
  can_manage: boolean;
}
export interface RegistrationFilters { broker: string; project: string; state: '' | RegistrationState }
export interface ClientHit { id: string; name: string | null; phone: string | null }

export type CommissionStatus = 'pending' | 'approved' | 'paid' | 'cancelled';
export const COMMISSION_STATUSES: CommissionStatus[] = ['pending', 'approved', 'paid', 'cancelled'];
export const COMMISSION_STATUS_LABEL: Record<CommissionStatus, [string, string]> = {
  pending: ['بانتظار الاعتماد', 'Pending'],
  approved: ['معتمدة', 'Approved'],
  paid: ['مصروفة', 'Paid'],
  cancelled: ['ملغاة', 'Cancelled'],
};
export interface Commission {
  id: string;
  status: CommissionStatus;
  created_at: string;
  reservation_id: string;
  deal_value: number | string;
  percent: number | string;
  amount: number | string;
  approved_at: string | null;
  paid_at: string | null;
  paid_on: string | null;
  payment_reference: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  reservation_status: string | null;
  reservation_number: string | null;
  broker: { id: string; name: string; company: string | null };
  client: { id: string | null; name: string | null };
  project: { id: string | null; name: string | null };
  unit: { id: string | null; number: string | null };
  /** The basis review (migration 20261103400200): approving waits for it. */
  basis_reviewed_at?: string | null;
  basis_reviewed_by?: string | null;
  basis_review?: { reason?: string | null; corrected?: boolean } | null;
  original_deal_value?: number | string | null;
  original_percent?: number | string | null;
  approved_by?: string | null;
  paid_by?: string | null;
  /** A paid commission whose deal was cancelled waits for a decision. */
  recovery_status?: 'none' | 'needed' | 'resolved';
  recovery_outcome?: 'recover_from_broker' | 'keep_paid' | null;
  recovery_note?: string | null;
  recovery_reviewed_at?: string | null;
  recovery_reviewed_by?: string | null;
  /** The moment it may be paid, kept when it was created. `is_due` false: the deal has not reached it. */
  due_rule?: CommissionDue;
  is_due?: boolean;
  /** The file that shows the payment, when there is no reference (or beside it). */
  payment_receipt_file_id?: string | null;
  /** The deal's own facts, for its stage as the Deals page says it. */
  deal?: Pick<DealRow, 'status' | 'payment_method' | 'refund_status' | 'handover' | 'financing' | 'transfer'> | null;
}
export interface CommissionList {
  totals: Record<CommissionStatus, { count: number; amount: number | string }>;
  projects: Array<{ id: string; name: string | null }>;
  brokers: Array<{ id: string; name: string }>;
  commissions: Commission[];
  /** How many paid commissions on cancelled deals wait for a decision. */
  recovery_needed?: number;
}
export interface CommissionFilters { status: '' | CommissionStatus | 'recovery'; project: string; broker: string }
export type CommissionAction = 'approve' | 'pay' | 'cancel';

/** The reason the database stores when the reservation itself closes the commission. */
export function cancelReasonText(reason: string | null, isAr: boolean): string {
  if (reason === 'reservation_cancelled') return isAr ? 'أُلغي الحجز' : 'The reservation was cancelled';
  if (reason === 'reservation_expired') return isAr ? 'انتهى الحجز' : 'The reservation expired';
  return reason ?? '';
}

const client = () => { if (!supabase) throw new Error('Supabase is not configured'); return supabase; };
async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await client().rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** The database calls; local QA injects an in-memory stand-in. */
export interface BrokersApi {
  directory: () => Promise<BrokerDirectory>;
  saveBroker: (input: BrokerInput) => Promise<void>;
  registrations: (f: RegistrationFilters, offset?: number) => Promise<RegistrationList>;
  searchClients: (query: string) => Promise<ClientHit[]>;
  register: (input: { broker_id: string; client_id: string; project_id: string; note: string }) => Promise<void>;
  endRegistration: (id: string, reason: string) => Promise<void>;
  rules: () => Promise<BrokerRules>;
  saveRules: (rules: BrokerRulesSave) => Promise<BrokerRules>;
  commissions: (f: CommissionFilters) => Promise<CommissionList>;
  commissionAction: (action: CommissionAction, id: string, payload?: Record<string, unknown>) => Promise<void>;
  /** Keeps a payment receipt as the person's own file; paying puts it on the commission. */
  uploadReceipt: (file: File) => Promise<string>;
  openReceipt: (fileId: string) => Promise<void>;
}
const blank = (v: string) => v || null;
export const supabaseBrokersApi: BrokersApi = {
  directory: () => call('app_broker_directory'),
  saveBroker: async (input) => { await call('app_broker_action', { p_action: 'broker_save', p_payload: input }); },
  registrations: (f, offset = 0) => call('app_broker_registration_list', { p_broker: blank(f.broker), p_project: blank(f.project), p_state: blank(f.state), p_limit: 200, p_offset: offset }),
  searchClients: (query) => call('app_broker_client_search', { p_query: query }),
  register: async (input) => { await call('app_broker_action', { p_action: 'registration_save', p_payload: input }); },
  endRegistration: async (id, reason) => { await call('app_broker_action', { p_action: 'registration_end', p_payload: { id, reason } }); },
  rules: () => call('app_broker_rules'),
  saveRules: (rules) => call('app_broker_action', { p_action: 'rules_save', p_payload: rules }),
  commissions: (f) => call('app_commission_list', { p_status: blank(f.status), p_project: blank(f.project), p_broker: blank(f.broker) }),
  commissionAction: async (action, id, payload = {}) => { await call('app_commission_action', { p_action: action, p_id: id, p_payload: payload }); },
  // Never uploaded onto the reservation: people who see a deal do not all see its commission.
  uploadReceipt: async (file) => (await (await import('@/lib/files/client')).uploadFile(file, {})).id,
  openReceipt: async (fileId) => { window.open((await (await import('@/lib/files/client')).signDownloadUrl(fileId)).url, '_blank', 'noopener'); },
};
export const BrokersApiContext = createContext<BrokersApi>(supabaseBrokersApi);

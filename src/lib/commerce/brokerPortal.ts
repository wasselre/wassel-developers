/**
 * The broker portal's staff side, registration review and commission review
 * (docs/sales/broker-portal.md, docs/sales/brokers-and-collections.md; migrations
 * 20261103400100-400200). The database keeps the facts and decides access; this module is the
 * typed door to its functions and the labels. Local QA injects a stand-in through ReviewApiContext.
 */
import { createContext } from 'react';
import { supabase } from '@/lib/supabase';
import type { BrokerRules } from './brokers';

export interface PortalCan { links: boolean; mandates: boolean; files: boolean }
export interface PortalBrokerRow {
  id: string; name: string; company: string | null; status: 'active' | 'suspended' | 'inactive';
  live_links: number; live_mandates: number; last_opened_at: string | null; pending_requests: number;
}
export interface PortalOverview { can: PortalCan; brokers: PortalBrokerRow[]; projects: Array<{ id: string; name: string | null }> }

export type LinkState = 'live' | 'revoked' | 'expired';
export interface PortalLink {
  id: string; hint: string; label: string | null; created_at: string; expires_at: string; revoked_at: string | null; revoke_reason: string | null;
  last_opened_at: string | null; open_count: number; state: LinkState; created_by: string | null;
}
export type MandateStatus = 'active' | 'replaced' | 'revoked';
export interface Mandate {
  id: string; project: { id: string; name: string | null }; starts_on: string; ends_on: string; show_prices: boolean; prices_valid_until: string | null;
  note: string | null; status: MandateStatus; live: boolean; granted_at: string; granted_by: string | null; ended_at: string | null; end_reason: string | null;
}
export type PortalEventKind = 'opened' | 'project_viewed' | 'library_viewed' | 'file_downloaded' | 'message_made' | 'unit_link_made' | 'send_refused' | 'registration_requested' | 'refused';
export interface PortalEvent { at: string; event: PortalEventKind; project: string | null; unit: string | null; file: string | null; link_hint: string | null }
export interface PortalBrokerDetail { can: PortalCan; links: PortalLink[]; mandates: Mandate[]; events: PortalEvent[] }

export type FileSection = 'photos' | 'videos' | 'documents' | 'plans' | 'library';
export const FILE_SECTIONS: FileSection[] = ['photos', 'videos', 'documents', 'plans', 'library'];
export const FILE_SECTION_LABEL: Record<FileSection, [string, string]> = {
  photos: ['الصور', 'Photos'], videos: ['الفيديوهات', 'Videos'], documents: ['المستندات', 'Documents'], plans: ['المخططات', 'Plans'], library: ['المكتبة التسويقية', 'Marketing library'],
};
export interface BrokerFileRow {
  id: string; name: string; kind: string; mime_type: string | null; size_bytes: number | null; primary_category: string | null; document_type: string | null;
  confidentiality: string; usage_rights: string | null; shareable: boolean; linked_to: 'project' | 'unit';
  approval: { id: string; section: FileSection; approved_at: string; approved_by: string | null } | null;
}

export interface RequestMatch {
  client: { id: string; name: string | null; created_at: string; owner: string | null } | null;
  client_known_before: boolean; phone_matches: boolean; already_registered: boolean; multiple_brokers: boolean;
  other_brokers: Array<{ registration_id: string; broker: { id: string; name: string; company: string | null }; project: { id: string; name: string | null }; registered_at: string; expires_at: string }>;
}
export type RequestStatus = 'pending' | 'approved' | 'rejected';
export interface RegistrationRequest {
  id: string; status: RequestStatus; origin: 'portal' | 'staff'; created_at: string; client_name: string; client_phone: string; note: string | null;
  broker: { id: string; name: string; company: string | null; status: string }; project: { id: string; name: string | null };
  created_by: string | null; reviewed_at: string | null; reviewed_by: string | null; decision_reason: string | null;
  review: (Partial<RequestMatch> & { resolution?: string | null; ended_registrations?: number }) | null;
  matches: RequestMatch[];
}

export interface CommissionBasis {
  registration: { id: string; registered_at: string; expires_at: string; status: string; request_id: string | null; review_reason: string | null };
  reservation: { id: string; number: string | null; created_at: string; status: string | null; agreed_price: number | null; signed_at: string | null };
  registered_after_reservation_request: boolean;
  deal_value: number | string; percent: number | string; amount: number | string;
  percent_source: 'broker' | 'rules'; broker_percent_now: number | string | null; rules_percent_now: number | string;
  other_brokers_now: Array<{ broker: string; registered_at: string; project_id: string }>;
  status: string; reviewed_at: string | null; broker: { id: string; name: string; company: string | null };
}
export type RecoveryOutcome = 'recover_from_broker' | 'keep_paid';
export const RECOVERY_OUTCOME_LABEL: Record<RecoveryOutcome, [string, string]> = {
  recover_from_broker: ['تُسترد من الوسيط', 'Recover it from the broker'],
  keep_paid: ['تبقى مصروفة', 'Keep it paid'],
};

export const LINK_STATE_LABEL: Record<LinkState, [string, string]> = { live: ['يعمل', 'Live'], revoked: ['مسحوب', 'Withdrawn'], expired: ['منتهي', 'Expired'] };
export const MANDATE_STATUS_LABEL: Record<MandateStatus, [string, string]> = { active: ['ساري', 'Active'], replaced: ['استُبدل بشروط جديدة', 'Replaced by new terms'], revoked: ['مسحوب', 'Withdrawn'] };
export const EVENT_LABEL: Record<PortalEventKind, [string, string]> = {
  opened: ['فتح البوابة', 'Opened the portal'],
  project_viewed: ['فتح مشروعاً', 'Opened a project'],
  library_viewed: ['فتح المكتبة', 'Opened the library'],
  file_downloaded: ['حمّل ملفاً', 'Downloaded a file'],
  message_made: ['نسخ رسالة مشروع', 'Made a project message'],
  unit_link_made: ['أنشأ رابط وحدة لعميل', 'Made a unit page for a client'],
  send_refused: ['حاول الإرسال من خط الشركة (غير مفعّل)', 'Tried to send from the company line (switched off)'],
  registration_requested: ['طلب تسجيل عميل', 'Asked to register a client'],
  refused: ['حاول الدخول برابط لا يعمل', 'Tried a link that no longer opens'],
};

/** Where a file most likely belongs on the portal; the person can change it. */
export function suggestSection(f: Pick<BrokerFileRow, 'kind' | 'primary_category' | 'document_type' | 'linked_to'>): FileSection {
  if (f.document_type === 'floor_plan' || f.primary_category === 'unit_plan' || f.linked_to === 'unit') return 'plans';
  if (f.primary_category === 'design') return 'library';
  if (f.kind === 'video') return 'videos';
  if (f.kind === 'image') return 'photos';
  return 'documents';
}

/** The broker's address for a portal token, shown once when it is issued. */
export function portalLinkFor(token: string, origin: string): string {
  return `${origin.replace(/\/+$/, '')}/brokers/${token}`;
}

const client = () => { if (!supabase) throw new Error('Supabase is not configured'); return supabase; };
async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await client().rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** The database calls; local QA injects an in-memory stand-in. */
export interface ReviewApi {
  portalOverview: () => Promise<PortalOverview>;
  portalBroker: (brokerId: string) => Promise<PortalBrokerDetail>;
  portalAction: (action: string, payload: Record<string, unknown>) => Promise<Record<string, unknown>>;
  brokerFiles: (projectId: string) => Promise<BrokerFileRow[]>;
  requests: (status: RequestStatus) => Promise<{ requests: RegistrationRequest[]; rules: BrokerRules }>;
  requestAction: (action: 'request_approve' | 'request_reject' | 'request_file', payload: Record<string, unknown>) => Promise<Record<string, unknown>>;
  commissionBasis: (commissionId: string) => Promise<CommissionBasis>;
  commissionReview: (action: 'basis_confirm' | 'recovery_decide', commissionId: string, payload: Record<string, unknown>) => Promise<void>;
}
export const supabaseReviewApi: ReviewApi = {
  portalOverview: () => call('app_broker_portal_admin', { p_broker: null }),
  portalBroker: (brokerId) => call('app_broker_portal_admin', { p_broker: brokerId }),
  portalAction: (action, payload) => call('app_broker_portal_action', { p_action: action, p_payload: payload }),
  brokerFiles: (projectId) => call('app_broker_files_list', { p_project: projectId }),
  requests: (status) => call('app_broker_review_list', { p_status: status }),
  requestAction: (action, payload) => call('app_broker_review_action', { p_action: action, p_payload: payload }),
  commissionBasis: (commissionId) => call('app_commission_basis', { p_id: commissionId }),
  commissionReview: async (action, commissionId, payload) => { await call('app_commission_review_action', { p_action: action, p_id: commissionId, p_payload: payload }); },
};
export const ReviewApiContext = createContext<ReviewApi>(supabaseReviewApi);

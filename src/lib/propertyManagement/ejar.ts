/**
 * The office's Ejar link and the Ejar fields of buildings, units and people
 * (migration 20261122100000; docs/ejar-connector.md). The database checks every
 * permission and format; this is the typed door to its functions.
 *
 * Kept apart from `PmApi` so the existing stand-ins need no change. The activation
 * state is written only by the server (`app_pm_ejar_office_activation`, service role).
 */
import { supabase } from '@/lib/supabase';

export type EjarActivationStatus = 'not_requested' | 'pending' | 'approved' | 'rejected' | 'expired' | 'refused';

export interface EjarOffice {
  cr_number: string | null;
  unified_number: string | null;
  fal_number: string | null;
  fal_expires_on: string | null;
  fal_expired: boolean;
  ejar_registered: boolean;
  manager_name: string | null;
  manager_phone: string | null;
  activation_status: EjarActivationStatus;
  activation_request_number: string | null;
  linked: boolean;
  approval_due_by: string | null;
  requested_at: string | null;
  decided_at: string | null;
  refusal_code: string | null;
  refusal_detail: { en?: string; ar?: string } | null;
  version: number;
  can: { office: boolean; send: boolean };
}

export interface EjarOfficeInput {
  cr_number?: string | null;
  unified_number?: string | null;
  fal_number: string;
  fal_expires_on: string;
  ejar_registered: boolean;
  manager_name?: string | null;
  manager_phone?: string | null;
  expected_version?: number;
}

export interface EjarBuildingDetails {
  ejar_property_number?: string | null;
  na_building_number?: string | null;
  na_postal_code?: string | null;
  na_additional_number?: string | null;
  na_street?: string | null;
  ejar_region_id?: number | null;
  ejar_city_id?: number | null;
  ejar_district_id?: number | null;
  ejar_property_type?: string | null;
  ejar_property_usage?: string | null;
  ejar_facilities?: Record<string, number> | null;
  deed_type?: string | null;
  deed_number?: string | null;
  deed_issue_date_hijri?: string | null;
  deed_issue_place?: string | null;
}

export interface EjarUnitDetails {
  ejar_unit_type?: string | null;
  ejar_unit_usage?: string | null;
  rooms?: number | null;
  ejar_amenities?: Record<string, number | boolean> | null;
}

export interface EjarPartyDetails {
  birth_date?: string | null;
  birth_date_type?: 'hijri' | 'gregorian' | null;
  org_registration_date?: string | null;
}

export type EjarEntity = 'building' | 'unit' | 'party';

const client = () => { if (!supabase) throw new Error('Supabase is not configured'); return supabase; };

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await client().rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const ejarApi = {
  office: () => call<EjarOffice>('app_pm_ejar_office'),
  saveOffice: (input: EjarOfficeInput) => call<{ ok: true; office: EjarOffice }>('app_pm_ejar_office_save', { p_payload: input }),
  details: (entity: EjarEntity, id: string) => call<Record<string, unknown>>('app_pm_ejar_details', { p_entity: entity, p_id: id }),
  saveDetails: (entity: EjarEntity, id: string, fields: (EjarBuildingDetails | EjarUnitDetails | EjarPartyDetails) & { expected_version?: number }) =>
    call<{ ok: true }>('app_pm_ejar_details_save', { p_entity: entity, p_id: id, p_payload: fields }),
  addIban: (partyId: string, iban: { iban_number: string; alias_name: string; bank_name?: string }) =>
    call<{ ok: true; id: string }>('app_pm_ejar_iban_action', { p_action: 'add', p_payload: { party_id: partyId, ...iban } }),
  archiveIban: (id: string) => call<{ ok: true }>('app_pm_ejar_iban_action', { p_action: 'archive', p_payload: { id } }),
};

/**
 * What the office still needs before an activation request can be sent, in the order Ejar
 * checks it (UAT-03 §4). Empty means ready. Ejar itself makes the final decision.
 */
export function officeBlockers(o: Pick<EjarOffice, 'cr_number' | 'unified_number' | 'fal_number' | 'fal_expires_on' | 'fal_expired' | 'ejar_registered' | 'activation_status'>): Array<{ key: string; en: string; ar: string }> {
  const out: Array<{ key: string; en: string; ar: string }> = [];
  if (!o.ejar_registered) out.push({ key: 'ejar_registered', en: 'Register the office as a brokerage office on Ejar first.', ar: 'سجّل المكتب كمكتب وساطة في إيجار أولاً.' });
  if (!o.fal_number || !o.fal_expires_on) out.push({ key: 'fal', en: 'Enter the office\'s FAL licence and its expiry date.', ar: 'أدخل ترخيص فال للمكتب وتاريخ انتهائه.' });
  else if (o.fal_expired) out.push({ key: 'fal_expired', en: 'The FAL licence has expired; Ejar will refuse it.', ar: 'ترخيص فال منتهي، وسيرفضه إيجار.' });
  if (!o.cr_number && !o.unified_number) out.push({ key: 'cr', en: 'Enter the CR number or the unified number.', ar: 'أدخل رقم السجل التجاري أو الرقم الموحد.' });
  if (o.activation_status === 'pending') out.push({ key: 'pending', en: 'A request is waiting for the office manager\'s SMS approval.', ar: 'يوجد طلب بانتظار موافقة مدير المكتب عبر الرسالة النصية.' });
  if (o.activation_status === 'approved') out.push({ key: 'linked', en: 'The office is already linked.', ar: 'المكتب مرتبط بالفعل.' });
  return out;
}

/**
 * The office's Ejar link and the Ejar fields of buildings, units and people
 * (migration 20261122100000; docs/ejar-connector.md). The database checks every
 * permission and format; this is the typed door to its functions.
 *
 * Kept apart from `PmApi` so the existing stand-ins need no change. The activation
 * state is written only by the server (`app_pm_ejar_office_activation`, service role).
 */
import { createContext } from 'react';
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

/** What app_pm_ejar_details returns for a building. `can.manage` is pm.properties.manage. */
export interface EjarBuildingRead extends EjarBuildingDetails {
  id: string;
  ejar_facilities: Record<string, number>;
  on_ejar: boolean;
  version: number;
  can: { manage: boolean };
}

/** What app_pm_ejar_details returns for a unit. */
export interface EjarUnitRead extends EjarUnitDetails {
  id: string;
  ejar_amenities: Record<string, number | boolean>;
  on_ejar: boolean;
  version: number;
  can: { manage: boolean };
}

/** An IBAN as the database shows it: in full only to holders of pm.parties.identity, otherwise «SA••••1234». */
export interface EjarIban {
  id: string;
  iban_number: string;
  alias_name: string;
  bank_name: string | null;
  on_ejar: boolean;
}

/**
 * What app_pm_ejar_details returns for a person. Without pm.parties.identity the date of birth
 * and its calendar come back null (`has_birth_date` still says whether one is recorded).
 */
export interface EjarPartyRead extends EjarPartyDetails {
  id: string;
  has_birth_date: boolean;
  verified_on_ejar: boolean;
  version: number;
  ibans: EjarIban[];
  can: { manage: boolean; identity: boolean };
}

export type EjarDetailsRead = EjarBuildingRead | EjarUnitRead | EjarPartyRead;

// ---------------------------------------------------------------- papers on a row (migration 20261124100000)

/** Rows a paper can hang on from these screens, and the role a paper may have on each. */
/** The rows a paper attaches to on its own page; a building since the places migration (owner decision 2026-12-06). */
export type PaperEntity = 'unit' | 'building' | 'lease' | 'party';
/** `ejar_contract` is the registered contract the send to Ejar keeps on the lease; nobody attaches it by hand. */
export type PaperRole = 'title_deed' | 'proxy_document' | 'ejar_contract';

export interface RecordPaper {
  /** The link's id (app_pm_files). */
  id: string;
  file_id: string;
  name: string;
  mime_type: string | null;
  role: PaperRole | null;
  added_at: string;
  added_by: { id: string; name: string | null } | null;
}

export interface RecordPapers {
  papers: RecordPaper[];
  /** The reader holds the key that edits this row (pm.properties.manage, pm.leasing.manage or pm.parties.manage). */
  can: { attach: boolean };
}

const client = () => { if (!supabase) throw new Error('Supabase is not configured'); return supabase; };

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await client().rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

// ---------------------------------------------------------------- readiness (migration 20261122100100)

export type ReadinessArea = 'office' | 'lease' | 'unit' | 'property' | 'owner' | 'tenant';

export interface ReadinessItem {
  area: ReadinessArea;
  code: string;
  level: 'error' | 'warning';
  /** The record to open to fix it. */
  entity: 'office' | 'lease' | 'unit' | 'building' | 'party' | null;
  entity_id: string | null;
  /** The person an item names, when the reader may see them (brokerage_agreement_missing names the owner). */
  name?: string | null;
}

export interface LeaseReadiness {
  lease_id: string;
  ready: boolean;
  errors: number;
  warnings: number;
  items: ReadinessItem[];
  derived: {
    contract_type: 'residential' | 'commercial' | null;
    billing_type: 'monthly' | 'quarterly' | 'bi-annual' | 'annual' | null;
    contract_start_date: string | null;
    contract_end_date: string | null;
    annual_rent: number | null;
  };
  checked_at: string;
}

export const READINESS_AREAS: Record<ReadinessArea, [string, string]> = {
  office: ['المكتب', 'Office'],
  lease: ['العقد', 'Lease'],
  unit: ['الوحدة', 'Unit'],
  property: ['العقار والصك', 'Property and deed'],
  owner: ['المالك (المؤجر)', 'Owner (lessor)'],
  tenant: ['المستأجر', 'Tenant'],
};

/** Arabic and English for every readiness code the database returns. */
export const READINESS_WORDS: Record<string, [string, string]> = {
  office_not_linked: ['المكتب غير مرتبط بإيجار بعد. أرسل طلب التفعيل من إعدادات إيجار.', 'The office is not linked to Ejar yet. Send the activation request from Ejar settings.'],
  office_pending: ['طلب ربط المكتب بانتظار موافقة مديره عبر رسالة نصية من إيجار.', 'The office link is waiting for its manager to approve Ejar\'s SMS.'],
  fal_expired: ['ترخيص فال للمكتب منتهي؛ جدّده قبل الإرسال.', 'The office\'s FAL licence has expired; renew it before sending.'],
  fal_expiring: ['ترخيص فال للمكتب ينتهي خلال 30 يوماً.', 'The office\'s FAL licence expires within 30 days.'],
  already_on_ejar: ['هذا العقد مسجل في إيجار بالفعل.', 'This lease is already on Ejar.'],
  lease_closed: ['العقد منتهٍ أو ملغى.', 'The lease has ended or was cancelled.'],
  version_missing: ['لا توجد نسخة من العقد بشروطه بعد.', 'The lease has no version with its terms yet.'],
  start_not_future: ['إيجار لا يقبل تاريخ بداية اليوم أو في الماضي.', 'Ejar does not accept a start date today or in the past.'],
  version_not_approved: ['نسخة العقد لم تُعتمد بعد.', 'The lease version is not approved yet.'],
  unit_type_missing: ['اختر نوع الوحدة من أنواع إيجار.', 'Choose the unit type from Ejar\'s types.'],
  rooms_missing: ['إيجار يتطلب عدد الغرف لهذا النوع من الوحدات.', 'Ejar needs the number of rooms for this unit type.'],
  unit_usage_missing: ['اختر استخدام الوحدة (سكني عائلي، أفراد، تجاري…).', 'Choose the unit\'s use (families, singles, commercial…).'],
  unit_without_building: ['الوحدة غير مرتبطة بمبنى؛ إيجار يحتاج عقاراً لكل وحدة.', 'The unit is in no building; Ejar needs a property for every unit.'],
  property_number_missing: ['أدخل رقم العقار (4 أرقام).', 'Enter the property number (4 digits).'],
  national_address_missing: ['أكمل العنوان الوطني: رقم المبنى، الرمز البريدي، الرقم الإضافي.', 'Complete the National Address: building number, postal code, additional number.'],
  property_type_missing: ['اختر نوع العقار.', 'Choose the property type.'],
  property_usage_missing: ['اختر استخدام العقار.', 'Choose the property use.'],
  usage_mismatch: ['استخدام العقار لا يناسب نوع العقد (سكني أو تجاري).', 'The property\'s use does not suit the contract type (residential or commercial).'],
  location_ids_missing: ['المنطقة والمدينة والحي مطلوبة إذا لم تكن في الصك.', 'Region, city and district are needed if the deed does not carry them.'],
  deed_missing: ['أدخل نوع الصك ورقمه.', 'Enter the title deed type and number.'],
  deed_date_missing: ['أدخل تاريخ إصدار الصك بالهجري؛ يتحقق منه إيجار مع وزارة العدل.', 'Enter the deed\'s Hijri issue date; Ejar checks it with the Ministry of Justice.'],
  deed_not_verified: ['الصكوك الورقية لا يتحقق منها إيجار آلياً؛ تأكد من الملكية بنفسك.', 'Ejar does not check paper deeds automatically; confirm ownership yourself.'],
  owner_missing: ['سجّل مالك الوحدة في تاريخ بداية العقد.', 'Record who owns the unit on the lease\'s start date.'],
  iban_missing: ['أضف آيبان المالك مع اسم صاحب الحساب.', 'Add the owner\'s IBAN with the account holder\'s name.'],
  tenant_missing: ['أضف مستأجراً للعقد.', 'Add a tenant to the lease.'],
  guarantor_not_in_ejar: ['إيجار لا يدعم الكفيل؛ لن يُرسل الكفيل.', 'Ejar has no guarantor role; the guarantor will not be sent.'],
  proxy_document_needed: ['الممثل يحتاج وكالة سارية تُرفع إلى إيجار.', 'A representative needs a valid proxy document uploaded to Ejar.'],
  party_id_missing: ['أدخل نوع الهوية ورقمها.', 'Enter the ID type and number.'],
  party_id_type_unsupported: ['نوع الهوية غير مدعوم في إيجار.', 'This ID type is not supported by Ejar.'],
  org_registration_date_missing: ['أدخل تاريخ قيد السجل التجاري للمنشأة.', 'Enter the organisation\'s CR registration date.'],
  birth_date_missing: ['أدخل تاريخ الميلاد؛ يستخدمه إيجار للتحقق من الهوية.', 'Enter the date of birth; Ejar uses it to verify identity.'],
  party_archived: ['هذا الشخص مؤرشف.', 'This person is archived.'],
  brokerage_agreement_missing: ['لا توجد اتفاقية وساطة سارية في إيجار بين المكتب والمالك؛ تُنشأ في موقع إيجار.', 'There is no active brokerage agreement on Ejar between the office and the owner; it is made on Ejar\'s website.'],
};

export function readinessText(code: string, isAr: boolean): string {
  const w = READINESS_WORDS[code];
  return w ? w[isAr ? 0 : 1] : code;
}

/** An item's sentence with the person it names, when there is one («… المالك: …»). */
export function readinessLine(item: Pick<ReadinessItem, 'code' | 'name'>, isAr: boolean): string {
  const text = readinessText(item.code, isAr);
  return item.name ? `${text} ${isAr ? 'المالك' : 'Owner'}: ${item.name}.` : text;
}

/**
 * The notices the Ejar agreement requires (articles 4.11 and 4.12), shown on the Ejar panel and on the send
 * confirmation. DRAFT WORDING, awaiting the owner's approval (docs/ejar-connector.md, "Required notices").
 */
export const EJAR_LEGAL_NOTICES: ReadonlyArray<readonly [string, string]> = [
  ['يُبرم العقد في نظام وصل ويُوثَّق في شبكة إيجار عبر الربط التقني.', 'The contract is made in Wassel and documented on the Ejar network through the technical link.'],
  ['البيانات المرسلة إلى إيجار مملوكة لإيجار وفق أنظمتها.', 'Data sent to Ejar is owned by Ejar under its regulations.'],
];

// ---------------------------------------------------------------- sending a lease (migration 20261228300000)

/** What the screen is shown of a lease's send to Ejar (app_pm_ejar_journey): no Ejar ids, no identity numbers. */
export interface EjarSendRead {
  status: 'none' | 'running' | 'unknown' | 'refused' | 'failed' | 'awaiting_parties' | 'registered' | 'archived';
  step?: string;
  contract_number?: string | null;
  archive_by?: string | null;
  refusal?: { code: string; step: string | null; next?: string | null; owners: Array<string | null>; ejar?: { ar: string | null; en: string | null; code: string | null } | null } | null;
  pdf_saved?: boolean;
  /** Registered, its PDF not kept yet: the send only fetches the file. */
  pdf_pending?: boolean;
  /** Who pays Ejar's fee is still asked (the terms are not on Ejar yet). */
  fees_needed?: boolean;
  /** Not yet submitted: the send can be cancelled (its Ejar draft archived). */
  cancellable?: boolean;
  /** `ejar_mode`: sending is connected mode only, so in manual mode the send button is greyed with the reason. */
  mode?: string;
  sending?: boolean;
  updated_at?: string;
  can: { send: boolean };
}

// ---------------------------------------------------------------- Ejar-ready in one task (migration 20261216200000)

/** name is null for a person the caller may not see (visible false): the task names them by their role. */
export interface EjarReadyPerson { id: string; name: string | null; kind: 'person' | 'organisation'; role?: string; visible?: boolean }
/** Staff who hold a part's key: who can complete a part the caller cannot (coordinator decision BW-1 (B), 14 Dec). */
export interface EjarReadyHolder { id: string; name: string; name_en: string }

/** What «تجهيز العقد لإيجار» needs: the readiness, the records it involves (names only) and the parts the caller may fill in. */
export interface EjarReadyRead {
  readiness: LeaseReadiness;
  lease: { id: string; number: string; status: string; ejar_number: string | null };
  unit: { id: string; label: string; building_id: string | null };
  owners: EjarReadyPerson[];
  tenants: EjarReadyPerson[];
  can: { properties: boolean; parties: boolean; identity: boolean; ownership: boolean; office: boolean; record: boolean };
  holders?: { properties: EjarReadyHolder[]; parties: EjarReadyHolder[]; identity: EjarReadyHolder[] };
}

/** One save for every part; each part goes through its own action and key in the database. */
export interface EjarReadyPayload {
  lease_id: string;
  request_key: string;
  building?: { id: string; expected_version?: number } & EjarBuildingDetails;
  unit?: { id: string; expected_version?: number } & EjarUnitDetails;
  ibans?: Array<{ party_id: string; iban_number: string; alias_name: string; bank_name?: string }>;
  parties?: Array<{ id: string; expected_version?: number; id_type?: string | null; id_number?: string | null } & EjarPartyDetails>;
}

export const ejarApi = {
  readiness: (leaseId: string) => call<LeaseReadiness>('app_pm_ejar_readiness', { p_lease: leaseId }),
  /** «تجهيز العقد لإيجار»: readiness plus what the task needs (pm.ejar.readiness or pm.ejar.send). */
  ready: (leaseId: string) => call<EjarReadyRead>('app_pm_ejar_ready', { p_lease: leaseId }),
  /** Saves every part in one transaction and answers the lease's fresh readiness. */
  readySave: (payload: EjarReadyPayload) => call<LeaseReadiness & { repeated?: boolean }>('app_pm_ejar_ready_save', { p_payload: payload }),
  /** The lease's send to Ejar, as far as it went (pm.ejar.readiness or pm.ejar.send). */
  send: (leaseId: string) => call<EjarSendRead>('app_pm_ejar_journey', { p_lease: leaseId }),
  readinessList: (limit = 100) => call<Array<Omit<LeaseReadiness, 'items'> & { number: string }>>('app_pm_ejar_readiness_list', { p_limit: limit }),
  office: () => call<EjarOffice>('app_pm_ejar_office'),
  saveOffice: (input: EjarOfficeInput) => call<{ ok: true; office: EjarOffice }>('app_pm_ejar_office_save', { p_payload: input }),
  details: (entity: EjarEntity, id: string) => call<EjarDetailsRead>('app_pm_ejar_details', { p_entity: entity, p_id: id }),
  saveDetails: (entity: EjarEntity, id: string, fields: (EjarBuildingDetails | EjarUnitDetails | EjarPartyDetails) & { expected_version?: number }) =>
    call<{ ok: true }>('app_pm_ejar_details_save', { p_entity: entity, p_id: id, p_payload: fields }),
  addIban: (partyId: string, iban: { iban_number: string; alias_name: string; bank_name?: string }) =>
    call<{ ok: true; id: string }>('app_pm_ejar_iban_action', { p_action: 'add', p_payload: { party_id: partyId, ...iban } }),
  archiveIban: (id: string) => call<{ ok: true }>('app_pm_ejar_iban_action', { p_action: 'archive', p_payload: { id } }),
  /** The papers on one unit, lease or person, for whoever sees that row. */
  papers: (entity: PaperEntity, id: string) => call<RecordPapers>('app_pm_record_papers', { p_entity: entity, p_id: id }),
  /** Attaches a file the person uploaded; `role` marks a unit's title deed or a person's proxy document. */
  attachPaper: (input: { entity: PaperEntity; entity_id: string; file_id: string; role?: PaperRole | null }) =>
    call<{ ok: true; id?: string; repeated?: boolean }>('app_pm_record_paper_link', { p_payload: input }),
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

export type EjarApi = typeof ejarApi;

/** Local QA injects a stand-in, as it does for PmApi. */
export const EjarApiContext = createContext<EjarApi>(ejarApi);

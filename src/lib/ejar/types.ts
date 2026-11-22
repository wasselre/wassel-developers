/**
 * Ejar values as the UAT documents spell them. Copy exactly; Ejar is case-sensitive
 * (for example `bi-annual` with a hyphen, `half-annually`, `chg_pay_debt`).
 */

export const ID_TYPES = ['national_id', 'resident_id', 'gcc_id', 'passport', 'vip_resident_id', 'other'] as const;
export type IdType = (typeof ID_TYPES)[number];

export const CONTRACT_TYPES = ['residential', 'commercial'] as const;
export type ContractType = (typeof CONTRACT_TYPES)[number];

/** Seen in the documents. Ejar may add more; treat unknown values as "unknown", never as an error. */
export const CONTRACT_STATES = ['draft', 'submitted', 'active', 'rejected', 'terminated', 'archived', 'expired'] as const;
export type ContractState = (typeof CONTRACT_STATES)[number];

/** Ejar has no guarantor role (UAT-12). */
export const PARTY_ROLES = ['lessor', 'tenant', 'lessor_representative', 'tenant_representative'] as const;
export type PartyRole = (typeof PARTY_ROLES)[number];

export type EntityType = 'individual_entities' | 'organization_entities';

export const OWNERSHIP_DOCUMENT_TYPES = ['electronic_title_deed', 'paper_title_deed', 'hojjat', 'other', 'real_estate_registry_title_deed'] as const;
export type OwnershipDocumentType = (typeof OWNERSHIP_DOCUMENT_TYPES)[number];

export const PROXY_DOCUMENT_TYPES = ['poa', 'e_poa', 'other', 'nadarh', 'legitimate_guardian', 'juridical_order', 'bod', 'company_articles'] as const;

export const BILLING_TYPES = ['monthly', 'quarterly', 'bi-annual', 'annual', 'one_time_pay'] as const;
export type BillingType = (typeof BILLING_TYPES)[number];

export const UTILITY_SERVICE_TYPES = ['water', 'gas', 'electricity', 'parking_space', 'internet', 'gym', 'swimming_pool', 'sewage_fees', 'maintenance', 'cleaning_services', 'security', 'custom_commercial_service'] as const;
export type UtilityServiceType = (typeof UTILITY_SERVICE_TYPES)[number];

export const TERM_TYPES = ['residential', 'unified_contract', 'open_contract'] as const;
export type TermType = (typeof TERM_TYPES)[number];

export type EjarFeesPaidBy = 'brokerage_office' | 'lessor';
export type BrokerageFeePaidBy = 'tenant' | 'lessor';
export type IbanBelongTo = 'lessor' | 'representative' | 'other';
export type PaymentOption = 'online_only' | 'online_and_through_bo_lessor';

/** Term templates Ejar marks `mandatory: true` (UAT-15 catalogue). */
export const MANDATORY_TERM_TEMPLATE_IDS = [25, 26, 35, 37, 42] as const;

export const REJECTION_REASONS = ['missing_info', 'parties_issues', 'period_issue', 'terms_issue', 'financial_issues', 'document_incorrect'] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

export const UNIT_TYPES = [
  'kiosk', 'shop', 'workshop', 'land_lot', 'fenced_land_lot', 'station', 'office_space', 'warehouse',
  'trade_exhibition', 'atm', 'cinema', 'power_substation', 'telecom_tower', 'hotel', 'car_parking',
  'plaza', 'shopping_mall', 'floor', 'apartment', 'villa', 'building', 'tower', 'other', 'duplex', 'studio',
  'secondary_apartment', 'apartment_extension', 'floor_extension', 'penthouse_villa', 'drivers_room',
  'factory', 'rest_house', 'farm', 'shared_room', 'shared_space_room', 'hotel_room', 'traditional_house',
  'duplex_apartment', 'educational_complex', 'car_wash', 'residential_complex',
] as const;
export type UnitType = (typeof UNIT_TYPES)[number];

/** Unit types for which Ejar requires `rooms` (UAT-31). */
export const UNIT_TYPES_NEEDING_ROOMS: readonly UnitType[] = ['duplex', 'studio', 'secondary_apartment', 'apartment_extension', 'floor_extension', 'penthouse_villa', 'drivers_room'];

export const RECHARGE_PURPOSES = ['autoRenewal', 'contractWaiver', 'feeInvoice', 'renewContract', 'rentalIncidents', 'securityDeposit', 'chg_pay_debt'] as const;

export interface Money {
  amount: number | string;
  currency: 'SAR';
}

export const JOURNEY_STEPS = ['contract_parties', 'property_details', 'financial_terms', 'terms_and_conditions'] as const;

export interface JourneyState {
  name: string;
  status: string; // documented: initial, success
  details: unknown[];
}

// ---- Request shapes (only the fields the documents give) ----

export interface ActivationRequestInput {
  /** The office's CR number or unified number. Send one only. */
  crNumber: string;
  requestedServices: string[];
}

export interface ActivationRequestResult {
  submitted_status: boolean;
  request_number: string;
  request_status: string; // `pending` on success
  uuid: string; // becomes X-Client-BO-UUID
}

export interface CreateContractInput {
  contract_start_date: string; // YYYY-MM-DD, Gregorian, in the future
  contract_end_date: string; // after the start date
  contract_type: ContractType;
  custom_terms_accepted: boolean;
  unified_number?: string;
}

export interface ContractPartyInput {
  role: PartyRole;
  entityId: string; // entity UUID from the entity endpoints
  entityType: EntityType;
  protect_identity?: boolean;
  is_representative?: boolean;
}

export interface FinancialInformationInput {
  security_deposit_required: boolean;
  security_deposit?: Money;
  retainer_fee_required?: boolean;
  retainer_fee?: Money;
  late_fees_charged_required: boolean;
  late_fees_charged?: Money;
  brokerage_fee_required: boolean;
  brokerage_fee?: Money;
  brokerage_fee_paid_by?: BrokerageFeePaidBy;
  brokerage_fee_due_date?: string;
  iban_id?: string;
  iban_number?: string;
  iban_belong_to?: IbanBelongTo;
  selected_payment_option?: PaymentOption;
  rid_service_enabled?: boolean;
}

export interface UnitServiceInput {
  utility_service_type: UtilityServiceType;
  to_be_paid_by: 'metered_fee' | 'fixed_fee';
  meter_type?: 'shared_meter' | 'separated_meter' | 'other';
  electricity_premise_id?: string;
  number_of_services?: number;
  to_be_paid_at?: Money;
  selected?: boolean;
  service_provider?: string;
  account_no?: string;
  [key: string]: unknown;
}

export interface RentalFeeInput {
  billing_type: BillingType;
  utilities_and_services_required: boolean;
  dynamic_rent?: {
    dynamic_rent_type: 'percentage' | 'fixed_fee';
    dynamic_rent_growth: 'increasing' | 'decreasing';
    percentages?: number[];
    fixed_fee?: Money;
  };
}

export interface TermAnswerInput {
  term_template_id: number;
  term_template_key: string;
  enabled: boolean;
  answers?: Record<string, unknown>;
  custom_options?: Record<string, unknown>;
}

export interface ContractTermsInput {
  term_type: TermType;
  ejar_fees_paid_by: EjarFeesPaidBy;
  answers: TermAnswerInput[];
}

export interface RentalCapUnit {
  contractUnitId: string;
  unitId: string | number;
  rentalCap: number; // 0 means no cap
  rent: number;
  serviceCaps: Array<{ serviceType: string; cap: number }>; // 0 means unlimited; absent means not allowed
}

/** A party approves through Ejar's SMS code. We never assert Nafath (`otp=false`). */
export interface ApproveInput {
  contractId: string;
  idNumber: string;
  idType: IdType;
}

export interface RejectInput extends ApproveInput {
  reason: RejectionReason;
  customReason: string;
}

export interface OtpChallenge {
  otp_challenge: string;
  payload: string;
  phone_number: string;
}

export interface ContractStatus {
  contract_status: string;
  status_date: string | null;
}

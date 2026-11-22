/**
 * The Ejar connector: one method per step of Ejar's journey.
 *
 * `EjarClient` is the platform-level client (one per deployment). `forOffice(boUuid)` returns
 * a client bound to one brokerage office, and every business call carries that office's
 * `X-Client-BO-UUID`. Calls that need an office refuse to run without one, so a contract can
 * never be filed under the wrong office by accident.
 */
import { EjarError } from './errors';
import { body, many, one } from './jsonapi';
import { OPERATIONS, operationUrl, type OperationName } from './operations';
import { EjarTransport, type EjarConnection } from './transport';
import type {
  ActivationRequestInput, ActivationRequestResult, ApproveInput, ContractPartyInput, ContractStatus,
  ContractTermsInput, CreateContractInput, FinancialInformationInput, JourneyState, Money, OtpChallenge,
  RejectInput, RentalCapUnit, RentalFeeInput, UnitServiceInput,
} from './types';

type Args = Record<string, string | number | undefined>;

export class EjarClient {
  constructor(protected readonly transport: EjarTransport, protected readonly boUuid: string | null = null) {}

  static create(connection: EjarConnection, fetchImpl: typeof fetch): EjarClient {
    return new EjarClient(new EjarTransport(connection, fetchImpl));
  }

  /** A client acting for one brokerage office (its BO UUID from activation). */
  forOffice(boUuid: string): EjarClient {
    if (!/^[0-9a-f-]{8,}$/i.test(boUuid)) throw new Error('A BO UUID is required to act for an office.');
    return new EjarClient(this.transport, boUuid);
  }

  /** Low-level call; the typed methods below are preferred. */
  async call<T = unknown>(name: OperationName, args: Args = {}, payload?: { json?: unknown; form?: FormData; query?: Args; binary?: boolean }): Promise<T> {
    const def = OPERATIONS[name] as { method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; needsOffice?: boolean };
    if (def.needsOffice !== false && !this.boUuid) {
      throw new EjarError({ message: `Ejar ${name} must be sent for an activated office.`, kind: 'safety', operation: name });
    }
    const url = operationUrl(name, args, this.transport.connectionInfo);
    const res = await this.transport.send<T>({
      operation: name, method: def.method, url, boUuid: this.boUuid,
      json: payload?.json, form: payload?.form, query: payload?.query, binary: payload?.binary,
    });
    return res.body;
  }

  // ---------------------------------------------------------------- activation (UAT-03, UAT-06)

  /**
   * Asks Ejar to link an office to our platform. Ejar texts the office manager, who has 7 days to approve.
   * Store the returned `uuid`: it is the office's `X-Client-BO-UUID`, usable only after approval.
   * The body envelope is not documented; we send JSON:API like every other ECRS call.
   */
  async requestActivation(input: ActivationRequestInput): Promise<ActivationRequestResult> {
    if (!input.crNumber.trim()) throw new EjarError({ message: 'CR or unified number is required.', kind: 'safety', operation: 'CreateActivationRequest' });
    if (!input.requestedServices.length) throw new EjarError({ message: 'Choose at least one service.', kind: 'safety', operation: 'CreateActivationRequest' });
    const raw = await this.call<unknown>('CreateActivationRequest', {}, { json: body({ cr_number: input.crNumber.trim(), requested_services: input.requestedServices }) });
    const flat = unwrap<ActivationRequestResult>(raw);
    if (!flat?.uuid) throw new EjarError({ message: 'Ejar accepted the activation request without a BO UUID.', kind: 'unexpected', operation: 'CreateActivationRequest' });
    return flat;
  }

  // ---------------------------------------------------------------- entities and IBANs (UAT-24..26)

  /** Finds or creates an individual; Ejar verifies the identity (UAT-25). */
  async upsertIndividual(attributes: Record<string, unknown>) {
    return one(await this.call('PostIndividualEntity', {}, { json: body(attributes) }));
  }

  async getIndividual(idNumber: string, idType: string) {
    return one(await this.call('GetIndividualEntity', { idNumber, idType }));
  }

  /** Organisations can only be looked up, not created (UAT-26). Registration date format per Ejar. */
  async getOrganization(registrationNumber: string, registrationDate: string) {
    return one(await this.call('GetOrganizationEntity', { registrationNumber, registrationDate }));
  }

  async addIban(owner: 'individual' | 'organization', entityUuid: string, iban: { iban_number: string; alias_name: string; bank_name?: string }) {
    const op = owner === 'individual' ? 'PostIndividualIBAN' : 'PostOrganizationIBAN';
    return one(await this.call(op, { entityUuid }, { json: body(iban) }));
  }

  // ---------------------------------------------------------------- properties and units (UAT-27..31)

  async getPropertyUnits(propertyId: string) {
    return many(await this.call('GetPropertyUnits', { propertyId }));
  }

  async addUnit(propertyId: string, attributes: Record<string, unknown>) {
    return unwrapAny(await this.call('PostUnit', { propertyId }, { json: body(attributes) }));
  }

  // ---------------------------------------------------------------- contract journey (UAT-09..17)

  async createContract(input: CreateContractInput): Promise<{ id: string; contract_number: string; state: string; journey_states: JourneyState[] }> {
    return one<{ contract_number: string; state: string; journey_states: JourneyState[] }>(await this.call('PostContract', {}, { json: body({ ...input }) }));
  }

  async getContract(contractId: string) {
    return one<{ state: string; contract_number: string; journey_states: JourneyState[] }>(await this.call('GetContractDetails', { contractId }));
  }

  /**
   * Attaches a property and its units (UAT-11). Not JSON:API: `{data:{contract_property:{id, contract_units:[{id}]}}}`.
   * When Ejar's "property acknowledgement" is on, it answers with an approval request instead of units.
   */
  async attachUnits(contractId: string, propertyId: string, unitIds: string[]) {
    const raw = await this.call('PostContractUnit', { contractId }, { json: { data: { contract_property: { id: propertyId, contract_units: unitIds.map(id => ({ id })) } } } });
    const meta = (raw as { meta?: { is_acknowledgement_response?: boolean } })?.meta;
    if (meta?.is_acknowledgement_response) return { acknowledgementPending: true as const, raw };
    return { acknowledgementPending: false as const, units: many<{ contract_id: string; unit_id: string | number }>(raw) };
  }

  async getParties(contractId: string) {
    return many(await this.call('GetContractParties', { contractId }));
  }

  async addParty(contractId: string, p: ContractPartyInput) {
    const json = {
      data: {
        type: 'contract_parties',
        attributes: { role: p.role, protect_identity: p.protect_identity ?? false, is_representative: p.is_representative ?? p.role.endsWith('_representative') },
        relationships: { entity: { data: { id: p.entityId, type: p.entityType } } },
      },
    };
    return unwrapAny(await this.call('PostContractParty', { contractId }, { json }));
  }

  async addProxyDocument(contractId: string, partyId: string, form: FormData) {
    return unwrapAny(await this.call('PostContractProxyDocuments', { contractId, partyId }, { form }));
  }

  async uploadSignedCopy(contractId: string, partyId: string, form: FormData) {
    return unwrapAny(await this.call('PostContractSignedDocument', { contractId, partyId }, { form }));
  }

  async setFinancialInformation(contractId: string, f: FinancialInformationInput) {
    return unwrapAny(await this.call('PostContractFinancialInformation', { contractId }, { json: body({ ...f }, 'financial_information') }));
  }

  /** Ejar's caps per unit: rent cap (0 = none) and which services are allowed (UAT-14). */
  async getRentalCaps(contractId: string): Promise<RentalCapUnit[]> {
    const rows = many<{ unit_id: string | number; unit_rental_cap?: Money; unit_rent?: Money; unit_services_cap?: Array<{ service_type: string; unit_service_cap?: Money }> }>(
      await this.call('GetContractUnitRentalCap', { contractId }),
    );
    return rows.map(r => ({
      contractUnitId: r.id,
      unitId: r.unit_id,
      rentalCap: Number(r.unit_rental_cap?.amount ?? 0),
      rent: Number(r.unit_rent?.amount ?? 0),
      serviceCaps: (r.unit_services_cap ?? []).map(s => ({ serviceType: s.service_type, cap: Number(s.unit_service_cap?.amount ?? 0) })),
    }));
  }

  async addUnitService(contractId: string, contractUnitId: string, s: UnitServiceInput) {
    return unwrapAny(await this.call('PostContractUnitService', { contractId, contractUnitId }, { json: body({ ...s }, 'contract_unit_services') }));
  }

  async setUnitRent(contractId: string, contractUnitId: string, amount: number) {
    const json = { data: { type: 'contract_units', id: contractUnitId, attributes: { unit_rent: { amount: String(amount), currency: 'SAR' } } } };
    return unwrapAny(await this.call('PatchContractUnitRent', { contractId, contractUnitId }, { json }));
  }

  /** `rent_type` must be `for_each_unit` (UAT-14). Add unit services first when they are required. */
  async setRentalFee(contractId: string, r: RentalFeeInput) {
    return unwrapAny(await this.call('PostContractRentalFee', { contractId }, { json: body({ rent_type: 'for_each_unit', ...r }, 'rental_fees') }));
  }

  async getTermTemplates(contractId: string) {
    return this.call('GetContractTermTemplates', { contractId });
  }

  async setTerms(contractId: string, t: ContractTermsInput) {
    const json = {
      data: {
        type: 'contract_terms',
        attributes: { term_type: t.term_type, ejar_fees_paid_by: t.ejar_fees_paid_by },
        relationships: {
          contract_term_answers: {
            data: t.answers.map(a => ({ type: 'contract_term_answers', attributes: { enabled: a.enabled, term_template_id: a.term_template_id, term_template_key: a.term_template_key, answers: a.answers ?? {}, custom_options: a.custom_options ?? {} } })),
          },
        },
      },
    };
    return unwrapAny(await this.call('PostContractTerms', { contractId }, { json }));
  }

  async setCommercialExtraInfo(contractId: string, attributes: Record<string, unknown>) {
    return unwrapAny(await this.call('PostContractCommercialExtraInfo', { contractId }, { json: body(attributes) }));
  }

  async setAdNumber(contractId: string, adNumber: string) {
    return one(await this.call('PatchContractADNumber', { contractId }, { json: body({ ad_number: adNumber }) }));
  }

  /** Submits once every journey step is `success`; refuses locally otherwise. */
  async submit(contractId: string) {
    const contract = await this.getContract(contractId);
    // No steps at all is not "all steps done": refuse rather than submit on a missing or renamed field.
    if (!Array.isArray(contract.journey_states) || contract.journey_states.length === 0) {
      throw new EjarError({ message: 'Ejar did not say which contract steps are complete; not submitting.', kind: 'safety', operation: 'PatchContractSubmit' });
    }
    const open = contract.journey_states.filter(s => s.status !== 'success').map(s => s.name);
    if (open.length) {
      throw new EjarError({ message: `Contract is not complete in Ejar: ${open.join(', ')}.`, kind: 'safety', operation: 'PatchContractSubmit' });
    }
    return one<{ state: string; contract_number: string }>(await this.call('PatchContractSubmit', { contractId }, { json: {} }));
  }

  async getStatus(contractNumber: string): Promise<ContractStatus> {
    const raw = await this.call<{ data?: { contract?: ContractStatus } }>('GetContractStatus', { contractNumber });
    const status = raw?.data?.contract;
    if (!status) throw new EjarError({ message: 'Ejar answered the status call without a status.', kind: 'unexpected', operation: 'GetContractStatus' });
    return status;
  }

  /** Archives a draft. Archived contracts cannot be edited or submitted (UAT-20). */
  async archiveDraft(contractId: string) {
    await this.call('DeleteContract', { contractId }, { json: {} });
  }

  async getInvoices(contractId: string, page = 1, size = 50) {
    return many(await this.call('GetContractInvoices', { contractId }, { query: { 'page[number]': page, 'page[size]': size } }));
  }

  // ---------------------------------------------------------------- approval (UAT-23)

  /**
   * Starts a party's approval. Always sends `otp: "true"`: Ejar texts the party a code and approval
   * completes only through `verifyOtp`. We never send `otp=false`, which would claim we verified the
   * party through Nafath; Wassel has no Nafath integration. Ejar's default is false, so we always send it.
   */
  async startApproval(a: ApproveInput): Promise<OtpChallenge> {
    const raw = await this.call<Record<string, unknown>>('UpdateContractStatus', { contractId: a.contractId }, {
      json: body({ id_number: a.idNumber, id_type: a.idType, user_response: '1', otp: 'true' }),
    });
    if (typeof raw?.otp_challenge !== 'string' || typeof raw?.payload !== 'string') {
      // Ejar approved without a code: that should only happen with otp=false. Treat as a fault, never as success.
      throw new EjarError({ message: 'Ejar did not return an SMS code challenge for this approval.', kind: 'unexpected', operation: 'UpdateContractStatus' });
    }
    return { otp_challenge: raw.otp_challenge, payload: raw.payload, phone_number: String(raw.phone_number ?? '') };
  }

  /** The party types the SMS code themselves (never staff on their behalf). */
  async verifyOtp(contractId: string, challenge: OtpChallenge, otpCode: string) {
    if (!/^\d{4,8}$/.test(otpCode)) throw new EjarError({ message: 'Enter the code from the SMS.', kind: 'safety', operation: 'VerifyOtp' });
    return this.call('VerifyOtp', { contractId }, { json: { payload: challenge.payload, otp_challenge: challenge.otp_challenge, otp_code: otpCode } });
  }

  /** Rejection is processed directly by Ejar (no code). */
  async reject(r: RejectInput) {
    if (!r.customReason.trim()) throw new EjarError({ message: 'A rejection needs a written reason.', kind: 'safety', operation: 'UpdateContractStatus' });
    return this.call('UpdateContractStatus', { contractId: r.contractId }, {
      json: body({ id_number: r.idNumber, id_type: r.idType, user_response: '2', rejection_reason: r.reason, custom_reason: r.customReason.trim() }),
    });
  }

  // ---------------------------------------------------------------- office (UAT-32, UAT-33)

  async getBrokerageAgreements(page = 1) {
    return many(await this.call('GetBrokerageAgreements', {}, { query: { 'page[number]': page } }));
  }
}

/** Accepts `{data:{attributes}}`, `{data:{...}}` or a flat object; returns the flat attributes. */
function unwrap<T>(raw: unknown): T | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = (raw as { data?: unknown }).data;
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const attrs = (data as { attributes?: unknown }).attributes;
    return (attrs && typeof attrs === 'object' ? { ...(attrs as object), id: (data as { id?: unknown }).id } : data) as T;
  }
  return raw as T;
}

/** Ejar answers some writes as JSON:API and others as `{status, result, data:[…]}`; normalise both. */
function unwrapAny(raw: unknown): Array<Record<string, unknown> & { id: string }> {
  const data = (raw as { data?: unknown } | null)?.data;
  if (!data) return [];
  return many(raw);
}

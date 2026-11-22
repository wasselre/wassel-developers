/**
 * Every Ejar operation we use, as the UAT documents (v2.25, 2026-11-09) give it.
 *
 * Ejar documents almost every call only in its MoHo gateway form:
 *   `{gatewayBaseUrl}/{Operation}?ContractId=…&PartyId=…`
 * A few calls exist only on the direct host (`direct`). Calls the documents leave as
 * "Update soon" have neither and must come from `pathOverrides` in the connection.
 *
 * `params` maps our camelCase argument names to the query keys Ejar expects.
 * Source document for each line is in the comment, so a reviewer can check it.
 */
import type { HttpMethod } from './transport';

export interface OperationDef {
  method: HttpMethod;
  /** Gateway operation name, when documented. */
  gateway?: string;
  /** Direct-host path template, when documented, e.g. `/api/v1/ecrs/contracts/{contractId}/verify_otp`. */
  direct?: string;
  /** Our argument name → Ejar's gateway query key. */
  params?: Record<string, string>;
  /** False only for calls made before an office is activated (login, activation). */
  needsOffice?: boolean;
  /** Multipart upload (deed scans, proxy pictures, signed copies, property). */
  multipart?: boolean;
}

const C = { contractId: 'ContractId' };

export const OPERATIONS = {
  // Activation (UAT-03 §6, UAT-06). Direct host only; no gateway form documented.
  CreateActivationRequest: { method: 'POST', direct: '/api/v1/ext/platform/activation_requests', needsOffice: false },

  // Entities (UAT-25, UAT-26)
  GetIndividualEntity: { method: 'GET', gateway: 'GetIndividualEntity', params: { idNumber: 'id_number', idType: 'id_type' } },
  PostIndividualEntity: { method: 'POST', gateway: 'PostIndividualEntity' },
  PatchIndividualEntity: { method: 'PATCH', gateway: 'PatchIndividualEntity', params: { individualId: 'IndividualId' } },
  GetOrganizationEntity: { method: 'GET', gateway: 'GetOrganizationEntity', params: { registrationNumber: 'registration_number', registrationDate: 'registration_date' } },

  // IBAN (UAT-24)
  PostIndividualIBAN: { method: 'POST', gateway: 'PostIndividualIBAN', params: { entityUuid: 'IndividualUUID' } },
  PatchIndividualIBAN: { method: 'PATCH', gateway: 'PatchIndividualIBAN', params: { entityUuid: 'IndividualUUID', ibanId: 'IBANID' } },
  GetIndividualIBAN: { method: 'GET', gateway: 'GetIndividualIBAN', params: { entityUuid: 'IndividualUUID' } },
  PostOrganizationIBAN: { method: 'POST', gateway: 'PostOrganizationIBAN', params: { entityUuid: 'OrganizationUUID' } },
  PatchOrganizationIBAN: { method: 'PATCH', gateway: 'PatchOrganizationIBAN', params: { entityUuid: 'OrganizationUUID', ibanId: 'IBANID' } },
  GetOrganizationIBAN: { method: 'GET', gateway: 'GetOrganizationIBAN', params: { entityUuid: 'OrganizationUUID' } },

  // Title deeds and owners (UAT-28, UAT-29)
  GetOwnershipDocuments: { method: 'GET', gateway: 'GetOwnershipDocuments' },
  GetOwnershipDocumentDetail: { method: 'GET', gateway: 'GetOwnershipDocumentDetail', params: { documentId: 'DocumentId' } },
  PostOwnershipDocument: { method: 'POST', gateway: 'PostOwnershipDocument', multipart: true },
  PostOwnershipDocumentFindOrCreate: { method: 'POST', gateway: 'PostOwnershipDocumentFindOrCreate' },
  PostOwnershipDocumentFindOrCreateETD: { method: 'POST', gateway: 'PostOwnershipDocumentFindOrCreateETD' },
  PostOwnershipDocumentFindOrCreateRERTD: { method: 'POST', gateway: 'PostOwnershipDocumentFindOrCreateRERTD' },
  // UAT-28: not allowed for real-estate-registry deeds; scanned_documents are files.
  PatchOwnershipDocument: { method: 'PATCH', gateway: 'PatchOwnershipDocument', params: { documentId: 'DocumentId' }, multipart: true },
  GetOwnershipDocumentOwners: { method: 'GET', gateway: 'GetOwnershipDocumentOwners', params: { documentId: 'DocumentId' } },
  GetOwnershipDocumentOwner: { method: 'GET', gateway: 'GetOwnershipDocumentOwner', params: { documentId: 'DocumentId', ownerId: 'OwnerId' } },
  PostOwnershipDocumentOwner: { method: 'POST', gateway: 'PostOwnershipDocumentOwner', params: { documentId: 'DocumentId' } },
  PatchOwnershipDocumentOwner: { method: 'PATCH', gateway: 'PatchOwnershipDocumentOwner', params: { documentId: 'DocumentId', ownerId: 'OwnerId' } },
  DeleteOwnershipDocumentOwner: { method: 'DELETE', gateway: 'DeleteOwnershipDocumentOwner', params: { documentId: 'DocumentId', ownerId: 'OwnerId' } },

  // Properties and units (UAT-27, UAT-31)
  GetProperties: { method: 'GET', gateway: 'GetProperties' },
  PostProperty: { method: 'POST', gateway: 'PostProperty', multipart: true },
  GetPropertyUnits: { method: 'GET', gateway: 'GetPropertyUnits', params: { propertyId: 'PropertyId' } },
  PostUnit: { method: 'POST', gateway: 'PostUnit', params: { propertyId: 'PropertyId' } },

  // Contract (UAT-09, UAT-10)
  GetContracts: { method: 'GET', gateway: 'GetContracts' },
  GetContractDetails: { method: 'GET', gateway: 'GetContractDetails', params: C },
  PostContract: { method: 'POST', gateway: 'PostContract' },

  // Units on a contract (UAT-11)
  PostContractUnit: { method: 'POST', gateway: 'PostContractUnit', params: C },
  DeleteContractUnit: { method: 'DELETE', gateway: 'DeleteContractUnit', params: { ...C, unitId: 'UnitId' } },
  DeleteContractProperties: { method: 'DELETE', gateway: 'DeleteContractProperties', params: C },

  // Parties (UAT-12) and proxy documents (UAT-17)
  GetContractParties: { method: 'GET', gateway: 'GetContractParties', params: C },
  GetContractParty: { method: 'GET', gateway: 'GetContractParty', params: { ...C, partyId: 'PartyId' } },
  PostContractParty: { method: 'POST', gateway: 'PostContractParty', params: C },
  PatchContractParty: { method: 'PATCH', gateway: 'PatchContractParty', params: { ...C, partyId: 'PartyId' } },
  DeleteContractParty: { method: 'DELETE', gateway: 'DeleteContractParty', params: { ...C, partyId: 'PartyId' } },
  GetContractProxyDocuments: { method: 'GET', gateway: 'GetContractProxyDocuments', params: { ...C, partyId: 'PartyId' } },
  PostContractProxyDocuments: { method: 'POST', gateway: 'PostContractProxyDocuments', params: { ...C, partyId: 'PartyId' }, multipart: true },
  PatchContractProxyDocuments: { method: 'PATCH', gateway: 'PatchContractProxyDocuments', params: { ...C, partyId: 'PartyId', proxyDocumentId: 'ProxyDocumentId' }, multipart: true },
  DeleteContractProxyDocument: { method: 'DELETE', gateway: 'DeleteContractProxyDocument', params: { ...C, partyId: 'PartyId', proxyDocumentId: 'ProxyDocumentId' } },
  GetContentOfProxyDocumentsDownload: { method: 'GET', gateway: 'GetContentOfProxyDocumentsDownload', params: { ...C, partyId: 'PartyId', proxyDocumentId: 'ProxyDocumentId' } },

  // Signed copies for parties without Absher (UAT-13)
  PostContractSignedDocument: { method: 'POST', gateway: 'PostContractSignedDocument', params: { ...C, partyId: 'PartyId' }, multipart: true },
  PatchContractDocument: { method: 'PATCH', gateway: 'PatchContractDocument', params: { ...C, documentId: 'DocumentId' }, multipart: true },
  DeleteContractDocument: { method: 'DELETE', gateway: 'DeleteContractDocument', params: { ...C, documentId: 'DocumentId' } },
  GetContractDocumentDownload: { method: 'GET', gateway: 'GetContractDocumentDownload', params: { ...C, documentId: 'DocumentId' } },

  // Money (UAT-14)
  GetContractFinancialInformation: { method: 'GET', gateway: 'GetContractFinancialInformation', params: C },
  PostContractFinancialInformation: { method: 'POST', gateway: 'PostContractFinancialInformation', params: C },
  PatchContractFinancialInformation: { method: 'PATCH', gateway: 'PatchContractFinancialInformation', params: C },
  GetContractUnitServices: { method: 'GET', gateway: 'GetContractUnitServices', params: { ...C, contractUnitId: 'UnitId' } },
  PostContractUnitService: { method: 'POST', gateway: 'PostContractUnitService', params: { ...C, contractUnitId: 'UnitId' } },
  // UAT-14 itself is unsure of the key ("Not sure UnitId= or UnitId="); no service id is in the documented URL.
  PatchContractUnitService: { method: 'PATCH', gateway: 'PatchContractUnitService', params: { ...C, contractUnitId: 'UnitId' } },
  // Delete uses ContractUnitId (not UnitId) per UAT-14.
  DeleteContractUnitService: { method: 'DELETE', gateway: 'DeleteContractUnitService', params: { ...C, contractUnitId: 'ContractUnitId', unitServiceId: 'UnitServiceId' } },
  GetContractUnitRentalCap: { method: 'GET', gateway: 'GetContractUnitRentalCap', params: C },
  PatchContractUnitRent: { method: 'PATCH', gateway: 'PatchContractUnitRent', params: { ...C, contractUnitId: 'ContractUnitId' } },
  GetContractRentalFee: { method: 'GET', gateway: 'GetContractRentalFee', params: C },
  PostContractRentalFee: { method: 'POST', gateway: 'PostContractRentalFee', params: C },
  PatchContractRentalFee: { method: 'PATCH', gateway: 'PatchContractRentalFee', params: C },

  // Terms (UAT-15) and commercial extras (UAT-16)
  GetContractTermTemplates: { method: 'GET', gateway: 'GetContractTermTemplates', params: C },
  PostContractTerms: { method: 'POST', gateway: 'PostContractTerms', params: C },
  GetContractCustomTerms: { method: 'GET', gateway: 'GetContractCustomTerms', params: C },
  PostContractCustomTerms: { method: 'POST', gateway: 'PostContractCustomTerms', params: C },
  GetContractCommercialExtraInfo: { method: 'GET', gateway: 'GetContractCommercialExtraInfo', params: C },
  PostContractCommercialExtraInfo: { method: 'POST', gateway: 'PostContractCommercialExtraInfo', params: C },
  PatchContractCommercialExtraInfo: { method: 'PATCH', gateway: 'PatchContractCommercialExtraInfo', params: C },

  // After the contract is built (UAT-18 … UAT-23)
  PatchContractADNumber: { method: 'PATCH', gateway: 'PatchContractADNumber', params: C },
  PatchContractSubmit: { method: 'PATCH', gateway: 'PatchContractSubmit', params: C },
  GetContractStatus: { method: 'GET', gateway: 'GetContractStatus', params: { contractNumber: 'ContractNumber' } },
  DeleteContract: { method: 'DELETE', gateway: 'DeleteContract', params: C }, // archive a draft
  GetContractInvoices: { method: 'GET', gateway: 'GetContractInvoices', params: C },
  // Approve/reject: no path in any document yet ("Update soon"). Must come from pathOverrides.
  UpdateContractStatus: { method: 'PATCH' },
  // Verify OTP: direct path given in UAT-23; gateway "Update soon".
  VerifyOtp: { method: 'POST', direct: '/api/v1/ecrs/contracts/{contractId}/verify_otp' },

  // Brokerage agreements (UAT-32, read only) and office wallet (UAT-33)
  GetBrokerageAgreements: { method: 'GET', gateway: 'GetBrokerageAgreements' },
  GetBrokerageAgreement: { method: 'GET', gateway: 'GetBrokerageAgreement', params: { agreementId: 'Id' } },
  PostOfficeRecharge: { method: 'POST', gateway: 'PostOfficeRecharge' },
} satisfies Record<string, OperationDef>;

export type OperationName = keyof typeof OPERATIONS;

/** Builds the absolute URL for an operation, or explains why it cannot. */
export function operationUrl(
  name: OperationName,
  args: Record<string, string | number | undefined>,
  bases: { gatewayBaseUrl: string; directBaseUrl: string; pathOverrides?: Record<string, string> },
): string {
  const def: OperationDef = OPERATIONS[name];
  const override = bases.pathOverrides?.[name];
  const fill = (template: string) =>
    template.replace(/\{(\w+)\}/g, (_, key: string) => {
      const value = args[key];
      if (value === undefined || value === '') throw new Error(`Ejar ${name} needs ${key}.`);
      return encodeURIComponent(String(value));
    });

  if (override) return fill(override);
  if (def.gateway) {
    const url = new URL(`${trim(bases.gatewayBaseUrl)}/${def.gateway}`);
    for (const [ours, theirs] of Object.entries(def.params ?? {})) {
      const value = args[ours];
      if (value === undefined || value === '') throw new Error(`Ejar ${name} needs ${ours}.`);
      url.searchParams.set(theirs, String(value));
    }
    return url.toString();
  }
  if (def.direct) return trim(bases.directBaseUrl) + fill(def.direct);
  throw new Error(`Ejar has not published an address for ${name} yet; set it in pathOverrides.`);
}

function trim(base: string): string {
  return base.replace(/\/+$/, '');
}

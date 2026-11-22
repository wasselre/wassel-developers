import { beforeEach, describe, expect, it } from 'vitest';
import { EjarClient } from './client';
import { FakeEjar } from './fake';
import { OPERATIONS } from './operations';

/**
 * Every gateway operation named in NHC's ECRS documents (UAT-01 … UAT-33, v2.25), so a missing one
 * fails here. The rental score (Tech Hub, UAT-07/08) lives in its own client.
 */
const DOCUMENTED_GATEWAY = [
  'DeleteContract', 'DeleteContractDocument', 'DeleteContractParty', 'DeleteContractProperties', 'DeleteContractProxyDocument',
  'DeleteContractUnit', 'DeleteContractUnitService', 'DeleteOwnershipDocumentOwner', 'GetBrokerageAgreement', 'GetBrokerageAgreements',
  'GetContentOfProxyDocumentsDownload', 'GetContractCommercialExtraInfo', 'GetContractCustomTerms', 'GetContractDetails',
  'GetContractDocumentDownload', 'GetContractFinancialInformation', 'GetContractInvoices', 'GetContractParties', 'GetContractParty',
  'GetContractProxyDocuments', 'GetContractRentalFee', 'GetContractStatus', 'GetContractTermTemplates', 'GetContractUnitRentalCap',
  'GetContractUnitServices', 'GetContracts', 'GetIndividualEntity', 'GetIndividualIBAN', 'GetOrganizationEntity', 'GetOrganizationIBAN',
  'GetOwnershipDocumentDetail', 'GetOwnershipDocumentOwner', 'GetOwnershipDocumentOwners', 'GetOwnershipDocuments', 'GetProperties',
  'GetPropertyUnits', 'PatchContractADNumber', 'PatchContractCommercialExtraInfo', 'PatchContractDocument', 'PatchContractFinancialInformation',
  'PatchContractParty', 'PatchContractProxyDocuments', 'PatchContractRentalFee', 'PatchContractSubmit', 'PatchContractUnitRent',
  'PatchContractUnitService', 'PatchIndividualEntity', 'PatchIndividualIBAN', 'PatchOrganizationIBAN', 'PatchOwnershipDocument',
  'PatchOwnershipDocumentOwner', 'PostContract', 'PostContractCommercialExtraInfo', 'PostContractCustomTerms', 'PostContractFinancialInformation',
  'PostContractParty', 'PostContractProxyDocuments', 'PostContractRentalFee', 'PostContractSignedDocument', 'PostContractTerms',
  'PostContractUnit', 'PostContractUnitService', 'PostIndividualEntity', 'PostIndividualIBAN', 'PostOfficeRecharge', 'PostOrganizationIBAN',
  'PostOwnershipDocument', 'PostOwnershipDocumentFindOrCreate', 'PostOwnershipDocumentFindOrCreateETD', 'PostOwnershipDocumentFindOrCreateRERTD',
  'PostOwnershipDocumentOwner', 'PostProperty', 'PostUnit',
];

const OFFICE_CR = '7012345678';

async function office(fake: FakeEjar) {
  fake.addOffice({ crNumber: OFFICE_CR, registeredInEjar: true, falValid: true });
  const platform = EjarClient.create(fake.connection, fake.fetch);
  const activation = await platform.requestActivation({ crNumber: OFFICE_CR, requestedServices: ['ecrs'] });
  fake.managerResponds(activation.uuid, true);
  return { client: platform.forOffice(activation.uuid), bo: activation.uuid };
}

const form = (fields: Record<string, string>, file?: string) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  if (file) f.append(file, new Blob(['scan'], { type: 'application/pdf' }), 'scan.pdf');
  return f;
};

describe('every documented Ejar operation', () => {
  it('is in the connector, with the documented gateway name', () => {
    const ours = Object.values(OPERATIONS).map(d => (d as { gateway?: string }).gateway).filter(Boolean);
    expect(DOCUMENTED_GATEWAY.filter(name => !ours.includes(name))).toEqual([]);
    expect(DOCUMENTED_GATEWAY).toHaveLength(73);
  });

  it('keeps the direct-host and unpublished calls (activation, verify OTP, approve/reject)', () => {
    expect(OPERATIONS.CreateActivationRequest.direct).toBeDefined();
    expect(OPERATIONS.VerifyOtp.direct).toContain('verify_otp');
    expect('gateway' in OPERATIONS.UpdateContractStatus).toBe(false);
  });
});

describe('title deeds, owners, properties and units', () => {
  let fake: FakeEjar;
  beforeEach(() => { fake = new FakeEjar('2027-01-10'); });

  it('finds or creates a paper deed once, then lists and reads it', async () => {
    const { client } = await office(fake);
    const a = await client.findOrCreateDeed({ type: 'paper_title_deed', documentNumber: '1234567880', issuedDate: '2023-03-02' });
    const b = await client.findOrCreateDeed({ type: 'paper_title_deed', documentNumber: '1234567880' });
    expect(b.id).toBe(a.id);
    expect((await client.listDeeds('paper_title_deed')).map(d => d.id)).toEqual([a.id]);
    expect((await client.listDeeds('hojjat'))).toEqual([]);
    expect((await client.getDeed(a.id)).document_number).toBe('1234567880');
  });

  it('refuses electronic and registry deeds on the local lookup, before reaching Ejar', async () => {
    const { client } = await office(fake);
    const before = fake.requests.length;
    await expect(client.findOrCreateDeed({ type: 'electronic_title_deed' as never, documentNumber: '1' })).rejects.toMatchObject({ kind: 'safety' });
    expect(fake.requests.length).toBe(before);
  });

  it('checks an electronic deed with the owner, and reports an owner mismatch as a conflict', async () => {
    const { client } = await office(fake);
    fake.mojDeeds.set('10112345678', '1011234567');
    const deed = await client.findOrCreateElectronicDeed({ documentNumber: '10112345678', ownerIdNumber: '1011234567', issuedDate: '1401-01-01' });
    expect(deed.ownership_document_type).toBe('electronic_title_deed');
    expect(await client.getDeedOwners(deed.id)).toHaveLength(1);
    await expect(client.findOrCreateElectronicDeed({ documentNumber: '10112345678', ownerIdNumber: '1099999999', issuedDate: '1401-01-01' }))
      .rejects.toMatchObject({ kind: 'conflict', httpStatus: 409 });
    const sent = fake.requests.at(-1)!.body as Record<string, unknown>;
    expect(sent.allow_owners_mismatch).toBe(false); // flat body, and never true unless a person decided
    expect('data' in sent).toBe(false);
  });

  it('finds a registry deed, but never lets it be changed', async () => {
    const { client } = await office(fake);
    fake.mojDeeds.set('20112345678', '1011234567');
    const deed = await client.findOrCreateRegistryDeed({ documentNumber: '20112345678', issuedDate: '1401-01-01' });
    await expect(client.updateDeed(deed.id, form({ ownership_document_type: 'real_estate_registry_title_deed' }))).rejects.toMatchObject({ kind: 'safety' });
    await expect(client.updateDeed(deed.id, form({ issued_by: 'x' }))).rejects.toMatchObject({ httpStatus: 422 });
  });

  it('creates a deed from a form, then adds, changes and removes its owners', async () => {
    const { client } = await office(fake);
    const deed = await client.createDeed(form({ ownership_document_type: 'hojjat', document_number: '988838', issued_date: '2005-09-09' }, 'scanned_documents[]'));
    expect(String(fake.requests.at(-1)!.body && (fake.requests.at(-1)!.body as Record<string, string>)['scanned_documents[]'])).toBe('[file]');
    await client.addDeedOwner(deed.id, { entityId: 'person-1', entityType: 'individual_entities', role: 'property_owner' });
    const [rep] = await client.addDeedOwner(deed.id, { entityId: 'person-2', entityType: 'individual_entities', role: 'owner_representative' });
    expect((fake.requests.at(-1)!.body as { data: { attributes: Record<string, unknown> } }).data.attributes.is_representative).toBe(true);
    await client.updateDeedOwner(deed.id, rep!.id, { entityId: 'person-2', entityType: 'individual_entities', role: 'property_owner' });
    expect((await client.getDeedOwner(deed.id, rep!.id)).role).toBe('property_owner');
    await client.removeDeedOwner(deed.id, rep!.id);
    const owners = await client.getDeedOwners(deed.id);
    expect(owners).toHaveLength(1);
    await expect(client.removeDeedOwner(deed.id, owners[0]!.id)).rejects.toMatchObject({ httpStatus: 422 }); // the last owner stays
  });

  it('adds a property on a deed and a unit on the property, and lists both', async () => {
    const { client } = await office(fake);
    const deed = await client.findOrCreateDeed({ type: 'other', documentNumber: '555' });
    const property = await client.addProperty(form({ ownership_document_id: deed.id, contract_type: 'residential' }));
    expect((await client.listProperties()).map(p => p.id)).toEqual([property.id]);
    const [unit] = await client.addUnit(property.id, { unit_type: 'apartment', unit_number: '12' });
    expect((await client.getPropertyUnits(property.id)).map(u => u.id)).toEqual([unit!.id]);
  });
});

describe('reading and correcting a draft', () => {
  let fake: FakeEjar;
  beforeEach(() => { fake = new FakeEjar('2027-01-10'); });

  async function draft(client: EjarClient, type: 'residential' | 'commercial' = 'residential') {
    fake.addUnit('u-1', 'p-1');
    fake.addUnit('u-2', 'p-1');
    const contract = await client.createContract({ contract_start_date: '2027-02-01', contract_end_date: '2028-01-31', contract_type: type, custom_terms_accepted: true });
    await client.attachUnits(contract.id, 'p-1', ['u-1', 'u-2']);
    return contract;
  }

  it('lists contracts and removes a unit, then the whole property', async () => {
    const { client } = await office(fake);
    const contract = await draft(client);
    expect((await client.listContracts()).map(c => c.id)).toEqual([contract.id]);
    await client.removeUnit(contract.id, 'u-2');
    expect(fake.contract(contract.id)!.units.map(u => u.unitId)).toEqual(['u-1']);
    await client.removeProperties(contract.id);
    expect(fake.contract(contract.id)!.units).toEqual([]);
  });

  it('reads, changes and removes a party and its proxy document', async () => {
    const { client } = await office(fake);
    const contract = await draft(client);
    const [tenant] = await client.addParty(contract.id, { role: 'tenant', entityId: 't-1', entityType: 'individual_entities' });
    await client.updateParty(contract.id, tenant!.id, { role: 'tenant_representative' });
    expect((await client.getParty(contract.id, tenant!.id)).role).toBe('tenant_representative');

    const [proxy] = await client.addProxyDocument(contract.id, tenant!.id, form({ document_type: 'nadarh', expiry_date: '2030-01-01' }, 'legal_document_picture[file]'));
    expect(await client.getProxyDocuments(contract.id, tenant!.id)).toHaveLength(1);
    await client.updateProxyDocument(contract.id, tenant!.id, proxy!.id, form({ expiry_date: '2031-01-01' }));
    const bytes = await client.downloadProxyDocument(contract.id, tenant!.id, proxy!.id);
    expect(new TextDecoder().decode(bytes)).toContain('%PDF');
    await client.removeProxyDocument(contract.id, tenant!.id, proxy!.id);
    expect(await client.getProxyDocuments(contract.id, tenant!.id)).toEqual([]);

    await client.removeParty(contract.id, tenant!.id);
    expect((await client.getParties(contract.id)).some(p => p.id === tenant!.id)).toBe(false);
  });

  it('replaces, downloads and removes a signed copy', async () => {
    const { client } = await office(fake);
    const contract = await draft(client);
    const [tenant] = await client.addParty(contract.id, { role: 'tenant', entityId: 't-1', entityType: 'individual_entities' });
    const [doc] = await client.uploadSignedCopy(contract.id, tenant!.id, form({}, 'scanned_contract_document'));
    await client.replaceSignedCopy(contract.id, doc!.id, form({}, 'scanned_contract_document'));
    expect((await client.downloadContractDocument(contract.id, doc!.id)).byteLength).toBeGreaterThan(0);
    await client.removeSignedCopy(contract.id, doc!.id);
    await expect(client.downloadContractDocument(contract.id, doc!.id)).rejects.toMatchObject({ httpStatus: 404 });
  });

  it('reads and corrects the money details, services and payment schedule', async () => {
    const { client } = await office(fake);
    const contract = await draft(client);
    await client.setFinancialInformation(contract.id, { security_deposit_required: false, late_fees_charged_required: false, brokerage_fee_required: false, iban_id: 'iban-1', iban_belong_to: 'lessor' });
    await client.updateFinancialInformation(contract.id, { security_deposit_required: true });
    expect((await client.getFinancialInformation(contract.id)).security_deposit_required).toBe(true);

    const caps = await client.getRentalCaps(contract.id);
    for (const cap of caps) await client.setUnitRent(contract.id, cap.contractUnitId, 30_000);
    const unit = caps[0]!.contractUnitId;
    const [svc] = await client.addUnitService(contract.id, unit, { utility_service_type: 'water', to_be_paid_by: 'metered_fee' });
    await client.setRentalFee(contract.id, { billing_type: 'monthly', utilities_and_services_required: true });
    await client.updateUnitService(contract.id, unit, { utility_service_type: 'water', to_be_paid_by: 'fixed_fee' });
    expect((await client.getUnitServices(contract.id, unit))[0]!.to_be_paid_by).toBe('fixed_fee');
    expect(fake.contract(contract.id)!.rentalFee).toBe(false); // the schedule must be set again (UAT-14)

    await client.updateRentalFee(contract.id, { billing_type: 'quarterly' });
    expect((await client.getRentalFee(contract.id)).billing_type).toBe('quarterly');
    expect((fake.requests.at(-2)!.body as { data: { attributes: Record<string, unknown> } }).data.attributes.rent_type).toBe('for_each_unit');

    await client.removeUnitService(contract.id, unit, svc!.id);
    expect(fake.requests.at(-1)!.url).toContain('ContractUnitId='); // delete uses ContractUnitId, not UnitId
    expect(await client.getUnitServices(contract.id, unit)).toEqual([]);
  });

  it('adds and reads custom terms, and refuses empty ones locally', async () => {
    const { client } = await office(fake);
    const contract = await draft(client);
    await expect(client.setCustomTerms(contract.id, '   ')).rejects.toMatchObject({ kind: 'safety' });
    await client.setCustomTerms(contract.id, '  The tenant may not sublet.  ');
    expect((fake.requests.at(-1)!.body as { data: { attributes: { content: string } } }).data.attributes.content).toBe('The tenant may not sublet.');
    expect((await client.getCustomTerms(contract.id)).map(t => t.content)).toEqual(['The tenant may not sublet.']);
  });

  it('sets, changes and reads commercial extras only on a commercial contract', async () => {
    const { client } = await office(fake);
    const residential = await draft(client);
    await expect(client.setCommercialExtraInfo(residential.id, { sign_location: 'roof' })).rejects.toMatchObject({ httpStatus: 422 });

    const commercial = await client.createContract({ contract_start_date: '2027-02-01', contract_end_date: '2028-01-31', contract_type: 'commercial', custom_terms_accepted: false });
    await client.setCommercialExtraInfo(commercial.id, { insurance_policy_number: 'P-1', sign_location: 'roof' });
    await client.updateCommercialExtraInfo(commercial.id, { sign_location: 'front' });
    expect((await client.getCommercialExtraInfo(commercial.id)).sign_location).toBe('front');
  });

  it('refuses to change a contract that is no longer a draft', async () => {
    const { client } = await office(fake);
    const contract = await draft(client);
    await client.archiveDraft(contract.id);
    await expect(client.removeUnit(contract.id, 'u-1')).rejects.toMatchObject({ httpStatus: 422 });
  });
});

describe('people, IBANs and the office', () => {
  let fake: FakeEjar;
  beforeEach(() => { fake = new FakeEjar('2027-01-10'); });

  it('updates a person and an IBAN and reads IBANs', async () => {
    const { client } = await office(fake);
    expect((await client.updateIndividual('ind-1', { phone: '+966500000000' })).id).toBe('ind-1');
    await client.updateIban('organization', 'org-1', 'iban-9', { alias_name: 'Main' });
    expect(fake.requests.at(-1)!.url).toContain('PatchOrganizationIBAN');
    expect(await client.getIbans('individual', 'ind-1')).toEqual([]);
  });

  it('reads one brokerage agreement', async () => {
    const { client, bo } = await office(fake);
    fake.agreements.set(bo, [{ id: 'ba-1', number: 'BA-100', state: 'active' }]);
    expect((await client.getBrokerageAgreement('ba-1')).state).toBe('active');
    await expect(client.getBrokerageAgreement('ba-2')).rejects.toMatchObject({ httpStatus: 404 });
  });

  it('tops up the office wallet only with a whole positive amount and a purpose', async () => {
    const { client } = await office(fake);
    const before = fake.requests.length;
    await expect(client.rechargeOfficeWallet(0, 'autoRenewal')).rejects.toMatchObject({ kind: 'safety' });
    await expect(client.rechargeOfficeWallet(99.5, 'autoRenewal')).rejects.toMatchObject({ kind: 'safety' });
    await expect(client.rechargeOfficeWallet(100, ' ')).rejects.toMatchObject({ kind: 'safety' });
    expect(fake.requests.length).toBe(before);
    await client.rechargeOfficeWallet(1000, 'autoRenewal');
    expect(fake.recharges).toEqual([expect.objectContaining({ amount: 1000, purpose: 'autoRenewal' })]);
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { EjarClient } from './client';
import { EjarError } from './errors';
import { FakeEjar, FAKE_GATEWAY } from './fake';
import { operationUrl } from './operations';
import { EjarTransport } from './transport';
import * as v from './validators';
import { MANDATORY_TERM_TEMPLATE_IDS } from './types';

const OFFICE_CR = '7012345678';
const mandatoryTerms = MANDATORY_TERM_TEMPLATE_IDS.map(id => ({ term_template_id: id, term_template_key: `term_${id}`, enabled: true, answers: {} }));

async function activatedOffice(fake: FakeEjar) {
  fake.addOffice({ crNumber: OFFICE_CR, registeredInEjar: true, falValid: true });
  const platform = EjarClient.create(fake.connection, fake.fetch);
  const activation = await platform.requestActivation({ crNumber: OFFICE_CR, requestedServices: ['ecrs'] });
  fake.managerResponds(activation.uuid, true);
  return { platform, office: platform.forOffice(activation.uuid), activation };
}

async function draftWithUnits(office: EjarClient, fake: FakeEjar, cap = 0) {
  fake.addUnit('u-1', 'p-1', cap);
  const contract = await office.createContract({ contract_start_date: '2027-02-01', contract_end_date: '2028-01-31', contract_type: 'residential', custom_terms_accepted: false });
  await office.attachUnits(contract.id, 'p-1', ['u-1']);
  return contract;
}

describe('Ejar connector against the fake Ejar', () => {
  let fake: FakeEjar;
  beforeEach(() => { fake = new FakeEjar('2027-01-10'); });

  it('runs the whole journey: activation, contract, submit, OTP approval, active', async () => {
    const { office, activation } = await activatedOffice(fake);
    expect(activation.request_status).toBe('pending');

    const contract = await draftWithUnits(office, fake, 50_000);
    expect(contract.state).toBe('draft');

    await office.addParty(contract.id, { role: 'tenant', entityId: 'tenant-uuid', entityType: 'individual_entities' });
    await office.setFinancialInformation(contract.id, { security_deposit_required: false, late_fees_charged_required: false, brokerage_fee_required: false, iban_id: 'iban-1', iban_belong_to: 'lessor' });

    const [cap] = await office.getRentalCaps(contract.id);
    expect(cap!.rentalCap).toBe(50_000);
    expect(v.checkUnitRent(cap!, 40_000)).toEqual([]);
    await office.setUnitRent(contract.id, cap!.contractUnitId, 40_000);
    await office.addUnitService(contract.id, cap!.contractUnitId, { utility_service_type: 'water', to_be_paid_by: 'metered_fee' });
    await office.setRentalFee(contract.id, { billing_type: 'monthly', utilities_and_services_required: true });
    await office.setTerms(contract.id, { term_type: 'residential', ejar_fees_paid_by: 'brokerage_office', answers: mandatoryTerms });

    const submitted = await office.submit(contract.id);
    expect(submitted.state).toBe('submitted');

    const parties = await office.getParties(contract.id) as Array<{ role: string; id_number: string }>;
    for (const p of parties) {
      const challenge = await office.startApproval({ contractId: contract.id, idNumber: p.id_number, idType: 'national_id' });
      await office.verifyOtp(contract.id, challenge, fake.otpCode);
    }
    const status = await office.getStatus(contract.contract_number);
    expect(status.contract_status).toBe('active');
  });

  it('always asks Ejar for an SMS code: never sends otp=false', async () => {
    const { office } = await activatedOffice(fake);
    const contract = await draftWithUnits(office, fake);
    fake.contract(contract.id)!.state = 'submitted';
    await office.startApproval({ contractId: contract.id, idNumber: '1000000001', idType: 'national_id' });
    const approvals = fake.requests.filter(r => r.url.endsWith('/update_contract_status'));
    expect(approvals).toHaveLength(1);
    expect((approvals[0]!.body as { data: { attributes: Record<string, unknown> } }).data.attributes.otp).toBe('true');
  });

  it('sends the raw JWT (no Bearer), X-EPID and the office BO UUID on business calls', async () => {
    const { office, activation } = await activatedOffice(fake);
    await office.createContract({ contract_start_date: '2027-02-01', contract_end_date: '2027-12-31', contract_type: 'residential', custom_terms_accepted: false });
    const call = fake.requests.find(r => r.url === `${FAKE_GATEWAY}/PostContract`)!;
    expect(call.headers.authorization).toMatch(/^fake\.jwt\./);
    expect(call.headers['x-epid']).toBe(fake.epId);
    expect(call.headers['x-client-bo-uuid']).toBe(activation.uuid);
  });

  it('refuses business calls without an office, before reaching Ejar', async () => {
    const platform = EjarClient.create(fake.connection, fake.fetch);
    await expect(platform.createContract({ contract_start_date: '2027-02-01', contract_end_date: '2027-12-31', contract_type: 'residential', custom_terms_accepted: false }))
      .rejects.toMatchObject({ kind: 'safety' });
    expect(fake.requests).toHaveLength(0);
  });

  it('cannot act for an office before its manager approves', async () => {
    fake.addOffice({ crNumber: OFFICE_CR, registeredInEjar: true, falValid: true });
    const platform = EjarClient.create(fake.connection, fake.fetch);
    const a = await platform.requestActivation({ crNumber: OFFICE_CR, requestedServices: ['ecrs'] });
    await expect(platform.forOffice(a.uuid).createContract({ contract_start_date: '2027-02-01', contract_end_date: '2027-12-31', contract_type: 'residential', custom_terms_accepted: false }))
      .rejects.toMatchObject({ kind: 'auth', httpStatus: 403 });
  });

  it.each([
    [{ registeredInEjar: false, falValid: true }, 'E1.2'],
    [{ registeredInEjar: true, suspended: true, falValid: true }, 'E1.3'],
    [{ registeredInEjar: true, falValid: false }, 'E1.4'],
  ])('maps activation refusals to their E1 code (%o → %s)', async (office, code) => {
    fake.addOffice({ crNumber: OFFICE_CR, ...office });
    const platform = EjarClient.create(fake.connection, fake.fetch);
    const error = await platform.requestActivation({ crNumber: OFFICE_CR, requestedServices: ['ecrs'] }).catch(e => e as EjarError);
    expect(error).toBeInstanceOf(EjarError);
    expect(error).toMatchObject({ kind: 'activation', code });
    expect((error as EjarError).messageAr).toBeTruthy();
  });

  it('refuses a duplicate activation request (E1.6)', async () => {
    fake.addOffice({ crNumber: OFFICE_CR, registeredInEjar: true, falValid: true });
    const platform = EjarClient.create(fake.connection, fake.fetch);
    await platform.requestActivation({ crNumber: OFFICE_CR, requestedServices: ['ecrs'] });
    await expect(platform.requestActivation({ crNumber: OFFICE_CR, requestedServices: ['ecrs'] })).rejects.toMatchObject({ code: 'E1.6' });
  });

  it('logs in again once when the token expires', async () => {
    const { office } = await activatedOffice(fake);
    fake.expireTokens();
    await office.createContract({ contract_start_date: '2027-02-01', contract_end_date: '2027-12-31', contract_type: 'residential', custom_terms_accepted: false });
    expect(fake.requests.filter(r => r.url.endsWith('/auth/api_users/login'))).toHaveLength(2);
  });

  it('surfaces the rental cap refusal with Ejar\'s text', async () => {
    const { office } = await activatedOffice(fake);
    const contract = await draftWithUnits(office, fake, 30_000);
    const [cap] = await office.getRentalCaps(contract.id);
    const error = await office.setUnitRent(contract.id, cap!.contractUnitId, 31_000).catch(e => e as EjarError);
    expect(error).toMatchObject({ kind: 'validation', httpStatus: 422 });
    expect((error as EjarError).messageEn).toBe('Rental unit rental limit exceeded');
  });

  it('refuses to submit an incomplete contract without calling submit', async () => {
    const { office } = await activatedOffice(fake);
    const contract = await draftWithUnits(office, fake);
    await expect(office.submit(contract.id)).rejects.toMatchObject({ kind: 'safety' });
    expect(fake.requests.some(r => r.url.includes('PatchContractSubmit'))).toBe(false);
  });

  it.each([[503, 3], [500, 1]])('retries a POST only when Ejar refused it unprocessed (status %i → %i calls)', async (status, expected) => {
    let calls = 0;
    const flaky: typeof fetch = async (input, init) => {
      if (String(input).endsWith('/PostContract')) { calls += 1; return new Response('', { status }); }
      return fake.fetch(input, init);
    };
    const { activation } = await activatedOffice(fake);
    const office = new EjarClient(new EjarTransport({ ...fake.connection, maxRetries: 2 }, flaky, async () => {})).forOffice(activation.uuid);
    // 503 means Ejar did not take the call, so repeating it cannot create a second contract; 500 might have.
    await expect(office.createContract({ contract_start_date: '2027-02-01', contract_end_date: '2027-12-31', contract_type: 'residential', custom_terms_accepted: false }))
      .rejects.toMatchObject({ kind: 'unavailable' });
    expect(calls).toBe(expected);
  });

  it('archives only drafts', async () => {
    const { office } = await activatedOffice(fake);
    const contract = await draftWithUnits(office, fake);
    await office.archiveDraft(contract.id);
    expect(fake.contract(contract.id)!.state).toBe('archived');
  });
});

describe('operation addresses', () => {
  const bases = { gatewayBaseUrl: 'https://gw.example/ecrs', directBaseUrl: 'https://direct.example' };

  it('uses the gateway form with Ejar\'s query keys', () => {
    expect(operationUrl('PatchContractUnitRent', { contractId: 'c1', contractUnitId: '7' }, bases)).toBe('https://gw.example/ecrs/PatchContractUnitRent?ContractId=c1&ContractUnitId=7');
  });

  it('uses the direct host for verify OTP and activation', () => {
    expect(operationUrl('VerifyOtp', { contractId: 'c1' }, bases)).toBe('https://direct.example/api/v1/ecrs/contracts/c1/verify_otp');
    expect(operationUrl('CreateActivationRequest', {}, bases)).toBe('https://direct.example/api/v1/ext/platform/activation_requests');
  });

  it('refuses approve/reject until Ejar publishes its address', () => {
    expect(() => operationUrl('UpdateContractStatus', { contractId: 'c1' }, bases)).toThrow(/pathOverrides/);
  });

  it('refuses a missing argument instead of sending an empty one', () => {
    expect(() => operationUrl('GetContractDetails', {}, bases)).toThrow(/contractId/);
  });
});

describe('validators', () => {
  it('checks the National Address formats', () => {
    expect(v.checkNationalAddress({ building_number: '1234', postal_code: '12345', additional_number: '5678' })).toEqual([]);
    expect(v.checkNationalAddress({ building_number: '123', postal_code: '1234', additional_number: '56789' }).map(p => p.field)).toEqual(['building_number', 'postal_code', 'additional_number']);
  });

  it('needs rooms for the unit types Ejar lists', () => {
    expect(v.checkUnit({ unit_type: 'studio' })).toHaveLength(1);
    expect(v.checkUnit({ unit_type: 'studio', rooms: 1 })).toEqual([]);
    expect(v.checkUnit({ unit_type: 'apartment' })).toEqual([]);
    expect(v.checkUnit({ unit_type: 'mansion' })[0]!.field).toBe('unit_type');
  });

  it('needs a valid IBAN and the account holder name', () => {
    const syntheticIban = 'SA' + '0'.repeat(22); // built at runtime: no real account number in the repository
    expect(v.checkIban({ iban_number: syntheticIban, alias_name: 'Holder' })).toEqual([]);
    expect(v.checkIban({ iban_number: 'SA12', alias_name: '' })).toHaveLength(2);
  });

  it('refuses past or same-day start dates and impossible dates', () => {
    const base = { contract_type: 'residential' as const, custom_terms_accepted: false };
    expect(v.checkContractDates({ ...base, contract_start_date: '2027-01-10', contract_end_date: '2027-12-31' }, '2027-01-10')[0]!.field).toBe('contract_start_date');
    expect(v.checkContractDates({ ...base, contract_start_date: '2027-02-30', contract_end_date: '2027-12-31' }, '2027-01-10')[0]!.field).toBe('contract_start_date');
    expect(v.checkContractDates({ ...base, contract_start_date: '2027-02-01', contract_end_date: '2027-12-31' }, '2027-01-10')).toEqual([]);
  });

  it('warns, but does not block, above the 2.5% brokerage fee', () => {
    const problems = v.checkFinancial({ security_deposit_required: false, late_fees_charged_required: false, brokerage_fee_required: true, brokerage_fee: { amount: 3000, currency: 'SAR' }, brokerage_fee_paid_by: 'tenant', brokerage_fee_due_date: '2027-02-01', iban_id: 'x' }, 100_000);
    expect(problems).toHaveLength(1);
    expect(problems[0]!.level).toBe('warning');
    expect(v.blocking(problems)).toBe(false);
  });

  it('checks SEC and Marafiq account formats', () => {
    expect(v.checkServiceAccount('sec', '12345678901')).toEqual([]);
    expect(v.checkServiceAccount('sec', '012345678901')).toEqual([]);
    expect(v.checkServiceAccount('sec', '01234567890')).toHaveLength(1);
    expect(v.checkServiceAccount('marafiq', '12345678')).toEqual([]);
  });

  it('requires the mandatory terms', () => {
    expect(v.checkTerms(mandatoryTerms)).toEqual([]);
    expect(v.checkTerms(mandatoryTerms.slice(1))).toHaveLength(1);
  });
});

describe('review fixes', () => {
  it('does not log in again on a 403 refusal (only 401 or E1256 means an expired token)', async () => {
    const fake = new FakeEjar('2027-01-10');
    fake.addOffice({ crNumber: OFFICE_CR, registeredInEjar: true, falValid: true });
    const platform = EjarClient.create(fake.connection, fake.fetch);
    const a = await platform.requestActivation({ crNumber: OFFICE_CR, requestedServices: ['ecrs'] });
    await platform.forOffice(a.uuid).createContract({ contract_start_date: '2027-02-01', contract_end_date: '2027-12-31', contract_type: 'residential', custom_terms_accepted: false }).catch(() => undefined);
    expect(fake.requests.filter(r => r.url.endsWith('/auth/api_users/login'))).toHaveLength(1);
    expect(fake.requests.filter(r => r.url.endsWith('/PostContract'))).toHaveLength(1);
  });

  it('reads a one-element list as one resource and types any other shape as an EjarError', async () => {
    const { one } = await import('./jsonapi');
    expect(one({ data: [{ id: 'c1', type: 'contracts', attributes: { state: 'draft' } }] })).toMatchObject({ id: 'c1', state: 'draft' });
    for (const bad of [{ data: [] }, { data: [{ id: 'a', type: 't', attributes: {} }, { id: 'b', type: 't', attributes: {} }] }, {}, null]) {
      expect(() => one(bad, 'PostContract')).toThrow(EjarError);
    }
  });

  it('refuses to submit when Ejar sends no journey steps', async () => {
    const fake = new FakeEjar('2027-01-10');
    const { office } = await activatedOffice(fake);
    const contract = await draftWithUnits(office, fake);
    const original = fake.fetch;
    const noSteps: typeof fetch = async (input, init) => {
      const res = await original(input, init);
      if (!String(input).includes('GetContractDetails')) return res;
      const doc = await res.json() as { data: { attributes: Record<string, unknown> } };
      delete doc.data.attributes.journey_states;
      return new Response(JSON.stringify(doc), { status: 200 });
    };
    const bare = new EjarClient(new EjarTransport(fake.connection, noSteps)).forOffice(fake.requests.find(r => r.headers['x-client-bo-uuid'])!.headers['x-client-bo-uuid']!);
    await expect(bare.submit(contract.id)).rejects.toMatchObject({ kind: 'safety' });
    expect(fake.requests.some(r => r.url.includes('PatchContractSubmit'))).toBe(false);
  });

  it('reads the answer\'s body inside the guard: a body cut off half way is an EjarError of kind unavailable', async () => {
    const fake = new FakeEjar('2027-01-10');
    const { activation } = await activatedOffice(fake);
    const boUuid = activation.uuid;
    const cut: typeof fetch = async (input, init) => {
      if (String(input).includes('/GetContracts')) return { ok: true, status: 200, text: () => Promise.reject(new Error('terminated')) } as unknown as Response;
      return fake.fetch(input, init);
    };
    const client = new EjarClient(new EjarTransport({ ...fake.connection, maxRetries: 0 }, cut, async () => {})).forOffice(boUuid);
    await expect(client.listContracts()).rejects.toMatchObject({ kind: 'unavailable' });
  });

  it('fills an override path from camelCase placeholders', () => {
    const bases = { gatewayBaseUrl: 'https://gw.example/ecrs', directBaseUrl: 'https://direct.example', pathOverrides: { UpdateContractStatus: 'https://x.example/contracts/{contractId}/update_contract_status' } };
    expect(operationUrl('UpdateContractStatus', { contractId: 'c 1' }, bases)).toBe('https://x.example/contracts/c%201/update_contract_status');
  });
});

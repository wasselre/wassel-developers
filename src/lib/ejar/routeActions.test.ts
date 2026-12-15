import { beforeEach, describe, expect, it } from 'vitest';
import { EjarClient } from './client';
import { FakeEjar } from './fake';
import { EjarDbRefusal, officeMissing, runEjarAction, type EjarRouteDb } from './routeActions';

const CR = '7012345678';
const ACTOR = '00000000-0000-4000-8000-000000000201';
const OP = '00000000-0000-4000-8000-000000000301';

interface Office { cr_number: string | null; unified_number: string | null; fal_number: string | null; fal_expires_on: string | null; fal_expired: boolean; ejar_registered: boolean; activation_status: string; actor: string }

/** The database as /api/ejar sees it: the office row, the link, and what the service functions were asked to write. */
class FakeDb implements EjarRouteDb {
  office: Office = { cr_number: CR, unified_number: null, fal_number: '1100000001', fal_expires_on: '2027-12-31', fal_expired: false, ejar_registered: true, activation_status: 'not_requested', actor: ACTOR };
  link: { bo_uuid: string | null; activation_status: string } = { bo_uuid: null, activation_status: 'not_requested' };
  target: { contract_number: string; actor: string } | EjarDbRefusal = { contract_number: 'EJ-0001', actor: ACTOR };
  writes: Array<{ fn: string; args: Record<string, unknown> | undefined }> = [];

  async caller(fn: string): Promise<unknown> {
    if (fn === 'app_pm_ejar_activation_target') return { ...this.office };
    if (fn === 'app_pm_ejar_status_target') { if (this.target instanceof EjarDbRefusal) throw this.target; return this.target; }
    throw new Error(`unexpected caller ${fn}`);
  }

  async service(fn: string, args?: Record<string, unknown>): Promise<unknown> {
    if (fn === 'app_pm_ejar_link') return { ...this.link };
    this.writes.push({ fn, args });
    if (fn === 'app_pm_ejar_office_activation') {
      const p = args!.p_payload as { status: string; bo_uuid?: string };
      this.office.activation_status = p.status;
      this.link = { bo_uuid: p.status === 'refused' ? null : (p.bo_uuid ?? this.link.bo_uuid), activation_status: p.status };
      return { ok: true };
    }
    if (fn === 'app_pm_ejar_status_reading') return { ok: true };
    throw new Error(`unexpected service ${fn}`);
  }
}

describe('/api/ejar actions against the fake Ejar', () => {
  let fake: FakeEjar;
  let db: FakeDb;
  const deps = () => ({ db, connection: () => fake.connection, fetchImpl: fake.fetch });
  beforeEach(() => { fake = new FakeEjar('2027-01-10'); db = new FakeDb(); });

  it('sends the activation request and records it as pending with the BO UUID and who asked', async () => {
    fake.addOffice({ crNumber: CR, registeredInEjar: true, falValid: true });
    const res = await runEjarAction('activate', {}, deps());
    expect(res).toMatchObject({ status: 200, body: { ok: true, activation_status: 'pending' } });
    const write = db.writes.find(w => w.fn === 'app_pm_ejar_office_activation')!.args!.p_payload as Record<string, unknown>;
    expect(write).toMatchObject({ status: 'pending', requested_by: ACTOR });
    expect(write.bo_uuid).toEqual(expect.any(String));
    expect(res.body).not.toHaveProperty('bo_uuid');
  });

  it('refuses before calling Ejar when the office is missing what Ejar checks', async () => {
    db.office.ejar_registered = false;
    db.office.fal_expired = true;
    const res = await runEjarAction('activate', {}, deps());
    expect(res).toMatchObject({ status: 422, body: { error: 'ejar_office_incomplete', missing: ['ejar_registered', 'fal_expired'] } });
    expect(fake.requests).toHaveLength(0);
  });

  it('never sends a second request while one is pending or linked', async () => {
    db.office.activation_status = 'pending';
    expect((await runEjarAction('activate', {}, deps())).body.error).toBe('ejar_link_open');
    expect(fake.requests).toHaveLength(0);
  });

  it('records Ejar\'s refusal with its code and its own words', async () => {
    fake.addOffice({ crNumber: CR, registeredInEjar: false, falValid: true });
    const res = await runEjarAction('activate', {}, deps());
    expect(res).toMatchObject({ status: 409, body: { error: 'ejar_activation_refused', ejar: { code: 'E1.2' } } });
    expect(db.writes[0]!.args!.p_payload).toMatchObject({ status: 'refused', code: 'E1.2', requested_by: ACTOR });
  });

  it('says the link is still pending until the manager approves, then records it as approved', async () => {
    fake.addOffice({ crNumber: CR, registeredInEjar: true, falValid: true });
    await runEjarAction('activate', {}, deps());
    expect((await runEjarAction('check_link', {}, deps())).body).toMatchObject({ activation_status: 'pending' });
    expect(db.writes.filter(w => w.fn === 'app_pm_ejar_office_activation')).toHaveLength(1);
    fake.managerResponds(db.link.bo_uuid!, true);
    expect((await runEjarAction('check_link', {}, deps())).body).toMatchObject({ activation_status: 'approved' });
    expect(db.writes.at(-1)!.args!.p_payload).toEqual({ status: 'approved' });
  });

  it('has nothing to check without a request', async () => {
    expect((await runEjarAction('check_link', {}, deps())).body.error).toBe('ejar_no_request');
  });

  it('reads a registered contract\'s status with the office\'s BO UUID and records it for the person who asked', async () => {
    fake.addOffice({ crNumber: CR, registeredInEjar: true, falValid: true });
    const platform = EjarClient.create(fake.connection, fake.fetch);
    const activation = await platform.requestActivation({ crNumber: CR, requestedServices: ['ecrs'] });
    fake.managerResponds(activation.uuid, true);
    const contract = await platform.forOffice(activation.uuid).createContract({ contract_start_date: '2027-02-01', contract_end_date: '2028-01-31', contract_type: 'residential', custom_terms_accepted: false });
    db.link = { bo_uuid: activation.uuid, activation_status: 'approved' };
    db.target = { contract_number: contract.contract_number, actor: ACTOR };
    const res = await runEjarAction('contract_status', { operationId: OP }, deps());
    expect(res).toMatchObject({ status: 200, body: { ok: true, ejar_status: 'draft' } });
    expect(db.writes.at(-1)).toMatchObject({ fn: 'app_pm_ejar_status_reading', args: { p_payload: { operation_id: OP, contract_status: 'draft', actor: ACTOR } } });
    const call = fake.requests.at(-1)!;
    expect(call.url).toContain('GetContractStatus');
    expect(call.headers['x-client-bo-uuid']).toBe(activation.uuid);
  });

  it('refuses a status check before the office is linked, or for a step the person cannot check', async () => {
    expect((await runEjarAction('contract_status', { operationId: OP }, deps())).body.error).toBe('ejar_not_linked');
    db.target = new EjarDbRefusal('ejar_status_not_registered', 409);
    expect(await runEjarAction('contract_status', { operationId: OP }, deps())).toEqual({ status: 409, body: { error: 'ejar_status_not_registered' } });
    expect((await runEjarAction('contract_status', { operationId: 'x' }, deps())).body.error).toBe('operation_required');
    expect(fake.requests).toHaveLength(0);
  });

  it('answers 503 when the deployment has no Ejar connection, and 400 to an unknown action', async () => {
    const off = { db, connection: () => { throw new Error('APP_EJAR_ENABLED'); }, fetchImpl: fake.fetch };
    expect((await runEjarAction('activate', {}, off))).toMatchObject({ status: 503, body: { error: 'ejar_not_configured' } });
    expect((await runEjarAction('submit_contract', {}, deps())).status).toBe(400);
  });

  it('lists what the office lacks in Ejar\'s order', () => {
    expect(officeMissing({})).toEqual(['ejar_registered', 'fal', 'cr']);
    expect(officeMissing({ ejar_registered: true, fal_number: '1', fal_expires_on: '2027-01-01', unified_number: '7001' })).toEqual([]);
  });
});

describe('/api/ejar send_lease against the fake Ejar', () => {
  const LEASE = '00000000-0000-4000-8000-000000000401';
  const OWNER_ID = '1000000001';
  let fake: FakeEjar;
  let bo: string;

  /** The database's side of a send: the claim, each saved step, the PDF once, and who asked. */
  class SendDb implements EjarRouteDb {
    journey: Record<string, unknown> = { id: '00000000-0000-4000-8000-000000000501', step: 'brokerage', status: 'running', attempting: null, contract_id: null,
      contract_number: null, last_write_at: null, entities: {}, refusal: null, pdf_saved: false };
    saves: Array<Record<string, unknown>> = [];
    pdfs = 0;
    refuseTarget: EjarDbRefusal | null = null;
    async caller(fn: string, args?: Record<string, unknown>) {
      if (fn !== 'app_pm_ejar_send_target') throw new Error(`unexpected caller ${fn}`);
      if (this.refuseTarget) throw this.refuseTarget;
      return { lease_id: args!.p_lease, actor: ACTOR };
    }
    async service(fn: string, args?: Record<string, unknown>) {
      const p = args!.p_payload as Record<string, unknown>;
      if (fn === 'app_pm_ejar_journey_claim') {
        return { token: 'tok-1', bo_uuid: bo, pdf_path: 'pm-ejar/00000000-0000-4000-8000-000000000601.pdf', journey: { ...this.journey }, known_contract_ids: [],
          package: { contract: { contract_start_date: '2027-02-01', contract_end_date: '2028-01-31', contract_type: 'residential', custom_terms_accepted: false },
            property_id: 'p-1', unit_ids: ['u-1'], unit_rent: '40000.00', billing_type: 'quarterly', deposit: '0.00',
            iban: { iban_number: 'SA' + '0'.repeat(22), alias_name: 'Test Owner' }, fees_paid_by: p.fees_paid_by,
            owners: [{ party_id: 'owner-1', name: 'Test Owner', kind: 'person', id_type: 'national_id', id_number: OWNER_ID }],
            tenants: [{ party_id: 'tenant-1', name: 'Test Tenant', kind: 'person', id_type: 'national_id', id_number: '1000000002', birth_date: '1990-01-01', birth_date_type: 'gregorian' }] } };
      }
      if (fn === 'app_pm_ejar_journey_save') {
        expect(p.token).toBe('tok-1');
        this.saves.push(p);
        this.journey = { ...p, pdf_saved: this.journey.pdf_saved };
        return { ok: true };
      }
      if (fn === 'app_pm_ejar_journey_pdf') { this.pdfs += 1; this.journey.pdf_saved = true; return { ok: true }; }
      throw new Error(`unexpected service ${fn}`);
    }
  }

  let db: SendDb;
  const stored: string[] = [];
  const deps = () => ({ db, connection: () => fake.connection, fetchImpl: fake.fetch, storeFile: async (path: string) => { stored.push(path); } });

  beforeEach(async () => {
    fake = new FakeEjar('2027-01-10');
    fake.addOffice({ crNumber: CR, registeredInEjar: true, falValid: true });
    fake.addUnit('u-1', 'p-1', 50_000);
    const platform = EjarClient.create(fake.connection, fake.fetch);
    bo = (await platform.requestActivation({ crNumber: CR, requestedServices: ['ecrs'] })).uuid;
    fake.managerResponds(bo, true);
    fake.agreements.set(bo, [{ id: 'ba-1', number: 'BA-1', state: 'active', ownerIdNumber: OWNER_ID }]);
    db = new SendDb();
    stored.length = 0;
  });

  it('sends the lease up to the parties\' approval, saving each step and releasing the lease at the end', async () => {
    const res = await runEjarAction('send_lease', { leaseId: LEASE, feesPaidBy: 'brokerage_office' }, deps());
    expect(res).toMatchObject({ status: 200, body: { ok: true, journey: { status: 'awaiting_parties', step: 'awaiting_parties' } } });
    expect(JSON.stringify(res.body)).not.toContain('1000000002');
    expect(db.saves.at(-1)).toMatchObject({ release: true, status: 'awaiting_parties' });
    expect(db.saves.some((s) => s.step === 'units' && s.contract_id)).toBe(true);
  });

  it('A11: refuses without the owner\'s brokerage agreement, names the owner and sends nothing', async () => {
    fake.agreements.set(bo, []);
    const before = fake.requests.length;
    const res = await runEjarAction('send_lease', { leaseId: LEASE, feesPaidBy: 'lessor' }, deps());
    expect(res).toMatchObject({ status: 409, body: { error: 'ejar_brokerage_missing', owners: ['Test Owner'] } });
    expect(fake.requests.slice(before).filter((r) => r.method !== 'GET' && !r.url.endsWith('/login'))).toEqual([]);
    expect(db.saves.at(-1)).toMatchObject({ status: 'refused', refusal: { code: 'ejar_brokerage_missing', owner_party_ids: ['owner-1'] } });
  });

  it('A12: once Ejar registers it, keeps the PDF once, whatever the number of sends', async () => {
    await runEjarAction('send_lease', { leaseId: LEASE, feesPaidBy: 'brokerage_office' }, deps());
    const contractId = String(db.journey.contract_id);
    const office = EjarClient.create(fake.connection, fake.fetch).forOffice(bo);
    for (const p of (await office.getParties(contractId)) as Array<{ id_number: string }>) {
      await office.verifyOtp(contractId, await office.startApproval({ contractId, idNumber: p.id_number, idType: 'national_id' }), fake.otpCode);
    }
    const done = await runEjarAction('send_lease', { leaseId: LEASE }, deps());
    expect(done.body).toMatchObject({ ok: true, journey: { status: 'registered', pdf_saved: true } });
    await runEjarAction('send_lease', { leaseId: LEASE }, deps());
    expect(db.pdfs).toBe(1);
    expect(stored).toEqual(['pm-ejar/00000000-0000-4000-8000-000000000601.pdf']);
  });

  it('refuses a missing lease, a person without the key, and a deployment without storage or Ejar', async () => {
    expect((await runEjarAction('send_lease', { leaseId: 'x' }, deps())).body.error).toBe('lease_required');
    expect((await runEjarAction('send_lease', { leaseId: LEASE, feesPaidBy: 'tenant' }, deps())).body.error).toBe('ejar_fees_payer');
    db.refuseTarget = new EjarDbRefusal('permission_required', 403);
    expect(await runEjarAction('send_lease', { leaseId: LEASE }, deps())).toEqual({ status: 403, body: { error: 'permission_required' } });
    db.refuseTarget = null;
    expect((await runEjarAction('send_lease', { leaseId: LEASE }, { ...deps(), storeFile: undefined })).body.error).toBe('ejar_not_configured');
    expect(fake.requests.filter((r) => !r.url.includes('activation_requests') && !r.url.includes('login'))).toEqual([]);
  });
});

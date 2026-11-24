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

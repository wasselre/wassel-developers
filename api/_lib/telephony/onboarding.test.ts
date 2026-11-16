import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthError } from '../auth.js';
import { onboardingAction, onboardingRoute, type OnboardingDependencies } from './onboarding.js';
import { createFakeHatifPartner, FAKE_CODE, type FakeHatifPartner } from './hatifPartnerFake.js';
import type { RpcClient } from './database.js';

const ACTOR = '00000000-0000-4000-8000-000000000001';
const CONNECTION = '00000000-0000-4000-8000-000000000002';
const details = { company_name_ar: 'شركة نموذج', company_name_en: 'Sample Co', cr_number: '', business_size: 3, owner_name: 'Sara', email: 'sara@example.invalid' };

/** A service database that records each apply and keeps the handles the endpoint reads back. */
function setup(partner: FakeHatifPartner | null = createFakeHatifPartner(), overrides: Partial<OnboardingDependencies> = {}) {
  const handles: Record<string, unknown> = { step: 'details', registration_id: null, connection_id: null, quote_id: null, plan_id: null, phone_number_id: null,
    mobile: null, company_name_ar: '', company_name_en: '', cr_number: null, business_size: 3, owner_name: 'Sara', email: 'sara@example.invalid' };
  const vault = new Map<string, string>();
  const applied: Array<{ action: string; payload: Record<string, unknown> }> = [];
  const serviceRpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === 'app_telephony_onboarding_handles') return { data: { ...handles }, error: null };
    if (name === 'app_telephony_credentials') return { data: { connection_id: CONNECTION, provider: 'hatif', status: 'draft', api_origin: null, client_id: vault.get('client_id'), client_secret: vault.get('client_secret') }, error: null };
    if (name === 'app_telephony_onboarding_apply') {
      const action = String(args.p_action), payload = args.p_payload as Record<string, unknown>;
      applied.push({ action, payload });
      if (action === 'registered') Object.assign(handles, { step: 'mobile_code', registration_id: payload.registration_id });
      if (action === 'mobile_verified') handles.step = 'email_code';
      if (action === 'completed') { vault.set('client_id', String(payload.client_id)); vault.set('client_secret', String(payload.client_secret)); Object.assign(handles, { step: 'plan', connection_id: CONNECTION }); }
      if (action === 'plan_chosen') Object.assign(handles, { step: 'number', plan_id: payload.plan_id });
      if (action === 'number_chosen') Object.assign(handles, { step: 'payment', phone_number_id: payload.phone_number_id });
      if (action === 'quote_created') handles.quote_id = payload.quote_id;
      return { data: { onboarding: { step: handles.step }, other_connection: false }, error: null };
    }
    return { data: null, error: { message: `unexpected ${name}` } };
  });
  const callerRpc = vi.fn(async (name: string) => ({ data: name === 'app_telephony_actor_id' ? ACTOR : { onboarding: null, other_connection: false }, error: null }));
  const deps: OnboardingDependencies = {
    requireModule: vi.fn(async () => ({ ok: true as const })),
    requirePermission: vi.fn(async () => {}),
    caller: () => ({ rpc: callerRpc }) as unknown as RpcClient,
    service: () => ({ rpc: serviceRpc }) as unknown as RpcClient,
    partner: () => partner,
    ...overrides,
  };
  return { deps, applied, vault, serviceRpc, callerRpc, handles };
}
const post = (body: unknown) => new Request('https://app.invalid/api/telephony/connection?flow=onboarding', { method: 'POST', headers: { Authorization: 'Bearer synthetic' }, body: JSON.stringify(body) });
const call = async (deps: OnboardingDependencies, body: Record<string, unknown>) => {
  const response = await onboardingAction(post(body), deps);
  return { status: response.status, body: await response.json() as Record<string, unknown> };
};

beforeEach(() => vi.restoreAllMocks());

describe('Hatif onboarding endpoint', () => {
  it('answers as a switched-off capability while the onboarding switch is off', async () => {
    const { deps, serviceRpc } = setup();
    const response = await onboardingRoute(post({ action: 'status' }), deps);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'CAPABILITY_DISABLED' });
    expect(deps.requireModule).not.toHaveBeenCalled();
    expect(serviceRpc).not.toHaveBeenCalled();
    expect((await onboardingRoute(post({ action: 'status' }), deps, true)).status).toBe(200);
  });

  it('refuses outside the calling module before permission or database work', async () => {
    const { deps, serviceRpc } = setup(undefined, { requireModule: vi.fn(async () => ({ ok: false as const, status: 403 as const, code: 'MODULE_NOT_IN_PLAN' as const })) });
    expect((await call(deps, { action: 'register', ...details })).status).toBe(403);
    expect(deps.requirePermission).not.toHaveBeenCalled();
    expect(serviceRpc).not.toHaveBeenCalled();
  });

  it('checks the one permission each action needs', async () => {
    const { deps } = setup();
    const seen: Record<string, unknown> = {};
    deps.requirePermission = vi.fn(async (_req, needs) => { seen[String(needs.map(n => n[1]))] = true; throw new AuthError(403, 'Workspace permission required.'); });
    for (const action of ['register', 'verify_mobile_code', 'choose_plan', 'create_payment_link', 'choose_number', 'contract_link', 'check_contract']) {
      expect((await call(deps, { action })).status).toBe(403);
    }
    expect(Object.keys(seen).sort()).toEqual(['calls.connection_manage.hatif_contract', 'calls.connection_manage.hatif_number', 'calls.connection_manage.hatif_plan', 'calls.connection_manage.hatif_register']);
    await call(deps, { action: 'status' });
    expect(Object.keys(seen)).toContain('calls.connection_manage.hatif_register,calls.connection_manage.hatif_plan,calls.connection_manage.hatif_number,calls.connection_manage.hatif_contract,calls.connection_manage');
  });

  it('says "waiting for Hatif" while there is no partner key', async () => {
    const { deps, applied } = setup(null);
    const result = await call(deps, { action: 'register', ...details, mobile: '+966500000001', terms_accepted: true });
    expect(result.status).toBe(503);
    expect(result.body.code).toBe('not_configured');
    expect(applied).toEqual([{ action: 'failed', payload: { for: 'registered', code: 'not_configured' } }]);
  });

  it('refuses a registration without the client accepting Hatif\'s terms, before calling Hatif', async () => {
    const partner = createFakeHatifPartner();
    const spy = vi.spyOn(partner, 'createRegistration');
    const { deps } = setup(partner);
    const result = await call(deps, { action: 'register', ...details, mobile: '+966500000001', terms_accepted: false });
    expect(result).toMatchObject({ status: 400, body: { code: 'invalid_input', field: 'terms' } });
    expect(spy).not.toHaveBeenCalled();
  });

  it('walks register → codes → key in Vault → plan → number → payment → contract, never returning or logging the key', async () => {
    const partner = createFakeHatifPartner();
    const { deps, applied, vault } = setup(partner);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await call(deps, { action: 'register', ...details, mobile: '+966500000001', terms_accepted: true })).status).toBe(200);
    const wrong = await call(deps, { action: 'verify_mobile_code', code: '9999' });
    expect(wrong).toMatchObject({ status: 400, body: { code: 'wrong_code' } });
    expect((await call(deps, { action: 'verify_mobile_code', code: FAKE_CODE })).status).toBe(200);
    const done = await call(deps, { action: 'verify_email_code', code: FAKE_CODE });
    expect(done.status).toBe(200);
    expect(vault.get('client_secret')).toBe(partner.issuedKeys[0]!.clientSecret);
    expect(JSON.stringify(done.body)).not.toContain(partner.issuedKeys[0]!.clientSecret);
    const plans = await call(deps, { action: 'plans' });
    const plan = (plans.body.plans as Array<{ id: string; price: number }>)[0]!;
    await call(deps, { action: 'choose_plan', plan_id: plan.id, plan_price: 1 });
    expect(applied.find(a => a.action === 'plan_chosen')!.payload.plan_price).toBe(plan.price);
    const numbers = await call(deps, { action: 'numbers', number_type: 'FixedNumber', region: 'Riyadh' });
    const number = (numbers.body.numbers as Array<{ id: string }>)[0]!;
    expect((await call(deps, { action: 'choose_number', phone_number_id: number.id, number_type: 'FixedNumber', region: 'Riyadh' })).status).toBe(200);
    expect((await call(deps, { action: 'create_payment_link' })).status).toBe(200);
    const quote = applied.find(a => a.action === 'quote_created')!.payload;
    expect(String(quote.payment_url)).toMatch(/^https:/);
    expect((await call(deps, { action: 'check_payment' })).body.state).toBeTruthy();
    expect(applied.filter(a => a.action === 'quote_status').at(-1)!.payload.paid).toBe(false);
    partner.pay();
    await call(deps, { action: 'check_payment' });
    expect(applied.filter(a => a.action === 'quote_status').at(-1)!.payload.paid).toBe(true);
    await call(deps, { action: 'contract_link' });
    partner.signContract();
    await call(deps, { action: 'check_contract' });
    expect(applied.at(-1)).toMatchObject({ action: 'contract_status', payload: { number_status: 6 } });
    const logged = log.mock.calls.flat().join(' ');
    expect(logged).not.toContain(partner.issuedKeys[0]!.clientSecret);
    expect(logged).not.toContain('9999');
    expect(applied.filter(a => a.action !== 'completed').some(a => JSON.stringify(a.payload).includes(partner.issuedKeys[0]!.clientSecret))).toBe(false);
  });

  it('skips the email code when the email already belongs to this mobile\'s Hatif account', async () => {
    const { deps, applied } = setup(createFakeHatifPartner({ existingAccount: true }));
    await call(deps, { action: 'register', ...details, mobile: '+966500000001', terms_accepted: true });
    await call(deps, { action: 'verify_mobile_code', code: FAKE_CODE });
    expect(applied.map(a => a.action)).toEqual(['registered', 'mobile_verified', 'email_code_sent', 'completed']);
  });

  it('records a refused step so the screen can show what happened after a reload', async () => {
    const partner = createFakeHatifPartner({ failNext: { completeRegistration: 'no_agreement' } });
    const { deps, applied } = setup(partner);
    await call(deps, { action: 'register', ...details, mobile: '+966500000001', terms_accepted: true });
    await call(deps, { action: 'verify_mobile_code', code: FAKE_CODE });
    const result = await call(deps, { action: 'verify_email_code', code: FAKE_CODE });
    expect(result).toMatchObject({ status: 409, body: { code: 'no_agreement' } });
    expect(applied.at(-1)).toEqual({ action: 'failed', payload: { for: 'email_verified', code: 'no_agreement' } });
    expect((await call(deps, { action: 'complete' })).status).toBe(200);
  });
});

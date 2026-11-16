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
  it('skips the chained payment link without the plan permission, and the chained contract link without the contract permission', async () => {
    const partner = createFakeHatifPartner();
    const quote = vi.spyOn(partner, 'createQuote');
    const activation = vi.spyOn(partner, 'activationLink');
    const { deps, applied, handles } = setup(partner);
    await call(deps, { action: 'register', ...details, mobile: '+966500000001', terms_accepted: true });
    await call(deps, { action: 'verify_mobile_code', code: FAKE_CODE });
    await call(deps, { action: 'verify_email_code', code: FAKE_CODE });
    const plans = (await call(deps, { action: 'plans' })).body.plans as Array<{ id: string }>;
    await call(deps, { action: 'choose_plan', plan_id: plans[0]!.id });
    const number = ((await call(deps, { action: 'numbers', number_type: 'MobileNumber' })).body.numbers as Array<{ id: string }>)[0]!;
    const without = (key: string) => vi.fn(async (_req: Request, needs: readonly (readonly [string, string])[]) => {
      if (needs.length === 1 && needs[0]![1] === key) throw new AuthError(403, 'Workspace permission required.');
    });
    deps.requirePermission = without('calls.connection_manage.hatif_plan');
    expect((await call(deps, { action: 'choose_number', phone_number_id: number.id, number_type: 'MobileNumber' })).status).toBe(200);
    expect(quote).not.toHaveBeenCalled();
    expect(applied.at(-1)!.action).toBe('number_chosen');
    deps.requirePermission = vi.fn(async () => {});
    await call(deps, { action: 'create_payment_link' });
    partner.pay();
    deps.requirePermission = without('calls.connection_manage.hatif_contract');
    expect((await call(deps, { action: 'check_payment' })).status).toBe(200);
    expect(activation).not.toHaveBeenCalled();
    expect(applied.at(-1)).toMatchObject({ action: 'quote_status', payload: { paid: true } });
    expect(handles.quote_id).toBeTruthy();
  });

  it('refuses a CR number that is not exactly 10 digits before calling Hatif', async () => {
    const partner = createFakeHatifPartner();
    const spy = vi.spyOn(partner, 'createRegistration');
    const { deps } = setup(partner);
    const result = await call(deps, { action: 'register', ...details, cr_number: '12345', mobile: '+966500000001', terms_accepted: true });
    expect(result).toMatchObject({ status: 400, body: { code: 'invalid_input', field: 'cr_number' } });
    expect(spy).not.toHaveBeenCalled();
  });


  it('counts a payment on an earlier link, restarts an expired registration and lets the person continue by hand', async () => {
    const partner = createFakeHatifPartner();
    const { deps, applied, handles } = setup(partner);
    await call(deps, { action: 'register', ...details, mobile: '+966500000001', terms_accepted: true });
    Object.assign(handles, { mobile: '+966500000001' });
    const firstRegistration = handles.registration_id;
    expect((await call(deps, { action: 'restart' })).status).toBe(200);
    expect(handles.registration_id).not.toBe(firstRegistration);
    expect(applied.at(-1)!.payload).toMatchObject({ terms_accepted: true, mobile: '+966500000001' });
    await call(deps, { action: 'verify_mobile_code', code: FAKE_CODE });
    await call(deps, { action: 'verify_email_code', code: FAKE_CODE });
    const plans = (await call(deps, { action: 'plans' })).body.plans as Array<{ id: string }>;
    await call(deps, { action: 'choose_plan', plan_id: plans[0]!.id });
    const number = ((await call(deps, { action: 'numbers', number_type: 'MobileNumber' })).body.numbers as Array<{ id: string }>)[0]!;
    await call(deps, { action: 'choose_number', phone_number_id: number.id, number_type: 'MobileNumber' });
    const first = String(applied.filter(a => a.action === 'quote_created').at(-1)!.payload.quote_id);
    await call(deps, { action: 'choose_plan', plan_id: plans[1]!.id });
    await call(deps, { action: 'create_payment_link' });
    Object.assign(handles, { earlier_quote_ids: [first] });
    partner.pay(first);
    await call(deps, { action: 'check_payment' });
    expect(applied.filter(a => a.action === 'quote_status').at(-1)!.payload).toMatchObject({ quote_id: first, paid: true });
    expect((await call(deps, { action: 'abandon' })).status).toBe(200);
    expect(applied.at(-1)!.action).toBe('abandon');
  });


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

  it('needs calls.connection_manage first, then the one step permission each action needs', async () => {
    const { deps } = setup();
    const seen: string[][] = [];
    deps.requirePermission = vi.fn(async (_req, needs) => { seen.push(needs.map(n => n[1])); });
    const keysFor = async (action: string) => { seen.length = 0; await call(deps, { action }); return seen.map(n => n.join(',')); };
    const any = 'calls.connection_manage.hatif_register,calls.connection_manage.hatif_plan,calls.connection_manage.hatif_number,calls.connection_manage.hatif_contract';
    expect(await keysFor('status')).toEqual(['calls.connection_manage', any]);
    expect(await keysFor('check_payment')).toEqual(['calls.connection_manage', any]);
    expect((await keysFor('choose_plan'))).toEqual(['calls.connection_manage', 'calls.connection_manage.hatif_plan']);
    expect((await keysFor('choose_number'))).toEqual(['calls.connection_manage', 'calls.connection_manage.hatif_number']);
    expect((await keysFor('contract_link'))).toEqual(['calls.connection_manage', 'calls.connection_manage.hatif_contract']);
    expect((await keysFor('abandon'))).toEqual(['calls.connection_manage', 'calls.connection_manage.hatif_register']);
  });

  it('refuses a step permission without the parent calls.connection_manage, before any database work', async () => {
    const { deps, serviceRpc } = setup();
    deps.requirePermission = vi.fn(async (_req, needs) => { if (needs.some(n => n[1] === 'calls.connection_manage')) throw new AuthError(403, 'Workspace permission required.'); });
    expect((await call(deps, { action: 'choose_plan', plan_id: '00000000-0000-4000-9000-000000000011' })).status).toBe(403);
    expect(serviceRpc).not.toHaveBeenCalled();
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
    // Choosing the number makes the payment link at once (BW-9).
    const quote = applied.find(a => a.action === 'quote_created')!.payload;
    expect(String(quote.payment_url)).toMatch(/^https:/);
    expect((await call(deps, { action: 'check_payment' })).body.state).toBeTruthy();
    expect(applied.filter(a => a.action === 'quote_status').at(-1)!.payload.paid).toBe(false);
    partner.pay();
    await call(deps, { action: 'check_payment' });
    expect(applied.filter(a => a.action === 'quote_status').at(-1)!.payload.paid).toBe(true);
    // The contract link follows the payment by itself (BW-9).
    expect(applied.at(-1)!.action).toBe('activation_link');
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

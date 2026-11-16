// Contract tests for the Hatif Partner adapter. Request and response bodies are the published examples and
// schemas (docs/calling/providers/hatif.md §9); no request leaves the test.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  contractStage, createLiveHatifPartner, hatifPartnerPathAllowed, HatifPartnerError, permitsHatifPartner, quoteExpired, quotePaid,
} from './hatifPartner.js';
import { createFakeHatifPartner, FAKE_CODE } from './hatifPartnerFake.js';
import { permitsTelephony } from './egress.js';
import { telephonyOnboardingEnabled, telephonyPathEnabled } from '../../../src/lib/isolation/telephony.js';
import config from '../../../config/telephony.json';

const REG = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const WS = '5fa85f64-5717-4562-b3fc-2c963f66afa7';
const USER = '6fa85f64-5717-4562-b3fc-2c963f66afa8';
const PLAN = '7fa85f64-5717-4562-b3fc-2c963f66afa9';
const NUMBER = '8fa85f64-5717-4562-b3fc-2c963f66afaa';
const QUOTE = '9fa85f64-5717-4562-b3fc-2c963f66afab';
const partnerKey = { clientId: 'synthetic-partner', clientSecret: 'synthetic-partner-secret' };
const workspaceKey = { clientId: 'synthetic-workspace', clientSecret: 'synthetic-workspace-secret' };
const details = { companyNameAr: 'شركة نموذج', companyNameEn: 'Acme Coffee', crNumber: null, businessSize: 1 as const, name: 'Sara Ahmed', email: 'sara@acme.example' };

type Seen = { method: string; url: URL; body: string; auth: string | null };
function transport(routes: Record<string, { status?: number; body?: unknown }>) {
  const seen: Seen[] = [];
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    seen.push({ method, url, body: String(init?.body ?? ''), auth: headers.get('Authorization') });
    if (url.pathname === '/connect/token') return Response.json({ access_token: `token-${new URLSearchParams(String(init?.body)).get('scope')}`, expires_in: 1295999 });
    const route = routes[`${method} ${url.pathname}`];
    if (!route) throw new Error(`unexpected ${method} ${url.pathname}`);
    return route.body === undefined ? new Response(null, { status: route.status ?? 204 }) : typeof route.body === 'string'
      ? new Response(route.body, { status: route.status ?? 200 }) : Response.json(route.body, { status: route.status ?? 200 });
  });
  return { fn: fn as unknown as typeof fetch, seen };
}

afterEach(() => vi.restoreAllMocks());

describe('Hatif Partner adapter: published contract', () => {
  it('creates a registration with the published body, on the partner token, and reads the published answer', async () => {
    const t = transport({ 'POST /v1/partner-api/registrations': { body: { registrationId: REG, expiresAt: '2026-11-17T10:00:00Z' } } });
    const api = createLiveHatifPartner({ partnerKey, industryCode: 7, transport: t.fn });
    await expect(api.createRegistration({ ...details, mobileNumber: '+966500000001', agreedToTermsOfService: true })).resolves.toEqual({ registrationId: REG, expiresAt: '2026-11-17T10:00:00Z' });
    const token = t.seen[0]!;
    expect(token.method).toBe('POST');
    expect(Object.fromEntries(new URLSearchParams(token.body))).toEqual({ client_id: 'synthetic-partner', client_secret: 'synthetic-partner-secret', grant_type: 'client_credentials', scope: 'PartnerAPI' });
    const call = t.seen[1]!;
    expect(call.url.origin).toBe('https://api.voxa.sa');
    expect(call.auth).toBe('Bearer token-PartnerAPI');
    expect(JSON.parse(call.body)).toEqual({
      companyNameAr: 'شركة نموذج', companyNameEn: 'Acme Coffee', crNumber: null, businessSize: 1, industry: 7, name: 'Sara Ahmed',
      email: 'sara@acme.example', mobileNumber: '+966500000001', agreedToTermsOfService: true,
    });
  });

  it('refuses to register while the real-estate industry code is unconfirmed', async () => {
    const t = transport({});
    const api = createLiveHatifPartner({ partnerKey, industryCode: null, transport: t.fn });
    await expect(api.createRegistration({ ...details, mobileNumber: '+966500000001', agreedToTermsOfService: true })).rejects.toMatchObject({ code: 'not_configured' });
    expect(config.partnerOnboarding.industryCode).toBeNull();
  });

  it('maps every published registration error to a plain failure', async () => {
    const cases: Array<[string, number, string, (api: ReturnType<typeof createLiveHatifPartner>) => Promise<unknown>]> = [
      ['POST /v1/partner-api/registrations', 404, 'mobile_elsewhere', api => api.createRegistration({ ...details, mobileNumber: '+966500000001', agreedToTermsOfService: true })],
      ['POST /v1/partner-api/registrations', 429, 'too_many_codes', api => api.createRegistration({ ...details, mobileNumber: '+966500000001', agreedToTermsOfService: true })],
      ['POST /v1/partner-api/registrations', 400, 'detail_refused', api => api.createRegistration({ ...details, mobileNumber: '+966500000001', agreedToTermsOfService: true })],
      [`POST /v1/partner-api/registrations/${REG}/verify-mobile`, 400, 'wrong_code', api => api.verifyMobileCode(REG, '1234')],
      [`POST /v1/partner-api/registrations/${REG}/email-otp`, 400, 'detail_refused', api => api.sendEmailCode(REG)],
      [`POST /v1/partner-api/registrations/${REG}/email-otp`, 404, 'not_verified', api => api.sendEmailCode(REG)],
      [`POST /v1/partner-api/registrations/${REG}/verify-email`, 400, 'wrong_code', api => api.verifyEmailCode(REG, '1234')],
      [`POST /v1/partner-api/registrations/${REG}/complete`, 400, 'not_verified', api => api.completeRegistration(REG, 'Wassel')],
      [`POST /v1/partner-api/registrations/${REG}/complete`, 404, 'not_found', api => api.completeRegistration(REG, 'Wassel')],
      [`POST /v1/partner-api/registrations/${REG}/complete`, 409, 'no_agreement', api => api.completeRegistration(REG, 'Wassel')],
      [`POST /v1/partner-api/registrations/${REG}/complete`, 503, 'unavailable', api => api.completeRegistration(REG, 'Wassel')],
    ];
    for (const [route, status, code, run] of cases) {
      const api = createLiveHatifPartner({ partnerKey, industryCode: 7, transport: transport({ [route]: { status, body: '' } }).fn });
      await expect(run(api), `${route} ${status}`).rejects.toMatchObject({ code, status });
    }
  });

  it('verifies codes with the published OtpCode body and reads the existing-account flags', async () => {
    const t = transport({
      [`POST /v1/partner-api/registrations/${REG}/verify-mobile`]: { body: { success: true, hasExistingUser: true } },
      [`POST /v1/partner-api/registrations/${REG}/email-otp`]: { body: { success: true, requiresEmailVerification: false } },
      [`POST /v1/partner-api/registrations/${REG}/mobile-otp`]: { body: '' },
      [`PUT /v1/partner-api/registrations/${REG}`]: { status: 204 },
    });
    const api = createLiveHatifPartner({ partnerKey, industryCode: 7, transport: t.fn });
    await expect(api.verifyMobileCode(REG, '1234')).resolves.toEqual({ hasExistingUser: true });
    expect(JSON.parse(t.seen.find(s => s.url.pathname.endsWith('/verify-mobile'))!.body)).toEqual({ otpCode: '1234' });
    await expect(api.sendEmailCode(REG)).resolves.toEqual({ requiresEmailVerification: false });
    await expect(api.resendMobileCode(REG)).resolves.toBeUndefined();
    await expect(api.updateRegistration(REG, details)).resolves.toBeUndefined();
    expect(t.seen.filter(s => s.url.pathname === '/connect/token')).toHaveLength(1);
  });

  it('completes a registration into the workspace key exactly as published', async () => {
    const t = transport({ [`POST /v1/partner-api/registrations/${REG}/complete`]: { body: {
      workspaceId: WS, userId: USER, apiCredential: { clientId: 'ws-client', clientSecret: 'ws-secret-shown-once', description: 'Wassel', createdAt: '2026-11-16T10:00:00Z' },
    } } });
    const api = createLiveHatifPartner({ partnerKey, industryCode: 7, transport: t.fn });
    await expect(api.completeRegistration(REG, 'Wassel')).resolves.toEqual({ workspaceId: WS, userId: USER, key: { clientId: 'ws-client', clientSecret: 'ws-secret-shown-once' } });
    expect(JSON.parse(t.seen[1]!.body)).toEqual({ apiKeyDescription: 'Wassel' });
  });

  it('reads the catalog, numbers, quote and activation link on the workspace token (VoxaAPI)', async () => {
    const quote = { id: QUOTE, status: 'Pending', amount: 299000, vatAmount: 44850, totalAmount: 343850, paymentUrl: 'https://pay.example.invalid/q', expiresAt: '2026-11-23T10:00:00Z' };
    const t = transport({
      'GET /v1/partner-api/workspace/catalog': { body: { isTrial: true, currentPlanId: null, subscriptionEndDate: null, maxDiscountRate: 10,
        plans: [{ id: PLAN, nameEn: 'Builder', nameAr: 'المؤسس', price: 299000, setupFee: 0, billingCycleType: 'Monthly', includedNumberChoices: ['FixedNumber'] }] } },
      'GET /v1/partner-api/workspace/available-numbers': { body: [{ id: NUMBER, number: '+966112345678', type: 'FixedNumber', region: 'Riyadh' }] },
      'POST /v1/partner-api/workspace/quotes': { body: quote },
      [`GET /v1/partner-api/workspace/quotes/${QUOTE}`]: { body: { ...quote, status: 'Paid' } },
      'POST /v1/partner-api/workspace/activation-link': { body: { url: 'https://app.hatif.io/ar/activate/sample' } },
      'GET /v1/channels/service-account': { body: { items: [{ id: NUMBER, phoneNumber: { number: '+966112345678', phoneNumberStatus: 5 } }] } },
    });
    const api = createLiveHatifPartner({ partnerKey, industryCode: 7, transport: t.fn });
    const catalog = await api.catalog(workspaceKey);
    expect(catalog.plans[0]).toMatchObject({ id: PLAN, nameEn: 'Builder', price: 299000 });
    expect(await api.availableNumbers(workspaceKey, 'FixedNumber', 'Riyadh')).toEqual([{ id: NUMBER, number: '+966112345678', type: 'FixedNumber', region: 'Riyadh' }]);
    expect(t.seen.find(s => s.url.pathname.endsWith('/available-numbers'))!.url.search).toBe('?type=FixedNumber&region=Riyadh');
    expect(await api.createQuote(workspaceKey, { planId: PLAN, phoneNumberId: NUMBER, expirationDays: 7 })).toEqual(quote);
    expect(JSON.parse(t.seen.find(s => s.url.pathname === '/v1/partner-api/workspace/quotes')!.body)).toEqual({ planId: PLAN, phoneNumberId: NUMBER, expirationDays: 7 });
    expect(quotePaid(await api.quote(workspaceKey, QUOTE))).toBe(true);
    expect(await api.activationLink(workspaceKey)).toBe('https://app.hatif.io/ar/activate/sample');
    expect(await api.numberStatus(workspaceKey)).toEqual({ number: '+966112345678', status: 5 });
    const token = t.seen.find(s => s.url.pathname === '/connect/token')!;
    expect(new URLSearchParams(token.body).get('scope')).toBe('VoxaAPI');
    expect(t.seen.filter(s => s.url.pathname !== '/connect/token').every(s => s.auth === 'Bearer token-VoxaAPI')).toBe(true);
  });

  it('maps the published Voxa error codes of quotes and the activation link', async () => {
    const run = async (route: string, status: number, body: string, call: (api: ReturnType<typeof createLiveHatifPartner>) => Promise<unknown>) =>
      call(createLiveHatifPartner({ partnerKey, industryCode: 7, transport: transport({ [route]: { status, body } }).fn })).catch((e: HatifPartnerError) => [e.code, e.providerCode]);
    expect(await run('POST /v1/partner-api/workspace/activation-link', 409, '{"error":{"code":"Voxa:ActivationLinkRevoked"}}', a => a.activationLink(workspaceKey))).toEqual(['link_revoked', 'Voxa:ActivationLinkRevoked']);
    expect(await run('POST /v1/partner-api/workspace/activation-link', 409, '{"error":{"code":"Voxa:TrialWorkspaceHasNoActivationLink"}}', a => a.activationLink(workspaceKey))).toEqual(['trial_no_contract', 'Voxa:TrialWorkspaceHasNoActivationLink']);
    expect(await run('POST /v1/partner-api/workspace/activation-link', 403, '{"error":{"code":"Voxa:Partners:AccessNotGranted"}}', a => a.activationLink(workspaceKey))).toEqual(['access_not_granted', 'Voxa:Partners:AccessNotGranted']);
    expect(await run('POST /v1/partner-api/workspace/quotes', 400, '', a => a.createQuote(workspaceKey, { planId: PLAN, phoneNumberId: null, expirationDays: 7 }))).toEqual(['plan_not_eligible', null]);
  });

  it('refuses an unreadable answer and a payment link that is not https', async () => {
    const api = createLiveHatifPartner({ partnerKey, industryCode: 7, transport: transport({
      [`POST /v1/partner-api/registrations/${REG}/complete`]: { body: { workspaceId: WS, userId: USER, apiCredential: { clientId: 'x' } } },
      'POST /v1/partner-api/workspace/quotes': { body: { id: QUOTE, status: 'Pending', amount: 1, vatAmount: 0, totalAmount: 1, paymentUrl: 'javascript:alert(1)', expiresAt: null } },
    }).fn });
    await expect(api.completeRegistration(REG, 'Wassel')).rejects.toMatchObject({ code: 'invalid_response' });
    await expect(api.createQuote(workspaceKey, { planId: PLAN, phoneNumberId: null, expirationDays: 7 })).rejects.toMatchObject({ code: 'invalid_response' });
  });
});

describe('Hatif Partner egress stays closed', () => {
  it('ships switched off', () => {
    expect(config.partnerOnboarding.enabled).toBe(false);
    expect(telephonyOnboardingEnabled()).toBe(false);
    expect(telephonyOnboardingEnabled(true, false)).toBe(false);
    expect(telephonyOnboardingEnabled(false, true)).toBe(false);
    expect(telephonyOnboardingEnabled(true, true)).toBe(true);
    // No separate entry point: the onboarding rides on the calling path, behind its own switch.
    expect(telephonyPathEnabled('/api/telephony/onboarding', true)).toBe(false);
  });

  it('has no live allowlist entry: the reviewed permit refuses while off, and the calling permit never covers partner paths', async () => {
    const partner = new URL(`https://api.voxa.sa/v1/partner-api/registrations/${REG}/complete`);
    expect(hatifPartnerPathAllowed(partner, 'POST')).toBe(true);
    expect(permitsHatifPartner(partner, 'POST', { HATIF_PARTNER_ENABLED: 'true' })).toBe(false);
    vi.stubEnv('TELEPHONY_ENABLED', 'true');
    expect(await permitsTelephony(partner, 'POST', async () => true)).toBe(false);
    vi.unstubAllEnvs();
  });

  it('allows only the published partner paths and methods', () => {
    const ok = (path: string, method: string) => hatifPartnerPathAllowed(new URL(path, 'https://api.voxa.sa'), method);
    expect(ok('/v1/partner-api/workspace/catalog', 'GET')).toBe(true);
    expect(ok('/v1/partner-api/workspace/catalog', 'POST')).toBe(false);
    expect(ok(`/v1/partner-api/customers/${WS}/api-credentials`, 'POST')).toBe(false);
    expect(ok('/v1/partner-api/workspace/phone-number', 'POST')).toBe(false);
    expect(ok('/v1/partner-api/registrations/not-a-uuid/complete', 'POST')).toBe(false);
    expect(hatifPartnerPathAllowed(new URL('https://evil.example/v1/partner-api/registrations'), 'POST')).toBe(false);
  });
});

describe('helpers', () => {
  it('reads quote and number states', () => {
    expect(quotePaid({ status: 'Paid' })).toBe(true);
    expect(quotePaid({ status: 'Pending' })).toBe(false);
    expect(quoteExpired({ status: 'Pending', expiresAt: '2000-01-01T00:00:00Z' })).toBe(true);
    expect(quoteExpired({ status: 'Paid', expiresAt: '2000-01-01T00:00:00Z' })).toBe(false);
    expect([5, 6, 2, null].map(contractStage)).toEqual(['waiting_for_contract', 'hatif_review', 'active', 'unknown']);
  });
});

describe('fake adapter', () => {
  it('walks the whole published flow and returns a new key on a repeated complete', async () => {
    const fake = createFakeHatifPartner();
    const { registrationId } = await fake.createRegistration({ ...details, mobileNumber: '+966500000001', agreedToTermsOfService: true });
    await expect(fake.verifyMobileCode(registrationId, '0000')).rejects.toMatchObject({ code: 'wrong_code' });
    await fake.verifyMobileCode(registrationId, FAKE_CODE);
    expect(await fake.sendEmailCode(registrationId)).toEqual({ requiresEmailVerification: true });
    await expect(fake.completeRegistration(registrationId, 'Wassel')).rejects.toMatchObject({ code: 'not_verified' });
    await fake.verifyEmailCode(registrationId, FAKE_CODE);
    const first = await fake.completeRegistration(registrationId, 'Wassel');
    const again = await fake.completeRegistration(registrationId, 'Wassel');
    expect(again.workspaceId).toBe(first.workspaceId);
    expect(again.key.clientSecret).not.toBe(first.key.clientSecret);
    const plan = (await fake.catalog(first.key)).plans[0]!;
    const number = (await fake.availableNumbers(first.key, 'FixedNumber', 'Riyadh'))[0]!;
    const quote = await fake.createQuote(first.key, { planId: plan.id, phoneNumberId: number.id, expirationDays: 7 });
    await expect(fake.activationLink(first.key)).rejects.toMatchObject({ code: 'trial_no_contract' });
    fake.pay(quote.id);
    expect(quotePaid(await fake.quote(first.key, quote.id))).toBe(true);
    expect(await fake.activationLink(first.key)).toMatch(/^https:/);
    expect((await fake.numberStatus(first.key)).status).toBe(5);
    fake.signContract();
    expect((await fake.numberStatus(first.key)).status).toBe(6);
  });
});

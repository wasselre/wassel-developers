// Automatic Hatif onboarding through Hatif's Partner API (Sales V1 S6, docs/calling.md), served by the calling entry
// point as POST /api/telephony/connection?flow=onboarding. It answers only while config/telephony.json
// `partnerOnboarding.enabled` and the calling capability are both on, which they are not: Wassel holds no partner key
// yet. Every action checks its own Technical permission here and again in SQL.
import { AuthError, jsonError } from '../auth.js';
import { makeServiceClient } from '../serviceClient.js';
import { requirePermission, type Need } from '../workspaceAccess.js';
import { requireModule, type ModuleGateResult } from '../modules.js';
import { telephonyCallerClient, type RpcClient } from './database.js';
import { parseTelephonyCredentials } from './providers.js';
import {
  createLiveHatifPartner, HatifPartnerError, NUMBER_REGIONS, NUMBER_TYPES, quoteExpired, quotePaid,
  type BusinessSize, type HatifPartnerApi, type HatifPartnerFailure, type NumberRegion, type NumberType, type RegistrationDetails, type WorkspaceKey,
} from './hatifPartner.js';
import { telephony } from '../../../config/runtimeBindings.js';
import { telephonyOnboardingEnabled } from '../../../src/lib/isolation/telephony.js';

export type OnboardingDependencies = {
  requireModule: (key: string) => Promise<ModuleGateResult>;
  requirePermission: (req: Request, needs: readonly Need[]) => Promise<void>;
  caller: (req: Request) => RpcClient;
  service: () => RpcClient | null;
  /** Null while the partner key is missing: every Hatif step then says "waiting for Hatif". */
  partner: () => HatifPartnerApi | null;
};

function livePartner(): HatifPartnerApi | null {
  const clientId = process.env.HATIF_PARTNER_CLIENT_ID, clientSecret = process.env.HATIF_PARTNER_CLIENT_SECRET;
  if (!telephonyOnboardingEnabled() || process.env.HATIF_PARTNER_ENABLED !== 'true' || !clientId || !clientSecret) return null;
  return createLiveHatifPartner({ partnerKey: { clientId, clientSecret }, industryCode: telephony.partnerOnboarding.industryCode });
}

const liveDependencies: OnboardingDependencies = {
  requireModule, requirePermission, caller: telephonyCallerClient,
  service: () => makeServiceClient('api:telephony-onboarding'), partner: livePartner,
};

const REGISTER: Need = ['technical', 'calls.connection_manage.hatif_register'];
const PLAN: Need = ['technical', 'calls.connection_manage.hatif_plan'];
const NUMBER: Need = ['technical', 'calls.connection_manage.hatif_number'];
const CONTRACT: Need = ['technical', 'calls.connection_manage.hatif_contract'];
/** Every action needs the parent permission AND its step permission (review BW-3); reads take any step permission. */
const PARENT: Need = ['technical', 'calls.connection_manage'];
const ANY_STEP: readonly Need[] = [REGISTER, PLAN, NUMBER, CONTRACT];
const ACTIONS: Record<string, readonly Need[]> = {
  status: ANY_STEP, check_payment: ANY_STEP, check_contract: ANY_STEP,
  register: [REGISTER], restart: [REGISTER], update_details: [REGISTER], resend_mobile_code: [REGISTER], verify_mobile_code: [REGISTER],
  send_email_code: [REGISTER], verify_email_code: [REGISTER], complete: [REGISTER], cancel: [REGISTER], abandon: [REGISTER],
  plans: [PLAN], choose_plan: [PLAN], create_payment_link: [PLAN],
  numbers: [NUMBER], choose_number: [NUMBER],
  contract_link: [CONTRACT],
};
/** The SQL action each browser action is recorded under when Hatif refuses it. */
const RECORDED_AS: Record<string, string> = {
  register: 'registered', restart: 'registered', update_details: 'details_updated', resend_mobile_code: 'mobile_code_sent', verify_mobile_code: 'mobile_verified',
  send_email_code: 'email_code_sent', verify_email_code: 'email_verified', complete: 'completed', plans: 'plan_chosen', choose_plan: 'plan_chosen',
  create_payment_link: 'quote_created', check_payment: 'quote_status', numbers: 'number_chosen', choose_number: 'number_chosen',
  contract_link: 'activation_link', check_contract: 'contract_status',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const respond = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
class InputError extends Error {}

type Handles = {
  step: string; registration_id: string | null; connection_id: string | null; quote_id: string | null; plan_id: string | null;
  phone_number_id: string | null; mobile: string | null; company_name_ar: string; company_name_en: string; cr_number: string | null;
  business_size: number | null; owner_name: string; email: string; earlier_quote_ids?: string[]; paid?: boolean; activation_url?: string | null;
} | null;

async function rpc<T>(db: RpcClient, name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (error) {
    if (/permission required|permission denied/i.test(error.message)) throw new AuthError(403, 'Workspace permission required.');
    throw new AuthError(409, 'That step is not open right now. Reload the page.');
  }
  return data as T;
}

const text = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : '';

function details(body: Record<string, unknown>): RegistrationDetails {
  const companyNameAr = text(body.company_name_ar, 256), companyNameEn = text(body.company_name_en, 256);
  const name = text(body.owner_name, 100), email = text(body.email, 254);
  const crNumber = text(body.cr_number, 32) || null;
  const size = Number(body.business_size);
  if (!companyNameAr && !companyNameEn) throw new InputError('company_name');
  if (!name) throw new InputError('owner_name');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new InputError('email');
  if (crNumber && !/^[0-9]{10}$/.test(crNumber)) throw new InputError('cr_number');
  if (![1, 2, 3, 4, 5].includes(size)) throw new InputError('business_size');
  return { companyNameAr, companyNameEn, crNumber, businessSize: size as BusinessSize, name, email };
}
const detailsPayload = (d: RegistrationDetails) => ({
  company_name_ar: d.companyNameAr, company_name_en: d.companyNameEn, cr_number: d.crNumber, business_size: d.businessSize, owner_name: d.name, email: d.email,
});
const storedDetails = (h: NonNullable<Handles>): RegistrationDetails => ({
  companyNameAr: h.company_name_ar, companyNameEn: h.company_name_en, crNumber: h.cr_number,
  businessSize: (h.business_size ?? 5) as BusinessSize, name: h.owner_name, email: h.email,
});
const code = (value: unknown) => {
  const digits = typeof value === 'string' ? value.replace(/\s/g, '') : '';
  if (!/^[0-9]{4}$/.test(digits)) throw new InputError('code');
  return digits;
};

export async function onboardingAction(req: Request, deps: OnboardingDependencies = liveDependencies): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, 'Method not allowed.');
  const gate = await deps.requireModule('calling');
  if (!gate.ok) return respond({ error: gate.status === 403 ? "This module is not in this company's plan." : 'Module state is temporarily unavailable.', code: gate.code }, gate.status);
  let body: Record<string, unknown>;
  try {
    const raw = await req.text();
    if (raw.length > 16_000) return jsonError(413, 'Request is too large.');
    const value = JSON.parse(raw || '{}') as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return jsonError(400, 'A JSON object is required.');
    body = value as Record<string, unknown>;
  } catch { return jsonError(400, 'Invalid JSON.'); }
  const action = typeof body.action === 'string' ? body.action : 'status';
  const needs = ACTIONS[action];
  if (!needs) return jsonError(400, 'Unknown onboarding action.');

  let service: RpcClient | null = null;
  let actor: string | null = null;
  try {
    await deps.requirePermission(req, [PARENT]);
    await deps.requirePermission(req, needs);
    const caller = deps.caller(req);
    if (action === 'status') {
      // partner_ready tells the screen up front that Hatif's side is not set up yet ("waiting for Hatif").
      const state = await rpc<Record<string, unknown>>(caller, 'app_telephony_onboarding_status', {});
      return respond({ state: { ...state, partner_ready: deps.partner() !== null } });
    }
    service = deps.service();
    if (!service) return jsonError(503, 'Phone onboarding service is unavailable.');
    actor = await rpc<string | null>(caller, 'app_telephony_actor_id', {});
    if (!actor || !UUID.test(actor)) throw new AuthError(403, 'Workspace permission required.');
    const db = service, who = actor;
    /** A chained step only runs for someone who holds its own permission; otherwise the screen offers its button (RV-S6-R1-01). */
    const holds = (need: Need) => deps.requirePermission(req, [need]).then(() => true, () => false);
    const apply = (name: string, payload: Record<string, unknown> = {}) => rpc<unknown>(db, 'app_telephony_onboarding_apply', { p_actor: who, p_action: name, p_payload: payload });
    const handles = await rpc<Handles>(db, 'app_telephony_onboarding_handles', {});

    if (action === 'cancel') return respond({ state: await apply('cancel') });
    // The account exists: leave the card and continue by hand; the draft connection and its key stay (BW-1).
    if (action === 'abandon') return respond({ state: await apply('abandon') });

    const partner = deps.partner();
    if (!partner) throw new HatifPartnerError('not_configured');
    const registration = () => {
      if (!handles?.registration_id) throw new AuthError(409, 'That step is not open right now. Reload the page.');
      return handles.registration_id;
    };
    const workspaceKey = async (): Promise<WorkspaceKey> => {
      if (!handles?.connection_id) throw new AuthError(409, 'That step is not open right now. Reload the page.');
      const credentials = parseTelephonyCredentials(await rpc<unknown>(db, 'app_telephony_credentials', { p_id: handles.connection_id }));
      return { clientId: credentials.client_id, clientSecret: credentials.client_secret };
    };
    const complete = async () => {
      // The secret goes from Hatif's answer straight into this company's Vault through the service RPC; it is never
      // logged, returned to the browser or kept in a table column.
      const result = await partner.completeRegistration(registration(), 'Wassel');
      return apply('completed', { workspace_id: result.workspaceId, client_id: result.key.clientId, client_secret: result.key.clientSecret });
    };

    switch (action) {
      case 'register': {
        const d = details(body);
        const mobile = text(body.mobile, 20);
        if (!/^\+9665[0-9]{8}$/.test(mobile)) throw new InputError('mobile');
        if (body.terms_accepted !== true) throw new InputError('terms');
        const started = await partner.createRegistration({ ...d, mobileNumber: mobile, agreedToTermsOfService: true });
        return respond({ state: await apply('registered', { ...detailsPayload(d), mobile, terms_accepted: true, registration_id: started.registrationId, expires_at: started.expiresAt }) });
      }
      case 'restart': {
        // An expired registration starts again from the saved details; the owner already accepted Hatif's terms.
        if (!handles?.mobile || !['details', 'mobile_code', 'email_code'].includes(handles.step)) throw new AuthError(409, 'That step is not open right now. Reload the page.');
        const d = storedDetails(handles);
        const started = await partner.createRegistration({ ...d, mobileNumber: handles.mobile, agreedToTermsOfService: true });
        return respond({ state: await apply('registered', { ...detailsPayload(d), mobile: handles.mobile, terms_accepted: true, registration_id: started.registrationId, expires_at: started.expiresAt }) });
      }
      case 'update_details': {
        const d = details(body);
        await partner.updateRegistration(registration(), d);
        return respond({ state: await apply('details_updated', detailsPayload(d)) });
      }
      case 'resend_mobile_code':
        await partner.resendMobileCode(registration());
        return respond({ state: await apply('mobile_code_sent') });
      case 'verify_mobile_code': {
        await partner.verifyMobileCode(registration(), code(body.code));
        await apply('mobile_verified');
        // Published order: the email code is sent right after the mobile is verified.
        const sent = await partner.sendEmailCode(registration());
        const state = await apply('email_code_sent', { requires_email_verification: sent.requiresEmailVerification });
        return respond({ state: sent.requiresEmailVerification ? state : await complete() });
      }
      case 'send_email_code': {
        if (handles?.step === 'details' || !handles) throw new AuthError(409, 'That step is not open right now. Reload the page.');
        // A refused detail is fixed in the same form: the stored details are sent again first.
        await partner.updateRegistration(registration(), storedDetails(handles));
        const sent = await partner.sendEmailCode(registration());
        const state = await apply('email_code_sent', { requires_email_verification: sent.requiresEmailVerification });
        return respond({ state: sent.requiresEmailVerification ? state : await complete() });
      }
      case 'verify_email_code':
        await partner.verifyEmailCode(registration(), code(body.code));
        await apply('email_verified');
        return respond({ state: await complete() });
      case 'complete':
        return respond({ state: await complete() });
      case 'plans': {
        const catalog = await partner.catalog(await workspaceKey());
        return respond({ plans: catalog.plans });
      }
      case 'choose_plan': {
        const id = typeof body.plan_id === 'string' && UUID.test(body.plan_id) ? body.plan_id : null;
        if (!id) throw new InputError('plan');
        // The price shown later comes from Hatif's own catalog, never from the browser.
        const plan = (await partner.catalog(await workspaceKey())).plans.find(p => p.id === id);
        if (!plan) throw new InputError('plan');
        return respond({ state: await apply('plan_chosen', {
          plan_id: plan.id, plan_name_ar: plan.nameAr, plan_name_en: plan.nameEn, plan_price: plan.price, plan_setup_fee: plan.setupFee, billing_cycle: plan.billingCycleType,
        }) });
      }
      case 'numbers': {
        const type = NUMBER_TYPES.includes(body.number_type as NumberType) ? body.number_type as NumberType : null;
        const region = NUMBER_REGIONS.includes(body.region as NumberRegion) ? body.region as NumberRegion : null;
        if (!type || (type === 'FixedNumber' && !region)) throw new InputError('number_type');
        return respond({ numbers: await partner.availableNumbers(await workspaceKey(), type, type === 'FixedNumber' ? region : null) });
      }
      case 'choose_number': {
        const type = NUMBER_TYPES.includes(body.number_type as NumberType) ? body.number_type as NumberType : null;
        const region = NUMBER_REGIONS.includes(body.region as NumberRegion) ? body.region as NumberRegion : null;
        const id = typeof body.phone_number_id === 'string' && UUID.test(body.phone_number_id) ? body.phone_number_id : null;
        if (!type || !id || (type === 'FixedNumber' && !region)) throw new InputError('number');
        const number = (await partner.availableNumbers(await workspaceKey(), type, type === 'FixedNumber' ? region : null)).find(n => n.id === id);
        if (!number) throw new HatifPartnerError('number_unavailable');
        const chosen = await apply('number_chosen', { phone_number_id: number.id, phone_number: number.number, number_type: type, number_region: type === 'FixedNumber' ? region : null });
        // The payment link is made at once with the number in it (BW-9). If that fails (Hatif, or no plan permission),
        // the number stays chosen and the payment step offers «إنشاء رابط الدفع» to try again.
        if (!handles?.plan_id || !(await holds(PLAN))) return respond({ state: chosen });
        try {
          const quote = await partner.createQuote(await workspaceKey(), { planId: handles.plan_id, phoneNumberId: number.id, expirationDays: telephony.partnerOnboarding.quoteExpirationDays });
          return respond({ state: await apply('quote_created', {
            quote_id: quote.id, status: quote.status, amount: quote.amount, vat_amount: quote.vatAmount, total_amount: quote.totalAmount, payment_url: quote.paymentUrl, expires_at: quote.expiresAt,
          }) });
        } catch (error) {
          const code: HatifPartnerFailure = error instanceof HatifPartnerError ? error.code : 'unavailable';
          console.error(JSON.stringify({ event: 'telephony_onboarding_failed', action: 'create_payment_link', code }));
          return respond({ state: chosen, link_failed: code });
        }
      }
      case 'create_payment_link': {
        if (!handles?.plan_id) throw new AuthError(409, 'That step is not open right now. Reload the page.');
        const quote = await partner.createQuote(await workspaceKey(), { planId: handles.plan_id, phoneNumberId: handles.phone_number_id, expirationDays: telephony.partnerOnboarding.quoteExpirationDays });
        return respond({ state: await apply('quote_created', {
          quote_id: quote.id, status: quote.status, amount: quote.amount, vat_amount: quote.vatAmount, total_amount: quote.totalAmount, payment_url: quote.paymentUrl, expires_at: quote.expiresAt,
        }) });
      }
      case 'check_payment': {
        if (!handles?.quote_id && !handles?.earlier_quote_ids?.length) throw new AuthError(409, 'That step is not open right now. Reload the page.');
        const key = await workspaceKey();
        // The current link and every earlier unpaid one: a payment on any of them counts (BW-2).
        let state: unknown = null, expired = false;
        for (const id of [handles!.quote_id, ...(handles!.earlier_quote_ids ?? [])].filter((x): x is string => !!x)) {
          const quote = await partner.quote(key, id);
          if (id === handles!.quote_id) expired = quoteExpired(quote);
          if (quotePaid(quote) || id === handles!.quote_id) state = await apply('quote_status', { quote_id: quote.id, status: quote.status, paid: quotePaid(quote) });
          if (quotePaid(quote)) {
            // The contract link follows at once (BW-9); if Hatif is not ready yet the contract step offers a retry.
            if (await holds(CONTRACT)) {
              try { state = await apply('activation_link', { url: await partner.activationLink(key) }); } catch { /* the contract button retries */ }
            }
            return respond({ state, expired: false });
          }
        }
        return respond({ state, expired });
      }
      case 'contract_link': {
        const url = await partner.activationLink(await workspaceKey());
        return respond({ state: await apply('activation_link', { url }) });
      }
      case 'check_contract': {
        const status = await partner.numberStatus(await workspaceKey());
        if (status.status === null) return respond({ state: await rpc(caller, 'app_telephony_onboarding_status', {}) });
        return respond({ state: await apply('contract_status', { number_status: status.status, number: status.number }) });
      }
    }
    return jsonError(400, 'Unknown onboarding action.');
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.message);
    if (error instanceof InputError) return respond({ error: 'A field needs fixing.', code: 'invalid_input', field: error.message }, 400);
    const failure: HatifPartnerFailure = error instanceof HatifPartnerError ? error.code : 'unavailable';
    let state: unknown = null;
    if (service && actor && RECORDED_AS[action]) {
      state = await rpc(service, 'app_telephony_onboarding_apply', { p_actor: actor, p_action: 'failed', p_payload: { for: RECORDED_AS[action], code: failure } }).catch(() => null);
    }
    // Only the failure code is logged, against the reference the screen shows support (HATIF-<short id>, UI-S6-10):
    // never a code typed by the client, a detail or a key.
    const onboardingId = (state as { onboarding?: { id?: unknown } } | null)?.onboarding?.id;
    const reference = typeof onboardingId === 'string' ? `HATIF-${onboardingId.slice(0, 8).toUpperCase()}` : null;
    console.error(JSON.stringify({ event: 'telephony_onboarding_failed', action, code: failure, reference }));
    const status = failure === 'not_configured' ? 503 : ['wrong_code', 'detail_refused', 'not_verified', 'plan_not_eligible'].includes(failure) ? 400
      : failure === 'too_many_codes' ? 429 : ['unavailable', 'invalid_response', 'wrong_credentials'].includes(failure) ? 502 : 409;
    return respond({ error: 'Hatif did not complete this step.', code: failure, state }, status);
  }
}

/** The query flag that sends a calling request to the onboarding flow. */
export const ONBOARDING_FLOW = 'onboarding';

/** Refuses as a switched-off capability does unless the onboarding switch and the calling capability are on. */
export async function onboardingRoute(req: Request, deps: OnboardingDependencies = liveDependencies, enabled = telephonyOnboardingEnabled()): Promise<Response> {
  if (!enabled) return respond({ error: 'Automatic Hatif onboarding is switched off.', code: 'CAPABILITY_DISABLED' }, 503);
  return onboardingAction(req, deps);
}

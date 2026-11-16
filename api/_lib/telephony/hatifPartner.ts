// Hatif Partner API adapter for automatic onboarding (Sales V1 S6).
//
// Built to the published reference at docs.hatif.io (section "Partner API", read 2026-11-16) and written up in
// docs/calling/providers/hatif.md §9. NOT observed live: Wassel holds no partner key yet. Lines marked
// "ASSUMED — confirm with Hatif" are our reading where the reference is silent or contradicts itself.
//
// Egress stays closed: these partner paths are not in any guardedFetch allowlist (permitsTelephony in
// ./egress.ts only knows the workspace paths), so a live call is refused by the API's global fetch guard even
// if someone constructed the live adapter. `permitsHatifPartner` below is the reviewed allowlist the
// activation change will wire into api/_lib/networkIsolation.ts once the partner key exists.
import { telephony } from '../../../config/runtimeBindings.js';
import { telephonyOnboardingEnabled } from '../../../src/lib/isolation/telephony.js';

export const HATIF_API_ORIGIN = telephony.providers.hatif.apiOrigin;

export type BusinessSize = 1 | 2 | 3 | 4 | 5;
export const BUSINESS_SIZES: readonly BusinessSize[] = [5, 1, 2, 3, 4];
export const NUMBER_TYPES = ['FixedNumber', 'MobileNumber', 'UnifiedNumber', 'TollFreeNumber'] as const;
export type NumberType = typeof NUMBER_TYPES[number];
export const NUMBER_REGIONS = ['Riyadh', 'Western', 'Eastern', 'Northern', 'Qassim', 'Southern'] as const;
export type NumberRegion = typeof NUMBER_REGIONS[number];

export interface RegistrationDetails {
  companyNameAr: string;
  companyNameEn: string;
  crNumber: string | null;
  businessSize: BusinessSize;
  name: string;
  email: string;
}

export interface WorkspaceKey { clientId: string; clientSecret: string }
export interface HatifPlan { id: string; nameAr: string; nameEn: string; price: number; setupFee: number; billingCycleType: string; includedNumberChoices: string[] }
export interface HatifCatalog { isTrial: boolean; currentPlanId: string | null; maxDiscountRate: number; plans: HatifPlan[] }
export interface HatifNumber { id: string; number: string; type: string; region: string }
export interface HatifQuote { id: string; status: string; amount: number; vatAmount: number; totalAmount: number; paymentUrl: string; expiresAt: string | null }
/** `phoneNumberStatus` from GET /v1/channels/service-account (published): 5 contract, 6 Hatif review, 2 active. */
export interface HatifNumberStatus { number: string | null; status: number | null }

export type HatifPartnerFailure =
  | 'not_configured'       // no partner key, or no industry code yet: waiting for Hatif
  | 'wrong_code'           // 400 on a verify call
  | 'too_many_codes'       // 429
  | 'mobile_elsewhere'     // 404 on create: the mobile is mid-registration with another partner
  | 'detail_refused'       // 400 on email-otp (CR number or email in use) or on create (invalid mobile)
  | 'not_verified'         // 400 on complete, or 404 "mobile not verified yet" on email-otp
  | 'no_agreement'         // 409 on complete: no partner agreement in force
  | 'not_found'            // 404 not your registration / quote
  | 'plan_not_eligible'    // 400 on quote
  | 'number_unavailable'   // 409 Voxa:PhoneNumber:NotAvailable
  | 'access_not_granted'   // 403 Voxa:Partners:*
  | 'trial_no_contract'    // 409 Voxa:TrialWorkspaceHasNoActivationLink
  | 'link_revoked'         // 409 Voxa:ActivationLinkRevoked
  | 'wrong_credentials'    // 401 on a token
  | 'unavailable'          // network, timeout, 5xx
  | 'invalid_response';    // a 2xx we cannot read

export class HatifPartnerError extends Error {
  constructor(public code: HatifPartnerFailure, public status: number | null = null, public providerCode: string | null = null) {
    super(code);
  }
}

/** The adapter interface. The live implementation and the fake (./hatifPartnerFake.ts) both satisfy it. */
export interface HatifPartnerApi {
  createRegistration(details: RegistrationDetails & { mobileNumber: string; agreedToTermsOfService: true }): Promise<{ registrationId: string; expiresAt: string | null }>;
  updateRegistration(registrationId: string, details: RegistrationDetails): Promise<void>;
  resendMobileCode(registrationId: string): Promise<void>;
  verifyMobileCode(registrationId: string, code: string): Promise<{ hasExistingUser: boolean }>;
  sendEmailCode(registrationId: string): Promise<{ requiresEmailVerification: boolean }>;
  verifyEmailCode(registrationId: string, code: string): Promise<void>;
  completeRegistration(registrationId: string, keyDescription: string): Promise<{ workspaceId: string; userId: string; key: WorkspaceKey }>;
  catalog(key: WorkspaceKey): Promise<HatifCatalog>;
  availableNumbers(key: WorkspaceKey, type: NumberType, region: NumberRegion | null): Promise<HatifNumber[]>;
  createQuote(key: WorkspaceKey, input: { planId: string; phoneNumberId: string | null; expirationDays: number }): Promise<HatifQuote>;
  quote(key: WorkspaceKey, quoteId: string): Promise<HatifQuote>;
  activationLink(key: WorkspaceKey): Promise<string>;
  numberStatus(key: WorkspaceKey): Promise<HatifNumberStatus>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SEGMENT = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** Every path the adapter may call, by method. Nothing else on api.voxa.sa is reachable through it. */
const PARTNER_PATHS: ReadonlyArray<[string, RegExp]> = [
  ['POST', /^\/connect\/token$/],
  ['POST', /^\/v1\/partner-api\/registrations$/],
  ['PUT', new RegExp(`^/v1/partner-api/registrations/${SEGMENT}$`, 'i')],
  ['POST', new RegExp(`^/v1/partner-api/registrations/${SEGMENT}/(?:mobile-otp|verify-mobile|email-otp|verify-email|complete)$`, 'i')],
  ['GET', /^\/v1\/partner-api\/workspace\/(?:catalog|available-numbers)$/],
  ['POST', /^\/v1\/partner-api\/workspace\/(?:quotes|activation-link)$/],
  ['GET', new RegExp(`^/v1/partner-api/workspace/quotes/${SEGMENT}$`, 'i')],
  ['GET', /^\/v1\/channels\/service-account$/],
];

export function hatifPartnerPathAllowed(url: URL, method: string): boolean {
  return url.origin === HATIF_API_ORIGIN && url.protocol === 'https:' && !url.username && !url.password && !url.hash
    && PARTNER_PATHS.some(([verb, path]) => verb === method.toUpperCase() && path.test(url.pathname));
}

/**
 * The reviewed egress permit for the activation change. Deliberately NOT wired into networkIsolation.ts while
 * the switch is off; even wired, it refuses unless config and HATIF_PARTNER_ENABLED=true both say on.
 */
export function permitsHatifPartner(url: URL, method: string, env: Record<string, string | undefined> = process.env): boolean {
  return telephonyOnboardingEnabled() && env.HATIF_PARTNER_ENABLED === 'true' && hatifPartnerPathAllowed(url, method);
}

/** ASSUMED — confirm with Hatif: Quote.status is a free string; these words mean paid. */
export function quotePaid(quote: Pick<HatifQuote, 'status'>): boolean {
  return /^(?:paid|completed|succeeded|success)$/i.test(String(quote.status).trim());
}

export function quoteExpired(quote: Pick<HatifQuote, 'status' | 'expiresAt'>, now = Date.now()): boolean {
  if (quotePaid(quote)) return false;
  if (/^(?:expired|cancel(?:l)?ed)$/i.test(String(quote.status).trim())) return true;
  const at = quote.expiresAt ? Date.parse(quote.expiresAt) : NaN;
  return Number.isFinite(at) && at <= now;
}

/** Published: 5 WaitingForContract, 6 WaitingForOutboundCalls (signed, Hatif reviewing), 2 Used (active). */
export function contractStage(status: number | null): 'waiting_for_contract' | 'hatif_review' | 'active' | 'unknown' {
  return status === 5 ? 'waiting_for_contract' : status === 6 ? 'hatif_review' : status === 2 ? 'active' : 'unknown';
}

// ---------- the live adapter ----------

type Fetch = typeof fetch;
const object = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const text = (value: unknown, max = 2000): string | null => typeof value === 'string' && value.length <= max ? value : null;
const int = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : null;

function invalid(): never { throw new HatifPartnerError('invalid_response'); }
function uuid(value: unknown): string { return typeof value === 'string' && UUID.test(value) ? value : invalid(); }

function parseQuote(value: unknown): HatifQuote {
  const row = object(value) ?? invalid();
  const paymentUrl = text(row.paymentUrl);
  let safeUrl = false;
  try { safeUrl = !!paymentUrl && new URL(paymentUrl).protocol === 'https:'; } catch { /* refused below */ }
  if (!safeUrl) invalid();
  return {
    id: uuid(row.id), status: typeof row.status === 'number' ? String(row.status) : text(row.status, 60) ?? invalid(),
    amount: int(row.amount) ?? invalid(), vatAmount: int(row.vatAmount) ?? 0, totalAmount: int(row.totalAmount) ?? invalid(),
    paymentUrl: paymentUrl!, expiresAt: text(row.expiresAt, 64),
  };
}

/** Errors carry the `Voxa:…` code somewhere in the body. ASSUMED — confirm with Hatif: the body's exact shape. */
function providerCodeOf(body: string): string | null {
  return body.match(/Voxa:[A-Za-z]+(?::[A-Za-z]+)*/)?.[0] ?? null;
}

type Call = 'create' | 'update' | 'resend' | 'verify' | 'email' | 'complete' | 'quote' | 'activation' | 'read';

function failureFor(call: Call, status: number, providerCode: string | null): HatifPartnerError {
  const fail = (code: HatifPartnerFailure) => new HatifPartnerError(code, status, providerCode);
  if (status === 401) return fail('wrong_credentials');
  if (status === 403) return fail('access_not_granted');
  if (status === 429) return fail('too_many_codes');
  if (status >= 500) return fail('unavailable');
  if (status === 400) {
    if (call === 'verify') return fail('wrong_code');
    if (call === 'complete') return fail('not_verified');
    if (call === 'quote') return fail('plan_not_eligible');
    return fail('detail_refused');
  }
  if (status === 404) {
    if (call === 'create') return fail('mobile_elsewhere');
    if (call === 'email') return fail('not_verified');
    return fail('not_found');
  }
  if (status === 409) {
    if (call === 'complete') return fail('no_agreement');
    if (providerCode === 'Voxa:ActivationLinkRevoked') return fail('link_revoked');
    if (providerCode === 'Voxa:TrialWorkspaceHasNoActivationLink') return fail('trial_no_contract');
    if (providerCode?.startsWith('Voxa:PhoneNumber')) return fail('number_unavailable');
    return fail(call === 'activation' ? 'trial_no_contract' : 'number_unavailable');
  }
  return fail('unavailable');
}

export interface LiveHatifPartnerOptions {
  partnerKey: WorkspaceKey;
  /** ASSUMED — confirm with Hatif: the real-estate industry code. Null refuses registration (not_configured). */
  industryCode: number | null;
  transport?: Fetch;
  timeoutMs?: number;
}

export function createLiveHatifPartner(options: LiveHatifPartnerOptions): HatifPartnerApi {
  const transport = options.transport ?? fetch;
  const timeoutMs = options.timeoutMs ?? 12_000;
  const tokens = new Map<string, { value: string; until: number }>();

  async function send(method: string, path: string, init: { body?: unknown; form?: URLSearchParams; token?: string; query?: Record<string, string> } = {}): Promise<Response> {
    const url = new URL(path, HATIF_API_ORIGIN);
    for (const [name, value] of Object.entries(init.query ?? {})) url.searchParams.set(name, value);
    if (!hatifPartnerPathAllowed(url, method)) throw new HatifPartnerError('unavailable', 503, 'unreviewed_path');
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (init.token) headers.Authorization = `Bearer ${init.token}`;
    if (init.form) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    else if (init.body !== undefined) headers['Content-Type'] = 'application/json';
    try {
      return await transport(url.toString(), {
        method, headers, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
        body: init.form ? init.form.toString() : init.body !== undefined ? JSON.stringify(init.body) : undefined,
      });
    } catch (error) {
      if (error instanceof HatifPartnerError) throw error;
      throw new HatifPartnerError('unavailable');
    }
  }

  async function token(key: WorkspaceKey, scope: 'PartnerAPI' | 'VoxaAPI'): Promise<string> {
    const cacheKey = `${scope}:${key.clientId}`;
    const cached = tokens.get(cacheKey);
    if (cached && cached.until > Date.now()) return cached.value;
    const response = await send('POST', '/connect/token', { form: new URLSearchParams({
      client_id: key.clientId, client_secret: key.clientSecret, grant_type: 'client_credentials', scope,
    }) });
    if (response.status === 400 || response.status === 401 || response.status === 403) throw new HatifPartnerError('wrong_credentials', response.status);
    if (!response.ok) throw new HatifPartnerError('unavailable', response.status);
    const body = object(await response.json().catch(() => null));
    const value = text(body?.access_token, 8192) ?? invalid();
    const seconds = int(body?.expires_in) ?? 3600;
    tokens.set(cacheKey, { value, until: Date.now() + Math.max(30, seconds - 60) * 1000 });
    return value;
  }

  // ASSUMED — confirm with Hatif: the partner overview says scope PartnerAPI; the endpoint pages say VoxaAPI.
  const partnerToken = () => token(options.partnerKey, 'PartnerAPI');
  // Published for balance, activation-link and phone-number ("call with the workspace token"). ASSUMED — confirm
  // with Hatif for catalog, quotes and available-numbers, whose pages do not say.
  const workspaceToken = (key: WorkspaceKey) => token(key, 'VoxaAPI');

  async function call(kind: Call, method: string, path: string, bearer: string, init: { body?: unknown; query?: Record<string, string> } = {}): Promise<unknown> {
    const response = await send(method, path, { ...init, token: bearer });
    if (response.status === 204) return null;
    const raw = await response.text().catch(() => '');
    if (!response.ok) throw failureFor(kind, response.status, providerCodeOf(raw));
    if (!raw) return null;
    try { return JSON.parse(raw) as unknown; } catch { return invalid(); }
  }

  const registration = (id: string) => `/v1/partner-api/registrations/${uuid(id)}`;
  const detailsBody = (details: RegistrationDetails) => {
    if (options.industryCode === null) throw new HatifPartnerError('not_configured');
    return {
      companyNameAr: details.companyNameAr.slice(0, 256), companyNameEn: details.companyNameEn.slice(0, 256),
      crNumber: details.crNumber ? details.crNumber.slice(0, 32) : null, businessSize: details.businessSize,
      industry: options.industryCode, name: details.name.slice(0, 100), email: details.email,
    };
  };

  return {
    async createRegistration(details) {
      const body = object(await call('create', 'POST', '/v1/partner-api/registrations', await partnerToken(), {
        body: { ...detailsBody(details), mobileNumber: details.mobileNumber, agreedToTermsOfService: details.agreedToTermsOfService },
      })) ?? invalid();
      return { registrationId: uuid(body.registrationId), expiresAt: text(body.expiresAt, 64) };
    },
    async updateRegistration(id, details) {
      await call('update', 'PUT', registration(id), await partnerToken(), { body: detailsBody(details) });
    },
    async resendMobileCode(id) {
      await call('resend', 'POST', `${registration(id)}/mobile-otp`, await partnerToken());
    },
    async verifyMobileCode(id, code) {
      const body = object(await call('verify', 'POST', `${registration(id)}/verify-mobile`, await partnerToken(), { body: { otpCode: code } })) ?? invalid();
      if (body.success === false) throw new HatifPartnerError('wrong_code', 200);
      return { hasExistingUser: body.hasExistingUser === true };
    },
    async sendEmailCode(id) {
      const body = object(await call('email', 'POST', `${registration(id)}/email-otp`, await partnerToken())) ?? invalid();
      return { requiresEmailVerification: body.requiresEmailVerification !== false };
    },
    async verifyEmailCode(id, code) {
      await call('verify', 'POST', `${registration(id)}/verify-email`, await partnerToken(), { body: { otpCode: code } });
    },
    async completeRegistration(id, keyDescription) {
      const body = object(await call('complete', 'POST', `${registration(id)}/complete`, await partnerToken(), { body: { apiKeyDescription: keyDescription.slice(0, 200) } })) ?? invalid();
      const credential = object(body.apiCredential) ?? invalid();
      const clientId = text(credential.clientId, 512), clientSecret = text(credential.clientSecret, 4096);
      if (!clientId || !clientSecret) invalid();
      return { workspaceId: uuid(body.workspaceId), userId: uuid(body.userId), key: { clientId: clientId!, clientSecret: clientSecret! } };
    },
    async catalog(key) {
      const body = object(await call('read', 'GET', '/v1/partner-api/workspace/catalog', await workspaceToken(key))) ?? invalid();
      if (!Array.isArray(body.plans) || body.plans.length > 50) invalid();
      return {
        isTrial: body.isTrial === true, currentPlanId: typeof body.currentPlanId === 'string' ? body.currentPlanId : null,
        maxDiscountRate: typeof body.maxDiscountRate === 'number' ? body.maxDiscountRate : 0,
        plans: (body.plans as unknown[]).map(item => {
          const row = object(item) ?? invalid();
          return {
            id: uuid(row.id), nameAr: text(row.nameAr, 200) ?? '', nameEn: text(row.nameEn, 200) ?? '',
            price: int(row.price) ?? invalid(), setupFee: int(row.setupFee) ?? 0, billingCycleType: text(row.billingCycleType, 60) ?? '',
            includedNumberChoices: Array.isArray(row.includedNumberChoices) ? row.includedNumberChoices.filter((v): v is string => typeof v === 'string').slice(0, 10) : [],
          };
        }),
      };
    },
    async availableNumbers(key, type, region) {
      if (!NUMBER_TYPES.includes(type) || (region !== null && !NUMBER_REGIONS.includes(region))) throw new HatifPartnerError('detail_refused');
      const query: Record<string, string> = { type };
      if (region) query.region = region;
      const body = await call('read', 'GET', '/v1/partner-api/workspace/available-numbers', await workspaceToken(key), { query });
      if (!Array.isArray(body) || body.length > 100) invalid();
      return (body as unknown[]).map(item => {
        const row = object(item) ?? invalid();
        return { id: uuid(row.id), number: text(row.number, 32) ?? invalid(), type: text(row.type, 40) ?? type, region: text(row.region, 40) ?? '' };
      });
    },
    async createQuote(key, input) {
      const body: Record<string, unknown> = { planId: uuid(input.planId), expirationDays: Math.min(30, Math.max(1, Math.trunc(input.expirationDays))) };
      if (input.phoneNumberId) body.phoneNumberId = uuid(input.phoneNumberId);
      return parseQuote(await call('quote', 'POST', '/v1/partner-api/workspace/quotes', await workspaceToken(key), { body }));
    },
    async quote(key, quoteId) {
      return parseQuote(await call('read', 'GET', `/v1/partner-api/workspace/quotes/${uuid(quoteId)}`, await workspaceToken(key)));
    },
    async activationLink(key) {
      const body = object(await call('activation', 'POST', '/v1/partner-api/workspace/activation-link', await workspaceToken(key))) ?? invalid();
      const url = text(body.url);
      try { if (!url || new URL(url).protocol !== 'https:') invalid(); } catch { invalid(); }
      return url!;
    },
    async numberStatus(key) {
      const body = object(await call('read', 'GET', '/v1/channels/service-account', await workspaceToken(key), {
        query: { SkipCount: '0', MaxResultCount: '100', type: 'PhoneNumber' },
      })) ?? invalid();
      const items = Array.isArray(body.items) ? body.items : invalid();
      for (const item of items) {
        const phone = object(object(item)?.phoneNumber);
        if (!phone) continue;
        return { number: text(phone.number, 32), status: int(phone.phoneNumberStatus) };
      }
      return { number: null, status: null };
    },
  };
}

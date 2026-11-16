// An in-memory Hatif Partner API for tests and the local preview. It follows the published shapes
// (docs/calling/providers/hatif.md §9) and never makes a request. Codes are always "1234".
import { HatifPartnerError, type HatifCatalog, type HatifNumber, type HatifPartnerApi, type HatifPartnerFailure, type HatifQuote, type NumberRegion, type NumberType, type WorkspaceKey } from './hatifPartner.js';

export const FAKE_CODE = '1234';

export interface FakeHatifPartnerOptions {
  /** Fail the next call of a method once with this code (tests and preview "needs help" states). */
  failNext?: Partial<Record<keyof HatifPartnerApi, HatifPartnerFailure>>;
  /** The email already belongs to this mobile's account: email code step is skipped. */
  existingAccount?: boolean;
  now?: () => number;
}

const id = (n: number) => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;

export interface FakeHatifPartner extends HatifPartnerApi {
  /** Simulates the customer paying on Hatif's page. */
  pay(quoteId?: string): void;
  /** Lets an unpaid quote run out. */
  expire(quoteId?: string): void;
  /** Simulates the customer signing the contract (5 → 6), then Hatif's review finishing (6 → 2). */
  signContract(): void;
  finishReview(): void;
  failNext(method: keyof HatifPartnerApi, code: HatifPartnerFailure): void;
  readonly issuedKeys: WorkspaceKey[];
}

export function createFakeHatifPartner(options: FakeHatifPartnerOptions = {}): FakeHatifPartner {
  const now = options.now ?? Date.now;
  const failures = new Map(Object.entries(options.failNext ?? {})) as Map<keyof HatifPartnerApi, HatifPartnerFailure>;
  const registrations = new Map<string, { mobileVerified: boolean; emailSent: boolean; emailVerified: boolean; workspaceId: string | null }>();
  const quotes = new Map<string, HatifQuote>();
  const issuedKeys: WorkspaceKey[] = [];
  let sequence = 100;
  let numberStatus: number | null = null;
  let assigned: string | null = null;
  const plans: HatifCatalog['plans'] = [
    { id: id(11), nameAr: 'المؤسس', nameEn: 'Builder', price: 299_000, setupFee: 0, billingCycleType: 'Monthly', includedNumberChoices: ['FixedNumber', 'MobileNumber'] },
    { id: id(12), nameAr: 'النمو', nameEn: 'Growth', price: 599_000, setupFee: 250_000, billingCycleType: 'Monthly', includedNumberChoices: ['FixedNumber', 'UnifiedNumber'] },
  ];

  const gate = (method: keyof HatifPartnerApi) => {
    const code = failures.get(method);
    if (code) { failures.delete(method); throw new HatifPartnerError(code, null); }
  };
  const registration = (registrationId: string) => {
    const row = registrations.get(registrationId);
    if (!row) throw new HatifPartnerError('not_found', 404);
    return row;
  };
  const ownKey = (key: WorkspaceKey) => {
    if (!issuedKeys.some(k => k.clientId === key.clientId && k.clientSecret === key.clientSecret)) throw new HatifPartnerError('wrong_credentials', 401);
  };

  return {
    issuedKeys,
    failNext(method, code) { failures.set(method, code); },
    async createRegistration(details) {
      gate('createRegistration');
      if (!/^\+9665\d{8}$/.test(details.mobileNumber) || details.agreedToTermsOfService !== true) throw new HatifPartnerError('detail_refused', 400);
      const registrationId = id(++sequence);
      registrations.set(registrationId, { mobileVerified: false, emailSent: false, emailVerified: false, workspaceId: null });
      return { registrationId, expiresAt: new Date(now() + 24 * 3600_000).toISOString() };
    },
    async updateRegistration(registrationId) { gate('updateRegistration'); registration(registrationId); },
    async resendMobileCode(registrationId) { gate('resendMobileCode'); registration(registrationId); },
    async verifyMobileCode(registrationId, code) {
      gate('verifyMobileCode');
      const row = registration(registrationId);
      if (code !== FAKE_CODE) throw new HatifPartnerError('wrong_code', 400);
      row.mobileVerified = true;
      return { hasExistingUser: options.existingAccount === true };
    },
    async sendEmailCode(registrationId) {
      gate('sendEmailCode');
      const row = registration(registrationId);
      if (!row.mobileVerified) throw new HatifPartnerError('not_verified', 404);
      row.emailSent = true;
      if (options.existingAccount) row.emailVerified = true;
      return { requiresEmailVerification: !options.existingAccount };
    },
    async verifyEmailCode(registrationId, code) {
      gate('verifyEmailCode');
      const row = registration(registrationId);
      if (!row.emailSent) throw new HatifPartnerError('not_verified', 404);
      if (code !== FAKE_CODE) throw new HatifPartnerError('wrong_code', 400);
      row.emailVerified = true;
    },
    async completeRegistration(registrationId) {
      gate('completeRegistration');
      const row = registration(registrationId);
      if (!row.mobileVerified || !row.emailVerified) throw new HatifPartnerError('not_verified', 400);
      row.workspaceId ??= id(++sequence);
      // Published: calling complete again returns the same workspace with a NEW key.
      const key = { clientId: `fake-client-${++sequence}`, clientSecret: `fake-secret-${sequence}-${'x'.repeat(24)}` };
      issuedKeys.push(key);
      return { workspaceId: row.workspaceId, userId: id(++sequence), key };
    },
    async catalog(key) {
      gate('catalog'); ownKey(key);
      return { isTrial: true, currentPlanId: null, maxDiscountRate: 0, plans: structuredClone(plans) };
    },
    async availableNumbers(key, type: NumberType, region: NumberRegion | null) {
      gate('availableNumbers'); ownKey(key);
      const prefix = { FixedNumber: '+96611000000', MobileNumber: '+96650000000', UnifiedNumber: '+9669200000', TollFreeNumber: '+9668000000' }[type];
      const numbers: HatifNumber[] = [1, 2, 3].map(n => ({ id: id(200 + n), number: `${prefix}${n}`, type, region: region ?? '' }));
      return numbers;
    },
    async createQuote(key, input) {
      gate('createQuote'); ownKey(key);
      const plan = plans.find(p => p.id === input.planId);
      if (!plan) throw new HatifPartnerError('plan_not_eligible', 400);
      const quoteId = id(++sequence);
      const amount = plan.price + plan.setupFee;
      const quote: HatifQuote = {
        id: quoteId, status: 'Pending', amount, vatAmount: Math.round(amount * 0.15), totalAmount: Math.round(amount * 1.15),
        paymentUrl: `https://pay.example.invalid/quote/${quoteId}`, expiresAt: new Date(now() + input.expirationDays * 86_400_000).toISOString(),
      };
      quotes.set(quoteId, quote);
      if (input.phoneNumberId) assigned = input.phoneNumberId;
      return structuredClone(quote);
    },
    async quote(key, quoteId) {
      gate('quote'); ownKey(key);
      const quote = quotes.get(quoteId);
      if (!quote) throw new HatifPartnerError('not_found', 404);
      return structuredClone(quote);
    },
    async activationLink(key) {
      gate('activationLink'); ownKey(key);
      const paid = [...quotes.values()].some(q => q.status === 'Paid');
      if (paid && numberStatus === null) numberStatus = 5;
      if (!paid) throw new HatifPartnerError('trial_no_contract', 409, 'Voxa:TrialWorkspaceHasNoActivationLink');
      numberStatus ??= 5;
      return 'https://activate.example.invalid/ar/activate/sample';
    },
    async numberStatus(key) {
      gate('numberStatus'); ownKey(key);
      return { number: assigned ? '+966110000001' : null, status: assigned ? numberStatus : null };
    },
    pay(quoteId) {
      for (const quote of quotes.values()) if (!quoteId || quote.id === quoteId) quote.status = 'Paid';
    },
    expire(quoteId) {
      for (const quote of quotes.values()) if ((!quoteId || quote.id === quoteId) && quote.status !== 'Paid') quote.expiresAt = new Date(now() - 60_000).toISOString();
    },
    signContract() { numberStatus = 6; },
    finishReview() { numberStatus = 2; },
  };
}

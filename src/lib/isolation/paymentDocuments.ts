// Payment account documents (docs/payments-documents.md): the company's papers for its payment account at the payment
// provider (commercial registration, bank IBAN certificate, owners' IDs…), uploaded from Settings → Online payments →
// Payment account documents and sent to the provider's platform API for review.
//
// OFF. /api/payments/documents is served only while `enabled` is true here, and the server reaches the provider only
// where the deployment also sets APP_PAYMENT_DOCUMENTS_ENABLED=true, the provider's host APP_MOYASAR_PLATFORM_ORIGIN
// (one of `allowedOrigins`: the sandbox host or production, a setting and never code) and the platform key
// APP_MOYASAR_PLATFORM_KEY (Secret Manager; never in the repository, a log, an error or the browser). Only a key that
// starts with `platform_` is accepted. Egress is only these calls, on the configured host:
//   GET    /v1/merchants/<uuid>                         read the account (status, reasons, required papers, signature)
//   POST   /v1/merchants/<uuid>/documents               send one paper (its details and its file)
//   DELETE /v1/merchants/<uuid>/documents/<uuid>        remove a paper the provider asked to replace
//   POST   /v1/merchants/<uuid>/review                  send the account for review
// No AI is involved and nothing else leaves the server. Opening the account at the provider (create merchant) is not
// done here: Wassel links an opened account with app_payment_account_link.

export const paymentDocumentsCapability = {
  enabled: false,
  apiPaths: ['/api/payments/documents'],
  /** The provider's platform hosts: its sandbox and production. The deployment picks one; code never does. */
  allowedOrigins: ['https://apimig.moyasar.com', 'https://api.moyasar.com'],
} as const;

/**
 * The hosts a Nafath signing link may open on: the provider's own and Nafath's. Any other link the provider's answer
 * carries is not opened.
 */
export const SIGNING_HOSTS = ['moyasar.com', 'nafath.sa', 'iam.gov.sa'] as const;

export function isSigningLink(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
    return SIGNING_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
  } catch {
    return false;
  }
}

/** Environment variables the server reads. Values never go in the repository, a log, an error or the browser. */
export const PAYMENT_DOCUMENTS_ENV = {
  enabled: 'APP_PAYMENT_DOCUMENTS_ENABLED',
  origin: 'APP_MOYASAR_PLATFORM_ORIGIN',
  platformKey: 'APP_MOYASAR_PLATFORM_KEY',
} as const;

type Env = Record<string, string | undefined>;
export interface PaymentDocumentsCapability {
  enabled: boolean;
  apiPaths: readonly string[];
  allowedOrigins: readonly string[];
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PATHS: Array<[method: string, path: RegExp]> = [
  ['GET', new RegExp(`^/v1/merchants/${UUID}$`)],
  ['POST', new RegExp(`^/v1/merchants/${UUID}/documents$`)],
  ['DELETE', new RegExp(`^/v1/merchants/${UUID}/documents/${UUID}$`)],
  ['POST', new RegExp(`^/v1/merchants/${UUID}/review$`)],
];

const processEnv = (): Env => (typeof process !== 'undefined' ? process.env : {});

/** The route exists only while the reviewed capability is on. */
export function paymentDocumentsPathEnabled(path: string, config: PaymentDocumentsCapability = paymentDocumentsCapability): boolean {
  return config.enabled && config.apiPaths.includes(path);
}

/** Both switches on: the product's and the deployment's. */
export function paymentDocumentsServerOn(env: Env = processEnv(), config: PaymentDocumentsCapability = paymentDocumentsCapability): boolean {
  return config.enabled && env[PAYMENT_DOCUMENTS_ENV.enabled] === 'true';
}

/** The provider host the deployment chose, when it is one of the reviewed ones; otherwise null. */
export function paymentDocumentsOrigin(env: Env = processEnv(), config: PaymentDocumentsCapability = paymentDocumentsCapability): string | null {
  const value = env[PAYMENT_DOCUMENTS_ENV.origin]?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) return null;
    return config.allowedOrigins.includes(url.origin) ? url.origin : null;
  } catch {
    return null;
  }
}

/** A platform key, never a merchant's secret or publishable key. */
export function isPlatformKey(key: string | undefined): key is string {
  return typeof key === 'string' && /^platform_[A-Za-z0-9_-]{4,200}$/.test(key.trim());
}

/**
 * Server egress: only the four reviewed calls, on the host the deployment chose, while both switches are on. No
 * credentials, query or fragment in the address.
 */
export function permitsPaymentDocuments(url: URL, method: string, env: Env = processEnv(),
  config: PaymentDocumentsCapability = paymentDocumentsCapability): boolean {
  if (!paymentDocumentsServerOn(env, config)) return false;
  const origin = paymentDocumentsOrigin(env, config);
  if (!origin || url.origin !== origin) return false;
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search) return false;
  const m = method.toUpperCase();
  return PATHS.some(([allowed, path]) => allowed === m && path.test(url.pathname));
}

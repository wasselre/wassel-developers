// National Address verification (owner, 6 Dec 2026; docs/national-address.md): a person checks a Saudi National
// Address (building number, postal code, additional number) with Saudi Post's own National Address API, with the
// one platform key Wassel holds. Used on the deal page (the buyer's address) and on a building's Ejar details.
//
// On in code (owner, 6 Dec 2026: release to the test company). /api/national-address is served while `enabled` is
// true here, but the server reaches Saudi Post only where the deployment also sets APP_NATIONAL_ADDRESS_ENABLED=true
// and the key APP_SPL_ADDRESS_API_KEY (Secret Manager; never in the repository, a log or the browser). Without them
// a check answers that checking with Saudi Post is stopped, and makes no outbound request; a confirmed address
// already saved still shows. The one outbound request is a GET to Saudi Post's gateway, on the one reviewed path,
// with only the reviewed query keys; the key travels in the `api_key` header, never in the address.
//
// Built to SPL's published OpenAPI export of 6 Dec 2026 (portal api.address.gov.sa, gateway apina.address.gov.sa),
// against a stand-in in tests: not observed live.

export const nationalAddressCapability = {
  enabled: true,
  apiPaths: ['/api/national-address'],
  apiOrigin: 'https://apina.address.gov.sa',
  /** SPL's "Fixed Search": the full address for the three numbers. "Verify" answers only true or false. */
  lookupPath: '/NationalAddress/v3.1/Address/address-fixed-params',
  queryKeys: ['buildingnumber', 'zipcode', 'additionalnumber', 'language', 'format', 'encode', 'page'],
} as const;

/** Environment variables the server reads. Values never go in the repository, a log or the browser. */
export const NATIONAL_ADDRESS_ENV = {
  enabled: 'APP_NATIONAL_ADDRESS_ENABLED',
  apiKey: 'APP_SPL_ADDRESS_API_KEY',
} as const;

type Env = Record<string, string | undefined>;
export interface NationalAddressCapability {
  enabled: boolean;
  apiPaths: readonly string[];
  apiOrigin: string;
  lookupPath: string;
  queryKeys: readonly string[];
}

/** The route exists only while the reviewed capability is on. */
export function nationalAddressPathEnabled(path: string, config: NationalAddressCapability = nationalAddressCapability): boolean {
  return config.enabled && config.apiPaths.includes(path);
}

/** Both switches on: the product's and the deployment's. */
export function nationalAddressServerOn(env: Env = typeof process !== 'undefined' ? process.env : {}, config: NationalAddressCapability = nationalAddressCapability): boolean {
  return config.enabled && env[NATIONAL_ADDRESS_ENV.enabled] === 'true';
}

/**
 * Server egress: one GET to Saudi Post's gateway on the reviewed path. No credentials, fragment or key in the
 * address, and no query key outside the reviewed list (so `api_key` can never ride in the URL or a log line).
 */
export function permitsNationalAddress(url: URL, method: string, env: Env = typeof process !== 'undefined' ? process.env : {},
  config: NationalAddressCapability = nationalAddressCapability): boolean {
  if (!nationalAddressServerOn(env, config) || method.toUpperCase() !== 'GET') return false;
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) return false;
  if (url.origin !== config.apiOrigin || url.pathname !== config.lookupPath) return false;
  for (const key of url.searchParams.keys()) if (!config.queryKeys.includes(key)) return false;
  return true;
}

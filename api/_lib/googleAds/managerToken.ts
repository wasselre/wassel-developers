import { googleWasselBillingEnabled, permitsGoogleAdsWasselBilling } from '../../../src/lib/isolation/googleAdsWasselPays.js';

export class ManagerTokenError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
    this.name = 'ManagerTokenError';
  }
}

type Environment = Record<string, string | undefined>;
interface TokenOptions {
  enabled?: () => boolean;
  fetcher?: typeof fetch;
  permit?: (url: URL, method: string) => boolean;
  now?: () => number;
}
let cached: { key: string; token: string; expiresAt: number } | null = null;
let pending: { key: string; promise: Promise<string> } | null = null;

export function clearManagerTokenCache(): void {
  cached = null;
  pending = null;
}

export async function managerAccessToken(env: Environment = process.env, options: TokenOptions = {}): Promise<string> {
  if (!(options.enabled ?? (() => googleWasselBillingEnabled(env)))()) throw new ManagerTokenError(503, 'google_billing_disabled');
  const refresh = env.APP_GOOGLE_ADS_MANAGER_REFRESH_TOKEN;
  const clientId = env.APP_GOOGLE_ADS_CLIENT_ID;
  const clientSecret = env.APP_GOOGLE_ADS_CLIENT_SECRET;
  const manager = env.APP_GOOGLE_ADS_MANAGER_ID;
  if (!refresh || !clientId || !clientSecret || !manager || !/^\d{10}$/.test(manager)) throw new ManagerTokenError(503, 'manager_not_configured');
  const now = options.now ?? Date.now;
  const key = `${manager}:${clientId}:${refresh}`;
  if (cached?.key === key && cached.expiresAt > now()) return cached.token;
  if (pending?.key === key) return pending.promise;
  const fetcher = options.fetcher ?? fetch;
  const permit = options.permit ?? ((url: URL, method: string) => permitsGoogleAdsWasselBilling(url, method, env));
  if (!permit(new URL('https://oauth2.googleapis.com/token'), 'POST')) throw new ManagerTokenError(503, 'egress_refused');
  const promise = (async () => {
    let response: Response;
    try {
      response = await fetcher('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh, client_id: clientId, client_secret: clientSecret }),
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new ManagerTokenError(503, 'manager_token_unavailable');
    }
    const body = await response.json().catch(() => null) as Record<string, unknown> | null;
    if (!response.ok || typeof body?.access_token !== 'string' || !body.access_token || typeof body.expires_in !== 'number' || body.expires_in <= 300) {
      throw new ManagerTokenError(503, 'manager_token_unavailable');
    }
    cached = { key, token: body.access_token, expiresAt: now() + (body.expires_in - 300) * 1000 };
    return body.access_token;
  })();
  pending = { key, promise };
  try { return await promise; } finally { if (pending?.promise === promise) pending = null; }
}

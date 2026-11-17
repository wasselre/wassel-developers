// TikTok advertiser authorization (API for Business): docs/marketing/platforms/tiktok.md §3.2 and "Ads writes"
// A1–A2. Built to the published spec, not observed live. Edge-safe: the connect callback runs on the edge runtime.
import type { SupabaseClient } from '@supabase/supabase-js';
import { upsertConnection } from '../socialConnections/index.js';
import { requireModule, type ModuleGateResult } from '../modules.js';
import { ConnectStateError, createConnectState, verifyConnectState, type ConnectStatePayload } from '../connect/state.js';
import {
  permitsTikTokAdsSetup, TIKTOK_ADS_CONNECT_PLATFORM, tiktokAdvertiserAuthEnabled,
} from '../../../src/lib/isolation/tiktokSnapchatAds.js';

export const TIKTOK_ADS_API = 'https://business-api.tiktok.com/open_api/v1.3';
/** The advertiser fields Wassel reads (Get ad account details, read 2026-11-17). */
export const TIKTOK_ADVERTISER_FIELDS = ['advertiser_id', 'name', 'currency', 'timezone', 'status'] as const;
const ID = /^[A-Za-z0-9_-]{1,100}$/;
type Environment = Record<string, string | undefined>;

export class TikTokAdsError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
    this.name = 'TikTokAdsError';
  }
}

export interface TikTokAdvertiser {
  advertiserId: string;
  name: string;
  currency: string | null;
  timezone: string | null;
  status: string | null;
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown, maximum: number): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, maximum) : null;
}

/**
 * The portal-generated "Advertiser authorization URL" (My Apps → app → Basic Information), copied into
 * APP_TIKTOK_ADS_AUTH_URL after the relay's callback (https://connect.wassel.re/callback/tiktok_ads) is added as
 * an advertiser redirect URL. Its query format is not documented, so it is used as given with Wassel's signed
 * `state` set; TikTok returns `state` on the redirect (tiktok.md §3.2 example).
 */
export function tiktokAdvertiserAuthorizeUrl(state: string, env: Environment = process.env): string {
  const configured = env.APP_TIKTOK_ADS_AUTH_URL?.trim() ?? '';
  let url: URL;
  try { url = new URL(configured); } catch { throw new TikTokAdsError(503, 'tiktok_auth_not_configured'); }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash
    || !(host === 'tiktok.com' || host.endsWith('.tiktok.com'))) throw new TikTokAdsError(503, 'tiktok_auth_not_configured');
  url.searchParams.set('state', state);
  return url.toString();
}

export async function startTikTokAdvertiserAuth(uid: string, env: Environment = process.env, origin: string | null = null): Promise<string> {
  if (!tiktokAdvertiserAuthEnabled(env)) throw new TikTokAdsError(503, 'tiktok_auth_disabled');
  const secret = env.APP_CONNECT_STATE_SECRET;
  if (env.APP_CONNECT_ENABLED !== 'true' || !origin || !secret) throw new TikTokAdsError(503, 'tiktok_auth_not_configured');
  const state = await createConnectState({ origin, platform: TIKTOK_ADS_CONNECT_PLATFORM, uid }, secret);
  return tiktokAdvertiserAuthorizeUrl(state, env);
}

export interface TikTokFetchOptions {
  fetch?: typeof fetch;
  env?: Environment;
  permit?: (url: URL, method: string) => boolean;
}

export async function tiktokJson(url: URL, init: RequestInit, options: TikTokFetchOptions, failure: string): Promise<Record<string, unknown>> {
  const env = options.env ?? process.env;
  const permit = options.permit ?? ((candidate: URL, method: string) => permitsTikTokAdsSetup(candidate, method, env));
  if (!permit(url, init.method ?? 'GET')) throw new TikTokAdsError(503, 'egress_refused');
  let response: Response;
  try {
    response = await (options.fetch ?? fetch)(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new TikTokAdsError(502, failure);
  }
  const body = record(await response.json().catch(() => null));
  // tiktok.md §3.1: `code` 0 is success; an HTTP 200 with any other code is a failure.
  if (!response.ok || body.code !== 0) throw new TikTokAdsError(502, failure);
  return record(body.data);
}

/** POST /oauth2/access_token/ with app_id, secret and auth_code (JSON). The token does not expire (§3.2). */
export async function exchangeTikTokAuthCode(authCode: string, options: TikTokFetchOptions = {}): Promise<{ token: string; advertiserIds: string[]; scopes: string[] }> {
  const env = options.env ?? process.env;
  const appId = env.APP_TIKTOK_ADS_APP_ID?.trim();
  const secret = env.APP_TIKTOK_ADS_SECRET?.trim();
  if (!appId || !secret) throw new TikTokAdsError(503, 'tiktok_auth_not_configured');
  const data = await tiktokJson(new URL(`${TIKTOK_ADS_API}/oauth2/access_token/`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ app_id: appId, secret, auth_code: authCode }),
  }, options, 'token_exchange_failed');
  const token = typeof data.access_token === 'string' && data.access_token ? data.access_token : null;
  const ids = Array.isArray(data.advertiser_ids) ? data.advertiser_ids.map(value => String(value)) : [];
  if (!token || ids.some(id => !ID.test(id))) throw new TikTokAdsError(502, 'token_exchange_failed');
  const scopes = Array.isArray(data.scope) ? data.scope.map(value => String(value)).filter(value => /^[A-Za-z0-9_.-]{1,64}$/.test(value)) : [];
  return { token, advertiserIds: [...new Set(ids)], scopes };
}

/** GET /advertiser/info/ for the authorized advertisers, with only the fields Wassel shows. */
export async function readTikTokAdvertisers(token: string, advertiserIds: string[], options: TikTokFetchOptions = {}): Promise<TikTokAdvertiser[]> {
  if (!advertiserIds.length) return [];
  if (advertiserIds.length > 100 || advertiserIds.some(id => !ID.test(id))) throw new TikTokAdsError(502, 'advertiser_read_failed');
  const url = new URL(`${TIKTOK_ADS_API}/advertiser/info/`);
  url.searchParams.set('advertiser_ids', JSON.stringify(advertiserIds));
  url.searchParams.set('fields', JSON.stringify(TIKTOK_ADVERTISER_FIELDS));
  const data = await tiktokJson(url, { method: 'GET', headers: { 'Access-Token': token } }, options, 'advertiser_read_failed');
  if (!Array.isArray(data.list)) throw new TikTokAdsError(502, 'advertiser_read_failed');
  return data.list.flatMap(value => {
    const item = record(value);
    const id = String(item.advertiser_id ?? '');
    if (!advertiserIds.includes(id)) return [];
    const currency = typeof item.currency === 'string' && /^[A-Z]{3}$/.test(item.currency) ? item.currency : null;
    return [{ advertiserId: id, name: text(item.name, 200) ?? id, currency, timezone: text(item.timezone, 64), status: text(item.status, 64) }];
  });
}

export interface TikTokCallbackDependencies extends TikTokFetchOptions {
  service: SupabaseClient;
  origin: string;
  secret: string;
  moduleGate?: (key: string) => Promise<ModuleGateResult>;
}

export function tiktokCallbackRedirect(origin: string, result: { connected?: number; error?: string }): Response {
  const url = new URL('/m/campaigns', origin);
  if (result.connected !== undefined) url.searchParams.set('tiktok_ads', 'connected');
  if (result.connected !== undefined) url.searchParams.set('tiktok_ads_count', String(result.connected));
  if (result.error) url.searchParams.set('tiktok_ads_error', result.error);
  return new Response(null, { status: 302, headers: { Location: url.toString(), 'Cache-Control': 'no-store' } });
}

/**
 * The relay's /api/connect/callback?platform=tiktok_ads&state=…&auth_code=… hand-off. The signed state, its
 * single-use nonce and the paid-ads module are checked before the exchange; every authorized advertiser is stored
 * as the client's own `ad_account` row holding the long-term token, with what TikTok said about it.
 */
export async function tiktokAdvertiserCallback(req: Request, deps: TikTokCallbackDependencies): Promise<Response> {
  const env = deps.env ?? process.env;
  const { origin, service } = deps;
  if (!tiktokAdvertiserAuthEnabled(env)) return tiktokCallbackRedirect(origin, { error: 'tiktok_auth_disabled' });
  const gate = await (deps.moduleGate ?? requireModule)('paid_ads');
  if (!gate.ok) return tiktokCallbackRedirect(origin, { error: gate.status === 403 ? 'module_not_in_plan' : 'module_state_unavailable' });
  const url = new URL(req.url);
  const serialized = url.searchParams.get('state') ?? '';
  if (!serialized || url.searchParams.getAll('state').length !== 1) return tiktokCallbackRedirect(origin, { error: 'invalid_state' });
  let state: ConnectStatePayload;
  try {
    state = await verifyConnectState(serialized, deps.secret, { origin, platform: TIKTOK_ADS_CONNECT_PLATFORM });
  } catch (error) {
    return tiktokCallbackRedirect(origin, { error: error instanceof ConnectStateError ? error.code : 'invalid_state' });
  }
  const { data: nonceUsed, error: nonceError } = await service.rpc('app_connect_nonce_use', {
    p_nonce: state.nonce, p_expires_at: new Date(state.exp * 1000).toISOString(),
  });
  if (nonceError) return tiktokCallbackRedirect(origin, { error: 'nonce_check_failed' });
  if (nonceUsed !== true) return tiktokCallbackRedirect(origin, { error: 'replayed_nonce' });
  if (url.searchParams.get('error')) return tiktokCallbackRedirect(origin, { error: 'access_denied' });
  const authCode = url.searchParams.get('auth_code') ?? '';
  if (!authCode || authCode.length > 8192 || url.searchParams.getAll('auth_code').length !== 1) return tiktokCallbackRedirect(origin, { error: 'missing_code' });

  try {
    const exchanged = await exchangeTikTokAuthCode(authCode, deps);
    if (!exchanged.advertiserIds.length) return tiktokCallbackRedirect(origin, { error: 'no_advertisers' });
    const advertisers = await readTikTokAdvertisers(exchanged.token, exchanged.advertiserIds, deps);
    if (!advertisers.length) return tiktokCallbackRedirect(origin, { error: 'no_advertisers' });
    for (const advertiser of advertisers) {
      const connectionId = await upsertConnection(service, {
        platform: 'tiktok', kind: 'ad_account', externalId: advertiser.advertiserId, displayName: advertiser.name,
        scopes: exchanged.scopes, token: exchanged.token, expiresAt: null, parent: null, mode: 'client_owned', connectedBy: state.uid,
      });
      const { error } = await service.from('app_ad_platform_accounts').upsert({
        platform: 'tiktok', external_id: advertiser.advertiserId, connection_id: connectionId, name: advertiser.name,
        currency: advertiser.currency, timezone: advertiser.timezone, status: advertiser.status, test_account: false, added_by: state.uid,
      }, { onConflict: 'platform,external_id' });
      if (error) throw new TikTokAdsError(503, 'connection_store_failed');
    }
    return tiktokCallbackRedirect(origin, { connected: advertisers.length });
  } catch (error) {
    if (error instanceof Error && error.message.includes('managed_row_protected')) return tiktokCallbackRedirect(origin, { error: 'managed_business' });
    return tiktokCallbackRedirect(origin, { error: error instanceof TikTokAdsError ? error.code : 'connection_store_failed' });
  }
}

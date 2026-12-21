// Platform contract: docs/marketing/platforms/meta.md §§1–3, 3.1 and 7.5.
// §3.1 (portfolios and ad accounts) is built to the published spec, not observed live.
import { metaAds } from '../../../../config/runtimeBindings.js';
import {
  metaAdAccountPickerEnabled,
  socialConnectCapability,
  socialConnectPlatformEnabled,
  type SocialConnectCapability,
} from '../../../../src/lib/isolation/socialConnect.js';
import type { Health } from '../../../../src/lib/socialConnections/types.js';
import { metaFacebookPostResultsEnabled, metaPostResultsEnabled } from '../../social/metaPostResults.js';

/** Facebook Page post results only (`metaFacebookPostResultsEnabled`). */
export const META_FACEBOOK_RESULTS_SCOPES = ['read_insights'] as const;
export const META_RESULTS_SCOPES = [...META_FACEBOOK_RESULTS_SCOPES, 'instagram_manage_insights'] as const;
/**
 * The ten permissions the Facebook Login for Business configuration carries (docs/app-review/meta.md).
 * `read_insights` joins them only while Facebook Page post results are offered (`metaRequiredScopes`).
 */
export const META_REQUIRED_SCOPES = [
  'pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'pages_manage_ads',
  'instagram_basic', 'instagram_content_publish', 'instagram_manage_insights',
  'business_management', 'ads_management', 'ads_read',
] as const;
// `leads_retrieval` is left out until instant-form leads (B11) are built: Meta rejects permissions the app does
// not use, and it needs Marketing API Full Access first (docs/marketing/platforms/meta.md §2).

/** The Meta permissions Wassel asks for now: the ten, plus `read_insights` while Facebook post results are offered. */
export function metaRequiredScopes(env: Record<string, string | undefined> = process.env): string[] {
  return metaFacebookPostResultsEnabled(env)
    ? [...META_REQUIRED_SCOPES, ...META_FACEBOOK_RESULTS_SCOPES]
    : [...META_REQUIRED_SCOPES];
}

export interface MetaDiscoveredAccount {
  kind: 'page' | 'ig_account';
  externalId: string;
  displayName: string;
  scopes: string[];
  token: string;
  expiresAt: string | null;
  parent: string | null;
  health?: Health;
  healthDetail?: string | null;
}

export interface MetaDiscoveryOptions {
  grantedScopes?: string[];
  expiresAt?: string | null;
  fetch?: typeof fetch;
  env?: Record<string, string | undefined>;
  capability?: SocialConnectCapability;
  permit?: (url: URL, method: string, context?: MetaDiscoveryContext) => boolean;
}

/** Which portfolios a portfolio or ad-account read may name (release F2). */
export interface MetaDiscoveryContext {
  businessIds?: readonly string[];
}

/**
 * Which discovery read failed and what Meta said, for the server log only. It names the step, never the token
 * or the address's query, and keeps Meta's message short.
 */
export interface MetaDiscoveryFailure {
  step: string;
  reason: 'not_permitted' | 'egress_refused' | 'redirect_refused' | 'network' | 'http' | 'invalid_body' | 'unknown';
  status?: number;
  code?: number | null;
  subcode?: number | null;
  type?: string | null;
  /** Meta's message (the token blanked out), or the error's name for a network failure. Never error.message. */
  message?: string | null;
  /** A network error's short system code, such as ECONNRESET. */
  cause?: string | null;
  /** Meta's fbtrace_id, the id Meta support asks for. */
  trace?: string | null;
}

export class MetaDiscoveryError extends Error {
  constructor(message: string, readonly failure?: MetaDiscoveryFailure) {
    super(message);
    this.name = 'MetaDiscoveryError';
  }
}

/**
 * A Page's linked Instagram account with its username (instagram_basic; Meta approved it on 19 December 2026). Before the
 * approval only the id was read, and the account was named "Instagram business account <number>".
 */
export const INSTAGRAM_LINK_FIELDS = 'instagram_business_account{id,username}';

/** The discovery step a Graph path stands for (the address itself is never logged). */
export function metaDiscoveryStep(path: string, fields: string | null = null): string {
  if (path === 'me') return fields === 'client_business_id' ? 'client_business_id' : 'me';
  if (path === 'me/businesses') return 'businesses';
  if (path === 'me/accounts') return 'pages';
  const edge = path.match(/^\d+\/(owned_ad_accounts|client_ad_accounts)$/);
  if (edge) return edge[1]!;
  if (/^\d+$/.test(path)) return fields === INSTAGRAM_LINK_FIELDS ? 'instagram_link' : 'business';
  return 'other';
}

function metaErrorFields(body: unknown, token: string): Pick<MetaDiscoveryFailure, 'code' | 'subcode' | 'type' | 'message' | 'trace'> {
  const error = record(record(body).error);
  const number = (value: unknown) => typeof value === 'number' && Number.isInteger(value) ? value : null;
  // Meta's messages do not normally repeat the token; blank it out anyway before anything is logged.
  const short = (value: unknown) => typeof value === 'string' && value ? value.split(token).join('[redacted]').slice(0, 300) : null;
  return {
    code: number(error.code), subcode: number(error.error_subcode), type: short(error.type), message: short(error.message),
    trace: typeof error.fbtrace_id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(error.fbtrace_id) ? error.fbtrace_id : null,
  };
}

/** A thrown value's name, also across realms (the local Edge sandbox), never its message (it may hold the URL). */
function errorName(error: unknown): string | null {
  const name = (error as { name?: unknown } | null)?.name;
  return typeof name === 'string' && /^[A-Za-z]{1,40}$/.test(name) ? name : null;
}

/** One server log line naming the failed step and Meta's error; never the token or the address's query. */
export function logMetaDiscoveryFailure(where: string, error: unknown): void {
  const failure: MetaDiscoveryFailure = error instanceof MetaDiscoveryError && error.failure
    ? error.failure
    : { step: 'unknown', reason: 'unknown', message: errorName(error) };
  console.warn(`[connect] meta ${where} failed: ${JSON.stringify(failure)}`);
}

/**
 * Required permissions the login did not grant. The insights permissions count only while their results
 * capability is on: `instagram_manage_insights` with Meta post results, `read_insights` only with Facebook post results.
 */
export function missingMetaScopes(granted: readonly string[], env: Record<string, string | undefined> = process.env): string[] {
  const scopes = new Set(granted);
  const resultsEnabled = metaPostResultsEnabled(env);
  return metaRequiredScopes(env).filter(scope => !scopes.has(scope)
    && (resultsEnabled || !(META_RESULTS_SCOPES as readonly string[]).includes(scope)));
}

export function missingMetaScopeDetail(missing: readonly string[]): string {
  return `Missing scopes: ${missing.join(', ')}`;
}

/** Fields read from each ad account (meta.md §3.1). */
export const META_AD_ACCOUNT_FIELDS = 'id,account_id,name,account_status,currency,funding_source';
export const META_AD_ACCOUNT_PAGE_LIMIT = 100;
export const META_AD_ACCOUNT_MAX_PAGES = 5;
export const META_MAX_BUSINESSES = 25;
const CURSOR = /^[A-Za-z0-9+/=_-]{1,1024}$/;

function exactQuery(url: URL, required: Record<string, string>, optional: Record<string, RegExp> = {}): boolean {
  const keys = [...new Set(url.searchParams.keys())];
  if (keys.some(key => url.searchParams.getAll(key).length !== 1)) return false;
  if (keys.some(key => !(key in required) && !(key in optional))) return false;
  if (Object.entries(required).some(([key, value]) => url.searchParams.get(key) !== value)) return false;
  return Object.entries(optional).every(([key, pattern]) => !url.searchParams.has(key) || pattern.test(url.searchParams.get(key)!));
}

/**
 * Portfolio and ad-account reads that discovery's own permit approved for one login, while each is in flight.
 * The deployment's global fetch guard (networkIsolation.ts) knows no portfolios; through permitsMetaDiscoveryEgress
 * it admits only these exact addresses, so a portfolio Meta did not name for the login stays refused there too
 * (release F2). Every other caller without portfolios is still refused.
 */
const approvedPortfolioReads = new Map<string, number>();
const IN_FLIGHT: MetaDiscoveryContext = Object.freeze({});

function holdApprovedRead(href: string): () => void {
  approvedPortfolioReads.set(href, (approvedPortfolioReads.get(href) ?? 0) + 1);
  return () => {
    const left = (approvedPortfolioReads.get(href) ?? 1) - 1;
    if (left > 0) approvedPortfolioReads.set(href, left);
    else approvedPortfolioReads.delete(href);
  };
}

export function permitsMetaDiscovery(
  url: URL,
  method: string,
  env: Record<string, string | undefined> = process.env,
  capability: SocialConnectCapability = socialConnectCapability,
  context: MetaDiscoveryContext = {},
): boolean {
  if (env.APP_CONNECT_ENABLED !== 'true' || !socialConnectPlatformEnabled('meta', capability)
    || method !== 'GET' || url.origin !== 'https://graph.facebook.com' || url.username || url.password || url.hash) return false;
  const prefix = `/${metaAds.graphVersion}`;
  const versionPattern = metaAds.graphVersion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (url.pathname === `${prefix}/me/accounts`) return url.search === '';
  const node = new RegExp(`^/${versionPattern}/\\d+$`).test(url.pathname);
  if (node && exactQuery(url, { fields: INSTAGRAM_LINK_FIELDS })) return true;
  // Portfolio and ad-account reads (meta.md §3.1) open only with the picker's own switch.
  if (!metaAdAccountPickerEnabled(capability)) return false;
  if (url.pathname === `${prefix}/me`) return exactQuery(url, { fields: 'client_business_id' });
  if (url.pathname === `${prefix}/me/businesses`) {
    return exactQuery(url, { fields: 'id,name', limit: String(META_AD_ACCOUNT_PAGE_LIMIT) }, { after: CURSOR });
  }
  // Only the portfolios Meta named for this login: the client_business_id, or one listed by /me/businesses.
  // The global guard (IN_FLIGHT) has none: it admits only a read discovery approved for its login and is sending now.
  const expected = (id: string | undefined) => Boolean(id && (context === IN_FLIGHT
    ? approvedPortfolioReads.has(url.href)
    : context.businessIds?.includes(id)));
  if (node) return expected(url.pathname.split('/')[2]) && exactQuery(url, { fields: 'id,name' });
  const edge = url.pathname.match(new RegExp(`^/${versionPattern}/(\\d+)/(?:owned_ad_accounts|client_ad_accounts)$`));
  if (edge) {
    return expected(edge[1]) && exactQuery(url, { fields: META_AD_ACCOUNT_FIELDS, limit: String(META_AD_ACCOUNT_PAGE_LIMIT) }, { after: CURSOR });
  }
  return false;
}

/** The deployment's global fetch guard: the same forms, with portfolio reads only while discovery sends them. */
export function permitsMetaDiscoveryEgress(url: URL, method: string): boolean {
  return permitsMetaDiscovery(url, method, process.env, socialConnectCapability, IN_FLIGHT);
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

async function graphGet(
  token: string,
  path: string,
  fields: string | null,
  options: MetaDiscoveryOptions,
  extra: Record<string, string> = {},
  context: MetaDiscoveryContext = {},
): Promise<unknown> {
  const url = new URL(`https://graph.facebook.com/${metaAds.graphVersion}/${path}`);
  if (fields) url.searchParams.set('fields', fields);
  for (const [key, value] of Object.entries(extra)) url.searchParams.set(key, value);
  const permit = options.permit ?? ((candidate: URL, method: string, scope?: MetaDiscoveryContext) => permitsMetaDiscovery(
    candidate,
    method,
    options.env ?? process.env,
    options.capability ?? socialConnectCapability,
    scope,
  ));
  const step = metaDiscoveryStep(path, fields);
  if (!permit(url, 'GET', context)) throw new MetaDiscoveryError('Meta account discovery is not enabled.', { step, reason: 'not_permitted' });
  // The global fetch guard sees only the address: tell it this exact portfolio read was approved for this login.
  // Only for the real permit and the real fetch (tests that pass their own never reach the guard).
  const release = context.businessIds?.length && !options.permit && !options.fetch ? holdApprovedRead(url.href) : () => undefined;
  let response: Response;
  try {
    response = await (options.fetch ?? fetch)(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
      redirect: 'manual',
    });
  } catch (error) {
    // The deployment's global guard refuses with these two fixed messages (src/lib/isolation/network.ts).
    const text = typeof (error as { message?: unknown } | null)?.message === 'string' ? (error as { message: string }).message : '';
    const reason = text.startsWith('External network actions are disabled') ? 'egress_refused'
      : text.startsWith('Redirects are disabled') ? 'redirect_refused' : 'network';
    const cause = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
    throw new MetaDiscoveryError('Meta account discovery could not be confirmed. Reconnect and try again.', {
      step, reason,
      ...(reason === 'network' ? {
        message: errorName(error),
        cause: typeof cause === 'string' && /^[A-Z][A-Z0-9_]{1,39}$/.test(cause) ? cause : null,
      } : {}),
    });
  } finally {
    release();
  }
  const body = await response.json().catch(() => null) as unknown;
  if (!response.ok || body === null) {
    throw new MetaDiscoveryError('Meta account discovery was refused. Reconnect and check the Page permissions.', {
      step, reason: response.ok ? 'invalid_body' : 'http', status: response.status, ...metaErrorFields(body, token),
    });
  }
  return body;
}

function healthFor(missing: readonly string[], tasks: readonly string[]): { health: Health; details: string[] } {
  const details: string[] = [];
  if (missing.length) details.push(missingMetaScopeDetail(missing));
  const missingTask = !tasks.includes('CREATE_CONTENT');
  if (missingTask) details.push('Missing Page task: CREATE_CONTENT');
  return { health: missing.length || missingTask ? 'needs_reconnect' : 'connected', details };
}

export async function discoverMetaAccounts(token: string, options: MetaDiscoveryOptions = {}): Promise<MetaDiscoveredAccount[]> {
  const env = options.env ?? process.env;
  const granted = [...new Set(options.grantedScopes ?? metaRequiredScopes(env))];
  const missing = missingMetaScopes(granted, env);
  if (missing.includes('pages_show_list')) return [];
  const body = record(await graphGet(token, 'me/accounts', null, options));
  if (!Array.isArray(body.data)) {
    throw new MetaDiscoveryError('Meta returned an invalid Page list. Reconnect and try again.', { step: 'pages', reason: 'invalid_body' });
  }
  const accounts: MetaDiscoveredAccount[] = [];
  for (const value of body.data) {
    const page = record(value);
    const pageId = typeof page.id === 'string' && /^\d+$/.test(page.id) ? page.id : null;
    const pageToken = typeof page.access_token === 'string' && page.access_token ? page.access_token : null;
    if (!pageId || !pageToken) continue;
    const pageName = typeof page.name === 'string' && page.name.trim() ? page.name.trim() : `Facebook Page ${pageId}`;
    const tasks = Array.isArray(page.tasks) ? page.tasks.filter((task): task is string => typeof task === 'string') : [];
    const state = healthFor(missing, tasks);
    let instagramId: string | null = null;
    let instagramUsername: string | null = null;
    let instagramCheckFailed = false;
    try {
      const linked = record(await graphGet(token, pageId, INSTAGRAM_LINK_FIELDS, options));
      const account = record(linked.instagram_business_account);
      instagramId = typeof account.id === 'string' && /^\d+$/.test(account.id) ? account.id : null;
      // Instagram usernames are letters, figures, dots and underscores, at most 30.
      instagramUsername = typeof account.username === 'string' && /^[A-Za-z0-9._]{1,30}$/.test(account.username) ? account.username : null;
    } catch (error) {
      logMetaDiscoveryFailure('Instagram link read', error);
      instagramCheckFailed = true;
    }
    const pageDetails = [...state.details];
    if (!instagramId) {
      pageDetails.push(instagramCheckFailed
        ? 'Instagram link could not be checked. Reconnect to check it again.'
        : 'Instagram not linked. Link an Instagram Business or Creator account to this Page, then reconnect.');
    }
    accounts.push({
      kind: 'page', externalId: pageId, displayName: pageName, scopes: granted, token: pageToken,
      expiresAt: options.expiresAt ?? null, parent: null,
      health: pageDetails.length ? state.health === 'needs_reconnect' ? 'needs_reconnect' : 'connected' : 'connected',
      healthDetail: pageDetails.length ? pageDetails.join(' ') : null,
    });
    if (instagramId) {
      accounts.push({
        kind: 'ig_account', externalId: instagramId, displayName: instagramUsername ?? `Instagram business account ${instagramId}`,
        scopes: granted, token: pageToken, expiresAt: options.expiresAt ?? null, parent: pageId,
        health: state.health, healthDetail: state.details.length ? state.details.join(' ') : null,
      });
    }
  }
  return accounts;
}

/** One ad account the client may choose for Wassel's campaigns (meta.md §3.1). */
export interface MetaAdAccountChoice {
  businessId: string;
  businessName: string;
  /** `owned`: the portfolio owns it; `client`: another business shared it with the portfolio. */
  relation: 'owned' | 'client';
  adAccountId: string;
  name: string;
  currency: string | null;
  accountStatus: number | null;
  hasFundingSource: boolean;
}

export interface MetaBusinessDiscovery {
  /** The client's business portfolio behind a business integration system user token, when Meta returns one. */
  clientBusinessId: string | null;
  choices: MetaAdAccountChoice[];
  /** False when Wassel's caps (25 portfolios, 5 pages per list) cut the read short. */
  complete: boolean;
}

const NUMERIC = /^\d+$/;

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 200) : null;
}

/** `GET /me?fields=client_business_id` (FLfB). Null when the token is not a system-user token or Meta says nothing. */
export async function discoverMetaClientBusiness(token: string, options: MetaDiscoveryOptions = {}): Promise<string | null> {
  const body = record(await graphGet(token, 'me', 'client_business_id', options));
  const id = body.client_business_id;
  return typeof id === 'string' && NUMERIC.test(id) ? id : null;
}

async function pagedData(
  token: string,
  path: string,
  fields: string,
  options: MetaDiscoveryOptions,
  context: MetaDiscoveryContext = {},
): Promise<{ rows: Record<string, unknown>[]; complete: boolean }> {
  const rows: Record<string, unknown>[] = [];
  let after: string | null = null;
  for (let page = 0; page < META_AD_ACCOUNT_MAX_PAGES; page += 1) {
    const extra: Record<string, string> = { limit: String(META_AD_ACCOUNT_PAGE_LIMIT) };
    if (after) extra.after = after;
    const body = record(await graphGet(token, path, fields, options, extra, context));
    if (!Array.isArray(body.data)) {
      throw new MetaDiscoveryError('Meta returned an invalid list. Reconnect and try again.', { step: metaDiscoveryStep(path, fields), reason: 'invalid_body' });
    }
    for (const value of body.data) rows.push(record(value));
    const paging = record(body.paging);
    const cursor = record(paging.cursors).after;
    // "Stop paging when the next link no longer appears" (Graph API results guide).
    if (typeof paging.next !== 'string' || typeof cursor !== 'string' || !cursor || cursor === after) return { rows, complete: true };
    after = cursor;
  }
  return { rows, complete: false };
}

function adAccountChoice(row: Record<string, unknown>, business: { id: string; name: string }, relation: 'owned' | 'client'): MetaAdAccountChoice | null {
  const accountId = typeof row.account_id === 'string' && NUMERIC.test(row.account_id) ? row.account_id : null;
  const id = typeof row.id === 'string' && /^act_\d+$/.test(row.id) ? row.id : accountId ? `act_${accountId}` : null;
  if (!id || (accountId && id !== `act_${accountId}`)) return null;
  const status = typeof row.account_status === 'number' && Number.isInteger(row.account_status) ? row.account_status : null;
  const currency = typeof row.currency === 'string' && /^[A-Z]{3}$/.test(row.currency) ? row.currency : null;
  return {
    businessId: business.id,
    businessName: business.name,
    relation,
    adAccountId: id,
    name: text(row.name) ?? `Ad account ${id.slice(4)}`,
    currency,
    accountStatus: status,
    hasFundingSource: typeof row.funding_source === 'string' && NUMERIC.test(row.funding_source),
  };
}

/**
 * Lists the client's business portfolios and the ad accounts each one owns or was given as a client asset
 * (meta.md §3.1). A system-user token names its one portfolio through `client_business_id`; otherwise the
 * person's businesses are listed. Built to the published spec, not observed live.
 */
export async function discoverMetaAdAccounts(token: string, options: MetaDiscoveryOptions = {}): Promise<MetaBusinessDiscovery> {
  const granted = new Set(options.grantedScopes ?? META_REQUIRED_SCOPES);
  // Without these two scopes nothing can be read; that is a failed read, never an empty portfolio.
  if (!granted.has('business_management') || !granted.has('ads_management')) {
    throw new MetaDiscoveryError('Ad account access was not granted. Reconnect and allow it.', { step: 'scopes', reason: 'not_permitted' });
  }
  let complete = true;
  let clientBusinessId: string | null = null;
  try {
    clientBusinessId = await discoverMetaClientBusiness(token, options);
  } catch (error) {
    logMetaDiscoveryFailure('client business read', error);
    clientBusinessId = null;
  }
  const businesses: { id: string; name: string }[] = [];
  if (clientBusinessId) {
    let name: string | null = null;
    try {
      name = text(record(await graphGet(token, clientBusinessId, 'id,name', options, {}, { businessIds: [clientBusinessId] })).name);
    } catch (error) {
      logMetaDiscoveryFailure('portfolio name read', error);
      name = null;
    }
    businesses.push({ id: clientBusinessId, name: name ?? `Business portfolio ${clientBusinessId}` });
  } else {
    const listed = await pagedData(token, 'me/businesses', 'id,name', options);
    complete = listed.complete;
    for (const row of listed.rows) {
      const id = typeof row.id === 'string' && NUMERIC.test(row.id) ? row.id : null;
      if (!id || businesses.some(business => business.id === id)) continue;
      if (businesses.length >= META_MAX_BUSINESSES) { complete = false; break; }
      businesses.push({ id, name: text(row.name) ?? `Business portfolio ${id}` });
    }
  }
  const choices = new Map<string, MetaAdAccountChoice>();
  for (const business of businesses) {
    for (const relation of ['owned', 'client'] as const) {
      const read = await pagedData(token, `${business.id}/${relation}_ad_accounts`, META_AD_ACCOUNT_FIELDS, options, { businessIds: [business.id] });
      if (!read.complete) complete = false;
      for (const row of read.rows) {
        const choice = adAccountChoice(row, business, relation);
        // An account seen twice keeps its first sighting: owned before client, earlier portfolio first.
        if (choice && !choices.has(choice.adAccountId)) choices.set(choice.adAccountId, choice);
      }
    }
  }
  return { clientBusinessId, choices: [...choices.values()], complete };
}

export interface PartnerAccessRequest {
  dryRun: true;
  notVerifiedApi: true;
  request: {
    url: string;
    method: 'POST';
    body: {
      business: string;
      permitted_tasks: string;
    };
  };
}

const PARTNER_TASKS = ['MANAGE', 'CREATE_CONTENT', 'MODERATE', 'ADVERTISE', 'ANALYZE'] as const;

// NOT VERIFIED API: this only prepares the documented request; it never sends it.
export function requestPartnerAccess({
  pageId,
  businessId,
  permittedTasks = [...PARTNER_TASKS],
}: {
  pageId: string;
  businessId: string;
  permittedTasks?: string[];
}): PartnerAccessRequest {
  if (!/^\d+$/.test(pageId) || !/^\d+$/.test(businessId)) throw new Error('Numeric Meta Page and business IDs are required.');
  const tasks = [...new Set(permittedTasks)];
  if (!tasks.length || tasks.some(task => !(PARTNER_TASKS as readonly string[]).includes(task))) {
    throw new Error('The partner access tasks are not supported.');
  }
  return {
    dryRun: true,
    notVerifiedApi: true,
    request: {
      url: `https://graph.facebook.com/${metaAds.graphVersion}/${pageId}/agencies`,
      method: 'POST',
      body: { business: businessId, permitted_tasks: JSON.stringify(tasks) },
    },
  };
}

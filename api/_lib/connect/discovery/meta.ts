// Platform contract: docs/marketing/platforms/meta.md §§1–3 and 7.5.
import { metaAds } from '../../../../config/runtimeBindings.js';
import {
  socialConnectCapability,
  socialConnectPlatformEnabled,
  type SocialConnectCapability,
} from '../../../../src/lib/isolation/socialConnect.js';
import type { Health } from '../../../../src/lib/socialConnections/types.js';

export const META_REQUIRED_SCOPES = [
  'pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'pages_manage_ads',
  'instagram_basic', 'instagram_content_publish', 'instagram_manage_insights',
  'business_management', 'ads_management', 'ads_read', 'leads_retrieval',
] as const;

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
  permit?: (url: URL, method: string) => boolean;
}

export class MetaDiscoveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MetaDiscoveryError';
  }
}

export function missingMetaScopes(granted: readonly string[]): string[] {
  const scopes = new Set(granted);
  return META_REQUIRED_SCOPES.filter(scope => !scopes.has(scope));
}

export function missingMetaScopeDetail(missing: readonly string[]): string {
  return `Missing scopes: ${missing.join(', ')}`;
}

export function permitsMetaDiscovery(
  url: URL,
  method: string,
  env: Record<string, string | undefined> = process.env,
  capability: SocialConnectCapability = socialConnectCapability,
): boolean {
  if (env.APP_CONNECT_ENABLED !== 'true' || !socialConnectPlatformEnabled('meta', capability)
    || method !== 'GET' || url.origin !== 'https://graph.facebook.com' || url.username || url.password || url.hash) return false;
  const prefix = `/${metaAds.graphVersion}`;
  const versionPattern = metaAds.graphVersion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (url.pathname === `${prefix}/me/accounts`) return url.search === '';
  if (!new RegExp(`^/${versionPattern}/\\d+$`).test(url.pathname)) return false;
  const keys = [...new Set(url.searchParams.keys())];
  return keys.length === 1 && keys[0] === 'fields'
    && url.searchParams.getAll('fields').length === 1
    && url.searchParams.get('fields') === 'instagram_business_account';
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

async function graphGet(token: string, path: string, fields: string | null, options: MetaDiscoveryOptions): Promise<unknown> {
  const url = new URL(`https://graph.facebook.com/${metaAds.graphVersion}/${path}`);
  if (fields) url.searchParams.set('fields', fields);
  const permit = options.permit ?? ((candidate: URL, method: string) => permitsMetaDiscovery(
    candidate,
    method,
    options.env ?? process.env,
    options.capability ?? socialConnectCapability,
  ));
  if (!permit(url, 'GET')) throw new MetaDiscoveryError('Meta account discovery is not enabled.');
  let response: Response;
  try {
    response = await (options.fetch ?? fetch)(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
      redirect: 'manual',
    });
  } catch {
    throw new MetaDiscoveryError('Meta account discovery could not be confirmed. Reconnect and try again.');
  }
  const body = await response.json().catch(() => null) as unknown;
  if (!response.ok || body === null) {
    throw new MetaDiscoveryError('Meta account discovery was refused. Reconnect and check the Page permissions.');
  }
  return body;
}

function healthFor(missing: readonly string[], tasks: readonly string[]): { health: Health; details: string[] } {
  const details: string[] = [];
  if (missing.length) details.push(missingMetaScopeDetail(missing));
  if (!tasks.includes('CREATE_CONTENT')) details.push('Missing Page task: CREATE_CONTENT');
  return { health: details.length ? 'needs_reconnect' : 'connected', details };
}

export async function discoverMetaAccounts(token: string, options: MetaDiscoveryOptions = {}): Promise<MetaDiscoveredAccount[]> {
  const granted = [...new Set(options.grantedScopes ?? META_REQUIRED_SCOPES)];
  const missing = missingMetaScopes(granted);
  if (missing.includes('pages_show_list')) return [];
  const body = record(await graphGet(token, 'me/accounts', null, options));
  if (!Array.isArray(body.data)) throw new MetaDiscoveryError('Meta returned an invalid Page list. Reconnect and try again.');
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
    let instagramCheckFailed = false;
    try {
      const linked = record(await graphGet(token, pageId, 'instagram_business_account', options));
      const linkedId = record(linked.instagram_business_account).id;
      instagramId = typeof linkedId === 'string' && /^\d+$/.test(linkedId) ? linkedId : null;
    } catch {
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
        kind: 'ig_account', externalId: instagramId, displayName: `Instagram business account ${instagramId}`,
        scopes: granted, token: pageToken, expiresAt: options.expiresAt ?? null, parent: pageId,
        health: state.health, healthDetail: state.details.length ? state.details.join(' ') : null,
      });
    }
  }
  return accounts;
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

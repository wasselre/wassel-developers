import { connectionToken, createSocialConnectionRequest, permitsSocialAccount } from '../../socialConnections/index.js';
import { freshConnectionToken, RefreshConnectionError } from '../../connect/freshToken.js';
import type { SocialAdapterContext, SocialPost } from './types.js';

export interface OrganicAccount {
  externalId: string;
  token: string;
}

export interface OrganicTransportRequest {
  method: 'POST' | 'PUT';
  url: string;
  token: string;
  body?: Record<string, unknown>;
  bytes?: Uint8Array;
  form?: FormData;
  contentType?: string;
  contentRange?: string;
}

export interface OrganicTransportResponse {
  status: number;
  body: unknown;
}

export type OrganicTransport = (request: OrganicTransportRequest) => Promise<OrganicTransportResponse>;
export type OrganicPermit = (url: URL, method: string, accountExternalId: string) => Promise<boolean>;
export type ResolveOrganicAccount = (ctx: SocialAdapterContext) => Promise<OrganicAccount>;
export type ReadOrganicMedia = (post: SocialPost, ctx: SocialAdapterContext) => Promise<{ bytes: Uint8Array; contentType: string }>;

export function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function requiredText(value: unknown, label: string, maximum: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) throw new Error(`${label} is required and must be at most ${maximum} characters.`);
  return value.trim();
}

export function safeId(value: unknown, label: string, maximum = 128): string {
  const id = requiredText(value, label, maximum);
  if (!/^[A-Za-z0-9_.~-]+$/.test(id)) throw new Error(`${label} is invalid.`);
  return id;
}

export function positiveNumber(value: unknown, label: string, maximum: number): number {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number) || number <= 0 || number > maximum) throw new Error(`${label} must be between 0 and ${maximum}.`);
  return number;
}

export function publicMediaUrl(value: unknown): string {
  if (typeof value !== 'string') throw new Error('An approved HTTPS video URL is required.');
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error('The approved video URL must use HTTPS without credentials or a fragment.');
  return url.href;
}

export async function defaultOrganicTransport(request: OrganicTransportRequest): Promise<OrganicTransportResponse> {
  const headers: Record<string, string> = { Authorization: `Bearer ${request.token}` };
  let body: BodyInit | undefined;
  if (request.body) {
    headers['Content-Type'] = 'application/json; charset=UTF-8';
    body = JSON.stringify(request.body);
  } else if (request.bytes) {
    headers['Content-Type'] = request.contentType ?? 'application/octet-stream';
    headers['Content-Length'] = String(request.bytes.byteLength);
    if (request.contentRange) headers['Content-Range'] = request.contentRange;
    body = request.bytes as BodyInit;
  } else if (request.form) {
    body = request.form;
  }
  const response = await fetch(request.url, {
    method: request.method, headers, body, redirect: 'manual',
    signal: AbortSignal.timeout(request.bytes || request.form ? 120_000 : 45_000),
  });
  const text = await response.text();
  if (!text) return { status: response.status, body: null };
  try { return { status: response.status, body: JSON.parse(text) as unknown }; }
  catch { return { status: response.status, body: null }; }
}

export function registryOrganicAccount(platform: 'tiktok' | 'snapchat' | 'linkedin' | 'x'): ResolveOrganicAccount {
  return async ctx => {
    if (!ctx.db) throw new Error('The publishing registry is unavailable.');
    const connectionId = ctx.destination?.connection_id;
    const pinnedId = ctx.destination?.external_id;
    const accountKind = platform === 'linkedin' ? 'organization' : 'profile';
    let query = ctx.db.from('app_social_connections')
      .select('id,external_id,health,token_expires_at,scopes')
      .eq('platform', platform).eq('account_kind', accountKind);
    if (connectionId && /^[0-9a-f-]{36}$/i.test(connectionId)) query = query.eq('id', connectionId);
    else if (pinnedId) query = query.eq('external_id', safeId(pinnedId, `${platform} ${accountKind} id`));
    else throw new Error(`Choose a registered ${platform} ${accountKind} before publishing.`);
    const { data, error } = await query.single();
    const row = record(data);
    const expires = row.token_expires_at;
    const renewable = platform === 'x' || platform === 'tiktok';
    const fresh = renewable || expires === null || (typeof expires === 'string' && Number.isFinite(Date.parse(expires)) && Date.parse(expires) > Date.now());
    if (error || typeof row.id !== 'string' || typeof row.external_id !== 'string' || row.health !== 'connected' || !fresh
      || (pinnedId && row.external_id !== pinnedId)) throw new Error(`The selected ${platform} ${accountKind} needs reconnection.`);
    const requiredScopes = platform === 'tiktok' ? ['video.publish']
      : platform === 'snapchat' ? ['snapchat-profile-api']
        : platform === 'linkedin' ? ['w_organization_social', 'r_organization_social']
          : ['tweet.read', 'tweet.write', 'users.read', 'media.write'];
    const scopes = Array.isArray(row.scopes) ? row.scopes : [];
    if (requiredScopes.some(scope => !scopes.includes(scope))) {
      throw new Error(`The selected ${platform} ${accountKind} does not grant the required publishing scopes.`);
    }
    // The fresh-token step renews before the registry permit, which requires an unexpired token.
    let token: string | null;
    if (renewable) {
      try { token = await freshConnectionToken(ctx.db, row.id); }
      catch (error) {
        // N3: a temporary failure is retried; only a refused or missing grant asks for a reconnect.
        if (error instanceof RefreshConnectionError && error.code === 'unavailable') throw new Error(`${platform === 'x' ? 'X' : 'TikTok'} could not be reached; this will be retried.`);
        throw new Error(`The selected ${platform} ${accountKind} needs reconnection.`);
      }
    } else {
      token = null;
    }
    if (platform === 'tiktok') {
      const grant = await ctx.db.from('app_social_connections').select('scopes').eq('id', row.id).single();
      if (grant.error || !Array.isArray(grant.data?.scopes) || !grant.data.scopes.includes('video.publish')) {
        throw new Error('The selected TikTok profile does not grant the required publishing scopes.');
      }
    }
    if (!await permitsSocialAccount(platform, row.external_id, createSocialConnectionRequest(ctx.db))) throw new Error(`The selected ${platform} ${accountKind} is not registered for publishing.`);
    token ??= await connectionToken(ctx.db, row.id);
    if (!token) throw new Error(`The selected ${platform} ${accountKind} needs reconnection.`);
    return { externalId: row.external_id, token };
  };
}

export async function readApprovedMedia(post: SocialPost, _ctx: SocialAdapterContext, maximumBytes: number): Promise<{ bytes: Uint8Array; contentType: string }> {
  const response = await fetch(publicMediaUrl(post.media[0]?.url), { redirect: 'error', signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error('The approved video could not be read. No platform create was sent.');
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > maximumBytes) throw new Error('The approved video exceeds this adapter’s upload limit.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.byteLength || bytes.byteLength > maximumBytes) throw new Error('The approved video is empty or exceeds this adapter’s upload limit.');
  return { bytes, contentType: response.headers.get('content-type')?.split(';')[0] ?? '' };
}

export function createTokenThrottle(intervalMs: number, now: () => number = Date.now, sleep: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms))): (token: string) => Promise<void> {
  const next = new Map<string, number>();
  return async token => {
    const current = now();
    const start = Math.max(current, next.get(token) ?? 0);
    next.set(token, start + intervalMs);
    if (start > current) await sleep(start - current);
  };
}

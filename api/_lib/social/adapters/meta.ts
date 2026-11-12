// Platform contract: docs/marketing/platforms/meta.md §§4–5. Built to the published spec, not observed live.
import type { SupabaseClient } from '@supabase/supabase-js';
import { socialAdapters as adapterConfig } from '../../../../config/runtimeBindings.js';
import { metaAds } from '../../../../config/runtimeBindings.js';
import {
  connectionToken,
  createSocialConnectionRequest,
  permitsSocialAccount,
} from '../../socialConnections/index.js';
import { getServiceSupabase } from '../../supabaseServer.js';
import {
  AdapterNotEnabled,
  type SocialAdapter,
  type SocialAdapterContext,
  type SocialPost,
  type SocialPublishRequirements,
  type SocialResult,
} from './types.js';

export interface MetaGraphRequest {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  token: string;
  query?: Record<string, string>;
  body?: Record<string, string>;
}

export interface MetaGraphResponse {
  status: number;
  body: unknown;
}

export type MetaGraphTransport = (request: MetaGraphRequest) => Promise<MetaGraphResponse>;

export interface MetaOrganicAccount {
  connectionId: string;
  externalId: string;
  token: string;
}

export interface MetaAdapterOptions {
  transport?: MetaGraphTransport;
  resolveAccount?: (platform: 'instagram' | 'facebook', ctx: SocialAdapterContext) => Promise<MetaOrganicAccount>;
  enabled?: () => boolean;
  env?: Record<string, string | undefined>;
  sleep?: (milliseconds: number) => Promise<void>;
  now?: () => number;
  pollLimit?: number;
  pollIntervalMs?: number;
}

type MetaPlatform = 'instagram' | 'facebook';
type MetaPlan = 'ig_image' | 'ig_carousel' | 'ig_reel' | 'ig_story' | 'ig_story_video' | 'fb_feed' | 'fb_photo' | 'fb_video';

const CONTAINER_PREFIX = 'container:';
const CONTAINER_CREATED = 'CONTAINER_CREATED';
const PUBLISH_ATTEMPTED = 'PUBLISH_ATTEMPTED';
const CAROUSEL_ITEM_CREATED = 'CAROUSEL_ITEM_CREATED';
const MEDIA_FIELDS = 'id,permalink,media_type,media_product_type,timestamp,caption';
const RECENT_MEDIA_FIELDS = 'id,caption,permalink,media_type,media_product_type,timestamp';
const FACEBOOK_FIELDS = 'id,message,created_time,permalink_url';

function defaultEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return adapterConfig.metaOrganicEnabled === true && env.APP_META_ORGANIC_ENABLED === 'true';
}

async function defaultTransport(request: MetaGraphRequest): Promise<MetaGraphResponse> {
  const url = new URL(`https://graph.facebook.com/${metaAds.graphVersion}/${request.path}`);
  for (const [key, value] of Object.entries(request.query ?? {})) url.searchParams.set(key, value);
  const init: RequestInit = {
    method: request.method,
    headers: { Authorization: `Bearer ${request.token}` },
    signal: AbortSignal.timeout(request.method === 'GET' ? 15_000 : 45_000),
    redirect: 'manual',
  };
  if (request.body) {
    init.headers = { ...init.headers, 'Content-Type': 'application/x-www-form-urlencoded' };
    init.body = new URLSearchParams(request.body);
  }
  const response = await fetch(url, init);
  return { status: response.status, body: await response.json().catch(() => null) };
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function pathId(value: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Meta returned an invalid object identifier.');
  return value;
}

function requiredId(value: unknown): string {
  if (typeof value !== 'string' || !/^\d+(?:_\d+)?$/.test(value)) throw new Error('Meta returned an invalid object identifier.');
  return value;
}

class MetaGraphError extends Error {
  constructor(readonly unclear: boolean, message: string) {
    super(message);
    this.name = 'MetaGraphError';
  }
}

async function graph(transport: MetaGraphTransport, request: MetaGraphRequest): Promise<Record<string, unknown>> {
  let response: MetaGraphResponse;
  try {
    response = await transport(request);
  } catch {
    throw new MetaGraphError(true, 'Meta did not give a clear answer. The same object will be checked before any other action.');
  }
  if (response.body === null || response.status >= 500 || response.status === 429) {
    throw new MetaGraphError(true, 'Meta did not give a clear answer. The same object will be checked before any other action.');
  }
  if (response.status < 200 || response.status >= 300) {
    const providerError = record(record(response.body).error);
    const code = typeof providerError.code === 'number' ? ` (Meta ${providerError.code})` : '';
    throw new MetaGraphError(false, `Meta refused this request${code}. Review the connected account and media.`);
  }
  return record(response.body);
}

function validExpiry(value: unknown): boolean {
  return value === null || (typeof value === 'string' && Number.isFinite(Date.parse(value)) && Date.parse(value) > Date.now());
}

async function registryAccount(platform: MetaPlatform, ctx: SocialAdapterContext): Promise<MetaOrganicAccount> {
  if (!ctx.db) throw new Error('The publishing registry is unavailable.');
  const connectionId = ctx.destination?.connection_id ?? ctx.channel?.accountId ?? null;
  const pinnedExternalId = ctx.destination?.external_id ?? ctx.channel?.externalId ?? null;
  let query = ctx.db.from('app_social_connections')
    .select('id,external_id,health,token_expires_at')
    .eq('platform', platform)
    .eq('account_kind', platform === 'instagram' ? 'ig_account' : 'page');
  if (connectionId && /^[0-9a-f-]{36}$/i.test(connectionId)) query = query.eq('id', connectionId);
  else if (pinnedExternalId) query = query.eq('external_id', pinnedExternalId);
  else throw new Error('Choose a registered Meta account before publishing.');
  const { data, error } = await query.single();
  const row = record(data);
  if (error || typeof row.id !== 'string' || typeof row.external_id !== 'string'
    || row.health !== 'connected' || !validExpiry(row.token_expires_at)
    || (pinnedExternalId && row.external_id !== pinnedExternalId)) {
    throw new Error('The selected Meta account needs reconnection.');
  }
  const permitted = await permitsSocialAccount(
    platform,
    row.external_id,
    createSocialConnectionRequest(ctx.db),
  );
  if (!permitted) throw new Error('The selected Meta account is not registered for publishing.');
  const token = await connectionToken(ctx.db, row.id);
  if (!token) throw new Error('The selected Meta account needs reconnection.');
  return { connectionId: row.id, externalId: row.external_id, token };
}

function metaPlan(platform: MetaPlatform, post: SocialPost): MetaPlan {
  if (platform === 'facebook') {
    if (post.placement === 'story') throw new Error('Facebook Stories are not supported by this adapter.');
    if (post.media.length > 1) {
      // SPEC GAP: docs/marketing/platforms/meta.md §5.2 says multi-photo posts are not documented.
      throw new Error('Facebook multi-photo posts are not supported by the reviewed Meta contract.');
    }
    if (post.media[0]?.kind === 'video') return 'fb_video';
    if (post.media[0] && ['photo', 'design'].includes(post.media[0].kind)) return 'fb_photo';
    if (post.media.length) throw new Error('Facebook supports one approved photo or video per post.');
    if (!post.caption.trim() && typeof post.data?.link !== 'string') throw new Error('A Facebook feed post needs text, a link, or approved media.');
    return 'fb_feed';
  }
  if (!post.media.length) throw new Error('Instagram requires approved media.');
  if (post.media.some(item => !['photo', 'design', 'video'].includes(item.kind))) {
    throw new Error('Instagram supports approved images and videos only.');
  }
  if (post.placement === 'story') {
    if (post.media.length !== 1) throw new Error('An Instagram Story needs exactly one approved image or video.');
    return post.media[0]!.kind === 'video' ? 'ig_story_video' : 'ig_story';
  }
  if (post.media.length > 10) {
    // The reference allows 20, but its documented error says 2–10; fail closed at 10.
    throw new Error('An Instagram carousel can contain at most 10 items.');
  }
  if (post.media.length > 1) return 'ig_carousel';
  return post.media[0]!.kind === 'video' ? 'ig_reel' : 'ig_image';
}

function preparePost(platform: MetaPlatform, post: SocialPost): SocialPost {
  const plan = metaPlan(platform, post);
  if (platform === 'facebook' && post.data?.link !== undefined) {
    if (typeof post.data.link !== 'string') throw new Error('The Facebook link is invalid.');
    const url = new URL(post.data.link);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('The Facebook link must be a public HTTPS URL.');
  }
  return { ...post, data: { ...post.data, metaPlan: plan } };
}

function planOf(platform: MetaPlatform, post: SocialPost, containerRecovery = false): MetaPlan {
  const value = post.data?.metaPlan;
  const plans: MetaPlan[] = ['ig_image', 'ig_carousel', 'ig_reel', 'ig_story', 'ig_story_video', 'fb_feed', 'fb_photo', 'fb_video'];
  if (typeof value === 'string' && plans.includes(value as MetaPlan)) return value as MetaPlan;
  if (value !== undefined) throw new Error('The Meta publishing plan is invalid.');
  if (containerRecovery && platform === 'instagram' && !post.media.length) return 'ig_reel';
  return metaPlan(platform, post);
}

function safePermalink(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function mediaResult(body: Record<string, unknown>, now: number): SocialResult {
  const externalId = typeof body.id === 'string' ? body.id : null;
  if (!externalId) return { state: 'unknown', detail: 'Meta returned media without an identifier.' };
  const stamp = typeof body.timestamp === 'string' ? body.timestamp
    : typeof body.created_time === 'string' ? body.created_time : null;
  const publishedAt = stamp && Number.isFinite(Date.parse(stamp)) ? stamp : new Date(now).toISOString();
  return {
    state: 'confirmed',
    externalId,
    providerStatus: 'POSTED',
    publishedAt,
    ...(safePermalink(body.permalink ?? body.permalink_url) ? { url: safePermalink(body.permalink ?? body.permalink_url) } : {}),
  };
}

function containerReference(externalId: string | null): string | null {
  return externalId?.startsWith(CONTAINER_PREFIX) ? externalId.slice(CONTAINER_PREFIX.length) : null;
}

function isVideoPlan(plan: MetaPlan): boolean {
  return ['ig_reel', 'ig_story_video', 'ig_carousel', 'fb_video'].includes(plan);
}

function limits(platform: MetaPlatform): SocialPublishRequirements[] {
  if (platform === 'facebook') return [{
    platform, placement: 'feed', aspect_ratios: [], max_video_seconds: null, max_file_mb: null,
    caption_max: 0, hashtag_max: null, links_allowed: true, rega_in_picture: true,
  }];
  return [
    {
      platform, placement: 'feed', aspect_ratios: ['4:5', '1:1', '1.91:1'], max_video_seconds: 900,
      max_file_mb: 300, caption_max: 2200, hashtag_max: 30, links_allowed: false, rega_in_picture: true,
    },
    {
      platform, placement: 'story', aspect_ratios: [], max_video_seconds: 60,
      max_file_mb: 100, caption_max: 0, hashtag_max: 0, links_allowed: false, rega_in_picture: true,
    },
  ];
}

export function createMetaAdapter(platform: MetaPlatform, options: MetaAdapterOptions = {}): SocialAdapter {
  const transport = options.transport ?? defaultTransport;
  const resolve = options.resolveAccount ?? registryAccount;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((milliseconds: number) => new Promise<void>(resolveSleep => setTimeout(resolveSleep, milliseconds)));
  const enabled = options.enabled ?? (() => defaultEnabled(options.env ?? process.env));
  const pollLimit = options.pollLimit ?? 5;
  const pollIntervalMs = options.pollIntervalMs ?? 60_000;

  function assertEnabled(operation: string): void {
    if (!enabled()) throw new AdapterNotEnabled(platform, operation);
  }

  async function call(account: MetaOrganicAccount, method: MetaGraphRequest['method'], path: string, query?: Record<string, string>, body?: Record<string, string>) {
    return graph(transport, { method, path, token: account.token, query, body });
  }

  async function checkpoint(ctx: SocialAdapterContext, externalId: string, providerStatus: string): Promise<void> {
    await ctx.checkpoint?.(externalId, providerStatus);
    ctx.providerId = externalId;
    ctx.providerStatus = providerStatus;
  }

  async function containerStatus(account: MetaOrganicAccount, containerId: string): Promise<string> {
    const body = await call(account, 'GET', pathId(containerId), { fields: 'status_code' });
    return typeof body.status_code === 'string' ? body.status_code : '';
  }

  async function waitForContainer(account: MetaOrganicAccount, containerId: string): Promise<'ready' | 'pending' | 'failed'> {
    for (let attempt = 0; attempt < pollLimit; attempt += 1) {
      const status = await containerStatus(account, containerId);
      if (status === 'FINISHED' || status === 'PUBLISHED') return 'ready';
      if (status === 'ERROR' || status === 'EXPIRED') return 'failed';
      if (status !== 'IN_PROGRESS') throw new MetaGraphError(true, 'Meta returned an unknown container state. It will be checked again without republishing.');
      if (attempt + 1 < pollLimit) await sleep(pollIntervalMs);
    }
    return 'pending';
  }

  async function recentInstagram(account: MetaOrganicAccount, ctx: SocialAdapterContext): Promise<SocialResult | null> {
    const body = await call(account, 'GET', `${pathId(account.externalId)}/media`, { fields: RECENT_MEDIA_FIELDS });
    if (!Array.isArray(body.data)) return null;
    const caption = ctx.caption ?? '';
    const candidates = body.data.map(record).filter(item => (item.caption ?? '') === caption);
    candidates.sort((a, b) => Date.parse(String(b.timestamp ?? '')) - Date.parse(String(a.timestamp ?? '')));
    const match = candidates[0];
    return match ? mediaResult(match, now()) : null;
  }

  async function recentFacebook(account: MetaOrganicAccount, ctx: SocialAdapterContext): Promise<SocialResult | null> {
    const body = await call(account, 'GET', `${pathId(account.externalId)}/feed`, { fields: FACEBOOK_FIELDS });
    if (!Array.isArray(body.data)) return null;
    const caption = ctx.caption ?? '';
    const match = body.data.map(record).find(item => (item.message ?? '') === caption);
    return match ? mediaResult(match, now()) : null;
  }

  async function createContainer(account: MetaOrganicAccount, body: Record<string, string>): Promise<string> {
    const response = await call(account, 'POST', `${pathId(account.externalId)}/media`, undefined, body);
    return requiredId(response.id);
  }

  async function publishInstagram(post: SocialPost, ctx: SocialAdapterContext, account: MetaOrganicAccount): Promise<SocialResult> {
    let containerId = containerReference(ctx.providerId ?? null);
    const plan = planOf(platform, post, Boolean(containerId));
    if (containerId && ctx.providerStatus === PUBLISH_ATTEMPTED) {
      return (await recentInstagram(account, ctx)) ?? {
        state: 'unknown', externalId: `${CONTAINER_PREFIX}${containerId}`, providerStatus: PUBLISH_ATTEMPTED,
        detail: 'The publish answer is unclear. Recent media was checked; no second publish was sent.',
      };
    }
    if (ctx.providerId && !containerId) return { state: 'unknown', externalId: ctx.providerId, detail: 'The existing Meta object will not be created again.' };
    if (ctx.attempted && !containerId) return { state: 'unknown', detail: 'An earlier Meta handoff is unconfirmed. No new container was created.' };
    if (containerId && ctx.providerStatus !== CONTAINER_CREATED) {
      return { state: 'unknown', externalId: ctx.providerId ?? undefined, providerStatus: ctx.providerStatus ?? undefined, detail: 'This container needs reconciliation before publishing can continue.' };
    }
    try {
      if (!containerId) {
        if (plan === 'ig_carousel') {
          const children: string[] = [];
          for (const item of post.media) {
            const childBody: Record<string, string> = { is_carousel_item: 'true' };
            if (item.kind === 'video') childBody.video_url = item.url;
            else childBody.image_url = item.url;
            try {
              const child = await createContainer(account, childBody);
              children.push(child);
              await checkpoint(ctx, `${CONTAINER_PREFIX}${child}`, CAROUSEL_ITEM_CREATED);
            } catch (error) {
              return {
                state: 'unknown',
                ...(children.length ? { externalId: `${CONTAINER_PREFIX}${children[children.length - 1]}`, providerStatus: CAROUSEL_ITEM_CREATED } : {}),
                detail: error instanceof Error ? error.message : 'A carousel container could not be confirmed.',
              };
            }
          }
          containerId = await createContainer(account, {
            media_type: 'CAROUSEL', children: children.join(','), caption: post.caption,
          });
        } else {
          const item = post.media[0]!;
          const body: Record<string, string> = { caption: post.caption };
          if (item.kind === 'video') {
            body.video_url = item.url;
            body.media_type = plan === 'ig_story_video' ? 'STORIES' : 'REELS';
            if (plan === 'ig_reel') body.share_to_feed = 'true';
          } else {
            body.image_url = item.url;
            if (plan === 'ig_story') body.media_type = 'STORIES';
          }
          containerId = await createContainer(account, body);
        }
        await checkpoint(ctx, `${CONTAINER_PREFIX}${containerId}`, CONTAINER_CREATED);
      }
      if (isVideoPlan(plan)) {
        const readiness = await waitForContainer(account, containerId);
        if (readiness === 'pending') return {
          state: 'pending', externalId: `${CONTAINER_PREFIX}${containerId}`, providerStatus: CONTAINER_CREATED,
          detail: 'Meta is still processing the video. The same container will be checked again.',
        };
        if (readiness === 'failed') return {
          state: 'failed', externalId: `${CONTAINER_PREFIX}${containerId}`, providerStatus: 'ERROR',
          detail: 'Meta could not process this video. Review the approved file; no publish was sent.',
        };
      }
      await checkpoint(ctx, `${CONTAINER_PREFIX}${containerId}`, PUBLISH_ATTEMPTED);
      let published: Record<string, unknown>;
      try {
        published = await call(account, 'POST', `${pathId(account.externalId)}/media_publish`, undefined, { creation_id: containerId });
      } catch (error) {
        return {
          state: 'unknown', externalId: `${CONTAINER_PREFIX}${containerId}`, providerStatus: PUBLISH_ATTEMPTED,
          detail: error instanceof Error ? error.message : 'The publish answer is unclear; no retry was sent.',
        };
      }
      const externalId = requiredId(published.id);
      await checkpoint(ctx, externalId, 'POSTED');
      try {
        const media = await call(account, 'GET', pathId(externalId), { fields: MEDIA_FIELDS });
        return mediaResult(media, now());
      } catch {
        return { state: 'confirmed', externalId, providerStatus: 'POSTED', publishedAt: new Date(now()).toISOString() };
      }
    } catch (error) {
      return {
        state: 'unknown',
        ...(containerId ? { externalId: `${CONTAINER_PREFIX}${containerId}`, providerStatus: ctx.providerStatus ?? CONTAINER_CREATED } : {}),
        detail: error instanceof Error ? error.message : 'Meta publishing could not be confirmed.',
      };
    }
  }

  async function publishFacebook(post: SocialPost, ctx: SocialAdapterContext, account: MetaOrganicAccount): Promise<SocialResult> {
    if (ctx.providerId || ctx.attempted) {
      return (await recentFacebook(account, ctx)) ?? {
        state: 'unknown', externalId: ctx.providerId ?? undefined,
        detail: 'An earlier Facebook publish is unconfirmed. Recent posts were checked; no second post was sent.',
      };
    }
    const plan = planOf(platform, post);
    let path: string;
    let body: Record<string, string>;
    if (plan === 'fb_photo') {
      path = `${pathId(account.externalId)}/photos`;
      body = { url: post.media[0]!.url, caption: post.caption };
    } else if (plan === 'fb_video') {
      path = `${pathId(account.externalId)}/videos`;
      body = { file_url: post.media[0]!.url, description: post.caption };
    } else {
      path = `${pathId(account.externalId)}/feed`;
      body = { message: post.caption };
      if (typeof post.data?.link === 'string') body.link = post.data.link;
    }
    try {
      const response = await call(account, 'POST', path, undefined, body);
      const externalId = requiredId(typeof response.post_id === 'string' ? response.post_id : response.id);
      await checkpoint(ctx, externalId, 'POSTED');
      try {
        const media = await call(account, 'GET', pathId(externalId), { fields: FACEBOOK_FIELDS });
        return mediaResult(media, now());
      } catch {
        return { state: 'confirmed', externalId, providerStatus: 'POSTED', publishedAt: new Date(now()).toISOString() };
      }
    } catch (error) {
      return { state: 'unknown', detail: error instanceof Error ? error.message : 'Facebook publishing could not be confirmed.' };
    }
  }

  return {
    platform,
    limits: () => limits(platform),
    prepare: async post => {
      assertEnabled('prepare');
      return preparePost(platform, post);
    },
    async publish(post, ctx) {
      assertEnabled('publish');
      const account = await resolve(platform, ctx);
      return platform === 'instagram' ? publishInstagram(post, ctx, account) : publishFacebook(post, ctx, account);
    },
    async status(externalId, ctx) {
      assertEnabled('status');
      const account = await resolve(platform, ctx);
      if (platform === 'facebook') {
        if (!externalId) {
          if (!ctx.attempted) return null;
          return (await recentFacebook(account, ctx)) ?? { state: 'unknown', detail: 'No matching Facebook post was found; no retry was sent.' };
        }
        if (containerReference(externalId)) return { state: 'unknown', externalId, detail: 'Facebook does not use Instagram containers.' };
        const body = await call(account, 'GET', pathId(externalId), { fields: FACEBOOK_FIELDS });
        return mediaResult(body, now());
      }
      const containerId = containerReference(externalId);
      if (containerId) {
        const checkpointId = externalId!;
        const status = await containerStatus(account, containerId);
        if (status === 'ERROR' || status === 'EXPIRED') return {
          state: 'failed', externalId: checkpointId, providerStatus: status, detail: 'Meta could not process this container.',
        };
        if (ctx.providerStatus !== PUBLISH_ATTEMPTED && status === 'IN_PROGRESS') return {
          state: 'pending', externalId: checkpointId, providerStatus: CONTAINER_CREATED, detail: 'Meta is still processing this container.',
        };
        if (ctx.providerStatus !== PUBLISH_ATTEMPTED && status === 'FINISHED') return null;
        const recovered = await recentInstagram(account, ctx);
        if (recovered) return recovered;
        return {
          state: 'unknown', externalId: checkpointId, providerStatus: ctx.providerStatus ?? status,
          detail: 'The container was checked with recent media. No matching publication was found; no retry was sent.',
        };
      }
      if (!externalId) {
        if (!ctx.attempted) return null;
        const recovered = await recentInstagram(account, ctx);
        return recovered ?? { state: 'unknown', detail: 'No matching Instagram media was found; no new container was created.' };
      }
      const body = await call(account, 'GET', pathId(externalId), { fields: MEDIA_FIELDS });
      return mediaResult(body, now());
    },
    async cancel(externalId, ctx) {
      assertEnabled('cancel');
      if (platform === 'instagram') {
        // SPEC GAP: the reviewed Instagram publishing spec does not document media deletion.
        throw new AdapterNotEnabled(platform, 'cancel');
      }
      const account = await resolve(platform, ctx);
      const body = await call(account, 'DELETE', pathId(externalId));
      if (body.success !== true) throw new Error('Facebook did not confirm deletion.');
    },
    async metrics(externalId, ctx) {
      assertEnabled('metrics');
      const account = await resolve(platform, ctx);
      return call(account, 'GET', pathId(externalId), {
        fields: platform === 'instagram' ? MEDIA_FIELDS : FACEBOOK_FIELDS,
      });
    },
  };
}

export const metaAdapter = createMetaAdapter('instagram');
export const facebookMetaAdapter = createMetaAdapter('facebook');

interface MetaOrganicPermitOptions {
  env?: Record<string, string | undefined>;
  configEnabled?: boolean;
  db?: SupabaseClient;
  permitAccount?: (platform: 'instagram' | 'facebook', externalId: string) => Promise<boolean>;
  permitObject?: (objectId: string, method: 'GET' | 'DELETE') => Promise<boolean>;
}

function organicPath(url: URL): { accountId: string; platform: MetaPlatform; edge: string } | { objectId: string } | null {
  if (url.origin !== 'https://graph.facebook.com') return null;
  const versionPattern = metaAds.graphVersion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = url.pathname.match(new RegExp(`^/${versionPattern}/(\\d+(?:_\\d+)?)(?:/(media|media_publish|feed|photos|videos|content_publishing_limit))?$`));
  if (!match || (match[2] && match[1]!.includes('_'))) return null;
  if (!match[2]) return { objectId: match[1]! };
  const edge = match[2];
  return {
    accountId: match[1]!,
    platform: ['feed', 'photos', 'videos'].includes(edge) ? 'facebook' : 'instagram',
    edge,
  };
}

function organicQueryAllowed(url: URL, method: string, edge?: string): boolean {
  if (method !== 'GET') return url.search === '';
  const keys = [...new Set(url.searchParams.keys())];
  if (keys.length !== 1 || keys[0] !== 'fields' || url.searchParams.getAll('fields').length !== 1) return false;
  const fields = new Set((url.searchParams.get('fields') ?? '').split(','));
  const allowed = edge === 'status_code' ? ['status_code'] : [
    'id', 'permalink', 'media_type', 'media_product_type', 'media_url', 'timestamp', 'caption', 'shortcode',
    'status_code', 'status', 'message', 'created_time', 'permalink_url', 'quota_usage', 'config',
  ];
  return fields.size > 0 && [...fields].every(field => allowed.includes(field));
}

async function permitsMetaObject(objectId: string, method: 'GET' | 'DELETE', options: MetaOrganicPermitOptions): Promise<boolean> {
  try {
    if (options.permitObject) return await options.permitObject(objectId, method);
    const db = options.db ?? getServiceSupabase();
    const request = createSocialConnectionRequest(db);
    const pageId = objectId.match(/^(\d+)_\d+$/)?.[1];
    if (pageId) {
      return options.permitAccount
        ? options.permitAccount('facebook', pageId)
        : permitsSocialAccount('facebook', pageId, request);
    }
    const { data, error } = await db.from('app_instagram_jobs').select('snapshot')
      .in('provider_id', [objectId, `${CONTAINER_PREFIX}${objectId}`]).limit(1).maybeSingle();
    if (error || !data) return false;
    const snapshot = record(record(data).snapshot);
    const destination = record(snapshot.destination);
    const platform = snapshot.platform;
    const externalId = destination.external_id;
    if (!['instagram', 'facebook'].includes(String(platform)) || (method === 'DELETE' && platform !== 'facebook')
      || typeof externalId !== 'string' || !/^\d+$/.test(externalId)) return false;
    return options.permitAccount
      ? options.permitAccount(platform as MetaPlatform, externalId)
      : permitsSocialAccount(platform as MetaPlatform, externalId, request);
  } catch {
    return false;
  }
}

export async function permitsMetaOrganic(url: URL, method: string, options: MetaOrganicPermitOptions = {}): Promise<boolean> {
  const normalized = method.toUpperCase();
  const enabled = options.configEnabled ?? adapterConfig.metaOrganicEnabled;
  if (!enabled || (options.env ?? process.env).APP_META_ORGANIC_ENABLED !== 'true'
    || url.username || url.password || url.hash || !['GET', 'POST', 'DELETE'].includes(normalized)) return false;
  const path = organicPath(url);
  if (!path) return false;
  if ('objectId' in path) {
    if (normalized === 'GET' && !organicQueryAllowed(url, normalized)) return false;
    if (normalized === 'DELETE' && url.search !== '') return false;
    if (!['GET', 'DELETE'].includes(normalized)) return false;
    return permitsMetaObject(path.objectId, normalized as 'GET' | 'DELETE', options);
  }
  if (path.platform === 'instagram') {
    if (path.edge === 'media' && !['GET', 'POST'].includes(normalized)) return false;
    if (path.edge === 'media_publish' && normalized !== 'POST') return false;
    if (path.edge === 'content_publishing_limit' && normalized !== 'GET') return false;
  } else if (path.edge === 'feed' ? !['GET', 'POST'].includes(normalized) : normalized !== 'POST') return false;
  if (!organicQueryAllowed(url, normalized, path.edge)) return false;
  const permitAccount = options.permitAccount ?? (async (platform: MetaPlatform, externalId: string) => {
    const db = options.db ?? getServiceSupabase();
    return permitsSocialAccount(platform, externalId, createSocialConnectionRequest(db));
  });
  try {
    return await permitAccount(path.platform, path.accountId);
  } catch {
    return false;
  }
}

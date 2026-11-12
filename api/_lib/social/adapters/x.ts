// Platform contract: docs/marketing/platforms/x.md §§1–6. Published-spec fakes only.
import { adPlatformEnabled, permitsAdPlatform } from '../../../../src/lib/isolation/adPlatforms.js';
import { createSocialConnectionRequest, permitsSocialAccount } from '../../socialConnections/index.js';
import { publicMediaUrl, readApprovedMedia, record, registryOrganicAccount, type OrganicPermit, type OrganicTransportRequest, type ReadOrganicMedia, type ResolveOrganicAccount } from './direct.js';
import { AdapterNotEnabled, type SocialAdapter, type SocialAdapterContext, type SocialPost, type SocialResult } from './types.js';

export type XTransport = (request: OrganicTransportRequest) => Promise<{ status: number; body: unknown }>;
export interface XOrganicOptions {
  enabled?: () => boolean;
  transport?: XTransport;
  resolveAccount?: ResolveOrganicAccount;
  permit?: OrganicPermit;
  readMedia?: ReadOrganicMedia;
  meter?: (ctx: SocialAdapterContext, service: 'x_post' | 'x_post_link', reference: string) => Promise<void>;
  now?: () => number;
}

class XProviderError extends Error {
  constructor(readonly unclear: boolean, message: string) {
    super(message);
    this.name = 'XProviderError';
  }
}

const API = 'https://api.x.com';
const IMAGE = 'x-image:';
const METER = 'x-meter:';
const ATTEMPT = 'x-post:';

function encode(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function validate(post: SocialPost): void {
  if (post.placement !== 'feed') throw new Error('X publishing supports feed posts only.');
  if (!post.referenceKey || post.referenceKey.length > 180) throw new Error('A durable X post reference is required.');
  if (post.caption.length > 280) throw new Error('This X adapter supports captions of at most 280 characters.');
  if (!post.caption.trim() && !post.media.length) throw new Error('An X post needs text or an approved image.');
  if (post.media.length > 1 || (post.media[0] && !['photo', 'design'].includes(post.media[0].kind))) {
    throw new Error('This X adapter supports one approved image per post; video and chunked upload are not implemented.');
  }
  publicMediaUrl(post.media[0]?.url ?? 'https://invalid.local/');
}

function mediaId(body: unknown): string {
  const id = record(record(body).data).id;
  if (typeof id !== 'string' || !/^\d+$/.test(id)) throw new XProviderError(true, 'X returned no valid media id. The uploaded media will not be recreated.');
  return id;
}

function tweetId(body: unknown): string {
  const data = record(record(body).data);
  if (typeof data.id !== 'string' || !/^\d+$/.test(data.id) || typeof data.text !== 'string') {
    throw new XProviderError(true, 'X returned no confirmed tweet. The durable request prevents another post.');
  }
  return data.id;
}

export function createXOrganicAdapter(options: XOrganicOptions = {}): SocialAdapter {
  const enabled = options.enabled ?? (() => adPlatformEnabled('x', 'organic'));
  const resolve = options.resolveAccount ?? registryOrganicAccount('x');
  const readMedia = options.readMedia ?? ((post: SocialPost, ctx: SocialAdapterContext) => readApprovedMedia(post, ctx, 5 * 1024 * 1024));
  const now = options.now ?? Date.now;
  const transport = options.transport ?? (async request => {
    const headers: Record<string, string> = { Authorization: `Bearer ${request.token}` };
    let body: BodyInit | undefined;
    if (request.body) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(request.body);
    }
    const response = await fetch(request.url, { method: request.method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(request.bytes ? 120_000 : 45_000) });
    return { status: response.status, body: await response.json().catch(() => null) };
  });

  function assertEnabled(operation: string): void {
    if (!enabled()) throw new AdapterNotEnabled('x', operation);
  }

  async function call(account: { externalId: string; token: string }, ctx: SocialAdapterContext, path: string, body: Record<string, unknown>): Promise<unknown> {
    const url = new URL(`${API}${path}`);
    const permit = options.permit ?? ((candidate: URL, method: string, externalId: string) => permitsAdPlatform(candidate, method, {
      operation: 'organic', accountExternalId: externalId,
      permitAccount: (platform, id) => permitsSocialAccount(platform, id, createSocialConnectionRequest(ctx.db!)),
    }));
    if (!await permit(url, 'POST', account.externalId)) throw new XProviderError(false, 'X egress was refused for this registered profile and reviewed path.');
    let response;
    try { response = await transport({ method: 'POST', url: url.href, token: account.token, body }); }
    catch { throw new XProviderError(true, 'X did not give a clear answer. The request will not be sent again.'); }
    const result = record(response.body);
    if (response.status >= 500 || response.status === 429 || response.body === null) throw new XProviderError(true, 'X did not confirm the request. No second post will be sent.');
    if (response.status < 200 || response.status >= 300 || (Array.isArray(result.errors) && result.errors.length > 0)) {
      throw new XProviderError(false, 'X refused this request. Review the approved post and profile access.');
    }
    return response.body;
  }

  async function checkpoint(ctx: SocialAdapterContext, id: string, status: string): Promise<void> {
    await ctx.checkpoint?.(id, status);
    ctx.providerId = id;
    ctx.providerStatus = status;
  }

  async function charge(ctx: SocialAdapterContext, service: 'x_post' | 'x_post_link', reference: string): Promise<void> {
    if (options.meter) return options.meter(ctx, service, reference);
    if (!ctx.db) throw new Error('The X wallet meter is unavailable. No post was sent.');
    const { data, error } = await ctx.db.rpc('app_meter_record', { p_service: service, p_quantity: 1, p_ref: reference, p_meta: {} });
    if (error || record(data).ok !== true) throw new Error('The X post could not be charged to the wallet. No post was sent.');
  }

  return {
    platform: 'x',
    limits: () => {
      assertEnabled('limits');
      return [{ platform: 'x', placement: 'feed', aspect_ratios: [], max_video_seconds: null, max_file_mb: 5, caption_max: 280, hashtag_max: null, links_allowed: true, rega_in_picture: true }];
    },
    prepare: async post => {
      assertEnabled('prepare');
      validate(post);
      return post;
    },
    async publish(post, ctx): Promise<SocialResult> {
      assertEnabled('publish');
      try {
        validate(post);
        const account = await resolve(ctx);
        if (ctx.providerId && !ctx.providerId.startsWith(IMAGE)) return {
          state: ctx.providerStatus === 'POSTED' ? 'confirmed' : 'unknown', externalId: ctx.providerId,
          providerStatus: ctx.providerStatus ?? undefined, detail: 'This X request has a durable checkpoint. It will not be posted again.',
        };
        let image: string | undefined;
        if (post.media.length) {
          if (ctx.providerId?.startsWith(IMAGE)) {
            if (ctx.providerStatus !== 'MEDIA_UPLOADED') throw new XProviderError(true, 'The X media upload is unconfirmed. It will not be repeated blindly.');
            image = mediaId({ data: { id: ctx.providerId.slice(IMAGE.length) } });
          } else {
            if (ctx.providerId) throw new XProviderError(true, 'An earlier X request needs reconciliation before another upload.');
            const media = await readMedia(post, ctx);
            if (!['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(media.contentType)) throw new Error('X image upload requires JPG, PNG, GIF or WEBP.');
            const id = mediaId(await call(account, ctx, '/2/media/upload', { media: encode(media.bytes), media_category: 'tweet_image' }));
            await checkpoint(ctx, `${IMAGE}${id}`, 'MEDIA_UPLOADED');
            image = id;
          }
        }
        if (!ctx.providerId?.startsWith(METER)) {
          const service = /https?:\/\/|www\./i.test(post.caption) ? 'x_post_link' : 'x_post';
          await charge(ctx, service, `x_post:${post.referenceKey}`);
          await checkpoint(ctx, `${METER}${post.referenceKey}`, 'METERED');
        }
        await checkpoint(ctx, `${ATTEMPT}${post.referenceKey}`, 'PUBLISH_ATTEMPTED');
        const body: Record<string, unknown> = { ...(post.caption ? { text: post.caption } : {}), ...(image ? { media: { media_ids: [image] } } : {}) };
        const id = tweetId(await call(account, ctx, '/2/tweets', body));
        await checkpoint(ctx, id, 'POSTED');
        const publishedAt = new Date(now()).toISOString();
        return { state: 'confirmed', externalId: id, providerStatus: 'POSTED', publishedAt, publication: { id, status: 'POSTED', postedDate: publishedAt } };
      } catch (error) {
        return {
          state: error instanceof XProviderError && !error.unclear ? 'failed' : 'unknown',
          externalId: ctx.providerId ?? undefined, providerStatus: ctx.providerStatus ?? undefined,
          detail: error instanceof Error ? error.message : 'X publishing could not be confirmed.',
        };
      }
    },
    async status(externalId, ctx) {
      assertEnabled('status');
      if (!externalId) return ctx.attempted ? { state: 'unknown', detail: 'The earlier X create needs reconciliation before any retry.' } : null;
      if (/^\d+$/.test(externalId) && ctx.providerStatus === 'POSTED') return { state: 'confirmed', externalId, providerStatus: 'POSTED', publication: { id: externalId, status: 'POSTED' } };
      // SPEC GAP: X post lookup is outside the reviewed publishing contract.
      throw new AdapterNotEnabled('x', 'status');
    },
    async cancel() {
      assertEnabled('cancel');
      // SPEC GAP: docs/marketing/platforms/x.md has no reviewed delete-post request.
      throw new AdapterNotEnabled('x', 'cancel');
    },
    async metrics() {
      assertEnabled('metrics');
      // SPEC GAP: the reviewed posting spec has no metrics endpoint for this adapter.
      throw new AdapterNotEnabled('x', 'metrics');
    },
  };
}

export const xAdapter = createXOrganicAdapter();

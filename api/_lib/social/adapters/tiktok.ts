// Platform contract: docs/marketing/platforms/tiktok.md §§2.1–2.11. Built to the published spec, not observed live.
import { adPlatformEnabled, permitsAdPlatform, tiktokAuditPassed } from '../../../../src/lib/isolation/adPlatforms.js';
import { deploymentOrigin } from '../../../../src/lib/isolation/deployment.js';
import { isTikTokMediaUrl } from '../../../../src/lib/isolation/tiktokMedia.js';
import { createSocialConnectionRequest, permitsSocialAccount } from '../../socialConnections/index.js';
import {
  createTokenThrottle, defaultOrganicTransport, positiveNumber, publicMediaUrl, readApprovedMedia, record,
  registryOrganicAccount, requiredText, safeId,
  type OrganicPermit, type OrganicTransport, type ReadOrganicMedia, type ResolveOrganicAccount,
} from './direct.js';
import { AdapterNotEnabled, type SocialAdapter, type SocialAdapterContext, type SocialPost, type SocialResult } from './types.js';

export type TikTokPrivacy = 'PUBLIC_TO_EVERYONE' | 'FOLLOWER_OF_CREATOR' | 'MUTUAL_FOLLOW_FRIENDS' | 'SELF_ONLY';
export interface TikTokCreatorInfo {
  creatorUsername: string;
  creatorNickname: string;
  privacyLevelOptions: TikTokPrivacy[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  maxVideoPostDurationSec: number;
}

export interface TikTokOrganicAdapter extends SocialAdapter {
  platform: 'tiktok';
  creatorInfo(ctx: SocialAdapterContext): Promise<TikTokCreatorInfo>;
}

export interface TikTokOrganicOptions {
  enabled?: () => boolean;
  auditPassed?: () => boolean;
  transport?: OrganicTransport;
  resolveAccount?: ResolveOrganicAccount;
  permit?: OrganicPermit;
  readMedia?: ReadOrganicMedia;
  recentPostingAccounts?: (ctx: SocialAdapterContext) => Promise<string[]>;
  throttle?: (token: string, endpoint: 'creator' | 'init' | 'status') => Promise<void>;
  now?: () => number;
  /** This deployment's address, whose /api/tiktok-media/ TikTok verified (TT-D2); APP_ORIGIN by default. */
  mediaOrigin?: () => string | null;
}

class TikTokProviderError extends Error {
  constructor(readonly unclear: boolean, message: string) {
    super(message);
    this.name = 'TikTokProviderError';
  }
}

const creatorThrottle = createTokenThrottle(3_000);
const initThrottle = createTokenThrottle(10_000);
const statusThrottle = createTokenThrottle(2_000);
const privacyValues: TikTokPrivacy[] = ['PUBLIC_TO_EVERYONE', 'FOLLOWER_OF_CREATOR', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'];

async function defaultRecentPostingAccounts(ctx: SocialAdapterContext, now: number): Promise<string[]> {
  if (!ctx.db) throw new Error('The TikTok posting-user limit cannot be checked without the publishing registry.');
  const { data, error } = await ctx.db.from('app_instagram_jobs').select('snapshot')
    .eq('snapshot->>platform', 'tiktok')
    .gte('create_attempted_at', new Date(now - 86_400_000).toISOString())
    .not('create_attempted_at', 'is', null).limit(5000);
  if (error) throw new Error('The TikTok posting-user limit could not be checked.');
  return (data ?? []).map(row => record(record(row).snapshot).destination)
    .map(destination => record(destination).external_id)
    .filter((id): id is string => typeof id === 'string');
}

function parseCreator(body: Record<string, unknown>): TikTokCreatorInfo {
  const data = record(body.data);
  const values = data.privacy_level_options;
  if (!Array.isArray(values) || !values.length || values.some(value => typeof value !== 'string' || !privacyValues.includes(value as TikTokPrivacy))) {
    throw new Error('TikTok returned no usable creator privacy options. Posting is stopped.');
  }
  const maxDuration = positiveNumber(data.max_video_post_duration_sec, 'TikTok creator video duration limit', 600);
  for (const key of ['comment_disabled', 'duet_disabled', 'stitch_disabled']) {
    if (typeof data[key] !== 'boolean') throw new Error('TikTok creator interaction settings are incomplete. Posting is stopped.');
  }
  return {
    creatorUsername: requiredText(data.creator_username, 'TikTok creator username', 200),
    creatorNickname: requiredText(data.creator_nickname, 'TikTok creator nickname', 200),
    privacyLevelOptions: [...new Set(values as TikTokPrivacy[])],
    commentDisabled: data.comment_disabled as boolean,
    duetDisabled: data.duet_disabled as boolean,
    stitchDisabled: data.stitch_disabled as boolean,
    maxVideoPostDurationSec: maxDuration,
  };
}

function booleanField(data: Record<string, unknown>, key: string): boolean {
  if (data[key] !== undefined && typeof data[key] !== 'boolean') throw new Error(`${key} must be a boolean.`);
  return data[key] === true;
}

function postInfo(post: SocialPost, creator: TikTokCreatorInfo, audited: boolean): Record<string, unknown> {
  if (post.caption.length > 2200) throw new Error('TikTok captions cannot exceed 2200 UTF-16 characters.');
  const data = post.data ?? {};
  const disclosed = booleanField(data, 'commercial_content');
  const organic = booleanField(data, 'brand_organic_toggle');
  const branded = booleanField(data, 'brand_content_toggle');
  if (!disclosed && (organic || branded)) throw new Error('Turn on commercial-content disclosure before choosing a commercial content type.');
  if (disclosed && !organic && !branded) throw new Error('Choose Your brand or Branded content before publishing commercial content.');
  if (!audited && branded) throw new Error('Branded content cannot be published while TikTok audit approval is pending.');
  const privacy = data.privacy_level;
  if (typeof privacy !== 'string' || !creator.privacyLevelOptions.includes(privacy as TikTokPrivacy)) throw new Error('Choose a privacy option returned by TikTok for this creator.');
  if (!audited && privacy !== 'SELF_ONLY') throw new Error('Choose Only me while TikTok audit approval is pending.');
  if (privacy === 'SELF_ONLY' && branded) throw new Error('Branded content cannot be private. Choose a non-private audience or remove Branded content.');
  if (privacy === 'FOLLOWER_OF_CREATOR' && branded) throw new Error('Branded content needs an Everyone or Mutual friends audience.');
  const duration = positiveNumber(data.video_duration_seconds, 'Approved video duration', 600);
  if (duration > creator.maxVideoPostDurationSec) throw new Error('This video exceeds the creator’s TikTok duration limit.');
  const cover = data.video_cover_timestamp_ms;
  if (cover !== undefined && (!Number.isSafeInteger(cover) || Number(cover) < 0 || Number(cover) > 2_147_483_647)) throw new Error('TikTok video cover timestamp is invalid.');
  return {
    title: post.caption,
    privacy_level: privacy,
    disable_duet: creator.duetDisabled || !booleanField(data, 'allow_duet'),
    disable_comment: creator.commentDisabled || !booleanField(data, 'allow_comment'),
    disable_stitch: creator.stitchDisabled || !booleanField(data, 'allow_stitch'),
    ...(cover !== undefined ? { video_cover_timestamp_ms: cover } : {}),
    brand_content_toggle: branded,
    brand_organic_toggle: organic,
    ...(data.is_aigc !== undefined ? { is_aigc: booleanField(data, 'is_aigc') } : {}),
  };
}

function publishId(body: Record<string, unknown>): string {
  return safeId(record(body.data).publish_id, 'TikTok publish id', 64);
}

export function createTikTokOrganicAdapter(options: TikTokOrganicOptions = {}): TikTokOrganicAdapter {
  const transport = options.transport ?? defaultOrganicTransport;
  const resolve = options.resolveAccount ?? registryOrganicAccount('tiktok');
  const enabled = options.enabled ?? (() => adPlatformEnabled('tiktok', 'organic'));
  const audited = options.auditPassed ?? (() => tiktokAuditPassed());
  const readMedia = options.readMedia ?? ((post: SocialPost, ctx: SocialAdapterContext) => readApprovedMedia(post, ctx, 64 * 1024 * 1024));
  const now = options.now ?? Date.now;
  const mediaOrigin = options.mediaOrigin ?? deploymentOrigin;
  const throttle = options.throttle ?? (async (token, endpoint) => {
    await (endpoint === 'creator' ? creatorThrottle : endpoint === 'init' ? initThrottle : statusThrottle)(token);
  });

  function assertEnabled(operation: string): void {
    if (!enabled()) throw new AdapterNotEnabled('tiktok', operation);
  }

  async function call(account: { externalId: string; token: string }, ctx: SocialAdapterContext, endpoint: 'creator' | 'init' | 'status', body?: Record<string, unknown>) {
    const path = endpoint === 'creator' ? '/v2/post/publish/creator_info/query/'
      : endpoint === 'init' ? '/v2/post/publish/video/init/' : '/v2/post/publish/status/fetch/';
    const url = new URL(`https://open.tiktokapis.com${path}`);
    const permit = options.permit ?? ((candidate: URL, method: string, externalId: string) => permitsAdPlatform(candidate, method, {
      operation: 'organic', accountExternalId: externalId,
      permitAccount: (platform, id) => permitsSocialAccount(platform, id, createSocialConnectionRequest(ctx.db!)),
    }));
    if (!await permit(url, 'POST', account.externalId)) throw new TikTokProviderError(false, 'TikTok egress was refused for this registered creator and reviewed path.');
    await throttle(account.token, endpoint);
    let response;
    try { response = await transport({ method: 'POST', url: url.href, token: account.token, ...(body ? { body } : {}) }); }
    catch { throw new TikTokProviderError(true, 'TikTok did not give a clear answer. The same publish request will not be created again.'); }
    const result = record(response.body);
    const code = record(result.error).code;
    if (response.status >= 500 || response.status === 429 || response.body === null || ['internal_error', 'rate_limit_exceeded'].includes(String(code))) {
      throw new TikTokProviderError(true, 'TikTok did not confirm the outcome. No second create will be sent.');
    }
    if (response.status < 200 || response.status >= 300 || code !== 'ok') {
      throw new TikTokProviderError(false, `TikTok refused this ${endpoint === 'creator' ? 'creator information' : 'publishing'} request.`);
    }
    return result;
  }

  async function creatorInfo(ctx: SocialAdapterContext): Promise<TikTokCreatorInfo> {
    assertEnabled('creatorInfo');
    const account = await resolve(ctx);
    const creator = parseCreator(await call(account, ctx, 'creator'));
    if (!audited() && (creator.privacyLevelOptions.includes('PUBLIC_TO_EVERYONE') || !creator.privacyLevelOptions.includes('FOLLOWER_OF_CREATOR'))) {
      throw new Error('TikTok audit approval is pending and this creator is not private. Posting is stopped.');
    }
    return creator;
  }

  async function validate(post: SocialPost, ctx: SocialAdapterContext) {
    if (post.placement !== 'feed' || post.media.length !== 1 || post.media[0]?.kind !== 'video') throw new Error('TikTok Direct Post requires exactly one approved feed video.');
    // TikTok pulls the video only from a domain or URL prefix it verified as ours (TT-D2): a storage address would fail there.
    if ((post.data?.source ?? 'PULL_FROM_URL') === 'PULL_FROM_URL' && !isTikTokMediaUrl(post.media[0]?.url, mediaOrigin())) {
      throw new Error('TikTok downloads the video only from Wassel\'s own verified address (/api/tiktok-media/). Nothing was sent.');
    }
    const account = await resolve(ctx);
    const creator = await creatorInfo(ctx);
    if (!audited()) {
      const recent = options.recentPostingAccounts ?? (context => defaultRecentPostingAccounts(context, now()));
      const accounts = new Set([...(await recent(ctx)), account.externalId]);
      if (accounts.size > 5) throw new Error('TikTok allows at most 5 distinct posting users in 24 hours before audit approval. Try again later.');
    }
    return { account, info: postInfo(post, creator, audited()) };
  }

  async function checkpoint(ctx: SocialAdapterContext, id: string, status: string): Promise<void> {
    await ctx.checkpoint?.(id, status);
    ctx.providerId = id;
    ctx.providerStatus = status;
  }

  async function upload(account: { externalId: string; token: string }, ctx: SocialAdapterContext, rawUrl: unknown, bytes: Uint8Array, contentType: string): Promise<void> {
    const uploadUrl = new URL(publicMediaUrl(rawUrl));
    if (uploadUrl.href.length > 256 || !uploadUrl.searchParams.get('upload_id') || !uploadUrl.searchParams.get('upload_token')) throw new Error('TikTok returned an invalid upload URL.');
    const permit = options.permit ?? ((candidate: URL, method: string, externalId: string) => permitsAdPlatform(candidate, method, {
      operation: 'organic', accountExternalId: externalId,
      permitAccount: (platform, id) => permitsSocialAccount(platform, id, createSocialConnectionRequest(ctx.db!)),
    }));
    if (!await permit(uploadUrl, 'PUT', account.externalId)) throw new TikTokProviderError(true, 'TikTok upload egress was refused. The initialized post will not be recreated.');
    let response;
    try {
      response = await transport({
        method: 'PUT', url: uploadUrl.href, token: account.token, bytes, contentType,
        contentRange: `bytes 0-${bytes.byteLength - 1}/${bytes.byteLength}`,
      });
    } catch { throw new TikTokProviderError(true, 'TikTok upload outcome is unclear. The same initialized post will be checked, not recreated.'); }
    if (response.status < 200 || response.status >= 300) throw new TikTokProviderError(true, 'TikTok did not confirm the upload. The same initialized post will be checked, not recreated.');
  }

  async function readStatus(id: string, ctx: SocialAdapterContext): Promise<SocialResult> {
    const account = await resolve(ctx);
    const body = await call(account, ctx, 'status', { publish_id: safeId(id, 'TikTok publish id', 64) });
    const data = record(body.data);
    const providerStatus = requiredText(data.status, 'TikTok publication status', 40);
    if (providerStatus === 'PUBLISH_COMPLETE') return {
      state: 'confirmed', externalId: id, providerStatus, publishedAt: new Date(now()).toISOString(),
      publication: { id, status: 'POSTED', postedDate: new Date(now()).toISOString() },
    };
    if (providerStatus === 'FAILED') return {
      state: 'failed', externalId: id, providerStatus,
      detail: typeof data.fail_reason === 'string' ? `TikTok could not publish this video (${data.fail_reason}).` : 'TikTok could not publish this video.',
    };
    if (['PROCESSING_UPLOAD', 'PROCESSING_DOWNLOAD', 'SEND_TO_USER_INBOX'].includes(providerStatus)) return {
      state: 'pending', externalId: id, providerStatus, detail: 'TikTok is still processing this video. Processing can take several minutes.',
    };
    return { state: 'unknown', externalId: id, providerStatus, detail: 'TikTok returned an unrecognized publication state. No new post will be created.' };
  }

  return {
    platform: 'tiktok',
    limits: () => {
      assertEnabled('limits');
      return [{ platform: 'tiktok', placement: 'feed', aspect_ratios: [], max_video_seconds: 600, max_file_mb: 4096, caption_max: 2200, hashtag_max: null, links_allowed: false, rega_in_picture: true }];
    },
    creatorInfo,
    prepare: async (post, ctx) => {
      assertEnabled('prepare');
      await validate(post, ctx);
      return post;
    },
    async publish(post, ctx): Promise<SocialResult> {
      assertEnabled('publish');
      if (ctx.providerId) return { state: 'unknown', externalId: ctx.providerId, providerStatus: ctx.providerStatus ?? undefined, detail: 'This TikTok request already has a durable checkpoint. Check its status; it will not be created again.' };
      let id: string | undefined;
      try {
        const { account, info } = await validate(post, ctx);
        const source = post.data?.source ?? 'PULL_FROM_URL';
        if (source !== 'PULL_FROM_URL' && source !== 'FILE_UPLOAD') throw new Error('TikTok source must be PULL_FROM_URL or FILE_UPLOAD.');
        let media: { bytes: Uint8Array; contentType: string } | undefined;
        if (source === 'FILE_UPLOAD') {
          media = await readMedia(post, ctx);
          if (!['video/mp4', 'video/quicktime', 'video/webm'].includes(media.contentType)) throw new Error('TikTok uploads require MP4, MOV or WebM video.');
          if (media.bytes.byteLength < 1 || media.bytes.byteLength > 64 * 1024 * 1024) throw new Error('This implementation accepts one TikTok upload chunk of at most 64 MB. Larger multi-chunk uploads are refused.');
          // SPEC GAP: the reviewed chunk-count formula conflicts with its remainder/final-chunk rules; multi-chunk upload is refused.
        }
        const body = await call(account, ctx, 'init', {
          post_info: info,
          source_info: source === 'PULL_FROM_URL'
            ? { source, video_url: publicMediaUrl(post.media[0]?.url) }
            : { source, video_size: media!.bytes.byteLength, chunk_size: media!.bytes.byteLength, total_chunk_count: 1 },
        });
        id = publishId(body);
        await checkpoint(ctx, id, media ? 'UPLOAD_ATTEMPTED' : 'INITIATED');
        if (media) {
          await upload(account, ctx, record(body.data).upload_url, media.bytes, media.contentType);
          await checkpoint(ctx, id, 'UPLOADED');
        }
        return await readStatus(id, ctx);
      } catch (error) {
        return {
          state: error instanceof TikTokProviderError && !error.unclear ? 'failed' : 'unknown',
          ...(id ? { externalId: id, providerStatus: ctx.providerStatus ?? 'INITIATED' } : {}),
          detail: error instanceof Error ? error.message : 'TikTok publishing could not be confirmed.',
        };
      }
    },
    async status(externalId, ctx) {
      assertEnabled('status');
      if (!externalId) return ctx.attempted ? { state: 'unknown', detail: 'The earlier TikTok init has no confirmed publish id. Reconcile it before any retry.' } : null;
      try { return await readStatus(externalId, ctx); }
      catch (error) {
        return { state: 'unknown', externalId, providerStatus: ctx.providerStatus ?? undefined, detail: error instanceof Error ? error.message : 'TikTok status is unavailable. No new post will be created.' };
      }
    },
    async cancel() {
      assertEnabled('cancel');
      // SPEC GAP: docs/marketing/platforms/tiktok.md §2 contains no Direct Post delete endpoint.
      throw new AdapterNotEnabled('tiktok', 'cancel');
    },
    async metrics() {
      assertEnabled('metrics');
      // SPEC GAP: the reviewed Login Kit spec contains no post-insights endpoint.
      throw new AdapterNotEnabled('tiktok', 'metrics');
    },
  };
}

export const tiktokAdapter = createTikTokOrganicAdapter();

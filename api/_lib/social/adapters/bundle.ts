// Platform contracts: docs/marketing/platforms/meta.md (Instagram), tiktok.md and snapchat.md.
// This adapter only wraps the existing reviewed bundle.social provider; it adds no routes or fields.
import { buildPlatformData, type PlatformUpload } from '../../marketing/bundleSocial.js';
import * as liveProvider from '../../instagram/provider.js';
import { CAPTION_MAX, HASHTAG_MAX, PLACEMENT_SPECS } from '../../../../src/lib/marketingOS/platformRules.js';
import type {
  SocialAdapter, SocialAdapterContext, SocialChannel, SocialPost, SocialPublication,
  SocialPublishRequirements, SocialResult,
} from './types.js';

export type BundlePlatform = liveProvider.SocialPlatform;
export type BundleProvider = Pick<typeof liveProvider,
  'upload' | 'create' | 'findPost' | 'getPost' | 'remove' | 'postAnalytics' | 'getTeam' | 'verifyTeam' | 'channelOf'>;

export const PERMALINK_HOSTS: Record<string, string[]> = {
  INSTAGRAM: ['instagram.com', 'www.instagram.com'],
  FACEBOOK: ['facebook.com', 'www.facebook.com', 'm.facebook.com'],
  TIKTOK: ['tiktok.com', 'www.tiktok.com', 'vm.tiktok.com'],
  SNAPCHAT: ['snapchat.com', 'www.snapchat.com', 'story.snapchat.com'],
  LINKEDIN: ['linkedin.com', 'www.linkedin.com'],
  TWITTER: ['x.com', 'twitter.com', 'www.x.com', 'www.twitter.com'],
};

/** bundle's own words for why a post failed on a platform, if it gave any. */
export function bundleErrorText(post: Pick<liveProvider.ProviderPost, 'errors' | 'errorsVerbose'>, type: string): string | null {
  const verbose = post.errorsVerbose?.[type];
  for (const value of [verbose?.userFacingMessage, post.errors?.[type], verbose?.errorMessage]) {
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 500);
  }
  return null;
}

function checkChannel(ctx: SocialAdapterContext, platform: BundlePlatform): liveProvider.Channel {
  const channel = ctx.channel;
  if (!channel || channel.platform !== platform) throw new Error('The adapter and destination platform do not match.');
  return { ...channel, platform };
}

async function resolveChannel(api: BundleProvider, platform: BundlePlatform, ctx: SocialAdapterContext): Promise<liveProvider.Channel> {
  if (ctx.channel) return checkChannel(ctx, platform);
  const team = await api.getTeam();
  if (!api.verifyTeam(team, platform)) throw new Error(`The company's ${platform} account needs reconnection.`);
  const current = api.channelOf(team, platform)!;
  const pinned = ctx.destination;
  const moved = pinned
    ? pinned.bundle_account_id !== current.accountId || (pinned.external_id != null && pinned.external_id !== current.externalId)
    : platform !== 'instagram';
  if (moved && !ctx.attempted && !ctx.providerId && !ctx.cancelling) {
    throw new Error(pinned
      ? `The company's ${platform} account changed after this post was queued${pinned.handle ? ` for @${pinned.handle}` : ''}. Schedule it again for the account connected now, or cancel it.`
      : 'This post was queued before the app recorded which account it goes to. Schedule it again.');
  }
  const channel: SocialChannel = pinned
    ? {
        ...current,
        accountId: pinned.bundle_account_id ?? current.accountId,
        externalId: pinned.external_id ?? current.externalId,
        handle: pinned.handle ?? current.handle,
      }
    : current;
  ctx.channel = channel;
  return { ...channel, platform };
}

function permalinkOf(post: liveProvider.ProviderPost, type: string): string | undefined {
  const data = post.externalData?.[type];
  for (const key of ['permalink', 'postUrl', 'url', 'externalLink', 'link', 'shareUrl']) {
    if (typeof data?.[key] !== 'string') continue;
    try {
      const candidate = new URL(data[key] as string);
      if (candidate.protocol === 'https:' && (PERMALINK_HOSTS[type] ?? []).includes(candidate.hostname)) return candidate.href;
    } catch { /* not a permalink */ }
  }
  return undefined;
}

function resultOf(post: liveProvider.ProviderPost, channel: liveProvider.Channel): SocialResult {
  const publication: SocialPublication = {
    id: post.id, status: post.status, postedDate: post.postedDate, postDate: post.postDate, externalData: post.externalData,
  };
  const publishedAt = post.postedDate && Number.isFinite(Date.parse(post.postedDate)) ? post.postedDate : null;
  const state = post.status === 'POSTED'
    ? publishedAt ? 'confirmed' : 'unknown'
    : ['SCHEDULED', 'PROCESSING', 'RETRYING'].includes(post.status) ? 'pending' : 'failed';
  const url = state === 'confirmed' ? permalinkOf(post, channel.type) : undefined;
  return {
    state, externalId: post.id, providerStatus: post.status, publishedAt, publication,
    ...(url ? { url } : {}),
    ...(state === 'unknown' ? { detail: 'The platform confirmed the post; its publication timestamp is still unavailable.' } : {}),
    ...(state === 'failed' ? { detail: bundleErrorText(post, channel.type) ?? 'Publishing requires attention. Review the provider schedule before retrying.' } : {}),
  };
}

function limits(platform: BundlePlatform): SocialPublishRequirements[] {
  return PLACEMENT_SPECS.filter((spec) => spec.platform === platform && spec.target_kind === 'organic').map((spec) => ({
    platform,
    placement: spec.placement_type,
    aspect_ratios: [...spec.aspects],
    max_video_seconds: platform === 'instagram' ? spec.placement_type === 'story' ? 60 : 900 : platform === 'tiktok' ? 600 : 60,
    max_file_mb: null,
    caption_max: CAPTION_MAX[platform] ?? 0,
    hashtag_max: HASHTAG_MAX[platform] ?? null,
    links_allowed: false,
    rega_in_picture: true,
  }));
}

export function createBundleAdapter(platform: BundlePlatform, api: BundleProvider = liveProvider): SocialAdapter {
  const prepare = async (post: SocialPost, ctx: SocialAdapterContext): Promise<SocialPost> => {
    const channel = await resolveChannel(api, platform, ctx);
    const uploads: PlatformUpload[] = [];
    for (const media of post.media) uploads.push({ id: await api.upload(media.url), kind: media.kind });
    const built = buildPlatformData(platform, { text: post.caption, uploads, placement: post.placement, placementKey: post.placementKey ?? null });
    if (!built) throw new Error('The platform requires approved media.');
    if (built.socialAccountType !== channel.type) throw new Error('A post goes to exactly one connected platform.');
    return { ...post, data: built.data };
  };
  return {
    platform,
    limits: () => limits(platform),
    prepare,
    async publish(post: SocialPost, ctx: SocialAdapterContext): Promise<SocialResult> {
      try {
        const channel = await resolveChannel(api, platform, ctx);
        const ready = post.data ? post : await prepare(post, ctx);
        const created = await api.create(ready.referenceKey, ready.scheduledAt, ready.data!, channel);
        return resultOf(created, channel);
      } catch (error) {
        return { state: 'unknown', detail: error instanceof Error ? error.message : 'Publishing could not be completed.' };
      }
    },
    async status(externalId: string | null, ctx: SocialAdapterContext): Promise<SocialResult | null> {
      const channel = await resolveChannel(api, platform, ctx);
      const post = externalId
        ? await api.getPost(externalId, ctx.referenceKey, channel)
        : await api.findPost(ctx.referenceKey, channel);
      return post ? resultOf(post, channel) : null;
    },
    async cancel(externalId: string, ctx: SocialAdapterContext): Promise<void> {
      await resolveChannel(api, platform, ctx);
      await api.remove(externalId);
    },
    async metrics(externalId: string, ctx: SocialAdapterContext): Promise<unknown> {
      const channel = await resolveChannel(api, platform, ctx);
      return api.postAnalytics(externalId, channel.type);
    },
  };
}

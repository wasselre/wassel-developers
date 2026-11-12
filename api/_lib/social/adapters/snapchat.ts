// Platform contract: docs/marketing/platforms/snapchat.md §§2.1–2.5. Built to the published spec, not observed live.
import { createCipheriv, randomBytes } from 'node:crypto';
import { adPlatformEnabled, permitsAdPlatform, snapchatAllowlisted } from '../../../../src/lib/isolation/adPlatforms.js';
import { createSocialConnectionRequest, permitsSocialAccount } from '../../socialConnections/index.js';
import {
  defaultOrganicTransport, positiveNumber, readApprovedMedia, record, registryOrganicAccount,
  requiredText, safeId,
  type OrganicPermit, type OrganicTransport, type ReadOrganicMedia, type ResolveOrganicAccount,
} from './direct.js';
import { AdapterNotEnabled, type SocialAdapter, type SocialAdapterContext, type SocialPost, type SocialResult } from './types.js';

export interface SnapchatOrganicOptions {
  enabled?: () => boolean;
  allowlisted?: () => boolean;
  transport?: OrganicTransport;
  resolveAccount?: ResolveOrganicAccount;
  permit?: OrganicPermit;
  readMedia?: ReadOrganicMedia;
  throttle?: (token: string) => Promise<void>;
  random?: (bytes: number) => Uint8Array;
}

class SnapchatProviderError extends Error {
  constructor(readonly unclear: boolean, message: string) {
    super(message);
    this.name = 'SnapchatProviderError';
  }
}

export function createSnapchatOrganicThrottle(now: () => number = Date.now, sleep: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms))): (token: string) => Promise<void> {
  let nextApp = 0;
  const nextToken = new Map<string, number>();
  return async token => {
    const current = now();
    const start = Math.max(current, nextApp, nextToken.get(token) ?? 0);
    nextApp = start + 50;
    nextToken.set(token, start + 100);
    if (start > current) await sleep(start - current);
  };
}

const sharedThrottle = createSnapchatOrganicThrottle();
const overlayPattern = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}\p{P}\s]*$/u;
const MAX_MEDIA_BYTES = 1024 * 1024 * 1024;
const PART_BYTES = 32 * 1024 * 1024;

function optionalLink(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') throw new Error('Snapchat links must be absolute HTTP or HTTPS URLs.');
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Snapchat links must be absolute HTTP or HTTPS URLs without credentials.');
  return url.href;
}

function overlayText(value: unknown, label: string, maximum: number): string {
  const text = requiredText(value, label, maximum);
  if (!overlayPattern.test(text)) throw new Error(`${label} supports Latin, Greek or Cyrillic letters, digits, punctuation and whitespace only. Arabic and emoji cannot be used in this overlay.`);
  return text;
}

function placement(value: unknown): { center_x: number; center_y: number } | undefined {
  if (value === undefined) return undefined;
  const item = record(value);
  const x = Number(item.center_x);
  const y = Number(item.center_y);
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) throw new Error('Snapchat link sticker placement must use coordinates between 0 and 1.');
  return { center_x: x, center_y: y };
}

function overlays(data: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const link = optionalLink(data.link);
  if (link) result.link = link;
  const captions = data.captions;
  if (captions !== undefined) {
    if (!Array.isArray(captions) || captions.length !== 1) throw new Error('Snapchat accepts exactly one caption overlay.');
    const caption = record(captions[0]);
    const centerY = Number(caption.center_y);
    if (!Number.isFinite(centerY) || centerY < 0 || centerY > 1) throw new Error('Snapchat caption center_y must be between 0 and 1.');
    result.captions = [{ text: overlayText(caption.text, 'Snapchat caption overlay', 250), center_y: centerY }];
  }
  const stickerText = data.link_sticker_text;
  const stickerPlacement = placement(data.link_sticker_placement);
  if (stickerText !== undefined || stickerPlacement !== undefined) {
    if (!link) throw new Error('A Snapchat link sticker requires a link.');
    if (stickerText === undefined || !stickerPlacement) throw new Error('A Snapchat link sticker requires both overlay text and placement.');
    result.link_sticker_text = overlayText(stickerText, 'Snapchat link sticker', 40);
    result.link_sticker_placement = stickerPlacement;
  }
  return result;
}

function responseBody(response: { status: number; body: unknown }): Record<string, unknown> {
  if (response.body === null || response.status >= 500 || response.status === 429) throw new SnapchatProviderError(true, 'Snapchat did not confirm the outcome. No second create will be sent.');
  const body = record(response.body);
  const status = typeof body.request_status === 'string' ? body.request_status.toUpperCase() : '';
  const error = typeof body.error_code === 'string' ? body.error_code.toUpperCase() : '';
  if (error === 'MEDIA_POSTING_ALREADY_IN_PROGRESS') throw new SnapchatProviderError(true, 'Snapchat is already posting this media. It will not be posted twice.');
  if (response.status < 200 || response.status >= 300 || status !== 'SUCCESS') throw new SnapchatProviderError(false, 'Snapchat refused this publishing request. Review the media, profile permission and overlay.');
  return body;
}

function uploadPath(profileId: string, mediaId: string): string {
  return `/us/v1/public_profiles/${profileId}/media/${mediaId}/multipart-upload`;
}

function checkedUploadPath(value: unknown, expected: string): string {
  if (value !== expected) throw new SnapchatProviderError(true, 'Snapchat returned an unexpected media upload path. Reconcile this media before any retry.');
  return expected;
}

function publicationBody(post: SocialPost, mediaId: string): Record<string, unknown> {
  const data = post.data ?? {};
  const result: Record<string, unknown> = { media_id: mediaId, ...overlays(data) };
  if (post.placement === 'feed') {
    // SPEC GAP: only en_US is documented; ar_SA acceptance is NOT IN DOCS in §2.5.
    if (data.locale !== 'en_US') throw new Error('Snapchat Spotlight currently supports the documented en_US locale only.');
    result.locale = 'en_US';
    if (data.description !== undefined) result.description = requiredText(data.description, 'Snapchat Spotlight description', 160);
  } else if (data.customized_ttl !== undefined) {
    const ttl = record(data.customized_ttl).ttl;
    if (!['ONE_DAY', 'TWO_DAYS', 'THREE_DAYS', 'ONE_WEEK'].includes(String(ttl))) throw new Error('Snapchat Story TTL is invalid.');
    result.customized_ttl = { ttl };
  }
  if ((result.link || result.captions) && data.aspect_ratio !== '9:16') throw new Error('Snapchat links and caption overlays require 9:16 video.');
  return result;
}

export function createSnapchatOrganicAdapter(options: SnapchatOrganicOptions = {}): SocialAdapter {
  const transport = options.transport ?? defaultOrganicTransport;
  const resolve = options.resolveAccount ?? registryOrganicAccount('snapchat');
  const enabled = options.enabled ?? (() => adPlatformEnabled('snapchat', 'organic'));
  const allowlisted = options.allowlisted ?? (() => snapchatAllowlisted());
  const throttle = options.throttle ?? sharedThrottle;
  const readMedia = options.readMedia ?? ((post: SocialPost, ctx: SocialAdapterContext) => readApprovedMedia(post, ctx, MAX_MEDIA_BYTES));
  const random = options.random ?? randomBytes;

  function assertEnabled(operation: string): void {
    if (!enabled() || !allowlisted()) throw new AdapterNotEnabled('snapchat', operation);
  }

  async function call(account: { externalId: string; token: string }, ctx: SocialAdapterContext, path: string, value: { body?: Record<string, unknown>; form?: FormData }) {
    const url = new URL(`https://businessapi.snapchat.com${path}`);
    const permit = options.permit ?? ((candidate: URL, method: string, externalId: string) => permitsAdPlatform(candidate, method, {
      operation: 'organic', accountExternalId: externalId,
      permitAccount: (platform, id) => permitsSocialAccount(platform, id, createSocialConnectionRequest(ctx.db!)),
    }));
    if (!await permit(url, 'POST', account.externalId)) throw new SnapchatProviderError(false, 'Snapchat egress was refused for this registered Public Profile and reviewed path.');
    await throttle(account.token);
    let response;
    try { response = await transport({ method: 'POST', url: url.href, token: account.token, ...value }); }
    catch { throw new SnapchatProviderError(true, 'Snapchat did not give a clear answer. The same request will not be created again.'); }
    return responseBody(response);
  }

  async function checkpoint(ctx: SocialAdapterContext, id: string, status: string): Promise<void> {
    await ctx.checkpoint?.(id, status);
    ctx.providerId = id;
    ctx.providerStatus = status;
  }

  async function publishStoryOrSpotlight(post: SocialPost, ctx: SocialAdapterContext, account: { externalId: string; token: string }, mediaId: string): Promise<SocialResult> {
    const kind = post.placement === 'story' ? 'stories' : 'spotlights';
    // A Story has no provider object id. The durable local reference is a handoff marker, not a Story id.
    await checkpoint(ctx, post.placement === 'story' ? ctx.referenceKey : mediaId, 'PUBLISH_ATTEMPTED');
    const body = await call(account, ctx, `/v1/public_profiles/${account.externalId}/${kind}`, { body: publicationBody(post, mediaId) });
    if (post.placement === 'story') return { state: 'confirmed', providerStatus: 'SUCCESS', detail: 'Snapchat accepted the Story; its documented response has no Story object id.' };
    const externalId = safeId(body.spotlight_id, 'Snapchat Spotlight id', 256);
    await checkpoint(ctx, externalId, 'SUCCESS');
    return { state: 'confirmed', externalId, providerStatus: 'SUCCESS' };
  }

  return {
    platform: 'snapchat',
    limits: () => {
      assertEnabled('limits');
      return [
        { platform: 'snapchat', placement: 'story', aspect_ratios: [], max_video_seconds: 300, max_file_mb: 1024, caption_max: 250, hashtag_max: null, links_allowed: true, rega_in_picture: true },
        { platform: 'snapchat', placement: 'feed', aspect_ratios: [], max_video_seconds: 300, max_file_mb: 1024, caption_max: 160, hashtag_max: null, links_allowed: true, rega_in_picture: true },
      ];
    },
    prepare: async post => {
      assertEnabled('prepare');
      if (post.media.length !== 1 || post.media[0]?.kind !== 'video') throw new Error('Snapchat Public Profile publishing requires one approved MP4 video.');
      positiveNumber(post.data?.video_duration_seconds, 'Approved video duration', 300);
      publicationBody(post, 'pending-media');
      return post;
    },
    async publish(post, ctx): Promise<SocialResult> {
      assertEnabled('publish');
      if (ctx.providerId) return { state: 'unknown', externalId: ctx.providerId, providerStatus: ctx.providerStatus ?? undefined, detail: 'This Snapchat request has a durable checkpoint. It will not be created again; reconcile the same media.' };
      let mediaId: string | undefined;
      try {
        if (post.media.length !== 1 || post.media[0]?.kind !== 'video') throw new Error('Snapchat Public Profile publishing requires one approved MP4 video.');
        const duration = positiveNumber(post.data?.video_duration_seconds, 'Approved video duration', 300);
        if (duration < 5) throw new Error('Snapchat Stories and Spotlight videos must be at least 5 seconds long.');
        publicationBody(post, 'pending-media');
        const media = await readMedia(post, ctx);
        const contentType = post.data?.mime_type ?? media.contentType;
        if (contentType !== 'video/mp4') throw new Error('Snapchat Stories and Spotlight require MP4 video.');
        if (!media.bytes.byteLength || media.bytes.byteLength > MAX_MEDIA_BYTES) throw new Error('Snapchat Public Profile media cannot exceed 1 GB.');
        const account = await resolve(ctx);
        const key = random(32);
        const iv = random(16);
        if (key.byteLength !== 32 || iv.byteLength !== 16) throw new Error('Snapchat media encryption requires a 32-byte key and 16-byte IV.');
        const cipher = createCipheriv('aes-256-cbc', key, iv);
        const encrypted = new Uint8Array(Buffer.concat([cipher.update(media.bytes), cipher.final()]));
        const created = await call(account, ctx, `/v1/public_profiles/${account.externalId}/media`, {
          body: {
            type: 'VIDEO',
            name: requiredText(post.data?.media_name ?? `Approved video ${ctx.referenceKey}`, 'Snapchat media name', 200),
            key: Buffer.from(key).toString('base64'), iv: Buffer.from(iv).toString('base64'),
          },
        });
        mediaId = safeId(created.media_id, 'Snapchat media id');
        await checkpoint(ctx, mediaId, 'MEDIA_CREATED');
        const path = uploadPath(account.externalId, mediaId);
        checkedUploadPath(created.add_path, path);
        checkedUploadPath(created.finalize_path, path);
        const partCount = Math.ceil(encrypted.byteLength / PART_BYTES);
        if (partCount > 35) throw new Error('Snapchat encrypted media exceeds the documented 35-part upload limit.');
        await checkpoint(ctx, mediaId, 'UPLOAD_ATTEMPTED');
        for (let index = 0; index < partCount; index += 1) {
          const part = encrypted.slice(index * PART_BYTES, (index + 1) * PART_BYTES);
          const form = new FormData();
          form.append('action', 'ADD');
          form.append('file', new Blob([part.slice().buffer as ArrayBuffer], { type: 'application/octet-stream' }), 'video.enc.mp4');
          form.append('part_number', String(index + 1));
          await call(account, ctx, path, { form });
        }
        const finalize = new FormData();
        finalize.append('action', 'FINALIZE');
        await call(account, ctx, path, { form: finalize });
        await checkpoint(ctx, mediaId, 'MEDIA_UPLOADED');
        return await publishStoryOrSpotlight(post, ctx, account, mediaId);
      } catch (error) {
        return {
          state: error instanceof SnapchatProviderError && !error.unclear ? 'failed' : 'unknown',
          ...(ctx.providerId ? { externalId: ctx.providerId, providerStatus: ctx.providerStatus ?? undefined } : mediaId ? { externalId: mediaId } : {}),
          detail: error instanceof Error ? error.message : 'Snapchat publishing could not be confirmed.',
        };
      }
    },
    async status(externalId, ctx) {
      assertEnabled('status');
      if (!externalId && !ctx.attempted) return null;
      // SPEC GAP: §§2.4–2.5 document no Story/Spotlight status-read endpoint.
      throw new AdapterNotEnabled('snapchat', 'status');
    },
    async cancel() {
      assertEnabled('cancel');
      // SPEC GAP: Saved Story and Spotlight deletion were not extracted field by field; Story deletion is undocumented.
      throw new AdapterNotEnabled('snapchat', 'cancel');
    },
    async metrics() {
      assertEnabled('metrics');
      // SPEC GAP: the reviewed Public Profile API has no Story/Spotlight insights endpoint.
      throw new AdapterNotEnabled('snapchat', 'metrics');
    },
  };
}

export const snapchatAdapter = createSnapchatOrganicAdapter();

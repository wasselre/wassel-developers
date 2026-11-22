// Platform contract: docs/marketing/platforms/linkedin.md §§4–5. Built to the published spec, not observed live.
import { adPlatformEnabled, permitsAdPlatform } from '../../../../src/lib/isolation/adPlatforms.js';
import { createSocialConnectionRequest, permitsSocialAccount } from '../../socialConnections/index.js';
import {
  publicMediaUrl, readApprovedMedia, record, registryOrganicAccount,
  type OrganicAccount, type OrganicPermit, type OrganicTransportRequest, type OrganicTransportResponse,
  type ReadOrganicMedia, type ResolveOrganicAccount,
} from './direct.js';
import { AdapterNotEnabled, type SocialAdapter, type SocialAdapterContext, type SocialPost, type SocialResult } from './types.js';

export interface LinkedInTransportRequest extends Omit<OrganicTransportRequest, 'method'> {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
}

export interface LinkedInTransportResponse extends OrganicTransportResponse {
  headers?: Record<string, string>;
}

export type LinkedInTransport = (request: LinkedInTransportRequest) => Promise<LinkedInTransportResponse>;

export interface LinkedInOrganicOptions {
  enabled?: () => boolean;
  transport?: LinkedInTransport;
  resolveAccount?: ResolveOrganicAccount;
  permit?: OrganicPermit;
  readMedia?: ReadOrganicMedia;
  sleep?: (milliseconds: number) => Promise<void>;
  pollLimit?: number;
  now?: () => number;
}

export interface LinkedInComment {
  id: string;
  text: string;
  createdAt: string | null;
  from: 'member' | 'own_page' | 'other_page' | 'other';
  hasImage: boolean;
  replies: number;
}

export interface LinkedInCommentsResult {
  comments: LinkedInComment[];
  total: number | null;
  ownPageName: string | null;
}

export interface LinkedInOrganicAdapter extends SocialAdapter {
  comments(postUrn: string, ctx: SocialAdapterContext): Promise<LinkedInCommentsResult>;
}

export type LinkedInCommentsErrorReason = 'no_post_reference' | 'reconnect' | 'unclear';

export class LinkedInCommentsError extends Error {
  constructor(readonly reason: LinkedInCommentsErrorReason, message: string) {
    super(message);
    this.name = 'LinkedInCommentsError';
  }
}

class LinkedInProviderError extends Error {
  constructor(readonly unclear: boolean, message: string) {
    super(message);
    this.name = 'LinkedInProviderError';
  }
}

const IMAGE_PREFIX = 'linkedin-image:';
const ATTEMPT_PREFIX = 'linkedin-post:';
const API = 'https://api.linkedin.com';

async function defaultTransport(request: LinkedInTransportRequest): Promise<LinkedInTransportResponse> {
  const linkedInApi = request.url.startsWith(`${API}/`);
  const headers: Record<string, string> = { Authorization: `Bearer ${request.token}` };
  if (linkedInApi) {
    headers['Linkedin-Version'] = '202610';
    headers['X-Restli-Protocol-Version'] = '2.0.0';
    if (request.method === 'DELETE') headers['X-RestLi-Method'] = 'DELETE';
  }
  const init: RequestInit = { method: request.method, headers, redirect: 'manual', signal: AbortSignal.timeout(request.bytes ? 120_000 : 45_000) };
  if (request.body) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(request.body);
  } else if (request.bytes) {
    init.body = request.bytes as BodyInit;
  }
  const response = await fetch(request.url, init);
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try { body = JSON.parse(text) as unknown; } catch { body = null; }
  }
  return { status: response.status, body, headers: Object.fromEntries(response.headers.entries()) };
}

function postUrn(value: unknown): string {
  if (typeof value !== 'string' || !/^urn:li:(?:share|ugcPost):[A-Za-z0-9_-]+$/.test(value)) {
    throw new LinkedInProviderError(true, 'LinkedIn returned no valid post URN. Reconcile the existing post before any retry.');
  }
  return value;
}

function imageUrn(value: unknown): string {
  if (typeof value !== 'string' || !/^urn:li:image:[A-Za-z0-9_-]+$/.test(value)) {
    throw new LinkedInProviderError(true, 'LinkedIn returned no valid image URN. The initialized image will not be recreated.');
  }
  return value;
}

function organizationUrn(externalId: string): string {
  if (!/^\d+$/.test(externalId)) throw new Error('The LinkedIn organization id is invalid.');
  return `urn:li:organization:${externalId}`;
}

function validate(post: SocialPost): void {
  if (post.placement !== 'feed') throw new Error('LinkedIn organization publishing supports feed posts only.');
  if (post.media.length > 1 || (post.media[0] && !['photo', 'design'].includes(post.media[0].kind))) {
    throw new Error('This LinkedIn adapter supports one approved JPG, PNG or GIF image per post.');
  }
  if (!post.media.length && !post.caption.trim()) throw new Error('A LinkedIn text post needs commentary.');
  if (post.data?.alt_text !== undefined && typeof post.data.alt_text !== 'string') throw new Error('LinkedIn image alt text must be text.');
}

function imageState(ctx: SocialAdapterContext): { urn: string; status: string } | null {
  if (!ctx.providerId?.startsWith(IMAGE_PREFIX)) return null;
  return { urn: imageUrn(ctx.providerId.slice(IMAGE_PREFIX.length)), status: ctx.providerStatus ?? '' };
}

export function createLinkedInOrganicAdapter(options: LinkedInOrganicOptions = {}): LinkedInOrganicAdapter {
  const transport = options.transport ?? defaultTransport;
  const resolve = options.resolveAccount ?? registryOrganicAccount('linkedin');
  const enabled = options.enabled ?? (() => adPlatformEnabled('linkedin', 'organic'));
  const readMedia = options.readMedia ?? ((post: SocialPost, ctx: SocialAdapterContext) => readApprovedMedia(post, ctx, 20 * 1024 * 1024));
  const sleep = options.sleep ?? ((milliseconds: number) => new Promise<void>(resolveSleep => setTimeout(resolveSleep, milliseconds)));
  const pollLimit = options.pollLimit ?? 5;
  const now = options.now ?? Date.now;

  function assertEnabled(operation: string): void {
    if (!enabled()) throw new AdapterNotEnabled('linkedin', operation);
  }

  async function call(
    account: { externalId: string; token: string },
    ctx: SocialAdapterContext,
    request: Omit<LinkedInTransportRequest, 'token'>,
    behavior: { allow404?: boolean; comments?: boolean } = {},
  ): Promise<LinkedInTransportResponse> {
    const url = new URL(request.url);
    const permit = options.permit ?? ((candidate: URL, method: string, externalId: string) => permitsAdPlatform(candidate, method, {
      operation: 'organic', accountExternalId: externalId,
      permitAccount: (platform, id) => permitsSocialAccount(platform, id, createSocialConnectionRequest(ctx.db!)),
    }));
    if (!await permit(url, request.method, account.externalId)) {
      if (behavior.comments) {
        throw new LinkedInCommentsError('reconnect', 'This Page connection cannot read LinkedIn comments. Reconnect the Page with comment-reading access.');
      }
      throw new LinkedInProviderError(false, 'LinkedIn egress was refused for this registered organization and reviewed path.');
    }
    let response: LinkedInTransportResponse;
    try { response = await transport({ ...request, token: account.token }); }
    catch {
      if (behavior.comments) throw new LinkedInCommentsError('unclear', 'LinkedIn did not answer clearly. Try loading the comments again.');
      throw new LinkedInProviderError(true, 'LinkedIn did not give a clear answer. The same object will not be created again.');
    }
    if (behavior.allow404 && response.status === 404) return response;
    if (response.status >= 500 || response.status === 429) {
      if (behavior.comments) throw new LinkedInCommentsError('unclear', 'LinkedIn did not answer clearly. Try loading the comments again.');
      throw new LinkedInProviderError(true, 'LinkedIn did not confirm the outcome. No second create will be sent.');
    }
    if (response.status < 200 || response.status >= 300) {
      if (behavior.comments) {
        const reconnect = response.status === 401 || response.status === 403;
        throw new LinkedInCommentsError(reconnect ? 'reconnect' : 'unclear', reconnect
          ? 'LinkedIn would not let Wassel read these comments. Reconnect the Page with comment-reading access, then try again.'
          : 'LinkedIn did not answer clearly. Try loading the comments again.');
      }
      throw new LinkedInProviderError(false, 'LinkedIn refused this request. Review the organization access and approved content.');
    }
    return response;
  }

  function readAuthorPost(account: OrganicAccount, ctx: SocialAdapterContext, urn: string, behavior: { comments?: boolean } = {}) {
    return call(account, ctx, { method: 'GET', url: `${API}/rest/posts/${encodeURIComponent(urn)}?viewContext=AUTHOR` }, behavior);
  }

  async function checkpoint(ctx: SocialAdapterContext, id: string, status: string): Promise<void> {
    await ctx.checkpoint?.(id, status);
    ctx.providerId = id;
    ctx.providerStatus = status;
  }

  async function imageStatus(account: { externalId: string; token: string }, ctx: SocialAdapterContext, urn: string): Promise<string> {
    const response = await call(account, ctx, { method: 'GET', url: `${API}/rest/images/${encodeURIComponent(urn)}` });
    const status = record(response.body).status;
    if (typeof status !== 'string') throw new LinkedInProviderError(true, 'LinkedIn returned no image processing state.');
    return status;
  }

  async function awaitImage(account: { externalId: string; token: string }, ctx: SocialAdapterContext, urn: string): Promise<'ready' | 'pending'> {
    for (let attempt = 0; attempt < pollLimit; attempt += 1) {
      const status = await imageStatus(account, ctx, urn);
      if (status === 'AVAILABLE') {
        await checkpoint(ctx, `${IMAGE_PREFIX}${urn}`, 'IMAGE_READY');
        return 'ready';
      }
      if (status === 'PROCESSING_FAILED') throw new LinkedInProviderError(false, 'LinkedIn could not process this image. No post was created.');
      if (status === 'WAITING_UPLOAD') throw new LinkedInProviderError(true, 'LinkedIn has not confirmed the earlier image upload. It will not be repeated blindly.');
      if (status !== 'PROCESSING') throw new LinkedInProviderError(true, 'LinkedIn returned an unknown image state. No post was created.');
      await checkpoint(ctx, `${IMAGE_PREFIX}${urn}`, 'IMAGE_PROCESSING');
      if (attempt + 1 < pollLimit) await sleep(1_000);
    }
    return 'pending';
  }

  async function prepareImage(post: SocialPost, ctx: SocialAdapterContext, account: { externalId: string; token: string }): Promise<{ urn?: string; pending: boolean }> {
    if (!post.media.length) return { pending: false };
    const existing = imageState(ctx);
    if (existing) {
      if (existing.status === 'IMAGE_INITIALIZED') throw new LinkedInProviderError(true, 'The initialized LinkedIn image needs reconciliation; it will not be initialized again.');
      if (!['IMAGE_UPLOAD_ATTEMPTED', 'IMAGE_UPLOADED', 'IMAGE_PROCESSING', 'IMAGE_READY'].includes(existing.status)) {
        throw new LinkedInProviderError(true, 'The LinkedIn image checkpoint needs reconciliation.');
      }
      if (existing.status === 'IMAGE_READY') return { urn: existing.urn, pending: false };
      return { urn: existing.urn, pending: await awaitImage(account, ctx, existing.urn) === 'pending' };
    }
    if (ctx.providerId) throw new LinkedInProviderError(true, 'An earlier LinkedIn request is unconfirmed. No new image or post will be created.');
    const media = await readMedia(post, ctx);
    if (!['image/jpeg', 'image/png', 'image/gif'].includes(media.contentType)) throw new Error('LinkedIn image upload requires a JPG, PNG or GIF file.');
    const initialized = await call(account, ctx, {
      method: 'POST', url: `${API}/rest/images?action=initializeUpload`,
      body: { initializeUploadRequest: { owner: organizationUrn(account.externalId) } },
    });
    const value = record(record(initialized.body).value);
    const urn = imageUrn(value.image);
    const uploadUrl = new URL(publicMediaUrl(value.uploadUrl));
    const expires = Number(value.uploadUrlExpiresAt);
    if (!Number.isFinite(expires) || expires <= now()) throw new LinkedInProviderError(true, 'LinkedIn returned an expired image upload URL.');
    await checkpoint(ctx, `${IMAGE_PREFIX}${urn}`, 'IMAGE_INITIALIZED');
    await checkpoint(ctx, `${IMAGE_PREFIX}${urn}`, 'IMAGE_UPLOAD_ATTEMPTED');
    await call(account, ctx, { method: 'PUT', url: uploadUrl.href, bytes: media.bytes });
    await checkpoint(ctx, `${IMAGE_PREFIX}${urn}`, 'IMAGE_UPLOADED');
    return { urn, pending: await awaitImage(account, ctx, urn) === 'pending' };
  }

  function postBody(post: SocialPost, account: { externalId: string }, urn?: string): Record<string, unknown> {
    return {
      author: organizationUrn(account.externalId),
      commentary: post.caption,
      visibility: 'PUBLIC',
      distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
      ...(urn ? { content: { media: { ...(typeof post.data?.alt_text === 'string' ? { altText: post.data.alt_text } : {}), id: urn } } } : {}),
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false,
    };
  }

  async function createPost(post: SocialPost, ctx: SocialAdapterContext, account: { externalId: string; token: string }, urn?: string): Promise<SocialResult> {
    if (ctx.providerId) return {
      state: 'unknown', externalId: ctx.providerId ?? undefined, providerStatus: ctx.providerStatus ?? undefined,
      detail: 'An earlier LinkedIn post handoff is unconfirmed. No second post was sent.',
    };
    const attemptId = `${ATTEMPT_PREFIX}${post.referenceKey}`;
    await checkpoint(ctx, attemptId, 'PUBLISH_ATTEMPTED');
    const response = await call(account, ctx, { method: 'POST', url: `${API}/rest/posts`, body: postBody(post, account, urn) });
    const id = postUrn(response.headers?.['x-restli-id']);
    await checkpoint(ctx, id, 'POSTED');
    return {
      state: 'confirmed', externalId: id, providerStatus: 'PUBLISHED', publishedAt: new Date(now()).toISOString(),
      publication: { id, status: 'POSTED', postedDate: new Date(now()).toISOString() },
    };
  }

  return {
    platform: 'linkedin',
    limits: () => {
      assertEnabled('limits');
      return [{ platform: 'linkedin', placement: 'feed', aspect_ratios: [], max_video_seconds: null, max_file_mb: 20, caption_max: 0, hashtag_max: null, links_allowed: false, rega_in_picture: true }];
    },
    prepare: async post => {
      assertEnabled('prepare');
      validate(post);
      return post;
    },
    async publish(post, ctx): Promise<SocialResult> {
      assertEnabled('publish');
      let account: { externalId: string; token: string } | undefined;
      try {
        validate(post);
        account = await resolve(ctx);
        if (ctx.providerId?.startsWith(ATTEMPT_PREFIX) || (ctx.providerId && !ctx.providerId.startsWith(IMAGE_PREFIX))) {
          return { state: 'unknown', externalId: ctx.providerId, providerStatus: ctx.providerStatus ?? undefined, detail: 'This LinkedIn post already has a durable checkpoint. It will not be created again.' };
        }
        const image = await prepareImage(post, ctx, account);
        if (image.pending) return { state: 'pending', externalId: ctx.providerId ?? undefined, providerStatus: ctx.providerStatus ?? undefined, detail: 'LinkedIn is still processing the image. The same image will be checked again.' };
        if (image.urn) {
          ctx.providerId = null;
          ctx.providerStatus = null;
          ctx.attempted = false;
        }
        return await createPost(post, ctx, account, image.urn);
      } catch (error) {
        return {
          state: error instanceof LinkedInProviderError && !error.unclear ? 'failed' : 'unknown',
          externalId: ctx.providerId ?? undefined, providerStatus: ctx.providerStatus ?? undefined,
          detail: error instanceof Error ? error.message : 'LinkedIn publishing could not be confirmed.',
        };
      }
    },
    async status(externalId, ctx) {
      assertEnabled('status');
      if (!externalId) return ctx.attempted ? { state: 'unknown', detail: 'The earlier LinkedIn create has no confirmed post URN. Reconcile it before any retry.' } : null;
      if (externalId.startsWith(ATTEMPT_PREFIX)) return { state: 'unknown', externalId, providerStatus: ctx.providerStatus ?? undefined, detail: 'The LinkedIn post handoff is unconfirmed; no retry was sent.' };
      if (externalId.startsWith(IMAGE_PREFIX)) return { state: 'unknown', externalId, providerStatus: ctx.providerStatus ?? undefined, detail: 'The image has no confirmed LinkedIn post URN yet.' };
      const urn = postUrn(externalId);
      const account = await resolve(ctx);
      const response = await readAuthorPost(account, ctx, urn);
      const body = record(response.body);
      const lifecycle = typeof body.lifecycleState === 'string' ? body.lifecycleState : '';
      if (lifecycle === 'PUBLISHED') return { state: 'confirmed', externalId: urn, providerStatus: lifecycle, publication: { id: urn, status: 'POSTED' } };
      if (lifecycle === 'PUBLISH_FAILED') return { state: 'failed', externalId: urn, providerStatus: lifecycle };
      return { state: 'pending', externalId: urn, providerStatus: lifecycle || undefined };
    },
    async cancel(externalId, ctx) {
      assertEnabled('cancel');
      const urn = postUrn(externalId);
      const account = await resolve(ctx);
      await call(account, ctx, { method: 'DELETE', url: `${API}/rest/posts/${encodeURIComponent(urn)}` });
    },
    async metrics(externalId, ctx) {
      assertEnabled('metrics');
      const urn = postUrn(externalId);
      const account = await resolve(ctx);
      const response = await readAuthorPost(account, ctx, urn);
      return record(response.body);
    },
    async comments(externalId, ctx): Promise<LinkedInCommentsResult> {
      assertEnabled('comments');
      let urn: string;
      try { urn = postUrn(externalId); }
      catch { throw new LinkedInCommentsError('no_post_reference', 'This LinkedIn post has no readable post reference.'); }
      let account: OrganicAccount;
      try { account = await resolve(ctx); }
      catch { throw new LinkedInCommentsError('reconnect', 'Reconnect the LinkedIn Page with comment-reading access, then try again.'); }
      const response = await call(account, ctx, {
        method: 'GET', url: `${API}/rest/socialActions/${encodeURIComponent(urn)}/comments?start=0&count=50`,
      }, { allow404: true, comments: true });
      const handle = typeof ctx.destination?.handle === 'string' ? ctx.destination.handle.trim() : '';
      const ownPageName = handle && !handle.includes('urn:li:') ? handle.slice(0, 200) : null;
      if (response.status === 404) {
        const post = await readAuthorPost(account, ctx, urn, { comments: true });
        if (record(post.body).lifecycleState !== 'PUBLISHED') {
          throw new LinkedInCommentsError('unclear', 'LinkedIn did not confirm that this post is published. Try loading the comments again.');
        }
        return { comments: [], total: 0, ownPageName };
      }
      const body = record(response.body);
      if (!Array.isArray(body.elements)) {
        throw new LinkedInCommentsError('unclear', 'LinkedIn did not give a clear comments response. Try again.');
      }
      const total = record(body.paging).total;
      const comments = body.elements.flatMap((value): LinkedInComment[] => {
        const item = record(value);
        const text = record(item.message).text;
        if (typeof item.id !== 'string' || !/^\d+$/.test(item.id) || typeof text !== 'string') return [];
        const actor = item.actor;
        const knownActor = typeof actor === 'string' && /^urn:li:(?:person|organization|organizationBrand):[A-Za-z0-9_-]+$/.test(actor);
        const milliseconds = record(item.created).time;
        let createdAt: string | null = null;
        if (typeof milliseconds === 'number' && Number.isFinite(milliseconds)) {
          try { createdAt = new Date(milliseconds).toISOString(); } catch { createdAt = null; }
        }
        const replies = record(item.commentsSummary).aggregatedTotalComments;
        return [{
          id: item.id,
          text,
          createdAt,
          from: !knownActor ? 'other' : actor.startsWith('urn:li:person:') ? 'member'
            : actor === `urn:li:organization:${account.externalId}` ? 'own_page' : 'other_page',
          hasImage: Array.isArray(item.content) && item.content.length > 0,
          replies: typeof replies === 'number' && Number.isSafeInteger(replies) && replies > 0 ? replies : 0,
        }];
      });
      return {
        comments,
        total: typeof total === 'number' && Number.isSafeInteger(total) && total >= 0 ? total : null,
        ownPageName,
      };
    },
  };
}

export const linkedinAdapter = createLinkedInOrganicAdapter();
export { defaultTransport as linkedinOrganicTransport };

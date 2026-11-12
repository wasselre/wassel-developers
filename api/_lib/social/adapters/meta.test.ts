import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { runSocialAdapterContract, type SocialAdapterContractFixture } from './contract.test';
import {
  createMetaAdapter,
  permitsMetaOrganic,
  type MetaGraphRequest,
  type MetaGraphResponse,
  type MetaGraphTransport,
} from './meta';
import type { SocialAdapterContext, SocialPost } from './types';

const instagramId = '17841405822304914';
const containerId = '17889615691921648';
const mediaId = '17841405822304914';
const pageId = '134895793791914';
const pagePostId = '134895793791914_123456789012345';
const imageUrl = 'https://www.example.com/images/bronz-fonz.jpg';
const videoUrl = 'https://www.example.com/videos/bronz-fonz.mp4';
const caption = 'Fruit candies';

interface MetaFixture extends SocialAdapterContractFixture {
  transport: ReturnType<typeof vi.fn<(request: MetaGraphRequest) => Promise<MetaGraphResponse>>>;
  checkpoints: [string, string][];
  events: string[];
  setContainerStatus(status: string): void;
  setRecentMedia(caption: string | null): void;
}

function metaFixture(platform: 'instagram' | 'facebook', options: { sleep?: (ms: number) => Promise<void>; pollLimit?: number } = {}): MetaFixture {
  let outcome: 'confirmed' | 'unclear' = 'confirmed';
  let statusCode = 'FINISHED';
  let recentCaption: string | null = null;
  let publishes = 0;
  let cancellations = 0;
  let containers = 0;
  const checkpoints: [string, string][] = [];
  const events: string[] = [];
  const externalId = platform === 'instagram' ? mediaId : pagePostId;
  const accountId = platform === 'instagram' ? instagramId : pageId;
  const transport = vi.fn(async (request: MetaGraphRequest): Promise<MetaGraphResponse> => {
    const key = `${request.method} ${request.path}`;
    if (platform === 'instagram') {
      if (key === `POST ${instagramId}/media`) {
        containers += 1;
        events.push('container');
        return { status: 200, body: { id: containers === 1 ? containerId : `1788961569192164${8 + containers}` } };
      }
      if (key === `GET ${containerId}` && request.query?.fields === 'status_code') {
        return { status: 200, body: { status_code: statusCode, id: containerId } };
      }
      if (key === `POST ${instagramId}/media_publish`) {
        publishes += 1;
        events.push('publish');
        if (outcome === 'unclear') return { status: 500, body: null };
        return { status: 200, body: { id: mediaId } };
      }
      if (key === `GET ${instagramId}/media`) {
        return { status: 200, body: { data: recentCaption === null ? [] : [{ id: mediaId, caption: recentCaption, permalink: 'https://www.instagram.com/p/synthetic/', media_type: 'IMAGE', media_product_type: 'FEED', timestamp: '2026-11-11T10:00:00Z' }] } };
      }
      if (key === `GET ${mediaId}` || /^\d+$/.test(request.path) && request.query?.fields === 'status_code') {
        if (request.query?.fields === 'status_code') return { status: 200, body: { status_code: statusCode, id: request.path } };
        return { status: 200, body: { id: mediaId, permalink: 'https://www.instagram.com/p/synthetic/', media_type: 'IMAGE', media_product_type: 'FEED', timestamp: '2026-11-11T10:00:00Z', caption } };
      }
    } else {
      if (['feed', 'photos', 'videos'].some(edge => key === `POST ${pageId}/${edge}`)) {
        publishes += 1;
        events.push('publish');
        if (outcome === 'unclear') return { status: 500, body: null };
        return { status: 200, body: key.endsWith('/photos') ? { id: '123456789012345', post_id: pagePostId } : { id: pagePostId } };
      }
      if (key === `GET ${pageId}/feed`) {
        return { status: 200, body: { data: recentCaption === null ? [] : [{ id: pagePostId, message: recentCaption, created_time: '2026-11-11T10:00:00Z', permalink_url: 'https://www.facebook.com/synthetic' }] } };
      }
      if (key === `GET ${pagePostId}`) {
        return { status: 200, body: { id: pagePostId, message: caption, created_time: '2026-11-11T10:00:00Z', permalink_url: 'https://www.facebook.com/synthetic' } };
      }
      if (key === `DELETE ${pagePostId}`) {
        cancellations += 1;
        return { status: 200, body: { success: true } };
      }
    }
    throw new Error(`Unexpected fake Graph request: ${key}`);
  });
  const post: SocialPost = {
    referenceKey: 'app-ig-00000000-0000-4000-8000-000000000001', scheduledAt: '2026-11-12T10:00:00Z', caption,
    placement: 'feed', media: [{ url: imageUrl, kind: 'design' }],
  };
  const ctx: SocialAdapterContext = {
    referenceKey: post.referenceKey, caption, scheduledAt: post.scheduledAt,
    destination: { external_id: accountId },
    checkpoint: async (id, status) => {
      checkpoints.push([id, status]);
      events.push(`checkpoint:${status}`);
    },
  };
  return {
    adapter: createMetaAdapter(platform, {
      enabled: () => true,
      transport: transport as MetaGraphTransport,
      resolveAccount: async () => ({ connectionId: 'registry-id', externalId: accountId, token: 'synthetic-page-token' }),
      sleep: options.sleep ?? (async () => {}),
      pollLimit: options.pollLimit,
    }),
    post, ctx, externalId, supportsCancel: platform === 'facebook', transport, checkpoints, events,
    useConfirmedResponse: () => { outcome = 'confirmed'; },
    useUnclearResponse: () => { outcome = 'unclear'; },
    publishCalls: () => publishes,
    cancelCalls: () => cancellations,
    setContainerStatus: status => { statusCode = status; },
    setRecentMedia: value => { recentCaption = value; },
  };
}

runSocialAdapterContract('Meta Instagram organic', () => metaFixture('instagram'));
runSocialAdapterContract('Meta Facebook Page organic', () => metaFixture('facebook'));

describe('Meta organic container safety', () => {
  it('creates carousel children without captions, then reuses the parent container for one publish', async () => {
    const f = metaFixture('instagram');
    f.post.media = [{ url: imageUrl, kind: 'design' }, { url: 'https://www.example.com/images/second.jpg', kind: 'photo' }];
    const prepared = await f.adapter.prepare!(f.post, f.ctx);
    await expect(f.adapter.publish(prepared, f.ctx)).resolves.toMatchObject({ state: 'confirmed', externalId: mediaId });
    const creates = f.transport.mock.calls.filter(([request]) => request.method === 'POST' && request.path === `${instagramId}/media`);
    expect(creates).toHaveLength(3);
    expect(creates[0]![0].body).toEqual({ is_carousel_item: 'true', image_url: imageUrl });
    expect(creates[1]![0].body).not.toHaveProperty('caption');
    expect(creates[2]![0].body).toMatchObject({ media_type: 'CAROUSEL', caption });
    expect(creates[2]![0].body!.children.split(',')).toHaveLength(2);
    expect(f.publishCalls()).toBe(1);
  });

  it('bounds video polling at five one-minute checks and does not publish while processing', async () => {
    const sleep = vi.fn(async (_ms: number) => {});
    const f = metaFixture('instagram', { sleep });
    f.setContainerStatus('IN_PROGRESS');
    f.post.media = [{ url: videoUrl, kind: 'video' }];
    const prepared = await f.adapter.prepare!(f.post, f.ctx);
    await expect(f.adapter.publish(prepared, f.ctx)).resolves.toMatchObject({ state: 'pending', externalId: `container:${containerId}`, providerStatus: 'CONTAINER_CREATED' });
    expect(f.transport.mock.calls.filter(([request]) => request.method === 'GET' && request.query?.fields === 'status_code')).toHaveLength(5);
    expect(sleep).toHaveBeenCalledTimes(4);
    expect(sleep).toHaveBeenCalledWith(60_000);
    expect(f.publishCalls()).toBe(0);
    expect(f.checkpoints).toEqual([[`container:${containerId}`, 'CONTAINER_CREATED']]);
  });

  it('persists the container and the attempted handoff before the publish request', async () => {
    const f = metaFixture('instagram');
    const prepared = await f.adapter.prepare!(f.post, f.ctx);
    await f.adapter.publish(prepared, f.ctx);
    expect(f.events).toEqual(['container', 'checkpoint:CONTAINER_CREATED', 'checkpoint:PUBLISH_ATTEMPTED', 'publish', 'checkpoint:POSTED']);
    expect(f.checkpoints[0]).toEqual([`container:${containerId}`, 'CONTAINER_CREATED']);
  });

  it('holds publish when its durable checkpoint cannot be saved', async () => {
    const f = metaFixture('instagram');
    f.ctx.checkpoint = async () => { throw new Error('stale lease'); };
    const prepared = await f.adapter.prepare!(f.post, f.ctx);
    await expect(f.adapter.publish(prepared, f.ctx)).resolves.toMatchObject({ state: 'unknown', externalId: `container:${containerId}` });
    expect(f.publishCalls()).toBe(0);
  });

  it('checks recent media after an unclear answer and never publishes or creates twice', async () => {
    const f = metaFixture('instagram');
    f.useUnclearResponse();
    const prepared = await f.adapter.prepare!(f.post, f.ctx);
    const first = await f.adapter.publish(prepared, f.ctx);
    expect(first).toMatchObject({ state: 'unknown', externalId: `container:${containerId}`, providerStatus: 'PUBLISH_ATTEMPTED' });
    const resumed = { ...f.ctx, attempted: true, providerId: first.externalId, providerStatus: first.providerStatus };
    await expect(f.adapter.publish(prepared, resumed)).resolves.toMatchObject({ state: 'unknown', providerStatus: 'PUBLISH_ATTEMPTED' });
    await expect(f.adapter.status(first.externalId!, resumed)).resolves.toMatchObject({ state: 'unknown' });
    expect(f.publishCalls()).toBe(1);
    expect(f.transport.mock.calls.filter(([request]) => request.method === 'POST' && request.path === `${instagramId}/media`)).toHaveLength(1);
    f.setRecentMedia(caption);
    await expect(f.adapter.status(first.externalId!, resumed)).resolves.toMatchObject({ state: 'confirmed', externalId: mediaId });
    expect(f.publishCalls()).toBe(1);
  });

  it('resumes only the saved container after a processing timeout', async () => {
    const f = metaFixture('instagram');
    f.post.media = [{ url: videoUrl, kind: 'video' }];
    const ctx = { ...f.ctx, attempted: true, providerId: `container:${containerId}`, providerStatus: 'CONTAINER_CREATED' };
    const resumedPost = { ...f.post, media: [] };
    await expect(f.adapter.publish(resumedPost, ctx)).resolves.toMatchObject({ state: 'confirmed', externalId: mediaId });
    expect(f.transport.mock.calls.filter(([request]) => request.method === 'POST' && request.path === `${instagramId}/media`)).toHaveLength(0);
    expect(f.publishCalls()).toBe(1);
  });

  it.each([
    ['design', 'photos', 'url', imageUrl],
    ['video', 'videos', 'file_url', videoUrl],
  ] as const)('publishes a Facebook %s through the documented edge', async (kind, edge, field, url) => {
    const f = metaFixture('facebook');
    f.post.media = [{ kind, url }];
    const prepared = await f.adapter.prepare!(f.post, f.ctx);
    await expect(f.adapter.publish(prepared, f.ctx)).resolves.toMatchObject({ state: 'confirmed', externalId: pagePostId });
    const request = f.transport.mock.calls.find(([candidate]) => candidate.method === 'POST')![0];
    expect(request.path).toBe(`${pageId}/${edge}`);
    expect(request.body).toMatchObject({ [field]: url });
    expect(f.publishCalls()).toBe(1);
  });
});

describe('Meta organic egress', () => {
  const permitAccount = vi.fn(async (platform: 'instagram' | 'facebook', externalId: string) => platform === 'instagram' ? externalId === instagramId : externalId === pageId);
  const permitObject = vi.fn(async (_objectId: string, _method: 'GET' | 'DELETE') => true);
  const options = { configEnabled: true, env: { APP_META_ORGANIC_ENABLED: 'true' }, permitAccount, permitObject };
  const url = (path: string) => new URL(`https://graph.facebook.com/v26.0/${path}`);

  it('permits only registered Instagram and Facebook accounts on the documented paths', async () => {
    await expect(permitsMetaOrganic(url(`${instagramId}/media`), 'POST', options)).resolves.toBe(true);
    await expect(permitsMetaOrganic(url(`${instagramId}/media_publish`), 'POST', options)).resolves.toBe(true);
    await expect(permitsMetaOrganic(url(`${pageId}/feed`), 'POST', options)).resolves.toBe(true);
    await expect(permitsMetaOrganic(url(`${pageId}/photos`), 'POST', options)).resolves.toBe(true);
    await expect(permitsMetaOrganic(url(`${pageId}/videos`), 'POST', options)).resolves.toBe(true);
    await expect(permitsMetaOrganic(url(`${mediaId}?fields=id,permalink,media_type,media_product_type,timestamp,caption`), 'GET', options)).resolves.toBe(true);
    await expect(permitsMetaOrganic(url(`${containerId}?fields=status_code`), 'GET', options)).resolves.toBe(true);
    await expect(permitsMetaOrganic(url(pagePostId), 'DELETE', options)).resolves.toBe(true);
    permitAccount.mockResolvedValueOnce(false);
    await expect(permitsMetaOrganic(url(`${instagramId}/media`), 'POST', options)).resolves.toBe(false);
  });

  it('refuses other accounts, versions, methods, paths and queries', async () => {
    permitAccount.mockResolvedValueOnce(false);
    await expect(permitsMetaOrganic(url('999999999999999/media'), 'POST', options)).resolves.toBe(false);
    for (const candidate of [
      url(`${instagramId}/agencies`), url(`${instagramId}/media?access_token=token`),
      url(`${instagramId}/feed`), new URL(`https://graph.facebook.com/v26x0/${instagramId}/media`),
      new URL(`https://graph.instagram.com/v26.0/${instagramId}/media`),
    ]) await expect(permitsMetaOrganic(candidate, 'POST', options)).resolves.toBe(false);
    await expect(permitsMetaOrganic(url(`${instagramId}/media_publish`), 'GET', options)).resolves.toBe(false);
    await expect(permitsMetaOrganic(url(pagePostId), 'POST', options)).resolves.toBe(false);
    await expect(permitsMetaOrganic(url(`${pagePostId}?fields=id`), 'DELETE', options)).resolves.toBe(false);
    await expect(permitsMetaOrganic(url(`${mediaId}?fields=id,access_token`), 'GET', options)).resolves.toBe(false);
  });

  it('refuses bare Graph objects that are not bound to a persisted publishing job', async () => {
    permitObject.mockResolvedValueOnce(false);
    await expect(permitsMetaOrganic(url(`${mediaId}?fields=id,caption`), 'GET', options)).resolves.toBe(false);
    expect(permitObject).toHaveBeenCalledWith(mediaId, 'GET');
  });

  it('resolves a bare object through its persisted job and refuses a missing registry row', async () => {
    const result: { data: { snapshot: unknown } | null; error: { message: string } | null } = {
      data: { snapshot: { platform: 'instagram', destination: { external_id: instagramId } } }, error: null,
    };
    const query = { select: vi.fn(), in: vi.fn(), limit: vi.fn(), maybeSingle: vi.fn(async () => result) };
    query.select.mockReturnValue(query);
    query.in.mockReturnValue(query);
    query.limit.mockReturnValue(query);
    const db = { from: vi.fn(() => query) } as unknown as SupabaseClient;
    const boundOptions = { ...options, db, permitObject: undefined };
    await expect(permitsMetaOrganic(url(`${mediaId}?fields=id,caption`), 'GET', boundOptions)).resolves.toBe(true);
    expect(db.from).toHaveBeenCalledWith('app_instagram_jobs');
    expect(query.in).toHaveBeenCalledWith('provider_id', [mediaId, `container:${mediaId}`]);
    expect(permitAccount).toHaveBeenCalledWith('instagram', instagramId);
    result.data = null;
    await expect(permitsMetaOrganic(url(`${mediaId}?fields=id,caption`), 'GET', boundOptions)).resolves.toBe(false);
    result.error = { message: 'registry unavailable' };
    await expect(permitsMetaOrganic(url(`${mediaId}?fields=id,caption`), 'GET', boundOptions)).resolves.toBe(false);
  });

  it('requires both switches and fails closed when registry permission lookup fails', async () => {
    const target = url(`${instagramId}/media`);
    await expect(permitsMetaOrganic(target, 'POST', { ...options, configEnabled: false })).resolves.toBe(false);
    await expect(permitsMetaOrganic(target, 'POST', { ...options, env: {} })).resolves.toBe(false);
    await expect(permitsMetaOrganic(target, 'POST', { ...options, permitAccount: async () => { throw new Error('registry unavailable'); } })).resolves.toBe(false);
  });
});

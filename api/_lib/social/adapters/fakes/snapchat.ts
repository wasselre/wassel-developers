import { vi } from 'vitest';
import { createSnapchatOrganicAdapter } from '../snapchat';
import type { OrganicTransport, OrganicTransportRequest, OrganicTransportResponse } from '../direct';
import type { SocialAdapterContext, SocialPost } from '../types';

export const snapchatMediaId = 'abed133c-0b1b-3676-8808-3dd6cc164909';
export const snapchatProfileId = '62d2298b-925b-4953-9cb0-b3a492d51d0c';
export const snapchatSpotlightId = 'W7_EDlXWTBiXAEEniNoMPwAAYZmJ2cHZmeGd6AYKzgDcrAYKzgDaiAAAAAA';

export function syntheticSnapchatOrganic() {
  const requests: OrganicTransportRequest[] = [];
  const checkpoints: Array<[string, string]> = [];
  let unclear = false;
  let publicationUnclear = false;
  const uploadPath = `/us/v1/public_profiles/${snapchatProfileId}/media/${snapchatMediaId}/multipart-upload`;
  const transport: OrganicTransport = vi.fn(async (request): Promise<OrganicTransportResponse> => {
    requests.push(request);
    if (request.url.endsWith('/media')) {
      if (unclear) return { status: 500, body: null };
      return { status: 200, body: { request_id: 'ecfe244d-0b1b-4787-9919-4ee7dd275a0a', request_status: 'success', media_id: snapchatMediaId, add_path: uploadPath, finalize_path: uploadPath } };
    }
    if (request.url.endsWith('/multipart-upload')) return { status: 200, body: { request_id: '47ed85dd-0ca7-449e-94a0-d48486fcc56e', request_status: 'SUCCESS' } };
    if (request.url.endsWith('/stories')) {
      if (publicationUnclear) return { status: 500, body: null };
      return { status: 200, body: { request_id: '5007083c-cef7-4638-bea7-1b8a6d5b7281', request_status: 'SUCCESS' } };
    }
    if (request.url.endsWith('/spotlights')) {
      if (publicationUnclear) return { status: 500, body: null };
      return { status: 200, body: { request_id: '5007083c-cef7-4638-bea7-1b8a6d5b7281', request_status: 'SUCCESS', spotlight_id: snapchatSpotlightId } };
    }
    throw new Error(`Unexpected synthetic Snapchat organic request: ${request.method} ${request.url}`);
  });
  const post: SocialPost = {
    referenceKey: 'app-ig-00000000-0000-4000-8000-000000000001', scheduledAt: '2026-11-13T10:00:00Z', caption: 'Synthetic Spotlight', placement: 'feed',
    media: [{ url: 'https://example.com/approved/video.mp4', kind: 'video' }],
    data: { video_duration_seconds: 10, mime_type: 'video/mp4', locale: 'en_US', description: 'hello #world', aspect_ratio: '9:16' },
  };
  const ctx: SocialAdapterContext = {
    referenceKey: post.referenceKey, destination: { connection_id: '00000000-0000-4000-8000-000000000002', external_id: snapchatProfileId },
    checkpoint: async (id, status) => { checkpoints.push([id, status]); },
  };
  const readMedia = vi.fn(async () => ({ bytes: new TextEncoder().encode('synthetic video bytes'), contentType: 'video/mp4' }));
  const permit = vi.fn(async () => true);
  const adapter = createSnapchatOrganicAdapter({
    enabled: () => true, allowlisted: () => true, transport, readMedia, permit, throttle: async () => undefined,
    resolveAccount: async () => ({ externalId: snapchatProfileId, token: 'synthetic-registry-token' }),
    random: (bytes: number) => new Uint8Array(bytes).fill(bytes === 32 ? 1 : 2),
  });
  return {
    adapter, transport, post, ctx, requests, checkpoints, readMedia, permit, externalId: snapchatSpotlightId,
    supportsStatus: false,
    supportsCancel: false,
    useConfirmedResponse: () => { unclear = false; publicationUnclear = false; },
    useUnclearResponse: () => { unclear = true; },
    useUnclearPublication: () => { publicationUnclear = true; },
    publishCalls: () => requests.filter(request => request.url.endsWith('/media')).length,
    publicationCalls: () => requests.filter(request => request.url.endsWith('/stories') || request.url.endsWith('/spotlights')).length,
    cancelCalls: () => 0,
  };
}

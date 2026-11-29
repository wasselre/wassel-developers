import { vi } from 'vitest';
import { createTikTokOrganicAdapter } from '../tiktok';
import type { OrganicTransport, OrganicTransportRequest, OrganicTransportResponse } from '../direct';
import type { SocialAdapterContext, SocialPost } from '../types';

export const tiktokPublishId = 'v_pub_file~v2-1.123456789';

export function syntheticTikTokOrganic() {
  const requests: OrganicTransportRequest[] = [];
  let outcome: 'confirmed' | 'unclear' = 'confirmed';
  let creatorCode = 'ok';
  let providerStatus = 'PUBLISH_COMPLETE';
  let privacyOptions = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'];
  const checkpoints: Array<[string, string]> = [];
  const transport: OrganicTransport = vi.fn(async (request): Promise<OrganicTransportResponse> => {
    requests.push(request);
    if (request.url.endsWith('/creator_info/query/')) return { status: 200, body: { data: { creator_avatar_url: 'https://example.com/avatar.jpg', creator_username: 'synthetic_creator', creator_nickname: 'Synthetic Creator', privacy_level_options: privacyOptions, comment_disabled: false, duet_disabled: false, stitch_disabled: true, max_video_post_duration_sec: 300 }, error: { code: creatorCode, message: '', log_id: 'synthetic-log' } } };
    if (request.url.endsWith('/video/init/')) {
      if (outcome === 'unclear') return { status: 500, body: null };
      const upload = request.body?.source_info && (request.body.source_info as Record<string, unknown>).source === 'FILE_UPLOAD';
      return { status: 200, body: { data: { publish_id: tiktokPublishId, ...(upload ? { upload_url: 'https://open-upload.tiktokapis.com/video/?upload_id=67890&upload_token=Xza123' } : {}) }, error: { code: 'ok', message: '', log_id: 'synthetic-log' } } };
    }
    if (request.url.startsWith('https://open-upload.tiktokapis.com/video/')) return { status: 201, body: null };
    if (request.url.endsWith('/status/fetch/')) return { status: 200, body: { data: { status: providerStatus, ...(providerStatus === 'FAILED' ? { fail_reason: 'picture_size_check_failed' } : {}), publicaly_available_post_id: providerStatus === 'PUBLISH_COMPLETE' ? ['123456789'] : [], uploaded_bytes: 3 }, error: { code: 'ok', message: '', log_id: 'synthetic-log' } } };
    throw new Error(`Unexpected synthetic TikTok organic request: ${request.method} ${request.url}`);
  });
  const post: SocialPost = {
    referenceKey: 'app-ig-00000000-0000-4000-8000-000000000001', scheduledAt: '2026-11-13T10:00:00Z', caption: 'Approved synthetic video', placement: 'feed',
    // A TikTok media link on the test deployment's own address (APP_ORIGIN https://app.invalid; TT-D2).
    media: [{ url: `https://app.invalid/api/tiktok-media/00000000-0000-4000-8000-000000000008.1794571200.${'A'.repeat(43)}`, kind: 'video' }],
    data: { privacy_level: 'PUBLIC_TO_EVERYONE', video_duration_seconds: 10 },
  };
  const ctx: SocialAdapterContext = {
    referenceKey: post.referenceKey, destination: { connection_id: '00000000-0000-4000-8000-000000000002', external_id: 'creator_synthetic' },
    checkpoint: async (id, status) => { checkpoints.push([id, status]); },
  };
  const recentPostingAccounts = vi.fn(async () => [] as string[]);
  const readMedia = vi.fn(async () => ({ bytes: new Uint8Array([1, 2, 3]), contentType: 'video/mp4' }));
  const permit = vi.fn(async () => true);
  const adapter = createTikTokOrganicAdapter({
    enabled: () => true, auditPassed: () => true, transport, readMedia, permit, recentPostingAccounts,
    resolveAccount: async () => ({ externalId: 'creator_synthetic', token: 'synthetic-registry-token' }),
    throttle: async () => undefined, now: () => Date.parse('2026-11-12T12:00:00Z'),
  });
  return {
    adapter, transport, post, ctx, requests, checkpoints, recentPostingAccounts, readMedia, permit,
    externalId: tiktokPublishId,
    supportsCancel: false,
    useConfirmedResponse: () => { outcome = 'confirmed'; creatorCode = 'ok'; },
    useUnclearResponse: () => { outcome = 'unclear'; },
    publishCalls: () => requests.filter(request => request.url.endsWith('/video/init/')).length,
    cancelCalls: () => 0,
    setPrivacyOptions: (values: string[]) => { privacyOptions = values; },
    setCreatorCode: (value: string) => { creatorCode = value; },
    setProviderStatus: (value: string) => { providerStatus = value; },
  };
}

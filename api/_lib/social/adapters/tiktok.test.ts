import { describe, expect, it } from 'vitest';
import { runSocialAdapterContract } from './contract.test';
import { syntheticTikTokOrganic, tiktokPublishId } from './fakes/tiktok';
import { createTikTokOrganicAdapter } from './tiktok';

runSocialAdapterContract('tiktok', syntheticTikTokOrganic);

function unaudited(f: ReturnType<typeof syntheticTikTokOrganic>) {
  return createTikTokOrganicAdapter({
    enabled: () => true, auditPassed: () => false, transport: f.transport, readMedia: f.readMedia,
    permit: f.permit, recentPostingAccounts: f.recentPostingAccounts, throttle: async () => undefined,
    resolveAccount: async () => ({ externalId: 'creator_synthetic', token: 'synthetic-registry-token' }),
  });
}

describe('TikTok organic audit and publishing rules', () => {
  it('sends an explicitly chosen SELF_ONLY audience and disclosure flags for a private unaudited creator', async () => {
    const f = syntheticTikTokOrganic();
    f.setPrivacyOptions(['FOLLOWER_OF_CREATOR', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY']);
    f.post.data = { ...f.post.data, privacy_level: 'SELF_ONLY' };
    const adapter = unaudited(f);
    const result = await adapter.publish(f.post, f.ctx);
    expect(result.state).toBe('confirmed');
    const init = f.requests.find(request => request.url.endsWith('/video/init/'));
    expect(init?.body?.post_info).toMatchObject({ privacy_level: 'SELF_ONLY', brand_content_toggle: false, brand_organic_toggle: false });
  });
  it.each([undefined, 'FOLLOWER_OF_CREATOR', 'PUBLIC_TO_EVERYONE'])('refuses to substitute Only me for the unreviewed audience %s', async privacy => {
    const f = syntheticTikTokOrganic();
    f.setPrivacyOptions(['FOLLOWER_OF_CREATOR', 'SELF_ONLY']);
    f.post.data = { ...f.post.data, privacy_level: privacy };
    await expect(unaudited(f).publish(f.post, f.ctx)).resolves.toMatchObject({ state: 'unknown', detail: expect.stringMatching(/privacy option|Only me/) });
    expect(f.publishCalls()).toBe(0);
  });
  it('refuses branded content, public accounts and more than five users before audit', async () => {
    const branded = syntheticTikTokOrganic();
    branded.setPrivacyOptions(['FOLLOWER_OF_CREATOR', 'SELF_ONLY']);
    branded.post.data = { ...branded.post.data, commercial_content: true, brand_content_toggle: true };
    await expect(unaudited(branded).publish(branded.post, branded.ctx)).resolves.toMatchObject({ state: 'unknown', detail: expect.stringContaining('Branded content') });
    expect(branded.publishCalls()).toBe(0);

    const publicAccount = syntheticTikTokOrganic();
    await expect(unaudited(publicAccount).creatorInfo(publicAccount.ctx)).rejects.toThrow(/not private/);
    expect(publicAccount.publishCalls()).toBe(0);

    const capped = syntheticTikTokOrganic();
    capped.setPrivacyOptions(['FOLLOWER_OF_CREATOR', 'SELF_ONLY']);
    capped.post.data = { ...capped.post.data, privacy_level: 'SELF_ONLY' };
    capped.recentPostingAccounts.mockResolvedValue(['one', 'two', 'three', 'four', 'five']);
    await expect(unaudited(capped).publish(capped.post, capped.ctx)).resolves.toMatchObject({ state: 'unknown', detail: expect.stringContaining('5 distinct') });
    expect(capped.publishCalls()).toBe(0);
  });
  it('requires disclosure type and refuses private branded content after audit', async () => {
    const f = syntheticTikTokOrganic();
    f.post.data = { ...f.post.data, privacy_level: 'SELF_ONLY', commercial_content: true, brand_content_toggle: true };
    await expect(f.adapter.publish(f.post, f.ctx)).resolves.toMatchObject({ state: 'unknown', detail: expect.stringContaining('cannot be private') });
    expect(f.publishCalls()).toBe(0);
    const missing = syntheticTikTokOrganic();
    missing.post.data = { ...missing.post.data, commercial_content: true };
    await expect(missing.adapter.publish(missing.post, missing.ctx)).resolves.toMatchObject({ state: 'unknown', detail: expect.stringContaining('Choose Your brand') });
    expect(missing.publishCalls()).toBe(0);
  });
  it('refuses follower-only branded content even if TikTok includes that audience for the creator', async () => {
    const f = syntheticTikTokOrganic();
    f.setPrivacyOptions(['FOLLOWER_OF_CREATOR', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY']);
    f.post.data = { ...f.post.data, privacy_level: 'FOLLOWER_OF_CREATOR', commercial_content: true, brand_content_toggle: true };
    await expect(f.adapter.publish(f.post, f.ctx)).resolves.toMatchObject({ state: 'unknown', detail: expect.stringContaining('Mutual friends') });
    expect(f.publishCalls()).toBe(0);
  });
  it('checkpoints a single-chunk upload before sending bytes, then reads the same publish id', async () => {
    const f = syntheticTikTokOrganic();
    f.post.data = { ...f.post.data, source: 'FILE_UPLOAD' };
    await expect(f.adapter.publish(f.post, f.ctx)).resolves.toMatchObject({ state: 'confirmed', externalId: tiktokPublishId });
    const upload = f.requests.find(request => request.method === 'PUT');
    expect(upload).toMatchObject({ contentType: 'video/mp4', contentRange: 'bytes 0-2/3' });
    expect(f.checkpoints.slice(0, 2)).toEqual([[tiktokPublishId, 'UPLOAD_ATTEMPTED'], [tiktokPublishId, 'UPLOADED']]);
    expect(f.requests.at(-1)?.body).toEqual({ publish_id: tiktokPublishId });
  });
  it('maps processing and failed status without treating either as published', async () => {
    const processing = syntheticTikTokOrganic();
    processing.setProviderStatus('PROCESSING_DOWNLOAD');
    await expect(processing.adapter.publish(processing.post, processing.ctx)).resolves.toMatchObject({ state: 'pending', externalId: tiktokPublishId });
    const failed = syntheticTikTokOrganic();
    failed.setProviderStatus('FAILED');
    await expect(failed.adapter.publish(failed.post, failed.ctx)).resolves.toMatchObject({ state: 'failed', detail: expect.stringContaining('picture_size_check_failed') });
  });
  it('checks HTTP-200 creator errors and returns null for an unattempted status read', async () => {
    const f = syntheticTikTokOrganic();
    f.setCreatorCode('access_token_invalid');
    await expect(f.adapter.publish(f.post, f.ctx)).resolves.toMatchObject({ state: 'failed' });
    expect(f.publishCalls()).toBe(0);
    await expect(f.adapter.status(null, f.ctx)).resolves.toBeNull();
  });
  it('fails closed when registry-bound egress is not approved', async () => {
    const f = syntheticTikTokOrganic();
    f.permit.mockResolvedValue(false);
    await expect(f.adapter.publish(f.post, f.ctx)).resolves.toMatchObject({ state: 'failed', detail: expect.stringContaining('egress') });
    expect(f.requests).toHaveLength(0);
  });
  it('sends TikTok only a video link on this deployment\'s verified media address (TT-D2)', async () => {
    const f = syntheticTikTokOrganic();
    await expect(f.adapter.publish(f.post, f.ctx)).resolves.toMatchObject({ state: 'confirmed' });
    const init = f.requests.find(request => request.url.endsWith('/video/init/'));
    expect(init?.body?.source_info).toEqual({ source: 'PULL_FROM_URL', video_url: f.post.media[0]!.url });
    expect(String((init?.body?.source_info as Record<string, unknown>).video_url)).toMatch(/^https:\/\/app\.invalid\/api\/tiktok-media\//);
  });
  it.each([
    ['a storage address', 'https://faketestproject00000.supabase.co/storage/v1/object/sign/test/approved.mp4?token=synthetic'],
    ['another host', 'https://cdn.invalid/api/tiktok-media/00000000-0000-4000-8000-000000000008.1794571200.x'],
    ['a deeper path', 'https://app.invalid/api/tiktok-media/a/b'],
    ['a query string', 'https://app.invalid/api/tiktok-media/x?y=1'],
    ['plain http', 'http://app.invalid/api/tiktok-media/x'],
  ])('refuses %s before any TikTok call, in prepare as in publish', async (_label, url) => {
    const f = syntheticTikTokOrganic();
    f.post.media = [{ url, kind: 'video' }];
    await expect(f.adapter.prepare!(f.post, f.ctx)).rejects.toThrow(/verified address/);
    await expect(f.adapter.publish(f.post, f.ctx)).resolves.toMatchObject({ state: 'unknown', detail: expect.stringContaining('verified address') });
    expect(f.requests).toHaveLength(0);
  });
  it('needs no media address for a file TikTok receives by upload', async () => {
    const f = syntheticTikTokOrganic();
    f.post.data = { ...f.post.data, source: 'FILE_UPLOAD' };
    f.post.media = [{ url: 'https://faketestproject00000.supabase.co/storage/v1/object/sign/test/approved.mp4?token=synthetic', kind: 'video' }];
    await expect(f.adapter.publish(f.post, f.ctx)).resolves.toMatchObject({ state: 'confirmed' });
  });
});

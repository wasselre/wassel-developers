import { describe, expect, it, vi } from 'vitest';
import { createLinkedInOrganicAdapter, linkedinAdapter, type LinkedInTransportRequest } from './linkedin';
import { AdapterNotEnabled, type SocialAdapterContext, type SocialPost } from './types';

const post: SocialPost = { referenceKey: 'post-synthetic', scheduledAt: '2026-11-13T10:00:00Z', caption: 'Synthetic organization post', placement: 'feed', media: [] };
function fixture() {
  const requests: LinkedInTransportRequest[] = [];
  const checkpoints: Array<[string, string]> = [];
  let unclear = false;
  const transport = vi.fn(async (request: LinkedInTransportRequest) => {
    requests.push(request);
    if (request.url.endsWith('/rest/posts')) {
      if (unclear) return { status: 500, body: null };
      return { status: 201, body: null, headers: { 'x-restli-id': 'urn:li:share:6844785523593134080' } };
    }
    if (request.url.includes('/rest/posts/')) return { status: 200, body: { lifecycleState: 'PUBLISHED' } };
    if (request.method === 'DELETE') return { status: 204, body: null };
    throw new Error('Unexpected synthetic LinkedIn request.');
  });
  const ctx: SocialAdapterContext = { referenceKey: post.referenceKey, attempted: true, checkpoint: async (id, status) => { checkpoints.push([id, status]); } };
  return { requests, checkpoints, transport, ctx, adapter: createLinkedInOrganicAdapter({ enabled: () => true, transport, resolveAccount: async () => ({ externalId: '5515715', token: 'synthetic-token' }), readMedia: async () => ({ bytes: new TextEncoder().encode('synthetic image'), contentType: 'image/jpeg' }), permit: async () => true, now: () => Date.parse('2026-11-12T00:00:00Z') }) };
}

describe('LinkedIn organization organic adapter', () => {
  it('creates exactly the documented organization post and reconciles its status', async () => {
    const f = fixture();
    await expect(f.adapter.publish(post, f.ctx)).resolves.toMatchObject({ state: 'confirmed', externalId: 'urn:li:share:6844785523593134080' });
    expect(f.requests[0]).toMatchObject({ method: 'POST', url: 'https://api.linkedin.com/rest/posts', body: { author: 'urn:li:organization:5515715', commentary: post.caption, visibility: 'PUBLIC', lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false } });
    expect(f.checkpoints.map(row => row[1])).toEqual(['PUBLISH_ATTEMPTED', 'POSTED']);
    await expect(f.adapter.status('urn:li:share:6844785523593134080', f.ctx)).resolves.toMatchObject({ state: 'confirmed' });
    await f.adapter.cancel('urn:li:share:6844785523593134080', f.ctx);
    expect(f.requests.at(-1)?.method).toBe('DELETE');
  });

  it('checkpoints an image, uploads to the provider URL, and never repeats an unclear post', async () => {
    const f = fixture();
    vi.mocked(f.transport).mockImplementation(async request => {
      f.requests.push(request);
      if (request.url.includes('/rest/images?')) return { status: 200, body: { value: { uploadUrl: 'https://www.linkedin.com/dms-uploads/synthetic?ut=synthetic', uploadUrlExpiresAt: Date.parse('2026-11-13T00:00:00Z'), image: 'urn:li:image:C5610AQFj6TdYowm17w' } } };
      if (request.method === 'PUT') return { status: 201, body: null };
      if (request.url.includes('/rest/images/')) return { status: 200, body: { status: 'AVAILABLE' } };
      if (request.url.endsWith('/rest/posts')) return { status: 500, body: null };
      throw new Error('Unexpected synthetic LinkedIn request.');
    });
    const image = { ...post, media: [{ url: 'https://example.com/approved.jpg', kind: 'photo' as const }], data: { alt_text: 'Approved synthetic image' } };
    await expect(f.adapter.publish(image, f.ctx)).resolves.toMatchObject({ state: 'unknown' });
    expect(f.checkpoints.map(row => row[1])).toEqual(['IMAGE_INITIALIZED', 'IMAGE_UPLOAD_ATTEMPTED', 'IMAGE_UPLOADED', 'IMAGE_READY', 'PUBLISH_ATTEMPTED']);
    expect(f.requests.at(-1)?.body).toMatchObject({ content: { media: { id: 'urn:li:image:C5610AQFj6TdYowm17w', altText: 'Approved synthetic image' } } });
    const calls = f.requests.length;
    await expect(f.adapter.publish(image, f.ctx)).resolves.toMatchObject({ state: 'unknown' });
    expect(f.requests).toHaveLength(calls);
  });

  it('fails closed when its durable checkpoint cannot be written', async () => {
    const f = fixture();
    f.ctx.checkpoint = async () => { throw new Error('storage unavailable'); };
    await expect(f.adapter.publish(post, f.ctx)).resolves.toMatchObject({ state: 'unknown' });
    expect(f.requests).toHaveLength(0);
  });

  it('stays off by default', async () => {
    await expect(linkedinAdapter.publish(post, { referenceKey: post.referenceKey })).rejects.toBeInstanceOf(AdapterNotEnabled);
  });
});

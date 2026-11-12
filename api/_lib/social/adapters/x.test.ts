import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createXOrganicAdapter, xAdapter } from './x';
import type { OrganicTransportRequest } from './direct';
import { AdapterNotEnabled, type SocialAdapterContext, type SocialPost } from './types';

const post: SocialPost = { referenceKey: 'post-synthetic', scheduledAt: '2026-11-13T10:00:00Z', caption: 'Synthetic X post', placement: 'feed', media: [] };
function fixture(options: { image?: boolean; meterError?: boolean } = {}) {
  const requests: OrganicTransportRequest[] = [];
  const events: string[] = [];
  const checkpoints: Array<[string, string]> = [];
  let unclear = false;
  const transport = vi.fn(async (request: OrganicTransportRequest) => {
    requests.push(request);
    events.push(request.url.endsWith('/2/tweets') ? 'tweet' : 'upload');
    if (request.url.endsWith('/2/tweets')) {
      if (unclear) return { status: 500, body: null };
      return { status: 201, body: { data: { id: '1445880548472328192', text: String(request.body?.text ?? '') } } };
    }
    return { status: 200, body: { data: { id: '987654321', media_key: '3_987654321' } } };
  });
  const rpc = vi.fn(async () => ({ data: options.meterError ? { ok: false, reason: 'wallet_unavailable' } : { ok: true, charged_sar: 1.3, mode: 'shadow' }, error: options.meterError ? { message: 'missing function' } : null }));
  const ctx: SocialAdapterContext = { db: { rpc } as unknown as SupabaseClient, referenceKey: post.referenceKey, attempted: true, checkpoint: async (id, status) => { checkpoints.push([id, status]); } };
  const meter = vi.fn(async (_ctx: SocialAdapterContext, service: string) => { events.push(`meter:${service}`); });
  const adapter = createXOrganicAdapter({ enabled: () => true, transport, permit: async () => true, resolveAccount: async () => ({ externalId: '123456789', token: 'synthetic-token' }), readMedia: async () => ({ bytes: new TextEncoder().encode('synthetic image'), contentType: 'image/jpeg' }), ...(options.meterError ? {} : { meter }), now: () => Date.parse('2026-11-12T00:00:00Z') });
  const value = { ...post, ...(options.image ? { media: [{ url: 'https://example.com/approved.jpg', kind: 'photo' as const }] } : {}) };
  return { adapter, requests, events, checkpoints, transport, ctx, rpc, meter, post: value, setUnclear: () => { unclear = true; } };
}

describe('X organic publishing', () => {
  it('meters once before the documented tweet request', async () => {
    const f = fixture();
    await expect(f.adapter.publish(f.post, f.ctx)).resolves.toMatchObject({ state: 'confirmed', externalId: '1445880548472328192' });
    expect(f.events).toEqual(['meter:x_post', 'tweet']);
    expect(f.requests[0]).toMatchObject({ method: 'POST', url: 'https://api.x.com/2/tweets', body: { text: post.caption } });
    expect(f.checkpoints.map(row => row[1])).toEqual(['METERED', 'PUBLISH_ATTEMPTED', 'POSTED']);
  });

  it('uses the link price-list service and uploads base64 media before charging', async () => {
    const f = fixture({ image: true });
    f.post.caption = 'Property https://example.com/listing';
    await expect(f.adapter.publish(f.post, f.ctx)).resolves.toMatchObject({ state: 'confirmed' });
    expect(f.events).toEqual(['upload', 'meter:x_post_link', 'tweet']);
    expect(f.requests[0]?.body).toMatchObject({ media_category: 'tweet_image', media: expect.any(String) });
    expect(f.requests[1]?.body).toMatchObject({ media: { media_ids: ['987654321'] } });
    expect(JSON.stringify(f.requests)).not.toMatch(/price|charged_sar|0\.015|0\.200/);
  });

  it('refuses when the wallet meter is unavailable and sends no tweet', async () => {
    const f = fixture({ meterError: true });
    await expect(f.adapter.publish(f.post, f.ctx)).resolves.toMatchObject({ state: 'unknown' });
    expect(f.rpc).toHaveBeenCalledWith('app_meter_record', { p_service: 'x_post', p_quantity: 1, p_ref: 'x_post:post-synthetic', p_meta: {} });
    expect(f.requests).toHaveLength(0);
  });

  it('never posts twice after an unclear answer or checkpoints without saving', async () => {
    const f = fixture();
    f.setUnclear();
    await expect(f.adapter.publish(f.post, f.ctx)).resolves.toMatchObject({ state: 'unknown' });
    await expect(f.adapter.publish(f.post, f.ctx)).resolves.toMatchObject({ state: 'unknown' });
    expect(f.requests).toHaveLength(1);
    const blocked = fixture();
    blocked.ctx.checkpoint = async () => { throw new Error('storage unavailable'); };
    await expect(blocked.adapter.publish(blocked.post, blocked.ctx)).resolves.toMatchObject({ state: 'unknown' });
    expect(blocked.requests).toHaveLength(0);
  });

  it('does not invent status or deletion requests and stays off by default', async () => {
    const f = fixture();
    await expect(f.adapter.status('1445880548472328192', f.ctx)).rejects.toBeInstanceOf(AdapterNotEnabled);
    await expect(f.adapter.cancel('1445880548472328192', f.ctx)).rejects.toBeInstanceOf(AdapterNotEnabled);
    await expect(xAdapter.publish(post, { referenceKey: post.referenceKey })).rejects.toBeInstanceOf(AdapterNotEnabled);
  });
});

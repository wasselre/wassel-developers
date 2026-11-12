import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SocialPost } from '../social/adapters/types';
import type { Job } from './runner';

const mocks = vi.hoisted(() => ({ status: vi.fn(), prepare: vi.fn(), publish: vi.fn(), preflight: vi.fn() }));
vi.mock('../social/adapters/registry.js', async importOriginal => ({
  ...await importOriginal<typeof import('../social/adapters/registry.js')>(),
  getSocialAdapter: () => ({ platform: 'tiktok', status: mocks.status, prepare: mocks.prepare, publish: mocks.publish, cancel: vi.fn(), metrics: vi.fn(), limits: vi.fn() }),
}));
vi.mock('../marketingCompliance/assertPreflight.js', () => ({ assertPreflight: mocks.preflight }));

import { runJob } from './runner';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const job: Job = {
  id: uuid(1), execution_id: uuid(2), content_id: uuid(3), publication_id: uuid(4),
  status: 'publishing', lease_token: uuid(5), create_attempted_at: null, provider_id: null,
  snapshot: {
    platform: 'tiktok', scheduled_at: new Date(Date.now() + 86_400_000).toISOString(), caption: 'Approved synthetic caption',
    data: { privacy_level: 'SELF_ONLY', commercial_content: false },
    destination: { bundle_account_id: 'bundle_synthetic', connection_id: uuid(6), external_id: 'creator_synthetic' },
    files: [{ asset_id: uuid(7), file_id: uuid(8), bucket: 'test', path: 'approved.mp4', mime_type: 'video/mp4', size_bytes: 100, etag: null }],
  },
};

function database() {
  const writes: Record<string, unknown>[] = [];
  const rows: Record<string, Record<string, unknown>[]> = {
    files: [{ id: uuid(8), storage_bucket: 'test', storage_path: 'approved.mp4', mime_type: 'video/mp4', size_bytes: 100, content_etag: null, duration_seconds: 12.5 }],
    mos_assets: [{ id: uuid(7), file_id: uuid(8), kind: 'video', mime_type: 'video/mp4', size_bytes: 100, duration_seconds: 12.5, aspect_ratio: '9:16' }],
  };
  const db = {
    rpc: vi.fn(async (name: string, args: { p_action: string; p_payload: Record<string, unknown> }) => {
      if (name === 'app_marketing_content_current') return { data: { current: true, title: 'Synthetic' }, error: null };
      writes.push({ action: args.p_action, ...args.p_payload });
      return { data: {}, error: null };
    }),
    from: (name: string) => {
      const data = rows[name]?.[0] ?? null;
      const query = {
        select: () => query,
        eq: () => query,
        single: async () => ({ data, error: data ? null : { message: 'Synthetic row not found' } }),
      };
      return query;
    },
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: 'https://example.com/approved/video.mp4' }, error: null }) }) },
  } as unknown as SupabaseClient;
  return { db, writes };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.status.mockResolvedValue(null);
  mocks.preflight.mockResolvedValue(undefined);
  mocks.prepare.mockImplementation(async (post: SocialPost) => post);
  mocks.publish.mockResolvedValue({ state: 'confirmed', externalId: 'publish_synthetic', publishedAt: '2026-11-13T10:00:00Z' });
});

describe('direct-organic publishing handoff', () => {
  it('passes queued settings and approved video metadata to the adapter before its create attempt', async () => {
    const f = database();
    await runJob(f.db, job);
    expect(mocks.prepare).toHaveBeenCalledWith(expect.objectContaining({
      media: [{ url: 'https://example.com/approved/video.mp4', kind: 'video' }],
      data: {
        privacy_level: 'SELF_ONLY', commercial_content: false,
        video_duration_seconds: 12.5, mime_type: 'video/mp4', aspect_ratio: '9:16',
      },
    }), expect.objectContaining({ destination: job.snapshot.destination }));
    expect(mocks.publish).toHaveBeenCalledOnce();
    expect(f.writes.map(write => write.action)).toEqual(['attempt', 'finish']);
    expect(f.writes.at(-1)).toMatchObject({ status: 'posted', provider_id: 'publish_synthetic' });
  });

  it('does not invent a locale, disclosure or audience when preparing the handoff', async () => {
    const f = database();
    await runJob(f.db, { ...job, snapshot: { ...job.snapshot, data: {} } });
    const post = mocks.prepare.mock.calls[0]?.[0] as SocialPost;
    expect(post.data).toMatchObject({ video_duration_seconds: 12.5, mime_type: 'video/mp4' });
    expect(post.data).not.toHaveProperty('privacy_level');
    expect(post.data).not.toHaveProperty('brand_content_toggle');
    expect(post.data).not.toHaveProperty('brand_organic_toggle');
    expect(post.data).not.toHaveProperty('locale');
  });
});

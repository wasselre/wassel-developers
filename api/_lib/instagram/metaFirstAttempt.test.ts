import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MetaGraphRequest, MetaGraphResponse, MetaGraphTransport } from '../social/adapters/meta';
import type { SocialAdapter } from '../social/adapters/types';
import type { Job } from './runner';

// The publishing runner with the real Meta adapter (only Meta's network is faked). On TEST (job a0821194,
// 28 Nov) the runner marked "attempted" in the adapter's context before the first publish, and the Meta
// adapter reads that flag as "an earlier run already tried": every first Instagram or Facebook post was
// refused before anything was posted to Meta.
const mocks = vi.hoisted(() => ({ adapter: null as SocialAdapter | null, preflight: vi.fn() }));
vi.mock('./route.js', async importOriginal => ({ ...await importOriginal<typeof import('./route.js')>(), inHouseSwitchOn: () => true }));
vi.mock('../social/adapters/registry.js', async importOriginal => ({
  ...await importOriginal<typeof import('../social/adapters/registry.js')>(),
  getSocialAdapter: () => mocks.adapter,
}));
vi.mock('../marketingCompliance/assertPreflight.js', () => ({ assertPreflight: mocks.preflight }));

import { createMetaAdapter } from '../social/adapters/meta';
import { runJob } from './runner';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = Date.parse('2026-11-28T14:45:00Z');
const instagramId = '17841400000000001';
const pageId = '134895793791914';
const containerId = '17889615691921648';
const mediaId = '17900000000000001';
const pagePostId = `${pageId}_123456789012345`;

const job = (platform: 'instagram' | 'facebook', patch: Partial<Job> = {}): Job => ({
  id: uuid(1), execution_id: uuid(2), content_id: uuid(3), publication_id: uuid(4),
  status: 'publishing', lease_token: uuid(5), create_attempted_at: null, provider_id: null,
  snapshot: {
    platform, scheduled_at: new Date(NOW - 60_000).toISOString(), caption: 'Approved synthetic caption',
    destination: { bundle_account_id: `inhouse:${uuid(6)}`, connection_id: uuid(6), external_id: platform === 'instagram' ? instagramId : pageId, handle: 'Synthetic Brand' },
    files: [{ asset_id: uuid(7), file_id: uuid(8), bucket: 'test', path: 'approved.jpg', mime_type: 'image/jpeg', size_bytes: 100, etag: null }],
  },
  ...patch,
});

// One timeline for the database writes and Meta's requests, to check what is saved before each send.
const events: string[] = [];

function database() {
  const writes: Record<string, unknown>[] = [];
  const rows: Record<string, Record<string, unknown>> = {
    files: { id: uuid(8), storage_bucket: 'test', storage_path: 'approved.jpg', mime_type: 'image/jpeg', size_bytes: 100, content_etag: null, aspect_ratio: '1:1' },
    mos_assets: { id: uuid(7), file_id: uuid(8), kind: 'photo', mime_type: 'image/jpeg', size_bytes: 100, aspect_ratio: '1:1' },
  };
  const db = {
    rpc: vi.fn(async (name: string, args: { p_action: string; p_payload: Record<string, unknown> }) => {
      if (name === 'app_marketing_content_current') return { data: { current: true, title: 'Synthetic' }, error: null };
      writes.push({ action: args.p_action, ...args.p_payload });
      events.push(String(args.p_action));
      return { data: {}, error: null };
    }),
    from: (name: string) => {
      const query = {
        select: () => query, eq: () => query, gt: () => query,
        update: (row: { provider_status?: string }) => { events.push(`checkpoint ${row.provider_status}`); return query; },
        single: async () => name === 'app_instagram_jobs'
          ? { data: { id: uuid(1) }, error: null }
          : { data: rows[name] ?? null, error: rows[name] ? null : { message: 'missing' } },
      };
      return query;
    },
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: 'https://example.com/approved.jpg' }, error: null }) }) },
  } as unknown as SupabaseClient;
  return { db, writes, last: () => writes.at(-1)! };
}

function meta(platform: 'instagram' | 'facebook') {
  const posts: string[] = [];
  const transport = vi.fn(async (request: MetaGraphRequest): Promise<MetaGraphResponse> => {
    const key = `${request.method} ${request.path}`;
    if (request.method === 'POST') { posts.push(request.path); events.push(`POST ${request.path}`); }
    if (key === `POST ${instagramId}/media`) return { status: 200, body: { id: containerId } };
    if (key === `POST ${instagramId}/media_publish`) return { status: 200, body: { id: mediaId } };
    if (key === `GET ${mediaId}`) return { status: 200, body: { id: mediaId, permalink: 'https://www.instagram.com/p/synthetic/', media_type: 'IMAGE', media_product_type: 'FEED', timestamp: '2026-11-28T14:45:01Z', caption: 'Approved synthetic caption' } };
    if (key === `GET ${instagramId}/media`) return { status: 200, body: { data: [] } };
    if (key === `POST ${pageId}/photos`) return { status: 200, body: { id: '123456789012345', post_id: pagePostId } };
    if (key === `GET ${pagePostId}`) return { status: 200, body: { id: pagePostId, message: 'Approved synthetic caption', created_time: '2026-11-28T14:45:01Z', permalink_url: 'https://www.facebook.com/synthetic' } };
    if (key === `GET ${pageId}/feed`) return { status: 200, body: { data: [] } };
    throw new Error(`Unexpected fake Graph request: ${key}`);
  });
  mocks.adapter = createMetaAdapter(platform, {
    enabled: () => true,
    transport: transport as MetaGraphTransport,
    resolveAccount: async () => ({ connectionId: uuid(6), externalId: platform === 'instagram' ? instagramId : pageId, token: 'synthetic-token' }),
    sleep: async () => {},
    now: () => NOW,
  });
  return { posts };
}

beforeEach(() => {
  vi.clearAllMocks();
  events.length = 0;
  mocks.preflight.mockResolvedValue(undefined);
});

describe("the first post on Wassel's own Meta connection", () => {
  it('creates and publishes the Instagram post on the first attempt', async () => {
    const m = meta('instagram');
    const f = database();
    await runJob(f.db, job('instagram'), undefined, NOW);
    expect(m.posts).toEqual([`${instagramId}/media`, `${instagramId}/media_publish`]);
    // The attempt is saved before Meta is asked, and the container before it is published.
    expect(events).toEqual(['attempt', `POST ${instagramId}/media`, 'checkpoint CONTAINER_CREATED', 'checkpoint PUBLISH_ATTEMPTED',
      `POST ${instagramId}/media_publish`, 'checkpoint POSTED', 'finish']);
    expect(f.writes.map(w => w.action)).toEqual(['attempt', 'finish']);
    expect(f.last()).toMatchObject({ status: 'posted', provider_id: mediaId });
  });

  it('publishes the Facebook Page post on the first attempt', async () => {
    const m = meta('facebook');
    const f = database();
    await runJob(f.db, job('facebook'), undefined, NOW);
    expect(m.posts).toEqual([`${pageId}/photos`]);
    expect(events).toEqual(['attempt', `POST ${pageId}/photos`, 'checkpoint POSTED', 'finish']);
    expect(f.writes.map(w => w.action)).toEqual(['attempt', 'finish']);
    expect(f.last()).toMatchObject({ status: 'posted', provider_id: pagePostId });
  });

  it('posts nothing on a later run after an earlier attempt left no Meta id (as on job a0821194)', async () => {
    for (const platform of ['instagram', 'facebook'] as const) {
      const m = meta(platform);
      const f = database();
      await runJob(f.db, job(platform, { status: 'uncertain', create_attempted_at: new Date(NOW - 120_000).toISOString() }), undefined, NOW);
      expect(m.posts).toEqual([]);
      expect(f.writes.map(w => w.action)).toEqual(['finish']);
      expect(f.last()).toMatchObject({ status: 'uncertain' });
    }
  });
});

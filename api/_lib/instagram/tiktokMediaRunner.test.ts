import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SocialPost } from '../social/adapters/types';
import type { Job } from './runner';
import { parseTikTokMediaToken, tiktokMediaSignatureMatches } from '../tiktokMedia/link';

// TT-D2: a TikTok post through Wassel's own connection hands TikTok a link on this deployment's
// /api/tiktok-media/, which TikTok has verified, never a storage address. Bridge posts are unchanged.
const mocks = vi.hoisted(() => ({ status: vi.fn(), prepare: vi.fn(), publish: vi.fn(), preflight: vi.fn() }));
vi.mock('./route.js', async importOriginal => ({ ...await importOriginal<typeof import('./route.js')>(), inHouseSwitchOn: () => true }));
vi.mock('../social/adapters/registry.js', async importOriginal => ({
  ...await importOriginal<typeof import('../social/adapters/registry.js')>(),
  getSocialAdapter: (platform: string) => ({ platform, status: mocks.status, prepare: mocks.prepare, publish: mocks.publish, cancel: vi.fn(), metrics: vi.fn(), limits: vi.fn() }),
}));
vi.mock('../marketingCompliance/assertPreflight.js', () => ({ assertPreflight: mocks.preflight }));

import { runJob } from './runner';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = Date.parse('2026-11-29T12:00:00Z');
const SECRET = 'synthetic-connect-secret';
const inHouse = { bundle_account_id: `inhouse:${uuid(6)}`, connection_id: uuid(6), external_id: 'creator_synthetic', handle: 'Synthetic Creator' };
const bridge = { bundle_account_id: uuid(9), external_id: 'creator_synthetic', handle: 'Synthetic Creator' };
const approved = { asset_id: uuid(7), file_id: uuid(8), bucket: 'test', path: 'approved/video.mp4', mime_type: 'video/mp4', size_bytes: 100, etag: '"etag-1"' };
const job = (destination: Job['snapshot']['destination'] = inHouse): Job => ({
  id: uuid(1), execution_id: uuid(2), content_id: uuid(3), publication_id: uuid(4),
  status: 'publishing', lease_token: uuid(5), create_attempted_at: null, provider_id: null,
  snapshot: {
    platform: 'tiktok', scheduled_at: new Date(destination === inHouse ? NOW - 60_000 : NOW + 86_400_000).toISOString(),
    caption: 'Approved synthetic caption', destination, data: { privacy_level: 'SELF_ONLY' }, files: [approved],
  },
});

function database() {
  const writes: Record<string, unknown>[] = [];
  const signed: string[] = [];
  const rows: Record<string, Record<string, unknown>> = {
    files: { id: uuid(8), storage_bucket: 'test', storage_path: 'approved/video.mp4', mime_type: 'video/mp4', size_bytes: 100, content_etag: '"etag-1"', duration_seconds: 12.5 },
    mos_assets: { id: uuid(7), file_id: uuid(8), kind: 'video', mime_type: 'video/mp4', size_bytes: 100, duration_seconds: 12.5, aspect_ratio: '9:16' },
  };
  const db = {
    rpc: vi.fn(async (name: string, args: { p_action: string; p_payload: Record<string, unknown> }) => {
      if (name === 'app_marketing_content_current') return { data: { current: true, title: 'Synthetic' }, error: null };
      writes.push({ action: args.p_action, ...args.p_payload });
      return { data: {}, error: null };
    }),
    from: (name: string) => {
      const query = { select: () => query, eq: () => query, single: async () => ({ data: rows[name] ?? null, error: rows[name] ? null : { message: 'missing' } }) };
      return query;
    },
    storage: { from: () => ({ createSignedUrl: async (path: string) => { signed.push(path); return { data: { signedUrl: `https://faketestproject00000.supabase.co/storage/v1/object/sign/test/${path}?token=synthetic` }, error: null }; } }) },
  } as unknown as SupabaseClient;
  return { db, writes, signed };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('APP_CONNECT_STATE_SECRET', SECRET);
  mocks.status.mockResolvedValue(null);
  mocks.preflight.mockResolvedValue(undefined);
  mocks.prepare.mockImplementation(async (post: SocialPost) => post);
  mocks.publish.mockResolvedValue({ state: 'pending', externalId: 'v_pub_synthetic', providerStatus: 'PROCESSING_DOWNLOAD', detail: 'TikTok is still processing this video.' });
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('TikTok video links in the publishing runner (TT-D2)', () => {
  it('gives TikTok a signed link on the deployment\'s own media address, not a storage address', async () => {
    const f = database();
    await runJob(f.db, job(), undefined, NOW);
    expect(f.signed).toEqual([]);
    const post = mocks.prepare.mock.calls[0]?.[0] as SocialPost;
    const url = post.media[0]!.url;
    expect(post.media).toEqual([{ url, kind: 'video' }]);
    expect(url).toMatch(/^https:\/\/app\.invalid\/api\/tiktok-media\/00000000-0000-4000-8000-000000000008\.\d{10}\.[A-Za-z0-9_-]{43}$/);
    const token = parseTikTokMediaToken(url.split('/').pop()!)!;
    const file = { fileId: approved.file_id, bucket: approved.bucket, path: approved.path, mimeType: approved.mime_type, sizeBytes: approved.size_bytes, etag: approved.etag };
    expect(await tiktokMediaSignatureMatches(SECRET, 'faketestproject00000', token, file)).toBe(true);
    expect(await tiktokMediaSignatureMatches(SECRET, 'faketestproject00000', token, { ...file, path: 'approved/other.mp4' })).toBe(false);
    // Longer than TikTok's one-hour pull window.
    expect(token.expiresAt).toBeGreaterThan(Math.floor(Date.now() / 1000) + 3600);
    expect(mocks.publish).toHaveBeenCalledOnce();
    expect(f.writes.map(write => write.action)).toEqual(['attempt', 'finish']);
    expect(f.writes.at(-1)).toMatchObject({ status: 'scheduled', provider_id: 'v_pub_synthetic' });
  });

  it('keeps the storage address for a TikTok post on the bridge, which fetches files itself', async () => {
    const f = database();
    await runJob(f.db, job(bridge), undefined, NOW);
    expect(f.signed).toEqual(['approved/video.mp4']);
    expect((mocks.prepare.mock.calls[0]?.[0] as SocialPost).media[0]!.url).toContain('.supabase.co/storage/v1/object/sign/');
  });

  it('sends nothing, and says so, when the deployment cannot make the link', async () => {
    vi.stubEnv('APP_CONNECT_STATE_SECRET', '');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const f = database();
    await runJob(f.db, job(), undefined, NOW);
    expect(mocks.prepare).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(f.writes.map(write => write.action)).toEqual(['finish']);
    expect(f.writes.at(-1)).toMatchObject({ status: 'error', error: 'This deployment cannot give TikTok a link to the video yet. Nothing was sent.' });
  });
});

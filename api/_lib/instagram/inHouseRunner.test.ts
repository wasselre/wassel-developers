import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AdapterNotEnabled, type SocialPost } from '../social/adapters/types';
import type { Job } from './runner';

// The publish path with Wassel's own connection (B1): no bundle.social, the platform's own adapter,
// posting at the time itself, and following each post until it is published or failed.
const mocks = vi.hoisted(() => ({ status: vi.fn(), prepare: vi.fn(), publish: vi.fn(), preflight: vi.fn(), routes: [] as unknown[], switchOn: vi.fn(() => true) }));
vi.mock('./route.js', async importOriginal => ({ ...await importOriginal<typeof import('./route.js')>(), inHouseSwitchOn: mocks.switchOn }));
vi.mock('../social/adapters/registry.js', async importOriginal => ({
  ...await importOriginal<typeof import('../social/adapters/registry.js')>(),
  getSocialAdapter: (platform: string, options: { route?: string }) => {
    mocks.routes.push(options.route);
    return { platform, status: mocks.status, prepare: mocks.prepare, publish: mocks.publish, cancel: vi.fn(), metrics: vi.fn(), limits: vi.fn() };
  },
}));
vi.mock('../marketingCompliance/assertPreflight.js', () => ({ assertPreflight: mocks.preflight }));

import { marketingErrorText } from '../../../src/lib/marketingOS/errors';
import { drain, IN_HOUSE_LATE_MS, inHouseResultFor, lateNote, runJob } from './runner';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = Date.parse('2026-11-13T12:00:00Z');
const inHouse = { bundle_account_id: `inhouse:${uuid(6)}`, connection_id: uuid(6), external_id: '17841400000000001', handle: 'Synthetic Brand' };
const job = (patch: Partial<Job> = {}, at = NOW - 60_000, destination: Job['snapshot']['destination'] = inHouse): Job => ({
  id: uuid(1), execution_id: uuid(2), content_id: uuid(3), publication_id: uuid(4),
  status: 'publishing', lease_token: uuid(5), create_attempted_at: null, provider_id: null,
  snapshot: {
    platform: 'linkedin', scheduled_at: new Date(at).toISOString(), caption: 'Approved synthetic caption', destination,
    files: [{ asset_id: uuid(7), file_id: uuid(8), bucket: 'test', path: 'approved.jpg', mime_type: 'image/jpeg', size_bytes: 100, etag: null }],
  },
  ...patch,
});

function database() {
  const writes: Record<string, unknown>[] = [];
  const rows: Record<string, Record<string, unknown>> = {
    files: { id: uuid(8), storage_bucket: 'test', storage_path: 'approved.jpg', mime_type: 'image/jpeg', size_bytes: 100, content_etag: null },
    mos_assets: { id: uuid(7), file_id: uuid(8), kind: 'photo', mime_type: 'image/jpeg', size_bytes: 100 },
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
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: 'https://example.com/approved.jpg' }, error: null }) }) },
  } as unknown as SupabaseClient;
  return { db, writes, last: () => writes.at(-1)! };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.routes.length = 0;
  mocks.switchOn.mockReturnValue(true);
  mocks.status.mockResolvedValue(null);
  mocks.preflight.mockResolvedValue(undefined);
  mocks.prepare.mockImplementation(async (post: SocialPost) => post);
  mocks.publish.mockResolvedValue({ state: 'confirmed', externalId: 'urn:li:share:7000000000000000001', providerStatus: 'PUBLISHED', publishedAt: '2026-11-13T12:00:05Z' });
});

describe('publishing through Wassel\'s own connection', () => {
  it('posts without bundle.social once the time has come, on the in-house adapter, and records the platform id', async () => {
    const f = database();
    await runJob(f.db, job(), undefined, NOW);
    expect(mocks.routes).toEqual(['in_house']);
    expect(mocks.status).not.toHaveBeenCalled();
    expect(mocks.publish).toHaveBeenCalledOnce();
    expect(f.writes.map(w => w.action)).toEqual(['attempt', 'finish']);
    expect(f.last()).toMatchObject({ status: 'posted', provider_id: 'urn:li:share:7000000000000000001', provider_status: 'POSTED', published_at: '2026-11-13T12:00:05Z' });
  });

  it('waits in the queue until the publishing time, sending nothing', async () => {
    const f = database();
    await runJob(f.db, job({}, NOW + 3_600_000), undefined, NOW);
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.prepare).not.toHaveBeenCalled();
    // Next checked at its own time, so waiting posts never crowd out due ones.
    expect(f.writes).toEqual([expect.objectContaining({ action: 'finish', status: 'scheduled', provider_status: 'WAITING', next_check_at: new Date(NOW + 3_600_000).toISOString() })]);
  });

  it('does not send a post whose time passed more than six hours ago', async () => {
    expect(IN_HOUSE_LATE_MS).toBe(6 * 3_600_000);
    const f = database();
    await runJob(f.db, job({}, NOW - IN_HOUSE_LATE_MS - 60_000), undefined, NOW);
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(f.last()).toMatchObject({ status: 'error' });
    expect(String(f.last().error)).toContain('more than six hours ago');
  });

  it('says how late a post went out when the check ran late', async () => {
    const f = database();
    await runJob(f.db, job({}, NOW - 2 * 3_600_000), undefined, NOW);
    expect(f.last()).toMatchObject({ status: 'posted', error: 'INSTAGRAM:PUBLISHED_LATE 120' });
    expect(lateNote(new Date(NOW - 10 * 60_000).toISOString(), NOW)).toBeNull();
    expect(lateNote(new Date(NOW - 45 * 60_000).toISOString(), NOW)).toBe('INSTAGRAM:PUBLISHED_LATE 45');
    expect(marketingErrorText('INSTAGRAM:PUBLISHED_LATE 125', false)).toBe('Published 2 hours 5 minutes late, because the publishing check ran late.');
    expect(marketingErrorText('INSTAGRAM:PUBLISHED_LATE 120', true)).toBe('نُشر متأخرًا ساعتين لأن فحص النشر تأخر.');
    expect(marketingErrorText('INSTAGRAM:PUBLISHED_LATE 63', true)).toBe('نُشر متأخرًا ساعة واحدة و3 دقائق لأن فحص النشر تأخر.');
    expect(marketingErrorText('INSTAGRAM:PUBLISHED_LATE 61', true)).toBe('نُشر متأخرًا ساعة واحدة ودقيقة واحدة لأن فحص النشر تأخر.');
    expect(marketingErrorText('INSTAGRAM:PUBLISHED_LATE 62', true)).toBe('نُشر متأخرًا ساعة واحدة ودقيقتين لأن فحص النشر تأخر.');
    expect(marketingErrorText('INSTAGRAM:PUBLISHED_LATE 660', true)).toBe('نُشر متأخرًا 11 ساعة لأن فحص النشر تأخر.');
    expect(marketingErrorText('INSTAGRAM:PUBLISHED_LATE 45', true)).toBe('نُشر متأخرًا 45 دقيقة لأن فحص النشر تأخر.');
  });

  it('sends nothing when the platform\'s own switch was turned off while the post waited', async () => {
    mocks.switchOn.mockReturnValue(false);
    const f = database();
    await runJob(f.db, job(), undefined, NOW);
    expect(mocks.prepare).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(f.writes.map(w => w.action)).toEqual(['finish']);
    expect(f.last()).toMatchObject({ status: 'error', error: "Wassel's own LinkedIn connection is switched off. Nothing was sent. Schedule it again." });
  });

  it('turns a switched-off adapter into plain words', async () => {
    mocks.prepare.mockRejectedValue(new AdapterNotEnabled('linkedin', 'prepare'));
    const f = database();
    await runJob(f.db, job(), undefined, NOW);
    expect(f.last()).toMatchObject({ status: 'error', error: "Wassel's own LinkedIn connection is switched off. Nothing was sent. Schedule it again." });
  });

  it('keeps a bridge post on the bridge, and checks a post the partner holds again at its time', async () => {
    const f = database();
    const later = NOW + 86_400_000;
    mocks.status.mockResolvedValue({ state: 'pending', externalId: uuid(10), providerStatus: 'SCHEDULED' });
    await runJob(f.db, job({}, later, { bundle_account_id: uuid(9), external_id: 'x', handle: 'brand' }), undefined, NOW);
    expect(mocks.routes).toEqual(['bundle']);
    expect(mocks.status).toHaveBeenCalledOnce();
    expect(f.last()).toMatchObject({ status: 'scheduled', provider_status: 'SCHEDULED', next_check_at: new Date(later).toISOString() });
  });

  it('follows a processing post until the platform confirms it', async () => {
    mocks.publish.mockResolvedValue({ state: 'pending', externalId: 'v_pub_synthetic', providerStatus: 'PROCESSING_UPLOAD', detail: 'TikTok is still processing this video.' });
    const first = database();
    await runJob(first.db, { ...job(), snapshot: { ...job().snapshot, platform: 'tiktok' } }, undefined, NOW);
    expect(first.last()).toMatchObject({ status: 'scheduled', provider_id: 'v_pub_synthetic', error: 'TikTok is still processing this video.' });

    mocks.status.mockResolvedValue({ state: 'confirmed', externalId: 'v_pub_synthetic', providerStatus: 'PUBLISH_COMPLETE' });
    const later = database();
    await runJob(later.db, { ...job({ provider_id: 'v_pub_synthetic', provider_status: 'PROCESSING_UPLOAD', create_attempted_at: new Date(NOW).toISOString(), status: 'publishing' }), snapshot: { ...job().snapshot, platform: 'tiktok' } }, undefined, NOW + 300_000);
    expect(mocks.status).toHaveBeenCalledWith('v_pub_synthetic', expect.anything());
    expect(mocks.publish).toHaveBeenCalledOnce();
    expect(later.last()).toMatchObject({ status: 'posted', provider_id: 'v_pub_synthetic', provider_status: 'POSTED', published_at: new Date(NOW + 300_000).toISOString() });
  });

  it('records a refusal in plain words', async () => {
    mocks.publish.mockResolvedValue({ state: 'failed', externalId: 'urn:li:share:1', providerStatus: 'PUBLISH_FAILED' });
    const f = database();
    await runJob(f.db, job(), undefined, NOW);
    expect(f.last()).toMatchObject({ status: 'error', provider_id: 'urn:li:share:1' });
    expect(String(f.last().error)).toBe('LinkedIn refused this post. Check the account and the files, then schedule it again.');
  });

  it('a Snapchat post stopped before the post itself was not posted, and can be cancelled', async () => {
    mocks.status.mockRejectedValue(new AdapterNotEnabled('snapchat', 'status'));
    const snap = (patch: Partial<Job>) => ({ ...job({ create_attempted_at: new Date(NOW).toISOString(), provider_id: 'media_1', provider_status: 'MEDIA_UPLOADED', ...patch }), snapshot: { ...job().snapshot, platform: 'snapchat' } });
    const f = database();
    await runJob(f.db, snap({}), undefined, NOW);
    expect(f.last()).toMatchObject({ status: 'error', error: 'It was not posted. Schedule it again.' });
    const c = database();
    await runJob(c.db, snap({ status: 'cancelling' }), undefined, NOW);
    expect(c.last()).toMatchObject({ status: 'cancelled' });
  });

  it('says so plainly when the platform gives no way to check a post', async () => {
    mocks.status.mockRejectedValue(new AdapterNotEnabled('snapchat', 'status'));
    const f = database();
    await runJob(f.db, { ...job({ create_attempted_at: new Date(NOW).toISOString(), provider_id: 'media_1' }), snapshot: { ...job().snapshot, platform: 'snapchat' } }, undefined, NOW);
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(f.last()).toMatchObject({ status: 'uncertain' });
    expect(String(f.last().error)).toContain('Snapchat');
    expect(String(f.last().error)).toContain('mark it as published or not published');
  });
});

describe('the cron works through due posts', () => {
  it('runs due posts one after another until none is left, the job limit, or the time budget', async () => {
    const queue = [1, 2, 3].map(n => job({ id: uuid(100 + n) }, NOW + 3_600_000));
    const claimed: string[] = [];
    const db = {
      rpc: vi.fn(async (_name: string, args: { p_action: string }) => {
        if (args.p_action === 'claim') { const next = queue.shift() ?? null; if (next) claimed.push(next.id); return { data: next, error: null }; }
        return { data: {}, error: null };
      }),
      from: () => ({}),
    } as unknown as SupabaseClient;
    expect(await drain(db, undefined, false, 20, 45_000)).toBe(3);
    expect(claimed).toHaveLength(3);
    queue.push(...[4, 5, 6].map(n => job({ id: uuid(100 + n) }, NOW + 3_600_000)));
    expect(await drain(db, undefined, false, 2, 45_000)).toBe(2);
    let t = 0;
    queue.length = 0; queue.push(...[7, 8].map(n => job({ id: uuid(100 + n) }, NOW + 3_600_000)));
    expect(await drain(db, undefined, false, 20, 45_000, () => (t += 50_000))).toBe(1);
  });
});

describe('in-house result words', () => {
  it('needs a platform id to call a post published, and keeps links on the platform\'s own host', () => {
    expect(inHouseResultFor({ state: 'confirmed' }, 'snapchat', null, NOW)).toMatchObject({ status: 'uncertain' });
    expect(inHouseResultFor({ state: 'confirmed' }, 'snapchat', 'media_9', NOW)).toMatchObject({ status: 'posted', provider_id: 'media_9', published_at: new Date(NOW).toISOString() });
    expect(inHouseResultFor({ state: 'confirmed', externalId: '1', url: 'https://www.instagram.com/p/abc/' }, 'instagram', null, NOW).external_url).toBe('https://www.instagram.com/p/abc/');
    expect(inHouseResultFor({ state: 'confirmed', externalId: '1', url: 'https://evil.example/p/abc/' }, 'instagram', null, NOW).external_url).toBeNull();
    expect(inHouseResultFor({ state: 'confirmed', externalId: '1', url: 'https://x.com/brand/status/1' }, 'x', null, NOW).external_url).toBe('https://x.com/brand/status/1');
    expect(inHouseResultFor({ state: 'unknown' }, 'facebook', null, NOW)).toMatchObject({ status: 'uncertain', error: expect.stringContaining('Facebook') });
  });
});

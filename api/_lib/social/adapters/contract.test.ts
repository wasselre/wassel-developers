import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { instagramAccount as account } from '../../../../src/lib/isolation/deployment';
import * as liveProvider from '../../instagram/provider';
import { runJob, type Job } from '../../instagram/runner';
import { createBundleAdapter, type BundleProvider } from './bundle';
import { metaAdapter, facebookMetaAdapter } from './meta';
import { tiktokAdapter } from './tiktok';
import { snapchatAdapter } from './snapchat';
import { linkedinAdapter } from './linkedin';
import { xAdapter } from './x';
import { AdapterNotEnabled, type SocialAdapter, type SocialAdapterContext, type SocialPost } from './types';

export interface SocialAdapterContractFixture {
  adapter: SocialAdapter;
  post: SocialPost;
  ctx: SocialAdapterContext;
  externalId?: string;
  supportsCancel?: boolean;
  supportsStatus?: boolean;
  useConfirmedResponse(): void;
  useUnclearResponse(): void;
  publishCalls(): number;
  cancelCalls(): number;
}

export function runSocialAdapterContract(name: string, fixture: () => SocialAdapterContractFixture): void {
  describe(`SocialAdapter contract: ${name}`, () => {
    it('publishes a confirmed post through the fake transport', async () => {
      const f = fixture();
      f.useConfirmedResponse();
      const prepared = f.adapter.prepare ? await f.adapter.prepare(f.post, f.ctx) : f.post;
      const result = await f.adapter.publish(prepared, f.ctx);
      expect(result).toMatchObject({ state: 'confirmed', ...(f.supportsStatus === false ? {} : { externalId: expect.any(String) }) });
      expect(f.publishCalls()).toBe(1);
    });
    it('classifies an unclear create answer as unknown without retrying it', async () => {
      const f = fixture();
      f.useUnclearResponse();
      const prepared = f.adapter.prepare ? await f.adapter.prepare(f.post, f.ctx) : f.post;
      await expect(f.adapter.publish(prepared, f.ctx)).resolves.toMatchObject({ state: 'unknown' });
      expect(f.publishCalls()).toBe(1);
    });
    it('reads status from the same external object or refuses an undocumented status read', async () => {
      const f = fixture();
      f.useConfirmedResponse();
      if (f.supportsStatus === false) {
        await expect(f.adapter.status(null, { ...f.ctx, attempted: false })).resolves.toBeNull();
        await expect(f.adapter.status(f.externalId ?? 'existing-object', f.ctx)).rejects.toBeInstanceOf(AdapterNotEnabled);
      } else {
        await expect(f.adapter.status(f.externalId ?? '00000000-0000-4000-8000-000000000008', f.ctx)).resolves.toMatchObject({ state: 'confirmed' });
      }
      expect(f.publishCalls()).toBe(0);
    });
    it('cancels the same external object or refuses an undocumented cancellation', async () => {
      const f = fixture();
      const id = f.externalId ?? '00000000-0000-4000-8000-000000000008';
      if (f.supportsCancel === false) {
        await expect(f.adapter.cancel(id, f.ctx)).rejects.toBeInstanceOf(AdapterNotEnabled);
        expect(f.cancelCalls()).toBe(0);
      } else {
        await f.adapter.cancel(id, f.ctx);
        expect(f.cancelCalls()).toBe(1);
      }
      expect(f.publishCalls()).toBe(0);
    });
  });
}

const externalId = '00000000-0000-4000-8000-000000000008';
const referenceKey = 'app-ig-00000000-0000-4000-8000-000000000001';
const channel: liveProvider.Channel = {
  platform: 'instagram', type: 'INSTAGRAM', accountId: account.bundleAccountId,
  externalId: account.externalId, handle: account.handle,
};
const providerPost = (): liveProvider.ProviderPost => ({
  id: externalId, teamId: account.teamId, organizationId: account.organizationId, referenceKey,
  status: 'POSTED', postedDate: '2026-11-11T10:00:00Z',
  externalData: { INSTAGRAM: { permalink: 'https://www.instagram.com/p/synthetic/' } },
  socialAccounts: [{ socialAccountId: account.bundleAccountId }],
});
const team = (): liveProvider.Team => ({
  id: account.teamId, organizationId: account.organizationId,
  socialAccounts: [{ id: account.bundleAccountId, type: 'INSTAGRAM', externalId: account.externalId, username: account.handle }],
});

function bundleFixture(): SocialAdapterContractFixture & { api: BundleProvider } {
  let outcome: 'confirmed' | 'unclear' = 'confirmed';
  const api: BundleProvider = {
    getTeam: vi.fn(async () => team()),
    verifyTeam: liveProvider.verifyTeam,
    channelOf: liveProvider.channelOf,
    upload: vi.fn(async () => '00000000-0000-4000-8000-000000000009'),
    create: vi.fn(async () => {
      if (outcome === 'unclear') throw new liveProvider.ProviderError(0);
      return providerPost();
    }),
    findPost: vi.fn(async () => providerPost()),
    getPost: vi.fn(async () => providerPost()),
    remove: vi.fn(async () => null),
    postAnalytics: vi.fn(async () => ({ items: [] })),
  };
  return {
    api,
    adapter: createBundleAdapter('instagram', api),
    post: {
      referenceKey, scheduledAt: '2026-11-12T10:00:00Z', caption: 'Approved synthetic caption', placement: 'feed',
      media: [{ url: 'https://faketestproject00000.supabase.co/storage/v1/object/sign/test/approved.jpg?token=synthetic', kind: 'design' }],
    },
    ctx: { referenceKey, channel },
    useConfirmedResponse: () => { outcome = 'confirmed'; },
    useUnclearResponse: () => { outcome = 'unclear'; },
    publishCalls: () => vi.mocked(api.create).mock.calls.length,
    cancelCalls: () => vi.mocked(api.remove).mock.calls.length,
  };
}

runSocialAdapterContract('bundle.social', bundleFixture);

describe('unclear handoff recovery', () => {
  it('never republishes after the durable create attempt', async () => {
    const f = bundleFixture();
    vi.mocked(f.api.findPost).mockResolvedValue(null);
    const file = {
      asset_id: '00000000-0000-4000-8000-000000000002', file_id: '00000000-0000-4000-8000-000000000003',
      bucket: 'test', path: 'approved.jpg', mime_type: 'image/jpeg', size_bytes: 100, etag: null,
    };
    const job: Job = {
      id: '00000000-0000-4000-8000-000000000001', execution_id: '00000000-0000-4000-8000-000000000004',
      content_id: '00000000-0000-4000-8000-000000000005', publication_id: '00000000-0000-4000-8000-000000000006',
      status: 'publishing', lease_token: '00000000-0000-4000-8000-000000000007', create_attempted_at: null, provider_id: null,
      snapshot: { platform: 'instagram', scheduled_at: new Date(Date.now() + 86_400_000).toISOString(), caption: 'Approved synthetic caption', files: [file] },
    };
    const writes: Record<string, unknown>[] = [];
    const db = {
      rpc: vi.fn(async (name: string, args: { p_action: string; p_payload: Record<string, unknown> }) => {
        if (name === 'app_marketing_content_current') return { data: { current: true, title: 'Synthetic' }, error: null };
        writes.push({ action: args.p_action, ...args.p_payload });
        return { data: {}, error: null };
      }),
      from: (name: string) => {
        const source: Record<string, unknown>[] = name === 'files'
          ? [{ id: file.file_id, storage_bucket: file.bucket, storage_path: file.path, mime_type: file.mime_type, size_bytes: 100, content_etag: null }]
          : name === 'mos_assets'
            ? [{ id: file.asset_id, file_id: file.file_id, kind: 'design', mime_type: file.mime_type, size_bytes: 100 }]
            : name === 'mos_content'
              ? [{ id: job.content_id, project_id: null, campaign_id: null, rega_ad_licence: '1234567', data: { caption: job.snapshot.caption, picture_has_rega: true } }]
              : name === 'app_marketing_compliance_settings'
                ? [{ id: true, first_campaign_review: true, review_threshold_sar: 5000, banned_phrases: [] }]
                : [];
        let rows = [...source];
        const query = {
          select: () => query,
          eq: (key: string, value: unknown) => { rows = rows.filter(row => row[key] === value); return query; },
          neq: (key: string, value: unknown) => { rows = rows.filter(row => row[key] !== value); return query; },
          is: (key: string, value: unknown) => { rows = rows.filter(row => row[key] === value); return query; },
          order: () => query,
          limit: (count: number) => { rows = rows.slice(0, count); return query; },
          maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
          single: async () => ({ data: rows[0] ?? null, error: rows[0] ? null : { message: 'Synthetic row not found' } }),
        };
        return query;
      },
      storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: f.post.media[0]!.url }, error: null }) }) },
    } as unknown as SupabaseClient;

    f.useUnclearResponse();
    await runJob(db, job, f.api as typeof liveProvider);
    expect(f.publishCalls()).toBe(1);
    expect(writes.at(-1)).toMatchObject({ action: 'finish', status: 'uncertain' });

    await runJob(db, { ...job, create_attempted_at: '2026-11-11T10:00:00Z' }, f.api as typeof liveProvider);
    expect(f.publishCalls()).toBe(1);
    expect(writes.at(-1)).toMatchObject({ action: 'finish', status: 'uncertain' });
  });
});

describe('disabled social adapters', () => {
  it.each([tiktokAdapter, snapchatAdapter, linkedinAdapter, xAdapter])(
    '$platform refuses work with a typed error', async (adapter) => {
      await expect(adapter.publish({} as SocialPost, {} as SocialAdapterContext)).rejects.toBeInstanceOf(AdapterNotEnabled);
      expect(() => adapter.limits()).toThrow(AdapterNotEnabled);
    },
  );
  it.each([metaAdapter, facebookMetaAdapter])('$platform is off by default', async adapter => {
    await expect(adapter.publish({} as SocialPost, {} as SocialAdapterContext)).rejects.toBeInstanceOf(AdapterNotEnabled);
    expect(adapter.limits().length).toBeGreaterThan(0);
  });
});

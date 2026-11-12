import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SocialAdapterContext, SocialPost } from '../social/adapters/types';
import type { Job } from './runner';

const mocks = vi.hoisted(() => ({
  status: vi.fn(),
  publish: vi.fn(),
  preflight: vi.fn(),
}));
vi.mock('../social/adapters/registry.js', async importOriginal => ({
  ...await importOriginal<typeof import('../social/adapters/registry.js')>(),
  getSocialAdapter: () => ({ platform: 'instagram', status: mocks.status, publish: mocks.publish, cancel: vi.fn(), metrics: vi.fn(), limits: vi.fn() }),
}));
vi.mock('../marketingCompliance/assertPreflight.js', () => ({ assertPreflight: mocks.preflight }));

import { runJob } from './runner';

const job: Job = {
  id: '00000000-0000-4000-8000-000000000001', execution_id: '00000000-0000-4000-8000-000000000004',
  content_id: '00000000-0000-4000-8000-000000000005', publication_id: '00000000-0000-4000-8000-000000000006',
  status: 'publishing', lease_token: '00000000-0000-4000-8000-000000000007',
  create_attempted_at: '2026-11-11T10:00:00Z', provider_id: 'container:17889615691921648', provider_status: 'CONTAINER_CREATED',
  snapshot: {
    platform: 'instagram', scheduled_at: '2026-11-11T10:00:00Z', caption: 'Approved caption', files: [],
    destination: { bundle_account_id: 'registry-account', external_id: '17841405822304914' },
  },
};

function database(saved = true) {
  const rpcWrites: { action: string; payload: Record<string, unknown> }[] = [];
  const update = vi.fn(() => query);
  const eq = vi.fn(() => query);
  const gt = vi.fn(() => query);
  const select = vi.fn(() => query);
  const single = vi.fn(async () => ({ data: saved ? { id: job.id } : null, error: saved ? null : { message: 'stale lease' } }));
  const query = { update, eq, gt, select, single };
  const db = {
    rpc: vi.fn(async (_name: string, args: { p_action: string; p_payload: Record<string, unknown> }) => {
      rpcWrites.push({ action: args.p_action, payload: args.p_payload });
      return { data: {}, error: null };
    }),
    from: vi.fn((name: string) => {
      expect(name).toBe('app_instagram_jobs');
      return query;
    }),
  } as unknown as SupabaseClient;
  return { db, rpcWrites, update, eq, gt, single };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.status.mockResolvedValue(null);
  mocks.preflight.mockResolvedValue(undefined);
  mocks.publish.mockImplementation(async (_post: SocialPost, ctx: SocialAdapterContext) => {
    await ctx.checkpoint?.('container:17889615691921648', 'PUBLISH_ATTEMPTED');
    return { state: 'unknown', externalId: 'container:17889615691921648', providerStatus: 'PUBLISH_ATTEMPTED' };
  });
});

describe('Meta container recovery in the publishing runner', () => {
  it('resumes the saved container without a second durable create attempt', async () => {
    const f = database();
    await runJob(f.db, { ...job });
    expect(mocks.status).toHaveBeenCalledWith(job.provider_id, expect.objectContaining({ providerStatus: 'CONTAINER_CREATED', caption: 'Approved caption' }));
    expect(mocks.publish).toHaveBeenCalledWith(expect.objectContaining({ media: [], caption: 'Approved caption' }), expect.anything());
    expect(f.update).toHaveBeenCalledWith({ provider_id: 'container:17889615691921648', provider_status: 'PUBLISH_ATTEMPTED' });
    expect(f.eq).toHaveBeenCalledWith('lease_token', job.lease_token);
    expect(f.gt).toHaveBeenCalledWith('lease_until', expect.any(String));
    expect(f.rpcWrites.map(write => write.action)).toEqual(['finish']);
    expect(f.rpcWrites[0]!.payload).toMatchObject({ status: 'uncertain', provider_status: 'PUBLISH_ATTEMPTED' });
  });

  it('does not publish or mark another attempt when the publish answer is already uncertain', async () => {
    const f = database();
    await runJob(f.db, { ...job, provider_status: 'PUBLISH_ATTEMPTED' });
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(f.update).not.toHaveBeenCalled();
    expect(f.rpcWrites.map(write => write.action)).toEqual(['finish']);
    expect(f.rpcWrites[0]!.payload.status).toBe('uncertain');
  });

  it('fails closed when the checkpoint lease is stale', async () => {
    const f = database(false);
    await runJob(f.db, { ...job });
    expect(f.single).toHaveBeenCalledOnce();
    expect(f.rpcWrites.map(write => write.action)).toEqual(['finish']);
    expect(f.rpcWrites[0]!.payload).toMatchObject({ status: 'uncertain', error: 'INSTAGRAM:STALE_LEASE' });
  });
});

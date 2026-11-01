import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { metaAds } from '../../../src/lib/isolation/deployment';
import { MetaApiError } from '../marketing/metaMarketingApi';
import { applyChange, recheckChange, type ChangeClient, type ChangeRow, type ChangeStore, type MetaNode } from './management';

const ID = '1234567';
const node = (patch: Partial<MetaNode> = {}): MetaNode => ({ id: ID, account_id: metaAds.adAccountId, name: 'Old', status: 'ACTIVE', daily_budget: '10000', ...patch });

function fixture(after: MetaNode = node()) {
  const calls: string[] = [];
  const store: ChangeStore = {
    level: vi.fn(async () => 'campaign' as const),
    open: vi.fn(async () => { calls.push('open'); return 'c1'; }),
    finish: vi.fn(async () => undefined),
    mirror: vi.fn(async () => undefined),
    change: vi.fn(async (): Promise<ChangeRow> => ({ id: 'c1', meta_id: ID, level: 'campaign', action: 'pause', requested: { status: 'PAUSED' }, status: 'uncertain', created_at: '' })),
  };
  let reads = 0;
  const client = {
    readNode: vi.fn(async () => (reads++ === 0 ? node() : after)),
    manageNode: vi.fn(async () => { calls.push('send'); }),
  } as unknown as ChangeClient;
  return { store, client, calls };
}

describe('one change at Meta', () => {
  beforeEach(() => { vi.stubEnv('APP_META_MANAGE_ENABLED', 'true'); vi.stubEnv('APP_META_SPENDING_ENABLED', 'true'); });
  afterEach(() => vi.unstubAllEnvs());

  it('records the attempt before sending, then confirms by reading back', async () => {
    const f = fixture(node({ status: 'PAUSED' }));
    const out = await applyChange(ID, { action: 'pause' }, 'u1', f.store, f.client);
    expect(out.status).toBe('confirmed');
    expect(f.calls).toEqual(['open', 'send']);
    expect(f.store.finish).toHaveBeenCalledWith('c1', 'confirmed', null);
    expect(f.store.mirror).toHaveBeenCalled();
  });
  it('stays uncertain when Meta does not show the change', async () => {
    const f = fixture(node({ status: 'ACTIVE' }));
    const out = await applyChange(ID, { action: 'pause' }, 'u1', f.store, f.client);
    expect(out).toMatchObject({ status: 'uncertain', reason: 'change_not_confirmed' });
    expect(f.store.mirror).not.toHaveBeenCalled();
  });
  it('knows a refusal from an unknown outcome', async () => {
    const refused = fixture();
    vi.mocked(refused.client.manageNode).mockRejectedValue(new MetaApiError('nope', 100, null, null, null, 400, null));
    await expect(applyChange(ID, { action: 'rename', name: 'New' }, 'u1', refused.store, refused.client)).resolves.toMatchObject({ status: 'rejected', reason: 'meta_error_100' });
    const lost = fixture();
    vi.mocked(lost.client.manageNode).mockRejectedValue(new Error('socket hang up'));
    await expect(applyChange(ID, { action: 'rename', name: 'New' }, 'u1', lost.store, lost.client)).resolves.toMatchObject({ status: 'uncertain', reason: 'change_unconfirmed' });
  });
  it('a recheck reads and never sends', async () => {
    const f = fixture(node({ status: 'PAUSED' }));
    await expect(recheckChange('c1', f.store, f.client)).resolves.toMatchObject({ status: 'uncertain' });
    expect(f.client.manageNode).not.toHaveBeenCalled();
    const second = await recheckChange('c1', f.store, f.client);
    expect(second.status).toBe('confirmed');
    expect(f.client.manageNode).not.toHaveBeenCalled();
  });
  it('refuses what is not this company\'s', async () => {
    const unknown = fixture();
    vi.mocked(unknown.store.level).mockResolvedValue(null);
    await expect(applyChange(ID, { action: 'pause' }, 'u1', unknown.store, unknown.client)).rejects.toMatchObject({ status: 404 });
    const foreign = fixture();
    vi.mocked(foreign.client.readNode).mockResolvedValue(node({ account_id: '999' }));
    await expect(applyChange(ID, { action: 'pause' }, 'u1', foreign.store, foreign.client)).rejects.toMatchObject({ status: 403 });
    expect(foreign.calls).toEqual([]);
  });
  it('refuses a budget on an object with none, and a budget out of range', async () => {
    const none = fixture();
    vi.mocked(none.client.readNode).mockResolvedValue(node({ daily_budget: undefined }));
    await expect(applyChange(ID, { action: 'budget', dailyBudget: 50 }, 'u1', none.store, none.client)).rejects.toMatchObject({ status: 409 });
    const f = fixture();
    await expect(applyChange(ID, { action: 'budget', dailyBudget: -1 }, 'u1', f.store, f.client)).rejects.toMatchObject({ status: 400 });
    await expect(applyChange(ID, { action: 'budget', dailyBudget: 60_000 }, 'u1', f.store, f.client)).rejects.toMatchObject({ status: 400 });
  });
});

describe('the switches', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('off by default: nothing is sent', async () => {
    const f = fixture();
    await expect(applyChange(ID, { action: 'pause' }, 'u1', f.store, f.client)).rejects.toMatchObject({ status: 503 });
    expect(f.calls).toEqual([]);
  });
  it('management alone pauses and renames, and spends nothing', async () => {
    vi.stubEnv('APP_META_MANAGE_ENABLED', 'true');
    const f = fixture(node({ status: 'PAUSED' }));
    await expect(applyChange(ID, { action: 'pause' }, 'u1', f.store, f.client)).resolves.toMatchObject({ status: 'confirmed' });
    await expect(applyChange(ID, { action: 'resume' }, 'u1', f.store, f.client)).rejects.toMatchObject({ status: 503 });
    await expect(applyChange(ID, { action: 'budget', dailyBudget: 50 }, 'u1', f.store, f.client)).rejects.toMatchObject({ status: 503 });
  });
  it('the spending switch means nothing without management', async () => {
    vi.stubEnv('APP_META_SPENDING_ENABLED', 'true');
    const f = fixture();
    await expect(applyChange(ID, { action: 'resume' }, 'u1', f.store, f.client)).rejects.toMatchObject({ status: 503 });
  });
});

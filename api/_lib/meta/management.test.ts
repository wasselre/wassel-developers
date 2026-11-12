import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { metaAds } from '../../../src/lib/isolation/deployment';
import { MetaApiError } from '../marketing/metaMarketingApi';
import { applyChange, recheckChange, type ChangeClient, type ChangeRow, type ChangeStore, type MetaNode, type SpendingGuard } from './management';

const ID = '1234567';
const END = '2099-01-01T00:00:00Z';
const node = (patch: Partial<MetaNode> = {}): MetaNode => ({ id: ID, account_id: metaAds.adAccountId, name: 'Old', status: 'ACTIVE', lifetime_budget: '10000', ...patch });

function fixture(after: MetaNode = node()) {
  const calls: string[] = [];
  const store: ChangeStore = {
    level: vi.fn(async () => 'campaign' as const),
    unresolved: vi.fn(async (): Promise<ChangeRow | null> => null),
    stale: vi.fn(async (): Promise<{ content_id: string; title: string }[]> => []),
    open: vi.fn(async () => { calls.push('open'); return 'c1'; }),
    finish: vi.fn(async () => undefined),
    mirror: vi.fn(async () => undefined),
    change: vi.fn(async (): Promise<ChangeRow> => ({ id: 'c1', meta_id: ID, level: 'campaign', action: 'pause', requested: { status: 'PAUSED' }, status: 'uncertain', created_at: '' })),
  };
  let reads = 0;
  const client = {
    readNode: vi.fn(async () => (reads++ === 0 ? node() : after)),
    listObjects: vi.fn(async () => [{ id: '7654321', account_id: metaAds.adAccountId, campaign_id: ID, status: 'PAUSED', end_time: END }] as MetaNode[]),
    getAdAccount: vi.fn(async () => ({ id: `act_${metaAds.adAccountId}`, currency: 'SAR' })),
    manageNode: vi.fn(async () => { calls.push('send'); }),
  } as unknown as ChangeClient;
  const billing: SpendingGuard = { activate: vi.fn(async () => { calls.push('hold'); }), increase: vi.fn(async () => { calls.push('hold'); }) };
  return { store, client, billing, calls };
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
  it('sends nothing while an earlier change is still attempted or uncertain', async () => {
    for (const status of ['attempted', 'uncertain']) {
      const f = fixture(node({ status: 'PAUSED' }));
      vi.mocked(f.store.unresolved).mockResolvedValue({ id: 'c0', meta_id: ID, level: 'campaign', action: 'pause', requested: { status: 'PAUSED' }, status, created_at: '' });
      await expect(applyChange(ID, { action: 'resume' }, 'u1', f.store, f.client)).rejects.toMatchObject({ status: 409 });
      expect(f.calls).toEqual([]);
      expect(f.client.readNode).not.toHaveBeenCalled();
    }
  });
  it('turns nothing on whose designs no longer match their project, and pausing still works', async () => {
    const f = fixture(node({ status: 'ACTIVE' }));
    vi.mocked(f.store.stale).mockResolvedValue([{ content_id: 'c9', title: 'Launch post' }]);
    await expect(applyChange(ID, { action: 'resume' }, 'u1', f.store, f.client)).rejects.toMatchObject({ status: 409 });
    expect(f.calls).toEqual([]);
    const pause = fixture(node({ status: 'PAUSED' }));
    vi.mocked(pause.store.stale).mockResolvedValue([{ content_id: 'c9', title: 'Launch post' }]);
    await expect(applyChange(ID, { action: 'pause' }, 'u1', pause.store, pause.client)).resolves.toMatchObject({ status: 'confirmed' });
    expect(pause.store.stale).not.toHaveBeenCalled();
  });
  it('gives no more money to such an ad, and a lower budget still goes through', async () => {
    const more = fixture(node({ lifetime_budget: '15000' }));
    vi.mocked(more.store.stale).mockResolvedValue([{ content_id: 'c9', title: 'Launch post' }]);
    await expect(applyChange(ID, { action: 'budget', lifetimeBudget: 150 }, 'u1', more.store, more.client, more.billing)).rejects.toMatchObject({ status: 409, message: 'MARKETING:FACTS_CHANGED "Launch post"' });
    expect(more.calls).toEqual([]);
    const less = fixture(node({ lifetime_budget: '5000' }));
    vi.mocked(less.store.stale).mockResolvedValue([{ content_id: 'c9', title: 'Launch post' }]);
    await expect(applyChange(ID, { action: 'budget', lifetimeBudget: 50 }, 'u1', less.store, less.client, less.billing)).resolves.toMatchObject({ status: 'confirmed' });
    expect(less.store.stale).not.toHaveBeenCalled();
    expect(less.billing.increase).not.toHaveBeenCalled();
  });
  it('a recheck settles a change Meta never made, only once the wait is over', async () => {
    const created = Date.parse('2026-11-03T10:00:00Z');
    const row = (status: string): ChangeRow => ({ id: 'c1', meta_id: ID, level: 'campaign', action: 'pause', before: { status: 'ACTIVE' }, requested: { status: 'PAUSED' }, status, created_at: new Date(created).toISOString() });
    const soon = fixture(node({ status: 'ACTIVE' }));
    vi.mocked(soon.store.change).mockResolvedValue(row('uncertain'));
    await expect(recheckChange('c1', soon.store, soon.client, created + 5 * 60_000)).resolves.toMatchObject({ status: 'uncertain', reason: 'change_not_confirmed' });
    const late = fixture(node({ status: 'ACTIVE' }));
    vi.mocked(late.store.change).mockResolvedValue(row('uncertain'));
    await expect(recheckChange('c1', late.store, late.client, created + 20 * 60_000)).resolves.toMatchObject({ status: 'rejected', reason: 'not_applied' });
    expect(late.store.finish).toHaveBeenCalledWith('c1', 'rejected', 'not_applied');
    const other = fixture();
    vi.mocked(other.client.readNode).mockResolvedValue(node({ status: 'ARCHIVED' }));
    vi.mocked(other.store.change).mockResolvedValue(row('uncertain'));
    await expect(recheckChange('c1', other.store, other.client, created + 20 * 60_000)).resolves.toMatchObject({ status: 'uncertain' });
    for (const f of [soon, late, other]) expect(f.client.manageNode).not.toHaveBeenCalled();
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
    vi.mocked(none.client.readNode).mockResolvedValue(node({ lifetime_budget: undefined }));
    await expect(applyChange(ID, { action: 'budget', lifetimeBudget: 50 }, 'u1', none.store, none.client, none.billing)).rejects.toMatchObject({ status: 409 });
    const f = fixture();
    await expect(applyChange(ID, { action: 'budget', lifetimeBudget: -1 }, 'u1', f.store, f.client)).rejects.toMatchObject({ status: 400 });
    await expect(applyChange(ID, { action: 'budget', lifetimeBudget: 60_000 }, 'u1', f.store, f.client)).rejects.toMatchObject({ status: 400 });
  });

  it('holds before activation, reads SAR and every ad-set end, and confirms the lifetime budget', async () => {
    const f = fixture(node({ status: 'ACTIVE' }));
    await expect(applyChange(ID, { action: 'resume' }, 'u1', f.store, f.client, f.billing)).resolves.toMatchObject({ status: 'confirmed' });
    expect(f.calls).toEqual(['hold', 'open', 'send']);
    expect(f.billing.activate).toHaveBeenCalledWith({ campaign: expect.objectContaining({ id: ID }), lifetimeBudgetSar: 100, endsAt: new Date(END).toISOString() });
    expect(f.client.manageNode).toHaveBeenCalledWith(ID, { status: 'ACTIVE' });
  });

  it('refuses a daily budget, a non-SAR account, a missing end date, and a missing billing guard', async () => {
    const daily = fixture();
    vi.mocked(daily.client.readNode).mockResolvedValue(node({ daily_budget: '10000', lifetime_budget: undefined }));
    await expect(applyChange(ID, { action: 'resume' }, 'u1', daily.store, daily.client, daily.billing)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('Daily budgets') });
    expect(daily.calls).toEqual([]);

    const currency = fixture();
    vi.mocked(currency.client.getAdAccount).mockResolvedValue({ id: `act_${metaAds.adAccountId}`, currency: 'USD' });
    await expect(applyChange(ID, { action: 'resume' }, 'u1', currency.store, currency.client, currency.billing)).rejects.toMatchObject({ status: 409 });

    const noEnd = fixture();
    vi.mocked(noEnd.client.listObjects).mockResolvedValue([{ id: '7654321', account_id: metaAds.adAccountId, campaign_id: ID }] as MetaNode[]);
    await expect(applyChange(ID, { action: 'resume' }, 'u1', noEnd.store, noEnd.client, noEnd.billing)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('end date') });

    const guard = fixture();
    await expect(applyChange(ID, { action: 'resume' }, 'u1', guard.store, guard.client)).rejects.toMatchObject({ status: 503 });
    expect(guard.calls).toEqual([]);
  });

  it('checks the increased lifetime budget with the previous total', async () => {
    const f = fixture(node({ lifetime_budget: '15000' }));
    await expect(applyChange(ID, { action: 'budget', lifetimeBudget: 150 }, 'u1', f.store, f.client, f.billing)).resolves.toMatchObject({ status: 'confirmed' });
    expect(f.billing.increase).toHaveBeenCalledWith(expect.objectContaining({ lifetimeBudgetSar: 150 }), 100);
    expect(f.calls).toEqual(['hold', 'open', 'send']);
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
    await expect(applyChange(ID, { action: 'budget', lifetimeBudget: 50 }, 'u1', f.store, f.client)).rejects.toMatchObject({ status: 503 });
  });
  it('the spending switch means nothing without management', async () => {
    vi.stubEnv('APP_META_SPENDING_ENABLED', 'true');
    const f = fixture();
    await expect(applyChange(ID, { action: 'resume' }, 'u1', f.store, f.client)).rejects.toMatchObject({ status: 503 });
  });
});

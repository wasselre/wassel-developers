import { afterEach, describe, expect, it, vi } from 'vitest';
import { pausedCampaignPayload } from './drafts';
import { metaAds } from '../isolation/deployment';
import { guardMetaMutations } from '../../../api/_lib/meta/transport';
import { MetaMarketingClient, MetaApiError, loadMetaConfig } from '../../../api/_lib/marketing/metaMarketingApi';
import { runPausedDraft, type DraftReceipt } from '../../../api/_lib/meta/campaigns';
import { metaHttp } from '../../../api/_lib/meta/http';
const campaignId = '00000000-0000-0000-0000-000000000001';
const snapshot = { name: `Synthetic paused campaign [AK-${campaignId}]`, objective: 'leads' };
const url = `https://graph.facebook.com/${metaAds.graphVersion}/act_${metaAds.adAccountId}/campaigns`;
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
function body(fields = pausedCampaignPayload(snapshot)) { return new URLSearchParams(Object.entries(fields).map(([key, value]) => [key, typeof value === 'string' ? value : JSON.stringify(value)])); }
function fixture() {
  let row: DraftReceipt | null = null;
  const transition = vi.fn(async (action: string, data: Record<string, unknown> = {}) => {
    if (action === 'begin') {
      if (row) return { ...row, claimed: false };
      row = { campaign_id: campaignId, snapshot, status: 'attempted', attempt_token: 'lease', provider_id: null, reason: null, checked_at: null };
      return { ...row, claimed: true };
    }
    if (!row) throw new Error('Missing receipt');
    if (action === 'record_id') row.provider_id = String(data.provider_id);
    if (action === 'complete') { row.status = 'created'; row.checked_at = '2026-10-07T10:00:00Z'; }
    if (action === 'uncertain') row.status = 'uncertain';
    if (action === 'reject') row.status = 'rejected';
    return row;
  });
  const remote = { id: '123456789', name: snapshot.name, account_id: metaAds.adAccountId, objective: 'OUTCOME_LEADS', status: 'PAUSED' };
  const client = { createPausedCampaign: vi.fn(async () => ({ id: remote.id })), findDraft: vi.fn(async () => [remote]) };
  return { store: { read: async () => row, transition }, client, remote, transition };
}
describe('paused Meta campaign capability', () => {
  it('allows exactly a budget-free PAUSED housing campaign with the explicit server flag', async () => {
    vi.stubEnv('APP_META_DRAFTS_ENABLED', 'true');
    const fetcher = vi.fn(async () => Response.json({ id: '123' }));
    await guardMetaMutations(fetcher)(url, { method: 'POST', body: body() });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(pausedCampaignPayload(snapshot)).not.toHaveProperty('daily_budget');
  });
  it.each(['status', 'daily_budget', 'targeting', 'access_token'])('blocks an unsafe mutation field %s before transport', async key => {
    vi.stubEnv('APP_META_DRAFTS_ENABLED', 'true');
    const payload = body(); payload.set(key, key === 'status' ? 'ACTIVE' : '100');
    const fetcher = vi.fn();
    await expect(guardMetaMutations(fetcher)(url, { method: 'POST', body: payload })).rejects.toThrow('paused housing');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('rejects activation, other accounts, duplicate fields, and a missing runtime flag', async () => {
    vi.stubEnv('APP_META_DRAFTS_ENABLED', 'false');
    const fetcher = vi.fn();
    await expect(guardMetaMutations(fetcher)(url, { method: 'POST', body: body() })).rejects.toThrow('not activated');
    vi.stubEnv('APP_META_DRAFTS_ENABLED', 'true');
    await expect(guardMetaMutations(fetcher)(url.replace(metaAds.adAccountId, 'other'), { method: 'POST', body: body() })).rejects.toThrow('not activated');
    await expect(guardMetaMutations(fetcher)(url + '/123', { method: 'POST', body: body() })).rejects.toThrow('not activated');
    const duplicate = body(); duplicate.append('status', 'ACTIVE');
    await expect(guardMetaMutations(fetcher)(url, { method: 'POST', body: duplicate })).rejects.toThrow('Duplicate');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('canonical client still refuses generic campaign/ad/activation writes when drafts are enabled', async () => {
    vi.stubEnv('APP_META_DRAFTS_ENABLED', 'true');
    const cfg = loadMetaConfig({ META_APP_ID: metaAds.appId, META_APP_SECRET: 'fixture', META_SYSTEM_USER_TOKEN: 'fixture', META_AD_ACCOUNT_ID: metaAds.adAccountId, META_PAGE_ID: metaAds.pageId, META_INSTAGRAM_ID: metaAds.instagramId })!;
    const fetcher = vi.fn(async () => Response.json({ id: '123' })); vi.stubGlobal('fetch', guardMetaMutations(fetcher));
    const client = new MetaMarketingClient(cfg);
    await client.createPausedCampaign(snapshot);
    await expect(client.createCampaign(pausedCampaignPayload(snapshot))).rejects.toThrow('not activated');
    await expect(client.setStatus('123', 'ACTIVE')).rejects.toThrow('not activated');
    await expect(client.createAdSet({ status: 'PAUSED' })).rejects.toThrow('not activated');
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it('persists the remote ID, verifies PAUSED evidence, and deduplicates repeated creates', async () => {
    const f = fixture();
    const first = await runPausedDraft(campaignId, 'create', f.store, f.client);
    const second = await runPausedDraft(campaignId, 'create', f.store, f.client);
    expect(first.state).toBe('created'); expect(second.metaId).toBe(first.metaId);
    expect(first.advertisingEnabled).toBe(false); expect(f.client.createPausedCampaign).toHaveBeenCalledOnce();
    expect(JSON.stringify(first)).not.toContain('lease');
  });
  it('reconciles a lost response without repeating a possibly successful POST', async () => {
    const f = fixture(); f.client.createPausedCampaign.mockRejectedValueOnce(new Error('Timed out'));
    expect((await runPausedDraft(campaignId, 'create', f.store, f.client)).state).toBe('uncertain');
    expect((await runPausedDraft(campaignId, 'create', f.store, f.client)).state).toBe('created');
    expect(f.client.createPausedCampaign).toHaveBeenCalledOnce();
  });
  it.each(['ACTIVE', 'other_account', 'wrong_objective'])('rejects false creation evidence %s', async value => {
    const f = fixture();
    if (value === 'ACTIVE') f.remote.status = 'ACTIVE';
    if (value === 'other_account') f.remote.account_id = 'other';
    if (value === 'wrong_objective') f.remote.objective = 'OUTCOME_TRAFFIC';
    expect((await runPausedDraft(campaignId, 'create', f.store, f.client)).state).toBe('uncertain');
  });
  it('keeps a confirmed campaign confirmed once someone turns it on at Meta, and only that one', async () => {
    const f = fixture();
    expect((await runPausedDraft(campaignId, 'create', f.store, f.client)).state).toBe('created');
    f.remote.status = 'ACTIVE';
    const running = await runPausedDraft(campaignId, 'recheck', f.store, f.client);
    expect(running).toMatchObject({ state: 'created', metaId: f.remote.id });
    expect(f.transition).not.toHaveBeenCalledWith('uncertain', expect.anything());
    // Gone, archived, or another campaign under the same name: still an unknown outcome.
    for (const change of [{ status: 'ARCHIVED' }, { status: 'ACTIVE', id: '999' }, { status: 'ACTIVE', account_id: 'other' }]) {
      const g = fixture();
      expect((await runPausedDraft(campaignId, 'create', g.store, g.client)).state).toBe('created');
      Object.assign(g.remote, change);
      expect((await runPausedDraft(campaignId, 'recheck', g.store, g.client)).state).toBe('uncertain');
    }
  });
  it('records definite provider rejection separately from unknown outcomes', async () => {
    const f = fixture(); f.client.createPausedCampaign.mockRejectedValueOnce(new MetaApiError('secret-value',100,null,null,null,400,{}));
    expect((await runPausedDraft(campaignId, 'create', f.store, f.client)).state).toBe('rejected');
    expect(f.client.findDraft).not.toHaveBeenCalled();
  });
  it('HTTP accepts only a local campaign ID and explicit paused action after authorization', async () => {
    const campaign = vi.fn(async () => ({ campaignId, state: 'created' as const, advertisingEnabled: false as const }));
    const authorize = vi.fn(async () => {});
    const request = (payload: unknown) => new Request('https://app.invalid/api/meta', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    expect((await metaHttp(request({ action: 'create_paused', campaign_id: campaignId }), { authorize, campaign })).status).toBe(200);
    expect((await metaHttp(request({ action: 'create_paused', campaign_id: campaignId, status: 'ACTIVE' }), { authorize, campaign })).status).toBe(400);
    expect((await metaHttp(request({ action: 'activate', campaign_id: campaignId }), { authorize, campaign })).status).toBe(400);
    expect(campaign).toHaveBeenCalledOnce();
  });
});

import type { SupabaseClient } from '@supabase/supabase-js';
import { AuthError } from '../auth.js';
import { makeServiceClient } from '../serviceClient.js';
import { MetaApiError, MetaMarketingClient } from '../marketing/metaMarketingApi.js';
import { campaignMetaConfig, MetaConfigUnavailable } from './managed.js';
import { checkMetaConnection } from './connection.js';
import { metaAds } from '../../../src/lib/isolation/deployment.js';
import { pausedCampaignPayload, type DraftSnapshot, type MetaCampaignDraft } from '../../../src/lib/metaConnection/drafts.js';

export interface DraftReceipt {
  campaign_id: string; snapshot: DraftSnapshot; status: 'attempted' | 'uncertain' | 'rejected' | 'created';
  attempt_token: string; provider_id: string | null; reason: string | null; checked_at: string | null; claimed?: boolean;
}
export interface DraftStore {
  read(): Promise<DraftReceipt | null>;
  transition(action: string, data?: Record<string, unknown>): Promise<DraftReceipt>;
}
function present(campaignId: string, row: DraftReceipt | null): MetaCampaignDraft {
  return { campaignId, state: row?.status ?? 'not_created', advertisingEnabled: false,
    ...(row?.provider_id ? { metaId: row.provider_id, metaUrl: `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${metaAds.adAccountId}&selected_campaign_ids=${row.provider_id}` } : {}),
    ...(row?.checked_at ? { checkedAt: row.checked_at } : {}), ...(row?.reason ? { reason: row.reason } : {}) };
}

/** Unknown outcomes are read/reconciled; they never cause another create request. */
export async function runPausedDraft(campaignId: string, action: 'status' | 'create' | 'retry' | 'recheck',
  store: DraftStore, client: Pick<MetaMarketingClient, 'createPausedCampaign' | 'findDraft'>): Promise<MetaCampaignDraft> {
  let row = await store.read();
  if (action === 'status') return present(campaignId, row);
  if (action === 'create' || action === 'retry') {
    row = await store.transition('begin', { retry: action === 'retry' });
    if (row.claimed) {
      try {
        const remote = await client.createPausedCampaign(row.snapshot);
        if (!remote.id || !/^[0-9]+$/.test(remote.id)) throw new Error('Unconfirmed Meta response');
        row = await store.transition('record_id', { attempt_token: row.attempt_token, provider_id: remote.id });
      } catch (error) {
        // Only explicit validation/auth/permission rejections can safely be retried.
        const rejected = error instanceof MetaApiError && error.httpStatus < 500 && [10, 100, 190, 200].includes(error.code ?? -1);
        try { row = await store.transition(rejected ? 'reject' : 'uncertain', { attempt_token: row.attempt_token, reason: rejected ? `meta_error_${error.code}` : 'creation_unconfirmed' }); }
        catch { throw new AuthError(503, 'The creation outcome must be checked before retrying.'); }
        return present(campaignId, row);
      }
    }
  }
  if (!row || row.status === 'rejected') return present(campaignId, row);
  try {
    const matches = await client.findDraft(row.snapshot.name);
    const expected = pausedCampaignPayload(row.snapshot);
    const same = matches.length === 1 && (!row.provider_id || matches[0]!.id === row.provider_id)
      && matches[0]!.account_id === metaAds.adAccountId && matches[0]!.objective === expected.objective;
    // A campaign already confirmed as created paused stays confirmed when someone has since turned it on at Meta:
    // a running campaign is not an unknown outcome (its unfinished ad sets and ads are still made paused).
    if (same && row.status === 'created' && row.provider_id && matches[0]!.status === 'ACTIVE') return present(campaignId, row);
    if (!same || matches[0]!.status !== 'PAUSED') {
      row = await store.transition('uncertain', { attempt_token: row.attempt_token, reason: 'paused_campaign_not_confirmed' });
    } else row = await store.transition('complete', { attempt_token: row.attempt_token, provider_id: matches[0]!.id, provider_status: 'PAUSED' });
  } catch {
    try { row = await store.transition('uncertain', { attempt_token: row.attempt_token, reason: 'verification_unavailable' }); }
    catch { throw new AuthError(503, 'The creation outcome must be checked before retrying.'); }
  }
  return present(campaignId, row);
}

export async function campaignRequest(userDb: SupabaseClient, campaignId: string, action: 'status' | 'create' | 'retry' | 'recheck'): Promise<MetaCampaignDraft> {
  const accessible = await userDb.from('mos_campaigns').select('id,name,objective,archived_at').eq('id', campaignId).is('archived_at', null).maybeSingle();
  if (accessible.error || !accessible.data) throw new AuthError(404, 'Campaign unavailable.');
  const read = async () => {
    const result = await userDb.from('app_meta_campaign_drafts').select('*').eq('campaign_id', campaignId).maybeSingle();
    if (result.error) throw new AuthError(503, 'Meta campaign storage is unavailable.');
    return result.data as DraftReceipt | null;
  };
  if (action === 'status') return present(campaignId, await read());
  if (!metaAds.pausedCampaignCreationEnabled || process.env.APP_META_DRAFTS_ENABLED !== 'true') throw new AuthError(503, 'Paused Meta campaign creation is not configured.');
  let cfg;
  try { cfg = await campaignMetaConfig(); } catch (error) {
    if (error instanceof MetaConfigUnavailable) throw new AuthError(error.status, error.message);
    throw new AuthError(503, 'Meta asset settings do not match this deployment.');
  }
  if (!cfg) throw new AuthError(503, 'Meta connection credentials are missing.');
  if (action === 'create' || action === 'retry') {
    pausedCampaignPayload({ name: accessible.data.name, objective: accessible.data.objective });
    if (!(await checkMetaConnection()).connected) throw new AuthError(503, 'Verify the Meta account and Instagram connection first.');
  } else if (!await new MetaMarketingClient(cfg).verifySystemUserToken()) throw new AuthError(503, 'Meta token access could not be verified.');
  const db = makeServiceClient('api:app-meta-paused-campaign');
  if (!db) throw new AuthError(503, 'Meta campaign server storage is not configured.');
  const store: DraftStore = { read, transition: async (operation, payload = {}) => {
    const result = await db.rpc('app_meta_campaign_service', { p_action: operation, p_payload: { ...payload, campaign_id: campaignId, ad_account_id: metaAds.adAccountId } });
    if (result.error) throw new AuthError(409, 'Campaign creation state changed or could not be saved. Recheck the campaign.');
    return result.data as DraftReceipt;
  } };
  return runPausedDraft(campaignId, action, store, new MetaMarketingClient(cfg));
}

import { metaAds } from '../../../src/lib/isolation/deployment.js';
import { loadMetaConfig, MetaMarketingClient, type MetaConfig } from '../marketing/metaMarketingApi.js';
import type { MetaConnectionStatus } from '../../../src/lib/metaConnection/types.js';
import { managementOn, spendingOn } from '../../../src/lib/metaConnection/management.js';

export function emptyConnection(): MetaConnectionStatus {
  return { configured: false, connected: false, advertisingEnabled: false, management: managementOn(), spending: spendingOn(),
    workflow: metaAds.pausedWorkflowEnabled && process.env.APP_META_WORKFLOW_ENABLED === 'true',
    adAccount: { id: metaAds.adAccountId }, pageId: metaAds.pageId,
    instagram: { id: metaAds.instagramId, handle: metaAds.instagramHandle, connected: false } };
}

export async function checkMetaConnection(env: NodeJS.ProcessEnv = process.env,
  clientFactory = (cfg: MetaConfig) => new MetaMarketingClient(cfg)): Promise<MetaConnectionStatus> {
  const result = emptyConnection();
  let cfg: MetaConfig | null;
  try { cfg = loadMetaConfig(env); } catch { return { ...result, reason: 'binding_mismatch' }; }
  if (!cfg) return { ...result, reason: 'not_configured' };
  result.configured = true;
  try {
    const client = clientFactory(cfg);
    if (!await client.verifySystemUserToken()) return { ...result, reason: 'verification_failed' };
    const [account, identities, connected] = await Promise.all([
      client.getAdAccount(), client.getInstagramIdentities('instagram_accounts'),
      client.getInstagramIdentities('connected_instagram_accounts'),
    ]);
    if (account.id !== `act_${metaAds.adAccountId}`) return { ...result, reason: 'binding_mismatch' };
    const matches = (items: { id: string; username: string }[]) => items.some(item => item.id === metaAds.instagramId && item.username === metaAds.instagramHandle);
    result.adAccount = { id: metaAds.adAccountId, name: account.name, status: account.account_status };
    result.instagram.connected = matches(identities) && matches(connected);
    result.checkedAt = new Date().toISOString();
    result.connected = account.account_status === 1 && result.instagram.connected;
    if (account.account_status !== 1) result.reason = 'account_unavailable';
    else if (!result.instagram.connected) result.reason = 'instagram_missing';
    return result;
  } catch {
    // Never echo provider errors, request URLs, tokens, or app secrets to clients.
    return { ...result, reason: 'verification_failed' };
  }
}

import { clearMetaRegistryBinding, metaAds } from '../../../src/lib/isolation/deployment.js';
import { MetaMarketingClient, type MetaConfig } from '../marketing/metaMarketingApi.js';
import type { MetaConnectionStatus } from '../../../src/lib/metaConnection/types.js';
import { managementOn, spendingOn } from '../../../src/lib/metaConnection/management.js';
import { getServiceSupabase } from '../supabaseServer.js';
import { resolveMetaConnectionConfig, type MetaRegistryClient } from './managed.js';

export function emptyConnection(): MetaConnectionStatus {
  return { configured: false, connected: false, advertisingEnabled: false, management: managementOn(), spending: spendingOn(),
    workflow: metaAds.pausedWorkflowEnabled && process.env.APP_META_WORKFLOW_ENABLED === 'true',
    adAccount: { id: metaAds.adAccountId }, pageId: metaAds.pageId,
    instagram: { id: metaAds.instagramId, handle: metaAds.instagramHandle, connected: false } };
}

export async function checkMetaConnection(env: NodeJS.ProcessEnv = process.env,
  clientFactory = (cfg: MetaConfig) => new MetaMarketingClient(cfg),
  registryClient?: MetaRegistryClient): Promise<MetaConnectionStatus> {
  clearMetaRegistryBinding();
  const result = emptyConnection();
  let cfg: MetaConfig | null;
  let clientOwned = false;
  try {
    const resolved = await resolveMetaConnectionConfig(env, registryClient ?? getServiceSupabase());
    if (resolved.kind === 'managed_unavailable') return { ...emptyConnection(), reason: 'managed_unavailable' };
    if (resolved.kind === 'choice_required') return { ...emptyConnection(), reason: 'choice_required', choiceNeeded: resolved.need };
    if (resolved.kind === 'legacy_invalid') return { ...result, reason: 'binding_mismatch' };
    cfg = resolved.config;
    clientOwned = resolved.kind === 'managed' && resolved.mode === 'client_owned';
  } catch {
    clearMetaRegistryBinding();
    return { ...emptyConnection(), reason: 'managed_unavailable' };
  }
  if (!cfg) return { ...result, reason: 'not_configured' };
  result.configured = true;
  result.adAccount = { id: cfg.adAccountId };
  result.pageId = cfg.pageId ?? '';
  result.instagram = { id: cfg.instagramId ?? '', handle: metaAds.instagramHandle, connected: false };
  try {
    const client = clientFactory(cfg);
    if (!await client.verifySystemUserToken()) return { ...result, reason: 'verification_failed' };
    const [account, identities, connected] = await Promise.all([
      client.getAdAccount(), client.getInstagramIdentities('instagram_accounts'),
      client.getInstagramIdentities('connected_instagram_accounts'),
    ]);
    if (account.id !== `act_${cfg.adAccountId}`) return { ...result, reason: 'binding_mismatch' };
    // The client's own Instagram account is matched by id: its handle is the client's, not a deployment setting.
    const matches = (items: { id: string; username: string }[]) => items.some(item => item.id === cfg.instagramId
      && (clientOwned || item.username === metaAds.instagramHandle));
    result.adAccount = { id: cfg.adAccountId, name: account.name, status: account.account_status };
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

import { metaAds } from '../../../config/runtimeBindings.js';

export function metaPathEnabled(path: string): boolean {
  return metaAds.connectionChecksEnabled && metaAds.apiPaths.includes(path);
}

/** Server-only exception: read the bound account and its Instagram identities. */
export function permitsMetaRead(url: URL, method: string): boolean {
  if (!metaAds.connectionChecksEnabled || method !== 'GET' || url.origin !== 'https://graph.facebook.com'
    || url.username || url.password || url.hash) return false;
  const account = `/${metaAds.graphVersion}/act_${metaAds.adAccountId}`;
  if (url.pathname === `/${metaAds.graphVersion}/debug_token`) {
    return [...url.searchParams.keys()].every(key => ['input_token', 'appsecret_proof'].includes(key)) && url.searchParams.has('input_token');
  }
  if (![account, `${account}/instagram_accounts`, `${account}/connected_instagram_accounts`, `${account}/campaigns`].includes(url.pathname)) return false;
  return [...url.searchParams.keys()].every(key => ['fields', 'appsecret_proof', 'limit', 'after', 'filtering'].includes(key));
}

export function permitsMetaPausedCreation(url: URL, method: string): boolean {
  return metaAds.pausedCampaignCreationEnabled && method === 'POST' && url.origin === 'https://graph.facebook.com'
    && !url.username && !url.password && !url.hash && !url.search
    && url.pathname === `/${metaAds.graphVersion}/act_${metaAds.adAccountId}/campaigns`;
}

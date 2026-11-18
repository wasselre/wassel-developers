import type { AdsAdapterContext, AdsDeliveryState } from './types.js';
import { supabaseAdObjectStore, type AdObjectStore, type AdPlatformObject } from './objects.js';

/** All three durable request keys and provider parent links must agree before a chain is used. */
export async function campaignChain(platform: string, id: string, ctx: AdsAdapterContext, store:AdObjectStore=supabaseAdObjectStore(ctx.db)): Promise<AdPlatformObject[]> {
  const head=await store.findExternal(platform,'campaign',id);
  if(!head?.parent)throw new Error('campaign_chain_unavailable');
  const [group,ad]=await Promise.all([store.find(platform,`${platform}:${head.campaign_ref}:ad_group`),store.find(platform,`${platform}:${head.campaign_ref}:ad`)]);
  if(!group?.external_id||!ad?.external_id||group.kind!=='ad_group'||ad.kind!=='ad'||group.parent!==id||ad.parent!==group.external_id
    ||group.campaign_ref!==head.campaign_ref||ad.campaign_ref!==head.campaign_ref)throw new Error('campaign_chain_incomplete');
  return [head,group,ad];
}
export function deliveryState(rows:{kind:string;externalId:string;status:string}[],active:string,paused:string):AdsDeliveryState {
  return {complete:rows.length===3,components:rows,status:rows[0]?.status===paused?'paused':rows.every(row=>row.status===active)?'active':'mixed'};
}

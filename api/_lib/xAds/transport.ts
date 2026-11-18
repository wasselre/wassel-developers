import type { SupabaseClient } from '@supabase/supabase-js';
import { permitsAdPlatform } from '../../../src/lib/isolation/adPlatforms.js';
import { xAdsEnabled,permitsXAdsDiscovery } from '../../../src/lib/isolation/xAds.js';
import { createSocialConnectionRequest,permitsSocialAccount } from '../socialConnections/index.js';
import { decodeXBundle,oauthAuthorization,xCredentials,type XCredentials } from './oauth.js';
export const X_API='https://ads-api.x.com/12';
export class XProviderError extends Error {
  constructor(readonly unclear:boolean,readonly code='x_ads_unavailable'){super(code);}
}
export interface XRequest {method:'GET'|'POST'|'PUT';url:URL;credentials:XCredentials;signal?:AbortSignal}
export type XTransport=(request:XRequest)=>Promise<{status:number;body:unknown;retryAt?:number}>;
export const record=(value:unknown):Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
export const xTransport:XTransport=async request=>{
  const response=await fetch(request.url,{method:request.method,headers:{Authorization:await oauthAuthorization(request.method,request.url,request.credentials)},redirect:'manual',signal:request.signal?AbortSignal.any([request.signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000)});
  let retryAt:number|undefined;
  if(response.status===429){const reset=Number(response.headers.get('x-rate-limit-reset'));retryAt=Number.isFinite(reset)&&reset*1000>Date.now()?reset*1000:Date.now()+15*60000;}
  if(response.status===503){const retry=response.headers.get('retry-after');const seconds=Number(retry);retryAt=retry&&Number.isFinite(seconds)?Date.now()+Math.max(seconds,1)*1000:retry&&Number.isFinite(Date.parse(retry))?Date.parse(retry):Date.now()+60000;}
  return {status:response.status,body:await response.json().catch(()=>null),...(retryAt?{retryAt}:{})};
};
export interface XAccess {credentials:XCredentials;timezone:string;accountId:string}
export interface XOptions {enabled?:()=>boolean;transport?:XTransport;signal?:AbortSignal;resolve?:(id:string)=>Promise<XAccess>;permit?:(url:URL,method:string,id:string)=>Promise<boolean>}
export async function loginCredentials(db:SupabaseClient,loginId:string):Promise<XCredentials>{
  const row=await db.from('app_social_connections').select('id,health,platform,account_kind,external_id').eq('id',loginId).maybeSingle();
  if(row.error||row.data?.platform!=='x'||row.data.account_kind!=='login'||row.data.health!=='connected'||!String(row.data.external_id).startsWith('x_ads_'))throw new XProviderError(false,'x_ads_reconnect_required');
  const token=await db.rpc('app_social_connection_token',{p_id:loginId});
  if(token.error)throw new XProviderError(false,'x_ads_reconnect_required');
  const bundle=decodeXBundle(token.data);
  if(row.data.external_id!==`x_ads_${bundle.userId}`)throw new XProviderError(false,'x_ads_reconnect_required');
  return {...xCredentials(),token:bundle.token,tokenSecret:bundle.secret};
}
export async function registryXAccount(db:SupabaseClient,id:string):Promise<XAccess>{
  const row=await db.from('app_ad_platform_accounts').select('connection_id,currency,timezone').eq('platform','x').eq('external_id',id).maybeSingle();
  if(row.error||!row.data?.connection_id||row.data.currency!=='SAR'||!row.data.timezone)throw new XProviderError(false,'account_not_connected');
  // The tokenless child is the per-account egress approval; the distinct login owns OAuth1 credentials.
  if(!await permitsSocialAccount('x',id,createSocialConnectionRequest(db)))throw new XProviderError(false,'account_not_connected');
  return {credentials:await loginCredentials(db,row.data.connection_id),timezone:row.data.timezone,accountId:id};
}
async function send(db:SupabaseClient,bucket:string,request:XRequest,options:XOptions){
  options.signal?.throwIfAborted();
  const limit=await db.from('app_ads_rate_limits').select('retry_at').eq('bucket',bucket).maybeSingle();
  if(limit.error)throw new XProviderError(false,'x_ads_unavailable');
  if(limit.data?.retry_at&&Date.parse(limit.data.retry_at)>Date.now())throw new XProviderError(false,'provider_rate_limited');
  let response;
  try{response=await(options.transport??xTransport)(request);}catch{throw new XProviderError(true);}
  if(response.retryAt){
    const saved=await db.from('app_ads_rate_limits').upsert({bucket,retry_at:new Date(Math.max(response.retryAt,Date.now()+1000)).toISOString()},{onConflict:'bucket'});
    if(saved.error)throw new XProviderError(true,'provider_rate_limited');
  }
  if(response.status>=500||response.status===429||response.body===null)throw new XProviderError(true,response.retryAt?'provider_rate_limited':'x_ads_unavailable');
  if(response.status<200||response.status>=300||record(response.body).errors)throw new XProviderError(false,'x_ads_refused');
  return record(response.body);
}
export async function xSend(db:SupabaseClient,account:XAccess,path:string,method:'GET'|'POST'|'PUT',query:Record<string,string>,options:XOptions={}){
  if(!(options.enabled??(()=>xAdsEnabled()))())throw new XProviderError(false,'x_ads_disabled');
  const url=new URL(`${X_API}${path}`);for(const [key,value]of Object.entries(query))url.searchParams.set(key,value);
  const permit=options.permit??((candidate,verb,id)=>permitsAdPlatform(candidate,verb,{operation:'ads',accountExternalId:id,permitAccount:(platform,value)=>permitsSocialAccount(platform,value,createSocialConnectionRequest(db))}));
  if(!await permit(url,method,account.accountId))throw new XProviderError(false,'egress_refused');
  return send(db,`x_ads:${account.accountId}`,{method,url,credentials:account.credentials,signal:options.signal},options);
}
export async function xDiscovery(db:SupabaseClient,loginId:string,path:string,query:Record<string,string>={},options:XOptions={}){
  const url=new URL(`${X_API}${path}`);for(const [key,value]of Object.entries(query))url.searchParams.set(key,value);
  if(!permitsXAdsDiscovery(url,'GET'))throw new XProviderError(false,'egress_refused');
  return send(db,`x_ads_login:${loginId}`,{method:'GET',url,credentials:await loginCredentials(db,loginId),signal:options.signal},options);
}
export async function xList(read:(cursor?:string)=>Promise<Record<string,unknown>>):Promise<Record<string,unknown>[]>{
  const rows:Record<string,unknown>[]=[];const seen=new Set<string>();let cursor:string|undefined;
  do{const body=await read(cursor);if(!Array.isArray(body.data))throw new XProviderError(true);rows.push(...body.data.map(record));
    const next=body.next_cursor;if(next===null||next===undefined||next==='')cursor=undefined;
    else{if(typeof next!=='string'||seen.has(next)||seen.size>=10000)throw new XProviderError(true);seen.add(next);cursor=next;}
  }while(cursor);return rows;
}

import type { SupabaseClient } from '@supabase/supabase-js';
import { createConnectState,verifyConnectState } from '../connect/state.js';
import { upsertConnection } from '../socialConnections/index.js';
import { requireModule } from '../modules.js';
import { xAdsEnabled,xAdsRedirectUri,permitsXAdsAuthorization } from '../../../src/lib/isolation/xAds.js';
import { oauthAuthorization,xCredentials,type XCredentials,type XOAuthBundle } from './oauth.js';
import { AdRouteError } from '../adRoutes/http.js';
type Env=Record<string,string|undefined>;
interface Options {env?:Env;fetch?:typeof fetch;enabled?:()=>boolean;permit?:(url:URL,method:string)=>boolean;module?:typeof requireModule}
const hash=async(value:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),byte=>byte.toString(16).padStart(2,'0')).join('');
async function exchange(url:URL,credentials:XCredentials,extra:Record<string,string>,options:Options):Promise<URLSearchParams>{
  if(!(options.permit??((candidate,method)=>permitsXAdsAuthorization(candidate,method,options.env??process.env)))(url,'POST'))throw new AdRouteError(503,'egress_refused');
  let response:Response;
  try{response=await(options.fetch??fetch)(url,{method:'POST',headers:{Authorization:await oauthAuthorization('POST',url,credentials,extra)},redirect:'manual',signal:AbortSignal.timeout(15000)});}
  catch{throw new AdRouteError(502,'x_ads_authorization_unavailable');}
  if(!response.ok)throw new AdRouteError(502,'x_ads_authorization_unavailable');
  const body=await response.text();if(body.length>16384)throw new AdRouteError(502,'x_ads_authorization_unavailable');
  const parsed=new URLSearchParams(body);
  if(!parsed.get('oauth_token')||!parsed.get('oauth_token_secret')||parsed.getAll('oauth_token').length!==1||parsed.getAll('oauth_token_secret').length!==1)throw new AdRouteError(502,'x_ads_authorization_unavailable');
  return parsed;
}
export async function startXAdsAuth(db:SupabaseClient,actorId:string,origin:string,options:Options={}):Promise<string>{
  if(!(options.enabled??(()=>xAdsEnabled('auth')))())throw new AdRouteError(503,'x_ads_disabled');
  const env=options.env??process.env;
  if(env.APP_CONNECT_ENABLED!=='true'||!env.APP_CONNECT_STATE_SECRET)throw new AdRouteError(503,'x_ads_not_configured');
  const state=await createConnectState({origin,platform:'x_ads',uid:actorId},env.APP_CONNECT_STATE_SECRET);
  const verified=await verifyConnectState(state,env.APP_CONNECT_STATE_SECRET,{origin,platform:'x_ads'});
  // X registers a fixed callback URI. Carry company state through the relay's
  // short-lived browser cookie instead of varying the provider callback query.
  const callback=new URL(xAdsRedirectUri());
  const requested=await exchange(new URL('https://api.x.com/oauth/request_token'),xCredentials(env),{oauth_callback:callback.href},options);
  if(requested.get('oauth_callback_confirmed')!=='true')throw new AdRouteError(502,'x_ads_callback_not_confirmed');
  const token=requested.get('oauth_token')!;
  const stored=await db.rpc('app_x_ads_request_store',{p_nonce:verified.nonce,p_hash:await hash(token),p_actor:actorId,p_secret:requested.get('oauth_token_secret'),p_expires:new Date(verified.exp*1000).toISOString()});
  if(stored.error)throw new AdRouteError(503,'x_ads_request_unavailable');
  const authorization=new URL('/start/x_ads',callback.origin);
  authorization.searchParams.set('state',state);authorization.searchParams.set('oauth_token',token);
  return authorization.href;
}
export function xAdsCallbackRedirect(origin:string,error?:string):Response{
  const url=new URL('/m/campaigns',origin);url.searchParams.set(error?'x_ads_error':'x_ads',error??'connected');
  return new Response(null,{status:302,headers:{Location:url.href,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
}
export async function xAdsCallback(req:Request,db:SupabaseClient,origin:string,options:Options={}):Promise<Response>{
  if(!(options.enabled??(()=>xAdsEnabled('auth')))())return xAdsCallbackRedirect(origin,'x_ads_disabled');
  try{
    const gate=await(options.module??requireModule)('paid_ads');if(!gate.ok)return xAdsCallbackRedirect(origin,'module_not_in_plan');
    const url=new URL(req.url),secret=(options.env??process.env).APP_CONNECT_STATE_SECRET;
    if(!secret||req.method!=='GET'||url.searchParams.getAll('state').length!==1)throw new AdRouteError(400,'invalid_state');
    const state=await verifyConnectState(url.searchParams.get('state')!,secret,{origin,platform:'x_ads'});
    if([...url.searchParams.keys()].some(key=>!['platform','state','oauth_token','oauth_verifier','denied'].includes(key)||url.searchParams.getAll(key).length!==1))throw new AdRouteError(400,'invalid_request');
    const denied=url.searchParams.get('denied');
    if(denied&&(url.searchParams.has('oauth_token')||url.searchParams.has('oauth_verifier')))throw new AdRouteError(400,'invalid_request');
    const token=denied??url.searchParams.get('oauth_token');
    if(!token||token.length>2048||url.searchParams.getAll(denied?'denied':'oauth_token').length!==1)throw new AdRouteError(400,'invalid_request');
    if(!denied&&(url.searchParams.getAll('oauth_verifier').length!==1||!url.searchParams.get('oauth_verifier')||url.searchParams.get('oauth_verifier')!.length>2048))throw new AdRouteError(400,'invalid_request');
    const consumed=await db.rpc('app_x_ads_request_consume',{p_nonce:state.nonce,p_hash:await hash(token),p_actor:state.uid});
    if(consumed.error||typeof consumed.data!=='string'||!consumed.data)throw new AdRouteError(400,'x_ads_request_expired');
    if(denied)return xAdsCallbackRedirect(origin,'access_denied');
    const env=options.env??process.env;
    const access=await exchange(new URL('https://api.x.com/oauth/access_token'),{...xCredentials(env),token,tokenSecret:consumed.data},{oauth_verifier:url.searchParams.get('oauth_verifier')!},options);
    const userId=access.get('user_id'),name=access.get('screen_name');
    if(!userId||!/^\d+$/.test(userId)||!name||name.length>200)throw new AdRouteError(502,'x_ads_authorization_unavailable');
    const bundle:XOAuthBundle={v:2,kind:'x_ads_oauth1',token:access.get('oauth_token')!,secret:access.get('oauth_token_secret')!,userId};
    await upsertConnection(db,{platform:'x',kind:'login',externalId:`x_ads_${userId}`,displayName:`X Ads · ${name}`,scopes:['ads'],token:JSON.stringify(bundle),mode:'client_owned',connectedBy:state.uid});
    return xAdsCallbackRedirect(origin);
  }catch(error){return xAdsCallbackRedirect(origin,error instanceof AdRouteError?error.code:'x_ads_authorization_unavailable');}
}

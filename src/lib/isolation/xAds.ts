import { xAds as manifest, adPlatforms, socialConnect } from '../../../config/runtimeBindings.js';
export interface XAdsCapability {authEnabled:boolean;campaignsEnabled:boolean;activationEnabled:boolean}
export const xAdsCapability:XAdsCapability=manifest;
type Env=Record<string,string|undefined>;
const environment=():Env|undefined=>typeof process!=='undefined'?process.env:undefined;
export function xAdsEnabled(kind:'auth'|'campaigns'|'activation'='campaigns',env:Env|undefined=environment(),config:XAdsCapability=xAdsCapability):boolean {
  const configured=(kind!=='activation'||(config.campaignsEnabled===true&&(env===undefined||env.APP_X_ADS_CAMPAIGNS_ENABLED==='true')))&&config[`${kind}Enabled`]===true&&adPlatforms.platforms.x.adsEnabled===true&&adPlatforms.platforms.x.xAdsApproved===true;
  if(!configured)return false;
  return env===undefined||(env.APP_X_ENABLED==='true'&&env[`APP_X_ADS_${kind.toUpperCase()}_ENABLED`]==='true');
}
export function xAdsPathEnabled(path:string){return path==='/api/x-ads'&&(xAdsEnabled('auth')||xAdsEnabled());}
export function xAdsRedirectUri():string {
  const url=new URL(socialConnect.relayOrigin);
  if(url.protocol!=='https:'||url.username||url.password||url.port||url.pathname!=='/'||url.search||url.hash)throw new Error('x_ads_not_configured');
  return `${url.origin}/callback/x_ads`;
}
export function permitsXAdsAuthorization(url:URL,method:string,env:Env|undefined=environment()):boolean {
  return xAdsEnabled('auth',env)&&url.origin==='https://api.x.com'&&!url.username&&!url.password&&!url.hash&&!url.search
    &&method==='POST'&&['/oauth/request_token','/oauth/access_token'].includes(url.pathname);
}
/** Reads needed before an ad account can be registered. Every write has the registry egress gate. */
export function permitsXAdsDiscovery(url:URL,method:string):boolean {
  if(!xAdsEnabled()||method!=='GET'||url.origin!=='https://ads-api.x.com'||url.username||url.password||url.hash)return false;
  const keys=[...url.searchParams.keys()];
  if(keys.some(key=>!['count','cursor','account_ids'].includes(key)||url.searchParams.getAll(key).length!==1))return false;
  return url.pathname==='/12/accounts'||/^\/12\/accounts\/[A-Za-z0-9_-]{1,100}(?:\/funding_instruments)?$/.test(url.pathname);
}

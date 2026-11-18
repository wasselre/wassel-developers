// OAuth 1.0a is distinct from the existing X OAuth2 organic connection.
export interface XCredentials {key:string;keySecret:string;token?:string;tokenSecret?:string}
export const oauthEncode=(value:string)=>encodeURIComponent(value).replace(/[!'()*]/g,char=>`%${char.charCodeAt(0).toString(16).toUpperCase()}`);
const encoder=new TextEncoder();
export async function oauthAuthorization(method:string,url:URL,credentials:XCredentials,extra:Record<string,string>={},clock=Date.now,nonce?:string):Promise<string> {
  const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(18)),byte=>byte.toString(16).padStart(2,'0')).join('');
  const oauth:Record<string,string>={oauth_consumer_key:credentials.key,oauth_nonce:nonce??random(),oauth_signature_method:'HMAC-SHA1',oauth_timestamp:String(Math.floor(clock()/1000)),oauth_version:'1.0',...(credentials.token?{oauth_token:credentials.token}:{}),...extra};
  if(Object.keys(oauth).includes('oauth_signature'))throw new Error('invalid_oauth_parameters');
  const entries=[...url.searchParams.entries(),...Object.entries(oauth)].map(([key,value])=>[oauthEncode(key),oauthEncode(value)] as const)
    .sort(([a,av],[b,bv])=>a<b?-1:a>b?1:av<bv?-1:av>bv?1:0);
  const base=[method.toUpperCase(),`${url.origin}${url.pathname}`,entries.map(([key,value])=>`${key}=${value}`).join('&')].map(oauthEncode).join('&');
  const key=await crypto.subtle.importKey('raw',encoder.encode(`${oauthEncode(credentials.keySecret)}&${oauthEncode(credentials.tokenSecret??'')}`),{name:'HMAC',hash:'SHA-1'},false,['sign']);
  const signature=new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(base)));
  oauth.oauth_signature=btoa(String.fromCharCode(...signature));
  return 'OAuth '+Object.keys(oauth).sort().map(key=>`${oauthEncode(key)}="${oauthEncode(oauth[key]!)}"`).join(', ');
}
export function xCredentials(env:Record<string,string|undefined>=process.env):XCredentials {
  const key=env.APP_X_ADS_API_KEY?.trim(),keySecret=env.APP_X_ADS_API_SECRET?.trim();
  if(!key||!keySecret)throw new Error('x_ads_not_configured');
  return {key,keySecret};
}
export interface XOAuthBundle {v:2;kind:'x_ads_oauth1';token:string;secret:string;userId:string}
export function decodeXBundle(value:unknown):XOAuthBundle {
  let bundle:unknown;try{bundle=typeof value==='string'?JSON.parse(value):null;}catch{throw new Error('x_ads_reconnect_required');}
  const b=bundle as Partial<XOAuthBundle>|null;
  if(b?.v!==2||b.kind!=='x_ads_oauth1'||typeof b.token!=='string'||!b.token||typeof b.secret!=='string'||!b.secret||typeof b.userId!=='string'||!/^\d+$/.test(b.userId))throw new Error('x_ads_reconnect_required');
  return b as XOAuthBundle;
}

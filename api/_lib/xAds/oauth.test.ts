import { describe,expect,it,vi } from 'vitest';
import { oauthAuthorization,decodeXBundle } from './oauth.js';
import { startXAdsAuth,xAdsCallback } from './connect.js';
import { fakeDb } from '../adRoutes/fakes.js';
import { createConnectState } from '../connect/state.js';
const ACTOR='00000000-0000-4000-8000-000000000010';
const ORIGIN='https://synthetic.app.wassel.re';
const env={APP_CONNECT_ENABLED:'true',APP_CONNECT_STATE_SECRET:'synthetic-state-secret-12345678901234567890',APP_X_ADS_API_KEY:'synthetic-key',APP_X_ADS_API_SECRET:'synthetic-secret'};
describe('X Ads OAuth1',()=>{
  it('matches the published OAuth1 RFC signature vector',async()=>{
    const header=await oauthAuthorization('GET',new URL('http://photos.example.net/photos?file=vacation.jpg&size=original'),{key:'dpf43f3p2l4k3l03',keySecret:'kd94hf93k423kf44',token:'nnch734d00sl2jdk',tokenSecret:'pfkkdhi9sl3r4s00'},{},()=>1191242096000,'kllo9940pd9333jh');
    expect(header).toContain('oauth_signature="tR3%2BTy81lMeYAr%2FFid0kMTYa%2FWM%3D"');
  });
  it('does not accept an organic OAuth2 credential as an Ads token',()=>{
    expect(()=>decodeXBundle(JSON.stringify({v:1,access_token:'synthetic',refresh_token:'synthetic-refresh'}))).toThrow('x_ads_reconnect_required');
    expect(decodeXBundle(JSON.stringify({v:2,kind:'x_ads_oauth1',token:'token',secret:'secret',userId:'123'}))).toMatchObject({kind:'x_ads_oauth1'});
  });
  function fixture(){
    const requests=new Map<string,Record<string,unknown>>();
    const f=fakeDb({}, {
      app_x_ads_request_store:args=>{requests.set(String(args.p_nonce),args);return null;},
      app_x_ads_request_consume:args=>{const saved=requests.get(String(args.p_nonce));if(!saved||saved.p_hash!==args.p_hash||saved.p_actor!==args.p_actor)return null;requests.delete(String(args.p_nonce));return saved.p_secret;},
      app_social_connection_upsert:()=>ACTOR,
    });
    const fetch=vi.fn(async(_url:URL|RequestInfo,_init?:RequestInit)=>new Response('oauth_token=request-one&oauth_token_secret=synthetic-request-secret&oauth_callback_confirmed=true'));
    const options={env,fetch:fetch as typeof globalThis.fetch,enabled:()=>true,permit:()=>true,module:async()=>({ok:true as const})};
    return {...f,requests,fetch,options};
  }
  async function begin(f:ReturnType<typeof fixture>){
    const url=await startXAdsAuth(f.db,ACTOR,ORIGIN,f.options);
    expect(new URL(url).origin).toBe('https://connect.wassel.re');
    expect(new URL(url).pathname).toBe('/start/x_ads');
    expect(new URL(url).searchParams.get('oauth_token')).toBe('request-one');
    const requestHeader=new Headers(f.fetch.mock.calls[0]?.[1]?.headers).get('Authorization')!;
    expect(decodeURIComponent(requestHeader)).toContain('oauth_callback="https://connect.wassel.re/callback/x_ads"');
    const args=f.calls.find(call=>call.table==='rpc:app_x_ads_request_store')!.value as Record<string,unknown>;
    const state=await createConnectState({origin:ORIGIN,platform:'x_ads',uid:ACTOR},env.APP_CONNECT_STATE_SECRET,Math.floor(Date.now()/1000),String(args.p_nonce));
    const callback=new URL('/api/connect/callback',ORIGIN);callback.searchParams.set('platform','x_ads');callback.searchParams.set('state',state);callback.searchParams.set('oauth_token','request-one');callback.searchParams.set('oauth_verifier','synthetic-verifier');
    return callback;
  }
  it('stores the request secret server-side, consumes it once and uses a distinct Ads login',async()=>{
    const f=fixture(),callback=await begin(f);
    f.fetch.mockResolvedValue(new Response('oauth_token=synthetic-user-token&oauth_token_secret=synthetic-user-secret&user_id=123&screen_name=synthetic'));
    const response=await xAdsCallback(new Request(callback),f.db,ORIGIN,f.options);
    expect(new URL(response.headers.get('Location')!).searchParams.get('x_ads')).toBe('connected');
    const stored=f.calls.find(call=>call.table==='rpc:app_social_connection_upsert')!.value as Record<string,unknown>;
    expect(stored).toMatchObject({p_platform:'x',p_kind:'login',p_external_id:'x_ads_123',p_mode:'client_owned'});
    expect(JSON.parse(String(stored.p_token))).toMatchObject({v:2,kind:'x_ads_oauth1'});
    expect(f.fetch).toHaveBeenCalledTimes(2);
    const replay=await xAdsCallback(new Request(callback),f.db,ORIGIN,f.options);
    expect(new URL(replay.headers.get('Location')!).searchParams.get('x_ads_error')).toBe('x_ads_request_expired');expect(f.fetch).toHaveBeenCalledTimes(2);
  });
  it('rejects a mismatched token without using up the valid request or exchanging credentials',async()=>{
    const f=fixture(),callback=await begin(f);callback.searchParams.set('oauth_token','other-token');
    const response=await xAdsCallback(new Request(callback),f.db,ORIGIN,f.options);
    expect(new URL(response.headers.get('Location')!).searchParams.get('x_ads_error')).toBe('x_ads_request_expired');expect(f.requests.size).toBe(1);expect(f.fetch).toHaveBeenCalledTimes(1);
  });
  it('rejects expired or foreign-origin state before consuming a request token',async()=>{
    const f=fixture(),callback=await begin(f);
    for(const origin of [ORIGIN,'https://other.app.wassel.re']){
      callback.searchParams.set('state',await createConnectState({origin,platform:'x_ads',uid:ACTOR},env.APP_CONNECT_STATE_SECRET,origin===ORIGIN?1:Math.floor(Date.now()/1000)));
      expect(new URL((await xAdsCallback(new Request(callback),f.db,ORIGIN,f.options)).headers.get('Location')!).searchParams.has('x_ads_error')).toBe(true);
    }
    expect(f.calls.filter(call=>call.table==='rpc:app_x_ads_request_consume')).toHaveLength(0);expect(f.fetch).toHaveBeenCalledTimes(1);
  });
  it('does nothing while authorization is disabled',async()=>{
    const f=fixture();await expect(startXAdsAuth(f.db,ACTOR,ORIGIN,{...f.options,enabled:()=>false})).rejects.toMatchObject({code:'x_ads_disabled'});
    expect(f.fetch).not.toHaveBeenCalled();expect(f.calls).toHaveLength(0);
  });
});

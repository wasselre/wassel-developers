import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll,beforeAll,describe,expect,it } from 'vitest';
const prior=readFileSync('api/_lib/platformData/connectionPurge.database.test.ts','utf8');
const base=prior.match(/const FOUNDATION = `([\s\S]*?)\n`;/)![1]!;
const names=[...prior.match(/for \(const file of \[([\s\S]*?)\]\)/)![1]!.matchAll(/'([^']+\.sql)'/g)].map(match=>match[1]!);
let db:PGlite;
const value=async(sql:string,args:unknown[]=[])=>Object.values((await db.query(sql,args)).rows[0]??{})[0];
const call=(fn:string,args:unknown[])=>value(`select public.${fn}(${args.map((_,i)=>`$${i+1}`).join(',')})`,args);
const actor='00000000-0000-4000-8000-000000000001',nonce='AAAAAAAAAAAAAAAAAAAAAA',hash='a'.repeat(64);
beforeAll(async()=>{db=new PGlite();await db.exec(base);for(const name of [...names,'20261117300100_tiktok_snapchat_ads.sql','20261118071427_x_ads_authorization.sql'])await db.exec(readFileSync(`supabase/migrations/${name}`,'utf8'));},120000);
afterAll(async()=>{await db?.close();});
describe('OAuth1 request credentials in Vault',()=>{
  it('binds request secrets to nonce, actor and token hash, then erases them on one-time consumption',async()=>{
    await call('app_x_ads_request_store',[nonce,hash,actor,'synthetic-secret',new Date(Date.now()+600000).toISOString()]);
    expect(await call('app_x_ads_request_consume',[nonce,'b'.repeat(64),actor])).toBeNull();
    expect(await call('app_x_ads_request_consume',[nonce,hash,'00000000-0000-4000-8000-000000000002'])).toBeNull();
    expect(await call('app_x_ads_request_consume',[nonce,hash,actor])).toBe('synthetic-secret');
    expect(await call('app_x_ads_request_consume',[nonce,hash,actor])).toBeNull();
    expect(await value("select count(*)::int from vault.secrets where name like 'x_ads_request:%'")).toBe(0);
  });
  it('purges expired requests and never returns their secrets',async()=>{
    await call('app_x_ads_request_store',[nonce,hash,actor,'synthetic-secret',new Date(Date.now()+600000).toISOString()]);
    await db.exec("update app_x_ads_requests set expires_at=now()-interval '1 second'");
    expect(await call('app_x_ads_request_consume',[nonce,hash,actor])).toBeNull();
    expect(await value('select count(*)::int from app_x_ads_requests')).toBe(0);
    expect(await value("select count(*)::int from vault.secrets where name like 'x_ads_request:%'")).toBe(0);
  });
  it('keeps organic credentials separate and binds an added account to its Ads login',async()=>{
    const organic=await call('app_social_connection_upsert',['x','profile','123','Synthetic organic',[],JSON.stringify({v:1,access_token:'organic',refresh_token:'refresh'}),null,null,'client_owned',actor]);
    const login=await call('app_social_connection_upsert',['x','login','x_ads_123','Synthetic Ads',[],JSON.stringify({v:2,kind:'x_ads_oauth1',token:'token',secret:'secret',userId:'123'}),null,null,'client_owned',actor]);
    await call('app_x_ads_account_add',[login,'ads-account','Synthetic ad account','Asia/Riyadh','SAR']);
    expect(await call('app_social_connection_permits',['x','ads-account'])).toBe(true);
    expect(await value('select account_kind from app_social_connections where id=$1',[organic])).toBe('profile');
    await db.exec("update app_social_connections set health='revoked' where platform='x' and account_kind='ad_account'");
    expect(await call('app_social_connection_permits',['x','ads-account'])).toBe(false);
    await expect(call('app_x_ads_account_add',[organic,'bad-account','Bad','Asia/Riyadh','SAR'])).rejects.toThrow(/Invalid X account/);
  });
  it('denies authenticated users raw temporary secrets and token mutation',async()=>{
    await db.exec('set role authenticated');try{
      await expect(call('app_x_ads_request_consume',[nonce,hash,actor])).rejects.toThrow(/permission denied/);
      await expect(db.query('select * from app_x_ads_requests')).rejects.toThrow(/permission denied/);
    }finally{await db.exec('reset role');}
  });
});

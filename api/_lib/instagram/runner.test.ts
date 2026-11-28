import {describe,it,expect,vi,afterEach} from 'vitest';
import type {SupabaseClient} from '@supabase/supabase-js';
import binding from '../../../config/bundle-social.json';
import { instagramBinding as runtimeBinding } from '../../../src/lib/isolation/instagramConfig.js';
import {instagramAccount as account} from '../../../src/lib/isolation/deployment';
import * as provider from './provider';
import {runJob,resultFor,verifyFile,type Destination,type Job} from './runner';
import {cronAuthorized,instagramHttp,runtimeReady} from './http';
import {instagramPathEnabled} from '../../../src/lib/isolation/instagram';
const uuid=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const file={asset_id:uuid(2),file_id:uuid(3),bucket:'test',path:'approved.jpg',mime_type:'image/jpeg',size_bytes:100,etag:null};
const job:Job={id:uuid(1),execution_id:uuid(4),content_id:uuid(5),publication_id:uuid(6),status:'publishing',lease_token:uuid(7),create_attempted_at:null,provider_id:null,snapshot:{platform:'instagram',scheduled_at:new Date(Date.now()+86400000).toISOString(),caption:'The approved caption',files:[file]}};
const team:provider.Team={id:account.teamId,organizationId:account.organizationId,socialAccounts:[{id:account.bundleAccountId,type:'INSTAGRAM',externalId:account.externalId,username:account.handle}]};
const post:provider.ProviderPost={id:uuid(8),teamId:account.teamId,organizationId:account.organizationId,referenceKey:`app-ig-${job.id}`,status:'SCHEDULED',socialAccounts:[{socialAccountId:account.bundleAccountId}]};
function fixture(current = true) {
  const writes:{action:string;payload:Record<string,unknown>}[]=[];
  type Row=Record<string,unknown>;
  const tables:Record<string,Row[]>={
    files:[{id:file.file_id,storage_bucket:file.bucket,storage_path:file.path,mime_type:file.mime_type,size_bytes:file.size_bytes,content_etag:null}],
    mos_assets:[{id:file.asset_id,file_id:file.file_id,kind:'design',mime_type:file.mime_type,size_bytes:100}],
    // No REGA licence anywhere: Wassel does not check licences (owner, 13 November 2026).
    mos_content:[{id:job.content_id,project_id:null,campaign_id:null,data:{caption:job.snapshot.caption}}],
    mos_campaigns:[],records:[],
    app_marketing_compliance_settings:[{id:true,banned_phrases:[]}],
  };
  function from(name:string) {
    let rows=[...(tables[name]??[])];
    const query={
      select:()=>query,
      eq:(key:string,value:unknown)=>{rows=rows.filter(row=>row[key]===value);return query;},
      neq:(key:string,value:unknown)=>{rows=rows.filter(row=>row[key]!==value);return query;},
      is:(key:string,value:unknown)=>{rows=rows.filter(row=>row[key]===value);return query;},
      order:()=>query,
      limit:(count:number)=>{rows=rows.slice(0,count);return query;},
      maybeSingle:async()=>({data:rows[0]??null,error:null}),
      single:async()=>({data:rows[0]??null,error:rows[0]?null:{message:'Synthetic row not found'}}),
    };
    return query;
  }
  const db={rpc:vi.fn(async(name:string,args:{p_action:string;p_payload:Record<string,unknown>})=>{
    if(name==='app_marketing_content_current')return {data:{current,title:'Launch post'},error:null};
    writes.push({action:args.p_action,payload:args.p_payload});return {data:{},error:null};
  }),
    from,
    storage:{from:()=>({createSignedUrl:async()=>({data:{signedUrl:`https://faketestproject00000.supabase.co/storage/v1/object/sign/test/approved.jpg?token=synthetic`},error:null})})}} as unknown as SupabaseClient;
  const fake={...provider,getTeam:vi.fn(async()=>team),findPost:vi.fn(async():Promise<provider.ProviderPost|null>=>null),getPost:vi.fn(async()=>post),upload:vi.fn(async()=>uuid(9)),create:vi.fn(async()=>post),remove:vi.fn(async()=>null)};
  return {db,writes,fake};
}
describe('Instagram capability',()=>{
  afterEach(()=>{vi.unstubAllEnvs();vi.restoreAllMocks();});
  it('rejects a foreign team, account, or selected Instagram channel',()=>{
    expect(()=>provider.verifyTeam({...team,id:uuid(99)})).toThrow();
    expect(provider.verifyTeam({...team,socialAccounts:[{...team.socialAccounts[0]!,externalId:'foreign'}]})).toBe(false);
    expect(()=>provider.verifyPost({...post,teamId:uuid(99)},post.referenceKey)).toThrow();
    expect(()=>provider.verifyPost({...post,socialAccounts:[{socialAccountId:uuid(99)}]},post.referenceKey)).toThrow();
  });
  it('uploads approved files and creates exactly one scheduled Instagram post',async()=>{
    const f=fixture();await runJob(f.db,job,f.fake);
    expect(f.fake.create).toHaveBeenCalledOnce();
    expect(f.fake.create).toHaveBeenCalledWith(post.referenceKey,job.snapshot.scheduled_at,{INSTAGRAM:{type:'POST',text:job.snapshot.caption,uploadIds:[uuid(9)],autoFitImage:true}},expect.objectContaining({platform:'instagram'}));
    expect(f.writes.map(w=>w.action)).toEqual(['attempt','finish']);
    expect(f.writes[1]!.payload.status).toBe('scheduled');
  });
  it('refuses a banned phrase before media preparation or provider creation',async()=>{
    const f=fixture(true);
    await runJob(f.db,{...job,snapshot:{...job.snapshot,caption:'Guaranteed return on every unit'}},f.fake);
    expect(f.fake.upload).not.toHaveBeenCalled();expect(f.fake.create).not.toHaveBeenCalled();
    expect(f.writes.map(w=>w.action)).toEqual(['finish']);
    expect(f.writes[0]!.payload.status).toBe('error');
    expect(String(f.writes[0]!.payload.error)).toContain('guaranteed return');
  });
  it('holds stale content before any upload; current content proceeds',async()=>{
    const stale=fixture(false);await runJob(stale.db,job,stale.fake);
    expect(stale.fake.upload).not.toHaveBeenCalled();expect(stale.fake.create).not.toHaveBeenCalled();
    expect(stale.writes).toEqual([{action:'finish',payload:expect.objectContaining({status:'error',error:'MARKETING:FACTS_CHANGED Launch post'})}]);
    const current=fixture();await runJob(current.db,job,current.fake);expect(current.fake.upload).toHaveBeenCalledOnce();expect(current.fake.create).toHaveBeenCalledOnce();
  });
  it('publishes a story placement as a story, without a caption',async()=>{
    const f=fixture();await runJob(f.db,{...job,snapshot:{...job.snapshot,placement:'instagram_story',caption:null}},f.fake);
    expect(f.fake.create).toHaveBeenCalledWith(post.referenceKey,job.snapshot.scheduled_at,{INSTAGRAM:{type:'STORY',uploadIds:[uuid(9)]}},expect.objectContaining({platform:'instagram'}));
    expect(f.writes[1]!.payload.status).toBe('scheduled');
  });
  it('recovers an existing reference without uploading or creating again',async()=>{
    const f=fixture();f.fake.findPost.mockResolvedValue(post);await runJob(f.db,job,f.fake);expect(f.fake.create).not.toHaveBeenCalled();expect(f.fake.upload).not.toHaveBeenCalled();
  });
  it('does not treat referenceKey as a guarantee of exactly-once creation',async()=>{
    const f=fixture();await runJob(f.db,{...job,create_attempted_at:new Date().toISOString()},f.fake);expect(f.fake.create).not.toHaveBeenCalled();expect(f.writes.at(-1)!.payload.status).toBe('uncertain');
  });
  it('records uncertainty after a provider timeout and never retries creation',async()=>{
    const f=fixture();f.fake.create.mockRejectedValue(new provider.ProviderError(0));await runJob(f.db,job,f.fake);expect(f.writes.at(-1)!.payload.status).toBe('uncertain');expect(f.fake.create).toHaveBeenCalledOnce();
  });
  it('posts to the account the job was queued for, and never to a replacement',async()=>{
    const snap={id:uuid(20),type:'SNAPCHAT',externalId:'snap-1',username:'company'};
    const replacement={...snap,id:uuid(21),externalId:'snap-2'};
    const withAccount=(a:typeof snap)=>({...team,socialAccounts:[...team.socialAccounts,a]});
    const snapJob=(destination?:Destination,patch:Partial<Job>={}):Job=>({...job,...patch,snapshot:{...job.snapshot,platform:'snapchat',...(destination?{destination}:{})}});
    const queued={bundle_account_id:snap.id,external_id:'snap-1',handle:'company'};
    // Queued for the account still connected: one post, on that account.
    const same=fixture();same.fake.getTeam.mockResolvedValue(withAccount(snap));
    await runJob(same.db,snapJob(queued),same.fake);
    expect(same.fake.create).toHaveBeenCalledOnce();
    expect(same.fake.create).toHaveBeenCalledWith(expect.any(String),expect.any(String),expect.any(Object),expect.objectContaining({accountId:snap.id,externalId:'snap-1'}));
    // The account was replaced before the handoff: held, nothing uploaded or created.
    const swapped=fixture();swapped.fake.getTeam.mockResolvedValue(withAccount(replacement));
    await runJob(swapped.db,snapJob(queued),swapped.fake);
    expect(swapped.fake.create).not.toHaveBeenCalled();expect(swapped.fake.upload).not.toHaveBeenCalled();
    expect(swapped.writes.at(-1)!.payload).toMatchObject({status:'error'});
    expect(String(swapped.writes.at(-1)!.payload.error)).toContain('account changed');
    // Queued before the app recorded accounts: held too, never sent to whatever is connected now.
    const legacy=fixture();legacy.fake.getTeam.mockResolvedValue(withAccount(snap));
    await runJob(legacy.db,snapJob(),legacy.fake);
    expect(legacy.fake.create).not.toHaveBeenCalled();expect(legacy.writes.at(-1)!.payload).toMatchObject({status:'error'});
    // Handed over, then the account was replaced: looked up on the account it went to, never created again.
    const handed=fixture();handed.fake.getTeam.mockResolvedValue(withAccount(replacement));
    await runJob(handed.db,snapJob(queued,{create_attempted_at:new Date().toISOString()}),handed.fake);
    expect(handed.fake.findPost).toHaveBeenCalledWith(`app-ig-${job.id}`,expect.objectContaining({accountId:snap.id,externalId:'snap-1'}));
    expect(handed.fake.create).not.toHaveBeenCalled();expect(handed.writes.at(-1)!.payload.status).toBe('uncertain');
  });
  it('refuses approved file replacement',()=>{
    expect(()=>verifyFile(file,{id:file.file_id,storage_bucket:file.bucket,storage_path:'replacement',mime_type:file.mime_type,size_bytes:100},{id:file.asset_id,file_id:file.file_id})).toThrow('approval');
  });
  it('cancels a provider schedule before reporting cancellation',async()=>{
    const f=fixture();await runJob(f.db,{...job,status:'cancelling',provider_id:post.id,create_attempted_at:new Date().toISOString()},f.fake);expect(f.fake.remove).toHaveBeenCalledWith(post.id);expect(f.writes.at(-1)!.payload.status).toBe('cancelled');
  });
  it('never claims cancellation if Instagram has already published',async()=>{
    const f=fixture();f.fake.getPost.mockResolvedValue({...post,status:'POSTED',postedDate:new Date().toISOString()});await runJob(f.db,{...job,status:'cancelling',provider_id:post.id},f.fake);expect(f.fake.remove).not.toHaveBeenCalled();expect(f.writes.at(-1)!.payload.status).toBe('posted');
  });
  it('confirms a known deleted schedule on 404 without another post',async()=>{
    const f=fixture();f.fake.getPost.mockRejectedValue(new provider.ProviderError(404));await runJob(f.db,{...job,status:'cancelling',provider_id:post.id,create_attempted_at:'previous'},f.fake);expect(f.writes.at(-1)!.payload.status).toBe('cancelled');expect(f.fake.create).not.toHaveBeenCalled();
  });
  it('requires POSTED and a provider timestamp; restricts returned permalinks',()=>{
    expect(resultFor(post).status).toBe('scheduled');expect(resultFor({...post,status:'POSTED'}).status).toBe('uncertain');
    const result=resultFor({...post,status:'POSTED',postedDate:new Date().toISOString(),externalData:{INSTAGRAM:{url:'https://untrusted.example'}}});expect(result.status).toBe('posted');expect(result.external_url).toBeNull();
  });
  it('requires cron credentials and a separate runtime activation',async()=>{
    expect(cronAuthorized(null,'x'.repeat(32))).toBe(false);expect(cronAuthorized('Bearer '+ 'x'.repeat(32),'x'.repeat(32))).toBe(true);
    expect((await instagramHttp(new Request('https://app.invalid/api/cron/instagram'),true)).status).toBe(401);
    expect((await instagramHttp(new Request('https://app.invalid/api/instagram'))).status).toBe(401);
    expect(runtimeReady()).toBe(false);expect(instagramPathEnabled('/api/instagram')).toBe(true);expect(instagramPathEnabled('/api/marketing-os')).toBe(false);
  });
  it('keeps a binding switched off inert, even with an accidentally enabled environment',async()=>{
    vi.stubEnv('APP_INSTAGRAM_ENABLED','true');
    vi.stubEnv('BUNDLE_SOCIAL_API_KEY','synthetic-provider-key');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','synthetic-own-key');
    vi.stubEnv('CRON_SECRET','x'.repeat(32));
    const outbound=vi.spyOn(globalThis,'fetch');
    // The server reads the generated copy of the binding (instagramConfig.ts), so that is the one switched off here.
    const shipped=runtimeBinding.automaticPublishingEnabled;
    (runtimeBinding as {automaticPublishingEnabled:boolean}).automaticPublishingEnabled=false;
    try {
      expect(runtimeReady()).toBe(false);
      const response=await instagramHttp(new Request('https://app.invalid/api/cron/instagram',{headers:{authorization:'Bearer '+'x'.repeat(32)}}),true);
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ready:false,connected:false});
      expect(outbound).not.toHaveBeenCalled();
    } finally { (runtimeBinding as {automaticPublishingEnabled:boolean}).automaticPublishingEnabled=shipped; }
  });
  it('keeps a deployment without APP_INSTAGRAM_ENABLED inert, now that the binding is on (TEST recordings, 28 Nov)',async()=>{
    // Publishing is on in the binding for the TEST company; each deployment still decides by its own flag.
    vi.stubEnv('APP_INSTAGRAM_ENABLED','');
    vi.stubEnv('BUNDLE_SOCIAL_API_KEY','synthetic-provider-key');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','synthetic-own-key');
    vi.stubEnv('CRON_SECRET','x'.repeat(32));
    const outbound=vi.spyOn(globalThis,'fetch');
    expect(binding.automaticPublishingEnabled).toBe(true);
    expect(runtimeReady()).toBe(false);
    const response=await instagramHttp(new Request('https://app.invalid/api/cron/instagram',{headers:{authorization:'Bearer '+'x'.repeat(32)}}),true);
    expect(response.status).toBe(503);
    expect(outbound).not.toHaveBeenCalled();
  });
});

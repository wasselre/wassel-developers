import {describe,it,expect,vi,afterEach} from 'vitest';
import type {SupabaseClient} from '@supabase/supabase-js';
import binding from '../../../config/bundle-social.json';
import * as provider from './provider';
import {runJob,resultFor,verifyFile,type Job} from './runner';
import {cronAuthorized,instagramHttp,runtimeReady} from './http';
import {instagramPathEnabled} from '../../../src/lib/isolation/instagram';
const uuid=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const file={asset_id:uuid(2),file_id:uuid(3),bucket:'test',path:'approved.jpg',mime_type:'image/jpeg',size_bytes:100,etag:null};
const job:Job={id:uuid(1),execution_id:uuid(4),content_id:uuid(5),publication_id:uuid(6),status:'publishing',lease_token:uuid(7),create_attempted_at:null,provider_id:null,snapshot:{platform:'instagram',scheduled_at:new Date(Date.now()+86400000).toISOString(),caption:'The approved caption',files:[file]}};
const team:provider.Team={id:binding.teamId,organizationId:binding.organizationId,socialAccounts:[{id:binding.accounts.instagram.bundleAccountId,type:'INSTAGRAM',externalId:binding.accounts.instagram.externalId,username:binding.accounts.instagram.handle}]};
const post:provider.ProviderPost={id:uuid(8),teamId:binding.teamId,organizationId:binding.organizationId,referenceKey:`alkhoyool-ig-${job.id}`,status:'SCHEDULED',socialAccounts:[{socialAccountId:binding.accounts.instagram.bundleAccountId}]};
function fixture() {
  const writes:{action:string;payload:Record<string,unknown>}[]=[];
  const db={rpc:vi.fn(async(_name:string,args:{p_action:string;p_payload:Record<string,unknown>})=>{writes.push({action:args.p_action,payload:args.p_payload});return {data:{},error:null};}),
    from:(name:string)=>({select:()=>({eq:()=>({single:async()=>({data:name==='files'?{id:file.file_id,storage_bucket:file.bucket,storage_path:file.path,mime_type:file.mime_type,size_bytes:file.size_bytes,content_etag:null}:{id:file.asset_id,file_id:file.file_id,kind:'design',mime_type:file.mime_type,size_bytes:100},error:null})})})}),
    storage:{from:()=>({createSignedUrl:async()=>({data:{signedUrl:`https://${binding.supabaseProjectRef}.supabase.co/storage/v1/object/sign/test/approved.jpg?token=synthetic`},error:null})})}} as unknown as SupabaseClient;
  const fake={...provider,getTeam:vi.fn(async()=>team),findPost:vi.fn(async():Promise<provider.ProviderPost|null>=>null),getPost:vi.fn(async()=>post),upload:vi.fn(async()=>uuid(9)),create:vi.fn(async()=>post),remove:vi.fn(async()=>null)};
  return {db,writes,fake};
}
describe('Alkhoyool Instagram capability',()=>{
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
    expect(f.fake.create).toHaveBeenCalledWith(post.referenceKey,job.snapshot.scheduled_at,{INSTAGRAM:{type:'POST',text:job.snapshot.caption,uploadIds:[uuid(9)],autoFitImage:true}});
    expect(f.writes.map(w=>w.action)).toEqual(['attempt','finish']);
    expect(f.writes[1]!.payload.status).toBe('scheduled');
  });
  it('publishes a story placement as a story, without a caption',async()=>{
    const f=fixture();await runJob(f.db,{...job,snapshot:{...job.snapshot,placement:'instagram_story',caption:null}},f.fake);
    expect(f.fake.create).toHaveBeenCalledWith(post.referenceKey,job.snapshot.scheduled_at,{INSTAGRAM:{type:'STORY',uploadIds:[uuid(9)]}});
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
    expect((await instagramHttp(new Request('https://alkhoyool.invalid/api/cron/instagram'),true)).status).toBe(401);
    expect((await instagramHttp(new Request('https://alkhoyool.invalid/api/instagram'))).status).toBe(401);
    expect(runtimeReady()).toBe(false);expect(instagramPathEnabled('/api/instagram')).toBe(true);expect(instagramPathEnabled('/api/marketing-os')).toBe(false);
  });
  it('keeps a fully configured inactive release inert, even with an accidentally enabled environment',async()=>{
    vi.stubEnv('ALKHOYOOL_INSTAGRAM_ENABLED','true');
    vi.stubEnv('BUNDLE_SOCIAL_API_KEY','synthetic-provider-key');
    vi.stubEnv('BUNDLE_SOCIAL_TEAM_ID',binding.teamId);
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','synthetic-own-key');
    vi.stubEnv('CRON_SECRET','x'.repeat(32));
    const outbound=vi.spyOn(globalThis,'fetch');
    expect(binding.automaticPublishingEnabled).toBe(false);
    expect(runtimeReady()).toBe(false);
    const response=await instagramHttp(new Request('https://alkhoyool.invalid/api/cron/instagram',{headers:{authorization:'Bearer '+'x'.repeat(32)}}),true);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ready:false,connected:false});
    expect(outbound).not.toHaveBeenCalled();
  });
});

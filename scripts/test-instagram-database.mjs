import { PGlite } from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();
await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
 CREATE SCHEMA auth; CREATE SCHEMA app_private; CREATE SCHEMA storage;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
 CREATE FUNCTION app_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid()='00000000-0000-4000-8000-000000000001'::uuid $$;
 CREATE FUNCTION wassell_search_norm(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$SELECT $1$$;
 CREATE FUNCTION wassell_tags_text(text[]) RETURNS text LANGUAGE sql IMMUTABLE AS $$SELECT array_to_string($1,' ')$$;
 CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(),bucket_id text,name text,metadata jsonb);
 GRANT USAGE ON SCHEMA public,auth,app_private TO authenticated,service_role;`);
const foundation=readFileSync('supabase/migrations/20261005154822_foundation_02.sql','utf8');
for(const table of ['files','mos_campaigns','mos_content','mos_publications','mos_platform_accounts','mos_assets','workflow_role_tasks',
 'models','records','document_links','file_enrichment_settings','file_enrichment_jobs','file_vocabularies','file_document_types','file_metadata_provenance','file_subjects']) {
 const start=foundation.indexOf(`CREATE TABLE IF NOT EXISTS public."${table}" (`);
 const end=foundation.indexOf('\n);',start)+4;
 assert.ok(start>=0 && end>start,table);await db.exec(foundation.slice(start,end).replaceAll('uuid_generate_v4()', 'gen_random_uuid()'));
}
// Run the exact deployed completion function with the pending Instagram guard.
// The link view needs only the columns read by completion in this local fixture.
await db.exec('CREATE VIEW public.file_links AS SELECT file_id,model_id,record_id FROM public.document_links;');
function sqlFunction(source, name, terminator) {
 const start=source.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
 const end=source.indexOf(terminator,start)+terminator.length;
 assert.ok(start>=0 && end>start,name);
 return source.slice(start,end);
}
await db.exec(sqlFunction(readFileSync('supabase/migrations/20261005154902_foundation_04.sql','utf8'),'file_enrichment_may_apply','$function$;'));
await db.exec(sqlFunction(readFileSync('supabase/migrations/20261006071240_file_ai_autolink.sql','utf8'),'file_enrichment_complete','$function$;'));
const workspace=readFileSync('supabase/migrations/20261005203731_marketing_workspace.sql','utf8');
await db.exec(workspace.slice(workspace.indexOf('CREATE TABLE public.app_marketing_execution'),workspace.indexOf('DO $policies$')));
await db.exec('GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO authenticated;');
await db.exec(readFileSync('supabase/migrations/20261006082135_instagram_publishing.sql','utf8'));
const q=async(sql,args=[])=> (await db.query(sql,args)).rows;
const rpc=async(action,payload={})=>(await q('select app_instagram_service($1,$2) as result',[action,payload]))[0].result;
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
let checks=0;
async function test(label,fn){try{await fn();checks++;console.log('PASS '+label);}catch(e){console.error(label,e.message,e.where??'');await db.close();process.exit(1);}}
const file=id(10),asset=id(11),content=id(12),publication=id(13),execution=id(14);
await q("insert into files(id,uploaded_by_user_id,original_name,mime_type,size_bytes,storage_bucket,storage_path,kind,title,document_type,owner_user_id) values($1,$2,'synthetic.jpg','image/jpeg',100,'test','approved.jpg','image','Synthetic','marketing_design',$2)",[file,id(1)]);
await q("insert into mos_assets(id,title,kind,file_id,mime_type,size_bytes) values($1,'Synthetic','design',$2,'image/jpeg',100)",[asset,file]);
const snapshot={content_id:content,round:1,data:{caption:'Approved'},caption:'Approved',files:[{asset_id:asset,file_id:file,bucket:'test',path:'approved.jpg',mime_type:'image/jpeg',size_bytes:100,etag:null}],approved_by:id(1),approved_at:new Date().toISOString()};
await q("insert into mos_content(id,title,content_type_id,purpose,data) values($1,'Synthetic',$2,'organic',$3)",[content,id(20),{app_approval:snapshot}]);
await q("insert into storage.objects(bucket_id,name,metadata) values('test','approved.jpg','{\"eTag\":\"approved\"}')");
await db.exec('SET ROLE service_role');
const destination={handle:'fake_instagram',bundle_account_id:'00000000-0000-4000-8000-000000000003'};
const account=(await rpc('account',{connected:true,...destination})).account_id;
await q("insert into mos_publications(id,content_id,platform,account_id,status,scheduled_at) values($1,$2,'instagram',$3,'scheduled',now()+interval '1 day')",[publication,content,account]);
const scheduled=new Date(Date.now()+86400000).toISOString();
await q("insert into app_marketing_execution(id,kind,subject_id,content_id,publication_id,revision,destination,snapshot) values($1,'organic',$2,$2,$3,1,$4,$5)",[execution,content,publication,'instagram:'+account,{...snapshot,platform:'instagram',account_id:account,scheduled_at:scheduled}]);
let job;
await test('enqueue validates approval and deduplicates identical requests',async()=>{job=await rpc('enqueue',{publication_id:publication,...destination});assert.equal((await rpc('enqueue',{publication_id:publication,...destination})).id,job.id);});
await test('only one consumer may lease a job',async()=>{job=await rpc('claim',{id:job.id});assert.ok(job.lease_token);assert.equal(await rpc('claim',{id:job.id}),null);});
await test('stale consumers cannot record an outcome',async()=>{await assert.rejects(rpc('finish',{id:job.id,lease_token:id(99),status:'scheduled'}),/STALE_LEASE/);});
await test('browser tokens cannot call the service RPC or mutate jobs',async()=>{await db.exec('RESET ROLE; SET ROLE authenticated');await assert.rejects(rpc('claim'),/permission denied/);await assert.rejects(q('update app_instagram_jobs set status=\'posted\''),/permission denied/);await db.exec('RESET ROLE; SET ROLE service_role');});
await test('revision, approved file replacement and storage upsert are blocked',async()=>{await assert.rejects(q('update mos_content set data=\'{}\' where id=$1',[content]),/CANCEL_SCHEDULE/);await assert.rejects(q("insert into workflow_role_tasks(subject_table,subject_id,step_key,role_key,status) values('mos_content',$1,'writing','writer','open')",[content]),/CANCEL_SCHEDULE/);await assert.rejects(q("update files set storage_path='changed' where id=$1",[file]),/OPEN_REVISION/);await db.exec('RESET ROLE');await assert.rejects(q("update storage.objects set metadata='{\"eTag\":\"changed\"}'"),/OPEN_REVISION/);await db.exec('SET ROLE service_role');});
await test('handoff attempt survives lease expiration and cannot be repeated',async()=>{await rpc('attempt',{id:job.id,lease_token:job.lease_token});await assert.rejects(rpc('attempt',{id:job.id,lease_token:job.lease_token}),/STALE_LEASE/);await q("update app_instagram_jobs set lease_until=now()-interval '1 minute' where id=$1",[job.id]);job=await rpc('claim',{id:job.id});assert.ok(job.create_attempted_at);});
await test('SCHEDULED is submitted and never falsely published',async()=>{await rpc('finish',{id:job.id,lease_token:job.lease_token,status:'scheduled',provider_status:'SCHEDULED',provider_id:id(30)});assert.equal((await q('select status from mos_publications where id=$1',[publication]))[0].status,'scheduled');});
await test('local cancel cannot hide a remote scheduled post',async()=>{await db.exec(`RESET ROLE; SET ROLE authenticated; SELECT set_config('test.uid','${id(1)}',false)`);await assert.rejects(q("update app_marketing_execution set status='cancelled' where id=$1",[execution]),/USE_PUBLISHING_API/);await db.exec("RESET ROLE; SELECT set_config('test.uid','',false); SET ROLE service_role");});
await test('confirmed cancellation releases the schedule for a new handoff',async()=>{job=await rpc('cancel_claim',{id:job.id});await rpc('finish',{id:job.id,lease_token:job.lease_token,status:'cancelled',provider_status:'DELETED'});assert.equal((await q('select status from mos_publications where id=$1',[publication]))[0].status,'cancelled');await q("update app_marketing_execution set status='blocked' where id=$1",[execution]);const next=await rpc('enqueue',{publication_id:publication,...destination});assert.notEqual(next.id,job.id);job=await rpc('claim',{id:next.id});});
await test('POSTED requires evidence; confirmed result becomes published',async()=>{await assert.rejects(rpc('finish',{id:job.id,lease_token:job.lease_token,status:'posted',provider_status:'SCHEDULED',provider_id:id(31)}),/PUBLICATION_EVIDENCE/);await rpc('finish',{id:job.id,lease_token:job.lease_token,status:'posted',provider_status:'POSTED',provider_id:id(31),published_at:new Date().toISOString()});assert.equal((await q('select status from mos_publications where id=$1',[publication]))[0].status,'published');});
await test('an unapproved snapshot is rejected',async()=>{await q('insert into mos_publications(id,content_id,platform,status,scheduled_at) values($1,$2,\'instagram\',\'scheduled\',now()+interval \'1 day\')',[id(40),content]);await q("insert into app_marketing_execution(id,kind,subject_id,content_id,publication_id,destination,snapshot) values($1,'organic',$2,$2,$3,'instagram:forged','{}')",[id(41),content,id(40)]);await assert.rejects(rpc('enqueue',{publication_id:id(40)}),/FINAL_APPROVAL/);});
await test('deployed file-AI completion enriches and links approved media',async()=>{
  await q("insert into models(id,name,label_ar,label_en) values($1,'all_projects','Synthetic','Synthetic')",[id(70)]);
  await q('insert into records(id,model_id) values($1,$2)',[id(71),id(70)]);
  await q('insert into file_enrichment_settings(id,is_enabled,auto_link_enabled) values(true,true,true)');
  await q("insert into file_vocabularies(dimension,value,label_ar,label_en) values('primary_category','raw_photo','Synthetic','Synthetic'),('asset_nature','real','Synthetic','Synthetic'),('usage_rights','owned','Synthetic','Synthetic')");
  await q("insert into file_document_types(value,label_ar,label_en) values('interior','Synthetic','Synthetic')");
  await q("update files set usage_rights='licensed',tags=ARRAY['human'] where id=$1",[file]);
  await q("insert into file_metadata_provenance(file_id,field_path,state) values($1,'title','human_approved'),($1,'usage_rights','human_modified')",[file]);
  await q("insert into file_enrichment_jobs(id,file_id,status,reason) values($1,$2,'running','upload')",[id(72),file]);
  const result={model:'synthetic-test',description:'Synthetic analysis',title:'AI suggested title',primary_category:'raw_photo',asset_nature:'real',usage_rights:'owned',tags:['synthetic'],subjects:['interior'],link_suggestions:[{model_id:id(70),record_id:id(71),model_name:'all_projects'}]};
  assert.equal((await q('select file_enrichment_complete($1,$2) as done',[id(72),result]))[0].done,true);
  assert.equal((await q('select file_enrichment_complete($1,$2) as done',[id(72),result]))[0].done,false);
  const saved=(await q('select * from files where id=$1',[file]))[0];
  assert.equal(saved.ai_description,'Synthetic analysis');
  assert.equal(saved.primary_category,'raw_photo');
  assert.equal(saved.asset_nature,'real');
  assert.equal(saved.title,'Synthetic');
  assert.equal(saved.usage_rights,'licensed');
  assert.deepEqual([...saved.tags].sort(),['human','synthetic']);
  assert.equal((await q('select record_id from document_links where file_id=$1',[file]))[0].record_id,id(71));
  assert.equal((await q('select subject from file_subjects where file_id=$1',[file]))[0].subject,'interior');
  assert.equal((await q('select status from file_enrichment_jobs where id=$1',[id(72)]))[0].status,'completed');
  assert.equal(saved.storage_path,'approved.jpg');
  assert.equal(saved.mime_type,'image/jpeg');
  assert.equal(Number(saved.size_bytes),100);
});
await test('enrichment cannot change media evidence or delete an approved file',async()=>{
  for(const edit of ["mime_type='video/mp4'","size_bytes=200","content_etag='replacement'","checksum_sha256='replacement'","status='archived'","archived_at=now()"]){
    await assert.rejects(q('update files set '+edit+' where id=$1',[file]),/OPEN_REVISION/);
  }
  await assert.rejects(q('delete from files where id=$1',[file]),/OPEN_REVISION/);
});
await db.close();console.log(`${checks} Instagram database checks passed; synthetic local data only.`);

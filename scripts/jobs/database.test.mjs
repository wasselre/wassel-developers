import { PGlite } from '@electric-sql/pglite';
import { readFileSync,readdirSync } from 'node:fs';
import { beforeAll,afterAll,describe,it,expect } from 'vitest';
const db=new PGlite();const owner='00000000-0000-4000-8000-000000000001';const viewer='00000000-0000-4000-8000-000000000002';const stranger='00000000-0000-4000-8000-000000000003';
const migration='20261117161338_hq_jobs.sql';let job;const fields=[{id:'experience',type:'textarea',label_ar:'الخبرة',label_en:'Experience',required:true}];
async function as(user,sql,args=[],aal='aal2'){await db.query("select set_config('test.uid',$1,false),set_config('test.jwt',$2,false)",[user||'',JSON.stringify({aal})]);await db.exec('SET ROLE '+(user?'authenticated':'anon'));try{return (await db.query(sql,args)).rows[0]?.r;}finally{await db.exec('RESET ROLE');}}
const call=(user,name,args=[],aal)=>as(user,name,args,aal);
beforeAll(async()=>{await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;CREATE SCHEMA auth;CREATE TABLE auth.users(id uuid PRIMARY KEY);CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.uid',true),'')::uuid$$;CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT coalesce(nullif(current_setting('test.jwt',true),''),'{}')::jsonb$$;GRANT USAGE ON SCHEMA public,auth TO anon,authenticated,service_role;
 CREATE SCHEMA storage;CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(),bucket_id text,name text);ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;GRANT USAGE ON SCHEMA storage TO anon,authenticated,service_role;GRANT SELECT ON storage.objects TO authenticated,anon;`);
const base=new URL('../../control/supabase/migrations/',import.meta.url);for(const f of readdirSync(base).filter(f=>f.endsWith('.sql')&&f!==migration).sort())await db.exec(readFileSync(new URL(f,base),'utf8'));
await db.query('INSERT INTO auth.users VALUES($1),($2),($3)',[owner,viewer,stranger]);await db.query("INSERT INTO public.fleet_operators(user_id,email) VALUES($1,'owner@example.invalid'),($2,'viewer@example.invalid')",[owner,viewer]);await db.query("INSERT INTO public.fleet_operator_permissions(user_id,key) VALUES($1,'hq.tickets.manage')",[owner]);await db.exec(readFileSync(new URL(migration,base),'utf8'));await db.query("INSERT INTO public.fleet_operator_permissions(user_id,key) VALUES($1,'hq.jobs.view'),($1,'hq.applications.view')",[viewer]);
job=await call(owner,'SELECT public.hq_job_save($1::jsonb,null) r',[JSON.stringify({slug:'synthetic-role',title_ar:'وظيفة اختبار',title_en:'Synthetic role',body_ar:'وصف وظيفة للاختبار فقط لا يمثل وظيفة حقيقية.',body_en:'Synthetic role description for isolated testing only.',status:'published',fields})]);},120000);
afterAll(()=>db.close());
describe('recruiting durable workflow and permissions',()=>{
 it('denies anonymous, non-operator, viewer writes, AAL1 when the second factor is required, and inactive operator',async()=>{
  await expect(call(null,'SELECT public.hq_jobs_list() r')).rejects.toMatchObject({code:'42501'});
  await expect(call(stranger,'SELECT public.hq_jobs_list() r')).rejects.toMatchObject({message:'permission_required'});
  await expect(call(viewer,'SELECT public.hq_job_save($1,null) r',[JSON.stringify(job)])).rejects.toMatchObject({message:'permission_required'});
  // Owner decision 2026-11-28 (20261128140000_hq_users.sql): hq_require_aal2 is off, so a password-only (AAL1) session is let in.
  await expect(call(owner,'SELECT public.hq_jobs_list() r',[],'aal1')).resolves.toEqual(expect.anything());
  // Switching the setting back on still refuses AAL1.
  await db.exec("UPDATE public.control_settings SET value='on' WHERE key='hq_require_aal2'");
  try{await expect(call(owner,'SELECT public.hq_jobs_list() r',[],'aal1')).rejects.toMatchObject({message:'second_factor_required'});}
  finally{await db.exec("UPDATE public.control_settings SET value='off' WHERE key='hq_require_aal2'");}
  await db.query('UPDATE public.fleet_operators SET active=false WHERE user_id=$1',[viewer]);await expect(call(viewer,'SELECT public.hq_jobs_list() r')).rejects.toThrow();await db.query('UPDATE public.fleet_operators SET active=true WHERE user_id=$1',[viewer]);
 });
 it('enforces optimistic edits, public slug stability and safe upload definitions',async()=>{
  await expect(call(owner,'SELECT public.hq_job_save($1,$2) r',[JSON.stringify(job),0])).rejects.toMatchObject({message:'version_conflict'});
  await expect(call(owner,'SELECT public.hq_job_save($1,$2) r',[JSON.stringify({...job,slug:'changed'}),job.version])).rejects.toMatchObject({message:'published_job_immutable'});
  await expect(call(owner,'SELECT public.hq_job_save($1,$2) r',[JSON.stringify({...job,fields:[{...fields[0],type:'file',extensions:['html'],max_bytes:1234}]}),job.version])).rejects.toMatchObject({message:'invalid_job'});
 });
 it('allows corrected data only after locked recovery invalidates an uncommitted lease',async()=>{
  const copy={...job,slug:'retry-only'};delete copy.id;delete copy.version;
  const retryJob=await call(owner,'SELECT public.hq_job_save($1,null) r',[JSON.stringify(copy)]);
  const id='00000000-0000-4000-8000-000000000096',hash='d'.repeat(64);
  const begin=async(fingerprint)=>(await db.query('SELECT public.hq_job_intake_begin($1,$2,$3,$4,$5) r',[id,retryJob.slug,hash,fingerprint,retryJob.version])).rows[0].r;
  const first=await begin('e'.repeat(64));
  expect((await db.query('SELECT public.hq_job_intake_abort($1,$2) r',[id,first.lease_id])).rows[0].r).toEqual({safe_to_clean:true});
  await expect(db.query('SELECT public.hq_job_intake_finish($1,$2,$3,$4)',[id,first.lease_id,'{}','[]'])).rejects.toMatchObject({message:'lease_expired'});
  const corrected=await begin('f'.repeat(64));expect(corrected.lease_id).not.toBe(first.lease_id);
  const app={name:'Corrected Applicant',email:'corrected@example.invalid',phone:'+966500000002',lang:'en',answers:{experience:'Corrected experience'},job_version:retryJob.version};
  const done=(await db.query('SELECT public.hq_job_intake_finish($1,$2,$3,$4) r',[id,corrected.lease_id,JSON.stringify(app),'[]'])).rows[0].r;
  expect((await db.query('SELECT public.hq_job_intake_abort($1,$2) r',[id,corrected.lease_id])).rows[0].r).toEqual({...done,safe_to_clean:false});
  expect((await call(owner,'SELECT public.hq_job_applications($1) r',[retryJob.id]))).toHaveLength(1);
 });
 it('rejects a recovered lease even when finish has an older transaction clock',async()=>{
  const id='00000000-0000-4000-8000-000000000094';
  const begin=(await db.query('SELECT public.hq_job_intake_begin($1,$2,$3,$4,$5) r',[id,job.slug,'3'.repeat(64),'4'.repeat(64),job.version])).rows[0].r;
  await db.exec('BEGIN');
  try{
   await new Promise(resolve=>setTimeout(resolve,1200));
   await db.query("UPDATE public.hq_job_uploads SET rejected=true,expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[id]);
   const row=(await db.query('SELECT rejected,expires_at<clock_timestamp() wall_expired,expires_at<now() transaction_expired FROM public.hq_job_uploads WHERE id=$1',[id])).rows[0];
   expect(row).toEqual({rejected:true,wall_expired:true,transaction_expired:false});
   await expect(db.query('SELECT public.hq_job_intake_finish($1,$2,$3,$4)',[id,begin.lease_id,JSON.stringify({name:'Delayed Applicant',email:'delayed@example.invalid',phone:'+966500000003',lang:'en',answers:{},job_version:job.version}),'[]'])).rejects.toMatchObject({message:'lease_expired'});
  }finally{await db.exec('ROLLBACK');}
  expect((await db.query('SELECT count(*)::int n FROM public.hq_applications WHERE id=$1',[id])).rows[0].n).toBe(0);
 });
 it('counts rejected retries in the per-client attempt limit',async()=>{
  const id='00000000-0000-4000-8000-000000000095',hash='1'.repeat(64);
  for(let i=0;i<10;i++){const begin=(await db.query('SELECT public.hq_job_intake_begin($1,$2,$3,$4,$5) r',[id,job.slug,hash,'2'.repeat(64),job.version])).rows[0].r;await db.query('SELECT public.hq_job_intake_abort($1,$2)',[id,begin.lease_id]);}
  await expect(db.query('SELECT public.hq_job_intake_begin($1,$2,$3,$4,$5)',[id,job.slug,hash,'2'.repeat(64),job.version])).rejects.toMatchObject({message:'rate_limited'});
 });
 it('persists once, retains snapshots, restricts files and rejects new submissions after close',async()=>{
  const id='00000000-0000-4000-8000-000000000099',hash='a'.repeat(64),fingerprint='b'.repeat(64);
  const begin=async(id,key=fingerprint)=> (await db.query('SELECT public.hq_job_intake_begin($1,$2,$3,$4,$5) r',[id,job.slug,hash,key,job.version])).rows[0].r;
  const started=await begin(id);await expect(begin(id)).rejects.toMatchObject({message:'submission_busy'});
  const path=id+'/'+started.lease_id+'/cv.pdf';await db.query("INSERT INTO storage.objects(bucket_id,name) VALUES('hq-applications',$1)",[path]);
  const finish=(await db.query('SELECT public.hq_job_intake_finish($1,$2,$3,$4) r',[id,started.lease_id,JSON.stringify({name:'Synthetic Applicant',email:'test@example.invalid',phone:'+966500000001',lang:'en',answers:{experience:'Synthetic experience'},job_version:job.version}),JSON.stringify([{field_id:'cv',path,name:'cv.pdf',size:10,mime:'application/pdf'}])])).rows[0].r;
  expect(finish.receipt).toBeGreaterThan(0);expect(await begin(id)).toEqual(finish);await expect(begin(id,'c'.repeat(64))).rejects.toMatchObject({message:'retry_conflict'});
  const loaded=await call(viewer,'SELECT public.hq_job_applications($1) r',[job.id]);expect(loaded).toHaveLength(1);expect(loaded[0].job_snapshot.title_en).toBe(job.title_en);
  const visible=await as(viewer,'SELECT count(*)::int r FROM storage.objects');expect(visible).toBe(1);
  const hidden=await as(null,'SELECT count(*)::int r FROM storage.objects');expect(hidden).toBe(0);
  await expect(call(stranger,'SELECT public.hq_job_applications($1) r',[job.id])).rejects.toThrow();
  await expect(call(viewer,'SELECT public.hq_application_update($1,$2,$3,$4) r',[id,'reviewing','',1])).rejects.toThrow();
  expect(await call(owner,'SELECT public.hq_application_update($1,$2,$3,$4) r',[id,'reviewing','Synthetic followup',1])).toMatchObject({status:'reviewing',version:2});
  const changed=await call(owner,'SELECT public.hq_job_save($1,$2) r',[JSON.stringify({...job,title_en:'Updated title',status:'closed'}),job.version]);
  expect(changed.status).toBe('closed');expect((await call(owner,'SELECT public.hq_job_applications($1) r',[job.id]))[0].job_snapshot.title_en).toBe('Synthetic role');
  await expect(begin('00000000-0000-4000-8000-000000000098')).rejects.toMatchObject({message:'job_closed'});expect(await begin(id)).toEqual(finish);
 });
});

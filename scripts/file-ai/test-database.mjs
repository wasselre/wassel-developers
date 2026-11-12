import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
try {
await db.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE SCHEMA auth; CREATE SCHEMA app_private;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.user',true),'')::uuid $$;
 CREATE FUNCTION app_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(current_setting('test.admin',true),'false')='true' $$;
 CREATE FUNCTION public.wassell_can_access_file(uuid,text) RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(current_setting('test.noview',true),'')<>'true' $$;
 -- The signed-in person's app user id (users.id), from test.appuser.
 CREATE FUNCTION public.wassell_app_user_id(uuid) RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.appuser',true),'')::uuid $$;
 -- The plan (20261112500002): file AI is offered unless test.noplan says otherwise.
 CREATE FUNCTION app_private.ai_feature_in_plan(p text) RETURNS boolean LANGUAGE sql AS $$ SELECT NOT (p = 'file_tagging' AND coalesce(current_setting('test.noplan',true),'')='true') $$;
 -- has(kind, key): the keys the test's person holds, from test.keys (AGENTS.md: system owners pass in the real one).
 CREATE FUNCTION app_private.has(p_kind text, p_key text) RETURNS boolean LANGUAGE sql AS $$ SELECT p_kind || ':' || p_key = ANY(string_to_array(coalesce(current_setting('test.keys',true),''),',')) $$;
 CREATE TABLE app_permission_catalog(key text PRIMARY KEY,workspace_kind text,scoped boolean,external boolean,label_en text,label_ar text,sort int);
 INSERT INTO app_permission_catalog VALUES ('files.manage','technical',false,false,'File library search, saved views and AI review','بحث مكتبة الملفات والعروض المحفوظة ومراجعة الذكاء الاصطناعي',101);
 CREATE TABLE app_workspaces(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),kind text);
 CREATE TABLE app_workspace_roles(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid REFERENCES app_workspaces,key text);
 CREATE TABLE app_workspace_role_permissions(role_id uuid REFERENCES app_workspace_roles,permission_key text,scope text,PRIMARY KEY(role_id,permission_key));
 CREATE TABLE models(id uuid PRIMARY KEY,name text);
 CREATE TABLE records(id uuid PRIMARY KEY,model_id uuid REFERENCES models,data jsonb);
 CREATE TABLE files(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),uploaded_by_user_id uuid,title text,original_name text,kind text,mime_type text,document_type text,size_bytes bigint,
 storage_bucket text,storage_path text,origin text DEFAULT 'user_upload',ai_description text,ai_suggestions jsonb,tags text[] DEFAULT '{}',
 primary_category text,asset_nature text,acquisition_source text,usage_rights text,production_state text,created_at timestamptz DEFAULT now());
 CREATE TABLE file_enrichment_settings(id boolean PRIMARY KEY DEFAULT true,is_enabled boolean DEFAULT false,max_queue_depth int DEFAULT 500,auto_link_enabled boolean DEFAULT false);
 CREATE TABLE file_enrichment_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),file_id uuid REFERENCES files ON DELETE CASCADE,status text DEFAULT 'queued',reason text,worker_id text,attempts int DEFAULT 0,started_at timestamptz,finished_at timestamptz,created_at timestamptz DEFAULT now(),error text,error_kind text);
 CREATE UNIQUE INDEX one_active ON file_enrichment_jobs(file_id) WHERE status IN ('queued','running');
 CREATE TABLE file_vocabularies(dimension text,value text,label_ar text,label_en text,applies_to_kinds text[],sort int,active boolean,PRIMARY KEY(dimension,value));
 CREATE TABLE file_document_types(value text PRIMARY KEY,label_ar text,label_en text,applies_to_kinds text[],default_confidentiality text,sort int,active boolean);
 CREATE TABLE file_metadata_provenance(file_id uuid REFERENCES files,field_path text,state text,model text,decided_at timestamptz,decided_by uuid,PRIMARY KEY(file_id,field_path));
 CREATE TABLE file_subjects(file_id uuid REFERENCES files,subject text REFERENCES file_document_types,PRIMARY KEY(file_id,subject));
 CREATE TABLE document_links(file_id uuid REFERENCES files,model_id uuid REFERENCES models,record_id uuid REFERENCES records,created_by_user_id uuid,role text,UNIQUE(file_id,model_id,record_id));
 CREATE VIEW file_links AS SELECT file_id,model_id,record_id FROM document_links;
 CREATE OR REPLACE FUNCTION public.file_enrichment_enqueue(p_file_id uuid, p_reason text DEFAULT 'manual'::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_enabled boolean;
  v_max     int;
  v_depth   int;
  v_kind    text;
BEGIN
  SELECT is_enabled, max_queue_depth INTO v_enabled, v_max FROM public.file_enrichment_settings WHERE id;
  IF NOT coalesce(v_enabled, false) THEN RETURN false; END IF;

  SELECT kind INTO v_kind FROM public.files WHERE id = p_file_id;
  IF v_kind IS NULL OR v_kind NOT IN ('image','pdf','document','video','audio') THEN RETURN false; END IF;

  -- Turning a file away costs nothing: the backlog lives in the DATA (unenriched
  -- files), picked up by the next backfill run — same posture as the listing mirror.
  SELECT count(*) INTO v_depth FROM public.file_enrichment_jobs WHERE status IN ('queued','running');
  IF v_depth >= v_max THEN RETURN false; END IF;

  INSERT INTO public.file_enrichment_jobs (file_id, reason)
  VALUES (p_file_id, coalesce(p_reason, 'manual'))
  ON CONFLICT (file_id) WHERE status IN ('queued','running') DO NOTHING;
  RETURN true;
END $function$;

CREATE OR REPLACE FUNCTION public.file_enrichment_may_apply(p_file uuid, p_field text, p_current text, p_reread boolean)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
  SELECT CASE
    -- a human decided: never overwritten, in either mode
    WHEN (SELECT state IN ('human_modified','human_approved')
            FROM public.file_metadata_provenance
           WHERE file_id = p_file AND field_path = p_field) THEN false
    -- normal mode: fill blanks only
    WHEN p_current IS NULL THEN true
    -- re-read: revise the AI's own earlier suggestion, nothing else
    WHEN p_reread AND (SELECT state = 'ai_suggested'
                         FROM public.file_metadata_provenance
                        WHERE file_id = p_file AND field_path = p_field) THEN true
    ELSE false
  END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_files_enqueue_enrichment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
  IF NEW.origin = 'social_intake' THEN RETURN NEW; END IF;
  PERFORM public.file_enrichment_enqueue(NEW.id, 'upload');
  RETURN NEW;
END $function$;

 CREATE TRIGGER files_enqueue_enrichment AFTER INSERT ON files FOR EACH ROW EXECUTE FUNCTION tg_files_enqueue_enrichment();
 ALTER TABLE files DISABLE TRIGGER files_enqueue_enrichment;
`);
await db.exec(readFileSync(new URL('../../supabase/migrations/20261006071240_file_ai_autolink.sql', import.meta.url),'utf8'));
// AI-21: roles holding files.manage before the release; only they get files.ai_review.
await db.exec(`INSERT INTO app_workspaces(kind) VALUES ('technical'),('sales');
 INSERT INTO app_workspace_roles(workspace_id,key) SELECT id,'keeper' FROM app_workspaces WHERE kind='technical';
 INSERT INTO app_workspace_roles(workspace_id,key) SELECT id,'reader' FROM app_workspaces WHERE kind='technical';
 INSERT INTO app_workspace_roles(workspace_id,key) SELECT id,'seller' FROM app_workspaces WHERE kind='sales';
 INSERT INTO app_workspace_role_permissions SELECT id,'files.manage','all' FROM app_workspace_roles WHERE key IN ('keeper','seller');
 INSERT INTO app_workspace_role_permissions SELECT id,'files.search','all' FROM app_workspace_roles WHERE key='reader';`);
await db.exec(readFileSync(new URL('../../supabase/migrations/20261112500007_files_ai_review_permission.sql', import.meta.url),'utf8'));
await db.exec(readFileSync(new URL('../../supabase/migrations/20261112500007_files_ai_review_permission.sql', import.meta.url),'utf8'));
const user=crypto.randomUUID(),model=crypto.randomUUID(),devModel=crypto.randomUUID(),project=crypto.randomUUID(),other=crypto.randomUUID(),developer=crypto.randomUUID();
await db.query("INSERT INTO models VALUES($1,'all_projects'),($2,'developers')",[model,devModel]);
await db.query("INSERT INTO records VALUES($1,$2,$3),($4,$2,$5),($6,$7,$8)",[project,model,{project_name:'Synthetic project'},other,{project_name:'Other synthetic project'},developer,devModel,{name:'Synthetic developer'}]);
const candidate=(record=project,m=model,name='all_projects')=>({model_id:m,model_name:name,record_id:record,label:'Synthetic',matched_name:'Synthetic',confidence:1});
const upload=async()=>{const id=crypto.randomUUID();await db.query("INSERT INTO files(id,uploaded_by_user_id,kind,original_name,title) VALUES($1,$2,'image','synthetic.png',NULL)",[id,user]);return id;};
const scalar=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const links=async(id)=>Number(await scalar('SELECT count(*) FROM document_links WHERE file_id=$1',[id]));
await upload();
assert.equal(Number(await scalar('SELECT count(*) FROM file_enrichment_jobs')),0,'disabled upload must not enqueue');
await db.exec("UPDATE file_enrichment_settings SET is_enabled=true,auto_link_enabled=true");
const finish=async(id,suggestions,extra={})=>{
 const row=(await db.query('SELECT * FROM file_enrichment_claim_next($1)',['synthetic-worker'])).rows[0];
 assert.equal(row.file_id,id,'claim upload exactly once');
 const result={model:'synthetic-test',description:'وصف تجريبي',primary_category:'raw_photo',asset_nature:'real',tags:['اختبار'],subjects:['interior'],link_suggestions:suggestions,...extra};
 assert.equal(await scalar('SELECT file_enrichment_complete($1,$2)',[row.job_id,result]),true);
 assert.equal(await scalar('SELECT file_enrichment_complete($1,$2)',[row.job_id,result]),false,'late completion no-op');
};
let f=await upload();
await db.exec("UPDATE file_enrichment_settings SET is_enabled=false");
assert.equal((await db.query("SELECT * FROM file_enrichment_claim_next('disabled')")).rows.length,0,'kill switch applies to claim');
await db.exec("UPDATE file_enrichment_settings SET is_enabled=true");
await finish(f,[candidate()]);
assert.equal(await links(f),1,'single project automatically links');
assert.equal(await scalar("SELECT state FROM file_metadata_provenance WHERE file_id=$1 AND field_path=$2",[f,'link:'+project]),'ai_suggested');
f=await upload();await finish(f,[candidate(),candidate(other)]);assert.equal(await links(f),0,'ambiguity never auto-links');
assert.equal((await scalar("SELECT ai_suggestions->'links' FROM files WHERE id=$1",[f])).length,2,'ambiguous links remain reviewable');
f=await upload();await finish(f,[candidate(developer,devModel,'developers')]);assert.equal(await links(f),0,'developer suggestions do not automatically link');
f=await upload();await db.query('INSERT INTO document_links VALUES($1,$2,$3,$4,NULL)',[f,model,other,user]);
await finish(f,[candidate()]);assert.equal(await links(f),1);assert.equal(await scalar('SELECT record_id FROM document_links WHERE file_id=$1',[f]),other,'existing relationship wins');
await db.exec("UPDATE file_enrichment_settings SET auto_link_enabled=false");
f=await upload();await finish(f,[candidate()]);assert.equal(await links(f),0,'auto-link kill switch');
await db.exec("UPDATE file_enrichment_settings SET auto_link_enabled=true");
f=await upload();await db.query("UPDATE files SET ai_description='Human description',primary_category='design' WHERE id=$1",[f]);
await db.query("INSERT INTO file_metadata_provenance(file_id,field_path,state) VALUES($1,'ai_description','human_approved'),($1,'primary_category','human_modified')",[f]);
await finish(f,[]);assert.equal(await scalar('SELECT ai_description FROM files WHERE id=$1',[f]),'Human description');
assert.equal(await scalar('SELECT primary_category FROM files WHERE id=$1',[f]),'design');
assert.equal(await scalar("SELECT has_function_privilege('anon','public.file_enrichment_complete(uuid,jsonb)','execute')"),false);
assert.equal(await scalar("SELECT has_function_privilege('authenticated','public.file_enrichment_claim_next(text)','execute')"),false);
assert.equal(await scalar("SELECT has_function_privilege('authenticated','public.file_enrichment_peek(uuid[])','execute')"),true);
// AI-21: files.ai_review, not the administrator check or files.manage, opens the five review functions.
const cat=(await db.query("SELECT workspace_kind,label_ar,label_en FROM app_permission_catalog WHERE key='files.ai_review'")).rows[0];
assert.deepEqual(cat,{workspace_kind:'technical',label_ar:'مراجعة اقتراحات الذكاء الاصطناعي للملفات',label_en:'Review file AI suggestions'});
const seeded=(await db.query("SELECT r.key FROM app_workspace_role_permissions p JOIN app_workspace_roles r ON r.id=p.role_id WHERE p.permission_key='files.ai_review' ORDER BY 1")).rows.map(r=>r.key);
assert.deepEqual(seeded,['keeper'],'seeded once, to the Technical roles that held files.manage only');
const as=(keys)=>db.query("SELECT set_config('test.keys',$1,false)",[keys]);
const denied=async(why)=>{
 assert.equal(Number(await scalar('SELECT file_ai_review_count()')),0,why+': no count');
 assert.equal((await db.query('SELECT * FROM file_ai_review_queue()')).rows.length,0,why+': no list');
 assert.deepEqual(await scalar('SELECT file_enrichment_peek($1)',[[f]]),[],why+': no peek');
 await assert.rejects(db.query('SELECT file_suggestions_approve($1)',[f]),/Permission required/,why+': cannot approve');
 await assert.rejects(db.query('SELECT file_suggestions_dismiss($1)',[f]),/Permission required/,why+': cannot dismiss');
};
await denied('nobody');
await db.query("SELECT set_config('test.admin','true',false)");
await denied('the inherited administrator check alone');
await db.query("SELECT set_config('test.admin','false',false)");
await as('technical:files.manage,technical:files.search');await denied('files.manage without files.ai_review');
await as('technical:files.ai_review');
assert.ok(Number(await scalar('SELECT file_ai_review_count()'))>0);
assert.ok((await db.query('SELECT * FROM file_ai_review_queue()')).rows.length>0);
assert.equal((await scalar('SELECT file_enrichment_peek($1)',[[f]])).length,1);
assert.ok(Number(await scalar('SELECT file_suggestions_approve($1)',[f]))>0,'a role with files.ai_review approves');
const g=await upload();await finish(g,[]);
assert.ok(Number(await scalar('SELECT file_suggestions_dismiss($1)',[g]))>0,'and dismisses');
// AI-21 r1 (UI-2): files.manage says what it still controls.
assert.deepEqual((await db.query("SELECT label_en,label_ar FROM app_permission_catalog WHERE key='files.manage'")).rows[0],
 {label_en:'Look after files: duplicates and bulk changes',label_ar:'العناية بالملفات: المكررات والتغييرات المجمعة'});
// AI-21 r1 (BW-2, D-r6-1): the uploader sees the AI's progress and pre-fill without files.ai_review.
await as('');
const mine=await upload();
const peekOf=async(id)=>(await scalar('SELECT file_enrichment_peek($1)',[[id]]));
assert.deepEqual(await peekOf(mine),[],'someone else, without files.ai_review: no peek');
await db.query("SELECT set_config('test.appuser',$1,false)",[user]);
let seen=await peekOf(mine);
assert.equal(seen.length,1,'the uploader sees their own file');
assert.equal(seen[0].status,'queued');
await db.query("SELECT set_config('test.noview','true',false)");
assert.deepEqual(await peekOf(mine),[],'not even the uploader once they may not view the file');
await db.query("SELECT set_config('test.noview','false',false)");
await assert.rejects(db.query('SELECT file_suggestions_approve($1)',[mine]),/Permission required/,'the uploader still cannot approve');
await assert.rejects(db.query('SELECT file_suggestions_dismiss($1)',[mine]),/Permission required/,'or dismiss');
assert.equal(Number(await scalar('SELECT file_ai_review_count()')),0,'or count the review list');
assert.equal((await db.query('SELECT * FROM file_ai_review_queue()')).rows.length,0,'or read it');
// AI-21 r1 (BW-1): outside the plan nothing is queued, and the peek says why.
await db.query("SELECT set_config('test.noplan','true',false)");
const before=Number(await scalar('SELECT count(*) FROM file_enrichment_jobs'));
const outside=await upload();
assert.equal(Number(await scalar('SELECT count(*) FROM file_enrichment_jobs')),before,'not in plan: the upload queues no job');
assert.equal(Number(await scalar('SELECT count(*) FROM files WHERE id=$1',[outside])),1,'the upload itself is saved');
assert.equal(await scalar('SELECT file_enrichment_enqueue($1)',[outside]),false,'a manual enqueue is refused too');
assert.equal((await peekOf(outside))[0].status,'not_in_plan');
await db.query("UPDATE file_enrichment_jobs SET status='failed',error_kind='feature_not_offered' WHERE file_id=$1",[mine]);
await db.query("SELECT set_config('test.noplan','false',false)");
assert.equal((await peekOf(mine))[0].status,'not_in_plan','a job closed as not offered reads as not in plan');
assert.equal((await peekOf(outside))[0].status,'none','back in the plan, a file with no job is simply not read');
await db.query("SELECT set_config('test.appuser','',false)");
console.log('PASS PostgreSQL: upload/claim kill switches, unique auto-link, ambiguous staging, developer-only, existing links, late completion, human edits, files.ai_review on all five review functions, the uploader\'s own peek, and no queue outside the plan.');
} catch(e) { console.error(e.message, e.where ?? ''); process.exitCode=1; } finally { await db.close(); }

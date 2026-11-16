// Sales V1 S5 (20261116500000_file_ai_productised.sql) on real PostgreSQL (PGlite), on top of the two
// earlier file AI migrations: settings, permissions, queueing without silent skips, applied results,
// guessed values marked, links to any record type with a threshold, and the settings page's functions.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const migration = (name) => readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8');
const db = new PGlite();
try {
await db.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE SCHEMA auth; CREATE SCHEMA app_private;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.user',true),'')::uuid $$;
 CREATE FUNCTION app_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
 CREATE FUNCTION public.wassell_can_access_file(uuid,text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
 CREATE FUNCTION public.wassell_app_user_id(uuid) RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.appuser',true),'')::uuid $$;
 CREATE FUNCTION public.wassell_search_norm(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
   SELECT lower(translate(regexp_replace(COALESCE(t,''),'[ـ]','','g'),'أإآةى٠١٢٣٤٥٦٧٨٩','اااهي0123456789')) $$;
 CREATE FUNCTION app_private.ai_feature_in_plan(p text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
 CREATE FUNCTION app_private.has(p_kind text, p_key text) RETURNS boolean LANGUAGE sql AS $$
   SELECT p_kind || ':' || p_key = ANY(string_to_array(coalesce(current_setting('test.keys',true),''),',')) $$;
 CREATE TABLE app_permission_catalog(key text PRIMARY KEY,workspace_kind text,scoped boolean,external boolean,label_en text,label_ar text,sort int);
 INSERT INTO app_permission_catalog VALUES ('files.manage','technical',false,false,'x','x',101);
 CREATE TABLE app_workspaces(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),kind text);
 CREATE TABLE app_workspace_roles(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid REFERENCES app_workspaces,key text);
 CREATE TABLE app_workspace_role_permissions(role_id uuid REFERENCES app_workspace_roles,permission_key text,scope text,PRIMARY KEY(role_id,permission_key));
 CREATE TABLE models(id uuid PRIMARY KEY,name text UNIQUE,label_ar text,label_en text,schema jsonb DEFAULT '{"sections":[]}',card_config jsonb DEFAULT '{}');
 CREATE TABLE records(id uuid PRIMARY KEY,model_id uuid REFERENCES models,data jsonb);
 CREATE TABLE files(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),uploaded_by_user_id uuid,title text,original_name text,kind text,mime_type text,document_type text,size_bytes bigint,
  storage_bucket text,storage_path text,origin text DEFAULT 'user_upload',ai_description text,ai_suggestions jsonb,tags text[] DEFAULT '{}',
  primary_category text,asset_nature text,acquisition_source text,usage_rights text,production_state text,created_at timestamptz DEFAULT now());
 CREATE TABLE file_enrichment_settings(id boolean PRIMARY KEY DEFAULT true,is_enabled boolean DEFAULT false,max_queue_depth int DEFAULT 500,auto_link_enabled boolean DEFAULT false);
 CREATE TABLE file_enrichment_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),file_id uuid REFERENCES files ON DELETE CASCADE,status text DEFAULT 'queued',reason text,worker_id text,attempts int DEFAULT 0,
  started_at timestamptz,finished_at timestamptz,created_at timestamptz DEFAULT clock_timestamp(),error text,error_kind text,waiting_for text,not_before timestamptz);
 CREATE UNIQUE INDEX one_active ON file_enrichment_jobs(file_id) WHERE status IN ('queued','running');
 CREATE TABLE file_vocabularies(dimension text,value text,label_ar text,label_en text,applies_to_kinds text[],sort int,active boolean,PRIMARY KEY(dimension,value));
 CREATE TABLE file_document_types(value text PRIMARY KEY,label_ar text,label_en text,applies_to_kinds text[],default_confidentiality text,sort int,active boolean);
 CREATE TABLE file_metadata_provenance(file_id uuid REFERENCES files,field_path text,state text,model text,decided_at timestamptz,decided_by uuid,PRIMARY KEY(file_id,field_path));
 CREATE TABLE file_subjects(file_id uuid REFERENCES files,subject text REFERENCES file_document_types,PRIMARY KEY(file_id,subject));
 CREATE TABLE document_links(file_id uuid REFERENCES files,model_id uuid REFERENCES models,record_id uuid REFERENCES records,created_by_user_id uuid,role text,UNIQUE(file_id,model_id,record_id));
 CREATE VIEW file_links AS SELECT file_id,model_id,record_id FROM document_links;
 CREATE FUNCTION public.file_enrichment_may_apply(p_file uuid, p_field text, p_current text, p_reread boolean) RETURNS boolean LANGUAGE sql AS $$
  SELECT CASE WHEN (SELECT state IN ('human_modified','human_approved') FROM public.file_metadata_provenance WHERE file_id=p_file AND field_path=p_field) THEN false
              WHEN p_current IS NULL THEN true
              WHEN p_reread AND (SELECT state='ai_suggested' FROM public.file_metadata_provenance WHERE file_id=p_file AND field_path=p_field) THEN true
              ELSE false END $$;
 CREATE FUNCTION public.tg_files_enqueue_enrichment() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN IF NEW.origin = 'social_intake' THEN RETURN NEW; END IF; PERFORM public.file_enrichment_enqueue(NEW.id, 'upload'); RETURN NEW; END $$;
 CREATE TRIGGER files_enqueue_enrichment AFTER INSERT ON files FOR EACH ROW EXECUTE FUNCTION tg_files_enqueue_enrichment();
 ALTER TABLE files DISABLE TRIGGER files_enqueue_enrichment;
`);
await db.exec(migration('20261006071240_file_ai_autolink.sql'));
await db.exec(`INSERT INTO app_workspaces(kind) VALUES ('technical'),('sales');
 INSERT INTO app_workspace_roles(workspace_id,key) SELECT id,'keeper' FROM app_workspaces WHERE kind='technical';
 INSERT INTO app_workspace_roles(workspace_id,key) SELECT id,'reader' FROM app_workspaces WHERE kind='technical';
 INSERT INTO app_workspace_role_permissions SELECT id,'files.manage','all' FROM app_workspace_roles WHERE key='keeper';
 INSERT INTO app_workspace_role_permissions SELECT id,'files.search','all' FROM app_workspace_roles WHERE key='reader';`);
await db.exec(migration('20261112500007_files_ai_review_permission.sql'));
// The new migration twice: a rerun must be harmless.
await db.exec(migration('20261116500000_file_ai_productised.sql'));
await db.exec(migration('20261116500000_file_ai_productised.sql'));

const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const as = (keys) => db.query("SELECT set_config('test.keys',$1,false)", [keys]);

// Permissions: two catalogue keys, seeded exactly to the roles that held files.ai_review.
const seeded = (await db.query("SELECT r.key, p.permission_key FROM app_workspace_role_permissions p JOIN app_workspace_roles r ON r.id=p.role_id WHERE p.permission_key LIKE 'files.ai_settings%' ORDER BY 2")).rows;
assert.deepEqual(seeded, [{ key: 'keeper', permission_key: 'files.ai_settings_manage' }, { key: 'keeper', permission_key: 'files.ai_settings_view' }]);
assert.equal(Number(await scalar("SELECT count(*) FROM app_permission_catalog WHERE key LIKE 'files.ai_settings%' AND workspace_kind='technical'")), 2);

const user = crypto.randomUUID();
const proj = crypto.randomUUID(), unitM = crypto.randomUUID(), dev = crypto.randomUUID();
await db.query(`INSERT INTO models(id,name,label_ar,label_en,schema,card_config) VALUES
 ($1,'all_projects','المشاريع','Projects','{"sections":[{"fields":[{"id":"f1","name":"project_name"}]}]}','{}'),
 ($2,'units','الوحدات','Units','{"sections":[{"fields":[{"id":"u1","name":"unit_code"},{"id":"u2","name":"name"}]}]}','{"title_field_id":"u1"}'),
 ($3,'developers','الشركات','Companies','{"sections":[{"fields":[{"id":"d1","name":"name"}]}]}','{}')`, [proj, unitM, dev]);
const p1 = crypto.randomUUID(), p2 = crypto.randomUUID(), u1 = crypto.randomUUID(), d1 = crypto.randomUUID();
await db.query(`INSERT INTO records VALUES ($1,$5,'{"project_name":"أفق الشمال"}'),($2,$5,'{"project_name":"أفق الشمال الجديد"}'),
 ($3,$6,'{"unit_code":"A-101","name":"ignored"}'),($4,$7,'{"name":"شركة المثال"}')`, [p1, p2, u1, d1, proj, unitM, dev]);

// The matcher: any record type by its card title field, exact names first, service role only.
const cand = await scalar('SELECT file_ai_link_candidates($1,$2)', [['أفق الشمال', 'A-101', 'شركة المثال'], ['all_projects', 'units']]);
assert.deepEqual(cand.filter((c) => c.confidence === 1).map((c) => c.label).sort(), ['A-101', 'أفق الشمال'].sort(), 'exact project and unit (by title field)');
assert.ok(!cand.some((c) => c.model_name === 'developers'), 'only the record types asked for');
assert.equal(await scalar("SELECT has_function_privilege('authenticated','public.file_ai_link_candidates(text[],text[])','execute')"), false);

// Settings defaults and the page: view key reads, manage key writes, version-checked.
await as('');
await assert.rejects(db.query('SELECT file_ai_settings_read()'), /Permission required/);
await as('technical:files.ai_settings_view');
let page = await scalar('SELECT file_ai_settings_read()');
assert.equal(page.can_manage, false);
assert.deepEqual(page.settings.read_kinds, ['image', 'pdf', 'document', 'video', 'audio']);
assert.deepEqual(page.settings.link_targets, [{ model: 'all_projects', min_confidence: 0.9 }]);
assert.ok(page.models.some((m) => m.name === 'units'));
assert.ok(page.categories.some((c) => c.value === 'brochure'));
await assert.rejects(db.query('SELECT file_ai_settings_save($1,$2)', [{ is_enabled: true }, page.settings.version]), /Permission required/);
await as('technical:files.ai_settings_manage');
await assert.rejects(db.query('SELECT file_ai_settings_save($1,$2)', [{ read_kinds: ['exe'] }, page.settings.version]), /invalid file AI settings/);
await assert.rejects(db.query('SELECT file_ai_settings_save($1,$2)', [{ link_targets: [{ model: 'units', min_confidence: 0.2 }] }, page.settings.version]), /invalid/);
const saved = await scalar('SELECT file_ai_settings_save($1,$2)', [{ is_enabled: true, auto_link_enabled: true, read_kinds: ['image', 'pdf', 'document'],
  link_targets: [{ model: 'all_projects', min_confidence: 0.95 }, { model: 'units', min_confidence: 0.9 }, { model: 'gone', min_confidence: 0.9 }],
  tag_list: ['واجهة', ' مسبح ', ''], tags_from_list_only: true }, page.settings.version]);
assert.equal(saved.version, page.settings.version + 1);
await assert.rejects(db.query('SELECT file_ai_settings_save($1,$2)', [{ is_enabled: false }, page.settings.version]), /changed meanwhile/, 'stale version refused');
page = await scalar('SELECT file_ai_settings_read()');
assert.equal(page.can_manage, true);
assert.deepEqual(page.settings.link_targets.map((t) => t.model), ['all_projects', 'units'], 'a record type that does not exist is dropped');
assert.deepEqual([...page.settings.tag_list].sort(), ['مسبح', 'واجهة'].sort());

// Lists: add a category (generated value), rename and switch off a subject.
const added = await scalar("SELECT file_ai_list_save('category',NULL,'مخطط موقع','Site plan',true)");
assert.match(added.value, /^c_[0-9a-f]{10}$/);
await db.query("SELECT file_ai_list_save('subject','pool','حوض سباحة',NULL,false)");
assert.deepEqual((await db.query("SELECT label_ar,active FROM file_document_types WHERE value='pool'")).rows[0], { label_ar: 'حوض سباحة', active: false });
await assert.rejects(db.query("SELECT file_ai_list_save('category','Bad Value','x',NULL,true)"), /invalid value/);

// Queueing: file types follow the settings; the old depth limit no longer skips anything.
await db.exec('UPDATE file_enrichment_settings SET max_queue_depth=1');
await db.exec('ALTER TABLE files ENABLE TRIGGER files_enqueue_enrichment');
const upload = async (kind = 'pdf') => { const id = crypto.randomUUID(); await db.query("INSERT INTO files(id,uploaded_by_user_id,kind,original_name) VALUES($1,$2,$3,'synthetic')", [id, user, kind]); return id; };
const a = await upload(), b = await upload('document'), c = await upload('image'), v = await upload('video');
assert.equal(Number(await scalar("SELECT count(*) FROM file_enrichment_jobs WHERE status='queued'")), 3, 'past the old depth of 1, every allowed file still queues');
assert.equal(Number(await scalar('SELECT count(*) FROM file_enrichment_jobs WHERE file_id=$1', [v])), 0, 'a type the company switched off is not read');
await db.exec('ALTER TABLE files DISABLE TRIGGER files_enqueue_enrichment');
await db.query("SELECT set_config('test.appuser',$1,false)", [user]);
await as('');
const peek = async (id) => (await scalar('SELECT file_enrichment_peek($1)', [[id]]))[0];
assert.equal((await peek(c)).queue_position, 3, 'the uploader sees the place in the queue');

// Completion: applied directly, guessed marked, fields and tags follow the settings, links by threshold.
const claim = async () => (await db.query("SELECT * FROM file_enrichment_claim_next('w')")).rows[0];
let job = await claim(); assert.equal(job.file_id, a);
await db.query('SELECT file_enrichment_complete($1,$2)', [job.job_id, { model: 'm', description: 'وصف', title: 'عنوان تجريبي', primary_category: 'brochure',
  guessed: ['primary_category'], tags: ['واجهة', 'غير موجود'], subjects: ['exterior'],
  links: [{ model_id: proj, model_name: 'all_projects', record_id: p1, confidence: 1 }, { model_id: proj, model_name: 'all_projects', record_id: p2, confidence: 0.6 },
    { model_id: unitM, model_name: 'units', record_id: u1, confidence: 1 }, { model_id: dev, model_name: 'developers', record_id: d1, confidence: 1 }] }]);
const fa = (await db.query('SELECT * FROM files WHERE id=$1', [a])).rows[0];
assert.equal(fa.primary_category, 'brochure'); assert.equal(fa.title, 'عنوان تجريبي'); assert.equal(fa.ai_suggestions.title, 'عنوان تجريبي');
assert.deepEqual(fa.tags, ['واجهة'], 'only tags from the list when the company says so');
assert.equal(await scalar("SELECT guessed FROM file_metadata_provenance WHERE file_id=$1 AND field_path='primary_category'", [a]), true, 'a guessed category is marked');
assert.equal(await scalar("SELECT guessed FROM file_metadata_provenance WHERE file_id=$1 AND field_path='ai_description'", [a]), false);
const linked = (await db.query('SELECT record_id FROM document_links WHERE file_id=$1 ORDER BY record_id', [a])).rows.map((r) => r.record_id).sort();
assert.deepEqual(linked, [p1, u1].sort(), 'project above 0.95 (the 0.6 one does not count), unit, never the developer type the settings leave out');
assert.equal(Number(await scalar("SELECT confidence FROM file_metadata_provenance WHERE file_id=$1 AND field_path=$2", [a, 'link:' + u1])), 1);
const pa = await peek(a);
assert.equal(pa.ai_title, 'عنوان تجريبي'); assert.deepEqual(pa.guessed, ['primary_category']);

// Fields the company does not fill stay untouched; two projects above the bar never link.
await as('technical:files.ai_settings_manage');
page = await scalar('SELECT file_ai_settings_read()');
await db.query('SELECT file_ai_settings_save($1,$2)', [{ fill_fields: ['description'], link_targets: [{ model: 'all_projects', min_confidence: 0.5 }] }, page.settings.version]);
job = await claim(); assert.equal(job.file_id, b);
await db.query('SELECT file_enrichment_complete($1,$2)', [job.job_id, { model: 'm', description: 'وصف ب', primary_category: 'brochure', title: 'لا',
  links: [{ model_id: proj, model_name: 'all_projects', record_id: p1, confidence: 1 }, { model_id: proj, model_name: 'all_projects', record_id: p2, confidence: 0.6 }] }]);
const fb = (await db.query('SELECT * FROM files WHERE id=$1', [b])).rows[0];
assert.equal(fb.ai_description, 'وصف ب'); assert.equal(fb.primary_category, null); assert.equal(fb.title, null);
assert.equal(Number(await scalar('SELECT count(*) FROM document_links WHERE file_id=$1', [b])), 0, 'ambiguous above the bar: no link, candidates kept');
assert.equal(fb.ai_suggestions.links.length, 2);

// Failures are visible and can be read again; the retry needs the manage key.
job = await claim(); assert.equal(job.file_id, c);
await db.query("UPDATE file_enrichment_jobs SET status='failed', finished_at=now(), error='The AI answer was cut off twice' WHERE id=$1", [job.job_id]);
page = await scalar('SELECT file_ai_settings_read()');
assert.equal(page.queue.failed_30d, 1); assert.equal(page.failures[0].error, 'The AI answer was cut off twice');
await as('technical:files.ai_settings_view');
await assert.rejects(db.query('SELECT file_ai_retry_failed()'), /Permission required/);
await as('technical:files.ai_settings_manage');
assert.equal(await scalar('SELECT file_ai_retry_failed()'), 1);
assert.equal((await scalar('SELECT file_ai_settings_read()')).failures.length, 0, 'a file read again leaves the failure list');

// Legacy callers: the old worker's link_suggestions still link a single project.
await db.query('SELECT file_ai_settings_save($1,$2)', [{ fill_fields: ['description', 'title', 'primary_category'] }, (await scalar('SELECT file_ai_settings_read()')).settings.version]);
const old = await upload('pdf'); await db.query('SELECT file_enrichment_enqueue($1)', [old]);
await db.query("UPDATE file_enrichment_jobs SET created_at = now() - interval '1 day' WHERE file_id=$1", [old]);
job = await claim(); assert.equal(job.file_id, old);
await db.query('SELECT file_enrichment_complete($1,$2)', [job.job_id, { model: 'old', description: 'x', primary_category: 'brochure', primary_category_fallback: true,
  link_suggestions: [{ model_id: proj, model_name: 'all_projects', record_id: p1, confidence: 1 }] }]);
assert.equal(Number(await scalar('SELECT count(*) FROM document_links WHERE file_id=$1', [old])), 1);
assert.equal(await scalar("SELECT guessed FROM file_metadata_provenance WHERE file_id=$1 AND field_path='primary_category'", [old]), true, 'the old fallback flag is honoured too');

console.log('PASS PostgreSQL (S5): permissions seeded from files.ai_review, settings read/save with versions and validation, lists, no silent queue skip, file types, applied results with guessed marks, fill fields, tag list, links to any record type by threshold, failures shown and retried, legacy worker results.');
} catch (e) { console.error(e.message, e.where ?? '', e.stack); process.exitCode = 1; } finally { await db.close(); }

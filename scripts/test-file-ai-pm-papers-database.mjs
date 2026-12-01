// Property management papers never go to File AI (20261201100000_file_ai_skips_pm_papers.sql), on real
// PostgreSQL (PGlite): the three file AI migrations before it, then it, twice. Stand-ins only for what those
// functions read elsewhere (the plan, the AI budget, the property tables' file columns).
// Synthetic data only: no environment files, remote database or provider calls.
// Run with: node scripts/test-file-ai-pm-papers-database.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const migration = (name) => readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');
const RULE = '20261201100000_file_ai_skips_pm_papers.sql';
const db = new PGlite();
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
let passed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; }
};

try {
await db.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE SCHEMA auth; CREATE SCHEMA app_private;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
 CREATE FUNCTION app_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
 CREATE FUNCTION public.wassell_can_access_file(uuid,text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
 CREATE FUNCTION public.wassell_app_user_id(uuid) RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
 CREATE FUNCTION public.wassell_search_norm(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT lower(coalesce(t,'')) $$;
 CREATE FUNCTION app_private.ai_feature_in_plan(p text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
 CREATE FUNCTION app_private.has(p_kind text, p_key text) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
 -- The AI budget: open unless a test closes it.
 CREATE FUNCTION app_private.ai_budget_closed(p text) RETURNS text LANGUAGE sql AS $$ SELECT nullif(current_setting('test.budget', true), '') $$;
 -- The real helper (20261010011140_level_zero_response.sql).
 CREATE FUNCTION app_private.lz_uuid(p text) RETURNS uuid LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
   AS $$ SELECT CASE WHEN p ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN p::uuid END $$;
 CREATE TABLE app_permission_catalog(key text PRIMARY KEY,workspace_kind text,scoped boolean,external boolean,label_en text,label_ar text,sort int);
 CREATE TABLE app_workspaces(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),kind text);
 CREATE TABLE app_workspace_roles(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid REFERENCES app_workspaces,key text);
 CREATE TABLE app_workspace_role_permissions(role_id uuid REFERENCES app_workspace_roles,permission_key text,scope text,PRIMARY KEY(role_id,permission_key));
 CREATE TABLE models(id uuid PRIMARY KEY,name text UNIQUE,label_ar text,label_en text,schema jsonb DEFAULT '{"sections":[]}',card_config jsonb DEFAULT '{}');
 CREATE TABLE records(id uuid PRIMARY KEY,model_id uuid REFERENCES models,data jsonb);
 -- The real origin constraint as the baseline (20261005154822_foundation_02.sql) has it.
 CREATE TABLE files(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),uploaded_by_user_id uuid,title text,original_name text,kind text,mime_type text,document_type text,size_bytes bigint,
  storage_bucket text DEFAULT 'wassel-files',storage_path text,origin text NOT NULL DEFAULT 'user_upload',ai_description text,ai_suggestions jsonb,tags text[] DEFAULT '{}',
  primary_category text,asset_nature text,acquisition_source text,usage_rights text,production_state text,created_at timestamptz DEFAULT now(),
  CONSTRAINT files_origin_chk CHECK (origin = ANY (ARRAY['user_upload'::text, 'marketing_intake'::text, 'integration_inbound'::text, 'generated_document'::text,
    'derived_rendition'::text, 'system_artifact'::text, 'social_intake'::text])));
 CREATE TABLE file_enrichment_settings(id boolean PRIMARY KEY DEFAULT true,is_enabled boolean DEFAULT false,max_queue_depth int DEFAULT 500,auto_link_enabled boolean DEFAULT false);
 CREATE TABLE file_enrichment_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),file_id uuid REFERENCES files ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed')),reason text,worker_id text,attempts int DEFAULT 0,
  started_at timestamptz,finished_at timestamptz,created_at timestamptz DEFAULT clock_timestamp(),error text,error_kind text,waiting_for text,not_before timestamptz);
 CREATE UNIQUE INDEX one_active ON file_enrichment_jobs(file_id) WHERE status IN ('queued','running');
 CREATE TABLE file_vocabularies(dimension text,value text,label_ar text,label_en text,applies_to_kinds text[],sort int,active boolean,PRIMARY KEY(dimension,value));
 CREATE TABLE file_document_types(value text PRIMARY KEY,label_ar text,label_en text,applies_to_kinds text[],default_confidentiality text,sort int,active boolean);
 CREATE TABLE file_metadata_provenance(file_id uuid REFERENCES files,field_path text,state text,model text,decided_at timestamptz,decided_by uuid,PRIMARY KEY(file_id,field_path));
 CREATE TABLE file_subjects(file_id uuid REFERENCES files,subject text REFERENCES file_document_types,PRIMARY KEY(file_id,subject));
 CREATE TABLE document_links(file_id uuid REFERENCES files,model_id uuid REFERENCES models,record_id uuid REFERENCES records,created_by_user_id uuid,role text,UNIQUE(file_id,model_id,record_id));
 CREATE VIEW file_links AS SELECT file_id,model_id,record_id FROM document_links;
 CREATE FUNCTION public.file_enrichment_may_apply(p_file uuid, p_field text, p_current text, p_reread boolean) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
 -- The upload trigger as the baseline has it (20261005155112_foundation_06.sql).
 CREATE FUNCTION public.tg_files_enqueue_enrichment() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN IF NEW.origin = 'social_intake' THEN RETURN NEW; END IF; PERFORM public.file_enrichment_enqueue(NEW.id, 'upload'); RETURN NEW; END $$;
 CREATE TRIGGER files_enqueue_enrichment AFTER INSERT ON files FOR EACH ROW EXECUTE FUNCTION tg_files_enqueue_enrichment();
 -- TEST STAND-INS for the property tables: only the file columns the rule reads, with their real names and types.
 CREATE TABLE app_pm_files(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), entity text NOT NULL, entity_id uuid NOT NULL,
  file_id uuid NOT NULL REFERENCES files ON DELETE RESTRICT, kind text NOT NULL DEFAULT 'document', item_key text, added_at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz);
 CREATE TABLE app_pm_agreements(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), number text, signed_file_id uuid REFERENCES files ON DELETE SET NULL);
 CREATE TABLE app_pm_ownership(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), evidence_file_id uuid REFERENCES files ON DELETE SET NULL);
 CREATE TABLE app_pm_deposit_settlements(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deductions jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(deductions) = 'array'));
`);
await db.exec(migration('20261006071240_file_ai_autolink.sql'));
await db.exec(migration('20261112500007_files_ai_review_permission.sql'));
await db.exec(migration('20261116500000_file_ai_productised.sql'));
await db.exec('UPDATE file_enrichment_settings SET is_enabled = true');

const upload = async (kind = 'pdf', origin = null) => {
  const id = crypto.randomUUID();
  await db.query("INSERT INTO files(id,kind,original_name,origin) VALUES($1,$2,'synthetic',coalesce($3,'user_upload'))", [id, kind, origin]);
  return id;
};
const queued = async (id) => Number(await scalar("SELECT count(*) FROM file_enrichment_jobs WHERE file_id=$1 AND status='queued'", [id]));

// Before the rule: papers attached in property management were queued like any other file.
const plain = await upload(), lease = await upload(), signed = await upload('image'), evidence = await upload(), deduction = await upload('image'),
  removed = await upload('document'), notAttached = await upload('image');
await db.query("INSERT INTO app_pm_files(entity,entity_id,file_id,kind) VALUES ('lease',gen_random_uuid(),$1,'contract')", [lease]);
await db.query("INSERT INTO app_pm_files(entity,entity_id,file_id,removed_at) VALUES ('party',gen_random_uuid(),$1,now())", [removed]);
await db.query('INSERT INTO app_pm_agreements(number,signed_file_id) VALUES ($1,$2)', ['A-1', signed]);
await db.query('INSERT INTO app_pm_ownership(evidence_file_id) VALUES ($1)', [evidence]);
await db.query('INSERT INTO app_pm_deposit_settlements(deductions) VALUES ($1)',
  [JSON.stringify([{ reason: 'damage', amount: 100, evidence: [deduction, 'not-a-file'] }, { reason: 'cleaning', amount: 50, request_id: crypto.randomUUID() }])]);
assert.equal(Number(await scalar("SELECT count(*) FROM file_enrichment_jobs WHERE status='queued'")), 7, 'every upload queued before the rule');

await db.exec(migration(RULE));
// A rerun must be harmless.
await db.exec(migration(RULE));

await check('the release drops the property papers already waiting, and only them', async () => {
  for (const id of [lease, signed, evidence, deduction, removed]) assert.equal(await queued(id), 0);
  assert.equal(await queued(plain), 1);
  assert.equal(await queued(notAttached), 1);
});

await check('what counts as a property paper', async () => {
  const rule = (id) => scalar('SELECT app_private.file_ai_pm_paper($1)', [id]);
  for (const id of [lease, signed, evidence, deduction, removed]) assert.equal(await rule(id), true);
  assert.equal(await rule(plain), false);
  assert.equal(await rule(null), false);
  assert.equal(await rule(crypto.randomUUID()), false);
});

await check('the origin list gains property_management and still refuses anything else', async () => {
  const marked = await upload('pdf', 'property_management');
  assert.equal(await scalar('SELECT origin FROM files WHERE id=$1', [marked]), 'property_management');
  await assert.rejects(upload('pdf', 'somewhere_else'), /files_origin_chk/);
  assert.equal(Number(await scalar("SELECT count(*) FROM pg_constraint WHERE conname='files_origin_chk' AND conrelid='files'::regclass")), 1);
});

await check('an upload from a property screen is never queued; any other upload still is', async () => {
  const marked = await upload('pdf', 'property_management');
  assert.equal(await queued(marked), 0);
  assert.equal(Number(await scalar('SELECT count(*) FROM file_enrichment_jobs WHERE file_id=$1', [marked])), 0);
  const other = await upload('pdf');
  assert.equal(await queued(other), 1);
});

await check('queueing a property paper is refused for every reason: upload, retry, re-read, manual', async () => {
  const marked = await upload('image', 'property_management');
  for (const reason of ['upload', 'retry', 'reread', 'manual']) {
    assert.equal(await scalar('SELECT file_enrichment_enqueue($1,$2)', [marked, reason]), false, reason);
    assert.equal(await scalar('SELECT file_enrichment_enqueue($1,$2)', [lease, reason]), false, reason);
    assert.equal(await scalar('SELECT file_enrichment_enqueue($1,$2)', [removed, reason]), false, `${reason}: a removed attachment stays a paper`);
  }
  assert.equal(Number(await scalar('SELECT count(*) FROM file_enrichment_jobs WHERE file_id = ANY($1)', [[marked, lease, removed]])), 0);
});

await check('attaching a queued file anywhere in property management drops its job', async () => {
  const a = await upload(), b = await upload('image'), c = await upload(), d = await upload('image'), keep = await upload();
  for (const id of [a, b, c, d, keep]) assert.equal(await queued(id), 1);
  await db.query("INSERT INTO app_pm_files(entity,entity_id,file_id,item_key) VALUES ('unit',gen_random_uuid(),$1,'title_deed')", [a]);
  await db.query("UPDATE app_pm_agreements SET signed_file_id=$1 WHERE number='A-1'", [b]);
  await db.query('UPDATE app_pm_ownership SET evidence_file_id=$1', [c]);
  await db.query("UPDATE app_pm_deposit_settlements SET deductions = deductions || $1::jsonb", [JSON.stringify([{ reason: 'keys', amount: 20, evidence: [d] }])]);
  for (const id of [a, b, c, d]) assert.equal(await queued(id), 0);
  assert.equal(await queued(keep), 1, 'a file not attached keeps its place');
  // The agreement's earlier signed copy was attached before, but nothing points at it now.
  assert.equal(await scalar('SELECT app_private.file_ai_pm_paper($1)', [signed]), false);
});

await check('a running job is left to finish; only waiting jobs are dropped', async () => {
  const f = await upload();
  await db.query("UPDATE file_enrichment_jobs SET status='running', started_at=now() WHERE file_id=$1", [f]);
  await db.query("INSERT INTO app_pm_files(entity,entity_id,file_id) VALUES ('lease',gen_random_uuid(),$1)", [f]);
  assert.equal(await scalar('SELECT status FROM file_enrichment_jobs WHERE file_id=$1', [f]), 'running');
  await db.query("UPDATE file_enrichment_jobs SET status='completed', finished_at=now() WHERE file_id=$1", [f]);
});

await check('the reader is never handed a property paper, whatever way its job got in', async () => {
  await db.exec("DELETE FROM file_enrichment_jobs WHERE status='queued'");
  // A job written straight into the queue for a paper, ahead of an ordinary file.
  const paper = await upload('pdf', 'property_management'), ordinary = await upload();
  await db.query("INSERT INTO file_enrichment_jobs(file_id,reason,created_at) VALUES ($1,'manual',now() - interval '1 hour')", [paper]);
  await db.query("INSERT INTO file_enrichment_jobs(file_id,reason,created_at) VALUES ($1,'manual',now() - interval '50 minutes')", [lease]);
  const claimed = await q("SELECT * FROM file_enrichment_claim_next('w')");
  assert.equal(claimed.length, 1);
  assert.equal(claimed[0].file_id, ordinary, 'the ordinary file is read');
  assert.equal(claimed[0].kind, 'pdf');
  assert.equal(Number(await scalar('SELECT count(*) FROM file_enrichment_jobs WHERE file_id = ANY($1)', [[paper, lease]])), 0, 'the papers left the queue');
  // Only a paper waiting: nothing is handed out and it leaves the queue.
  await db.query("INSERT INTO file_enrichment_jobs(file_id,reason) VALUES ($1,'manual')", [deduction]);
  assert.equal((await q("SELECT * FROM file_enrichment_claim_next('w')")).length, 0);
  assert.equal(await queued(deduction), 0);
});

await check('the claim behaves as before for ordinary files: budget waits, File AI off, oldest first', async () => {
  await db.exec("DELETE FROM file_enrichment_jobs WHERE status='queued'");
  const first = await upload(), second = await upload('image');
  await db.query("UPDATE file_enrichment_jobs SET created_at = now() - interval '2 minutes' WHERE file_id=$1", [first]);
  await db.query("SELECT set_config('test.budget','budget_reached',false)");
  assert.equal((await q("SELECT * FROM file_enrichment_claim_next('w')")).length, 0);
  assert.equal(await scalar("SELECT count(*)::int FROM file_enrichment_jobs WHERE status='queued' AND waiting_for='budget_reached'"), 2);
  await db.query("SELECT set_config('test.budget','',false)");
  await db.exec('UPDATE file_enrichment_settings SET is_enabled = false');
  assert.equal((await q("SELECT * FROM file_enrichment_claim_next('w')")).length, 0);
  await db.exec('UPDATE file_enrichment_settings SET is_enabled = true');
  const one = (await q("SELECT * FROM file_enrichment_claim_next('w')"))[0];
  assert.equal(one.file_id, first);
  assert.equal(one.attempts, 1);
  assert.equal(await scalar('SELECT waiting_for FROM file_enrichment_jobs WHERE id=$1', [one.job_id]), null);
  assert.equal((await q("SELECT * FROM file_enrichment_claim_next('w')"))[0].file_id, second);
});

await check('nobody signed in can call the rule, queue a file or claim a job', async () => {
  for (const role of ['anon', 'authenticated']) {
    for (const fn of ['app_private.file_ai_pm_paper(uuid)', 'app_private.file_ai_drop_pm_jobs()', 'public.file_enrichment_enqueue(uuid,text)', 'public.file_enrichment_claim_next(text)']) {
      assert.equal(await scalar('SELECT has_function_privilege($1,$2,$3)', [role, fn, 'execute']), false, `${role} ${fn}`);
    }
  }
  assert.equal(await scalar("SELECT has_function_privilege('service_role','public.file_enrichment_claim_next(text)','execute')"), true);
  assert.equal(await scalar("SELECT has_function_privilege('service_role','public.file_enrichment_enqueue(uuid,text)','execute')"), true);
});
} catch (e) {
  console.error('FAIL setup\n ', e.message);
  process.exitCode = 1;
} finally {
  await db.close();
}
console.log(`${passed} File AI property paper checks passed`);

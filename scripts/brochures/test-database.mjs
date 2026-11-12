// AI-24: the brochure designer's database side (migration 20261112500009) in throwaway PGlite databases,
// on top of the AI worker's wake (20261112500006) and its later-lane registry (20261112500008). Stand-ins
// replace the permission tables, the plan, files and file links. Synthetic data only: no environment file,
// network or real database. Run with: node scripts/brochures/test-database.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const read = (name) => readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8');
const WAKE = read('20261112500006_ai_worker_wake.sql');
const LANES = read('20261112500008_transcription_lane.sql');
const SQL = read('20261112500009_studio_brochures.sql');
const ROLES = 'CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA app_private;';
const scalar = async (db, sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const refuses = async (db, sql, pattern, args = []) => {
  await assert.rejects(db.query(sql, args), (e) => pattern.test(e.message), `expected ${pattern} from ${sql}`);
};

// 1. A blank database: the migration applies, twice, with nothing around it.
{
  const db = new PGlite();
  try {
    await db.exec(ROLES);
    await db.exec(SQL);
    await db.exec(SQL);
    assert.equal(await scalar(db, 'SELECT app_private.brochures_due()'), false);
  } finally { await db.close(); }
}

const db = new PGlite();
try {
  await db.exec(`${ROLES}
    CREATE SCHEMA vault; CREATE TABLE vault.decrypted_secrets(name text PRIMARY KEY, decrypted_secret text);
    INSERT INTO vault.decrypted_secrets VALUES ('ai_worker_url', 'https://wd-synthetic-ai.example'), ('ai_worker_secret', 'synthetic-secret');
    CREATE SCHEMA net; CREATE TABLE public.net_posts(url text);
    CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 5000) RETURNS bigint
      LANGUAGE plpgsql AS $$ BEGIN INSERT INTO public.net_posts VALUES (url); RETURN (SELECT count(*) FROM public.net_posts); END $$;
    CREATE TABLE public.test_plan(feature text PRIMARY KEY, in_plan boolean);
    CREATE FUNCTION app_private.ai_feature_in_plan(p text) RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce((SELECT in_plan FROM public.test_plan WHERE feature = p), true) $$;
    CREATE FUNCTION app_private.ai_budget_closed(p text) RETURNS text LANGUAGE sql AS $$ SELECT NULL::text $$;
    CREATE FUNCTION app_private.has(k text, p text) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
    CREATE TABLE public.app_permission_catalog(key text PRIMARY KEY, workspace_kind text, scoped boolean, external boolean, label_en text, label_ar text, sort integer);
    INSERT INTO public.app_permission_catalog VALUES ('studio.make', 'marketing', false, false, 'm', 'م', 35), ('studio.approve', 'marketing', false, false, 'a', 'ا', 36);
    CREATE TABLE public.app_workspaces(id uuid PRIMARY KEY, kind text);
    CREATE TABLE public.app_workspace_roles(id uuid PRIMARY KEY, workspace_id uuid, key text);
    CREATE TABLE public.app_workspace_role_permissions(role_id uuid, permission_key text, scope text, PRIMARY KEY (role_id, permission_key));
    INSERT INTO public.app_workspaces VALUES ('00000000-0000-4000-8000-0000000000a1', 'marketing'), ('00000000-0000-4000-8000-0000000000a2', 'sales');
    INSERT INTO public.app_workspace_roles VALUES ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000a1', 'writer'),
      ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-4000-8000-0000000000a1', 'manager'), ('00000000-0000-4000-8000-0000000000b3', '00000000-0000-4000-8000-0000000000a2', 'agent');
    INSERT INTO public.app_workspace_role_permissions VALUES ('00000000-0000-4000-8000-0000000000b1', 'studio.make', 'all'),
      ('00000000-0000-4000-8000-0000000000b2', 'studio.make', 'all'), ('00000000-0000-4000-8000-0000000000b2', 'studio.approve', 'all'),
      ('00000000-0000-4000-8000-0000000000b3', 'studio.make', 'all');
    CREATE TABLE public.app_ai_features(key text PRIMARY KEY, shown boolean NOT NULL DEFAULT true);
    INSERT INTO public.app_ai_features VALUES ('brochure_design', false);
    CREATE TABLE public.files(id uuid PRIMARY KEY, title text, usage_rights text, document_type text, origin text, confidentiality text, archived_at timestamptz, updated_at timestamptz);
    CREATE TABLE public.file_links(file_id uuid, record_id uuid, role text);`);
  await db.exec(WAKE);
  await db.exec(LANES);
  await db.exec(SQL);

  // Permissions: seeded from the holders of studio.make and studio.approve in Marketing only.
  const held = (await db.query(`SELECT r.key, p.permission_key FROM app_workspace_role_permissions p JOIN app_workspace_roles r ON r.id = p.role_id
                                 WHERE p.permission_key LIKE 'studio.brochure_%' ORDER BY 1, 2`)).rows.map((x) => `${x.key}:${x.permission_key}`);
  assert.deepEqual(held, ['manager:studio.brochure_make', 'manager:studio.brochure_release', 'writer:studio.brochure_make']);
  assert.deepEqual((await db.query(`SELECT key, label_en, label_ar FROM app_permission_catalog WHERE key LIKE 'studio.brochure_%' ORDER BY key`)).rows.map((r) => ({ ...r })), [
    { key: 'studio.brochure_make', label_en: 'Make brochures', label_ar: 'إنشاء البروشورات' },
    { key: 'studio.brochure_release', label_en: 'Release brochures for sending', label_ar: 'اعتماد البروشورات للإرسال' }]);
  assert.equal(await scalar(db, `SELECT shown FROM app_ai_features WHERE key = 'brochure_design'`), true, 'the built feature shows on AI use');

  // Outside the plan nothing can be queued.
  await db.exec(`INSERT INTO test_plan VALUES ('brochure_design', false)`);
  await refuses(db, `INSERT INTO mos_brochure_jobs(kind, input) VALUES ('brochure_read', '{"run_id":"x"}')`, /brochure_not_in_plan/);
  await db.exec(`UPDATE test_plan SET in_plan = true`);

  // A brochure, its job, the claim behind the company's switch.
  const user = '00000000-0000-4000-8000-0000000000c1';
  const project = '00000000-0000-4000-8000-0000000000d1';
  const b = await scalar(db, `INSERT INTO mos_brochures(project_id, requested_by_user_id) VALUES ($1, $2) RETURNING id`, [project, user]);
  await refuses(db, `INSERT INTO mos_brochures(project_id) VALUES ($1)`, /duplicate key|mos_brochures_one_live/, [project]);
  await db.query(`INSERT INTO mos_brochure_jobs(kind, input, requested_by_user_id) VALUES ('brochure_make', jsonb_build_object('brochure_id', $1::text), $2)`, [b, user]);
  await refuses(db, `INSERT INTO mos_brochure_jobs(kind, input) VALUES ('brochure_make', jsonb_build_object('brochure_id', $1::text))`, /duplicate key|one_live/, [b]);
  assert.equal(await scalar(db, `SELECT count(*)::int FROM mos_brochure_job_claim('w', ARRAY['brochure_make'])`), 0, 'switched off: nothing claimed');
  assert.equal(await scalar(db, 'SELECT app_private.ai_worker_due()'), false, 'switched off: nothing due');
  await db.exec(`UPDATE mos_brochure_settings SET is_enabled = true`);
  assert.equal(await scalar(db, 'SELECT app_private.ai_worker_due()'), true, 'the wake sees the brochures lane');
  const job = (await db.query(`SELECT * FROM mos_brochure_job_claim('w', ARRAY['brochure_make'])`)).rows[0];
  assert.equal(job.attempts, 1);
  assert.equal(await scalar(db, `SELECT mos_brochure_job_stage($1, 'w', 'brochure:writing')`, [job.id]), true);
  assert.equal(await scalar(db, `SELECT mos_brochure_job_stage($1, 'other', 'x')`, [job.id]), false, 'another worker does not own it');
  // A passing error: the brochure stays waiting (it can be cancelled and still counts as being made).
  await db.exec(`UPDATE mos_brochures SET status = 'running' WHERE id = '${b}'`);
  assert.equal(await scalar(db, `SELECT mos_brochure_job_fail($1, 'w', 'provider: 529 overloaded', 'transient', true)`, [job.id]), 'retry');
  assert.deepEqual({ ...(await db.query(`SELECT status, stage, error, error_kind FROM mos_brochures WHERE id = $1`, [b])).rows[0] },
    { status: 'queued', stage: 'retrying', error: null, error_kind: null }, 'no error is shown while it is retried');
  // No tries left: the brochure fails with the reason.
  await db.exec(`UPDATE mos_brochure_jobs SET run_after = now(), attempts = 3 WHERE id = '${job.id}'`);
  const again = (await db.query(`SELECT * FROM mos_brochure_job_claim('w', ARRAY['brochure_make'])`)).rows[0];
  assert.equal(await scalar(db, `SELECT mos_brochure_job_fail($1, 'w', 'no_pictures', 'error', false)`, [again.id]), 'failed');
  assert.deepEqual({ ...(await db.query(`SELECT status, error, error_kind FROM mos_brochures WHERE id = $1`, [b])).rows[0] }, { status: 'failed', error: 'no_pictures', error_kind: 'no_pictures' });
  // The reason kinds the page translates.
  for (const [kind, error, want] of [['feature_not_offered', 'x', 'not_in_plan'], ['swept', 'x', 'stopped'], ['error', "set the company name in the Studio's Brand page first", 'no_brand'],
    ['error', 'budget: about $2.00 is needed', 'budget'], ['error', 'only 2 pages could be filled; the project needs more facts or pictures', 'too_little'],
    ['error', 'the library file is not a PDF', 'bad_pdf'], ['transient', 'provider: 529 overloaded', 'provider'], ['error', 'files insert failed: boom', 'other']]) {
    assert.equal(await scalar(db, 'SELECT app_private.brochure_reason($1, $2)', [kind, error]), want, error);
  }

  // A profile with a version goes back to draft; a reading fails; the watchdog sweeps.
  const prof = await scalar(db, `INSERT INTO mos_brochure_profiles(name_ar, name_en, current_version) VALUES ('ملف', 'Profile', 1) RETURNING id`);
  await db.query(`INSERT INTO mos_brochure_jobs(kind, input) VALUES ('brochure_profile', jsonb_build_object('profile_id', $1::text))`, [prof]);
  const pj = (await db.query(`SELECT * FROM mos_brochure_job_claim('w', ARRAY['brochure_profile'])`)).rows[0];
  await db.query(`UPDATE mos_brochure_jobs SET heartbeat_at = now() - interval '20 minutes', attempts = 3 WHERE id = $1`, [pj.id]);
  assert.equal(await scalar(db, 'SELECT mos_brochure_jobs_watchdog()'), 1);
  assert.deepEqual({ ...(await db.query(`SELECT status, error_kind FROM mos_brochure_profiles WHERE id = $1`, [prof])).rows[0] }, { status: 'draft', error_kind: 'stopped' });

  // The release: only a ready brochure with contact lines; its PDF's rights change only through it.
  const pdf = '00000000-0000-4000-8000-0000000000e1';
  await db.query(`INSERT INTO files VALUES ($1, 'بروشور مشروع · رقم 2 · نموذج ملف', 'internal_only', 'brochure', 'generated_document', 'internal', NULL, now())`, [pdf]);
  const ready = await scalar(db, `INSERT INTO mos_brochures(project_id, status, pdf_file_id, requested_by_user_id, is_sample) VALUES ($1, 'ready', $2, $3, true) RETURNING id`,
    ['00000000-0000-4000-8000-0000000000d2', pdf, user]);
  await refuses(db, `UPDATE files SET usage_rights = 'approved' WHERE id = $1`, /brochure_rights/, [pdf]);
  await refuses(db, `UPDATE files SET confidentiality = 'public' WHERE id = $1`, /brochure_rights/, [pdf]);
  await refuses(db, `INSERT INTO file_links(file_id, record_id, role) VALUES ($1, $2, 'brochure')`, /brochure_not_released/, [pdf, project]);
  // RV-2: a signed-in person without the brochure permissions cannot see mos_brochures, yet the guards
  // still see the brochure (they run as their owner): its rights and links stay shut to them too.
  await db.exec(`GRANT USAGE ON SCHEMA public TO authenticated; GRANT SELECT, UPDATE ON public.files TO authenticated; GRANT SELECT, INSERT ON public.file_links TO authenticated`);
  for (const fn of ['tg_files_brochure_rights_guard()', 'tg_file_links_brochure_released()']) {
    assert.equal(await scalar(db, `SELECT prosecdef FROM pg_proc WHERE oid = 'app_private.${fn}'::regprocedure`), true, fn);
    assert.match(String(await scalar(db, `SELECT array_to_string(proconfig, ',') FROM pg_proc WHERE oid = 'app_private.${fn}'::regprocedure`)), /search_path=pg_catalog, public, pg_temp/, fn);
  }
  await db.exec('SET ROLE authenticated');
  try {
    assert.equal(Number(await scalar(db, 'SELECT count(*) FROM public.mos_brochures')), 0, 'without the permissions no brochure is visible');
    await refuses(db, `UPDATE files SET usage_rights = 'approved' WHERE id = $1`, /brochure_rights/, [pdf]);
    await refuses(db, `UPDATE files SET confidentiality = 'public', origin = 'upload' WHERE id = $1`, /brochure_rights/, [pdf]);
    await refuses(db, `INSERT INTO file_links(file_id, record_id, role) VALUES ($1, $2, 'brochure')`, /brochure_not_released/, [pdf, project]);
    await db.query(`UPDATE files SET title = 'renamed' WHERE id = $1`, [pdf]);
  } finally { await db.exec('RESET ROLE'); }
  assert.equal(await scalar(db, 'SELECT usage_rights FROM files WHERE id = $1', [pdf]), 'internal_only');
  await db.query(`UPDATE files SET title = 'بروشور مشروع · رقم 2 · نموذج ملف' WHERE id = $1`, [pdf]);
  assert.equal(await scalar(db, `SELECT mos_brochure_release($1, $2)`, [b, user]), 'not_ready');
  await db.query(`UPDATE mos_brochures SET issues = '[{"kind":"no_contact"}]' WHERE id = $1`, [ready]);
  assert.equal(await scalar(db, `SELECT mos_brochure_release($1, $2)`, [ready, user]), 'blocked', 'a back cover without contact lines is never sent');
  await db.query(`UPDATE mos_brochures SET issues = '[]' WHERE id = $1`, [ready]);
  assert.equal(await scalar(db, `SELECT mos_brochure_release($1, $2)`, [ready, user]), 'released');
  assert.equal(await scalar(db, `SELECT mos_brochure_release($1, $2)`, [ready, user]), 'already');
  assert.deepEqual({ ...(await db.query(`SELECT usage_rights, confidentiality, title FROM files WHERE id = $1`, [pdf])).rows[0] },
    { usage_rights: 'approved', confidentiality: 'public', title: 'بروشور مشروع · رقم 2' });
  await db.query(`INSERT INTO file_links(file_id, record_id, role) VALUES ($1, $2, 'brochure')`, [pdf, project]);
  await refuses(db, `UPDATE files SET usage_rights = 'do_not_use' WHERE id = $1`, /brochure_rights/, [pdf]);
  assert.equal(await scalar(db, `SELECT mos_brochure_unrelease($1)`, [ready]), true);
  assert.equal(await scalar(db, `SELECT usage_rights FROM files WHERE id = $1`, [pdf]), 'internal_only');
  await db.query(`UPDATE files SET archived_at = now() WHERE id = $1`, [pdf]);
  assert.equal(await scalar(db, `SELECT mos_brochure_release($1, $2)`, [ready, user]), 'archived');

  // The plan stops offering it: queued work is closed with the reason on its row.
  await db.exec(`DELETE FROM mos_brochure_jobs`);
  const run = await scalar(db, `INSERT INTO mos_brochure_learn_runs(source_ids) VALUES ('{}') RETURNING id`);
  await db.query(`INSERT INTO mos_brochure_jobs(kind, input) VALUES ('brochure_read', jsonb_build_object('run_id', $1::text))`, [run]);
  await db.exec(`UPDATE test_plan SET in_plan = false`);
  assert.equal(await scalar(db, 'SELECT app_private.ai_worker_due()'), false);
  assert.equal(await scalar(db, 'SELECT app_private.ai_worker_close_not_offered()'), 1);
  assert.deepEqual({ ...(await db.query(`SELECT status, error_kind FROM mos_brochure_learn_runs WHERE id = $1`, [run])).rows[0] }, { status: 'failed', error_kind: 'not_in_plan' });

  // Only the service role runs the queue and the release.
  for (const fn of ['mos_brochure_job_claim(text,text[])', 'mos_brochure_release(uuid,uuid)', 'mos_brochure_unrelease(uuid)']) {
    assert.equal(await scalar(db, `SELECT has_function_privilege('authenticated', 'public.${fn}', 'EXECUTE')`), false, fn);
    assert.equal(await scalar(db, `SELECT has_function_privilege('service_role', 'public.${fn}', 'EXECUTE')`), true, fn);
  }
  assert.equal(await scalar(db, `SELECT has_table_privilege('authenticated', 'public.mos_brochure_jobs', 'SELECT')`), false);
  assert.equal(await scalar(db, `SELECT has_table_privilege('authenticated', 'public.mos_brochures', 'SELECT')`), true);
} finally { await db.close(); }

console.log('brochures database: ok');

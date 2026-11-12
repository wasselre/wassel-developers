// AI-20: the AI worker's wake (migration 20261112500006) in throwaway PGlite databases.
// pg_cron and pg_net are absent; `net.http_post` and `vault.decrypted_secrets` are stand-ins that
// record what would have been sent. Synthetic data only: no environment file, network or real database.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const SQL = readFileSync(new URL('../../supabase/migrations/20261112500006_ai_worker_wake.sql', import.meta.url), 'utf8');
const ROLES = 'CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA app_private;';
const scalar = async (db, sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];

// 1. A blank database: the migration applies and every function is a quiet no.
{
  const db = new PGlite();
  try {
    await db.exec(ROLES);
    await db.exec(SQL);
    assert.equal(await scalar(db, 'SELECT app_private.ai_worker_due()'), false);
    assert.equal(await scalar(db, 'SELECT app_private.ai_worker_wake()'), false, 'no vault, no pg_net: no wake');
    assert.deepEqual(await scalar(db, "SELECT public.ai_worker_features_in_plan(ARRAY['file_tagging'])"), { file_tagging: true }, 'before the plan exists, every feature is in it');
    assert.equal(await scalar(db, 'SELECT app_private.ai_worker_close_not_offered()'), 0, 'nothing to close on a blank database');
    assert.equal(await scalar(db, 'SELECT app_private.ai_worker_due_since()'), null);
    assert.deepEqual(await scalar(db, 'SELECT public.ai_worker_wake_status()'),
      { configured: false, due: false, due_since: null, due_seconds: null, last_posted_at: null, last_request_id: null, last_response: null });
    await db.exec(SQL);
  } finally { await db.close(); }
}

// 2. With the lanes' tables, stand-ins for the vault, pg_net, the plan and the budget.
const db = new PGlite();
try {
  await db.exec(`${ROLES}
    CREATE SCHEMA vault; CREATE TABLE vault.decrypted_secrets(name text PRIMARY KEY, decrypted_secret text);
    CREATE SCHEMA net; CREATE TABLE public.net_posts(url text, headers jsonb, body jsonb, fail boolean);
    CREATE TABLE public.net_fail(on_ boolean); INSERT INTO public.net_fail VALUES (false);
    CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 5000) RETURNS bigint
      LANGUAGE plpgsql AS $$ BEGIN IF (SELECT on_ FROM public.net_fail) THEN RAISE EXCEPTION 'pg_net down'; END IF; INSERT INTO public.net_posts VALUES (url, headers, body); RETURN (SELECT count(*) FROM public.net_posts) + 100; END $$;
    CREATE TABLE net._http_response(id bigint PRIMARY KEY, status_code integer, timed_out boolean, error_msg text, created timestamptz DEFAULT now());
    CREATE TABLE public.test_plan(feature text PRIMARY KEY, in_plan boolean, closed text);
    -- in_plan NULL in a row stands for a plan read that errors.
    CREATE FUNCTION app_private.ai_feature_in_plan(p text) RETURNS boolean LANGUAGE plpgsql AS $$
      BEGIN IF EXISTS (SELECT 1 FROM public.test_plan WHERE feature = p AND in_plan IS NULL) THEN RAISE EXCEPTION 'plan read broken'; END IF;
      RETURN coalesce((SELECT in_plan FROM public.test_plan WHERE feature = p), true); END $$;
    CREATE FUNCTION app_private.ai_budget_closed(p text) RETURNS text LANGUAGE sql AS $$ SELECT (SELECT closed FROM public.test_plan WHERE feature = p) $$;
    CREATE TABLE public.file_enrichment_settings(id boolean PRIMARY KEY DEFAULT true, is_enabled boolean DEFAULT false); INSERT INTO public.file_enrichment_settings DEFAULT VALUES;
    CREATE TABLE public.file_enrichment_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid, status text DEFAULT 'queued', started_at timestamptz, not_before timestamptz,
      created_at timestamptz DEFAULT now(), finished_at timestamptz, error text, error_kind text);
    CREATE TABLE public.mos_design_settings(id boolean PRIMARY KEY DEFAULT true, is_enabled boolean DEFAULT false); INSERT INTO public.mos_design_settings DEFAULT VALUES;
    CREATE TABLE public.mos_design_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text DEFAULT 'design_make', status text DEFAULT 'queued', run_after timestamptz DEFAULT now(), heartbeat_at timestamptz,
      stage text, error text, error_kind text, finished_at timestamptz, updated_at timestamptz);
    CREATE TABLE public.gave_up(job uuid, msg text);
    CREATE FUNCTION app_private.design_job_gave_up(j public.mos_design_jobs, p_error text) RETURNS void LANGUAGE sql AS $$ INSERT INTO public.gave_up VALUES (j.id, p_error) $$;
    CREATE TABLE public.mos_writing_settings(id boolean PRIMARY KEY DEFAULT true, is_enabled boolean DEFAULT false); INSERT INTO public.mos_writing_settings DEFAULT VALUES;
    CREATE TABLE public.mos_writing_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), status text DEFAULT 'queued', run_after timestamptz DEFAULT now(), heartbeat_at timestamptz,
      stage text, lane text NOT NULL DEFAULT 'vercel');`);
  await db.exec(SQL);
  const posts = async () => Number(await scalar(db, 'SELECT count(*) FROM net_posts'));
  const clear = () => db.exec(`DELETE FROM net_posts; DELETE FROM file_enrichment_jobs; DELETE FROM mos_design_jobs; DELETE FROM mos_writing_jobs; DELETE FROM gave_up;`);
  const fileJob = () => db.exec('INSERT INTO file_enrichment_jobs(file_id) VALUES (gen_random_uuid())');

  // Without the vault's two values nothing is posted, even with work due.
  await db.exec('UPDATE file_enrichment_settings SET is_enabled = true');
  await fileJob();
  assert.equal(await scalar(db, 'SELECT app_private.ai_worker_due()'), true);
  assert.equal(await posts(), 0, 'no vault values: no wake');
  await db.exec("INSERT INTO vault.decrypted_secrets VALUES ('ai_worker_url', 'https://wd-synthetic-ai.example/')");
  await fileJob();
  assert.equal(await posts(), 0, 'address without secret: no wake');
  await db.exec("DELETE FROM vault.decrypted_secrets; INSERT INTO vault.decrypted_secrets VALUES ('ai_worker_secret', 'synthetic-secret')");
  await fileJob();
  assert.equal(await posts(), 0, 'secret without address: no wake');
  await db.exec("INSERT INTO vault.decrypted_secrets VALUES ('ai_worker_url', 'https://wd-synthetic-ai.example/')");
  await clear();

  // With both: one post per insert statement, to /wake with the bearer.
  await db.exec('INSERT INTO file_enrichment_jobs(file_id) SELECT gen_random_uuid() FROM generate_series(1, 3)');
  const sent = (await db.query('SELECT url, headers FROM net_posts')).rows;
  assert.equal(sent.length, 1, 'statement-level: one wake for three jobs');
  assert.equal(sent[0].url, 'https://wd-synthetic-ai.example/wake');
  assert.equal(sent[0].headers.Authorization, 'Bearer synthetic-secret');
  await clear();

  // The company's switch, the plan and the budget each keep the machine asleep.
  await db.exec('UPDATE file_enrichment_settings SET is_enabled = false'); await fileJob();
  assert.equal(await posts(), 0, 'file AI switched off: no wake');
  await db.exec('UPDATE file_enrichment_settings SET is_enabled = true'); await clear();
  await db.exec("INSERT INTO test_plan VALUES ('file_tagging', false, NULL)"); await fileJob();
  assert.equal(await posts(), 0, 'not in plan: no wake');
  await db.exec("UPDATE test_plan SET in_plan = true, closed = 'budget_reached'"); await clear(); await fileJob();
  assert.equal(await posts(), 0, 'budget closed: no wake');
  await db.exec('DELETE FROM test_plan'); await clear();
  await db.exec("INSERT INTO file_enrichment_jobs(file_id, not_before) VALUES (gen_random_uuid(), now() + interval '1 hour')");
  assert.equal(await posts(), 0, 'a job waiting for later: no wake');
  await clear();
  await db.exec("INSERT INTO file_enrichment_jobs(file_id, status, started_at) VALUES (gen_random_uuid(), 'running', now() - interval '31 minutes')");
  assert.equal(await posts(), 1, 'a run gone quiet wakes the watchdog');
  await clear();
  await db.exec('UPDATE file_enrichment_settings SET is_enabled = false');

  // The designer.
  await db.exec('INSERT INTO mos_design_jobs DEFAULT VALUES');
  assert.equal(await posts(), 0, 'designer off: no wake');
  await db.exec('UPDATE mos_design_settings SET is_enabled = true'); await clear();
  await db.exec('INSERT INTO mos_design_jobs DEFAULT VALUES');
  assert.equal(await posts(), 1, 'designer job wakes');
  await clear(); await db.exec('UPDATE mos_design_settings SET is_enabled = false');

  // The writer: lane 'worker' only, by insert or by moving there; its other updates wake nothing.
  await db.exec('UPDATE mos_writing_settings SET is_enabled = true');
  await db.exec('INSERT INTO mos_writing_jobs DEFAULT VALUES');
  assert.equal(await posts(), 0, 'a vercel-lane job does not wake the worker');
  await db.exec("UPDATE mos_writing_jobs SET stage = 'write'");
  assert.equal(await posts(), 0, 'stage writes do not wake');
  await db.exec("UPDATE mos_writing_jobs SET lane = 'worker'");
  assert.equal(await posts(), 1, 'a job moved to the worker lane wakes');
  await db.exec("UPDATE mos_writing_jobs SET stage = 'check'");
  assert.equal(await posts(), 1, 'its later updates do not wake again');
  await clear();
  await db.exec("INSERT INTO mos_writing_jobs(lane) VALUES ('worker')");
  assert.equal(await posts(), 1, 'a job inserted in the worker lane wakes');
  await clear();

  // R6-RV-1: 25 per-file enqueues in one statement (one transaction) post once; a statement that
  // inserted nothing posts nothing.
  await db.exec(`CREATE FUNCTION public.enqueue_one() RETURNS boolean LANGUAGE plpgsql AS $$
    BEGIN INSERT INTO public.file_enrichment_jobs(file_id) VALUES (gen_random_uuid()); RETURN true; END $$;`);
  await db.exec('UPDATE file_enrichment_settings SET is_enabled = true'); await clear();
  await db.exec('SELECT public.enqueue_one() FROM generate_series(1, 25)');
  assert.equal(Number(await scalar(db, 'SELECT count(*) FROM file_enrichment_jobs')), 25);
  assert.equal(await posts(), 1, '25 enqueues in one statement: one wake');
  await db.exec('BEGIN; SELECT public.enqueue_one(); SELECT public.enqueue_one(); COMMIT;');
  assert.equal(await posts(), 2, 'two statements in one transaction: one more wake, not two');
  await db.exec('SELECT public.enqueue_one()');
  assert.equal(await posts(), 3, 'the next transaction wakes again');
  await clear();
  await db.exec('INSERT INTO file_enrichment_jobs(file_id) SELECT gen_random_uuid() WHERE false');
  assert.equal(await posts(), 0, 'an insert of no rows wakes nothing');
  await db.exec('INSERT INTO mos_design_jobs SELECT WHERE false');
  assert.equal(await posts(), 0);

  // The fleet signal: the last wake's pg_net answer and how long work has been due.
  await clear();
  await db.exec("INSERT INTO file_enrichment_jobs(file_id, created_at) VALUES (gen_random_uuid(), now() - interval '20 minutes')");
  const lastId = Number(await scalar(db, 'SELECT last_request_id FROM app_private.ai_worker_wake_state'));
  await db.query('INSERT INTO net._http_response(id, status_code, timed_out, error_msg) VALUES ($1, 503, false, NULL)', [lastId]);
  const status = await scalar(db, 'SELECT public.ai_worker_wake_status()');
  assert.equal(status.configured, true);
  assert.equal(status.due, true);
  assert.ok(status.due_seconds >= 1199, 'work has been due for about 20 minutes');
  assert.equal(status.last_request_id, lastId);
  assert.equal(status.last_response.status_code, 503, 'the worker answered 503');
  assert.ok(!JSON.stringify(status).includes('synthetic-secret') && !JSON.stringify(status).includes('wd-synthetic-ai'), 'no secret or address');
  assert.equal(await scalar(db, "SELECT has_function_privilege('service_role', 'public.ai_worker_wake_status()', 'execute')"), true);
  assert.equal(await scalar(db, "SELECT has_function_privilege('authenticated', 'public.ai_worker_wake_status()', 'execute')"), false);
  await clear();

  // A plan read that errors counts as not due for that lane, with a warning, never an error.
  await db.exec("INSERT INTO test_plan VALUES ('file_tagging', NULL, NULL)");
  await fileJob();
  assert.equal(await scalar(db, 'SELECT app_private.ai_worker_due()'), false, 'a broken plan read is not due');
  assert.equal(await posts(), 0);
  assert.equal(await scalar(db, 'SELECT app_private.ai_worker_close_not_offered()'), 0, 'an unknown answer closes nothing');
  assert.equal(await scalar(db, "SELECT status FROM file_enrichment_jobs"), 'queued');
  await db.exec('DELETE FROM test_plan'); await clear();

  // BW-1: queued work the plan no longer offers is closed, with the person-facing states.
  await db.exec('UPDATE mos_design_settings SET is_enabled = true');
  await fileJob(); await db.exec("INSERT INTO mos_design_jobs(kind) VALUES ('design_build')");
  await db.exec("INSERT INTO mos_design_jobs(kind, status) VALUES ('design_make', 'running')");
  await db.exec("INSERT INTO test_plan VALUES ('file_tagging', false, NULL), ('image_design', false, NULL)");
  assert.equal(await scalar(db, 'SELECT app_private.ai_worker_close_not_offered()'), 2, 'one file job and one queued design job');
  assert.deepEqual((await db.query('SELECT status, error_kind FROM file_enrichment_jobs')).rows, [{ status: 'failed', error_kind: 'feature_not_offered' }]);
  assert.match(await scalar(db, 'SELECT error FROM file_enrichment_jobs'), /not in your plan\. Ask Wassel\. \/ قراءة الملفات ليست ضمن باقتك/);
  assert.deepEqual((await db.query("SELECT status, error_kind FROM mos_design_jobs ORDER BY status")).rows,
    [{ status: 'failed', error_kind: 'feature_not_offered' }, { status: 'running', error_kind: null }], 'a running job is left to its own worker');
  assert.equal(Number(await scalar(db, 'SELECT count(*) FROM gave_up')), 1, 'the designer\'s give-up ran for it');
  await db.exec("UPDATE test_plan SET in_plan = true"); await fileJob();
  assert.equal(await scalar(db, 'SELECT app_private.ai_worker_close_not_offered()'), 0, 'in the plan nothing is closed');
  await db.exec('DELETE FROM test_plan; UPDATE mos_design_settings SET is_enabled = false; UPDATE file_enrichment_settings SET is_enabled = false'); await clear();

  // Optional r1 item: the designer counts only the kinds the worker's lane claims.
  await db.exec('UPDATE mos_design_settings SET is_enabled = true');
  await db.exec("ALTER TABLE mos_design_jobs DISABLE TRIGGER ai_worker_wake; INSERT INTO mos_design_jobs(kind) VALUES ('design_other'); ALTER TABLE mos_design_jobs ENABLE TRIGGER ai_worker_wake");
  assert.equal(await scalar(db, 'SELECT app_private.ai_worker_due()'), false, 'a kind no lane claims is not due');
  await db.exec('UPDATE mos_design_settings SET is_enabled = false'); await clear();

  // A failing pg_net never fails the insert.
  await db.exec('UPDATE net_fail SET on_ = true');
  await db.exec("INSERT INTO mos_writing_jobs(lane) VALUES ('worker')");
  assert.equal(Number(await scalar(db, 'SELECT count(*) FROM mos_writing_jobs')), 1, 'the job is saved');
  await db.exec('UPDATE net_fail SET on_ = false');

  // The re-wake timer's call: posts while work waits, nothing once it is gone.
  assert.equal(await scalar(db, 'SELECT app_private.ai_worker_wake()'), true);
  await clear();
  assert.equal(await scalar(db, 'SELECT app_private.ai_worker_wake()'), false);

  // Who may call what.
  assert.equal(await scalar(db, "SELECT has_function_privilege('service_role', 'public.ai_worker_features_in_plan(text[])', 'execute')"), true);
  for (const role of ['anon', 'authenticated']) {
    assert.equal(await scalar(db, `SELECT has_function_privilege('${role}', 'public.ai_worker_features_in_plan(text[])', 'execute')`), false);
    assert.equal(await scalar(db, `SELECT has_function_privilege('${role}', 'app_private.ai_worker_wake()', 'execute')`), false);
  }
  await db.exec("INSERT INTO test_plan VALUES ('image_design', false, NULL)");
  assert.deepEqual(await scalar(db, "SELECT public.ai_worker_features_in_plan(ARRAY['file_tagging','image_design'])"), { file_tagging: true, image_design: false });
  assert.match(SQL, /cron\.schedule\('app-ai-worker-rewake', '\*\/5 \* \* \* \*', \$job\$select app_private\.ai_worker_close_not_offered\(\); select app_private\.ai_worker_wake\(\);\$job\$\)/);
  console.log('PASS AI worker wake: inert without the vault, on a blank database and with work closed; one wake per statement and per transaction, none for empty inserts; writer lane worker only; never fails an insert; broken plan reads not due; work outside the plan closed; the fleet\'s wake status.');
} catch (e) { console.error(e.message, e.where ?? ''); process.exitCode = 1; } finally { await db.close(); }

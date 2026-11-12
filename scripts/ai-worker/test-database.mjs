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
      LANGUAGE plpgsql AS $$ BEGIN IF (SELECT on_ FROM public.net_fail) THEN RAISE EXCEPTION 'pg_net down'; END IF; INSERT INTO public.net_posts VALUES (url, headers, body); RETURN 1; END $$;
    CREATE TABLE public.test_plan(feature text PRIMARY KEY, in_plan boolean, closed text);
    CREATE FUNCTION app_private.ai_feature_in_plan(p text) RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce((SELECT in_plan FROM public.test_plan WHERE feature = p), true) $$;
    CREATE FUNCTION app_private.ai_budget_closed(p text) RETURNS text LANGUAGE sql AS $$ SELECT (SELECT closed FROM public.test_plan WHERE feature = p) $$;
    CREATE TABLE public.file_enrichment_settings(id boolean PRIMARY KEY DEFAULT true, is_enabled boolean DEFAULT false); INSERT INTO public.file_enrichment_settings DEFAULT VALUES;
    CREATE TABLE public.file_enrichment_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid, status text DEFAULT 'queued', started_at timestamptz, not_before timestamptz);
    CREATE TABLE public.mos_design_settings(id boolean PRIMARY KEY DEFAULT true, is_enabled boolean DEFAULT false); INSERT INTO public.mos_design_settings DEFAULT VALUES;
    CREATE TABLE public.mos_design_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), status text DEFAULT 'queued', run_after timestamptz DEFAULT now(), heartbeat_at timestamptz);
    CREATE TABLE public.mos_writing_settings(id boolean PRIMARY KEY DEFAULT true, is_enabled boolean DEFAULT false); INSERT INTO public.mos_writing_settings DEFAULT VALUES;
    CREATE TABLE public.mos_writing_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), status text DEFAULT 'queued', run_after timestamptz DEFAULT now(), heartbeat_at timestamptz,
      stage text, lane text NOT NULL DEFAULT 'vercel');`);
  await db.exec(SQL);
  const posts = async () => Number(await scalar(db, 'SELECT count(*) FROM net_posts'));
  const clear = () => db.exec(`DELETE FROM net_posts; DELETE FROM file_enrichment_jobs; DELETE FROM mos_design_jobs; DELETE FROM mos_writing_jobs;`);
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
  assert.match(SQL, /cron\.schedule\('app-ai-worker-rewake', '\*\/5 \* \* \* \*', \$job\$select app_private\.ai_worker_wake\(\);\$job\$\)/);
  console.log('PASS AI worker wake: inert without the vault, on a blank database and with work closed; one wake per statement; writer lane worker only; never fails an insert.');
} catch (e) { console.error(e.message, e.where ?? ''); process.exitCode = 1; } finally { await db.close(); }

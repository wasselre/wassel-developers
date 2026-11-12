// AI-22: the transcription lane's database side (migration 20261112500008) in throwaway PGlite
// databases, on top of the AI worker's wake (20261112500006). Stand-ins replace chat_messages, the
// plan, the vault, pg_net and the calling session's queue. Synthetic data only: no environment file,
// network or real database. Run with: node scripts/transcription/test-database.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const read = (name) => readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8');
const WAKE = read('20261112500006_ai_worker_wake.sql');
const LANE = read('20261112500008_transcription_lane.sql');
const ROLES = 'CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA app_private;';
const scalar = async (db, sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const row = async (db, sql, args = []) => (await db.query(sql, args)).rows[0];

// 1. A blank database: both apply (twice), and everything is a quiet no.
{
  const db = new PGlite();
  try {
    await db.exec(ROLES);
    await db.exec(LANE);
    await db.exec(LANE);
    assert.equal(await scalar(db, 'SELECT public.transcription_claim_next($1)', ['w']), null);
    assert.equal(await scalar(db, 'SELECT public.transcription_call_claim_next($1)', ['w']), null, 'no calling queue: nothing to claim');
    assert.equal(await scalar(db, 'SELECT public.transcription_call_save(gen_random_uuid(), $1)', ['text']), false);
    assert.equal(await scalar(db, 'SELECT public.transcription_watchdog()'), 0);
    await db.exec(WAKE);
    await db.exec(LANE);
    assert.equal(await scalar(db, 'SELECT app_private.ai_worker_due()'), false);
    assert.equal(await scalar(db, 'SELECT app_private.ai_worker_close_not_offered()'), 0);
  } finally { await db.close(); }
}

// 2. The lane with its neighbours' stand-ins.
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
    CREATE TABLE public.chat_messages(id text PRIMARY KEY, body text, kind text DEFAULT 'audio', flow text DEFAULT 'in', chat_wid text DEFAULT 'c', date timestamptz DEFAULT now(),
      transcript text, transcript_lang text, transcript_status text);
    -- The calling session's queue and writer (20261112200300), reduced to what the lane touches.
    CREATE TABLE public.call_text(call_id uuid PRIMARY KEY, text text);
    CREATE TABLE public.app_telephony_transcription_queue(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), call_id uuid NOT NULL UNIQUE,
      storage_bucket text NOT NULL, storage_path text NOT NULL, status text NOT NULL DEFAULT 'queued', attempts integer NOT NULL DEFAULT 0,
      last_error text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
    CREATE FUNCTION app_private.telephony_transcript_save(p_queue_id uuid, p_text text) RETURNS boolean LANGUAGE plpgsql AS $$
      DECLARE q public.app_telephony_transcription_queue;
      BEGIN SELECT * INTO q FROM public.app_telephony_transcription_queue WHERE id = p_queue_id;
        IF EXISTS (SELECT 1 FROM public.call_text WHERE call_id = q.call_id) THEN
          UPDATE public.app_telephony_transcription_queue SET status = 'skipped' WHERE id = q.id; RETURN false; END IF;
        INSERT INTO public.call_text VALUES (q.call_id, p_text);
        UPDATE public.app_telephony_transcription_queue SET status = 'done' WHERE id = q.id; RETURN true; END $$;
    -- The client summary's facts, reduced to 20261018230000's WhatsApp block.
    CREATE FUNCTION public.app_client_summary_facts(p_client uuid, p_since timestamptz DEFAULT NULL) RETURNS jsonb
    LANGUAGE sql STABLE AS $$
      WITH since AS (SELECT coalesce(p_since, '-infinity'::timestamptz) AS t)
      SELECT jsonb_build_object('whatsapp', coalesce((SELECT jsonb_agg(x ORDER BY x->>'date') FROM (
        SELECT jsonb_build_object('date', m.date, 'from', CASE WHEN m.flow = 'in' THEN 'client' ELSE 'us' END, 'text', left(m.body, 700)) AS x
          FROM public.chat_messages m WHERE m.chat_wid = 'c' AND nullif(m.body, '') IS NOT NULL AND m.date > (SELECT t FROM since)
          ORDER BY m.date DESC LIMIT 80) s), '[]'::jsonb))
    $$;`);
  await db.exec(WAKE);
  await db.exec(LANE);
  const posts = async () => Number(await scalar(db, 'SELECT count(*) FROM net_posts'));
  const enqueue = (id) => scalar(db, `SELECT public.transcription_enqueue_message($1, 'wassel-files', $2, 'audio/ogg')`, [id, `whatsapp-media/cloud/${id}`]);

  // Switched off: nothing is queued and nothing wakes.
  await db.exec("INSERT INTO chat_messages(id) VALUES ('m1'), ('m2'), ('m3'), ('m4'), ('m5')");
  assert.equal(await scalar(db, 'SELECT public.transcription_open()'), 'switched_off');
  assert.equal(await enqueue('m1'), 'switched_off');
  assert.equal(await scalar(db, 'SELECT count(*)::int FROM app_transcription_jobs'), 0);
  assert.equal(await scalar(db, 'SELECT app_private.ai_worker_due()'), false);

  // Switched on but outside the plan: refused at enqueue, never left queued.
  await db.exec("UPDATE app_transcription_settings SET is_enabled = true; INSERT INTO test_plan VALUES ('transcription', false)");
  assert.equal(await scalar(db, 'SELECT public.transcription_open()'), 'not_offered', 'the read-only check says so first');
  assert.equal(await enqueue('m1'), 'not_offered');
  assert.equal(await scalar(db, 'SELECT count(*)::int FROM app_transcription_jobs'), 0);
  assert.equal(await scalar(db, "SELECT transcript_status FROM chat_messages WHERE id = 'm1'"), 'not_offered', 'the message keeps why');
  await db.exec("UPDATE test_plan SET in_plan = true");
  assert.equal(await scalar(db, 'SELECT public.transcription_open()'), 'open');

  // Queued once; the message shows it is pending; one wake for the statement.
  assert.equal(await enqueue('m1'), 'queued');
  assert.equal(await enqueue('m1'), 'exists');
  assert.equal(await enqueue('nope'), 'not_found');
  assert.equal(await scalar(db, "SELECT transcript_status FROM chat_messages WHERE id = 'm1'"), 'pending');
  assert.equal(await posts(), 1, 'the queued job woke the worker');
  assert.equal(await scalar(db, 'SELECT app_private.ai_worker_due()'), true);
  assert.notEqual(await scalar(db, 'SELECT app_private.ai_worker_due_since()'), null);

  // Claimed, saved on the message.
  const claim = await scalar(db, 'SELECT public.transcription_claim_next($1)', ['w1']);
  assert.equal(claim.kind, 'message');
  assert.equal(claim.message_id, 'm1');
  assert.equal(claim.attempts, 1);
  assert.equal(await scalar(db, 'SELECT public.transcription_save($1, $2, $3)', [claim.id, ' أبغى أعرف السعر ', 'ar']), true);
  assert.deepEqual({ ...(await row(db, "SELECT transcript, transcript_lang, transcript_status FROM chat_messages WHERE id = 'm1'")) },
    { transcript: 'أبغى أعرف السعر', transcript_lang: 'ar', transcript_status: 'done' });
  assert.equal(await scalar(db, 'SELECT status FROM app_transcription_jobs WHERE id = $1', [claim.id]), 'done');

  // A transcript is never overwritten: not by a second job, not by a direct update.
  assert.equal(await enqueue('m1'), 'has_transcript');
  await db.exec("UPDATE chat_messages SET transcript = 'something else', transcript_status = 'failed', transcript_lang = 'en' WHERE id = 'm1'");
  assert.deepEqual({ ...(await row(db, "SELECT transcript, transcript_lang, transcript_status FROM chat_messages WHERE id = 'm1'")) },
    { transcript: 'أبغى أعرف السعر', transcript_lang: 'ar', transcript_status: 'done' }, 'the trigger keeps the first transcript');
  await db.exec("BEGIN; SET LOCAL app.transcript_rewrite = 'on'; UPDATE chat_messages SET transcript = 'cleaned' WHERE id = 'm1'; COMMIT;");
  assert.equal(await scalar(db, "SELECT transcript FROM chat_messages WHERE id = 'm1'"), 'cleaned', 'a deliberate cleanup may rewrite it');

  // A transcript that arrived from elsewhere while the job ran wins; the job is skipped.
  assert.equal(await enqueue('m2'), 'queued');
  const c2 = await scalar(db, 'SELECT public.transcription_claim_next($1)', ['w1']);
  await db.exec("UPDATE chat_messages SET transcript = 'from the gateway', transcript_status = 'done' WHERE id = 'm2'");
  assert.equal(await scalar(db, 'SELECT public.transcription_save($1, $2, $3)', [c2.id, 'mine', 'ar']), false);
  assert.equal(await scalar(db, "SELECT transcript FROM chat_messages WHERE id = 'm2'"), 'from the gateway');
  assert.equal(await scalar(db, 'SELECT status FROM app_transcription_jobs WHERE id = $1', [c2.id]), 'skipped');

  // ... and one that arrived before the claim is skipped at the claim.
  assert.equal(await enqueue('m3'), 'queued');
  await db.exec("UPDATE chat_messages SET transcript = 'typed by a person' WHERE id = 'm3'");
  assert.equal(await scalar(db, 'SELECT public.transcription_claim_next($1)', ['w1']), null);
  assert.equal(await scalar(db, "SELECT status FROM app_transcription_jobs WHERE message_id = 'm3'"), 'skipped');

  // Nothing said stays empty, never invented.
  assert.equal(await enqueue('m4'), 'queued');
  const c4 = await scalar(db, 'SELECT public.transcription_claim_next($1)', ['w1']);
  assert.equal(await scalar(db, 'SELECT public.transcription_save($1, $2, NULL)', [c4.id, '   ']), false);
  assert.deepEqual({ ...(await row(db, "SELECT transcript, transcript_status FROM chat_messages WHERE id = 'm4'")) }, { transcript: null, transcript_status: 'none' });

  // Failures: retried with a wait, failed at the last attempt; a budget wait gives the attempt back.
  assert.equal(await enqueue('m5'), 'queued');
  let c5 = await scalar(db, 'SELECT public.transcription_claim_next($1)', ['w1']);
  await db.query("SELECT public.transcription_fail($1, 'ai_budget_refused:budget_reached', 'wait', 'budget_reached', NULL)", [c5.id]);
  let j5 = await row(db, "SELECT status, attempts, not_before > now() AS later FROM app_transcription_jobs WHERE id = $1", [c5.id]);
  assert.deepEqual({ ...j5 }, { status: 'queued', attempts: 0, later: true });
  for (let i = 1; i <= 3; i++) {
    await db.exec(`UPDATE app_transcription_jobs SET not_before = now() WHERE message_id = 'm5'`);
    c5 = await scalar(db, 'SELECT public.transcription_claim_next($1)', ['w1']);
    assert.equal(c5.attempts, i);
    await db.query("SELECT public.transcription_fail($1, 'fal-ai/wizper submit 503', 'retry', NULL, NULL)", [c5.id]);
  }
  j5 = await row(db, "SELECT status FROM app_transcription_jobs WHERE id = $1", [c5.id]);
  assert.equal(j5.status, 'failed');
  assert.equal(await scalar(db, "SELECT transcript_status FROM chat_messages WHERE id = 'm5'"), 'failed');

  // The watchdog takes back a job whose machine stopped.
  await db.exec("INSERT INTO chat_messages(id) VALUES ('m6')");
  assert.equal(await enqueue('m6'), 'queued');
  await scalar(db, 'SELECT public.transcription_claim_next($1)', ['w1']);
  await db.exec("UPDATE app_transcription_jobs SET heartbeat_at = now() - interval '20 minutes' WHERE message_id = 'm6'");
  assert.equal(await scalar(db, 'SELECT app_private.ai_worker_due()'), true, 'a quiet running job counts as due');
  assert.equal(await scalar(db, 'SELECT public.transcription_watchdog()'), 1);
  assert.equal(await scalar(db, "SELECT status FROM app_transcription_jobs WHERE message_id = 'm6'"), 'queued');

  // The plan stops offering it: the timer closes queued work.
  await db.exec("UPDATE test_plan SET in_plan = false");
  assert.equal(await scalar(db, 'SELECT app_private.ai_worker_due()'), false, 'outside the plan nothing is due');
  assert.equal(await scalar(db, 'SELECT app_private.ai_worker_close_not_offered()'), 1);
  assert.deepEqual({ ...(await row(db, "SELECT status, error_kind FROM app_transcription_jobs WHERE message_id = 'm6'")) }, { status: 'failed', error_kind: 'feature_not_offered' });
  assert.equal(await scalar(db, "SELECT transcript_status FROM chat_messages WHERE id = 'm6'"), 'not_offered', 'not in the plan, not a failure');
  await db.exec("UPDATE test_plan SET in_plan = true");

  // Calls: the calling session's queue is drained through the wrappers.
  const callA = '00000000-0000-4000-8000-00000000000a', callB = '00000000-0000-4000-8000-00000000000b', callC = '00000000-0000-4000-8000-00000000000c';
  await db.query(`INSERT INTO app_telephony_transcription_queue(call_id, storage_bucket, storage_path) VALUES ($1, 'call-recordings', 'a.mp3'), ($2, 'call-recordings', 'b.mp3'), ($3, 'call-recordings', 'c.mp3')`, [callA, callB, callC]);
  assert.equal(await scalar(db, 'SELECT app_private.ai_worker_due()'), true);
  const k1 = await scalar(db, 'SELECT public.transcription_call_claim_next($1)', ['w1']);
  assert.equal(k1.kind, 'call');
  assert.equal(k1.bucket, 'call-recordings');
  assert.equal(await scalar(db, 'SELECT public.transcription_call_save($1, $2)', [k1.id, 'نعم أبغى زيارة']), true);
  assert.equal(await scalar(db, 'SELECT status FROM app_telephony_transcription_queue WHERE id = $1', [k1.id]), 'done');
  const k2 = await scalar(db, 'SELECT public.transcription_call_claim_next($1)', ['w1']);
  assert.equal(await scalar(db, 'SELECT public.transcription_call_save($1, $2)', [k2.id, '']), false);
  assert.deepEqual({ ...(await row(db, 'SELECT status, last_error FROM app_telephony_transcription_queue WHERE id = $1', [k2.id])) }, { status: 'skipped', last_error: 'nothing said' });
  const k3 = await scalar(db, 'SELECT public.transcription_call_claim_next($1)', ['w1']);
  await db.query("SELECT public.transcription_call_fail($1, 'download failed', 'retry')", [k3.id]);
  assert.equal(await scalar(db, 'SELECT status FROM app_telephony_transcription_queue WHERE id = $1', [k3.id]), 'queued');
  assert.equal(await scalar(db, 'SELECT public.transcription_call_claim_next($1)', ['w1']), null, 'a failed try waits before the next');
  await db.query("UPDATE app_telephony_transcription_queue SET updated_at = now() - interval '3 minutes' WHERE id = $1", [k3.id]);
  const k3b = await scalar(db, 'SELECT public.transcription_call_claim_next($1)', ['w1']);
  assert.equal(k3b.id, k3.id);
  assert.equal(k3b.attempts, 2);
  await db.query("SELECT public.transcription_call_fail($1, 'not offered', 'final')", [k3.id]);
  assert.equal(await scalar(db, 'SELECT status FROM app_telephony_transcription_queue WHERE id = $1', [k3.id]), 'failed');

  // The switch off: the lane claims nothing and nothing is due.
  await db.exec("UPDATE app_transcription_settings SET is_enabled = false");
  await db.exec("INSERT INTO chat_messages(id) VALUES ('m7'); INSERT INTO app_transcription_jobs(message_id, storage_bucket, storage_path) VALUES ('m7', 'b', 'p')");
  assert.equal(await scalar(db, 'SELECT public.transcription_claim_next($1)', ['w1']), null);
  assert.equal(await scalar(db, 'SELECT app_private.transcription_due()'), false);
  // ... calls included (RV-1): a queued recording waits for the switch.
  const callD = '00000000-0000-4000-8000-00000000000d';
  await db.query(`INSERT INTO app_telephony_transcription_queue(call_id, storage_bucket, storage_path) VALUES ($1, 'call-recordings', 'd.mp3')`, [callD]);
  assert.equal(await scalar(db, 'SELECT public.transcription_call_claim_next($1)', ['w1']), null, 'switched off: no call is claimed');
  assert.equal(await scalar(db, 'SELECT status FROM app_telephony_transcription_queue WHERE call_id = $1', [callD]), 'queued');
  await db.exec("UPDATE app_transcription_settings SET is_enabled = true");
  assert.equal((await scalar(db, 'SELECT public.transcription_call_claim_next($1)', ['w1'])).call_id, callD, 'switched on: it is');
  await db.exec("UPDATE app_transcription_settings SET is_enabled = false");

  // The client summary reads a voice note's transcript.
  await db.exec("DELETE FROM chat_messages; INSERT INTO chat_messages(id, body, transcript) VALUES ('v1', NULL, 'أبغى شقة ثلاث غرف'), ('t1', 'مرحبا', NULL), ('e1', NULL, NULL)");
  const facts = await scalar(db, 'SELECT public.app_client_summary_facts(gen_random_uuid(), NULL)');
  assert.deepEqual(facts.whatsapp.map((m) => m.text).sort(), ['أبغى شقة ثلاث غرف', 'مرحبا'].sort());

  // Only the service role may call the lane's functions.
  for (const fn of ['transcription_open()', 'transcription_enqueue_message(text,text,text,text)', 'transcription_claim_next(text)', 'transcription_save(uuid,text,text)', 'transcription_call_save(uuid,text)']) {
    assert.equal(await scalar(db, `SELECT has_function_privilege('authenticated', 'public.${fn}', 'EXECUTE')`), false, fn);
    assert.equal(await scalar(db, `SELECT has_function_privilege('service_role', 'public.${fn}', 'EXECUTE')`), true, fn);
  }
  assert.equal(await scalar(db, "SELECT has_table_privilege('authenticated', 'public.app_transcription_jobs', 'SELECT')"), false);
} finally { await db.close(); }

console.log('transcription database: ok');

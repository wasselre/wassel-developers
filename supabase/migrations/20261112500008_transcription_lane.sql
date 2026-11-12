-- AI-22: the AI worker's transcription lane (worker/src/transcription, config/transcription.json).
-- A customer's WhatsApp voice note, and a call recording that came without the calling provider's
-- transcript, become text with fal wizper (feature 'transcription', priced by the existing wizper
-- per-minute entry of the price book). Nothing here talks to a provider.
-- * public.app_transcription_settings: the company's switch (is_enabled, off). The fleet turns it on
--   together with the lane's capability file; while it is off nothing is queued and nothing wakes.
-- * public.app_transcription_jobs: one job per voice note (message id), service role only. A voice
--   note's transcript follows its chat: it is saved on the message (chat_messages.transcript), which
--   people read under the chat's own row security (Sales conversations.view). No new permission.
-- * public.transcription_enqueue_message(): called by the inbound handler once the voice note's bytes
--   are kept in storage. It refuses (and queues nothing) while the switch is off or the plan does not
--   offer 'transcription' (app_private.ai_feature_in_plan, 20261112500002).
-- * Claim, save, fail and watchdog functions for the lane, service role only. A transcript never
--   overwrites one the message already has: transcription_save writes only into an empty transcript,
--   and the trigger chat_messages_keep_transcript keeps any existing transcript against every writer
--   (the file-AI rule). "Nothing said" is saved as empty with status 'none', never invented.
-- * Calls: the calling session's queue (public.app_telephony_transcription_queue and its writer
--   app_private.telephony_transcript_save, 20261112200300) is drained by the same lane through the
--   transcription_call_* wrappers. Their row exists only when the company's calls.own_transcription
--   setting is on and the call has no provider transcript; when the provider sent one it is used.
--   Every wrapper is a quiet no-op while that migration is absent.
-- * The AI worker's wake (20261112500006) learns about later lanes through a small registry,
--   app_private.ai_worker_extra_lanes: ai_worker_due, ai_worker_due_since and
--   ai_worker_close_not_offered are redefined once here with 20261112500006's bodies plus a loop over
--   the registry. Later lanes (the brochures, 20261112500009) add one row and redefine nothing.
-- * The client summary's WhatsApp facts read a voice note's transcript when its body is empty. The
--   WhatsApp agent's context already does (20261006084410).
-- * The WhatsApp assistant answers what a voice note says: a turn claimed while the chat's newest
--   customer audio is still pending transcription waits 15 seconds at a time, at most 90 seconds from the
--   note's arrival (app_private.wa_agent_voice_wait_until, patched into app_private.wa_agent_claim), and
--   transcription_save / a final transcription_fail bring that queued turn forward at once
--   (app_private.transcription_wake_agent). Nothing else in the assistant changes.
-- * A voice note the plan does not offer keeps that reason on the message (transcript_status
--   'not_offered'), so the chat says "Not in your plan" rather than "Could not transcribe".
--   public.transcription_open() answers, without writing, whether the lane would take a note now.
-- Every table and function of another migration is looked up first (to_regclass, to_regprocedure)
-- and reached through dynamic SQL, so the chain replays on a blank database. Additive.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- the switch and the jobs
CREATE TABLE IF NOT EXISTS public.app_transcription_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  is_enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.app_transcription_settings(id) VALUES (true) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.app_transcription_settings ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.app_transcription_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL DEFAULT 'whatsapp_message' CHECK (source IN ('whatsapp_message')),
  message_id text NOT NULL UNIQUE,
  storage_bucket text NOT NULL,
  storage_path text NOT NULL,
  mime text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed', 'skipped')),
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3,
  not_before timestamptz NOT NULL DEFAULT now(),
  worker_id text,
  started_at timestamptz,
  heartbeat_at timestamptz,
  finished_at timestamptz,
  last_error text,
  error_kind text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS app_transcription_jobs_due ON public.app_transcription_jobs(not_before) WHERE status = 'queued';
ALTER TABLE public.app_transcription_jobs ENABLE ROW LEVEL SECURITY;

DO $grants$
BEGIN
  REVOKE ALL ON public.app_transcription_settings, public.app_transcription_jobs FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.app_transcription_settings, public.app_transcription_jobs FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.app_transcription_settings, public.app_transcription_jobs FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT ALL ON public.app_transcription_settings, public.app_transcription_jobs TO service_role;
  END IF;
END $grants$;

-- ---------------------------------------------------------------- a transcript is never overwritten
-- Any writer (this lane, the gateway's inbound media job, a person's tool) keeps a message's existing
-- transcript, its language and status. A deliberate cleanup sets `SET LOCAL app.transcript_rewrite = 'on'`.
CREATE OR REPLACE FUNCTION app_private.chat_messages_keep_transcript() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF coalesce(current_setting('app.transcript_rewrite', true), '') = 'on' THEN RETURN NEW; END IF;
  IF btrim(coalesce(OLD.transcript, '')) <> '' THEN
    NEW.transcript := OLD.transcript;
    NEW.transcript_lang := OLD.transcript_lang;
    NEW.transcript_status := OLD.transcript_status;
  END IF;
  RETURN NEW;
END $$;

DO $keep$
BEGIN
  IF to_regclass('public.chat_messages') IS NOT NULL
     AND (SELECT count(*) FROM pg_attribute WHERE attrelid = to_regclass('public.chat_messages')
           AND attname IN ('transcript', 'transcript_lang', 'transcript_status') AND NOT attisdropped) = 3 THEN
    DROP TRIGGER IF EXISTS chat_messages_keep_transcript ON public.chat_messages;
    CREATE TRIGGER chat_messages_keep_transcript BEFORE UPDATE OF transcript, transcript_lang, transcript_status ON public.chat_messages
      FOR EACH ROW EXECUTE FUNCTION app_private.chat_messages_keep_transcript();
  END IF;
END $keep$;

-- ---------------------------------------------------------------- the lane's functions
CREATE OR REPLACE FUNCTION app_private.transcription_switch_on() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT is_enabled FROM public.app_transcription_settings WHERE id), false)
$$;

-- Read only: 'open', 'switched_off' or 'not_offered'. The inbound handler asks first, so it fetches
-- nothing from Meta for a note that would not be transcribed.
CREATE OR REPLACE FUNCTION public.transcription_open() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ok boolean;
BEGIN
  IF NOT app_private.transcription_switch_on() THEN RETURN 'switched_off'; END IF;
  IF to_regprocedure('app_private.ai_feature_in_plan(text)') IS NOT NULL THEN
    EXECUTE 'SELECT app_private.ai_feature_in_plan($1)' INTO ok USING 'transcription';
    IF NOT coalesce(ok, false) THEN RETURN 'not_offered'; END IF;
  END IF;
  RETURN 'open';
END $$;

-- What became of the request: 'queued', 'exists' (already queued or done), 'has_transcript',
-- 'switched_off', 'not_offered', 'not_found'. Only 'queued' adds a job.
CREATE OR REPLACE FUNCTION public.transcription_enqueue_message(p_message_id text, p_bucket text, p_path text, p_mime text DEFAULT NULL) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE existing text; found_row boolean; ok boolean; n integer;
BEGIN
  IF nullif(btrim(p_message_id), '') IS NULL OR nullif(btrim(p_bucket), '') IS NULL OR nullif(btrim(p_path), '') IS NULL THEN
    RAISE EXCEPTION 'A message, a bucket and a path are required';
  END IF;
  IF NOT app_private.transcription_switch_on() THEN RETURN 'switched_off'; END IF;
  IF to_regprocedure('app_private.ai_feature_in_plan(text)') IS NOT NULL THEN
    EXECUTE 'SELECT app_private.ai_feature_in_plan($1)' INTO ok USING 'transcription';
    IF NOT coalesce(ok, false) THEN
      -- The message keeps why it has no transcript.
      IF to_regclass('public.chat_messages') IS NOT NULL THEN
        EXECUTE $q$UPDATE public.chat_messages SET transcript_status = 'not_offered'
                    WHERE id = $1 AND transcript_status IS NULL AND btrim(coalesce(transcript, '')) = ''$q$ USING p_message_id;
      END IF;
      RETURN 'not_offered';
    END IF;
  END IF;
  IF to_regclass('public.chat_messages') IS NOT NULL THEN
    EXECUTE 'SELECT true, transcript FROM public.chat_messages WHERE id = $1' INTO found_row, existing USING p_message_id;
    IF NOT coalesce(found_row, false) THEN RETURN 'not_found'; END IF;
    IF btrim(coalesce(existing, '')) <> '' THEN RETURN 'has_transcript'; END IF;
  END IF;
  INSERT INTO public.app_transcription_jobs(message_id, storage_bucket, storage_path, mime)
  VALUES (p_message_id, p_bucket, p_path, p_mime) ON CONFLICT (message_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN 'exists'; END IF;
  IF to_regclass('public.chat_messages') IS NOT NULL THEN
    EXECUTE $q$UPDATE public.chat_messages SET transcript_status = 'pending' WHERE id = $1 AND (transcript_status IS NULL OR transcript_status = 'not_offered')$q$ USING p_message_id;
  END IF;
  RETURN 'queued';
END $$;

-- The next due voice note, or NULL. A note that got a transcript meanwhile is skipped, not run.
CREATE OR REPLACE FUNCTION public.transcription_claim_next(p_worker text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE j public.app_transcription_jobs; existing text;
BEGIN
  IF NOT app_private.transcription_switch_on() THEN RETURN NULL; END IF;
  LOOP
    SELECT * INTO j FROM public.app_transcription_jobs WHERE status = 'queued' AND not_before <= now()
     ORDER BY not_before, created_at LIMIT 1 FOR UPDATE SKIP LOCKED;
    IF j.id IS NULL THEN RETURN NULL; END IF;
    existing := NULL;
    IF to_regclass('public.chat_messages') IS NOT NULL THEN
      EXECUTE 'SELECT transcript FROM public.chat_messages WHERE id = $1' INTO existing USING j.message_id;
    END IF;
    IF btrim(coalesce(existing, '')) = '' THEN EXIT; END IF;
    UPDATE public.app_transcription_jobs SET status = 'skipped', last_error = 'The message already has a transcript',
      finished_at = now(), updated_at = now() WHERE id = j.id;
    j := NULL;
  END LOOP;
  UPDATE public.app_transcription_jobs SET status = 'running', attempts = attempts + 1, worker_id = p_worker,
    started_at = now(), heartbeat_at = now(), updated_at = now() WHERE id = j.id RETURNING * INTO j;
  RETURN jsonb_build_object('kind', 'message', 'id', j.id, 'message_id', j.message_id, 'bucket', j.storage_bucket,
    'path', j.storage_path, 'mime', j.mime, 'attempts', j.attempts);
END $$;

-- The WhatsApp assistant's turn for this note's chat, held back while the note was being transcribed,
-- runs now. Never fails the caller: a database without the assistant (or a stand-in without its
-- columns) is left alone.
CREATE OR REPLACE FUNCTION app_private.transcription_wake_agent(p_message text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF to_regclass('public.app_wa_agent_jobs') IS NULL OR to_regclass('public.chat_messages') IS NULL THEN RETURN; END IF;
  EXECUTE $q$UPDATE public.app_wa_agent_jobs q SET run_after = now()
               FROM public.chat_messages m
              WHERE m.id = $1 AND q.session = m.device_id AND q.chat_wid = m.chat_wid AND q.status = 'queued' AND q.run_after > now()$q$
    USING p_message;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'transcription_wake_agent(%): %', p_message, SQLERRM;
END $$;

-- Saves the text on the message only when it has none yet. Empty text is "nothing said": status
-- 'none', no transcript. True when this call wrote the transcript.
CREATE OR REPLACE FUNCTION public.transcription_save(p_job uuid, p_text text, p_lang text DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE j public.app_transcription_jobs; t text := nullif(btrim(coalesce(p_text, '')), ''); n integer := 0;
BEGIN
  SELECT * INTO j FROM public.app_transcription_jobs WHERE id = p_job FOR UPDATE;
  IF j.id IS NULL THEN RAISE EXCEPTION 'Transcription job not found'; END IF;
  IF j.status IN ('done', 'skipped', 'failed') THEN RETURN false; END IF;
  IF to_regclass('public.chat_messages') IS NOT NULL THEN
    IF t IS NULL THEN
      EXECUTE $q$UPDATE public.chat_messages SET transcript_status = 'none', transcript_lang = 'none'
                  WHERE id = $1 AND btrim(coalesce(transcript, '')) = ''$q$ USING j.message_id;
    ELSE
      EXECUTE $q$UPDATE public.chat_messages SET transcript = $2, transcript_lang = $3, transcript_status = 'done'
                  WHERE id = $1 AND btrim(coalesce(transcript, '')) = ''$q$ USING j.message_id, t, nullif(btrim(coalesce(p_lang, '')), '');
      GET DIAGNOSTICS n = ROW_COUNT;
    END IF;
  END IF;
  UPDATE public.app_transcription_jobs SET status = CASE WHEN t IS NOT NULL AND n = 0 THEN 'skipped' ELSE 'done' END,
    last_error = CASE WHEN t IS NOT NULL AND n = 0 THEN 'The message already has a transcript' END,
    finished_at = now(), updated_at = now() WHERE id = j.id;
  PERFORM app_private.transcription_wake_agent(j.message_id);
  RETURN n > 0;
END $$;

-- p_mode: 'retry' (back in the queue with a growing wait until max_attempts, then failed), 'wait'
-- (the AI budget is closed: back in the queue until p_until or 15 minutes, the attempt given back),
-- 'final' (never retried: error_kind says why, for example feature_not_offered).
CREATE OR REPLACE FUNCTION public.transcription_fail(p_job uuid, p_error text, p_mode text DEFAULT 'retry', p_kind text DEFAULT NULL, p_until timestamptz DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE j public.app_transcription_jobs; final boolean;
BEGIN
  IF p_mode NOT IN ('retry', 'wait', 'final') THEN RAISE EXCEPTION 'Unknown failure mode %', p_mode; END IF;
  SELECT * INTO j FROM public.app_transcription_jobs WHERE id = p_job FOR UPDATE;
  IF j.id IS NULL OR j.status IN ('done', 'skipped', 'failed') THEN RETURN; END IF;
  IF p_mode = 'wait' THEN
    UPDATE public.app_transcription_jobs SET status = 'queued', attempts = greatest(0, attempts - 1), worker_id = NULL,
      not_before = greatest(now() + interval '1 minute', coalesce(p_until, now() + interval '15 minutes')),
      last_error = left(p_error, 500), error_kind = p_kind, updated_at = now() WHERE id = j.id;
    RETURN;
  END IF;
  final := p_mode = 'final' OR j.attempts >= j.max_attempts;
  UPDATE public.app_transcription_jobs SET status = CASE WHEN final THEN 'failed' ELSE 'queued' END, worker_id = NULL,
    not_before = CASE WHEN final THEN not_before ELSE now() + make_interval(mins => 2 * greatest(1, j.attempts)) END,
    finished_at = CASE WHEN final THEN now() END, last_error = left(p_error, 500), error_kind = p_kind, updated_at = now()
   WHERE id = j.id;
  IF final AND to_regclass('public.chat_messages') IS NOT NULL THEN
    -- Outside the plan the message says so; any other end is a failure.
    EXECUTE $q$UPDATE public.chat_messages SET transcript_status = $2 WHERE id = $1 AND transcript_status = 'pending'$q$
      USING j.message_id, CASE WHEN p_kind = 'feature_not_offered' THEN 'not_offered' ELSE 'failed' END;
  END IF;
  IF final THEN PERFORM app_private.transcription_wake_agent(j.message_id); END IF;
END $$;

-- A running job goes on living while the worker is busy with it.
CREATE OR REPLACE FUNCTION public.transcription_heartbeat(p_job uuid) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.app_transcription_jobs SET heartbeat_at = now(), updated_at = now() WHERE id = p_job AND status = 'running'
$$;

-- ---------------------------------------------------------------- calls (the calling session's queue)
-- Their row: status queued|working|done|failed|skipped, attempts, last_error, updated_at. A failed
-- try waits 2 minutes per attempt before the next claim (their table has no wait column).
CREATE OR REPLACE FUNCTION public.transcription_call_claim_next(p_worker text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE out jsonb;
BEGIN
  -- The company's switch, as for voice notes: while it is off no call is claimed.
  IF NOT app_private.transcription_switch_on() THEN RETURN NULL; END IF;
  IF to_regclass('public.app_telephony_transcription_queue') IS NULL THEN RETURN NULL; END IF;
  EXECUTE $q$UPDATE public.app_telephony_transcription_queue q SET status = 'working', attempts = q.attempts + 1, updated_at = now()
     WHERE q.id = (SELECT x.id FROM public.app_telephony_transcription_queue x
                    WHERE x.status = 'queued' AND x.updated_at <= now() - make_interval(mins => 2 * x.attempts)
                    ORDER BY x.created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING jsonb_build_object('kind', 'call', 'id', q.id, 'call_id', q.call_id, 'bucket', q.storage_bucket,
      'path', q.storage_path, 'attempts', q.attempts)$q$ INTO out;
  RETURN out;
END $$;

-- Empty text is "nothing said": the row is skipped with that reason and the call keeps no transcript.
-- Otherwise the calling session's own writer saves it (it never overwrites and marks the row done).
CREATE OR REPLACE FUNCTION public.transcription_call_save(p_queue_id uuid, p_text text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ok boolean;
BEGIN
  IF to_regclass('public.app_telephony_transcription_queue') IS NULL THEN RETURN false; END IF;
  IF nullif(btrim(coalesce(p_text, '')), '') IS NULL THEN
    EXECUTE $q$UPDATE public.app_telephony_transcription_queue SET status = 'skipped', last_error = 'nothing said', updated_at = now()
                WHERE id = $1 AND status = 'working'$q$ USING p_queue_id;
    RETURN false;
  END IF;
  IF to_regprocedure('app_private.telephony_transcript_save(uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'The calling transcript writer is missing';
  END IF;
  EXECUTE 'SELECT app_private.telephony_transcript_save($1, $2)' INTO ok USING p_queue_id, btrim(p_text);
  RETURN coalesce(ok, false);
END $$;

-- Same modes as transcription_fail. Three attempts, then failed. A budget wait gives the attempt back
-- and dates the row 13 minutes ahead, so the claim's 2-minutes-per-attempt wait holds it for about 15.
CREATE OR REPLACE FUNCTION public.transcription_call_fail(p_queue_id uuid, p_error text, p_mode text DEFAULT 'retry') RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF p_mode NOT IN ('retry', 'wait', 'final') THEN RAISE EXCEPTION 'Unknown failure mode %', p_mode; END IF;
  IF to_regclass('public.app_telephony_transcription_queue') IS NULL THEN RETURN; END IF;
  EXECUTE $q$UPDATE public.app_telephony_transcription_queue SET
      status = CASE WHEN $3 = 'final' OR ($3 = 'retry' AND attempts >= 3) THEN 'failed' ELSE 'queued' END,
      attempts = CASE WHEN $3 = 'wait' THEN greatest(0, attempts - 1) ELSE attempts END,
      last_error = left($2, 500),
      updated_at = CASE WHEN $3 = 'wait' THEN now() + interval '13 minutes' ELSE now() END
    WHERE id = $1 AND status = 'working'$q$ USING p_queue_id, p_error, p_mode;
END $$;

-- Work left running by a machine that stopped goes back to the queue (or fails at its last attempt).
CREATE OR REPLACE FUNCTION public.transcription_watchdog() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE n integer := 0; k integer; jid uuid;
BEGIN
  FOR jid IN SELECT id FROM public.app_transcription_jobs WHERE status = 'running' AND heartbeat_at < now() - interval '15 minutes' LOOP
    PERFORM public.transcription_fail(jid, 'The worker stopped while transcribing', 'retry', 'watchdog');
    n := n + 1;
  END LOOP;
  IF to_regclass('public.app_telephony_transcription_queue') IS NOT NULL THEN
    EXECUTE $q$UPDATE public.app_telephony_transcription_queue SET status = CASE WHEN attempts >= 3 THEN 'failed' ELSE 'queued' END,
        last_error = 'The worker stopped while transcribing', updated_at = now()
      WHERE status = 'working' AND updated_at < now() - interval '15 minutes'$q$;
    GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  END IF;
  RETURN n;
END $$;

-- ---------------------------------------------------------------- the AI worker's wake learns later lanes
-- One row per later lane: its feature and three functions of no arguments, by name. due() says whether
-- work its claim would take is due (switch on included); since() the oldest moment it has waited;
-- close() closes queued work and returns how many (called only when the plan says no).
CREATE TABLE IF NOT EXISTS app_private.ai_worker_extra_lanes (
  key text PRIMARY KEY,
  feature text NOT NULL,
  due_fn text NOT NULL,
  since_fn text NOT NULL,
  close_fn text
);
REVOKE ALL ON TABLE app_private.ai_worker_extra_lanes FROM PUBLIC;

CREATE OR REPLACE FUNCTION app_private.ai_worker_extra_due() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l app_private.ai_worker_extra_lanes; due boolean;
BEGIN
  FOR l IN SELECT * FROM app_private.ai_worker_extra_lanes ORDER BY key LOOP
    BEGIN
      IF to_regprocedure(l.due_fn || '()') IS NULL THEN CONTINUE; END IF;
      EXECUTE format('SELECT %s()', l.due_fn) INTO due;
      IF coalesce(due, false) AND app_private.ai_worker_feature_open(l.feature) THEN RETURN true; END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'ai_worker_extra_due(%): % (counted as not due)', l.key, SQLERRM;
    END;
  END LOOP;
  RETURN false;
END $$;

CREATE OR REPLACE FUNCTION app_private.ai_worker_extra_due_since() RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l app_private.ai_worker_extra_lanes; t timestamptz; since timestamptz;
BEGIN
  FOR l IN SELECT * FROM app_private.ai_worker_extra_lanes ORDER BY key LOOP
    BEGIN
      IF to_regprocedure(l.since_fn || '()') IS NULL OR NOT app_private.ai_worker_feature_open(l.feature) THEN CONTINUE; END IF;
      EXECUTE format('SELECT %s()', l.since_fn) INTO t;
      since := least(since, t);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'ai_worker_extra_due_since(%): %', l.key, SQLERRM;
    END;
  END LOOP;
  RETURN since;
END $$;

CREATE OR REPLACE FUNCTION app_private.ai_worker_extra_close_not_offered() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l app_private.ai_worker_extra_lanes; k integer; n integer := 0;
BEGIN
  FOR l IN SELECT * FROM app_private.ai_worker_extra_lanes WHERE close_fn IS NOT NULL ORDER BY key LOOP
    BEGIN
      IF to_regprocedure(l.close_fn || '()') IS NULL OR app_private.ai_worker_plan_offers(l.feature) IS NOT FALSE THEN CONTINUE; END IF;
      EXECUTE format('SELECT %s()', l.close_fn) INTO k;
      n := n + coalesce(k, 0);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'ai_worker_extra_close_not_offered(%): %', l.key, SQLERRM;
    END;
  END LOOP;
  RETURN n;
END $$;

-- The transcription lane's three functions.
CREATE OR REPLACE FUNCTION app_private.transcription_due() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE due boolean := false;
BEGIN
  IF NOT app_private.transcription_switch_on() THEN RETURN false; END IF;
  SELECT EXISTS (SELECT 1 FROM public.app_transcription_jobs
                  WHERE (status = 'queued' AND not_before <= now()) OR (status = 'running' AND heartbeat_at < now() - interval '15 minutes')) INTO due;
  IF due THEN RETURN true; END IF;
  IF to_regclass('public.app_telephony_transcription_queue') IS NOT NULL THEN
    EXECUTE $q$SELECT EXISTS (SELECT 1 FROM public.app_telephony_transcription_queue
                 WHERE (status = 'queued' AND updated_at <= now() - make_interval(mins => 2 * attempts))
                    OR (status = 'working' AND updated_at < now() - interval '15 minutes'))$q$ INTO due;
  END IF;
  RETURN coalesce(due, false);
END $$;

CREATE OR REPLACE FUNCTION app_private.transcription_due_since() RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE since timestamptz; t timestamptz;
BEGIN
  IF NOT app_private.transcription_switch_on() THEN RETURN NULL; END IF;
  SELECT min(CASE WHEN status = 'queued' THEN not_before ELSE heartbeat_at + interval '15 minutes' END) INTO since
    FROM public.app_transcription_jobs
   WHERE (status = 'queued' AND not_before <= now()) OR (status = 'running' AND heartbeat_at < now() - interval '15 minutes');
  IF to_regclass('public.app_telephony_transcription_queue') IS NOT NULL THEN
    EXECUTE $q$SELECT min(CASE WHEN status = 'queued' THEN updated_at + make_interval(mins => 2 * attempts) ELSE updated_at + interval '15 minutes' END)
      FROM public.app_telephony_transcription_queue
     WHERE (status = 'queued' AND updated_at <= now() - make_interval(mins => 2 * attempts))
        OR (status = 'working' AND updated_at < now() - interval '15 minutes')$q$ INTO t;
    since := least(since, t);
  END IF;
  RETURN since;
END $$;

-- Queued voice notes and calls the plan no longer offers are closed, never left waiting.
CREATE OR REPLACE FUNCTION app_private.transcription_close_not_offered() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE n integer := 0; k integer; jid uuid;
  msg constant text := 'Audio transcription is not in your plan. / تحويل الصوت إلى نص ليس ضمن باقتك.';
BEGIN
  FOR jid IN SELECT id FROM public.app_transcription_jobs WHERE status = 'queued' LOOP
    PERFORM public.transcription_fail(jid, msg, 'final', 'feature_not_offered');
    n := n + 1;
  END LOOP;
  IF to_regclass('public.app_telephony_transcription_queue') IS NOT NULL THEN
    EXECUTE $q$UPDATE public.app_telephony_transcription_queue SET status = 'skipped', last_error = $1, updated_at = now()
                WHERE status = 'queued'$q$ USING msg;
    GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  END IF;
  RETURN n;
END $$;

INSERT INTO app_private.ai_worker_extra_lanes(key, feature, due_fn, since_fn, close_fn)
VALUES ('transcription', 'transcription', 'app_private.transcription_due', 'app_private.transcription_due_since', 'app_private.transcription_close_not_offered')
ON CONFLICT (key) DO UPDATE SET feature = EXCLUDED.feature, due_fn = EXCLUDED.due_fn, since_fn = EXCLUDED.since_fn, close_fn = EXCLUDED.close_fn;

-- 20261112500006's bodies with the registry added at the end. Only replaced while that migration's
-- functions exist, so a database without the wake gets none of it.
DO $wake$
BEGIN
  IF to_regprocedure('app_private.ai_worker_due()') IS NULL THEN RETURN; END IF;

  EXECUTE $fn$
CREATE OR REPLACE FUNCTION app_private.ai_worker_due() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE due boolean;
BEGIN
  IF to_regclass('public.file_enrichment_jobs') IS NOT NULL AND to_regclass('public.file_enrichment_settings') IS NOT NULL THEN
    EXECUTE $q$SELECT EXISTS (SELECT 1 FROM public.file_enrichment_settings WHERE id AND is_enabled)
      AND EXISTS (SELECT 1 FROM public.file_enrichment_jobs j
                   WHERE (j.status = 'queued' AND (to_jsonb(j)->>'not_before' IS NULL OR (to_jsonb(j)->>'not_before')::timestamptz <= now()))
                      OR (j.status = 'running' AND j.started_at < now() - interval '30 minutes'))$q$ INTO due;
    IF due AND app_private.ai_worker_feature_open('file_tagging') THEN RETURN true; END IF;
  END IF;
  IF to_regclass('public.mos_design_jobs') IS NOT NULL AND to_regclass('public.mos_design_settings') IS NOT NULL THEN
    EXECUTE $q$SELECT EXISTS (SELECT 1 FROM public.mos_design_settings WHERE id AND is_enabled)
      AND EXISTS (SELECT 1 FROM public.mos_design_jobs
                   WHERE kind = ANY (ARRAY['design_read', 'design_build', 'design_samples', 'design_make'])
                     AND ((status = 'queued' AND run_after <= now()) OR (status = 'running' AND heartbeat_at < now() - interval '10 minutes')))$q$ INTO due;
    IF due AND app_private.ai_worker_feature_open('image_design') THEN RETURN true; END IF;
  END IF;
  IF to_regclass('public.mos_writing_jobs') IS NOT NULL AND to_regclass('public.mos_writing_settings') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.mos_writing_jobs') AND attname = 'lane' AND NOT attisdropped) THEN
    EXECUTE $q$SELECT EXISTS (SELECT 1 FROM public.mos_writing_settings WHERE id AND is_enabled)
      AND EXISTS (SELECT 1 FROM public.mos_writing_jobs
                   WHERE lane = 'worker' AND ((status = 'queued' AND run_after <= now()) OR (status = 'running' AND heartbeat_at < now() - interval '10 minutes')))$q$ INTO due;
    IF due AND app_private.ai_worker_feature_open('studio_writer') THEN RETURN true; END IF;
  END IF;
  RETURN app_private.ai_worker_extra_due();
END $$;
$fn$;

  EXECUTE $fn$
CREATE OR REPLACE FUNCTION app_private.ai_worker_due_since() RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE since timestamptz; t timestamptz;
BEGIN
  IF to_regclass('public.file_enrichment_jobs') IS NOT NULL AND to_regclass('public.file_enrichment_settings') IS NOT NULL
     AND app_private.ai_worker_feature_open('file_tagging') THEN
    EXECUTE $q$SELECT min(CASE WHEN j.status = 'queued' THEN coalesce((to_jsonb(j)->>'not_before')::timestamptz, j.created_at) ELSE j.started_at + interval '30 minutes' END)
      FROM public.file_enrichment_jobs j
     WHERE EXISTS (SELECT 1 FROM public.file_enrichment_settings WHERE id AND is_enabled)
       AND ((j.status = 'queued' AND (to_jsonb(j)->>'not_before' IS NULL OR (to_jsonb(j)->>'not_before')::timestamptz <= now()))
         OR (j.status = 'running' AND j.started_at < now() - interval '30 minutes'))$q$ INTO t;
    since := least(since, t);
  END IF;
  IF to_regclass('public.mos_design_jobs') IS NOT NULL AND to_regclass('public.mos_design_settings') IS NOT NULL
     AND app_private.ai_worker_feature_open('image_design') THEN
    EXECUTE $q$SELECT min(CASE WHEN status = 'queued' THEN run_after ELSE heartbeat_at + interval '10 minutes' END) FROM public.mos_design_jobs
     WHERE EXISTS (SELECT 1 FROM public.mos_design_settings WHERE id AND is_enabled)
       AND kind = ANY (ARRAY['design_read', 'design_build', 'design_samples', 'design_make'])
       AND ((status = 'queued' AND run_after <= now()) OR (status = 'running' AND heartbeat_at < now() - interval '10 minutes'))$q$ INTO t;
    since := least(since, t);
  END IF;
  IF to_regclass('public.mos_writing_jobs') IS NOT NULL AND to_regclass('public.mos_writing_settings') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.mos_writing_jobs') AND attname = 'lane' AND NOT attisdropped)
     AND app_private.ai_worker_feature_open('studio_writer') THEN
    EXECUTE $q$SELECT min(CASE WHEN status = 'queued' THEN run_after ELSE heartbeat_at + interval '10 minutes' END) FROM public.mos_writing_jobs
     WHERE EXISTS (SELECT 1 FROM public.mos_writing_settings WHERE id AND is_enabled)
       AND lane = 'worker' AND ((status = 'queued' AND run_after <= now()) OR (status = 'running' AND heartbeat_at < now() - interval '10 minutes'))$q$ INTO t;
    since := least(since, t);
  END IF;
  RETURN least(since, app_private.ai_worker_extra_due_since());
END $$;
$fn$;

  EXECUTE $fn$
CREATE OR REPLACE FUNCTION app_private.ai_worker_close_not_offered() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE n integer := 0; k integer; jid uuid;
  file_msg constant text := 'File reading is not in your plan. Ask Wassel. / قراءة الملفات ليست ضمن باقتك. تواصل مع وصل.';
  design_msg constant text := 'Image design is not in your plan. Ask Wassel. / تصميم الصور ليس ضمن باقتك. تواصل مع وصل.';
BEGIN
  IF to_regclass('public.file_enrichment_jobs') IS NOT NULL AND app_private.ai_worker_plan_offers('file_tagging') IS FALSE THEN
    IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.file_enrichment_jobs') AND attname = 'error_kind' AND NOT attisdropped) THEN
      EXECUTE $q$UPDATE public.file_enrichment_jobs SET status = 'failed', finished_at = now(), error = $1, error_kind = 'feature_not_offered'
                  WHERE status = 'queued'$q$ USING file_msg;
    ELSE
      EXECUTE $q$UPDATE public.file_enrichment_jobs SET status = 'failed', finished_at = now(), error = $1 WHERE status = 'queued'$q$ USING file_msg;
    END IF;
    GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  END IF;
  IF to_regclass('public.mos_design_jobs') IS NOT NULL AND app_private.ai_worker_plan_offers('image_design') IS FALSE THEN
    FOR jid IN EXECUTE $q$UPDATE public.mos_design_jobs SET status = 'failed', stage = NULL, error = $1, error_kind = 'feature_not_offered',
                           finished_at = now(), updated_at = now() WHERE status = 'queued' RETURNING id$q$ USING design_msg LOOP
      n := n + 1;
      IF to_regprocedure('app_private.design_job_gave_up(public.mos_design_jobs,text)') IS NOT NULL THEN
        EXECUTE 'SELECT app_private.design_job_gave_up(j, $1) FROM public.mos_design_jobs j WHERE j.id = $2' USING design_msg, jid;
      END IF;
    END LOOP;
  END IF;
  RETURN n + app_private.ai_worker_extra_close_not_offered();
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'ai_worker_close_not_offered: %', SQLERRM;
  RETURN 0;
END $$;
$fn$;
END $wake$;

-- A statement that queued a voice note wakes the worker once (20261112500006's trigger function).
DO $trigger$
BEGIN
  IF to_regprocedure('app_private.tg_ai_worker_wake()') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS ai_worker_wake ON public.app_transcription_jobs;
    CREATE TRIGGER ai_worker_wake AFTER INSERT ON public.app_transcription_jobs REFERENCING NEW TABLE AS new_rows
      FOR EACH STATEMENT EXECUTE FUNCTION app_private.tg_ai_worker_wake();
  END IF;
END $trigger$;

-- ---------------------------------------------------------------- the client summary reads voice notes
-- 20261018230000's WhatsApp facts, with a voice note's transcript standing in for an empty body. Only
-- when the function still has that text; otherwise it is left as it is, with a notice.
DO $summary$
DECLARE def text; patched text;
BEGIN
  IF to_regprocedure('public.app_client_summary_facts(uuid,timestamptz)') IS NULL THEN RETURN; END IF;
  def := pg_get_functiondef('public.app_client_summary_facts(uuid,timestamptz)'::regprocedure);
  patched := replace(replace(def,
    $a$'text', left(m.body, 700)) AS x$a$,
    $b$'text', left(coalesce(nullif(m.body, ''), nullif(m.transcript, '')), 700)) AS x$b$),
    $a$AND nullif(m.body, '') IS NOT NULL AND m.date > (SELECT t FROM since)$a$,
    $b$AND coalesce(nullif(m.body, ''), nullif(m.transcript, '')) IS NOT NULL AND m.date > (SELECT t FROM since)$b$);
  IF patched = def THEN
    RAISE NOTICE 'app_client_summary_facts: the WhatsApp block was not found; left unchanged';
  ELSE
    EXECUTE patched;
  END IF;
END $summary$;

-- ---------------------------------------------------------------- the assistant waits for a voice note
-- When the chat's newest customer audio is still being transcribed (status 'pending', no text yet) and
-- arrived less than 90 seconds ago, the moment the assistant may answer: 90 seconds after it arrived.
-- NULL otherwise. Read by app_private.wa_agent_claim below.
CREATE OR REPLACE FUNCTION app_private.wa_agent_voice_wait_until(p_session text, p_chat text) RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m record;
BEGIN
  SELECT transcript, transcript_status, created_at INTO m FROM public.chat_messages
   WHERE device_id = p_session AND chat_wid = p_chat AND flow = 'in' AND kind = 'audio'
   ORDER BY date DESC, created_at DESC LIMIT 1;
  IF m.created_at IS NULL OR m.transcript_status IS DISTINCT FROM 'pending' OR btrim(coalesce(m.transcript, '')) <> '' THEN RETURN NULL; END IF;
  IF m.created_at <= now() - interval '90 seconds' THEN RETURN NULL; END IF;
  RETURN m.created_at + interval '90 seconds';
END $$;

-- The claim first moves such turns 15 seconds on (never past the 90), then claims as before. Only while
-- the claim still has the text this was written against; patched once.
DO $agent$
DECLARE def text;
  anchor constant text := $a$ UPDATE public.app_wa_agent_jobs SET status='failed' WHERE status='running' AND lease_until<now();$a$;
BEGIN
  IF to_regprocedure('app_private.wa_agent_claim()') IS NULL OR to_regclass('public.chat_messages') IS NULL THEN RETURN; END IF;
  def := pg_get_functiondef('app_private.wa_agent_claim()'::regprocedure);
  IF position('wa_agent_voice_wait_until' IN def) > 0 THEN RETURN; END IF;
  IF position(anchor IN def) = 0 THEN
    RAISE NOTICE 'wa_agent_claim: the recovery line was not found; the assistant does not wait for voice notes';
    RETURN;
  END IF;
  EXECUTE replace(def, anchor, anchor || $b$
 -- A voice note still being transcribed: wait for its words, 15 seconds at a time, at most 90 (20261112500008).
 UPDATE public.app_wa_agent_jobs q SET run_after=least(now()+interval '15 seconds',app_private.wa_agent_voice_wait_until(q.session,q.chat_wid))
  WHERE q.status='queued' AND q.run_after<=now() AND app_private.wa_agent_voice_wait_until(q.session,q.chat_wid)>now();$b$);
END $agent$;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION app_private.chat_messages_keep_transcript(), app_private.transcription_switch_on(),
  public.transcription_enqueue_message(text,text,text,text), public.transcription_claim_next(text),
  public.transcription_save(uuid,text,text), public.transcription_fail(uuid,text,text,text,timestamptz),
  public.transcription_heartbeat(uuid), public.transcription_call_claim_next(text), public.transcription_call_save(uuid,text),
  public.transcription_call_fail(uuid,text,text), public.transcription_watchdog(),
  app_private.ai_worker_extra_due(), app_private.ai_worker_extra_due_since(), app_private.ai_worker_extra_close_not_offered(),
  app_private.transcription_due(), app_private.transcription_due_since(), app_private.transcription_close_not_offered(),
  public.transcription_open(), app_private.transcription_wake_agent(text), app_private.wa_agent_voice_wait_until(text,text) FROM PUBLIC;
DO $fgrants$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.transcription_open(), public.transcription_enqueue_message(text,text,text,text), public.transcription_claim_next(text),
        public.transcription_save(uuid,text,text), public.transcription_fail(uuid,text,text,text,timestamptz), public.transcription_heartbeat(uuid),
        public.transcription_call_claim_next(text), public.transcription_call_save(uuid,text), public.transcription_call_fail(uuid,text,text),
        public.transcription_watchdog() FROM %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.transcription_open(), public.transcription_enqueue_message(text,text,text,text), public.transcription_claim_next(text),
      public.transcription_save(uuid,text,text), public.transcription_fail(uuid,text,text,text,timestamptz), public.transcription_heartbeat(uuid),
      public.transcription_call_claim_next(text), public.transcription_call_save(uuid,text), public.transcription_call_fail(uuid,text,text),
      public.transcription_watchdog() TO service_role;
  END IF;
END $fgrants$;

NOTIFY pgrst, 'reload schema';
COMMIT;

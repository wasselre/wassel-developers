-- The WhatsApp assistant's rules, review round 1 (Sales V1 S4).
--
-- * Added words that match anywhere (opt-out phrases, broker, hand-over and topic words) need at
--   least three letters or two words: a short word would match inside other words, and an opt-out
--   is permanent on every line. The runtime also matches added words on whole words only.
-- * {{ company }} and {{ assistant }} are saved as {{company}} and {{assistant}}.
-- * One call saves the settings and the rules together (app_wa_agent_save_all), so a save never
--   lands half.
-- * The emergency stop tells the truth:
--   - a customer who writes while it is stopped is handed to their sales owner with the normal
--     hand-over task (counted in app_wa_agent_policy.stop_handovers), where the assistant would
--     have answered them;
--   - stopping cancels the prepared replies and the follow-up rounds they carried;
--   - starting again asks what to do with follow-up rounds that fell due while stopped:
--     send them now or drop them.
-- Backward compatible: new columns and functions, functions patched in place or replaced with a
-- default argument the running app does not send. No company data.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

ALTER TABLE public.app_wa_agent_policy ADD COLUMN IF NOT EXISTS stopped_at timestamptz;
ALTER TABLE public.app_wa_agent_policy ADD COLUMN IF NOT EXISTS stop_handovers integer NOT NULL DEFAULT 0;

-- ---------------------------------------------------------------- words that match anywhere
CREATE OR REPLACE FUNCTION app_private.wa_agent_phrase_ok(p text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
 SELECT char_length(regexp_replace(coalesce(p, ''), '[\sً-ْـ]', '', 'g')) >= 3 OR btrim(coalesce(p, '')) ~ '\S\s+\S'
$$;

CREATE OR REPLACE FUNCTION app_private.wa_agent_phrases_check(p_value jsonb, p_what text) RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, app_private AS $$
BEGIN
 IF p_value IS NULL OR jsonb_typeof(p_value) <> 'array' THEN RETURN; END IF;
 IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_value) x WHERE NOT app_private.wa_agent_phrase_ok(x)) THEN
  RAISE EXCEPTION '%: a word needs at least three letters, or two words', p_what USING ERRCODE = 'WS422';
 END IF;
END $$;

CREATE OR REPLACE FUNCTION app_private.wa_agent_rules_check(p jsonb) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, app_private AS $$
DECLARE o jsonb := app_private.wa_agent_rule_options(); r jsonb; k text; g jsonb; b jsonb; val jsonb;
BEGIN
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid rules' USING ERRCODE = 'WS422'; END IF;
 FOR k IN SELECT jsonb_object_keys(p) LOOP
  IF k NOT IN ('opt_out_phrases','opt_out_exact','rules','wait_seconds','visit_timezone') THEN RAISE EXCEPTION 'Only assistant rules can be saved: %', k USING ERRCODE = 'WS422'; END IF;
 END LOOP;
 PERFORM app_private.wa_agent_words_check(p->'opt_out_phrases', 'Opt-out words', 60);
 PERFORM app_private.wa_agent_phrases_check(p->'opt_out_phrases', 'Opt-out words');
 PERFORM app_private.wa_agent_words_check(p->'opt_out_exact', 'Opt-out words', 60);
 IF p ? 'wait_seconds' AND (jsonb_typeof(p->'wait_seconds') <> 'number' OR p->>'wait_seconds' !~ '^[0-9]+$' OR (p->>'wait_seconds')::integer NOT BETWEEN (o->>'wait_min')::integer AND (o->>'wait_max')::integer) THEN
  RAISE EXCEPTION 'The waiting time is 3 to 30 seconds' USING ERRCODE = 'WS422'; END IF;
 IF p ? 'visit_timezone' AND NOT (o->'timezones') ? coalesce(p->>'visit_timezone', '') THEN RAISE EXCEPTION 'Unknown time zone' USING ERRCODE = 'WS422'; END IF;
 r := coalesce(p->'rules', '{}'::jsonb);
 IF jsonb_typeof(r) <> 'object' THEN RAISE EXCEPTION 'Invalid rules' USING ERRCODE = 'WS422'; END IF;
 FOR k IN SELECT jsonb_object_keys(r) LOOP
  IF k NOT IN ('greeting','broker','signals','topics','lines') THEN RAISE EXCEPTION 'Unknown rule: %', k USING ERRCODE = 'WS422'; END IF;
 END LOOP;
 g := r->'greeting';
 IF g IS NOT NULL THEN
  IF jsonb_typeof(g) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(g) x WHERE x NOT IN ('enabled','words','reply_ar','reply_en'))
    OR (g ? 'enabled' AND jsonb_typeof(g->'enabled') <> 'boolean') THEN RAISE EXCEPTION 'Invalid greeting rule' USING ERRCODE = 'WS422'; END IF;
  PERFORM app_private.wa_agent_words_check(g->'words', 'Greeting words');
  PERFORM app_private.wa_agent_line_check(g->'reply_ar', 'The greeting reply');
  PERFORM app_private.wa_agent_line_check(g->'reply_en', 'The greeting reply');
 END IF;
 b := r->'broker';
 IF b IS NOT NULL THEN
  IF jsonb_typeof(b) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(b) x WHERE x NOT IN ('enabled','words'))
    OR (b ? 'enabled' AND jsonb_typeof(b->'enabled') <> 'boolean') THEN RAISE EXCEPTION 'Invalid broker rule' USING ERRCODE = 'WS422'; END IF;
  PERFORM app_private.wa_agent_words_check(b->'words', 'Broker words');
  PERFORM app_private.wa_agent_phrases_check(b->'words', 'Broker words');
 END IF;
 IF r ? 'signals' THEN
  IF jsonb_typeof(r->'signals') <> 'object' THEN RAISE EXCEPTION 'Invalid hand-over words' USING ERRCODE = 'WS422'; END IF;
  FOR k, val IN SELECT key, value FROM jsonb_each(r->'signals') LOOP
   IF NOT (o->'signals') ? k THEN RAISE EXCEPTION 'Unknown hand-over signal: %', k USING ERRCODE = 'WS422'; END IF;
   PERFORM app_private.wa_agent_words_check(val, 'Hand-over words');
   PERFORM app_private.wa_agent_phrases_check(val, 'Hand-over words');
  END LOOP;
 END IF;
 IF r ? 'topics' THEN
  IF jsonb_typeof(r->'topics') <> 'object' THEN RAISE EXCEPTION 'Invalid topic words' USING ERRCODE = 'WS422'; END IF;
  FOR k, val IN SELECT key, value FROM jsonb_each(r->'topics') LOOP
   IF NOT (app_private.wa_agent_options()->'topics') ? k THEN RAISE EXCEPTION 'Unknown refused topic: %', k USING ERRCODE = 'WS422'; END IF;
   PERFORM app_private.wa_agent_words_check(val, 'Topic words');
   PERFORM app_private.wa_agent_phrases_check(val, 'Topic words');
  END LOOP;
 END IF;
 IF r ? 'lines' THEN
  IF jsonb_typeof(r->'lines') <> 'object' THEN RAISE EXCEPTION 'Invalid fixed lines' USING ERRCODE = 'WS422'; END IF;
  FOR k, val IN SELECT key, value FROM jsonb_each(r->'lines') LOOP
   IF NOT (o->'lines') ? k THEN RAISE EXCEPTION 'Unknown fixed line: %', k USING ERRCODE = 'WS422'; END IF;
   PERFORM app_private.wa_agent_line_check(val, 'A fixed line');
  END LOOP;
 END IF;
END $$;

-- ---------------------------------------------------------------- placeholders as one spelling
CREATE OR REPLACE FUNCTION app_private.wa_agent_placeholders(p jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
 SELECT CASE WHEN p IS NULL THEN NULL ELSE regexp_replace(p::text, '\{\{\s*(company|assistant)\s*\}\}', '{{\1}}', 'g')::jsonb END
$$;

CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

SELECT pg_temp.fn_patch('app_private.wa_agent_rules_save(jsonb,jsonb,integer)',
  $p$ IF NOT app_private.has('sales', 'assistant.rules') THEN RAISE EXCEPTION 'Permission required: change the WhatsApp assistant''s rules' USING ERRCODE = '42501'; END IF;$p$,
  $p$ IF NOT app_private.has('sales', 'assistant.rules') THEN RAISE EXCEPTION 'Permission required: change the WhatsApp assistant''s rules' USING ERRCODE = '42501'; END IF;
 p_rules := app_private.wa_agent_placeholders(p_rules);
 p_followups := app_private.wa_agent_placeholders(p_followups);$p$);

-- ---------------------------------------------------------------- one save
CREATE OR REPLACE FUNCTION app_private.wa_agent_save_all(p_policy jsonb, p_projects jsonb, p_policy_version integer, p_rules jsonb, p_followups jsonb, p_rules_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
BEGIN
 -- One transaction: both parts are saved, or neither is.
 IF p_policy IS NOT NULL THEN PERFORM app_private.wa_agent_save(p_policy, coalesce(p_projects, '[]'::jsonb), p_policy_version); END IF;
 IF p_rules IS NOT NULL OR p_followups IS NOT NULL THEN PERFORM app_private.wa_agent_rules_save(coalesce(p_rules, '{}'::jsonb), p_followups, p_rules_version); END IF;
 RETURN app_private.wa_agent_settings();
END $$;
CREATE OR REPLACE FUNCTION public.app_wa_agent_save_all(p_policy jsonb, p_projects jsonb, p_policy_version integer, p_rules jsonb, p_followups jsonb, p_rules_version integer) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog, app_private AS $$ SELECT app_private.wa_agent_save_all(p_policy, p_projects, p_policy_version, p_rules, p_followups, p_rules_version) $$;

-- ---------------------------------------------------------------- the emergency stop
-- Follow-up rounds that fell due while the assistant was stopped and are still young enough to send.
CREATE OR REPLACE FUNCTION app_private.wa_agent_late_followups() RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
 SELECT count(*)::int FROM public.app_customer_outbox
  WHERE status = 'held_capability_off' AND kind = 'sequence_step' AND payload->>'sequence' = 'assistant_follow_up'
    AND scheduled_for <= now() AND scheduled_for > now() - interval '2 days'
$$;

-- A customer who writes while the assistant is stopped goes to their sales owner, as a hand-over
-- would, where the assistant would otherwise have answered them. Once per chat: the chat is then a person's.
CREATE OR REPLACE FUNCTION app_private.wa_agent_stop_handover(p_session text, p_chat text, p_client uuid, p_message text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
DECLARE p jsonb; c public.app_wa_agent_conversations; phone text; chat_phone text;
BEGIN
 SELECT config INTO p FROM public.app_wa_agent_policy WHERE id;
 SELECT * INTO c FROM public.app_wa_agent_conversations WHERE session = p_session AND chat_wid = p_chat;
 IF NOT FOUND OR c.status <> 'active' OR coalesce(p->>'mode', 'off') NOT IN ('test', 'on') THEN RETURN; END IF;
 IF p->>'mode' = 'test' THEN
  SELECT '+' || public.ksa_phone_canon(data->>'phone_number') INTO phone FROM public.records WHERE id = p_client;
  chat_phone := CASE WHEN p_chat ~ '^[0-9]{8,15}@c\.us$' THEN '+' || public.ksa_phone_canon(split_part(p_chat, '@', 1)) END;
  IF phone IS NULL OR chat_phone IS NULL OR NOT coalesce(p->'test_phones', '[]'::jsonb) ? phone OR NOT coalesce(p->'test_phones', '[]'::jsonb) ? chat_phone THEN RETURN; END IF;
 END IF;
 UPDATE public.app_wa_agent_conversations SET status = 'human', version = version + 1, updated_at = now() WHERE session = p_session AND chat_wid = p_chat;
 UPDATE public.app_wa_agent_policy SET stop_handovers = stop_handovers + 1 WHERE id;
 PERFORM app_private.wa_agent_handover(p_client, 'stop:' || p_message, 'emergency_stop', 'The customer wrote while the WhatsApp assistant was stopped. A person needs to answer.');
END $$;

SELECT pg_temp.fn_patch('app_private.wa_agent_enqueue(text,text)',
  $p$ IF why='human' THEN$p$,
  $p$ IF why='emergency_stop' THEN
  PERFORM app_private.wa_agent_stop_handover(p_session,m.chat_wid,cid,p_message);
 ELSIF why='human' THEN$p$);

DROP FUNCTION IF EXISTS public.app_wa_agent_emergency(boolean);
DROP FUNCTION IF EXISTS app_private.wa_agent_emergency(boolean);
CREATE OR REPLACE FUNCTION app_private.wa_agent_emergency(p_stop boolean, p_late_followups text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
DECLARE actor uuid := app_private.app_user_id(); was boolean; cancelled integer := 0; late integer := 0; dropped integer := 0;
BEGIN
 IF NOT app_private.has('sales', 'assistant.stop') THEN RAISE EXCEPTION 'Permission required: the WhatsApp assistant''s emergency stop' USING ERRCODE = '42501'; END IF;
 IF p_stop IS NULL THEN RAISE EXCEPTION 'Say stop or start' USING ERRCODE = 'WS422'; END IF;
 IF p_late_followups IS NOT NULL AND p_late_followups NOT IN ('send', 'drop') THEN RAISE EXCEPTION 'Late follow-ups are sent or dropped' USING ERRCODE = 'WS422'; END IF;
 SELECT runtime_enabled INTO was FROM public.app_wa_agent_policy WHERE id FOR UPDATE;
 IF p_stop THEN
  -- The follow-up rounds these replies carried end with them.
  UPDATE public.app_customer_outbox SET status = 'cancelled', cancelled_at = now(), cancel_reason = 'assistant_emergency_stop'
   WHERE status = 'queued' AND id::text IN (SELECT j.plan->>'customer_outbox_id' FROM public.app_wa_agent_outbox o JOIN public.app_wa_agent_jobs j ON j.id = o.job_id
     WHERE o.status = 'pending' AND j.plan ? 'customer_outbox_id');
  -- Prepared replies were written for the moment before the stop: they are not sent later.
  UPDATE public.app_wa_agent_outbox SET status = 'cancelled' WHERE status = 'pending';
  GET DIAGNOSTICS cancelled = ROW_COUNT;
  UPDATE public.app_wa_agent_policy SET runtime_enabled = false, stopped_at = CASE WHEN was THEN now() ELSE stopped_at END,
    stop_handovers = CASE WHEN was THEN 0 ELSE stop_handovers END WHERE id;
 ELSE
  late := app_private.wa_agent_late_followups();
  IF late > 0 AND p_late_followups IS NULL THEN RAISE EXCEPTION 'late_followups: say whether to send or drop % follow-ups that fell due while stopped', late USING ERRCODE = 'WS422'; END IF;
  IF p_late_followups = 'drop' THEN
   UPDATE public.app_customer_outbox SET status = 'cancelled', cancelled_at = now(), cancel_reason = 'assistant_stopped_late'
    WHERE status = 'held_capability_off' AND kind = 'sequence_step' AND payload->>'sequence' = 'assistant_follow_up' AND scheduled_for <= now();
   GET DIAGNOSTICS dropped = ROW_COUNT;
  END IF;
  UPDATE public.app_wa_agent_policy SET runtime_enabled = true WHERE id;
 END IF;
 INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
 VALUES (actor, app_private.workspace_of_kind('sales'), CASE WHEN p_stop THEN 'assistant_emergency_stop' ELSE 'assistant_emergency_start' END,
   jsonb_build_object('was_running', was, 'cancelled_replies', cancelled, 'late_followups', late, 'late_followups_choice', p_late_followups, 'dropped_followups', dropped));
 RETURN app_private.wa_agent_settings() || jsonb_build_object('cancelled_replies', cancelled, 'dropped_followups', dropped);
END $$;
CREATE OR REPLACE FUNCTION public.app_wa_agent_emergency(p_stop boolean, p_late_followups text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog, app_private AS $$ SELECT app_private.wa_agent_emergency(p_stop, p_late_followups) $$;

-- The screen reads when it stopped, who wrote meanwhile and what fell due.
SELECT pg_temp.fn_patch('app_private.wa_agent_settings()',
  $p$jsonb_build_object('version',version,'runtime_enabled',runtime_enabled)$p$,
  $p$jsonb_build_object('version',version,'runtime_enabled',runtime_enabled,'stopped_at',stopped_at,'stop_handovers',stop_handovers,'late_followups',app_private.wa_agent_late_followups())$p$);

-- ---------------------------------------------------------------- grants
DO $grants$
DECLARE f text;
BEGIN
 FOREACH f IN ARRAY ARRAY['app_private.wa_agent_phrase_ok(text)','app_private.wa_agent_phrases_check(jsonb,text)','app_private.wa_agent_placeholders(jsonb)',
  'app_private.wa_agent_save_all(jsonb,jsonb,integer,jsonb,jsonb,integer)','public.app_wa_agent_save_all(jsonb,jsonb,integer,jsonb,jsonb,integer)',
  'app_private.wa_agent_late_followups()','app_private.wa_agent_stop_handover(text,text,uuid,text)',
  'app_private.wa_agent_emergency(boolean,text)','public.app_wa_agent_emergency(boolean,text)'] LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',f);
 END LOOP;
 FOREACH f IN ARRAY ARRAY['app_private.wa_agent_save_all(jsonb,jsonb,integer,jsonb,jsonb,integer)','public.app_wa_agent_save_all(jsonb,jsonb,integer,jsonb,jsonb,integer)',
  'app_private.wa_agent_emergency(boolean,text)','public.app_wa_agent_emergency(boolean,text)'] LOOP
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated,service_role',f);
 END LOOP;
END $grants$;

NOTIFY pgrst, 'reload schema';
COMMIT;

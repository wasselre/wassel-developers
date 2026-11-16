-- The WhatsApp assistant's rules before the AI, editable per company (Sales V1 S4).
--
-- Settings → WhatsApp → «مساعد واتساب». Until someone edits them every rule keeps today's
-- behaviour: the row's defaults are today's values, and the runtime (src/lib/whatsappAgent/rules.ts)
-- reads a missing or empty value as the default.
--
-- * app_wa_agent_rule_settings, one row: the opt-out words (built-in words can never be removed, so the
--   list is never empty: constraint app_wa_agent_rules_opt_out_kept), the waiting time before a
--   reply, the visit time zone, and a checked jsonb for the bare greeting, broker detection, the
--   words each hand-over signal and refused topic adds, and the fixed lines.
-- * Follow-up wording stays where every sequence's wording lives, the sales catalogue's
--   assistant_follow_up steps; the rules save writes it there.
-- * The emergency stop is app_wa_agent_policy.runtime_enabled, which wa_agent_block already reads.
-- * Permissions: assistant.rules (change the rules) and assistant.stop (the emergency stop), new,
--   seeded to every role that holds assistant.manage, so no one's access changes. Reading stays
--   assistant.view.
-- * wa_agent_enqueue waits the company's waiting time (8 seconds by default, as before), still at
--   most 60 seconds after the first message of a burst.
-- * wa_agent_settings, wa_agent_turn_policy and wa_agent_try_claim also return the rules. These four
--   are patched in place, so the earlier patches to them (line down, waiting reasons) stay.
--
-- Backward compatible: new table, new keys, functions patched with the same signatures; an app
-- that does not know the rules ignores the extra keys. No company data.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('assistant.rules', 'sales', false, false, 'Change the WhatsApp assistant''s rules before the AI', 'تعديل قواعد مساعد واتساب قبل الذكاء الاصطناعي', 75),
  ('assistant.stop', 'sales', false, false, 'Use the WhatsApp assistant''s emergency stop', 'استخدام الإيقاف الطارئ لمساعد واتساب', 76)
ON CONFLICT (key) DO NOTHING;
-- The module the other assistant keys have, where the catalogue has modules (older chains do not).
DO $module$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.app_permission_catalog'::regclass AND attname = 'module' AND attnum > 0 AND NOT attisdropped) THEN
    EXECUTE $update$UPDATE public.app_permission_catalog c SET module = m.module
      FROM public.app_permission_catalog m
     WHERE m.key = 'assistant.manage' AND c.key IN ('assistant.rules', 'assistant.stop') AND c.module IS NULL AND m.module IS NOT NULL$update$;
  END IF;
END $module$;
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT rp.role_id, k.key, 'all'
  FROM public.app_workspace_role_permissions rp CROSS JOIN (VALUES ('assistant.rules'), ('assistant.stop')) k(key)
 WHERE rp.permission_key = 'assistant.manage'
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- the rules
CREATE TABLE IF NOT EXISTS public.app_wa_agent_rule_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  opt_out_phrases text[] NOT NULL DEFAULT ARRAY['لا تتواصل','لا ترسل','لا تراسل','وقف الرسائل','ايقاف الرسائل','إيقاف الرسائل','الغاء الاشتراك','إلغاء الاشتراك','unsubscribe','stop messaging']::text[],
  opt_out_exact text[] NOT NULL DEFAULT ARRAY['stop','إيقاف','ايقاف']::text[],
  rules jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(rules) = 'object'),
  wait_seconds integer NOT NULL DEFAULT 8 CHECK (wait_seconds BETWEEN 3 AND 30),
  visit_timezone text NOT NULL DEFAULT 'Asia/Riyadh'
    CHECK (visit_timezone IN ('Asia/Riyadh','Asia/Kuwait','Asia/Bahrain','Asia/Qatar','Asia/Amman','Asia/Dubai','Asia/Muscat')),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  -- Words can be added, the built-in ones never removed: the list is never empty.
  CONSTRAINT app_wa_agent_rules_opt_out_kept CHECK (
    opt_out_phrases @> ARRAY['لا تتواصل','لا ترسل','لا تراسل','وقف الرسائل','ايقاف الرسائل','إيقاف الرسائل','الغاء الاشتراك','إلغاء الاشتراك','unsubscribe','stop messaging']::text[]
    AND opt_out_exact @> ARRAY['stop','إيقاف','ايقاف']::text[]
    AND cardinality(opt_out_phrases) <= 60 AND cardinality(opt_out_exact) <= 60)
);
INSERT INTO public.app_wa_agent_rule_settings(id) VALUES (true) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.app_wa_agent_rule_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_wa_agent_rule_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_wa_agent_rule_settings TO service_role;

-- The same lists as src/lib/whatsappAgent/rules.ts; api/_lib/appAgent/assistantDatabase.test.ts fails when they differ.
CREATE OR REPLACE FUNCTION app_private.wa_agent_rule_options() RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
 SELECT jsonb_build_object(
  'signals', '["person_ask","complaint","negotiation","reservation","financing","on_site","multi_unit"]'::jsonb,
  'lines', '["handover_ar","handover_en","refusal_ar","refusal_en","broker_ar","broker_en"]'::jsonb,
  'timezones', '["Asia/Riyadh","Asia/Kuwait","Asia/Bahrain","Asia/Qatar","Asia/Amman","Asia/Dubai","Asia/Muscat"]'::jsonb,
  'max_words', 40, 'max_word_length', 60, 'wait_min', 3, 'wait_max', 30)
$$;

-- What the runtime and the screen read: the row, never NULL.
CREATE OR REPLACE FUNCTION app_private.wa_agent_rules_read() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
 SELECT coalesce((SELECT jsonb_build_object('opt_out_phrases', to_jsonb(opt_out_phrases), 'opt_out_exact', to_jsonb(opt_out_exact), 'rules', rules,
   'wait_seconds', wait_seconds, 'visit_timezone', visit_timezone, 'version', version, 'updated_at', updated_at)
   FROM public.app_wa_agent_rule_settings WHERE id), '{}'::jsonb)
$$;

-- A customer-facing line: as the opening lines, no link, no number, only the company and assistant placeholders.
CREATE OR REPLACE FUNCTION app_private.wa_agent_line_check(p_value jsonb, p_what text, p_placeholders text DEFAULT 'company|assistant') RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE v text;
BEGIN
 IF p_value IS NULL THEN RETURN; END IF;
 IF jsonb_typeof(p_value) <> 'string' OR char_length(p_value #>> '{}') > 300 THEN RAISE EXCEPTION '% is at most 300 characters', p_what USING ERRCODE = 'WS422'; END IF;
 v := p_value #>> '{}';
 IF v ~* 'https?://|www\.' THEN RAISE EXCEPTION '% cannot hold a link', p_what USING ERRCODE = 'WS422'; END IF;
 IF v ~ '[0-9٠-٩۰-۹]' THEN RAISE EXCEPTION '% cannot hold a number', p_what USING ERRCODE = 'WS422'; END IF;
 IF regexp_replace(v, '\{\{\s*(' || p_placeholders || ')\s*\}\}', '', 'g') ~ '\{\{|\}\}' THEN RAISE EXCEPTION '% uses an unknown placeholder', p_what USING ERRCODE = 'WS422'; END IF;
END $$;

-- A word list: strings of 1 to 60 characters, at most p_max.
CREATE OR REPLACE FUNCTION app_private.wa_agent_words_check(p_value jsonb, p_what text, p_max integer DEFAULT 40) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
BEGIN
 IF p_value IS NULL THEN RETURN; END IF;
 IF jsonb_typeof(p_value) <> 'array' OR jsonb_array_length(p_value) > p_max
   OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_value) x WHERE jsonb_typeof(x) <> 'string' OR char_length(btrim(x #>> '{}')) NOT BETWEEN 1 AND 60) THEN
  RAISE EXCEPTION '%: up to % words of 1 to 60 characters', p_what, p_max USING ERRCODE = 'WS422';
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
 END IF;
 IF r ? 'signals' THEN
  IF jsonb_typeof(r->'signals') <> 'object' THEN RAISE EXCEPTION 'Invalid hand-over words' USING ERRCODE = 'WS422'; END IF;
  FOR k, val IN SELECT key, value FROM jsonb_each(r->'signals') LOOP
   IF NOT (o->'signals') ? k THEN RAISE EXCEPTION 'Unknown hand-over signal: %', k USING ERRCODE = 'WS422'; END IF;
   PERFORM app_private.wa_agent_words_check(val, 'Hand-over words');
  END LOOP;
 END IF;
 IF r ? 'topics' THEN
  IF jsonb_typeof(r->'topics') <> 'object' THEN RAISE EXCEPTION 'Invalid topic words' USING ERRCODE = 'WS422'; END IF;
  FOR k, val IN SELECT key, value FROM jsonb_each(r->'topics') LOOP
   IF NOT (app_private.wa_agent_options()->'topics') ? k THEN RAISE EXCEPTION 'Unknown refused topic: %', k USING ERRCODE = 'WS422'; END IF;
   PERFORM app_private.wa_agent_words_check(val, 'Topic words');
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

-- The follow-up wording the assistant's catalogue sequence sends: the first steps say the check-in,
-- the last step of two or more the last check-in. Read from the catalogue, never stored twice.
CREATE OR REPLACE FUNCTION app_private.wa_agent_followup_wording() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
 SELECT jsonb_build_object(
   'check_in_ar', coalesce(s->'steps'->0->>'message_ar', ''), 'check_in_en', coalesce(s->'steps'->0->>'message_en', ''),
   'last_ar', coalesce(s->'steps'->-1->>'message_ar', ''), 'last_en', coalesce(s->'steps'->-1->>'message_en', ''))
   FROM (SELECT catalog->'sequences'->'assistant_follow_up' AS s FROM public.app_sales_policy WHERE id) x
$$;

CREATE OR REPLACE FUNCTION app_private.wa_agent_followup_wording_store(p jsonb, p_actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
DECLARE cat jsonb; seq jsonb; steps jsonb := '[]'; n integer; i integer; step jsonb; k text; errs text[];
BEGIN
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(p) x WHERE x NOT IN ('check_in_ar','check_in_en','last_ar','last_en')) THEN
  RAISE EXCEPTION 'Invalid follow-up wording' USING ERRCODE = 'WS422'; END IF;
 FOREACH k IN ARRAY ARRAY['check_in_ar','check_in_en','last_ar','last_en'] LOOP
  IF jsonb_typeof(p->k) IS DISTINCT FROM 'string' OR btrim(p->>k) = '' THEN RAISE EXCEPTION 'Every follow-up message needs its wording' USING ERRCODE = 'WS422'; END IF;
  PERFORM app_private.wa_agent_line_check(p->k, 'A follow-up message', 'company');
 END LOOP;
 SELECT catalog INTO cat FROM public.app_sales_policy WHERE id FOR UPDATE;
 seq := cat->'sequences'->'assistant_follow_up';
 IF seq IS NULL OR jsonb_typeof(seq->'steps') IS DISTINCT FROM 'array' OR jsonb_array_length(seq->'steps') = 0 THEN
  RAISE EXCEPTION 'The assistant''s follow-up sequence is missing from the sales catalogue' USING ERRCODE = 'WS422'; END IF;
 n := jsonb_array_length(seq->'steps');
 FOR i IN 0..n-1 LOOP
  step := seq->'steps'->i;
  IF i = n-1 AND n > 1 THEN step := step || jsonb_build_object('message_ar', btrim(p->>'last_ar'), 'message_en', btrim(p->>'last_en'));
  ELSE step := step || jsonb_build_object('message_ar', btrim(p->>'check_in_ar'), 'message_en', btrim(p->>'check_in_en')); END IF;
  steps := steps || jsonb_build_array(step);
 END LOOP;
 IF steps IS NOT DISTINCT FROM seq->'steps' THEN RETURN; END IF;
 cat := jsonb_set(cat, '{sequences,assistant_follow_up,steps}', steps);
 errs := app_private.sales_catalog_validate(cat);
 IF cardinality(errs) > 0 THEN RAISE EXCEPTION 'The follow-up wording was not saved: %', array_to_string(errs, '; ') USING ERRCODE = 'WS422'; END IF;
 INSERT INTO public.app_sales_policy_versions(catalog, saved_by, note) VALUES (cat, p_actor, 'Assistant follow-up wording');
 UPDATE public.app_sales_policy SET catalog = cat WHERE id;
END $$;

-- The save: assistant.rules, the version the page read, every change audited.
CREATE OR REPLACE FUNCTION app_private.wa_agent_rules_save(p_rules jsonb, p_followups jsonb, p_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
DECLARE cur public.app_wa_agent_rule_settings; actor uuid := app_private.app_user_id(); ws uuid := app_private.workspace_of_kind('sales'); before jsonb; changed jsonb;
BEGIN
 IF NOT app_private.has('sales', 'assistant.rules') THEN RAISE EXCEPTION 'Permission required: change the WhatsApp assistant''s rules' USING ERRCODE = '42501'; END IF;
 INSERT INTO public.app_wa_agent_rule_settings(id) VALUES (true) ON CONFLICT (id) DO NOTHING;
 SELECT * INTO cur FROM public.app_wa_agent_rule_settings WHERE id FOR UPDATE;
 IF cur.version <> p_version THEN RAISE EXCEPTION 'version_mismatch' USING ERRCODE = 'WS409'; END IF;
 PERFORM app_private.wa_agent_rules_check(coalesce(p_rules, '{}'::jsonb));
 before := app_private.wa_agent_rules_read();
 -- A part the page did not send keeps its value. The constraint refuses removing a built-in opt-out word.
 UPDATE public.app_wa_agent_rule_settings SET
   opt_out_phrases = CASE WHEN p_rules ? 'opt_out_phrases' THEN ARRAY(SELECT DISTINCT btrim(x) FROM jsonb_array_elements_text(p_rules->'opt_out_phrases') x) ELSE opt_out_phrases END,
   opt_out_exact = CASE WHEN p_rules ? 'opt_out_exact' THEN ARRAY(SELECT DISTINCT btrim(x) FROM jsonb_array_elements_text(p_rules->'opt_out_exact') x) ELSE opt_out_exact END,
   rules = CASE WHEN p_rules ? 'rules' THEN rules || (p_rules->'rules') ELSE rules END,
   wait_seconds = coalesce((p_rules->>'wait_seconds')::integer, wait_seconds),
   visit_timezone = coalesce(p_rules->>'visit_timezone', visit_timezone),
   version = version + 1, updated_at = now(), updated_by = actor
 WHERE id;
 IF p_followups IS NOT NULL AND jsonb_typeof(p_followups) = 'object' THEN PERFORM app_private.wa_agent_followup_wording_store(p_followups, actor); END IF;
 SELECT coalesce(jsonb_agg(x ORDER BY x), '[]') INTO changed FROM (
   SELECT k AS x FROM jsonb_object_keys(app_private.wa_agent_rules_read()) k WHERE k NOT IN ('version','updated_at') AND app_private.wa_agent_rules_read()->k IS DISTINCT FROM before->k
   UNION ALL SELECT 'followup_wording' WHERE p_followups IS NOT NULL) c;
 INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
 VALUES (actor, ws, 'assistant_rules_save', jsonb_build_object('version', cur.version + 1, 'changed', changed));
 RETURN app_private.wa_agent_settings();
END $$;

-- The emergency stop: everything the assistant would send waits, at once, on every chat. assistant.stop.
CREATE OR REPLACE FUNCTION app_private.wa_agent_emergency(p_stop boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
DECLARE actor uuid := app_private.app_user_id(); was boolean;
BEGIN
 IF NOT app_private.has('sales', 'assistant.stop') THEN RAISE EXCEPTION 'Permission required: the WhatsApp assistant''s emergency stop' USING ERRCODE = '42501'; END IF;
 IF p_stop IS NULL THEN RAISE EXCEPTION 'Say stop or start' USING ERRCODE = 'WS422'; END IF;
 SELECT runtime_enabled INTO was FROM public.app_wa_agent_policy WHERE id FOR UPDATE;
 UPDATE public.app_wa_agent_policy SET runtime_enabled = NOT p_stop WHERE id;
 -- Prepared replies were written for the moment before the stop: they are not sent later.
 IF p_stop THEN UPDATE public.app_wa_agent_outbox SET status = 'cancelled' WHERE status = 'pending'; END IF;
 INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
 VALUES (actor, app_private.workspace_of_kind('sales'), CASE WHEN p_stop THEN 'assistant_emergency_stop' ELSE 'assistant_emergency_start' END, jsonb_build_object('was_running', was));
 RETURN app_private.wa_agent_settings();
END $$;

-- ---------------------------------------------------------------- the settings, a turn and intake
-- Patched in place, as 20261102600100 and 20261112700500 patch these functions, so every earlier
-- patch to them stays.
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

-- The company's waiting time before a reply: 8 seconds unless changed.
CREATE OR REPLACE FUNCTION app_private.wa_agent_wait() RETURNS interval LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
 SELECT make_interval(secs => coalesce((SELECT wait_seconds FROM public.app_wa_agent_rule_settings WHERE id), 8))
$$;

SELECT pg_temp.fn_patch('app_private.wa_agent_settings()',
  $p$'can_try',app_private.has('sales','assistant.try'));$p$,
  $p$'can_try',app_private.has('sales','assistant.try'),
  'rules',app_private.wa_agent_rules_read(),
  'followup_wording',app_private.wa_agent_followup_wording(),
  'can_rules',app_private.has('sales','assistant.rules'),
  'can_stop',app_private.has('sales','assistant.stop'));$p$);

SELECT pg_temp.fn_patch('app_private.wa_agent_turn_policy(uuid,uuid)',
  $p$jsonb_build_object('settings',p,'inside_team_hours'$p$,
  $p$jsonb_build_object('settings',p,'rules',app_private.wa_agent_rules_read(),'inside_team_hours'$p$);

SELECT pg_temp.fn_patch('app_private.wa_agent_try_claim(uuid)',
  $p$'settings',p,'inside_team_hours'$p$,
  $p$'settings',p,'rules',app_private.wa_agent_rules_read(),'inside_team_hours'$p$);

-- A burst still waits at most 60 seconds from its first message.
SELECT pg_temp.fn_patch('app_private.wa_agent_enqueue(text,text)',
  $p$INSERT INTO public.app_wa_agent_jobs(session,chat_wid) VALUES(p_session,m.chat_wid)$p$,
  $p$INSERT INTO public.app_wa_agent_jobs(session,chat_wid,run_after) VALUES(p_session,m.chat_wid,now()+app_private.wa_agent_wait())$p$,
  $p$now()+interval '8 seconds') RETURNING id INTO job;$p$,
  $p$now()+app_private.wa_agent_wait()) RETURNING id INTO job;$p$);

-- ---------------------------------------------------------------- wrappers and grants
CREATE OR REPLACE FUNCTION public.app_wa_agent_rules_save(p_rules jsonb, p_followups jsonb, p_version integer) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog, app_private AS $$ SELECT app_private.wa_agent_rules_save(p_rules, p_followups, p_version) $$;
CREATE OR REPLACE FUNCTION public.app_wa_agent_emergency(p_stop boolean) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog, app_private AS $$ SELECT app_private.wa_agent_emergency(p_stop) $$;
DO $grants$
DECLARE f text;
BEGIN
 FOREACH f IN ARRAY ARRAY['app_private.wa_agent_rule_options()','app_private.wa_agent_rules_read()','app_private.wa_agent_line_check(jsonb,text,text)',
  'app_private.wa_agent_words_check(jsonb,text,integer)','app_private.wa_agent_rules_check(jsonb)','app_private.wa_agent_followup_wording()',
  'app_private.wa_agent_followup_wording_store(jsonb,uuid)','app_private.wa_agent_rules_save(jsonb,jsonb,integer)','app_private.wa_agent_emergency(boolean)',
  'public.app_wa_agent_rules_save(jsonb,jsonb,integer)','public.app_wa_agent_emergency(boolean)','app_private.wa_agent_wait()'] LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',f);
 END LOOP;
 FOREACH f IN ARRAY ARRAY['app_private.wa_agent_rules_save(jsonb,jsonb,integer)','app_private.wa_agent_emergency(boolean)',
  'public.app_wa_agent_rules_save(jsonb,jsonb,integer)','public.app_wa_agent_emergency(boolean)'] LOOP
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated,service_role',f);
 END LOOP;
 GRANT EXECUTE ON FUNCTION app_private.wa_agent_rules_read() TO service_role;
END $grants$;

NOTIFY pgrst, 'reload schema';
COMMIT;

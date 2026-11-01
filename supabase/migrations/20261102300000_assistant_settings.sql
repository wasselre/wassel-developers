-- The WhatsApp assistant's settings (Sales settings → Assistant).
--
-- A sales manager edits the assistant in plain choices: identity, tone, languages,
-- greeting and after-hours line, qualifying questions, refused topics, how outside
-- brokers are treated, handover and follow-ups. Four things stay locked: the AI model,
-- the number checks, the customer's opt-out and the pause when a person takes over.
--
-- * assistant.view opens the page, assistant.manage saves it, assistant.try runs the
--   Try it panel. All three go to the manager role; the database refuses without them,
--   and every save is logged in app_access_audit.
-- * Settings bind: mode, reply hours, the reply cap, test numbers, a person's message
--   and an opt-out are one check, wa_agent_block, at intake, claim, commit, delivery
--   and follow-up. There is no way past it and no force flag.
-- * A person's message pauses the assistant however it was recorded: the check reads
--   the chat itself, so it does not depend on the webhook having called anything.
-- * Handover uses the existing sales owner, tasks and notifications.
-- * Follow-ups run through the sales catalogue sequence assistant_follow_up in auto
--   mode, so its rounds are held rows of app_customer_outbox until the check allows them.
-- * runtime_enabled becomes an emergency stop that starts on. The capability is the
--   config switches plus the mode setting, and mode still starts off, so nothing runs
--   until a manager and a reviewed capability change both say so.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('assistant.view', 'sales', false, false, 'See the WhatsApp assistant''s settings', 'الاطلاع على إعدادات مساعد واتساب', 72),
  ('assistant.manage', 'sales', false, false, 'Change the WhatsApp assistant''s settings', 'تعديل إعدادات مساعد واتساب', 73),
  ('assistant.try', 'sales', false, false, 'Try the WhatsApp assistant without sending', 'تجربة مساعد واتساب دون إرسال', 74)
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, k.key, 'all'
  FROM public.app_workspace_roles r CROSS JOIN (VALUES ('assistant.view'), ('assistant.manage'), ('assistant.try')) k(key)
 WHERE r.workspace_id = app_private.workspace_of_kind('sales') AND r.key = 'manager'
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- tables
ALTER TABLE public.app_wa_agent_policy ALTER COLUMN runtime_enabled SET DEFAULT true;
UPDATE public.app_wa_agent_policy SET runtime_enabled = true WHERE NOT runtime_enabled;
-- Since when a person's messages no longer pause this chat: an explicit resume.
ALTER TABLE public.app_wa_agent_conversations ADD COLUMN IF NOT EXISTS resumed_at timestamptz;
ALTER TABLE public.app_customer_outbox DROP CONSTRAINT IF EXISTS app_customer_outbox_status_check;
ALTER TABLE public.app_customer_outbox ADD CONSTRAINT app_customer_outbox_status_check
  CHECK (status IN ('held_capability_off','cancelled','queued'));

-- What the Try it panel runs: a row, never a held HTTP request and never a chat.
CREATE TABLE public.app_wa_agent_trials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  messages jsonb NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  token uuid,
  lease_until timestamptz,
  result jsonb,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX app_wa_agent_trials_actor ON public.app_wa_agent_trials(actor_user_id, created_at DESC);
ALTER TABLE public.app_wa_agent_trials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_wa_agent_trials FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_wa_agent_trials TO service_role;

-- ---------------------------------------------------------------- the choices
-- The same keys as src/lib/whatsappAgent/settings.ts; a test fails when they differ.
CREATE FUNCTION app_private.wa_agent_options() RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object(
  'tones','["warm","saudi","formal","brief"]'::jsonb,
  'languages','["ar","en","both"]'::jsonb,
  'questions','["area","unit_type","bedrooms","budget","readiness","purpose","timing","payment"]'::jsonb,
  'topics','["legal","financing","returns","discounts","competitors","politics_religion","fees_taxes","staff"]'::jsonb,
  'triggers','["person_ask","complaint","negotiation","reservation","financing","on_site","visit","multi_unit","high_budget"]'::jsonb,
  'locked_triggers','["person_ask","complaint"]'::jsonb,
  'brokers','["handover","answer","decline"]'::jsonb,
  'recipients','["owner","person"]'::jsonb,
  'max_rounds',6)
$$;

-- ---------------------------------------------------------------- the one check
CREATE FUNCTION app_private.wa_agent_inside_hours(p jsonb,p_at timestamptz DEFAULT now()) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE local_time timestamp:=p_at AT TIME ZONE app_private.ws_tz(app_private.workspace_of_kind('sales'));
BEGIN
 RETURN (p->'work_days') @> to_jsonb(ARRAY[extract(isodow FROM local_time)::integer])
   AND extract(hour FROM local_time)>=(p->>'start_hour')::integer AND extract(hour FROM local_time)<(p->>'end_hour')::integer;
END $$;
CREATE FUNCTION app_private.wa_agent_hours_open(p jsonb,p_at timestamptz DEFAULT now()) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
 SELECT p->>'schedule_mode'='always' OR (p->>'schedule_mode'='inside_hours' AND app_private.wa_agent_inside_hours(p,p_at))
   OR (p->>'schedule_mode'='outside_hours' AND NOT app_private.wa_agent_inside_hours(p,p_at))
$$;

-- Why the assistant may not message this chat now; NULL when it may. Every send path
-- asks this, at intake, claim, commit and twice at delivery, and follow-ups too.
CREATE FUNCTION app_private.wa_agent_block(p_session text,p_chat text,p_at timestamptz DEFAULT now(),p_delivery boolean DEFAULT false,p_handoff boolean DEFAULT false) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE p jsonb; live boolean; c public.app_wa_agent_conversations; phone text; chat_phone text; cap integer;
BEGIN
 SELECT config,runtime_enabled INTO p,live FROM public.app_wa_agent_policy WHERE id;
 IF p IS NULL OR NOT coalesce(live,false) THEN RETURN 'emergency_stop'; END IF;
 IF coalesce(p->>'mode','off') NOT IN ('test','on') THEN RETURN 'mode_off'; END IF;
 SELECT * INTO c FROM public.app_wa_agent_conversations WHERE session=p_session AND chat_wid=p_chat;
 IF NOT FOUND THEN RETURN 'no_conversation'; END IF;
 -- Locked: a customer who said stop on any line is not written to on any line.
 IF EXISTS(SELECT 1 FROM public.app_wa_agent_conversations x WHERE x.client_id=c.client_id AND x.status='stopped') THEN RETURN 'opted_out'; END IF;
 IF c.status='paused' THEN RETURN 'paused'; END IF;
 IF c.status='human' AND NOT p_handoff THEN RETURN 'human'; END IF;
 -- Locked: a person's message pauses the assistant, however it reached the chat.
 IF EXISTS(SELECT 1 FROM public.chat_messages h WHERE h.chat_wid=p_chat AND h.flow='out' AND h.send_source IS DISTINCT FROM 'ai'
   AND coalesce(h.ack,'')<>'failed' AND coalesce(h.kind,'') NOT IN ('reaction','revoked','notification','call_log','protocol')
   AND h.date>coalesce(c.resumed_at,'-infinity'::timestamptz)
   AND NOT EXISTS(SELECT 1 FROM public.app_wa_agent_outbox o WHERE o.provider_id=h.id)) THEN RETURN 'human'; END IF;
 cap:=(p->>'max_turns')::integer;
 IF (p_delivery AND c.turns>cap) OR (NOT p_delivery AND c.turns>=cap) THEN RETURN 'reply_cap'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.app_whatsapp_connections WHERE session_name=p_session AND purpose='sales' AND pairing_enabled AND inbound_enabled AND paired_phone=expected_phone AND paired_phone IS NOT NULL) THEN RETURN 'line'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.app_wa_agent_projects WHERE enabled) THEN RETURN 'no_projects'; END IF;
 IF p->>'mode'='test' THEN
  -- Both must be listed: the client on file and the number this chat actually reaches.
  SELECT '+'||public.ksa_phone_canon(data->>'phone_number') INTO phone FROM public.records WHERE id=c.client_id;
  chat_phone:=CASE WHEN p_chat ~ '^[0-9]{8,15}@c\.us$' THEN '+'||public.ksa_phone_canon(split_part(p_chat,'@',1)) END;
  IF phone IS NULL OR chat_phone IS NULL OR NOT coalesce(p->'test_phones','[]'::jsonb) ? phone OR NOT coalesce(p->'test_phones','[]'::jsonb) ? chat_phone THEN RETURN 'test_number'; END IF;
 END IF;
 IF NOT app_private.wa_agent_hours_open(p,p_at) THEN RETURN 'hours'; END IF;
 RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION app_private.wa_agent_gate(p_session text,p_chat text,p_at timestamptz DEFAULT now(),p_delivery boolean DEFAULT false,p_handoff boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
 SELECT app_private.wa_agent_block(p_session,p_chat,p_at,p_delivery,p_handoff) IS NULL
$$;

-- ---------------------------------------------------------------- settings
CREATE FUNCTION app_private.wa_agent_settings_check(p jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE o jsonb:=app_private.wa_agent_options(); k text; v text; phone text; h jsonb; f jsonb; g jsonb; who uuid;
BEGIN
 FOR k IN SELECT jsonb_object_keys(p) LOOP
  IF k NOT IN ('mode','test_phones','schedule_mode','work_days','start_hour','end_hour','max_turns','assistant_name_ar','assistant_name_en','tone','languages','greeting_ar','greeting_en','after_hours_ar','after_hours_en','qualifying_questions','refused_topics','broker_policy','handover','followups') THEN
   RAISE EXCEPTION 'Only assistant settings can be saved: %',k USING ERRCODE='WS422'; END IF;
 END LOOP;
 IF coalesce(p->>'mode','') NOT IN ('off','test','on') OR coalesce(p->>'schedule_mode','') NOT IN ('always','inside_hours','outside_hours') OR jsonb_typeof(p->'work_days') IS DISTINCT FROM 'array' OR jsonb_typeof(p->'test_phones') IS DISTINCT FROM 'array' OR jsonb_typeof(p->'max_turns') IS DISTINCT FROM 'number' OR jsonb_typeof(p->'start_hour') IS DISTINCT FROM 'number' OR jsonb_typeof(p->'end_hour') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'Invalid agent policy' USING ERRCODE='WS422'; END IF;
 IF p->>'start_hour' !~ '^[0-9]+$' OR p->>'end_hour' !~ '^[0-9]+$' OR p->>'max_turns' !~ '^[0-9]+$' OR EXISTS(SELECT 1 FROM jsonb_array_elements(p->'work_days') x WHERE jsonb_typeof(x) IS DISTINCT FROM 'number' OR x::text !~ '^[1-7]$') THEN RAISE EXCEPTION 'Whole numeric hours, days and turn limits required' USING ERRCODE='WS422'; END IF;
 IF (p->>'start_hour')::integer NOT BETWEEN 0 AND 23 OR (p->>'end_hour')::integer NOT BETWEEN 1 AND 24 OR (p->>'end_hour')::integer<=(p->>'start_hour')::integer OR (p->>'max_turns')::integer NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid hours, days or turn limit' USING ERRCODE='WS422'; END IF;
 IF jsonb_array_length(p->'test_phones')>100 THEN RAISE EXCEPTION 'Too many test numbers' USING ERRCODE='WS422'; END IF;
 FOR phone IN SELECT jsonb_array_elements_text(p->'test_phones') LOOP IF phone !~ '^\+[1-9][0-9]{7,14}$' THEN RAISE EXCEPTION 'Test phone must use exact country code' USING ERRCODE='WS422'; END IF; END LOOP;
 -- The one typed value a prompt carries: letters and spaces, nothing that reads as an instruction.
 FOREACH k IN ARRAY ARRAY['assistant_name_ar','assistant_name_en'] LOOP
  IF p ? k AND (jsonb_typeof(p->k)<>'string' OR p->>k !~ '^[A-Za-zء-ي ]{0,40}$') THEN RAISE EXCEPTION 'The assistant''s name takes letters and spaces only' USING ERRCODE='WS422'; END IF;
 END LOOP;
 IF p ? 'tone' AND NOT (o->'tones') ? (p->>'tone') THEN RAISE EXCEPTION 'Unknown tone' USING ERRCODE='WS422'; END IF;
 IF p ? 'languages' AND NOT (o->'languages') ? (p->>'languages') THEN RAISE EXCEPTION 'Unknown language choice' USING ERRCODE='WS422'; END IF;
 IF p ? 'broker_policy' AND NOT (o->'brokers') ? (p->>'broker_policy') THEN RAISE EXCEPTION 'Unknown broker choice' USING ERRCODE='WS422'; END IF;
 -- Sent to customers word for word, so they carry no link and no number: a number
 -- here would reach a customer without passing the number checks.
 FOREACH k IN ARRAY ARRAY['greeting_ar','greeting_en','after_hours_ar','after_hours_en'] LOOP
  IF p ? k THEN
   IF jsonb_typeof(p->k)<>'string' OR char_length(p->>k)>300 THEN RAISE EXCEPTION 'An opening line is at most 300 characters' USING ERRCODE='WS422'; END IF;
   v:=p->>k;
   IF v ~* 'https?://|www\.' THEN RAISE EXCEPTION 'An opening line cannot hold a link' USING ERRCODE='WS422'; END IF;
   IF v ~ '[0-9٠-٩۰-۹]' THEN RAISE EXCEPTION 'An opening line cannot hold a number' USING ERRCODE='WS422'; END IF;
   IF regexp_replace(v,'\{\{\s*(company|assistant)\s*\}\}','','g') ~ '\{\{|\}\}' THEN RAISE EXCEPTION 'An opening line can only use the company and assistant placeholders' USING ERRCODE='WS422'; END IF;
  END IF;
 END LOOP;
 IF p ? 'qualifying_questions' AND (jsonb_typeof(p->'qualifying_questions')<>'array' OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(p->'qualifying_questions') x WHERE NOT (o->'questions') ? x) OR (SELECT count(*)<>count(DISTINCT x) FROM jsonb_array_elements_text(p->'qualifying_questions') x)) THEN RAISE EXCEPTION 'Unknown qualifying question' USING ERRCODE='WS422'; END IF;
 IF p ? 'refused_topics' AND (jsonb_typeof(p->'refused_topics')<>'array' OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(p->'refused_topics') x WHERE NOT (o->'topics') ? x)) THEN RAISE EXCEPTION 'Unknown refused topic' USING ERRCODE='WS422'; END IF;
 IF p ? 'handover' THEN
  h:=p->'handover';
  IF jsonb_typeof(h)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(h) x WHERE x NOT IN ('triggers','budget_line','recipient','recipient_user_id')) THEN RAISE EXCEPTION 'Invalid handover settings' USING ERRCODE='WS422'; END IF;
  IF jsonb_typeof(h->'triggers') IS DISTINCT FROM 'array' OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(h->'triggers') x WHERE NOT (o->'triggers') ? x) THEN RAISE EXCEPTION 'Unknown handover reason' USING ERRCODE='WS422'; END IF;
  -- A customer who asks for a person always reaches one.
  IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(o->'locked_triggers') x WHERE NOT (h->'triggers') ? x) THEN RAISE EXCEPTION 'Asking for a person and a complaint always reach a person' USING ERRCODE='WS422'; END IF;
  IF jsonb_typeof(h->'budget_line') IS DISTINCT FROM 'number' OR (h->>'budget_line')::numeric<0 THEN RAISE EXCEPTION 'Invalid budget line' USING ERRCODE='WS422'; END IF;
  IF NOT (o->'recipients') ? coalesce(h->>'recipient','') THEN RAISE EXCEPTION 'Unknown handover recipient' USING ERRCODE='WS422'; END IF;
  IF h->>'recipient'='person' THEN
   who:=app_private.lz_uuid(h->>'recipient_user_id');
   IF who IS NULL OR NOT EXISTS(SELECT 1 FROM public.app_workspace_members m WHERE m.workspace_id=app_private.workspace_of_kind('sales') AND m.user_id=who AND m.status='active') THEN
    RAISE EXCEPTION 'Choose an active member of the Sales workspace' USING ERRCODE='WS422'; END IF;
  END IF;
 END IF;
 IF p ? 'followups' THEN
  f:=p->'followups';
  IF jsonb_typeof(f)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(f) x WHERE x NOT IN ('enabled','gaps_days')) OR jsonb_typeof(f->'enabled') IS DISTINCT FROM 'boolean' OR jsonb_typeof(f->'gaps_days') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid follow-up settings' USING ERRCODE='WS422'; END IF;
  IF jsonb_array_length(f->'gaps_days') NOT BETWEEN 1 AND (o->>'max_rounds')::integer THEN RAISE EXCEPTION 'Follow-up rounds must be between one and six' USING ERRCODE='WS422'; END IF;
  FOR g IN SELECT jsonb_array_elements(f->'gaps_days') LOOP
   IF jsonb_typeof(g)<>'number' OR g::text !~ '^[0-9]+$' OR g::text::integer NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION 'A follow-up gap is one to sixty days' USING ERRCODE='WS422'; END IF;
  END LOOP;
 END IF;
END $$;

CREATE OR REPLACE FUNCTION app_private.wa_agent_settings() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE ws uuid:=app_private.workspace_of_kind('sales');
BEGIN
 IF NOT app_private.has('sales','assistant.view') THEN RAISE EXCEPTION 'Permission required: the WhatsApp assistant' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
  'policy',(SELECT config||jsonb_build_object('version',version,'runtime_enabled',runtime_enabled) FROM public.app_wa_agent_policy WHERE id),
  'projects',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id,'name',r.data->>'project_name','enabled',coalesce(a.enabled,false),'knowledge',coalesce(a.knowledge,'{}'),'assets',coalesce((SELECT jsonb_agg(jsonb_build_object('id',f.id,'name',f.original_name)) FROM public.files f WHERE f.status='active' AND f.storage_bucket='wassel-files' AND (f.mime_type='application/pdf' OR f.mime_type LIKE 'image/%') AND app_private.wa_agent_project(f.record_id::text)=r.id),'[]'))) FROM public.records r JOIN public.models m ON m.id=r.model_id LEFT JOIN public.app_wa_agent_projects a ON a.project_id=r.id WHERE m.name='all_projects'),'[]'),
  'company',public.app_company_profile_public(),
  'people',coalesce((SELECT jsonb_agg(jsonb_build_object('id',u.id,'name_ar',u.name_ar,'name_en',u.name_en) ORDER BY u.name_ar) FROM public.app_workspace_members m JOIN public.users u ON u.id=m.user_id WHERE m.workspace_id=ws AND m.status='active' AND u.is_active),'[]'),
  'line_ready',EXISTS(SELECT 1 FROM public.app_whatsapp_connections WHERE purpose='sales' AND pairing_enabled AND inbound_enabled AND paired_phone=expected_phone AND paired_phone IS NOT NULL),
  'can_manage',app_private.has('sales','assistant.manage'),
  'can_try',app_private.has('sales','assistant.try'));
END $$;

-- The follow-up rounds live in the catalogue, where every other sequence lives: the
-- gaps here become its step days. Step wording stays as the catalogue has it.
CREATE FUNCTION app_private.wa_agent_followups_store(p_gaps jsonb,p_actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE cat jsonb; seq jsonb; first_step jsonb; last_step jsonb; steps jsonb:='[]'; day integer:=0; n integer:=jsonb_array_length(p_gaps); i integer; errs text[];
BEGIN
 SELECT catalog INTO cat FROM public.app_sales_policy WHERE id FOR UPDATE;
 seq:=cat->'sequences'->'assistant_follow_up';
 IF seq IS NULL OR jsonb_typeof(seq->'steps') IS DISTINCT FROM 'array' OR jsonb_array_length(seq->'steps')=0 THEN RAISE EXCEPTION 'The assistant''s follow-up sequence is missing from the sales catalogue' USING ERRCODE='WS422'; END IF;
 first_step:=seq->'steps'->0; last_step:=seq->'steps'->-1;
 FOR i IN 0..n-1 LOOP
  day:=day+(p_gaps->>i)::integer;
  steps:=steps||jsonb_build_array(CASE WHEN i=n-1 AND n>1 THEN last_step ELSE first_step END||jsonb_build_object('day',day));
 END LOOP;
 IF steps IS NOT DISTINCT FROM seq->'steps' THEN RETURN; END IF;
 cat:=jsonb_set(cat,'{sequences,assistant_follow_up,steps}',steps);
 errs:=app_private.sales_catalog_validate(cat);
 IF cardinality(errs)>0 THEN RAISE EXCEPTION 'The follow-up rounds were not saved: %',array_to_string(errs,'; ') USING ERRCODE='WS422'; END IF;
 INSERT INTO public.app_sales_policy_versions(catalog,saved_by,note) VALUES(cat,p_actor,'Assistant follow-up rounds');
 UPDATE public.app_sales_policy SET catalog=cat WHERE id;
END $$;

-- Ends the assistant's own follow-ups for a client, never anyone else's sequence.
CREATE FUNCTION app_private.wa_agent_sequence_stop(p_client uuid,p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE r uuid;
BEGIN
 FOR r IN SELECT id FROM public.app_sales_sequence_runs WHERE client_id=p_client AND status='active' AND sequence_key='assistant_follow_up' LOOP
  PERFORM app_private.sales_sequence_cancel(r,p_reason,NULL);
 END LOOP;
EXCEPTION WHEN OTHERS THEN
 -- Bookkeeping: the turn that called this still stands, and the send check holds regardless.
 RAISE WARNING 'assistant sequence stop failed: %',SQLERRM;
 PERFORM app_private.lz_alert('assistant_sequence_stop_failed','warning',jsonb_build_object('client_id',p_client,'error',SQLERRM));
END $$;

CREATE OR REPLACE FUNCTION app_private.wa_agent_save(p_policy jsonb,p_projects jsonb,p_version integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE v integer; cur jsonb; merged jsonb; item jsonb; pid uuid; k jsonb; asset text; actor uuid:=app_private.app_user_id(); changed jsonb; before_count integer; after_count integer; ws uuid:=app_private.workspace_of_kind('sales'); r uuid;
BEGIN
 IF NOT app_private.has('sales','assistant.manage') THEN RAISE EXCEPTION 'Permission required: change the WhatsApp assistant' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_policy) IS DISTINCT FROM 'object' OR jsonb_typeof(p_projects) IS DISTINCT FROM 'array' OR jsonb_array_length(p_projects)>200 THEN RAISE EXCEPTION 'Invalid agent draft' USING ERRCODE='WS422'; END IF;
 SELECT version,config INTO v,cur FROM public.app_wa_agent_policy WHERE id FOR UPDATE;
 IF v<>p_version THEN RAISE EXCEPTION 'version_mismatch' USING ERRCODE='WS409'; END IF;
 -- A partial save from an older page keeps what it did not send.
 merged:=cur||p_policy;
 PERFORM app_private.wa_agent_settings_check(merged);
 SELECT count(*) INTO before_count FROM public.app_wa_agent_projects WHERE enabled;
 UPDATE public.app_wa_agent_projects SET enabled=false;
 FOR item IN SELECT jsonb_array_elements(p_projects) LOOP
  IF EXISTS(SELECT 1 FROM jsonb_object_keys(item) x WHERE x NOT IN ('id','enabled','knowledge')) OR jsonb_typeof(item->'enabled') IS DISTINCT FROM 'boolean' OR jsonb_typeof(item->'knowledge') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid project approval' USING ERRCODE='WS422'; END IF;
  pid:=(item->>'id')::uuid;k:=item->'knowledge';
  IF NOT EXISTS(SELECT 1 FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE r.id=pid AND m.name='all_projects') THEN RAISE EXCEPTION 'Only canonical own project records can be approved' USING ERRCODE='WS422'; END IF;
  IF length(k::text)>20000 OR EXISTS(SELECT 1 FROM jsonb_object_keys(k) x WHERE x NOT IN ('faq','payment_plan','handover','verified_plan_notes','measured_distances','customer_asset_ids','city','district','readiness')) OR k::text ~* 'https?://|service_role|api_key|password' THEN RAISE EXCEPTION 'Only reviewed customer knowledge, without URLs or credentials' USING ERRCODE='WS422'; END IF;
  IF k ? 'customer_asset_ids' THEN
   IF jsonb_typeof(k->'customer_asset_ids')<>'array' OR jsonb_array_length(k->'customer_asset_ids')>4 THEN RAISE EXCEPTION 'Up to four approved customer files' USING ERRCODE='WS422'; END IF;
   FOR asset IN SELECT jsonb_array_elements_text(k->'customer_asset_ids') LOOP
    IF NOT EXISTS(SELECT 1 FROM public.files f WHERE f.id::text=asset AND f.status='active' AND f.storage_bucket='wassel-files' AND (f.record_id=pid OR app_private.wa_agent_project(f.record_id::text)=pid) AND (f.mime_type='application/pdf' OR f.mime_type LIKE 'image/%')) THEN RAISE EXCEPTION 'Customer asset must be an active private file linked to this project' USING ERRCODE='WS422'; END IF;
   END LOOP;
  END IF;
  INSERT INTO public.app_wa_agent_projects(project_id,enabled,knowledge) VALUES(pid,(item->>'enabled')::boolean,k) ON CONFLICT(project_id) DO UPDATE SET enabled=EXCLUDED.enabled,knowledge=EXCLUDED.knowledge,version=app_wa_agent_projects.version+1;
 END LOOP;
 SELECT count(*) INTO after_count FROM public.app_wa_agent_projects WHERE enabled;
 SELECT coalesce(jsonb_agg(x ORDER BY x),'[]') INTO changed FROM jsonb_object_keys(merged) x WHERE merged->x IS DISTINCT FROM cur->x;
 UPDATE public.app_wa_agent_policy SET config=merged,version=version+1 WHERE id;
 IF merged ? 'followups' THEN
  PERFORM app_private.wa_agent_followups_store(merged#>'{followups,gaps_days}',actor);
  IF NOT coalesce((merged#>>'{followups,enabled}')::boolean,false) THEN
   FOR r IN SELECT client_id FROM public.app_sales_sequence_runs WHERE status='active' AND sequence_key='assistant_follow_up' LOOP
    PERFORM app_private.wa_agent_sequence_stop(r,'assistant_followups_off');
   END LOOP;
  END IF;
 END IF;
 UPDATE public.app_wa_agent_outbox SET status='cancelled' WHERE status='pending'; -- Review changes invalidate prepared sends.
 INSERT INTO public.app_access_audit(actor_user_id,workspace_id,action,payload) VALUES(actor,ws,'assistant_settings_save',
  jsonb_build_object('version',v+1,'changed',changed,'mode_from',cur->>'mode','mode_to',merged->>'mode','approved_projects_from',before_count,'approved_projects_to',after_count));
 RETURN app_private.wa_agent_settings();
END $$;

-- ---------------------------------------------------------------- handover
-- A person takes over through what Sales already has: a sales request task for the
-- client's owner (existing routing, capacity and absence cover), or for the person
-- the manager named, and an in-app notification. The owner never changes here.
CREATE FUNCTION app_private.wa_agent_handover(p_client uuid,p_event text,p_reason text,p_note text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE p jsonb; who uuid; task uuid; t jsonb; rep uuid; v_name text;
BEGIN
 SELECT config INTO p FROM public.app_wa_agent_policy WHERE id;
 IF p#>>'{handover,recipient}'='person' THEN who:=app_private.lz_uuid(p#>>'{handover,recipient_user_id}'); END IF;
 IF who IS NOT NULL THEN
  PERFORM set_config('alk.sales_assign_to',who::text,true);
  PERFORM set_config('alk.sales_assign_rule','assistant_handover',true);
 END IF;
 task:=app_private.sales_task(p_client,'sales_request',now(),'assistant-handover:'||p_event,
  jsonb_build_object('priority','high','due_explicit',true,'scheduled_datetime',now(),'assistant_handover',true,'assistant_handover_reason',p_reason,'assistant_handover_note',left(coalesce(p_note,''),1000)));
 PERFORM set_config('alk.sales_assign_to','',true);
 PERFORM set_config('alk.sales_assign_rule','',true);
 SELECT data INTO t FROM public.records WHERE id=task;
 rep:=app_private.lz_uuid(app_private.sales_id(t->'sales_rep'));
 v_name:=coalesce(nullif(t->>'client_name',''),t->>'client_phone','');
 IF rep IS NULL THEN
  PERFORM app_private.lz_alert('assistant_handover_unassigned','warning',jsonb_build_object('client_id',p_client,'task',task,'reason',p_reason));
 ELSE
  PERFORM app_private.lz_notify(rep,'assistant_handover','The assistant handed over a customer: '||v_name,'حوّل المساعد إليك عميلاً: '||v_name,
   'Open the task and reply on WhatsApp.','افتح المهمة ورد عليه في واتساب.','/sales-workspace/work-queue','assistant-handover:'||p_event||':'||rep,now());
 END IF;
 RETURN task;
EXCEPTION WHEN OTHERS THEN
 -- The review queue still shows the handover: the reply and the pause must not be lost.
 RAISE WARNING 'assistant handover task failed: %',SQLERRM;
 PERFORM app_private.lz_alert('assistant_handover_failed','error',jsonb_build_object('client_id',p_client,'reason',p_reason,'error',SQLERRM));
 RETURN NULL;
END $$;

-- ---------------------------------------------------------------- intake and the pause
CREATE OR REPLACE FUNCTION app_private.wa_agent_enqueue(p_session text,p_message text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE m public.chat_messages; cid uuid; c public.app_wa_agent_conversations; job uuid; why text;
BEGIN
 SELECT * INTO m FROM public.chat_messages WHERE id=p_message AND device_id=p_session AND flow='in' AND chat_wid NOT LIKE '%@g.us';
 IF NOT FOUND THEN RAISE EXCEPTION 'Incoming message/session not found' USING ERRCODE='WS422'; END IF;
 SELECT nullif(app_private.sales_id(r.data->'client_link'),'')::uuid INTO cid FROM public.records r JOIN public.models mo ON mo.id=r.model_id WHERE r.id=m.conversation_record_id AND mo.name='chats';
 IF cid IS NULL OR NOT EXISTS(SELECT 1 FROM public.records r JOIN public.models mo ON mo.id=r.model_id WHERE r.id=cid AND mo.name='clients') THEN RETURN '{"queued":false,"reason":"client_required"}'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.app_whatsapp_connections WHERE session_name=p_session AND purpose='sales') THEN RETURN '{"queued":false,"reason":"sales_session_required"}'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('app-wa-agent:'||p_session||':'||m.chat_wid,0));
 INSERT INTO public.app_wa_agent_events(session,message_id) VALUES(p_session,p_message) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN '{"queued":false,"reason":"duplicate"}'; END IF;
 SELECT * INTO c FROM public.app_wa_agent_conversations WHERE session=p_session AND chat_wid=m.chat_wid FOR UPDATE;
 IF FOUND AND c.client_id<>cid THEN RAISE EXCEPTION 'Conversation client identity changed; human review required' USING ERRCODE='WS409'; END IF;
 IF FOUND AND m.date<c.last_inbound THEN RETURN '{"queued":false,"reason":"older_message"}'; END IF;
 INSERT INTO public.app_wa_agent_conversations(session,chat_wid,client_id,last_inbound,status) VALUES(p_session,m.chat_wid,cid,m.date,'active')
 ON CONFLICT(session,chat_wid) DO UPDATE SET last_inbound=EXCLUDED.last_inbound,version=app_wa_agent_conversations.version+1,updated_at=now();
 UPDATE public.app_wa_agent_outbox SET status='cancelled' WHERE session=p_session AND chat_wid=m.chat_wid AND status='pending';
 -- The customer answered: the assistant's follow-ups stop, and its next reply restarts them.
 PERFORM app_private.wa_agent_sequence_stop(cid,'customer_reply');
 why:=app_private.wa_agent_block(p_session,m.chat_wid);
 IF why='human' THEN
  UPDATE public.app_wa_agent_conversations SET status='human' WHERE session=p_session AND chat_wid=m.chat_wid AND status='active';
 ELSIF why='reply_cap' THEN
  -- The cap ends the assistant's part, not the customer's: a person gets the chat.
  UPDATE public.app_wa_agent_conversations SET status='human',version=version+1 WHERE session=p_session AND chat_wid=m.chat_wid;
  PERFORM app_private.wa_agent_handover(cid,'cap:'||p_message,'reply_cap','The assistant reached the reply limit for this conversation.');
 END IF;
 IF why IS NOT NULL THEN RETURN jsonb_build_object('queued',false,'reason','policy_blocked','blocked_by',why); END IF;
 INSERT INTO public.app_wa_agent_jobs(session,chat_wid) VALUES(p_session,m.chat_wid)
 ON CONFLICT(session,chat_wid) WHERE status='queued' DO UPDATE SET run_after=least(app_wa_agent_jobs.created_at+interval '60 seconds',now()+interval '8 seconds') RETURNING id INTO job;
 RETURN jsonb_build_object('queued',true,'job_id',job);
END $$;

CREATE OR REPLACE FUNCTION app_private.wa_agent_human(p_session text,p_message text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE m public.chat_messages; cid uuid;
BEGIN
 SELECT * INTO m FROM public.chat_messages WHERE id=p_message AND flow='out';
 IF NOT FOUND OR m.send_source='ai' OR EXISTS(SELECT 1 FROM public.app_wa_agent_outbox WHERE provider_id=p_message) THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('app-wa-agent:'||p_session||':'||m.chat_wid,0));
 UPDATE public.app_wa_agent_conversations SET status='human',version=version+1,updated_at=now() WHERE chat_wid=m.chat_wid AND status='active' RETURNING client_id INTO cid;
 UPDATE public.app_wa_agent_outbox SET status='cancelled' WHERE chat_wid=m.chat_wid AND status='pending';
 UPDATE public.app_wa_agent_jobs SET status='suppressed' WHERE chat_wid=m.chat_wid AND status='queued';
 IF cid IS NOT NULL THEN PERFORM app_private.wa_agent_sequence_stop(cid,'human_took_over'); END IF;
END $$;

CREATE OR REPLACE FUNCTION app_private.wa_agent_control(p_session text,p_chat text,p_action text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE c public.app_wa_agent_conversations;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('app-wa-agent:'||p_session||':'||p_chat,0));
 SELECT * INTO c FROM public.app_wa_agent_conversations WHERE session=p_session AND chat_wid=p_chat FOR UPDATE;
 IF NOT FOUND OR NOT app_private.sales_client_access(c.client_id) THEN RAISE EXCEPTION 'Conversation access denied' USING ERRCODE='42501'; END IF;
 IF p_action NOT IN ('pause','resume') THEN RAISE EXCEPTION 'Unsupported conversation action' USING ERRCODE='WS422'; END IF;
 -- Locked: only the customer ends an opt-out, by writing to a person.
 IF p_action='resume' AND c.status='stopped' THEN RAISE EXCEPTION 'The customer asked to stop; the assistant stays off in this chat' USING ERRCODE='WS403'; END IF;
 UPDATE public.app_wa_agent_conversations SET status=CASE WHEN p_action='pause' THEN CASE WHEN status='stopped' THEN 'stopped' ELSE 'paused' END ELSE 'active' END,
  turns=CASE WHEN p_action='resume' THEN 0 ELSE turns END,resumed_at=CASE WHEN p_action='resume' THEN now() ELSE resumed_at END,version=version+1,updated_at=now() WHERE session=p_session AND chat_wid=p_chat;
 UPDATE public.app_wa_agent_outbox SET status='cancelled' WHERE session=p_session AND chat_wid=p_chat AND status='pending';
 IF p_action='pause' THEN PERFORM app_private.wa_agent_sequence_stop(c.client_id,'assistant_paused'); END IF;
 -- Resume is an explicit operator choice, not a send or a replay of old messages.
END $$;

CREATE OR REPLACE FUNCTION app_private.wa_agent_resolve(p_id uuid,p_note text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE o public.app_wa_agent_outbox;
BEGIN
 IF NOT app_private.has('sales','assistant.manage') THEN RAISE EXCEPTION 'Permission required: change the WhatsApp assistant' USING ERRCODE='42501'; END IF;
 IF length(trim(coalesce(p_note,''))) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Review note required' USING ERRCODE='WS422'; END IF;
 SELECT * INTO o FROM public.app_wa_agent_outbox WHERE id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Delivery not found' USING ERRCODE='WS422'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('app-wa-agent:'||o.session||':'||o.chat_wid,0));
 SELECT * INTO o FROM public.app_wa_agent_outbox WHERE id=p_id FOR UPDATE;
 IF o.resolution IS NOT NULL OR (o.status NOT IN ('failed','uncertain') AND o.reconcile_error IS NULL) THEN RAISE EXCEPTION 'No unresolved delivery exception' USING ERRCODE='WS409'; END IF;
 UPDATE public.app_wa_agent_outbox SET status=CASE WHEN status='sent' THEN 'sent' ELSE 'cancelled' END,resolution=jsonb_build_object('previous_status',o.status,'note',trim(p_note),'by',app_private.sales_actor(),'at',now()) WHERE id=p_id;
 UPDATE public.app_wa_agent_outbox SET status='cancelled' WHERE session=o.session AND chat_wid=o.chat_wid AND status='pending';
 UPDATE public.app_wa_agent_conversations SET status=CASE WHEN status='stopped' THEN 'stopped' ELSE 'paused' END,version=version+1 WHERE session=o.session AND chat_wid=o.chat_wid;
 UPDATE public.app_wa_agent_jobs SET status='suppressed' WHERE session=o.session AND chat_wid=o.chat_wid AND status='queued';
 -- No resend and no fabricated receipt. Future automation requires explicit resume and a new message.
END $$;

-- ---------------------------------------------------------------- a turn
CREATE FUNCTION app_private.wa_agent_turn_policy(p_job uuid,p_token uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE j public.app_wa_agent_jobs; p jsonb; resumed timestamptz;
BEGIN
 SELECT * INTO j FROM public.app_wa_agent_jobs WHERE id=p_job AND token=p_token AND status='running' AND lease_until>now();
 IF NOT FOUND THEN RAISE EXCEPTION 'Stale job claim' USING ERRCODE='WS409'; END IF;
 SELECT config INTO p FROM public.app_wa_agent_policy WHERE id;
 SELECT resumed_at INTO resumed FROM public.app_wa_agent_conversations WHERE session=j.session AND chat_wid=j.chat_wid;
 RETURN jsonb_build_object('settings',p,'inside_team_hours',app_private.wa_agent_inside_hours(p),'resumed_at',resumed);
END $$;

CREATE OR REPLACE FUNCTION app_private.wa_agent_commit(p_job uuid,p_token uuid,p_plan jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE j public.app_wa_agent_jobs;c public.app_wa_agent_conversations; a jsonb; pid uuid; uid text; asset text; seq integer:=1; reply text; opening text; v_status text:='active'; v_version integer; p jsonb; handed jsonb;
BEGIN
 SELECT * INTO j FROM public.app_wa_agent_jobs WHERE id=p_job;
 IF NOT FOUND THEN RAISE EXCEPTION 'Stale job claim' USING ERRCODE='WS409'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('app-wa-agent:'||j.session||':'||j.chat_wid,0));
 SELECT * INTO j FROM public.app_wa_agent_jobs WHERE id=p_job FOR UPDATE;
 IF j.status='done' AND j.token=p_token THEN RETURN '{"committed":true,"duplicate":true}'; END IF;
 IF j.id IS NULL OR j.status<>'running' OR j.token IS DISTINCT FROM p_token OR j.lease_until<now() THEN RAISE EXCEPTION 'Stale job claim' USING ERRCODE='WS409'; END IF;
 SELECT * INTO c FROM public.app_wa_agent_conversations WHERE session=j.session AND chat_wid=j.chat_wid FOR UPDATE;
 IF c.version<>j.claimed_version OR j.client_version<>(SELECT r.version FROM public.records r WHERE id=c.client_id) OR j.policy_version<>(SELECT x.version FROM public.app_wa_agent_policy x WHERE id) OR NOT app_private.wa_agent_gate(j.session,j.chat_wid) THEN UPDATE public.app_wa_agent_jobs SET status='suppressed' WHERE id=j.id;RETURN '{"committed":false,"reason":"changed_or_paused"}'; END IF;
 IF jsonb_typeof(p_plan) IS DISTINCT FROM 'object' OR jsonb_typeof(p_plan->'actions') IS DISTINCT FROM 'array' OR length(p_plan::text)>100000 OR jsonb_array_length(p_plan->'actions')>20 THEN RAISE EXCEPTION 'Invalid turn plan' USING ERRCODE='WS422'; END IF;
 reply:=nullif(p_plan->>'reply','');opening:=nullif(p_plan->>'opening','');
 IF length(reply)>420 OR length(opening)>420 THEN RAISE EXCEPTION 'Reply too long' USING ERRCODE='WS422'; END IF;
 v_version:=c.version+1;
 FOR a IN SELECT jsonb_array_elements(p_plan->'actions') LOOP
  IF a->>'kind' NOT IN ('project','question','handoff','visit_request','visit_report','preferences','stop') THEN RAISE EXCEPTION 'Unknown agent action' USING ERRCODE='WS422'; END IF;
  IF a->>'project_id' IS NOT NULL THEN
   pid:=(a->>'project_id')::uuid;
   IF NOT EXISTS(SELECT 1 FROM public.app_wa_agent_projects WHERE project_id=pid AND enabled) THEN RAISE EXCEPTION 'Project outside approved scope' USING ERRCODE='WS422'; END IF;
  END IF;
  IF a->>'kind'='project' THEN
   IF NOT EXISTS(SELECT 1 FROM public.records r JOIN public.app_wa_agent_projects ap ON ap.project_id=r.id WHERE r.id=pid AND a->'revisions'->>r.id::text=r.version::text||':'||ap.version::text) THEN RAISE EXCEPTION 'Project facts changed' USING ERRCODE='WS409'; END IF;
   FOR uid IN SELECT jsonb_array_elements_text(coalesce(a->'unit_ids','[]')) LOOP
    IF NOT EXISTS(SELECT 1 FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE r.id::text=uid AND m.name='units' AND app_private.wa_agent_project(app_private.sales_id(r.data->'project_id'))=pid AND r.data->>'unit_status' IN ('available','under_construction','متاح','متاحة') AND a->'revisions'->>uid=r.version::text) THEN RAISE EXCEPTION 'Unit unavailable, changed or outside project' USING ERRCODE='WS409'; END IF;
   END LOOP;
   INSERT INTO public.app_wa_agent_outbox(job_id,session,chat_wid,client_id,sequence,payload,conversation_version) VALUES(j.id,j.session,j.chat_wid,c.client_id,seq,a||jsonb_build_object('language',coalesce(p_plan->>'language','ar')),v_version);seq:=seq+1;
   FOR asset IN SELECT jsonb_array_elements_text(coalesce((SELECT knowledge->'customer_asset_ids' FROM public.app_wa_agent_projects WHERE project_id=pid),'[]')) LOOP
    INSERT INTO public.app_wa_agent_outbox(job_id,session,chat_wid,client_id,sequence,payload,conversation_version) VALUES(j.id,j.session,j.chat_wid,c.client_id,seq,jsonb_build_object('kind','media','project_id',pid,'file_id',asset,'revisions',a->'revisions','language',coalesce(p_plan->>'language','ar')),v_version);seq:=seq+1;
   END LOOP;
  ELSIF a->>'kind'='stop' THEN v_status:='stopped';reply:=NULL;opening:=NULL;
  ELSIF a->>'kind'='handoff' THEN
   IF v_status<>'stopped' THEN v_status:='human'; END IF;
   IF coalesce((a->>'task')::boolean,true) THEN
    handed:=a;
    INSERT INTO public.app_wa_agent_review(job_id,session,chat_wid,client_id,kind,payload) VALUES(j.id,j.session,j.chat_wid,c.client_id,'handoff',a);
   END IF;
  ELSE
   INSERT INTO public.app_wa_agent_review(job_id,session,chat_wid,client_id,kind,payload) VALUES(j.id,j.session,j.chat_wid,c.client_id,a->>'kind',a);
  END IF;
 END LOOP;
 -- Handoff replies are still staged once, but cannot contain projects or subsequent autonomous turns.
 IF v_status<>'active' THEN DELETE FROM public.app_wa_agent_outbox WHERE job_id=j.id; END IF;
 IF opening IS NOT NULL THEN INSERT INTO public.app_wa_agent_outbox(job_id,session,chat_wid,client_id,sequence,payload,conversation_version) VALUES(j.id,j.session,j.chat_wid,c.client_id,0,jsonb_build_object('kind','text','text',opening,'handoff_ack',v_status='human','relayed_question_ids','[]'::jsonb),v_version); END IF;
 IF reply IS NOT NULL THEN INSERT INTO public.app_wa_agent_outbox(job_id,session,chat_wid,client_id,sequence,payload,conversation_version) VALUES(j.id,j.session,j.chat_wid,c.client_id,seq,jsonb_build_object('kind','text','text',reply,'handoff_ack',v_status='human','relayed_question_ids',coalesce(p_plan->'relayed_question_ids','[]')),v_version); END IF;
 UPDATE public.app_wa_agent_conversations SET status=v_status,turns=turns+1,version=v_version,memory=memory||jsonb_build_object('language',coalesce(p_plan->>'language','ar'),'asked',coalesce(memory->'asked','[]')||CASE WHEN reply ~ '[?؟]' THEN jsonb_build_array(reply) ELSE '[]' END),updated_at=now() WHERE session=j.session AND chat_wid=j.chat_wid;
 UPDATE public.app_wa_agent_jobs SET status='done',plan=p_plan WHERE id=j.id;
 IF handed IS NOT NULL THEN PERFORM app_private.wa_agent_handover(c.client_id,j.id::text,handed->>'reason',handed->>'note'); END IF;
 SELECT config INTO p FROM public.app_wa_agent_policy WHERE id;
 IF v_status<>'active' THEN PERFORM app_private.wa_agent_sequence_stop(c.client_id,'assistant_stopped');
 ELSIF reply IS NOT NULL AND coalesce((p#>>'{followups,enabled}')::boolean,false)
   AND NOT EXISTS(SELECT 1 FROM public.app_sales_sequence_runs r WHERE r.client_id=c.client_id AND r.status='active' AND r.sequence_key<>'assistant_follow_up') THEN
  -- Gaps count from the assistant's latest reply. Someone else's running sequence wins.
  PERFORM app_private.sales_sequence_start(c.client_id,'assistant_follow_up',now(),'assistant:turn',NULL);
 END IF;
 RETURN jsonb_build_object('committed',true,'outbox_count',(SELECT count(*) FROM public.app_wa_agent_outbox WHERE job_id=j.id));
END $$;

-- ---------------------------------------------------------------- follow-ups
-- Due rounds of the assistant's catalogue sequence become ordinary delivery rows, so
-- every delivery check applies to them. While the check says no, a round waits; a
-- person, a stop or the reply cap ends the run; a round days late is dropped.
CREATE FUNCTION app_private.wa_agent_followup_tick(p_limit integer DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE o public.app_customer_outbox; c public.app_wa_agent_conversations; p jsonb; v integer; why text; lang text; txt text; job uuid; queued integer:=0; waiting integer:=0; ended integer:=0;
BEGIN
 SELECT config,version INTO p,v FROM public.app_wa_agent_policy WHERE id;
 IF NOT coalesce((p#>>'{followups,enabled}')::boolean,false) THEN RETURN '{"queued":0,"waiting":0,"ended":0}'; END IF;
 FOR o IN SELECT * FROM public.app_customer_outbox WHERE status='held_capability_off' AND kind='sequence_step' AND payload->>'sequence'='assistant_follow_up' AND scheduled_for<=now() ORDER BY scheduled_for LIMIT greatest(1,least(coalesce(p_limit,20),100)) FOR UPDATE SKIP LOCKED LOOP
  SELECT * INTO c FROM public.app_wa_agent_conversations WHERE client_id=o.client_id ORDER BY updated_at DESC LIMIT 1;
  IF NOT FOUND THEN
   UPDATE public.app_customer_outbox SET status='cancelled',cancelled_at=now(),cancel_reason='no_conversation' WHERE id=o.id; ended:=ended+1; CONTINUE;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app-wa-agent:'||c.session||':'||c.chat_wid,0));
  SELECT * INTO c FROM public.app_wa_agent_conversations WHERE session=c.session AND chat_wid=c.chat_wid FOR UPDATE;
  why:=app_private.wa_agent_block(c.session,c.chat_wid);
  IF why IN ('human','paused','opted_out','reply_cap') THEN
   PERFORM app_private.wa_agent_sequence_stop(c.client_id,'assistant_'||why);
   UPDATE public.app_customer_outbox SET status='cancelled',cancelled_at=now(),cancel_reason='assistant_'||why WHERE id=o.id AND status='held_capability_off';
   ended:=ended+1; CONTINUE;
  END IF;
  IF o.scheduled_for<now()-interval '2 days' THEN
   UPDATE public.app_customer_outbox SET status='cancelled',cancelled_at=now(),cancel_reason='too_late' WHERE id=o.id; ended:=ended+1; CONTINUE;
  END IF;
  IF why IS NOT NULL THEN waiting:=waiting+1; CONTINUE; END IF;
  lang:=CASE WHEN p->>'languages' IN ('ar','en') THEN p->>'languages' ELSE coalesce(c.memory->>'language','ar') END;
  txt:=nullif(o.payload->>('message_'||lang),'');
  IF txt IS NULL THEN
   UPDATE public.app_customer_outbox SET status='cancelled',cancelled_at=now(),cancel_reason='no_message_text' WHERE id=o.id; ended:=ended+1; CONTINUE;
  END IF;
  INSERT INTO public.app_wa_agent_jobs(session,chat_wid,status,claimed_version,policy_version,client_version,plan)
  VALUES(c.session,c.chat_wid,'done',c.version+1,v,(SELECT r.version FROM public.records r WHERE r.id=c.client_id),jsonb_build_object('followup',o.payload->'step','customer_outbox_id',o.id)) RETURNING id INTO job;
  INSERT INTO public.app_wa_agent_outbox(job_id,session,chat_wid,client_id,sequence,payload,conversation_version)
  VALUES(job,c.session,c.chat_wid,c.client_id,0,jsonb_build_object('kind','text','text',txt,'handoff_ack',false,'relayed_question_ids','[]'::jsonb,'followup',true),c.version+1);
  UPDATE public.app_wa_agent_conversations SET turns=turns+1,version=version+1,updated_at=now() WHERE session=c.session AND chat_wid=c.chat_wid;
  UPDATE public.app_customer_outbox SET status='queued' WHERE id=o.id;
  queued:=queued+1;
 END LOOP;
 RETURN jsonb_build_object('queued',queued,'waiting',waiting,'ended',ended);
END $$;

-- ---------------------------------------------------------------- Try it
CREATE FUNCTION app_private.wa_agent_try_start(p_messages jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE me uuid:=app_private.app_user_id(); id_ uuid;
BEGIN
 IF NOT app_private.has('sales','assistant.try') OR me IS NULL THEN RAISE EXCEPTION 'Permission required: try the WhatsApp assistant' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_messages) IS DISTINCT FROM 'array' OR jsonb_array_length(p_messages) NOT BETWEEN 1 AND 40 OR length(p_messages::text)>20000
   OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_messages) x WHERE jsonb_typeof(x)<>'object' OR x->>'role' NOT IN ('customer','agent') OR jsonb_typeof(x->'text')<>'string' OR char_length(x->>'text') NOT BETWEEN 1 AND 2000)
   OR (p_messages->-1)->>'role'<>'customer' THEN
  RAISE EXCEPTION 'Type a customer message to try' USING ERRCODE='WS422'; END IF;
 -- Each try may call a paid model.
 IF (SELECT count(*) FROM public.app_wa_agent_trials WHERE actor_user_id=me AND created_at>now()-interval '10 minutes')>=30 THEN
  RAISE EXCEPTION 'Too many tries; wait a few minutes' USING ERRCODE='WS429'; END IF;
 DELETE FROM public.app_wa_agent_trials WHERE created_at<now()-interval '7 days';
 INSERT INTO public.app_wa_agent_trials(actor_user_id,messages) VALUES(me,p_messages) RETURNING id INTO id_;
 RETURN id_;
END $$;

CREATE FUNCTION app_private.wa_agent_try_get(p_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE t public.app_wa_agent_trials;
BEGIN
 IF NOT app_private.has('sales','assistant.try') THEN RAISE EXCEPTION 'Permission required: try the WhatsApp assistant' USING ERRCODE='42501'; END IF;
 SELECT * INTO t FROM public.app_wa_agent_trials WHERE id=p_id AND actor_user_id=app_private.app_user_id();
 IF NOT FOUND THEN RAISE EXCEPTION 'Try not found' USING ERRCODE='WS422'; END IF;
 -- The watchdog: a try that lost its run reads as failed, never as pending for ever.
 RETURN jsonb_build_object('id',t.id,'status',CASE WHEN t.status IN ('queued','running') AND t.created_at<now()-interval '3 minutes' THEN 'failed' ELSE t.status END,'result',t.result,'error',CASE WHEN t.status IN ('queued','running') AND t.created_at<now()-interval '3 minutes' THEN 'timed_out' ELSE t.error END);
END $$;

CREATE FUNCTION app_private.wa_agent_try_claim(p_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE t public.app_wa_agent_trials; p jsonb;
BEGIN
 UPDATE public.app_wa_agent_trials SET status='running',token=gen_random_uuid(),lease_until=now()+interval '120 seconds' WHERE id=p_id AND status='queued' RETURNING * INTO t;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT config INTO p FROM public.app_wa_agent_policy WHERE id;
 RETURN app_private.wa_agent_catalog()||jsonb_build_object('id',t.id,'token',t.token,'messages',t.messages,'now',now(),'settings',p,'inside_team_hours',app_private.wa_agent_inside_hours(p),'reply_hours_open',app_private.wa_agent_hours_open(p),'mode',p->>'mode');
END $$;

-- Only a running try with its token: a finished one is never overwritten.
CREATE FUNCTION app_private.wa_agent_try_finish(p_id uuid,p_token uuid,p_result jsonb,p_error text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 UPDATE public.app_wa_agent_trials SET status=CASE WHEN p_error IS NULL THEN 'done' ELSE 'failed' END,result=p_result,error=left(p_error,500),finished_at=now(),token=NULL WHERE id=p_id AND token=p_token AND status='running'
$$;

-- ---------------------------------------------------------------- wrappers and grants
CREATE FUNCTION public.app_wa_agent_turn_policy(p_job uuid,p_token uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,app_private AS $$ SELECT app_private.wa_agent_turn_policy(p_job,p_token) $$;
CREATE FUNCTION public.app_wa_agent_followup_tick(p_limit integer DEFAULT 20) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,app_private AS $$ SELECT app_private.wa_agent_followup_tick(p_limit) $$;
CREATE FUNCTION public.app_wa_agent_try_start(p_messages jsonb) RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,app_private AS $$ SELECT app_private.wa_agent_try_start(p_messages) $$;
CREATE FUNCTION public.app_wa_agent_try_get(p_id uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,app_private AS $$ SELECT app_private.wa_agent_try_get(p_id) $$;
CREATE FUNCTION public.app_wa_agent_try_claim(p_id uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,app_private AS $$ SELECT app_private.wa_agent_try_claim(p_id) $$;
CREATE FUNCTION public.app_wa_agent_try_finish(p_id uuid,p_token uuid,p_result jsonb,p_error text) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,app_private AS $$ SELECT app_private.wa_agent_try_finish(p_id,p_token,p_result,p_error) $$;
DO $grants$
DECLARE f text;
BEGIN
 FOREACH f IN ARRAY ARRAY['app_private.wa_agent_options()','app_private.wa_agent_inside_hours(jsonb,timestamptz)','app_private.wa_agent_hours_open(jsonb,timestamptz)',
  'app_private.wa_agent_block(text,text,timestamptz,boolean,boolean)','app_private.wa_agent_settings_check(jsonb)','app_private.wa_agent_followups_store(jsonb,uuid)',
  'app_private.wa_agent_sequence_stop(uuid,text)','app_private.wa_agent_handover(uuid,text,text,text)','app_private.wa_agent_turn_policy(uuid,uuid)',
  'public.app_wa_agent_turn_policy(uuid,uuid)','app_private.wa_agent_followup_tick(integer)','public.app_wa_agent_followup_tick(integer)',
  'app_private.wa_agent_try_start(jsonb)','public.app_wa_agent_try_start(jsonb)','app_private.wa_agent_try_get(uuid)','public.app_wa_agent_try_get(uuid)',
  'app_private.wa_agent_try_claim(uuid)','public.app_wa_agent_try_claim(uuid)','app_private.wa_agent_try_finish(uuid,uuid,jsonb,text)','public.app_wa_agent_try_finish(uuid,uuid,jsonb,text)'] LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',f);
 END LOOP;
 FOREACH f IN ARRAY ARRAY['app_private.wa_agent_turn_policy(uuid,uuid)','public.app_wa_agent_turn_policy(uuid,uuid)','app_private.wa_agent_followup_tick(integer)','public.app_wa_agent_followup_tick(integer)',
  'app_private.wa_agent_try_claim(uuid)','public.app_wa_agent_try_claim(uuid)','app_private.wa_agent_try_finish(uuid,uuid,jsonb,text)','public.app_wa_agent_try_finish(uuid,uuid,jsonb,text)',
  'app_private.wa_agent_block(text,text,timestamptz,boolean,boolean)'] LOOP
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f);
 END LOOP;
 FOREACH f IN ARRAY ARRAY['app_private.wa_agent_try_start(jsonb)','public.app_wa_agent_try_start(jsonb)','app_private.wa_agent_try_get(uuid)','public.app_wa_agent_try_get(uuid)'] LOOP
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated,service_role',f);
 END LOOP;
END $grants$;

-- ---------------------------------------------------------------- the catalogue sequence
-- Three rounds, one, three and seven days apart. Editable like any other sequence, and
-- from the assistant's settings. Nothing starts it until follow-ups are switched on.
DO $sequence$
DECLARE cat jsonb; errs text[]; seq jsonb:=$json${
  "label_en":"The assistant follows up","label_ar":"متابعة المساعد","task_type":"whatsapp_follow_up",
  "steps":[
   {"day":1,"channel":"whatsapp","mode":"auto","template_key":"assistant_check_in","message_ar":"السلام عليكم، ما زلنا في خدمتك في {{company}}. هل ما زلت تبحث عن عقار؟","message_en":"Hello from {{company}}. Are you still looking for a home? We are here to help."},
   {"day":4,"channel":"whatsapp","mode":"auto","template_key":"assistant_check_in","message_ar":"السلام عليكم، ما زلنا في خدمتك في {{company}}. هل ما زلت تبحث عن عقار؟","message_en":"Hello from {{company}}. Are you still looking for a home? We are here to help."},
   {"day":11,"channel":"whatsapp","mode":"auto","template_key":"assistant_last_check_in","message_ar":"السلام عليكم، هذه آخر رسالة متابعة منّا. إن احتجت أي مساعدة فنحن هنا.","message_en":"Hello, this is our last follow-up message. We are here whenever you need us."}],
  "end_status":"غير متجاوب","end_after_days":2}$json$::jsonb;
BEGIN
 SELECT catalog INTO cat FROM public.app_sales_policy WHERE id;
 IF cat IS NULL OR jsonb_typeof(cat->'sequences') IS DISTINCT FROM 'object' OR cat->'sequences' ? 'assistant_follow_up' THEN RETURN; END IF;
 cat:=jsonb_set(cat,'{sequences,assistant_follow_up}',seq);
 errs:=app_private.sales_catalog_validate(cat);
 IF cardinality(errs)>0 THEN RAISE EXCEPTION 'Assistant sequence: %',array_to_string(errs,'; '); END IF;
 INSERT INTO public.app_sales_policy_versions(catalog,note) VALUES(cat,'The assistant''s follow-up sequence');
 UPDATE public.app_sales_policy SET catalog=cat WHERE id;
END $sequence$;

COMMIT;

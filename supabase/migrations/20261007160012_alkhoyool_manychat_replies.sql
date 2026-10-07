-- Companion to the history owner's mirror migration; never enables sending.
-- Requires public.alkhoyool_manychat_contacts. No operational ingest or cron.
CREATE TABLE public.alkhoyool_manychat_reply_settings (
  account_id text PRIMARY KEY CHECK(account_id='1569714'),
  requests_enabled boolean NOT NULL DEFAULT false,
  worker_enabled boolean NOT NULL DEFAULT false,
  worker_heartbeat_at timestamptz
);
INSERT INTO public.alkhoyool_manychat_reply_settings(account_id) VALUES('1569714');
CREATE TABLE public.alkhoyool_manychat_browser_lease (
  account_id text PRIMARY KEY CHECK(account_id='1569714'),
  owner_token uuid,
  heartbeat_at timestamptz
);
INSERT INTO public.alkhoyool_manychat_browser_lease(account_id) VALUES('1569714');
-- A lease has no automatic expiry: a disconnected browser may still be alive.
CREATE TABLE public.alkhoyool_manychat_reply_outbox (
  request_id uuid PRIMARY KEY,
  account_id text NOT NULL DEFAULT '1569714' CHECK(account_id='1569714'),
  contact_id text NOT NULL CHECK(contact_id ~ '^[0-9]{1,24}$'),
  actor_id uuid NOT NULL,
  recipient_wa_id text NOT NULL CHECK(recipient_wa_id ~ '^[0-9]+$'),
  text_content text NOT NULL CHECK(length(btrim(text_content))>0 AND length(text_content)<=4096),
  state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','preparing','attempting','confirmed','blocked','uncertain')),
  attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 1),
  worker_token uuid,
  baseline_event_ids jsonb,
  source_event_id text,
  source_message_id text,
  error_code text CHECK(error_code IN ('window_closed','recipient_changed','source_unavailable','queue_expired','preparation_failed','acknowledgement_unknown')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes',
  attempted_at timestamptz,
  completed_at timestamptz,
  FOREIGN KEY(account_id,contact_id) REFERENCES public.alkhoyool_manychat_contacts(account_id,contact_id),
  CHECK((state IN ('attempting','confirmed','uncertain'))=(attempts=1)),
  CHECK(state<>'confirmed' OR (source_event_id IS NOT NULL AND source_message_id IS NOT NULL))
);
CREATE UNIQUE INDEX manychat_reply_one_pending ON public.alkhoyool_manychat_reply_outbox(account_id,contact_id)
  WHERE state IN ('queued','preparing','attempting','uncertain');
CREATE INDEX manychat_reply_queue ON public.alkhoyool_manychat_reply_outbox(created_at,request_id) WHERE state='queued';
CREATE INDEX manychat_reply_contact ON public.alkhoyool_manychat_reply_outbox(account_id,contact_id,created_at DESC,request_id);
DO $permissions$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['alkhoyool_manychat_reply_outbox','alkhoyool_manychat_reply_settings','alkhoyool_manychat_browser_lease'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
  END LOOP;
END
$permissions$;
GRANT SELECT ON public.alkhoyool_manychat_reply_outbox TO authenticated,service_role;
GRANT SELECT,UPDATE ON public.alkhoyool_manychat_reply_settings TO service_role;
CREATE POLICY manychat_reply_admin_read ON public.alkhoyool_manychat_reply_outbox FOR SELECT TO authenticated
  USING((SELECT alkhoyool_private.is_foundation_administrator()));

CREATE FUNCTION alkhoyool_private.manychat_reply_context(p_contact text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.alkhoyool_manychat_contacts; s public.alkhoyool_manychat_reply_settings;
BEGIN
  IF auth.uid() IS NULL OR NOT alkhoyool_private.is_foundation_administrator() THEN RAISE EXCEPTION 'not_authorized'; END IF;
  SELECT * INTO c FROM public.alkhoyool_manychat_contacts WHERE account_id='1569714' AND contact_id=p_contact;
  IF NOT FOUND THEN RAISE EXCEPTION 'contact_unavailable'; END IF;
  SELECT * INTO s FROM public.alkhoyool_manychat_reply_settings WHERE account_id='1569714';
  RETURN jsonb_build_object('accountId','1569714','contactId',c.contact_id,'phone',c.whatsapp_id,
    'windowUntil',c.profile->'ts_wa_customer_service_window_until',
    'windowOpen',coalesce((c.profile->>'ts_wa_customer_service_window_until')::numeric,0)>extract(epoch FROM now()),
    'enabled',s.requests_enabled AND s.worker_enabled,
    'workerReady',coalesce(s.worker_heartbeat_at>now()-interval '60 seconds',false));
END $$;
CREATE FUNCTION alkhoyool_private.manychat_reply_enqueue(p_request uuid,p_contact text,p_text text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.alkhoyool_manychat_contacts; s public.alkhoyool_manychat_reply_settings; j public.alkhoyool_manychat_reply_outbox;
BEGIN
  IF auth.uid() IS NULL OR NOT alkhoyool_private.is_foundation_administrator() THEN RAISE EXCEPTION 'not_authorized'; END IF;
  IF p_request IS NULL OR p_request::text !~ '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
    OR p_contact IS NULL OR p_contact !~ '^[0-9]{1,24}$' OR p_text IS NULL OR length(btrim(p_text))=0 OR length(p_text)>4096 THEN RAISE EXCEPTION 'invalid_reply'; END IF;
  -- Serialize both first submission and recovery after a lost enqueue response.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
  SELECT * INTO j FROM public.alkhoyool_manychat_reply_outbox WHERE request_id=p_request;
  IF FOUND THEN
    IF j.actor_id<>auth.uid() OR j.contact_id<>p_contact OR j.text_content<>p_text THEN RAISE EXCEPTION 'request_conflict'; END IF;
    RETURN jsonb_build_object('requestId',j.request_id,'state',j.state);
  END IF;
  SELECT * INTO s FROM public.alkhoyool_manychat_reply_settings WHERE account_id='1569714' FOR SHARE;
  IF NOT s.requests_enabled OR NOT s.worker_enabled THEN RAISE EXCEPTION 'capability_disabled'; END IF;
  IF s.worker_heartbeat_at IS NULL OR s.worker_heartbeat_at<now()-interval '60 seconds' THEN RAISE EXCEPTION 'worker_offline'; END IF;
  SELECT * INTO c FROM public.alkhoyool_manychat_contacts WHERE account_id='1569714' AND contact_id=p_contact;
  IF NOT FOUND OR coalesce(c.whatsapp_id,'')!~'^[0-9]+$' THEN RAISE EXCEPTION 'contact_unavailable'; END IF;
  IF coalesce((c.profile->>'ts_wa_customer_service_window_until')::numeric,0)<=extract(epoch FROM now()) THEN RAISE EXCEPTION 'window_closed'; END IF;
  INSERT INTO public.alkhoyool_manychat_reply_outbox(request_id,contact_id,actor_id,recipient_wa_id,text_content)
    VALUES(p_request,p_contact,auth.uid(),c.whatsapp_id,p_text);
  RETURN jsonb_build_object('requestId',p_request,'state','queued');
END $$;

CREATE FUNCTION alkhoyool_private.manychat_browser_lease(p_token uuid,p_action text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_token IS NULL THEN RAISE EXCEPTION 'invalid_lease'; END IF;
  IF p_action='acquire' THEN
    UPDATE public.alkhoyool_manychat_browser_lease SET owner_token=p_token,heartbeat_at=now()
      WHERE account_id='1569714' AND (owner_token IS NULL OR owner_token=p_token);
  ELSIF p_action='renew' THEN
    UPDATE public.alkhoyool_manychat_browser_lease SET heartbeat_at=now() WHERE account_id='1569714' AND owner_token=p_token;
  ELSIF p_action='release' THEN
    IF EXISTS(SELECT 1 FROM public.alkhoyool_manychat_reply_outbox WHERE worker_token=p_token AND state IN ('preparing','attempting')) THEN RAISE EXCEPTION 'unfinished_attempt'; END IF;
    UPDATE public.alkhoyool_manychat_browser_lease SET owner_token=NULL,heartbeat_at=NULL WHERE account_id='1569714' AND owner_token=p_token;
  ELSE RAISE EXCEPTION 'invalid_lease_action'; END IF;
  RETURN FOUND;
END $$;
CREATE FUNCTION alkhoyool_private.manychat_reply_claim(p_token uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j public.alkhoyool_manychat_reply_outbox;
BEGIN
  PERFORM 1 FROM public.alkhoyool_manychat_browser_lease WHERE account_id='1569714' AND owner_token=p_token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'lease_lost'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.alkhoyool_manychat_reply_settings WHERE account_id='1569714' AND requests_enabled AND worker_enabled) THEN RAISE EXCEPTION 'capability_disabled'; END IF;
  UPDATE public.alkhoyool_manychat_reply_outbox SET state='blocked',error_code='queue_expired',completed_at=now() WHERE state='queued' AND expires_at<=now();
  SELECT * INTO j FROM public.alkhoyool_manychat_reply_outbox WHERE state='queued' ORDER BY created_at,request_id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE public.alkhoyool_manychat_reply_outbox SET state='preparing',worker_token=p_token WHERE request_id=j.request_id RETURNING * INTO j;
  RETURN to_jsonb(j);
END $$;
CREATE FUNCTION alkhoyool_private.manychat_reply_begin(p_token uuid,p_request uuid,p_window numeric,p_baseline jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM 1 FROM public.alkhoyool_manychat_browser_lease WHERE account_id='1569714' AND owner_token=p_token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'lease_lost'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.alkhoyool_manychat_reply_settings WHERE account_id='1569714' AND requests_enabled AND worker_enabled) THEN RAISE EXCEPTION 'capability_disabled'; END IF;
  IF p_window IS NULL OR p_window<=extract(epoch FROM now()) OR p_baseline IS NULL OR jsonb_typeof(p_baseline)<>'array' OR jsonb_array_length(p_baseline)>100 THEN RAISE EXCEPTION 'invalid_preflight'; END IF;
  UPDATE public.alkhoyool_manychat_reply_outbox SET state='attempting',attempts=1,attempted_at=now(),baseline_event_ids=p_baseline
    WHERE request_id=p_request AND worker_token=p_token AND state='preparing' AND expires_at>now();
  IF NOT FOUND THEN RAISE EXCEPTION 'attempt_unavailable'; END IF;
  RETURN true;
END $$;
CREATE FUNCTION alkhoyool_private.manychat_reply_finish(p_token uuid,p_request uuid,p_state text,p_code text,p_event text,p_message text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j public.alkhoyool_manychat_reply_outbox;
BEGIN
  PERFORM 1 FROM public.alkhoyool_manychat_browser_lease WHERE account_id='1569714' AND owner_token=p_token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'lease_lost'; END IF;
  SELECT * INTO j FROM public.alkhoyool_manychat_reply_outbox WHERE request_id=p_request AND worker_token=p_token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'attempt_unavailable'; END IF;
  IF j.state='preparing' AND p_state='blocked' THEN NULL;
  ELSIF j.state IN ('attempting','uncertain') AND p_state='confirmed' AND coalesce(p_event,'')<>'' AND coalesce(p_message,'')<>'' AND NOT(j.baseline_event_ids ? p_event) THEN NULL;
  ELSIF j.state='attempting' AND p_state='uncertain' THEN NULL;
  ELSE RAISE EXCEPTION 'invalid_transition'; END IF;
  UPDATE public.alkhoyool_manychat_reply_outbox SET state=p_state,error_code=p_code,source_event_id=p_event,source_message_id=p_message,completed_at=now() WHERE request_id=p_request;
  RETURN true;
END $$;
CREATE FUNCTION alkhoyool_private.manychat_reply_reconcile(p_token uuid,p_request uuid,p_event text,p_message text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM 1 FROM public.alkhoyool_manychat_browser_lease WHERE account_id='1569714' AND owner_token=p_token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'lease_lost'; END IF;
  UPDATE public.alkhoyool_manychat_reply_outbox SET worker_token=p_token WHERE request_id=p_request AND state='uncertain';
  IF NOT FOUND THEN RAISE EXCEPTION 'reconciliation_unavailable'; END IF;
  RETURN alkhoyool_private.manychat_reply_finish(p_token,p_request,'confirmed',NULL,p_event,p_message);
END $$;

-- Public wrappers run as the caller; privileged implementations are private.
CREATE FUNCTION public.alkhoyool_manychat_reply_context(p_contact text) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT alkhoyool_private.manychat_reply_context(p_contact) $$;
CREATE FUNCTION public.alkhoyool_manychat_reply_enqueue(p_request uuid,p_contact text,p_text text) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT alkhoyool_private.manychat_reply_enqueue(p_request,p_contact,p_text) $$;
CREATE FUNCTION public.alkhoyool_manychat_browser_lease(p_token uuid,p_action text) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT alkhoyool_private.manychat_browser_lease(p_token,p_action) $$;
CREATE FUNCTION public.alkhoyool_manychat_reply_claim(p_token uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT alkhoyool_private.manychat_reply_claim(p_token) $$;
CREATE FUNCTION public.alkhoyool_manychat_reply_begin(p_token uuid,p_request uuid,p_window numeric,p_baseline jsonb) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT alkhoyool_private.manychat_reply_begin(p_token,p_request,p_window,p_baseline) $$;
CREATE FUNCTION public.alkhoyool_manychat_reply_finish(p_token uuid,p_request uuid,p_state text,p_code text,p_event text,p_message text) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT alkhoyool_private.manychat_reply_finish(p_token,p_request,p_state,p_code,p_event,p_message) $$;
CREATE FUNCTION public.alkhoyool_manychat_reply_reconcile(p_token uuid,p_request uuid,p_event text,p_message text) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT alkhoyool_private.manychat_reply_reconcile(p_token,p_request,p_event,p_message) $$;
GRANT USAGE ON SCHEMA alkhoyool_private TO authenticated,service_role;
DO $function_permissions$
DECLARE f record; audience text;
BEGIN
  FOR f IN SELECT n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) args FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE (n.nspname='alkhoyool_private' AND p.proname LIKE 'manychat_%' AND p.proname IN ('manychat_reply_context','manychat_reply_enqueue','manychat_browser_lease','manychat_reply_claim','manychat_reply_begin','manychat_reply_finish','manychat_reply_reconcile'))
      OR (n.nspname='public' AND p.proname IN ('alkhoyool_manychat_reply_context','alkhoyool_manychat_reply_enqueue','alkhoyool_manychat_browser_lease','alkhoyool_manychat_reply_claim','alkhoyool_manychat_reply_begin','alkhoyool_manychat_reply_finish','alkhoyool_manychat_reply_reconcile')) LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %I.%I(%s) FROM PUBLIC,anon,authenticated,service_role',f.nspname,f.proname,f.args);
    audience:=CASE WHEN f.proname LIKE '%reply_context' OR f.proname LIKE '%reply_enqueue' THEN 'authenticated' ELSE 'service_role' END;
    EXECUTE format('GRANT EXECUTE ON FUNCTION %I.%I(%s) TO %I',f.nspname,f.proname,f.args,audience);
  END LOOP;
END $function_permissions$;

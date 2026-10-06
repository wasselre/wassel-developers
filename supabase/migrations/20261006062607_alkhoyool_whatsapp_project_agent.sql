BEGIN;
-- Additive independent agent. No source settings, conversations, jobs or project IDs seeded.
CREATE TABLE public.alk_wa_agent_policy (
 id boolean PRIMARY KEY DEFAULT true CHECK(id), runtime_enabled boolean NOT NULL DEFAULT false, version integer NOT NULL DEFAULT 1,
 config jsonb NOT NULL DEFAULT '{"mode":"off","test_phones":[],"schedule_mode":"outside_hours","work_days":[7,1,2,3,4],"start_hour":9,"end_hour":18,"max_turns":20}'
);
INSERT INTO public.alk_wa_agent_policy(id) VALUES(true);
CREATE TABLE public.alk_wa_agent_projects (
 project_id uuid PRIMARY KEY REFERENCES public.records(id), enabled boolean NOT NULL DEFAULT false,
 knowledge jsonb NOT NULL DEFAULT '{}', version integer NOT NULL DEFAULT 1
);
CREATE TABLE public.alk_wa_agent_conversations (
 session text NOT NULL CHECK(session ~ '^alkhoyool_[a-z0-9_]{1,48}$'), chat_wid text NOT NULL,
 client_id uuid NOT NULL REFERENCES public.records(id), status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','human','paused','stopped')),
 version integer NOT NULL DEFAULT 1, turns integer NOT NULL DEFAULT 0, memory jsonb NOT NULL DEFAULT '{"asked":[],"sent_projects":[]}',
 last_inbound timestamptz, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(session,chat_wid)
);
CREATE TABLE public.alk_wa_agent_events (
 session text NOT NULL, message_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(session,message_id)
);
CREATE TABLE public.alk_wa_agent_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), session text NOT NULL, chat_wid text NOT NULL,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','done','failed','suppressed')),
 run_after timestamptz NOT NULL DEFAULT now()+interval '8 seconds', created_at timestamptz NOT NULL DEFAULT now(),
 token uuid, lease_until timestamptz, claimed_version integer, policy_version integer, client_version integer, attempts integer NOT NULL DEFAULT 0, plan jsonb,
 FOREIGN KEY(session,chat_wid) REFERENCES public.alk_wa_agent_conversations(session,chat_wid)
);
CREATE UNIQUE INDEX alk_wa_agent_one_running ON public.alk_wa_agent_jobs(session,chat_wid) WHERE status='running';
CREATE UNIQUE INDEX alk_wa_agent_one_queued ON public.alk_wa_agent_jobs(session,chat_wid) WHERE status='queued';
CREATE INDEX alk_wa_agent_due ON public.alk_wa_agent_jobs(run_after) WHERE status='queued';
CREATE TABLE public.alk_wa_agent_review (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), job_id uuid NOT NULL REFERENCES public.alk_wa_agent_jobs(id),
 session text NOT NULL, chat_wid text NOT NULL, client_id uuid NOT NULL REFERENCES public.records(id),
 kind text NOT NULL CHECK(kind IN ('question','handoff','visit_request','visit_report','preferences')),
 payload jsonb NOT NULL, status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','answered','handled')),
 answer text, answered_by uuid, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(job_id,kind,payload)
);
CREATE TABLE public.alk_wa_agent_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), job_id uuid NOT NULL REFERENCES public.alk_wa_agent_jobs(id),
 session text NOT NULL, chat_wid text NOT NULL, client_id uuid NOT NULL REFERENCES public.records(id),
 sequence integer NOT NULL, payload jsonb NOT NULL, conversation_version integer NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','failed','uncertain','cancelled')),
 token uuid, lease_until timestamptz, provider_id text, reconcile_error text, resolution jsonb, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(job_id,sequence)
);
CREATE INDEX alk_wa_agent_client_review ON public.alk_wa_agent_review(client_id,created_at DESC) WHERE status IN ('open','answered');
CREATE INDEX alk_wa_agent_client_conversations ON public.alk_wa_agent_conversations(client_id,updated_at DESC);
CREATE INDEX alk_wa_agent_delivery_exceptions ON public.alk_wa_agent_outbox(client_id,created_at DESC) WHERE resolution IS NULL AND (status IN ('failed','uncertain') OR reconcile_error IS NOT NULL);
CREATE INDEX alk_wa_agent_failed_jobs ON public.alk_wa_agent_jobs(session,chat_wid,created_at DESC) WHERE status='failed';
CREATE INDEX alk_wa_agent_pending_send ON public.alk_wa_agent_outbox(created_at,sequence) WHERE status='pending';

DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['alk_wa_agent_policy','alk_wa_agent_projects','alk_wa_agent_conversations','alk_wa_agent_events','alk_wa_agent_jobs','alk_wa_agent_review','alk_wa_agent_outbox'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',t);
 EXECUTE format('GRANT ALL ON public.%I TO service_role',t);
 END LOOP;
END $$;

CREATE FUNCTION alkhoyool_private.wa_agent_number(p jsonb) RETURNS numeric LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN p#>>'{}' ~ '^[0-9]+(\.[0-9]+)?$' THEN (p#>>'{}')::numeric ELSE NULL END
$$;
CREATE FUNCTION alkhoyool_private.wa_agent_project(p text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $$
 SELECT CASE WHEN m.name='all_projects' THEN r.id WHEN m.name='our_projects' THEN nullif(alkhoyool_private.sales_id(r.data->'project'),'')::uuid END
 FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE r.id::text=p AND m.name IN ('all_projects','our_projects')
$$;
CREATE FUNCTION alkhoyool_private.wa_agent_label(p text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p ~ '^[0-9a-fA-F-]{36}$' THEN (SELECT coalesce(r.data->>'district_name',r.data->>'city_name',r.data->>'name') FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE r.id::text=p AND m.name IN ('cities','districts')) ELSE p END
$$;
CREATE FUNCTION alkhoyool_private.wa_agent_gate(p_session text,p_chat text,p_at timestamptz DEFAULT now(),p_delivery boolean DEFAULT false,p_handoff boolean DEFAULT false) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $$
DECLARE p jsonb; c public.alk_wa_agent_conversations; phone text; local_time timestamp; inside boolean;
BEGIN
 SELECT config INTO p FROM public.alk_wa_agent_policy WHERE id AND runtime_enabled;
 IF p IS NULL OR p->>'mode'='off' THEN RETURN false; END IF;
 SELECT * INTO c FROM public.alk_wa_agent_conversations WHERE session=p_session AND chat_wid=p_chat;
 IF NOT FOUND OR (c.status<>'active' AND NOT(p_handoff AND c.status='human')) OR (CASE WHEN p_delivery THEN c.turns > (p->>'max_turns')::integer ELSE c.turns >= (p->>'max_turns')::integer END) THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.alk_whatsapp_connections WHERE session_name=p_session AND purpose='sales' AND pairing_enabled AND inbound_enabled AND paired_phone=expected_phone AND paired_phone IS NOT NULL) THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.alk_wa_agent_projects WHERE enabled) THEN RETURN false; END IF;
 IF p->>'mode'='test' THEN
 SELECT '+'||public.ksa_phone_canon(data->>'phone_number') INTO phone FROM public.records WHERE id=c.client_id;
 IF phone IS NULL OR NOT coalesce(p->'test_phones','[]') ? phone THEN RETURN false; END IF;
 END IF;
 local_time:=p_at AT TIME ZONE 'Asia/Riyadh';
 inside:=(p->'work_days') @> to_jsonb(ARRAY[extract(isodow FROM local_time)::integer]) AND extract(hour FROM local_time)>=(p->>'start_hour')::integer AND extract(hour FROM local_time)<(p->>'end_hour')::integer;
 RETURN p->>'schedule_mode'='always' OR (p->>'schedule_mode'='inside_hours' AND inside) OR (p->>'schedule_mode'='outside_hours' AND NOT inside);
END $$;

CREATE FUNCTION alkhoyool_private.wa_agent_settings() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $$
BEGIN
 IF NOT alkhoyool_private.sales_manager() THEN RAISE EXCEPTION 'Sales manager required' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('policy',(SELECT config||jsonb_build_object('version',version,'runtime_enabled',runtime_enabled) FROM public.alk_wa_agent_policy WHERE id),
 'projects',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id,'name',r.data->>'project_name','enabled',coalesce(a.enabled,false),'knowledge',coalesce(a.knowledge,'{}'),'assets',coalesce((SELECT jsonb_agg(jsonb_build_object('id',f.id,'name',f.original_name)) FROM public.files f WHERE f.status='active' AND f.storage_bucket='wassel-files' AND (f.mime_type='application/pdf' OR f.mime_type LIKE 'image/%') AND alkhoyool_private.wa_agent_project(f.record_id::text)=r.id),'[]'))) FROM public.records r JOIN public.models m ON m.id=r.model_id LEFT JOIN public.alk_wa_agent_projects a ON a.project_id=r.id WHERE m.name='all_projects'),'[]'));
END $$;
CREATE FUNCTION alkhoyool_private.wa_agent_save(p_policy jsonb,p_projects jsonb,p_version integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $$
DECLARE v integer; item jsonb; pid uuid; k jsonb; phone text; asset text;
BEGIN
 IF NOT alkhoyool_private.sales_manager() THEN RAISE EXCEPTION 'Sales manager required' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_policy) IS DISTINCT FROM 'object' OR jsonb_typeof(p_projects) IS DISTINCT FROM 'array' OR jsonb_array_length(p_projects)>200 THEN RAISE EXCEPTION 'Invalid agent draft'; END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(p_policy))<>7 OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_policy) x WHERE x NOT IN ('mode','test_phones','schedule_mode','work_days','start_hour','end_hour','max_turns')) THEN RAISE EXCEPTION 'Only policy draft fields allowed'; END IF;
 IF coalesce(p_policy->>'mode','') NOT IN ('off','test','on') OR coalesce(p_policy->>'schedule_mode','') NOT IN ('always','inside_hours','outside_hours') OR jsonb_typeof(p_policy->'work_days') IS DISTINCT FROM 'array' OR jsonb_typeof(p_policy->'test_phones') IS DISTINCT FROM 'array' OR jsonb_typeof(p_policy->'max_turns') IS DISTINCT FROM 'number' OR jsonb_typeof(p_policy->'start_hour') IS DISTINCT FROM 'number' OR jsonb_typeof(p_policy->'end_hour') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'Invalid agent policy'; END IF;
 IF p_policy->>'start_hour' !~ '^[0-9]+$' OR p_policy->>'end_hour' !~ '^[0-9]+$' OR p_policy->>'max_turns' !~ '^[0-9]+$' OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_policy->'work_days') x WHERE jsonb_typeof(x) IS DISTINCT FROM 'number' OR x::text !~ '^[1-7]$') THEN RAISE EXCEPTION 'Whole numeric hours, days and turn limits required'; END IF;
 IF (p_policy->>'start_hour')::integer NOT BETWEEN 0 AND 23 OR (p_policy->>'end_hour')::integer NOT BETWEEN 1 AND 24 OR (p_policy->>'end_hour')::integer <= (p_policy->>'start_hour')::integer OR (p_policy->>'max_turns')::integer NOT BETWEEN 1 AND 100 OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_policy->'work_days') x WHERE x::integer NOT BETWEEN 1 AND 7) THEN RAISE EXCEPTION 'Invalid hours, days or turn limit'; END IF;
 IF jsonb_array_length(p_policy->'test_phones')>100 THEN RAISE EXCEPTION 'Too many test numbers'; END IF;
 FOR phone IN SELECT jsonb_array_elements_text(p_policy->'test_phones') LOOP IF phone !~ '^\+[1-9][0-9]{7,14}$' THEN RAISE EXCEPTION 'Test phone must use exact country code'; END IF; END LOOP;
 SELECT version INTO v FROM public.alk_wa_agent_policy WHERE id FOR UPDATE;
 IF v<>p_version THEN RAISE EXCEPTION 'version_mismatch'; END IF;
 UPDATE public.alk_wa_agent_projects SET enabled=false;
 FOR item IN SELECT jsonb_array_elements(p_projects) LOOP
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(item) x WHERE x NOT IN ('id','enabled','knowledge')) OR jsonb_typeof(item->'enabled') IS DISTINCT FROM 'boolean' OR jsonb_typeof(item->'knowledge') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid project approval'; END IF;
 pid:=(item->>'id')::uuid;k:=item->'knowledge';
 IF NOT EXISTS(SELECT 1 FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE r.id=pid AND m.name='all_projects') THEN RAISE EXCEPTION 'Only canonical own project records can be approved'; END IF;
 IF length(k::text)>20000 OR EXISTS(SELECT 1 FROM jsonb_object_keys(k) x WHERE x NOT IN ('faq','payment_plan','handover','verified_plan_notes','measured_distances','customer_asset_ids','city','district','readiness')) OR k::text ~* 'https?://|service_role|api_key|password' THEN RAISE EXCEPTION 'Only reviewed customer knowledge, without URLs or credentials'; END IF;
 IF k ? 'customer_asset_ids' THEN
 IF jsonb_typeof(k->'customer_asset_ids')<>'array' OR jsonb_array_length(k->'customer_asset_ids')>4 THEN RAISE EXCEPTION 'Up to four approved customer files'; END IF;
 FOR asset IN SELECT jsonb_array_elements_text(k->'customer_asset_ids') LOOP
 IF NOT EXISTS(SELECT 1 FROM public.files f WHERE f.id::text=asset AND f.status='active' AND f.storage_bucket='wassel-files' AND (f.record_id=pid OR alkhoyool_private.wa_agent_project(f.record_id::text)=pid) AND (f.mime_type='application/pdf' OR f.mime_type LIKE 'image/%')) THEN RAISE EXCEPTION 'Customer asset must be an active private file linked to this project'; END IF;
 END LOOP; END IF;
 INSERT INTO public.alk_wa_agent_projects(project_id,enabled,knowledge) VALUES(pid,(item->>'enabled')::boolean,k) ON CONFLICT(project_id) DO UPDATE SET enabled=EXCLUDED.enabled,knowledge=EXCLUDED.knowledge,version=alk_wa_agent_projects.version+1;
 END LOOP;
 UPDATE public.alk_wa_agent_policy SET config=p_policy,version=version+1 WHERE id;
 UPDATE public.alk_wa_agent_outbox SET status='cancelled' WHERE status='pending'; -- Review changes invalidate prepared sends.
 RETURN alkhoyool_private.wa_agent_settings();
END $$;

CREATE FUNCTION alkhoyool_private.wa_agent_enqueue(p_session text,p_message text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $$
DECLARE m public.chat_messages; cid uuid; c public.alk_wa_agent_conversations; job uuid;
BEGIN
 SELECT * INTO m FROM public.chat_messages WHERE id=p_message AND device_id=p_session AND flow='in' AND chat_wid NOT LIKE '%@g.us';
 IF NOT FOUND THEN RAISE EXCEPTION 'Incoming message/session not found'; END IF;
 SELECT nullif(alkhoyool_private.sales_id(r.data->'client_link'),'')::uuid INTO cid FROM public.records r JOIN public.models mo ON mo.id=r.model_id WHERE r.id=m.conversation_record_id AND mo.name='chats';
 IF cid IS NULL OR NOT EXISTS(SELECT 1 FROM public.records r JOIN public.models mo ON mo.id=r.model_id WHERE r.id=cid AND mo.name='clients') THEN RETURN '{"queued":false,"reason":"client_required"}'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.alk_whatsapp_connections WHERE session_name=p_session AND purpose='sales') THEN RETURN '{"queued":false,"reason":"sales_session_required"}'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-wa-agent:'||p_session||':'||m.chat_wid,0));
 INSERT INTO public.alk_wa_agent_events(session,message_id) VALUES(p_session,p_message) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN '{"queued":false,"reason":"duplicate"}'; END IF;
 SELECT * INTO c FROM public.alk_wa_agent_conversations WHERE session=p_session AND chat_wid=m.chat_wid FOR UPDATE;
 IF FOUND AND c.client_id<>cid THEN RAISE EXCEPTION 'Conversation client identity changed; human review required'; END IF;
 IF FOUND AND m.date<c.last_inbound THEN RETURN '{"queued":false,"reason":"older_message"}'; END IF;
 INSERT INTO public.alk_wa_agent_conversations(session,chat_wid,client_id,last_inbound,status) VALUES(p_session,m.chat_wid,cid,m.date,CASE WHEN EXISTS(SELECT 1 FROM public.chat_messages h WHERE h.device_id=p_session AND h.chat_wid=m.chat_wid AND h.flow='out' AND h.send_source IS DISTINCT FROM 'ai' AND h.kind NOT IN ('reaction','revoked','notification','call_log','protocol') AND NOT EXISTS(SELECT 1 FROM public.alk_wa_agent_outbox o WHERE o.provider_id=h.id)) THEN 'human' ELSE 'active' END)
 ON CONFLICT(session,chat_wid) DO UPDATE SET last_inbound=EXCLUDED.last_inbound,version=alk_wa_agent_conversations.version+1,updated_at=now();
 UPDATE public.alk_wa_agent_outbox SET status='cancelled' WHERE session=p_session AND chat_wid=m.chat_wid AND status='pending';
 IF NOT alkhoyool_private.wa_agent_gate(p_session,m.chat_wid) THEN RETURN '{"queued":false,"reason":"policy_blocked"}'; END IF;
 INSERT INTO public.alk_wa_agent_jobs(session,chat_wid) VALUES(p_session,m.chat_wid)
 ON CONFLICT(session,chat_wid) WHERE status='queued' DO UPDATE SET run_after=least(alk_wa_agent_jobs.created_at+interval '60 seconds',now()+interval '8 seconds') RETURNING id INTO job;
 RETURN jsonb_build_object('queued',true,'job_id',job);
END $$;
CREATE FUNCTION alkhoyool_private.wa_agent_human(p_session text,p_message text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $$
DECLARE m public.chat_messages;
BEGIN
 SELECT * INTO m FROM public.chat_messages WHERE id=p_message AND device_id=p_session AND flow='out';
 IF NOT FOUND OR m.send_source='ai' OR EXISTS(SELECT 1 FROM public.alk_wa_agent_outbox WHERE provider_id=p_message) THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-wa-agent:'||p_session||':'||m.chat_wid,0));
 UPDATE public.alk_wa_agent_conversations SET status='human',version=version+1,updated_at=now() WHERE session=p_session AND chat_wid=m.chat_wid;
 UPDATE public.alk_wa_agent_outbox SET status='cancelled' WHERE session=p_session AND chat_wid=m.chat_wid AND status='pending';
 UPDATE public.alk_wa_agent_jobs SET status='suppressed' WHERE session=p_session AND chat_wid=m.chat_wid AND status='queued';
END $$;
CREATE FUNCTION alkhoyool_private.wa_agent_claim() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $$
DECLARE j public.alk_wa_agent_jobs;
BEGIN
 -- Recover model-only jobs. No provider effect has occurred until an outbox row is claimed.
 UPDATE public.alk_wa_agent_jobs SET status='failed' WHERE status='running' AND lease_until<now();
 SELECT * INTO j FROM public.alk_wa_agent_jobs q WHERE q.status='queued' AND q.run_after<=now() AND NOT EXISTS(SELECT 1 FROM public.alk_wa_agent_jobs r WHERE r.session=q.session AND r.chat_wid=q.chat_wid AND r.status='running') ORDER BY run_after,id LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF NOT alkhoyool_private.wa_agent_gate(j.session,j.chat_wid) THEN UPDATE public.alk_wa_agent_jobs SET status='suppressed' WHERE id=j.id;RETURN NULL; END IF;
 -- Two concurrent claimers cannot put the same conversation into running state.
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-wa-agent:'||j.session||':'||j.chat_wid,0));
 SELECT * INTO j FROM public.alk_wa_agent_jobs WHERE id=j.id AND status='queued' FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF NOT alkhoyool_private.wa_agent_gate(j.session,j.chat_wid) THEN UPDATE public.alk_wa_agent_jobs SET status='suppressed' WHERE id=j.id;RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM public.alk_wa_agent_jobs WHERE session=j.session AND chat_wid=j.chat_wid AND status='running') THEN RETURN NULL; END IF;
 UPDATE public.alk_wa_agent_jobs SET status='running',token=gen_random_uuid(),lease_until=now()+interval '120 seconds',attempts=attempts+1,
 claimed_version=(SELECT version FROM public.alk_wa_agent_conversations WHERE session=j.session AND chat_wid=j.chat_wid),policy_version=(SELECT version FROM public.alk_wa_agent_policy WHERE id),client_version=(SELECT r.version FROM public.records r JOIN public.alk_wa_agent_conversations c ON c.client_id=r.id WHERE c.session=j.session AND c.chat_wid=j.chat_wid) WHERE id=j.id RETURNING * INTO j;
 RETURN to_jsonb(j);
END $$;

CREATE FUNCTION alkhoyool_private.wa_agent_catalog() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $$
DECLARE projects jsonb; units jsonb; n integer;
BEGIN
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'name',r.data->>'project_name','city',coalesce(a.knowledge->>'city',alkhoyool_private.wa_agent_label(alkhoyool_private.sales_id(r.data->'city'))),'district',coalesce(a.knowledge->>'district',alkhoyool_private.wa_agent_label(alkhoyool_private.sales_id(r.data->'district'))),'readiness',a.knowledge->>'readiness','handover',a.knowledge->>'handover','knowledge',a.knowledge,'revision',r.version::text||':'||a.version::text)),'[]') INTO projects FROM public.alk_wa_agent_projects a JOIN public.records r ON r.id=a.project_id JOIN public.models m ON m.id=r.model_id WHERE a.enabled AND m.name='all_projects';
 SELECT count(*) INTO n FROM public.records r JOIN public.models m ON m.id=r.model_id JOIN public.alk_wa_agent_projects a ON a.project_id=alkhoyool_private.wa_agent_project(alkhoyool_private.sales_id(r.data->'project_id')) WHERE m.name='units' AND a.enabled AND r.data->>'unit_status' IN ('available','under_construction','متاح','متاحة');
 IF n>5000 THEN RAISE EXCEPTION 'Approved catalog exceeds safe context size; narrow project scope'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'project_id',a.project_id,'code',r.data->>'unit_code','type',r.data->>'unit_type','bedrooms',alkhoyool_private.wa_agent_number(r.data->'bedrooms'),'area',alkhoyool_private.wa_agent_number(r.data->'unit_area'),'price',alkhoyool_private.wa_agent_number(r.data->'total_price'),'floor',r.data->>'floor','components',CASE WHEN jsonb_typeof(r.data->'unit_components')='array' THEN r.data->'unit_components' ELSE '[]' END,'component_counts',coalesce((SELECT jsonb_agg(jsonb_build_object('component',x->>'component','quantity',alkhoyool_private.wa_agent_number(x->'quantity'))) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.data->'unit_component_counts')='array' THEN r.data->'unit_component_counts' ELSE '[]' END) x WHERE jsonb_typeof(x->'component')='string' AND alkhoyool_private.wa_agent_number(x->'quantity')>0 AND floor(alkhoyool_private.wa_agent_number(x->'quantity'))=alkhoyool_private.wa_agent_number(x->'quantity')),'[]'),'revision',r.version::text)),'[]') INTO units FROM public.records r JOIN public.models m ON m.id=r.model_id JOIN public.alk_wa_agent_projects a ON a.project_id=alkhoyool_private.wa_agent_project(alkhoyool_private.sales_id(r.data->'project_id')) WHERE m.name='units' AND a.enabled AND r.data->>'unit_status' IN ('available','under_construction','متاح','متاحة');
 RETURN jsonb_build_object('projects',projects,'units',units);
END $$;
CREATE FUNCTION alkhoyool_private.wa_agent_context(p_job uuid,p_token uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $$
DECLARE j public.alk_wa_agent_jobs;c public.alk_wa_agent_conversations; d jsonb; messages jsonb; calls jsonb;
BEGIN
 SELECT * INTO j FROM public.alk_wa_agent_jobs WHERE id=p_job AND token=p_token AND status='running' AND lease_until>now();
 IF NOT FOUND THEN RAISE EXCEPTION 'Stale job claim'; END IF;
 SELECT * INTO c FROM public.alk_wa_agent_conversations WHERE session=j.session AND chat_wid=j.chat_wid;
 SELECT data INTO d FROM public.records WHERE id=c.client_id;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'role',CASE WHEN s.flow='in' THEN 'customer' WHEN s.send_source='ai' THEN 'agent' ELSE 'human' END,'text',left(CASE WHEN s.kind='audio' THEN coalesce(nullif(s.transcript,''),'[MEDIA_UNTRANSCRIBED]') ELSE coalesce(nullif(s.body,''),nullif(s.transcript,''),nullif(s.media_caption,''),'[MEDIA_UNTRANSCRIBED]') END,4000),'at',s.date) ORDER BY s.date,s.created_at,s.id),'[]') INTO messages FROM (SELECT * FROM public.chat_messages WHERE chat_wid=j.chat_wid AND device_id=j.session AND kind NOT IN ('reaction','revoked','notification','call_log','protocol') ORDER BY date DESC,created_at DESC,id DESC LIMIT 40) s;
 SELECT coalesce(jsonb_agg(jsonb_build_object('at',coalesce(l.creation_time,x.created_at),'summary',left(coalesce(l.summary,x.data->>'ai_summary',x.data->>'ai_call_summary'),2000),'outcome',coalesce(x.data->>'call_result',x.data->>'status'),'transcript',left(coalesce(l.transcription->>'text',x.data->>'transcription_text',x.data->>'transcript'),4000)) ORDER BY coalesce(l.creation_time,x.created_at)),'[]') INTO calls FROM (SELECT r.* FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE m.name='phone_calls' AND alkhoyool_private.sales_id(r.data->'client_link')=c.client_id::text ORDER BY r.created_at DESC LIMIT 8) x LEFT JOIN public.call_logs l ON l.id=x.id AND (l.contact_id IS NULL OR l.contact_id=c.client_id);
 RETURN alkhoyool_private.wa_agent_catalog()||jsonb_build_object('session',j.session,'chat_wid',j.chat_wid,'client_id',c.client_id,'now',now(),'messages',messages,'calls',calls,'client_preferences',jsonb_build_object('preferred_unit_type',d->'preferred_unit_type','budget',d->'budget','preferred_area',d->'preferred_area','preferred_bedrooms',d->'preferred_bedrooms','purchase_objective',d->'purchase_objective','preferred_readiness',d->'preferred_readiness','preferred_amenities',d->'preferred_amenities','preference_profiles',d->'preference_profiles','active_profile_id',d->'active_profile_id'),'main_project',d->>'main_project_id','original_attribution',jsonb_build_object('source',coalesce(d->'creation_source',d->'source'),'campaign_id',coalesce(nullif(d->'original_campaign_id','null'::jsonb),d->'campaign_id'),'ad_id',coalesce(nullif(d->'original_ad_id','null'::jsonb),d->'ad_id'),'form_id',coalesce(nullif(d->'original_form_id','null'::jsonb),d->'form_id'),'project_id',d->'form_project_id'),
 'commitments',coalesce(c.memory->'commitments','[]'),'asked',coalesce(c.memory->'asked','[]'),'sent_projects',coalesce(c.memory->'sent_projects','[]'),
 'pending_questions',coalesce((SELECT jsonb_agg(payload->>'question') FROM public.alk_wa_agent_review WHERE session=j.session AND chat_wid=j.chat_wid AND kind='question' AND status='open'),'[]'),
 'colleague_answers',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'question',payload->>'question','answer',answer,'project_id',payload->'project_id')) FROM public.alk_wa_agent_review WHERE session=j.session AND chat_wid=j.chat_wid AND kind='question' AND status='answered' AND (payload->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public.alk_wa_agent_projects ap WHERE ap.enabled AND ap.project_id::text=payload->>'project_id'))),'[]'));
END $$;

CREATE FUNCTION alkhoyool_private.wa_agent_commit(p_job uuid,p_token uuid,p_plan jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $$
DECLARE j public.alk_wa_agent_jobs;c public.alk_wa_agent_conversations; a jsonb; pid uuid; uid text; asset text; seq integer:=0; reply text; v_status text:='active'; v_version integer;
BEGIN
 SELECT * INTO j FROM public.alk_wa_agent_jobs WHERE id=p_job;
 IF NOT FOUND THEN RAISE EXCEPTION 'Stale job claim'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-wa-agent:'||j.session||':'||j.chat_wid,0));
 SELECT * INTO j FROM public.alk_wa_agent_jobs WHERE id=p_job FOR UPDATE;
 IF j.status='done' AND j.token=p_token THEN RETURN '{"committed":true,"duplicate":true}'; END IF;
 IF j.id IS NULL OR j.status<>'running' OR j.token IS DISTINCT FROM p_token OR j.lease_until<now() THEN RAISE EXCEPTION 'Stale job claim'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-wa-agent:'||j.session||':'||j.chat_wid,0));
 SELECT * INTO c FROM public.alk_wa_agent_conversations WHERE session=j.session AND chat_wid=j.chat_wid FOR UPDATE;
 IF c.version<>j.claimed_version OR j.client_version<>(SELECT r.version FROM public.records r WHERE id=c.client_id) OR j.policy_version<>(SELECT p.version FROM public.alk_wa_agent_policy p WHERE id) OR NOT alkhoyool_private.wa_agent_gate(j.session,j.chat_wid) THEN UPDATE public.alk_wa_agent_jobs SET status='suppressed' WHERE id=j.id;RETURN '{"committed":false,"reason":"changed_or_paused"}'; END IF;
 IF jsonb_typeof(p_plan) IS DISTINCT FROM 'object' OR jsonb_typeof(p_plan->'actions') IS DISTINCT FROM 'array' OR length(p_plan::text)>100000 OR jsonb_array_length(p_plan->'actions')>20 THEN RAISE EXCEPTION 'Invalid turn plan'; END IF;
 reply:=nullif(p_plan->>'reply','');IF length(reply)>420 THEN RAISE EXCEPTION 'Reply too long'; END IF;
 v_version:=c.version+1;
 FOR a IN SELECT jsonb_array_elements(p_plan->'actions') LOOP
 IF a->>'kind' NOT IN ('project','question','handoff','visit_request','visit_report','preferences','stop') THEN RAISE EXCEPTION 'Unknown agent action'; END IF;
 IF a->>'project_id' IS NOT NULL THEN
 pid:=(a->>'project_id')::uuid;
 IF NOT EXISTS(SELECT 1 FROM public.alk_wa_agent_projects WHERE project_id=pid AND enabled) THEN RAISE EXCEPTION 'Project outside approved scope'; END IF; END IF;
 IF a->>'kind'='project' THEN
 IF NOT EXISTS(SELECT 1 FROM public.records r JOIN public.alk_wa_agent_projects ap ON ap.project_id=r.id WHERE r.id=pid AND a->'revisions'->>r.id::text=r.version::text||':'||ap.version::text) THEN RAISE EXCEPTION 'Project facts changed'; END IF;
 FOR uid IN SELECT jsonb_array_elements_text(coalesce(a->'unit_ids','[]')) LOOP
 IF NOT EXISTS(SELECT 1 FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE r.id::text=uid AND m.name='units' AND alkhoyool_private.wa_agent_project(alkhoyool_private.sales_id(r.data->'project_id'))=pid AND r.data->>'unit_status' IN ('available','under_construction','متاح','متاحة') AND a->'revisions'->>uid=r.version::text) THEN RAISE EXCEPTION 'Unit unavailable, changed or outside project'; END IF;
 END LOOP;
 INSERT INTO public.alk_wa_agent_outbox(job_id,session,chat_wid,client_id,sequence,payload,conversation_version) VALUES(j.id,j.session,j.chat_wid,c.client_id,seq,a||jsonb_build_object('language',coalesce(p_plan->>'language','ar')),v_version);seq:=seq+1;
 FOR asset IN SELECT jsonb_array_elements_text(coalesce((SELECT knowledge->'customer_asset_ids' FROM public.alk_wa_agent_projects WHERE project_id=pid),'[]')) LOOP
 INSERT INTO public.alk_wa_agent_outbox(job_id,session,chat_wid,client_id,sequence,payload,conversation_version) VALUES(j.id,j.session,j.chat_wid,c.client_id,seq,jsonb_build_object('kind','media','project_id',pid,'file_id',asset,'revisions',a->'revisions','language',coalesce(p_plan->>'language','ar')),v_version);seq:=seq+1; END LOOP;
 ELSIF a->>'kind'='stop' THEN v_status:='stopped';reply:=NULL;
 ELSE
 INSERT INTO public.alk_wa_agent_review(job_id,session,chat_wid,client_id,kind,payload) VALUES(j.id,j.session,j.chat_wid,c.client_id,a->>'kind',a);
 IF a->>'kind'='handoff' THEN v_status:='human'; END IF;
 END IF;
 END LOOP;
 -- Handoff replies are still staged once, but cannot contain projects or subsequent autonomous turns.
 IF v_status<>'active' THEN DELETE FROM public.alk_wa_agent_outbox WHERE job_id=j.id; END IF;
 IF reply IS NOT NULL THEN INSERT INTO public.alk_wa_agent_outbox(job_id,session,chat_wid,client_id,sequence,payload,conversation_version) VALUES(j.id,j.session,j.chat_wid,c.client_id,seq,jsonb_build_object('kind','text','text',reply,'handoff_ack',v_status='human','relayed_question_ids',coalesce(p_plan->'relayed_question_ids','[]')),v_version); END IF;
 UPDATE public.alk_wa_agent_conversations SET status=v_status,turns=turns+1,version=v_version,memory=memory||jsonb_build_object('asked',coalesce(memory->'asked','[]')||CASE WHEN reply ~ '[?؟]' THEN jsonb_build_array(reply) ELSE '[]' END),updated_at=now() WHERE session=j.session AND chat_wid=j.chat_wid;
 UPDATE public.alk_wa_agent_jobs SET status='done',plan=p_plan WHERE id=j.id;
 RETURN jsonb_build_object('committed',true,'outbox_count',(SELECT count(*) FROM public.alk_wa_agent_outbox WHERE job_id=j.id));
END $$;

CREATE FUNCTION alkhoyool_private.wa_agent_feed(p_client uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $$
BEGIN
 IF NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE='42501'; END IF;
 IF p_client IS NOT NULL AND NOT alkhoyool_private.sales_client_access(p_client) THEN RAISE EXCEPTION 'Client access denied' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('jobs',coalesce((SELECT jsonb_agg(to_jsonb(x)-'token'-'plan') FROM (SELECT j.*,c.client_id FROM public.alk_wa_agent_jobs j JOIN public.alk_wa_agent_conversations c USING(session,chat_wid) WHERE j.status='failed' AND (p_client IS NULL OR c.client_id=p_client) AND alkhoyool_private.sales_client_access(c.client_id) ORDER BY j.created_at DESC LIMIT 50) x),'[]'),'review',coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM (SELECT * FROM public.alk_wa_agent_review WHERE status IN ('open','answered') AND (p_client IS NULL OR client_id=p_client) AND alkhoyool_private.sales_client_access(client_id) ORDER BY created_at DESC LIMIT 100) x),'[]'),
 'deliveries',coalesce((SELECT jsonb_agg(to_jsonb(x)-'token') FROM (SELECT * FROM public.alk_wa_agent_outbox WHERE resolution IS NULL AND (status IN ('failed','uncertain') OR reconcile_error IS NOT NULL) AND (p_client IS NULL OR client_id=p_client) AND alkhoyool_private.sales_client_access(client_id) ORDER BY created_at DESC LIMIT 50) x),'[]'),
 'conversations',coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM (SELECT * FROM public.alk_wa_agent_conversations WHERE (p_client IS NULL OR client_id=p_client) AND alkhoyool_private.sales_client_access(client_id) ORDER BY updated_at DESC LIMIT 100) x),'[]'));
END $$;
CREATE FUNCTION alkhoyool_private.wa_agent_review(p_id uuid,p_action text,p_answer text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $$
DECLARE r public.alk_wa_agent_review;c public.alk_wa_agent_conversations;
BEGIN
 SELECT * INTO r FROM public.alk_wa_agent_review WHERE id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Review item access denied' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-wa-agent:'||r.session||':'||r.chat_wid,0));
 SELECT * INTO r FROM public.alk_wa_agent_review WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR NOT alkhoyool_private.sales_client_access(r.client_id) THEN RAISE EXCEPTION 'Review item access denied' USING ERRCODE='42501'; END IF;
 IF r.status<>'open' THEN RAISE EXCEPTION 'Review item already handled'; END IF;
 IF p_action='answer' AND r.kind='question' THEN
 IF length(trim(coalesce(p_answer,''))) NOT BETWEEN 1 AND 1200 THEN RAISE EXCEPTION 'A factual answer is required'; END IF;
 UPDATE public.alk_wa_agent_review SET status='answered',answer=trim(p_answer),answered_by=alkhoyool_private.sales_actor(),updated_at=now() WHERE id=r.id;
 SELECT * INTO c FROM public.alk_wa_agent_conversations WHERE session=r.session AND chat_wid=r.chat_wid;
 IF c.status='active' AND alkhoyool_private.wa_agent_gate(r.session,r.chat_wid) THEN
 UPDATE public.alk_wa_agent_conversations SET version=version+1 WHERE session=r.session AND chat_wid=r.chat_wid;
 UPDATE public.alk_wa_agent_outbox SET status='cancelled' WHERE session=r.session AND chat_wid=r.chat_wid AND status='pending';
 INSERT INTO public.alk_wa_agent_jobs(session,chat_wid) VALUES(r.session,r.chat_wid) ON CONFLICT(session,chat_wid) WHERE status='queued' DO NOTHING; END IF;
 ELSIF p_action='handled' THEN UPDATE public.alk_wa_agent_review SET status='handled',updated_at=now() WHERE id=r.id;
 ELSE RAISE EXCEPTION 'Unsupported review action'; END IF;
 RETURN jsonb_build_object('ok',true,'client_changed',false,'appointment_confirmed',false);
END $$;
CREATE FUNCTION alkhoyool_private.wa_agent_control(p_session text,p_chat text,p_action text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $$
DECLARE c public.alk_wa_agent_conversations;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-wa-agent:'||p_session||':'||p_chat,0));
 SELECT * INTO c FROM public.alk_wa_agent_conversations WHERE session=p_session AND chat_wid=p_chat FOR UPDATE;
 IF NOT FOUND OR NOT alkhoyool_private.sales_client_access(c.client_id) THEN RAISE EXCEPTION 'Conversation access denied' USING ERRCODE='42501'; END IF;
 IF p_action NOT IN ('pause','resume') THEN RAISE EXCEPTION 'Unsupported conversation action'; END IF;
 UPDATE public.alk_wa_agent_conversations SET status=CASE WHEN p_action='pause' THEN 'paused' ELSE 'active' END,turns=CASE WHEN p_action='resume' THEN 0 ELSE turns END,version=version+1,updated_at=now() WHERE session=p_session AND chat_wid=p_chat;
 UPDATE public.alk_wa_agent_outbox SET status='cancelled' WHERE session=p_session AND chat_wid=p_chat AND status='pending';
 -- Resume is an explicit operator choice, not a send or a replay of old messages.
END $$;

CREATE FUNCTION alkhoyool_private.wa_agent_delivery_claim() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $$
DECLARE o public.alk_wa_agent_outbox;c public.alk_wa_agent_conversations;a jsonb;uid text;
BEGIN
 UPDATE public.alk_wa_agent_outbox SET status='uncertain' WHERE status='sending' AND lease_until<now();
 SELECT * INTO o FROM public.alk_wa_agent_outbox q WHERE status='pending' AND NOT EXISTS(SELECT 1 FROM public.alk_wa_agent_outbox x WHERE x.session=q.session AND x.chat_wid=q.chat_wid AND (x.status IN ('sending','uncertain','failed') OR (x.job_id=q.job_id AND x.sequence<q.sequence AND x.status<>'sent'))) ORDER BY created_at,sequence LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-wa-agent:'||o.session||':'||o.chat_wid,0));
 SELECT * INTO o FROM public.alk_wa_agent_outbox WHERE id=o.id AND status='pending' FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO c FROM public.alk_wa_agent_conversations WHERE session=o.session AND chat_wid=o.chat_wid;
 IF c.version<>o.conversation_version OR NOT alkhoyool_private.wa_agent_gate(o.session,o.chat_wid,now(),true,coalesce((o.payload->>'handoff_ack')::boolean,false)) THEN UPDATE public.alk_wa_agent_outbox SET status='cancelled' WHERE job_id=o.job_id AND status='pending';RETURN NULL; END IF;
 a:=o.payload;
 IF a->>'kind' IN ('project','media') THEN
 IF NOT EXISTS(SELECT 1 FROM public.records r JOIN public.alk_wa_agent_projects p ON p.project_id=r.id WHERE r.id::text=a->>'project_id' AND p.enabled AND a->'revisions'->>r.id::text=r.version::text||':'||p.version::text) THEN UPDATE public.alk_wa_agent_outbox SET status='cancelled' WHERE job_id=o.job_id AND status='pending';UPDATE public.alk_wa_agent_outbox SET reconcile_error='Prepared inventory or approved material changed; inspect cancelled package' WHERE id=o.id; RETURN NULL; END IF;
 FOR uid IN SELECT jsonb_array_elements_text(coalesce(a->'unit_ids','[]')) LOOP
 IF NOT EXISTS(SELECT 1 FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE r.id::text=uid AND m.name='units' AND r.data->>'unit_status' IN ('available','under_construction','متاح','متاحة') AND alkhoyool_private.wa_agent_project(alkhoyool_private.sales_id(r.data->'project_id'))::text=a->>'project_id' AND a->'revisions'->>uid=r.version::text) THEN UPDATE public.alk_wa_agent_outbox SET status='cancelled' WHERE job_id=o.job_id AND status='pending';UPDATE public.alk_wa_agent_outbox SET reconcile_error='Prepared inventory or approved material changed; inspect cancelled package' WHERE id=o.id;RETURN NULL; END IF; END LOOP;
 IF a->>'kind'='media' AND NOT EXISTS(SELECT 1 FROM public.files f WHERE f.id::text=a->>'file_id' AND f.status='active' AND f.storage_bucket='wassel-files' AND alkhoyool_private.wa_agent_project(f.record_id::text)::text=a->>'project_id' AND (SELECT knowledge->'customer_asset_ids' FROM public.alk_wa_agent_projects WHERE project_id=alkhoyool_private.wa_agent_project(f.record_id::text)) ? f.id::text) THEN UPDATE public.alk_wa_agent_outbox SET status='cancelled' WHERE job_id=o.job_id AND status='pending';UPDATE public.alk_wa_agent_outbox SET reconcile_error='Prepared inventory or approved material changed; inspect cancelled package' WHERE id=o.id;RETURN NULL; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM public.alk_wa_agent_outbox WHERE session=o.session AND chat_wid=o.chat_wid AND status='sending') THEN RETURN NULL; END IF;
 UPDATE public.alk_wa_agent_outbox SET status='sending',token=gen_random_uuid(),lease_until=now()+interval '90 seconds' WHERE id=o.id RETURNING * INTO o;
 RETURN to_jsonb(o);
END $$;
CREATE FUNCTION alkhoyool_private.wa_agent_delivery_finish(p_id uuid,p_token uuid,p_provider text,p_uncertain boolean DEFAULT false) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $$
DECLARE o public.alk_wa_agent_outbox;
BEGIN
 SELECT * INTO o FROM public.alk_wa_agent_outbox WHERE id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Stale delivery claim'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-wa-agent:'||o.session||':'||o.chat_wid,0));
 SELECT * INTO o FROM public.alk_wa_agent_outbox WHERE id=p_id FOR UPDATE;
 IF o.status='sent' AND o.token=p_token AND o.provider_id=p_provider THEN RETURN; END IF;
 IF o.token IS DISTINCT FROM p_token OR o.status NOT IN ('sending','uncertain') THEN RAISE EXCEPTION 'Stale delivery claim'; END IF;
 IF p_provider IS NOT NULL AND length(p_provider) NOT BETWEEN 1 AND 300 THEN RAISE EXCEPTION 'Invalid receipt'; END IF;
 UPDATE public.alk_wa_agent_outbox SET status=CASE WHEN p_provider IS NOT NULL THEN 'sent' WHEN p_uncertain THEN 'uncertain' ELSE 'failed' END,provider_id=p_provider WHERE id=p_id;
 IF p_provider IS NOT NULL AND o.payload->>'kind'='project' THEN
 UPDATE public.alk_wa_agent_conversations SET memory=jsonb_set(memory,'{sent_projects}',coalesce(memory->'sent_projects','[]')||jsonb_build_array(o.payload->>'project_id')) WHERE session=o.session AND chat_wid=o.chat_wid; END IF;
 IF p_provider IS NOT NULL AND o.payload->>'kind'='text' THEN UPDATE public.alk_wa_agent_review SET status='handled',updated_at=now() WHERE kind='question' AND status='answered' AND session=o.session AND chat_wid=o.chat_wid AND coalesce(o.payload->'relayed_question_ids','[]') ? id::text; END IF;
END $$;

CREATE FUNCTION alkhoyool_private.wa_agent_delivery_ready(p_id uuid,p_token uuid) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $$
DECLARE o public.alk_wa_agent_outbox;c public.alk_wa_agent_conversations;j public.alk_wa_agent_jobs;u text;
BEGIN
 SELECT * INTO o FROM public.alk_wa_agent_outbox WHERE id=p_id AND token=p_token AND status='sending' AND lease_until>now(); IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO c FROM public.alk_wa_agent_conversations WHERE session=o.session AND chat_wid=o.chat_wid;
 SELECT * INTO j FROM public.alk_wa_agent_jobs WHERE id=o.job_id;
 IF c.version<>o.conversation_version OR j.client_version<>(SELECT version FROM public.records WHERE id=c.client_id) OR j.policy_version<>(SELECT version FROM public.alk_wa_agent_policy WHERE id) OR NOT alkhoyool_private.wa_agent_gate(o.session,o.chat_wid,now(),true,coalesce((o.payload->>'handoff_ack')::boolean,false)) THEN RETURN false; END IF;
 IF o.payload->>'project_id' IS NOT NULL THEN
 IF NOT EXISTS(SELECT 1 FROM public.records r JOIN public.alk_wa_agent_projects a ON a.project_id=r.id WHERE r.id::text=o.payload->>'project_id' AND a.enabled AND o.payload->'revisions'->>r.id::text=r.version::text||':'||a.version::text) THEN RETURN false; END IF;
 FOR u IN SELECT jsonb_array_elements_text(coalesce(o.payload->'unit_ids','[]')) LOOP
 IF NOT EXISTS(SELECT 1 FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE r.id::text=u AND m.name='units' AND r.data->>'unit_status' IN ('available','under_construction','متاح','متاحة') AND alkhoyool_private.wa_agent_project(alkhoyool_private.sales_id(r.data->'project_id'))::text=o.payload->>'project_id' AND o.payload->'revisions'->>u=r.version::text) THEN RETURN false; END IF; END LOOP;
 IF o.payload->>'kind'='media' AND NOT EXISTS(SELECT 1 FROM public.files f JOIN public.alk_wa_agent_projects a ON a.project_id=alkhoyool_private.wa_agent_project(f.record_id::text) WHERE f.id::text=o.payload->>'file_id' AND f.status='active' AND f.storage_bucket='wassel-files' AND a.project_id::text=o.payload->>'project_id' AND a.knowledge->'customer_asset_ids' ? f.id::text) THEN RETURN false; END IF;
 END IF; RETURN true;
END $$;
CREATE FUNCTION alkhoyool_private.wa_agent_resolve(p_id uuid,p_note text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $$
DECLARE o public.alk_wa_agent_outbox;
BEGIN
 IF NOT alkhoyool_private.sales_manager() THEN RAISE EXCEPTION 'Sales manager required' USING ERRCODE='42501'; END IF;
 IF length(trim(coalesce(p_note,''))) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Review note required'; END IF;
 SELECT * INTO o FROM public.alk_wa_agent_outbox WHERE id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Delivery not found'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-wa-agent:'||o.session||':'||o.chat_wid,0));
 SELECT * INTO o FROM public.alk_wa_agent_outbox WHERE id=p_id FOR UPDATE;
 IF o.resolution IS NOT NULL OR (o.status NOT IN ('failed','uncertain') AND o.reconcile_error IS NULL) THEN RAISE EXCEPTION 'No unresolved delivery exception'; END IF;
 UPDATE public.alk_wa_agent_outbox SET status=CASE WHEN status='sent' THEN 'sent' ELSE 'cancelled' END,resolution=jsonb_build_object('previous_status',o.status,'note',trim(p_note),'by',alkhoyool_private.sales_actor(),'at',now()) WHERE id=p_id;
 UPDATE public.alk_wa_agent_outbox SET status='cancelled' WHERE session=o.session AND chat_wid=o.chat_wid AND status='pending';
 UPDATE public.alk_wa_agent_conversations SET status=CASE WHEN status='stopped' THEN 'stopped' ELSE 'paused' END,version=version+1 WHERE session=o.session AND chat_wid=o.chat_wid;
 UPDATE public.alk_wa_agent_jobs SET status='suppressed' WHERE session=o.session AND chat_wid=o.chat_wid AND status='queued';
 -- No resend and no fabricated receipt. Future automation requires explicit resume and a new message.
END $$;
CREATE FUNCTION public.alk_wa_agent_resolve(p_id uuid,p_note text) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private AS $$ SELECT alkhoyool_private.wa_agent_resolve(p_id,p_note) $$;
CREATE FUNCTION alkhoyool_private.wa_agent_reconcile_error(p_id uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$ UPDATE public.alk_wa_agent_outbox SET reconcile_error='Chat mirror or Sales reconciliation needs review; do not resend' WHERE id=p_id AND status='sent' $$;
CREATE FUNCTION alkhoyool_private.wa_agent_fail(p_job uuid,p_token uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN UPDATE public.alk_wa_agent_jobs SET status='failed' WHERE id=p_job AND token=p_token AND status='running'; END $$;
CREATE FUNCTION public.alk_wa_agent_fail(p_job uuid,p_token uuid) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private AS $$ SELECT alkhoyool_private.wa_agent_fail(p_job,p_token) $$;
CREATE FUNCTION public.alk_wa_agent_catalog() RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private AS $$ SELECT alkhoyool_private.wa_agent_catalog() $$;
CREATE FUNCTION public.alk_wa_agent_delivery_ready(p_id uuid,p_token uuid) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private AS $$ SELECT alkhoyool_private.wa_agent_delivery_ready(p_id,p_token) $$;
CREATE FUNCTION public.alk_wa_agent_reconcile_error(p_id uuid) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private AS $$ SELECT alkhoyool_private.wa_agent_reconcile_error(p_id) $$;

-- Public wrappers are caller-permission APIs; all elevated implementations stay private.
CREATE FUNCTION public.alk_wa_agent_settings() RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private AS $$ SELECT alkhoyool_private.wa_agent_settings() $$;
CREATE FUNCTION public.alk_wa_agent_save(p_policy jsonb,p_projects jsonb,p_version integer) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private AS $$ SELECT alkhoyool_private.wa_agent_save(p_policy,p_projects,p_version) $$;
CREATE FUNCTION public.alk_wa_agent_feed(p_client uuid DEFAULT NULL) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private AS $$ SELECT alkhoyool_private.wa_agent_feed(p_client) $$;
CREATE FUNCTION public.alk_wa_agent_review(p_id uuid,p_action text,p_answer text DEFAULT NULL) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private AS $$ SELECT alkhoyool_private.wa_agent_review(p_id,p_action,p_answer) $$;
CREATE FUNCTION public.alk_wa_agent_control(p_session text,p_chat text,p_action text) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private AS $$ SELECT alkhoyool_private.wa_agent_control(p_session,p_chat,p_action) $$;
CREATE FUNCTION public.alk_wa_agent_enqueue(p_session text,p_message text) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private AS $$ SELECT alkhoyool_private.wa_agent_enqueue(p_session,p_message) $$;
CREATE FUNCTION public.alk_wa_agent_human(p_session text,p_message text) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private AS $$ SELECT alkhoyool_private.wa_agent_human(p_session,p_message) $$;
CREATE FUNCTION public.alk_wa_agent_claim() RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private AS $$ SELECT alkhoyool_private.wa_agent_claim() $$;
CREATE FUNCTION public.alk_wa_agent_context(p_job uuid,p_token uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private AS $$ SELECT alkhoyool_private.wa_agent_context(p_job,p_token) $$;
CREATE FUNCTION public.alk_wa_agent_commit(p_job uuid,p_token uuid,p_plan jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private AS $$ SELECT alkhoyool_private.wa_agent_commit(p_job,p_token,p_plan) $$;
CREATE FUNCTION public.alk_wa_agent_delivery_claim() RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private AS $$ SELECT alkhoyool_private.wa_agent_delivery_claim() $$;
CREATE FUNCTION public.alk_wa_agent_delivery_finish(p_id uuid,p_token uuid,p_provider text,p_uncertain boolean DEFAULT false) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private AS $$ SELECT alkhoyool_private.wa_agent_delivery_finish(p_id,p_token,p_provider,p_uncertain) $$;
DO $$ DECLARE f record;browser boolean; BEGIN
 FOR f IN SELECT p.oid::regprocedure AS signature,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE (n.nspname='public' AND p.proname LIKE 'alk_wa_agent_%') OR (n.nspname='alkhoyool_private' AND p.proname LIKE 'wa_agent_%') LOOP
 EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',f.signature);
 browser:=f.proname IN ('alk_wa_agent_settings','alk_wa_agent_save','alk_wa_agent_feed','alk_wa_agent_review','alk_wa_agent_control','alk_wa_agent_resolve','wa_agent_resolve','wa_agent_settings','wa_agent_save','wa_agent_feed','wa_agent_review','wa_agent_control');
 IF browser THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',f.signature); ELSE EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f.signature); END IF;
 END LOOP;
END $$;
COMMIT;

BEGIN;
-- Independent telephony mapping. Provider credentials never enter the database.
CREATE TABLE public.alk_maqsam_agents (
 user_id uuid PRIMARY KEY REFERENCES public.users(id),
 email text NOT NULL UNIQUE CHECK(email=lower(trim(email)) AND email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
 enabled boolean NOT NULL DEFAULT true, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.alk_maqsam_assets (
 call_id uuid PRIMARY KEY REFERENCES public.call_logs(id), provider_id text NOT NULL UNIQUE,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','fetching','ready','error')),
 path text, bytes integer, sha256 text, attempts integer NOT NULL DEFAULT 0,
 next_retry_at timestamptz NOT NULL DEFAULT now(), lease uuid, lease_until timestamptz,
 error_code text, updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK (state<>'ready' OR (path IS NOT NULL AND bytes IS NOT NULL AND sha256 IS NOT NULL AND path=call_id::text||'.mp3' AND bytes>0 AND sha256 ~ '^[a-f0-9]{64}$'))
);
CREATE INDEX alk_maqsam_assets_retry ON public.alk_maqsam_assets(next_retry_at) WHERE state<>'ready';
CREATE TABLE public.alk_maqsam_sync (
 id boolean PRIMARY KEY DEFAULT true CHECK(id), cursor_at timestamptz NOT NULL DEFAULT now()-interval '48 hours',
 window_start timestamptz, window_end timestamptz, page integer NOT NULL DEFAULT 1,
 lease uuid, lease_until timestamptz, last_success_at timestamptz, last_error text, updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.alk_maqsam_sync(id) VALUES(true);
ALTER TABLE public.alk_maqsam_agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alk_maqsam_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alk_maqsam_sync ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_maqsam_agents,public.alk_maqsam_assets,public.alk_maqsam_sync FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.alk_maqsam_agents,public.alk_maqsam_assets,public.alk_maqsam_sync TO authenticated;
GRANT ALL ON public.alk_maqsam_agents,public.alk_maqsam_assets,public.alk_maqsam_sync TO service_role;
CREATE POLICY alk_maqsam_agent_read ON public.alk_maqsam_agents FOR SELECT TO authenticated
 USING (alkhoyool_private.sales_member() AND (alkhoyool_private.sales_manager() OR user_id=alkhoyool_private.sales_actor()));
CREATE POLICY alk_maqsam_asset_read ON public.alk_maqsam_assets FOR SELECT TO authenticated
 USING (EXISTS(SELECT 1 FROM public.call_logs c WHERE c.id=call_id));
CREATE POLICY alk_maqsam_sync_read ON public.alk_maqsam_sync FOR SELECT TO authenticated USING(alkhoyool_private.sales_manager());

-- Separate bucket has no browser policies: only authorized, short-lived API signing.
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 VALUES('maqsam-recordings','maqsam-recordings',false,26214400,ARRAY['audio/mpeg']);

CREATE FUNCTION alkhoyool_private.maqsam_context() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE actor uuid:=alkhoyool_private.sales_actor();
BEGIN
 IF actor IS NULL OR NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Active Sales access required'; END IF;
 RETURN jsonb_build_object('user_id',actor,'is_manager',alkhoyool_private.sales_manager(),
 'email',(SELECT email FROM alk_maqsam_agents WHERE user_id=actor AND enabled));
END $$;
CREATE FUNCTION public.alk_maqsam_context() RETURNS jsonb LANGUAGE sql SECURITY INVOKER
 SET search_path=pg_catalog,alkhoyool_private,pg_temp AS $$ SELECT alkhoyool_private.maqsam_context() $$;

CREATE FUNCTION alkhoyool_private.maqsam_client_phone(p_phone text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE phone text:=public.ksa_phone_canon(p_phone); hits integer;
BEGIN
 IF NOT alkhoyool_private.sales_member() OR phone !~ '^[1-9][0-9]{7,14}$' OR phone IS NULL THEN RAISE EXCEPTION 'Client unavailable'; END IF;
 SELECT count(*) INTO hits FROM records c JOIN models m ON m.id=c.model_id WHERE m.name='clients'
 AND public.ksa_phone_canon(c.data->>'phone_number')=phone AND alkhoyool_private.sales_client_access(c.id);
 IF hits<>1 THEN RAISE EXCEPTION 'Client unavailable or ambiguous'; END IF;
 RETURN phone;
END $$;
CREATE FUNCTION public.alk_maqsam_client_phone(p_phone text) RETURNS text LANGUAGE sql SECURITY INVOKER
 SET search_path=pg_catalog,alkhoyool_private,pg_temp AS $$ SELECT alkhoyool_private.maqsam_client_phone(p_phone) $$;

CREATE FUNCTION alkhoyool_private.maqsam_agent_save(p_user uuid,p_email text,p_enabled boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
BEGIN
 IF NOT alkhoyool_private.sales_manager() THEN RAISE EXCEPTION 'Sales manager required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM users u LEFT JOIN profiles p ON p.id=u.profile_id WHERE u.id=p_user AND u.is_active
 AND (coalesce(p.is_admin,false) OR EXISTS(SELECT 1 FROM alk_sales_agents a WHERE a.user_id=u.id))) THEN RAISE EXCEPTION 'Active Sales user required'; END IF;
 INSERT INTO alk_maqsam_agents(user_id,email,enabled) VALUES(p_user,lower(trim(p_email)),p_enabled)
 ON CONFLICT(user_id) DO UPDATE SET email=excluded.email,enabled=excluded.enabled,updated_at=now();
END $$;
CREATE FUNCTION public.alk_maqsam_agent_save(p_user uuid,p_email text,p_enabled boolean) RETURNS void LANGUAGE sql SECURITY INVOKER
 SET search_path=pg_catalog,alkhoyool_private,pg_temp AS $$ SELECT alkhoyool_private.maqsam_agent_save(p_user,p_email,p_enabled) $$;

-- Atomic call header + existing Sales lifecycle. Retries preserve non-provider notes.
CREATE FUNCTION alkhoyool_private.maqsam_ingest(p_id uuid,p_log jsonb,p_data jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE prior public.call_logs; merged jsonb; old_data jsonb; cid uuid; n integer;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-maqsam-call:'||p_id::text,0));
 IF p_log->>'provider' IS DISTINCT FROM 'maqsam' OR p_data->>'provider' IS DISTINCT FROM 'maqsam' OR p_data->>'call_id' IS DISTINCT FROM p_id::text OR p_log->>'id' IS DISTINCT FROM p_id::text THEN RAISE EXCEPTION 'Invalid Maqsam identity'; END IF;
 IF p_log->>'status' IS NULL OR p_log->>'status' NOT IN ('active','ringing','completed','missed','no_answer','cancelled','failed','rejected_by_callee') OR p_data->>'status' IS DISTINCT FROM p_log->>'status' OR p_data->>'direction' IS DISTINCT FROM p_log->>'direction' OR public.ksa_phone_canon(p_data->>'customer_phone') IS DISTINCT FROM public.ksa_phone_canon(p_log->>'contact_phone') THEN RAISE EXCEPTION 'Invalid Maqsam call fields'; END IF;
 SELECT * INTO prior FROM call_logs WHERE id=p_id;
 IF prior.id IS NOT NULL AND (prior.provider<>'maqsam' OR public.ksa_phone_canon(prior.contact_phone) IS DISTINCT FROM public.ksa_phone_canon(p_log->>'contact_phone')) THEN RAISE EXCEPTION 'Call identity mismatch'; END IF;
 IF prior.id IS NOT NULL AND prior.status NOT IN ('active','ringing') AND p_log->>'status' IN ('active','ringing') THEN RETURN p_id; END IF;
 merged:=coalesce(to_jsonb(prior),'{}'::jsonb)||p_log;
 INSERT INTO call_logs(id,channel_id,provider,direction,status,caller_number,callee_number,contact_phone,agent_user_id,agent_name,duration_seconds,summary,sentiment,transcription,raw_event,creation_time)
 VALUES(p_id,(merged->>'channel_id')::uuid,'maqsam',merged->>'direction',merged->>'status',merged->>'caller_number',merged->>'callee_number',merged->>'contact_phone',nullif(merged->>'agent_user_id','')::uuid,merged->>'agent_name',nullif(merged->>'duration_seconds','')::integer,merged->>'summary',merged->>'sentiment',merged->'transcription',merged->'raw_event',(merged->>'creation_time')::timestamptz)
 ON CONFLICT(id) DO UPDATE SET status=excluded.status,agent_user_id=excluded.agent_user_id,agent_name=excluded.agent_name,duration_seconds=excluded.duration_seconds,summary=excluded.summary,sentiment=excluded.sentiment,transcription=excluded.transcription,raw_event=excluded.raw_event,updated_at=now(),recording_url=NULL;
 SELECT data INTO old_data FROM records WHERE id=p_id;
 SELECT count(*), (array_agg(c.id ORDER BY c.created_at,c.id))[1] INTO n,cid FROM records c JOIN models m ON m.id=c.model_id
 WHERE m.name='clients' AND public.ksa_phone_canon(c.data->>'phone_number')=public.ksa_phone_canon(p_log->>'contact_phone');
 IF n>1 THEN RAISE EXCEPTION 'Multiple clients match this call'; END IF;
 merged:=coalesce(old_data,'{}'::jsonb)||p_data;
 IF cid IS NOT NULL THEN merged:=merged||jsonb_build_object('client_link',cid); END IF;
 PERFORM alkhoyool_private.sales_ingest_call(p_id,merged);
 RETURN p_id;
END $$;
CREATE FUNCTION public.alk_maqsam_ingest(p_id uuid,p_log jsonb,p_data jsonb) RETURNS uuid LANGUAGE sql SECURITY INVOKER
 SET search_path=pg_catalog,alkhoyool_private,pg_temp AS $$ SELECT alkhoyool_private.maqsam_ingest(p_id,p_log,p_data) $$;

CREATE FUNCTION alkhoyool_private.maqsam_asset_claim(p_id uuid,p_provider_id text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE token uuid:=gen_random_uuid(); result uuid;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM call_logs c WHERE c.id=p_id AND c.provider='maqsam' AND c.status NOT IN ('active','ringing') AND c.raw_event->>'maqsamId'=p_provider_id) THEN RAISE EXCEPTION 'Call cannot be archived'; END IF;
 INSERT INTO alk_maqsam_assets(call_id,provider_id) VALUES(p_id,p_provider_id) ON CONFLICT(call_id) DO NOTHING;
 UPDATE alk_maqsam_assets SET state='fetching',lease=token,lease_until=now()+interval '2 minutes',attempts=attempts+1,updated_at=now()
 WHERE call_id=p_id AND provider_id=p_provider_id AND state<>'ready' AND next_retry_at<=now() AND (lease_until IS NULL OR lease_until<now()) RETURNING lease INTO result;
 RETURN result;
END $$;
CREATE FUNCTION public.alk_maqsam_asset_claim(p_id uuid,p_provider_id text) RETURNS uuid LANGUAGE sql SECURITY INVOKER
 SET search_path=pg_catalog,alkhoyool_private,pg_temp AS $$ SELECT alkhoyool_private.maqsam_asset_claim(p_id,p_provider_id) $$;

CREATE FUNCTION alkhoyool_private.maqsam_asset_finish(p_id uuid,p_lease uuid,p_state text,p_path text,p_bytes integer,p_sha256 text,p_error text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF p_state NOT IN ('pending','ready','error') THEN RAISE EXCEPTION 'Invalid archive state'; END IF;
 UPDATE alk_maqsam_assets SET state=p_state,path=p_path,bytes=p_bytes,sha256=p_sha256,error_code=p_error,lease=NULL,lease_until=NULL,
 next_retry_at=now()+make_interval(secs=>least(3600,20*power(2,least(attempts-1,8)))::integer),updated_at=now()
 WHERE call_id=p_id AND lease=p_lease AND state='fetching';
 IF NOT FOUND THEN RAISE EXCEPTION 'Recording lease changed'; END IF;
END $$;
CREATE FUNCTION public.alk_maqsam_asset_finish(p_id uuid,p_lease uuid,p_state text,p_path text,p_bytes integer,p_sha256 text,p_error text) RETURNS void LANGUAGE sql SECURITY INVOKER
 SET search_path=pg_catalog,alkhoyool_private,pg_temp AS $$ SELECT alkhoyool_private.maqsam_asset_finish(p_id,p_lease,p_state,p_path,p_bytes,p_sha256,p_error) $$;

CREATE FUNCTION alkhoyool_private.maqsam_sync_claim() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE token uuid:=gen_random_uuid(); row public.alk_maqsam_sync;
BEGIN
 UPDATE alk_maqsam_sync SET lease=token,lease_until=now()+interval '5 minutes',
 window_start=coalesce(window_start,cursor_at-interval '1 hour'),window_end=coalesce(window_end,now()),updated_at=now()
 WHERE id AND (lease_until IS NULL OR lease_until<now()) RETURNING * INTO row;
 IF row.id IS NULL THEN RETURN NULL; END IF;
 RETURN to_jsonb(row);
END $$;
CREATE FUNCTION public.alk_maqsam_sync_claim() RETURNS jsonb LANGUAGE sql SECURITY INVOKER
 SET search_path=pg_catalog,alkhoyool_private,pg_temp AS $$ SELECT alkhoyool_private.maqsam_sync_claim() $$;
CREATE FUNCTION alkhoyool_private.maqsam_sync_finish(p_lease uuid,p_page integer,p_complete boolean,p_error text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 UPDATE alk_maqsam_sync SET cursor_at=CASE WHEN p_complete AND p_error IS NULL THEN window_end ELSE cursor_at END,
 window_start=CASE WHEN p_complete AND p_error IS NULL THEN NULL ELSE window_start END,
 window_end=CASE WHEN p_complete AND p_error IS NULL THEN NULL ELSE window_end END,
 page=CASE WHEN p_complete AND p_error IS NULL THEN 1 ELSE p_page END,
 last_success_at=CASE WHEN p_complete AND p_error IS NULL THEN now() ELSE last_success_at END,
 last_error=p_error,lease=NULL,lease_until=NULL,updated_at=now() WHERE id AND lease=p_lease;
 IF NOT FOUND THEN RAISE EXCEPTION 'Sync lease changed'; END IF;
END $$;
CREATE FUNCTION public.alk_maqsam_sync_finish(p_lease uuid,p_page integer,p_complete boolean,p_error text) RETURNS void LANGUAGE sql SECURITY INVOKER
 SET search_path=pg_catalog,alkhoyool_private,pg_temp AS $$ SELECT alkhoyool_private.maqsam_sync_finish(p_lease,p_page,p_complete,p_error) $$;

-- Explicit grants: browser callers can only act as themselves; ingest/archive are server-only.
DO $$ DECLARE f record; allowed text[]:=ARRAY['maqsam_context','maqsam_client_phone','maqsam_agent_save'];
BEGIN
 FOR f IN SELECT p.oid,p.proname,n.nspname,pg_get_function_identity_arguments(p.oid) args FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE (n.nspname='alkhoyool_private' AND p.proname LIKE 'maqsam_%') OR (n.nspname='public' AND p.proname LIKE 'alk_maqsam_%') LOOP
 EXECUTE format('REVOKE ALL ON FUNCTION %I.%I(%s) FROM PUBLIC,anon,authenticated,service_role',f.nspname,f.proname,f.args);
 IF replace(f.proname,'alk_','')=ANY(allowed) THEN
 EXECUTE format('GRANT EXECUTE ON FUNCTION %I.%I(%s) TO authenticated',f.nspname,f.proname,f.args);
 ELSE
 EXECUTE format('GRANT EXECUTE ON FUNCTION %I.%I(%s) TO service_role',f.nspname,f.proname,f.args);
 END IF;
 END LOOP;
END $$;
COMMIT;

-- Calling review fixes: narrow staff access, durable processing retries and safe first imports.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

DROP INDEX IF EXISTS public.app_telephony_one_open_provider;
CREATE UNIQUE INDEX app_telephony_one_open_company ON public.app_telephony_connections((true)) WHERE status <> 'archived';
ALTER TABLE public.app_telephony_connections ADD COLUMN test_started_at timestamptz;

CREATE FUNCTION app_private.telephony_name_key(p_name text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT lower(regexp_replace(btrim(coalesce(p_name,'')),'\s+',' ','g'))
$$;
CREATE FUNCTION app_private.telephony_name_matches(p_provider text,p_arabic text,p_english text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT nullif(app_private.telephony_name_key(p_provider),'') IS NOT NULL
    AND app_private.telephony_name_key(p_provider) IN (app_private.telephony_name_key(p_arabic),app_private.telephony_name_key(p_english))
$$;

CREATE FUNCTION app_private.telephony_agents_view(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'agents',
    (SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'provider_user_id',a.provider_user_id,
      'provider_name',a.provider_name,'provider_email',a.provider_email,'user_id',a.user_id,'mapped_by',a.mapped_by,'active',a.active)
      ORDER BY a.provider_name),'[]') FROM public.app_telephony_agents a WHERE a.connection_id=c.id),
    'name_proposals',(SELECT coalesce(jsonb_agg(jsonb_build_object('provider_user_id',a.provider_user_id,'user_id',m.user_id,
      'user_name',m.user_name,'email',m.email,'user_active',m.user_active)),'[]')
      FROM public.app_telephony_agents a CROSS JOIN LATERAL (
        SELECT min(u.id::text)::uuid user_id,min(coalesce(nullif(u.name_ar,''),u.name_en)) user_name,min(u.email) email,bool_or(u.is_active) user_active
        FROM public.users u WHERE app_private.telephony_name_matches(a.provider_name,u.name_ar,u.name_en) HAVING count(*)=1
      ) m WHERE a.connection_id=c.id AND a.user_id IS NULL)
  ) ORDER BY c.created_at),'[]') FROM public.app_telephony_connections c
  WHERE c.status<>'archived' AND (p_id IS NULL OR c.id=p_id)
$$;
CREATE FUNCTION public.app_telephony_agents_status(p_id uuid DEFAULT null) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF app_private.user_scope(app_private.workspace_of_kind('technical'),app_private.app_user_id(),'calls.agents_map')='none' THEN
    RAISE EXCEPTION 'Permission required: link phone staff' USING ERRCODE='WS403';
  END IF;
  RETURN app_private.telephony_agents_view(p_id);
END $$;
CREATE FUNCTION public.app_telephony_actor_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$ SELECT app_private.app_user_id() $$;

CREATE FUNCTION app_private.telephony_connection_view(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
    'id',c.id,'provider',c.provider,'status',c.status,'display_name',c.display_name,
    'api_origin',c.api_origin,'account_label',c.account_label,'client_id_last4',c.client_id_last4,
    'credentials_saved',c.credentials_saved,'webhook_saved',c.webhook_saved,
    'webhook_path','/hatif-call/'||c.id,'last_event_at',c.last_event_at,'last_error',c.last_error,
    'provider_auth_failures',c.provider_auth_failures,'last_provider_status',c.last_provider_status,
    'test_started_at',c.test_started_at,'created_at',c.created_at,'updated_at',c.updated_at,
    'last_call',(SELECT jsonb_build_object('id',l.id,'received_at',l.creation_time,'status',l.status,'direction',l.direction,
      'duration_seconds',l.duration_seconds) FROM public.call_logs l WHERE l.connection_id=c.id ORDER BY l.creation_time DESC LIMIT 1),
    'channels',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',h.id,'provider_channel_id',h.provider_channel_id,
      'number',h.number,'name',h.name,'webhook_confirmed_at',h.webhook_confirmed_at,'signing_key_saved',h.signing_key_secret_name IS NOT NULL) ORDER BY h.created_at),'[]')
      FROM public.app_telephony_channels h WHERE h.connection_id=c.id),
    'call_processing_failures',(SELECT count(*) FROM app_private.app_hatif_call_retries r WHERE r.connection_id=c.id AND r.attempts>=3),
    'agents',staff.value->'agents','name_proposals',staff.value->'name_proposals')
    ORDER BY c.created_at) FROM public.app_telephony_connections c
    CROSS JOIN LATERAL (SELECT app_private.telephony_agents_view(c.id) value) staff
   WHERE (p_id IS NULL OR c.id=p_id) AND c.status <> 'archived'), '[]');
END $$;
CREATE OR REPLACE FUNCTION public.app_telephony_connection_status(p_id uuid DEFAULT null) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NOT app_private.has('technical','calls.connection_manage') THEN
    RAISE EXCEPTION 'Permission required: manage the phone connection' USING ERRCODE='WS403';
  END IF;
  RETURN app_private.telephony_connection_view(p_id);
END $$;

CREATE OR REPLACE FUNCTION app_private.telephony_secret_write(p_name text, p_secret text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF p_name !~ '^telephony/[0-9a-f-]{36}/(client_id|client_secret|webhook_secret|channels/[0-9a-f-]{36}/signing_key)$'
    OR p_secret IS NULL OR char_length(p_secret) > 8192 THEN RAISE EXCEPTION 'Invalid telephony secret'; END IF;
  SELECT id INTO v_id FROM vault.secrets WHERE name=p_name;
  IF v_id IS NOT NULL THEN PERFORM vault.update_secret(v_id,p_secret);
  ELSE PERFORM vault.create_secret(p_secret,p_name,'Company telephony connection'); END IF;
END $$;

CREATE FUNCTION app_private.telephony_connection_execute(p_actor uuid,p_action text,p_id uuid,p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE c public.app_telephony_connections; v_id uuid; v_provider text; v_origin text;
  v_user uuid; v_agent public.app_telephony_agents; v_channel public.app_telephony_channels; v_by text;
BEGIN
  IF p_actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_actor AND is_active) THEN
    RAISE EXCEPTION 'Permission required: active workspace member' USING ERRCODE='WS403';
  END IF;
  IF p_action='map_agent' THEN
    IF app_private.user_scope(app_private.workspace_of_kind('technical'),p_actor,'calls.agents_map')='none' THEN
      RAISE EXCEPTION 'Permission required: link phone staff' USING ERRCODE='WS403'; END IF;
  ELSIF app_private.user_scope(app_private.workspace_of_kind('technical'),p_actor,'calls.connection_manage')='none' THEN
    RAISE EXCEPTION 'Permission required: manage the phone connection' USING ERRCODE='WS403';
  END IF;
  IF p_action='create_draft' THEN
    v_provider:=p_payload->>'provider'; v_origin:=nullif(rtrim(btrim(coalesce(p_payload->>'api_origin','')),'/'),'');
    IF v_provider NOT IN ('hatif','maqsam') THEN RAISE EXCEPTION 'Unknown phone provider'; END IF;
    IF (v_provider='hatif' AND v_origin IS NOT NULL) OR (v_provider='maqsam' AND (v_origin IS NULL OR v_origin !~ '^https://api\.[a-z0-9-]+\.maqsam\.com$')) THEN
      RAISE EXCEPTION 'Phone provider origin is not allowed'; END IF;
    v_id:=gen_random_uuid();
    INSERT INTO public.app_telephony_connections(id,provider,display_name,api_origin,account_label,vault_credential_name,webhook_secret_name,created_by)
    VALUES(v_id,v_provider,left(coalesce(p_payload->>'display_name',''),120),v_origin,left(coalesce(p_payload->>'account_label',''),120),
      'telephony/'||v_id,'telephony/'||v_id||'/webhook_secret',p_actor);
    PERFORM app_private.telephony_secret_write('telephony/'||v_id||'/webhook_secret',replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''));
    UPDATE public.app_telephony_connections SET webhook_saved=true WHERE id=v_id;
    RETURN jsonb_build_object('connection_id',v_id,'status','draft');
  END IF;
  SELECT * INTO c FROM public.app_telephony_connections WHERE id=p_id AND status<>'archived' FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'Phone connection not found'; END IF;
  CASE p_action
    WHEN 'save_credentials' THEN
      IF nullif(p_payload->>'client_id','') IS NULL OR nullif(p_payload->>'client_secret','') IS NULL
        OR char_length(p_payload->>'client_id')>512 OR char_length(p_payload->>'client_secret')>4096 THEN RAISE EXCEPTION 'Both credentials are required'; END IF;
      PERFORM app_private.telephony_secret_write('telephony/'||c.id||'/client_id',btrim(p_payload->>'client_id'));
      PERFORM app_private.telephony_secret_write('telephony/'||c.id||'/client_secret',p_payload->>'client_secret');
      IF p_payload ? 'webhook_secret' THEN
        IF char_length(coalesce(p_payload->>'webhook_secret','')) NOT BETWEEN 16 AND 4096 THEN RAISE EXCEPTION 'Webhook secret must contain at least 16 characters'; END IF;
        PERFORM app_private.telephony_secret_write('telephony/'||c.id||'/webhook_secret',p_payload->>'webhook_secret');
      END IF;
      UPDATE public.app_telephony_connections SET credentials_saved=true,client_id_last4=right(btrim(p_payload->>'client_id'),4),
        webhook_saved=CASE WHEN p_payload ? 'webhook_secret' THEN true ELSE webhook_saved END,status='draft',last_error=null,updated_at=now() WHERE id=c.id;
    WHEN 'save_channel_signing_key' THEN
      SELECT * INTO v_channel FROM public.app_telephony_channels WHERE connection_id=c.id AND provider_channel_id=p_payload->>'provider_channel_id' FOR UPDATE;
      IF v_channel.id IS NULL THEN RAISE EXCEPTION 'Phone channel not found'; END IF;
      IF char_length(coalesce(p_payload->>'signing_key','')) NOT BETWEEN 16 AND 4096 THEN RAISE EXCEPTION 'Channel signing key must contain at least 16 characters'; END IF;
      PERFORM app_private.telephony_secret_write('telephony/'||c.id||'/channels/'||v_channel.id||'/signing_key',p_payload->>'signing_key');
      UPDATE public.app_telephony_channels SET signing_key_secret_name='telephony/'||c.id||'/channels/'||v_channel.id||'/signing_key',updated_at=now() WHERE id=v_channel.id;
    WHEN 'rotate_webhook_secret' THEN
      PERFORM app_private.telephony_secret_write('telephony/'||c.id||'/webhook_secret',replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''));
      UPDATE public.app_telephony_connections SET webhook_saved=true,updated_at=now() WHERE id=c.id;
    WHEN 'pause' THEN
      UPDATE public.app_telephony_connections SET status='paused',updated_at=now() WHERE id=c.id AND status IN ('live','waiting_for_test_call','failed');
      IF FOUND AND c.provider='maqsam' THEN UPDATE app_private.maqsam_auto_import SET enabled=false WHERE singleton AND connection_id=c.id; END IF;
    WHEN 'resume' THEN
      UPDATE public.app_telephony_connections SET status='waiting_for_test_call',test_started_at=now(),last_error=null,updated_at=now() WHERE id=c.id AND status='paused' AND credentials_saved;
      IF FOUND AND c.provider='maqsam' THEN UPDATE app_private.maqsam_auto_import SET enabled=true,connection_id=c.id,next_start=now(),window_start=null,window_end=null,page=1 WHERE singleton; END IF;
    WHEN 'archive' THEN
      UPDATE public.app_telephony_connections SET status='archived',updated_at=now() WHERE id=c.id;
      IF c.provider='maqsam' THEN UPDATE app_private.maqsam_auto_import SET enabled=false WHERE singleton AND connection_id=c.id; END IF;
    WHEN 'map_agent' THEN
      SELECT * INTO v_agent FROM public.app_telephony_agents WHERE connection_id=c.id AND provider_user_id=p_payload->>'provider_user_id' FOR UPDATE;
      IF v_agent.id IS NULL THEN RAISE EXCEPTION 'Phone staff member not found'; END IF;
      v_by:=p_payload->>'mapped_by';
      IF v_by NOT IN ('manual','name_confirmed') THEN RAISE EXCEPTION 'Choose the mapping method'; END IF;
      v_user:=nullif(p_payload->>'user_id','')::uuid;
      IF v_user IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.users WHERE id=v_user) THEN RAISE EXCEPTION 'App user not found'; END IF;
      IF v_by='name_confirmed' AND (v_user IS NULL OR NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=v_user
        AND app_private.telephony_name_matches(v_agent.provider_name,u.name_ar,u.name_en))) THEN RAISE EXCEPTION 'The names do not match'; END IF;
      UPDATE public.app_telephony_agents SET user_id=v_user,mapped_by=CASE WHEN v_user IS NULL THEN null ELSE v_by END,updated_at=now() WHERE id=v_agent.id;
    ELSE RAISE EXCEPTION 'Unknown phone connection action';
  END CASE;
  IF NOT FOUND AND p_action IN ('pause','resume') THEN RAISE EXCEPTION 'The connection cannot make that transition'; END IF;
  IF p_action='map_agent' THEN RETURN app_private.telephony_agents_view(c.id); END IF;
  RETURN app_private.telephony_connection_view(c.id);
END $$;

CREATE OR REPLACE FUNCTION public.app_telephony_connection_action(p_action text,p_id uuid DEFAULT null,p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT app_private.telephony_connection_execute(app_private.app_user_id(),p_action,p_id,p_payload)
$$;
CREATE FUNCTION public.app_telephony_connection_action_authorized(p_actor uuid,p_action text,p_id uuid DEFAULT null,p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT app_private.telephony_connection_execute(p_actor,p_action,p_id,p_payload)
$$;

CREATE OR REPLACE FUNCTION public.app_telephony_service_action(p_action text,p_id uuid,p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE c public.app_telephony_connections; item jsonb; matched uuid; v_provider_user text;
  v_status integer := CASE WHEN coalesce(p_payload->>'provider_status','') ~ '^[0-9]{3}$' THEN (p_payload->>'provider_status')::integer END;
  v_auth boolean := coalesce((p_payload->>'auth_failure')::boolean,false);
BEGIN
  SELECT * INTO c FROM public.app_telephony_connections WHERE id=p_id AND status<>'archived' FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'Phone connection not found'; END IF;
  CASE p_action
    WHEN 'check_succeeded' THEN
      UPDATE public.app_telephony_connections SET status='waiting_for_test_call',test_started_at=now(),last_error=null,provider_auth_failures=0,
        last_provider_status=v_status,updated_at=now() WHERE id=c.id;
      IF c.provider='maqsam' THEN UPDATE app_private.maqsam_auto_import SET enabled=true,connection_id=c.id,next_start=now(),window_start=null,window_end=null,page=1 WHERE singleton; END IF;
    WHEN 'check_failed' THEN
      UPDATE public.app_telephony_connections SET status='failed',last_error=left(coalesce(nullif(p_payload->>'code',''),'provider_unavailable'),500),
        provider_auth_failures=CASE WHEN v_auth THEN provider_auth_failures+1 ELSE 0 END,last_provider_status=v_status,updated_at=now() WHERE id=c.id;
    WHEN 'save_channels' THEN
      IF jsonb_typeof(p_payload->'channels')<>'array' OR jsonb_array_length(p_payload->'channels')>200 THEN RAISE EXCEPTION 'Invalid channel list'; END IF;
      FOR item IN SELECT value FROM jsonb_array_elements(p_payload->'channels') LOOP
        INSERT INTO public.app_telephony_channels(connection_id,provider_channel_id,number,name) VALUES(c.id,item->>'id',item->>'number',left(coalesce(item->>'name',''),160))
        ON CONFLICT(connection_id,provider_channel_id) DO UPDATE SET number=excluded.number,name=excluded.name,updated_at=now();
      END LOOP;
    WHEN 'save_agents' THEN
      IF jsonb_typeof(p_payload->'agents')<>'array' OR jsonb_array_length(p_payload->'agents')>1000 THEN RAISE EXCEPTION 'Invalid staff list'; END IF;
      FOR item IN SELECT value FROM jsonb_array_elements(p_payload->'agents') LOOP
        v_provider_user:=coalesce(nullif(item->>'userId',''),item->>'id');
        IF v_provider_user IS NULL OR char_length(v_provider_user)>200 THEN RAISE EXCEPTION 'Invalid provider staff identity'; END IF;
        SELECT min(u.id::text)::uuid INTO matched FROM public.users u WHERE nullif(item->>'email','') IS NOT NULL AND lower(u.email)=lower(item->>'email') HAVING count(*)=1;
        INSERT INTO public.app_telephony_agents(connection_id,provider_user_id,provider_name,provider_email,user_id,mapped_by,active)
        VALUES(c.id,v_provider_user,left(coalesce(item->>'name',''),200),nullif(item->>'email',''),matched,CASE WHEN matched IS NOT NULL THEN 'email' END,coalesce((item->>'active')::boolean,true))
        ON CONFLICT(connection_id,provider_user_id) DO UPDATE SET provider_name=CASE WHEN excluded.provider_name<>'' THEN excluded.provider_name ELSE public.app_telephony_agents.provider_name END,
          provider_email=coalesce(excluded.provider_email,public.app_telephony_agents.provider_email),active=excluded.active,
          user_id=coalesce(public.app_telephony_agents.user_id,excluded.user_id),mapped_by=coalesce(public.app_telephony_agents.mapped_by,excluded.mapped_by),updated_at=now();
      END LOOP;
    WHEN 'provider_event' THEN
      UPDATE public.app_telephony_connections SET last_event_at=now(),status=CASE WHEN status IN ('waiting_for_test_call','failed','checking') THEN 'live' ELSE status END,
        last_error=null,provider_auth_failures=0,last_provider_status=null,updated_at=now() WHERE id=c.id;
    ELSE RAISE EXCEPTION 'Unknown service action';
  END CASE;
  RETURN jsonb_build_object('connection_id',c.id,'saved',true);
END $$;

CREATE OR REPLACE FUNCTION app_private.telephony_ingest_call(p_connection uuid,p_call jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE
  c public.app_telephony_connections; mid uuid; clients_mid uuid; actor uuid; rid uuid; previous jsonb := '{}';
  saved jsonb; incoming jsonb := '{}'; safe jsonb := '{}'; raw jsonb := '{}';
  pid text; direction text; status text; phone text; call_time timestamptz; channel uuid; agent uuid; agent_label text;
  mapped_agent uuid; mapped_label text; provider_agent text; provider_agent_name text; import_mode text;
  phone_fields text[]; matches uuid[]; client uuid;
BEGIN
  IF jsonb_typeof(p_call)<>'object' THEN RAISE EXCEPTION 'Invalid call'; END IF;
  SELECT * INTO c FROM public.app_telephony_connections tc WHERE tc.id=p_connection AND tc.status<>'archived' FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'Phone connection not found'; END IF;
  pid:=coalesce(nullif(p_call->>'provider_call_id',''),nullif(p_call->>'maqsam_call_id',''));
  IF pid IS NULL OR pid !~ '^[A-Za-z0-9_-]{1,160}$' THEN RAISE EXCEPTION 'Invalid provider call identity'; END IF;
  IF nullif(p_call->>'provider','') IS NOT NULL AND p_call->>'provider'<>c.provider THEN RAISE EXCEPTION 'Call provider does not match its connection'; END IF;
  direction:=CASE WHEN p_call->>'direction'='inbound' THEN 'inbound' WHEN p_call->>'direction' IN ('outbound','campaign') THEN 'outbound' ELSE null END;
  IF direction IS NULL THEN RAISE EXCEPTION 'Invalid call direction'; END IF;
  status:=coalesce(nullif(p_call->>'status',''),'unknown');
  IF status !~ '^[a-z_]{1,40}$' THEN status:='unknown'; END IF;
  call_time:=public.try_timestamptz(p_call->>'call_time');
  IF call_time IS NULL THEN RAISE EXCEPTION 'Invalid call time'; END IF;
  phone:=app_private.maqsam_client_phone(p_call->>'customer_phone');
  SELECT id INTO mid FROM public.models WHERE name='phone_calls'; SELECT id INTO clients_mid FROM public.models WHERE name='clients';
  IF mid IS NULL OR clients_mid IS NULL THEN RAISE EXCEPTION 'Call models are unavailable'; END IF;
  SELECT l.id INTO rid FROM public.call_logs l WHERE l.connection_id=c.id AND l.provider_call_id=pid;
  IF rid IS NULL AND c.provider='maqsam' THEN
    SELECT r.id INTO rid FROM public.records r WHERE r.model_id=mid AND r.data->>'provider'='maqsam' AND r.data->>'maqsam_call_id'=pid
      AND NOT EXISTS(SELECT 1 FROM public.call_logs l WHERE l.id=r.id AND l.connection_id IS NOT NULL);
  END IF;
  IF rid IS NULL THEN rid:=md5(c.id::text||':'||pid)::uuid; END IF;
  SELECT data INTO previous FROM public.records WHERE id=rid AND model_id=mid FOR UPDATE;
  IF previous IS NULL THEN previous:='{}'; END IF;
  IF nullif(previous->>'direction','') IS NOT NULL AND previous->>'direction' IS DISTINCT FROM p_call->>'direction'
    AND NOT (previous->>'direction'='outbound' AND p_call->>'direction'='campaign') THEN RAISE EXCEPTION 'Existing call identity conflict'; END IF;
  IF nullif(previous->>'call_time','') IS NOT NULL AND public.try_timestamptz(previous->>'call_time') IS DISTINCT FROM call_time THEN RAISE EXCEPTION 'Existing call time conflict'; END IF;
  IF c.provider='maqsam' THEN
    SELECT coalesce(jsonb_object_agg(key,value),'{}') INTO safe FROM jsonb_each(p_call) WHERE key IN
      ('maqsam_reference_id','maqsam_type','maqsam_state','maqsam_caller','maqsam_callee','maqsam_agents','maqsam_payload',
       'maqsam_ringing_seconds','maqsam_waiting_seconds','maqsam_hold_seconds','maqsam_handling_seconds','maqsam_summary_ar','maqsam_summary_en',
       'maqsam_segments','maqsam_tags','maqsam_auto_tags','maqsam_flags');
    safe:=safe||jsonb_build_object('maqsam_call_id',pid);
    raw:=coalesce(p_call->'raw_event',jsonb_build_object('maqsamId',pid,'state',p_call->>'maqsam_state','type',p_call->>'direction'));
  ELSE
    SELECT coalesce(jsonb_object_agg(key,value),'{}') INTO safe FROM jsonb_each(p_call) WHERE key IN
      ('hatif_workspace_id','hatif_contact_id','hatif_payload','evaluation_criteria_result','dtmf_digit','dtmf_label');
    raw:=coalesce(p_call->'raw_event','{}');
  END IF;
  IF raw::text ~* 'recording(url|_url)' THEN RAISE EXCEPTION 'Recording links must stay outside browser-readable calls'; END IF;
  incoming:=jsonb_strip_nulls(jsonb_build_object(
    'provider',c.provider,'connection_id',c.id,'provider_call_id',pid,'direction',direction,'status',status,'call_time',call_time,
    'customer_phone',coalesce(phone,p_call->>'customer_phone'),'caller_number',p_call->>'caller_number','callee_number',p_call->>'callee_number',
    'duration_seconds',p_call->'duration_seconds','ai_summary',coalesce(nullif(p_call->>'ai_summary',''),nullif(p_call->>'summary','')),
    'transcription_text',coalesce(nullif(p_call->>'transcription_text',''),nullif(p_call#>>'{transcription,text}','')),
    'sentiment',p_call->>'sentiment','agent_provider_id',coalesce(nullif(p_call->>'agent_provider_id',''),nullif(p_call->>'maqsam_agent_id','')),
    'agent_name',coalesce(nullif(p_call->>'agent_name',''),nullif(p_call->>'maqsam_agent_name','')),
    'recording_status',coalesce(nullif(p_call->>'recording_status',''),'pending'),
    'maqsam_recording_status',coalesce(nullif(p_call->>'recording_status',''),'pending'),
    'pickup_time',p_call->>'pickup_time','hangup_time',p_call->>'hangup_time'))||safe;
  SELECT coalesce(jsonb_object_agg(key,value),'{}') INTO safe FROM jsonb_each(incoming)
    WHERE value<>'null'::jsonb AND NOT (jsonb_typeof(value)='string' AND value#>>'{}'='');
  incoming:=safe;
  IF coalesce(previous->>'status','unknown') NOT IN ('active','ringing','unknown') AND status IN ('active','ringing') THEN incoming:=incoming-'status'-'maqsam_state'; END IF;
  IF coalesce(previous->>'recording_status',previous->>'maqsam_recording_status','pending')='ready'
    AND coalesce(incoming->>'recording_status','pending')='pending' THEN incoming:=incoming-'recording_status'-'maqsam_recording_status'; END IF;
  IF nullif(previous->>'client_link','') IS NULL AND phone IS NOT NULL THEN
    SELECT array_agg(DISTINCT f->>'name') INTO phone_fields FROM public.models m,jsonb_array_elements(m.schema->'sections') s,
      jsonb_array_elements(s->'fields') f WHERE m.id=clients_mid AND f->>'type'='phone';
    SELECT array_agg(DISTINCT r.id) INTO matches FROM public.records r WHERE r.model_id=clients_mid AND EXISTS(
      SELECT 1 FROM unnest(coalesce(phone_fields,ARRAY['phone_number'])) f WHERE jsonb_typeof(r.data->f)='string'
        AND app_private.maqsam_client_phone(r.data->>f)=phone);
    IF coalesce(cardinality(matches),0)=1 THEN client:=matches[1]; END IF;
  END IF;
  provider_agent:=incoming->>'agent_provider_id'; provider_agent_name:=coalesce(incoming->>'agent_name','');
  IF provider_agent IS NOT NULL THEN
    INSERT INTO public.app_telephony_agents(connection_id,provider_user_id,provider_name) VALUES(c.id,provider_agent,left(provider_agent_name,200))
    ON CONFLICT(connection_id,provider_user_id) DO UPDATE SET provider_name=CASE WHEN excluded.provider_name<>'' THEN excluded.provider_name ELSE public.app_telephony_agents.provider_name END,updated_at=now();
  END IF;
  agent_label:=coalesce(nullif(incoming->>'agent_name',''),nullif(previous->>'agent_name',''));
  SELECT a.user_id,coalesce(nullif(u.name_ar,''),nullif(u.name_en,''),a.provider_name) INTO mapped_agent,mapped_label
    FROM public.app_telephony_agents a LEFT JOIN public.users u ON u.id=a.user_id
   WHERE a.connection_id=c.id AND a.provider_user_id=provider_agent AND a.user_id IS NOT NULL LIMIT 1;
  IF mapped_agent IS NOT NULL THEN agent:=mapped_agent; agent_label:=mapped_label;
  ELSIF nullif(previous->>'agent_user_id','') IS NOT NULL THEN agent:=(previous->>'agent_user_id')::uuid; END IF;
  channel:=app_private.telephony_channel_ensure(c.id,coalesce(nullif(p_call->>'provider_channel_id',''),'default'),
    CASE WHEN direction='inbound' THEN p_call->>'callee_number' ELSE p_call->>'caller_number' END,'');
  saved:=previous||incoming||jsonb_build_object('call_id',rid,'recording_url',null,
    'client_link',coalesce(nullif(previous->>'client_link',''),client::text),
    '_telephony_ingest',jsonb_build_object('connection_id',c.id,'provider_call_id',pid));
  IF c.provider='maqsam' THEN
    import_mode:=coalesce(nullif(current_setting('app.maqsam_import',true),''),'client_phone_match');
    saved:=saved||jsonb_build_object('_maqsam_import',jsonb_build_object('mode',import_mode,'account',c.id,'batch','automatic','callId',pid));
  END IF;
  SELECT id INTO actor FROM public.users WHERE is_active ORDER BY id LIMIT 1;
  INSERT INTO public.records(id,model_id,data,created_by_user_id) VALUES(rid,mid,saved,coalesce(nullif(previous->>'created_by_user_id','')::uuid,actor))
  ON CONFLICT(id) DO UPDATE SET data=excluded.data;
  INSERT INTO public.call_logs(id,connection_id,provider_call_id,channel_id,provider,direction,status,caller_number,callee_number,contact_phone,contact_id,
    agent_user_id,agent_name,pickup_time,hangup_time,duration_seconds,summary,sentiment,transcription,raw_event,creation_time)
  VALUES(rid,c.id,pid,channel,c.provider,direction,coalesce(saved->>'status','unknown'),saved->>'caller_number',saved->>'callee_number',
    coalesce(phone,saved->>'customer_phone'),coalesce(nullif(previous->>'client_link','')::uuid,client),agent,agent_label,
    public.try_timestamptz(saved->>'pickup_time'),public.try_timestamptz(saved->>'hangup_time'),
    CASE WHEN jsonb_typeof(saved->'duration_seconds')='number' THEN least(2147483647,greatest(0,floor((saved->>'duration_seconds')::numeric)))::integer END,
    saved->>'ai_summary',CASE WHEN saved->>'sentiment' IN ('positive','neutral','negative','mixed','unknown') THEN saved->>'sentiment' ELSE 'unknown' END,
    CASE WHEN nullif(saved->>'transcription_text','') IS NOT NULL THEN jsonb_build_object('text',saved->>'transcription_text','words',coalesce(raw->'transcription'->'words','[]'::jsonb)) ELSE null END,
    raw,call_time)
  ON CONFLICT(id) DO UPDATE SET connection_id=excluded.connection_id,provider_call_id=excluded.provider_call_id,channel_id=excluded.channel_id,
    direction=excluded.direction,status=excluded.status,caller_number=coalesce(excluded.caller_number,public.call_logs.caller_number),
    callee_number=coalesce(excluded.callee_number,public.call_logs.callee_number),contact_phone=coalesce(excluded.contact_phone,public.call_logs.contact_phone),
    contact_id=coalesce(public.call_logs.contact_id,excluded.contact_id),agent_user_id=coalesce(excluded.agent_user_id,public.call_logs.agent_user_id),
    agent_name=coalesce(excluded.agent_name,public.call_logs.agent_name),pickup_time=coalesce(excluded.pickup_time,public.call_logs.pickup_time),
    hangup_time=coalesce(excluded.hangup_time,public.call_logs.hangup_time),duration_seconds=coalesce(excluded.duration_seconds,public.call_logs.duration_seconds),
    summary=coalesce(excluded.summary,public.call_logs.summary),sentiment=coalesce(excluded.sentiment,public.call_logs.sentiment),
    transcription=coalesce(excluded.transcription,public.call_logs.transcription),raw_event=excluded.raw_event,creation_time=public.call_logs.creation_time;
  RETURN rid;
END $$;

CREATE OR REPLACE FUNCTION public.app_maqsam_auto_claim() RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE s app_private.maqsam_auto_import; token uuid; started timestamptz;
BEGIN
  SELECT * INTO s FROM app_private.maqsam_auto_import WHERE singleton FOR UPDATE SKIP LOCKED;
  IF NOT found OR NOT s.enabled OR s.lease_until>now() OR s.connection_id IS NULL THEN RETURN null; END IF;
  SELECT test_started_at INTO started FROM public.app_telephony_connections WHERE id=s.connection_id AND status IN ('live','waiting_for_test_call');
  IF NOT FOUND THEN RETURN null; END IF;
  token:=gen_random_uuid();
  IF s.window_start IS NULL THEN
    s.window_start:=coalesce(s.next_start,started,now());
    s.window_end:=least(now(),s.window_start+interval '7 days'); s.page:=1;
  END IF;
  UPDATE app_private.maqsam_auto_import SET lease=token,lease_until=now()+interval '5 minutes',window_start=s.window_start,window_end=s.window_end,page=s.page WHERE singleton;
  RETURN jsonb_build_object('lease',token,'start',floor(extract(epoch FROM s.window_start)),'end',floor(extract(epoch FROM s.window_end)),'page',s.page,'connection_id',s.connection_id);
END $$;

CREATE OR REPLACE FUNCTION public.app_maqsam_auto_stage(p_lease uuid,p_rows jsonb) RETURNS void LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE d jsonb; s app_private.maqsam_auto_import; rid uuid; started timestamptz; eligible boolean:=false; previous text; call_at timestamptz;
BEGIN
  SELECT * INTO s FROM app_private.maqsam_auto_import WHERE singleton AND enabled AND lease=p_lease AND lease_until>now() FOR UPDATE;
  IF NOT found OR s.connection_id IS NULL THEN RAISE EXCEPTION 'Import lease required'; END IF;
  SELECT test_started_at INTO started FROM public.app_telephony_connections WHERE id=s.connection_id AND status IN ('live','waiting_for_test_call');
  IF NOT FOUND THEN RAISE EXCEPTION 'Phone connection is not accepting calls'; END IF;
  IF jsonb_typeof(p_rows)<>'array' OR jsonb_array_length(p_rows)>100 THEN RAISE EXCEPTION 'Invalid import batch'; END IF;
  IF EXISTS(SELECT 1 FROM public.ai_automation_settings WHERE call_result_ai) THEN RAISE EXCEPTION 'Call import requires call-result automation off'; END IF;
  previous:=current_setting('app.maqsam_import',true);
  FOR d IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    call_at:=public.try_timestamptz(d->>'call_time');
    IF started IS NOT NULL AND (call_at IS NULL OR call_at<started) THEN
      PERFORM set_config('app.maqsam_import','client_link_only',true);
    ELSE
      PERFORM set_config('app.maqsam_import','client_phone_match',true); eligible:=true;
    END IF;
    rid:=app_private.telephony_ingest_call(s.connection_id,d||jsonb_build_object('provider','maqsam','provider_call_id',d->>'maqsam_call_id'));
    INSERT INTO app_private.maqsam_auto_items(provider_id,call_id,audio_ready)
    VALUES(d->>'maqsam_call_id',rid,EXISTS(SELECT 1 FROM public.files WHERE record_id=rid AND mime_type='audio/mpeg' AND status='active'))
    ON CONFLICT(provider_id) DO UPDATE SET call_id=excluded.call_id;
  END LOOP;
  PERFORM set_config('app.maqsam_import',coalesce(previous,''),true);
  IF eligible THEN PERFORM public.app_telephony_service_action('provider_event',s.connection_id,'{}'); END IF;
END $$;

CREATE TABLE app_private.app_hatif_call_retries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL REFERENCES public.app_telephony_connections(id) ON DELETE CASCADE,
  provider_call_id text NOT NULL,
  payload jsonb NOT NULL,
  recording_url text,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(connection_id,provider_call_id)
);
CREATE INDEX app_hatif_call_retries_due ON app_private.app_hatif_call_retries(next_attempt_at) WHERE lease_until IS NULL;
ALTER TABLE app_private.app_hatif_call_retries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_private.app_hatif_call_retries FROM PUBLIC,anon,authenticated;
GRANT ALL ON app_private.app_hatif_call_retries TO service_role;

CREATE FUNCTION public.app_hatif_call_retry_store(p_connection uuid,p_channel text,p_call jsonb,p_recording_url text DEFAULT null) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE v_id uuid; v_pid text;
BEGIN
  IF p_channel IS NULL OR jsonb_typeof(p_call)<>'object' OR p_call::text ~* 'recording(url|_url)|https?://[^" ]*(secret|token)|[?&](secret|token)=' THEN
    RAISE EXCEPTION 'Invalid retry payload'; END IF;
  v_pid:=p_call->>'provider_call_id';
  IF v_pid IS NULL OR v_pid !~ '^[A-Za-z0-9_-]{1,160}$' THEN RAISE EXCEPTION 'Invalid provider call identity'; END IF;
  INSERT INTO app_private.app_hatif_call_retries(connection_id,provider_call_id,payload,recording_url)
  VALUES(p_connection,v_pid,p_call||jsonb_build_object('provider_channel_id',p_channel),p_recording_url)
  ON CONFLICT(connection_id,provider_call_id) DO UPDATE SET payload=excluded.payload,
    recording_url=coalesce(excluded.recording_url,app_private.app_hatif_call_retries.recording_url),next_attempt_at=now(),lease_until=null,updated_at=now()
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;
CREATE FUNCTION public.app_hatif_call_retry_claim(p_limit integer DEFAULT 2) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE jobs jsonb;
BEGIN
  WITH candidates AS (
    SELECT r.id FROM app_private.app_hatif_call_retries r JOIN public.app_telephony_connections c ON c.id=r.connection_id
      AND c.provider='hatif' AND c.status IN ('waiting_for_test_call','live')
    WHERE r.next_attempt_at<=now() AND (r.lease_until IS NULL OR r.lease_until<now())
    ORDER BY r.next_attempt_at LIMIT least(greatest(coalesce(p_limit,2),1),5) FOR UPDATE OF r SKIP LOCKED
  ), claimed AS (
    UPDATE app_private.app_hatif_call_retries r SET lease_until=now()+interval '2 minutes',updated_at=now() FROM candidates c WHERE r.id=c.id RETURNING r.*
  ) SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'connection_id',r.connection_id,'payload',r.payload,'recording_url',r.recording_url,'attempts',r.attempts)),'[]'::jsonb) INTO jobs FROM claimed r;
  RETURN jobs;
END $$;
CREATE FUNCTION public.app_hatif_call_retry_finish(p_id uuid,p_success boolean,p_error text DEFAULT null) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
  IF p_success THEN DELETE FROM app_private.app_hatif_call_retries WHERE id=p_id;
  ELSE UPDATE app_private.app_hatif_call_retries SET attempts=attempts+1,last_error=left(coalesce(p_error,'Call processing failed'),500),lease_until=null,
    next_attempt_at=now()+make_interval(mins=>least(360,5*power(2,least(attempts,10))::int)),updated_at=now() WHERE id=p_id; END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Call retry not found'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.app_hatif_call_retry_store(uuid,text,jsonb,text),public.app_hatif_call_retry_claim(integer),public.app_hatif_call_retry_finish(uuid,boolean,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_hatif_call_retry_store(uuid,text,jsonb,text),public.app_hatif_call_retry_claim(integer),public.app_hatif_call_retry_finish(uuid,boolean,text) TO service_role;

CREATE OR REPLACE FUNCTION public.app_calling_tick(p_kind text DEFAULT 'contacts') RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE v_origin text; v_secret text;
BEGIN
  IF NOT app_private.calling_module_on() THEN RETURN false; END IF;
  IF p_kind NOT IN ('contacts','recordings') THEN RAISE EXCEPTION 'Unknown calling job'; END IF;
  IF p_kind='contacts' AND NOT EXISTS(SELECT 1 FROM public.app_telephony_connections c,public.app_calling_settings s
    WHERE c.provider='hatif' AND c.status='live' AND s.id AND s.contact_sync) THEN RETURN false; END IF;
  IF p_kind='recordings' AND NOT EXISTS(SELECT 1 FROM app_private.app_hatif_recording_queue q
    JOIN public.app_telephony_connections c ON c.id=q.connection_id AND c.status='live'
    WHERE q.state IN ('pending','retry') AND q.next_attempt_at<=now())
    AND NOT EXISTS(SELECT 1 FROM app_private.app_hatif_call_retries r JOIN public.app_telephony_connections c ON c.id=r.connection_id
      AND c.status IN ('waiting_for_test_call','live') WHERE r.next_attempt_at<=now()) THEN RETURN false; END IF;
  SELECT decrypted_secret INTO v_origin FROM vault.decrypted_secrets WHERE name='app_origin';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name='hatif_scheduler_secret';
  IF nullif(v_origin,'') IS NULL OR char_length(coalesce(v_secret,''))<32 THEN RETURN false; END IF;
  PERFORM net.http_post(url:=rtrim(v_origin,'/')||'/functions/v1/hatif-contact-sync',
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_secret),
    body:=jsonb_build_object('job',p_kind),timeout_milliseconds:=55000);
  RETURN true;
END $$;

CREATE FUNCTION public.app_maqsam_auto_import_tick() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE v_origin text; v_secret text;
BEGIN
  IF NOT app_private.calling_module_on() THEN RETURN false; END IF;
  IF NOT EXISTS(SELECT 1 FROM app_private.maqsam_auto_import i JOIN public.app_telephony_connections c ON c.id=i.connection_id
    WHERE i.singleton AND i.enabled AND c.provider='maqsam' AND c.status IN ('live','waiting_for_test_call')) THEN RETURN false; END IF;
  SELECT decrypted_secret INTO v_origin FROM vault.decrypted_secrets WHERE name='project_url';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name='maqsam_auto_import_sync_secret';
  IF nullif(v_origin,'') IS NULL OR char_length(coalesce(v_secret,''))<32 THEN RETURN false; END IF;
  PERFORM net.http_post(url:=rtrim(v_origin,'/')||'/functions/v1/maqsam-auto-import',
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_secret),body:='{}'::jsonb,timeout_milliseconds:=55000);
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.app_maqsam_auto_import_tick() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_maqsam_auto_import_tick() TO service_role;
DO $cron$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_extension WHERE extname='pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname='app-maqsam-auto-import';
    PERFORM cron.schedule('app-maqsam-auto-import','* * * * *',$job$SELECT public.app_maqsam_auto_import_tick()$job$);
  END IF;
END $cron$;

CREATE OR REPLACE FUNCTION app_private.calling_setup_seed() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
  IF to_regclass('app_private.setup_items') IS NULL THEN RETURN; END IF;
  BEGIN
    EXECUTE $row$INSERT INTO app_private.setup_items(key,kind,sort_order,required,settings_key,check_fn,module,service)
      VALUES('calling_connected','technical',60,false,'calls.connection_manage','app_private.setup_check_calling_connected','calling','/api/telephony/connection')
      ON CONFLICT(key) DO UPDATE SET kind=excluded.kind,settings_key=excluded.settings_key$row$;
  EXCEPTION WHEN undefined_column THEN
    EXECUTE $row$INSERT INTO app_private.setup_items(key,kind,sort_order,required,settings_key)
      VALUES('calling_connected','technical',60,false,'calls.connection_manage') ON CONFLICT(key) DO UPDATE SET kind=excluded.kind,settings_key=excluded.settings_key$row$;
  END;
END $$;
SELECT app_private.calling_setup_seed();

CREATE OR REPLACE FUNCTION app_private.calling_channel_health(p_now timestamptz)
RETURNS TABLE(channel_key text,label_en text,label_ar text,enabled boolean,last_ok_at timestamptz,error text,status text,detail jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE elapsed numeric; live boolean; threshold integer;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT (app_private.sales_member() OR app_private.has('technical','connections.view')) THEN RETURN; END IF;
  IF NOT app_private.calling_module_on() THEN RETURN; END IF;
  FOR channel_key,label_en,label_ar,enabled,last_ok_at,error,elapsed,detail,live,threshold IN
    SELECT 'calling:'||c.id,'Calls ('||initcap(c.provider)||')','الاتصال ('||CASE c.provider WHEN 'hatif' THEN 'هاتف' ELSE 'مقسم' END||')',
      c.status IN ('live','failed','waiting_for_test_call'),c.last_event_at,
      CASE WHEN c.provider_auth_failures>=3 THEN 'The phone provider rejected its credentials 3 times'
        WHEN EXISTS(SELECT 1 FROM app_private.app_hatif_call_retries r WHERE r.connection_id=c.id AND r.attempts>=3) THEN 'Call processing failed repeatedly; automatic retries continue'
        WHEN c.status='failed' AND c.last_error IS NOT NULL THEN 'The phone provider check failed' END,
      app_private.calling_working_hours_between(coalesce(c.last_event_at,c.created_at),p_now),
      jsonb_build_object('connection_id',c.id,'provider',c.provider,'connection_status',c.status,
        'provider_auth_failures',c.provider_auth_failures,'silent_hours_alert',s.silent_hours_alert,
        'call_processing_failures',(SELECT count(*) FROM app_private.app_hatif_call_retries r WHERE r.connection_id=c.id AND r.attempts>=3)),c.status='live',s.silent_hours_alert
    FROM public.app_telephony_connections c CROSS JOIN public.app_calling_settings s WHERE s.id AND c.status<>'archived'
  LOOP
    status:=CASE WHEN NOT enabled THEN 'off' WHEN error IS NOT NULL THEN 'error' WHEN live AND elapsed>=threshold THEN 'stale' ELSE 'ok' END;
    RETURN NEXT;
  END LOOP;
END $$;
CREATE OR REPLACE FUNCTION public.app_telephony_health() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
  IF NOT app_private.has('technical','calls.connection_manage') THEN RAISE EXCEPTION 'Permission required: manage the phone connection' USING ERRCODE='WS403'; END IF;
  IF NOT app_private.calling_module_on() THEN RETURN '[]'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('connection_id',h.channel_key,'provider',c.provider,'status',c.status,
    'health_status',h.status,'last_event_at',c.last_event_at,'working_hours_silent',app_private.calling_working_hours_between(coalesce(c.last_event_at,c.created_at),now()),
    'silent_hours_alert',s.silent_hours_alert,'provider_auth_failures',c.provider_auth_failures,'last_provider_status',c.last_provider_status,
    'call_processing_failures',h.detail->>'call_processing_failures','silent',h.status='stale','needs_credentials',c.provider_auth_failures>=3,'last_error',coalesce(h.error,c.last_error)))
    FROM public.app_telephony_connections c CROSS JOIN public.app_calling_settings s
    JOIN app_private.calling_channel_health(now()) h ON h.channel_key='calling:'||c.id
    WHERE s.id AND c.status<>'archived'),'[]');
END $$;

CREATE OR REPLACE FUNCTION app_private.calling_wallet_connection() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
  IF NEW.status='live' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'live') THEN
    PERFORM app_private.calling_wallet_subscription('calling_connection:'||NEW.id,'activate');
  ELSIF NEW.status='paused' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'paused') THEN
    PERFORM app_private.calling_wallet_subscription('calling_connection:'||NEW.id,'pause');
  ELSIF NEW.status='archived' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'archived') THEN
    PERFORM app_private.calling_wallet_subscription('calling_connection:'||NEW.id,'archive');
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.app_calling_wallet_daily() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE bytes numeric; day text; month_days integer;
BEGIN
  IF NOT app_private.calling_module_on() OR to_regprocedure('public.app_meter_record(text,numeric,text,jsonb,text)') IS NULL THEN RETURN false; END IF;
  SELECT coalesce(sum(size_bytes),0) INTO bytes FROM public.files WHERE storage_bucket='call-recordings' AND status='active';
  IF bytes<=0 THEN RETURN false; END IF;
  day:=to_char(now() AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD');
  month_days:=extract(day FROM (date_trunc('month',now() AT TIME ZONE 'Asia/Riyadh')+interval '1 month -1 day'))::integer;
  RETURN app_private.calling_wallet_meter('calling_recording_gb_month',bytes/1073741824/month_days,'rec_gb:'||day,jsonb_build_object('bytes',bytes,'date',day,'days_in_month',month_days));
END $$;

REVOKE ALL ON FUNCTION public.app_telephony_connection_action(text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.app_telephony_connection_action_authorized(uuid,text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_telephony_connection_action_authorized(uuid,text,uuid,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.app_telephony_agents_status(uuid),public.app_telephony_actor_id() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.app_telephony_agents_status(uuid),public.app_telephony_actor_id() TO authenticated;
REVOKE ALL ON FUNCTION app_private.telephony_name_key(text),app_private.telephony_name_matches(text,text,text),app_private.telephony_agents_view(uuid),app_private.telephony_connection_view(uuid),app_private.telephony_connection_execute(uuid,text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION app_private.telephony_agents_view(uuid),app_private.telephony_connection_view(uuid),app_private.telephony_connection_execute(uuid,text,uuid,jsonb) TO service_role;
COMMIT;

-- Per-company Maqsam credentials and the single call-ingest path shared with Hatif.
-- Existing call ids, client links, notes and provider intelligence survive enrichment.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

ALTER TABLE public.call_logs ADD COLUMN connection_id uuid REFERENCES public.app_telephony_connections(id) ON DELETE SET NULL;
ALTER TABLE public.call_logs ADD COLUMN provider_call_id text;
CREATE UNIQUE INDEX call_logs_telephony_provider_call ON public.call_logs(connection_id,provider_call_id)
  WHERE connection_id IS NOT NULL AND provider_call_id IS NOT NULL;
ALTER TABLE app_private.maqsam_auto_import ADD COLUMN connection_id uuid REFERENCES public.app_telephony_connections(id) ON DELETE SET NULL;

CREATE FUNCTION public.app_telephony_provider_connection(p_provider text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT id FROM public.app_telephony_connections WHERE provider=p_provider AND status<>'archived' LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.app_telephony_provider_connection(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_telephony_provider_connection(text) TO service_role;

-- Only a running legacy importer may create the fallback connection, and only when none exists.
-- After that, its Vault credentials are managed exactly like a connection made in Settings.
CREATE FUNCTION public.app_maqsam_legacy_bind(p_origin text,p_client_id text,p_client_secret text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,public,pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('app_maqsam_legacy_bind'));
  SELECT id INTO v_id FROM public.app_telephony_connections WHERE provider='maqsam' AND status<>'archived';
  IF v_id IS NOT NULL THEN
    UPDATE app_private.maqsam_auto_import SET connection_id=v_id WHERE singleton;
    RETURN v_id;
  END IF;
  IF nullif(rtrim(coalesce(p_origin,''),'/'),'') !~ '^https://api\.[a-z0-9-]+\.maqsam\.com$'
    OR nullif(p_client_id,'') IS NULL OR nullif(p_client_secret,'') IS NULL THEN RAISE EXCEPTION 'Legacy Maqsam binding is unavailable'; END IF;
  v_id:=gen_random_uuid();
  INSERT INTO public.app_telephony_connections(id,provider,status,api_origin,vault_credential_name,webhook_secret_name,client_id_last4,credentials_saved,last_event_at)
  VALUES(v_id,'maqsam','live',rtrim(p_origin,'/'),'telephony/'||v_id,'telephony/'||v_id||'/webhook_secret',right(p_client_id,4),true,now());
  PERFORM app_private.telephony_secret_write('telephony/'||v_id||'/client_id',p_client_id);
  PERFORM app_private.telephony_secret_write('telephony/'||v_id||'/client_secret',p_client_secret);
  PERFORM app_private.telephony_secret_write('telephony/'||v_id||'/webhook_secret',replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''));
  UPDATE public.app_telephony_connections SET webhook_saved=true WHERE id=v_id;
  UPDATE app_private.maqsam_auto_import SET connection_id=v_id WHERE singleton;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.app_maqsam_legacy_bind(text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_maqsam_legacy_bind(text,text,text) TO service_role;

CREATE FUNCTION app_private.telephony_channel_ensure(p_connection uuid,p_provider_channel text,p_number text DEFAULT null,p_name text DEFAULT '') RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,public,pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.app_telephony_channels(connection_id,provider_channel_id,number,name)
  VALUES(p_connection,left(coalesce(nullif(p_provider_channel,''),'default'),160),p_number,left(coalesce(p_name,''),160))
  ON CONFLICT(connection_id,provider_channel_id) DO UPDATE SET updated_at=public.app_telephony_channels.updated_at
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION app_private.telephony_channel_ensure(uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION app_private.telephony_channel_ensure(uuid,text,text,text) TO service_role;

CREATE FUNCTION app_private.telephony_ingest_call(p_connection uuid,p_call jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,public,pg_temp AS $$
DECLARE
  c public.app_telephony_connections; mid uuid; clients_mid uuid; actor uuid; rid uuid; previous jsonb := '{}';
  saved jsonb; incoming jsonb := '{}'; safe jsonb := '{}'; raw jsonb := '{}'; item jsonb;
  pid text; direction text; status text; phone text; call_time timestamptz; channel uuid; agent uuid; agent_label text;
  phone_fields text[]; matches uuid[]; client uuid; k text;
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
  SELECT id INTO mid FROM public.models WHERE name='phone_calls';
  SELECT id INTO clients_mid FROM public.models WHERE name='clients';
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

  -- Only known provider fields enter the browser-readable record. Adapter code has
  -- already removed recording URLs recursively from Hatif's raw payload.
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
  IF coalesce(previous->>'status','unknown') NOT IN ('active','ringing','unknown') AND status IN ('active','ringing') THEN
    incoming:=incoming-'status'-'maqsam_state';
  END IF;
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
  agent_label:=coalesce(nullif(incoming->>'agent_name',''),nullif(previous->>'agent_name',''));
  SELECT a.user_id,coalesce(nullif(u.name_ar,''),nullif(u.name_en,''),a.provider_name) INTO agent,agent_label
    FROM public.app_telephony_agents a LEFT JOIN public.users u ON u.id=a.user_id
   WHERE a.connection_id=c.id AND a.provider_user_id=incoming->>'agent_provider_id' AND a.user_id IS NOT NULL LIMIT 1;
  IF agent IS NULL AND nullif(previous->>'agent_user_id','') IS NOT NULL THEN agent:=(previous->>'agent_user_id')::uuid; END IF;
  channel:=app_private.telephony_channel_ensure(c.id,coalesce(nullif(p_call->>'provider_channel_id',''),'default'),
    CASE WHEN direction='inbound' THEN p_call->>'callee_number' ELSE p_call->>'caller_number' END,'');
  saved:=previous||incoming||jsonb_build_object('call_id',rid,'recording_url',null,
    'client_link',coalesce(nullif(previous->>'client_link',''),client::text),
    '_telephony_ingest',jsonb_build_object('connection_id',c.id,'provider_call_id',pid));
  IF c.provider='maqsam' THEN
    saved:=saved||jsonb_build_object('_maqsam_import',jsonb_build_object('mode','client_phone_match','account',c.id,'batch','automatic','callId',pid));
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
REVOKE ALL ON FUNCTION app_private.telephony_ingest_call(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION app_private.telephony_ingest_call(uuid,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.app_maqsam_auto_claim() RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE s app_private.maqsam_auto_import; token uuid; baseline timestamptz;
BEGIN
  SELECT * INTO s FROM app_private.maqsam_auto_import WHERE singleton FOR UPDATE SKIP LOCKED;
  IF NOT found OR NOT s.enabled OR s.lease_until>now() OR s.connection_id IS NULL THEN RETURN null; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.app_telephony_connections WHERE id=s.connection_id AND status IN ('live','waiting_for_test_call','failed')) THEN RETURN null; END IF;
  token:=gen_random_uuid();
  IF s.window_start IS NULL THEN
    SELECT max(public.try_timestamptz(data->>'call_time')) INTO baseline FROM public.records
      WHERE model_id=(SELECT id FROM public.models WHERE name='phone_calls') AND data->>'provider'='maqsam';
    s.window_start:=coalesce(s.next_start,baseline-interval '1 hour',now()-interval '48 hours');
    s.window_end:=least(now(),s.window_start+interval '7 days');s.page:=1;
  END IF;
  UPDATE app_private.maqsam_auto_import SET lease=token,lease_until=now()+interval '5 minutes',window_start=s.window_start,window_end=s.window_end,page=s.page WHERE singleton;
  RETURN jsonb_build_object('lease',token,'start',floor(extract(epoch FROM s.window_start)),'end',floor(extract(epoch FROM s.window_end)),'page',s.page,'connection_id',s.connection_id);
END $$;

CREATE OR REPLACE FUNCTION public.app_maqsam_auto_stage(p_lease uuid,p_rows jsonb) RETURNS void LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE d jsonb; s app_private.maqsam_auto_import; rid uuid;
BEGIN
  SELECT * INTO s FROM app_private.maqsam_auto_import WHERE singleton AND enabled AND lease=p_lease AND lease_until>now() FOR UPDATE;
  IF NOT found OR s.connection_id IS NULL THEN RAISE EXCEPTION 'Import lease required'; END IF;
  IF jsonb_typeof(p_rows)<>'array' OR jsonb_array_length(p_rows)>100 THEN RAISE EXCEPTION 'Invalid import batch'; END IF;
  IF EXISTS(SELECT 1 FROM public.ai_automation_settings WHERE call_result_ai) THEN RAISE EXCEPTION 'Call import requires call-result automation off'; END IF;
  FOR d IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    rid:=app_private.telephony_ingest_call(s.connection_id,d||jsonb_build_object('provider','maqsam','provider_call_id',d->>'maqsam_call_id'));
    INSERT INTO app_private.maqsam_auto_items(provider_id,call_id,audio_ready)
    VALUES(d->>'maqsam_call_id',rid,EXISTS(SELECT 1 FROM public.files WHERE record_id=rid AND mime_type='audio/mpeg' AND status='active'))
    ON CONFLICT(provider_id) DO UPDATE SET call_id=excluded.call_id;
  END LOOP;
  IF jsonb_array_length(p_rows)>0 THEN PERFORM public.app_telephony_service_action('provider_event',s.connection_id,'{}'); END IF;
END $$;

CREATE OR REPLACE FUNCTION public.app_maqsam_auto_archive(p_lease uuid,p_id text,p_bytes bigint,p_hash text) RETURNS void LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE item app_private.maqsam_auto_items; actor uuid; mid uuid; path text; import_context text;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM app_private.maqsam_auto_import WHERE singleton AND lease=p_lease AND lease_until>now()) THEN RAISE EXCEPTION 'Import lease required'; END IF;
  SELECT * INTO strict item FROM app_private.maqsam_auto_items WHERE provider_id=p_id FOR UPDATE;
  IF item.audio_ready THEN RETURN; END IF;
  IF p_bytes IS NULL OR p_bytes<1 OR p_bytes>26214400 OR p_hash IS NULL OR p_hash!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid audio receipt'; END IF;
  path:='maqsam/auto/'||item.call_id::text||'.mp3';
  IF NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='call-recordings' AND NOT public) THEN RAISE EXCEPTION 'Private audio bucket required'; END IF;
  SELECT created_by_user_id,model_id INTO actor,mid FROM public.records WHERE id=item.call_id;
  INSERT INTO public.files(id,record_id,model_id,uploaded_by_user_id,owner_user_id,original_name,title,mime_type,size_bytes,storage_bucket,storage_path,kind,document_type,origin,confidentiality,checksum_sha256)
  VALUES(item.file_id,item.call_id,mid,actor,actor,'Maqsam-'||p_id||'.mp3','Maqsam call recording','audio/mpeg',p_bytes,'call-recordings',path,'audio','other','integration_inbound','restricted',p_hash)
  ON CONFLICT(id) DO NOTHING;
  INSERT INTO public.file_links(file_id,model_id,record_id,role,uploaded_by_user_id,confidentiality)
  SELECT item.file_id,mid,item.call_id,'attachment',actor,'restricted' WHERE NOT EXISTS(SELECT 1 FROM public.file_links WHERE file_id=item.file_id AND record_id=item.call_id);
  import_context:=current_setting('app.maqsam_import',true);
  PERFORM set_config('app.maqsam_import','client_link_only',true);
  UPDATE public.records SET data=data||jsonb_build_object('maqsam_recording_status','ready','recording_status','ready') WHERE id=item.call_id;
  PERFORM set_config('app.maqsam_import',coalesce(import_context,''),true);
  UPDATE app_private.maqsam_auto_items SET audio_ready=true,last_error=null WHERE provider_id=p_id;
END $$;

CREATE FUNCTION public.app_telephony_ingest_service(p_connection uuid,p_call jsonb) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
  SELECT app_private.telephony_ingest_call(p_connection,p_call)
$$;
REVOKE ALL ON FUNCTION public.app_telephony_ingest_service(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_telephony_ingest_service(uuid,jsonb) TO service_role;

COMMIT;

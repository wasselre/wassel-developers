-- Authenticated Hatif delivery, private audio retries and staff attribution.
-- Provider recording URLs exist only in this service-role queue, never in call records.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- The legacy bucket was public. Calling audio is private for every provider;
-- public object reads would bypass both recording permissions and signed links.
UPDATE storage.buckets SET public=false,file_size_limit=26214400,
  allowed_mime_types=ARRAY['audio/mpeg','audio/wav','audio/x-wav','audio/ogg','audio/mp4'] WHERE id='call-recordings';
DROP POLICY IF EXISTS call_recordings_public_read ON storage.objects;

CREATE TABLE app_private.app_hatif_recording_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL REFERENCES public.app_telephony_connections(id) ON DELETE CASCADE,
  call_id uuid NOT NULL REFERENCES public.call_logs(id) ON DELETE CASCADE UNIQUE,
  file_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  provider_url text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','downloading','retry','ready','parked')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  byte_size bigint,
  sha256 text,
  mime_type text,
  storage_path text,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX app_hatif_recording_due ON app_private.app_hatif_recording_queue(next_attempt_at) WHERE state IN ('pending','retry');
ALTER TABLE app_private.app_hatif_recording_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_private.app_hatif_recording_queue FROM PUBLIC,anon,authenticated;
GRANT ALL ON app_private.app_hatif_recording_queue TO service_role;

CREATE FUNCTION public.app_hatif_webhook_auth(p_connection uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT jsonb_build_object('provider',c.provider,'status',c.status,
    'webhook_secret',(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name=c.webhook_secret_name),
    'channels',coalesce((SELECT jsonb_agg(jsonb_build_object('channel_id',h.provider_channel_id,'signing_key',
      (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name=h.signing_key_secret_name))) FROM public.app_telephony_channels h
      WHERE h.connection_id=c.id AND h.signing_key_secret_name IS NOT NULL),'[]'))
  FROM public.app_telephony_connections c WHERE c.id=p_connection AND c.provider='hatif' AND c.status<>'archived'
$$;
REVOKE ALL ON FUNCTION public.app_hatif_webhook_auth(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_hatif_webhook_auth(uuid) TO service_role;

CREATE FUNCTION public.app_hatif_call_ingest(p_connection uuid,p_channel text,p_call jsonb,p_recording_url text DEFAULT null) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,public,app_private,pg_temp AS $$
DECLARE c public.app_telephony_connections; rid uuid;
BEGIN
  SELECT * INTO c FROM public.app_telephony_connections WHERE id=p_connection AND provider='hatif' FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'Phone connection not found'; END IF;
  IF c.status NOT IN ('waiting_for_test_call','live') THEN RAISE EXCEPTION 'Phone connection is not accepting calls'; END IF;
  rid:=app_private.telephony_ingest_call(c.id,p_call||jsonb_build_object('provider','hatif','provider_channel_id',p_channel));
  UPDATE public.app_telephony_channels SET webhook_confirmed_at=coalesce(webhook_confirmed_at,now()),updated_at=now()
    WHERE connection_id=c.id AND provider_channel_id=p_channel;
  PERFORM public.app_telephony_service_action('provider_event',c.id,'{}');
  IF nullif(p_recording_url,'') IS NOT NULL THEN
    IF p_recording_url !~ '^https://' OR char_length(p_recording_url)>4096 THEN RAISE EXCEPTION 'Invalid recording URL'; END IF;
    INSERT INTO app_private.app_hatif_recording_queue(connection_id,call_id,provider_url)
    VALUES(c.id,rid,p_recording_url)
    ON CONFLICT(call_id) DO UPDATE SET provider_url=excluded.provider_url,
      state=CASE WHEN app_private.app_hatif_recording_queue.state='ready' THEN 'ready' ELSE 'pending' END,
      next_attempt_at=CASE WHEN app_private.app_hatif_recording_queue.state='ready' THEN app_private.app_hatif_recording_queue.next_attempt_at ELSE now() END,
      updated_at=now();
  END IF;
  RETURN rid;
END $$;

CREATE FUNCTION public.app_hatif_recording_claim(p_limit integer DEFAULT 2) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,public,app_private,pg_temp AS $$
DECLARE result jsonb;
BEGIN
  WITH candidates AS (
    SELECT q.id FROM app_private.app_hatif_recording_queue q
    JOIN public.app_telephony_connections c ON c.id=q.connection_id AND c.status='live'
    WHERE (q.state IN ('pending','retry') OR (q.state='downloading' AND q.lease_until<now()))
      AND q.next_attempt_at<=now() AND (q.lease_until IS NULL OR q.lease_until<now())
    ORDER BY q.next_attempt_at LIMIT least(greatest(coalesce(p_limit,2),1),5) FOR UPDATE OF q SKIP LOCKED
  ), claimed AS (
    UPDATE app_private.app_hatif_recording_queue q SET state='downloading',lease_until=now()+interval '2 minutes',updated_at=now()
    FROM candidates c WHERE q.id=c.id RETURNING q.*
  ) SELECT jsonb_agg(jsonb_build_object('id',q.id,'connection_id',q.connection_id,'call_id',q.call_id,'provider_url',q.provider_url,'file_id',q.file_id,'attempts',q.attempts)) INTO result FROM claimed q;
  RETURN coalesce(result,'[]');
END $$;

CREATE FUNCTION public.app_hatif_recording_finish(p_id uuid,p_state text,p_error text DEFAULT null,p_bytes bigint DEFAULT null,p_hash text DEFAULT null,
  p_mime text DEFAULT null,p_storage_path text DEFAULT null) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,public,app_private,pg_temp AS $$
DECLARE q app_private.app_hatif_recording_queue; mid uuid; actor uuid;
BEGIN
  SELECT * INTO q FROM app_private.app_hatif_recording_queue WHERE id=p_id FOR UPDATE;
  IF q.id IS NULL THEN RAISE EXCEPTION 'Recording job not found'; END IF;
  IF p_state='ready' THEN
    IF q.state='ready' THEN RETURN; END IF;
    IF p_bytes<1 OR p_bytes>26214400 OR p_hash!~'^[a-f0-9]{64}$' OR p_mime NOT IN ('audio/mpeg','audio/wav','audio/x-wav','audio/ogg','audio/mp4')
      OR p_storage_path!~'^telephony/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.(mp3|wav|ogg|m4a)$' THEN RAISE EXCEPTION 'Invalid audio receipt'; END IF;
    IF NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='call-recordings' AND NOT public) THEN RAISE EXCEPTION 'Private audio bucket required'; END IF;
    SELECT model_id,created_by_user_id INTO mid,actor FROM public.records WHERE id=q.call_id;
    INSERT INTO public.files(id,record_id,model_id,uploaded_by_user_id,owner_user_id,original_name,title,mime_type,size_bytes,storage_bucket,storage_path,kind,document_type,origin,confidentiality,checksum_sha256)
    VALUES(q.file_id,q.call_id,mid,actor,actor,'Hatif-'||q.call_id||'.'||right(p_storage_path,position('.' in reverse(p_storage_path))-1),'Hatif call recording',
      p_mime,p_bytes,'call-recordings',p_storage_path,'audio','other','integration_inbound','restricted',p_hash) ON CONFLICT(id) DO NOTHING;
    INSERT INTO public.file_links(file_id,model_id,record_id,role,uploaded_by_user_id,confidentiality)
    SELECT q.file_id,mid,q.call_id,'attachment',actor,'restricted' WHERE NOT EXISTS(SELECT 1 FROM public.file_links WHERE file_id=q.file_id AND record_id=q.call_id);
    UPDATE public.records SET data=data||jsonb_build_object('recording_status','ready','maqsam_recording_status','ready') WHERE id=q.call_id;
    UPDATE app_private.app_hatif_recording_queue SET state='ready',byte_size=p_bytes,sha256=p_hash,mime_type=p_mime,storage_path=p_storage_path,
      lease_until=null,last_error=null,updated_at=now() WHERE id=q.id;
  ELSIF p_state IN ('retry','parked') THEN
    UPDATE app_private.app_hatif_recording_queue SET state=p_state,attempts=attempts+1,last_error=left(coalesce(p_error,'Audio download failed'),500),lease_until=null,
      next_attempt_at=now()+make_interval(mins=>least(360,5*power(2,least(attempts,10))::int)),updated_at=now() WHERE id=q.id;
  ELSE RAISE EXCEPTION 'Invalid recording result'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.app_hatif_call_ingest(uuid,text,jsonb,text),public.app_hatif_recording_claim(integer),public.app_hatif_recording_finish(uuid,text,text,bigint,text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_hatif_call_ingest(uuid,text,jsonb,text),public.app_hatif_recording_claim(integer),public.app_hatif_recording_finish(uuid,text,text,bigint,text,text,text) TO service_role;

-- A visible task recording additionally requires its own recording permission.
-- calls.recordings_all retains the wider access it already had.
DROP POLICY IF EXISTS app_call_task_recordings_read ON public.files;
CREATE POLICY app_call_task_recordings_read ON public.files FOR SELECT TO authenticated
  USING (storage_bucket='call-recordings' AND app_private.call_recording_visible(record_id)
    AND (app_private.has('sales','calls.recordings') OR app_private.has('sales','calls.recordings_all')));
DROP POLICY IF EXISTS app_call_task_recordings_read ON storage.objects;
CREATE POLICY app_call_task_recordings_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id='call-recordings' AND (app_private.has('sales','calls.recordings') OR app_private.has('sales','calls.recordings_all'))
    AND EXISTS(SELECT 1 FROM public.files f WHERE f.storage_bucket=objects.bucket_id AND f.storage_path=objects.name AND app_private.call_recording_visible(f.record_id)));
COMMIT;

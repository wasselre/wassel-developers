-- Calling settings, guarded one-minute jobs, contact-name bookkeeping and health.
-- A fresh company has no live connection and both paid/optional behaviours off.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE TABLE public.app_calling_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK(id),
  contact_sync boolean NOT NULL DEFAULT false,
  own_transcription boolean NOT NULL DEFAULT false,
  silent_hours_alert integer NOT NULL DEFAULT 8 CHECK(silent_hours_alert BETWEEN 1 AND 168),
  version integer NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.app_calling_settings(id) VALUES(true) ON CONFLICT DO NOTHING;
ALTER TABLE public.app_calling_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_calling_settings FROM PUBLIC,anon;
GRANT SELECT ON public.app_calling_settings TO authenticated;
GRANT ALL ON public.app_calling_settings TO service_role;
CREATE POLICY app_calling_settings_read_policy ON public.app_calling_settings FOR SELECT TO authenticated USING(
  app_private.has('technical','calls.connection_manage') OR app_private.has('technical','calls.contact_sync_manage') OR app_private.has('technical','calls.transcription_manage'));

CREATE FUNCTION public.app_calling_settings_read() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NOT (app_private.has('technical','calls.connection_manage') OR app_private.has('technical','calls.contact_sync_manage') OR app_private.has('technical','calls.transcription_manage'))
    THEN RAISE EXCEPTION 'Permission required: calling settings' USING ERRCODE='WS403'; END IF;
  RETURN (SELECT jsonb_build_object('contact_sync',contact_sync,'own_transcription',own_transcription,'silent_hours_alert',silent_hours_alert,'version',version)
    FROM public.app_calling_settings WHERE id);
END $$;
CREATE FUNCTION public.app_calling_settings_save(p_contact_sync boolean,p_own_transcription boolean,p_expected_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.app_calling_settings;
BEGIN
  SELECT * INTO s FROM public.app_calling_settings WHERE id FOR UPDATE;
  IF s.version<>p_expected_version THEN RAISE EXCEPTION 'Calling settings changed; read them again'; END IF;
  IF p_contact_sync IS DISTINCT FROM s.contact_sync AND NOT app_private.has('technical','calls.contact_sync_manage')
    THEN RAISE EXCEPTION 'Permission required: sync client names' USING ERRCODE='WS403'; END IF;
  IF p_own_transcription IS DISTINCT FROM s.own_transcription AND NOT app_private.has('technical','calls.transcription_manage')
    THEN RAISE EXCEPTION 'Permission required: transcribe calls' USING ERRCODE='WS403'; END IF;
  UPDATE public.app_calling_settings SET contact_sync=p_contact_sync,own_transcription=p_own_transcription,version=version+1,updated_by=app_private.app_user_id(),updated_at=now() WHERE id;
  RETURN public.app_calling_settings_read();
END $$;
REVOKE ALL ON FUNCTION public.app_calling_settings_read(),public.app_calling_settings_save(boolean,boolean,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.app_calling_settings_read(),public.app_calling_settings_save(boolean,boolean,integer) TO authenticated;

CREATE TABLE app_private.app_hatif_contact_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL REFERENCES public.app_telephony_connections(id) ON DELETE CASCADE,
  client_record_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  phone_number text NOT NULL,
  desired_name text NOT NULL DEFAULT '',
  sent_phone text,
  sent_name text,
  provider_contact_id text,
  status text CHECK(status IN ('synced','kept_hatif_name','skipped','failed','parked')),
  detail text,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  synced_at timestamptz,
  client_updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(connection_id,client_record_id)
);
CREATE UNIQUE INDEX app_hatif_contact_phone_owner ON app_private.app_hatif_contact_items(connection_id,phone_number) WHERE status='synced';
ALTER TABLE app_private.app_hatif_contact_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_private.app_hatif_contact_items FROM PUBLIC,anon,authenticated;
GRANT ALL ON app_private.app_hatif_contact_items TO service_role;

CREATE FUNCTION public.app_hatif_contact_due(p_connection uuid,p_limit integer DEFAULT 90) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE v_phone text; client_row record;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.app_telephony_connections c,public.app_calling_settings s
    WHERE c.id=p_connection AND c.provider='hatif' AND c.status='live' AND s.id AND s.contact_sync) THEN RETURN '[]'; END IF;
  -- New and changed clients become candidates. A shared phone is returned to neither
  -- client rather than letting two records rename one provider contact forever.
  FOR client_row IN
    SELECT rec.id,rec.data,rec.updated_at,app_private.maqsam_client_phone(rec.data->>'phone_number') phone
    FROM public.records rec JOIN public.models m ON m.id=rec.model_id AND m.name='clients'
    WHERE coalesce(rec.data->>'is_retired','false')<>'true'
      AND (NOT EXISTS(SELECT 1 FROM app_private.app_hatif_contact_items i WHERE i.connection_id=p_connection AND i.client_record_id=rec.id)
        OR EXISTS(SELECT 1 FROM app_private.app_hatif_contact_items i WHERE i.connection_id=p_connection AND i.client_record_id=rec.id
          AND (rec.updated_at>i.client_updated_at OR (i.status='failed' AND i.next_attempt_at<=now()))))
    ORDER BY rec.updated_at LIMIT least(greatest(coalesce(p_limit,90),1),200)
  LOOP
    v_phone:=client_row.phone;
    IF v_phone IS NULL OR (SELECT count(*) FROM public.records x JOIN public.models xm ON xm.id=x.model_id AND xm.name='clients'
      WHERE app_private.maqsam_client_phone(x.data->>'phone_number')=v_phone)<>1 THEN CONTINUE; END IF;
    INSERT INTO app_private.app_hatif_contact_items(connection_id,client_record_id,phone_number,client_updated_at)
    VALUES(p_connection,client_row.id,v_phone,client_row.updated_at)
    ON CONFLICT(connection_id,client_record_id) DO UPDATE SET phone_number=excluded.phone_number,client_updated_at=excluded.client_updated_at,
      next_attempt_at=CASE WHEN app_private.app_hatif_contact_items.phone_number IS DISTINCT FROM excluded.phone_number
        OR app_private.app_hatif_contact_items.client_updated_at IS DISTINCT FROM excluded.client_updated_at THEN now()
        ELSE app_private.app_hatif_contact_items.next_attempt_at END;
  END LOOP;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',i.id,'client_record_id',i.client_record_id,'client_name',rec.data->>'client_name',
    'client_code',coalesce(rec.data->>'client_code',rec.data->>'code'),'phone_number',i.phone_number,'desired_name',i.desired_name,
    'sent_phone',i.sent_phone,'sent_name',i.sent_name,'provider_contact_id',i.provider_contact_id,'status',i.status,
    'attempts',i.attempts,'synced_at',i.synced_at) ORDER BY i.next_attempt_at,i.created_at)
    FROM app_private.app_hatif_contact_items i JOIN public.records rec ON rec.id=i.client_record_id
    WHERE i.connection_id=p_connection AND i.next_attempt_at<=now() AND coalesce(i.status,'') NOT IN ('parked','skipped')
      AND (i.status IS NULL OR i.status='failed' OR i.client_updated_at>=coalesce(i.synced_at,'epoch'::timestamptz))
    LIMIT least(greatest(coalesce(p_limit,90),1),200)),'[]');
END $$;

CREATE FUNCTION public.app_hatif_contact_result(p_id uuid,p_status text,p_desired_name text,p_provider_contact_id text DEFAULT null,p_detail text DEFAULT null) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
  IF p_status NOT IN ('synced','kept_hatif_name','skipped','failed','parked') THEN RAISE EXCEPTION 'Invalid contact sync result'; END IF;
  UPDATE app_private.app_hatif_contact_items SET desired_name=left(coalesce(p_desired_name,''),100),provider_contact_id=coalesce(p_provider_contact_id,provider_contact_id),
    status=p_status,detail=left(p_detail,500),sent_phone=CASE WHEN p_status='synced' THEN phone_number ELSE sent_phone END,
    sent_name=CASE WHEN p_status='synced' THEN left(coalesce(p_desired_name,''),100) WHEN p_status='kept_hatif_name' THEN null ELSE sent_name END,
    attempts=CASE WHEN p_status='failed' THEN attempts+1 ELSE 0 END,
    next_attempt_at=CASE WHEN p_status='failed' THEN now()+make_interval(mins=>least(360,5*power(2,least(attempts,10))::int))
      WHEN p_status='parked' THEN now() WHEN p_status IN ('synced','kept_hatif_name') THEN now()+interval '1 day' ELSE now()+interval '6 hours' END,
    synced_at=CASE WHEN p_status IN ('synced','kept_hatif_name') THEN now() ELSE synced_at END,updated_at=now() WHERE id=p_id;
  IF NOT found THEN RAISE EXCEPTION 'Contact sync item not found'; END IF;
END $$;
CREATE FUNCTION public.app_hatif_contact_retry(p_id uuid,p_delay_seconds integer,p_detail text DEFAULT null) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
  UPDATE app_private.app_hatif_contact_items SET status='failed',attempts=attempts+1,detail=left(coalesce(p_detail,'Hatif contact sync failed'),500),
    next_attempt_at=now()+make_interval(secs=>greatest(1,least(86400,coalesce(p_delay_seconds,60)))),updated_at=now() WHERE id=p_id;
  IF NOT found THEN RAISE EXCEPTION 'Contact sync item not found'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.app_hatif_contact_due(uuid,integer),public.app_hatif_contact_result(uuid,text,text,text,text),public.app_hatif_contact_retry(uuid,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_hatif_contact_due(uuid,integer),public.app_hatif_contact_result(uuid,text,text,text,text),public.app_hatif_contact_retry(uuid,integer,text) TO service_role;

-- These functions do nothing unless both the work and the scheduler credentials exist.
-- Their two schedules cannot enable syncing without live work and those credentials.
CREATE FUNCTION public.app_calling_tick(p_kind text DEFAULT 'contacts') RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE v_origin text; v_secret text;
BEGIN
  IF p_kind NOT IN ('contacts','recordings') THEN RAISE EXCEPTION 'Unknown calling job'; END IF;
  IF p_kind='contacts' AND NOT EXISTS(SELECT 1 FROM public.app_telephony_connections c,public.app_calling_settings s
    WHERE c.provider='hatif' AND c.status='live' AND s.id AND s.contact_sync) THEN RETURN false; END IF;
  IF p_kind='recordings' AND NOT EXISTS(SELECT 1 FROM app_private.app_hatif_recording_queue q
    JOIN public.app_telephony_connections c ON c.id=q.connection_id AND c.status='live'
    WHERE q.state IN ('pending','retry') AND q.next_attempt_at<=now()) THEN RETURN false; END IF;
  SELECT decrypted_secret INTO v_origin FROM vault.decrypted_secrets WHERE name='app_origin';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name='hatif_scheduler_secret';
  IF nullif(v_origin,'') IS NULL OR char_length(coalesce(v_secret,''))<32 THEN RETURN false; END IF;
  PERFORM net.http_post(url:=rtrim(v_origin,'/')||'/functions/v1/hatif-contact-sync',
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_secret),
    body:=jsonb_build_object('job',p_kind),timeout_milliseconds:=55000);
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.app_calling_tick(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_calling_tick(text) TO service_role;

DO $cron$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_extension WHERE extname='pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname IN ('app-hatif-contact-sync','app-hatif-recording-drain');
    PERFORM cron.schedule('app-hatif-contact-sync','* * * * *',$job$SELECT public.app_calling_tick('contacts')$job$);
    PERFORM cron.schedule('app-hatif-recording-drain','* * * * *',$job$SELECT public.app_calling_tick('recordings')$job$);
  END IF;
END $cron$;

ALTER TABLE public.app_calling_settings ADD COLUMN recording_retention_days integer CHECK(recording_retention_days BETWEEN 1 AND 3650);

CREATE OR REPLACE FUNCTION public.app_calling_settings_read() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NOT (app_private.has('technical','calls.connection_manage') OR app_private.has('technical','calls.contact_sync_manage') OR app_private.has('technical','calls.transcription_manage'))
    THEN RAISE EXCEPTION 'Permission required: calling settings' USING ERRCODE='WS403'; END IF;
  RETURN (SELECT jsonb_build_object('contact_sync',contact_sync,'own_transcription',own_transcription,'silent_hours_alert',silent_hours_alert,
    'recording_retention_days',recording_retention_days,'version',version) FROM public.app_calling_settings WHERE id);
END $$;

CREATE OR REPLACE FUNCTION public.app_calling_settings_save(p_contact_sync boolean,p_own_transcription boolean,p_expected_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  RETURN public.app_calling_settings_save(p_contact_sync,p_own_transcription,p_expected_version,
    (SELECT recording_retention_days FROM public.app_calling_settings WHERE id));
END $$;

CREATE FUNCTION public.app_calling_settings_save(p_contact_sync boolean,p_own_transcription boolean,p_expected_version integer,p_recording_retention_days integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.app_calling_settings;
BEGIN
  SELECT * INTO s FROM public.app_calling_settings WHERE id FOR UPDATE;
  IF s.version<>p_expected_version THEN RAISE EXCEPTION 'Calling settings changed; read them again'; END IF;
  IF p_contact_sync IS DISTINCT FROM s.contact_sync AND NOT app_private.has('technical','calls.contact_sync_manage')
    THEN RAISE EXCEPTION 'Permission required: sync client names' USING ERRCODE='WS403'; END IF;
  IF p_own_transcription IS DISTINCT FROM s.own_transcription AND NOT app_private.has('technical','calls.transcription_manage')
    THEN RAISE EXCEPTION 'Permission required: transcribe calls' USING ERRCODE='WS403'; END IF;
  IF p_recording_retention_days IS DISTINCT FROM s.recording_retention_days AND NOT app_private.has('technical','calls.connection_manage')
    THEN RAISE EXCEPTION 'Permission required: manage the phone connection' USING ERRCODE='WS403'; END IF;
  UPDATE public.app_calling_settings SET contact_sync=p_contact_sync,own_transcription=p_own_transcription,
    recording_retention_days=p_recording_retention_days,version=version+1,updated_by=app_private.app_user_id(),updated_at=now() WHERE id;
  RETURN public.app_calling_settings_read();
END $$;
REVOKE ALL ON FUNCTION public.app_calling_settings_save(boolean,boolean,integer,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.app_calling_settings_save(boolean,boolean,integer,integer) TO authenticated;

-- Other streams own the module, onboarding and AI-worker objects. A blank company
-- can install Calling before or after them; absent optional objects never block a call.
CREATE FUNCTION app_private.calling_module_on() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE enabled boolean;
BEGIN
  IF to_regprocedure('app_private.module_on(text)') IS NULL THEN RETURN true; END IF;
  EXECUTE 'SELECT app_private.module_on($1)' INTO enabled USING 'calling';
  RETURN coalesce(enabled,false);
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;

CREATE FUNCTION app_private.setup_check_calling_connected() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT app_private.calling_module_on() AND EXISTS(SELECT 1 FROM public.app_telephony_connections WHERE status='live')
$$;
CREATE FUNCTION public.app_telephony_setup_state() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT jsonb_build_object('connected',app_private.setup_check_calling_connected())
$$;
REVOKE ALL ON FUNCTION app_private.setup_check_calling_connected() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.app_telephony_setup_state() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.app_telephony_setup_state() TO authenticated;
GRANT EXECUTE ON FUNCTION app_private.setup_check_calling_connected() TO service_role;
CREATE FUNCTION app_private.calling_setup_seed() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
  IF to_regclass('app_private.setup_items') IS NULL THEN RETURN; END IF;
  BEGIN
    EXECUTE $row$INSERT INTO app_private.setup_items(key,kind,sort_order,required,settings_key,check_fn,module,service)
      VALUES('calling_connected','sales',60,false,null,'app_private.setup_check_calling_connected','calling','/api/telephony/connection') ON CONFLICT DO NOTHING$row$;
  EXCEPTION WHEN undefined_column THEN
    EXECUTE $row$INSERT INTO app_private.setup_items(key,kind,sort_order,required,settings_key)
      VALUES('calling_connected','sales',60,false,null) ON CONFLICT DO NOTHING$row$;
  END;
END $$;
REVOKE ALL ON FUNCTION app_private.calling_setup_seed() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION app_private.calling_setup_seed() TO service_role;
SELECT app_private.calling_setup_seed();

CREATE TABLE public.app_telephony_transcription_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id uuid NOT NULL REFERENCES public.call_logs(id) ON DELETE CASCADE UNIQUE,
  storage_bucket text NOT NULL,
  storage_path text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','working','done','failed','skipped')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX app_telephony_transcription_due ON public.app_telephony_transcription_queue(created_at) WHERE status='queued';
ALTER TABLE public.app_telephony_transcription_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_telephony_transcription_queue FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.app_telephony_transcription_queue TO service_role;

CREATE FUNCTION app_private.telephony_transcription_queue() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
  IF NEW.storage_bucket='call-recordings' AND NEW.status='active' AND NEW.mime_type LIKE 'audio/%'
    AND app_private.calling_module_on()
    AND EXISTS(SELECT 1 FROM public.app_calling_settings s WHERE s.id AND s.own_transcription)
    AND EXISTS(SELECT 1 FROM public.call_logs l JOIN public.records r ON r.id=l.id
      WHERE l.id=NEW.record_id AND nullif(l.transcription->>'text','') IS NULL AND nullif(r.data->>'transcription_text','') IS NULL) THEN
    INSERT INTO public.app_telephony_transcription_queue(call_id,storage_bucket,storage_path)
    VALUES(NEW.record_id,NEW.storage_bucket,NEW.storage_path) ON CONFLICT(call_id) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_telephony_transcription_queue AFTER INSERT ON public.files
  FOR EACH ROW EXECUTE FUNCTION app_private.telephony_transcription_queue();

CREATE FUNCTION app_private.telephony_transcription_wake() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
  IF to_regprocedure('app_private.ai_worker_wake()') IS NOT NULL THEN
    BEGIN EXECUTE 'SELECT app_private.ai_worker_wake()'; EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Calling transcription wake was skipped: %',SQLERRM;
    END;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_telephony_transcription_wake AFTER INSERT ON public.app_telephony_transcription_queue
  FOR EACH ROW EXECUTE FUNCTION app_private.telephony_transcription_wake();

CREATE FUNCTION app_private.telephony_transcript_save(p_queue_id uuid,p_text text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE q public.app_telephony_transcription_queue; l public.call_logs; existing text;
BEGIN
  IF nullif(btrim(p_text),'') IS NULL THEN RAISE EXCEPTION 'Transcript text is required'; END IF;
  SELECT * INTO q FROM public.app_telephony_transcription_queue WHERE id=p_queue_id FOR UPDATE;
  IF q.id IS NULL THEN RAISE EXCEPTION 'Transcription job not found'; END IF;
  IF q.status IN ('done','skipped') THEN RETURN false; END IF;
  SELECT * INTO l FROM public.call_logs WHERE id=q.call_id FOR UPDATE;
  SELECT data->>'transcription_text' INTO existing FROM public.records WHERE id=q.call_id FOR UPDATE;
  IF l.id IS NULL OR nullif(l.transcription->>'text','') IS NOT NULL OR nullif(existing,'') IS NOT NULL THEN
    UPDATE public.app_telephony_transcription_queue SET status='skipped',updated_at=now() WHERE id=q.id;
    RETURN false;
  END IF;
  UPDATE public.call_logs SET transcription=jsonb_build_object('text',p_text,'words','[]'::jsonb) WHERE id=q.call_id;
  UPDATE public.records SET data=jsonb_set(data,'{transcription_text}',to_jsonb(p_text),true) WHERE id=q.call_id;
  UPDATE public.app_telephony_transcription_queue SET status='done',last_error=null,updated_at=now() WHERE id=q.id;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION app_private.telephony_transcript_save(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION app_private.telephony_transcript_save(uuid,text) TO service_role;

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
    WHERE q.state IN ('pending','retry') AND q.next_attempt_at<=now()) THEN RETURN false; END IF;
  SELECT decrypted_secret INTO v_origin FROM vault.decrypted_secrets WHERE name='app_origin';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name='hatif_scheduler_secret';
  IF nullif(v_origin,'') IS NULL OR char_length(coalesce(v_secret,''))<32 THEN RETURN false; END IF;
  PERFORM net.http_post(url:=rtrim(v_origin,'/')||'/functions/v1/hatif-contact-sync',
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_secret),
    body:=jsonb_build_object('job',p_kind),timeout_milliseconds:=55000);
  RETURN true;
END $$;

-- Counts elapsed work, not wall-clock time: Sunday-Thursday 08:00-17:00 in Riyadh.
CREATE FUNCTION app_private.calling_working_hours_between(p_start timestamptz,p_end timestamptz) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE day date; opened timestamptz; closed timestamptz; total numeric := 0;
BEGIN
  IF p_start IS NULL OR p_end IS NULL OR p_end<=p_start THEN RETURN 0; END IF;
  FOR day IN SELECT generate_series((p_start AT TIME ZONE 'Asia/Riyadh')::date,(p_end AT TIME ZONE 'Asia/Riyadh')::date,interval '1 day')::date LOOP
    IF extract(isodow FROM day) BETWEEN 1 AND 4 OR extract(isodow FROM day)=7 THEN
      opened:=(day+time '08:00') AT TIME ZONE 'Asia/Riyadh';
      closed:=(day+time '17:00') AT TIME ZONE 'Asia/Riyadh';
      total:=total+greatest(0,extract(epoch FROM least(p_end,closed)-greatest(p_start,opened))/3600);
    END IF;
  END LOOP;
  RETURN total;
END $$;

CREATE FUNCTION app_private.calling_channel_health(p_now timestamptz)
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
        WHEN c.status='failed' AND c.last_error IS NOT NULL THEN 'The phone provider check failed' END,
      app_private.calling_working_hours_between(coalesce(c.last_event_at,c.created_at),p_now),
      jsonb_build_object('connection_id',c.id,'provider',c.provider,'connection_status',c.status,
        'provider_auth_failures',c.provider_auth_failures,'silent_hours_alert',s.silent_hours_alert),c.status='live',s.silent_hours_alert
    FROM public.app_telephony_connections c CROSS JOIN public.app_calling_settings s WHERE s.id AND c.status<>'archived'
  LOOP
    status:=CASE WHEN NOT enabled THEN 'off' WHEN error IS NOT NULL THEN 'error' WHEN live AND elapsed>=threshold THEN 'stale' ELSE 'ok' END;
    RETURN NEXT;
  END LOOP;
END $$;

CREATE OR REPLACE VIEW public.app_channel_health WITH(security_invoker=true) AS
  SELECT * FROM app_private.channel_health(now())
  UNION ALL SELECT * FROM app_private.calling_channel_health(now());

CREATE OR REPLACE FUNCTION public.app_telephony_health() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
  IF NOT app_private.has('technical','calls.connection_manage') THEN RAISE EXCEPTION 'Permission required: manage the phone connection' USING ERRCODE='WS403'; END IF;
  IF NOT app_private.calling_module_on() THEN RETURN '[]'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('connection_id',h.channel_key,'provider',c.provider,'status',c.status,
    'health_status',h.status,'last_event_at',c.last_event_at,'working_hours_silent',app_private.calling_working_hours_between(coalesce(c.last_event_at,c.created_at),now()),
    'silent_hours_alert',s.silent_hours_alert,'provider_auth_failures',c.provider_auth_failures,'last_provider_status',c.last_provider_status,
    'silent',h.status='stale','needs_credentials',c.provider_auth_failures>=3,'last_error',c.last_error))
    FROM public.app_telephony_connections c CROSS JOIN public.app_calling_settings s
    JOIN app_private.calling_channel_health(now()) h ON h.channel_key='calling:'||c.id
    WHERE s.id AND c.status<>'archived'),'[]');
END $$;
REVOKE ALL ON FUNCTION public.app_telephony_health() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.app_telephony_health() TO authenticated;
COMMIT;

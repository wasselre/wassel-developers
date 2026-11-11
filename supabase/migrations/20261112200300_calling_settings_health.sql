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
-- They are the only cron bodies, so installing a uniform schedule cannot enable syncing.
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

CREATE FUNCTION public.app_telephony_health() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NOT app_private.has('technical','calls.connection_manage') THEN RAISE EXCEPTION 'Permission required: manage the phone connection' USING ERRCODE='WS403'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('connection_id',c.id,'provider',c.provider,'status',c.status,'last_event_at',c.last_event_at,
    'silent',c.status='live' AND (c.last_event_at IS NULL OR c.last_event_at<now()-make_interval(hours=>s.silent_hours_alert)),
    'needs_credentials',c.last_error IS NOT NULL AND c.last_error ILIKE '%credential%'))
    FROM public.app_telephony_connections c CROSS JOIN public.app_calling_settings s WHERE s.id AND c.status<>'archived'),'[]');
END $$;
REVOKE ALL ON FUNCTION public.app_telephony_health() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.app_telephony_health() TO authenticated;
COMMIT;

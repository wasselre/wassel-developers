-- Stop exhausted call retries after 10 failures and wake only for lease-free work.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

ALTER TABLE app_private.app_hatif_call_retries
  ADD COLUMN state text NOT NULL DEFAULT 'pending',
  ADD CONSTRAINT app_hatif_call_retries_state_check CHECK (state IN ('pending','parked'));
DROP INDEX IF EXISTS app_private.app_hatif_call_retries_due;
CREATE INDEX app_hatif_call_retries_due ON app_private.app_hatif_call_retries(next_attempt_at) WHERE state='pending';

CREATE OR REPLACE FUNCTION public.app_hatif_call_retry_claim(p_limit integer DEFAULT 2) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE jobs jsonb;
BEGIN
  WITH candidates AS (
    SELECT r.id FROM app_private.app_hatif_call_retries r JOIN public.app_telephony_connections c ON c.id=r.connection_id
      AND c.provider='hatif' AND c.status IN ('waiting_for_test_call','live')
    WHERE r.state='pending' AND r.next_attempt_at<=now() AND (r.lease_until IS NULL OR r.lease_until<now())
    ORDER BY r.next_attempt_at LIMIT least(greatest(coalesce(p_limit,2),1),5) FOR UPDATE OF r SKIP LOCKED
  ), claimed AS (
    UPDATE app_private.app_hatif_call_retries r SET lease_until=now()+interval '2 minutes',updated_at=now() FROM candidates c WHERE r.id=c.id RETURNING r.*
  ) SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'connection_id',r.connection_id,'payload',r.payload,'recording_url',r.recording_url,'attempts',r.attempts)),'[]'::jsonb) INTO jobs FROM claimed r;
  RETURN jobs;
END $$;
CREATE OR REPLACE FUNCTION public.app_hatif_call_retry_finish(p_id uuid,p_success boolean,p_error text DEFAULT null) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
  IF p_success THEN DELETE FROM app_private.app_hatif_call_retries WHERE id=p_id;
  ELSE UPDATE app_private.app_hatif_call_retries SET attempts=attempts+1,last_error=left(coalesce(p_error,'Call processing failed'),500),lease_until=null,
    state=CASE WHEN attempts+1>=10 THEN 'parked' ELSE 'pending' END,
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
    WHERE q.state IN ('pending','retry') AND q.next_attempt_at<=now() AND (q.lease_until IS NULL OR q.lease_until<now()))
    AND NOT EXISTS(SELECT 1 FROM app_private.app_hatif_call_retries r JOIN public.app_telephony_connections c ON c.id=r.connection_id
      AND c.status IN ('waiting_for_test_call','live') WHERE r.state='pending' AND r.next_attempt_at<=now() AND (r.lease_until IS NULL OR r.lease_until<now())) THEN RETURN false; END IF;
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
        WHEN EXISTS(SELECT 1 FROM app_private.app_hatif_call_retries r WHERE r.connection_id=c.id AND r.state='parked') THEN 'Call processing retries stopped after 10 attempts'
        WHEN EXISTS(SELECT 1 FROM app_private.app_hatif_call_retries r WHERE r.connection_id=c.id AND r.attempts>=3) THEN 'Call processing failed repeatedly; automatic retries continue'
        WHEN c.status='failed' AND c.last_error IS NOT NULL THEN 'The phone provider check failed' END,
      app_private.calling_working_hours_between(coalesce(c.last_event_at,c.created_at),p_now),
      jsonb_build_object('connection_id',c.id,'provider',c.provider,'connection_status',c.status,
        'provider_auth_failures',c.provider_auth_failures,'silent_hours_alert',s.silent_hours_alert,
        'call_processing_failures',(SELECT count(*) FROM app_private.app_hatif_call_retries r WHERE r.connection_id=c.id AND r.attempts>=3),
        'call_processing_parked',(SELECT count(*) FROM app_private.app_hatif_call_retries r WHERE r.connection_id=c.id AND r.state='parked')),c.status='live',s.silent_hours_alert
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
    'call_processing_failures',h.detail->>'call_processing_failures','call_processing_parked',h.detail->'call_processing_parked','silent',h.status='stale','needs_credentials',c.provider_auth_failures>=3,'last_error',coalesce(h.error,c.last_error)))
    FROM public.app_telephony_connections c CROSS JOIN public.app_calling_settings s
    JOIN app_private.calling_channel_health(now()) h ON h.channel_key='calling:'||c.id
    WHERE s.id AND c.status<>'archived'),'[]');
END $$;
REVOKE ALL ON FUNCTION public.app_telephony_health() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.app_telephony_health() TO authenticated;

COMMIT;

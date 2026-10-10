-- Incoming alerts only. No provider routing, dialer activation, call-history
-- ingestion, generic worker, cron or live recipient is enabled here.
CREATE TABLE public.alk_maqsam_incoming_settings (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false,
 recipient_id uuid REFERENCES public.users(id),
 CHECK(NOT enabled OR recipient_id IS NOT NULL)
);
INSERT INTO public.alk_maqsam_incoming_settings(singleton) VALUES(true);
CREATE TABLE public.alk_maqsam_incoming_calls (
 provider_id text PRIMARY KEY CHECK(provider_id ~ '^[A-Za-z0-9_-]{1,128}$'),
 recipient_id uuid NOT NULL REFERENCES public.users(id),
 caller_phone text,
 state text NOT NULL CHECK(state IN ('ringing','active','ended','expired')),
 started_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX maqsam_incoming_recipient ON public.alk_maqsam_incoming_calls(recipient_id,state,expires_at);
CREATE TABLE alkhoyool_private.maqsam_incoming_deliveries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 provider_id text REFERENCES public.alk_maqsam_incoming_calls(provider_id),
 user_id uuid NOT NULL REFERENCES public.users(id),
 subscription_id uuid REFERENCES public.push_subscriptions(id) ON DELETE SET NULL,
 phase text NOT NULL CHECK(phase IN ('ringing','ended','test')),
 payload jsonb NOT NULL,
 expires_at timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','accepted','failed','gone','expired')),
 attempts integer NOT NULL DEFAULT 0,
 lease uuid,lease_until timestamptz,next_attempt timestamptz NOT NULL DEFAULT clock_timestamp(),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(provider_id,subscription_id,phase)
);
CREATE INDEX maqsam_incoming_delivery_due ON alkhoyool_private.maqsam_incoming_deliveries(next_attempt) WHERE status IN ('pending','failed','sending');
ALTER TABLE public.alk_maqsam_incoming_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alk_maqsam_incoming_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE alkhoyool_private.maqsam_incoming_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_maqsam_incoming_settings,public.alk_maqsam_incoming_calls,alkhoyool_private.maqsam_incoming_deliveries FROM PUBLIC,anon,authenticated;
GRANT SELECT,UPDATE ON public.alk_maqsam_incoming_settings TO authenticated;
GRANT SELECT ON public.alk_maqsam_incoming_calls TO authenticated;
GRANT ALL ON public.alk_maqsam_incoming_settings,public.alk_maqsam_incoming_calls,alkhoyool_private.maqsam_incoming_deliveries TO service_role;
GRANT USAGE ON SCHEMA alkhoyool_private TO authenticated,service_role;

-- Intentional narrow definer: resolve only the caller's active internal user.
CREATE FUNCTION alkhoyool_private.maqsam_incoming_actor() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT id FROM public.users WHERE auth_uid=(SELECT auth.uid()) AND is_active LIMIT 1
$$;
REVOKE ALL ON FUNCTION alkhoyool_private.maqsam_incoming_actor() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION alkhoyool_private.maqsam_incoming_actor() TO authenticated;
CREATE POLICY maqsam_incoming_own ON public.alk_maqsam_incoming_calls FOR SELECT TO authenticated
 USING(recipient_id=(SELECT alkhoyool_private.maqsam_incoming_actor()));
CREATE POLICY maqsam_incoming_settings_read ON public.alk_maqsam_incoming_settings FOR SELECT TO authenticated
 USING(recipient_id=(SELECT alkhoyool_private.maqsam_incoming_actor()) OR (SELECT alkhoyool_private.is_foundation_administrator()));
CREATE POLICY maqsam_incoming_settings_write ON public.alk_maqsam_incoming_settings FOR UPDATE TO authenticated
 USING((SELECT alkhoyool_private.is_foundation_administrator())) WITH CHECK((SELECT alkhoyool_private.is_foundation_administrator()));
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime') THEN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.alk_maqsam_incoming_calls;
 END IF;
END $$;

-- PostgREST service caller only: the trusted Edge handler re-reads Maqsam,
-- rather than accepting webhook-supplied direction, state, phone or user.
CREATE FUNCTION public.alk_maqsam_incoming_stage(p_id text,p_started timestamptz,p_direction text,p_state text,p_phone text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE s public.alk_maqsam_incoming_settings; c public.alk_maqsam_incoming_calls; next_state text; phone text;
BEGIN
 IF p_id IS NULL OR p_id!~'^[A-Za-z0-9_-]{1,128}$' OR p_started IS NULL THEN RAISE EXCEPTION 'Invalid call';END IF;
 IF p_direction IS DISTINCT FROM 'inbound' THEN RETURN;END IF;
 SELECT * INTO s FROM public.alk_maqsam_incoming_settings WHERE singleton;
 SELECT * INTO c FROM public.alk_maqsam_incoming_calls WHERE provider_id=p_id FOR UPDATE;
 IF c.provider_id IS NULL THEN
  IF NOT s.enabled OR s.recipient_id IS NULL OR p_state NOT IN ('initiated','ringing')
    OR p_started<clock_timestamp()-interval '120 seconds' OR p_started>clock_timestamp()+interval '30 seconds'
    OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=s.recipient_id AND is_active AND auth_uid IS NOT NULL) THEN RETURN;END IF;
  phone:=CASE WHEN p_phone ~ '^\+?[0-9 ()-]{7,24}$' THEN p_phone ELSE NULL END;
  INSERT INTO public.alk_maqsam_incoming_calls(provider_id,recipient_id,caller_phone,state,started_at,expires_at)
   VALUES(p_id,s.recipient_id,phone,'ringing',p_started,clock_timestamp()+interval '90 seconds') ON CONFLICT DO NOTHING;
  SELECT * INTO c FROM public.alk_maqsam_incoming_calls WHERE provider_id=p_id FOR UPDATE;
 ELSE
  next_state:=CASE WHEN NOT s.enabled OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=c.recipient_id AND is_active AND auth_uid IS NOT NULL) THEN 'expired'
   WHEN p_state='in_progress' THEN 'active' WHEN p_state IN ('initiated','ringing') THEN 'ringing' ELSE 'ended' END;
  IF c.state IN ('ended','expired') OR c.state='active' AND next_state='ringing' THEN RETURN;END IF;
  UPDATE public.alk_maqsam_incoming_calls SET state=next_state,updated_at=clock_timestamp()
   WHERE provider_id=p_id AND state IS DISTINCT FROM next_state RETURNING * INTO c;
  IF NOT FOUND THEN SELECT * INTO c FROM public.alk_maqsam_incoming_calls WHERE provider_id=p_id;END IF;
 END IF;
 -- Once call ownership is chosen, subsequent routing changes cannot transfer it.
 INSERT INTO alkhoyool_private.maqsam_incoming_deliveries(provider_id,user_id,subscription_id,phase,payload,expires_at)
 SELECT c.provider_id,c.recipient_id,ps.id,CASE WHEN c.state='ringing' THEN 'ringing' ELSE 'ended' END,
  jsonb_build_object('kind',CASE WHEN c.state='ringing' THEN 'maqsam_incoming' ELSE 'maqsam_call_update' END,
   'callId',c.provider_id,'title',CASE WHEN c.state='ringing' THEN 'مكالمة واردة من مقسم' ELSE 'تغيرت حالة المكالمة' END,
   'body',CASE WHEN c.state='ringing' THEN 'افتح التطبيق لمتابعة المكالمة' ELSE 'افتح التطبيق لمعرفة حالة المكالمة' END,
   'tag','maqsam-incoming-'||c.provider_id,'url','/sales-workspace','expiresAt',extract(epoch from c.expires_at)*1000),
  CASE WHEN c.state='ringing' THEN c.expires_at ELSE clock_timestamp()+interval '60 seconds' END
 FROM public.push_subscriptions ps JOIN public.users u ON u.id=ps.user_id AND u.auth_uid=ps.auth_uid AND u.is_active
 WHERE ps.user_id=c.recipient_id AND (c.state<>'ringing' OR c.expires_at>clock_timestamp())
 ON CONFLICT(provider_id,subscription_id,phase) DO NOTHING;
 IF c.state<>'ringing' THEN
  UPDATE alkhoyool_private.maqsam_incoming_deliveries SET status='expired' WHERE provider_id=p_id AND phase='ringing' AND status IN ('pending','failed');
 END IF;
END $$;

CREATE FUNCTION public.alk_maqsam_incoming_refresh() RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE c public.alk_maqsam_incoming_calls;
BEGIN
 FOR c IN SELECT * FROM public.alk_maqsam_incoming_calls WHERE state='ringing' AND (expires_at<=clock_timestamp()
  OR NOT EXISTS(SELECT 1 FROM public.alk_maqsam_incoming_settings WHERE singleton AND enabled)) LIMIT 20 LOOP
  PERFORM public.alk_maqsam_incoming_stage(c.provider_id,c.started_at,'inbound','expired',c.caller_phone);
  UPDATE public.alk_maqsam_incoming_calls SET state='expired' WHERE provider_id=c.provider_id;
 END LOOP;
 RETURN coalesce((SELECT jsonb_agg(provider_id) FROM (SELECT provider_id FROM public.alk_maqsam_incoming_calls WHERE state='ringing' ORDER BY started_at LIMIT 20) a),'[]'::jsonb);
END $$;

CREATE FUNCTION public.alk_maqsam_incoming_claim() RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE j alkhoyool_private.maqsam_incoming_deliveries; result jsonb:='[]'; token uuid; subscription public.push_subscriptions;
BEGIN
 UPDATE alkhoyool_private.maqsam_incoming_deliveries SET status='expired' WHERE expires_at<=clock_timestamp() AND status IN ('pending','failed','sending');
 FOR j IN SELECT * FROM alkhoyool_private.maqsam_incoming_deliveries WHERE expires_at>clock_timestamp() AND attempts<3
  AND next_attempt<=clock_timestamp() AND (status IN ('pending','failed') OR status='sending' AND lease_until<clock_timestamp())
  ORDER BY created_at LIMIT 5 FOR UPDATE SKIP LOCKED LOOP
  IF j.phase='ringing' AND NOT EXISTS(SELECT 1 FROM public.alk_maqsam_incoming_calls c,public.alk_maqsam_incoming_settings s
   WHERE c.provider_id=j.provider_id AND c.state='ringing' AND c.expires_at>clock_timestamp() AND s.singleton AND s.enabled) THEN
   UPDATE alkhoyool_private.maqsam_incoming_deliveries SET status='expired' WHERE id=j.id;CONTINUE;
  END IF;
  SELECT ps.* INTO subscription FROM public.push_subscriptions ps JOIN public.users u ON u.id=ps.user_id AND u.auth_uid=ps.auth_uid AND u.is_active
   WHERE ps.id=j.subscription_id AND ps.user_id=j.user_id;
  IF NOT FOUND THEN UPDATE alkhoyool_private.maqsam_incoming_deliveries SET status='gone' WHERE id=j.id;CONTINUE;END IF;
  token:=gen_random_uuid();UPDATE alkhoyool_private.maqsam_incoming_deliveries SET status='sending',lease=token,lease_until=clock_timestamp()+interval '60 seconds',attempts=attempts+1 WHERE id=j.id;
  result:=result||jsonb_build_array(jsonb_build_object('id',j.id,'lease',token,'endpoint',subscription.endpoint,'p256dh',subscription.p256dh,'auth',subscription.auth,'payload',j.payload,'expires_at',j.expires_at));
 END LOOP;
 RETURN result;
END $$;
CREATE FUNCTION public.alk_maqsam_incoming_finish(p_id uuid,p_lease uuid,p_status text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE j alkhoyool_private.maqsam_incoming_deliveries;
BEGIN
 IF p_status NOT IN ('accepted','failed','gone','expired') THEN RAISE EXCEPTION 'Invalid outcome';END IF;
 UPDATE alkhoyool_private.maqsam_incoming_deliveries SET status=p_status,lease=NULL,lease_until=NULL,next_attempt=clock_timestamp()+interval '10 seconds'
  WHERE id=p_id AND lease=p_lease AND status='sending' RETURNING * INTO j;
 IF NOT FOUND THEN RAISE EXCEPTION 'Delivery lease required';END IF;
 IF p_status='gone' THEN DELETE FROM public.push_subscriptions WHERE id=j.subscription_id AND user_id=j.user_id;
 ELSIF p_status='accepted' THEN UPDATE public.push_subscriptions SET last_success_at=clock_timestamp(),failure_count=0 WHERE id=j.subscription_id;END IF;
END $$;
CREATE FUNCTION public.alk_maqsam_incoming_test(p_user uuid,p_endpoint text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE sub uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('maqsam-device-test-'||p_user::text,0));
 IF EXISTS(SELECT 1 FROM alkhoyool_private.maqsam_incoming_deliveries WHERE user_id=p_user AND phase='test' AND created_at>clock_timestamp()-interval '30 seconds') THEN RAISE EXCEPTION 'Wait before another test';END IF;
 SELECT ps.id INTO sub FROM public.push_subscriptions ps JOIN public.users u ON u.id=ps.user_id AND u.auth_uid=ps.auth_uid AND u.is_active WHERE ps.user_id=p_user AND ps.endpoint=p_endpoint;
 IF sub IS NULL THEN RAISE EXCEPTION 'Own registered device required';END IF;
 INSERT INTO alkhoyool_private.maqsam_incoming_deliveries(user_id,subscription_id,phase,payload,expires_at)
 VALUES(p_user,sub,'test',jsonb_build_object('kind','maqsam_test','title','اختبار تنبيه المكالمات','body','هذا اختبار، وليست مكالمة حقيقية','tag','maqsam-device-test','url','/profile'),clock_timestamp()+interval '30 seconds');
END $$;

-- Narrow RPC lets active non-admin recipients register THEIR device, without
-- loosening the inherited generic push table's administrator-only policies.
CREATE FUNCTION alkhoyool_private.maqsam_incoming_subscribe(p_endpoint text,p_p256dh text,p_auth text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid;
BEGIN
 actor:=alkhoyool_private.maqsam_incoming_actor();IF actor IS NULL THEN RAISE EXCEPTION 'Sign in required';END IF;
 IF length(p_endpoint)>2048 OR p_endpoint!~'^https://(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)/'
  OR p_p256dh!~'^[A-Za-z0-9_-]{87}={0,1}$' OR p_auth!~'^[A-Za-z0-9_-]{22}={0,2}$' THEN RAISE EXCEPTION 'Invalid push subscription';END IF;
 INSERT INTO public.push_subscriptions(user_id,auth_uid,endpoint,p256dh,auth,failure_count)
 VALUES(actor,auth.uid(),p_endpoint,p_p256dh,p_auth,0)
 ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh,auth=excluded.auth,failure_count=0
 WHERE public.push_subscriptions.user_id=actor AND public.push_subscriptions.auth_uid=auth.uid();
 IF NOT FOUND THEN RAISE EXCEPTION 'Device belongs to another user';END IF;
END $$;
CREATE FUNCTION public.alk_maqsam_incoming_subscribe(p_endpoint text,p_p256dh text,p_auth text) RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT alkhoyool_private.maqsam_incoming_subscribe(p_endpoint,p_p256dh,p_auth) $$;
REVOKE ALL ON FUNCTION alkhoyool_private.maqsam_incoming_subscribe(text,text,text),public.alk_maqsam_incoming_subscribe(text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION alkhoyool_private.maqsam_incoming_subscribe(text,text,text),public.alk_maqsam_incoming_subscribe(text,text,text) TO authenticated;
REVOKE ALL ON FUNCTION public.alk_maqsam_incoming_stage(text,timestamptz,text,text,text),public.alk_maqsam_incoming_refresh(),public.alk_maqsam_incoming_claim(),public.alk_maqsam_incoming_finish(uuid,uuid,text),public.alk_maqsam_incoming_test(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.alk_maqsam_incoming_stage(text,timestamptz,text,text,text),public.alk_maqsam_incoming_refresh(),public.alk_maqsam_incoming_claim(),public.alk_maqsam_incoming_finish(uuid,uuid,text),public.alk_maqsam_incoming_test(uuid,text) TO service_role;

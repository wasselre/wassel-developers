-- Optional wallet accounting for Calling. Missing wallet/edition objects skip accounting;
-- ingest, recording storage and transcription never check a balance or a spend permit.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE FUNCTION app_private.calling_wallet_seed() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
  IF to_regclass('public.app_wallet_services') IS NULL OR to_regclass('public.app_price_list') IS NULL THEN RETURN; END IF;
  EXECUTE $rows$INSERT INTO public.app_wallet_services(service_key,protected,label_ar,label_en,kind) VALUES
    ('calling_connection_month',false,'ربط نظام الهاتف شهرياً','Phone connection subscription','subscription'),
    ('calling_recording_gb_month',false,'تخزين تسجيلات المكالمات','Call recording storage','meter')
    ON CONFLICT DO NOTHING$rows$;
  -- The connection fee is a subscription item, so app_subscription_activate can record it.
  IF to_regclass('public.app_subscription_items') IS NOT NULL THEN
    EXECUTE $rows$INSERT INTO public.app_subscription_items(item,label_ar,label_en,module,self_serve,needs_fleet) VALUES
      ('calling_connection_month','ربط نظام الهاتف شهرياً','Phone connection subscription','core',false,false)
      ON CONFLICT DO NOTHING$rows$;
  END IF;
  -- No selling price is invented. Unpriced, inactive placeholders, seeded the way the wallet
  -- seeds calling_minute (cost_basis 'fixed', no cost, no price): price_for returns NULL until
  -- the wallet owner sets a price and activates the row.
  EXECUTE $rows$INSERT INTO public.app_price_list(service_key,unit,label_ar,label_en,cost_basis,cost_amount,margin_pct,fixed_price_sar,module,effective_from,source,is_active) VALUES
    ('calling_connection_month','month','ربط نظام الهاتف شهرياً','Phone connection subscription','fixed',null,30,null,'core',(now() AT TIME ZONE 'Asia/Riyadh')::date,'calling',false),
    ('calling_recording_gb_month','gb_month','تخزين تسجيلات المكالمات','Call recording storage','fixed',null,30,null,'core',(now() AT TIME ZONE 'Asia/Riyadh')::date,'calling',false)
    ON CONFLICT DO NOTHING$rows$;
EXCEPTION WHEN OTHERS THEN
  -- An optional catalogue seed must never abort the calling release.
  RAISE WARNING 'Calling wallet pricing was skipped: %',SQLERRM;
END $$;
REVOKE ALL ON FUNCTION app_private.calling_wallet_seed() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION app_private.calling_wallet_seed() TO service_role;
SELECT app_private.calling_wallet_seed();

CREATE FUNCTION app_private.calling_wallet_subscription(p_ref text,p_action text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
  IF NOT app_private.calling_module_on() THEN RETURN; END IF;
  IF p_action='activate' THEN
    IF to_regprocedure('public.app_subscription_activate(text,integer,text,jsonb)') IS NULL THEN RETURN; END IF;
    BEGIN
      EXECUTE 'SELECT public.app_subscription_activate($1,$2,$3,$4)' USING 'calling_connection_month',1,p_ref,'{}'::jsonb;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'Calling subscription accounting was skipped: %',SQLERRM;
    END;
  ELSIF p_action IN ('pause','archive') THEN
    IF to_regprocedure('public.app_subscription_end(text,boolean)') IS NULL THEN RETURN; END IF;
    BEGIN
      EXECUTE 'SELECT public.app_subscription_end($1,$2)' USING p_ref,p_action='pause';
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'Calling subscription accounting was skipped: %',SQLERRM;
    END;
  END IF;
END $$;

CREATE FUNCTION app_private.calling_wallet_connection() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
  IF NEW.status='live' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'live') THEN
    PERFORM app_private.calling_wallet_subscription('calling_connection:'||NEW.id,'activate');
  ELSIF NEW.status='waiting_for_test_call' AND TG_OP='UPDATE' AND OLD.status='paused' THEN
    PERFORM app_private.calling_wallet_subscription('calling_connection:'||NEW.id,'activate');
  ELSIF NEW.status='paused' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'paused') THEN
    PERFORM app_private.calling_wallet_subscription('calling_connection:'||NEW.id,'pause');
  ELSIF NEW.status='archived' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'archived') THEN
    PERFORM app_private.calling_wallet_subscription('calling_connection:'||NEW.id,'archive');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_calling_wallet_connection AFTER INSERT OR UPDATE OF status ON public.app_telephony_connections
  FOR EACH ROW EXECUTE FUNCTION app_private.calling_wallet_connection();

CREATE FUNCTION app_private.calling_wallet_meter(p_service text,p_quantity numeric,p_ref text,p_meta jsonb DEFAULT '{}') RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
  IF NOT app_private.calling_module_on() OR to_regprocedure('public.app_meter_record(text,numeric,text,jsonb,text)') IS NULL THEN RETURN false; END IF;
  BEGIN
    EXECUTE 'SELECT public.app_meter_record($1,$2,$3,$4,$5)' USING p_service,p_quantity,p_ref,p_meta,null;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Calling wallet meter was skipped: %',SQLERRM;
    RETURN false;
  END;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION app_private.calling_wallet_subscription(text,text),app_private.calling_wallet_meter(text,numeric,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION app_private.calling_wallet_meter(text,numeric,text,jsonb) TO service_role;

CREATE FUNCTION app_private.calling_wallet_minute() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
  IF NEW.status='completed' AND NEW.connection_id IS NOT NULL AND NEW.provider_call_id IS NOT NULL
    AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'completed') THEN
    PERFORM app_private.calling_wallet_meter('calling_minute',greatest(1,ceil(coalesce(NEW.duration_seconds,0)::numeric/60)),
      NEW.provider_call_id,jsonb_build_object('connection_id',NEW.connection_id,'call_id',NEW.id));
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_calling_wallet_minute AFTER INSERT OR UPDATE OF status,duration_seconds ON public.call_logs
  FOR EACH ROW EXECUTE FUNCTION app_private.calling_wallet_minute();

CREATE FUNCTION public.app_calling_wallet_daily() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE bytes numeric; day text;
BEGIN
  IF NOT app_private.calling_module_on() OR to_regprocedure('public.app_meter_record(text,numeric,text,jsonb,text)') IS NULL THEN RETURN false; END IF;
  SELECT coalesce(sum(size_bytes),0) INTO bytes FROM public.files WHERE storage_bucket='call-recordings' AND status='active';
  IF bytes<=0 THEN RETURN false; END IF;
  day:=to_char(now() AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD');
  RETURN app_private.calling_wallet_meter('calling_recording_gb_month',bytes/1073741824,'rec_gb:'||day,jsonb_build_object('bytes',bytes,'date',day));
END $$;
REVOKE ALL ON FUNCTION public.app_calling_wallet_daily() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_calling_wallet_daily() TO service_role;

DO $cron$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_extension WHERE extname='pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname='app-calling-recording-wallet';
    PERFORM cron.schedule('app-calling-recording-wallet','17 0 * * *',$job$SELECT public.app_calling_wallet_daily()$job$);
  END IF;
END $cron$;
COMMIT;

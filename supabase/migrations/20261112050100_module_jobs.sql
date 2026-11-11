-- Database jobs wait while their module is off (ED-33). Cron names and timings do not
-- change; an off job leaves queued work and business rows untouched for a later re-enable.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- Sales: the five-minute manager-board sweep. Its normal no-work result is a skipped object.
CREATE OR REPLACE FUNCTION app_private.board_sweep_job() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
BEGIN
  IF NOT app_private.module_on('sales') THEN RETURN jsonb_build_object('skipped', 'module_off'); END IF;
  RETURN app_private.board_sweep(now());
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'board_sweep failed: % (%)', SQLERRM, SQLSTATE;
  PERFORM app_private.lz_alert('sales_board_sweep_failed', 'error', jsonb_build_object('error', SQLERRM, 'code', SQLSTATE));
  RETURN jsonb_build_object('error', SQLERRM);
END $$;

-- Core: capture calls and WhatsApp messages for everyone, independently of module switches.
CREATE OR REPLACE PROCEDURE app_private.capture_drain(p_budget_seconds integer DEFAULT 45, p_max integer DEFAULT 2000)
LANGUAGE plpgsql
AS $$
DECLARE started timestamptz := clock_timestamp(); n integer := 0; r text; oldest timestamptz;
BEGIN
  IF NOT pg_catalog.pg_try_advisory_lock(pg_catalog.hashtextextended('app-capture-drain', 0)) THEN RETURN; END IF;
  LOOP
    EXIT WHEN n >= p_max OR clock_timestamp() - started > make_interval(secs => p_budget_seconds);
    r := app_private.capture_drain_one();
    COMMIT;
    EXIT WHEN r = 'empty';
    n := n + 1;
  END LOOP;
  SELECT min(q.enqueued_at) INTO oldest FROM public.app_capture_queue q WHERE q.attempts < 5;
  IF oldest < now() - interval '5 minutes' THEN
    PERFORM app_private.lz_alert('level_zero_capture_lag', 'warning', jsonb_build_object('oldest_enqueued_at', oldest,
      'queued', (SELECT count(*) FROM public.app_capture_queue q WHERE q.attempts < 5)));
  END IF;
  COMMIT;
  PERFORM pg_catalog.pg_advisory_unlock(pg_catalog.hashtextextended('app-capture-drain', 0));
END $$;

-- Operations tick: Sales-owned steps wait independently; channel health continues.
CREATE OR REPLACE FUNCTION public.app_ops_tick(p_now timestamptz DEFAULT now()) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE result jsonb;
BEGIN
  result := jsonb_build_object('at', p_now) || CASE WHEN app_private.module_on('sales') THEN
    jsonb_build_object('sales_sweep', public.app_sales_sweep(p_now)) ELSE jsonb_build_object('sales_sweep_skipped', 'module_off') END;
  BEGIN
    result := result || CASE WHEN app_private.module_on('sales') THEN
      jsonb_build_object('responses', app_private.response_tick(p_now)) ELSE jsonb_build_object('responses_skipped', 'module_off') END;
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object('responses_error', SQLERRM);
    PERFORM app_private.lz_alert('level_zero_tick_failed', 'error', jsonb_build_object('step', 'responses', 'error', SQLERRM));
  END;
  BEGIN
    result := result || jsonb_build_object('health', app_private.health_tick(p_now));
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object('health_error', SQLERRM);
    PERFORM app_private.lz_alert('level_zero_tick_failed', 'error', jsonb_build_object('step', 'health', 'error', SQLERRM));
  END;
  BEGIN
    result := result || CASE WHEN app_private.module_on('sales') THEN
      jsonb_build_object('sequences', app_private.sales_sequence_tick(p_now)) ELSE jsonb_build_object('sequences_skipped', 'module_off') END;
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object('sequences_error', SQLERRM);
    PERFORM app_private.lz_alert('level_zero_tick_failed', 'error', jsonb_build_object('step', 'sequences', 'error', SQLERRM));
  END;
  BEGIN
    result := result || CASE WHEN app_private.module_on('sales') THEN
      jsonb_build_object('next_action', app_private.sales_backstop_tick(p_now)) ELSE jsonb_build_object('next_action_skipped', 'module_off') END;
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object('next_action_error', SQLERRM);
    PERFORM app_private.lz_alert('level_zero_tick_failed', 'error', jsonb_build_object('step', 'next_action', 'error', SQLERRM));
  END;
  BEGIN
    result := result || CASE WHEN app_private.module_on('sales') THEN
      jsonb_build_object('overdue', app_private.sales_overdue_tick(p_now)) ELSE jsonb_build_object('overdue_skipped', 'module_off') END;
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object('overdue_error', SQLERRM);
    PERFORM app_private.lz_alert('level_zero_tick_failed', 'error', jsonb_build_object('step', 'overdue', 'error', SQLERRM));
  END;
  BEGIN
    result := result || CASE WHEN app_private.module_on('sales') THEN
      jsonb_build_object('quality', app_private.quality_tick(p_now)) ELSE jsonb_build_object('quality_skipped', 'module_off') END;
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object('quality_error', SQLERRM);
    PERFORM app_private.lz_alert('level_zero_tick_failed', 'error', jsonb_build_object('step', 'quality', 'error', SQLERRM));
  END;
  BEGIN
    result := result || CASE WHEN app_private.module_on('sales') THEN
      jsonb_build_object('digest', app_private.lz_digest_tick(p_now)) ELSE jsonb_build_object('digest_skipped', 'module_off') END;
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object('digest_error', SQLERRM);
    PERFORM app_private.lz_alert('level_zero_tick_failed', 'error', jsonb_build_object('step', 'digest', 'error', SQLERRM));
  END;
  RETURN result;
END $$;

-- WhatsApp Official: false is the timer's normal "nothing due" answer.
CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_due() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT app_private.module_on('whatsapp_official') AND (
    EXISTS (SELECT 1 FROM public.app_whatsapp_flow_runs r WHERE r.status IN ('running', 'waiting_reply', 'waiting_timer') AND r.wake_at <= now())
      OR EXISTS (SELECT 1 FROM public.app_whatsapp_broadcasts b WHERE b.status IN ('scheduled', 'sending') AND b.scheduled_at <= now())
      OR EXISTS (SELECT 1 FROM public.app_whatsapp_templates t WHERE t.status IN ('PENDING', 'IN_APPEAL') AND t.synced_at < now() - interval '10 minutes'))
$$;

-- AI summaries: the existing cron was inline SQL rather than a scheduled function. This
-- helper is its same due-work predicate with the module check first.
CREATE OR REPLACE FUNCTION public.app_client_summary_due() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT app_private.module_on('ai_summary') AND EXISTS (
    SELECT 1 FROM public.app_client_summary_queue
    WHERE next_at <= now() AND (claimed_at IS NULL OR claimed_at < now() - interval '10 minutes'))
$$;
REVOKE ALL ON FUNCTION public.app_client_summary_due() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_client_summary_due() TO service_role;

DO $cron$
DECLARE job bigint; wanted text := $job$
  select net.http_post(
    url:=rtrim((select decrypted_secret from vault.decrypted_secrets where name='app_origin'),'/')||'/api/client-summary-worker',
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||
      (select decrypted_secret from vault.decrypted_secrets where name='client_summary_worker_secret')),
    body:='{}'::jsonb, timeout_milliseconds:=300000)
  where public.app_client_summary_due()
    and exists (select 1 from vault.decrypted_secrets where name='client_summary_worker_secret')
    and exists (select 1 from vault.decrypted_secrets where name='app_origin');
$job$;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN RETURN; END IF;
  SELECT jobid INTO job FROM cron.job WHERE jobname = 'app-client-summary-worker';
  IF job IS NOT NULL AND (SELECT j.command FROM cron.job j WHERE j.jobid = job) IS DISTINCT FROM wanted THEN
    PERFORM cron.alter_job(job, command := wanted);
  END IF;
END $cron$;

NOTIFY pgrst, 'reload schema';
COMMIT;

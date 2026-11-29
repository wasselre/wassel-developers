-- Timers for the WhatsApp line service (Edge Function `line-orders`, control/supabase/functions/line-orders).
-- Off by default: nothing is scheduled until `control_settings.line_service_timers` lists timer names and
-- control_private.line_service_schedule_apply() runs again. Each job then calls
-- control_private.line_service_dispatch(<name>), which reads this project's Vault at run time and posts to
-- <control_origin>/functions/v1/line-orders/timers/<name> with Bearer `line_service_cron_secret`; scheduled
-- commands carry no secret. The function also needs its own LINE_SERVICE_TIMERS secret to run a job.
--
-- Also the probe's memory between runs (two failed checks in a row make a line UNREACHABLE).
-- Applies only to wd-control, after the WhatsApp control migrations. Forward only.

CREATE TABLE public.wa_line_probe_state (
  session text PRIMARY KEY CHECK (char_length(session) BETWEEN 1 AND 200),
  observation jsonb NOT NULL CHECK (jsonb_typeof(observation) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.wa_line_probe_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wa_line_probe_state FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.wa_line_probe_state TO service_role;

CREATE FUNCTION control_private.line_service_timer_schedule(p_job text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_job
    WHEN 'retries' THEN '* * * * *'   -- HQ's "retry automatically" requests, one order a minute
    WHEN 'probe'   THEN '* * * * *'   -- gateway and session health
    WHEN 'caps'    THEN '*/5 * * * *' -- HQ's line limits to each company
    WHEN 'power'   THEN '*/15 * * * *' -- phones seen; power changes stay a plan
    WHEN 'usage'   THEN '20 0 * * *'  -- DataImpulse usage, 03:20 Riyadh
    WHEN 'stock'   THEN '40 0 * * *'  -- stock and renewal plan, 03:40 Riyadh; never buys
  END
$$;

CREATE FUNCTION control_private.line_service_dispatch(p_job text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_origin text;
  v_secret text;
BEGIN
  IF control_private.line_service_timer_schedule(p_job) IS NULL THEN
    RAISE EXCEPTION 'unknown_line_service_timer';
  END IF;
  IF to_regnamespace('net') IS NULL OR to_regclass('vault.decrypted_secrets') IS NULL THEN
    RAISE EXCEPTION 'line service dispatch is not configured';
  END IF;

  SELECT v.decrypted_secret INTO v_origin FROM vault.decrypted_secrets v WHERE v.name = 'control_origin';
  SELECT v.decrypted_secret INTO v_secret FROM vault.decrypted_secrets v WHERE v.name = 'line_service_cron_secret';
  IF nullif(v_origin, '') IS NULL OR nullif(v_secret, '') IS NULL THEN
    RAISE EXCEPTION 'line service dispatch configuration missing';
  END IF;

  -- The short timers answer within two minutes; `retries` answers at once and types on the phone afterwards.
  RETURN net.http_post(
    url := rtrim(v_origin, '/') || '/functions/v1/line-orders/timers/' || p_job,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
END;
$$;

CREATE FUNCTION control_private.line_service_schedule_apply() RETURNS text[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_job_id bigint;
  v_setting text;
  v_jobs text[];
  v_job text;
  v_origin text;
  v_secret text;
BEGIN
  IF to_regnamespace('cron') IS NULL THEN
    RETURN ARRAY[]::text[];
  END IF;

  FOR v_job_id IN SELECT j.jobid FROM cron.job j WHERE j.jobname LIKE 'line-service-%' LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;

  SELECT s.value INTO v_setting FROM public.control_settings s WHERE s.key = 'line_service_timers';
  SELECT coalesce(array_agg(DISTINCT trimmed ORDER BY trimmed), ARRAY[]::text[]) INTO v_jobs
  FROM (SELECT btrim(item) AS trimmed FROM unnest(string_to_array(coalesce(v_setting, ''), ',')) AS item) listed
  WHERE trimmed <> '';
  IF cardinality(v_jobs) = 0 THEN
    RETURN ARRAY[]::text[];
  END IF;

  FOREACH v_job IN ARRAY v_jobs LOOP
    IF control_private.line_service_timer_schedule(v_job) IS NULL THEN
      RAISE EXCEPTION 'unknown_line_service_timer: %', v_job;
    END IF;
  END LOOP;

  IF to_regnamespace('net') IS NULL OR to_regclass('vault.decrypted_secrets') IS NULL THEN
    RAISE EXCEPTION 'line service timers need pg_net and Vault';
  END IF;
  SELECT v.decrypted_secret INTO v_origin FROM vault.decrypted_secrets v WHERE v.name = 'control_origin';
  SELECT v.decrypted_secret INTO v_secret FROM vault.decrypted_secrets v WHERE v.name = 'line_service_cron_secret';
  IF nullif(v_origin, '') IS NULL OR nullif(v_secret, '') IS NULL THEN
    RAISE EXCEPTION 'line service timer configuration missing';
  END IF;

  FOREACH v_job IN ARRAY v_jobs LOOP
    PERFORM cron.schedule(
      'line-service-' || v_job,
      control_private.line_service_timer_schedule(v_job),
      format('SELECT control_private.line_service_dispatch(%L);', v_job)
    );
  END LOOP;
  RETURN v_jobs;
END;
$$;

REVOKE ALL ON FUNCTION control_private.line_service_timer_schedule(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.line_service_dispatch(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.line_service_schedule_apply() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION control_private.line_service_timer_schedule(text) TO service_role;
GRANT EXECUTE ON FUNCTION control_private.line_service_dispatch(text) TO service_role;
GRANT EXECUTE ON FUNCTION control_private.line_service_schedule_apply() TO service_role;

-- With no `line_service_timers` row this schedules nothing.
SELECT control_private.line_service_schedule_apply();

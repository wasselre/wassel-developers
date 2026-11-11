-- Optional fifteen-minute fleet monitor schedule for the control project. The schedule is
-- created only by an explicit control_settings row and uses this project's own Vault values.

CREATE TABLE public.control_settings (
  key text PRIMARY KEY,
  value text NOT NULL
);

ALTER TABLE public.control_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.control_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.control_settings TO service_role;

CREATE FUNCTION control_private.monitor_schedule_apply() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_job_id bigint;
  v_setting text;
  v_origin text;
  v_secret text;
  v_command text;
BEGIN
  IF to_regnamespace('cron') IS NULL THEN
    RETURN;
  END IF;

  FOR v_job_id IN SELECT j.jobid FROM cron.job j WHERE j.jobname = 'fleet-monitor' LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;

  IF to_regnamespace('net') IS NULL OR to_regclass('vault.decrypted_secrets') IS NULL THEN
    RETURN;
  END IF;

  SELECT s.value INTO v_setting FROM public.control_settings s WHERE s.key = 'monitor_schedule';
  IF v_setting IS DISTINCT FROM 'on' THEN
    RETURN;
  END IF;

  SELECT v.decrypted_secret INTO v_origin FROM vault.decrypted_secrets v WHERE v.name = 'control_origin';
  SELECT v.decrypted_secret INTO v_secret FROM vault.decrypted_secrets v WHERE v.name = 'monitor_cron_secret';
  IF nullif(v_origin, '') IS NULL OR nullif(v_secret, '') IS NULL THEN
    RAISE EXCEPTION 'monitor schedule configuration missing';
  END IF;

  v_command := format(
    'SELECT net.http_post(url := %L, headers := %L::jsonb, body := %L::jsonb);',
    rtrim(v_origin, '/') || '/functions/v1/fleet-monitor',
    jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret)::text,
    '{}'::jsonb::text
  );
  PERFORM cron.schedule('fleet-monitor', '*/15 * * * *', v_command);
END;
$$;

REVOKE ALL ON FUNCTION control_private.monitor_schedule_apply() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION control_private.monitor_schedule_apply() TO service_role;

SELECT control_private.monitor_schedule_apply();

-- The fleet's read-only monitor (docs/fleet/monitor.md). One machine-only RPC answers counts,
-- states and timestamps; it never returns people, contact details, message text or business rows.
-- The company's Vault holds only the SHA-256 hash of its own token. Optional parts are discovered
-- at call time, so this file also compiles and runs without pg_cron, WhatsApp, AI billing or the
-- later wallet summary. Backward compatible: new functions only.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION app_private.fleet_monitor_summary() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_version text;
  v_health jsonb;
  v_blocked integer;
  v_jobs jsonb := '[]'::jsonb;
  v_whatsapp jsonb := jsonb_build_object('byState', '{}'::jsonb, 'downSince', '[]'::jsonb);
  v_ai jsonb;
  v_wallet jsonb;
BEGIN
  IF to_regclass('fleet.releases') IS NOT NULL THEN
    EXECUTE $monitor$SELECT r.sha FROM fleet.releases r ORDER BY r.started_at DESC LIMIT 1$monitor$
      INTO v_version;
  END IF;

  IF to_regprocedure('app_private.health_report()') IS NOT NULL THEN
    EXECUTE $monitor$SELECT app_private.health_report()$monitor$ INTO v_health;
    IF jsonb_typeof(v_health->'blocked') = 'array' THEN
      v_blocked := jsonb_array_length(v_health->'blocked');
    END IF;
  END IF;

  IF to_regclass('cron.job') IS NOT NULL AND to_regclass('cron.job_run_details') IS NOT NULL THEN
    EXECUTE $monitor$WITH last AS (
      SELECT DISTINCT ON (r.jobid) r.jobid, r.start_time, r.status
        FROM cron.job_run_details r ORDER BY r.jobid, r.runid DESC
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object(
        'name', j.jobname, 'lastRunAt', l.start_time,
        'lastOk', CASE WHEN l.jobid IS NULL THEN NULL ELSE l.status = 'succeeded' END)
      ORDER BY j.jobname), '[]'::jsonb)
      FROM cron.job j LEFT JOIN last l ON l.jobid = j.jobid$monitor$ INTO v_jobs;
  END IF;

  IF to_regclass('public.app_whatsapp_connections') IS NOT NULL
     AND to_regclass('public.app_whatsapp_line_state') IS NOT NULL THEN
    EXECUTE $monitor$WITH counts AS (
      SELECT coalesce(s.status, 'UNKNOWN') AS state, count(*) AS n
        FROM public.app_whatsapp_connections c
        LEFT JOIN public.app_whatsapp_line_state s ON s.session_name = c.session_name
       GROUP BY 1
    ), down AS (
      SELECT jsonb_agg(s.down_since ORDER BY s.down_since) AS stamps
        FROM public.app_whatsapp_connections c
        JOIN public.app_whatsapp_line_state s ON s.session_name = c.session_name
       WHERE s.status <> 'WORKING' AND s.down_since IS NOT NULL
    )
    SELECT jsonb_build_object(
      'byState', coalesce((SELECT jsonb_object_agg(c.state, c.n) FROM counts c), '{}'::jsonb),
      'downSince', coalesce((SELECT d.stamps FROM down d), '[]'::jsonb))$monitor$ INTO v_whatsapp;
  END IF;

  IF to_regclass('public.ai_usage') IS NOT NULL
     AND to_regclass('public.app_ai_months') IS NOT NULL
     AND to_regclass('public.app_ai_features') IS NOT NULL
     AND to_regprocedure('app_private.ai_ceiling(public.app_ai_months)') IS NOT NULL THEN
    EXECUTE $monitor$SELECT jsonb_build_object(
      'spentToday', coalesce((SELECT sum(a.billed_sar) FROM public.ai_usage a
        WHERE a.created_at >= date_trunc('day', now())
          AND a.created_at < date_trunc('day', now()) + interval '1 day'), 0),
      'spentMonth', coalesce((SELECT sum(a.billed_sar) FROM public.ai_usage a
        WHERE a.created_at >= date_trunc('month', now())
          AND a.created_at < date_trunc('month', now()) + interval '1 month'), 0),
      'monthCeiling', (SELECT app_private.ai_ceiling(m) FROM public.app_ai_months m
        WHERE m.month = date_trunc('month', now())::date),
      'trippedBreakers', (SELECT count(*) FROM public.app_ai_features f
        WHERE f.state = 'paused' AND f.paused_reason IN ('failures', 'rejected_key', 'quota')))$monitor$
      INTO v_ai;
  END IF;

  IF to_regprocedure('app_private.wallet_monitor_summary()') IS NOT NULL THEN
    EXECUTE $monitor$SELECT app_private.wallet_monitor_summary()$monitor$ INTO v_wallet;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'version', v_version,
    'pendingMigrations', NULL,
    'blocked', v_blocked,
    'jobs', v_jobs,
    'whatsapp', v_whatsapp,
    'ai', v_ai,
    'wallet', v_wallet,
    'disk', jsonb_build_object('bytes', pg_database_size(current_database()), 'usedPct', NULL),
    'roles', NULL,
    'backup', NULL);
END $$;
REVOKE ALL ON FUNCTION app_private.fleet_monitor_summary() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.fleet_monitor_summary() TO service_role;

CREATE OR REPLACE FUNCTION public.fleet_monitor(p_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_stored text;
  v_supplied text;
  v_difference integer;
BEGIN
  IF to_regclass('vault.decrypted_secrets') IS NULL THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '28000';
  END IF;
  EXECUTE $monitor$SELECT s.decrypted_secret FROM vault.decrypted_secrets s
    WHERE s.name = 'fleet_monitor_token_sha256' LIMIT 1$monitor$ INTO v_stored;
  IF v_stored IS NULL OR v_stored !~* '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '28000';
  END IF;

  v_supplied := encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');
  -- SQL has no constant-time text comparison. Compare every hash byte and aggregate every
  -- difference instead of letting equality stop at the first different character.
  SELECT bit_or(get_byte(decode(v_supplied, 'hex'), i) # get_byte(decode(v_stored, 'hex'), i))
    INTO v_difference FROM generate_series(0, 31) AS bytes(i);
  IF v_difference IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '28000';
  END IF;

  RETURN app_private.fleet_monitor_summary();
END $$;
REVOKE ALL ON FUNCTION public.fleet_monitor(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fleet_monitor(text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

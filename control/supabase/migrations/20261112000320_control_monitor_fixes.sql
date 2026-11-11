-- Review fixes for alert delivery, monitor context, cost writes and the gated weekly summary.
-- Scheduled commands carry no secret: monitor_dispatch reads Vault and posts through pg_net at run time.

DROP FUNCTION control_private.alert_raise(text, text, text, jsonb);
CREATE FUNCTION control_private.alert_raise(p_slug text, p_rule text, p_level text, p_detail jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_id bigint;
  v_last_sent_at timestamptz;
BEGIN
  INSERT INTO public.fleet_alerts(slug, rule, level, detail)
  VALUES (p_slug, p_rule, p_level, coalesce(p_detail, '{}'::jsonb))
  ON CONFLICT (coalesce(slug, '*'), rule) WHERE state = 'open'
  DO UPDATE SET level = excluded.level, detail = excluded.detail
  RETURNING id, last_sent_at INTO v_id, v_last_sent_at;

  RETURN jsonb_build_object(
    'id', v_id,
    'sendDue', v_last_sent_at IS NULL OR v_last_sent_at < statement_timestamp() - interval '4 hours'
  );
END;
$$;

CREATE FUNCTION control_private.alert_mark_sent(p_id bigint) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  UPDATE public.fleet_alerts
  SET last_sent_at = statement_timestamp()
  WHERE id = p_id AND state = 'open';
$$;

CREATE FUNCTION control_private.monitor_context() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_release_stage text;
  v_backups_enabled boolean;
BEGIN
  SELECT r.stage INTO v_release_stage
  FROM public.fleet_releases r
  ORDER BY r.id DESC
  LIMIT 1;

  SELECT s.value = 'on' INTO v_backups_enabled
  FROM public.control_settings s
  WHERE s.key = 'backups_enabled';

  RETURN (
    SELECT coalesce(jsonb_object_agg(
      c.slug,
      jsonb_build_object(
        'releaseStopped', v_release_stage = 'stopped',
        'backupLastOk', CASE
          WHEN b.id IS NULL THEN NULL
          WHEN b.ok IS FALSE THEN false
          WHEN coalesce(v_backups_enabled, false)
            AND coalesce(b.finished_at, b.started_at) < statement_timestamp() - interval '26 hours' THEN false
          ELSE b.ok
        END,
        'backupLastAt', coalesce(b.finished_at, b.started_at)
      )
    ), '{}'::jsonb)
    FROM public.fleet_companies c
    LEFT JOIN LATERAL (
      SELECT b1.id, b1.ok, b1.started_at, b1.finished_at
      FROM public.fleet_backups b1
      WHERE b1.slug = c.slug AND b1.kind = 'nightly'
      ORDER BY b1.started_at DESC, b1.id DESC
      LIMIT 1
    ) b ON true
    WHERE c.status IN ('active', 'suspended')
  );
END;
$$;

CREATE FUNCTION control_private.costs_record(p_rows jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'cost_rows_must_be_an_array';
  END IF;

  INSERT INTO public.fleet_costs(month, slug, provider, item, amount_usd, source)
  SELECT input.month::date, input.slug, input.provider, input.item, input.amount_usd, input.source
  FROM jsonb_to_recordset(p_rows) AS input(
    month text, slug text, provider text, item text, amount_usd numeric, source text
  )
  ON CONFLICT (month, (coalesce(slug, '*')), provider, item) DO UPDATE
  SET amount_usd = excluded.amount_usd, source = excluded.source, recorded_at = now();
END;
$$;

CREATE FUNCTION control_private.weekly_context() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object(
    'alerts', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', a.id, 'slug', a.slug, 'rule', a.rule, 'level', a.level,
        'at', a.opened_at, 'detail', a.detail
      ) ORDER BY a.opened_at, a.id)
      FROM public.fleet_alerts a
      WHERE a.state = 'open' AND a.level = 'weekly'
    ), '[]'::jsonb),
    'costs', coalesce((
      SELECT jsonb_agg(jsonb_build_object('slug', grouped.slug, 'amountUsd', grouped.amount_usd) ORDER BY grouped.slug)
      FROM (
        SELECT c.slug, sum(c.amount_usd) AS amount_usd
        FROM public.fleet_costs c
        WHERE c.month = date_trunc('month', current_date)::date AND c.slug IS NOT NULL
        GROUP BY c.slug
      ) grouped
    ), '[]'::jsonb),
    'unknownInventory', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'provider', i.provider, 'kind', i.kind, 'name', i.name, 'state', i.state
      ) ORDER BY i.provider, i.kind, i.name, i.id)
      FROM public.fleet_inventory i
      WHERE i.registry_slug IS NULL
    ), '[]'::jsonb),
    'staleRestores', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'slug', c.slug, 'lastAt', r.last_at, 'ok', r.ok
      ) ORDER BY c.slug)
      FROM public.fleet_companies c
      JOIN LATERAL (
        SELECT coalesce(b.finished_at, b.started_at) AS last_at, b.ok
        FROM public.fleet_backups b
        WHERE b.slug = c.slug AND b.kind = 'restore_test'
        ORDER BY b.started_at DESC, b.id DESC
        LIMIT 1
      ) r ON true
      WHERE c.status = 'active' AND r.last_at < statement_timestamp() - interval '35 days'
    ), '[]'::jsonb)
  );
$$;

CREATE FUNCTION control_private.monitor_dispatch(p_mode text DEFAULT 'monitor') RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_origin text;
  v_secret text;
BEGIN
  IF p_mode NOT IN ('monitor', 'weekly') THEN
    RAISE EXCEPTION 'invalid_monitor_mode';
  END IF;
  IF to_regnamespace('net') IS NULL OR to_regclass('vault.decrypted_secrets') IS NULL THEN
    RAISE EXCEPTION 'monitor dispatch is not configured';
  END IF;

  SELECT v.decrypted_secret INTO v_origin FROM vault.decrypted_secrets v WHERE v.name = 'control_origin';
  SELECT v.decrypted_secret INTO v_secret FROM vault.decrypted_secrets v WHERE v.name = 'monitor_cron_secret';
  IF nullif(v_origin, '') IS NULL OR nullif(v_secret, '') IS NULL THEN
    RAISE EXCEPTION 'monitor dispatch configuration missing';
  END IF;

  PERFORM net.http_post(
    url := rtrim(v_origin, '/') || '/functions/v1/fleet-monitor',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_secret
    ),
    body := jsonb_build_object('mode', p_mode)
  );
END;
$$;

CREATE OR REPLACE FUNCTION control_private.monitor_schedule_apply() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_job_id bigint;
  v_setting text;
  v_origin text;
  v_secret text;
BEGIN
  IF to_regnamespace('cron') IS NULL THEN
    RETURN;
  END IF;

  FOR v_job_id IN
    SELECT j.jobid FROM cron.job j WHERE j.jobname IN ('fleet-monitor', 'fleet-monitor-weekly')
  LOOP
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

  PERFORM cron.schedule('fleet-monitor', '*/15 * * * *', 'SELECT control_private.monitor_dispatch(''monitor'');');
  PERFORM cron.schedule('fleet-monitor-weekly', '0 5 * * 0', 'SELECT control_private.monitor_dispatch(''weekly'');');
END;
$$;

REVOKE ALL ON FUNCTION control_private.alert_raise(text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.alert_mark_sent(bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.monitor_context() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.costs_record(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.weekly_context() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.monitor_dispatch(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION control_private.alert_raise(text, text, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION control_private.alert_mark_sent(bigint) TO service_role;
GRANT EXECUTE ON FUNCTION control_private.monitor_context() TO service_role;
GRANT EXECUTE ON FUNCTION control_private.costs_record(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION control_private.weekly_context() TO service_role;
GRANT EXECUTE ON FUNCTION control_private.monitor_dispatch(text) TO service_role;

SELECT control_private.monitor_schedule_apply();

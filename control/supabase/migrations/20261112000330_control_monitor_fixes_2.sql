-- Monitor recheck fixes: persist failed delivery channels and keep release state at fleet level.

DROP FUNCTION control_private.alert_raise(text, text, text, jsonb);
CREATE FUNCTION control_private.alert_raise(p_slug text, p_rule text, p_level text, p_detail jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_id bigint;
  v_last_sent_at timestamptz;
  v_detail jsonb;
BEGIN
  INSERT INTO public.fleet_alerts(slug, rule, level, detail)
  VALUES (p_slug, p_rule, p_level, coalesce(p_detail, '{}'::jsonb))
  ON CONFLICT (coalesce(slug, '*'), rule) WHERE state = 'open'
  DO UPDATE SET level = excluded.level,
    detail = excluded.detail || CASE
      WHEN jsonb_typeof(public.fleet_alerts.detail -> 'failedChannels') = 'array'
      THEN jsonb_build_object('failedChannels', public.fleet_alerts.detail -> 'failedChannels')
      ELSE '{}'::jsonb
    END
  RETURNING id, last_sent_at, detail INTO v_id, v_last_sent_at, v_detail;

  RETURN jsonb_build_object(
    'id', v_id,
    'sendDue', v_last_sent_at IS NULL OR v_last_sent_at < statement_timestamp() - interval '4 hours',
    'detail', v_detail
  );
END;
$$;

CREATE FUNCTION control_private.alert_mark_sent(p_id bigint, p_failed_channels jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF p_failed_channels IS NOT NULL THEN
    IF jsonb_typeof(p_failed_channels) <> 'array' THEN
      RAISE EXCEPTION 'failed_channels_must_be_an_array';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_failed_channels) channel WHERE jsonb_typeof(channel.value) <> 'string') THEN
      RAISE EXCEPTION 'failed_channels_must_be_strings';
    END IF;
  END IF;

  UPDATE public.fleet_alerts
  SET last_sent_at = statement_timestamp(),
    detail = coalesce(detail, '{}'::jsonb) - 'failedChannels' || CASE
      WHEN coalesce(jsonb_array_length(p_failed_channels), 0) > 0
      THEN jsonb_build_object('failedChannels', p_failed_channels)
      ELSE '{}'::jsonb
    END
  WHERE id = p_id AND state = 'open';
END;
$$;

CREATE OR REPLACE FUNCTION control_private.alert_mark_sent(p_id bigint) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT control_private.alert_mark_sent(p_id, NULL::jsonb);
$$;

CREATE FUNCTION control_private.alert_delivery_failed(p_id bigint, p_failed_channels jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF p_failed_channels IS NULL OR jsonb_typeof(p_failed_channels) <> 'array' THEN
    RAISE EXCEPTION 'failed_channels_must_be_an_array';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_failed_channels) channel WHERE jsonb_typeof(channel.value) <> 'string') THEN
    RAISE EXCEPTION 'failed_channels_must_be_strings';
  END IF;

  UPDATE public.fleet_alerts
  SET detail = coalesce(detail, '{}'::jsonb) - 'failedChannels' || CASE
    WHEN jsonb_array_length(p_failed_channels) > 0
    THEN jsonb_build_object('failedChannels', p_failed_channels)
    ELSE '{}'::jsonb
  END
  WHERE id = p_id AND state = 'open';
END;
$$;

CREATE OR REPLACE FUNCTION control_private.monitor_context() RETURNS jsonb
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

  RETURN jsonb_build_object(
    'releaseStopped', v_release_stage = 'stopped',
    'companies', (
      SELECT coalesce(jsonb_object_agg(
        c.slug,
        jsonb_build_object(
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
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION control_private.alert_raise(text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.alert_mark_sent(bigint, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.alert_delivery_failed(bigint, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.monitor_context() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION control_private.alert_raise(text, text, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION control_private.alert_mark_sent(bigint, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION control_private.alert_delivery_failed(bigint, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION control_private.monitor_context() TO service_role;

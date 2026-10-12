-- Channel outage reminders.
--
-- On 2026-10-11 the ManyChat collector stopped for about 16 hours. The health
-- tick raised one alert and one push at 16:56 UTC, which looked like the three
-- short blips earlier that hour, and nothing followed. While any channel alert
-- stays open, the supervisor (the system owner when none is configured) now
-- gets one combined "still down" reminder every hour, until every channel recovers.
-- Raising and resolving alerts are unchanged.
BEGIN;

CREATE OR REPLACE FUNCTION alkhoyool_private.health_tick(p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE h record; ws uuid := alkhoyool_private.workspace_of_kind('sales'); alert bigint; raised int := 0; resolved int := 0; n int;
  down_en text[] := '{}'; down_ar text[] := '{}'; since timestamptz; oldest record; bucket int; key text; hours int; at_text text; reminded int := 0;
BEGIN
  FOR h IN SELECT * FROM alkhoyool_private.channel_health(p_now) LOOP
    IF h.enabled AND h.status IN ('stale','error') THEN
      down_en := down_en || h.label_en; down_ar := down_ar || h.label_ar;
      since := least(since, coalesce(h.last_ok_at, p_now));
      CONTINUE WHEN EXISTS (SELECT 1 FROM public.system_alerts WHERE kind = 'level_zero_channel:'||h.channel_key AND resolved_at IS NULL);
      INSERT INTO public.system_alerts(kind, severity, detail, created_at)
      VALUES ('level_zero_channel:'||h.channel_key, CASE WHEN h.status = 'error' THEN 'error' ELSE 'warning' END,
        jsonb_build_object('channel', h.channel_key, 'status', h.status, 'last_ok_at', h.last_ok_at, 'error', h.error), p_now)
      RETURNING id INTO alert;
      PERFORM alkhoyool_private.lz_notify(alkhoyool_private.ws_supervisor(ws, NULL), 'level_zero_channel',
        h.label_en||CASE WHEN h.status = 'error' THEN ' reports an error' ELSE ' has stopped updating' END,
        h.label_ar||CASE WHEN h.status = 'error' THEN ' يبلّغ عن خطأ' ELSE ' توقف عن التحديث' END,
        'Data may be incomplete since '||coalesce(to_char(h.last_ok_at AT TIME ZONE alkhoyool_private.ws_tz(ws), 'YYYY-MM-DD HH24:MI'), 'it was enabled')||'.',
        'قد تكون البيانات ناقصة منذ '||coalesce(to_char(h.last_ok_at AT TIME ZONE alkhoyool_private.ws_tz(ws), 'YYYY-MM-DD HH24:MI'), 'التفعيل')||'.',
        '/sales-workspace/overview', 'level_zero_channel:'||alert, p_now);
      raised := raised + 1;
    ELSE
      UPDATE public.system_alerts SET resolved_at = p_now WHERE kind = 'level_zero_channel:'||h.channel_key AND resolved_at IS NULL;
      GET DIAGNOSTICS n = ROW_COUNT; resolved := resolved + n;
    END IF;
  END LOOP;

  -- Hourly reminder, counted from the oldest open channel alert: one per hour
  -- for all channels still down (deduplicated by alert and hour).
  IF cardinality(down_en) > 0 THEN
    SELECT a.id, a.created_at INTO oldest FROM public.system_alerts a
     WHERE a.kind LIKE 'level_zero_channel:%' AND a.resolved_at IS NULL ORDER BY a.created_at, a.id LIMIT 1;
    IF FOUND THEN
      bucket := floor(extract(epoch FROM p_now - oldest.created_at) / 3600)::int;
      key := 'level_zero_channel_reminder:'||oldest.id||':'||bucket;
      IF bucket >= 1 AND NOT EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key = key) THEN
        since := least(since, oldest.created_at);
        hours := floor(extract(epoch FROM p_now - since) / 3600)::int;
        at_text := to_char(since AT TIME ZONE alkhoyool_private.ws_tz(ws), 'YYYY-MM-DD HH24:MI');
        IF alkhoyool_private.lz_notify(alkhoyool_private.ws_supervisor(ws, NULL), 'level_zero_channel',
          'Still down: '||array_to_string(down_en, ', '),
          'ما زال متوقفاً: '||array_to_string(down_ar, '، '),
          'No updates for '||hours||' h (since '||at_text||'). Data may be incomplete. You will be reminded every hour until it recovers.',
          'لا تحديثات منذ '||hours||' ساعة (منذ '||at_text||'). قد تكون البيانات ناقصة. سيصلك تذكير كل ساعة حتى يعود للعمل.',
          '/sales-workspace/overview', key, p_now) THEN reminded := 1; END IF;
      END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object('raised', raised, 'resolved', resolved, 'reminded', reminded);
END $$;

COMMIT;

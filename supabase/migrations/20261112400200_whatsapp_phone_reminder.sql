-- Remind people to open the physical phone behind a WhatsApp line. Phone activity is separate
-- from the gateway's line-health state, so it has its own row and cannot overwrite an observation.
-- The existing health_tick calls the sweep only when the whatsapp_line module is enabled. No cron.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE TABLE public.app_whatsapp_line_phone_state (
  session_name text PRIMARY KEY REFERENCES public.app_whatsapp_connections(session_name) ON DELETE CASCADE,
  phone_kind text NOT NULL DEFAULT 'client' CHECK (phone_kind IN ('client', 'wassel_cloud')),
  phone_seen_at timestamptz,
  phone_reminded_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_whatsapp_line_phone_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_line_phone_state FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_whatsapp_line_phone_state TO service_role;

ALTER TABLE public.app_whatsapp_line_alert_settings
  ADD COLUMN IF NOT EXISTS reminder_days integer NOT NULL DEFAULT 10 CHECK (reminder_days BETWEEN 1 AND 13);

CREATE FUNCTION public.app_whatsapp_phone_reminder_sweep(p_now timestamptz DEFAULT now()) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_now timestamptz := coalesce(p_now, now());
  v_days integer;
  v_ws uuid := app_private.workspace_of_kind('sales');
  v_line record;
  v_owner uuid;
  v_people uuid[];
  v_person uuid;
  v_told integer;
  v_reminded integer := 0;
  v_alerts integer := 0;
BEGIN
  SELECT least(coalesce(s.reminder_days, 10), 13) INTO v_days FROM public.app_whatsapp_line_alert_settings s WHERE s.id;
  v_days := coalesce(v_days, 10);

  INSERT INTO public.app_whatsapp_line_phone_state(session_name)
  SELECT c.session_name FROM public.app_whatsapp_connections c WHERE c.provider = 'waha'
  ON CONFLICT DO NOTHING;

  WITH seen AS (
    SELECT m.device_id AS session_name, max(m.date) AS seen_at
      FROM public.chat_messages m
     WHERE m.flow = 'out' AND m.send_source IS NULL AND m.date <= v_now
       AND m.id NOT LIKE 'failed:%' AND m.id !~ '_3EB0[0-9A-F]+(_|$)'
     GROUP BY m.device_id
  )
  UPDATE public.app_whatsapp_line_phone_state p
     SET phone_seen_at = greatest(p.phone_seen_at, seen.seen_at), updated_at = v_now
    FROM seen WHERE p.session_name = seen.session_name
      AND (p.phone_seen_at IS NULL OR p.phone_seen_at < seen.seen_at);

  FOR v_line IN
    SELECT c.session_name, c.label_ar, c.label_en, c.owner_user_id, p.phone_kind, p.phone_seen_at, p.phone_reminded_at,
           s.down_since
      FROM public.app_whatsapp_connections c
      JOIN public.app_whatsapp_line_phone_state p ON p.session_name = c.session_name
      LEFT JOIN public.app_whatsapp_line_state s ON s.session_name = c.session_name
     WHERE c.inbound_enabled AND c.provider = 'waha'
     ORDER BY c.session_name
     FOR UPDATE OF p SKIP LOCKED
  LOOP
    IF v_line.phone_kind = 'wassel_cloud' THEN
      IF v_line.phone_seen_at IS NOT NULL AND v_line.phone_seen_at < v_now - interval '12 days'
         AND NOT EXISTS (SELECT 1 FROM public.system_alerts a WHERE a.kind = 'whatsapp_cloud_phone_stale:' || v_line.session_name AND a.resolved_at IS NULL) THEN
        INSERT INTO public.system_alerts(kind, severity, detail, created_at)
        VALUES ('whatsapp_cloud_phone_stale:' || v_line.session_name, 'warning',
          jsonb_build_object('session', v_line.session_name, 'phone_seen_at', v_line.phone_seen_at, 'reason', 'No typed phone message for more than 12 days'), v_now);
        v_alerts := v_alerts + 1;
      ELSIF v_line.phone_seen_at IS NOT NULL AND v_line.phone_seen_at >= v_now - interval '12 days' THEN
        UPDATE public.system_alerts SET resolved_at = v_now
         WHERE kind = 'whatsapp_cloud_phone_stale:' || v_line.session_name AND resolved_at IS NULL;
      END IF;
      CONTINUE;
    END IF;

    CONTINUE WHEN v_line.down_since IS NOT NULL;
    CONTINUE WHEN v_line.phone_seen_at IS NOT NULL AND v_line.phone_seen_at >= v_now - make_interval(days => v_days);
    CONTINUE WHEN v_line.phone_reminded_at IS NOT NULL AND v_line.phone_reminded_at >= v_now - make_interval(days => v_days);

    v_owner := v_line.owner_user_id;
    SELECT coalesce(array_agg(DISTINCT u.id), '{}'::uuid[]) INTO v_people
      FROM public.users u
     WHERE u.is_active AND (u.id = v_owner OR u.id = ANY(app_private.whatsapp_line_recipients(v_ws)));
    v_told := 0;
    FOREACH v_person IN ARRAY v_people LOOP
      IF app_private.lz_notify(v_person, 'whatsapp_phone_reminder',
        'Open WhatsApp on the phone for "' || coalesce(nullif(v_line.label_en, ''), v_line.session_name) || '"',
        'افتح واتساب في جوال خط «' || coalesce(nullif(v_line.label_ar, ''), v_line.session_name) || '»',
        'No message has been typed on this phone for ' || v_days || ' days or more. Open WhatsApp on the phone and check its internet connection so WhatsApp does not unlink it.',
        'لم تُكتب رسالة من جوال هذا الخط منذ ' || v_days || ' أيام أو أكثر. افتح واتساب في الجوال وتأكد من اتصاله بالإنترنت حتى لا يفصل واتساب الأجهزة المرتبطة.',
        '/settings/whatsapp?tab=numbers',
        'whatsapp_phone_reminder:' || v_line.session_name || ':' || to_char(v_now AT TIME ZONE app_private.ws_tz(v_ws), 'YYYY-MM-DD') || ':' || v_person,
        v_now) THEN v_told := v_told + 1; END IF;
    END LOOP;
    IF v_told > 0 THEN
      UPDATE public.app_whatsapp_line_phone_state SET phone_reminded_at = v_now, updated_at = v_now WHERE session_name = v_line.session_name;
      v_reminded := v_reminded + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('reminded', v_reminded, 'alerts', v_alerts);
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_phone_reminder_sweep(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_phone_reminder_sweep(timestamptz) TO service_role;

-- Latest health_tick body, with the phone sweep added after the existing channel notifications.
CREATE OR REPLACE FUNCTION app_private.health_tick(p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE h record; ws uuid := app_private.workspace_of_kind('sales'); alert bigint; raised int := 0; resolved int := 0; line boolean;
  supervisor uuid := app_private.ws_supervisor(ws, NULL); line_people uuid[] := app_private.whatsapp_line_recipients(ws); who uuid[] := '{}'; person uuid;
  down_en text[] := '{}'; down_ar text[] := '{}'; since timestamptz; oldest record; bucket int; key text; hours int; at_text text; reminded int := 0;
  phone_module boolean;
BEGIN
  FOR h IN SELECT * FROM app_private.channel_health(p_now) LOOP
    line := h.channel_key LIKE 'whatsapp:%';
    IF h.enabled AND h.status IN ('stale','error') THEN
      down_en := down_en || h.label_en; down_ar := down_ar || h.label_ar;
      since := least(since, coalesce((h.detail->>'down_since')::timestamptz, h.last_ok_at, p_now));
      who := who || CASE WHEN line THEN line_people ELSE ARRAY[supervisor] END;
      CONTINUE WHEN EXISTS (SELECT 1 FROM public.system_alerts WHERE kind = 'level_zero_channel:'||h.channel_key AND resolved_at IS NULL);
      INSERT INTO public.system_alerts(kind, severity, detail, created_at)
      VALUES ('level_zero_channel:'||h.channel_key, CASE WHEN h.status = 'error' THEN 'error' ELSE 'warning' END,
        jsonb_build_object('channel', h.channel_key, 'status', h.status, 'last_ok_at', h.last_ok_at, 'error', h.error)
          || CASE WHEN line THEN jsonb_build_object('down_since', h.detail->'down_since', 'told', to_jsonb(line_people)) ELSE '{}'::jsonb END, p_now)
      RETURNING id INTO alert;
      IF line THEN
        PERFORM app_private.whatsapp_line_told(ws, alert, h.label_en, h.label_ar, h.detail, p_now);
      ELSE
        PERFORM app_private.lz_notify(supervisor, 'level_zero_channel',
          h.label_en||CASE WHEN h.status = 'error' THEN ' reports an error' ELSE ' has stopped updating' END,
          h.label_ar||CASE WHEN h.status = 'error' THEN ' يبلّغ عن خطأ' ELSE ' توقف عن التحديث' END,
          'Data may be incomplete since '||coalesce(to_char(h.last_ok_at AT TIME ZONE app_private.ws_tz(ws), 'YYYY-MM-DD HH24:MI'), 'it was enabled')||'.',
          'قد تكون البيانات ناقصة منذ '||coalesce(to_char(h.last_ok_at AT TIME ZONE app_private.ws_tz(ws), 'YYYY-MM-DD HH24:MI'), 'التفعيل')||'.',
          '/sales-workspace/overview', 'level_zero_channel:'||alert, p_now);
      END IF;
      raised := raised + 1;
    ELSE
      FOR alert IN UPDATE public.system_alerts SET resolved_at = p_now WHERE kind = 'level_zero_channel:'||h.channel_key AND resolved_at IS NULL RETURNING id LOOP
        resolved := resolved + 1;
        IF line THEN
          UPDATE public.notifications SET read_at = p_now
           WHERE kind = 'whatsapp_line_down' AND read_at IS NULL AND dedupe_key LIKE 'whatsapp_line_down:'||alert||':%';
        END IF;
      END LOOP;
    END IF;
  END LOOP;

  -- Hourly reminder, counted from the oldest open channel alert: one per hour and person
  -- for all channels still down (deduplicated by alert, hour and person).
  IF cardinality(down_en) > 0 THEN
    SELECT a.id, a.created_at INTO oldest FROM public.system_alerts a
     WHERE a.kind LIKE 'level_zero_channel:%' AND a.resolved_at IS NULL ORDER BY a.created_at, a.id LIMIT 1;
    IF FOUND THEN
      bucket := floor(extract(epoch FROM p_now - oldest.created_at) / 3600)::int;
      key := 'level_zero_channel_reminder:'||oldest.id||':'||bucket;
      IF bucket >= 1 THEN
        since := least(since, oldest.created_at);
        hours := floor(extract(epoch FROM p_now - since) / 3600)::int;
        at_text := to_char(since AT TIME ZONE app_private.ws_tz(ws), 'YYYY-MM-DD HH24:MI');
        FOREACH person IN ARRAY coalesce((SELECT array_agg(DISTINCT x) FROM unnest(who) x WHERE x IS NOT NULL), '{}'::uuid[]) LOOP
          IF app_private.lz_notify(person, 'level_zero_channel',
            'Still down: '||array_to_string(down_en, ', '),
            'ما زال متوقفاً: '||array_to_string(down_ar, '، '),
            'No updates for '||hours||' h (since '||at_text||'). Data may be incomplete. You will be reminded every hour until it recovers.',
            'لا تحديثات منذ '||hours||' ساعة (منذ '||at_text||'). قد تكون البيانات ناقصة. سيصلك تذكير كل ساعة حتى يعود للعمل.',
            '/sales-workspace/overview', key||':'||person, p_now) THEN reminded := 1; END IF;
        END LOOP;
      END IF;
    END IF;
  END IF;

  IF to_regprocedure('app_private.module_on(text)') IS NOT NULL THEN
    EXECUTE 'SELECT app_private.module_on($1)' INTO phone_module USING 'whatsapp_line';
    IF coalesce(phone_module, false) THEN PERFORM public.app_whatsapp_phone_reminder_sweep(p_now); END IF;
  END IF;
  RETURN jsonb_build_object('raised', raised, 'resolved', resolved, 'reminded', reminded);
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;

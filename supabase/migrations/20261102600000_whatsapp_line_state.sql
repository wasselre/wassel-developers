-- A WhatsApp line that dies is told to the people who can fix it (docs/whatsapp/line-alerts.md).
--
-- Until now a company was not told: app_channel_health reported a line from the registry alone,
-- so a logged-out line stayed "ok". A session that is not WORKING is a line down.
--
-- * app_whatsapp_line_observe is the ONE writer of a line's state. The signed webhook reports
--   every session.status; message traffic, sends and Settings report what they saw. Any WORKING
--   ends the outage, however the line came back.
-- * channel_health reads that state, so the existing health tick raises one system alert per
--   dead line, after a short grace so a restart stays silent, and resolves it on recovery.
-- * People are told by in-app notification and a banner, never over WhatsApp: telling someone
--   over the channel that just died cannot work.
-- * connections.alerts.manage (Technical) chooses who is told, and goes to the roles that hold
--   connections.manage. conversations.line_status (Sales) shows the banner, and goes to every
--   Sales role, the default role included, because a rep whose messages are not going out needs
--   to know why. No role loses anything: both are new.
--
-- Backward compatible: new tables and functions, and channel_health keeps its shape. Nothing here
-- reaches the gateway. The tick lives in Postgres and has no way to it, so it reads this state and
-- does not probe (docs/whatsapp/line-alerts.md, "What the tick does not do").
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('connections.alerts.manage', 'technical', false, false, 'Choose who is told when a WhatsApp line drops', 'اختيار من يُبلَّغ عند انقطاع خط واتساب', 81),
  ('conversations.line_status', 'sales', false, false, 'See that a WhatsApp line is down', 'رؤية انقطاع خط واتساب', 46)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT p.role_id, 'connections.alerts.manage', 'all'
  FROM public.app_workspace_role_permissions p WHERE p.permission_key = 'connections.manage'
ON CONFLICT DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, 'conversations.line_status', 'all'
  FROM public.app_workspace_roles r WHERE r.workspace_id = app_private.workspace_of_kind('sales')
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- state
CREATE TABLE public.app_whatsapp_line_state (
  session_name text PRIMARY KEY REFERENCES public.app_whatsapp_connections(session_name) ON DELETE CASCADE,
  status text NOT NULL,                -- what anyone last saw: WORKING, STOPPED, SCAN_QR_CODE, UNREACHABLE…
  status_at timestamptz NOT NULL,      -- when it was seen, so a late webhook retry cannot overwrite something newer
  source text,                         -- who saw it
  down_since timestamptz,              -- the start of this outage; NULL means the line is up
  last_good_at timestamptz,            -- the last time anyone saw it WORKING
  recovered_at timestamptz,            -- when the last outage ended
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_whatsapp_line_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_line_state FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_whatsapp_line_state TO service_role;

CREATE TABLE public.app_whatsapp_line_alert_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  recipient_user_ids uuid[] NOT NULL DEFAULT '{}',   -- empty: the Sales supervisor, as other connections
  grace_minutes integer NOT NULL DEFAULT 3 CHECK (grace_minutes BETWEEN 0 AND 60),
  version integer NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_whatsapp_line_alert_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_line_alert_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_whatsapp_line_alert_settings TO service_role;
INSERT INTO public.app_whatsapp_line_alert_settings(id) VALUES (true) ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- the one writer
-- p_at is when the status was seen. A stray gateway's events are ignored: they are not a line.
-- It records and returns; it never fails the webhook that reported it.
CREATE FUNCTION public.app_whatsapp_line_observe(p_session text, p_status text, p_source text DEFAULT NULL, p_at timestamptz DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_status text := upper(btrim(coalesce(p_status, '')));
  v_at timestamptz := least(coalesce(p_at, now()), now());
  v_up boolean := upper(btrim(coalesce(p_status, ''))) = 'WORKING';
BEGIN
  IF coalesce(p_session, '') = '' OR v_status = '' THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_whatsapp_connections c WHERE c.session_name = p_session) THEN RETURN false; END IF;
  INSERT INTO public.app_whatsapp_line_state AS s(session_name, status, status_at, source, down_since, last_good_at)
  VALUES (p_session, v_status, v_at, left(p_source, 40), CASE WHEN v_up THEN NULL ELSE v_at END, CASE WHEN v_up THEN v_at END)
  ON CONFLICT (session_name) DO UPDATE
    SET status = excluded.status, status_at = excluded.status_at, source = excluded.source,
        down_since = CASE WHEN v_up THEN NULL ELSE coalesce(s.down_since, excluded.status_at) END,
        last_good_at = CASE WHEN v_up THEN excluded.status_at ELSE s.last_good_at END,
        recovered_at = CASE WHEN v_up AND s.down_since IS NOT NULL THEN excluded.status_at ELSE s.recovered_at END,
        updated_at = now()
    WHERE excluded.status_at >= s.status_at;
  RETURN FOUND;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'app_whatsapp_line_observe: % failed: % (%)', p_session, SQLERRM, SQLSTATE;
  RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_line_observe(text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_line_observe(text, text, text, timestamptz) TO service_role;

-- Activation already proved the line WORKING on its registered phone, and a line opened
-- again must not inherit the outage it was paused in.
CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  IF to_regprocedure(p_sig) IS NULL THEN RETURN; END IF;
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

SELECT pg_temp.fn_patch('public.app_whatsapp_line_activate(text,text)',
  $p$   WHERE session_name = p_session RETURNING * INTO c;$p$,
  $p$   WHERE session_name = p_session RETURNING * INTO c;
  PERFORM public.app_whatsapp_line_observe(p_session, 'WORKING', 'activate');$p$);

-- ---------------------------------------------------------------- reading it
CREATE FUNCTION app_private.whatsapp_line_grace() RETURNS interval
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT make_interval(mins => coalesce((SELECT s.grace_minutes FROM public.app_whatsapp_line_alert_settings s WHERE s.id), 3)) $$;

-- Is this line in service and not WORKING right now? Send gates act at once, with no grace: a
-- message must not leave on a line that is restarting. A paused line is not a dead line.
CREATE FUNCTION app_private.whatsapp_line_down(p_session text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT EXISTS (SELECT 1 FROM public.app_whatsapp_line_state s JOIN public.app_whatsapp_connections c ON c.session_name = s.session_name
   WHERE s.session_name = p_session AND s.down_since IS NOT NULL AND c.inbound_enabled) $$;

-- What a sender says about a line it may not use. Service role only.
CREATE FUNCTION public.app_whatsapp_line_down_state(p_session text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT jsonb_build_object('session_name', c.session_name, 'label_ar', coalesce(nullif(c.label_ar, ''), c.session_name),
      'label_en', coalesce(nullif(c.label_en, ''), c.session_name), 'status', s.status, 'down_since', s.down_since, 'needs_relink', s.status = 'SCAN_QR_CODE',
      'time_zone', app_private.ws_tz(app_private.workspace_of_kind('sales')))
    FROM public.app_whatsapp_line_state s JOIN public.app_whatsapp_connections c ON c.session_name = s.session_name
   WHERE s.session_name = p_session AND s.down_since IS NOT NULL AND c.inbound_enabled $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_line_down_state(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_line_down_state(text) TO service_role;

-- The banner. is_outage is the alert's own grace, so a restart shows no banner.
CREATE FUNCTION public.app_whatsapp_lines_down()
RETURNS TABLE (session_name text, label_ar text, label_en text, status text, down_since timestamptz, last_good_at timestamptz,
  is_outage boolean, needs_relink boolean, time_zone text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
BEGIN
  IF NOT (app_private.has('sales', 'conversations.line_status') OR app_private.has('technical', 'connections.view')) THEN
    RAISE EXCEPTION 'Permission required: WhatsApp line status' USING ERRCODE = 'WS403';
  END IF;
  RETURN QUERY
  SELECT c.session_name, coalesce(nullif(c.label_ar, ''), c.session_name), coalesce(nullif(c.label_en, ''), c.session_name), s.status, s.down_since, s.last_good_at,
         s.down_since <= now() - app_private.whatsapp_line_grace(), s.status = 'SCAN_QR_CODE', app_private.ws_tz(app_private.workspace_of_kind('sales'))
    FROM public.app_whatsapp_line_state s JOIN public.app_whatsapp_connections c ON c.session_name = s.session_name
   WHERE s.down_since IS NOT NULL AND c.inbound_enabled
   ORDER BY s.down_since;
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_lines_down() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_lines_down() TO authenticated, service_role;

-- ---------------------------------------------------------------- connection health
SELECT pg_temp.fn_patch('app_private.channel_health(timestamptz)',
  $p$DECLARE stale interval := make_interval(mins => (app_private.ws_ops(app_private.workspace_of_kind('sales'))->'health'->>'stale_minutes')::int);$p$,
  $p$DECLARE stale interval := make_interval(mins => (app_private.ws_ops(app_private.workspace_of_kind('sales'))->'health'->>'stale_minutes')::int);
  grace interval := app_private.whatsapp_line_grace();$p$,
  $p$    -- The registry has no heartbeat yet: an enabled, verified line reports ok.$p$,
  $p$    -- A line is what was last seen of it (app_whatsapp_line_observe). A drop inside the grace is a
    -- restart, and a quiet line is not a dead one: only a status says a line is down, so silence
    -- stays ok. A line nobody has reported on yet says so in `detail`.$p$,
  $p$      w.inbound_enabled, CASE WHEN w.inbound_enabled THEN w.updated_at END, NULL::text, CASE WHEN w.inbound_enabled THEN 'ok' ELSE 'off' END,$p$,
  $p$      w.inbound_enabled, CASE WHEN w.inbound_enabled THEN s.last_good_at END, CASE WHEN w.inbound_enabled AND s.down_since <= p_now - grace THEN s.status END,
      CASE WHEN NOT w.inbound_enabled THEN 'off' WHEN s.down_since <= p_now - grace THEN 'error' ELSE 'ok' END,$p$,
  $p$      jsonb_build_object('purpose', w.purpose, 'heartbeat', 'unavailable')$p$,
  $p$      jsonb_build_object('purpose', w.purpose, 'heartbeat', CASE WHEN s.session_name IS NULL THEN 'unavailable' ELSE 'session_status' END,
        'line_status', s.status, 'status_at', s.status_at, 'down_since', s.down_since, 'needs_relink', s.status = 'SCAN_QR_CODE')$p$,
  $p$    FROM public.app_whatsapp_connections w;$p$,
  $p$    FROM public.app_whatsapp_connections w LEFT JOIN public.app_whatsapp_line_state s ON s.session_name = w.session_name;$p$);

-- Who is told. Nobody chosen, or only people who left, falls back to the Sales supervisor, as
-- for every other connection: an alert that goes to nobody is the failure this exists to end.
CREATE FUNCTION app_private.whatsapp_line_recipients(p_ws uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH chosen AS (
    SELECT u.id FROM public.app_whatsapp_line_alert_settings s JOIN public.users u ON u.id = ANY (s.recipient_user_ids) AND u.is_active WHERE s.id)
  SELECT coalesce(array_agg(x.id), '{}'::uuid[])
    FROM (SELECT c.id FROM chosen c
          UNION ALL
          SELECT v.id FROM (SELECT app_private.ws_supervisor(p_ws, NULL) AS id) v WHERE v.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM chosen)) x
$$;

-- One notification per person per alert. In-app, and a browser push where the company has them on.
CREATE FUNCTION app_private.whatsapp_line_told(p_ws uuid, p_alert bigint, p_label_en text, p_label_ar text, p_detail jsonb, p_now timestamptz) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE who uuid[] := app_private.whatsapp_line_recipients(p_ws); person uuid; told integer := 0;
  relink boolean := coalesce((p_detail->>'needs_relink')::boolean, false);
  at_text text := to_char((p_detail->>'down_since')::timestamptz AT TIME ZONE app_private.ws_tz(p_ws), 'YYYY-MM-DD HH24:MI');
BEGIN
  IF cardinality(who) = 0 THEN RAISE WARNING 'whatsapp_line_told: alert % has nobody to tell', p_alert; END IF;
  FOREACH person IN ARRAY who LOOP
    IF app_private.lz_notify(person, 'whatsapp_line_down',
      'WhatsApp line "'||p_label_en||'" is down',
      'خط واتساب «'||p_label_ar||'» مقطوع',
      'Since '||at_text||'. Nothing goes out or comes in on this line, and the assistant''s messages wait until it is back. '
        ||CASE WHEN relink THEN 'A restart cannot bring it back: re-link it from the company phone in Settings > WhatsApp.'
               ELSE 'Restart it from Settings > WhatsApp. If it asks for a code, re-link it from the company phone.' END,
      'منذ '||at_text||'. لا تُرسل منه رسائل ولا تصل، ورسائل المساعد تنتظر عودته. '
        ||CASE WHEN relink THEN 'لا يرجع بإعادة التشغيل: أعد ربطه من جوال الشركة في الإعدادات > واتساب.'
               ELSE 'أعد تشغيله من الإعدادات > واتساب، وإن طلب رمزاً فأعد ربطه من جوال الشركة.' END,
      '/settings/whatsapp?tab=numbers', 'whatsapp_line_down:'||p_alert||':'||person, p_now) THEN told := told + 1; END IF;
  END LOOP;
  RETURN told;
END $$;

-- As before for every other connection. A dead line tells the people chosen for it, an hourly
-- reminder reaches them too, and when the line is back its notification stops being news.
CREATE OR REPLACE FUNCTION app_private.health_tick(p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE h record; ws uuid := app_private.workspace_of_kind('sales'); alert bigint; raised int := 0; resolved int := 0; line boolean;
  supervisor uuid := app_private.ws_supervisor(ws, NULL); line_people uuid[] := app_private.whatsapp_line_recipients(ws); who uuid[] := '{}'; person uuid;
  down_en text[] := '{}'; down_ar text[] := '{}'; since timestamptz; oldest record; bucket int; key text; hours int; at_text text; reminded int := 0;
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
  RETURN jsonb_build_object('raised', raised, 'resolved', resolved, 'reminded', reminded);
END $$;

-- ---------------------------------------------------------------- the setting
CREATE FUNCTION public.app_whatsapp_line_alerts() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE s public.app_whatsapp_line_alert_settings;
BEGIN
  IF NOT app_private.has('technical', 'connections.alerts.manage') THEN
    RAISE EXCEPTION 'Permission required: WhatsApp line alerts' USING ERRCODE = 'WS403';
  END IF;
  SELECT * INTO s FROM public.app_whatsapp_line_alert_settings WHERE id;
  RETURN jsonb_build_object('recipient_user_ids', to_jsonb(s.recipient_user_ids), 'grace_minutes', s.grace_minutes, 'version', s.version,
    'people', coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name_ar', u.name_ar, 'name_en', u.name_en) ORDER BY u.name_ar) FROM public.users u WHERE u.is_active), '[]'::jsonb));
END $$;

CREATE FUNCTION public.app_whatsapp_line_alerts_save(p_recipient_user_ids uuid[], p_grace_minutes integer, p_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE s public.app_whatsapp_line_alert_settings; ids uuid[] := coalesce((SELECT array_agg(DISTINCT x) FROM unnest(p_recipient_user_ids) x), '{}'::uuid[]);
BEGIN
  IF NOT app_private.has('technical', 'connections.alerts.manage') THEN
    RAISE EXCEPTION 'Permission required: WhatsApp line alerts' USING ERRCODE = 'WS403';
  END IF;
  SELECT * INTO s FROM public.app_whatsapp_line_alert_settings WHERE id FOR UPDATE;
  IF s.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'version_mismatch' USING ERRCODE = 'WS409'; END IF;
  IF p_grace_minutes IS NULL OR p_grace_minutes NOT BETWEEN 0 AND 60 THEN RAISE EXCEPTION 'The grace period is 0 to 60 minutes' USING ERRCODE = 'WS422'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(ids) x WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = x AND u.is_active)) THEN
    RAISE EXCEPTION 'Choose active people only' USING ERRCODE = 'WS422';
  END IF;
  UPDATE public.app_whatsapp_line_alert_settings
     SET recipient_user_ids = ids, grace_minutes = p_grace_minutes, version = version + 1, updated_by = app_private.app_user_id(), updated_at = now()
   WHERE id;
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
  VALUES (app_private.app_user_id(), app_private.workspace_of_kind('technical'), 'whatsapp_line_alerts_save',
    jsonb_build_object('version', s.version + 1, 'people_from', cardinality(s.recipient_user_ids), 'people_to', cardinality(ids),
      'grace_from', s.grace_minutes, 'grace_to', p_grace_minutes));
  RETURN public.app_whatsapp_line_alerts();
END $$;

-- ---------------------------------------------------------------- what the header shows
-- A person's own open notices. Nothing else in the app reads a Sales notification row, and a
-- browser push is optional, so without this a person chosen in the setting would see nothing.
CREATE FUNCTION public.app_whatsapp_line_notices() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$ SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'title_ar', n.title_ar, 'title_en', n.title_en, 'body_ar', n.body_ar, 'body_en', n.body_en,
        'url', n.url, 'created_at', n.created_at) ORDER BY n.created_at DESC), '[]'::jsonb)
    FROM public.notifications n
   WHERE n.user_id = app_private.app_user_id() AND n.kind = 'whatsapp_line_down' AND n.read_at IS NULL $$;

CREATE FUNCTION public.app_whatsapp_line_notice_read(p_id uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$ UPDATE public.notifications SET read_at = now()
   WHERE id = p_id AND user_id = app_private.app_user_id() AND kind = 'whatsapp_line_down' AND read_at IS NULL $$;

REVOKE ALL ON FUNCTION public.app_whatsapp_line_alerts(), public.app_whatsapp_line_alerts_save(uuid[], integer, integer),
  public.app_whatsapp_line_notices(), public.app_whatsapp_line_notice_read(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_line_alerts(), public.app_whatsapp_line_alerts_save(uuid[], integer, integer),
  public.app_whatsapp_line_notices(), public.app_whatsapp_line_notice_read(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION app_private.whatsapp_line_grace(), app_private.whatsapp_line_down(text), app_private.whatsapp_line_recipients(uuid),
  app_private.whatsapp_line_told(uuid, bigint, text, text, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

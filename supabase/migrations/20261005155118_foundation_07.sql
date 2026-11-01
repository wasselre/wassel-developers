-- ============================================================================
-- branch-bootstrap-07.sql — functions
-- Generated offline from the reviewed schema/configuration capture.
-- Apply reviewed migration files in order to the bound Alkhoyool project only.
-- ============================================================================
SET check_function_bodies = off;
SET client_min_messages = warning;
REVOKE ALL ON FUNCTION public."wassell_user_has_action"(auth_user_id uuid, the_model_id uuid, action text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_user_has_action"(auth_user_id uuid, the_model_id uuid, action text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_user_has_file_grants(p_app_uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT p_app_uid IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.file_permissions WHERE user_id = p_app_uid)
$function$;
REVOKE ALL ON FUNCTION public."wassell_user_has_file_grants"(p_app_uid uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_user_has_file_grants"(p_app_uid uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_user_has_folder_grants(p_app_uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT p_app_uid IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.folder_permissions WHERE user_id = p_app_uid)
$function$;
REVOKE ALL ON FUNCTION public."wassell_user_has_folder_grants"(p_app_uid uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_user_has_folder_grants"(p_app_uid uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_view_scope_class(auth_user_id uuid, the_model_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  prof profiles%ROWTYPE;
  model_perm jsonb;
  rule jsonb;
BEGIN
  IF auth_user_id IS NULL THEN
    IF (NULLIF(current_setting('request.jwt.claims', true), ''))::jsonb->>'role' = 'service_role'
       OR current_setting('role', true) = 'service_role' THEN
      RETURN 'all';
    END IF;
    RETURN 'none';
  END IF;
  SELECT p.* INTO prof FROM profiles p
    JOIN users u ON u.profile_id = p.id
   WHERE u.auth_uid = auth_user_id AND u.is_active = true LIMIT 1;
  IF NOT FOUND THEN RETURN 'none'; END IF;
  IF prof.is_admin THEN RETURN 'all'; END IF;
  SELECT mp INTO model_perm FROM jsonb_array_elements(prof.model_permissions) mp
    WHERE (mp->>'model_id')::uuid = the_model_id LIMIT 1;
  IF model_perm IS NULL THEN RETURN 'none'; END IF;
  IF NOT ((model_perm->'permissions') @> to_jsonb('view'::text)) THEN RETURN 'none'; END IF;
  rule := model_perm -> 'view_scope';
  IF rule IS NULL THEN RETURN 'all'; END IF;
  IF rule->>'mode' = 'all' THEN RETURN 'all'; END IF;
  IF rule->>'mode' <> 'filtered' THEN RETURN 'all'; END IF;
  IF jsonb_array_length(COALESCE(rule->'conditions', '[]'::jsonb)) = 0 THEN RETURN 'all'; END IF;
  RETURN 'filtered';
END $function$;
REVOKE ALL ON FUNCTION public."wassell_view_scope_class"(auth_user_id uuid, the_model_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_view_scope_class"(auth_user_id uuid, the_model_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_zone_cities()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH cities AS (
    SELECT d.city_id,
           min(d.city_lookup)  AS city_lookup,
           min(d.city_name_ar) AS city_name_ar,
           min(d.city_name_en) AS city_name_en,
           count(*)            AS district_count
    FROM public.districts d
    WHERE d.is_active AND d.city_id IS NOT NULL
    GROUP BY d.city_id
  ), cur AS (
    SELECT o.city_id, jsonb_agg(DISTINCT o.zone) AS zones
    FROM public.geo_zone_overrides o
    GROUP BY o.city_id
  )
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'city_id',       c.city_id,
      'city_lookup',   c.city_lookup,
      'city_name_ar',  c.city_name_ar,
      'city_name_en',  c.city_name_en,
      'district_count', c.district_count,
      'curated_zones', coalesce(cur.zones, '[]'::jsonb)
    ) ORDER BY c.district_count DESC, c.city_name_ar
  ), '[]'::jsonb)
  FROM cities c LEFT JOIN cur ON cur.city_id = c.city_id;
$function$;
REVOKE ALL ON FUNCTION public."wassell_zone_cities"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_zone_cities"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_zone_city_districts(p_city_id text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id',      d.id,
      'name_ar', coalesce(d.name_ar, d.display_name, d.name_en),
      'name_en', coalesce(d.name_en, d.display_name, d.name_ar)
    ) ORDER BY coalesce(d.name_ar, d.display_name)
  ), '[]'::jsonb)
  FROM public.districts d
  WHERE d.city_id = p_city_id AND d.is_active;
$function$;
REVOKE ALL ON FUNCTION public."wassell_zone_city_districts"(p_city_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_zone_city_districts"(p_city_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_zone_override_set(p_city_id text, p_zone text, p_district_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_zone   text := lower(btrim(coalesce(p_zone, '')));
  v_ids    uuid[] := coalesce(p_district_ids, ARRAY[]::uuid[]);
  v_bad    text;
  v_count  integer;
  v_source text;
BEGIN
  IF NOT public.wassell_is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'admin only' USING ERRCODE = '42501';
  END IF;

  IF v_zone NOT IN ('north','south','east','west','center','northeast','northwest','southeast','southwest') THEN
    RAISE EXCEPTION 'unknown zone %', coalesce(p_zone, '<null>') USING ERRCODE = '22023';
  END IF;

  IF p_city_id IS NULL OR btrim(p_city_id) = '' THEN
    RAISE EXCEPTION 'city_id is required' USING ERRCODE = '22023';
  END IF;

  -- A curated zone must never hold another city's district.
  SELECT string_agg(x.id::text, ', ') INTO v_bad
  FROM unnest(v_ids) AS x(id)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.districts d WHERE d.id = x.id AND d.city_id = p_city_id
  );
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'districts not in city %: %', p_city_id, v_bad USING ERRCODE = '22023';
  END IF;

  v_source := 'curated:' || coalesce(auth.uid()::text, 'unknown');

  DELETE FROM public.geo_zone_overrides o WHERE o.city_id = p_city_id AND o.zone = v_zone;

  IF array_length(v_ids, 1) IS NOT NULL THEN
    INSERT INTO public.geo_zone_overrides (city_id, zone, district_id, source)
    SELECT DISTINCT p_city_id, v_zone, x.id::text, v_source
    FROM unnest(v_ids) AS x(id)
    ON CONFLICT DO NOTHING;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.geo_zone_overrides o WHERE o.city_id = p_city_id AND o.zone = v_zone;

  RETURN jsonb_build_object('curated', v_count > 0, 'count', v_count);
END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_zone_override_set"(p_city_id text, p_zone text, p_district_ids uuid[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_zone_override_set"(p_city_id text, p_zone text, p_district_ids uuid[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_zone_state(p_city_id text, p_zone text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'curated', EXISTS (
      SELECT 1 FROM public.geo_zone_overrides o
      WHERE o.city_id = p_city_id AND o.zone = lower(btrim(coalesce(p_zone, '')))
    ),
    'effective_ids', (
      SELECT coalesce(jsonb_agg(to_jsonb(e.district_id)), '[]'::jsonb)
      FROM public.wassell_city_zone_districts(p_city_id, p_zone) e
    ),
    'default_ids', (
      SELECT coalesce(jsonb_agg(to_jsonb(g.district_id)), '[]'::jsonb)
      FROM public.wassell_city_zone_geometric(p_city_id, p_zone) g
    )
  );
$function$;
REVOKE ALL ON FUNCTION public."wassell_zone_state"(p_city_id text, p_zone text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_zone_state"(p_city_id text, p_zone text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.website_publish_field_set(p_scope uuid, p_path text, p_langs text[], p_remove boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NOT wassell_is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;
  IF p_remove THEN
    DELETE FROM website_publish_fields
    WHERE resource_kind='record' AND scope_id=p_scope AND field_path=p_path;
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM translation_field_policies p
                 WHERE p.resource_kind='record' AND p.scope_id=p_scope
                   AND p.field_path=p_path AND p.public_publishable) THEN
    RAISE EXCEPTION 'field_not_publishable';
  END IF;
  INSERT INTO website_publish_fields (resource_kind, scope_id, field_path, langs, created_by)
  VALUES ('record', p_scope, p_path, COALESCE(p_langs,'{ar,en}'), auth.uid())
  ON CONFLICT (resource_kind, scope_id, field_path) DO UPDATE SET langs = EXCLUDED.langs;
END $function$;
REVOKE ALL ON FUNCTION public."website_publish_field_set"(p_scope uuid, p_path text, p_langs text[], p_remove boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."website_publish_field_set"(p_scope uuid, p_path text, p_langs text[], p_remove boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.whatsapp_ai_enqueue(p_chat_wid text, p_chat_record_id uuid, p_phone text, p_device_id text, p_trigger_message text DEFAULT NULL::text, p_force boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ok boolean;
  v_id uuid;
BEGIN
  IF NOT p_force THEN
    SELECT should_reply INTO v_ok FROM public.whatsapp_ai_should_reply(p_chat_wid);
    IF NOT v_ok THEN RETURN NULL; END IF;
  END IF;

  -- Debounce: a live session for this chat will see the new messages anyway.
  SELECT id INTO v_id FROM public.claude_jobs
   WHERE kind = 'whatsapp_reply' AND status IN ('pending','running')
     AND payload->>'chat_wid' = p_chat_wid
   LIMIT 1;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;

  INSERT INTO public.claude_jobs (kind, payload)
  VALUES ('whatsapp_reply', jsonb_build_object(
    'chat_wid',        p_chat_wid,
    'chat_record_id',  p_chat_record_id,
    'phone',           p_phone,
    'device_id',       p_device_id,
    'trigger_message', left(coalesce(p_trigger_message,''), 500),
    'forced',          p_force
  ))
  RETURNING id INTO v_id;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."whatsapp_ai_enqueue"(p_chat_wid text, p_chat_record_id uuid, p_phone text, p_device_id text, p_trigger_message text, p_force boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."whatsapp_ai_enqueue"(p_chat_wid text, p_chat_record_id uuid, p_phone text, p_device_id text, p_trigger_message text, p_force boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.whatsapp_ai_session_get(p_chat_wid text, p_max_tokens bigint DEFAULT 250000, p_max_age_hours integer DEFAULT 24)
 RETURNS TABLE(session_id text, turns integer, context_tokens bigint, last_used_at timestamp with time zone, reason text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s public.whatsapp_ai_sessions%ROWTYPE;
BEGIN
  SELECT * INTO s FROM public.whatsapp_ai_sessions WHERE chat_wid = p_chat_wid;
  IF NOT FOUND THEN
    RETURN QUERY SELECT NULL::text, 0, 0::bigint, NULL::timestamptz, 'no_session'; RETURN;
  END IF;
  IF s.context_tokens >= p_max_tokens THEN
    RETURN QUERY SELECT NULL::text, s.turns, s.context_tokens, s.last_used_at, 'context_full'; RETURN;
  END IF;
  IF s.last_used_at < now() - make_interval(hours => p_max_age_hours) THEN
    RETURN QUERY SELECT NULL::text, s.turns, s.context_tokens, s.last_used_at, 'stale'; RETURN;
  END IF;
  RETURN QUERY SELECT s.session_id, s.turns, s.context_tokens, s.last_used_at, 'resume';
END $function$;
REVOKE ALL ON FUNCTION public."whatsapp_ai_session_get"(p_chat_wid text, p_max_tokens bigint, p_max_age_hours integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."whatsapp_ai_session_get"(p_chat_wid text, p_max_tokens bigint, p_max_age_hours integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.whatsapp_ai_session_put(p_chat_wid text, p_session_id text, p_tokens bigint, p_is_new boolean DEFAULT false, p_error text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.whatsapp_ai_sessions AS w
        (chat_wid, session_id, turns, context_tokens, last_error)
  VALUES (p_chat_wid, p_session_id, 1, GREATEST(p_tokens, 0), p_error)
  ON CONFLICT (chat_wid) DO UPDATE
     SET session_id     = EXCLUDED.session_id,
         last_used_at   = now(),
         -- A rotation restarts the counters; a resume accumulates.
         turns          = CASE WHEN p_is_new THEN 1 ELSE w.turns + 1 END,
         context_tokens = CASE WHEN p_is_new THEN GREATEST(p_tokens,0)
                               ELSE GREATEST(p_tokens, w.context_tokens) END,
         rotations      = w.rotations + CASE WHEN p_is_new THEN 1 ELSE 0 END,
         started_at     = CASE WHEN p_is_new THEN now() ELSE w.started_at END,
         last_error     = p_error;
END $function$;
REVOKE ALL ON FUNCTION public."whatsapp_ai_session_put"(p_chat_wid text, p_session_id text, p_tokens bigint, p_is_new boolean, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."whatsapp_ai_session_put"(p_chat_wid text, p_session_id text, p_tokens bigint, p_is_new boolean, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.whatsapp_ai_set_chat_mode(p_chat_record_id uuid, p_enabled boolean, p_user_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_data jsonb;
BEGIN
  UPDATE public.records r
     SET data = r.data
              || jsonb_build_object('ai_managed', p_enabled)
              || CASE WHEN p_enabled
                      THEN jsonb_build_object('ai_managed_at', now()::text,
                                              'ai_managed_by', p_user_id)
                      ELSE jsonb_build_object('ai_stopped_at', now()::text) END
   WHERE r.id = p_chat_record_id
     AND r.model_id = (SELECT id FROM public.models WHERE name = 'chats')
  RETURNING r.data INTO v_data;
  IF v_data IS NULL THEN RAISE EXCEPTION 'chat record % not found', p_chat_record_id; END IF;
  RETURN jsonb_build_object('ai_managed', COALESCE((v_data->>'ai_managed')::boolean, false));
END $function$;
REVOKE ALL ON FUNCTION public."whatsapp_ai_set_chat_mode"(p_chat_record_id uuid, p_enabled boolean, p_user_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."whatsapp_ai_set_chat_mode"(p_chat_record_id uuid, p_enabled boolean, p_user_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.whatsapp_ai_set_chat_paused(p_chat_record_id uuid, p_paused boolean, p_user_id uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_wid text;
BEGIN
  UPDATE public.records r
     SET data = CASE WHEN p_paused
                  THEN r.data || jsonb_build_object(
                         'ai_paused', true, 'ai_paused_at', now()::text,
                         'ai_paused_by', p_user_id, 'ai_paused_reason', coalesce(p_reason, 'rep'))
                  ELSE (r.data - 'ai_paused_at' - 'ai_paused_by' - 'ai_paused_reason')
                       || jsonb_build_object('ai_paused', false, 'ai_resumed_at', now()::text)
                END
   WHERE r.id = p_chat_record_id
     AND r.model_id = (SELECT id FROM public.models WHERE name = 'chats')
  RETURNING r.data->>'wid' INTO v_wid;
  IF v_wid IS NULL THEN RAISE EXCEPTION 'chat record % not found', p_chat_record_id; END IF;

  IF p_paused THEN
    UPDATE public.wa_agent_conversations
       SET status = 'handed_off', updated_at = now()
     WHERE chat_wid = v_wid AND status = 'active';
    UPDATE public.wa_agent_turn_jobs
       SET status = 'failed', error = 'paused by rep', finished_at = now()
     WHERE chat_wid = v_wid AND status = 'queued';
  END IF;
  RETURN jsonb_build_object('ai_paused', p_paused, 'chat_wid', v_wid);
END $function$;
REVOKE ALL ON FUNCTION public."whatsapp_ai_set_chat_paused"(p_chat_record_id uuid, p_paused boolean, p_user_id uuid, p_reason text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."whatsapp_ai_set_chat_paused"(p_chat_record_id uuid, p_paused boolean, p_user_id uuid, p_reason text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.whatsapp_ai_should_reply(p_chat_wid text, p_now timestamp with time zone DEFAULT now())
 RETURNS TABLE(should_reply boolean, reason text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  s            public.whatsapp_ai_settings%ROWTYPE;
  v_managed    boolean;
  v_paused     boolean;
  v_local      timestamptz;
  v_hour       int;
  v_dow        int;
  v_in_window  boolean;
  v_ai_count   int;
  v_last_human timestamptz;
BEGIN
  SELECT COALESCE((r.data->>'ai_managed')::boolean, false), COALESCE((r.data->>'ai_paused')::boolean, false)
    INTO v_managed, v_paused
  FROM public.records r
  WHERE r.model_id = (SELECT id FROM public.models WHERE name = 'chats')
    AND r.data->>'wid' = p_chat_wid
  LIMIT 1;
  v_managed := COALESCE(v_managed, false);

  IF COALESCE(v_paused, false) THEN
    RETURN QUERY SELECT false, 'paused_by_rep'; RETURN;
  END IF;

  SELECT * INTO s FROM public.whatsapp_ai_settings WHERE id LIMIT 1;
  IF NOT FOUND OR NOT s.is_enabled THEN
    RETURN QUERY SELECT false, CASE WHEN v_managed THEN 'disabled_globally_despite_takeover' ELSE 'disabled' END;
    RETURN;
  END IF;

  SELECT max(m.date) INTO v_last_human
  FROM public.chat_messages m
  WHERE m.chat_wid = p_chat_wid
    AND m.flow = 'out'
    AND coalesce(m.send_source, '') <> 'ai'
    AND NOT EXISTS (
      SELECT 1 FROM public.whatsapp_ai_replies r
      WHERE r.message_wid = m.id
         OR (r.chat_wid = m.chat_wid
             AND r.body IS NOT NULL AND m.body IS NOT NULL
             AND r.body = m.body
             AND abs(EXTRACT(EPOCH FROM (r.sent_at - m.date))) < 600)
    );
  IF v_last_human IS NOT NULL THEN
    IF s.stop_forever_after_human THEN
      IF NOT v_managed THEN
        RETURN QUERY SELECT false, 'human_active'; RETURN;
      END IF;
    ELSIF v_last_human > p_now - make_interval(hours => s.human_quiet_hours) THEN
      RETURN QUERY SELECT false, 'human_active'; RETURN;
    END IF;
  END IF;

  SELECT count(*) INTO v_ai_count FROM public.whatsapp_ai_replies r WHERE r.chat_wid = p_chat_wid;
  IF v_ai_count >= s.max_replies_per_chat THEN
    RETURN QUERY SELECT false, 'reply_cap_reached'; RETURN;
  END IF;

  IF v_managed THEN
    RETURN QUERY SELECT true, 'chat_ai_managed'; RETURN;
  END IF;

  v_local := p_now AT TIME ZONE s.timezone;
  v_hour  := EXTRACT(HOUR  FROM v_local)::int;
  v_dow   := EXTRACT(ISODOW FROM v_local)::int;
  v_in_window := (v_dow = ANY (s.work_days) AND v_hour >= s.work_start_hour AND v_hour < s.work_end_hour);

  IF s.schedule_mode = 'always' THEN
    RETURN QUERY SELECT true, 'ok'; RETURN;
  ELSIF s.schedule_mode = 'inside_hours' THEN
    IF v_in_window THEN RETURN QUERY SELECT true, 'ok';
    ELSE RETURN QUERY SELECT false, 'outside_agent_hours'; END IF;
    RETURN;
  ELSE
    IF v_in_window THEN RETURN QUERY SELECT false, 'working_hours';
    ELSE RETURN QUERY SELECT true, 'ok'; END IF;
    RETURN;
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public."whatsapp_ai_should_reply"(p_chat_wid text, p_now timestamp with time zone) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."whatsapp_ai_should_reply"(p_chat_wid text, p_now timestamp with time zone) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.whatsapp_inbound_health(p_stale_minutes integer DEFAULT 90)
 RETURNS TABLE(healthy boolean, last_inbound_at timestamp with time zone, minutes_since numeric, last_outbound_at timestamp with time zone, reason text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_in  timestamptz;
  v_out timestamptz;
  v_mins numeric;
BEGIN
  SELECT max(date) INTO v_in  FROM public.chat_messages WHERE flow = 'in';
  SELECT max(date) INTO v_out FROM public.chat_messages WHERE flow = 'out';
  v_mins := CASE WHEN v_in IS NULL THEN NULL
                 ELSE EXTRACT(EPOCH FROM (now() - v_in)) / 60 END;

  -- The telling shape is outbound MOVING while inbound is frozen: that is a
  -- half-dead socket, not a quiet day. A genuinely idle line has both stale.
  IF v_in IS NULL THEN
    RETURN QUERY SELECT false, v_in, v_mins, v_out, 'no inbound messages ever recorded';
  ELSIF v_mins > p_stale_minutes AND v_out IS NOT NULL AND v_out > v_in THEN
    RETURN QUERY SELECT false, v_in, v_mins, v_out,
      format('inbound silent %s min while outbound still flowing — likely half-dead session', round(v_mins));
  ELSIF v_mins > p_stale_minutes * 4 THEN
    RETURN QUERY SELECT false, v_in, v_mins, v_out,
      format('no inbound for %s min', round(v_mins));
  ELSE
    RETURN QUERY SELECT true, v_in, v_mins, v_out, 'ok';
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public."whatsapp_inbound_health"(p_stale_minutes integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."whatsapp_inbound_health"(p_stale_minutes integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.whatsapp_send_budget_remaining(p_device_id text)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH b AS (
    SELECT COALESCE(max_per_minute, 40) AS pm, COALESCE(max_per_hour, 600) AS ph
    FROM public.whatsapp_send_budget WHERE device_id = p_device_id
    UNION ALL SELECT 40, 600
    LIMIT 1
  ),
  used AS (
    SELECT
      count(*) FILTER (WHERE date > now() - interval '1 minute') AS m,
      count(*) FILTER (WHERE date > now() - interval '1 hour')   AS h
    FROM public.chat_messages
    WHERE device_id = p_device_id AND flow = 'out' AND date > now() - interval '1 hour'
  )
  SELECT GREATEST(0, LEAST(b.pm - used.m, b.ph - used.h))::int FROM b, used
$function$;
REVOKE ALL ON FUNCTION public."whatsapp_send_budget_remaining"(p_device_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."whatsapp_send_budget_remaining"(p_device_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.workflow_action_emit_and_create(p_workflow_run_id uuid, p_workflow_id uuid, p_workflow_job_id uuid, p_action_id text, p_source_record_id uuid, p_target_model_id uuid, p_business_key text, p_new_record_id uuid, p_data jsonb, p_created_by uuid, p_depth integer, p_origin_run uuid, p_parent_job uuid)
 RETURNS TABLE(created_record_id uuid, is_new boolean, deduped_by text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_emission uuid;
  v_created  uuid;
BEGIN
  -- 1) FILLED-only dedup (fast path). An unfilled match is NOT a dedup hit.
  IF p_business_key IS NOT NULL THEN
    SELECT e.id, e.created_record_id INTO v_emission, v_created
      FROM public.workflow_action_emissions e
     WHERE e.workflow_id = p_workflow_id
       AND e.action_id   = p_action_id
       AND e.source_record_id IS NOT DISTINCT FROM p_source_record_id
       AND e.target_model_id  IS NOT DISTINCT FROM p_target_model_id
       AND e.business_key = p_business_key
       AND e.created_record_id IS NOT NULL
     LIMIT 1;
    IF FOUND THEN
      RETURN QUERY SELECT v_created, false, 'business_key'::text; RETURN;
    END IF;
  END IF;

  SELECT e.id, e.created_record_id INTO v_emission, v_created
    FROM public.workflow_action_emissions e
   WHERE e.workflow_run_id = p_workflow_run_id
     AND e.action_id       = p_action_id
     AND e.created_record_id IS NOT NULL
   LIMIT 1;
  IF FOUND THEN
    RETURN QUERY SELECT v_created, false, 'same_run'::text; RETURN;
  END IF;

  -- 2) Acquire the lock via INSERT (filled before commit; see step 4).
  v_emission := NULL;
  BEGIN
    INSERT INTO public.workflow_action_emissions
      (workflow_run_id, workflow_id, workflow_job_id, action_id,
       source_record_id, target_model_id, business_key)
    VALUES
      (p_workflow_run_id, p_workflow_id, p_workflow_job_id, p_action_id,
       p_source_record_id, p_target_model_id, p_business_key)
    RETURNING id INTO v_emission;
  EXCEPTION WHEN unique_violation THEN
    v_emission := NULL; v_created := NULL;
    IF p_business_key IS NOT NULL THEN
      SELECT e.id, e.created_record_id INTO v_emission, v_created
        FROM public.workflow_action_emissions e
       WHERE e.workflow_id = p_workflow_id
         AND e.action_id   = p_action_id
         AND e.source_record_id IS NOT DISTINCT FROM p_source_record_id
         AND e.target_model_id  IS NOT DISTINCT FROM p_target_model_id
         AND e.business_key = p_business_key
       LIMIT 1;
    END IF;
    IF v_emission IS NULL THEN
      SELECT e.id, e.created_record_id INTO v_emission, v_created
        FROM public.workflow_action_emissions e
       WHERE e.workflow_run_id = p_workflow_run_id
         AND e.action_id       = p_action_id
       LIMIT 1;
    END IF;

    IF v_emission IS NULL THEN
      RAISE EXCEPTION 'emit_and_create: unique_violation but no conflicting emission found (run=%, action=%)',
        p_workflow_run_id, p_action_id;
    END IF;

    IF v_created IS NOT NULL THEN
      RETURN QUERY SELECT v_created, false, 'filled_race'::text; RETURN;
    END IF;
    -- else: UNFILLED legacy orphan ⇒ reclaim v_emission and fill it in step 4.
  END;

  -- 3) Create the record (same tx as the emission lock above).
  PERFORM public.record_save_workflow(
    p_target_model_id, p_new_record_id, p_data, p_created_by, NULL,
    p_depth, p_origin_run, p_parent_job);

  -- 4) Fill the emission (newly inserted, or the reclaimed orphan).
  UPDATE public.workflow_action_emissions
     SET created_record_id = p_new_record_id,
         workflow_run_id   = p_workflow_run_id,
         workflow_job_id   = p_workflow_job_id
   WHERE id = v_emission;

  RETURN QUERY SELECT p_new_record_id, true, NULL::text;
END $function$;
REVOKE ALL ON FUNCTION public."workflow_action_emit_and_create"(p_workflow_run_id uuid, p_workflow_id uuid, p_workflow_job_id uuid, p_action_id text, p_source_record_id uuid, p_target_model_id uuid, p_business_key text, p_new_record_id uuid, p_data jsonb, p_created_by uuid, p_depth integer, p_origin_run uuid, p_parent_job uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."workflow_action_emit_and_create"(p_workflow_run_id uuid, p_workflow_id uuid, p_workflow_job_id uuid, p_action_id text, p_source_record_id uuid, p_target_model_id uuid, p_business_key text, p_new_record_id uuid, p_data jsonb, p_created_by uuid, p_depth integer, p_origin_run uuid, p_parent_job uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.workflow_action_emit_fill(p_emission_id uuid, p_created_record_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  UPDATE public.workflow_action_emissions SET created_record_id = p_created_record_id WHERE id = p_emission_id;
$function$;
REVOKE ALL ON FUNCTION public."workflow_action_emit_fill"(p_emission_id uuid, p_created_record_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."workflow_action_emit_fill"(p_emission_id uuid, p_created_record_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.workflow_action_emit_reserve(p_workflow_run_id uuid, p_workflow_id uuid, p_workflow_job_id uuid, p_action_id text, p_source_record_id uuid, p_target_model_id uuid, p_business_key text)
 RETURNS TABLE(emission_id uuid, created_record_id uuid, is_new boolean, deduped_by text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_id      uuid;
  v_created uuid;
BEGIN
  IF p_business_key IS NOT NULL THEN
    SELECT e.id, e.created_record_id INTO v_id, v_created
      FROM public.workflow_action_emissions e
     WHERE e.workflow_id = p_workflow_id
       AND e.action_id   = p_action_id
       AND e.source_record_id IS NOT DISTINCT FROM p_source_record_id
       AND e.target_model_id  IS NOT DISTINCT FROM p_target_model_id
       AND e.business_key = p_business_key
     LIMIT 1;
    IF FOUND THEN
      RETURN QUERY SELECT v_id, v_created, false, 'business_key'::text; RETURN;
    END IF;
  END IF;

  SELECT e.id, e.created_record_id INTO v_id, v_created
    FROM public.workflow_action_emissions e
   WHERE e.workflow_run_id = p_workflow_run_id AND e.action_id = p_action_id;
  IF FOUND THEN
    RETURN QUERY SELECT v_id, v_created, false, 'same_run'::text; RETURN;
  END IF;

  BEGIN
    INSERT INTO public.workflow_action_emissions
      (workflow_run_id, workflow_id, workflow_job_id, action_id,
       source_record_id, target_model_id, business_key)
    VALUES
      (p_workflow_run_id, p_workflow_id, p_workflow_job_id, p_action_id,
       p_source_record_id, p_target_model_id, p_business_key)
    RETURNING id INTO v_id;
    RETURN QUERY SELECT v_id, NULL::uuid, true, NULL::text; RETURN;
  EXCEPTION WHEN unique_violation THEN
    IF p_business_key IS NOT NULL THEN
      SELECT e.id, e.created_record_id INTO v_id, v_created
        FROM public.workflow_action_emissions e
       WHERE e.workflow_id = p_workflow_id
         AND e.action_id   = p_action_id
         AND e.source_record_id IS NOT DISTINCT FROM p_source_record_id
         AND e.target_model_id  IS NOT DISTINCT FROM p_target_model_id
         AND e.business_key = p_business_key
       LIMIT 1;
      IF FOUND THEN
        RETURN QUERY SELECT v_id, v_created, false, 'business_key_race'::text; RETURN;
      END IF;
    END IF;
    SELECT e.id, e.created_record_id INTO v_id, v_created
      FROM public.workflow_action_emissions e
     WHERE e.workflow_run_id = p_workflow_run_id AND e.action_id = p_action_id;
    RETURN QUERY SELECT v_id, v_created, false, 'same_run_race'::text; RETURN;
  END;
END $function$;
REVOKE ALL ON FUNCTION public."workflow_action_emit_reserve"(p_workflow_run_id uuid, p_workflow_id uuid, p_workflow_job_id uuid, p_action_id text, p_source_record_id uuid, p_target_model_id uuid, p_business_key text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."workflow_action_emit_reserve"(p_workflow_run_id uuid, p_workflow_id uuid, p_workflow_job_id uuid, p_action_id text, p_source_record_id uuid, p_target_model_id uuid, p_business_key text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.workflow_advance_role_path(p_subject_table text, p_subject_id uuid, p_result text, p_note text DEFAULT NULL::text, p_targets jsonb DEFAULT '[]'::jsonb, p_finish boolean DEFAULT false, p_return_to text DEFAULT NULL::text, p_task_id uuid DEFAULT NULL::uuid, p_event_id uuid DEFAULT NULL::uuid, p_operation text DEFAULT NULL::text, p_request_hash text DEFAULT NULL::text, p_request_snapshot jsonb DEFAULT NULL::jsonb, p_meta_target jsonb DEFAULT NULL::jsonb, p_submission_snapshot jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_task      public.workflow_role_tasks%ROWTYPE;
  v_roles     text[];
  v_steps     jsonb;
  v_version   uuid;
  v_idx       integer;
  v_next      jsonb;
  v_skip      jsonb;
  v_new_id    uuid;
  v_round     integer;
  v_closed_by uuid;
  v_step      jsonb;
  v_missing   text[];
  v_ret_idx   integer;
  v_is_row    boolean;
  v_members   integer;
  v_m         record;
  v_m_missing text[];
  v_paid      boolean := false;
  v_replay    jsonb;
  v_operation text := COALESCE(p_operation, CASE WHEN p_subject_table = 'mos_content_rows' THEN 'row.complete' ELSE 'content.complete' END);
  v_effects   jsonb := '[]'::jsonb;
  v_outcome   jsonb;
  v_caption   text; v_chash text;
  snap        jsonb;
BEGIN
  PERFORM public.mos_ledger_lock();

  IF p_subject_table NOT IN ('mos_content', 'mos_content_rows') THEN
    RAISE EXCEPTION 'MOS:UNSUPPORTED_SUBJECT %', p_subject_table USING ERRCODE = 'feature_not_supported';
  END IF;
  v_is_row := p_subject_table = 'mos_content_rows';
  v_closed_by := public.wassell_app_user_id(auth.uid());

  -- (1) replay, first
  v_replay := public.mos_completion_replay(p_event_id, v_operation, p_task_id, p_request_hash, v_closed_by);
  IF v_replay IS NOT NULL THEN RETURN v_replay; END IF;

  -- (2) the SPECIFIC task when named; the subject's open task otherwise (legacy callers)
  IF p_task_id IS NOT NULL THEN
    SELECT * INTO v_task FROM public.workflow_role_tasks
     WHERE id = p_task_id AND subject_table = p_subject_table AND subject_id = p_subject_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'MOS:TASK_NOT_FOUND' USING ERRCODE = 'no_data_found';
    END IF;
    IF v_task.status <> 'open' THEN
      RAISE EXCEPTION 'MOS:TASK_ALREADY_CLOSED' USING ERRCODE = 'WS409',
        DETAIL = jsonb_build_object('task_id', p_task_id, 'status', v_task.status, 'result', v_task.result)::text;
    END IF;
  ELSE
    SELECT * INTO v_task FROM public.workflow_role_tasks
     WHERE subject_table = p_subject_table AND subject_id = p_subject_id AND status = 'open' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MOS:NO_OPEN_TASK'; END IF;
  END IF;

  v_roles := public.wassell_mos_roles(auth.uid());
  IF NOT (
       'administrator'     = ANY(v_roles)
    OR 'marketing_manager' = ANY(v_roles)
    OR v_task.role_key     = ANY(v_roles)
    OR COALESCE(v_task.assignee_user_id = v_closed_by, false)
  ) THEN
    RAISE EXCEPTION 'MOS:NOT_YOUR_TASK' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_result NOT IN ('submitted','approved','changes_requested') THEN
    RAISE EXCEPTION 'MOS:BAD_RESULT %', p_result;
  END IF;
  IF p_result = 'changes_requested' AND NULLIF(btrim(COALESCE(p_note, '')), '') IS NULL THEN
    RAISE EXCEPTION 'MOS:NOTE_REQUIRED';
  END IF;

  IF v_is_row THEN
    SELECT r.workflow_version_id, v.definition->'metadata'->'steps' INTO v_version, v_steps
      FROM public.mos_content_rows r LEFT JOIN public.workflow_versions v ON v.id = r.workflow_version_id
     WHERE r.id = p_subject_id;
    SELECT count(*) INTO v_members FROM public.mos_content c WHERE c.row_id = p_subject_id;
    IF v_members = 0 THEN
      RAISE EXCEPTION 'MOS:ROW_EMPTY % (no posts belong to this row)', p_subject_id USING ERRCODE = 'invalid_parameter_value';
    END IF;
  ELSE
    SELECT c.workflow_version_id, v.definition->'metadata'->'steps', (c.purpose IN ('paid','both'))
      INTO v_version, v_steps, v_paid
      FROM public.mos_content c LEFT JOIN public.workflow_versions v ON v.id = c.workflow_version_id
     WHERE c.id = p_subject_id;
  END IF;

  SELECT e.elem INTO v_step FROM jsonb_array_elements(COALESCE(v_steps, '[]'::jsonb)) e(elem)
   WHERE e.elem ->> 'key' = v_task.step_key LIMIT 1;

  -- (3) server-enforced requirements, per member
  IF p_result IN ('submitted','approved') AND v_steps IS NOT NULL AND jsonb_typeof(v_steps) = 'array' THEN
    v_missing := ARRAY[]::text[];
    FOR v_m IN
      SELECT c.id, COALESCE(NULLIF(btrim(c.ref), ''), NULLIF(btrim(c.title), ''), c.id::text) AS label
        FROM public.mos_content c
       WHERE (v_is_row AND c.row_id = p_subject_id) OR (NOT v_is_row AND c.id = p_subject_id)
       ORDER BY c.row_order NULLS LAST, c.created_at
    LOOP
      v_m_missing := ARRAY[]::text[];
      SELECT COALESCE(v_m_missing || array_agg(q.k), v_m_missing) INTO v_m_missing
        FROM (SELECT COALESCE(f ->> 'key', f #>> '{}') AS k
                FROM jsonb_array_elements(COALESCE(v_step -> 'required_fields', '[]'::jsonb)) f) q
       WHERE q.k IS NOT NULL
         AND NULLIF(btrim(COALESCE((SELECT c.data ->> q.k FROM public.mos_content c WHERE c.id = v_m.id), '')), '') IS NULL;
      SELECT COALESCE(v_m_missing || array_agg(q.k), v_m_missing) INTO v_m_missing
        FROM (SELECT COALESCE(f ->> 'role', f #>> '{}') AS k
                FROM jsonb_array_elements(COALESCE(v_step -> 'required_files', '[]'::jsonb)) f) q
       WHERE q.k IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.mos_asset_links al
                          WHERE al.content_id = v_m.id AND al.role = q.k AND al.superseded_at IS NULL);
      -- the writer's caption must be CONFIRMED where the step requires the caption
      -- (writing), and — D4 — at the LAUNCH step of a paid creative: the final
      -- approval launches the ad with exactly this caption, so there is nothing
      -- to approve later.
      IF (EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(v_step -> 'required_fields', '[]'::jsonb)) f
                   WHERE COALESCE(f ->> 'key', f #>> '{}') = 'caption')
          OR (p_result = 'approved' AND v_paid AND COALESCE((v_step ->> 'auto_meta_ad')::boolean, false)))
         AND NOT EXISTS (SELECT 1 FROM public.mos_content c
                          WHERE c.id = v_m.id
                            AND NULLIF(btrim(COALESCE(c.data ->> 'caption', '')), '') IS NOT NULL
                            AND c.data ->> 'caption_confirmed_text' IS NOT NULL
                            AND c.data ->> 'caption_confirmed_text' = c.data ->> 'caption') THEN
        v_m_missing := v_m_missing || 'caption_confirmed'::text;
      END IF;
      IF COALESCE(array_length(v_m_missing, 1), 0) > 0 THEN
        IF v_is_row THEN
          SELECT COALESCE(v_missing || array_agg(v_m.label || ' — ' || u.k ORDER BY u.ord), v_missing)
            INTO v_missing FROM unnest(v_m_missing) WITH ORDINALITY AS u(k, ord);
        ELSE
          v_missing := v_missing || v_m_missing;
        END IF;
      END IF;
    END LOOP;
    IF COALESCE(array_length(v_missing, 1), 0) > 0 THEN
      RAISE EXCEPTION 'MOS:REQUIREMENTS_MISSING %', array_to_string(v_missing, ', ')
        USING ERRCODE = 'invalid_parameter_value', DETAIL = to_jsonb(v_missing)::text;
    END IF;
  END IF;

  -- (4) immutable evidence, inside the transition (§5c): only for a FRESH
  -- 'submitted' of the LOCKED round; the reject note on the round being rejected.
  IF p_result = 'submitted' AND p_submission_snapshot IS NOT NULL AND jsonb_typeof(p_submission_snapshot) = 'array' THEN
    FOR snap IN SELECT * FROM jsonb_array_elements(p_submission_snapshot) LOOP
      INSERT INTO public.mos_content_versions (content_id, round, data, scenes, submitted_by_user_id)
      VALUES ((snap ->> 'content_id')::uuid, v_task.round, COALESCE(snap -> 'data', '{}'::jsonb),
              COALESCE(snap -> 'scenes', '[]'::jsonb), v_closed_by)
      ON CONFLICT (content_id, round) DO UPDATE
        SET data = EXCLUDED.data, scenes = EXCLUDED.scenes, submitted_by_user_id = EXCLUDED.submitted_by_user_id;
    END LOOP;
  END IF;
  IF p_result = 'changes_requested' THEN
    UPDATE public.mos_content_versions cv SET rejected_note = p_note
     WHERE cv.round = v_task.round
       AND cv.content_id IN (SELECT c.id FROM public.mos_content c
                              WHERE (v_is_row AND c.row_id = p_subject_id) OR (NOT v_is_row AND c.id = p_subject_id));
  END IF;

  -- (5) the transition
  UPDATE public.workflow_role_tasks
     SET status = 'done', result = p_result, note = p_note,
         revision_targets = COALESCE(p_targets, '[]'::jsonb),
         closed_at = now(), closed_by_user_id = v_closed_by,
         offered_to_user_id = NULL, offered_at = NULL
   WHERE id = v_task.id;

  IF p_result = 'approved' THEN
    INSERT INTO public.mos_content_approvals
      (content_id, step_key, round, approved_by_user_id, approved_at, writing_hash, design_hash, caption_hash, package_hash)
    SELECT c.id, v_task.step_key, v_task.round, v_closed_by, now(),
           public.mos_content_writing_hash(c.id), public.mos_content_design_hash(c.id),
           public.mos_caption_hash(c.data ->> 'caption'), public.mos_content_package_hash(c.id)
      FROM public.mos_content c
     WHERE (v_is_row AND c.row_id = p_subject_id) OR (NOT v_is_row AND c.id = p_subject_id)
    ON CONFLICT (content_id, step_key, round) DO UPDATE
      SET approved_by_user_id = EXCLUDED.approved_by_user_id, approved_at = EXCLUDED.approved_at,
          writing_hash = EXCLUDED.writing_hash, design_hash = EXCLUDED.design_hash,
          caption_hash = EXCLUDED.caption_hash, package_hash = EXCLUDED.package_hash;

    IF COALESCE((v_step ->> 'auto_meta_ad')::boolean, false) THEN
      UPDATE public.mos_content
         SET data = CASE WHEN data ? 'revision' THEN jsonb_set(data, '{revision,closed_at}', to_jsonb(now())) ELSE data END
       WHERE (v_is_row AND row_id = p_subject_id) OR (NOT v_is_row AND id = p_subject_id);

      -- the side-effects manifest (§5e): the approved payload is the writer's
      -- confirmed caption, hashed by the database, snapshotted HERE.
      IF NOT v_is_row THEN
        SELECT c.data ->> 'caption', public.mos_caption_hash(c.data ->> 'caption') INTO v_caption, v_chash
          FROM public.mos_content c WHERE c.id = p_subject_id;
        v_effects := v_effects || jsonb_build_array(jsonb_build_object(
          'kind', 'promote_asset', 'ref', p_subject_id::text, 'status', 'pending', 'attempts', 0));
        IF p_meta_target IS NOT NULL AND p_meta_target ->> 'kind' = 'target' THEN
          v_effects := v_effects || jsonb_build_array(jsonb_build_object(
            'kind', 'meta_ad', 'ref', p_subject_id::text, 'status', 'pending', 'attempts', 0,
            'phase', 'create',
            'job_id', CASE WHEN p_event_id IS NULL THEN NULL ELSE public.mos_meta_job_id(p_event_id) END,
            'target', p_meta_target,
            'approved_caption', jsonb_build_object('text', v_caption, 'hash', v_chash, 'source', 'writer',
                                                   'approved_at', now(), 'approved_by', v_closed_by)));
        END IF;
      END IF;
    END IF;
  END IF;

  -- (6) what opens next
  IF v_steps IS NULL OR jsonb_typeof(v_steps) <> 'array' OR jsonb_array_length(v_steps) = 0
     OR (p_finish AND p_result = 'approved') THEN
    v_next := NULL; v_round := v_task.round;
  ELSE
    SELECT ord - 1 INTO v_idx FROM jsonb_array_elements(v_steps) WITH ORDINALITY AS e(elem, ord)
     WHERE elem->>'key' = v_task.step_key;
    IF p_result = 'changes_requested' THEN
      IF NULLIF(btrim(COALESCE(p_return_to, '')), '') IS NOT NULL THEN
        SELECT ord - 1, elem INTO v_ret_idx, v_next FROM jsonb_array_elements(v_steps) WITH ORDINALITY AS e(elem, ord)
         WHERE elem->>'key' = p_return_to LIMIT 1;
        IF v_next IS NULL THEN
          RAISE EXCEPTION 'MOS:BAD_RETURN_TO % (not a step in this workflow)', p_return_to USING ERRCODE = 'invalid_parameter_value';
        END IF;
        IF v_ret_idx >= COALESCE(v_idx, 0) THEN
          RAISE EXCEPTION 'MOS:BAD_RETURN_TO % (not a prior step)', p_return_to USING ERRCODE = 'invalid_parameter_value';
        END IF;
        IF NOT COALESCE((v_next->>'creates_revision')::boolean, false) THEN
          RAISE EXCEPTION 'MOS:BAD_RETURN_TO % (does not create a revision)', p_return_to USING ERRCODE = 'invalid_parameter_value';
        END IF;
      ELSE
        SELECT elem INTO v_next FROM jsonb_array_elements(v_steps) WITH ORDINALITY AS e(elem, ord)
         WHERE ord - 1 < COALESCE(v_idx, 0) AND COALESCE((elem->>'creates_revision')::boolean, false)
         ORDER BY ord DESC LIMIT 1;
        IF v_next IS NULL THEN v_next := v_steps -> 0; END IF;
      END IF;
      v_round := v_task.round + 1;
    ELSE
      IF v_idx IS NOT NULL AND v_idx < jsonb_array_length(v_steps) - 1 THEN
        v_next := v_steps -> (v_idx + 1);
      ELSE
        v_next := NULL;
      END IF;
      -- (2026-09-29) Honour an OPEN revision's skip list. content_revise has
      -- written `skip_steps` (design, design_writer_review) for a caption-only
      -- revision since 2026-09-14, but nothing read it — so fixing a caption on
      -- an approved post sent it back to the designer. Only a single content
      -- item carries a revision; a row never does. The final approval step is
      -- never in the list, so the chain still ends with a recorded approval.
      IF v_next IS NOT NULL AND NOT v_is_row THEN
        SELECT COALESCE(c.data -> 'revision' -> 'skip_steps', '[]'::jsonb) INTO v_skip
          FROM public.mos_content c
         WHERE c.id = p_subject_id
           AND c.data ? 'revision'
           AND (c.data -> 'revision' ->> 'closed_at') IS NULL;
        WHILE v_next IS NOT NULL
              AND COALESCE(v_skip, '[]'::jsonb) @> jsonb_build_array(v_next ->> 'key') LOOP
          v_idx := v_idx + 1;
          v_next := CASE WHEN v_idx < jsonb_array_length(v_steps) - 1 THEN v_steps -> (v_idx + 1) END;
        END LOOP;
      END IF;
      v_round := v_task.round;
    END IF;
    IF v_next IS NOT NULL THEN
      v_new_id := public.mos_task_open_step(p_subject_table, p_subject_id, v_version, v_next, v_round);
    END IF;
  END IF;

  v_outcome := jsonb_build_object(
    'closed_task_id', v_task.id, 'opened_task_id', v_new_id,
    'next_step_key', CASE WHEN v_next IS NULL THEN NULL ELSE v_next->>'key' END,
    'round', v_round, 'done', v_next IS NULL, 'event_id', p_event_id);

  -- (7) the event, LAST (rollback removes event and transition together)
  IF p_event_id IS NOT NULL THEN
    INSERT INTO public.mos_completion_events
      (event_id, operation, task_id, subject_table, subject_id, actor_user_id, request_hash,
       request_snapshot, outcome, side_effects)
    VALUES (p_event_id, v_operation, v_task.id, p_subject_table, p_subject_id, v_closed_by,
            COALESCE(p_request_hash, ''), COALESCE(p_request_snapshot, '{}'::jsonb), v_outcome, v_effects);
  END IF;

  -- (8) the decider runs for the next holder's role — immediacy without recursion
  IF v_new_id IS NOT NULL THEN
    PERFORM public.mos_refill_request(ARRAY[v_next ->> 'role_key']);
  ELSE
    PERFORM public.mos_refill_request(ARRAY[v_task.role_key]);
  END IF;

  RETURN v_outcome || jsonb_build_object('side_effects', v_effects);
END $function$;
REVOKE ALL ON FUNCTION public."workflow_advance_role_path"(p_subject_table text, p_subject_id uuid, p_result text, p_note text, p_targets jsonb, p_finish boolean, p_return_to text, p_task_id uuid, p_event_id uuid, p_operation text, p_request_hash text, p_request_snapshot jsonb, p_meta_target jsonb, p_submission_snapshot jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."workflow_advance_role_path"(p_subject_table text, p_subject_id uuid, p_result text, p_note text, p_targets jsonb, p_finish boolean, p_return_to text, p_task_id uuid, p_event_id uuid, p_operation text, p_request_hash text, p_request_snapshot jsonb, p_meta_target jsonb, p_submission_snapshot jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.workflow_job_claim_next(p_worker_id text)
 RETURNS TABLE(job_id uuid, model_id uuid, record_id uuid, trigger_event text, previous_data jsonb, new_data jsonb, changed_fields text[], actor_user_id uuid, depth integer, origin_run_id uuid, attempts integer)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  UPDATE public.workflow_jobs
     SET status='processing', locked_by=p_worker_id, locked_at=now(),
         updated_at=now(), attempts=workflow_jobs.attempts+1
   WHERE id = (
     SELECT id FROM public.workflow_jobs
      WHERE status='pending' AND available_at <= now()
      ORDER BY available_at FOR UPDATE SKIP LOCKED LIMIT 1
   )
   RETURNING id, model_id, record_id, trigger_event, previous_data, new_data,
             changed_fields, actor_user_id, depth, origin_run_id, attempts;
$function$;
REVOKE ALL ON FUNCTION public."workflow_job_claim_next"(p_worker_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."workflow_job_claim_next"(p_worker_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.workflow_job_complete(p_job_id uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH updated AS (
    UPDATE public.workflow_jobs
       SET status='completed', completed_at=now(), updated_at=now(), error=NULL
     WHERE id=p_job_id AND status='processing'
    RETURNING 1
  ) SELECT EXISTS (SELECT 1 FROM updated);
$function$;
REVOKE ALL ON FUNCTION public."workflow_job_complete"(p_job_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."workflow_job_complete"(p_job_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.workflow_job_fail(p_job_id uuid, p_error text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_attempts int; v_max int;
BEGIN
  SELECT attempts, max_attempts INTO v_attempts, v_max
    FROM public.workflow_jobs WHERE id=p_job_id AND status='processing';
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_attempts >= v_max THEN
    UPDATE public.workflow_jobs
       SET status='dead', error=p_error, completed_at=now(), updated_at=now(),
           locked_at=NULL, locked_by=NULL
     WHERE id=p_job_id;
  ELSE
    UPDATE public.workflow_jobs
       SET status='pending', error=p_error, updated_at=now(),
           locked_at=NULL, locked_by=NULL,
           available_at=now() + make_interval(secs => 30 * v_attempts)
     WHERE id=p_job_id;
  END IF;
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION public."workflow_job_fail"(p_job_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."workflow_job_fail"(p_job_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.workflow_jobs_watchdog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_count int := 0;
BEGIN
  WITH stale AS (
    SELECT id, attempts, max_attempts FROM public.workflow_jobs
     WHERE status='processing' AND locked_at < now() - interval '10 minutes'
  ), bumped AS (
    UPDATE public.workflow_jobs j
       SET status = CASE WHEN s.attempts >= s.max_attempts THEN 'dead' ELSE 'pending' END,
           locked_at=NULL, locked_by=NULL, available_at=now(),
           error=COALESCE(j.error,'watchdog: worker lease expired (>10m processing)'),
           updated_at=now()
      FROM stale s WHERE j.id=s.id RETURNING 1
  ) SELECT COUNT(*) INTO v_count FROM bumped;
  RETURN v_count;
END $function$;
REVOKE ALL ON FUNCTION public."workflow_jobs_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."workflow_jobs_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.workflow_role_path_start(p_subject_table text, p_subject_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_out jsonb; v_role text;
BEGIN
  PERFORM public.mos_ledger_lock();
  IF auth.uid() IS NOT NULL AND NOT public.wassell_mos_can('write_content') THEN
    RAISE EXCEPTION 'MOS:NOT_ALLOWED' USING ERRCODE = 'insufficient_privilege';
  END IF;
  v_out := public.mos_task_open(p_subject_table, p_subject_id);
  IF (v_out ->> 'opened_task_id') IS NOT NULL THEN
    SELECT role_key INTO v_role FROM public.workflow_role_tasks WHERE id = (v_out ->> 'opened_task_id')::uuid;
    PERFORM public.mos_refill_request(ARRAY[v_role]);
  END IF;
  RETURN v_out;
END $function$;
REVOKE ALL ON FUNCTION public."workflow_role_path_start"(p_subject_table text, p_subject_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."workflow_role_path_start"(p_subject_table text, p_subject_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.workflow_role_task_transfer(p_task_id uuid, p_to_user_id uuid, p_event_id uuid DEFAULT NULL::uuid, p_request_hash text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_task public.workflow_role_tasks%ROWTYPE; v_actor uuid := public.wassell_app_user_id(auth.uid());
        v_replay jsonb; v_out jsonb;
BEGIN
  PERFORM public.mos_ledger_lock();
  IF NOT (public.wassell_mos_can('manage_roles') OR public.wassell_mos_can('assign')) THEN
    RAISE EXCEPTION 'MOS:NOT_ALLOWED' USING ERRCODE = 'insufficient_privilege';
  END IF;
  v_replay := public.mos_completion_replay(p_event_id, 'task.transfer', p_task_id, p_request_hash, v_actor);
  IF v_replay IS NOT NULL THEN RETURN v_replay; END IF;

  SELECT * INTO v_task FROM public.workflow_role_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'MOS:TASK_NOT_FOUND' USING ERRCODE = 'no_data_found'; END IF;
  IF v_task.status <> 'open' THEN RAISE EXCEPTION 'MOS:TASK_NOT_OPEN' USING ERRCODE = 'WS409'; END IF;

  UPDATE public.workflow_role_tasks
     SET assignee_user_id = p_to_user_id,
         assigned_at = COALESCE(assigned_at, now()),
         offered_to_user_id = NULL, offered_at = NULL,
         note = COALESCE(note, '') || E'\ntransferred by ' || COALESCE(v_actor::text, 'system') || ' at ' || now()::text,
         updated_at = now()
   WHERE id = p_task_id;
  -- the booking follows the person: bound → consumed if it was still offered/unassigned
  UPDATE public.mos_task_reservations SET status = 'consumed', updated_at = now()
   WHERE consumed_task_id = p_task_id AND status = 'bound';

  v_out := jsonb_build_object('task_id', p_task_id, 'assignee_user_id', p_to_user_id, 'event_id', p_event_id);
  IF p_event_id IS NOT NULL THEN
    INSERT INTO public.mos_completion_events
      (event_id, operation, task_id, subject_table, subject_id, actor_user_id, request_hash, outcome)
    VALUES (p_event_id, 'task.transfer', p_task_id, v_task.subject_table, v_task.subject_id, v_actor,
            COALESCE(p_request_hash, ''), v_out);
  END IF;
  RETURN v_out;
END $function$;
REVOKE ALL ON FUNCTION public."workflow_role_task_transfer"(p_task_id uuid, p_to_user_id uuid, p_event_id uuid, p_request_hash text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."workflow_role_task_transfer"(p_task_id uuid, p_to_user_id uuid, p_event_id uuid, p_request_hash text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.workflows_tg_write_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_def     jsonb;
  v_old_def jsonb;
BEGIN
  v_def := jsonb_build_object(
    'label_ar',         NEW.label_ar,
    'label_en',         NEW.label_en,
    'kind',             NEW.kind,
    'trigger_model_id', NEW.trigger_model_id,
    'trigger_event',    NEW.trigger_event,
    'conditions',       NEW.conditions,
    'actions',          NEW.actions,
    'branches',         NEW.branches,
    'metadata',         NEW.metadata);

  IF TG_OP = 'UPDATE' THEN
    v_old_def := jsonb_build_object(
      'label_ar',         OLD.label_ar,
      'label_en',         OLD.label_en,
      'kind',             OLD.kind,
      'trigger_model_id', OLD.trigger_model_id,
      'trigger_event',    OLD.trigger_event,
      'conditions',       OLD.conditions,
      'actions',          OLD.actions,
      'branches',         OLD.branches,
      'metadata',         OLD.metadata);
    IF v_def IS NOT DISTINCT FROM v_old_def THEN
      RETURN NULL;
    END IF;
  END IF;

  INSERT INTO public.workflow_versions
    (workflow_id, version_no, definition, created_by_user_id)
  SELECT NEW.id,
         COALESCE(MAX(v.version_no), 0) + 1,
         v_def,
         public.wassell_app_user_id(auth.uid())
    FROM public.workflow_versions v
   WHERE v.workflow_id = NEW.id;

  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public."workflows_tg_write_version"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."workflows_tg_write_version"() SET search_path TO pg_catalog, public, extensions, pg_temp;

-- ---- deferred column defaults (reference user functions) ----
ALTER TABLE public."mkt_internal_campaigns" ALTER COLUMN "code" SET DEFAULT mkt_next_campaign_code();

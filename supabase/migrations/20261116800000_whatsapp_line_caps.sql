-- Wassel-line limits from Wassel HQ (Sales V1 S3; docs/whatsapp/line-orders.md "Limits from Wassel HQ").
--
-- Wassel HQ sets each limit once for every client, with an override per client and per number. The line service
-- pushes this company's effective values over the signed line-service callback (action `line_caps`); the
-- callback stores them here through app_whatsapp_line_caps_apply (service role only). The company-wide values stay
-- in app_whatsapp_line_service_settings (where they already were), and one row per number that differs sits in
-- app_whatsapp_line_caps. A send gate asks app_private.wa_line_caps(session): the number's row, else the
-- company's. Until the first push the owner-approved defaults apply, as before.
--
-- Backward compatible: new columns have defaults, the replaced functions keep their signatures and grants, and
-- the project-send limit stays 30 an hour until HQ says otherwise.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.app_whatsapp_line_service_settings
  ADD COLUMN IF NOT EXISTS project_sends_per_hour integer NOT NULL DEFAULT 30 CHECK (project_sends_per_hour BETWEEN 0 AND 500),
  ADD COLUMN IF NOT EXISTS caps_version bigint NOT NULL DEFAULT 0 CHECK (caps_version >= 0),
  ADD COLUMN IF NOT EXISTS caps_updated_at timestamptz;

CREATE TABLE IF NOT EXISTS public.app_whatsapp_line_caps (
  phone_e164 text PRIMARY KEY CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  new_contact_daily_cap integer NOT NULL CHECK (new_contact_daily_cap BETWEEN 0 AND 1000),
  gentle_period_days integer NOT NULL CHECK (gentle_period_days BETWEEN 0 AND 90),
  gentle_new_contact_daily_cap integer NOT NULL CHECK (gentle_new_contact_daily_cap BETWEEN 0 AND 1000),
  project_sends_per_hour integer NOT NULL CHECK (project_sends_per_hour BETWEEN 0 AND 500),
  included_proxy_gb numeric NOT NULL CHECK (included_proxy_gb BETWEEN 0 AND 10000),
  grace_days integer NOT NULL CHECK (grace_days BETWEEN 0 AND 60),
  version bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_whatsapp_line_caps ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_line_caps FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_whatsapp_line_caps TO service_role;

-- One set of limits, checked: every limit present, a whole number (proxy GB to two decimals), inside its bounds.
CREATE OR REPLACE FUNCTION app_private.wa_line_caps_valid(p jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE v_name text; v_max numeric; v_value numeric;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RETURN false; END IF;
  FOREACH v_name IN ARRAY ARRAY['new_contact_daily_cap', 'gentle_period_days', 'gentle_new_contact_daily_cap',
                               'project_sends_per_hour', 'included_proxy_gb', 'grace_days'] LOOP
    IF jsonb_typeof(p -> v_name) IS DISTINCT FROM 'number' THEN RETURN false; END IF;
    v_value := (p ->> v_name)::numeric;
    v_max := CASE v_name WHEN 'gentle_period_days' THEN 90 WHEN 'project_sends_per_hour' THEN 500
      WHEN 'included_proxy_gb' THEN 10000 WHEN 'grace_days' THEN 60 ELSE 1000 END;
    IF v_value < 0 OR v_value > v_max THEN RETURN false; END IF;
    IF v_name = 'included_proxy_gb' AND v_value <> round(v_value, 2) THEN RETURN false; END IF;
    IF v_name <> 'included_proxy_gb' AND v_value <> trunc(v_value) THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
END $$;

-- Service role only (the signed line-service callback): store a newer version of this company's limits.
-- An older or repeated version changes nothing and answers applied=false, so retries and reordering are safe.
CREATE OR REPLACE FUNCTION public.app_whatsapp_line_caps_apply(p_version bigint, p_caps jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_settings public.app_whatsapp_line_service_settings; v_client jsonb; v_row jsonb; v_phone text; v_count integer := 0;
BEGIN
  IF p_version IS NULL OR p_version < 1 THEN RAISE EXCEPTION 'invalid_caps_version' USING ERRCODE = 'WS422'; END IF;
  IF p_caps IS NULL OR jsonb_typeof(p_caps) <> 'object' OR jsonb_typeof(p_caps -> 'numbers') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid_caps' USING ERRCODE = 'WS422';
  END IF;
  v_client := p_caps -> 'client';
  IF NOT app_private.wa_line_caps_valid(v_client) THEN RAISE EXCEPTION 'invalid_caps' USING ERRCODE = 'WS422'; END IF;
  FOR v_row IN SELECT value FROM jsonb_array_elements(p_caps -> 'numbers') LOOP
    IF coalesce(v_row ->> 'phone_e164', '') !~ '^\+[1-9][0-9]{7,14}$' OR NOT app_private.wa_line_caps_valid(v_row -> 'caps') THEN
      RAISE EXCEPTION 'invalid_caps' USING ERRCODE = 'WS422';
    END IF;
  END LOOP;
  SELECT * INTO v_settings FROM public.app_whatsapp_line_service_settings WHERE id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'line_service_settings_missing' USING ERRCODE = 'WS404'; END IF;
  IF p_version <= v_settings.caps_version THEN
    RETURN jsonb_build_object('applied', false, 'version', v_settings.caps_version);
  END IF;
  UPDATE public.app_whatsapp_line_service_settings SET
    new_contact_daily_cap = (v_client ->> 'new_contact_daily_cap')::integer,
    gentle_period_days = (v_client ->> 'gentle_period_days')::integer,
    gentle_new_contact_daily_cap = (v_client ->> 'gentle_new_contact_daily_cap')::integer,
    project_sends_per_hour = (v_client ->> 'project_sends_per_hour')::integer,
    included_proxy_gb = (v_client ->> 'included_proxy_gb')::numeric,
    grace_days = (v_client ->> 'grace_days')::integer,
    caps_version = p_version, caps_updated_at = now(), updated_at = now()
  WHERE id;
  DELETE FROM public.app_whatsapp_line_caps;
  FOR v_row IN SELECT value FROM jsonb_array_elements(p_caps -> 'numbers') LOOP
    v_phone := v_row ->> 'phone_e164';
    INSERT INTO public.app_whatsapp_line_caps(phone_e164, new_contact_daily_cap, gentle_period_days, gentle_new_contact_daily_cap,
      project_sends_per_hour, included_proxy_gb, grace_days, version)
    VALUES (v_phone, (v_row #>> '{caps,new_contact_daily_cap}')::integer, (v_row #>> '{caps,gentle_period_days}')::integer,
      (v_row #>> '{caps,gentle_new_contact_daily_cap}')::integer, (v_row #>> '{caps,project_sends_per_hour}')::integer,
      (v_row #>> '{caps,included_proxy_gb}')::numeric, (v_row #>> '{caps,grace_days}')::integer, p_version)
    ON CONFLICT (phone_e164) DO UPDATE SET new_contact_daily_cap = excluded.new_contact_daily_cap,
      gentle_period_days = excluded.gentle_period_days, gentle_new_contact_daily_cap = excluded.gentle_new_contact_daily_cap,
      project_sends_per_hour = excluded.project_sends_per_hour, included_proxy_gb = excluded.included_proxy_gb,
      grace_days = excluded.grace_days, version = excluded.version, updated_at = now();
    v_count := v_count + 1;
  END LOOP;
  RETURN jsonb_build_object('applied', true, 'version', p_version, 'numbers', v_count);
END $$;

-- The limits that apply to one line: its number's row, else the company's values.
CREATE OR REPLACE FUNCTION app_private.wa_line_caps(p_session text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_phone text; v_caps jsonb;
BEGIN
  SELECT '+' || regexp_replace(coalesce(nullif(c.paired_phone, ''), c.expected_phone, ''), '\D', '', 'g') INTO v_phone
    FROM public.app_whatsapp_connections c WHERE c.session_name = p_session;
  IF v_phone IS NOT NULL AND v_phone <> '+' THEN
    SELECT to_jsonb(l) - 'phone_e164' - 'version' - 'updated_at' || jsonb_build_object('source', 'number')
      INTO v_caps FROM public.app_whatsapp_line_caps l WHERE l.phone_e164 = v_phone;
    IF v_caps IS NOT NULL THEN RETURN v_caps; END IF;
  END IF;
  SELECT jsonb_build_object('new_contact_daily_cap', s.new_contact_daily_cap, 'gentle_period_days', s.gentle_period_days,
      'gentle_new_contact_daily_cap', s.gentle_new_contact_daily_cap, 'project_sends_per_hour', s.project_sends_per_hour,
      'included_proxy_gb', s.included_proxy_gb, 'grace_days', s.grace_days, 'source', 'company')
    INTO v_caps FROM public.app_whatsapp_line_service_settings s WHERE s.id;
  RETURN v_caps;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_line_caps(text), app_private.wa_line_caps_valid(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_whatsapp_line_caps_apply(bigint, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_line_caps_apply(bigint, jsonb) TO service_role;

-- 20261112700500's body, reading the line's own limits instead of the company row.
CREATE OR REPLACE FUNCTION app_private.wa_agent_new_contact_cap(p_session text, p_chat text, p_at timestamptz) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_settings jsonb; v_cap integer; v_gentle integer; v_days integer; v_live timestamptz;
BEGIN
  IF to_regclass('public.app_whatsapp_line_service_settings') IS NULL
     OR to_regclass('public.app_whatsapp_line_orders') IS NULL THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.device_id = p_session AND m.chat_wid = p_chat AND m.flow = 'in') THEN RETURN false; END IF;
  v_settings := app_private.wa_line_caps(p_session);
  IF v_settings IS NULL THEN RETURN false; END IF;
  v_cap := (v_settings ->> 'new_contact_daily_cap')::integer;
  v_gentle := (v_settings ->> 'gentle_new_contact_daily_cap')::integer;
  v_days := coalesce((v_settings ->> 'gentle_period_days')::integer, 0);
  SELECT o.updated_at INTO v_live FROM public.app_whatsapp_line_orders o
   WHERE o.connection_session = p_session AND o.state = 'live' ORDER BY o.updated_at DESC LIMIT 1;
  IF v_live IS NOT NULL AND p_at < v_live + make_interval(days => v_days) THEN v_cap := v_gentle; END IF;
  IF v_cap IS NULL THEN RETURN false; END IF;
  RETURN (SELECT count(DISTINCT h.chat_wid) FROM public.chat_messages h
    WHERE h.device_id = p_session AND h.chat_wid <> p_chat AND h.flow = 'out'
      AND h.date >= ((p_at AT TIME ZONE app_private.ws_tz(app_private.workspace_of_kind('sales')))::date::timestamp AT TIME ZONE app_private.ws_tz(app_private.workspace_of_kind('sales')))
      AND h.date < (((p_at AT TIME ZONE app_private.ws_tz(app_private.workspace_of_kind('sales')))::date + 1)::timestamp AT TIME ZONE app_private.ws_tz(app_private.workspace_of_kind('sales')))
      AND coalesce(h.ack, '') <> 'failed'
      AND coalesce(h.kind, '') NOT IN ('reaction', 'revoked', 'notification', 'call_log', 'protocol')
      AND NOT EXISTS (SELECT 1 FROM public.chat_messages i WHERE i.device_id = h.device_id AND i.chat_wid = h.chat_wid AND i.flow = 'in' AND i.date <= h.date)
  ) >= v_cap;
END $$;

-- 20261112700000's list, plus each order's own limits (the screen shows them for the selected line).
CREATE OR REPLACE FUNCTION public.app_whatsapp_line_orders_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_settings public.app_whatsapp_line_service_settings;
BEGIN
  IF app_private.can('technical', 'whatsapp.lines.order') = 'none'
     AND app_private.can('technical', 'whatsapp.lines.cancel') = 'none'
     AND app_private.can('technical', 'whatsapp.usage.view') = 'none' THEN
    RAISE EXCEPTION 'Permission required: WhatsApp line orders' USING ERRCODE = 'WS403';
  END IF;
  SELECT * INTO v_settings FROM public.app_whatsapp_line_service_settings WHERE id;
  RETURN jsonb_build_object(
    'orders', coalesce((SELECT jsonb_agg(to_jsonb(o) ORDER BY o.created_at DESC) FROM public.app_whatsapp_line_orders o), '[]'::jsonb),
    'settings', to_jsonb(v_settings),
    'line_caps', coalesce((SELECT jsonb_object_agg(l.phone_e164, to_jsonb(l) - 'phone_e164' - 'version' - 'updated_at')
      FROM public.app_whatsapp_line_caps l
      WHERE EXISTS (SELECT 1 FROM public.app_whatsapp_line_orders o WHERE o.phone_e164 = l.phone_e164)), '{}'::jsonb),
    'wassel_module_on', app_private.wa_line_module_on('whatsapp_line'),
    'prices', jsonb_build_object(
      'whatsapp_line_unofficial', app_private.wa_wallet_price('whatsapp_line_unofficial'),
      'whatsapp_line_official', app_private.wa_wallet_price('whatsapp_line_official')
    )
  );
END $$;

-- 20261013233000's project send, with the hourly limit from the line's limits. Replaced only where it exists.
DO $do$
BEGIN
  IF to_regprocedure('public.app_project_send_prepare(uuid,uuid,uuid,uuid,text,text,uuid[],text)') IS NOT NULL THEN
    EXECUTE $f$
CREATE OR REPLACE FUNCTION public.app_project_send_prepare(p_user uuid, p_client uuid, p_task uuid, p_project uuid, p_lang text, p_body text, p_file_ids uuid[], p_reference text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); line public.app_whatsapp_connections; prior public.app_project_sends;
  c jsonb; v_phone text; pm public.app_project_messages; v_body text; files jsonb; sid uuid; t jsonb; scope text; v_hourly integer;
BEGIN
  SELECT * INTO prior FROM public.app_project_sends WHERE reference = p_reference;
  IF prior.id IS NOT NULL THEN
    IF prior.sent_by <> p_user THEN RAISE EXCEPTION 'reference_in_use'; END IF;
    RETURN jsonb_build_object('replay', true, 'send', to_jsonb(prior));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u JOIN public.app_workspace_members m ON m.user_id = u.id AND m.workspace_id = ws AND m.status = 'active'
                  WHERE u.id = p_user AND u.is_active) THEN RAISE EXCEPTION 'Sales workspace access required' USING ERRCODE = '42501'; END IF;
  line := app_private.sales_line_of(p_user);
  IF line.session_name IS NULL THEN RAISE EXCEPTION 'No WhatsApp line is linked to you' USING ERRCODE = 'P0001'; END IF;
  IF NOT app_private.sales_line_ready(line) THEN RAISE EXCEPTION 'Your WhatsApp line is not linked yet' USING ERRCODE = 'P0001'; END IF;
  -- Projects a line may send per hour: the line's limit from Wassel HQ (number, then client, then global).
  v_hourly := coalesce((app_private.wa_line_caps(line.session_name) ->> 'project_sends_per_hour')::integer, 30);
  IF (SELECT count(*) FROM public.app_project_sends s WHERE s.session_name = line.session_name AND s.created_at > now() - interval '1 hour') >= v_hourly THEN
    RAISE EXCEPTION 'Your line sent % projects in the last hour; wait before sending more', v_hourly USING ERRCODE = 'P0001'; END IF;
  IF p_client IS NULL THEN
    -- A missed call from a number that is not a client yet: its task, its caller.
    SELECT r.data INTO t FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_task AND m.name = 'followups';
    IF t IS NULL OR app_private.sales_id(t->'followup_type') IS DISTINCT FROM 'register_call_result'
       OR nullif(app_private.sales_id(t->'client_id'), '') IS NOT NULL THEN RAISE EXCEPTION 'Unknown client'; END IF;
    -- The caller's own task, or anyone who sees every follow-up.
    scope := app_private.user_scope(ws, p_user, 'followups.view');
    IF scope IS DISTINCT FROM 'all' AND app_private.sales_id(t->'sales_rep') IS DISTINCT FROM p_user::text THEN
      RAISE EXCEPTION 'Sales record access denied' USING ERRCODE = '42501'; END IF;
    v_phone := public.ksa_phone_canon(coalesce(t->>'caller_phone', t->>'client_phone'));
    IF v_phone IS NULL OR v_phone !~ '^[1-9][0-9]{7,14}$' THEN RAISE EXCEPTION 'The client has no valid phone number'; END IF;
  ELSE
    SELECT r.data INTO c FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_client AND m.name = 'clients';
    IF c IS NULL THEN RAISE EXCEPTION 'Unknown client'; END IF;
    v_phone := public.ksa_phone_canon(c->>'phone_number');
    IF v_phone IS NULL OR v_phone !~ '^[1-9][0-9]{7,14}$' THEN RAISE EXCEPTION 'The client has no valid phone number'; END IF;
    IF p_task IS NOT NULL THEN
      SELECT r.data INTO t FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_task AND m.name = 'followups';
      IF t IS NULL OR app_private.sales_id(t->'client_id') IS DISTINCT FROM p_client::text THEN RAISE EXCEPTION 'The task does not belong to this client'; END IF;
    END IF;
  END IF;
  IF p_lang NOT IN ('ar','en') THEN RAISE EXCEPTION 'Choose Arabic or English'; END IF;
  SELECT * INTO pm FROM public.app_project_messages WHERE project_id = p_project;
  v_body := btrim(coalesce(nullif(btrim(coalesce(p_body,'')),''), CASE p_lang WHEN 'ar' THEN pm.body_ar ELSE pm.body_en END, ''));
  IF v_body = '' THEN RAISE EXCEPTION 'This project has no message in this language yet' USING ERRCODE = 'P0001'; END IF;
  IF char_length(v_body) > 4000 THEN RAISE EXCEPTION 'The message is too long'; END IF;
  IF cardinality(coalesce(p_file_ids, '{}')) > 6 THEN RAISE EXCEPTION 'At most 6 files'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'mime', f.mime, 'bucket', f.bucket, 'path', f.path) ORDER BY o.ord), '[]'::jsonb)
    INTO files FROM unnest(coalesce(p_file_ids, '{}')) WITH ORDINALITY o(fid, ord) JOIN app_private.project_sendable_files(p_project) f ON f.id = o.fid;
  IF jsonb_array_length(files) <> cardinality(coalesce(p_file_ids, '{}')) THEN RAISE EXCEPTION 'A selected file cannot be sent to customers'; END IF;
  INSERT INTO public.app_project_sends(reference, workspace_id, sent_by, session_name, client_id, task_id, project_id, lang, customer_phone, body, file_ids)
  VALUES (p_reference, ws, p_user, line.session_name, p_client, p_task, p_project, p_lang, v_phone, v_body, coalesce(p_file_ids, '{}'))
  RETURNING id INTO sid;
  RETURN jsonb_build_object('replay', false, 'send_id', sid, 'session', line.session_name, 'phone', '+' || v_phone, 'body', v_body, 'files', files);
END $function$;

$f$;
  END IF;
END $do$;

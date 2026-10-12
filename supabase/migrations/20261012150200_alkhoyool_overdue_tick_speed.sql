-- The minute ops tick grew from ~1 s to 25-40 s as overdue tasks accumulated:
-- sales_overdue_tick re-notifies every overdue task each minute and relies on
-- dedupe keys, but lz_notify computed ws_ops() (~100 ms, a pg_timezone_names
-- scan) before reaching the dedupe check. The tick holds the sales advisory
-- lock for its whole transaction, so Maqsam auto-import timed out every minute
-- and calls (and their tasks) stopped arriving.

CREATE OR REPLACE FUNCTION alkhoyool_private.ops_settings_normalize(p_ws uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  tz text := coalesce(nullif(p->>'timezone',''), 'Asia/Riyadh');
  t jsonb := coalesce(p->'targets', '{}'::jsonb);
  e jsonb := coalesce(p->'escalation', '{}'::jsonb);
  o jsonb := coalesce(p->'outside_hours', '{}'::jsonb);
  stored jsonb := coalesce((SELECT w.settings FROM public.alk_workspaces w WHERE w.id = p_ws), '{}'::jsonb);
  h jsonb; cap jsonb; q jsonb; dg jsonb;
  k text; v numeric; out_t jsonb := '{}'::jsonb; out_e jsonb; out_o jsonb; out_h jsonb; out_c jsonb; out_q jsonb; out_d jsonb;
  realtime jsonb; cov jsonb; since timestamptz; mode text; roles jsonb;
  limits jsonb := '{"message_response_minutes":[1,240,5],"first_call_minutes":[1,240,5],"missed_call_callback_minutes":[1,240,5],
    "inbound_answer_rate_pct":[1,100,95],"backlog_due_after_opening_minutes":[0,240,5]}'::jsonb;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RAISE EXCEPTION 'Operating settings must be an object'; END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF k NOT IN ('timezone','targets','escalation','outside_hours','health','capture','quality','digest') THEN RAISE EXCEPTION 'Unknown operating setting %', k; END IF;
  END LOOP;
  h := coalesce(p->'health', stored->'health', '{}'::jsonb);
  cap := coalesce(p->'capture', stored->'capture', '{}'::jsonb);
  q := coalesce(p->'quality', stored->'quality', '{}'::jsonb);
  dg := coalesce(p->'digest', stored->'digest', '{}'::jsonb);
  -- pg_timezone_names reads the timezone files from disk (~100 ms per call), and
  -- ws_ops() runs this on every escalation notice. AT TIME ZONE checks the name
  -- against the loaded zone data instead.
  BEGIN
    PERFORM now() AT TIME ZONE tz;
  EXCEPTION WHEN invalid_parameter_value THEN
    RAISE EXCEPTION 'Unknown timezone %', tz;
  END;

  FOR k IN SELECT jsonb_object_keys(t) LOOP
    IF k <> 'call_answer_coverages' AND NOT limits ? k THEN RAISE EXCEPTION 'Unknown target %', k; END IF;
  END LOOP;
  FOR k IN SELECT jsonb_object_keys(limits) LOOP
    v := coalesce((t->>k)::numeric, (limits->k->>2)::numeric);
    IF v < (limits->k->>0)::numeric OR v > (limits->k->>1)::numeric OR v <> round(v) THEN
      RAISE EXCEPTION 'Target % must be a whole number between % and %', k, limits->k->>0, limits->k->>1;
    END IF;
    out_t := out_t || jsonb_build_object(k, v::int);
  END LOOP;
  cov := coalesce(t->'call_answer_coverages', '["customer_service","sales"]'::jsonb);
  IF jsonb_typeof(cov) <> 'array' OR jsonb_array_length(cov) = 0
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(cov) c WHERE c NOT IN ('customer_service','sales')) THEN
    RAISE EXCEPTION 'Call answer coverages must list customer_service and/or sales';
  END IF;
  out_t := out_t || jsonb_build_object('call_answer_coverages', (SELECT jsonb_agg(DISTINCT c) FROM jsonb_array_elements_text(cov) c));

  FOR k IN SELECT jsonb_object_keys(e) LOOP
    IF k NOT IN ('warn_backup_before_minutes','supervisor_role','supervisor_user_id','realtime_for','digest_every_minutes','mode') THEN RAISE EXCEPTION 'Unknown escalation setting %', k; END IF;
  END LOOP;
  v := coalesce((e->>'warn_backup_before_minutes')::numeric, 2);
  IF v < 0 OR v > 60 OR v <> round(v) THEN RAISE EXCEPTION 'Warning time must be 0–60 minutes'; END IF;
  out_e := jsonb_build_object('warn_backup_before_minutes', v::int);
  v := coalesce((e->>'digest_every_minutes')::numeric, 120);
  IF v < 15 OR v > 1440 OR v <> round(v) THEN RAISE EXCEPTION 'Digest interval must be 15–1440 minutes'; END IF;
  out_e := out_e || jsonb_build_object('digest_every_minutes', v::int);
  k := nullif(e->>'supervisor_role','');
  IF k IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.alk_workspace_roles r WHERE r.workspace_id = p_ws AND r.key = k) THEN RAISE EXCEPTION 'Unknown supervisor role %', k; END IF;
  out_e := out_e || jsonb_build_object('supervisor_role', coalesce(k, 'manager'));
  IF nullif(e->>'supervisor_user_id','') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM alkhoyool_private.user_role_ids(p_ws, (e->>'supervisor_user_id')::uuid)) THEN
      RAISE EXCEPTION 'The supervisor must be an active member of this workspace';
    END IF;
    out_e := out_e || jsonb_build_object('supervisor_user_id', e->>'supervisor_user_id');
  END IF;
  realtime := coalesce(e->'realtime_for', '["new_lead","active_customer"]'::jsonb);
  IF jsonb_typeof(realtime) <> 'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(realtime) x WHERE x NOT IN ('new_lead','active_customer','all')) THEN
    RAISE EXCEPTION 'Real-time alerts must list new_lead, active_customer or all';
  END IF;
  out_e := out_e || jsonb_build_object('realtime_for', coalesce((SELECT jsonb_agg(DISTINCT x) FROM jsonb_array_elements_text(realtime) x), '[]'::jsonb));
  -- Go-live switch: escalations are only logged until the owner chooses live.
  mode := coalesce(nullif(e->>'mode',''), nullif(stored->'escalation'->>'mode',''), 'log_only');
  IF mode NOT IN ('log_only','live') THEN RAISE EXCEPTION 'Escalation mode must be log_only or live'; END IF;
  out_e := out_e || jsonb_build_object('mode', mode);

  FOR k IN SELECT jsonb_object_keys(o) LOOP
    IF k NOT IN ('ack_enabled','ack_template','call_callback_after_opening_minutes') THEN RAISE EXCEPTION 'Unknown outside-hours setting %', k; END IF;
  END LOOP;
  IF o ? 'ack_enabled' AND jsonb_typeof(o->'ack_enabled') <> 'boolean' THEN RAISE EXCEPTION 'ack_enabled must be true or false'; END IF;
  IF coalesce(o->>'ack_template','outside_hours_ack') !~ '^[a-z0-9_]{1,80}$' THEN RAISE EXCEPTION 'The acknowledgement template must be a short key (a-z, 0-9, _)'; END IF;
  v := coalesce((o->>'call_callback_after_opening_minutes')::numeric, 15);
  IF v < 0 OR v > 240 OR v <> round(v) THEN RAISE EXCEPTION 'Outside-hours callback must be 0–240 minutes after opening'; END IF;
  out_o := jsonb_build_object('ack_enabled', coalesce((o->>'ack_enabled')::boolean, false), 'ack_template', coalesce(o->>'ack_template','outside_hours_ack'),
    'call_callback_after_opening_minutes', v::int);

  IF jsonb_typeof(h) <> 'object' THEN RAISE EXCEPTION 'Health settings must be an object'; END IF;
  FOR k IN SELECT jsonb_object_keys(h) LOOP
    IF k NOT IN ('stale_minutes') THEN RAISE EXCEPTION 'Unknown health setting %', k; END IF;
  END LOOP;
  v := coalesce((h->>'stale_minutes')::numeric, 10);
  IF v < 1 OR v > 1440 OR v <> round(v) THEN RAISE EXCEPTION 'A connection is stale after 1–1440 minutes'; END IF;
  out_h := jsonb_build_object('stale_minutes', v::int);

  IF jsonb_typeof(cap) <> 'object' THEN RAISE EXCEPTION 'Capture settings must be an object'; END IF;
  FOR k IN SELECT jsonb_object_keys(cap) LOOP
    IF k NOT IN ('enabled','since') THEN RAISE EXCEPTION 'Unknown capture setting %', k; END IF;
  END LOOP;
  IF cap ? 'enabled' AND jsonb_typeof(cap->'enabled') <> 'boolean' THEN RAISE EXCEPTION 'capture.enabled must be true or false'; END IF;
  since := nullif(cap->>'since','')::timestamptz;
  IF coalesce((cap->>'enabled')::boolean, false) AND since IS NULL THEN since := now(); END IF;
  out_c := jsonb_build_object('enabled', coalesce((cap->>'enabled')::boolean, false), 'since', since);

  -- Weekly quality reviews: who is reviewed, how many calls and conversations
  -- are sampled, on which weekday (0 = Sunday … 6 = Saturday).
  IF jsonb_typeof(q) <> 'object' THEN RAISE EXCEPTION 'Quality settings must be an object'; END IF;
  FOR k IN SELECT jsonb_object_keys(q) LOOP
    IF k NOT IN ('enabled','calls_per_week','conversations_per_week','roles','weekday') THEN RAISE EXCEPTION 'Unknown quality setting %', k; END IF;
  END LOOP;
  IF q ? 'enabled' AND jsonb_typeof(q->'enabled') <> 'boolean' THEN RAISE EXCEPTION 'quality.enabled must be true or false'; END IF;
  out_q := jsonb_build_object('enabled', coalesce((q->>'enabled')::boolean, true));
  FOREACH k IN ARRAY ARRAY['calls_per_week','conversations_per_week'] LOOP
    v := coalesce((q->>k)::numeric, 3);
    IF v < 0 OR v > 20 OR v <> round(v) THEN RAISE EXCEPTION 'Quality % must be a whole number between 0 and 20', replace(k, '_', ' '); END IF;
    out_q := out_q || jsonb_build_object(k, v::int);
  END LOOP;
  v := coalesce((q->>'weekday')::numeric, 4);
  IF v < 0 OR v > 6 OR v <> round(v) THEN RAISE EXCEPTION 'The quality review weekday must be 0 (Sunday) to 6 (Saturday)'; END IF;
  out_q := out_q || jsonb_build_object('weekday', v::int);
  IF q ? 'roles' THEN
    roles := q->'roles';
    IF jsonb_typeof(roles) <> 'array' THEN RAISE EXCEPTION 'Quality roles must be a list of role keys'; END IF;
    FOR k IN SELECT jsonb_array_elements_text(roles) LOOP
      IF NOT EXISTS (SELECT 1 FROM public.alk_workspace_roles r WHERE r.workspace_id = p_ws AND r.key = k) THEN RAISE EXCEPTION 'Unknown quality role %', k; END IF;
    END LOOP;
  ELSE
    roles := coalesce((SELECT jsonb_agg(r.key ORDER BY r.key) FROM public.alk_workspace_roles r WHERE r.workspace_id = p_ws AND r.key IN ('customer_service','agent')), '[]'::jsonb);
  END IF;
  out_q := out_q || jsonb_build_object('roles', coalesce((SELECT jsonb_agg(DISTINCT x) FROM jsonb_array_elements_text(roles) x), '[]'::jsonb));

  IF jsonb_typeof(dg) <> 'object' THEN RAISE EXCEPTION 'Digest settings must be an object'; END IF;
  FOR k IN SELECT jsonb_object_keys(dg) LOOP
    IF k NOT IN ('daily_enabled') THEN RAISE EXCEPTION 'Unknown digest setting %', k; END IF;
  END LOOP;
  IF dg ? 'daily_enabled' AND jsonb_typeof(dg->'daily_enabled') <> 'boolean' THEN RAISE EXCEPTION 'digest.daily_enabled must be true or false'; END IF;
  out_d := jsonb_build_object('daily_enabled', coalesce((dg->>'daily_enabled')::boolean, true));

  RETURN jsonb_build_object('timezone', tz, 'targets', out_t, 'escalation', out_e, 'outside_hours', out_o, 'health', out_h, 'capture', out_c,
    'quality', out_q, 'digest', out_d);
END $$;

CREATE OR REPLACE FUNCTION alkhoyool_private.lz_notify(p_user uuid, p_kind text, p_title_en text, p_title_ar text, p_body_en text, p_body_ar text,
  p_url text, p_dedupe text, p_at timestamptz) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid; mode text;
BEGIN
  IF p_user IS NULL THEN RETURN false; END IF;
  IF p_kind = ANY (alkhoyool_private.lz_escalation_kinds()) THEN
    -- Already logged: return before the settings lookup. Ticks re-offer the same
    -- dedupe key every minute until the task is resolved.
    IF p_dedupe IS NOT NULL AND EXISTS (SELECT 1 FROM public.alk_escalation_log l WHERE l.dedupe_key = p_dedupe) THEN RETURN false; END IF;
    ws := alkhoyool_private.workspace_of_kind('sales');
    mode := coalesce(alkhoyool_private.ws_ops(ws)->'escalation'->>'mode', 'log_only');
    INSERT INTO public.alk_escalation_log(workspace_id, at, kind, user_id, mode, notified, title_en, title_ar, body_en, body_ar, url, dedupe_key)
    VALUES (ws, coalesce(p_at, now()), p_kind, p_user, mode, mode = 'live', p_title_en, p_title_ar, p_body_en, p_body_ar, p_url, p_dedupe)
    ON CONFLICT (dedupe_key) DO NOTHING;
    IF NOT FOUND THEN RETURN false; END IF;
    IF mode = 'log_only' THEN RETURN true; END IF;
  END IF;
  INSERT INTO public.notifications(user_id, workspace, kind, title_ar, title_en, body_ar, body_en, url, dedupe_key, created_at)
  VALUES (p_user, 'sales', p_kind, p_title_ar, p_title_en, p_body_ar, p_body_en, p_url, p_dedupe, coalesce(p_at, now()))
  ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
  RETURN FOUND;
END $$;

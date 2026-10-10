-- Level Zero, phase 3: the configurable next-action engine.
-- * Every sales follow-up type is a Sales task type with its own roles;
--   allocation routes by those roles (fallback: the old single "followup" type).
-- * Live-response work (configurable) goes to whoever is on shift; planned
--   follow-ups stay with the owner and are moved into the owner's next covered
--   period. Absent people's work goes to their cover (owner unchanged).
-- * zz_alk_sales_effects reads every next step, delay, cap, variant and
--   supersede rule from the catalog (alk_sales_policy.catalog) and the timings
--   from alk_sales_policy.config. Delays have units (minutes, hours, days,
--   next_period, next_open, at_time) resolved inside covered time.
-- * The catalog is edited in Settings → Workspaces → Sales and saved through
--   alk_sales_catalog_save (validated, versioned, audited, restorable).
-- * A completed task stores the default next action; an employee may change it
--   with a reason, and the engine honours the change.
-- * alk_ops_tick adds the invariant backstop (every active client keeps a next
--   action) and overdue escalation (assignee, then supervisor; never moving
--   deadlines). It is still NOT scheduled.
-- No hours, timezone, delays, people or role names are hard-coded in the
-- engine: they come from the catalog, alk_sales_policy.config and the Phase 0
-- workspace settings and shifts. Seeds below are data. See docs/level-zero.md.
BEGIN;

-- ---------------------------------------------------------------- tables
CREATE TABLE public.alk_sales_policy_versions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  catalog jsonb NOT NULL,
  saved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  saved_at timestamptz NOT NULL DEFAULT now(),
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  restored_from bigint REFERENCES public.alk_sales_policy_versions(id) ON DELETE SET NULL
);
CREATE INDEX alk_sales_policy_versions_saved ON public.alk_sales_policy_versions(saved_at DESC);

-- Why the engine did something it was not directly asked to do: backstop
-- tasks, supersedes, changed next actions, overdue escalations.
CREATE TABLE public.alk_next_action_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  client_id uuid,
  task_id uuid,
  kind text NOT NULL CHECK (kind IN ('backstop','superseded','override','overdue_assignee','overdue_supervisor')),
  rule text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX alk_next_action_events_client ON public.alk_next_action_events(client_id, at DESC);
CREATE INDEX alk_next_action_events_kind ON public.alk_next_action_events(kind, at DESC);

DO $rls$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['alk_sales_policy_versions','alk_next_action_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $rls$;

-- ---------------------------------------------------------------- policy (config)
-- The one place sales timings are validated and defaulted. Unknown keys are
-- rejected; missing keys take the defaults below (the seed, not engine logic).
CREATE FUNCTION alkhoyool_private.sales_policy_normalize(p jsonb, p_check_types boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  defaults jsonb := '{"hot_lead_minutes":5,"whatsapp_wait_hours":24,"whatsapp_escalation_days":5,"after_visit_attempt_cap":3,"no_show_hours":24,
    "unknown_project":"any_available","cancelled_tasks_count":true,
    "default_contact_time":"10:00",
    "live_response_types":["missed_call_callback","appointment_booking_call"],"live_response_new_only":["appointment_booking_call"],
    "backstop_enabled":true,"backstop_grace_minutes":60,"backstop_followup_type":"whatsapp_follow_up","backstop_no_show_type":"no_show_recovery_call","backstop_max_per_tick":25,
    "overdue_notify_assignee_minutes":30,"overdue_escalate_minutes":240,
    "coverage_by_role":{"customer_service":"customer_service"},"default_coverage":"sales"}'::jsonb;
  -- key: [min, max]
  ranges jsonb := '{"hot_lead_minutes":[1,120],"whatsapp_wait_hours":[1,168],"whatsapp_escalation_days":[2,30],"after_visit_attempt_cap":[1,20],
    "no_show_hours":[1,168],"backstop_grace_minutes":[5,1440],"backstop_max_per_tick":[1,500],"overdue_notify_assignee_minutes":[0,1440],
    "overdue_escalate_minutes":[1,10080]}'::jsonb;
  out jsonb; k text; v numeric; types text[]; x text;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RAISE EXCEPTION 'Invalid sales policy: it must be an object'; END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF NOT defaults ? k THEN RAISE EXCEPTION 'Invalid sales policy: unknown setting %', k; END IF;
  END LOOP;
  out := defaults || jsonb_strip_nulls(p);
  FOR k IN SELECT jsonb_object_keys(ranges) LOOP
    BEGIN v := (out->>k)::numeric; EXCEPTION WHEN OTHERS THEN v := NULL; END;
    IF v IS NULL OR v <> round(v) OR v < (ranges->k->>0)::numeric OR v > (ranges->k->>1)::numeric THEN
      RAISE EXCEPTION 'Invalid sales policy: % must be a whole number between % and %', k, ranges->k->>0, ranges->k->>1;
    END IF;
    out := out || jsonb_build_object(k, v::int);
  END LOOP;
  IF out->>'unknown_project' NOT IN ('any_available','manager_queue') THEN RAISE EXCEPTION 'Invalid sales policy: unknown_project'; END IF;
  FOREACH k IN ARRAY ARRAY['cancelled_tasks_count','backstop_enabled'] LOOP
    IF jsonb_typeof(out->k) <> 'boolean' THEN RAISE EXCEPTION 'Invalid sales policy: % must be true or false', k; END IF;
  END LOOP;
  IF coalesce(out->>'default_contact_time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN RAISE EXCEPTION 'Invalid sales policy: default_contact_time must be HH:MM'; END IF;
  SELECT array_agg(t->>'type') INTO types FROM public.alk_sales_policy pol, jsonb_array_elements(pol.catalog->'followup_types') t;
  types := coalesce(types, '{}');
  FOREACH k IN ARRAY ARRAY['live_response_types','live_response_new_only'] LOOP
    IF jsonb_typeof(out->k) <> 'array' THEN RAISE EXCEPTION 'Invalid sales policy: % must be a list', k; END IF;
    FOR x IN SELECT jsonb_array_elements_text(out->k) LOOP
      IF p_check_types AND NOT x = ANY (types) THEN RAISE EXCEPTION 'Invalid sales policy: % lists unknown follow-up type %', k, x; END IF;
    END LOOP;
    out := out || jsonb_build_object(k, coalesce((SELECT jsonb_agg(DISTINCT y) FROM jsonb_array_elements_text(out->k) y), '[]'::jsonb));
  END LOOP;
  FOREACH k IN ARRAY ARRAY['backstop_followup_type','backstop_no_show_type'] LOOP
    IF p_check_types AND NOT coalesce(out->>k,'') = ANY (types) THEN RAISE EXCEPTION 'Invalid sales policy: % must be a catalog follow-up type', k; END IF;
  END LOOP;
  IF (out->>'overdue_escalate_minutes')::int < (out->>'overdue_notify_assignee_minutes')::int THEN
    RAISE EXCEPTION 'Invalid sales policy: the supervisor is alerted after the assignee';
  END IF;
  IF jsonb_typeof(out->'coverage_by_role') <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_each_text(out->'coverage_by_role') e WHERE e.key !~ '^[a-z0-9_]{1,60}$' OR e.value NOT IN ('sales','customer_service')) THEN
    RAISE EXCEPTION 'Invalid sales policy: coverage_by_role maps role keys to sales or customer_service';
  END IF;
  IF out->>'default_coverage' NOT IN ('sales','customer_service') THEN RAISE EXCEPTION 'Invalid sales policy: default_coverage'; END IF;
  RETURN out;
END $$;

-- Normalized stored policy. Never fails: when the stored value no longer
-- validates against the catalog, its own values are kept; when it is broken,
-- the defaults are used (the editor shows and fixes it).
CREATE FUNCTION alkhoyool_private.sales_config() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE stored jsonb := coalesce((SELECT config FROM public.alk_sales_policy WHERE id), '{}'::jsonb);
BEGIN
  BEGIN
    RETURN alkhoyool_private.sales_policy_normalize(stored);
  EXCEPTION WHEN OTHERS THEN
    BEGIN
      RETURN alkhoyool_private.sales_policy_normalize(stored, false);
    EXCEPTION WHEN OTHERS THEN
      RETURN alkhoyool_private.sales_policy_normalize('{}'::jsonb, false);
    END;
  END;
END $$;

-- The legacy Sales settings page keeps working: agents and mappings as before,
-- the policy now merged over the stored one and validated by the normalizer.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_settings_save(p_config jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$ DECLARE a jsonb; m jsonb; policy jsonb; id uuid; BEGIN
 IF NOT alkhoyool_private.sales_manager() THEN RAISE EXCEPTION 'Sales manager required' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_config->'policy') IS DISTINCT FROM 'object' OR jsonb_typeof(p_config->'agents') IS DISTINCT FROM 'array' OR jsonb_typeof(p_config->'mappings') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Complete sales settings are required'; END IF;
 policy:=alkhoyool_private.sales_policy_normalize((SELECT config FROM alk_sales_policy WHERE alk_sales_policy.id)||(p_config->'policy'));
 FOR a IN SELECT value FROM jsonb_array_elements(p_config->'agents') LOOP
 FOR id IN SELECT value::uuid FROM jsonb_array_elements_text(a->'project_ids') LOOP
 IF NOT EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE r.id=id AND m.name IN ('all_projects','our_projects')) THEN RAISE EXCEPTION 'Invalid project'; END IF;
 END LOOP;
 INSERT INTO alk_sales_agents(user_id,role,available,daily_limit,project_ids) VALUES((a->>'user_id')::uuid,a->>'role',(a->>'available')::boolean,(a->>'daily_limit')::int,ARRAY(SELECT DISTINCT alkhoyool_private.sales_project_id(value)::uuid FROM jsonb_array_elements_text(a->'project_ids')))
 ON CONFLICT(user_id) DO UPDATE SET role=excluded.role,available=excluded.available,daily_limit=excluded.daily_limit,project_ids=excluded.project_ids;
 END LOOP;
 DELETE FROM alk_sales_agents WHERE user_id NOT IN(SELECT (value->>'user_id')::uuid FROM jsonb_array_elements(p_config->'agents'));
 DELETE FROM alk_sales_project_mappings;
 FOR m IN SELECT value FROM jsonb_array_elements(p_config->'mappings') LOOP
 IF NOT EXISTS(SELECT 1 FROM records r JOIN models mo ON mo.id=r.model_id WHERE r.id=(m->>'project_id')::uuid AND mo.name IN ('all_projects','our_projects')) THEN RAISE EXCEPTION 'Invalid mapping project'; END IF;
 INSERT INTO alk_sales_project_mappings VALUES(m->>'signal',trim(m->>'value'),alkhoyool_private.sales_project_id(m->>'project_id')::uuid) ON CONFLICT DO NOTHING;
 END LOOP;
 UPDATE alk_sales_policy SET config=policy WHERE alk_sales_policy.id;
END $$;

-- ---------------------------------------------------------------- catalog helpers
CREATE FUNCTION alkhoyool_private.sales_type_config(p_catalog jsonb, p_type text) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT t FROM jsonb_array_elements(coalesce(p_catalog->'followup_types','[]'::jsonb)) t WHERE t->>'type' = p_type LIMIT 1 $$;

-- The outcome recipe for a type; system outcomes (recorded by the engine,
-- e.g. WhatsApp no-response) only when p_system.
CREATE FUNCTION alkhoyool_private.sales_outcome(p_catalog jsonb, p_type text, p_value text, p_system boolean) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, alkhoyool_private, pg_temp
AS $$ SELECT coalesce(
  (SELECT o FROM jsonb_array_elements(coalesce(alkhoyool_private.sales_type_config(p_catalog, p_type)->'allowed_outcomes','[]'::jsonb)) o WHERE o->>'value' = p_value LIMIT 1),
  CASE WHEN p_system THEN (SELECT o FROM jsonb_array_elements(coalesce(alkhoyool_private.sales_type_config(p_catalog, p_type)->'system_outcomes','[]'::jsonb)) o WHERE o->>'value' = p_value LIMIT 1) END) $$;

-- A closed stage: no follow-up types and not suspended (won, lost, unqualified, wants rent).
CREATE FUNCTION alkhoyool_private.sales_closed_stage(p_catalog jsonb, p_stage text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT coalesce((SELECT jsonb_array_length(coalesce(s->'followup_types','[]'::jsonb)) = 0 AND NOT coalesce((s->>'is_suspended')::boolean, false)
  FROM jsonb_array_elements(coalesce(p_catalog->'stages','[]'::jsonb)) s WHERE s->>'value' = p_stage LIMIT 1), false) $$;

-- The first stage of the lifecycle (a "new" client).
CREATE FUNCTION alkhoyool_private.sales_first_stage(p_catalog jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT s->>'value' FROM jsonb_array_elements(coalesce(p_catalog->'stages','[]'::jsonb)) s ORDER BY (s->>'order')::numeric LIMIT 1 $$;

-- A condition on the completed task's own fields.
CREATE FUNCTION alkhoyool_private.sales_when(p_cond jsonb, p_data jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE
  WHEN p_cond IS NULL OR jsonb_typeof(p_cond) <> 'object' OR nullif(p_cond->>'field','') IS NULL THEN false
  WHEN p_cond ? 'equals' THEN coalesce(p_data->>(p_cond->>'field') = p_cond->>'equals', false)
  WHEN coalesce((p_cond->>'present')::boolean, true) THEN nullif(p_data->>(p_cond->>'field'),'') IS NOT NULL
  ELSE nullif(p_data->>(p_cond->>'field'),'') IS NULL END $$;

-- The Sales task type behind a follow-up type; the old single "followup"
-- type when the follow-up type is not registered (or switched off).
CREATE FUNCTION alkhoyool_private.sales_task_type_id(p_ws uuid, p_type text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT coalesce(
  (SELECT tt.id FROM public.alk_task_types tt WHERE tt.workspace_id = p_ws AND tt.key = p_type AND tt.active),
  (SELECT tt.id FROM public.alk_task_types tt WHERE tt.workspace_id = p_ws AND tt.key = 'followup')) $$;

-- Active Sales members holding a role responsible for this task type.
CREATE FUNCTION alkhoyool_private.sales_routable(p_user uuid, p_task_type uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT EXISTS (
  SELECT 1 FROM public.alk_workspace_members m
  JOIN public.alk_workspace_member_roles mr ON mr.member_id = m.id
  JOIN public.alk_task_type_roles ttr ON ttr.role_id = mr.role_id AND ttr.task_type_id = p_task_type
  JOIN public.alk_task_types tt ON tt.id = ttr.task_type_id AND tt.active
  JOIN public.users u ON u.id = m.user_id AND u.is_active
  WHERE m.workspace_id = tt.workspace_id AND m.user_id = p_user AND m.status = 'active') $$;

-- Someone holding a workspace role: on shift first, then the least busy.
CREATE FUNCTION alkhoyool_private.sales_role_pick(p_ws uuid, p_role text, p_at timestamptz) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH holders AS (
    SELECT DISTINCT m.user_id FROM public.alk_workspace_members m
      JOIN public.alk_workspace_member_roles mr ON mr.member_id = m.id
      JOIN public.alk_workspace_roles r ON r.id = mr.role_id AND r.key = p_role
      JOIN public.users u ON u.id = m.user_id AND u.is_active
     WHERE m.workspace_id = p_ws AND m.status = 'active')
  SELECT h.user_id FROM holders h
   ORDER BY EXISTS (SELECT 1 FROM alkhoyool_private.ws_on_shift(p_ws, NULL, p_at) s WHERE s.user_id = h.user_id) DESC,
     (SELECT count(*) FROM public.records t JOIN public.models mo ON mo.id = t.model_id WHERE mo.name = 'followups'
       AND alkhoyool_private.sales_id(t.data->'sales_rep') = h.user_id::text AND coalesce(t.data->>'followup_status','open') IN ('open','in_progress')),
     h.user_id
   LIMIT 1 $$;

-- ---------------------------------------------------------------- covered time per person
-- Covered windows for a person: the shifts they are on (primary or backup);
-- without shifts, the coverage their role maps to (config.coverage_by_role,
-- else config.default_coverage). p_coverage forces a coverage kind ('any' =
-- every kind). No person and no coverage = any coverage.
CREATE FUNCTION alkhoyool_private.sales_windows(p_ws uuid, p_user uuid, p_coverage text, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (starts_at timestamptz, ends_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE cfg jsonb; kind text;
BEGIN
  IF p_coverage = 'any' OR (p_user IS NULL AND p_coverage IS NULL) THEN
    RETURN QUERY SELECT w.starts_at, w.ends_at FROM alkhoyool_private.ws_windows(p_ws, NULL, p_from, p_to) w; RETURN;
  END IF;
  IF p_coverage IN ('sales','customer_service') THEN
    RETURN QUERY SELECT w.starts_at, w.ends_at FROM alkhoyool_private.ws_windows(p_ws, p_coverage, p_from, p_to) w; RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.alk_shift_members sm JOIN public.alk_shifts s ON s.id = sm.shift_id AND s.active AND s.workspace_id = p_ws WHERE sm.user_id = p_user) THEN
    RETURN QUERY SELECT w.starts_at, w.ends_at FROM alkhoyool_private.ws_windows(p_ws, NULL, p_from, p_to) w
      WHERE w.shift_id IN (SELECT sm.shift_id FROM public.alk_shift_members sm WHERE sm.user_id = p_user);
    RETURN;
  END IF;
  cfg := alkhoyool_private.sales_config();
  SELECT cfg->'coverage_by_role'->>r.key INTO kind FROM public.alk_workspace_roles r
   WHERE r.id IN (SELECT alkhoyool_private.user_role_ids(p_ws, p_user)) AND cfg->'coverage_by_role' ? r.key ORDER BY r.key LIMIT 1;
  RETURN QUERY SELECT w.starts_at, w.ends_at FROM alkhoyool_private.ws_windows(p_ws, coalesce(kind, cfg->>'default_coverage'), p_from, p_to) w;
END $$;

-- p_at when covered for the person, else the start of their next covered
-- window (31-day horizon); NULL when they have no coverage at all.
CREATE FUNCTION alkhoyool_private.sales_next_open(p_ws uuid, p_user uuid, p_coverage text, p_at timestamptz) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT min(greatest(w.starts_at, p_at)) FROM alkhoyool_private.sales_windows(p_ws, p_user, p_coverage, p_at, p_at + interval '31 days') w WHERE w.ends_at > p_at $$;

-- Start of the person's next period after the one containing p_at.
CREATE FUNCTION alkhoyool_private.sales_period_after(p_ws uuid, p_user uuid, p_coverage text, p_at timestamptz) RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE cur_end timestamptz;
BEGIN
  SELECT max(w.ends_at) INTO cur_end FROM alkhoyool_private.sales_windows(p_ws, p_user, p_coverage, p_at, p_at + interval '1 second') w
   WHERE w.starts_at <= p_at AND p_at < w.ends_at;
  IF cur_end IS NULL THEN RETURN alkhoyool_private.sales_next_open(p_ws, p_user, p_coverage, p_at); END IF;
  RETURN (SELECT min(w.starts_at) FROM alkhoyool_private.sales_windows(p_ws, p_user, p_coverage, cur_end, cur_end + interval '31 days') w WHERE w.starts_at >= cur_end);
END $$;

-- Adds covered minutes for the person; NULL when coverage runs out (62 days).
CREATE FUNCTION alkhoyool_private.sales_add_covered(p_ws uuid, p_user uuid, p_coverage text, p_at timestamptz, p_minutes numeric) RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE remaining interval := make_interval(secs => (greatest(p_minutes, 0) * 60)::double precision); cursor_at timestamptz := p_at; s timestamptz; w record;
BEGIN
  FOR w IN SELECT x.starts_at, x.ends_at FROM alkhoyool_private.sales_windows(p_ws, p_user, p_coverage, p_at, p_at + interval '62 days') x
            WHERE x.ends_at > p_at ORDER BY x.starts_at, x.ends_at LOOP
    s := greatest(w.starts_at, cursor_at);
    CONTINUE WHEN s >= w.ends_at;
    IF w.ends_at - s >= remaining THEN RETURN s + remaining; END IF;
    remaining := remaining - (w.ends_at - s);
    cursor_at := w.ends_at;
  END LOOP;
  RETURN NULL;
END $$;

-- A catalog delay → a time inside the person's covered time.
--   minutes / hours  covered time added to the anchor
--   days             anchor date + N at at_time (default config.default_contact_time);
--                    0 days without at_time = the anchor itself; then the next opening
--   at_time          anchor date + N (default 0) at at_time; today's time already
--                    passed = tomorrow; then the next opening
--   next_open        the anchor if covered, else the next opening
--   next_period      the start of the next period after the current one
-- Legacy {delay_days: N} = {delay: {value: N, unit: days}}. Without any
-- coverage configured the raw time is used. p_latest: a time the result may
-- not pass (e.g. the appointment it prepares); the raw time is used instead.
CREATE FUNCTION alkhoyool_private.sales_due(p_ws uuid, p_action jsonb, p_anchor timestamptz, p_user uuid, p_latest timestamptz DEFAULT NULL) RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE d jsonb; unit text; val numeric; tz text := alkhoyool_private.ws_tz(p_ws); t time; cov text := nullif(p_action->>'coverage','');
  base timestamptz; out timestamptz;
BEGIN
  d := CASE WHEN jsonb_typeof(p_action->'delay') = 'object' THEN p_action->'delay'
            WHEN p_action ? 'delay_days' THEN jsonb_build_object('value', (p_action->>'delay_days')::numeric, 'unit', 'days')
            ELSE '{"value":0,"unit":"days"}'::jsonb END;
  unit := coalesce(d->>'unit', 'days');
  val := coalesce((d->>'value')::numeric, 0);
  t := coalesce(nullif(p_action->>'at_time','')::time, (alkhoyool_private.sales_config()->>'default_contact_time')::time);
  IF unit = 'minutes' OR unit = 'hours' THEN
    base := p_anchor + make_interval(secs => (val * CASE WHEN unit = 'hours' THEN 3600 ELSE 60 END)::double precision);
    out := alkhoyool_private.sales_add_covered(p_ws, p_user, cov, p_anchor, val * CASE WHEN unit = 'hours' THEN 60 ELSE 1 END);
  ELSIF unit = 'next_open' THEN
    base := p_anchor;
    out := alkhoyool_private.sales_next_open(p_ws, p_user, cov, p_anchor);
  ELSIF unit = 'next_period' THEN
    base := p_anchor;
    out := alkhoyool_private.sales_period_after(p_ws, p_user, cov, p_anchor);
  ELSIF unit = 'at_time' THEN
    base := ((p_anchor AT TIME ZONE tz)::date + val::int + t) AT TIME ZONE tz;
    IF val = 0 AND base < p_anchor AND p_latest IS NULL THEN base := base + interval '1 day'; END IF;
    out := alkhoyool_private.sales_next_open(p_ws, p_user, cov, base);
  ELSE -- days
    IF val = 0 AND NOT (p_action ? 'at_time') THEN base := p_anchor;
    ELSE base := ((p_anchor AT TIME ZONE tz)::date + val::int + t) AT TIME ZONE tz; END IF;
    out := alkhoyool_private.sales_next_open(p_ws, p_user, cov, base);
  END IF;
  IF out IS NULL OR (p_latest IS NOT NULL AND out > p_latest) THEN RETURN base; END IF;
  RETURN out;
END $$;

-- ---------------------------------------------------------------- the next action
-- What completing a task with this outcome does next, from the catalog only:
-- the outcome's next_action_preview, the first matching variant, the attempt
-- cap (max_attempts → on_max_attempts), the assignee and the due time inside
-- the assignee's coverage (or the date the employee picked, use_field).
-- Used by the guard (stamps default_next_action), the effects trigger and the
-- completion screen's preview, so all three agree.
CREATE FUNCTION alkhoyool_private.sales_next_action(p_data jsonb, p_client uuid, p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE cat jsonb; ws uuid := alkhoyool_private.workspace_of_kind('sales'); typ text := alkhoyool_private.sales_id(p_data->'followup_type');
  result text := p_data->>'call_result'; recipe jsonb; na jsonb; om jsonb := '{}'::jsonb; v jsonb; i int := 0; afield text; attempt int; maxa int;
  capped boolean := false; stage text; status text; next_type text; due timestamptz; explicit boolean := false; assignee text; who uuid; owner uuid;
  rule text; extra jsonb := '{}'::jsonb; f text;
BEGIN
  SELECT catalog INTO cat FROM public.alk_sales_policy WHERE id;
  recipe := alkhoyool_private.sales_outcome(cat, typ, result, true);
  rule := 'catalog:' || coalesce(typ, '?') || '.' || coalesce(result, '?');
  IF recipe IS NULL THEN RETURN jsonb_build_object('kind', 'none', 'rule', rule || ':not_in_catalog', 'extra', '{}'::jsonb); END IF;
  stage := recipe->'client_update_preview'->>'stage';
  status := recipe->'client_update_preview'->>'status';
  na := coalesce(recipe->'next_action_preview', '{}'::jsonb);
  FOR v IN SELECT value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(na->'variants') = 'array' THEN na->'variants' ELSE '[]'::jsonb END) LOOP
    i := i + 1;
    IF alkhoyool_private.sales_when(v->'when', p_data) THEN na := (na - 'variants') || (v - 'when'); rule := rule || '.variant' || i; EXIT; END IF;
  END LOOP;
  na := na - 'variants';
  afield := coalesce(nullif(recipe->>'attempt_field',''), 'followup_number');
  attempt := coalesce(nullif(p_data->>afield,'')::int, 1);
  maxa := (recipe->>'max_attempts')::int;
  IF maxa IS NOT NULL AND attempt >= maxa THEN
    capped := true;
    om := CASE WHEN jsonb_typeof(recipe->'on_max_attempts') = 'object' THEN recipe->'on_max_attempts' ELSE '{}'::jsonb END;
    status := coalesce(om->>'status', status);
    na := CASE WHEN jsonb_typeof(om->'next_action') = 'object' THEN om->'next_action' WHEN om ? 'next_action' THEN '{"kind":"none"}'::jsonb ELSE na END;
    rule := rule || '.max_attempts';
  END IF;
  next_type := nullif(na->>'create_followup_type', '');
  owner := alkhoyool_private.lz_uuid(alkhoyool_private.sales_id((SELECT r.data->'client_owner' FROM public.records r WHERE r.id = p_client)));
  assignee := coalesce(nullif(na->>'assignee', ''), 'owner');
  who := CASE WHEN assignee = 'owner' THEN owner
              WHEN assignee = 'responder' THEN coalesce(alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(p_data->'sales_rep')),
                alkhoyool_private.lz_uuid(p_data->>'completed_by_user'), alkhoyool_private.sales_actor())
              WHEN assignee LIKE 'role:%' THEN alkhoyool_private.sales_role_pick(ws, substr(assignee, 6), p_now) END;
  IF next_type IS NOT NULL THEN
    IF nullif(na->>'use_field', '') IS NOT NULL AND nullif(p_data->>(na->>'use_field'), '') IS NOT NULL THEN
      due := (p_data->>(na->>'use_field'))::timestamptz; explicit := true;
    ELSE
      due := alkhoyool_private.sales_due(ws, na, p_now, who);
    END IF;
    extra := jsonb_build_object('followup_number', 1) || CASE WHEN jsonb_typeof(na->'set') = 'object' THEN na->'set' ELSE '{}'::jsonb END;
    FOR f IN SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(na->'carry') = 'array' THEN na->'carry' ELSE '[]'::jsonb END) LOOP
      extra := extra || jsonb_build_object(f, p_data->f);
    END LOOP;
    IF next_type = typ THEN
      extra := extra || jsonb_build_object(afield, CASE WHEN NOT capped AND (maxa IS NOT NULL OR result = 'no_answer') THEN attempt + 1 ELSE 1 END);
    END IF;
    IF nullif(na->>'priority', '') IS NOT NULL THEN extra := extra || jsonb_build_object('priority', na->>'priority'); END IF;
  END IF;
  RETURN jsonb_build_object('kind', CASE WHEN next_type IS NULL THEN 'none' ELSE 'followup' END, 'type', next_type, 'due_at', due, 'explicit', explicit,
    'assignee', assignee, 'assignee_user_id', who, 'owner_user_id', owner, 'capped', capped, 'attempt', attempt, 'max_attempts', maxa,
    'stage', stage, 'status', status, 'terminal', coalesce((recipe->>'is_terminal')::boolean, false), 'waiting', recipe->>'waiting',
    'extra', extra, 'rule', rule,
    'note_en', coalesce(CASE WHEN capped THEN om->>'note_en' END, na->>'note_en'), 'note_ar', coalesce(CASE WHEN capped THEN om->>'note_ar' END, na->>'note_ar'));
END $$;

-- ---------------------------------------------------------------- allocation
-- Who does a task. Routable people hold a role responsible for the task's own
-- type (fallback: the "followup" type). Live-response types (config) go to
-- people on shift at the due time (primaries before backups; nobody on shift
-- → the usual routing); everything else keeps the owner / project / overflow
-- tiers. The engine may name a person (catalog assignee: responder / role).
-- An absent person's task goes to their cover (owner unchanged). Planned
-- tasks are moved into the assignee's next covered period, recording the
-- original due time, unless the time was chosen by a person or promised.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_allocate(p_task uuid,p_client uuid,p_due timestamptz) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE day date; c jsonb; t jsonb; owner_id text; project_id text; picked uuid; why text; existing public.alk_sales_allocations%ROWTYPE;
  ws uuid := alkhoyool_private.workspace_of_kind('sales'); cfg jsonb := alkhoyool_private.sales_config(); cat jsonb; typ text; tt uuid; owner_type uuid;
  live boolean := false; on_shift boolean; at timestamptz := p_due; cov text; lvl text; hint uuid; covering uuid; covering_for uuid; due timestamptz := p_due;
  keep boolean; tconf jsonb; out jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
 day:=(p_due AT TIME ZONE alkhoyool_private.ws_tz(ws))::date;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-day:'||day::text,0));
 SELECT * INTO existing FROM alk_sales_allocations WHERE task_id=p_task;
 IF FOUND THEN RETURN jsonb_build_object('sales_rep',existing.agent_id,'allocation_day',existing.working_day,'routing_reason',existing.reason); END IF;
 SELECT catalog INTO cat FROM alk_sales_policy WHERE id;
 SELECT data INTO t FROM records WHERE id=p_task;
 typ:=alkhoyool_private.sales_id(t->'followup_type');
 tconf:=alkhoyool_private.sales_type_config(cat,typ);
 tt:=alkhoyool_private.sales_task_type_id(ws,typ);
 owner_type:=alkhoyool_private.sales_task_type_id(ws,'followup');
 SELECT data INTO c FROM records WHERE id=p_client FOR UPDATE;
 owner_id:=alkhoyool_private.sales_id(c->'client_owner'); project_id:=nullif(c->>'main_project_id','');
 live:=coalesce(cfg->'live_response_types' ? typ,false)
   AND (NOT coalesce(cfg->'live_response_new_only' ? typ,false) OR coalesce(nullif(c->>'client_stage',''),alkhoyool_private.sales_first_stage(cat))=alkhoyool_private.sales_first_stage(cat));
 IF live THEN
   cov:=CASE WHEN alkhoyool_private.ws_covered(ws,'customer_service',at) THEN 'customer_service' WHEN alkhoyool_private.ws_covered(ws,'sales',at) THEN 'sales' END;
   IF cov IS NULL THEN
     at:=coalesce(alkhoyool_private.ws_next_open(ws,NULL,p_due),p_due);
     cov:=CASE WHEN alkhoyool_private.ws_covered(ws,'customer_service',at) THEN 'customer_service' WHEN alkhoyool_private.ws_covered(ws,'sales',at) THEN 'sales' END;
   END IF;
 END IF;
 FOR pass IN 1..2 LOOP
   on_shift:=live AND pass=1 AND cov IS NOT NULL;
   WITH agents AS (
   SELECT m.user_id, coalesce(a.available,true) AS available, coalesce(a.project_ids,'{}'::uuid[]) AS project_ids,
     coalesce(alkhoyool_private.ws_capacity(ws,m.user_id,tt),100000) AS daily_limit, s.level, s.n
   FROM alk_workspace_members m LEFT JOIN alk_sales_agents a ON a.user_id=m.user_id
   LEFT JOIN LATERAL (SELECT x.level, x.n FROM alkhoyool_private.ws_on_shift(ws,cov,at) WITH ORDINALITY x(user_id,level,covering_for,n) WHERE x.user_id=m.user_id LIMIT 1) s ON on_shift
   WHERE m.workspace_id=ws AND m.status='active' AND alkhoyool_private.sales_routable(m.user_id,tt) AND (NOT on_shift OR s.level IS NOT NULL)
   ), loads AS (
   SELECT a.*, (SELECT count(*) FROM alk_sales_allocations l JOIN records x ON x.id=l.task_id
   WHERE l.agent_id=a.user_id AND l.working_day=day AND
   ((cfg->>'cancelled_tasks_count')::boolean OR coalesce(x.data->>'followup_status','open')<>'cancelled')) AS load
   FROM agents a WHERE a.available
   ), ranked AS (
   SELECT *,CASE
   WHEN load<daily_limit AND user_id::text=owner_id AND coalesce((c->>'routing_project_changed')::boolean,false)=false THEN 1
   WHEN load<daily_limit AND project_id IS NOT NULL AND project_id::uuid=ANY(project_ids) THEN 2
   WHEN load<daily_limit THEN 3 ELSE 4 END tier FROM loads)
   SELECT user_id,
     CASE WHEN on_shift THEN CASE WHEN tier=1 THEN 'on_shift_owner' WHEN tier=4 THEN 'on_shift_everyone_full' WHEN level='backup' THEN 'on_shift_backup' ELSE 'on_shift' END
          ELSE CASE tier WHEN 1 THEN 'owner' WHEN 2 THEN 'project' WHEN 3 THEN 'overflow' ELSE 'everyone_full' END END,
     level
   INTO picked,why,lvl FROM ranked
   ORDER BY CASE WHEN on_shift THEN (tier=4) ELSE false END, CASE WHEN on_shift THEN (level='backup') ELSE false END, tier,
     CASE WHEN on_shift THEN n END, load, user_id LIMIT 1;
   EXIT WHEN picked IS NOT NULL OR NOT on_shift;
 END LOOP;
 IF live AND NOT coalesce(why LIKE 'on_shift%',false) THEN why:=coalesce(why,'no_available_agent'); END IF;
 IF project_id IS NULL AND cfg->>'unknown_project'='manager_queue' THEN picked:=NULL; why:='unknown_project'; END IF;
 IF EXISTS(SELECT 1 FROM records x WHERE x.id=p_task AND x.data->>'initial_contact_satisfied'='true'
     AND nullif(x.data->>'handled_by','') IS NOT NULL AND alkhoyool_private.sales_routable((x.data->>'handled_by')::uuid,tt)) THEN
 SELECT (data->>'handled_by')::uuid INTO picked FROM records WHERE id=p_task;why:='answered_inbound'; END IF;
 -- A person named by the engine (catalog assignee responder / role:<key>).
 hint:=alkhoyool_private.lz_uuid(current_setting('alk.sales_assign_to',true));
 IF hint IS NOT NULL AND EXISTS(SELECT 1 FROM alkhoyool_private.user_role_ids(ws,hint)) THEN
   picked:=hint; why:=coalesce(nullif(current_setting('alk.sales_assign_rule',true),''),'catalog_assignee');
 END IF;
 why:=coalesce(why,'no_available_agent');
 keep:=live OR coalesce((t->>'due_explicit')::boolean,false) OR coalesce((tconf->>'keep_due')::boolean,false);
 IF picked IS NOT NULL AND NOT keep THEN due:=coalesce(alkhoyool_private.sales_next_open(ws,picked,NULL,p_due),p_due); END IF;
 -- Absence cover: the cover does the work; the owner and allocation day stay.
 IF picked IS NOT NULL THEN
   SELECT a.cover_user_id INTO covering FROM alk_member_absences a WHERE a.workspace_id=ws AND a.user_id=picked AND a.starts_at<=due AND due<a.ends_at
     AND a.cover_user_id IS NOT NULL ORDER BY a.starts_at DESC LIMIT 1;
   IF covering IS NOT NULL THEN
     -- The cover does it when it was due for the absent person.
     covering_for:=picked; picked:=covering; why:='absence_cover';
   END IF;
 END IF;
 INSERT INTO alk_sales_allocations(task_id,agent_id,working_day,reason,project_id) VALUES(p_task,picked,day,why,project_id::uuid);
 IF picked IS NOT NULL THEN UPDATE records SET data=data||jsonb_build_object('routing_project_changed',false,'last_routed_project_id',project_id) WHERE id=p_client; END IF;
 -- Only people who may hold planned follow-ups become permanent owners
 -- (customer service answers new leads without owning them).
 IF owner_id IS NULL AND picked IS NOT NULL AND covering_for IS NULL AND alkhoyool_private.sales_routable(picked,owner_type) THEN
 UPDATE records SET data=data||jsonb_build_object('client_owner',picked,'ownership_project_id',project_id) WHERE id=p_client;
 END IF;
 out:=jsonb_build_object('sales_rep',picked,'allocation_day',day,'routing_reason',why,
   'coverage',(owner_id IS NOT NULL AND owner_id IS DISTINCT FROM picked::text) OR covering_for IS NOT NULL);
 IF covering_for IS NOT NULL THEN out:=out||jsonb_build_object('covering_for',covering_for); END IF;
 IF live THEN out:=out||jsonb_build_object('live_response',true,'shift_coverage',cov); END IF;
 IF due IS DISTINCT FROM p_due THEN
   out:=out||jsonb_build_object('scheduled_datetime',due,'original_due_at',p_due,'due_adjusted_rule','assignee_next_covered_period');
 END IF;
 RETURN out;
END $$;

-- Retry unassigned work at its own due time (no fixed hour).
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_retry_unassigned() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE r record; routing jsonb; total int:=0; tz text:=alkhoyool_private.ws_tz(alkhoyool_private.workspace_of_kind('sales'));
BEGIN
 IF NOT alkhoyool_private.sales_manager() THEN RAISE EXCEPTION 'Sales manager required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
 PERFORM set_config('alk.sales_reassigning','true',true);
 FOR r IN SELECT l.*,alkhoyool_private.sales_id(t.data->'client_id')::uuid cid,nullif(t.data->>'scheduled_datetime','')::timestamptz due FROM alk_sales_allocations l JOIN records t ON t.id=l.task_id WHERE l.agent_id IS NULL AND coalesce(t.data->>'followup_status','open') IN ('open','in_progress','scheduled') ORDER BY l.working_day,l.task_id LOOP
 DELETE FROM alk_sales_allocations WHERE task_id=r.task_id;
 routing:=alkhoyool_private.sales_allocate(r.task_id,r.cid,coalesce(r.due,((r.working_day+(alkhoyool_private.sales_config()->>'default_contact_time')::time) AT TIME ZONE tz)));
 -- The original accounting day is kept.
 UPDATE alk_sales_allocations SET working_day=r.working_day WHERE task_id=r.task_id;
 UPDATE records SET data=data||routing||jsonb_build_object('allocation_day',r.working_day) WHERE id=r.task_id;
 IF routing->>'sales_rep' IS NOT NULL THEN total:=total+1; END IF;
 END LOOP;
 PERFORM set_config('alk.sales_reassigning','false',true);
 RETURN total;
END $$;

-- ---------------------------------------------------------------- supersede
-- Cancels open tasks of the listed types (NULL = every open task) and logs why.
CREATE FUNCTION alkhoyool_private.sales_supersede(p_client uuid, p_types jsonb, p_reason text, p_except uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ids uuid[];
BEGIN
  IF p_types IS NOT NULL AND (jsonb_typeof(p_types) <> 'array' OR jsonb_array_length(p_types) = 0) THEN RETURN 0; END IF;
  WITH done AS (
    UPDATE public.records r SET data = (data - 'whatsapp_state') || jsonb_build_object('followup_status', 'cancelled', 'cancel_reason', p_reason, 'cancelled_at', now())
     WHERE model_id = (SELECT id FROM public.models WHERE name = 'followups') AND alkhoyool_private.sales_id(data->'client_id') = p_client::text
       AND id IS DISTINCT FROM p_except AND coalesce(data->>'followup_status','open') IN ('open','in_progress','scheduled')
       AND (p_types IS NULL OR p_types ? alkhoyool_private.sales_id(data->'followup_type'))
    RETURNING r.id)
  SELECT array_agg(id) INTO ids FROM done;
  IF ids IS NOT NULL THEN
    INSERT INTO public.alk_next_action_events(client_id, kind, rule, detail)
    VALUES (p_client, 'superseded', p_reason, jsonb_build_object('tasks', to_jsonb(ids), 'types', coalesce(p_types, '"all"'::jsonb)));
  END IF;
  RETURN coalesce(cardinality(ids), 0);
END $$;

-- ---------------------------------------------------------------- guard
-- As before, plus: system outcomes (WhatsApp no-response) come from the
-- catalog; a changed next action needs a valid type, time and reason; the
-- default next action is stamped on the completed task.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE n text; cid uuid; typ text; result text; recipe jsonb; requirement text; field text; routing jsonb; cat jsonb; sweeping boolean;
  ov jsonb; ov_due timestamptz; reason text; note text; dflt jsonb;
BEGIN
 SELECT name INTO n FROM models WHERE id=NEW.model_id;
 IF n NOT IN ('clients','followups','appointments','visits','offer_prices','reservations','financing','ownership_transfer','phone_calls','chats') THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
 IF n='clients' THEN
 IF nullif(NEW.data->>'main_project_id','') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE r.id=(NEW.data->>'main_project_id')::uuid AND m.name IN ('our_projects','all_projects')) THEN RAISE EXCEPTION 'Invalid main project'; END IF;
 NEW.data:=NEW.data||jsonb_build_object('main_project_id',alkhoyool_private.sales_project_id(NEW.data->>'main_project_id'));
 IF TG_OP='INSERT' THEN
 NEW.data:=NEW.data||alkhoyool_private.sales_resolve_project(NEW.data);
 NEW.data:=jsonb_build_object('client_stage','جديد','client_status','جديد')||NEW.data;
 IF NEW.data ? 'ownership_project_id' THEN NEW.data:=NEW.data||jsonb_build_object('routing_project_changed',(NEW.data->>'ownership_project_id') IS DISTINCT FROM (NEW.data->>'main_project_id')); END IF;
 ELSIF (NEW.data->'client_owner') IS DISTINCT FROM (OLD.data->'client_owner') AND pg_trigger_depth()=1 AND NOT alkhoyool_private.sales_manager() THEN
 RAISE EXCEPTION 'Only a sales manager can transfer permanent ownership' USING ERRCODE='42501';
 END IF;
 IF TG_OP='UPDATE' AND NEW.data->>'phone_number' IS DISTINCT FROM OLD.data->>'phone_number' AND EXISTS(SELECT 1 FROM records r WHERE r.model_id=NEW.model_id AND r.id<>NEW.id AND public.ksa_phone_canon(r.data->>'phone_number')=public.ksa_phone_canon(NEW.data->>'phone_number')) THEN RAISE EXCEPTION 'This phone already belongs to another client'; END IF;
 IF TG_OP='UPDATE' AND (NEW.data->'main_project_id') IS DISTINCT FROM (OLD.data->'main_project_id') THEN
 NEW.data:=NEW.data||jsonb_build_object('routing_project_changed',true,'project_interest_state',CASE WHEN nullif(NEW.data->>'main_project_id','') IS NULL THEN 'unknown' ELSE 'explicit' END);
 END IF;
 ELSIF n='followups' THEN
 cid:=nullif(alkhoyool_private.sales_id(NEW.data->'client_id'),'')::uuid;
 IF cid IS NULL OR NOT EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE r.id=cid AND m.name='clients') THEN RAISE EXCEPTION 'A sales task requires a linked client'; END IF;
 IF TG_OP='UPDATE' THEN
 IF OLD.data->>'followup_status'='completed' AND (NEW.data->>'call_result' IS DISTINCT FROM OLD.data->>'call_result' OR NEW.data->>'followup_status' IS DISTINCT FROM 'completed') THEN
 RAISE EXCEPTION 'Completed sales history is immutable; record a new interaction'; END IF;
 IF pg_trigger_depth()=1 AND current_setting('alk.sales_reassigning',true) IS DISTINCT FROM 'true' AND (NEW.data->'client_id' IS DISTINCT FROM OLD.data->'client_id' OR NEW.data->'sales_rep' IS DISTINCT FROM OLD.data->'sales_rep') THEN
 RAISE EXCEPTION 'Client and task allocation are server-owned; use manager reassignment'; END IF;
 END IF;
 IF NEW.data->>'followup_status'='completed' AND (TG_OP='INSERT' OR OLD.data->>'followup_status' IS DISTINCT FROM 'completed') THEN
 typ:=alkhoyool_private.sales_id(NEW.data->'followup_type'); result:=NEW.data->>'call_result';
 sweeping:=current_setting('alk.sales_sweeping',true)='true';
 SELECT catalog INTO cat FROM alk_sales_policy WHERE id;
 recipe:=alkhoyool_private.sales_outcome(cat,typ,result,sweeping);
 IF recipe IS NULL AND NOT (result='no_response' AND sweeping) THEN RAISE EXCEPTION 'Outcome is not allowed for this task type'; END IF;
 IF nullif(NEW.data->>'actual_datetime','') IS NULL THEN RAISE EXCEPTION 'Completion time is required'; END IF;
 PERFORM (NEW.data->>'actual_datetime')::timestamptz;
 FOR requirement IN SELECT key FROM jsonb_each(coalesce(recipe->'requires','{}')) WHERE value='true'::jsonb LOOP
 field:=CASE requirement WHEN 'appointment_created' THEN 'appointment_id' ELSE requirement END;
 IF NEW.data->field IS NULL OR NEW.data->field='null'::jsonb OR NEW.data->>field='' OR NEW.data->field='[]'::jsonb THEN RAISE EXCEPTION 'Required outcome field missing: %',field; END IF;
 IF field IN ('appointment_id','visit') AND NOT EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE r.id=alkhoyool_private.sales_id(NEW.data->field)::uuid AND m.name=CASE field WHEN 'appointment_id' THEN 'appointments' ELSE 'visits' END AND alkhoyool_private.sales_id(r.data->'client_id')=cid::text) THEN RAISE EXCEPTION 'Outcome evidence belongs to another client'; END IF;
 IF field IN ('reschedule_contact_date','new_appointment_datetime') THEN PERFORM (NEW.data->>field)::timestamptz; END IF;
 END LOOP;
 FOR field IN SELECT unnest(ARRAY['completed_by_call_id','completed_by_chat_id']) LOOP
 IF nullif(alkhoyool_private.sales_id(NEW.data->field),'') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE r.id=alkhoyool_private.sales_id(NEW.data->field)::uuid AND m.name=CASE field WHEN 'completed_by_call_id' THEN 'phone_calls' ELSE 'chats' END AND alkhoyool_private.sales_id(r.data->'client_link')=cid::text) THEN RAISE EXCEPTION 'Interaction evidence belongs to another client or is unavailable'; END IF;
 END LOOP;
 -- A changed next action: a valid type and time, and why (docs/level-zero.md).
 ov:=NEW.data->'override_next_action';
 IF ov IS NOT NULL AND ov<>'null'::jsonb THEN
   IF jsonb_typeof(ov)<>'object' OR nullif(ov->>'type','') IS NULL OR nullif(ov->>'due_at','') IS NULL THEN RAISE EXCEPTION 'Choose the next task type and time'; END IF;
   IF coalesce((recipe->>'is_terminal')::boolean,false) THEN RAISE EXCEPTION 'A closing outcome has no next action to change'; END IF;
   IF alkhoyool_private.sales_type_config(cat,ov->>'type') IS NULL
      OR NOT EXISTS(SELECT 1 FROM alk_task_types tt WHERE tt.workspace_id=alkhoyool_private.workspace_of_kind('sales') AND tt.key=ov->>'type' AND tt.active) THEN
     RAISE EXCEPTION 'Unknown or inactive next task type %', ov->>'type'; END IF;
   BEGIN ov_due:=(ov->>'due_at')::timestamptz; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'Choose a valid time for the next action'; END;
   IF ov_due<now()-interval '1 hour' OR ov_due>now()+interval '366 days' THEN RAISE EXCEPTION 'The next action must be due within the coming year'; END IF;
   reason:=nullif(NEW.data->>'override_reason','');
   IF reason IS NULL OR reason NOT IN ('customer_request','better_time','waiting_on_customer','manager_instruction','other') THEN
     RAISE EXCEPTION 'Choose why the next action was changed'; END IF;
   note:=nullif(btrim(coalesce(NEW.data->>'override_note','')),'');
   IF reason='other' AND note IS NULL THEN RAISE EXCEPTION 'A note is required when the reason is "other"'; END IF;
   IF char_length(coalesce(note,''))>1000 THEN RAISE EXCEPTION 'The note is too long'; END IF;
   NEW.data:=NEW.data||jsonb_build_object('override_next_action',jsonb_build_object('type',ov->>'type','due_at',ov_due),'override_note',note,
     'override_by',coalesce(alkhoyool_private.sales_actor()::text,NEW.data->>'completed_by_user'),'override_at',now());
 ELSE
   NEW.data:=NEW.data-'override_next_action'-'override_reason'-'override_note';
 END IF;
 dflt:=alkhoyool_private.sales_next_action(NEW.data,cid,now());
 NEW.data:=NEW.data||jsonb_build_object('default_next_action',jsonb_build_object('kind',dflt->'kind','type',dflt->'type','due_at',dflt->'due_at',
   'assignee',dflt->'assignee','assignee_user_id',dflt->'assignee_user_id','rule',dflt->'rule'));
 NEW.data:=NEW.data||jsonb_build_object('whatsapp_state',NULL);
 END IF;
 ELSIF n='appointments' THEN
 IF nullif(NEW.data->>'appointment_date','') IS NULL THEN RAISE EXCEPTION 'Appointment time is required'; END IF;
 PERFORM (NEW.data->>'appointment_date')::timestamptz;
 END IF;
 RETURN NEW;
END $$;

-- ---------------------------------------------------------------- effects
-- Rewritten from the latest body (20261007111625). Every next step, delay,
-- variant, cap and supersede list comes from the catalog:
-- * follow-up completion: sales_next_action (outcome → next task), the
--   outcome's appointment_status and supersedes, or the employee's changed
--   next action (validated by the guard);
-- * record events: catalog.milestones (what to cancel and what to create).
-- Kept in code, on purpose: which record changes are events, the stage and
-- status those events set (the lifecycle itself), the stage-order rule that
-- never moves a client backwards, and the appointment completion on a visit.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_effects() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE n text; cid uuid; typ text; result text; recipe jsonb; na jsonb; next_type text; next_due timestamptz; task uuid; appt uuid;
 stage text; status text; event text; extra jsonb; c jsonb; cat jsonb; routing jsonb; ws uuid; ov jsonb; explicit boolean;
 milestone text; ms jsonb; cr jsonb; idx bigint; anchor timestamptz; skip_creates boolean := false; owner uuid; key text; due timestamptz; latest timestamptz;
BEGIN
 SELECT name INTO n FROM models WHERE id=NEW.model_id;
 IF n NOT IN ('clients','followups','appointments','visits','offer_prices','reservations','financing','ownership_transfer','phone_calls','chats') THEN RETURN NULL; END IF;
 SELECT p.catalog INTO cat FROM alk_sales_policy p WHERE p.id;
 ws:=alkhoyool_private.workspace_of_kind('sales');
 cid:=CASE WHEN n='clients' THEN NEW.id ELSE nullif(alkhoyool_private.sales_id(CASE WHEN n IN ('phone_calls','chats') THEN NEW.data->'client_link' ELSE NEW.data->'client_id' END),'')::uuid END;
 IF n='followups' AND TG_OP='INSERT' THEN
 routing:=alkhoyool_private.sales_allocate(NEW.id,cid,coalesce(nullif(NEW.data->>'scheduled_datetime','')::timestamptz,now()));
 -- Allocation metadata is stamped through an internal update. Its mutation is
 -- allowed only while nested in this trigger, never by a client request.
 UPDATE records SET data=data||routing WHERE id=NEW.id;
 END IF;
 IF cid IS NULL THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-client:'||cid::text,0));
 SELECT data INTO c FROM records WHERE id=cid;
 extra:='{}';
 IF n='clients' THEN
 IF TG_OP='INSERT' AND coalesce(NEW.data->>'initial_action','call')<>'none' THEN
 IF NEW.data->>'initial_action'='inbound_answered' THEN RETURN NULL; END IF;
 task:=alkhoyool_private.sales_task(cid,CASE WHEN NEW.data->>'initial_action'='whatsapp' THEN 'whatsapp_follow_up' ELSE 'appointment_booking_call' END,
 coalesce(nullif(NEW.data->>'initial_action_at','')::timestamptz,now()),'initial:'||cid::text,
 CASE WHEN NEW.data->>'initial_action'='whatsapp' THEN '{"whatsapp_state":"replied"}'::jsonb ELSE '{}'::jsonb END
 ||CASE WHEN nullif(NEW.data->>'initial_action_at','') IS NOT NULL THEN '{"due_explicit":true}'::jsonb ELSE '{}'::jsonb END);
 END IF;
 RETURN NULL;
 ELSIF n='followups' THEN
 IF NEW.data->>'followup_status'<>'completed' OR (TG_OP='UPDATE' AND OLD.data->>'followup_status'='completed') THEN RETURN NULL; END IF;
 event:='complete:'||NEW.id::text;
 INSERT INTO alk_sales_events(event_key,client_id) VALUES(event,cid) ON CONFLICT DO NOTHING; IF NOT FOUND THEN RETURN NULL; END IF;
 typ:=alkhoyool_private.sales_id(NEW.data->'followup_type'); result:=NEW.data->>'call_result';
 recipe:=alkhoyool_private.sales_outcome(cat,typ,result,true);
 na:=alkhoyool_private.sales_next_action(NEW.data,cid,now());
 stage:=na->>'stage'; status:=na->>'status';
 -- The appointment this outcome confirms, moves or cancels (catalog appointment_status).
 IF nullif(recipe->>'appointment_status','') IS NOT NULL THEN
 appt:=nullif(alkhoyool_private.sales_id(NEW.data->'appointment_id'),'')::uuid;
 IF appt IS NOT NULL THEN
 UPDATE records SET data=data||jsonb_build_object('sales_outcome_followup_id',NEW.id,'appointment_status',recipe->>'appointment_status')||
 CASE WHEN recipe->>'appointment_status'='rescheduled' THEN jsonb_build_object('appointment_date',NEW.data->>'new_appointment_datetime') ELSE '{}'::jsonb END WHERE id=appt;
 ELSIF recipe->>'appointment_status'='rescheduled' THEN
 INSERT INTO records(model_id,data) SELECT id,jsonb_build_object('client_id',cid,'appointment_date',NEW.data->>'new_appointment_datetime','appointment_status','rescheduled','source_followup_id',NEW.id) FROM models WHERE name='appointments';
 END IF;
 END IF;
 -- Later contact outcomes never erase a reached milestone. A deliberate
 -- terminal outcome (lost/won) still applies, as does a human reopening a lead.
 IF alkhoyool_private.sales_stage_order(stage)>=0
 AND alkhoyool_private.sales_stage_order(c->>'client_stage')>alkhoyool_private.sales_stage_order(stage) THEN stage:=NULL; END IF;
 IF stage IS NOT NULL OR status IS NOT NULL THEN UPDATE records SET data=data||jsonb_strip_nulls(jsonb_build_object('client_stage',stage,'client_status',status))
 ||CASE WHEN stage IS NOT NULL AND alkhoyool_private.sales_stage_order(stage)>=0 THEN jsonb_build_object('sales_milestones',coalesce(data->'sales_milestones','{}'::jsonb)||
 CASE WHEN coalesce(data->'sales_milestones','{}'::jsonb) ? stage THEN '{}'::jsonb ELSE jsonb_build_object(stage,now()) END) ELSE '{}'::jsonb END WHERE id=cid; END IF;
 IF (recipe->>'is_terminal')::boolean IS TRUE THEN PERFORM alkhoyool_private.sales_supersede(cid,NULL,'terminal_outcome',NEW.id); END IF;
 IF jsonb_typeof(recipe->'supersedes')='array' THEN PERFORM alkhoyool_private.sales_supersede(cid,recipe->'supersedes','outcome:'||result,NEW.id); END IF;
 IF nullif(NEW.data->>'completed_by_call_id','') IS NOT NULL THEN UPDATE records SET data=data||jsonb_build_object('linked_followup_id',NEW.id) WHERE id=(NEW.data->>'completed_by_call_id')::uuid; END IF;
 ov:=NEW.data->'override_next_action';
 IF jsonb_typeof(ov)='object' THEN
 -- The employee changed the next action (type and time) with a reason.
 next_type:=ov->>'type'; next_due:=(ov->>'due_at')::timestamptz; explicit:=true;
 extra:=CASE WHEN next_type=na->>'type' THEN coalesce(na->'extra','{}'::jsonb) ELSE jsonb_build_object('followup_number',1) END;
 INSERT INTO alk_next_action_events(client_id,task_id,kind,rule,detail) VALUES(cid,NEW.id,'override',coalesce(NEW.data->>'override_reason','?'),
 jsonb_build_object('default',NEW.data->'default_next_action','chosen',ov,'note',NEW.data->>'override_note','by',NEW.data->>'override_by'));
 ELSE
 next_type:=na->>'type'; next_due:=(na->>'due_at')::timestamptz; explicit:=coalesce((na->>'explicit')::boolean,false); extra:=coalesce(na->'extra','{}'::jsonb);
 IF na->>'assignee' IS DISTINCT FROM 'owner' AND nullif(na->>'assignee_user_id','') IS NOT NULL THEN
 PERFORM set_config('alk.sales_assign_to',na->>'assignee_user_id',true);
 PERFORM set_config('alk.sales_assign_rule','catalog_assignee:'||(na->>'assignee'),true);
 END IF;
 END IF;
 IF next_type IS NOT NULL THEN
 task:=alkhoyool_private.sales_task(cid,next_type,next_due,event,extra||jsonb_build_object('previous_followup_id',NEW.id,'due_explicit',explicit,
 'next_action_rule',CASE WHEN jsonb_typeof(ov)='object' THEN 'override:'||coalesce(NEW.data->>'override_reason','?') ELSE na->>'rule' END));
 END IF;
 PERFORM set_config('alk.sales_assign_to','',true);
 PERFORM set_config('alk.sales_assign_rule','',true);
 RETURN NULL;
 END IF;
 -- Record activity cannot silently reopen a closed deal. A new human outcome
 -- is required, consistent with returning-customer intake.
 IF alkhoyool_private.sales_closed_stage(cat,c->>'client_stage') THEN RETURN NULL; END IF;
 anchor:=now();
 IF n='appointments' THEN
 appt:=NEW.id;
 IF TG_OP='INSERT' OR (NEW.data->>'appointment_date') IS DISTINCT FROM (OLD.data->>'appointment_date') THEN
 stage:='موعد زيارة'; status:=CASE WHEN NEW.data->>'appointment_status'='rescheduled' THEN 'تمت إعادة الجدولة' ELSE 'تم حجز موعد' END;
 milestone:='appointment_booked'; anchor:=(NEW.data->>'appointment_date')::timestamptz;
 ELSIF NEW.data->>'appointment_status'='confirmed' AND (OLD.data->>'appointment_status') IS DISTINCT FROM 'confirmed' THEN
 status:='تم تأكيد الحضور';
 ELSIF NEW.data->>'appointment_status'='no_show' AND (OLD.data->>'appointment_status') IS DISTINCT FROM 'no_show' THEN
 status:='لم يحضر الموعد'; milestone:='appointment_no_show';
 ELSIF NEW.data->>'appointment_status'='cancelled' AND (OLD.data->>'appointment_status') IS DISTINCT FROM 'cancelled' THEN
 status:='تم إلغاء الموعد'; milestone:='appointment_cancelled';
 -- An outcome that cancelled the appointment creates its own next task.
 skip_creates:=NEW.data->>'sales_outcome_followup_id' IS NOT NULL;
 END IF;
 ELSIF n='visits' AND TG_OP='INSERT' THEN
 stage:='زيارة'; status:='زار المشروع'; milestone:='visit_recorded';
 ELSIF n='offer_prices' AND NEW.data->>'offer_status' IN ('sent','accepted','signed') AND (TG_OP='INSERT' OR coalesce(OLD.data->>'offer_status','') NOT IN ('sent','accepted','signed')) THEN
 status:=CASE WHEN NEW.data->>'offer_status'='accepted' THEN 'تم قبول العرض' WHEN NEW.data->>'offer_status'='signed' THEN 'تم توقيع عرض السعر' ELSE 'تم إرسال عرض السعر' END;
 milestone:='offer_issued';
 ELSIF n='reservations' AND NEW.data->>'reservation_status' IN ('draft','confirmed') AND (TG_OP='INSERT' OR OLD.data->>'reservation_status' IS DISTINCT FROM NEW.data->>'reservation_status') THEN
 stage:=CASE WHEN NEW.data->>'reservation_status'='confirmed' THEN 'حجز' ELSE 'طلب حجز' END;
 status:=CASE WHEN NEW.data->>'reservation_status'='confirmed' THEN 'تم تأكيد الحجز' ELSE 'تم إنشاء طلب حجز' END;
 milestone:='reservation_created';
 ELSIF n='reservations' AND NEW.data->>'reservation_status' IN ('cancelled','expired') AND (TG_OP='INSERT' OR OLD.data->>'reservation_status' IS DISTINCT FROM NEW.data->>'reservation_status') THEN
 status:=CASE
 WHEN EXISTS(SELECT 1 FROM records other WHERE other.model_id=NEW.model_id AND other.id<>NEW.id AND alkhoyool_private.sales_id(other.data->'client_id')=cid::text AND other.data->>'reservation_status'='confirmed' AND (other.data->>'expires_at')::timestamptz>now()) THEN 'تم تأكيد الحجز'
 WHEN EXISTS(SELECT 1 FROM records other WHERE other.model_id=NEW.model_id AND other.id<>NEW.id AND alkhoyool_private.sales_id(other.data->'client_id')=cid::text AND other.data->>'reservation_status'='draft' AND (other.data->>'expires_at')::timestamptz>now()) THEN 'تم إنشاء طلب حجز'
 WHEN NEW.data->>'reservation_status'='cancelled' THEN 'تم إلغاء الحجز' ELSE 'انتهت مدة الحجز' END;
 IF status IN ('تم إلغاء الحجز','انتهت مدة الحجز') THEN milestone:='reservation_closed'; END IF;
 ELSIF n='financing' AND (TG_OP='INSERT' OR NEW.data->>'financing_status' IS DISTINCT FROM OLD.data->>'financing_status') THEN
 IF NEW.data->>'financing_status'='completed' THEN stage:='الإفراغ'; milestone:='financing_completed';
 ELSE stage:='تمويل'; status:=CASE WHEN NEW.data->>'financing_status'='bank_submitted' THEN 'البنك' WHEN NEW.data->>'financing_status'='valuation' THEN 'التقييم' ELSE 'تم بدء التمويل' END;
 milestone:='financing_started'; END IF;
 ELSIF n='ownership_transfer' AND (TG_OP='INSERT' OR NEW.data->>'transfer_status' IS DISTINCT FROM OLD.data->>'transfer_status') THEN
 IF NEW.data->>'transfer_status'='completed' THEN
 stage:='مغلق ناجح'; status:='تم الإفراغ'; milestone:='transfer_completed';
 ELSE stage:='الإفراغ';
 IF NEW.data->>'transfer_status'='form_issued' THEN status:='تم إصدار نموذج الإفراغ'; END IF;
 milestone:='transfer_started'; END IF;
 END IF;
 ms:=CASE WHEN milestone IS NOT NULL AND jsonb_typeof(cat->'milestones'->milestone)='object' THEN cat->'milestones'->milestone END;
 IF ms IS NOT NULL THEN
 IF ms->'supersedes'='"all"'::jsonb THEN PERFORM alkhoyool_private.sales_supersede(cid,NULL,milestone,NULL);
 ELSIF jsonb_typeof(ms->'supersedes')='array' THEN PERFORM alkhoyool_private.sales_supersede(cid,ms->'supersedes',milestone,NULL); END IF;
 END IF;
 IF n='visits' AND TG_OP='INSERT' THEN
 UPDATE records SET data=data||jsonb_build_object('appointment_status','completed','completed_by_visit_id',NEW.id)
 WHERE id=coalesce(nullif(NEW.data->>'appointment_id','')::uuid,(SELECT a.id FROM records a JOIN models m ON m.id=a.model_id WHERE m.name='appointments' AND alkhoyool_private.sales_id(a.data->'client_id')=cid::text
 AND coalesce(a.data->>'appointment_status','scheduled') IN ('scheduled','confirmed','rescheduled') AND abs(extract(epoch FROM ((a.data->>'appointment_date')::timestamptz-coalesce(nullif(NEW.data->>'scheduled_datetime','')::timestamptz,now()))))<259200 ORDER BY abs(extract(epoch FROM ((a.data->>'appointment_date')::timestamptz-now()))) LIMIT 1));
 END IF;
 IF alkhoyool_private.sales_stage_order(c->>'client_stage')>alkhoyool_private.sales_stage_order(stage) THEN stage:=NULL; END IF;
 IF stage IS NOT NULL OR status IS NOT NULL THEN UPDATE records SET data=data||jsonb_strip_nulls(jsonb_build_object('client_stage',stage,'client_status',status))
 ||CASE WHEN stage IS NOT NULL THEN jsonb_build_object('sales_milestones',coalesce(data->'sales_milestones','{}'::jsonb)||
 CASE WHEN coalesce(data->'sales_milestones','{}'::jsonb) ? stage THEN '{}'::jsonb ELSE jsonb_build_object(stage,now()) END) ELSE '{}'::jsonb END WHERE id=cid; END IF;
 IF ms IS NOT NULL AND NOT skip_creates AND jsonb_typeof(ms->'creates')='array' THEN
 owner:=alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(c->'client_owner'));
 FOR cr,idx IN SELECT x.value,x.ordinality FROM jsonb_array_elements(ms->'creates') WITH ORDINALITY x LOOP
 CONTINUE WHEN (cr->>'only_on_insert')::boolean IS TRUE AND TG_OP<>'INSERT';
 CONTINUE WHEN cr ? 'only_before_stage_order' AND alkhoyool_private.sales_stage_order(c->>'client_stage')>=(cr->>'only_before_stage_order')::int;
 CONTINUE WHEN (cr->>'only_if_future')::boolean IS TRUE AND NOT (anchor>now());
 latest:=CASE WHEN (cr->>'only_if_future')::boolean IS TRUE THEN anchor END;
 due:=alkhoyool_private.sales_due(ws,cr,anchor,owner,latest);
 IF (cr->>'not_before_now')::boolean IS TRUE THEN due:=greatest(now(),due); END IF;
 key:=CASE WHEN milestone='appointment_booked' THEN 'appointment:'||NEW.id::text||':'||anchor::text||':'||coalesce(cr->>'key',idx::text)
   ELSE n||':'||NEW.id::text||':'||coalesce(NEW.data->>'appointment_status',NEW.data->>'financing_status','created')||CASE WHEN cr ? 'key' THEN ':'||(cr->>'key') ELSE '' END END;
 extra:=CASE WHEN jsonb_typeof(cr->'set')='object' THEN cr->'set' ELSE '{}'::jsonb END
   ||CASE WHEN nullif(cr->>'link','') IS NOT NULL THEN jsonb_build_object(cr->>'link',NEW.id) ELSE '{}'::jsonb END
   ||CASE WHEN nullif(cr->>'priority','') IS NOT NULL THEN jsonb_build_object('priority',cr->>'priority') ELSE '{}'::jsonb END
   ||jsonb_build_object('next_action_rule','milestone:'||milestone||':'||coalesce(cr->>'key',idx::text),'due_explicit',latest IS NOT NULL);
 task:=alkhoyool_private.sales_task(cid,cr->>'type',due,key,extra);
 END LOOP;
 END IF;
 RETURN NULL;
END $$;

-- ---------------------------------------------------------------- intake
-- As before, plus: a customer's WhatsApp reply cancels the open task types
-- listed in catalog.milestones.customer_reply.supersedes (sequence steps).
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_intake(p_event text,p_source text,p_data jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE cid uuid; matches uuid[]; phone text; task uuid; existing uuid; c jsonb; stamp timestamptz; answered boolean; missed boolean;
BEGIN
 IF p_source NOT IN ('lead_form','campaign','whatsapp','whatsapp_ad','inbound_call','missed_call') OR length(trim(p_event))=0 THEN RAISE EXCEPTION 'Invalid intake source or event'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
 SELECT client_id INTO cid FROM alk_sales_interactions WHERE event_key=p_event; IF cid IS NOT NULL THEN RETURN cid; END IF;
 phone:=public.ksa_phone_canon(p_data->>'phone');
 IF phone IS NULL OR length(phone)<8 THEN RAISE EXCEPTION 'A valid phone is required'; END IF;
 SELECT array_agg(r.id ORDER BY r.created_at,r.id) INTO matches FROM records r JOIN models m ON m.id=r.model_id
 WHERE m.name='clients' AND public.ksa_phone_canon(r.data->>'phone_number')=phone;
 IF coalesce(array_length(matches,1),0)>1 THEN RAISE EXCEPTION 'Multiple clients match this phone; manager review required'; END IF;
 cid:=matches[1]; stamp:=coalesce(nullif(p_data->>'at','')::timestamptz,now());
 answered:=p_source='inbound_call' AND p_data->>'status'='completed'; missed:=p_source='missed_call';
 IF cid IS NULL THEN
 cid:=gen_random_uuid();
 INSERT INTO records(id,model_id,data) SELECT cid,id,jsonb_build_object('client_name',coalesce(p_data->>'name',phone),'phone_number',phone,
 'initial_action','none','creation_source',p_source,'client_sources',jsonb_build_array(p_source),
 'original_campaign_id',p_data->>'campaign_id','original_ad_id',p_data->>'ad_id','original_form_id',p_data->>'form_id',
 'main_project_id',p_data->>'main_project_id','campaign_id',p_data->>'campaign_id','ad_id',p_data->>'ad_id','form_id',p_data->>'form_id','form_project_id',p_data->>'project_id') FROM models WHERE name='clients';
 task:=alkhoyool_private.sales_task(cid,'appointment_booking_call',stamp,'initial:'||cid::text,
 jsonb_build_object('missed_call_id',CASE WHEN missed THEN p_data->>'call_id' END,'priority',CASE WHEN missed THEN 'high' ELSE 'normal' END,
 'initial_contact_satisfied',answered,'completed_by_call_id',CASE WHEN answered THEN p_data->>'call_id' END,
 'handled_by',CASE WHEN answered THEN p_data->>'agent_id' END));
 ELSE
 IF p_source IN ('whatsapp','whatsapp_ad') THEN
 UPDATE records SET data=data||jsonb_build_object('is_retired',false,'reactivated_at',stamp,'reactivation_source','whatsapp') WHERE id=cid AND data->>'is_retired'='true';
 SELECT f.id INTO existing FROM records f JOIN models m ON m.id=f.model_id WHERE m.name='followups'
 AND alkhoyool_private.sales_id(f.data->'client_id')=cid::text AND alkhoyool_private.sales_id(f.data->'followup_type')='whatsapp_follow_up'
 AND coalesce(f.data->>'followup_status','open') IN ('open','in_progress') ORDER BY f.created_at,f.id LIMIT 1;
 IF existing IS NULL THEN task:=alkhoyool_private.sales_task(cid,'whatsapp_follow_up',stamp,p_event,'{"whatsapp_state":"replied"}'); ELSE task:=existing; END IF;
 UPDATE records SET data=data||jsonb_build_object('whatsapp_state','replied','followup_status','open','client_messaged_at',stamp,'scheduled_datetime',stamp,'fired_at',NULL) WHERE id=task;
 PERFORM alkhoyool_private.sales_supersede(cid,coalesce((SELECT p.catalog->'milestones'->'customer_reply'->'supersedes' FROM alk_sales_policy p WHERE p.id),'[]'::jsonb),'customer_reply',task);
 ELSIF missed OR answered THEN
 SELECT f.id INTO existing FROM records f JOIN models m ON m.id=f.model_id WHERE m.name='followups'
 AND alkhoyool_private.sales_id(f.data->'client_id')=cid::text AND alkhoyool_private.sales_id(f.data->'followup_type')='appointment_booking_call'
 AND coalesce(f.data->>'followup_status','open') IN ('open','in_progress') ORDER BY f.created_at,f.id LIMIT 1;
 task:=coalesce(existing,alkhoyool_private.sales_task(cid,'appointment_booking_call',stamp,p_event));
 UPDATE records SET data=data||jsonb_build_object('missed_call_id',CASE WHEN missed THEN p_data->>'call_id' END,
 'priority',CASE WHEN missed THEN 'high' ELSE 'normal' END,'initial_contact_satisfied',answered,'handled_by',CASE WHEN answered THEN p_data->>'agent_id' END,
 'completed_by_call_id',CASE WHEN answered THEN p_data->>'call_id' END,'scheduled_datetime',stamp) WHERE id=task;
 END IF;
 END IF;
 SELECT data INTO c FROM records WHERE id=cid;
 IF answered AND nullif(p_data->>'agent_id','') IS NOT NULL AND alkhoyool_private.sales_routable((p_data->>'agent_id')::uuid,alkhoyool_private.sales_task_type_id(alkhoyool_private.workspace_of_kind('sales'),'appointment_booking_call')) THEN
 PERFORM set_config('alk.sales_reassigning','true',true);
 UPDATE records SET data=data||jsonb_build_object('sales_rep',p_data->>'agent_id','handled_by',p_data->>'agent_id','coverage',alkhoyool_private.sales_id(c->'client_owner') IS DISTINCT FROM p_data->>'agent_id',
 'original_allocation_agent',(SELECT agent_id FROM alk_sales_allocations WHERE task_id=task),'routing_reason','answered_inbound') WHERE id=task;
 PERFORM set_config('alk.sales_reassigning','false',true);
 END IF;
 INSERT INTO alk_sales_interactions(event_key,client_id,source,payload) VALUES(p_event,cid,p_source,p_data);
 IF answered AND nullif(p_data->>'outcome','') IS NOT NULL THEN
 UPDATE records SET data=data||coalesce(p_data->'outcome_fields','{}'::jsonb)||jsonb_build_object('call_result',p_data->>'outcome','actual_datetime',stamp,'followup_status','completed') WHERE id=task;
 END IF;
 RETURN cid;
END $$;

-- ---------------------------------------------------------------- catalog validation
CREATE FUNCTION alkhoyool_private.sales_action_yields(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT coalesce(jsonb_typeof(p) = 'object' AND (
  (nullif(p->>'create_followup_type','') IS NOT NULL AND coalesce(p->>'kind','create_followup') <> 'none')
  OR p->>'kind' = 'book_appointment'), false) $$;

-- Checks one next action (or a milestone task when p_milestone).
CREATE FUNCTION alkhoyool_private.sales_validate_action(p jsonb, p_path text, p_types text[], p_roles text[], p_milestone boolean) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE e text[] := '{}'; k text; unit text; v numeric; lo numeric; hi numeric; x jsonb; allowed text[]; val jsonb;
  protected text[] := ARRAY['client_id','client_name','client_phone','sales_rep','followup_type','followup_status','scheduled_datetime','sales_event_key',
    'allocation_day','routing_reason','coverage','handled_by','initial_contact_satisfied','call_result','actual_datetime','previous_followup_id','due_explicit'];
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RETURN ARRAY[p_path || ': the next action must be an object']; END IF;
  allowed := CASE WHEN p_milestone THEN ARRAY['type','key','delay','delay_days','at_time','coverage','priority','set','only_before_stage_order','only_on_insert','only_if_future','not_before_now','link','note_ar','note_en']
    ELSE ARRAY['kind','create_followup_type','delay_days','delay','at_time','coverage','assignee','priority','use_field','note_ar','note_en','variants','carry','set'] END;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF NOT k = ANY (allowed) THEN e := e || format('%s: unknown key "%s"', p_path, k); END IF;
  END LOOP;
  IF p_milestone THEN
    IF nullif(p->>'type','') IS NULL OR NOT (p->>'type') = ANY (p_types) THEN e := e || format('%s: unknown follow-up type "%s"', p_path, coalesce(p->>'type','')); END IF;
    IF p ? 'key' AND coalesce(p->>'key','') !~ '^[a-z0-9_]{1,20}$' THEN e := e || format('%s: key must be a short identifier', p_path); END IF;
    IF p ? 'link' AND coalesce(p->>'link','') NOT IN ('appointment_id','visit') THEN e := e || format('%s: link must be appointment_id or visit', p_path); END IF;
    IF p ? 'only_before_stage_order' AND (jsonb_typeof(p->'only_before_stage_order') <> 'number' OR (p->>'only_before_stage_order')::numeric NOT BETWEEN 0 AND 20) THEN
      e := e || format('%s: only_before_stage_order must be 0–20', p_path); END IF;
    FOREACH k IN ARRAY ARRAY['only_on_insert','only_if_future','not_before_now'] LOOP
      IF p ? k AND jsonb_typeof(p->k) <> 'boolean' THEN e := e || format('%s: %s must be true or false', p_path, k); END IF;
    END LOOP;
  ELSE
    IF p ? 'kind' AND coalesce(p->>'kind','') NOT IN ('create_followup','book_appointment','schedule_recontact','create_offer','none') THEN
      e := e || format('%s: unknown kind "%s"', p_path, p->>'kind'); END IF;
    IF coalesce(p->>'kind','') IN ('create_followup','schedule_recontact') AND nullif(p->>'create_followup_type','') IS NULL THEN
      e := e || format('%s: choose the follow-up type to create', p_path); END IF;
    IF nullif(p->>'create_followup_type','') IS NOT NULL AND NOT (p->>'create_followup_type') = ANY (p_types) THEN
      e := e || format('%s: unknown follow-up type "%s"', p_path, p->>'create_followup_type'); END IF;
    IF p ? 'use_field' AND coalesce(p->>'use_field','') NOT IN ('reschedule_contact_date','new_appointment_datetime') THEN
      e := e || format('%s: use_field must be reschedule_contact_date or new_appointment_datetime', p_path); END IF;
    IF p ? 'assignee' AND NOT (coalesce(p->>'assignee','') IN ('owner','responder') OR (p->>'assignee' LIKE 'role:%' AND substr(p->>'assignee', 6) = ANY (p_roles))) THEN
      e := e || format('%s: assignee must be owner, responder or role:<a Sales role key>', p_path); END IF;
    IF p ? 'variants' THEN
      IF jsonb_typeof(p->'variants') <> 'array' THEN e := e || format('%s: variants must be a list', p_path);
      ELSE
        FOR x IN SELECT value FROM jsonb_array_elements(p->'variants') LOOP
          IF jsonb_typeof(x) <> 'object' OR jsonb_typeof(x->'when') <> 'object' OR coalesce(x->'when'->>'field','') !~ '^[a-z_]{1,60}$'
             OR EXISTS (SELECT 1 FROM jsonb_object_keys(x->'when') w WHERE w NOT IN ('field','equals','present')) THEN
            e := e || format('%s: each variant needs when: {field, equals | present}', p_path);
          ELSE
            e := e || alkhoyool_private.sales_validate_action(x - 'when', p_path || ' (variant)', p_types, p_roles, false);
          END IF;
        END LOOP;
      END IF;
    END IF;
    IF p ? 'carry' AND (jsonb_typeof(p->'carry') <> 'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements(p->'carry') c WHERE jsonb_typeof(c) <> 'string' OR c #>> '{}' !~ '^[a-z_]{1,60}$' OR (c #>> '{}') = ANY (protected))) THEN
      e := e || format('%s: carry lists task field names', p_path); END IF;
  END IF;
  IF p ? 'delay' THEN
    IF jsonb_typeof(p->'delay') <> 'object' OR NOT (p->'delay' ? 'unit') OR EXISTS (SELECT 1 FROM jsonb_object_keys(p->'delay') d WHERE d NOT IN ('value','unit')) THEN
      e := e || format('%s: delay must be {value, unit}', p_path);
    ELSE
      unit := p->'delay'->>'unit';
      BEGIN v := coalesce((p->'delay'->>'value')::numeric, 0); EXCEPTION WHEN OTHERS THEN v := NULL; END;
      lo := CASE unit WHEN 'minutes' THEN 0 WHEN 'hours' THEN 0 WHEN 'days' THEN CASE WHEN p_milestone THEN -30 ELSE 0 END
                      WHEN 'at_time' THEN CASE WHEN p_milestone THEN -30 ELSE 0 END ELSE 0 END;
      hi := CASE unit WHEN 'minutes' THEN 1440 WHEN 'hours' THEN 168 WHEN 'days' THEN 365 WHEN 'at_time' THEN 365 ELSE 0 END;
      IF unit IS NULL OR unit NOT IN ('minutes','hours','days','next_period','next_open','at_time') THEN
        e := e || format('%s: unknown delay unit "%s"', p_path, coalesce(unit,''));
      ELSIF v IS NULL OR v <> round(v) OR v < lo OR v > hi THEN
        e := e || format('%s: a delay in %s must be a whole number from %s to %s', p_path, unit, lo, hi);
      END IF;
    END IF;
  END IF;
  IF p ? 'delay_days' THEN
    BEGIN v := (p->>'delay_days')::numeric; EXCEPTION WHEN OTHERS THEN v := NULL; END;
    IF v IS NULL OR v <> round(v) OR v < (CASE WHEN p_milestone THEN -30 ELSE 0 END) OR v > 365 THEN e := e || format('%s: delay_days must be a whole number of days up to 365', p_path); END IF;
  END IF;
  IF p ? 'at_time' AND coalesce(p->>'at_time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN e := e || format('%s: at_time must be HH:MM', p_path); END IF;
  IF p ? 'coverage' AND coalesce(p->>'coverage','') NOT IN ('sales','customer_service','any') THEN e := e || format('%s: coverage must be sales, customer_service or any', p_path); END IF;
  IF p ? 'priority' AND coalesce(p->>'priority','') NOT IN ('low','normal','high') THEN e := e || format('%s: priority must be low, normal or high', p_path); END IF;
  IF p ? 'set' THEN
    IF jsonb_typeof(p->'set') <> 'object' THEN e := e || format('%s: set must be an object', p_path);
    ELSE
      FOR k, val IN SELECT s.key, s.value FROM jsonb_each(p->'set') s LOOP
        IF k !~ '^[a-z_]{1,60}$' OR k = ANY (protected) OR jsonb_typeof(val) NOT IN ('string','number','boolean') THEN
          e := e || format('%s: set cannot write "%s"', p_path, k); END IF;
      END LOOP;
    END IF;
  END IF;
  FOREACH k IN ARRAY ARRAY['note_ar','note_en'] LOOP
    IF p ? k AND (jsonb_typeof(p->k) <> 'string' OR char_length(p->>k) > 300) THEN e := e || format('%s: %s must be text up to 300 characters', p_path, k); END IF;
  END LOOP;
  RETURN e;
END $$;

CREATE FUNCTION alkhoyool_private.sales_validate_outcome(o jsonb, p_type text, p_types text[], p_stages text[], p_roles text[]) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE e text[] := '{}'; k text; path text; na jsonb; om jsonb; yields boolean; terminal boolean; v numeric;
BEGIN
  IF jsonb_typeof(o) <> 'object' OR coalesce(o->>'value','') !~ '^[a-z0-9_]{1,60}$' THEN RETURN ARRAY[p_type || ': every outcome needs a value (a-z, 0-9, _)']; END IF;
  path := p_type || ' → ' || (o->>'value');
  FOR k IN SELECT jsonb_object_keys(o) LOOP
    IF k NOT IN ('value','requires','client_update_preview','next_action_preview','is_terminal','max_attempts','on_max_attempts','attempt_field','supersedes','waiting','appointment_status') THEN
      e := e || format('%s: unknown key "%s"', path, k); END IF;
  END LOOP;
  IF o ? 'requires' AND (jsonb_typeof(o->'requires') <> 'object' OR EXISTS (SELECT 1 FROM jsonb_each(o->'requires') r
      WHERE r.key NOT IN ('actual_datetime','appointment_id','appointment_created','visit','reschedule_contact_date','new_appointment_datetime','lost_reason','outcome_notes','client_request_ready')
         OR jsonb_typeof(r.value) <> 'boolean')) THEN
    e := e || format('%s: requires lists known fields as true/false', path); END IF;
  IF o ? 'client_update_preview' THEN
    IF jsonb_typeof(o->'client_update_preview') <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(o->'client_update_preview') x WHERE x NOT IN ('stage','status','note_ar','note_en')) THEN
      e := e || format('%s: client_update_preview has stage, status and notes only', path);
    ELSIF nullif(o->'client_update_preview'->>'stage','') IS NOT NULL AND NOT (o->'client_update_preview'->>'stage') = ANY (p_stages) THEN
      e := e || format('%s: unknown stage "%s"', path, o->'client_update_preview'->>'stage');
    END IF;
  END IF;
  IF o ? 'is_terminal' AND jsonb_typeof(o->'is_terminal') <> 'boolean' THEN e := e || format('%s: is_terminal must be true or false', path); END IF;
  IF o ? 'waiting' AND coalesce(o->>'waiting','') NOT IN ('appointment','existing_work','customer_reply') THEN e := e || format('%s: waiting must be appointment, existing_work or customer_reply', path); END IF;
  IF o ? 'appointment_status' AND coalesce(o->>'appointment_status','') NOT IN ('confirmed','rescheduled','cancelled') THEN e := e || format('%s: appointment_status must be confirmed, rescheduled or cancelled', path); END IF;
  IF o ? 'attempt_field' AND coalesce(o->>'attempt_field','') !~ '^[a-z_]{1,60}$' THEN e := e || format('%s: attempt_field must be a task field name', path); END IF;
  IF o ? 'supersedes' AND (jsonb_typeof(o->'supersedes') <> 'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(o->'supersedes') s WHERE NOT s = ANY (p_types))) THEN
    e := e || format('%s: supersedes lists follow-up types of this catalog', path); END IF;
  na := o->'next_action_preview';
  IF na IS NOT NULL THEN e := e || alkhoyool_private.sales_validate_action(na, path, p_types, p_roles, false); END IF;
  terminal := coalesce((o->>'is_terminal')::boolean, false);
  yields := alkhoyool_private.sales_action_yields(na) OR nullif(o->>'waiting','') IS NOT NULL;
  IF NOT terminal AND NOT yields THEN
    e := e || format('%s: a non-terminal outcome needs a next action, a waiting state or an appointment', path); END IF;
  IF o ? 'max_attempts' THEN
    BEGIN v := (o->>'max_attempts')::numeric; EXCEPTION WHEN OTHERS THEN v := NULL; END;
    IF v IS NULL OR v <> round(v) OR v < 1 OR v > 50 THEN e := e || format('%s: max_attempts must be 1–50', path); END IF;
    om := o->'on_max_attempts';
    IF om IS NULL OR jsonb_typeof(om) <> 'object' THEN e := e || format('%s: say what happens at the maximum (on_max_attempts)', path);
    ELSE
      IF EXISTS (SELECT 1 FROM jsonb_object_keys(om) x WHERE x NOT IN ('status','next_action','note_ar','note_en')) THEN e := e || format('%s: on_max_attempts has status, next_action and notes only', path); END IF;
      IF jsonb_typeof(om->'next_action') = 'object' THEN e := e || alkhoyool_private.sales_validate_action(om->'next_action', path || ' (at maximum)', p_types, p_roles, false); END IF;
      IF NOT terminal AND NOT (alkhoyool_private.sales_action_yields(CASE WHEN om ? 'next_action' THEN om->'next_action' ELSE na END) OR nullif(o->>'waiting','') IS NOT NULL) THEN
        e := e || format('%s: at the maximum attempts the client would have no next action', path); END IF;
    END IF;
  ELSIF o ? 'on_max_attempts' THEN
    e := e || format('%s: on_max_attempts needs max_attempts', path);
  END IF;
  RETURN e;
END $$;

-- Every problem with a catalog (empty = valid): shape, unknown keys, stages
-- and follow-up types it references, delays in range, every follow-up type an
-- active Sales task type, no dead-end outcome, timings that still find their
-- follow-up types.
CREATE FUNCTION alkhoyool_private.sales_catalog_validate(p jsonb) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE e text[] := '{}'; ws uuid := alkhoyool_private.workspace_of_kind('sales'); k text; t jsonb; o jsonb; s jsonb; types text[]; stages text[]; roles text[];
  seen text[] := '{}'; outs text[]; label text; m record; cr jsonb; cfg jsonb; x text;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RETURN ARRAY['The catalog must be an object']; END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF k NOT IN ('stages','followup_types','milestones') THEN e := e || format('Unknown catalog key "%s"', k); END IF;
  END LOOP;
  IF jsonb_typeof(p->'stages') IS DISTINCT FROM 'array' OR jsonb_typeof(p->'followup_types') IS DISTINCT FROM 'array' THEN
    RETURN e || 'The catalog needs a list of stages and a list of follow-up types'::text; END IF;
  SELECT coalesce(array_agg(x2->>'type'), '{}') INTO types FROM jsonb_array_elements(p->'followup_types') x2 WHERE jsonb_typeof(x2) = 'object';
  SELECT coalesce(array_agg(x2->>'value'), '{}') INTO stages FROM jsonb_array_elements(p->'stages') x2 WHERE jsonb_typeof(x2) = 'object';
  SELECT coalesce(array_agg(r.key), '{}') INTO roles FROM public.alk_workspace_roles r WHERE r.workspace_id = ws AND r.key IS NOT NULL;
  FOR s IN SELECT value FROM jsonb_array_elements(p->'stages') LOOP
    IF jsonb_typeof(s) <> 'object' OR nullif(s->>'value','') IS NULL THEN e := e || 'Every stage needs a value'::text; CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_object_keys(s) x2 WHERE x2 NOT IN ('value','label_ar','label_en','order','color','followup_types','is_suspended')) THEN
      e := e || format('Stage %s: unknown key', s->>'value'); END IF;
    IF jsonb_typeof(s->'order') <> 'number' THEN e := e || format('Stage %s: order must be a number', s->>'value'); END IF;
    IF jsonb_typeof(coalesce(s->'followup_types','[]'::jsonb)) <> 'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(s->'followup_types','[]'::jsonb)) y WHERE NOT y = ANY (types)) THEN
      e := e || format('Stage %s: lists a follow-up type that is not in the catalog', s->>'value'); END IF;
  END LOOP;
  IF (SELECT count(*) <> count(DISTINCT v) FROM unnest(stages) v) THEN e := e || 'Stage values must be unique'::text; END IF;
  FOR t IN SELECT value FROM jsonb_array_elements(p->'followup_types') LOOP
    label := coalesce(nullif(t->>'type',''), '?');
    IF jsonb_typeof(t) <> 'object' OR label !~ '^[a-z0-9_]{1,60}$' THEN e := e || format('Follow-up type "%s": the key must use a-z, 0-9 and _', label); CONTINUE; END IF;
    IF label = ANY (seen) THEN e := e || format('Follow-up type %s appears twice', label); END IF;
    seen := seen || label;
    FOR k IN SELECT jsonb_object_keys(t) LOOP
      IF k NOT IN ('type','label_ar','label_en','objective_ar','objective_en','primary_channel','stage','context_blocks','preference_summary_fields',
                   'allowed_outcomes','system_outcomes','keep_due','script') THEN e := e || format('%s: unknown key "%s"', label, k); END IF;
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM public.alk_task_types tt WHERE tt.workspace_id = ws AND tt.key = label AND tt.active) THEN
      e := e || format('%s: not an active Sales task type (add or switch it on in Task types & workflows)', label); END IF;
    IF nullif(t->>'label_en','') IS NULL OR nullif(t->>'label_ar','') IS NULL THEN e := e || format('%s: needs English and Arabic labels', label); END IF;
    IF nullif(t->>'stage','') IS NOT NULL AND NOT (t->>'stage') = ANY (stages) THEN e := e || format('%s: unknown stage "%s"', label, t->>'stage'); END IF;
    IF t ? 'primary_channel' AND coalesce(t->>'primary_channel','') NOT IN ('call','whatsapp','manual') THEN e := e || format('%s: channel must be call, whatsapp or manual', label); END IF;
    IF t ? 'keep_due' AND jsonb_typeof(t->'keep_due') <> 'boolean' THEN e := e || format('%s: keep_due must be true or false', label); END IF;
    IF jsonb_typeof(t->'allowed_outcomes') IS DISTINCT FROM 'array' OR jsonb_array_length(t->'allowed_outcomes') = 0 THEN
      e := e || format('%s: needs at least one outcome', label); CONTINUE; END IF;
    IF t ? 'system_outcomes' AND jsonb_typeof(t->'system_outcomes') <> 'array' THEN e := e || format('%s: system_outcomes must be a list', label); CONTINUE; END IF;
    outs := '{}';
    FOR o IN SELECT value FROM jsonb_array_elements(t->'allowed_outcomes' || coalesce(t->'system_outcomes', '[]'::jsonb)) LOOP
      IF (o->>'value') = ANY (outs) THEN e := e || format('%s: outcome %s appears twice', label, o->>'value'); END IF;
      outs := outs || (o->>'value');
      e := e || alkhoyool_private.sales_validate_outcome(o, label, types, stages, roles);
    END LOOP;
  END LOOP;
  IF p ? 'milestones' THEN
    IF jsonb_typeof(p->'milestones') <> 'object' THEN e := e || 'milestones must be an object'::text;
    ELSE
      FOR m IN SELECT key, value FROM jsonb_each(p->'milestones') LOOP
        IF m.key NOT IN ('appointment_booked','appointment_no_show','appointment_cancelled','visit_recorded','offer_issued','reservation_created',
                         'reservation_closed','financing_started','financing_completed','transfer_started','transfer_completed','customer_reply') THEN
          e := e || format('Unknown milestone "%s"', m.key); CONTINUE; END IF;
        IF jsonb_typeof(m.value) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(m.value) x2 WHERE x2 NOT IN ('label_en','label_ar','supersedes','creates')) THEN
          e := e || format('Milestone %s: label_en, label_ar, supersedes and creates only', m.key); CONTINUE; END IF;
        IF m.value ? 'supersedes' AND m.value->'supersedes' <> '"all"'::jsonb AND (jsonb_typeof(m.value->'supersedes') <> 'array'
           OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(m.value->'supersedes') y WHERE NOT y = ANY (types))) THEN
          e := e || format('Milestone %s: supersedes is "all" or a list of catalog follow-up types', m.key); END IF;
        IF m.value ? 'creates' THEN
          IF jsonb_typeof(m.value->'creates') <> 'array' THEN e := e || format('Milestone %s: creates must be a list', m.key);
          ELSE
            FOR cr IN SELECT value FROM jsonb_array_elements(m.value->'creates') LOOP
              e := e || alkhoyool_private.sales_validate_action(cr, 'Milestone ' || m.key, types, roles, true);
            END LOOP;
          END IF;
        END IF;
      END LOOP;
    END IF;
  END IF;
  cfg := alkhoyool_private.sales_config();
  FOR x IN SELECT jsonb_array_elements_text(cfg->'live_response_types') UNION SELECT cfg->>'backstop_followup_type' UNION SELECT cfg->>'backstop_no_show_type' LOOP
    IF NOT x = ANY (types) THEN e := e || format('Sales timings use follow-up type "%s", which this catalog does not have', x); END IF;
  END LOOP;
  RETURN e;
END $$;

-- ---------------------------------------------------------------- catalog RPCs
CREATE FUNCTION alkhoyool_private.sales_catalog_read() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); conf boolean;
BEGIN
  conf := ws IS NOT NULL AND alkhoyool_private.can_configure(ws);
  IF NOT (alkhoyool_private.sales_member() OR conf) THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'catalog', (SELECT catalog FROM public.alk_sales_policy WHERE id),
    'config', alkhoyool_private.sales_config(),
    'timezone', alkhoyool_private.ws_tz(ws),
    'can_manage', alkhoyool_private.can_in(ws, 'workspace.settings.manage') <> 'none',
    'current_version', (SELECT max(id) FROM public.alk_sales_policy_versions),
    'task_types', coalesce((SELECT jsonb_agg(jsonb_build_object('key', tt.key, 'name_en', tt.name_en, 'name_ar', tt.name_ar, 'active', tt.active) ORDER BY tt.sort, tt.key)
      FROM public.alk_task_types tt WHERE tt.workspace_id = ws), '[]'::jsonb),
    'roles', coalesce((SELECT jsonb_agg(jsonb_build_object('key', r.key, 'name_en', r.name_en, 'name_ar', r.name_ar) ORDER BY r.created_at, r.key)
      FROM public.alk_workspace_roles r WHERE r.workspace_id = ws AND r.key IS NOT NULL), '[]'::jsonb));
END $$;

CREATE FUNCTION alkhoyool_private.sales_catalog_versions(p_limit int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales');
BEGIN
  IF ws IS NULL OR NOT alkhoyool_private.can_configure(ws) THEN RAISE EXCEPTION 'Workspace settings access required' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'saved_at', v.saved_at, 'saved_by', v.saved_by, 'saved_by_name_en', u.name_en,
      'saved_by_name_ar', u.name_ar, 'note', v.note, 'restored_from', v.restored_from) ORDER BY v.id DESC)
    FROM (SELECT * FROM public.alk_sales_policy_versions ORDER BY id DESC LIMIT greatest(1, least(coalesce(p_limit, 30), 200))) v
    LEFT JOIN public.users u ON u.id = v.saved_by), '[]'::jsonb);
END $$;

-- Validate, version, apply and audit a catalog. Internal: the save and restore
-- entry points check who may call.
CREATE FUNCTION alkhoyool_private.sales_catalog_store(p_catalog jsonb, p_note text, p_restored bigint) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); me uuid := alkhoyool_private.app_user_id(); errs text[]; vid bigint; current jsonb;
  note text := nullif(btrim(coalesce(p_note, '')), ''); changed jsonb;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Active account required' USING ERRCODE = '42501'; END IF;
  IF ws IS NULL THEN RAISE EXCEPTION 'Unknown workspace' USING ERRCODE = 'P0002'; END IF;
  PERFORM alkhoyool_private.require(ws, 'workspace.settings.manage');
  IF char_length(coalesce(note, '')) > 500 THEN RAISE EXCEPTION 'The note is too long'; END IF;
  SELECT catalog INTO current FROM public.alk_sales_policy WHERE id FOR UPDATE;
  errs := alkhoyool_private.sales_catalog_validate(p_catalog);
  IF cardinality(errs) > 0 THEN
    RAISE EXCEPTION 'The catalog was not saved: %', array_to_string(errs, '; ') USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(jsonb_agg(x->>'type'), '[]'::jsonb) INTO changed FROM jsonb_array_elements(p_catalog->'followup_types') x
   WHERE x IS DISTINCT FROM alkhoyool_private.sales_type_config(current, x->>'type');
  INSERT INTO public.alk_sales_policy_versions(catalog, saved_by, note, restored_from) VALUES (p_catalog, me, note, p_restored) RETURNING id INTO vid;
  UPDATE public.alk_sales_policy SET catalog = p_catalog WHERE id;
  INSERT INTO public.alk_access_audit(actor_user_id, workspace_id, action, payload)
  VALUES (me, ws, CASE WHEN p_restored IS NULL THEN 'sales_catalog_save' ELSE 'sales_catalog_restore' END,
    jsonb_build_object('version', vid, 'note', note, 'restored_from', p_restored, 'changed_types', changed,
      'milestones_changed', (p_catalog->'milestones') IS DISTINCT FROM (current->'milestones')));
  RETURN alkhoyool_private.sales_catalog_read() || jsonb_build_object('saved_version', vid);
END $$;

CREATE FUNCTION alkhoyool_private.sales_catalog_save(p_catalog jsonb, p_note text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$ SELECT alkhoyool_private.sales_catalog_store(p_catalog, p_note, NULL) $$;

CREATE FUNCTION alkhoyool_private.sales_catalog_restore(p_version bigint, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE c jsonb;
BEGIN
  SELECT catalog INTO c FROM public.alk_sales_policy_versions WHERE id = p_version;
  IF c IS NULL THEN RAISE EXCEPTION 'Unknown catalog version' USING ERRCODE = 'P0002'; END IF;
  RETURN alkhoyool_private.sales_catalog_store(c, coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Restored version ' || p_version), p_version);
END $$;

-- Sales timings (alk_sales_policy.config) from Settings → Workspaces → Sales,
-- without touching the legacy page's agents and project mappings.
CREATE FUNCTION alkhoyool_private.sales_timing_save(p_policy jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); me uuid := alkhoyool_private.app_user_id();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Active account required' USING ERRCODE = '42501'; END IF;
  PERFORM alkhoyool_private.require(ws, 'workspace.settings.manage');
  IF p_policy IS NULL OR jsonb_typeof(p_policy) <> 'object' THEN RAISE EXCEPTION 'Invalid sales policy: it must be an object'; END IF;
  UPDATE public.alk_sales_policy SET config = alkhoyool_private.sales_policy_normalize(config || p_policy) WHERE id;
  INSERT INTO public.alk_access_audit(actor_user_id, workspace_id, action, payload) VALUES (me, ws, 'sales_timing_save', p_policy);
  RETURN alkhoyool_private.sales_catalog_read();
END $$;

-- What the completion screen shows before saving: the same computation the
-- engine runs (live catalog, coverage, absence cover), for a task the caller sees.
CREATE FUNCTION alkhoyool_private.sales_next_action_preview(p_task uuid, p_outcome text, p_fields jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE t public.records%ROWTYPE; cid uuid; d jsonb; na jsonb; ws uuid := alkhoyool_private.workspace_of_kind('sales'); f jsonb := coalesce(p_fields, '{}'::jsonb);
  cat jsonb; who uuid; cover uuid;
BEGIN
  SELECT r.* INTO t FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_task AND m.name = 'followups';
  IF t.id IS NULL OR NOT alkhoyool_private.sales_member() OR NOT alkhoyool_private.sales_record_access(t.model_id, t.id, t.data) THEN
    RAISE EXCEPTION 'Task access denied' USING ERRCODE = '42501'; END IF;
  cid := nullif(alkhoyool_private.sales_id(t.data->'client_id'), '')::uuid;
  d := t.data || jsonb_strip_nulls(jsonb_build_object('reschedule_contact_date', f->'reschedule_contact_date', 'new_appointment_datetime', f->'new_appointment_datetime'))
       || jsonb_build_object('call_result', p_outcome);
  na := alkhoyool_private.sales_next_action(d, cid, now());
  SELECT catalog INTO cat FROM public.alk_sales_policy WHERE id;
  who := coalesce(alkhoyool_private.lz_uuid(na->>'assignee_user_id'), alkhoyool_private.lz_uuid(na->>'owner_user_id'));
  IF who IS NOT NULL AND na->>'due_at' IS NOT NULL THEN
    SELECT a.cover_user_id INTO cover FROM public.alk_member_absences a WHERE a.workspace_id = ws AND a.user_id = who
      AND a.starts_at <= (na->>'due_at')::timestamptz AND (na->>'due_at')::timestamptz < a.ends_at AND a.cover_user_id IS NOT NULL ORDER BY a.starts_at DESC LIMIT 1;
  END IF;
  RETURN (na - 'extra') || jsonb_build_object(
    'type_label_en', alkhoyool_private.sales_type_config(cat, na->>'type')->>'label_en',
    'type_label_ar', alkhoyool_private.sales_type_config(cat, na->>'type')->>'label_ar',
    'person_user_id', coalesce(cover, who), 'covering_for', CASE WHEN cover IS NOT NULL THEN who END,
    'person_name_en', (SELECT u.name_en FROM public.users u WHERE u.id = coalesce(cover, who)),
    'person_name_ar', (SELECT u.name_ar FROM public.users u WHERE u.id = coalesce(cover, who)),
    'timezone', alkhoyool_private.ws_tz(ws));
END $$;

-- ---------------------------------------------------------------- invariant backstop
-- Active, non-terminal, non-retired clients with no open task, no upcoming
-- appointment (still inside its no-show grace) and no dated waiting
-- checkpoint (a waiting task is an open task), quiet for at least p_grace.
CREATE FUNCTION alkhoyool_private.sales_stranded(p_now timestamptz, p_grace interval)
RETURNS TABLE (client_id uuid, owner_id uuid, quiet_since timestamptz, last_appointment_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
  WITH pol AS (SELECT p.catalog AS cat, alkhoyool_private.sales_config() AS cfg FROM public.alk_sales_policy p WHERE p.id),
  active_stages AS (
    SELECT s->>'value' AS v FROM pol, jsonb_array_elements(pol.cat->'stages') s
     WHERE jsonb_array_length(coalesce(s->'followup_types','[]'::jsonb)) > 0 AND NOT coalesce((s->>'is_suspended')::boolean, false)),
  tasks AS (
    SELECT alkhoyool_private.sales_id(t.data->'client_id') AS cid,
      bool_or(coalesce(t.data->>'followup_status','open') IN ('open','in_progress','scheduled')) AS has_open,
      max(greatest(t.updated_at, t.created_at)) AS last_at
    FROM public.records t WHERE t.model_id = (SELECT id FROM public.models WHERE name = 'followups') GROUP BY 1),
  appts AS (
    SELECT alkhoyool_private.sales_id(a.data->'client_id') AS cid,
      bool_or(coalesce(a.data->>'appointment_status','scheduled') IN ('scheduled','confirmed','rescheduled')
        AND (a.data->>'appointment_date')::timestamptz + make_interval(hours => (SELECT (pol.cfg->>'no_show_hours')::int FROM pol)) > p_now) AS upcoming,
      (array_agg(a.data->>'appointment_status' ORDER BY (a.data->>'appointment_date')::timestamptz DESC))[1] AS last_status
    FROM public.records a WHERE a.model_id = (SELECT id FROM public.models WHERE name = 'appointments') AND nullif(a.data->>'appointment_date','') IS NOT NULL GROUP BY 1)
  SELECT c.id, alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(c.data->'client_owner')), greatest(c.created_at, tk.last_at), ap.last_status
  FROM public.records c
  LEFT JOIN tasks tk ON tk.cid = c.id::text
  LEFT JOIN appts ap ON ap.cid = c.id::text
  WHERE c.model_id = (SELECT id FROM public.models WHERE name = 'clients')
    AND coalesce(c.data->>'is_retired','false') <> 'true'
    AND coalesce(nullif(c.data->>'client_stage',''), (SELECT alkhoyool_private.sales_first_stage(pol.cat) FROM pol)) IN (SELECT v FROM active_stages)
    AND NOT coalesce(tk.has_open, false) AND NOT coalesce(ap.upcoming, false)
    AND greatest(c.created_at, tk.last_at) <= p_now - p_grace
$$;

CREATE FUNCTION alkhoyool_private.sales_backstop_tick(p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE cfg jsonb := alkhoyool_private.sales_config(); ws uuid := alkhoyool_private.workspace_of_kind('sales'); s record; typ text; due timestamptz;
  task uuid; created int := 0; failed int := 0; total int;
BEGIN
  SELECT count(*) INTO total FROM alkhoyool_private.sales_stranded(p_now, make_interval(mins => (cfg->>'backstop_grace_minutes')::int));
  IF NOT (cfg->>'backstop_enabled')::boolean THEN RETURN jsonb_build_object('stranded', total, 'created', 0, 'enabled', false); END IF;
  FOR s IN SELECT * FROM alkhoyool_private.sales_stranded(p_now, make_interval(mins => (cfg->>'backstop_grace_minutes')::int))
            ORDER BY quiet_since NULLS FIRST, client_id LIMIT (cfg->>'backstop_max_per_tick')::int LOOP
    typ := CASE WHEN s.last_appointment_status = 'no_show' THEN cfg->>'backstop_no_show_type' ELSE cfg->>'backstop_followup_type' END;
    BEGIN
      due := alkhoyool_private.sales_due(ws, '{"delay":{"value":0,"unit":"next_open"}}'::jsonb, p_now, s.owner_id);
      task := alkhoyool_private.sales_task(s.client_id, typ, due, 'backstop:' || s.client_id || ':' || floor(extract(epoch FROM p_now) / 60)::bigint,
        jsonb_build_object('level_zero_rule', 'backstop', 'next_action_rule', 'backstop:no_next_action'));
      INSERT INTO public.alk_next_action_events(at, client_id, task_id, kind, rule, detail)
      VALUES (p_now, s.client_id, task, 'backstop', 'config.backstop_grace_minutes',
        jsonb_build_object('type', typ, 'due_at', due, 'quiet_since', s.quiet_since, 'last_appointment_status', s.last_appointment_status, 'owner', s.owner_id));
      created := created + 1;
    EXCEPTION WHEN OTHERS THEN
      failed := failed + 1;
      PERFORM alkhoyool_private.lz_alert('level_zero_backstop_failed', 'error', jsonb_build_object('client_id', s.client_id, 'error', SQLERRM));
    END;
  END LOOP;
  RETURN jsonb_build_object('stranded', total, 'created', created, 'failed', failed);
END $$;

-- ---------------------------------------------------------------- overdue escalation
-- Open tasks past their due time keep that due time. The assignee is told
-- after overdue_notify_assignee_minutes, the supervisor after
-- overdue_escalate_minutes; each once per task and due time. Tasks waiting
-- for a customer's WhatsApp reply are excluded (the sweep handles them).
CREATE FUNCTION alkhoyool_private.sales_overdue_tick(p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE cfg jsonb := alkhoyool_private.sales_config(); ws uuid := alkhoyool_private.workspace_of_kind('sales'); t record; rep uuid; sup uuid; due timestamptz;
  notify interval := make_interval(mins => (cfg->>'overdue_notify_assignee_minutes')::int); escalate interval := make_interval(mins => (cfg->>'overdue_escalate_minutes')::int);
  label text; tz text := alkhoyool_private.ws_tz(ws); assignee int := 0; supervisor int := 0; stamp text;
BEGIN
  FOR t IN SELECT r.id, r.data FROM public.records r
     WHERE r.model_id = (SELECT id FROM public.models WHERE name = 'followups')
       AND coalesce(r.data->>'followup_status','open') IN ('open','in_progress')
       AND coalesce(r.data->>'whatsapp_state','') <> 'message_sent_waiting_response'
       AND nullif(r.data->>'scheduled_datetime','') IS NOT NULL
       AND (r.data->>'scheduled_datetime')::timestamptz + notify <= p_now
     ORDER BY (r.data->>'scheduled_datetime')::timestamptz LOOP
    due := (t.data->>'scheduled_datetime')::timestamptz;
    rep := alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(t.data->'sales_rep'));
    label := coalesce(nullif(t.data->>'client_name',''), nullif(t.data->>'client_phone',''), t.id::text);
    stamp := to_char(due AT TIME ZONE tz, 'YYYY-MM-DD HH24:MI');
    IF rep IS NOT NULL AND alkhoyool_private.lz_notify(rep, 'level_zero_overdue', 'Overdue task: ' || label, 'مهمة متأخرة: ' || label,
         'It was due ' || stamp || '. The due time is kept.', 'كانت مستحقة ' || stamp || '. لا يتغير الموعد.',
         '/model/followups/' || t.id, 'overdue_assignee:' || t.id || ':' || floor(extract(epoch FROM due))::bigint, p_now) THEN
      assignee := assignee + 1;
      INSERT INTO public.alk_next_action_events(at, client_id, task_id, kind, rule, detail)
      VALUES (p_now, nullif(alkhoyool_private.sales_id(t.data->'client_id'),'')::uuid, t.id, 'overdue_assignee', 'config.overdue_notify_assignee_minutes', jsonb_build_object('due_at', due, 'user', rep));
    END IF;
    IF due + escalate <= p_now OR rep IS NULL THEN
      sup := alkhoyool_private.ws_supervisor(ws, rep);
      IF sup IS NOT NULL AND alkhoyool_private.lz_notify(sup, 'level_zero_overdue_escalation', 'Overdue task escalated: ' || label, 'تصعيد مهمة متأخرة: ' || label,
           'Due ' || stamp || CASE WHEN rep IS NULL THEN ', unassigned.' ELSE '.' END, 'مستحقة ' || stamp || CASE WHEN rep IS NULL THEN '، بلا مسؤول.' ELSE '.' END,
           '/model/followups/' || t.id, 'overdue_supervisor:' || t.id || ':' || floor(extract(epoch FROM due))::bigint, p_now) THEN
        supervisor := supervisor + 1;
        INSERT INTO public.alk_next_action_events(at, client_id, task_id, kind, rule, detail)
        VALUES (p_now, nullif(alkhoyool_private.sales_id(t.data->'client_id'),'')::uuid, t.id, 'overdue_supervisor', 'config.overdue_escalate_minutes', jsonb_build_object('due_at', due, 'user', sup, 'assignee', rep));
      END IF;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('assignee_notified', assignee, 'supervisor_notified', supervisor);
END $$;

CREATE OR REPLACE FUNCTION public.alk_ops_tick(p_now timestamptz DEFAULT now()) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE result jsonb := jsonb_build_object('at', p_now, 'sales_sweep', public.alk_sales_sweep(p_now));
BEGIN
  BEGIN
    result := result || jsonb_build_object('responses', alkhoyool_private.response_tick(p_now));
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object('responses_error', SQLERRM);
    PERFORM alkhoyool_private.lz_alert('level_zero_tick_failed', 'error', jsonb_build_object('step', 'responses', 'error', SQLERRM));
  END;
  BEGIN
    result := result || jsonb_build_object('health', alkhoyool_private.health_tick(p_now));
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object('health_error', SQLERRM);
    PERFORM alkhoyool_private.lz_alert('level_zero_tick_failed', 'error', jsonb_build_object('step', 'health', 'error', SQLERRM));
  END;
  BEGIN
    result := result || jsonb_build_object('next_action', alkhoyool_private.sales_backstop_tick(p_now));
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object('next_action_error', SQLERRM);
    PERFORM alkhoyool_private.lz_alert('level_zero_tick_failed', 'error', jsonb_build_object('step', 'next_action', 'error', SQLERRM));
  END;
  BEGIN
    result := result || jsonb_build_object('overdue', alkhoyool_private.sales_overdue_tick(p_now));
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object('overdue_error', SQLERRM);
    PERFORM alkhoyool_private.lz_alert('level_zero_tick_failed', 'error', jsonb_build_object('step', 'overdue', 'error', SQLERRM));
  END;
  RETURN result;
END $$;

-- Counts for dashboards (Phase 5): clients without a next action, overdue
-- work and what the backstop did today. Managers (and those who assign work)
-- see the team; everyone else their own overdue work.
CREATE FUNCTION alkhoyool_private.sales_next_action_board(p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.sales_actor(); ws uuid := alkhoyool_private.workspace_of_kind('sales'); mgr boolean; cfg jsonb := alkhoyool_private.sales_config();
  tz text := alkhoyool_private.ws_tz(ws); day0 timestamptz;
BEGIN
  IF me IS NULL OR NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE = '42501'; END IF;
  mgr := alkhoyool_private.sales_manager() OR alkhoyool_private.has('sales', 'followups.assign');
  day0 := (p_now AT TIME ZONE tz)::date::timestamp AT TIME ZONE tz;
  RETURN jsonb_build_object('now', p_now, 'is_manager', mgr, 'grace_minutes', (cfg->>'backstop_grace_minutes')::int,
    'stranded_now', CASE WHEN mgr THEN (SELECT count(*) FROM alkhoyool_private.sales_stranded(p_now, interval '0')) END,
    'stranded_past_grace', CASE WHEN mgr THEN (SELECT count(*) FROM alkhoyool_private.sales_stranded(p_now, make_interval(mins => (cfg->>'backstop_grace_minutes')::int))) END,
    'stranded', CASE WHEN mgr THEN coalesce((SELECT jsonb_agg(jsonb_build_object('client_id', s.client_id, 'client_name', c.data->>'client_name', 'owner_id', s.owner_id,
        'quiet_since', s.quiet_since) ORDER BY s.quiet_since) FROM (SELECT * FROM alkhoyool_private.sales_stranded(p_now, interval '0') ORDER BY quiet_since LIMIT 100) s
        JOIN public.records c ON c.id = s.client_id), '[]'::jsonb) END,
    'overdue', (SELECT jsonb_build_object('count', count(*),
        'past_assignee_notice', count(*) FILTER (WHERE x.due + make_interval(mins => (cfg->>'overdue_notify_assignee_minutes')::int) <= p_now),
        'escalated', count(*) FILTER (WHERE x.due + make_interval(mins => (cfg->>'overdue_escalate_minutes')::int) <= p_now))
      FROM (SELECT (r.data->>'scheduled_datetime')::timestamptz AS due FROM public.records r
        WHERE r.model_id = (SELECT id FROM public.models WHERE name = 'followups') AND coalesce(r.data->>'followup_status','open') IN ('open','in_progress')
          AND coalesce(r.data->>'whatsapp_state','') <> 'message_sent_waiting_response' AND nullif(r.data->>'scheduled_datetime','') IS NOT NULL
          AND (r.data->>'scheduled_datetime')::timestamptz <= p_now
          AND (mgr OR alkhoyool_private.sales_id(r.data->'sales_rep') = me::text)) x),
    'backstop_today', CASE WHEN mgr THEN (SELECT count(*) FROM public.alk_next_action_events e WHERE e.kind = 'backstop' AND e.at >= day0) END);
END $$;

CREATE FUNCTION public.alk_sales_catalog() RETURNS jsonb LANGUAGE sql SECURITY INVOKER
  SET search_path = pg_catalog, alkhoyool_private, pg_temp AS $$ SELECT alkhoyool_private.sales_catalog_read() $$;
CREATE FUNCTION public.alk_sales_catalog_save(p_catalog jsonb, p_note text DEFAULT NULL) RETURNS jsonb LANGUAGE sql SECURITY INVOKER
  SET search_path = pg_catalog, alkhoyool_private, pg_temp AS $$ SELECT alkhoyool_private.sales_catalog_save(p_catalog, p_note) $$;
CREATE FUNCTION public.alk_sales_catalog_versions(p_limit int DEFAULT 30) RETURNS jsonb LANGUAGE sql SECURITY INVOKER
  SET search_path = pg_catalog, alkhoyool_private, pg_temp AS $$ SELECT alkhoyool_private.sales_catalog_versions(p_limit) $$;
CREATE FUNCTION public.alk_sales_catalog_restore(p_version bigint, p_note text DEFAULT NULL) RETURNS jsonb LANGUAGE sql SECURITY INVOKER
  SET search_path = pg_catalog, alkhoyool_private, pg_temp AS $$ SELECT alkhoyool_private.sales_catalog_restore(p_version, p_note) $$;
CREATE FUNCTION public.alk_sales_timing_save(p_policy jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER
  SET search_path = pg_catalog, alkhoyool_private, pg_temp AS $$ SELECT alkhoyool_private.sales_timing_save(p_policy) $$;
CREATE FUNCTION public.alk_sales_next_action_preview(p_task uuid, p_outcome text, p_fields jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER
  SET search_path = pg_catalog, alkhoyool_private, pg_temp AS $$ SELECT alkhoyool_private.sales_next_action_preview(p_task, p_outcome, p_fields) $$;
CREATE FUNCTION public.alk_next_action_board() RETURNS jsonb LANGUAGE sql SECURITY INVOKER
  SET search_path = pg_catalog, alkhoyool_private, pg_temp AS $$ SELECT alkhoyool_private.sales_next_action_board(now()) $$;

-- ---------------------------------------------------------------- seed: catalog, task types, policy, version 1
-- The catalog exactly as src/lib/salesProcess/config.ts generates it
-- (config/sales-catalog.json): every type, the data-driven no-answer
-- variants and caps, WhatsApp silence, appointment confirmations and the
-- supersede rules (milestones).
UPDATE public.alk_sales_policy SET catalog = $catalog${"stages":[{"value":"جديد","label_ar":"جديد","label_en":"New","order":0,"color":"#3B82F6","followup_types":["appointment_booking_call"]},{"value":"مهتم","label_ar":"مهتم","label_en":"Interested","order":1,"color":"#C09B5F","followup_types":["appointment_booking_call","whatsapp_follow_up","offer_follow_up"]},{"value":"موعد زيارة","label_ar":"تم حجز موعد","label_en":"Appointment Booked","order":2,"color":"#10B981","followup_types":["appointment_confirmation_call","same_day_appointment_confirmation","no_show_recovery_call"]},{"value":"زيارة","label_ar":"زار المشروع","label_en":"Visited","order":3,"color":"#10B981","followup_types":["follow_up_call_after_visit","offer_follow_up"]},{"value":"طلب حجز","label_ar":"طلب حجز","label_en":"Requested Reservation","order":4,"color":"#C09B5F","followup_types":["reservation_payment_follow_up"]},{"value":"حجز","label_ar":"حجز","label_en":"Reservation","order":5,"color":"#10B981","followup_types":["reservation_payment_follow_up"]},{"value":"تمويل","label_ar":"تمويل","label_en":"Financing","order":6,"color":"#C09B5F","followup_types":["financing_follow_up"]},{"value":"الإفراغ","label_ar":"الإفراغ","label_en":"Ownership Transfer","order":7,"color":"#C09B5F","followup_types":["ownership_transfer_follow_up"]},{"value":"مغلق ناجح","label_ar":"مغلق ناجح","label_en":"Closed Won","order":8,"color":"#10B981","followup_types":[]},{"value":"غير مؤهل","label_ar":"غير مؤهل","label_en":"Unqualified","order":10,"color":"#6B7280","followup_types":[]},{"value":"خاسر","label_ar":"خاسر","label_en":"Lost","order":11,"color":"#8E4E3A","followup_types":[]},{"value":"يريد إيجار","label_ar":"يريد إيجار","label_en":"Wants Rent","order":12,"color":"#8E4E3A","followup_types":[]},{"value":"طلب غير مجاب","label_ar":"طلب غير مجاب","label_en":"Unanswered Request","order":13,"color":"#8B5CF6","followup_types":[],"is_suspended":true}],"followup_types":[{"type":"appointment_booking_call","label_ar":"مكالمة حجز موعد","label_en":"Appointment Booking Call","objective_ar":"حجز موعد زيارة للمشروع","objective_en":"Book a project visit","primary_channel":"call","stage":"مهتم","context_blocks":["lead_source","preferred_project"],"preference_summary_fields":["budget","location","preferred_unit_type","preferred_area","preferred_language"],"script":{"ar":["ما المنطقة التي تهمك؟","ما نطاق الميزانية المناسب لك؟","هل البحث للاستخدام الشخصي أم للاستثمار؟","هل يناسبك تحديد موعد زيارة قريبًا؟"],"en":["Which area interests you?","What budget range are you considering?","Personal use or investment?","Could we schedule a project visit soon?"]},"allowed_outcomes":[{"value":"appointment_booked","requires":{"actual_datetime":true,"appointment_created":true},"next_action_preview":{"kind":"book_appointment","note_en":"Create appointment → confirmation follow-ups","note_ar":"إنشاء موعد → متابعات تأكيد"}},{"value":"interested","requires":{"actual_datetime":true},"client_update_preview":{"stage":"مهتم","status":"مهتم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay_days":1}},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"appointment_booking_call","delay_days":1,"variants":[{"when":{"field":"campaign_day","present":true},"create_followup_type":"whatsapp_follow_up"},{"when":{"field":"escalation_reason","equals":"whatsapp_no_response_5d"},"create_followup_type":"whatsapp_follow_up"}]},"max_attempts":10,"on_max_attempts":{"status":"لا يوجد رد","next_action":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay_days":1},"note_en":"No answer after the maximum attempts — continue on WhatsApp","note_ar":"لا يوجد رد بعد الحد الأقصى من المحاولات — المتابعة عبر واتساب"}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"appointment_booking_call","use_field":"reschedule_contact_date"}},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"غير مؤهل","status":"غير مهتم"},"is_terminal":true},{"value":"wants_rent","requires":{"actual_datetime":true},"client_update_preview":{"stage":"يريد إيجار","status":"يريد إيجار"},"is_terminal":true},{"value":"invalid_number","requires":{"actual_datetime":true,"lost_reason":true},"client_update_preview":{"stage":"غير مؤهل","status":"رقم خاطئ"},"is_terminal":true},{"value":"duplicate","requires":{"actual_datetime":true,"lost_reason":true},"client_update_preview":{"stage":"غير مؤهل","status":"مكرر"},"is_terminal":true}]},{"type":"whatsapp_follow_up","label_ar":"متابعة واتساب","label_en":"WhatsApp Follow-up","objective_ar":"متابعة رد العميل على المشروع","objective_en":"Follow up on the client's response to the project","primary_channel":"whatsapp","stage":"مهتم","context_blocks":["whatsapp_status","preferred_project"],"preference_summary_fields":["budget","preferred_unit_type","preferred_language"],"script":{"ar":["أُرسل المشروع للعميل بعد المكالمة — تحقّق أولاً إن كان قد ردّ.","إن ردّ: أكمل المحادثة وسجّل النتيجة على هذه المهمة.","إن لم يردّ: أرسل رسالة تفقّد — مثال: «السلام عليكم، وش رأيك بالمشروع؟».","إن أعطى تفضيلات جديدة: حدّث تفضيلاته، راجع معلومات المشاريع والوحدات عند الحاجة."],"en":["The project was already sent after the call — first check whether the client replied.","If they replied: continue the conversation and record the outcome on this task.","If not: send a check-in — e.g. \"Hi, what did you think of the project?\".","If preferences changed: update them, review project information and units when useful."]},"allowed_outcomes":[{"value":"interested","requires":{"actual_datetime":true},"client_update_preview":{"stage":"مهتم","status":"مهتم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay_days":5}},{"value":"appointment_booked","requires":{"actual_datetime":true,"appointment_created":true},"next_action_preview":{"kind":"book_appointment","note_en":"Create appointment → confirmation follow-ups","note_ar":"إنشاء موعد → متابعات تأكيد"}},{"value":"request_offer","requires":{"actual_datetime":true},"client_update_preview":{"status":"تم طلب عرض سعر"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":0,"note_en":"Open an offer preparation task; no offer or price is invented.","note_ar":"إنشاء مهمة إعداد عرض السعر — دون إنشاء سعر افتراضي."}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"whatsapp_follow_up","use_field":"reschedule_contact_date"}},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"غير مؤهل","status":"غير مهتم"},"is_terminal":true},{"value":"wants_rent","requires":{"actual_datetime":true},"client_update_preview":{"stage":"يريد إيجار","status":"يريد إيجار"},"is_terminal":true},{"value":"no_message_sent","requires":{"actual_datetime":true,"outcome_notes":true,"reschedule_contact_date":true},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"whatsapp_follow_up","use_field":"reschedule_contact_date","note_en":"No message sent — schedule the next WhatsApp on the chosen date","note_ar":"لم تُرسل رسالة — جدولة متابعة واتساب في التاريخ المحدد"}}],"system_outcomes":[{"value":"no_response","attempt_field":"whatsapp_attempt_number","max_attempts":2,"next_action_preview":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay_days":0,"carry":["first_whatsapp_sent_at"]},"on_max_attempts":{"next_action":{"kind":"create_followup","create_followup_type":"appointment_booking_call","delay_days":0,"set":{"escalation_reason":"whatsapp_no_response_5d"}}}}]},{"type":"appointment_confirmation_call","label_ar":"مكالمة تأكيد الموعد","label_en":"Appointment Confirmation Call","objective_ar":"ضمان حضور العميل للموعد","objective_en":"Ensure the client attends the appointment","primary_channel":"call","stage":"موعد زيارة","context_blocks":["appointment","project_location","appointment_status","sales_rep","previous_confirmations"],"preference_summary_fields":["preferred_language"],"script":{"ar":["تأكيد تاريخ ووقت الموعد","تأكيد اسم المشروع وموقعه","هل تحتاج إلى الاتجاهات؟"],"en":["Confirm the appointment date and time","Confirm the project name and location","Do you need directions?"]},"allowed_outcomes":[{"value":"attendance_confirmed","requires":{"actual_datetime":true,"appointment_id":true},"client_update_preview":{"status":"تم تأكيد الحضور"},"next_action_preview":{"kind":"none"},"waiting":"appointment","appointment_status":"confirmed"},{"value":"no_answer","requires":{"actual_datetime":true,"appointment_id":true},"waiting":"appointment","next_action_preview":{"kind":"none","note_en":"Keep the appointment and same-day confirmation. Reminder delivery requires the messaging capability.","note_ar":"الإبقاء على الموعد وتأكيد نفس اليوم. إرسال التذكير يتطلب تفعيل الرسائل."}},{"value":"rescheduled","requires":{"actual_datetime":true,"appointment_id":true,"new_appointment_datetime":true},"client_update_preview":{"status":"تمت إعادة الجدولة"},"next_action_preview":{"kind":"book_appointment","use_field":"new_appointment_datetime","note_en":"Update appointment + new confirmations","note_ar":"تحديث الموعد + متابعات تأكيد جديدة"},"appointment_status":"rescheduled"},{"value":"appointment_cancelled_rebook","requires":{"actual_datetime":true,"appointment_id":true,"outcome_notes":true},"client_update_preview":{"status":"تم إلغاء الموعد"},"appointment_status":"cancelled","next_action_preview":{"kind":"create_followup","create_followup_type":"appointment_booking_call","delay_days":0}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"appointment_confirmation_call","use_field":"reschedule_contact_date"}},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"غير مؤهل","status":"غير مهتم"},"is_terminal":true}]},{"type":"same_day_appointment_confirmation","label_ar":"تأكيد الموعد في نفس اليوم","label_en":"Same-Day Appointment Confirmation","objective_ar":"تأكيد الحضور في يوم الموعد","objective_en":"Confirm attendance on the appointment day","primary_channel":"call","stage":"موعد زيارة","context_blocks":["appointment","project_location","appointment_status","sales_rep"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"attendance_confirmed","requires":{"actual_datetime":true,"appointment_id":true},"client_update_preview":{"status":"تم تأكيد الحضور"},"next_action_preview":{"kind":"none"},"waiting":"appointment","appointment_status":"confirmed"},{"value":"no_answer","requires":{"actual_datetime":true,"appointment_id":true},"client_update_preview":{"status":"لا يوجد رد"},"next_action_preview":{"kind":"none","note_en":"Same-day — keep appointment, flag risk","note_ar":"نفس اليوم — إبقاء الموعد مع الإشارة للخطورة"},"waiting":"appointment"},{"value":"rescheduled","requires":{"actual_datetime":true,"appointment_id":true,"new_appointment_datetime":true},"client_update_preview":{"status":"تمت إعادة الجدولة"},"next_action_preview":{"kind":"book_appointment","use_field":"new_appointment_datetime"},"appointment_status":"rescheduled"},{"value":"appointment_cancelled_rebook","requires":{"actual_datetime":true,"appointment_id":true,"outcome_notes":true},"client_update_preview":{"status":"تم إلغاء الموعد"},"next_action_preview":{"kind":"create_followup","create_followup_type":"appointment_booking_call","delay_days":0},"appointment_status":"cancelled"}]},{"type":"no_show_recovery_call","label_ar":"مكالمة استرجاع بعد عدم الحضور","label_en":"No-Show Recovery Call","objective_ar":"استرجاع العملاء الذين فاتهم الموعد","objective_en":"Recover clients who missed the appointment","primary_channel":"call","stage":"موعد زيارة","context_blocks":["missed_appointment_date","appointment","previous_confirmations","reschedule_suggestion"],"preference_summary_fields":["budget"],"allowed_outcomes":[{"value":"rescheduled","requires":{"actual_datetime":true,"new_appointment_datetime":true},"client_update_preview":{"status":"تمت إعادة الجدولة"},"next_action_preview":{"kind":"book_appointment","use_field":"new_appointment_datetime"},"appointment_status":"rescheduled"},{"value":"still_interested","requires":{"actual_datetime":true},"client_update_preview":{"status":"مهتم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"appointment_booking_call","delay_days":0}},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"غير مؤهل","status":"غير مهتم"},"is_terminal":true},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"no_show_recovery_call","delay_days":1}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"no_show_recovery_call","use_field":"reschedule_contact_date"}}]},{"type":"follow_up_call_after_visit","label_ar":"مكالمة متابعة بعد الزيارة","label_en":"After-Visit Follow-up","objective_ar":"متابعة قرار العميل بعد الزيارة وتجهيز الحجز عند الطلب","objective_en":"Understand the decision after the visit and prepare a reservation when requested","primary_channel":"call","stage":"زيارة","context_blocks":["visited_project","visit_date","visited_units","customer_feedback","budget","objections","offer_readiness"],"preference_summary_fields":["budget","preferred_unit_type"],"allowed_outcomes":[{"value":"request_offer","requires":{"actual_datetime":true,"outcome_notes":true},"client_update_preview":{"status":"تم طلب عرض سعر"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":0,"note_en":"Open an offer preparation task; no offer or price is invented.","note_ar":"إنشاء مهمة إعداد عرض السعر — دون إنشاء سعر افتراضي."}},{"value":"still_interested","requires":{"actual_datetime":true},"client_update_preview":{"status":"مهتم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"follow_up_call_after_visit","delay_days":2}},{"value":"needs_financing_info","requires":{"actual_datetime":true},"client_update_preview":{"status":"يحتاج معلومات تمويل"},"next_action_preview":{"kind":"create_followup","create_followup_type":"follow_up_call_after_visit","delay_days":2,"note_en":"Send financing info on WhatsApp","note_ar":"إرسال معلومات التمويل عبر واتساب"}},{"value":"family_discussion","requires":{"actual_datetime":true},"client_update_preview":{"status":"نقاش عائلي"},"next_action_preview":{"kind":"create_followup","create_followup_type":"follow_up_call_after_visit","delay_days":3}},{"value":"requested_another_visit","requires":{"actual_datetime":true},"client_update_preview":{"status":"مهتم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"appointment_booking_call","delay_days":0,"note_en":"Arrange another visit; keep the sales stage","note_ar":"ترتيب زيارة أخرى مع الإبقاء على المرحلة"}},{"value":"visited_other_project","requires":{"actual_datetime":true,"outcome_notes":true},"client_update_preview":{"status":"زار مشروعًا آخر — للمراجعة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"follow_up_call_after_visit","delay_days":1,"note_en":"Manager review task (keep nurturing)","note_ar":"مهمة مراجعة للمدير (الاستمرار في المتابعة)"}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"follow_up_call_after_visit","use_field":"reschedule_contact_date"}},{"value":"invalid_number","requires":{"actual_datetime":true,"lost_reason":true},"client_update_preview":{"stage":"غير مؤهل","status":"رقم خاطئ"},"is_terminal":true},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"خاسر","status":"غير مهتم"},"is_terminal":true},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"follow_up_call_after_visit","delay_days":1},"max_attempts":3,"on_max_attempts":{"status":"تعذّر التواصل بعد الزيارة","next_action":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay":{"value":2,"unit":"days"}},"note_en":"After-visit calls stop at the attempt limit — continue on WhatsApp","note_ar":"تتوقف مكالمات ما بعد الزيارة عند الحد — المتابعة عبر واتساب"}}]},{"type":"offer_follow_up","label_ar":"متابعة عرض السعر","label_en":"Offer Follow-up","objective_ar":"تحويل العرض إلى دفعة حجز","objective_en":"Convert the offer into a reservation payment","primary_channel":"call","context_blocks":["offer_details","preference_summary"],"preference_summary_fields":["budget"],"allowed_outcomes":[{"value":"offer_accepted","requires":{"actual_datetime":true},"client_update_preview":{"status":"تم قبول العرض"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":1,"note_en":"Prepare the reservation record when the client proceeds","note_ar":"تجهيز سجل الحجز عند رغبة العميل بالمضي"}},{"value":"waiting_decision","requires":{"actual_datetime":true},"client_update_preview":{"status":"بانتظار القرار"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":2}},{"value":"needs_financing_info","requires":{"actual_datetime":true},"client_update_preview":{"status":"يحتاج معلومات تمويل"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":2}},{"value":"offer_rejected","requires":{"actual_datetime":true,"lost_reason":true},"client_update_preview":{"stage":"خاسر","status":"تم رفض العرض"},"is_terminal":true},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":1}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"offer_follow_up","use_field":"reschedule_contact_date"}}]},{"type":"reservation_payment_follow_up","label_ar":"متابعة الحجز","label_en":"Reservation Follow-up","objective_ar":"متابعة الحجز وتأكيده يدويًا ثم بدء التمويل عند الحاجة","objective_en":"Follow up the reservation, confirm it manually, and start financing when needed","primary_channel":"call","stage":"حجز","context_blocks":["offer_details"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"payment_received","requires":{"actual_datetime":true},"client_update_preview":{"status":"تم استلام دفعة الحجز"},"next_action_preview":{"kind":"create_followup","create_followup_type":"reservation_payment_follow_up","delay_days":1,"note_en":"Payment recorded; confirmation and financing remain separate agent actions","note_ar":"تم تسجيل الدفعة؛ تأكيد الحجز وبدء التمويل إجراءان منفصلان للموظف"}},{"value":"payment_pending","requires":{"actual_datetime":true},"client_update_preview":{"status":"بانتظار دفعة الحجز"},"next_action_preview":{"kind":"create_followup","create_followup_type":"reservation_payment_follow_up","delay_days":2}},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"reservation_payment_follow_up","delay_days":1}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"reservation_payment_follow_up","use_field":"reschedule_contact_date"}}]},{"type":"financing_follow_up","label_ar":"متابعة التمويل","label_en":"Financing Follow-up","objective_ar":"متابعة مراحل التمويل البنكي حتى الإفراغ","objective_en":"Track financing stages toward title transfer","primary_channel":"call","stage":"تمويل","context_blocks":["preference_summary"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"documents_pending","requires":{"actual_datetime":true},"client_update_preview":{"status":"البنك"},"next_action_preview":{"kind":"create_followup","create_followup_type":"financing_follow_up","delay_days":2}},{"value":"payment_received","requires":{"actual_datetime":true},"client_update_preview":{"status":"التقييم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"financing_follow_up","delay_days":3}},{"value":"waiting_decision","requires":{"actual_datetime":true},"client_update_preview":{"status":"البنك"},"next_action_preview":{"kind":"create_followup","create_followup_type":"financing_follow_up","delay_days":2}},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"financing_follow_up","delay_days":1}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"financing_follow_up","use_field":"reschedule_contact_date"}}]},{"type":"ownership_transfer_follow_up","label_ar":"متابعة الإفراغ","label_en":"Ownership Transfer Follow-up","objective_ar":"إتمام نقل الملكية (الإفراغ) وإغلاق الصفقة","objective_en":"Complete the title transfer and close the deal","primary_channel":"call","stage":"الإفراغ","context_blocks":["preference_summary"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"documents_pending","requires":{"actual_datetime":true},"client_update_preview":{"status":"تم إصدار نموذج الإفراغ"},"next_action_preview":{"kind":"create_followup","create_followup_type":"ownership_transfer_follow_up","delay_days":2}},{"value":"sale_completed","requires":{"actual_datetime":true,"outcome_notes":true},"client_update_preview":{"stage":"مغلق ناجح","status":"تم الإفراغ"},"is_terminal":true},{"value":"payment_received","requires":{"actual_datetime":true},"next_action_preview":{"kind":"create_followup","create_followup_type":"ownership_transfer_follow_up","delay_days":1,"note_en":"Payment recorded; explicitly record Sale completed to close","note_ar":"تم تسجيل الدفعة؛ سجّل إتمام البيع لإغلاق الصفقة"}},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"ownership_transfer_follow_up","delay_days":1}}]},{"type":"missed_call_callback","label_ar":"معاودة اتصال فائت","label_en":"Missed-call callback","objective_ar":"معاودة الاتصال بعميل لم يُرد على مكالمته خلال المهلة","objective_en":"Call back a customer whose call was missed, within the deadline","primary_channel":"call","context_blocks":["previous_attempts","latest_call_summary","preference_summary"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"callback_reached","requires":{"actual_datetime":true},"next_action_preview":{"kind":"none","note_en":"Record any new sales outcome on the client’s own task","note_ar":"سجّل أي نتيجة بيع جديدة على مهمة العميل نفسها"},"waiting":"existing_work"},{"value":"no_answer","requires":{"actual_datetime":true},"next_action_preview":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay_days":0,"note_en":"Callback unanswered — follow up on WhatsApp","note_ar":"لم يرد على معاودة الاتصال — متابعة عبر واتساب"}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"missed_call_callback","use_field":"reschedule_contact_date"}}]},{"type":"promised_answer","label_ar":"رد موعود للعميل","label_en":"Promised answer","objective_ar":"العودة للعميل بالرد الذي وُعد به في الموعد المحدد","objective_en":"Get back to the customer with the answer you promised, on time","primary_channel":"whatsapp","keep_due":true,"context_blocks":["latest_whatsapp","preference_summary"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"answer_given","requires":{"actual_datetime":true},"next_action_preview":{"kind":"none"},"waiting":"existing_work"},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"promised_answer","use_field":"reschedule_contact_date"}}]},{"type":"evening_intro_call","label_ar":"مكالمة تعريف مسائية","label_en":"Evening introduction call","objective_ar":"تعريف العميل بمسؤول المبيعات بعد اهتمامه، في أول فترة مبيعات","objective_en":"Introduce the salesperson to an interested customer in the first sales period","primary_channel":"call","stage":"مهتم","context_blocks":["lead_source","preferred_project","latest_call_summary"],"preference_summary_fields":["budget","preferred_unit_type","preferred_area"],"allowed_outcomes":[{"value":"appointment_booked","requires":{"actual_datetime":true,"appointment_created":true},"next_action_preview":{"kind":"book_appointment","note_en":"Create appointment → confirmation follow-ups","note_ar":"إنشاء موعد → متابعات تأكيد"}},{"value":"interested","requires":{"actual_datetime":true},"client_update_preview":{"stage":"مهتم","status":"مهتم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay_days":1}},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد"},"next_action_preview":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay_days":1,"note_en":"No answer — WhatsApp the next day","note_ar":"لا يوجد رد — متابعة واتساب في اليوم التالي"}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"evening_intro_call","use_field":"reschedule_contact_date"}},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"غير مؤهل","status":"غير مهتم"},"is_terminal":true}]},{"type":"reservation_document_follow_up","label_ar":"متابعة مستندات الحجز","label_en":"Reservation documents follow-up","objective_ar":"الحصول على نموذج الحجز الموقّع وإثبات الدفع","objective_en":"Collect the signed reservation form and the payment evidence","primary_channel":"call","stage":"طلب حجز","context_blocks":["offer_details"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"documents_pending","requires":{"actual_datetime":true},"client_update_preview":{"status":"بانتظار دفعة الحجز"},"next_action_preview":{"kind":"create_followup","create_followup_type":"reservation_document_follow_up","delay_days":1}},{"value":"payment_received","requires":{"actual_datetime":true},"client_update_preview":{"status":"تم استلام دفعة الحجز"},"next_action_preview":{"kind":"create_followup","create_followup_type":"reservation_payment_follow_up","delay_days":1,"note_en":"Documents in — confirm the reservation manually","note_ar":"وصلت المستندات — أكّد الحجز يدوياً"}},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"reservation_document_follow_up","delay_days":1}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"reservation_document_follow_up","use_field":"reschedule_contact_date"}}]},{"type":"quality_review","label_ar":"مراجعة الجودة","label_en":"Quality review","objective_ar":"مراجعة مكالمة أو محادثة وفق معايير الجودة وتسجيل التصحيحات","objective_en":"Review a call or conversation against the quality rubric and record corrections","primary_channel":"manual","context_blocks":["latest_call_summary","latest_whatsapp"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"review_completed","requires":{"actual_datetime":true,"outcome_notes":true},"next_action_preview":{"kind":"none","note_en":"The review is recorded; the client keeps their own follow-up","note_ar":"تم تسجيل المراجعة؛ يبقى للعميل متابعته الخاصة"},"waiting":"existing_work"}]}],"milestones":{"appointment_booked":{"label_en":"Appointment booked or moved","label_ar":"حجز موعد أو تغييره","supersedes":["appointment_booking_call","whatsapp_follow_up","no_show_recovery_call","appointment_confirmation_call","same_day_appointment_confirmation"],"creates":[{"type":"appointment_confirmation_call","key":"before","delay":{"value":-1,"unit":"at_time"},"only_if_future":true,"not_before_now":true,"link":"appointment_id"},{"type":"same_day_appointment_confirmation","key":"same","delay":{"value":0,"unit":"at_time"},"only_if_future":true,"not_before_now":true,"link":"appointment_id"}]},"appointment_no_show":{"label_en":"Appointment missed","label_ar":"لم يحضر الموعد","supersedes":["appointment_confirmation_call","same_day_appointment_confirmation"],"creates":[{"type":"no_show_recovery_call","delay_days":0,"link":"appointment_id"}]},"appointment_cancelled":{"label_en":"Appointment cancelled","label_ar":"إلغاء الموعد","supersedes":["appointment_confirmation_call","same_day_appointment_confirmation","no_show_recovery_call"],"creates":[{"type":"appointment_booking_call","delay_days":0}]},"visit_recorded":{"label_en":"Visit recorded","label_ar":"تسجيل زيارة","supersedes":["appointment_booking_call","whatsapp_follow_up","no_show_recovery_call","appointment_confirmation_call","same_day_appointment_confirmation"],"creates":[{"type":"follow_up_call_after_visit","delay_days":1,"only_before_stage_order":4,"link":"visit"}]},"offer_issued":{"label_en":"Price offer issued","label_ar":"إصدار عرض سعر","supersedes":["offer_follow_up"],"creates":[{"type":"offer_follow_up","delay_days":1,"only_before_stage_order":4}]},"reservation_created":{"label_en":"Reservation requested or confirmed","label_ar":"طلب حجز أو تأكيده","supersedes":["appointment_booking_call","whatsapp_follow_up","no_show_recovery_call","appointment_confirmation_call","same_day_appointment_confirmation","follow_up_call_after_visit","offer_follow_up","reservation_payment_follow_up"],"creates":[{"type":"reservation_payment_follow_up","delay_days":1,"only_before_stage_order":6}]},"reservation_closed":{"label_en":"Reservation cancelled or expired","label_ar":"إلغاء الحجز أو انتهاؤه","supersedes":["reservation_payment_follow_up"]},"financing_started":{"label_en":"Financing started or updated","label_ar":"بدء التمويل أو تحديثه","supersedes":["appointment_booking_call","whatsapp_follow_up","follow_up_call_after_visit","offer_follow_up","reservation_payment_follow_up"],"creates":[{"type":"financing_follow_up","delay_days":1,"only_on_insert":true,"only_before_stage_order":7}]},"financing_completed":{"label_en":"Financing completed","label_ar":"اكتمال التمويل","supersedes":["financing_follow_up","reservation_payment_follow_up","offer_follow_up"],"creates":[{"type":"ownership_transfer_follow_up","delay_days":0}]},"transfer_started":{"label_en":"Ownership transfer started","label_ar":"بدء الإفراغ","supersedes":["financing_follow_up","reservation_payment_follow_up","offer_follow_up"],"creates":[{"type":"ownership_transfer_follow_up","delay_days":1,"only_on_insert":true}]},"transfer_completed":{"label_en":"Ownership transfer completed","label_ar":"اكتمال الإفراغ","supersedes":"all"},"customer_reply":{"label_en":"Customer replied on WhatsApp","label_ar":"رد العميل عبر واتساب","supersedes":[]}}}$catalog$::jsonb WHERE id;

-- Every catalog follow-up type (plus inbound responses) is a Sales task type.
-- Seeded roles: calls that answer or qualify new contacts → customer service
-- and agents; quality reviews → managers; planned follow-ups → agents.
-- Edited afterwards in Task types & workflows; existing types are untouched.
DO $types$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); t jsonb; tid uuid; i int := 0; roles text[];
BEGIN
  IF ws IS NULL THEN RETURN; END IF;
  FOR t IN SELECT value FROM jsonb_array_elements((SELECT catalog->'followup_types' FROM public.alk_sales_policy WHERE id)
      || '[{"type":"inbound_response","label_en":"Inbound response","label_ar":"الرد على الرسائل والمكالمات الواردة"}]'::jsonb) LOOP
    i := i + 1;
    roles := CASE WHEN t->>'type' = 'quality_review' THEN ARRAY['manager']
                  WHEN t->>'type' IN ('appointment_booking_call','missed_call_callback','inbound_response') THEN ARRAY['customer_service','agent']
                  ELSE ARRAY['agent'] END;
    INSERT INTO public.alk_task_types(workspace_id, key, name_en, name_ar, kind, duration_value, duration_unit, sort)
    VALUES (ws, t->>'type', t->>'label_en', t->>'label_ar', 'work', 1, 'days', 10 + i)
    ON CONFLICT (workspace_id, key) DO NOTHING RETURNING id INTO tid;
    IF tid IS NOT NULL THEN
      INSERT INTO public.alk_task_type_roles(task_type_id, role_id)
      SELECT tid, r.id FROM public.alk_workspace_roles r WHERE r.workspace_id = ws AND r.key = ANY (roles) ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;
END $types$;

UPDATE public.alk_sales_policy SET config = alkhoyool_private.sales_policy_normalize(config) WHERE id;

INSERT INTO public.alk_sales_policy_versions(catalog, saved_by, note)
SELECT catalog, NULL, 'Level Zero phase 3 seed (migration 20261010014300)' FROM public.alk_sales_policy WHERE id;

-- Append the new follow-up type and outcome choices to the follow-ups model
-- without touching existing options, fields or history.
DO $model$
DECLARE m record; s jsonb; f jsonb; new_sections jsonb; new_fields jsonb; options jsonb; item jsonb;
BEGIN
  FOR m IN SELECT id, schema FROM public.models WHERE name = 'followups' LOOP
    new_sections := '[]';
    FOR s IN SELECT value FROM jsonb_array_elements(coalesce(m.schema->'sections','[]')) LOOP
      new_fields := '[]';
      FOR f IN SELECT value FROM jsonb_array_elements(coalesce(s->'fields','[]')) LOOP
        IF f->>'name' IN ('call_result','followup_type') AND jsonb_typeof(f->'options') = 'array' THEN
          options := f->'options';
          FOR item IN SELECT value FROM jsonb_array_elements(CASE WHEN f->>'name' = 'call_result' THEN
            '[{"value":"review_completed","label_ar":"تمت المراجعة","label_en":"Review completed"}]'::jsonb ELSE
            '[{"value":"evening_intro_call","label_ar":"مكالمة تعريف مسائية","label_en":"Evening introduction call"},
              {"value":"reservation_document_follow_up","label_ar":"متابعة مستندات الحجز","label_en":"Reservation documents follow-up"},
              {"value":"quality_review","label_ar":"مراجعة الجودة","label_en":"Quality review"}]'::jsonb END) LOOP
            IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(options) o WHERE o->>'value' = item->>'value') THEN
              options := options || jsonb_build_array(item || jsonb_build_object('id', gen_random_uuid()));
            END IF;
          END LOOP;
          f := jsonb_set(f, '{options}', options);
        END IF;
        new_fields := new_fields || jsonb_build_array(f);
      END LOOP;
      new_sections := new_sections || jsonb_build_array(jsonb_set(s, '{fields}', new_fields));
    END LOOP;
    UPDATE public.models SET schema = jsonb_set(m.schema, '{sections}', new_sections) WHERE id = m.id AND m.schema ? 'sections';
  END LOOP;
END $model$;

-- The seeded catalog must pass the validator the editor uses.
DO $check$
DECLARE errs text[];
BEGIN
  IF alkhoyool_private.workspace_of_kind('sales') IS NULL THEN RETURN; END IF;
  errs := alkhoyool_private.sales_catalog_validate((SELECT catalog FROM public.alk_sales_policy WHERE id));
  IF cardinality(errs) > 0 THEN RAISE EXCEPTION 'Seeded sales catalog is invalid: %', array_to_string(errs, '; '); END IF;
END $check$;

-- ---------------------------------------------------------------- grants
DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'alkhoyool_private.sales_policy_normalize(jsonb,boolean)', 'alkhoyool_private.sales_config()', 'alkhoyool_private.sales_type_config(jsonb,text)',
    'alkhoyool_private.sales_outcome(jsonb,text,text,boolean)', 'alkhoyool_private.sales_closed_stage(jsonb,text)', 'alkhoyool_private.sales_first_stage(jsonb)',
    'alkhoyool_private.sales_when(jsonb,jsonb)', 'alkhoyool_private.sales_task_type_id(uuid,text)', 'alkhoyool_private.sales_routable(uuid,uuid)',
    'alkhoyool_private.sales_role_pick(uuid,text,timestamptz)', 'alkhoyool_private.sales_windows(uuid,uuid,text,timestamptz,timestamptz)',
    'alkhoyool_private.sales_next_open(uuid,uuid,text,timestamptz)', 'alkhoyool_private.sales_period_after(uuid,uuid,text,timestamptz)',
    'alkhoyool_private.sales_add_covered(uuid,uuid,text,timestamptz,numeric)', 'alkhoyool_private.sales_due(uuid,jsonb,timestamptz,uuid,timestamptz)',
    'alkhoyool_private.sales_next_action(jsonb,uuid,timestamptz)', 'alkhoyool_private.sales_supersede(uuid,jsonb,text,uuid)',
    'alkhoyool_private.sales_action_yields(jsonb)', 'alkhoyool_private.sales_validate_action(jsonb,text,text[],text[],boolean)',
    'alkhoyool_private.sales_validate_outcome(jsonb,text,text[],text[],text[])', 'alkhoyool_private.sales_catalog_validate(jsonb)',
    'alkhoyool_private.sales_catalog_read()', 'alkhoyool_private.sales_catalog_versions(integer)', 'alkhoyool_private.sales_catalog_store(jsonb,text,bigint)',
    'alkhoyool_private.sales_catalog_save(jsonb,text)', 'alkhoyool_private.sales_catalog_restore(bigint,text)', 'alkhoyool_private.sales_timing_save(jsonb)',
    'alkhoyool_private.sales_next_action_preview(uuid,text,jsonb)', 'alkhoyool_private.sales_stranded(timestamptz,interval)',
    'alkhoyool_private.sales_backstop_tick(timestamptz)', 'alkhoyool_private.sales_overdue_tick(timestamptz)', 'alkhoyool_private.sales_next_action_board(timestamptz)',
    'public.alk_sales_catalog()', 'public.alk_sales_catalog_save(jsonb,text)', 'public.alk_sales_catalog_versions(integer)', 'public.alk_sales_catalog_restore(bigint,text)',
    'public.alk_sales_timing_save(jsonb)', 'public.alk_sales_next_action_preview(uuid,text,jsonb)', 'public.alk_next_action_board()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  -- People-facing entry points (each checks who may call).
  FOREACH f IN ARRAY ARRAY['alkhoyool_private.sales_catalog_read()', 'alkhoyool_private.sales_catalog_versions(integer)',
    'alkhoyool_private.sales_catalog_save(jsonb,text)', 'alkhoyool_private.sales_catalog_restore(bigint,text)', 'alkhoyool_private.sales_timing_save(jsonb)',
    'alkhoyool_private.sales_next_action_preview(uuid,text,jsonb)', 'alkhoyool_private.sales_next_action_board(timestamptz)',
    'public.alk_sales_catalog()', 'public.alk_sales_catalog_save(jsonb,text)', 'public.alk_sales_catalog_versions(integer)', 'public.alk_sales_catalog_restore(bigint,text)',
    'public.alk_sales_timing_save(jsonb)', 'public.alk_sales_next_action_preview(uuid,text,jsonb)', 'public.alk_next_action_board()'] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['alkhoyool_private.sales_backstop_tick(timestamptz)', 'alkhoyool_private.sales_overdue_tick(timestamptz)',
    'alkhoyool_private.sales_stranded(timestamptz,interval)', 'alkhoyool_private.sales_config()'] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $grants$;
REVOKE ALL ON FUNCTION public.alk_ops_tick(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alk_ops_tick(timestamptz) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- ============================================================================
-- branch-bootstrap-06.sql — functions
-- Generated offline from the reviewed schema/configuration capture.
-- Apply reviewed migration files in order to the bound Alkhoyool project only.
-- ============================================================================
SET check_function_bodies = off;
SET client_min_messages = warning;
REVOKE ALL ON FUNCTION public."mos_team_kpis_core"(p_period text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_team_kpis_core"(p_period text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_tg_asset_link_locked_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_content uuid; v_final boolean;
BEGIN
  IF auth.uid() IS NULL THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.asset_id IS NOT DISTINCT FROM OLD.asset_id
     AND NEW.content_id IS NOT DISTINCT FROM OLD.content_id
     AND NEW.role IS NOT DISTINCT FROM OLD.role
     AND NEW.superseded_at IS NOT DISTINCT FROM OLD.superseded_at THEN
    RETURN NEW;
  END IF;
  v_content := COALESCE(NEW.content_id, OLD.content_id);
  v_final := (TG_OP <> 'INSERT' AND OLD.role IN ('final','final_square','final_vertical'))
          OR (TG_OP <> 'DELETE' AND NEW.role IN ('final','final_square','final_vertical'));
  IF NOT v_final THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'UPDATE' AND OLD.superseded_at IS NULL AND NEW.superseded_at IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.workflow_role_tasks t
              WHERE t.status = 'open' AND t.step_key = 'design'
                AND ((t.subject_table = 'mos_content' AND t.subject_id = v_content)
                  OR (t.subject_table = 'mos_content_rows'
                      AND t.subject_id = (SELECT c.row_id FROM public.mos_content c WHERE c.id = v_content)))) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF public.mos_content_is_locked(v_content) THEN
    RAISE EXCEPTION 'MOS:LOCKED design slot % — open a revision (content_revise) first', COALESCE(OLD.role, NEW.role)
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $function$;
REVOKE ALL ON FUNCTION public."mos_tg_asset_link_locked_guard"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_tg_asset_link_locked_guard"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_tg_asset_ref()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.ref IS NULL THEN NEW.ref := public.mos_next_ref('A-'); END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mos_tg_asset_ref"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_tg_asset_ref"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_tg_assign_ref()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_prefix text;
BEGIN
  IF NEW.ref IS NOT NULL THEN RETURN NEW; END IF;

  SELECT prefix INTO v_prefix FROM public.mos_content_types WHERE id = NEW.content_type_id;
  IF v_prefix IS NULL THEN
    RAISE EXCEPTION 'MOS:UNKNOWN_CONTENT_TYPE' USING ERRCODE = 'check_violation';
  END IF;

  NEW.ref := public.mos_next_ref(v_prefix);
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mos_tg_assign_ref"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_tg_assign_ref"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_tg_attribution_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION 'MOS:ATTRIBUTION_IMMUTABLE — client_attributions is append-only; correct by inserting a row with supersedes_id';
END $function$;
REVOKE ALL ON FUNCTION public."mos_tg_attribution_immutable"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mos_tg_campaign_ref()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.ref IS NULL THEN NEW.ref := public.mos_next_ref('C-'); END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mos_tg_campaign_ref"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_tg_campaign_ref"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_tg_content_archive_close_tasks()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.archived_at IS NOT NULL AND OLD.archived_at IS NULL THEN
    UPDATE public.workflow_role_tasks
       SET status = 'skipped', late_flag = false, closed_at = now(), updated_at = now(),
           note = COALESCE(note, '') || ' archived'
     WHERE subject_table = 'mos_content' AND subject_id = NEW.id AND status = 'open';
    UPDATE public.mos_manual_tasks
       SET status = 'cancelled', late_flag = false, closed_at = now(), updated_at = now()
     WHERE content_id = NEW.id AND status = 'open';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mos_tg_content_archive_close_tasks"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_tg_content_archive_close_tasks"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_tg_content_delete_close_tasks()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.workflow_role_tasks
     SET status = 'skipped', late_flag = false, closed_at = now(), updated_at = now()
   WHERE subject_table = 'mos_content' AND subject_id = OLD.id AND status = 'open';

  UPDATE public.mos_manual_tasks
     SET status = 'cancelled', late_flag = false, closed_at = now(), updated_at = now()
   WHERE content_id = OLD.id AND status = 'open';

  RETURN OLD;
END $function$;
REVOKE ALL ON FUNCTION public."mos_tg_content_delete_close_tasks"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_tg_content_delete_close_tasks"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_tg_content_locked_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_old_w text; v_new_w text; v_old_c text; v_new_c text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF NOT public.mos_content_is_locked(NEW.id) THEN RETURN NEW; END IF;

  v_old_c := public.mos_caption_hash(OLD.data ->> 'caption');
  v_new_c := public.mos_caption_hash(NEW.data ->> 'caption');
  IF v_old_c IS DISTINCT FROM v_new_c THEN
    RAISE EXCEPTION 'MOS:LOCKED caption — open a revision (content_revise) first'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF OLD.title IS DISTINCT FROM NEW.title THEN
    RAISE EXCEPTION 'MOS:LOCKED title — open a revision (content_revise) first'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT string_agg(q.k || '=' || COALESCE(OLD.data ->> q.k, ''), '|' ORDER BY q.k),
         string_agg(q.k || '=' || COALESCE(NEW.data ->> q.k, ''), '|' ORDER BY q.k)
    INTO v_old_w, v_new_w
    FROM (SELECT DISTINCT COALESCE(f ->> 'key', f #>> '{}') AS k
            FROM public.mos_content_types ct,
                 LATERAL jsonb_array_elements(COALESCE(ct.field_schema, '[]'::jsonb)) f
           WHERE ct.id = NEW.content_type_id) q
   WHERE q.k IS NOT NULL
     AND q.k NOT IN ('caption','hashtags','notes','caption_confirmed_text','caption_confirmed_at','caption_confirmed_hash','caption_confirmed_by_writer_at');

  IF v_old_w IS DISTINCT FROM v_new_w THEN
    RAISE EXCEPTION 'MOS:LOCKED writing package — open a revision (content_revise) first'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mos_tg_content_locked_guard"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_tg_content_locked_guard"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_tg_execution_ad_creative_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF OLD.creative IS DISTINCT FROM NEW.creative
     AND OLD.status = 'running' AND OLD.platform_ad_id IS NOT NULL
     AND NEW.retired_at IS NULL THEN
    RAISE EXCEPTION 'MOS:LOCKED running creative — build a replacement, activate it, then retire this one'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mos_tg_execution_ad_creative_guard"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_tg_execution_ad_creative_guard"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_tg_ledger_lock()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('mos_work_ledger'));
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public."mos_tg_ledger_lock"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_tg_ledger_lock"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_tg_manual_task_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me uuid := public.wassell_app_user_id(auth.uid());
BEGIN
  -- System writes (service_role, SQL, cron sweeps) carry no auth.uid(); the
  -- guard's threat model is browser assignees only.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF public.wassell_mos_can('assign_task') OR OLD.created_by_user_id = v_me THEN
    RETURN NEW;
  END IF;

  IF OLD.assignee_user_id IS DISTINCT FROM v_me THEN
    RAISE EXCEPTION 'MOS:TASK_NOT_YOURS';
  END IF;

  IF NEW.title              IS DISTINCT FROM OLD.title
     OR NEW.details            IS DISTINCT FROM OLD.details
     OR NEW.assignee_user_id   IS DISTINCT FROM OLD.assignee_user_id
     OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
     OR NEW.due_at             IS DISTINCT FROM OLD.due_at
     OR NEW.campaign_id        IS DISTINCT FROM OLD.campaign_id
     OR NEW.content_id         IS DISTINCT FROM OLD.content_id
     OR NEW.goal_id            IS DISTINCT FROM OLD.goal_id
     OR NEW.project_id         IS DISTINCT FROM OLD.project_id
     OR NEW.series_id          IS DISTINCT FROM OLD.series_id
     OR NEW.occurrence_on      IS DISTINCT FROM OLD.occurrence_on
  THEN
    RAISE EXCEPTION 'MOS:TASK_FIELD_LOCKED';
  END IF;

  IF NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' THEN
    RAISE EXCEPTION 'MOS:TASK_CANCEL_DENIED';
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."mos_tg_manual_task_guard"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_tg_manual_task_guard"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_tg_publication_caption_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF OLD.caption IS DISTINCT FROM NEW.caption AND OLD.status = 'published' THEN
    RAISE EXCEPTION 'MOS:LOCKED published caption — a published post is never rewritten'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mos_tg_publication_caption_guard"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_tg_publication_caption_guard"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_tg_publication_hold_clear()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status
     OR NEW.scheduled_at IS DISTINCT FROM OLD.scheduled_at
     OR NEW.bundle_post_id IS DISTINCT FROM OLD.bundle_post_id THEN
    IF NEW.hold_reason IS NOT NULL THEN
      NEW.hold_reason := NULL;
      NEW.hold_detail := NULL;
      NEW.hold_at := NULL;
    END IF;
    -- A new time, a new status or a handoff is a fresh start.
    NEW.publish_attempts := 0;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mos_tg_publication_hold_clear"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mos_tg_release_close_task()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.status IN ('published','cancelled') AND NEW.status IS DISTINCT FROM OLD.status THEN
    PERFORM public.mos_release_close_task(NEW.id, 'أُغلقت تلقائيًا: ' || NEW.status);
  END IF;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public."mos_tg_release_close_task"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_tg_release_close_task"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_tg_release_reservations()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.mos_plan_release_internal(OLD.id);
    RETURN OLD;
  END IF;
  IF NEW.archived_at IS NOT NULL AND OLD.archived_at IS NULL THEN
    PERFORM public.mos_plan_release_internal(NEW.id);
  ELSIF NEW.rejected_at IS NOT NULL AND OLD.rejected_at IS NULL THEN
    PERFORM public.mos_plan_release_internal(NEW.id);
  ELSIF NEW.on_hold_at IS NOT NULL AND OLD.on_hold_at IS NULL THEN
    PERFORM public.mos_plan_release_internal(NEW.id);
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mos_tg_release_reservations"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_tg_release_reservations"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_tg_shoot_ref()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.ref IS NULL THEN NEW.ref := public.mos_next_ref('SR-'); END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mos_tg_shoot_ref"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_tg_shoot_ref"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_tg_touch_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN NEW.updated_at := now(); RETURN NEW; END $function$;
REVOKE ALL ON FUNCTION public."mos_tg_touch_updated_at"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mos_user_daily_slots(p_user_id uuid, p_bucket text)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(
    (SELECT uc.daily_slots FROM public.mos_user_capacity uc
      WHERE uc.user_id = p_user_id AND uc.bucket = p_bucket),
    (SELECT max(rl.daily_new_tasks)::numeric
       FROM public.users u
       JOIN public.roles r
         ON r.key LIKE 'mos\_%' ESCAPE '\'
        AND r.id::text IN (SELECT e ->> 'role_id'
                             FROM jsonb_array_elements(COALESCE(u.role_assignments, '[]'::jsonb)) e)
       JOIN public.mos_role_load rl ON rl.role_id = r.id AND rl.bucket = p_bucket
      WHERE u.id = p_user_id),
    CASE WHEN p_bucket = 'approvals'
         THEN COALESCE((public.mos_planning_cfg() ->> 'approvals_cap_per_day')::numeric, 20)
         ELSE NULL END,
    0::numeric);
$function$;
REVOKE ALL ON FUNCTION public."mos_user_daily_slots"(p_user_id uuid, p_bucket text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_user_daily_slots"(p_user_id uuid, p_bucket text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_user_holds_role(p_user_id uuid, p_role_key text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.users u JOIN public.roles r ON r.key = 'mos_' || p_role_key
     WHERE u.id = p_user_id AND u.is_active
       AND jsonb_typeof(COALESCE(u.role_assignments, '[]'::jsonb)) = 'array'
       AND EXISTS (SELECT 1 FROM jsonb_array_elements(u.role_assignments) e
                    WHERE e->>'role_id' = r.id::text))
$function$;
REVOKE ALL ON FUNCTION public."mos_user_holds_role"(p_user_id uuid, p_role_key text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_user_holds_role"(p_user_id uuid, p_role_key text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_weekend_days()
 RETURNS integer[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(
    (SELECT array_agg((x)::int)
       FROM jsonb_array_elements_text(
              CASE WHEN jsonb_typeof(public.mos_planning_cfg() -> 'weekend_days') = 'array'
                   THEN public.mos_planning_cfg() -> 'weekend_days'
                   ELSE '[5]'::jsonb END) AS t(x)),
    ARRAY[5]);
$function$;
REVOKE ALL ON FUNCTION public."mos_weekend_days"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_weekend_days"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_work_due_at(p_from timestamp with time zone, p_hours numeric)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_left   interval := p_hours * interval '1 hour';
  v_cursor timestamptz := p_from;
  v_day    date;
  v_eod    timestamptz;
  i        int := 0;
BEGIN
  IF p_from IS NULL OR p_hours IS NULL THEN RETURN NULL; END IF;
  WHILE i < 400 LOOP
    i := i + 1;
    v_day := (v_cursor AT TIME ZONE 'Asia/Riyadh')::date;
    v_eod := ((v_day + 1)::timestamp AT TIME ZONE 'Asia/Riyadh');
    IF public.mos_is_working_day(v_day) THEN
      IF v_cursor + v_left <= v_eod THEN
        RETURN v_cursor + v_left;
      END IF;
      v_left := v_left - (v_eod - v_cursor);
    END IF;
    v_cursor := v_eod;
  END LOOP;
  RAISE EXCEPTION 'MOS:WORK_DUE_UNBOUNDED no working day within 400 days of %', p_from
    USING ERRCODE = 'data_exception';
END $function$;
REVOKE ALL ON FUNCTION public."mos_work_due_at"(p_from timestamp with time zone, p_hours numeric) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_work_due_at"(p_from timestamp with time zone, p_hours numeric) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_workflow_key_of(p_content_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN public.mos_perf_bucket_of(p_content_id) = 'video' THEN 'video_std' ELSE 'post_std' END;
$function$;
REVOKE ALL ON FUNCTION public."mos_workflow_key_of"(p_content_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_workflow_key_of"(p_content_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_working_days_between(p_from date, p_to date)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE((SELECT count(*)::int
                     FROM generate_series(p_from, p_to, interval '1 day') g(d)
                    WHERE public.mos_is_working_day(g.d::date)), 0);
$function$;
REVOKE ALL ON FUNCTION public."mos_working_days_between"(p_from date, p_to date) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_working_days_between"(p_from date, p_to date) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_working_days_from(p_start date, p_count integer)
 RETURNS SETOF date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT g.d::date
    FROM generate_series(p_start, p_start + (GREATEST(COALESCE(p_count, 0), 0) * 3 + 30), interval '1 day') g(d)
   WHERE public.mos_is_working_day(g.d::date)
   ORDER BY g.d
   LIMIT GREATEST(COALESCE(p_count, 0), 0);
$function$;
REVOKE ALL ON FUNCTION public."mos_working_days_from"(p_start date, p_count integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_working_days_from"(p_start date, p_count integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_workload_snapshot_hash()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT md5(
       'L:' || COALESCE((SELECT string_agg(x, '|' ORDER BY x) FROM (
              SELECT l.user_id::text || ';' || l.day::text || ';' || l.bucket || ';' ||
                     l.source || ';' || COALESCE(l.ref_id::text, '') || ';' ||
                     trim_scale(l.weight)::text AS x
                FROM public.mos_work_ledger_v l) a), '')
    || ' C:' || COALESCE((SELECT string_agg(c.user_id::text || ';' || c.bucket || ';' ||
                                            trim_scale(c.daily_slots)::text, '|'
                                            ORDER BY c.user_id, c.bucket)
                            FROM public.mos_user_capacity c), '')
    || ' R:' || COALESCE((SELECT string_agg(r.key || ';' || rl.bucket || ';' || rl.daily_new_tasks::text, '|'
                                            ORDER BY r.key, rl.bucket)
                            FROM public.mos_role_load rl JOIN public.roles r ON r.id = rl.role_id), '')
    || ' V:' || COALESCE((SELECT string_agg(lv.user_id::text || ';' ||
                                            (lv.start_at AT TIME ZONE 'Asia/Riyadh')::date::text || ';' ||
                                            (lv.end_at   AT TIME ZONE 'Asia/Riyadh')::date::text, '|'
                                            ORDER BY lv.user_id, lv.start_at)
                            FROM public.mos_leaves lv WHERE lv.status = 'approved'), '')
    || ' H:' || COALESCE((SELECT string_agg(h.day::text, '|' ORDER BY h.day) FROM public.mos_holidays h), '')
    || ' E:' || COALESCE((SELECT string_agg(e.workflow_key || ';' || e.step_key || ';' || e.bucket || ';' ||
                                            trim_scale(e.working_days)::text, '|'
                                            ORDER BY e.workflow_key, e.step_key, e.bucket)
                            FROM public.mos_step_effort e), '')
    || ' W:' || array_to_string(public.mos_weekend_days(), ',')
  );
$function$;
REVOKE ALL ON FUNCTION public."mos_workload_snapshot_hash"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_workload_snapshot_hash"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.notification_deliveries_watchdog()
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH swept AS (
    UPDATE notification_deliveries
       SET status = CASE WHEN attempts >= 5 THEN 'failed' ELSE 'pending' END,
           last_error = 'watchdog: claimed but never completed'
     WHERE status = 'running' AND claimed_at < now() - interval '10 minutes'
     RETURNING 1
  )
  SELECT COALESCE(count(*), 0)::integer FROM swept;
$function$;
REVOKE ALL ON FUNCTION public."notification_deliveries_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."notification_deliveries_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.notification_delivery_claim_next(p_worker text, p_limit integer DEFAULT 10)
 RETURNS SETOF notification_deliveries
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  UPDATE notification_deliveries
     SET status = 'running', attempts = attempts + 1, claimed_at = now()
   WHERE id IN (
     SELECT id FROM notification_deliveries
      WHERE status = 'pending'
      ORDER BY created_at
      FOR UPDATE SKIP LOCKED
      LIMIT p_limit
   )
   RETURNING *;
$function$;
REVOKE ALL ON FUNCTION public."notification_delivery_claim_next"(p_worker text, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."notification_delivery_claim_next"(p_worker text, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.notification_delivery_complete(p_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  UPDATE notification_deliveries
     SET status = 'sent', sent_at = now()
   WHERE id = p_id AND status = 'running';
$function$;
REVOKE ALL ON FUNCTION public."notification_delivery_complete"(p_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."notification_delivery_complete"(p_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.notification_delivery_fail(p_id uuid, p_error text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  UPDATE notification_deliveries
     SET status = CASE WHEN attempts >= 5 THEN 'failed' ELSE 'pending' END,
         last_error = p_error
   WHERE id = p_id AND status = 'running';
$function$;
REVOKE ALL ON FUNCTION public."notification_delivery_fail"(p_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."notification_delivery_fail"(p_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.notify_emit(p_workspace text, p_event text, p_role_keys text[], p_user_ids uuid[], p_title_ar text, p_title_en text, p_body_ar text, p_body_en text, p_url text, p_channels text[] DEFAULT NULL::text[], p_dedupe_key text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_external    boolean;
  v_uid         uuid;
  v_nid         uuid;
  v_count       integer := 0;
  v_role_ids    uuid[];
  v_grid_inapp  boolean;
  v_grid_push   boolean;
  v_grid_wa     boolean;
  v_wa_pref     boolean;
  v_fire_inapp  boolean;
  v_fire_push   boolean;
  v_fire_wa     boolean;
  v_allow_inapp boolean := (p_channels IS NULL) OR ('inapp'    = ANY(p_channels));
  v_allow_push  boolean := (p_channels IS NULL) OR ('push'     = ANY(p_channels));
  v_allow_wa    boolean := (p_channels IS NULL) OR ('whatsapp' = ANY(p_channels));
BEGIN
  v_external := COALESCE(
    (SELECT (value->>'enabled')::boolean FROM public.mos_settings WHERE key = 'external_effects'),
    true);

  FOR v_uid IN
    SELECT DISTINCT s.uid
      FROM (
        SELECT unnest(p_user_ids) AS uid
        UNION
        SELECT u.id
          FROM public.users u
         WHERE u.is_active
           AND EXISTS (
             SELECT 1
               FROM jsonb_array_elements(COALESCE(u.role_assignments, '[]'::jsonb)) e
               JOIN public.roles r ON r.id::text = e->>'role_id'
              WHERE r.key = ANY(p_role_keys))
      ) s
     WHERE s.uid IS NOT NULL
  LOOP
    SELECT array_agg((e->>'role_id')::uuid)
      INTO v_role_ids
      FROM public.users u,
           jsonb_array_elements(COALESCE(u.role_assignments, '[]'::jsonb)) e
     WHERE u.id = v_uid;

    SELECT COALESCE(bool_or(nr.enabled), false) INTO v_grid_push
      FROM public.notification_rules nr
     WHERE nr.event = p_event AND nr.channel = 'push'
       AND nr.role_id = ANY(COALESCE(v_role_ids, '{}'));

    SELECT COALESCE(bool_or(nr.enabled), false) INTO v_grid_wa
      FROM public.notification_rules nr
     WHERE nr.event = p_event AND nr.channel = 'whatsapp'
       AND nr.role_id = ANY(COALESCE(v_role_ids, '{}'));

    IF p_channels IS NULL THEN
      v_fire_inapp := true;
    ELSE
      SELECT COALESCE(bool_or(nr.enabled), false) INTO v_grid_inapp
        FROM public.notification_rules nr
       WHERE nr.event = p_event AND nr.channel = 'inapp'
         AND nr.role_id = ANY(COALESCE(v_role_ids, '{}'));
      v_fire_inapp := v_allow_inapp AND v_grid_inapp;
    END IF;

    v_fire_push := v_allow_push AND v_grid_push;
    v_fire_wa   := v_allow_wa   AND v_grid_wa;

    IF NOT (v_fire_inapp OR v_fire_push OR v_fire_wa) THEN
      CONTINUE;
    END IF;

    -- exactly-once: a conflict on the per-recipient key means this emission
    -- already happened — skip the notification AND its push/WhatsApp legs.
    v_nid := NULL;
    INSERT INTO public.notifications
      (user_id, workspace, kind, title_ar, title_en, body_ar, body_en, url, read_at, dedupe_key)
    VALUES
      (v_uid, p_workspace, p_event, p_title_ar, p_title_en, p_body_ar, p_body_en, p_url,
       CASE WHEN v_fire_inapp THEN NULL ELSE now() END,
       CASE WHEN p_dedupe_key IS NULL THEN NULL ELSE p_dedupe_key || ':' || v_uid::text END)
    ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
    RETURNING id INTO v_nid;
    IF v_nid IS NULL THEN
      CONTINUE;
    END IF;
    v_count := v_count + 1;

    IF v_fire_push THEN
      IF v_external THEN
        INSERT INTO public.push_outbox (user_id, kind, title, body, url, tag, dedupe_key)
        VALUES (
          v_uid,
          'notify:' || p_event,
          COALESCE(p_title_ar, p_title_en),
          COALESCE(p_body_ar, p_body_en, ''),
          p_url,
          'ntf-' || p_event,
          'ntf:' || v_nid || ':' || v_uid
        )
        ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
      ELSE
        RAISE NOTICE 'notify_emit: push skipped (external_effects off) event=% user=%', p_event, v_uid;
      END IF;
    END IF;

    IF v_fire_wa THEN
      SELECT p.whatsapp_enabled INTO v_wa_pref
        FROM public.notification_prefs p WHERE p.user_id = v_uid;
      v_wa_pref := COALESCE(v_wa_pref, true);

      IF v_external AND v_wa_pref THEN
        INSERT INTO public.notification_deliveries (notification_id, channel)
        VALUES (v_nid, 'whatsapp');
      ELSIF NOT v_external AND v_wa_pref THEN
        INSERT INTO public.notification_deliveries (notification_id, channel, status, last_error)
        VALUES (v_nid, 'whatsapp', 'skipped', 'external-effects-off');
      END IF;
    END IF;
  END LOOP;

  RETURN v_count;
END;
$function$;
REVOKE ALL ON FUNCTION public."notify_emit"(p_workspace text, p_event text, p_role_keys text[], p_user_ids uuid[], p_title_ar text, p_title_en text, p_body_ar text, p_body_en text, p_url text, p_channels text[], p_dedupe_key text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."notify_emit"(p_workspace text, p_event text, p_role_keys text[], p_user_ids uuid[], p_title_ar text, p_title_en text, p_body_ar text, p_body_en text, p_url text, p_channels text[], p_dedupe_key text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.office_outreach_can_view_record(p_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r records;
BEGIN
  SELECT * INTO r FROM records WHERE id = p_id;
  IF NOT FOUND THEN RETURN false; END IF;
  RETURN r.model_id IN (SELECT s.model_id FROM wassell_my_view_scope_all_models() s(model_id))
      OR wassell_can_view_record(auth.uid(), r);
END $function$;
REVOKE ALL ON FUNCTION public."office_outreach_can_view_record"(p_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."office_outreach_can_view_record"(p_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.office_outreach_cancel(p_request_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_n int;
BEGIN
  IF auth.uid() IS NULL OR NOT office_outreach_can_view_record(p_request_id) THEN
    RAISE EXCEPTION 'request_not_found' USING ERRCODE = 'WS422';
  END IF;
  UPDATE scheduled_whatsapp_jobs j SET status = 'cancelled', error_message = 'cancelled by rep', finished_at = now()
    FROM office_outreach o
   WHERE o.request_id = p_request_id AND o.status = 'queued' AND j.id = o.job_id AND j.status = 'queued';
  UPDATE office_outreach SET status = 'cancelled', error = COALESCE(error, 'cancelled by rep')
   WHERE request_id = p_request_id AND status = 'queued';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $function$;
REVOKE ALL ON FUNCTION public."office_outreach_cancel"(p_request_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."office_outreach_cancel"(p_request_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.office_outreach_candidates(p_request_id uuid, p_include_city boolean DEFAULT false)
 RETURNS TABLE(office_id uuid, office_name text, phone text, district_id text, district_name text, match_kind text, last_contacted_at timestamp with time zone, replied_before boolean, do_not_contact boolean, recently_contacted boolean, in_this_request boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_req records; v_client records;
  v_offices_model uuid := (SELECT id FROM models WHERE name = 'real_estate_offices');
  v_include text[]; v_exclude text[]; v_cities text[];
  v_recontact int := (SELECT recontact_days FROM office_outreach_settings WHERE id = 1);
BEGIN
  IF auth.uid() IS NULL OR NOT office_outreach_can_view_record(p_request_id) THEN
    RAISE EXCEPTION 'request_not_found' USING ERRCODE = 'WS422';
  END IF;
  SELECT * INTO v_req FROM records WHERE id = p_request_id;
  SELECT * INTO v_client FROM records
   WHERE id::text = office_outreach_first_id(v_req.data->'client_id');
  IF NOT FOUND THEN RETURN; END IF;

  SELECT array_agg(DISTINCT it->>'district_id') FILTER (WHERE COALESCE(it->>'polarity','include') <> 'exclude'),
         array_agg(DISTINCT it->>'district_id') FILTER (WHERE it->>'polarity' = 'exclude')
    INTO v_include, v_exclude
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_client.data->'location_items') = 'array'
                                   THEN v_client.data->'location_items' ELSE '[]'::jsonb END) it
   WHERE it->>'kind' = 'district' AND COALESCE(it->>'district_id','') <> '';

  SELECT array_agg(DISTINCT c) INTO v_cities FROM (
    SELECT jsonb_array_elements_text(CASE jsonb_typeof(v_client.data->'location'->'city')
             WHEN 'array' THEN v_client.data->'location'->'city'
             WHEN 'string' THEN jsonb_build_array(v_client.data->'location'->'city')
             ELSE '[]'::jsonb END) c
    UNION
    SELECT pc.record_id::text FROM geo_boundaries d
      JOIN geo_boundaries pc ON pc.tier = 'city' AND pc.external_id = d.parent_external_id
     WHERE d.tier = 'district' AND d.record_id::text = ANY (COALESCE(v_include, '{}'))
  ) x WHERE c IS NOT NULL AND c <> '';

  RETURN QUERY
  WITH o AS (
    SELECT r.id, NULLIF(btrim(r.data->>'office_name'), '') nm,
           ksa_phone_canon(r.data->>'mobile_number') ph,
           r.data->'location'->>'district' dist,
           r.data->'location'->>'city' city
      FROM records r
     WHERE r.model_id = v_offices_model
       AND COALESCE(r.data->>'mobile_number', '') <> ''
  ), matched AS (
    SELECT o.*, CASE WHEN o.dist = ANY (COALESCE(v_include, '{}')) THEN 'district' ELSE 'city' END mk
      FROM o
     WHERE (o.dist = ANY (COALESCE(v_include, '{}'))
            OR (p_include_city AND o.city = ANY (COALESCE(v_cities, '{}'))))
       AND NOT (COALESCE(o.dist, '') = ANY (COALESCE(v_exclude, '{}')))
       AND o.ph IS NOT NULL AND o.ph <> ''
  ), dedup AS (
    SELECT DISTINCT ON (ph) * FROM matched
     ORDER BY ph, (mk = 'district') DESC, (nm IS NOT NULL) DESC, id
  )
  SELECT d.id, d.nm, d.ph, d.dist,
         (SELECT g.name_ar FROM geo_boundaries g WHERE g.tier = 'district' AND g.record_id::text = d.dist LIMIT 1),
         d.mk,
         (SELECT max(oo.created_at) FROM office_outreach oo WHERE oo.office_phone = d.ph AND oo.status <> 'cancelled'),
         EXISTS (SELECT 1 FROM office_outreach oo WHERE oo.office_phone = d.ph AND oo.replied_at IS NOT NULL),
         EXISTS (SELECT 1 FROM office_do_not_contact n WHERE n.phone = d.ph),
         EXISTS (SELECT 1 FROM office_outreach oo WHERE oo.office_phone = d.ph AND oo.status IN ('queued','sent')
                  AND oo.created_at > now() - make_interval(days => v_recontact)),
         EXISTS (SELECT 1 FROM office_outreach oo WHERE oo.request_id = p_request_id AND oo.office_phone = d.ph
                  AND oo.status <> 'cancelled')
    FROM dedup d
   ORDER BY 8 DESC, (d.mk = 'district') DESC, (d.nm IS NOT NULL) DESC, d.nm NULLS LAST, d.id;
END $function$;
REVOKE ALL ON FUNCTION public."office_outreach_candidates"(p_request_id uuid, p_include_city boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."office_outreach_candidates"(p_request_id uuid, p_include_city boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.office_outreach_enqueue(p_request_id uuid, p_messages jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  s office_outreach_settings;
  v_today date := office_outreach_riyadh_today();
  v_status jsonb;
  v_per_day int; v_min_gap int; v_max_gap int;
  v_req records;
  v_offices_model uuid := (SELECT id FROM models WHERE name = 'real_estate_offices');
  v_client_id uuid;
  v_cursor timestamptz;
  v_local timestamp; v_day date; v_count int;
  m jsonb; v_office records; v_ph text; v_name text; v_body text;
  v_job uuid; v_oo uuid;
  v_queued int := 0; v_first timestamptz; v_last timestamptz;
  v_skipped jsonb := '[]'::jsonb;
  v_seen text[] := '{}';
  v_author uuid;
  v_guard int;
BEGIN
  IF auth.uid() IS NULL OR NOT office_outreach_can_view_record(p_request_id) THEN
    RAISE EXCEPTION 'request_not_found' USING ERRCODE = 'WS422';
  END IF;
  IF jsonb_typeof(p_messages) <> 'array' OR jsonb_array_length(p_messages) = 0 THEN
    RAISE EXCEPTION 'outreach_nothing_to_send' USING ERRCODE = 'WS422';
  END IF;

  PERFORM 1 FROM office_outreach_settings WHERE id = 1 FOR UPDATE;
  SELECT * INTO s FROM office_outreach_settings WHERE id = 1;
  v_status := office_outreach_line_status();
  IF s.device_id IS NULL OR NOT (v_status->>'line_active')::boolean THEN
    RAISE EXCEPTION 'outreach_no_line' USING ERRCODE = 'WS422';
  END IF;
  IF s.line_started_on IS NULL THEN
    RAISE EXCEPTION 'outreach_no_line' USING ERRCODE = 'WS422';
  END IF;
  IF s.paused_until IS NOT NULL AND s.paused_until > now() THEN
    RAISE EXCEPTION 'outreach_paused' USING ERRCODE = 'WS422';
  END IF;
  v_per_day := (v_status->>'per_day')::int;
  IF v_per_day <= 0 THEN
    RAISE EXCEPTION 'outreach_warming_up' USING ERRCODE = 'WS422';
  END IF;
  v_min_gap := GREATEST((v_status->>'min_gap_s')::int, 60);
  v_max_gap := GREATEST((v_status->>'max_gap_s')::int, v_min_gap);

  SELECT * INTO v_req FROM records WHERE id = p_request_id;
  v_client_id := NULLIF(office_outreach_first_id(v_req.data->'client_id'), '')::uuid;
  SELECT id INTO v_author FROM users WHERE auth_uid = auth.uid() LIMIT 1;

  v_cursor := GREATEST(now() + interval '2 minutes',
                       COALESCE((SELECT max(deliver_at) FROM office_outreach
                                  WHERE device_id = s.device_id AND status = 'queued'), now())
                       + make_interval(secs => v_min_gap + floor(random() * (v_max_gap - v_min_gap + 1))));

  FOR m IN SELECT * FROM jsonb_array_elements(p_messages) LOOP
    SELECT * INTO v_office FROM records
     WHERE id::text = m->>'office_id' AND model_id = v_offices_model;
    IF NOT FOUND THEN
      v_skipped := v_skipped || jsonb_build_object('office_id', m->>'office_id', 'reason', 'unknown_office'); CONTINUE;
    END IF;
    v_ph := ksa_phone_canon(v_office.data->>'mobile_number');
    v_name := NULLIF(btrim(v_office.data->>'office_name'), '');
    v_body := btrim(COALESCE(m->>'body', ''));
    IF v_ph IS NULL OR v_ph = '' THEN
      v_skipped := v_skipped || jsonb_build_object('office_id', v_office.id, 'reason', 'no_phone'); CONTINUE;
    END IF;
    IF v_body = '' OR length(v_body) > 1500 THEN
      v_skipped := v_skipped || jsonb_build_object('office_id', v_office.id, 'reason', 'bad_body'); CONTINUE;
    END IF;
    IF v_ph = ANY (v_seen) THEN
      v_skipped := v_skipped || jsonb_build_object('office_id', v_office.id, 'reason', 'duplicate_phone'); CONTINUE;
    END IF;
    IF EXISTS (SELECT 1 FROM office_do_not_contact WHERE phone = v_ph) THEN
      v_skipped := v_skipped || jsonb_build_object('office_id', v_office.id, 'reason', 'do_not_contact'); CONTINUE;
    END IF;
    IF EXISTS (SELECT 1 FROM office_outreach WHERE request_id = p_request_id AND office_phone = v_ph AND status <> 'cancelled') THEN
      v_skipped := v_skipped || jsonb_build_object('office_id', v_office.id, 'reason', 'already_in_request'); CONTINUE;
    END IF;
    IF EXISTS (SELECT 1 FROM office_outreach WHERE office_phone = v_ph AND status IN ('queued','sent')
                AND created_at > now() - make_interval(days => s.recontact_days))
       AND NOT EXISTS (SELECT 1 FROM office_outreach WHERE office_phone = v_ph AND replied_at IS NOT NULL) THEN
      v_skipped := v_skipped || jsonb_build_object('office_id', v_office.id, 'reason', 'recently_contacted'); CONTINUE;
    END IF;
    v_seen := v_seen || v_ph;

    v_guard := 0;
    LOOP
      v_guard := v_guard + 1;
      IF v_guard > 400 THEN RAISE EXCEPTION 'outreach_schedule_overflow' USING ERRCODE = 'WS422'; END IF;
      v_local := v_cursor AT TIME ZONE 'Asia/Riyadh';
      v_day := v_local::date;
      IF extract(hour FROM v_local) < s.send_start_hour THEN
        v_cursor := ((v_day + make_interval(hours => s.send_start_hour, mins => floor(random() * 20)::int))
                     AT TIME ZONE 'Asia/Riyadh');
        CONTINUE;
      END IF;
      IF extract(hour FROM v_local) >= s.send_end_hour THEN
        v_cursor := (((v_day + 1) + make_interval(hours => s.send_start_hour, mins => floor(random() * 20)::int))
                     AT TIME ZONE 'Asia/Riyadh');
        CONTINUE;
      END IF;
      SELECT count(*) INTO v_count FROM office_outreach
       WHERE device_id = s.device_id AND status <> 'cancelled'
         AND (deliver_at AT TIME ZONE 'Asia/Riyadh')::date = v_day;
      IF v_count >= v_per_day THEN
        v_cursor := (((v_day + 1) + make_interval(hours => s.send_start_hour, mins => floor(random() * 20)::int))
                     AT TIME ZONE 'Asia/Riyadh');
        CONTINUE;
      END IF;
      EXIT;
    END LOOP;

    v_oo := gen_random_uuid();
    INSERT INTO scheduled_whatsapp_jobs (device_id, chat_wid, phone, body, media, reference, deliver_at, created_by_user_id)
    VALUES (s.device_id, v_ph || '@c.us', '+' || v_ph, v_body, '[]'::jsonb, 'office_outreach:' || v_oo, v_cursor, auth.uid())
    RETURNING id INTO v_job;
    INSERT INTO office_outreach (id, request_id, client_id, office_id, office_phone, office_name, device_id, body,
                                 status, job_id, deliver_at, created_by)
    VALUES (v_oo, p_request_id, v_client_id, v_office.id, v_ph, v_name, s.device_id, v_body,
            'queued', v_job, v_cursor, auth.uid());

    v_queued := v_queued + 1;
    v_first := COALESCE(v_first, v_cursor);
    v_last := v_cursor;
    v_cursor := v_cursor + make_interval(secs => v_min_gap + floor(random() * (v_max_gap - v_min_gap + 1)));
  END LOOP;

  IF v_queued > 0 THEN
    UPDATE records SET data = data
      || CASE WHEN COALESCE(data->>'request_status', 'received') IN ('received', 'offices_selected')
              THEN jsonb_build_object('request_status', 'offices_contacted') ELSE '{}'::jsonb END
      || jsonb_build_object('request_updates',
           COALESCE(CASE WHEN jsonb_typeof(data->'request_updates') = 'array' THEN data->'request_updates' END, '[]'::jsonb)
           || jsonb_build_array(jsonb_build_object(
                'id', gen_random_uuid()::text,
                'text', format('جُدول إرسال الطلب إلى %s مكتب عقاري (من %s إلى %s بتوقيت الرياض)',
                               v_queued,
                               to_char(v_first AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD HH24:MI'),
                               to_char(v_last  AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD HH24:MI')),
                'author_id', v_author,
                'created_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))))
     WHERE id = p_request_id;
  END IF;

  RETURN jsonb_build_object('queued', v_queued, 'skipped', v_skipped,
                            'first_at', v_first, 'last_at', v_last, 'per_day', v_per_day);
END $function$;
REVOKE ALL ON FUNCTION public."office_outreach_enqueue"(p_request_id uuid, p_messages jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."office_outreach_enqueue"(p_request_id uuid, p_messages jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.office_outreach_first_id(v jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE jsonb_typeof(v)
           WHEN 'string' THEN NULLIF(v #>> '{}', '')
           WHEN 'array'  THEN NULLIF(v ->> 0, '')
           ELSE NULL END
$function$;
REVOKE ALL ON FUNCTION public."office_outreach_first_id"(v jsonb) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.office_outreach_line_status()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  s office_outreach_settings;
  v_today date := office_outreach_riyadh_today();
  v_age int;
  v_step jsonb;
  v_sent7 int; v_replied7 int;
  v_today_count int;
  v_per_day int;
  v_line_active boolean;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO s FROM office_outreach_settings WHERE id = 1;
  v_line_active := s.device_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM whatsapp_numbers w WHERE w.device_id = s.device_id AND w.is_active);
  v_age := CASE WHEN s.line_started_on IS NULL THEN NULL ELSE v_today - s.line_started_on END;
  IF v_age IS NOT NULL THEN
    SELECT st INTO v_step FROM jsonb_array_elements(s.ramp) st
     WHERE (st->>'from_day')::int <= v_age ORDER BY (st->>'from_day')::int DESC LIMIT 1;
  END IF;
  SELECT count(*) FILTER (WHERE status = 'sent'), count(*) FILTER (WHERE status = 'sent' AND replied_at IS NOT NULL)
    INTO v_sent7, v_replied7
    FROM office_outreach WHERE device_id = s.device_id AND sent_at > now() - interval '7 days';
  SELECT count(*) INTO v_today_count FROM office_outreach
   WHERE device_id = s.device_id AND status <> 'cancelled'
     AND (deliver_at AT TIME ZONE 'Asia/Riyadh')::date = v_today;
  v_per_day := COALESCE((v_step->>'per_day')::int, 0);
  IF v_per_day > 0 AND ((s.half_cap_until IS NOT NULL AND s.half_cap_until >= v_today)
       OR (v_sent7 >= s.low_reply_min_sent AND v_replied7::numeric / NULLIF(v_sent7, 0) < s.low_reply_rate)) THEN
    v_per_day := GREATEST(1, ceil(v_per_day / 2.0)::int);
  END IF;
  RETURN jsonb_build_object(
    'device_id', s.device_id,
    'line_active', v_line_active,
    'line_started_on', s.line_started_on,
    'line_age_days', v_age,
    'per_day', v_per_day,
    'min_gap_s', COALESCE((v_step->>'min_gap_s')::int, 0),
    'max_gap_s', COALESCE((v_step->>'max_gap_s')::int, 0),
    'warming_up', v_age IS NOT NULL AND v_per_day = 0,
    'next_step_day', (SELECT min((st->>'from_day')::int) FROM jsonb_array_elements(s.ramp) st
                       WHERE (st->>'from_day')::int > COALESCE(v_age, -1) AND (st->>'per_day')::int > 0),
    'today_scheduled', v_today_count,
    'sent_7d', v_sent7, 'replied_7d', v_replied7,
    'paused_until', s.paused_until, 'pause_reason', s.pause_reason,
    'half_cap_until', s.half_cap_until,
    'send_start_hour', s.send_start_hour, 'send_end_hour', s.send_end_hour,
    'recontact_days', s.recontact_days,
    'ramp', s.ramp,
    'low_reply_rate', s.low_reply_rate, 'low_reply_min_sent', s.low_reply_min_sent,
    'queued', (SELECT count(*) FROM office_outreach WHERE device_id = s.device_id AND status = 'queued'),
    'can_send', v_line_active AND v_age IS NOT NULL AND v_per_day > 0
                AND (s.paused_until IS NULL OR s.paused_until <= now())
  );
END $function$;
REVOKE ALL ON FUNCTION public."office_outreach_line_status"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."office_outreach_line_status"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.office_outreach_riyadh_today()
 RETURNS date
 LANGUAGE sql
 STABLE
AS $function$ SELECT (now() AT TIME ZONE 'Asia/Riyadh')::date $function$;
REVOKE ALL ON FUNCTION public."office_outreach_riyadh_today"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.office_outreach_settings_save(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NOT wassell_is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'outreach_admin_only' USING ERRCODE = 'WS422';
  END IF;
  IF p ? 'device_id' AND NULLIF(p->>'device_id', '') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM whatsapp_numbers WHERE device_id = p->>'device_id') THEN
    RAISE EXCEPTION 'outreach_unknown_line' USING ERRCODE = 'WS422';
  END IF;
  IF p ? 'ramp' AND jsonb_typeof(p->'ramp') <> 'array' THEN
    RAISE EXCEPTION 'outreach_bad_ramp' USING ERRCODE = 'WS422';
  END IF;
  UPDATE office_outreach_settings SET
    device_id          = CASE WHEN p ? 'device_id' THEN NULLIF(p->>'device_id', '') ELSE device_id END,
    line_started_on    = CASE WHEN p ? 'line_started_on' THEN NULLIF(p->>'line_started_on', '')::date ELSE line_started_on END,
    send_start_hour    = COALESCE((p->>'send_start_hour')::int, send_start_hour),
    send_end_hour      = COALESCE((p->>'send_end_hour')::int, send_end_hour),
    recontact_days     = COALESCE((p->>'recontact_days')::int, recontact_days),
    ramp               = COALESCE(p->'ramp', ramp),
    low_reply_rate     = COALESCE((p->>'low_reply_rate')::numeric, low_reply_rate),
    low_reply_min_sent = COALESCE((p->>'low_reply_min_sent')::int, low_reply_min_sent),
    paused_until       = CASE WHEN (p->>'resume')::boolean IS TRUE THEN NULL ELSE paused_until END,
    pause_reason       = CASE WHEN (p->>'resume')::boolean IS TRUE THEN NULL ELSE pause_reason END,
    updated_at         = now()
  WHERE id = 1;
  RETURN office_outreach_line_status();
END $function$;
REVOKE ALL ON FUNCTION public."office_outreach_settings_save"(p jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."office_outreach_settings_save"(p jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.our_projects_sync_website()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_is_our boolean;
  v_new text;
  v_old text;
BEGIN
  SELECT (m.name = 'our_projects') INTO v_is_our
  FROM public.models m WHERE m.id = COALESCE(NEW.model_id, OLD.model_id);
  IF NOT COALESCE(v_is_our, false) THEN RETURN NULL; END IF;

  IF TG_OP <> 'DELETE' THEN
    v_new := CASE WHEN jsonb_typeof(NEW.data->'project') = 'array'
                  THEN NEW.data->'project'->>0 ELSE NEW.data->>'project' END;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    v_old := CASE WHEN jsonb_typeof(OLD.data->'project') = 'array'
                  THEN OLD.data->'project'->>0 ELSE OLD.data->>'project' END;
  END IF;

  IF v_new ~ '^[0-9a-fA-F-]{36}$' THEN
    UPDATE public.records SET data = data WHERE id = v_new::uuid;
  END IF;
  IF v_old ~ '^[0-9a-fA-F-]{36}$' AND v_old IS DISTINCT FROM v_new THEN
    UPDATE public.records SET data = data WHERE id = v_old::uuid;
  END IF;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public."our_projects_sync_website"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."our_projects_sync_website"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.pdf_compress_claim_next(p_worker_id text)
 RETURNS TABLE(job_id uuid, file_id uuid, attempts integer, storage_bucket text, storage_path text, mime_type text, size_bytes bigint, original_name text, folder_id uuid, model_id uuid, record_id uuid, uploaded_by_user_id uuid)
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  WITH claimed AS (
    UPDATE public.pdf_compress_jobs j
       SET status     = 'running',
           worker_id  = p_worker_id,
           started_at = now(),
           attempts   = j.attempts + 1
     WHERE j.id = (
       SELECT id FROM public.pdf_compress_jobs
        WHERE status = 'queued'
        ORDER BY created_at
        FOR UPDATE SKIP LOCKED
        LIMIT 1
     )
     RETURNING j.id, j.file_id, j.attempts
  )
  SELECT c.id, c.file_id, c.attempts,
         f.storage_bucket, f.storage_path, f.mime_type, f.size_bytes, f.original_name,
         f.folder_id, f.model_id, f.record_id, f.uploaded_by_user_id
    FROM claimed c
    JOIN public.files f ON f.id = c.file_id;
$function$;
REVOKE ALL ON FUNCTION public."pdf_compress_claim_next"(p_worker_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."pdf_compress_claim_next"(p_worker_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.pdf_compress_complete(p_job_id uuid, p_result_file_id uuid, p_original_bytes bigint, p_compressed_bytes bigint)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_file uuid;
BEGIN
  UPDATE public.pdf_compress_jobs
     SET status = 'completed',
         finished_at = now(),
         error = NULL,
         result_file_id = p_result_file_id,
         original_bytes = p_original_bytes,
         compressed_bytes = p_compressed_bytes
   WHERE id = p_job_id AND status = 'running'
  RETURNING file_id INTO v_file;
  RETURN v_file IS NOT NULL;
END $function$;
REVOKE ALL ON FUNCTION public."pdf_compress_complete"(p_job_id uuid, p_result_file_id uuid, p_original_bytes bigint, p_compressed_bytes bigint) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."pdf_compress_complete"(p_job_id uuid, p_result_file_id uuid, p_original_bytes bigint, p_compressed_bytes bigint) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.pdf_compress_enqueue(p_file_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  PERFORM 1 FROM public.files WHERE id = p_file_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  INSERT INTO public.pdf_compress_jobs (file_id)
  VALUES (p_file_id)
  ON CONFLICT (file_id) WHERE status IN ('queued','running') DO NOTHING;

  RETURN 'pending';
END $function$;
REVOKE ALL ON FUNCTION public."pdf_compress_enqueue"(p_file_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."pdf_compress_enqueue"(p_file_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.pdf_compress_fail(p_job_id uuid, p_error text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_file uuid;
BEGIN
  UPDATE public.pdf_compress_jobs
     SET status = 'failed', finished_at = now(), error = p_error
   WHERE id = p_job_id AND status = 'running'
  RETURNING file_id INTO v_file;
  RETURN v_file IS NOT NULL;
END $function$;
REVOKE ALL ON FUNCTION public."pdf_compress_fail"(p_job_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."pdf_compress_fail"(p_job_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.pdf_compress_requeue(p_job_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_file uuid;
BEGIN
  UPDATE public.pdf_compress_jobs
     SET status = 'queued', worker_id = NULL, started_at = NULL
   WHERE id = p_job_id AND status = 'running'
  RETURNING file_id INTO v_file;
  RETURN v_file IS NOT NULL;
END $function$;
REVOKE ALL ON FUNCTION public."pdf_compress_requeue"(p_job_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."pdf_compress_requeue"(p_job_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.pdf_compress_watchdog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_count int := 0;
BEGIN
  WITH stale AS (
    UPDATE public.pdf_compress_jobs
       SET status = 'failed',
           finished_at = now(),
           error = 'watchdog: compression did not finish within 15 minutes — likely crashed mid-run.'
     WHERE status = 'running'
       AND started_at < now() - interval '15 minutes'
    RETURNING 1
  )
  SELECT COUNT(*) INTO v_count FROM stale;
  RETURN v_count;
END $function$;
REVOKE ALL ON FUNCTION public."pdf_compress_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."pdf_compress_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.phone_normalize(p_raw text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE
  v_trimmed text;
  v_has_plus boolean;
  v_digits text;
BEGIN
  IF p_raw IS NULL THEN RETURN NULL; END IF;
  v_trimmed := btrim(p_raw);
  IF v_trimmed = '' THEN RETURN NULL; END IF;
  v_has_plus := starts_with(v_trimmed, '+');
  v_digits := regexp_replace(v_trimmed, '\D', '', 'g');
  IF length(v_digits) < 7 THEN RETURN NULL; END IF;

  IF v_has_plus THEN
    RETURN '+' || public.phone_strip_trunk_zero(v_digits);
  END IF;
  IF starts_with(v_digits, '00') THEN
    RETURN '+' || public.phone_strip_trunk_zero(substring(v_digits FROM 3));
  END IF;
  IF starts_with(v_digits, '0') THEN
    RETURN '+966' || substring(v_digits FROM 2);
  END IF;
  IF starts_with(v_digits, '966') THEN
    RETURN '+' || public.phone_strip_trunk_zero(v_digits);
  END IF;
  RETURN '+966' || v_digits;
END;
$function$;
REVOKE ALL ON FUNCTION public."phone_normalize"(p_raw text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.phone_strip_trunk_zero(p_digits text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE
  cc text;
BEGIN
  -- Longest-prefix wins. Saudi (3) checked before US/Canada (1).
  FOR cc IN
    SELECT v FROM (VALUES
      ('966'), ('971'), ('965'), ('973'), ('974'), ('968'), ('967'),
      ('962'), ('961'), ('963'), ('964'), ('212'),
      ('20'), ('90'), ('92'), ('91'), ('44'), ('33'), ('49'),
      ('1')
    ) AS t(v) ORDER BY length(v) DESC
  LOOP
    IF starts_with(p_digits, cc || '0') THEN
      RETURN cc || substring(p_digits FROM length(cc) + 2);
    END IF;
  END LOOP;
  RETURN p_digits;
END;
$function$;
REVOKE ALL ON FUNCTION public."phone_strip_trunk_zero"(p_digits text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.portal_auto_register_candidates(p_since timestamp with time zone)
 RETURNS TABLE(attribution_id uuid, client_record_id uuid, project_record_id uuid, campaign_id uuid, occurred_at timestamp with time zone, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT e.id,
         e.client_record_id,
         COALESCE(c.project_id, NULLIF(c.project_ids->>0, '')::uuid),
         c.id,
         e.occurred_at,
         e.created_at
    FROM public.client_attributions_effective e
    LEFT JOIN public.mos_execution_ads       ad ON ad.id = e.ad_id
    LEFT JOIN public.mos_campaign_executions ex ON ex.id = COALESCE(e.execution_id, ad.execution_id)
    LEFT JOIN public.mos_campaigns           c  ON c.id  = COALESCE(e.campaign_id, ex.campaign_id)
   WHERE e.created_at >= p_since
     AND COALESCE(c.project_id, NULLIF(c.project_ids->>0, '')::uuid) IS NOT NULL
   ORDER BY e.created_at;
$function$;
REVOKE ALL ON FUNCTION public."portal_auto_register_candidates"(p_since timestamp with time zone) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_auto_register_candidates"(p_since timestamp with time zone) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_browserbase_auth_state(p_portal_record_id uuid, p_reused boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_data jsonb; v_state jsonb; v_established timestamptz;
BEGIN
  SELECT data INTO v_data FROM public.records
    WHERE id = p_portal_record_id AND model_id = '1ead0000-0000-4000-8000-000000000001' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Portal not found' USING ERRCODE = 'WS404'; END IF;
  IF COALESCE(v_data->>'browserbase_persist_context', 'false') <> 'true' THEN
    RAISE EXCEPTION 'Persistent context is not enabled for this portal' USING ERRCODE = 'WS422';
  END IF;
  v_established := NULLIF(v_data->>'browserbase_authenticated_at', '')::timestamptz;
  v_state := jsonb_build_object('browserbase_last_authenticated_at', now());
  IF p_reused AND v_established IS NOT NULL THEN
    v_state := v_state || jsonb_build_object('browserbase_session_reused_at', now(),
      'browserbase_login_survived_s', greatest(0, floor(extract(epoch FROM now() - v_established))));
  ELSE
    v_state := v_state || jsonb_build_object('browserbase_authenticated_at', now(),
      'browserbase_login_survived_s', 0);
  END IF;
  UPDATE public.records SET data = data || v_state WHERE id = p_portal_record_id;
  RETURN v_state;
END $function$;
REVOKE ALL ON FUNCTION public."portal_browserbase_auth_state"(p_portal_record_id uuid, p_reused boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_browserbase_auth_state"(p_portal_record_id uuid, p_reused boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_browserbase_context_set(p_portal_record_id uuid, p_context_id text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_data jsonb; v_context text;
BEGIN
  IF NULLIF(btrim(p_context_id), '') IS NULL THEN
    RAISE EXCEPTION 'Browserbase context ID is required' USING ERRCODE = 'WS422';
  END IF;
  SELECT data INTO v_data FROM public.records
    WHERE id = p_portal_record_id AND model_id = '1ead0000-0000-4000-8000-000000000001' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Portal not found' USING ERRCODE = 'WS404'; END IF;
  IF COALESCE(v_data->>'browserbase_persist_context', 'false') <> 'true' THEN
    RAISE EXCEPTION 'Persistent context is not enabled for this portal' USING ERRCODE = 'WS422';
  END IF;
  v_context := NULLIF(v_data->>'browserbase_context_id', '');
  IF v_context IS NULL THEN
    v_context := p_context_id;
    UPDATE public.records SET data = jsonb_set(data, '{browserbase_context_id}', to_jsonb(v_context))
      WHERE id = p_portal_record_id;
  END IF;
  RETURN v_context;
END $function$;
REVOKE ALL ON FUNCTION public."portal_browserbase_context_set"(p_portal_record_id uuid, p_context_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_browserbase_context_set"(p_portal_record_id uuid, p_context_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_email_otp_claim(p_job_id uuid, p_key text, p_mailbox_fingerprint text, p_message_id text, p_request_nonce text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  -- The ONLY portal this claim surface exists for (Binghatti), its model and
  -- developer — same fixed ids as the capture recipe migrations.
  v_portal    uuid := '0f828ff1-c3b9-482c-8b1d-215bef4b4d43';
  v_model     uuid := '1ead0000-0000-4000-8000-000000000001';
  v_developer text := '759fa833-e60e-4775-86ab-292005c8d517';
  v_job       public.portal_registration_jobs%ROWTYPE;
  v_login_id  text;
  v_schema    text;
  v_expected  text;
  v_claimed   text;
BEGIN
  -- 1. Argument validation. Anything wrong → false, and every raised error in
  --    this function is a STATIC message (never built from the input).
  IF p_job_id IS NULL
     OR p_key IS NULL OR p_key <> 'otp'
     OR p_mailbox_fingerprint IS NULL OR p_mailbox_fingerprint !~ '^[0-9a-f]{64}$'
     OR p_message_id IS NULL OR p_message_id !~ '^[0-9a-f]{1,128}$'
     OR p_request_nonce IS NULL
     OR p_request_nonce !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN false;
  END IF;

  -- 2. Lock the parent portal BEFORE its job, matching portal deletion's
  --    parent → child cascade order. FOR SHARE also makes a concurrent login
  --    edit wait rather than racing the fingerprint below. Must be the fixed
  --    Binghatti portal with otp_channel=email and a usable login_id.
  SELECT lower(trim(r.data ->> 'login_id')) INTO v_login_id
    FROM public.records r
   WHERE r.id = v_portal
     AND r.model_id = v_model
     AND r.data ->> 'developer' = v_developer
     AND r.data ->> 'otp_channel' = 'email'
   FOR SHARE;
  IF v_login_id IS NULL OR v_login_id = '' THEN
    RETURN false;
  END IF;

  -- 3. Lock the job and require the exact live OTP request it was prepared
  --    for. input_value NULL-or-exactly-empty on purpose: whitespace a rep
  --    typed is STILL manual input and must win over the mail reader.
  SELECT * INTO v_job
    FROM public.portal_registration_jobs
   WHERE id = p_job_id
   FOR UPDATE;
  IF NOT FOUND
     OR v_job.portal_record_id <> v_portal
     OR v_job.status <> 'awaiting_input'
     OR v_job.input_request ->> 'key' IS DISTINCT FROM p_key
     OR v_job.input_request ->> 'kind' IS DISTINCT FROM 'otp'
     OR v_job.input_request ->> 'email_otp_nonce' IS DISTINCT FROM p_request_nonce
     OR NOT (v_job.input_value IS NULL OR v_job.input_value = '') THEN
    RETURN false;
  END IF;

  -- 4. Bind the fingerprint to the CURRENT normalized login_id. digest() lives
  --    wherever pgcrypto was installed (usually `extensions`) — resolve its
  --    schema from the catalog and schema-qualify the call; never rely on an
  --    unqualified digest under this function's fixed search_path.
  SELECT n.nspname INTO v_schema
    FROM pg_catalog.pg_extension e
    JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
   WHERE e.extname = 'pgcrypto';
  IF v_schema IS NULL THEN
    RAISE EXCEPTION 'email OTP claim requires the pgcrypto extension' USING ERRCODE = 'WS500';
  END IF;
  EXECUTE pg_catalog.format('SELECT pg_catalog.encode(%I.digest($1, ''sha256''::text), ''hex'')', v_schema)
    INTO v_expected
    USING v_login_id;
  IF v_expected IS DISTINCT FROM p_mailbox_fingerprint THEN
    RETURN false;
  END IF;

  -- 5. One claim per (mailbox, message), ever. ON CONFLICT is what makes
  --    exactly one of five racing machines the winner.
  INSERT INTO public.portal_email_otp_claims (mailbox_fingerprint, message_id, job_id)
  VALUES (p_mailbox_fingerprint, p_message_id, p_job_id)
  ON CONFLICT (mailbox_fingerprint, message_id) DO NOTHING
  RETURNING message_id INTO v_claimed;
  IF v_claimed IS NULL THEN
    RETURN false; -- already claimed: a reused message or a replayed job
  END IF;

  -- 6. Only the winner resumes the job: awaiting_input → running, the request
  --    and any stale input cleared. The status guard is the last belt over the
  --    row lock above; it can only fail if the row changed in ways the lock
  --    already forbids, and false is the honest answer then.
  UPDATE public.portal_registration_jobs
     SET status = 'running', input_request = NULL, input_value = NULL,
         heartbeat_at = now(), updated_at = now()
   WHERE id = p_job_id AND status = 'awaiting_input';
  RETURN FOUND;
END $function$;
REVOKE ALL ON FUNCTION public."portal_email_otp_claim"(p_job_id uuid, p_key text, p_mailbox_fingerprint text, p_message_id text, p_request_nonce text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_email_otp_claim"(p_job_id uuid, p_key text, p_mailbox_fingerprint text, p_message_id text, p_request_nonce text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_otp_relay_digits(p_portal_record_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT NULLIF(regexp_replace(
           COALESCE(NULLIF(r.data->>'otp_relay_phone', ''), r.data->>'login_phone', ''),
           '\D', '', 'g'), '')
    FROM public.records r
   WHERE r.id = p_portal_record_id
     AND r.data->>'otp_whatsapp_relay' = 'true';
$function$;
REVOKE ALL ON FUNCTION public."portal_otp_relay_digits"(p_portal_record_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_otp_relay_digits"(p_portal_record_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_otp_relay_inbound(p_phone text, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_digits  text := regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g');
  v_body    text := translate(COALESCE(p_body, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789');
  v_job     public.portal_registration_jobs;
  v_len     int;
  v_code    text;
  v_n       int;
  v_first   uuid;
  v_portal  text;
BEGIN
  IF v_digits = '' THEN RETURN jsonb_build_object('action', 'none'); END IF;

  SELECT j.* INTO v_job
    FROM public.portal_registration_jobs j
   WHERE j.status = 'awaiting_input' AND j.origin = 'auto'
     AND public.portal_otp_relay_digits(j.portal_record_id) = v_digits
   ORDER BY j.input_requested_at DESC NULLS LAST
   LIMIT 1
   FOR UPDATE;
  IF FOUND THEN
    v_len := NULLIF(v_job.input_request->>'length', '')::int;
    IF v_len IS NOT NULL THEN
      v_code := substring(v_body FROM '(?<!\d)(\d{' || v_len || '})(?!\d)');
    END IF;
    v_code := COALESCE(v_code, substring(v_body FROM '(?<!\d)(\d{4,8})(?!\d)'));
    IF v_code IS NULL THEN
      RETURN jsonb_build_object('action', 'no_code', 'job_id', v_job.id);
    END IF;
    UPDATE public.portal_registration_jobs
       SET input_value = v_code, input_submitted_at = now(), updated_at = now()
     WHERE id = v_job.id;
    RETURN jsonb_build_object('action', 'code_accepted', 'job_id', v_job.id);
  END IF;

  WITH u AS (
    UPDATE public.portal_registration_jobs j
       SET parked_at = NULL, updated_at = now(),
           phase = 'queued',
           phase_ar = 'سيُطلب رمز تحقق جديد الآن',
           phase_en = 'A new code will be requested now'
     WHERE j.parked_at IS NOT NULL AND j.status = 'queued'
       AND public.portal_otp_relay_digits(j.portal_record_id) = v_digits
    RETURNING j.id, j.created_at)
  SELECT count(*), (array_agg(id ORDER BY created_at))[1]
    INTO v_n, v_first
    FROM u;
  IF v_n > 0 THEN
    SELECT r.data->>'name' INTO v_portal
      FROM public.portal_registration_jobs j JOIN public.records r ON r.id = j.portal_record_id
     WHERE j.id = v_first;
    PERFORM public.portal_otp_relay_notify(v_first,
      'تمام 👍 طلبت الآن رمز تحقق جديداً من «' || COALESCE(v_portal, 'البوابة') || '»' ||
      CASE WHEN v_n > 1 THEN ' (لتسجيل ' || v_n || ' عملاء)' ELSE '' END ||
      '. سيصلك SMS خلال لحظات — أرسل لي الرمز هنا.');
    RETURN jsonb_build_object('action', 'restarted', 'count', v_n, 'job_id', v_first);
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.portal_registration_jobs j
     WHERE j.status IN ('queued','running') AND j.origin = 'auto' AND j.parked_at IS NULL
       AND public.portal_otp_relay_digits(j.portal_record_id) = v_digits
  ) THEN
    RETURN jsonb_build_object('action', 'busy');
  END IF;

  RETURN jsonb_build_object('action', 'none');
END $function$;
REVOKE ALL ON FUNCTION public."portal_otp_relay_inbound"(p_phone text, p_body text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_otp_relay_inbound"(p_phone text, p_body text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_otp_relay_notify(p_job_id uuid, p_body text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_job    public.portal_registration_jobs;
  v_device text;
  v_digits text;
BEGIN
  SELECT * INTO v_job FROM public.portal_registration_jobs WHERE id = p_job_id;
  IF NOT FOUND THEN RETURN false; END IF;
  v_digits := public.portal_otp_relay_digits(v_job.portal_record_id);
  SELECT device_id INTO v_device FROM public.whatsapp_numbers
   WHERE is_active AND is_operations LIMIT 1;
  IF v_digits IS NULL OR v_device IS NULL OR COALESCE(p_body, '') = '' THEN
    RETURN false;
  END IF;
  INSERT INTO public.scheduled_whatsapp_jobs
    (device_id, chat_wid, phone, body, deliver_at, created_by_user_id)
  VALUES
    (v_device, v_digits || '@c.us', '+' || v_digits, p_body, now(), v_job.user_id);
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION public."portal_otp_relay_notify"(p_job_id uuid, p_body text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_otp_relay_notify"(p_job_id uuid, p_body text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_registration_job_already_registered(p_job_id uuid, p_message text, p_result jsonb DEFAULT NULL::jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  UPDATE public.portal_registration_jobs
     SET status = 'already_registered',
         error_message = p_message,
         result = COALESCE(p_result, '{}'::jsonb) || jsonb_build_object('outcome', 'already_registered'),
         input_request = NULL, input_value = NULL,
         finished_at = now(), updated_at = now()
   WHERE id = p_job_id AND status IN ('running', 'awaiting_input');
  RETURN FOUND;
END $function$;
REVOKE ALL ON FUNCTION public."portal_registration_job_already_registered"(p_job_id uuid, p_message text, p_result jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_registration_job_already_registered"(p_job_id uuid, p_message text, p_result jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_registration_job_cancel(p_job_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH u AS (
    UPDATE public.portal_registration_jobs
       SET status = 'cancelled', finished_at = now(), updated_at = now(),
           error_message = COALESCE(error_message, 'cancelled by user')
     WHERE id = p_job_id AND user_id = p_user_id
       AND status IN ('queued','running','awaiting_input')
    RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM u);
$function$;
REVOKE ALL ON FUNCTION public."portal_registration_job_cancel"(p_job_id uuid, p_user_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_registration_job_cancel"(p_job_id uuid, p_user_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_registration_job_claim_next(p_worker_id text)
 RETURNS SETOF portal_registration_jobs
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NOT pg_try_advisory_xact_lock(913015, 1) THEN RETURN; END IF;
  RETURN QUERY UPDATE public.portal_registration_jobs j
    SET status = 'running', attempts = j.attempts + 1, worker_id = p_worker_id,
        started_at = now(), heartbeat_at = now(), updated_at = now()
    WHERE j.id = (
      SELECT q.id FROM public.portal_registration_jobs q
      WHERE q.status = 'queued' AND q.parked_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.portal_registration_jobs l
          WHERE l.status IN ('running', 'awaiting_input')
            AND (l.portal_record_id = q.portal_record_id OR (
              public.portal_signin_phone_digits(q.portal_record_id) IS NOT NULL
              AND public.portal_signin_phone_digits(l.portal_record_id)
                = public.portal_signin_phone_digits(q.portal_record_id))))
      ORDER BY q.created_at FOR UPDATE SKIP LOCKED LIMIT 1)
    RETURNING j.*;
END $function$;
REVOKE ALL ON FUNCTION public."portal_registration_job_claim_next"(p_worker_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_registration_job_claim_next"(p_worker_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_registration_job_complete(p_job_id uuid, p_result jsonb DEFAULT NULL::jsonb)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH u AS (
    UPDATE public.portal_registration_jobs
       SET status = 'done', result = p_result, error_message = NULL,
           input_request = NULL, input_value = NULL,
           finished_at = now(), updated_at = now()
     WHERE id = p_job_id AND status IN ('running','awaiting_input')
    RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM u);
$function$;
REVOKE ALL ON FUNCTION public."portal_registration_job_complete"(p_job_id uuid, p_result jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_registration_job_complete"(p_job_id uuid, p_result jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_registration_job_enqueue(p_portal_record_id uuid, p_client_record_id uuid, p_project_record_id uuid, p_user_id uuid, p_lead_data jsonb, p_login_phone text, p_origin text DEFAULT 'manual'::text, p_attribution_id uuid DEFAULT NULL::uuid, p_parked boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_id uuid;
        v_our text;
BEGIN
  IF COALESCE(p_origin, 'manual') NOT IN ('manual', 'auto') THEN
    RAISE EXCEPTION 'portal_registration_job_enqueue: invalid origin %', p_origin;
  END IF;

  SELECT our_status INTO v_our FROM public.client_portal_registrations
   WHERE client_record_id = p_client_record_id AND portal_record_id = p_portal_record_id;
  IF v_our IN ('registered', 'already_registered') THEN
    RAISE EXCEPTION 'already_registered_by_us: client % portal % is %', p_client_record_id, p_portal_record_id, v_our
      USING ERRCODE = 'WS412';
  END IF;

  INSERT INTO public.portal_registration_jobs
    (portal_record_id, client_record_id, project_record_id, user_id, lead_data, login_phone,
     origin, attribution_id, parked_at, phase, phase_ar, phase_en)
  VALUES
    (p_portal_record_id, p_client_record_id, p_project_record_id, p_user_id,
     COALESCE(p_lead_data, '{}'::jsonb), NULLIF(p_login_phone, ''),
     COALESCE(p_origin, 'manual'), p_attribution_id,
     CASE WHEN p_parked THEN now() END,
     CASE WHEN p_parked THEN 'parked' END,
     CASE WHEN p_parked THEN 'بانتظار الرد على واتساب العمليات لطلب رمز جديد' END,
     CASE WHEN p_parked THEN 'Waiting for a reply on the ops WhatsApp to request a new code' END)
  ON CONFLICT (client_record_id, portal_record_id)
    WHERE status IN ('queued','running','awaiting_input') DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM public.portal_registration_jobs
     WHERE client_record_id = p_client_record_id
       AND portal_record_id = p_portal_record_id
       AND status IN ('queued','running','awaiting_input')
     ORDER BY created_at DESC LIMIT 1;
    UPDATE public.portal_registration_jobs
       SET parked_at = NULL, updated_at = now()
     WHERE id = v_id AND parked_at IS NOT NULL;
  END IF;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."portal_registration_job_enqueue"(p_portal_record_id uuid, p_client_record_id uuid, p_project_record_id uuid, p_user_id uuid, p_lead_data jsonb, p_login_phone text, p_origin text, p_attribution_id uuid, p_parked boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_registration_job_enqueue"(p_portal_record_id uuid, p_client_record_id uuid, p_project_record_id uuid, p_user_id uuid, p_lead_data jsonb, p_login_phone text, p_origin text, p_attribution_id uuid, p_parked boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_registration_job_fail(p_job_id uuid, p_error text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH u AS (
    UPDATE public.portal_registration_jobs
       SET status = 'failed', error_message = p_error,
           input_request = NULL, input_value = NULL,
           finished_at = now(), updated_at = now()
     WHERE id = p_job_id AND status IN ('running','awaiting_input')
    RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM u);
$function$;
REVOKE ALL ON FUNCTION public."portal_registration_job_fail"(p_job_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_registration_job_fail"(p_job_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_registration_job_handback(p_job_id uuid, p_max_attempts integer DEFAULT 5)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_attempts int; v_phase text;
BEGIN
  SELECT attempts, phase INTO v_attempts, v_phase FROM public.portal_registration_jobs
   WHERE id = p_job_id AND status IN ('running','awaiting_input')
   FOR UPDATE;
  IF NOT FOUND THEN RETURN 'gone'; END IF;
  IF v_phase = 'committing' THEN RETURN 'committing'; END IF;

  IF v_attempts >= p_max_attempts THEN
    UPDATE public.portal_registration_jobs
       SET status = 'failed', finished_at = now(), updated_at = now(),
           input_request = NULL, input_value = NULL,
           error_message = 'أُعيد تشغيل الخادم عدة مرات أثناء التسجيل — أُوقفت المحاولات. أعد المحاولة من زر «التسجيل في البوابة».' || E'\n' ||
                           'The worker restarted several times during this registration — stopped retrying. Retry from the Register in portal button.'
     WHERE id = p_job_id;
    RETURN 'failed';
  END IF;

  UPDATE public.portal_registration_jobs
     SET status = 'queued', updated_at = now(),
         input_request = NULL, input_value = NULL, input_requested_at = NULL, input_submitted_at = NULL,
         worker_id = NULL, browserbase_session_id = NULL, live_view_url = NULL, heartbeat_at = NULL,
         phase = 'handed_back',
         phase_ar = 'أُعيد تشغيل الخادم — يُستأنف التسجيل على جهاز آخر',
         phase_en = 'The worker restarted — resuming on another machine'
   WHERE id = p_job_id;
  RETURN 'requeued';
END $function$;
REVOKE ALL ON FUNCTION public."portal_registration_job_handback"(p_job_id uuid, p_max_attempts integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_registration_job_handback"(p_job_id uuid, p_max_attempts integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_registration_job_heartbeat(p_job_id uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH u AS (
    UPDATE public.portal_registration_jobs SET heartbeat_at = now()
     WHERE id = p_job_id AND status IN ('running','awaiting_input')
    RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM u);
$function$;
REVOKE ALL ON FUNCTION public."portal_registration_job_heartbeat"(p_job_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_registration_job_heartbeat"(p_job_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_registration_job_park(p_job_id uuid, p_max_attempts integer DEFAULT 8)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_attempts int;
BEGIN
  SELECT attempts INTO v_attempts FROM public.portal_registration_jobs
   WHERE id = p_job_id AND status IN ('running','awaiting_input')
   FOR UPDATE;
  IF NOT FOUND THEN RETURN 'gone'; END IF;

  IF v_attempts >= p_max_attempts THEN
    UPDATE public.portal_registration_jobs
       SET status = 'failed', finished_at = now(), updated_at = now(),
           input_request = NULL, input_value = NULL,
           error_message = 'لم يصل رمز التحقق بعد عدة محاولات — أُوقف التسجيل التلقائي لهذا العميل.' || E'\n' ||
                           'No verification code arrived after several attempts — automatic registration stopped for this client.'
     WHERE id = p_job_id;
    RETURN 'failed';
  END IF;

  UPDATE public.portal_registration_jobs
     SET status = 'queued', parked_at = now(), updated_at = now(),
         input_request = NULL, input_value = NULL, input_requested_at = NULL, input_submitted_at = NULL,
         worker_id = NULL, browserbase_session_id = NULL, live_view_url = NULL,
         phase = 'parked',
         phase_ar = 'بانتظار الرد على واتساب العمليات لطلب رمز جديد',
         phase_en = 'Waiting for a reply on the ops WhatsApp to request a new code'
   WHERE id = p_job_id;
  RETURN 'parked';
END $function$;
REVOKE ALL ON FUNCTION public."portal_registration_job_park"(p_job_id uuid, p_max_attempts integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_registration_job_park"(p_job_id uuid, p_max_attempts integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_registration_job_progress(p_job_id uuid, p_phase text, p_phase_ar text, p_phase_en text, p_screenshot jsonb DEFAULT NULL::jsonb)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH u AS (
    UPDATE public.portal_registration_jobs
       SET phase = COALESCE(p_phase, phase),
           phase_ar = COALESCE(p_phase_ar, phase_ar),
           phase_en = COALESCE(p_phase_en, phase_en),
           screenshots = CASE WHEN p_screenshot IS NULL THEN screenshots ELSE screenshots || jsonb_build_array(p_screenshot) END,
           heartbeat_at = now(), updated_at = now()
     WHERE id = p_job_id AND status IN ('running','awaiting_input')
    RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM u);
$function$;
REVOKE ALL ON FUNCTION public."portal_registration_job_progress"(p_job_id uuid, p_phase text, p_phase_ar text, p_phase_en text, p_screenshot jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_registration_job_progress"(p_job_id uuid, p_phase text, p_phase_ar text, p_phase_en text, p_screenshot jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_registration_job_request_input(p_job_id uuid, p_request jsonb)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH u AS (
    UPDATE public.portal_registration_jobs
       SET status = 'awaiting_input', input_request = p_request, input_value = NULL,
           input_requested_at = now(), input_submitted_at = NULL,
           heartbeat_at = now(), updated_at = now()
     WHERE id = p_job_id AND status = 'running'
    RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM u);
$function$;
REVOKE ALL ON FUNCTION public."portal_registration_job_request_input"(p_job_id uuid, p_request jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_registration_job_request_input"(p_job_id uuid, p_request jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_registration_job_resume(p_job_id uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH u AS (
    UPDATE public.portal_registration_jobs
       SET status = 'running', input_request = NULL, input_value = NULL,
           heartbeat_at = now(), updated_at = now()
     WHERE id = p_job_id AND status = 'awaiting_input'
    RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM u);
$function$;
REVOKE ALL ON FUNCTION public."portal_registration_job_resume"(p_job_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_registration_job_resume"(p_job_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_registration_job_session(p_job_id uuid, p_session_id text, p_live_view_url text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH u AS (
    UPDATE public.portal_registration_jobs
       SET browserbase_session_id = p_session_id, live_view_url = p_live_view_url,
           heartbeat_at = now(), updated_at = now()
     WHERE id = p_job_id AND status IN ('running','awaiting_input')
    RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM u);
$function$;
REVOKE ALL ON FUNCTION public."portal_registration_job_session"(p_job_id uuid, p_session_id text, p_live_view_url text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_registration_job_session"(p_job_id uuid, p_session_id text, p_live_view_url text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_registration_job_skip_if_registered(p_job_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_n int;
BEGIN
  UPDATE public.portal_registration_jobs j
     SET status        = 'cancelled',
         finished_at   = now(),
         updated_at    = now(),
         parked_at     = NULL,
         phase         = 'skipped',
         phase_ar      = 'تُخطّي — العميل مسجّل لدينا في هذه البوابة',
         phase_en      = 'Skipped — already registered by us in this portal',
         error_message = 'لم يُسجَّل مرة أخرى — العميل مسجّل لدينا في هذه البوابة مسبقاً' || E'\n'
                      || 'Not registered again — this client is already registered by us in this portal',
         result        = COALESCE(j.result, '{}'::jsonb)
                      || jsonb_build_object('skip_reason', 'already_registered_by_us', 'our_status', r.our_status)
    FROM public.client_portal_registrations r
   WHERE j.id = p_job_id
     AND j.kind = 'register'
     AND j.status IN ('queued', 'running', 'awaiting_input')
     AND r.client_record_id = j.client_record_id
     AND r.portal_record_id = j.portal_record_id
     AND r.our_status IN ('registered', 'already_registered');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n > 0;
END $function$;
REVOKE ALL ON FUNCTION public."portal_registration_job_skip_if_registered"(p_job_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_registration_job_skip_if_registered"(p_job_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_registration_job_submit_input(p_job_id uuid, p_user_id uuid, p_value text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH u AS (
    UPDATE public.portal_registration_jobs
       SET input_value = p_value, input_submitted_at = now(), updated_at = now()
     WHERE id = p_job_id AND user_id = p_user_id AND status = 'awaiting_input'
    RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM u);
$function$;
REVOKE ALL ON FUNCTION public."portal_registration_job_submit_input"(p_job_id uuid, p_user_id uuid, p_value text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_registration_job_submit_input"(p_job_id uuid, p_user_id uuid, p_value text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_registration_jobs_watchdog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_n int := 0; v_r int := 0; v_m int := 0; v_p int := 0;
BEGIN
  UPDATE public.portal_registration_jobs
     SET status = 'queued', updated_at = now(),
         input_request = NULL, input_value = NULL, input_requested_at = NULL, input_submitted_at = NULL,
         worker_id = NULL, browserbase_session_id = NULL, live_view_url = NULL, heartbeat_at = NULL,
         phase = 'handed_back',
         phase_ar = 'توقف الخادم أثناء التسجيل — يُعاد على جهاز آخر',
         phase_en = 'The worker stopped during this run — retrying on another machine'
   WHERE status IN ('running','awaiting_input')
     AND COALESCE(heartbeat_at, started_at, created_at) < now() - interval '5 minutes'
     AND phase IS DISTINCT FROM 'committing'
     AND attempts < 3;
  GET DIAGNOSTICS v_r = ROW_COUNT;

  UPDATE public.portal_registration_jobs
     SET status = 'failed', finished_at = now(), updated_at = now(),
         error_message = CASE WHEN phase = 'committing'
           THEN 'توقف الخادم أثناء إرسال العميل إلى البوابة — تحقّق من البوابة قبل إعادة المحاولة، فقد يكون التسجيل قد تم.' || E'\n' ||
                'The worker stopped while submitting to the portal — check the portal before retrying; the registration may have gone through.'
           ELSE 'watchdog: the worker stopped responding (no heartbeat for 5 minutes)' END
   WHERE status IN ('running','awaiting_input')
     AND COALESCE(heartbeat_at, started_at, created_at) < now() - interval '5 minutes';
  GET DIAGNOSTICS v_n = ROW_COUNT;

  UPDATE public.portal_registration_jobs
     SET status = 'failed', finished_at = now(), updated_at = now(),
         error_message = 'watchdog: no worker claimed this job within 30 minutes (is the portal lane enabled on the worker?)'
   WHERE status = 'queued' AND parked_at IS NULL
     AND GREATEST(created_at, updated_at) < now() - interval '30 minutes';
  GET DIAGNOSTICS v_m = ROW_COUNT;

  UPDATE public.portal_registration_jobs
     SET status = 'failed', finished_at = now(), updated_at = now(), parked_at = NULL,
         error_message = 'لم يصل ردّ على واتساب العمليات خلال 7 أيام — أُلغي التسجيل التلقائي.' || E'\n' ||
                         'No reply on the ops WhatsApp within 7 days — automatic registration abandoned.'
   WHERE status = 'queued' AND parked_at < now() - interval '7 days';
  GET DIAGNOSTICS v_p = ROW_COUNT;
  RETURN v_r + v_n + v_m + v_p;
END $function$;
REVOKE ALL ON FUNCTION public."portal_registration_jobs_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_registration_jobs_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_signin_phone_digits(p_portal_record_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT NULLIF(regexp_replace(
           COALESCE(NULLIF(r.data->>'otp_relay_phone', ''), r.data->>'login_phone', ''),
           '\D', '', 'g'), '')
    FROM public.records r
   WHERE r.id = p_portal_record_id
     AND COALESCE(NULLIF(r.data->>'otp_channel', ''), 'none') <> 'none';
$function$;
REVOKE ALL ON FUNCTION public."portal_signin_phone_digits"(p_portal_record_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_signin_phone_digits"(p_portal_record_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_status_check_enqueue(p_portal_record_id uuid, p_user_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.portal_registration_jobs
    (portal_record_id, client_record_id, user_id, lead_data, kind, origin)
  VALUES (p_portal_record_id, NULL, p_user_id, '{}'::jsonb, 'status_check', 'auto')
  ON CONFLICT (portal_record_id)
    WHERE kind = 'status_check' AND status IN ('queued','running','awaiting_input') DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM public.portal_registration_jobs
     WHERE portal_record_id = p_portal_record_id AND kind = 'status_check'
       AND status IN ('queued','running','awaiting_input')
     ORDER BY created_at DESC LIMIT 1;
    UPDATE public.portal_registration_jobs SET parked_at = NULL, updated_at = now()
     WHERE id = v_id AND parked_at IS NOT NULL;
  END IF;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."portal_status_check_enqueue"(p_portal_record_id uuid, p_user_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_status_check_enqueue"(p_portal_record_id uuid, p_user_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.portal_status_sync_apply(p_job_id uuid, p_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_job        public.portal_registration_jobs;
  v_portal     text;
  v_clients_id uuid;
  v_ops        text;
  r            record;
  v_reg        public.client_portal_registrations;
  v_matched    int := 0;
  v_created    int := 0;
  v_unmatched  int := 0;
  v_changed    jsonb := '[]'::jsonb;
  v_owner      uuid;
  v_owner_ph   text;
  v_name       text;
  v_label      text;
  v_url        text;
BEGIN
  SELECT * INTO v_job FROM public.portal_registration_jobs WHERE id = p_job_id;
  IF NOT FOUND OR v_job.kind <> 'status_check' THEN
    RAISE EXCEPTION 'portal_status_sync_apply: % is not a status-check job', p_job_id;
  END IF;
  SELECT COALESCE(data->>'name', '—') INTO v_portal FROM public.records WHERE id = v_job.portal_record_id;
  SELECT id INTO v_clients_id FROM public.models WHERE name = 'clients';
  SELECT device_id INTO v_ops FROM public.whatsapp_numbers WHERE is_active AND is_operations LIMIT 1;

  FOR r IN
    WITH rows AS (
      SELECT NULLIF(x->>'ref','') AS ref,
             NULLIF(x->>'status_label','') AS label,
             NULLIF(x->>'status_code','') AS code,
             public.ksa_phone_canon(x->>'phone') AS canon
        FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) x
    ),
    clients AS (
      SELECT c.id, c.data, public.ksa_phone_canon(c.data->>'phone_number') AS canon
        FROM public.records c WHERE c.model_id = v_clients_id
    )
    SELECT rows.ref, rows.label, rows.code, rows.canon, cl.id AS client_id, cl.data AS client_data
      FROM rows LEFT JOIN clients cl ON cl.canon IS NOT NULL AND cl.canon = rows.canon
  LOOP
    IF r.client_id IS NULL THEN v_unmatched := v_unmatched + 1; CONTINUE; END IF;
    v_matched := v_matched + 1;
    v_label := COALESCE(r.label, r.code);

    SELECT * INTO v_reg FROM public.client_portal_registrations
     WHERE client_record_id = r.client_id AND portal_record_id = v_job.portal_record_id FOR UPDATE;
    IF NOT FOUND THEN
      INSERT INTO public.client_portal_registrations
        (client_record_id, portal_record_id, our_status, portal_status, portal_status_code,
         portal_status_changed_at, portal_ref, registered_via, last_checked_at, last_job_id)
      VALUES (r.client_id, v_job.portal_record_id, 'registered', v_label, r.code,
              now(), r.ref, 'portal_sync', now(), p_job_id)
      RETURNING * INTO v_reg;
      v_created := v_created + 1;
      INSERT INTO public.client_portal_registration_events
        (registration_id, kind, our_status, portal_status, summary_ar, summary_en, job_id)
      VALUES (v_reg.id, 'found_in_portal', 'registered', v_label,
              'وُجد العميل ضمن عملائنا في البوابة' || COALESCE(' (' || r.ref || ')', '') || ' — الحالة «' || COALESCE(v_label,'—') || '»',
              'Found among our clients in the portal' || COALESCE(' (' || r.ref || ')', '') || ' — status "' || COALESCE(v_label,'—') || '"',
              p_job_id);
      CONTINUE;
    END IF;

    IF v_reg.portal_status IS DISTINCT FROM v_label THEN
      INSERT INTO public.client_portal_registration_events
        (registration_id, kind, our_status, portal_status, summary_ar, summary_en, job_id)
      VALUES (v_reg.id, 'status_change', 'registered', v_label,
              'تغيّرت حالة البوابة: «' || COALESCE(v_reg.portal_status,'—') || '» ← «' || COALESCE(v_label,'—') || '»',
              'Portal status changed: "' || COALESCE(v_reg.portal_status,'—') || '" → "' || COALESCE(v_label,'—') || '"',
              p_job_id);
      IF v_reg.portal_status IS NOT NULL THEN
        v_changed := v_changed || jsonb_build_object('client', r.client_data->>'client_name', 'from', v_reg.portal_status, 'to', v_label);
        v_owner := NULL; v_owner_ph := NULL;
        BEGIN
          v_owner := NULLIF(CASE jsonb_typeof(r.client_data->'client_owner')
                               WHEN 'array' THEN r.client_data->'client_owner'->>0
                               ELSE r.client_data->>'client_owner' END, '')::uuid;
        EXCEPTION WHEN invalid_text_representation THEN
          RAISE WARNING 'portal_status_sync_apply: client % has a non-uuid client_owner %', r.client_id, r.client_data->'client_owner';
          v_owner := NULL;
        END;
        v_name := COALESCE(NULLIF(r.client_data->>'client_name',''), 'العميل');
        v_url := '/model/clients/' || r.client_id || '?tab=portals';
        IF v_owner IS NOT NULL THEN
          INSERT INTO public.push_outbox (user_id, kind, title, body, url, tag, dedupe_key)
          VALUES (v_owner, 'portal_status_change',
                  'تغيّرت حالة عميل في «' || v_portal || '»',
                  v_name || ': «' || COALESCE(v_reg.portal_status,'—') || '» ← «' || COALESCE(v_label,'—') || '»',
                  v_url, 'portal-status-' || v_reg.id,
                  'portal-status:' || v_reg.id || ':' || COALESCE(v_label,'') || ':' || p_job_id)
          ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
          SELECT regexp_replace(COALESCE(phone,''), '\D', '', 'g') INTO v_owner_ph FROM public.users WHERE id = v_owner AND is_active;
          IF v_ops IS NOT NULL AND COALESCE(v_owner_ph,'') <> '' THEN
            v_owner_ph := CASE WHEN v_owner_ph LIKE '05%' THEN '966' || substr(v_owner_ph, 2)
                               WHEN v_owner_ph LIKE '5%' AND length(v_owner_ph) = 9 THEN '966' || v_owner_ph
                               ELSE v_owner_ph END;
            INSERT INTO public.scheduled_whatsapp_jobs (device_id, chat_wid, phone, body, deliver_at)
            VALUES (v_ops, v_owner_ph || '@c.us', '+' || v_owner_ph,
                    '📋 تغيّرت حالة عميلك «' || v_name || '» في «' || v_portal || '»: «' ||
                    COALESCE(v_reg.portal_status,'—') || '» ← «' || COALESCE(v_label,'—') || '»' ||
                    E'\n' || current_setting('app.alkhoyool_url') || v_url,
                    now());
          END IF;
        END IF;
      END IF;
    END IF;

    UPDATE public.client_portal_registrations
       SET portal_status            = v_label,
           portal_status_code       = r.code,
           portal_status_changed_at = CASE WHEN portal_status IS DISTINCT FROM v_label THEN now() ELSE portal_status_changed_at END,
           portal_ref               = COALESCE(r.ref, portal_ref),
           our_status               = 'registered',
           registered_at            = COALESCE(registered_at, now()),
           registered_via           = COALESCE(registered_via, 'portal_sync'),
           last_checked_at          = now(),
           last_job_id              = p_job_id,
           updated_at               = now()
     WHERE id = v_reg.id;
    IF v_reg.our_status <> 'registered' THEN
      INSERT INTO public.client_portal_registration_events
        (registration_id, kind, our_status, portal_status, summary_ar, summary_en, job_id)
      VALUES (v_reg.id, 'found_in_portal', 'registered', v_label,
              'وُجد العميل ضمن عملائنا في البوابة — عُدّل إلى «مسجّل»',
              'Found among our clients in the portal — set to "registered"', p_job_id);
    END IF;
  END LOOP;

  RETURN jsonb_build_object('rows', jsonb_array_length(COALESCE(p_rows,'[]'::jsonb)),
                            'matched', v_matched, 'created', v_created,
                            'unmatched', v_unmatched, 'changed', v_changed);
END $function$;
REVOKE ALL ON FUNCTION public."portal_status_sync_apply"(p_job_id uuid, p_rows jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."portal_status_sync_apply"(p_job_id uuid, p_rows jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.project_geo_integrity_summary()
 RETURNS TABLE(geo_status text, geo_confidence text, n bigint)
 LANGUAGE sql
 STABLE
AS $function$
  select geo_status, geo_confidence, count(*)::bigint as n
  from public.v_all_projects_geo_integrity
  group by geo_status, geo_confidence
  order by n desc
$function$;
REVOKE ALL ON FUNCTION public."project_geo_integrity_summary"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.project_publication_readiness(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  d jsonb;
  v_geo jsonb;
  v_has_coords boolean;
  v_has_images boolean;
  v_has_brochure boolean;
  v_unit_count numeric;
  v_has_price boolean;
  v_nostock_state boolean;
  v_status text;
  chk jsonb := '[]'::jsonb;
  v_ready boolean;
BEGIN
  SELECT data INTO d FROM public.records
   WHERE id = p_id AND model_id = public._pub_model_id('all_projects');
  IF d IS NULL THEN RETURN NULL; END IF;

  v_geo := public._pub_geo(d->'location', 'en');
  v_has_coords := public.try_numeric(d->>'latitude') IS NOT NULL
              AND public.try_numeric(d->>'longitude') IS NOT NULL;
  v_has_images := NULLIF(btrim(d->>'main_image'),'') IS NOT NULL
              OR (jsonb_typeof(d->'project_images')='array' AND jsonb_array_length(d->'project_images')>0);
  v_has_brochure := NULLIF(btrim(d->>'brochure_link'),'') IS NOT NULL
                 OR NULLIF(btrim(d->>'broucher_developer'),'') IS NOT NULL;
  v_unit_count := COALESCE(public.try_numeric(d->>'unit_count'), 0);
  v_has_price := public._pub_range(d->'available_price_range') IS NOT NULL;
  v_status := lower(coalesce(d->>'project_status',''));
  v_nostock_state := COALESCE(public.try_numeric(d->>'available_units'),0) = 0
                  OR v_status ~ '(sold|مباع|upcoming|قادم|قريب|soon)';

  chk := jsonb_build_array(
    jsonb_build_object('key','identity','ok',
      (NULLIF(btrim(d->>'project_name'),'') IS NOT NULL AND NULLIF(btrim(d->>'developer'),'') IS NOT NULL)),
    jsonb_build_object('key','location','ok',
      (((v_geo->>'district') IS NOT NULL OR (v_geo->>'city') IS NOT NULL) AND v_has_coords)),
    jsonb_build_object('key','images','ok', v_has_images),
    jsonb_build_object('key','brochure','ok', v_has_brochure),
    jsonb_build_object('key','inventory','ok', v_unit_count > 0),
    jsonb_build_object('key','pricing','ok', (v_has_price OR v_nostock_state))
  );

  SELECT bool_and((c->>'ok')::boolean) INTO v_ready FROM jsonb_array_elements(chk) c;

  RETURN jsonb_build_object(
    'id', p_id,
    'is_public', COALESCE((d->>'is_public')::boolean,false),
    'ready', v_ready,
    'checks', chk,
    'missing', (SELECT COALESCE(jsonb_agg(c->>'key'),'[]'::jsonb) FROM jsonb_array_elements(chk) c WHERE (c->>'ok')::boolean = false)
  );
END;
$function$;
REVOKE ALL ON FUNCTION public."project_publication_readiness"(p_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."project_publication_readiness"(p_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.project_update_claim_next(p_worker text)
 RETURNS SETOF project_update_runs
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r public.project_update_runs%ROWTYPE;
BEGIN
  IF NOT (SELECT is_enabled FROM public.project_update_settings WHERE id = 1) THEN RETURN; END IF;
  SELECT * INTO r FROM public.project_update_runs q
   WHERE q.status = 'queued' AND (q.not_before IS NULL OR q.not_before <= now())
   ORDER BY q.created_at
   FOR UPDATE SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.project_update_runs q
     SET status = 'running', attempts = r.attempts + 1, claimed_by = p_worker,
         started_at = now(), heartbeat_at = now()
   WHERE q.id = r.id
  RETURNING * INTO r;
  RETURN NEXT r;
END $function$;
REVOKE ALL ON FUNCTION public."project_update_claim_next"(p_worker text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."project_update_claim_next"(p_worker text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.project_update_defer(p_id uuid, p_seconds integer, p_note text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_n int;
BEGIN
  UPDATE public.project_update_runs
     SET status = 'queued', claimed_by = NULL, attempts = GREATEST(attempts - 1, 0),
         not_before = now() + make_interval(secs => GREATEST(p_seconds, 30)),
         error = p_note
   WHERE id = p_id AND status = 'running';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n > 0;
END $function$;
REVOKE ALL ON FUNCTION public."project_update_defer"(p_id uuid, p_seconds integer, p_note text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."project_update_defer"(p_id uuid, p_seconds integer, p_note text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.project_update_enable_binghatti(p_first_dry uuid, p_live uuid, p_second_dry uuid, p_revert_test uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_first public.project_update_runs; v_live public.project_update_runs;
  v_second public.project_update_runs; v_revert public.project_update_runs;
  v_portal uuid; v_registered int; v_projects int;
BEGIN
  SELECT * INTO v_first FROM public.project_update_runs WHERE id=p_first_dry;
  SELECT * INTO v_live FROM public.project_update_runs WHERE id=p_live;
  SELECT * INTO v_second FROM public.project_update_runs WHERE id=p_second_dry;
  SELECT * INTO v_revert FROM public.project_update_runs WHERE id=p_revert_test;
  IF v_first.id IS NULL OR v_live.id IS NULL OR v_second.id IS NULL OR v_revert.id IS NULL
    OR v_first.source_type<>'binghatti_broker' OR v_live.source_type<>'binghatti_broker'
    OR v_second.source_type<>'binghatti_broker' OR v_revert.source_type<>'binghatti_broker'
    OR NOT v_first.dry_run OR v_live.dry_run OR NOT v_second.dry_run
    OR v_first.status<>'done' OR v_live.status<>'done' OR v_second.status<>'done'
    OR v_live.outcome NOT IN ('applied','no_change')
    OR v_first.finished_at>v_live.created_at OR v_live.finished_at>v_second.created_at THEN
    RAISE EXCEPTION 'Binghatti requires completed first dry, live and second dry runs in that order' USING ERRCODE='WS422';
  END IF;
  IF COALESCE((v_first.summary->>'failed')::int,-1)<>0
    OR COALESCE((v_live.summary->>'failed')::int,-1)<>0
    OR COALESCE((v_live.summary->>'held')::int,-1)<>0
    OR COALESCE((v_second.summary->>'failed')::int,-1)<>0
    OR COALESCE((v_second.summary->>'held')::int,-1)<>0
    OR COALESCE((v_second.summary->>'total_changes')::int,-1)<>0
    OR v_first.summary->'area_validation'->>'complete' IS DISTINCT FROM 'true'
    OR v_live.summary->'area_validation'->>'complete' IS DISTINCT FROM 'true'
    OR v_second.summary->'area_validation'->>'complete' IS DISTINCT FROM 'true'
    OR v_second.summary->'mapping'->>'held' IS DISTINCT FROM 'false'
    OR v_second.summary->'snapshot'->>'complete' IS DISTINCT FROM 'true'
    OR COALESCE((v_second.summary->'snapshot'->>'totalCount')::int,0)<=0
    OR COALESCE((v_second.summary->'snapshot'->>'saved_at')::timestamptz,'epoch')<now()-interval '36 hours'
    OR (v_second.summary->'snapshot'->>'saved_at')::timestamptz>now()
    OR jsonb_array_length(COALESCE(v_second.summary->'unmapped_crm_projects','[null]'::jsonb))<>0 THEN
    RAISE EXCEPTION 'Binghatti verification is incomplete, held, stale or not idempotent' USING ERRCODE='WS422';
  END IF;
  IF v_revert.reverted_at IS NULL OR v_revert.reverted_at>v_second.created_at
    OR NOT EXISTS(SELECT 1 FROM public.project_update_changes WHERE run_id=p_revert_test
      AND model='units' AND reverted_at IS NOT NULL AND revert_note='reverted') THEN
    RAISE EXCEPTION 'Binghatti requires a successful real-unit revert proof before the second dry run' USING ERRCODE='WS422';
  END IF;
  SELECT count(*) INTO v_projects FROM public.records
    WHERE model_id='220c49b9-de57-492d-9eca-c0d9f54fd40f' AND data->>'developer'='759fa833-e60e-4775-86ab-292005c8d517';
  SELECT count(DISTINCT data->>'project') INTO v_registered FROM public.records
    WHERE model_id='aa10c001-2026-4824-9000-000000000001' AND data->>'source_type'='binghatti_broker'
      AND data->>'is_active'='true' AND COALESCE(data->>'auto_scope','full')='full';
  IF v_registered<>v_projects OR v_projects=0
    OR COALESCE((v_second.summary->>'registered')::int,-1)<>v_projects
    OR v_second.params ? 'registry_ids' THEN
    RAISE EXCEPTION 'Binghatti verification must cover every CRM project' USING ERRCODE='WS422';
  END IF;
  v_portal:=(v_second.summary->'snapshot'->>'portal_id')::uuid;
  IF NOT EXISTS(SELECT 1 FROM public.records WHERE id=v_portal
    AND model_id='1ead0000-0000-4000-8000-000000000001'
    AND data->>'developer'='759fa833-e60e-4775-86ab-292005c8d517'
    AND data->>'browserbase_persist_context'='true' AND NULLIF(data->>'browserbase_context_id','') IS NOT NULL) THEN
    RAISE EXCEPTION 'Binghatti persistent broker login has not been verified' USING ERRCODE='WS422';
  END IF;
  UPDATE public.records SET data=data||'{"status_sync_enabled":true,"inventory_capture_enabled":true}'::jsonb WHERE id=v_portal;
  UPDATE public.project_update_settings
    SET scheduled_sources=CASE WHEN 'binghatti_broker'=ANY(scheduled_sources) THEN scheduled_sources
      ELSE array_append(scheduled_sources,'binghatti_broker') END, updated_at=now() WHERE id=1;
  RETURN jsonb_build_object('enabled',true,'projects',v_projects,'portal_id',v_portal);
END $function$;
REVOKE ALL ON FUNCTION public."project_update_enable_binghatti"(p_first_dry uuid, p_live uuid, p_second_dry uuid, p_revert_test uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."project_update_enable_binghatti"(p_first_dry uuid, p_live uuid, p_second_dry uuid, p_revert_test uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.project_update_enqueue(p_source_type text, p_run_key text, p_trigger text, p_dry_run boolean DEFAULT false, p_params jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.project_update_runs (run_key, source_type, trigger, dry_run, params)
  VALUES (p_run_key, p_source_type, p_trigger, COALESCE(p_dry_run,false), COALESCE(p_params,'{}'::jsonb))
  ON CONFLICT (run_key) WHERE status IN ('queued','running') DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT r.id INTO v_id FROM public.project_update_runs r
     WHERE r.run_key = p_run_key AND r.status IN ('queued','running') LIMIT 1;
  END IF;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."project_update_enqueue"(p_source_type text, p_run_key text, p_trigger text, p_dry_run boolean, p_params jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."project_update_enqueue"(p_source_type text, p_run_key text, p_trigger text, p_dry_run boolean, p_params jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.project_update_enqueue_due()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  s   public.project_update_settings%ROWTYPE;
  src text;
  n   int := 0;
  v_today date := public.project_update_riyadh_today();
BEGIN
  SELECT * INTO s FROM public.project_update_settings WHERE id = 1;
  IF NOT FOUND OR NOT s.is_enabled THEN RETURN 0; END IF;

  FOR src IN
    SELECT DISTINCT u.data->>'source_type'
      FROM public.records u
     WHERE u.model_id = 'aa10c001-2026-4824-9000-000000000001'
       AND COALESCE((u.data->>'is_active')::boolean, false)
       AND u.data->>'source_type' = ANY (s.scheduled_sources)
       AND NULLIF(u.data->>'next_due','') IS NOT NULL
       AND (u.data->>'next_due')::date <= v_today
  LOOP
    IF (SELECT count(*) FROM public.project_update_runs r
         WHERE r.source_type = src AND r.trigger = 'schedule' AND r.status = 'failed'
           AND (r.created_at AT TIME ZONE 'Asia/Riyadh')::date = v_today) >= s.max_failed_runs_per_day THEN
      CONTINUE;
    END IF;
    IF EXISTS (SELECT 1 FROM public.project_update_runs r
                WHERE r.source_type = src AND r.trigger = 'schedule' AND r.status = 'done'
                  AND NOT r.dry_run
                  AND (r.created_at AT TIME ZONE 'Asia/Riyadh')::date = v_today) THEN
      CONTINUE;
    END IF;
    PERFORM public.project_update_enqueue(src, 'schedule:' || src, 'schedule', false, '{}'::jsonb);
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public."project_update_enqueue_due"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."project_update_enqueue_due"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.project_update_enqueue_groups()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE s public.project_update_settings%ROWTYPE; g record; n int := 0;
BEGIN
  SELECT * INTO s FROM public.project_update_settings WHERE id = 1;
  IF NOT FOUND OR NOT s.is_enabled OR NOT s.whatsapp_enabled THEN RETURN 0; END IF;
  FOR g IN
    SELECT pg.chat_wid FROM public.project_update_groups pg
     WHERE pg.is_enabled
       AND EXISTS (SELECT 1 FROM public.chat_messages m
                    WHERE m.chat_wid = pg.chat_wid AND m.flow = 'in'
                      AND m.date > COALESCE(pg.read_through, '-infinity'::timestamptz)
                      AND m.created_at < now() - make_interval(secs => s.whatsapp_debounce_seconds))
       AND NOT EXISTS (SELECT 1 FROM public.project_update_runs r
                        WHERE r.run_key = 'wa:' || pg.chat_wid AND r.status IN ('queued','running'))
       AND (SELECT count(*) FROM public.project_update_runs r
             WHERE r.run_key = 'wa:' || pg.chat_wid AND r.status = 'failed'
               AND r.created_at > now() - interval '1 day') < 3
  LOOP
    PERFORM public.project_update_enqueue('whatsapp_group', 'wa:' || g.chat_wid, 'whatsapp', false,
                                          jsonb_build_object('chat_wid', g.chat_wid));
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public."project_update_enqueue_groups"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."project_update_enqueue_groups"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.project_update_finish(p_id uuid, p_status text, p_outcome text, p_summary jsonb, p_error text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_n int;
BEGIN
  UPDATE public.project_update_runs
     SET status = CASE WHEN p_status IN ('done','failed') THEN p_status ELSE 'failed' END,
         outcome = p_outcome, summary = p_summary, error = p_error, finished_at = now()
   WHERE id = p_id AND status = 'running';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n > 0;
END $function$;
REVOKE ALL ON FUNCTION public."project_update_finish"(p_id uuid, p_status text, p_outcome text, p_summary jsonb, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."project_update_finish"(p_id uuid, p_status text, p_outcome text, p_summary jsonb, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.project_update_group_advance(p_chat_wid text, p_through timestamp with time zone)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  UPDATE public.project_update_groups
     SET read_through = GREATEST(COALESCE(read_through, p_through), p_through), last_run_at = now()
   WHERE chat_wid = p_chat_wid;
$function$;
REVOKE ALL ON FUNCTION public."project_update_group_advance"(p_chat_wid text, p_through timestamp with time zone) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."project_update_group_advance"(p_chat_wid text, p_through timestamp with time zone) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.project_update_heartbeat(p_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  UPDATE public.project_update_runs SET heartbeat_at = now() WHERE id = p_id AND status = 'running';
$function$;
REVOKE ALL ON FUNCTION public."project_update_heartbeat"(p_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."project_update_heartbeat"(p_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.project_update_next_codes(p_kind text, p_n integer)
 RETURNS text[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_max int; v_hwm int; v_start int; v_model uuid; v_field text; v_re text; v_prefix text;
BEGIN
  IF p_n IS NULL OR p_n < 1 THEN RETURN ARRAY[]::text[]; END IF;
  IF p_kind = 'unit' THEN
    v_model := '7ca3014d-f658-418e-9c53-2d279c97f009'; v_field := 'unit_code'; v_re := '^U-(\d+)$'; v_prefix := 'U-';
  ELSIF p_kind = 'project' THEN
    v_model := '220c49b9-de57-492d-9eca-c0d9f54fd40f'; v_field := 'project_id'; v_re := '^م ش(\d+)$'; v_prefix := 'م ش';
  ELSE
    RAISE EXCEPTION 'project_update_next_codes: unknown kind %', p_kind USING ERRCODE = 'WS422';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('project_update_code_' || p_kind));
  SELECT COALESCE(max((substring(data->>v_field FROM v_re))::int), 0) INTO v_max
    FROM public.records WHERE model_id = v_model AND data->>v_field ~ v_re;
  SELECT last INTO v_hwm FROM public.project_update_code_hwm WHERE kind = p_kind FOR UPDATE;
  v_start := GREATEST(v_max, COALESCE(v_hwm, 0)) + 1;
  INSERT INTO public.project_update_code_hwm (kind, last) VALUES (p_kind, v_start + p_n - 1)
  ON CONFLICT (kind) DO UPDATE SET last = EXCLUDED.last;
  RETURN ARRAY(SELECT v_prefix || (v_start + g)::text FROM generate_series(0, p_n - 1) g);
END $function$;
REVOKE ALL ON FUNCTION public."project_update_next_codes"(p_kind text, p_n integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."project_update_next_codes"(p_kind text, p_n integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.project_update_notify_incomplete(p_project_id uuid, p_signature text, p_body text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_cfg record; v_job uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.project_update_incomplete_notices
              WHERE project_id = p_project_id AND signature = p_signature) THEN
    RETURN NULL;
  END IF;
  SELECT whatsapp_to, whatsapp_device, enabled INTO v_cfg FROM public.ai_alert_settings LIMIT 1;
  IF v_cfg IS NULL OR NOT coalesce(v_cfg.enabled, false) OR coalesce(v_cfg.whatsapp_to, '') = '' THEN
    RAISE WARNING 'project_update_notify_incomplete: no operator WhatsApp configured (ai_alert_settings) — notice for % not sent', p_project_id;
    RETURN NULL;
  END IF;
  v_job := public.scheduled_whatsapp_enqueue(
    v_cfg.whatsapp_device, v_cfg.whatsapp_to || '@c.us', v_cfg.whatsapp_to, p_body,
    '[]'::jsonb, 'project-update-incomplete:' || p_project_id::text, now(), NULL);
  INSERT INTO public.project_update_incomplete_notices (project_id, signature, notified_at, job_id)
  VALUES (p_project_id, p_signature, now(), v_job)
  ON CONFLICT (project_id) DO UPDATE SET signature = EXCLUDED.signature, notified_at = now(), job_id = EXCLUDED.job_id;
  RETURN v_job;
END $function$;
REVOKE ALL ON FUNCTION public."project_update_notify_incomplete"(p_project_id uuid, p_signature text, p_body text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."project_update_notify_incomplete"(p_project_id uuid, p_signature text, p_body text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.project_update_revert(p_run_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  c record; v_cur jsonb; v_key text; v_match boolean; v_new jsonb; v_kept text[]; v_price_keys text[] := ARRAY['total_price','source_price','source_currency','source_fx_rate']; v_atomic_price boolean; v_price_match boolean;
  n_rev int := 0; n_skip int := 0; n_part int := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.project_update_runs WHERE id = p_run_id) THEN
    RAISE EXCEPTION 'project_update_revert: run % not found', p_run_id USING ERRCODE = 'WS404';
  END IF;
  FOR c IN SELECT * FROM public.project_update_changes
            WHERE run_id = p_run_id AND reverted_at IS NULL ORDER BY id DESC
  LOOP
    IF c.action = 'delete' THEN
      IF EXISTS (SELECT 1 FROM public.records WHERE id = c.record_id) THEN
        UPDATE public.project_update_changes SET revert_note = 'skipped: the row exists again' WHERE id = c.id;
        n_skip := n_skip + 1;
      ELSIF c.before IS NULL OR (c.after ->> 'model_id') IS NULL THEN
        UPDATE public.project_update_changes SET revert_note = 'skipped: no saved row to restore' WHERE id = c.id;
        n_skip := n_skip + 1;
      ELSE
        INSERT INTO public.records (id, model_id, data) VALUES (c.record_id, (c.after ->> 'model_id')::uuid, c.before);
        UPDATE public.project_update_changes SET reverted_at = now(), revert_note = 'restored' WHERE id = c.id;
        n_rev := n_rev + 1;
      END IF;
      CONTINUE;
    END IF;
    SELECT data INTO v_cur FROM public.records WHERE id = c.record_id FOR UPDATE;
    IF NOT FOUND THEN
      UPDATE public.project_update_changes SET reverted_at = now(), revert_note = 'record no longer exists' WHERE id = c.id;
      n_skip := n_skip + 1; CONTINUE;
    END IF;
    IF c.action = 'create' THEN
      v_match := true;
      FOR v_key IN SELECT jsonb_object_keys(c.after) LOOP
        IF (v_cur -> v_key) IS DISTINCT FROM (c.after -> v_key) THEN v_match := false; END IF;
      END LOOP;
      IF v_match THEN
        DELETE FROM public.records WHERE id = c.record_id;
        UPDATE public.project_update_changes SET reverted_at = now(), revert_note = 'deleted' WHERE id = c.id;
        n_rev := n_rev + 1;
      ELSE
        UPDATE public.project_update_changes SET revert_note = 'skipped: edited since creation' WHERE id = c.id;
        n_skip := n_skip + 1;
      END IF;
      CONTINUE;
    END IF;
    v_new := v_cur; v_match := false; v_kept := ARRAY[]::text[];
    -- A later human edit to any price tuple field keeps the entire tuple.
    -- This prevents undo from restoring SAR without its corresponding AED.
    v_atomic_price := c.after ?& v_price_keys;
    v_price_match := true;
    IF v_atomic_price THEN
      FOREACH v_key IN ARRAY v_price_keys LOOP
        IF (v_cur -> v_key) IS DISTINCT FROM (c.after -> v_key) THEN v_price_match := false; END IF;
      END LOOP;
    END IF;
    FOR v_key IN SELECT jsonb_object_keys(c.after) LOOP
      IF v_atomic_price AND v_key = ANY(v_price_keys) AND NOT v_price_match THEN
        v_kept := v_kept || v_key;
        CONTINUE;
      END IF;
      IF (v_cur -> v_key) IS NOT DISTINCT FROM (c.after -> v_key) THEN
        v_match := true;
        IF c.before -> v_key IS NULL OR jsonb_typeof(c.before -> v_key) = 'null' THEN
          v_new := v_new - v_key;
        ELSE
          v_new := jsonb_set(v_new, ARRAY[v_key], c.before -> v_key);
        END IF;
      ELSE
        v_kept := v_kept || v_key;
      END IF;
    END LOOP;
    IF v_match THEN
      UPDATE public.records SET data = v_new WHERE id = c.record_id;
      IF cardinality(v_kept) = 0 THEN
        UPDATE public.project_update_changes SET reverted_at = now(), revert_note = 'reverted' WHERE id = c.id;
        n_rev := n_rev + 1;
      ELSE
        UPDATE public.project_update_changes
           SET reverted_at = now(), revert_note = 'partly reverted — edited since: ' || array_to_string(v_kept, ', ')
         WHERE id = c.id;
        n_part := n_part + 1;
      END IF;
    ELSE
      UPDATE public.project_update_changes SET revert_note = 'skipped: edited since' WHERE id = c.id;
      n_skip := n_skip + 1;
    END IF;
  END LOOP;
  UPDATE public.project_update_runs SET reverted_at = now() WHERE id = p_run_id;
  RETURN jsonb_build_object('reverted', n_rev, 'partial', n_part, 'skipped', n_skip);
END $function$;
REVOKE ALL ON FUNCTION public."project_update_revert"(p_run_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."project_update_revert"(p_run_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.project_update_riyadh_today()
 RETURNS date
 LANGUAGE sql
 STABLE
AS $function$ SELECT (now() AT TIME ZONE 'Asia/Riyadh')::date $function$;
REVOKE ALL ON FUNCTION public."project_update_riyadh_today"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.project_update_watchdog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_n int;
BEGIN
  WITH stale AS (
    SELECT id, attempts FROM public.project_update_runs
     WHERE status = 'running' AND heartbeat_at < now() - interval '15 minutes'
     FOR UPDATE SKIP LOCKED
  )
  UPDATE public.project_update_runs r
     SET status = CASE WHEN s.attempts < 3 THEN 'queued' ELSE 'failed' END,
         error  = CASE WHEN s.attempts < 3 THEN r.error ELSE 'watchdog: worker stopped heart-beating' END,
         finished_at = CASE WHEN s.attempts < 3 THEN NULL ELSE now() END,
         claimed_by = NULL
    FROM stale s WHERE r.id = s.id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $function$;
REVOKE ALL ON FUNCTION public."project_update_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."project_update_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.prune_webhook_payloads(p_keep_days integer DEFAULT 90)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_deleted int;
BEGIN
  IF NOT public.wassell_is_admin((SELECT auth.uid())) THEN
    RAISE EXCEPTION 'prune_webhook_payloads: admin only';
  END IF;
  DELETE FROM public.webhook_payloads
   WHERE received_at < now() - (p_keep_days || ' days')::interval;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$function$;
REVOKE ALL ON FUNCTION public."prune_webhook_payloads"(p_keep_days integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."prune_webhook_payloads"(p_keep_days integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.public_city_boundary(p_city uuid, p_lang text DEFAULT 'ar'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '15s'
AS $function$
DECLARE
  v_ap   uuid := public._pub_model_id('all_projects');
  v_lang text := CASE WHEN lower(COALESCE(p_lang,'ar'))='en' THEN 'en' ELSE 'ar' END;
  v_city record;
  v_geom geometry;
  v_n    int;
BEGIN
  IF p_city IS NULL THEN RETURN NULL; END IF;
  SELECT id, name_ar, name_en, spl_city_id, country_code INTO v_city
  FROM public.cities WHERE id = p_city LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.records r
                 WHERE r.model_id = v_ap AND COALESCE((r.data->>'is_public')::boolean,false)
                   AND r.data->'location'->>'city' = p_city::text) THEN
    RETURN NULL;
  END IF;

  SELECT count(*), ST_Union(ST_SimplifyPreserveTopology(ST_MakeValid(b.geom), 0.0005))
    INTO v_n, v_geom
  FROM public.district_boundaries b
  WHERE b.is_active AND b.city_id = v_city.spl_city_id AND b.geom IS NOT NULL;
  IF v_geom IS NULL OR v_n = 0 THEN
    RETURN jsonb_build_object('id', v_city.id, 'name',
      CASE WHEN v_lang='en' THEN COALESCE(NULLIF(v_city.name_en,''), v_city.name_ar) ELSE COALESCE(NULLIF(v_city.name_ar,''), v_city.name_en) END,
      'districts', 0);
  END IF;
  v_geom := ST_SimplifyPreserveTopology(
              ST_Buffer(ST_Buffer(v_geom, 0.0008, 'join=round'), -0.0008, 'join=round'), 0.0015);
  v_geom := ST_CollectionExtract(ST_MakeValid(v_geom), 3);

  RETURN jsonb_build_object(
    'id', v_city.id,
    'name', CASE WHEN v_lang='en' THEN COALESCE(NULLIF(v_city.name_en,''), v_city.name_ar) ELSE COALESCE(NULLIF(v_city.name_ar,''), v_city.name_en) END,
    'country_code', v_city.country_code,
    'districts', v_n,
    'bbox', jsonb_build_array(ST_XMin(v_geom), ST_YMin(v_geom), ST_XMax(v_geom), ST_YMax(v_geom)),
    'geojson', ST_AsGeoJSON(v_geom, 5)::jsonb
  );
END;
$function$;
REVOKE ALL ON FUNCTION public."public_city_boundary"(p_city uuid, p_lang text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."public_city_boundary"(p_city uuid, p_lang text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.push_outbox_claim_next(p_limit integer DEFAULT 10)
 RETURNS SETOF push_outbox
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  UPDATE push_outbox
     SET status = 'running', attempts = attempts + 1, claimed_at = now()
   WHERE id IN (
     SELECT id FROM push_outbox
      WHERE status = 'pending'
      ORDER BY created_at
      FOR UPDATE SKIP LOCKED
      LIMIT p_limit
   )
   RETURNING *;
$function$;
REVOKE ALL ON FUNCTION public."push_outbox_claim_next"(p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."push_outbox_claim_next"(p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.push_outbox_complete(p_id uuid, p_delivered integer DEFAULT 0, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  UPDATE push_outbox
     SET status    = CASE WHEN p_delivered > 0 THEN 'sent' ELSE 'no_devices' END,
         delivered = p_delivered,
         note      = p_note,
         sent_at   = now()
   WHERE id = p_id AND status = 'running';
$function$;
REVOKE ALL ON FUNCTION public."push_outbox_complete"(p_id uuid, p_delivered integer, p_note text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."push_outbox_complete"(p_id uuid, p_delivered integer, p_note text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.push_outbox_expire_stale()
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH expired AS (
    UPDATE push_outbox
       SET status = 'failed', error = 'expired before delivery'
     WHERE status = 'pending' AND created_at < now() - interval '1 hour'
     RETURNING 1
  )
  SELECT COALESCE(count(*), 0)::integer FROM expired;
$function$;
REVOKE ALL ON FUNCTION public."push_outbox_expire_stale"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."push_outbox_expire_stale"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.push_outbox_fail(p_id uuid, p_error text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  UPDATE push_outbox
     SET status = CASE WHEN attempts >= 5 THEN 'failed' ELSE 'pending' END,
         error = p_error
   WHERE id = p_id AND status = 'running';
$function$;
REVOKE ALL ON FUNCTION public."push_outbox_fail"(p_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."push_outbox_fail"(p_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.push_outbox_watchdog()
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH swept AS (
    UPDATE push_outbox
       SET status = CASE WHEN attempts >= 5 THEN 'failed' ELSE 'pending' END,
           error  = 'watchdog: claimed but never completed'
     WHERE status = 'running' AND claimed_at < now() - interval '5 minutes'
     RETURNING 1
  )
  SELECT COALESCE(count(*), 0)::integer FROM swept;
$function$;
REVOKE ALL ON FUNCTION public."push_outbox_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."push_outbox_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.raw_snapshot_derive_class(p_snapshot_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT CASE
    WHEN bool_or(state = 'blocked') THEN 'blocked'
    WHEN bool_or(state = 'failed')  THEN 'failed'
    WHEN bool_or(state IN ('missing_expected','unknown')) THEN 'partial'
    ELSE 'complete'
  END
  FROM public.page_capture_manifest WHERE snapshot_id = p_snapshot_id;
$function$;
REVOKE ALL ON FUNCTION public."raw_snapshot_derive_class"(p_snapshot_id uuid) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.rebuild_unified_records()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_sql       text := 'SELECT id, model_id, data, created_by_user_id, created_at, updated_at, version FROM public.records';
  v_model     record;
  v_view_name text;
  v_locked    boolean;
BEGIN
  v_locked := pg_try_advisory_xact_lock(hashtext('rebuild_unified_records'));
  IF NOT v_locked THEN PERFORM pg_advisory_xact_lock(hashtext('rebuild_unified_records')); END IF;

  FOR v_model IN SELECT name FROM models WHERE is_hardcoded = true ORDER BY name LOOP
    v_view_name := public.freeze_safe_ident(v_model.name) || '_v';
    IF EXISTS (SELECT 1 FROM information_schema.views WHERE table_schema = 'public' AND table_name = v_view_name) THEN
      v_sql := v_sql || format(
        ' UNION ALL SELECT id, model_id, data, created_by_user_id, created_at, updated_at, version FROM public.%I',
        v_view_name);
    END IF;
  END LOOP;

  EXECUTE 'DROP VIEW IF EXISTS public.unified_records';
  EXECUTE 'CREATE VIEW public.unified_records WITH (security_invoker = true) AS ' || v_sql;
  EXECUTE 'GRANT SELECT ON public.unified_records TO authenticated, anon, service_role';
END;
$function$;
REVOKE ALL ON FUNCTION public."rebuild_unified_records"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."rebuild_unified_records"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.recalc_client_derived_data(p_client_id uuid, p_stage text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_followups uuid := public._sales_followups_model_id();
  v_clients   uuid := public._sales_clients_model_id();
  v_calls     uuid := (SELECT id FROM public.models WHERE name = 'phone_calls' LIMIT 1);
  v_chats     uuid := (SELECT id FROM public.models WHERE name = 'chats' LIMIT 1);
  v_cid  text := p_client_id::text;
  v_stage text := p_stage;
  v_na   record;
  v_next_id text; v_next_type text; v_next_due text;
  v_last timestamptz;
  v_lost_reason text; v_lost_at text;
  v_lifecycle text;
  v_terminal boolean;
  v_lost boolean;
  v_owner text;
BEGIN
  IF v_followups IS NULL OR v_clients IS NULL THEN RETURN '{}'::jsonb; END IF;

  IF v_stage IS NULL THEN
    SELECT data->>'client_stage' INTO v_stage FROM public.records WHERE id = p_client_id;
  END IF;
  v_terminal := v_stage IN ('خاسر', 'غير مؤهل', 'مغلق ناجح', 'يريد إيجار');
  v_lost     := v_stage IN ('خاسر', 'غير مؤهل');

  SELECT f.id, f.data->>'scheduled_datetime' AS due, public._followup_next_action_type(f.data) AS nat
  INTO v_na
  FROM public.records f
  WHERE f.model_id = v_followups
    AND public._followup_client_id_of(f.data) = v_cid
    AND COALESCE(NULLIF(f.data->>'followup_status', ''), 'open') IN ('open', 'in_progress')
  ORDER BY public.try_timestamptz(f.data->>'scheduled_datetime') ASC NULLS LAST, f.created_at ASC
  LIMIT 1;
  IF v_na.id IS NOT NULL THEN
    v_next_id := v_na.id::text; v_next_type := v_na.nat; v_next_due := v_na.due;
  END IF;

  SELECT GREATEST(
    (SELECT max(public.try_timestamptz(f.data->>'actual_datetime')) FROM public.records f
       WHERE f.model_id = v_followups AND public._followup_client_id_of(f.data) = v_cid),
    (SELECT max(public.try_timestamptz(c.data->>'call_time')) FROM public.records c
       WHERE v_calls IS NOT NULL AND c.model_id = v_calls AND public._link_client_id_of(c.data) = v_cid),
    (SELECT max(public.try_timestamptz(ch.data->>'last_message_at')) FROM public.records ch
       WHERE v_chats IS NOT NULL AND ch.model_id = v_chats AND public._link_client_id_of(ch.data) = v_cid)
  ) INTO v_last;

  SELECT CASE WHEN jsonb_typeof(f.data->'sales_rep') = 'array'
              THEN nullif(f.data->'sales_rep'->>0, '')
              ELSE nullif(f.data->>'sales_rep', '') END
  INTO v_owner
  FROM public.records f
  WHERE f.model_id = v_followups
    AND public._followup_client_id_of(f.data) = v_cid
    AND (CASE WHEN jsonb_typeof(f.data->'sales_rep') = 'array'
              THEN nullif(f.data->'sales_rep'->>0, '')
              ELSE nullif(f.data->>'sales_rep', '') END) IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id::text = (CASE WHEN jsonb_typeof(f.data->'sales_rep') = 'array'
                               THEN nullif(f.data->'sales_rep'->>0, '')
                               ELSE nullif(f.data->>'sales_rep', '') END)
        AND u.is_active = false
    )
  ORDER BY f.created_at DESC, public.try_timestamptz(f.data->>'scheduled_datetime') DESC NULLS LAST
  LIMIT 1;

  IF v_lost THEN
    SELECT f.data->>'lost_reason',
           COALESCE(nullif(f.data->>'actual_datetime',''), to_char(f.created_at, 'YYYY-MM-DD"T"HH24:MI:SS'))
    INTO v_lost_reason, v_lost_at
    FROM public.records f
    WHERE f.model_id = v_followups
      AND public._followup_client_id_of(f.data) = v_cid
      AND nullif(f.data->>'lost_reason','') IS NOT NULL
    ORDER BY public.try_timestamptz(COALESCE(nullif(f.data->>'actual_datetime',''), f.created_at::text)) DESC NULLS LAST,
             f.created_at DESC
    LIMIT 1;

    IF v_lost_at IS NULL THEN
      SELECT f.data->>'actual_datetime' INTO v_lost_at
      FROM public.records f
      WHERE f.model_id = v_followups
        AND public._followup_client_id_of(f.data) = v_cid
        AND nullif(f.data->>'actual_datetime','') IS NOT NULL
      ORDER BY public.try_timestamptz(f.data->>'actual_datetime') DESC
      LIMIT 1;
    END IF;
  END IF;

  IF v_stage = 'طلب غير مجاب' THEN
    v_lifecycle := 'searching';
  ELSIF v_terminal THEN
    v_lifecycle := 'closed';
  ELSIF v_next_id IS NULL THEN
    v_lifecycle := 'no_next_action';
  ELSIF public.try_timestamptz(v_next_due) IS NOT NULL AND public.try_timestamptz(v_next_due) < now() THEN
    v_lifecycle := 'overdue';
  ELSE
    v_lifecycle := 'on_track';
  END IF;

  RETURN jsonb_build_object(
    'next_followup_id',   v_next_id,
    'next_action_type',   v_next_type,
    'next_action_due_at', v_next_due,
    'last_activity_at',   to_jsonb(v_last),
    'lifecycle_health',   v_lifecycle,
    'lost_reason',        v_lost_reason,
    'lost_at',            v_lost_at
  )
  || CASE WHEN v_owner IS NOT NULL
          THEN jsonb_build_object('client_owner', v_owner)
          ELSE '{}'::jsonb END;
END;
$function$;
REVOKE ALL ON FUNCTION public."recalc_client_derived_data"(p_client_id uuid, p_stage text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."recalc_client_derived_data"(p_client_id uuid, p_stage text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.recalc_project_payment_plans_data(p_project_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_units   uuid := public._rollups_units_model_id();
  v_pid     text := p_project_id::text;
  v_sched   jsonb;
  v_summary text;
  v_n       int;
  v_down    numeric;
  v_during  numeric;
  v_on      numeric;
BEGIN
  IF v_units IS NULL THEN
    RETURN '{}'::jsonb;
  END IF;

  WITH cards AS (
    SELECT u.id AS unit_id,
           COALESCE(public.try_numeric(e->>'down'), 0)            AS down,
           COALESCE(public.try_numeric(e->>'before_handover'), 0) AS during,
           COALESCE(public.try_numeric(e->>'on_handover'), 0)     AS on_h,
           COALESCE(public.try_numeric(e->>'after_handover'), 0)  AS post,
           nullif(btrim(COALESCE(e->>'plan', '')), '')            AS plan,
           nullif(btrim(COALESCE(e->>'schedule', '')), '')        AS schedule
    FROM public.records u,
         jsonb_array_elements(
           CASE WHEN jsonb_typeof(u.data->'payment_plans') = 'array'
                THEN u.data->'payment_plans' ELSE '[]'::jsonb END
         ) e
    WHERE u.model_id = v_units
      AND (
        u.data->>'project_id' = v_pid
        OR (jsonb_typeof(u.data->'project_id') = 'array' AND u.data->'project_id' ? v_pid)
      )
  ),
  valid AS (                       -- an all-zero card is not a plan
    SELECT * FROM cards WHERE down + during + on_h + post > 0
  ),
  grp AS (                         -- one row per distinct structure
    SELECT down, during, on_h, post,
           count(DISTINCT unit_id) AS n_units,
           mode() WITHIN GROUP (ORDER BY plan)     FILTER (WHERE plan IS NOT NULL)     AS plan,
           mode() WITHIN GROUP (ORDER BY schedule) FILTER (WHERE schedule IS NOT NULL) AS schedule
    FROM valid
    GROUP BY down, during, on_h, post
  ),
  ranked AS (
    SELECT g.*,
           row_number() OVER (ORDER BY down, during, on_h, post) AS pno,
           public._pp_fmt(down) || '/' || public._pp_fmt(during) || '/'
             || public._pp_fmt(on_h) || '/' || public._pp_fmt(post) AS skey
    FROM grp g
  )
  SELECT
    jsonb_agg(jsonb_build_object(
      '_row_id',             md5(v_pid || ':' || skey)::uuid,
      'plan',                COALESCE(plan, pno::text),
      'down',                down,
      'during_construction', during,
      'on_handover',         on_h,
      'post_handover',       post,
      'schedule',            schedule
    ) ORDER BY pno),
    string_agg(
      COALESCE(plan, 'خطة ' || pno) || ': ' ||
      concat_ws(' / ',
        CASE WHEN down   > 0 THEN public._pp_fmt(down)   || '% مقدم'          END,
        CASE WHEN during > 0 THEN public._pp_fmt(during) || '% أثناء الإنشاء' END,
        CASE WHEN on_h   > 0 THEN public._pp_fmt(on_h)   || '% عند التسليم'   END,
        CASE WHEN post   > 0 THEN public._pp_fmt(post)   || '% بعد التسليم'   END),
      E'\n' ORDER BY pno),
    count(*),
    -- entry plan = lowest down %, tie-break highest on-handover %
    (array_agg(down   ORDER BY down ASC, on_h DESC))[1],
    (array_agg(during ORDER BY down ASC, on_h DESC))[1],
    (array_agg(on_h   ORDER BY down ASC, on_h DESC))[1]
  INTO v_sched, v_summary, v_n, v_down, v_during, v_on
  FROM ranked;

  IF COALESCE(v_n, 0) = 0 THEN
    RETURN '{}'::jsonb;            -- no unit plans → leave the manual values alone
  END IF;

  RETURN jsonb_build_object(
    'payment_plan_schedule',       v_sched,
    'payment_plan_summary',        v_summary,
    'down_payment_percent',        v_down,
    'during_construction_percent', v_during,
    'on_handover_percent',         v_on
  );
END;
$function$;
REVOKE ALL ON FUNCTION public."recalc_project_payment_plans_data"(p_project_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."recalc_project_payment_plans_data"(p_project_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.recalc_project_rollups_data(p_project_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_units uuid := public._rollups_units_model_id();
  v_proj  uuid := public._rollups_all_projects_model_id();
  v_pid   text := p_project_id::text;
  a       record;
  v_schema jsonb;
  f       jsonb;
  v_patch jsonb := '{}'::jsonb;
  v_ut_field jsonb;
  v_ut_slug  text;
  v_ut_opts  jsonb;
  v_ut_types jsonb;
BEGIN
  IF v_units IS NULL OR v_proj IS NULL THEN
    RETURN '{}'::jsonb;
  END IF;

  SELECT
    count(*)                                                                              AS n,
    count(*) FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available'))  AS n_avail,
    count(*) FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','sold'))        AS n_sold,
    count(*) FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','reserved'))    AS n_res,
    min(public.try_numeric(u.data->>'total_price'))                                        AS price_min,
    max(public.try_numeric(u.data->>'total_price'))                                        AS price_max,
    min(public.try_numeric(u.data->>'unit_area'))                                          AS area_min,
    max(public.try_numeric(u.data->>'unit_area'))                                          AS area_max,
    min(public.try_numeric(u.data->>'total_price'))
      FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available'))          AS avail_price_min,
    max(public.try_numeric(u.data->>'total_price'))
      FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available'))          AS avail_price_max,
    min(public.try_numeric(u.data->>'unit_area'))
      FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available'))          AS avail_area_min,
    max(public.try_numeric(u.data->>'unit_area'))
      FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available'))          AS avail_area_max,
    min(public.try_numeric(u.data->>'source_price'))
      FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available'))          AS avail_native_price_min,
    max(public.try_numeric(u.data->>'source_price'))
      FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available'))          AS avail_native_price_max,
    min(public.try_numeric(u.data->>'bedrooms'))                                           AS bed_min,
    max(public.try_numeric(u.data->>'bedrooms'))                                           AS bed_max,
    min(public.try_numeric(u.data->>'bathrooms'))                                          AS bath_min,
    max(public.try_numeric(u.data->>'bathrooms'))                                          AS bath_max,
    min(public.try_numeric(u.data->>'total_price') / nullif(public.try_numeric(u.data->>'unit_area'), 0))
      FILTER (WHERE public.try_numeric(u.data->>'unit_area') > 0
                AND public.try_numeric(u.data->>'total_price') IS NOT NULL)                AS ppm_min,
    max(public.try_numeric(u.data->>'total_price') / nullif(public.try_numeric(u.data->>'unit_area'), 0))
      FILTER (WHERE public.try_numeric(u.data->>'unit_area') > 0
                AND public.try_numeric(u.data->>'total_price') IS NOT NULL)                AS ppm_max,
    avg(public.try_numeric(u.data->>'total_price') / nullif(public.try_numeric(u.data->>'unit_area'), 0))
      FILTER (WHERE public.try_numeric(u.data->>'unit_area') > 0
                AND public.try_numeric(u.data->>'total_price') IS NOT NULL)                AS ppm_avg
  INTO a
  FROM public.records u
  WHERE u.model_id = v_units
    AND (
      u.data->>'project_id' = v_pid
      OR (jsonb_typeof(u.data->'project_id') = 'array' AND u.data->'project_id' ? v_pid)
    );

  SELECT schema INTO v_schema FROM public.models WHERE id = v_proj;

  FOR f IN
    SELECT fld
    FROM jsonb_array_elements(v_schema->'sections') sec,
         jsonb_array_elements(sec->'fields') fld
    WHERE (fld->>'is_rollup')::boolean IS TRUE
       OR (fld->>'is_computed')::boolean IS TRUE
  LOOP
    v_patch := v_patch || jsonb_build_object(
      f->>'name',
      CASE COALESCE(f->>'rollup_kind', f->>'computed_kind')
        WHEN 'units_count'                   THEN to_jsonb(COALESCE(a.n, 0))
        WHEN 'units_available_count'         THEN to_jsonb(COALESCE(a.n_avail, 0))
        WHEN 'units_sold_count'              THEN to_jsonb(COALESCE(a.n_sold, 0))
        WHEN 'units_reserved_count'          THEN to_jsonb(COALESCE(a.n_res, 0))
        WHEN 'price_range'                   THEN public._rollup_range(a.price_min, a.price_max)
        WHEN 'area_range'                    THEN public._rollup_range(a.area_min, a.area_max)
        WHEN 'available_price_range'         THEN public._rollup_range(a.avail_price_min, a.avail_price_max)
        WHEN 'available_area_range'          THEN public._rollup_range(a.avail_area_min, a.avail_area_max)
        WHEN 'available_native_price_range'  THEN public._rollup_range(a.avail_native_price_min, a.avail_native_price_max)
        WHEN 'bedroom_range'                 THEN public._rollup_range(a.bed_min, a.bed_max)
        WHEN 'bathroom_range'                THEN public._rollup_range(a.bath_min, a.bath_max)
        WHEN 'min_price_per_meter'           THEN CASE WHEN a.ppm_min IS NULL THEN 'null'::jsonb ELSE to_jsonb(round(a.ppm_min, 4)) END
        WHEN 'max_price_per_meter'           THEN CASE WHEN a.ppm_max IS NULL THEN 'null'::jsonb ELSE to_jsonb(round(a.ppm_max, 4)) END
        WHEN 'avg_price_per_meter'           THEN CASE WHEN a.ppm_avg IS NULL THEN 'null'::jsonb ELSE to_jsonb(round(a.ppm_avg, 4)) END
        ELSE 'null'::jsonb
      END
    );
  END LOOP;

  IF COALESCE(a.n, 0) > 0 THEN
    SELECT fld INTO v_ut_field
    FROM jsonb_array_elements(v_schema->'sections') sec,
         jsonb_array_elements(sec->'fields') fld
    WHERE (fld->>'auto_from_units')::boolean IS TRUE
    LIMIT 1;

    IF v_ut_field IS NOT NULL THEN
      v_ut_slug := v_ut_field->>'name';
      v_ut_opts := COALESCE(v_ut_field->'options', '[]'::jsonb);

      SELECT COALESCE(jsonb_agg(mapped ORDER BY mapped), '[]'::jsonb)
      INTO v_ut_types
      FROM (
        SELECT DISTINCT COALESCE(
          (SELECT o->>'value'
             FROM jsonb_array_elements(v_ut_opts) o
            WHERE lower(btrim(o->>'value'))    = lower(dr.raw)
               OR lower(btrim(o->>'label_en')) = lower(dr.raw)
               OR lower(btrim(o->>'label_ar')) = lower(dr.raw)
            LIMIT 1),
          dr.raw
        ) AS mapped
        FROM (
          SELECT DISTINCT btrim(u.data->>'unit_type') AS raw
          FROM public.records u
          WHERE u.model_id = v_units
            AND (
              u.data->>'project_id' = v_pid
              OR (jsonb_typeof(u.data->'project_id') = 'array' AND u.data->'project_id' ? v_pid)
            )
            AND btrim(COALESCE(u.data->>'unit_type', '')) <> ''
        ) dr
      ) m;

      v_patch := v_patch || jsonb_build_object(v_ut_slug, v_ut_types);
    END IF;
  END IF;

  RETURN v_patch;
END;
$function$;
REVOKE ALL ON FUNCTION public."recalc_project_rollups_data"(p_project_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."recalc_project_rollups_data"(p_project_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.reconcile_inbound_whatsapp(p_client_id uuid, p_message_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_model_id uuid;
  v_msg_at   timestamptz := COALESCE(p_message_at, now());
  v_stage    text;
  v_rep      text;
  v_replied  int := 0;
  v_has_open boolean;
  v_now_iso  text;
BEGIN
  IF p_client_id IS NULL THEN RETURN 0; END IF;

  v_replied := public.mark_whatsapp_replied(p_client_id, v_msg_at);

  SELECT id INTO v_model_id FROM public.models WHERE name = 'followups' LIMIT 1;
  IF v_model_id IS NULL THEN RETURN v_replied; END IF;

  SELECT data->>'client_stage', data->>'client_owner'
    INTO v_stage, v_rep
  FROM public.records WHERE id = p_client_id;
  v_rep := COALESCE(NULLIF(v_rep, ''), public.wassell_default_sales_rep()::text);  -- auto-assign default rep
  IF v_stage IN ('خاسر', 'مغلق ناجح', 'غير مؤهل', 'يريد إيجار', 'طلب غير مجاب') THEN RETURN v_replied; END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.records r
    WHERE r.model_id = v_model_id
      AND r.data->>'client_id' = p_client_id::text
      AND COALESCE(NULLIF(r.data->>'followup_status', ''), 'open') IN ('open', 'in_progress')
  ) INTO v_has_open;

  IF NOT v_has_open THEN
    v_now_iso := to_char(v_msg_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
    INSERT INTO public.records (id, model_id, data, created_by_user_id)
    VALUES (gen_random_uuid(), v_model_id,
      jsonb_build_object(
        'client_id',               p_client_id::text,
        'sales_rep',               v_rep,
        'followup_type',           jsonb_build_array('whatsapp_follow_up'),
        'followup_status',         'open',
        'whatsapp_state',          'replied',
        'client_messaged_at',      v_now_iso,
        'whatsapp_attempt_number', 1,
        'followup_number',         1,
        'scheduled_datetime',      v_now_iso,
        'creation_source',         'inbound_whatsapp'),
      NULL);
    v_replied := v_replied + 1;
  END IF;

  RETURN v_replied;
END;
$function$;
REVOKE ALL ON FUNCTION public."reconcile_inbound_whatsapp"(p_client_id uuid, p_message_at timestamp with time zone) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."reconcile_inbound_whatsapp"(p_client_id uuid, p_message_at timestamp with time zone) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.reconcile_open_searches(p_dry_run boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_requests uuid := (SELECT id FROM public.models WHERE name = 'unanswered_requests');
  v_tasks    uuid := (SELECT id FROM public.models WHERE name = 'sales_tasks');
  v_fallback text;
  r          record;
  v_owner    jsonb;
  v_created  int := 0;
  v_seen     jsonb := '[]'::jsonb;
BEGIN
  IF v_requests IS NULL OR v_tasks IS NULL THEN
    RETURN jsonb_build_object('error', 'models missing', 'created', 0);
  END IF;

  -- Last-resort owner, mirroring the Next-Action Backstop: an unowned task is
  -- an invisible task. Resolved by name, never hardcoded.
  SELECT u.id::text INTO v_fallback
  FROM public.users u
  WHERE u.is_active AND u.name_en = 'System Admin'
  LIMIT 1;

  FOR r IN
    SELECT q.id                        AS request_id,
           NULLIF(q.data->>'client_id', '') AS client_id,
           q.data->'assigned_to'       AS assigned_to
    FROM public.records q
    WHERE q.model_id = v_requests
      AND COALESCE(NULLIF(q.data->>'request_status', ''), 'received')
          NOT IN ('fulfilled', 'client_dropped')
      AND NOT EXISTS (
        SELECT 1 FROM public.records t
        WHERE t.model_id = v_tasks
          AND t.data->>'request_id' = q.id::text
          AND t.data->>'task_kind' = 'search_update'
          AND COALESCE(NULLIF(t.data->>'task_status', ''), 'open') IN ('open', 'in_progress'))
  LOOP
    v_seen := v_seen || to_jsonb(r.request_id::text);
    CONTINUE WHEN p_dry_run;

    -- assigned_to → the client's owner → System Admin.
    v_owner := NULLIF(r.assigned_to, 'null'::jsonb);
    IF v_owner IS NULL AND r.client_id IS NOT NULL THEN
      SELECT NULLIF(c.data->'client_owner', 'null'::jsonb) INTO v_owner
      FROM public.records c WHERE c.id = r.client_id::uuid;
    END IF;
    IF v_owner IS NULL AND v_fallback IS NOT NULL THEN
      v_owner := to_jsonb(v_fallback);
    END IF;

    BEGIN
      INSERT INTO public.records (id, model_id, data, created_at, updated_at)
      VALUES (gen_random_uuid(), v_tasks, jsonb_build_object(
        'title',           'تحديث حالة البحث',
        'task_kind',       'search_update',
        'task_status',     'open',
        'assignee',        v_owner,
        'due_date',        to_char(now() + interval '7 days', 'YYYY-MM-DD"T"HH24:MI:SSOF'),
        'client_id',       r.client_id,
        'request_id',      r.request_id::text,
        'creation_source', 'search_reconcile'
      ), now(), now());
      v_created := v_created + 1;
    EXCEPTION WHEN unique_violation THEN
      -- A concurrent run (or a workflow) already opened one. Expected, not an error.
      NULL;
    END;
  END LOOP;

  RETURN jsonb_build_object('stranded_requests', v_seen, 'created', v_created, 'dry_run', p_dry_run);
END
$function$;
REVOKE ALL ON FUNCTION public."reconcile_open_searches"(p_dry_run boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."reconcile_open_searches"(p_dry_run boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.reconcile_outbound_whatsapp(p_client_id uuid, p_message_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_model_id  uuid;
  v_msg_at    timestamptz := COALESCE(p_message_at, now());
  v_stage     text;
  v_rep       text;
  v_wa_id     uuid;
  v_first     text;
  v_attempt   int;
  v_cancelled int := 0;
  v_deadline  text;
  v_now_iso   text;
BEGIN
  IF p_client_id IS NULL THEN RETURN 0; END IF;

  SELECT id INTO v_model_id FROM public.models WHERE name = 'followups' LIMIT 1;
  IF v_model_id IS NULL THEN RETURN 0; END IF;

  SELECT data->>'client_stage', data->>'client_owner'
    INTO v_stage, v_rep
  FROM public.records WHERE id = p_client_id;
  v_rep := COALESCE(NULLIF(v_rep, ''), public.wassell_default_sales_rep()::text);  -- auto-assign default rep
  IF v_stage IN ('خاسر', 'مغلق ناجح', 'غير مؤهل', 'يريد إيجار') THEN RETURN 0; END IF;

  v_deadline := to_char((v_msg_at + interval '24 hours') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_now_iso  := to_char(v_msg_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');

  SELECT r.id,
         NULLIF(r.data->>'first_whatsapp_sent_at', ''),
         COALESCE(NULLIF(r.data->>'whatsapp_attempt_number', '')::int, 1)
    INTO v_wa_id, v_first, v_attempt
  FROM public.records r
  WHERE r.model_id = v_model_id
    AND COALESCE(NULLIF(r.data->>'followup_status', ''), 'open') IN ('open', 'in_progress')
    AND ( (jsonb_typeof(r.data->'followup_type') = 'array'  AND r.data->'followup_type' ? 'whatsapp_follow_up')
       OR (jsonb_typeof(r.data->'followup_type') = 'string' AND r.data->>'followup_type' = 'whatsapp_follow_up') )
    AND r.data->>'client_id' = p_client_id::text
  ORDER BY r.created_at DESC
  LIMIT 1;

  IF v_wa_id IS NOT NULL THEN
    UPDATE public.records
    SET data = (data - 'fired_at' - 'client_messaged_at')
      || jsonb_build_object(
           'whatsapp_state',          'message_sent_waiting_response',
           'followup_status',         'in_progress',
           'sent_at',                 v_now_iso,
           'first_whatsapp_sent_at',  COALESCE(v_first, v_now_iso),
           'whatsapp_attempt_number', v_attempt,
           'scheduled_datetime',      v_deadline,
           'source_followup_id',      v_wa_id::text)
    WHERE id = v_wa_id;
  ELSE
    v_wa_id := gen_random_uuid();
    INSERT INTO public.records (id, model_id, data, created_by_user_id)
    VALUES (v_wa_id, v_model_id,
      jsonb_build_object(
        'client_id',               p_client_id::text,
        'sales_rep',               v_rep,
        'followup_type',           jsonb_build_array('whatsapp_follow_up'),
        'followup_status',         'in_progress',
        'whatsapp_state',          'message_sent_waiting_response',
        'sent_at',                 v_now_iso,
        'first_whatsapp_sent_at',  v_now_iso,
        'whatsapp_attempt_number', 1,
        'followup_number',         1,
        'scheduled_datetime',      v_deadline,
        'source_followup_id',      v_wa_id::text,
        'creation_source',         'outbound_whatsapp'),
      NULL);
  END IF;

  UPDATE public.records r
  SET data = (r.data - 'whatsapp_state')
    || jsonb_build_object(
         'followup_status',     'cancelled',
         'cancel_reason',       CASE
             WHEN (jsonb_typeof(r.data->'followup_type') = 'array' AND r.data->'followup_type' ? 'whatsapp_follow_up')
               OR r.data->>'followup_type' = 'whatsapp_follow_up'
             THEN 'superseded_by_newer_whatsapp_task'
             ELSE 'contacted_via_whatsapp' END,
         'cancelled_at',        v_now_iso,
         'cancelled_by_system', true)
  WHERE r.model_id = v_model_id
    AND r.id <> v_wa_id
    AND r.data->>'client_id' = p_client_id::text
    AND COALESCE(NULLIF(r.data->>'followup_status', ''), 'open') IN ('open', 'in_progress')
    AND ( (jsonb_typeof(r.data->'followup_type') = 'array'
             AND r.data->'followup_type' ?| ARRAY['appointment_booking_call','no_show_recovery_call','whatsapp_follow_up'])
       OR (jsonb_typeof(r.data->'followup_type') = 'string'
             AND r.data->>'followup_type' = ANY(ARRAY['appointment_booking_call','no_show_recovery_call','whatsapp_follow_up'])) );
  GET DIAGNOSTICS v_cancelled = ROW_COUNT;

  RETURN v_cancelled + 1;
END;
$function$;
REVOKE ALL ON FUNCTION public."reconcile_outbound_whatsapp"(p_client_id uuid, p_message_at timestamp with time zone) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."reconcile_outbound_whatsapp"(p_client_id uuid, p_message_at timestamp with time zone) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.reconcile_outbound_whatsapp(p_client_id uuid, p_message_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_source text DEFAULT 'composer'::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$

DECLARE

  v_model_id  uuid;

  v_msg_at    timestamptz := COALESCE(p_message_at, now());

  v_stage     text;

  v_rep       text;

  v_wa_id     uuid;

  v_first     text;

  v_attempt   int;

  v_cancelled int := 0;

  v_deadline  text;

  v_now_iso   text;

  v_conversational boolean := COALESCE(p_source, 'composer') NOT IN ('bulk', 'document', 'media_batch');

  v_from_id   text;

  v_from_type text;

  v_from_appt text;

BEGIN

  IF p_client_id IS NULL THEN RETURN 0; END IF;

  -- «calls first» (2026-10-05) — a rep's message no longer cancels the

  -- client's open booking / no-show call: only a recorded call result closes

  -- a call. It still supersedes the client's older WhatsApp tasks.

  -- «bot» — the WhatsApp bot's replies (send_source 'ai') are not a rep

  -- talking to the client: they must not cancel the client's call tasks, and

  -- must not flip a «client replied» task back to «waiting for reply».

  IF COALESCE(p_source, '') = 'ai' THEN RETURN 0; END IF;



  SELECT id INTO v_model_id FROM public.models WHERE name = 'followups' LIMIT 1;

  IF v_model_id IS NULL THEN RETURN 0; END IF;



  SELECT data->>'client_stage', data->>'client_owner'

    INTO v_stage, v_rep

  FROM public.records WHERE id = p_client_id;

  v_rep := COALESCE(NULLIF(v_rep, ''), public.wassell_default_sales_rep()::text);  -- auto-assign default rep

  IF v_stage IN ('خاسر', 'مغلق ناجح', 'غير مؤهل', 'يريد إيجار') THEN RETURN 0; END IF;



  v_deadline := to_char((v_msg_at + interval '24 hours') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');

  v_now_iso  := to_char(v_msg_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');



  SELECT r.id,

         NULLIF(r.data->>'first_whatsapp_sent_at', ''),

         COALESCE(NULLIF(r.data->>'whatsapp_attempt_number', '')::int, 1)

    INTO v_wa_id, v_first, v_attempt

  FROM public.records r

  WHERE r.model_id = v_model_id

    AND COALESCE(NULLIF(r.data->>'followup_status', ''), 'open') IN ('open', 'in_progress')

    AND ( (jsonb_typeof(r.data->'followup_type') = 'array'  AND r.data->'followup_type' ? 'whatsapp_follow_up')

       OR (jsonb_typeof(r.data->'followup_type') = 'string' AND r.data->>'followup_type' = 'whatsapp_follow_up') )

    AND r.data->>'client_id' = p_client_id::text

  ORDER BY r.created_at DESC

  LIMIT 1;



  IF v_wa_id IS NOT NULL THEN

    UPDATE public.records

    SET data = (data - 'fired_at' - 'client_messaged_at')

      || jsonb_build_object(

           'whatsapp_state',          'message_sent_waiting_response',

           'followup_status',         'in_progress',

           'sent_at',                 v_now_iso,

           'first_whatsapp_sent_at',  COALESCE(v_first, v_now_iso),

           'whatsapp_attempt_number', v_attempt,

           'scheduled_datetime',      v_deadline,

           'source_followup_id',      v_wa_id::text)

    WHERE id = v_wa_id;

  ELSE

    v_wa_id := gen_random_uuid();

    INSERT INTO public.records (id, model_id, data, created_by_user_id)

    VALUES (v_wa_id, v_model_id,

      jsonb_build_object(

        'client_id',               p_client_id::text,

        'sales_rep',               v_rep,

        'followup_type',           jsonb_build_array('whatsapp_follow_up'),

        'followup_status',         'in_progress',

        'whatsapp_state',          'message_sent_waiting_response',

        'sent_at',                 v_now_iso,

        'first_whatsapp_sent_at',  v_now_iso,

        'whatsapp_attempt_number', 1,

        'followup_number',         1,

        'scheduled_datetime',      v_deadline,

        'source_followup_id',      v_wa_id::text,

        'creation_source',         'outbound_whatsapp'),

      NULL);

  END IF;



  IF NOT v_conversational THEN

    RETURN 1;

  END IF;



  WITH cancelled AS (

    UPDATE public.records r

    SET data = (r.data - 'whatsapp_state')

      || jsonb_build_object(

           'followup_status',     'cancelled',

           'cancel_reason',       CASE

               WHEN (jsonb_typeof(r.data->'followup_type') = 'array' AND r.data->'followup_type' ? 'whatsapp_follow_up')

                 OR r.data->>'followup_type' = 'whatsapp_follow_up'

               THEN 'superseded_by_newer_whatsapp_task'

               ELSE 'contacted_via_whatsapp' END,

           'cancelled_at',        v_now_iso,

           'cancelled_by_system', true,

           'handed_to_followup_id', v_wa_id::text)                           -- «handover»

    WHERE r.model_id = v_model_id

      AND r.id <> v_wa_id

      AND r.data->>'client_id' = p_client_id::text

      AND COALESCE(NULLIF(r.data->>'followup_status', ''), 'open') IN ('open', 'in_progress')

      AND ( (jsonb_typeof(r.data->'followup_type') = 'array'

               AND r.data->'followup_type' ?| ARRAY['whatsapp_follow_up'])

         OR (jsonb_typeof(r.data->'followup_type') = 'string'

               AND r.data->>'followup_type' = ANY(ARRAY['whatsapp_follow_up'])) )

    RETURNING r.id, r.created_at,

              COALESCE(r.data->'followup_type'->>0, r.data->>'followup_type') AS ftype,

              NULLIF(r.data->>'appointment_id', '') AS appt

  )

  SELECT count(*)::int,

         (array_agg(c.id::text ORDER BY c.created_at DESC) FILTER (WHERE c.ftype <> 'whatsapp_follow_up'))[1],

         (array_agg(c.ftype    ORDER BY c.created_at DESC) FILTER (WHERE c.ftype <> 'whatsapp_follow_up'))[1],

         (array_agg(c.appt     ORDER BY c.created_at DESC) FILTER (WHERE c.ftype <> 'whatsapp_follow_up' AND c.appt IS NOT NULL))[1]

    INTO v_cancelled, v_from_id, v_from_type, v_from_appt

  FROM cancelled c;



  -- «handover» — the WhatsApp task records which call task it took over.

  IF v_from_id IS NOT NULL THEN

    UPDATE public.records w

    SET data = w.data

      || jsonb_build_object('handed_over_from_id', v_from_id, 'handed_over_from_type', v_from_type)

      || CASE WHEN NULLIF(w.data->>'previous_followup_id', '') IS NULL

              THEN jsonb_build_object('previous_followup_id', v_from_id) ELSE '{}'::jsonb END

      || CASE WHEN v_from_appt IS NOT NULL AND NULLIF(w.data->>'appointment_id', '') IS NULL

              THEN jsonb_build_object('appointment_id', v_from_appt) ELSE '{}'::jsonb END

    WHERE w.id = v_wa_id;

  END IF;



  RETURN v_cancelled + 1;

END;

$function$;
REVOKE ALL ON FUNCTION public."reconcile_outbound_whatsapp"(p_client_id uuid, p_message_at timestamp with time zone, p_source text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."reconcile_outbound_whatsapp"(p_client_id uuid, p_message_at timestamp with time zone, p_source text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.reconcile_stranded_clients(p_default_owner uuid DEFAULT NULL::uuid, p_grace_minutes integer DEFAULT 60, p_dry_run boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_clients   uuid;
  v_followups uuid;
  v_appts     uuid;
  v_today     date        := (now() AT TIME ZONE 'Asia/Riyadh')::date;
  v_now_iso   text        := to_char((now() AT TIME ZONE 'UTC'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_cutoff    timestamptz := now() - make_interval(mins => GREATEST(p_grace_minutes, 0));
  v_default   uuid        := p_default_owner;
  r           record;
  v_owner     uuid;
  v_defaulted boolean;
  v_appt_id   text;
  v_appt_stat text;
  v_existing  uuid;
  v_branch    text;
  v_actions   jsonb := '[]'::jsonb;
  v_created   int := 0;
  v_reopened  int := 0;
  v_skipped   int := 0;
BEGIN
  SELECT id INTO v_clients   FROM models WHERE name = 'clients'      LIMIT 1;
  SELECT id INTO v_followups FROM models WHERE name = 'followups'    LIMIT 1;
  SELECT id INTO v_appts     FROM models WHERE name = 'appointments' LIMIT 1;
  IF v_clients IS NULL OR v_followups IS NULL THEN
    RETURN jsonb_build_object('error', 'clients/followups model missing');
  END IF;

  IF v_default IS NULL THEN
    SELECT u.id INTO v_default
    FROM users u JOIN profiles pr ON pr.id = u.profile_id
    WHERE pr.is_admin AND u.is_active
    ORDER BY (u.email = 'r.abanumay@wassel.re') DESC, u.created_at ASC
    LIMIT 1;
  END IF;

  IF NOT p_dry_run AND EXISTS (
        SELECT 1 FROM next_action_backstop_state WHERE last_run_at > now() - interval '50 minutes') THEN
    RETURN jsonb_build_object('skipped', 'ran_recently');
  END IF;

  FOR r IN
    SELECT * FROM (
      SELECT c.id AS client_id,
             NULLIF(c.data->>'client_owner', '') AS owner_raw,
             c.data->>'client_stage' AS stage,
             GREATEST(
               c.updated_at,
               COALESCE((SELECT max(f.updated_at) FROM records f
                          WHERE f.model_id = v_followups
                            AND f.data->>'client_id' = c.id::text), c.updated_at)
             ) AS last_activity
      FROM records c
      WHERE c.model_id = v_clients
        AND COALESCE(c.data->>'is_retired', 'false') <> 'true'
        AND COALESCE(c.data->>'client_stage', '') NOT IN ('خاسر', 'مغلق ناجح', 'غير مؤهل', 'يريد إيجار', 'طلب غير مجاب')
        AND NOT EXISTS (
          SELECT 1 FROM records f
          WHERE f.model_id = v_followups
            AND f.data->>'client_id' = c.id::text
            AND COALESCE(NULLIF(f.data->>'followup_status', ''), 'open') IN ('open', 'in_progress'))
        AND (v_appts IS NULL OR NOT EXISTS (
          SELECT 1 FROM records a
          WHERE a.model_id = v_appts
            AND a.data->>'client_id' = c.id::text
            AND COALESCE(a.data->>'appointment_status', '') IN ('scheduled', 'confirmed', 'rescheduled')
            AND a.data->>'appointment_date' ~ '^\d{4}-\d{2}-\d{2}'
            AND left(a.data->>'appointment_date', 10)::date >= v_today))
    ) s
    WHERE s.last_activity <= v_cutoff
  LOOP
    v_owner := NULL;
    IF r.owner_raw ~ '^[0-9a-fA-F-]{36}$' THEN
      SELECT id INTO v_owner FROM users WHERE id = r.owner_raw::uuid AND is_active;
    END IF;
    v_defaulted := (v_owner IS NULL);
    IF v_owner IS NULL THEN v_owner := v_default; END IF;

    v_appt_id := NULL; v_appt_stat := NULL;
    IF v_appts IS NOT NULL THEN
      SELECT a.id::text, a.data->>'appointment_status'
        INTO v_appt_id, v_appt_stat
      FROM records a
      WHERE a.model_id = v_appts AND a.data->>'client_id' = r.client_id::text
      ORDER BY a.created_at DESC LIMIT 1;
    END IF;

    v_branch := CASE WHEN v_appt_stat = 'no_show' AND v_appt_id IS NOT NULL
                     THEN 'no_show_recovery_call' ELSE 'whatsapp_follow_up' END;

    IF p_dry_run THEN
      v_actions := v_actions || jsonb_build_object(
        'client_id', r.client_id, 'stage', r.stage,
        'owner', v_owner, 'owner_defaulted', v_defaulted,
        'branch', v_branch,
        'appointment_id', CASE WHEN v_branch = 'no_show_recovery_call' THEN v_appt_id END,
        'last_activity', r.last_activity);
      CONTINUE;
    END IF;

    IF v_owner IS NULL THEN
      v_skipped := v_skipped + 1;
      v_actions := v_actions || jsonb_build_object('client_id', r.client_id, 'branch', 'SKIPPED_no_owner');
      CONTINUE;
    END IF;

    IF v_branch = 'no_show_recovery_call' THEN
      SELECT f.id INTO v_existing
      FROM records f
      WHERE f.model_id = v_followups
        AND f.data->>'appointment_id' = v_appt_id
        AND ((jsonb_typeof(f.data->'followup_type') = 'array' AND f.data->'followup_type' ? 'no_show_recovery_call')
              OR f.data->>'followup_type' = 'no_show_recovery_call')
      ORDER BY f.created_at DESC LIMIT 1;

      IF v_existing IS NOT NULL THEN
        UPDATE records
        SET data = (data - 'cancelled_at' - 'cancel_reason' - 'cancelled_by_system'
                        - 'cancelled_by_event_type' - 'cancelled_by_event_id' - 'fired_at')
                   || jsonb_build_object(
                        'followup_status', 'open',
                        'scheduled_datetime', v_now_iso,
                        'sales_rep', v_owner::text,
                        'creation_source', 'next_action_backstop',
                        'backstop_reopened_at', v_now_iso),
            updated_at = now()
        WHERE id = v_existing;
        v_reopened := v_reopened + 1;
      ELSE
        INSERT INTO records (id, model_id, data, created_by_user_id)
        VALUES (gen_random_uuid(), v_followups, jsonb_build_object(
                  'client_id', r.client_id::text,
                  'sales_rep', v_owner::text,
                  'followup_type', jsonb_build_array('no_show_recovery_call'),
                  'followup_status', 'open',
                  'appointment_id', v_appt_id,
                  'scheduled_datetime', v_now_iso,
                  'creation_source', 'next_action_backstop'),
                v_owner);
        v_created := v_created + 1;
      END IF;
    ELSE
      INSERT INTO records (id, model_id, data, created_by_user_id)
      VALUES (gen_random_uuid(), v_followups, jsonb_build_object(
                'client_id', r.client_id::text,
                'sales_rep', v_owner::text,
                'followup_type', jsonb_build_array('whatsapp_follow_up'),
                'followup_status', 'open',
                'scheduled_datetime', v_now_iso,
                'creation_source', 'next_action_backstop'),
              v_owner);
      v_created := v_created + 1;
    END IF;

    v_actions := v_actions || jsonb_build_object(
      'client_id', r.client_id, 'owner', v_owner,
      'owner_defaulted', v_defaulted, 'branch', v_branch);
  END LOOP;

  IF NOT p_dry_run THEN
    UPDATE next_action_backstop_state SET last_run_on = v_today, last_run_at = now() WHERE singleton;
  END IF;

  RETURN jsonb_build_object(
    'dry_run', p_dry_run, 'date', v_today, 'grace_minutes', p_grace_minutes,
    'default_owner', v_default,
    'created', v_created, 'reopened', v_reopened, 'skipped_no_owner', v_skipped,
    'count', jsonb_array_length(v_actions), 'actions', v_actions);
END;
$function$;
REVOKE ALL ON FUNCTION public."reconcile_stranded_clients"(p_default_owner uuid, p_grace_minutes integer, p_dry_run boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."reconcile_stranded_clients"(p_default_owner uuid, p_grace_minutes integer, p_dry_run boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.reconcile_superseded_followups(p_client_id uuid, p_event_type text, p_event_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_model_id uuid;
  v_types    text[];
  v_all      boolean := false;
  v_count    integer;
BEGIN
  IF p_client_id IS NULL THEN RETURN 0; END IF;
  SELECT id INTO v_model_id FROM models WHERE name = 'followups' LIMIT 1;
  IF v_model_id IS NULL THEN RETURN 0; END IF;

  CASE p_event_type
    WHEN 'appointment_created' THEN
      v_types := ARRAY['appointment_booking_call','whatsapp_follow_up','no_show_recovery_call'];
    WHEN 'visit_created' THEN
      v_types := ARRAY['appointment_booking_call','whatsapp_follow_up','no_show_recovery_call',
                       'appointment_confirmation_call','same_day_appointment_confirmation'];
    WHEN 'offer_created' THEN
      v_types := ARRAY['appointment_booking_call','whatsapp_follow_up','no_show_recovery_call',
                       'appointment_confirmation_call','same_day_appointment_confirmation',
                       'follow_up_call_after_visit'];
    WHEN 'reservation_created' THEN
      v_types := ARRAY['appointment_booking_call','whatsapp_follow_up','no_show_recovery_call',
                       'appointment_confirmation_call','same_day_appointment_confirmation',
                       'follow_up_call_after_visit','offer_follow_up'];
    WHEN 'financing_advanced' THEN
      v_types := ARRAY['appointment_booking_call','whatsapp_follow_up','no_show_recovery_call',
                       'appointment_confirmation_call','same_day_appointment_confirmation',
                       'follow_up_call_after_visit','offer_follow_up','reservation_payment_follow_up'];
    WHEN 'transfer_started' THEN
      v_types := ARRAY['appointment_booking_call','whatsapp_follow_up','no_show_recovery_call',
                       'appointment_confirmation_call','same_day_appointment_confirmation',
                       'follow_up_call_after_visit','offer_follow_up','reservation_payment_follow_up',
                       'financing_follow_up'];
    WHEN 'transfer_completed' THEN v_all := true;
    WHEN 'client_closed_won'  THEN v_all := true;
    WHEN 'client_lost'        THEN v_all := true;
    ELSE
      RETURN 0;
  END CASE;

  UPDATE records r
  SET data = (r.data - 'whatsapp_state')
    || jsonb_build_object(
         'followup_status',          'cancelled',
         'cancel_reason',            'superseded_by_' || p_event_type,
         'cancelled_at',             to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
         'cancelled_by_event_type',  p_event_type,
         'cancelled_by_event_id',    COALESCE(p_event_id::text, ''),
         'cancelled_by_system',      true)
  WHERE r.model_id = v_model_id
    AND r.data->>'client_id' = p_client_id::text
    AND COALESCE(NULLIF(r.data->>'followup_status', ''), 'open') IN ('open','in_progress')
    AND (
      v_all
      OR (jsonb_typeof(r.data->'followup_type') = 'array'  AND r.data->'followup_type' ?| v_types)
      OR (jsonb_typeof(r.data->'followup_type') = 'string' AND (r.data->>'followup_type') = ANY(v_types))
    );

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;
REVOKE ALL ON FUNCTION public."reconcile_superseded_followups"(p_client_id uuid, p_event_type text, p_event_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."reconcile_superseded_followups"(p_client_id uuid, p_event_type text, p_event_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.record_assign_auto_id(p_model_id uuid, p_field_id uuid, p_scope_key text, p_start integer DEFAULT 1)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_value        int;
  v_field_name   text;
  v_max_existing bigint;
BEGIN
  -- M13 (unchanged): gate behind the same model-level 'create' permission
  -- that gates record creation, so a low-privilege user can't inflate
  -- counters for a model they can't create on.
  IF NOT public.wassell_user_has_action((SELECT auth.uid()), p_model_id, 'create') THEN
    RAISE EXCEPTION 'record_assign_auto_id: caller lacks create permission on model %', p_model_id
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Atomic increment (unchanged): Postgres serializes the row-level op so two
  -- concurrent callers can never read the same value.
  INSERT INTO public.auto_id_counters (model_id, field_id, scope_key, current_value)
  VALUES (p_model_id, p_field_id, COALESCE(p_scope_key, ''), GREATEST(p_start, 1))
  ON CONFLICT (model_id, field_id, scope_key)
  DO UPDATE SET current_value = public.auto_id_counters.current_value + 1,
                updated_at    = now()
  RETURNING current_value INTO v_value;

  -- 2026-06-01 SELF-HEAL. The atomic counter only stops two SIMULTANEOUS
  -- saves from colliding with each other. It does NOT stop the counter from
  -- drifting BELOW ids already in use — which happens whenever a record is
  -- imported, duplicated, or saved with its auto_id pre-filled (those paths
  -- set the value directly and never call this RPC, so the counter never
  -- learns about them). When that gap exists the next "fresh" assignment
  -- re-issues an in-use id (root cause of the duplicate ع218 / م ش… incident).
  --
  -- Fix: for the GLOBAL scope, never return a value at or below the highest
  -- numeric id already present in the model's records. Scoped counters
  -- (auto_id_scope_field_id set) are skipped — re-deriving each row's scope
  -- key in SQL would mean duplicating the client-side slugify, and every
  -- auto_id field in the app today is global scope. Revisit if that changes.
  IF COALESCE(p_scope_key, '') IN ('', '__global__') THEN
    SELECT (f->>'name') INTO v_field_name
    FROM public.models m
    CROSS JOIN LATERAL jsonb_array_elements(m.schema->'sections') s
    CROSS JOIN LATERAL jsonb_array_elements(s->'fields') f
    WHERE m.id = p_model_id AND (f->>'id') = p_field_id::text
    LIMIT 1;

    IF v_field_name IS NOT NULL THEN
      -- Highest numeric id across BOTH storage shapes via the unified view.
      -- Non-numeric / empty values parse to NULL and are ignored. Runs as the
      -- definer so RLS can't hide rows and make us under-count the max.
      SELECT MAX(NULLIF(regexp_replace(ur.data->>v_field_name, '\D', '', 'g'), '')::bigint)
        INTO v_max_existing
      FROM public.unified_records ur
      WHERE ur.model_id = p_model_id;

      IF v_max_existing IS NOT NULL AND v_max_existing >= v_value THEN
        v_value := (v_max_existing + 1)::int;
        UPDATE public.auto_id_counters
           SET current_value = v_value, updated_at = now()
         WHERE model_id = p_model_id
           AND field_id = p_field_id
           AND scope_key = COALESCE(p_scope_key, '');
      END IF;
    END IF;
  END IF;

  RETURN v_value;
END;
$function$;
REVOKE ALL ON FUNCTION public."record_assign_auto_id"(p_model_id uuid, p_field_id uuid, p_scope_key text, p_start integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."record_assign_auto_id"(p_model_id uuid, p_field_id uuid, p_scope_key text, p_start integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.record_assign_auto_id_system(p_model_name text, p_field_name text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_model  uuid;
  v_field  jsonb;
  v_value  int;
  v_max    bigint;
BEGIN
  SELECT m.id, f INTO v_model, v_field
  FROM public.models m
  CROSS JOIN LATERAL jsonb_array_elements(m.schema->'sections') s
  CROSS JOIN LATERAL jsonb_array_elements(s->'fields') f
  WHERE m.name = p_model_name AND f->>'name' = p_field_name AND f->>'type' = 'auto_id'
  LIMIT 1;
  IF v_model IS NULL THEN
    RAISE EXCEPTION 'record_assign_auto_id_system: no auto_id field %.%', p_model_name, p_field_name;
  END IF;

  INSERT INTO public.auto_id_counters (model_id, field_id, scope_key, current_value)
  VALUES (v_model, (v_field->>'id')::uuid, '__global__', GREATEST(COALESCE((v_field->>'auto_id_start_value')::int, 1), 1))
  ON CONFLICT (model_id, field_id, scope_key)
  DO UPDATE SET current_value = public.auto_id_counters.current_value + 1, updated_at = now()
  RETURNING current_value INTO v_value;

  SELECT MAX(NULLIF(regexp_replace(ur.data->>p_field_name, '\D', '', 'g'), '')::bigint)
    INTO v_max
  FROM public.unified_records ur
  WHERE ur.model_id = v_model;
  IF v_max IS NOT NULL AND v_max >= v_value THEN
    v_value := (v_max + 1)::int;
    UPDATE public.auto_id_counters
       SET current_value = v_value, updated_at = now()
     WHERE model_id = v_model AND field_id = (v_field->>'id')::uuid AND scope_key = '__global__';
  END IF;

  RETURN COALESCE(v_field->>'auto_id_prefix', '')
      || lpad(v_value::text, GREATEST(COALESCE((v_field->>'auto_id_padding')::int, 0), length(v_value::text)), '0');
END;
$function$;
REVOKE ALL ON FUNCTION public."record_assign_auto_id_system"(p_model_name text, p_field_name text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."record_assign_auto_id_system"(p_model_name text, p_field_name text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.record_conflict_report(p_record_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_session   text;
  v_count     int;
  v_scount    int;
  v_model     uuid;
  c_window    interval := interval '15 seconds';
  c_trip      int := 8;
  c_block     interval := interval '5 minutes';
  c_swindow   interval := interval '30 seconds';
  c_strip     int := 25;
  c_sblock    interval := interval '10 minutes';
  v_blocked   boolean := false;
  v_sblocked  boolean := false;
  v_headers   jsonb;
  v_reason    text;
  v_rec_blk   boolean;
  v_sess_blk  boolean;
BEGIN
  BEGIN v_session := coalesce(
      nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'session_id', '?');
  EXCEPTION WHEN others THEN v_session := '?'; END;

  BEGIN
    BEGIN v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
    EXCEPTION WHEN others THEN v_headers := NULL; END;

    v_rec_blk := EXISTS (SELECT 1 FROM public.record_save_blocks b
                          WHERE b.record_id = p_record_id AND b.blocked_until > now());
    v_sess_blk := v_session <> '?' AND EXISTS (SELECT 1 FROM public.session_save_blocks s
                          WHERE s.session_id = v_session AND s.blocked_until > now());
    v_reason := CASE WHEN v_rec_blk OR v_sess_blk THEN 'conflict_storm_blocked'
                     ELSE 'version_mismatch' END;

    INSERT INTO public.conflict_telemetry_buckets AS t (
      bucket_start, service, user_id, session_id, tab_id, build_id, instance,
      record_id, model_id, reject_reason, count, first_seen_at, last_seen_at)
    VALUES (
      to_timestamp(floor(extract(epoch FROM now()) / 10) * 10),
      v_headers->>'x-wassel-service',
      auth.uid(),
      v_session,
      v_headers->>'x-wassel-tab',
      v_headers->>'x-wassel-build',
      v_headers->>'x-wassel-instance',
      p_record_id,
      (SELECT model_id FROM public.records WHERE id = p_record_id),
      v_reason,
      1, now(), now())
    ON CONFLICT (bucket_start, service, session_id, tab_id, record_id, reject_reason)
    DO UPDATE SET
      count        = t.count + 1,
      last_seen_at = now(),
      user_id      = COALESCE(t.user_id, EXCLUDED.user_id),
      build_id     = COALESCE(EXCLUDED.build_id, t.build_id),
      instance     = COALESCE(EXCLUDED.instance, t.instance),
      model_id     = COALESCE(t.model_id, EXCLUDED.model_id);
  EXCEPTION WHEN others THEN
    RAISE WARNING 'record_conflict_report telemetry write failed (non-fatal): % %', SQLSTATE, SQLERRM;
  END;

  INSERT INTO public.record_conflict_counters (record_id, session_id, window_start, count, updated_at)
  VALUES (p_record_id, v_session, now(), 1, now())
  ON CONFLICT (record_id, session_id) DO UPDATE SET
    count = CASE WHEN public.record_conflict_counters.window_start < now() - c_window
                 THEN 1 ELSE public.record_conflict_counters.count + 1 END,
    window_start = CASE WHEN public.record_conflict_counters.window_start < now() - c_window
                       THEN now() ELSE public.record_conflict_counters.window_start END,
    updated_at = now()
  RETURNING count INTO v_count;

  IF v_count >= c_trip THEN
    SELECT model_id INTO v_model FROM public.records WHERE id = p_record_id;
    INSERT INTO public.record_save_blocks (record_id, model_id, blocked_until, reason, created_by)
    VALUES (p_record_id, v_model, now() + c_block,
            format('auto-throttle: %s conflicts/%s from session %s', v_count, c_window, v_session),
            'auto_throttle')
    ON CONFLICT (record_id) DO UPDATE
      SET blocked_until = EXCLUDED.blocked_until, reason = EXCLUDED.reason,
          model_id = COALESCE(public.record_save_blocks.model_id, EXCLUDED.model_id),
          created_at = now(), created_by = 'auto_throttle';
    INSERT INTO public.system_alerts (kind, severity, detail)
    VALUES ('conflict_auto_block', 'warning', jsonb_build_object(
      'record_id', p_record_id, 'model_id', v_model, 'session_id', v_session,
      'count', v_count, 'blocked_for', c_block::text));
    v_blocked := true;
  END IF;

  IF v_session <> '?' THEN
    INSERT INTO public.session_conflict_counters (session_id, window_start, count, updated_at)
    VALUES (v_session, now(), 1, now())
    ON CONFLICT (session_id) DO UPDATE SET
      count = CASE WHEN public.session_conflict_counters.window_start < now() - c_swindow
                   THEN 1 ELSE public.session_conflict_counters.count + 1 END,
      window_start = CASE WHEN public.session_conflict_counters.window_start < now() - c_swindow
                         THEN now() ELSE public.session_conflict_counters.window_start END,
      updated_at = now()
    RETURNING count INTO v_scount;

    IF v_scount >= c_strip THEN
      INSERT INTO public.session_save_blocks (session_id, blocked_until, reason)
      VALUES (v_session, now() + c_sblock,
              format('auto-throttle: %s conflicts/%s across records', v_scount, c_swindow))
      ON CONFLICT (session_id) DO UPDATE
        SET blocked_until = EXCLUDED.blocked_until, reason = EXCLUDED.reason, created_at = now();
      INSERT INTO public.system_alerts (kind, severity, detail)
      VALUES ('conflict_session_block', 'critical', jsonb_build_object(
        'session_id', v_session, 'count', v_scount, 'blocked_for', c_sblock::text));
      v_sblocked := true;
    END IF;
  END IF;

  RETURN jsonb_build_object('count', v_count, 'blocked', v_blocked,
                            'session_count', v_scount, 'session_blocked', v_sblocked);
END;
$function$;
REVOKE ALL ON FUNCTION public."record_conflict_report"(p_record_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."record_conflict_report"(p_record_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.record_data_localized(p_record_id uuid, p_lang text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  SELECT ur.data || COALESCE((
    SELECT jsonb_object_agg(v.field_path, to_jsonb(v.display_text))
    FROM public.translation_variants v
    JOIN public.translation_units u USING (resource_kind, entity_id, field_path)
    WHERE v.resource_kind = 'record' AND v.entity_id = ur.id
      AND v.lang = p_lang AND v.role = 'target'
      AND v.state IN ('translated','approved')
      AND v.generation = u.generation
      AND v.display_text IS NOT NULL
      AND position('[' in v.field_path) = 0
      AND v.field_path NOT LIKE 'pair:%'
  ), '{}'::jsonb)
  FROM public.unified_records ur WHERE ur.id = p_record_id;
$function$;
REVOKE ALL ON FUNCTION public."record_data_localized"(p_record_id uuid, p_lang text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.record_delete(p_model_id uuid, p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_model record;
BEGIN
  SELECT id, name, is_hardcoded INTO v_model FROM models WHERE id = p_model_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'model % not found', p_model_id;
  END IF;

  IF v_model.is_hardcoded THEN
    EXECUTE format(
      'DELETE FROM public.%I WHERE id = $1',
      public.freeze_safe_ident(v_model.name)
    ) USING p_id;
  ELSE
    DELETE FROM records WHERE id = p_id AND model_id = p_model_id;
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public."record_delete"(p_model_id uuid, p_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."record_delete"(p_model_id uuid, p_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.record_reserve_auto_ids(p_model_id uuid, p_field_id uuid, p_scope_key text, p_count integer, p_start bigint DEFAULT 1)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_last bigint;
BEGIN
  IF p_count < 1 THEN
    RAISE EXCEPTION 'record_reserve_auto_ids: p_count must be >= 1 (got %)', p_count;
  END IF;

  INSERT INTO public.auto_id_counters (model_id, field_id, scope_key, current_value)
  VALUES (p_model_id, p_field_id, p_scope_key, p_start + p_count - 1)
  ON CONFLICT (model_id, field_id, scope_key) DO UPDATE
    SET current_value = public.auto_id_counters.current_value + p_count,
        updated_at    = now()
  RETURNING current_value INTO v_last;

  RETURN v_last - p_count + 1;
END;
$function$;
REVOKE ALL ON FUNCTION public."record_reserve_auto_ids"(p_model_id uuid, p_field_id uuid, p_scope_key text, p_count integer, p_start bigint) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."record_reserve_auto_ids"(p_model_id uuid, p_field_id uuid, p_scope_key text, p_count integer, p_start bigint) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.record_save(p_model_id uuid, p_id uuid, p_data jsonb, p_created_by uuid DEFAULT NULL::uuid, p_expected_version integer DEFAULT NULL::integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_model record; v_table text; v_existing_version int; v_user uuid; v_headers jsonb; v_claims jsonb; v_session text; v_block_mode text;
BEGIN
  BEGIN v_claims := nullif(current_setting('request.jwt.claims', true),'')::jsonb; EXCEPTION WHEN others THEN v_claims := NULL; END;
  v_session := v_claims->>'session_id';
  IF v_session IS NOT NULL THEN
    SELECT s.mode INTO v_block_mode FROM public.session_save_blocks s WHERE s.session_id = v_session AND s.blocked_until > now();
    IF FOUND THEN
      IF v_block_mode = 'noop' THEN RETURN p_id; END IF;
      RAISE EXCEPTION 'conflict_storm_blocked: this session is rate-limited after repeated version conflicts'
        USING ERRCODE='WS429', HINT='reload the page to continue';
    END IF;
  END IF;
  v_block_mode := NULL;
  SELECT b.mode INTO v_block_mode FROM public.record_save_blocks b WHERE b.record_id = p_id AND b.blocked_until > now();
  IF FOUND THEN
    IF v_block_mode = 'noop' THEN RETURN p_id; END IF;
    IF v_block_mode IS DISTINCT FROM 'noop_stale' THEN
      RAISE EXCEPTION 'conflict_storm_blocked: saves to record % are temporarily blocked after a retry storm', p_id
        USING ERRCODE='WS409', HINT='reload the record; the block clears automatically';
    END IF;
  END IF;
  SELECT id, name, is_hardcoded INTO v_model FROM models WHERE id = p_model_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'model % not found', p_model_id; END IF;
  IF v_model.is_hardcoded THEN
    v_table := public.freeze_safe_ident(v_model.name);
    EXECUTE format('INSERT INTO public.%I (id) VALUES ($1) ON CONFLICT (id) DO NOTHING', v_table) USING p_id;
    PERFORM public.freeze_apply_row(p_model_id, p_id, p_data, p_created_by, p_expected_version);
  ELSE
    IF p_expected_version IS NOT NULL THEN
      SELECT version INTO v_existing_version FROM records WHERE id = p_id FOR UPDATE;
      IF FOUND AND v_existing_version <> p_expected_version THEN
        IF v_block_mode = 'noop_stale' THEN
          RETURN p_id;
        END IF;
        v_user := auth.uid();
        BEGIN v_headers := nullif(current_setting('request.headers', true),'')::jsonb; EXCEPTION WHEN others THEN v_headers := NULL; END;
        RAISE LOG 'record_save_conflict v2 record=% model=% user=% session=% role=% tab=% build=% expected=% current=% ip=% client=% referer=% path=% ua=%',
          p_id, p_model_id, v_user, v_session, v_claims->>'role', v_headers->>'x-wassel-tab', v_headers->>'x-wassel-build',
          p_expected_version, v_existing_version, coalesce(v_headers->>'x-forwarded-for',v_headers->>'x-real-ip',v_headers->>'cf-connecting-ip'),
          v_headers->>'x-client-info', v_headers->>'referer', current_setting('request.path', true), v_headers->>'user-agent';
        RAISE EXCEPTION 'version_mismatch: record was edited by another user (loaded v%, current v%) [record=% model=% user=% session=% role=%]',
          p_expected_version, v_existing_version, p_id, p_model_id, v_user, v_session, v_claims->>'role'
          USING ERRCODE='WS409', HINT='reload the record to see latest changes';
      END IF;
    END IF;
    INSERT INTO records (id, model_id, data, created_by_user_id) VALUES (p_id, p_model_id, p_data, p_created_by)
    ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data,
      created_by_user_id = COALESCE(records.created_by_user_id, EXCLUDED.created_by_user_id), updated_at = now();
  END IF;
  RETURN p_id;
END;
$function$;
REVOKE ALL ON FUNCTION public."record_save"(p_model_id uuid, p_id uuid, p_data jsonb, p_created_by uuid, p_expected_version integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."record_save"(p_model_id uuid, p_id uuid, p_data jsonb, p_created_by uuid, p_expected_version integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.record_save_workflow(p_model_id uuid, p_id uuid, p_data jsonb, p_created_by uuid, p_expected_version integer, p_depth integer, p_origin_run uuid, p_parent_job uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_id uuid;
BEGIN
  PERFORM set_config('wassell.workflow_depth',      p_depth::text,                  true);
  PERFORM set_config('wassell.workflow_origin_run', COALESCE(p_origin_run::text,''), true);
  PERFORM set_config('wassell.workflow_parent_job', COALESCE(p_parent_job::text,''), true);
  v_id := public.record_save(p_model_id, p_id, p_data, p_created_by, p_expected_version);
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."record_save_workflow"(p_model_id uuid, p_id uuid, p_data jsonb, p_created_by uuid, p_expected_version integer, p_depth integer, p_origin_run uuid, p_parent_job uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."record_save_workflow"(p_model_id uuid, p_id uuid, p_data jsonb, p_created_by uuid, p_expected_version integer, p_depth integer, p_origin_run uuid, p_parent_job uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.record_search(p_model_id uuid, p_filters jsonb DEFAULT '{}'::jsonb, p_cursor jsonb DEFAULT NULL::jsonb, p_limit integer DEFAULT 50, p_search_text text DEFAULT NULL::text)
 RETURNS TABLE(id uuid, model_id uuid, data jsonb, created_by_user_id uuid, created_at timestamp with time zone, updated_at timestamp with time zone, has_more boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_cursor_created_at timestamptz;
  v_cursor_id         uuid;
  v_limit             int;
BEGIN
  IF p_limit IS NOT NULL AND p_limit < 1 THEN
    RAISE EXCEPTION 'record_search: p_limit must be >= 1, got %', p_limit
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  v_limit := LEAST(COALESCE(p_limit, 50), 500);

  IF p_cursor IS NOT NULL THEN
    IF jsonb_typeof(p_cursor) <> 'object'
       OR p_cursor->>'created_at' IS NULL
       OR p_cursor->>'id' IS NULL THEN
      RAISE EXCEPTION 'record_search: malformed cursor — expected {created_at, id}, got %', p_cursor
        USING ERRCODE = 'invalid_parameter_value';
    END IF;
    BEGIN
      v_cursor_created_at := (p_cursor->>'created_at')::timestamptz;
      v_cursor_id         := (p_cursor->>'id')::uuid;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'record_search: cursor parse failed — created_at must be ISO timestamptz, id must be uuid'
        USING ERRCODE = 'invalid_parameter_value';
    END;
  END IF;

  RETURN QUERY
  WITH page AS (
    SELECT u.id, u.model_id, u.data, u.created_by_user_id, u.created_at, u.updated_at
    FROM public.unified_records u
    WHERE u.model_id = p_model_id
      AND (p_filters = '{}'::jsonb OR u.data @> p_filters)
      AND (
        p_search_text IS NULL OR p_search_text = ''
        OR u.data::text ILIKE '%' || p_search_text || '%'
      )
      AND (
        v_cursor_created_at IS NULL
        OR (u.created_at, u.id) < (v_cursor_created_at, v_cursor_id)
      )
    ORDER BY u.created_at DESC, u.id DESC
    LIMIT v_limit + 1
  ),
  counted AS (
    SELECT *, COUNT(*) OVER () AS total FROM page
  )
  SELECT
    c.id,
    c.model_id,
    c.data,
    c.created_by_user_id,
    c.created_at,
    c.updated_at,
    (c.total > v_limit) AS has_more
  FROM counted c
  ORDER BY c.created_at DESC, c.id DESC
  LIMIT v_limit;
END;
$function$;
REVOKE ALL ON FUNCTION public."record_search"(p_model_id uuid, p_filters jsonb, p_cursor jsonb, p_limit integer, p_search_text text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.record_search_v2(p_model_id uuid, p_query text, p_lang text DEFAULT 'ar'::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS TABLE(record_id uuid, rank real)
 LANGUAGE sql
 STABLE
AS $function$
  WITH q AS (SELECT public.wassell_search_norm(p_query) AS nq)
  SELECT sd.entity_id,
    GREATEST(
      word_similarity(q.nq, public.wassell_search_norm(sd.text_src)),
      word_similarity(q.nq, public.wassell_search_norm(sd.text_ar)) * (CASE WHEN p_lang='ar' THEN 1.1 ELSE 1.0 END),
      word_similarity(q.nq, public.wassell_search_norm(sd.text_en)) * (CASE WHEN p_lang='en' THEN 1.1 ELSE 1.0 END)
    )::real AS rank
  FROM public.search_documents sd, q
  WHERE sd.resource_kind = 'record'
    AND (p_model_id IS NULL OR sd.model_id = p_model_id)
    AND (q.nq <% public.wassell_search_norm(sd.text_src)
      OR q.nq <% public.wassell_search_norm(sd.text_ar)
      OR q.nq <% public.wassell_search_norm(sd.text_en))
    AND EXISTS (SELECT 1 FROM public.unified_records ur WHERE ur.id = sd.entity_id)
  ORDER BY rank DESC
  LIMIT p_limit OFFSET p_offset;
$function$;
REVOKE ALL ON FUNCTION public."record_search_v2"(p_model_id uuid, p_query text, p_lang text, p_limit integer, p_offset integer) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.record_shared_link_view(p_token text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  link_id uuid;
  fid uuid;
BEGIN
  UPDATE public.shared_links
     SET view_count = view_count + 1,
         last_viewed_at = now()
   WHERE token = p_token
     AND is_active = true
     AND (expires_at IS NULL OR expires_at > now())
  RETURNING id, file_id INTO link_id, fid;
  IF link_id IS NULL THEN RETURN; END IF;
  INSERT INTO public.activity_log
    (category, event_type, summary_ar, summary_en, details, status)
  VALUES (
    'file', 'shared_view',
    'مشاهدة ملف عبر رابط مشاركة',
    'File viewed via share link',
    jsonb_build_object('shared_link_id', link_id, 'file_id', fid, 'token_prefix', left(p_token, 6)),
    'info'
  );
END $function$;
REVOKE ALL ON FUNCTION public."record_shared_link_view"(p_token text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."record_shared_link_view"(p_token text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.record_translation_approve(p_kind text, p_entity uuid, p_path text, p_lang text, p_revision_id uuid, p_expected_generation bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_unit translation_units%ROWTYPE; v_rev translation_revisions%ROWTYPE;
BEGIN
  IF NOT translation_can_approve(auth.uid(), p_kind, p_entity) THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_unit FROM translation_units
  WHERE resource_kind = p_kind AND entity_id = p_entity AND field_path = p_path
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unit_not_found'; END IF;
  IF v_unit.generation <> p_expected_generation THEN
    RAISE EXCEPTION 'source_changed' USING ERRCODE = 'WS409';
  END IF;
  SELECT * INTO v_rev FROM translation_revisions WHERE id = p_revision_id;
  IF NOT FOUND OR v_rev.field_path <> p_path OR v_rev.entity_id <> p_entity
     OR v_rev.lang <> p_lang OR v_rev.generation <> v_unit.generation THEN
    RAISE EXCEPTION 'revision_mismatch' USING ERRCODE = 'WS409';
  END IF;
  UPDATE translation_revisions SET status = 'approved', actor_user_id = auth.uid()
  WHERE id = p_revision_id;
  UPDATE translation_variants SET
    state = 'approved', generation = v_unit.generation,
    display_text = v_rev.translated_text, display_json = v_rev.translated_json,
    active_revision_id = p_revision_id, last_approved_revision_id = p_revision_id
  WHERE resource_kind = p_kind AND entity_id = p_entity AND field_path = p_path AND lang = p_lang;
  INSERT INTO translation_history (resource_kind, entity_id, field_path, lang, reason,
    new_status, revision_id, actor_user_id)
  VALUES (p_kind, p_entity, p_path, p_lang, 'human_approve', 'approved', p_revision_id, auth.uid());
END $function$;
REVOKE ALL ON FUNCTION public."record_translation_approve"(p_kind text, p_entity uuid, p_path text, p_lang text, p_revision_id uuid, p_expected_generation bigint) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."record_translation_approve"(p_kind text, p_entity uuid, p_path text, p_lang text, p_revision_id uuid, p_expected_generation bigint) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.record_translation_human_edit(p_kind text, p_entity uuid, p_path text, p_lang text, p_text text, p_expected_generation bigint)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_unit translation_units%ROWTYPE;
  v_requires boolean; v_can_approve boolean; v_rev uuid;
BEGIN
  IF NOT translation_can_edit(auth.uid(), p_kind, p_entity) THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(btrim(p_text), '') = '' THEN RAISE EXCEPTION 'empty_text'; END IF;
  SELECT * INTO v_unit FROM translation_units
  WHERE resource_kind = p_kind AND entity_id = p_entity AND field_path = p_path FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unit_not_found'; END IF;
  IF v_unit.generation <> p_expected_generation THEN
    RAISE EXCEPTION 'source_changed' USING ERRCODE = 'WS409';
  END IF;

  SELECT COALESCE(require_approval, false) INTO v_requires
  FROM translation_field_policies
  WHERE resource_kind = p_kind AND field_path = split_part(p_path, '[', 1)
    AND scope_id = COALESCE(v_unit.model_id, '00000000-0000-0000-0000-000000000000');
  v_can_approve := translation_can_approve(auth.uid(), p_kind, p_entity);

  INSERT INTO translation_revisions (resource_kind, entity_id, field_path, lang, generation,
    source_rev, source_lang, translated_text, origin, status, actor_user_id)
  VALUES (p_kind, p_entity, p_path, p_lang, v_unit.generation,
    v_unit.source_rev, v_unit.source_lang, btrim(p_text), 'human',
    CASE WHEN COALESCE(v_requires,false) AND NOT v_can_approve THEN 'candidate' ELSE 'approved' END,
    auth.uid())
  RETURNING id INTO v_rev;

  IF NOT (COALESCE(v_requires,false) AND NOT v_can_approve) THEN
    UPDATE translation_variants SET
      state = 'approved', generation = v_unit.generation,
      display_text = btrim(p_text), display_json = NULL,
      active_revision_id = v_rev, last_approved_revision_id = v_rev,
      machine_owned = false
    WHERE resource_kind = p_kind AND entity_id = p_entity AND field_path = p_path AND lang = p_lang;
  END IF;

  INSERT INTO translation_history (resource_kind, entity_id, field_path, lang, reason,
    new_status, revision_id, actor_user_id)
  VALUES (p_kind, p_entity, p_path, p_lang, 'human_edit',
    CASE WHEN COALESCE(v_requires,false) AND NOT v_can_approve THEN 'candidate' ELSE 'approved' END,
    v_rev, auth.uid());
  RETURN v_rev;
END $function$;
REVOKE ALL ON FUNCTION public."record_translation_human_edit"(p_kind text, p_entity uuid, p_path text, p_lang text, p_text text, p_expected_generation bigint) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."record_translation_human_edit"(p_kind text, p_entity uuid, p_path text, p_lang text, p_text text, p_expected_generation bigint) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.record_translation_retranslate(p_kind text, p_entity uuid, p_path text, p_expected_generation bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_gen bigint;
BEGIN
  IF NOT translation_can_edit(auth.uid(), p_kind, p_entity) THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;
  UPDATE translation_units SET generation = generation + 1, dirty = true,
    next_retry_at = now(), updated_at = now()
  WHERE resource_kind = p_kind AND entity_id = p_entity AND field_path = p_path
    AND generation = p_expected_generation
  RETURNING generation INTO v_gen;
  IF NOT FOUND THEN RAISE EXCEPTION 'source_changed' USING ERRCODE = 'WS409'; END IF;
  UPDATE translation_variants SET display_text = NULL, display_json = NULL,
    active_revision_id = NULL, state = 'pending'
  WHERE resource_kind = p_kind AND entity_id = p_entity AND field_path = p_path AND role = 'target'
    AND machine_owned;
  INSERT INTO translation_history (resource_kind, entity_id, field_path, reason, actor_user_id)
  VALUES (p_kind, p_entity, p_path, 'retranslate_requested', auth.uid());
END $function$;
REVOKE ALL ON FUNCTION public."record_translation_retranslate"(p_kind text, p_entity uuid, p_path text, p_expected_generation bigint) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."record_translation_retranslate"(p_kind text, p_entity uuid, p_path text, p_expected_generation bigint) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.record_translation_seed_from_cache(p_model_id uuid)
 RETURNS TABLE(imported integer, rejected integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE v_model_name text; v_imported int := 0; v_eligible int := 0; v_matched int := 0;
BEGIN
  SELECT name INTO v_model_name FROM models WHERE id = p_model_id;
  IF v_model_name IS NULL THEN RETURN QUERY SELECT 0, 0; RETURN; END IF;

  CREATE TEMP TABLE IF NOT EXISTS _seed_matched (
    entity_id uuid, field_path text, src text, treatment text, translated_text text
  ) ON COMMIT DROP;
  DELETE FROM _seed_matched;

  INSERT INTO _seed_matched
  SELECT e.entity_id, e.field_path, e.src, e.treatment, t.translated_text
  FROM (
    SELECT ur.id AS entity_id, p.field_path,
           btrim(ur.data->>p.field_path) AS src, p.treatment
    FROM unified_records ur
    JOIN translation_field_policies p
      ON p.resource_kind = 'record' AND p.scope_id = p_model_id
     AND p.classification_status = 'confirmed' AND p.treatment IN ('translate','transliterate')
     AND p.field_path !~ '\[' AND p.field_path NOT LIKE 'pair:%'
    WHERE ur.model_id = p_model_id
      AND COALESCE(btrim(ur.data->>p.field_path),'') <> ''
      AND (ur.data->>p.field_path) ~ '[؀-ۿ]'
  ) e
  JOIN value_translations t
    ON t.target_lang = 'en'
   AND t.source_hash = encode(digest(e.src, 'sha256'::text), 'hex')
   AND t.model_hint = v_model_name
   AND t.field_hint = e.field_path
   AND ((t.kind = 'name') = (e.treatment = 'transliterate'));

  SELECT count(*) INTO v_matched FROM _seed_matched;
  SELECT count(*) INTO v_eligible
  FROM unified_records ur
  JOIN translation_field_policies p
    ON p.resource_kind='record' AND p.scope_id=p_model_id
   AND p.classification_status='confirmed' AND p.treatment IN ('translate','transliterate')
   AND p.field_path !~ '\[' AND p.field_path NOT LIKE 'pair:%'
  WHERE ur.model_id = p_model_id
    AND COALESCE(btrim(ur.data->>p.field_path),'') <> ''
    AND (ur.data->>p.field_path) ~ '[؀-ۿ]';

  INSERT INTO translation_units (resource_kind, entity_id, field_path, model_id,
    source_lang, detector_version, source_rev, source_excerpt, generation, dirty)
  SELECT 'record', m.entity_id, m.field_path, p_model_id,
    'ar', 'seed-import-v1', encode(digest(m.src,'sha256'::text),'hex'),
    left(m.src, 200), 1, true
  FROM _seed_matched m
  ON CONFLICT (resource_kind, entity_id, field_path) DO NOTHING;

  INSERT INTO translation_variants (resource_kind, entity_id, field_path, lang, role, state)
  SELECT 'record', m.entity_id, m.field_path, l.lang,
    CASE WHEN l.lang = 'ar' THEN 'source' ELSE 'target' END,
    CASE WHEN l.lang = 'ar' THEN 'source' ELSE 'pending' END
  FROM _seed_matched m CROSS JOIN (VALUES ('ar'),('en')) l(lang)
  ON CONFLICT (resource_kind, entity_id, field_path, lang) DO NOTHING;

  WITH revs AS (
    INSERT INTO translation_revisions (resource_kind, entity_id, field_path, lang, generation,
      source_rev, source_lang, source_text, translated_text, origin, status, treatment, provider)
    SELECT 'record', m.entity_id, m.field_path, 'en', u.generation,
      u.source_rev, 'ar', m.src, m.translated_text, 'seed', 'candidate', m.treatment, 'cache:deepseek'
    FROM _seed_matched m
    JOIN translation_units u ON u.resource_kind = 'record'
     AND u.entity_id = m.entity_id AND u.field_path = m.field_path
    WHERE u.source_rev = encode(digest(m.src,'sha256'::text),'hex')
    ON CONFLICT DO NOTHING
    RETURNING 1
  ) SELECT count(*) INTO v_imported FROM revs;

  INSERT INTO translation_history (resource_kind, entity_id, field_path, reason)
  VALUES ('record', p_model_id, 'model:' || v_model_name, 'seed_import');
  RETURN QUERY SELECT v_imported, v_eligible - v_matched;
END $function$;
REVOKE ALL ON FUNCTION public."record_translation_seed_from_cache"(p_model_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."record_translation_seed_from_cache"(p_model_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.record_translation_set_source_lang(p_kind text, p_entity uuid, p_path text, p_lang text, p_expected_generation bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_unit translation_units%ROWTYPE;
BEGIN
  IF NOT translation_can_edit(auth.uid(), p_kind, p_entity) THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;
  IF p_lang NOT IN ('ar','en') THEN RAISE EXCEPTION 'invalid_lang'; END IF;
  SELECT * INTO v_unit FROM translation_units
  WHERE resource_kind = p_kind AND entity_id = p_entity AND field_path = p_path FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unit_not_found'; END IF;
  IF v_unit.generation <> p_expected_generation THEN
    RAISE EXCEPTION 'source_changed' USING ERRCODE = 'WS409';
  END IF;
  UPDATE translation_units SET
    source_lang = p_lang, source_lang_locked = true,
    generation = generation + 1, dirty = true, updated_at = now()
  WHERE resource_kind = p_kind AND entity_id = p_entity AND field_path = p_path;
  UPDATE translation_variants v SET
    role = CASE WHEN v.lang = p_lang THEN 'source' ELSE 'target' END,
    state = CASE WHEN v.lang = p_lang THEN 'source' ELSE 'pending' END,
    display_text = NULL, display_json = NULL, active_revision_id = NULL
  WHERE v.resource_kind = p_kind AND v.entity_id = p_entity AND v.field_path = p_path;
  INSERT INTO translation_history (resource_kind, entity_id, field_path, lang, reason, actor_user_id)
  VALUES (p_kind, p_entity, p_path, p_lang, 'source_lang_set', auth.uid());
END $function$;
REVOKE ALL ON FUNCTION public."record_translation_set_source_lang"(p_kind text, p_entity uuid, p_path text, p_lang text, p_expected_generation bigint) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."record_translation_set_source_lang"(p_kind text, p_entity uuid, p_path text, p_lang text, p_expected_generation bigint) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.record_translation_unapprove(p_kind text, p_entity uuid, p_path text, p_lang text, p_expected_generation bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_unit translation_units%ROWTYPE;
BEGIN
  IF NOT translation_can_approve(auth.uid(), p_kind, p_entity) THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_unit FROM translation_units
  WHERE resource_kind = p_kind AND entity_id = p_entity AND field_path = p_path FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unit_not_found'; END IF;
  IF v_unit.generation <> p_expected_generation THEN
    RAISE EXCEPTION 'source_changed' USING ERRCODE = 'WS409';
  END IF;
  UPDATE translation_variants SET
    state = CASE WHEN active_revision_id IS NULL THEN 'pending' ELSE 'translated' END,
    last_approved_revision_id = NULL, machine_owned = true
  WHERE resource_kind = p_kind AND entity_id = p_entity AND field_path = p_path AND lang = p_lang;
  UPDATE translation_units SET dirty = true WHERE resource_kind = p_kind
    AND entity_id = p_entity AND field_path = p_path;
  INSERT INTO translation_history (resource_kind, entity_id, field_path, lang, reason, actor_user_id)
  VALUES (p_kind, p_entity, p_path, p_lang, 'human_unapprove', auth.uid());
END $function$;
REVOKE ALL ON FUNCTION public."record_translation_unapprove"(p_kind text, p_entity uuid, p_path text, p_lang text, p_expected_generation bigint) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."record_translation_unapprove"(p_kind text, p_entity uuid, p_path text, p_lang text, p_expected_generation bigint) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.record_twin_fill(p_record_id uuid, p_source_path text, p_target_path text, p_value text, p_expected_source_rev text, p_expected_target_value text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE v_rec records%ROWTYPE; v_cur_src text; v_cur_tgt text;
BEGIN
  SELECT * INTO v_rec FROM records WHERE id = p_record_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  -- JS-.trim() parity: strip the full \s class at both ends, not just spaces.
  v_cur_src := regexp_replace(regexp_replace(COALESCE(v_rec.data->>p_source_path, ''), '^\s+', ''), '\s+$', '');
  v_cur_tgt := regexp_replace(regexp_replace(COALESCE(v_rec.data->>p_target_path, ''), '^\s+', ''), '\s+$', '');
  -- CAS 1: source unchanged since the translation was produced.
  IF encode(digest(v_cur_src, 'sha256'::text), 'hex') IS DISTINCT FROM p_expected_source_rev THEN
    RETURN false;
  END IF;
  -- CAS 2: target still machine-writable (empty or exactly the previous
  -- machine text). A human edit in the window wins; the fill is discarded.
  IF v_cur_tgt <> '' AND v_cur_tgt IS DISTINCT FROM regexp_replace(regexp_replace(COALESCE(p_expected_target_value,''), '^\s+', ''), '\s+$', '') THEN
    RETURN false;
  END IF;
  PERFORM set_config('wassell.system_write', 'twin_fill', true);   -- txn-local
  UPDATE records SET data = jsonb_set(data, ARRAY[p_target_path], to_jsonb(p_value), true)
  WHERE id = p_record_id;
  PERFORM set_config('wassell.system_write', '', true);
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION public."record_twin_fill"(p_record_id uuid, p_source_path text, p_target_path text, p_value text, p_expected_source_rev text, p_expected_target_value text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."record_twin_fill"(p_record_id uuid, p_source_path text, p_target_path text, p_value text, p_expected_source_rev text, p_expected_target_value text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.records_block_frozen_writes()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_frozen boolean;
  v_name   text;
BEGIN
  SELECT is_hardcoded, name INTO v_frozen, v_name FROM models WHERE id = NEW.model_id;
  IF v_frozen THEN
    RAISE EXCEPTION 'model "%" is frozen — write via record_save() RPC, not records table directly', v_name
      USING HINT = 'Frozen models live in their own table. The dispatcher RPC handles routing.';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."records_block_frozen_writes"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.records_bulk_save(p_model_id uuid, p_rows jsonb, p_created_by uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_elem     jsonb;
  v_id       uuid;
  v_inserted int   := 0;
  v_errors   jsonb := '[]'::jsonb;
BEGIN
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'records_bulk_save: p_rows must be a JSON array (got %)',
      COALESCE(jsonb_typeof(p_rows), 'null');
  END IF;

  FOR v_elem IN SELECT jsonb_array_elements(p_rows) LOOP
    BEGIN
      v_id := COALESCE(NULLIF(v_elem->>'id', '')::uuid, gen_random_uuid());
      PERFORM public.record_save(
        p_model_id,
        v_id,
        COALESCE(v_elem->'data', '{}'::jsonb),
        COALESCE(NULLIF(v_elem->>'created_by', '')::uuid, p_created_by),
        NULL
      );
      v_inserted := v_inserted + 1;
    EXCEPTION WHEN OTHERS THEN
      v_errors := v_errors || jsonb_build_object('id', v_elem->>'id', 'error', SQLERRM);
    END;
  END LOOP;

  RETURN jsonb_build_object('inserted', v_inserted, 'errors', v_errors);
END;
$function$;
REVOKE ALL ON FUNCTION public."records_bulk_save"(p_model_id uuid, p_rows jsonb, p_created_by uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."records_bulk_save"(p_model_id uuid, p_rows jsonb, p_created_by uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.records_bump_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF OLD.version = NEW.version THEN
    NEW.version := OLD.version + 1;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."records_bump_version"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.records_enforce_our_projects_public()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM public.models m WHERE m.id = NEW.model_id AND m.name = 'all_projects') THEN
    NEW.data := jsonb_set(
      COALESCE(NEW.data, '{}'::jsonb),
      '{is_public}',
      to_jsonb(public.wassell_project_in_our_projects(NEW.id))
    );
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."records_enforce_our_projects_public"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."records_enforce_our_projects_public"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.records_enqueue_listing_mirror()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_enabled boolean;
BEGIN
  IF NEW.model_id IS DISTINCT FROM public._listing_mirror_model_id() THEN
    RETURN NULL;
  END IF;

  -- Only Aqar listings use this mirror path (Aqar CDN). Skip other portals.
  IF COALESCE(NEW.data->>'source', 'aqar') <> 'aqar' THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.data->'image_urls' IS NOT DISTINCT FROM OLD.data->'image_urls' THEN
    RETURN NULL;
  END IF;

  SELECT s.is_enabled INTO v_enabled FROM public.listing_mirror_settings s WHERE s.id;
  IF NOT COALESCE(v_enabled, false) THEN
    RETURN NULL;
  END IF;

  PERFORM public.listing_mirror_enqueue(
    NEW.id,
    CASE WHEN TG_OP = 'INSERT' THEN 'scan-insert' ELSE 'scan-update' END);
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public."records_enqueue_listing_mirror"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."records_enqueue_listing_mirror"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.records_stamp_visit_rating_token()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF (NEW.data->>'rating_token') IS NULL
     AND NEW.model_id = (SELECT id FROM public.models WHERE name='visits' LIMIT 1) THEN
    -- gen_random_uuid() lives in pg_catalog (always resolvable, unlike
    -- pgcrypto's gen_random_bytes which sits in the extensions schema and is
    -- NOT on record_save's restricted search_path).
    NEW.data := NEW.data || jsonb_build_object('rating_token', replace(gen_random_uuid()::text,'-',''));
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."records_stamp_visit_rating_token"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.refresh_frozen_model_artifacts(p_model_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_model record;
  v_table text;
BEGIN
  SELECT id, name, is_hardcoded INTO v_model FROM models WHERE id = p_model_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'refresh_frozen_model_artifacts: model % not found', p_model_id;
  END IF;
  IF NOT v_model.is_hardcoded THEN
    RAISE EXCEPTION 'refresh_frozen_model_artifacts: model "%" is not frozen (is_hardcoded=false) — nothing to refresh', v_model.name;
  END IF;
  v_table := public.freeze_safe_ident(v_model.name);

  PERFORM pg_advisory_xact_lock(hashtext('rebuild_unified_records'));

  EXECUTE 'DROP VIEW IF EXISTS public.unified_records';
  PERFORM public.regenerate_frozen_model_artifacts(p_model_id);
  PERFORM public.rebuild_unified_records();

  RETURN jsonb_build_object(
    'model_id',     p_model_id,
    'table_name',   v_table,
    'view_name',    v_table || '_v',
    'refreshed_at', now(),
    'success',      true
  );
END;
$function$;
REVOKE ALL ON FUNCTION public."refresh_frozen_model_artifacts"(p_model_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."refresh_frozen_model_artifacts"(p_model_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.refresh_model_translation_policies(p_model_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_model record;
  v_excluded boolean;
BEGIN
  SELECT id, name, schema INTO v_model FROM models WHERE id = p_model_id;
  IF NOT FOUND THEN
    DELETE FROM translation_field_policies WHERE resource_kind = 'record' AND scope_id = p_model_id;
    RETURN;
  END IF;

  v_excluded := v_model.name IN (
    'chats','ai_chats','copywriter_chats','matching_chats','image_chats',
    'market_listings',
    'real_estate_offices',
    'prompt_snippets','design_templates','image_presets',
    'decks','data_migration',
    'regions','cities','districts','countries',
    'marketing_operations','site_settings'
  );

  WITH fields AS (
    SELECT f->>'name' AS slug, f->>'type' AS ftype,
           f->>'translate_policy' AS explicit_policy
    FROM jsonb_array_elements(v_model.schema->'sections') s,
         jsonb_array_elements(s->'fields') f
    WHERE COALESCE(f->>'name','') <> ''
  ),
  proposed AS (
    SELECT
      slug AS field_path, ftype,
      CASE
        WHEN v_excluded OR explicit_policy = 'skip' THEN 'skip'
        WHEN explicit_policy = 'transliterate' THEN 'transliterate'
        WHEN explicit_policy = 'copy' THEN 'copy'
        WHEN explicit_policy = 'auto' THEN
          CASE WHEN ftype = 'text' AND slug ~ '(^|_)(name|title)' THEN 'transliterate' ELSE 'translate' END
        WHEN ftype NOT IN ('text','textarea','notes','table') THEN 'skip'
        WHEN slug ~ '_(ar|en)$' THEN 'skip'
        WHEN slug ~ '(^|_)(id|url|slug|token|hash|key|code|number|source_)' AND slug !~ 'name' THEN 'skip'
        WHEN ftype = 'text' AND slug ~ '(^|_)(name|title|block|model)($|_)' THEN 'transliterate'
        ELSE 'translate'
      END AS treatment,
      CASE
        WHEN v_model.name IN ('clients','contacts','visits','appointments') AND slug ~ 'name' THEN 'pii'
        WHEN slug ~ 'client_name' THEN 'pii'
        WHEN v_model.name IN ('financing','offer_prices','reservations','ownership_transfer') THEN 'financial'
        WHEN v_model.name = 'phone_calls' AND slug IN ('transcription_text','ai_summary') THEN 'restricted'
        WHEN slug ~ '(internal|coaching|commission|objection|rep_note|manager_summary|improvement)' THEN 'internal'
        ELSE 'normal'
      END AS sensitivity
    FROM fields
  )
  INSERT INTO translation_field_policies AS tfp
    (resource_kind, scope_id, field_path, ftype, semantic_class, treatment, sensitivity,
     external_provider_allowed, redaction_required, provider_route, tm_reuse,
     require_approval, public_publishable, classification_status)
  SELECT
    'record', v_model.id, field_path, ftype,
    CASE WHEN treatment = 'transliterate' THEN 'name' ELSE 'prose' END,
    treatment, sensitivity,
    true, false,
    CASE WHEN treatment = 'skip' THEN 'none' ELSE 'deepseek' END,
    CASE WHEN sensitivity IN ('pii','financial','restricted') THEN 'service_only'
         WHEN treatment = 'transliterate' THEN 'org'
         ELSE 'org' END,
    false, false, 'proposed'
  FROM proposed
  ON CONFLICT (resource_kind, scope_id, field_path) DO UPDATE SET
    ftype = EXCLUDED.ftype,
    updated_at = now()
  ;

  DELETE FROM translation_field_policies tfp
  WHERE tfp.resource_kind = 'record' AND tfp.scope_id = v_model.id
    AND tfp.field_path !~ '\['
    AND split_part(tfp.field_path, '[', 1) NOT IN (
      SELECT f->>'name'
      FROM jsonb_array_elements(v_model.schema->'sections') s,
           jsonb_array_elements(s->'fields') f
    )
    AND tfp.field_path NOT LIKE 'pair:%';
END $function$;
REVOKE ALL ON FUNCTION public."refresh_model_translation_policies"(p_model_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."refresh_model_translation_policies"(p_model_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.rega_lookup_job_claim_next(p_worker_id text)
 RETURNS TABLE(job_id uuid, listing_record_id uuid, user_id uuid, attempts integer)
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  UPDATE public.rega_lookup_jobs
     SET status='running', worker_id=p_worker_id, started_at=now(),
         attempts=rega_lookup_jobs.attempts + 1
   WHERE id = (SELECT id FROM public.rega_lookup_jobs WHERE status='queued'
               ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1)
   RETURNING id, listing_record_id, user_id, attempts;
$function$;
REVOKE ALL ON FUNCTION public."rega_lookup_job_claim_next"(p_worker_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."rega_lookup_job_claim_next"(p_worker_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.rega_lookup_job_complete(p_job_id uuid, p_result jsonb DEFAULT NULL::jsonb)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  WITH updated AS (
    UPDATE public.rega_lookup_jobs
       SET status='done', finished_at=now(), result=p_result, error_message=NULL
     WHERE id=p_job_id AND status='running' RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM updated);
$function$;
REVOKE ALL ON FUNCTION public."rega_lookup_job_complete"(p_job_id uuid, p_result jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."rega_lookup_job_complete"(p_job_id uuid, p_result jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.rega_lookup_job_enqueue(p_listing_record_id uuid, p_user_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.rega_lookup_jobs (listing_record_id, user_id)
  VALUES (p_listing_record_id, p_user_id)
  ON CONFLICT (listing_record_id) WHERE status IN ('queued','running') DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM public.rega_lookup_jobs
     WHERE listing_record_id = p_listing_record_id AND status IN ('queued','running')
     ORDER BY created_at DESC LIMIT 1;
  END IF;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."rega_lookup_job_enqueue"(p_listing_record_id uuid, p_user_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."rega_lookup_job_enqueue"(p_listing_record_id uuid, p_user_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.rega_lookup_job_fail(p_job_id uuid, p_error text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  WITH updated AS (
    UPDATE public.rega_lookup_jobs
       SET status='failed', finished_at=now(), error_message=p_error
     WHERE id=p_job_id AND status='running' RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM updated);
$function$;
REVOKE ALL ON FUNCTION public."rega_lookup_job_fail"(p_job_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."rega_lookup_job_fail"(p_job_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.rega_lookup_jobs_watchdog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_count int := 0;
  v_msg   text := 'تعذّر جلب رقم المعلن — لم يكمل العامل خلال 10 دقائق. حاول مرة أخرى.';
BEGIN
  CREATE TEMP TABLE _stale_rega ON COMMIT DROP AS
    SELECT id, listing_record_id FROM public.rega_lookup_jobs
     WHERE status='running' AND started_at < now() - interval '10 minutes';
  UPDATE public.rega_lookup_jobs j SET status='failed', finished_at=now(), error_message=v_msg
    FROM _stale_rega s WHERE j.id = s.id;
  UPDATE public.records r
     SET data = r.data || jsonb_build_object('rega_lookup_status','failed','rega_lookup_error',v_msg),
         updated_at = now()
    FROM _stale_rega s WHERE r.id = s.listing_record_id
     AND COALESCE(r.data->>'rega_lookup_status','') = 'running';
  SELECT COUNT(*) INTO v_count FROM _stale_rega;
  RETURN v_count;
END $function$;
REVOKE ALL ON FUNCTION public."rega_lookup_jobs_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."rega_lookup_jobs_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.rega_upsert_advertiser(p_name text, p_phone text, p_agent text, p_fal text, p_unified text, p_broker_type text, p_created_by uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_model uuid := 'a1b2c3d4-e5f6-4a7b-8c9d-000000000001';
  v_id uuid;
  v_patch jsonb;
  v_creator uuid;
BEGIN
  IF p_phone IS NULL OR p_phone = '' THEN RETURN NULL; END IF;
  -- Resolve a valid public.users.id (accept a users.id OR the caller's auth uid).
  -- NULL when unknown — an auth-uid p_created_by would violate the created_by FK
  -- and silently kill the INSERT (new-advertiser) path.
  SELECT id INTO v_creator FROM public.users WHERE id = p_created_by OR auth_uid = p_created_by LIMIT 1;
  v_patch := jsonb_strip_nulls(jsonb_build_object(
    'name', p_name, 'agent_name', p_agent, 'fal_license', p_fal,
    'unified_number', p_unified, 'broker_type', p_broker_type, 'source', 'rega', 'last_seen', now()));
  SELECT id INTO v_id FROM public.records WHERE model_id = v_model AND data->>'phone' = p_phone LIMIT 1;
  IF v_id IS NOT NULL THEN
    UPDATE public.records SET data = data || v_patch, updated_at = now() WHERE id = v_id; RETURN v_id;
  END IF;
  BEGIN
    v_id := gen_random_uuid();
    INSERT INTO public.records (id, model_id, data, created_by_user_id)
    VALUES (v_id, v_model, v_patch || jsonb_build_object('phone', p_phone, 'first_seen', now()), v_creator);
    RETURN v_id;
  EXCEPTION WHEN unique_violation THEN
    SELECT id INTO v_id FROM public.records WHERE model_id = v_model AND data->>'phone' = p_phone LIMIT 1;
    UPDATE public.records SET data = data || v_patch, updated_at = now() WHERE id = v_id; RETURN v_id;
  END;
END $function$;
REVOKE ALL ON FUNCTION public."rega_upsert_advertiser"(p_name text, p_phone text, p_agent text, p_fal text, p_unified text, p_broker_type text, p_created_by uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."rega_upsert_advertiser"(p_name text, p_phone text, p_agent text, p_fal text, p_unified text, p_broker_type text, p_created_by uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.regenerate_all_model_views()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_count integer := 0; v_id uuid;
BEGIN
  FOR v_id IN SELECT id FROM public.models LOOP
    PERFORM public.regenerate_model_view(v_id);
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$function$;
REVOKE ALL ON FUNCTION public."regenerate_all_model_views"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."regenerate_all_model_views"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.regenerate_frozen_model_artifacts(p_model_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_model record; v_table text; v_view_name text; v_field jsonb;
  v_fname text; v_ftype text; v_is_multi boolean;
  v_view_arr text[] := '{}'; v_data_arr text[] := '{}';
  v_view_data_expr text; v_data_json text;
BEGIN
  SELECT * INTO v_model FROM models WHERE id = p_model_id;
  IF NOT FOUND OR NOT v_model.is_hardcoded THEN RETURN; END IF;
  v_table := public.freeze_safe_ident(v_model.name);
  v_view_name := v_table || '_v';

  EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS version int NOT NULL DEFAULT 1', v_table);
  EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS custom_data jsonb NOT NULL DEFAULT ''{}''::jsonb', v_table);
  EXECUTE format('DROP TRIGGER IF EXISTS bump_version_trigger ON public.%I', v_table);
  EXECUTE format('CREATE TRIGGER bump_version_trigger BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.frozen_bump_version()', v_table);

  FOR v_field IN
    SELECT field FROM jsonb_array_elements(v_model.schema->'sections') AS sec(value),
         LATERAL jsonb_array_elements(sec.value->'fields') AS field
  LOOP
    v_fname := v_field->>'name'; v_ftype := v_field->>'type';
    v_is_multi := COALESCE((v_field->>'is_multi')::boolean, false);
    IF v_fname IS NULL OR v_fname = '' THEN CONTINUE; END IF;
    IF public.freeze_is_virtual(v_ftype) THEN CONTINUE; END IF;
    IF COALESCE(v_field->>'storage','column') = 'overflow' THEN CONTINUE; END IF;

    IF v_ftype = 'range' THEN
      v_view_arr := array_append(v_view_arr, format('%L, jsonb_build_object(''min'', t.%I, ''max'', t.%I)', v_fname, v_fname||'_min', v_fname||'_max'));
      v_data_arr := array_append(v_data_arr, format('%L, jsonb_build_object(''min'', %I, ''max'', %I)', v_fname, v_fname||'_min', v_fname||'_max'));
    ELSIF v_ftype = 'multiselect' THEN
      v_view_arr := array_append(v_view_arr, format('%L, COALESCE((SELECT jsonb_agg(value ORDER BY value) FROM public.%I WHERE record_id = t.id), ''[]''::jsonb)', v_fname, v_table||'__'||v_fname));
    ELSIF v_ftype = 'lookup' AND v_is_multi THEN
      v_view_arr := array_append(v_view_arr, format('%L, COALESCE((SELECT jsonb_agg(target_record_id ORDER BY target_record_id) FROM public.%I WHERE record_id = t.id), ''[]''::jsonb)', v_fname, v_table||'__'||v_fname));
    ELSIF v_ftype = 'table' THEN
      v_view_arr := array_append(v_view_arr, format('%L, COALESCE((SELECT jsonb_agg(to_jsonb(s) - ''id'' - ''record_id'' - ''row_index'' ORDER BY row_index) FROM public.%I s WHERE record_id = t.id), ''[]''::jsonb)', v_fname, v_table||'__'||v_fname));
    ELSIF v_ftype = 'location' THEN
      v_view_arr := array_append(v_view_arr, format('%L, public.try_jsonb(t.%I)', v_fname, v_fname));
      v_data_arr := array_append(v_data_arr, format('%L, %I::text', v_fname, v_fname));
    ELSE
      v_view_arr := array_append(v_view_arr, format('%L, t.%I', v_fname, v_fname));
      v_data_arr := array_append(v_data_arr, format('%L, %I::text', v_fname, v_fname));
    END IF;
  END LOOP;

  IF array_length(v_view_arr,1) IS NULL THEN
    v_view_data_expr := 'COALESCE(t.custom_data, ''{}''::jsonb)';
  ELSE
    v_view_data_expr := '(jsonb_strip_nulls(' || public._freeze_chunk_jbo(v_view_arr) || ') || COALESCE(t.custom_data, ''{}''::jsonb))';
  END IF;

  IF array_length(v_data_arr,1) IS NULL THEN
    v_data_json := 'COALESCE(custom_data, ''{}''::jsonb)';
  ELSE
    v_data_json := '(' || public._freeze_chunk_jbo(v_data_arr) || ' || COALESCE(custom_data, ''{}''::jsonb))';
  END IF;

  EXECUTE format('DROP VIEW IF EXISTS public.%I', v_view_name);
  EXECUTE format(
    'CREATE VIEW public.%I WITH (security_invoker = true) AS SELECT t.id, %L::uuid AS model_id, %s AS data, t.created_by_user_id, t.created_at, t.updated_at, t.version FROM public.%I t',
    v_view_name, p_model_id, v_view_data_expr, v_table);
  EXECUTE format('GRANT SELECT ON public.%I TO authenticated, anon, service_role', v_view_name);

  EXECUTE format('DROP POLICY IF EXISTS "frozen_view"   ON public.%I', v_table);
  EXECUTE format('DROP POLICY IF EXISTS "frozen_insert" ON public.%I', v_table);
  EXECUTE format('DROP POLICY IF EXISTS "frozen_update" ON public.%I', v_table);
  EXECUTE format('DROP POLICY IF EXISTS "frozen_delete" ON public.%I', v_table);
  EXECUTE format($pol$CREATE POLICY "frozen_view" ON public.%I FOR SELECT TO authenticated USING (public.wassell_can_view_jsonb((SELECT auth.uid()), %L::uuid, id, created_by_user_id, %s))$pol$, v_table, p_model_id, v_data_json);
  EXECUTE format($pol$CREATE POLICY "frozen_insert" ON public.%I FOR INSERT TO authenticated WITH CHECK (public.wassell_user_has_action((SELECT auth.uid()), %L::uuid, 'create'))$pol$, v_table, p_model_id);
  EXECUTE format($pol$CREATE POLICY "frozen_update" ON public.%I FOR UPDATE TO authenticated USING (public.wassell_can_edit_jsonb((SELECT auth.uid()), %L::uuid, id, created_by_user_id, %s)) WITH CHECK (public.wassell_can_edit_jsonb((SELECT auth.uid()), %L::uuid, id, created_by_user_id, %s))$pol$, v_table, p_model_id, v_data_json, p_model_id, v_data_json);
  EXECUTE format($pol$CREATE POLICY "frozen_delete" ON public.%I FOR DELETE TO authenticated USING (public.wassell_can_edit_jsonb((SELECT auth.uid()), %L::uuid, id, created_by_user_id, %s) AND public.wassell_user_has_action((SELECT auth.uid()), %L::uuid, 'delete'))$pol$, v_table, p_model_id, v_data_json, p_model_id);
END;
$function$;
REVOKE ALL ON FUNCTION public."regenerate_frozen_model_artifacts"(p_model_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."regenerate_frozen_model_artifacts"(p_model_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.regenerate_model_view(p_model_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_model       record;
  v_view_name   text;
  v_field       jsonb;
  v_fname       text;
  v_ftype       text;
  v_parts       text[] := ARRAY['id', 'created_at', 'updated_at', 'model_id'];
  v_sql         text;
BEGIN
  SELECT id, name, schema, is_hardcoded INTO v_model FROM public.models WHERE id = p_model_id;
  IF NOT FOUND THEN RETURN; END IF;
  -- Frozen models have their own <name>_v JSONB-shape view; skip the
  -- legacy records-based v_<name>.
  IF v_model.is_hardcoded THEN RETURN; END IF;
  v_view_name := 'v_' || v_model.name;
  FOR v_field IN
    SELECT field
    FROM jsonb_array_elements(v_model.schema->'sections') AS sec(value),
         LATERAL jsonb_array_elements(sec.value->'fields') AS field
  LOOP
    v_fname := v_field->>'name';
    v_ftype := v_field->>'type';
    IF v_fname IS NULL OR v_fname = '' THEN CONTINUE; END IF;
    IF v_ftype = 'range' THEN
      v_parts := v_parts || format('public.try_numeric(data->%L->>''min'') AS %I', v_fname, v_fname || '_min');
      v_parts := v_parts || format('public.try_numeric(data->%L->>''max'') AS %I', v_fname, v_fname || '_max');
    ELSIF v_ftype IN ('number', 'currency', 'formula') THEN
      v_parts := v_parts || format('public.try_numeric(data->>%L) AS %I', v_fname, v_fname);
    ELSIF v_ftype IN ('date', 'datetime') THEN
      v_parts := v_parts || format('public.try_timestamptz(data->>%L) AS %I', v_fname, v_fname);
    ELSIF v_ftype = 'checkbox' THEN
      v_parts := v_parts || format('public.try_boolean(data->>%L) AS %I', v_fname, v_fname);
    ELSIF v_ftype IN ('multiselect', 'table', 'notes') THEN
      v_parts := v_parts || format('(data->%L) AS %I', v_fname, v_fname);
    ELSE
      v_parts := v_parts || format('(data->>%L) AS %I', v_fname, v_fname);
    END IF;
  END LOOP;
  -- DROP first because CREATE OR REPLACE VIEW only allows ADDING columns
  -- at the end. When a model's schema changes (a field is renamed,
  -- removed, or its type changes the column-list shape), the new view
  -- has a different column list and the replace fails with
  -- `cannot drop columns from view`.
  v_sql := format(
    'DROP VIEW IF EXISTS public.%I; CREATE VIEW public.%I WITH (security_invoker = true) AS SELECT %s FROM public.records WHERE model_id = %L',
    v_view_name, v_view_name, array_to_string(v_parts, ', '), v_model.id
  );
  EXECUTE v_sql;
  EXECUTE format('GRANT SELECT ON public.%I TO authenticated, anon, service_role', v_view_name);
END;
$function$;
REVOKE ALL ON FUNCTION public."regenerate_model_view"(p_model_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."regenerate_model_view"(p_model_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$;
REVOKE ALL ON FUNCTION public."rls_auto_enable"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."rls_auto_enable"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.sales_agent_find_places(p_query text, p_city_prefix text DEFAULT 'RUH'::text, p_limit integer DEFAULT 8)
 RETURNS TABLE(id uuid, name_ar text, name_en text, element_type text, geom_kind text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH q AS (
    SELECT regexp_replace(public.wassell_search_norm(
             regexp_replace(btrim(coalesce(p_query, '')), '^(طريق|شارع|حي|محطة مترو|محطه مترو|محطة|محطه|مول|مجمع|جامعة|جامعه|مستشفى|مستشفي)\s+', '')
           ), '\mاب[وي]\M', 'اب', 'g') AS n,
           regexp_replace(public.wassell_search_norm(btrim(coalesce(p_query, ''))), '\mاب[وي]\M', 'اب', 'g') AS full_n
  ), cand AS (
    SELECT e.id, e.name_ar, e.name_en, e.element_type, e.geom_kind,
           regexp_replace(public.wassell_search_norm(e.name_ar), '\mاب[وي]\M', 'اب', 'g') AS en_ar,
           lower(coalesce(e.name_en, '')) AS en_en
      FROM public.geo_elements e
     WHERE e.is_active
       AND coalesce(e.is_searchable, true)
       AND e.geom IS NOT NULL
       AND e.external_id LIKE p_city_prefix || '%'
  )
  SELECT c.id, c.name_ar, c.name_en, c.element_type, c.geom_kind
    FROM cand c, q
   WHERE length(q.n) >= 2
     AND (c.en_ar = q.n OR c.en_ar = q.full_n
          OR c.en_ar LIKE '%' || q.n || '%'
          OR (length(c.en_ar) >= 4 AND q.full_n LIKE '%' || c.en_ar || '%')
          OR (c.en_en <> '' AND c.en_en LIKE '%' || lower(btrim(p_query)) || '%'))
   ORDER BY
            CASE WHEN q.full_n LIKE 'جامع%' AND c.element_type = 'universities' THEN 0
                 WHEN q.full_n LIKE 'مستشف%' AND c.element_type = 'hospitals' THEN 0
                 WHEN (q.full_n LIKE 'مول%' OR q.full_n LIKE 'مجمع%') AND c.element_type = 'malls' THEN 0
                 WHEN q.full_n LIKE 'محط%' AND c.element_type = 'metro_stations' THEN 0
                 WHEN (q.full_n LIKE 'طريق%' OR q.full_n LIKE 'شارع%') AND c.element_type IN ('roads_major', 'ring_roads') THEN 0
                 ELSE 1 END,
            (c.en_ar = q.n OR c.en_ar = q.full_n) DESC,
            (c.element_type IN ('roads_major', 'ring_roads') AND q.full_n LIKE '%طريق%') DESC,
            abs(length(c.en_ar) - length(q.n)),
            (c.geom_kind = 'point')
   LIMIT greatest(1, least(coalesce(p_limit, 8), 30));
$function$;
REVOKE ALL ON FUNCTION public."sales_agent_find_places"(p_query text, p_city_prefix text, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."sales_agent_find_places"(p_query text, p_city_prefix text, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.sales_agent_geo_match(p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_key uuid := gen_random_uuid();
  v_compiled jsonb;
  v_ids uuid[];
BEGIN
  v_compiled := public.wassell_compile_geo_items(v_key, p_items);
  -- Our projects only — the 96 the agent can offer (2026-10-05).
  SELECT coalesce(array_agg(m.record_id), '{}'::uuid[]) INTO v_ids
    FROM public.wassell_geo_match_our_projects(v_key) m;
  DELETE FROM public.client_pref_geometry WHERE client_id = v_key;
  RETURN jsonb_build_object(
    'ids', to_jsonb(v_ids),
    'includes', coalesce(v_compiled->'includes', '0'::jsonb),
    'excludes', coalesce(v_compiled->'excludes', '0'::jsonb),
    'needs_review', coalesce(v_compiled->'needs_review', '0'::jsonb)
  );
END;
$function$;
REVOKE ALL ON FUNCTION public."sales_agent_geo_match"(p_items jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."sales_agent_geo_match"(p_items jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.sales_agent_project_distances(p_project_ids uuid[], p_element_ids uuid[] DEFAULT NULL::uuid[], p_element_types text[] DEFAULT NULL::text[], p_city_prefix text DEFAULT 'RUH'::text)
 RETURNS TABLE(project_id uuid, km numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH p AS (
    SELECT r.id,
           ST_SetSRID(ST_MakePoint((r.data->>'longitude')::float8, (r.data->>'latitude')::float8), 4326)::geography AS g
      FROM public.records r
     WHERE r.id = ANY(p_project_ids)
       AND r.data->>'latitude' ~ '^-?[0-9]+(\.[0-9]+)?$'
       AND r.data->>'longitude' ~ '^-?[0-9]+(\.[0-9]+)?$'
  ), e AS (
    SELECT el.geom::geography AS gg
      FROM public.geo_elements el
     WHERE el.is_active AND el.geom IS NOT NULL
       AND ((p_element_ids IS NOT NULL AND el.id = ANY(p_element_ids))
         OR (p_element_types IS NOT NULL AND el.element_type = ANY(p_element_types)
             AND el.external_id LIKE p_city_prefix || '%'))
  )
  SELECT p.id, round((min(ST_Distance(p.g, e.gg)) / 1000.0)::numeric, 2)
    FROM p CROSS JOIN e
   GROUP BY p.id;
$function$;
REVOKE ALL ON FUNCTION public."sales_agent_project_distances"(p_project_ids uuid[], p_element_ids uuid[], p_element_types text[], p_city_prefix text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."sales_agent_project_distances"(p_project_ids uuid[], p_element_ids uuid[], p_element_types text[], p_city_prefix text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.sales_agent_side_of_road(p_points jsonb, p_road_ids uuid[])
 RETURNS TABLE(point_id text, north boolean, east boolean, main_side text, km numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH road AS (
    SELECT ST_LineMerge(ST_Union(el.geom)) AS g
      FROM public.geo_elements el
     WHERE el.id = ANY(p_road_ids) AND el.geom IS NOT NULL
  ), pts AS (
    SELECT x->>'id' AS id,
           ST_SetSRID(ST_MakePoint((x->>'lng')::float8, (x->>'lat')::float8), 4326) AS g
      FROM jsonb_array_elements(coalesce(p_points, '[]'::jsonb)) x
     WHERE x->>'lat' ~ '^-?[0-9]+(\.[0-9]+)?$' AND x->>'lng' ~ '^-?[0-9]+(\.[0-9]+)?$'
  )
  SELECT p.id,
         public.wassell_geo_dir_match(r.g, p.g, 'north'),
         public.wassell_geo_dir_match(r.g, p.g, 'east'),
         CASE WHEN abs(ST_Y(p.g) - ST_Y(ST_ClosestPoint(r.g, p.g)))
                   >= abs(ST_X(p.g) - ST_X(ST_ClosestPoint(r.g, p.g))) * cos(radians(ST_Y(p.g)))
              THEN CASE WHEN ST_Y(p.g) > ST_Y(ST_ClosestPoint(r.g, p.g)) THEN 'north' ELSE 'south' END
              ELSE CASE WHEN ST_X(p.g) > ST_X(ST_ClosestPoint(r.g, p.g)) THEN 'east' ELSE 'west' END
         END,
         round((ST_Distance(p.g::geography, r.g::geography) / 1000.0)::numeric, 1)
    FROM pts p CROSS JOIN road r
   WHERE r.g IS NOT NULL;
$function$;
REVOKE ALL ON FUNCTION public."sales_agent_side_of_road"(p_points jsonb, p_road_ids uuid[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."sales_agent_side_of_road"(p_points jsonb, p_road_ids uuid[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.sales_campaign_activate(p_agent uuid, p_start date DEFAULT NULL::date, p_dry_run boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_clients  uuid := (SELECT id FROM public.models WHERE name = 'clients' LIMIT 1);
  v_fu       uuid := public._sales_followups_model_id();
  v_appts    uuid := (SELECT id FROM public.models WHERE name = 'appointments' LIMIT 1);
  v_quota    int;
  v_today    date := (now() AT TIME ZONE 'Asia/Riyadh')::date;
  v_start    date;
  v_calltime time;
  r          record;
  v_day      date;
  v_on_day   int := 0;
  v_rank     int := 0;
  v_keep     uuid;
  v_due      text;
  v_days     jsonb := '{}'::jsonb;
  v_created  int := 0;
  v_redated  int := 0;
  v_dupes    int := 0;
  v_reassign int := 0;
  v_n        int;
BEGIN
  IF p_agent IS NULL OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_agent AND is_active) THEN
    RAISE EXCEPTION 'sales_campaign_activate: % is not an active user', p_agent USING ERRCODE = '22023';
  END IF;
  SELECT daily_quota, call_time INTO v_quota, v_calltime FROM public.sales_call_campaign_settings WHERE id = 1;
  v_start := public.sales_campaign_next_workday(COALESCE(p_start, v_today));

  IF NOT p_dry_run AND EXISTS (SELECT 1 FROM public.sales_campaign_leads) THEN
    RAISE EXCEPTION 'sales_campaign_activate: a campaign is already planned (% leads) — clear sales_campaign_leads first',
      (SELECT count(*) FROM public.sales_campaign_leads) USING ERRCODE = '22023';
  END IF;

  v_day := v_start;
  FOR r IN
    WITH open_clients AS (
      SELECT c.id, public.ksa_phone_canon(c.data->>'phone_number') AS canon
        FROM public.records c
       WHERE c.model_id = v_clients
         AND COALESCE(c.data->>'is_retired', 'false') <> 'true'
         AND COALESCE(c.data->>'client_stage', '') NOT IN ('غير مؤهل', 'خاسر', 'مغلق ناجح', 'يريد إيجار')
         -- Clients already in the appointment flow keep their confirmation calls.
         AND NOT EXISTS (
           SELECT 1 FROM public.records a
            WHERE a.model_id = v_appts AND a.data->>'client_id' = c.id::text
              AND COALESCE(a.data->>'appointment_status', '') IN ('scheduled', 'confirmed', 'rescheduled'))
         -- …and any other open call flow (confirmation, no-show, after-visit, offer…).
         AND NOT EXISTS (
           SELECT 1 FROM public.records f
            WHERE f.model_id = v_fu AND public._followup_client_id_of(f.data) = c.id::text
              AND COALESCE(NULLIF(f.data->>'followup_status', ''), 'open') IN ('open', 'in_progress')
              AND COALESCE(f.data->'followup_type'->>0, f.data->>'followup_type')
                  NOT IN ('appointment_booking_call', 'whatsapp_follow_up', 'rating_request'))
    ), last_in AS (
      SELECT public.ksa_phone_canon('+' || split_part(m.chat_wid, '@', 1)) AS canon, max(m.date) AS at
        FROM public.chat_messages m
       WHERE m.flow = 'in' AND m.chat_wid LIKE '%@c.us'
       GROUP BY 1
    )
    SELECT oc.id, li.at AS last_in,
           CASE WHEN li.at IS NULL THEN 'never'
                WHEN li.at > now() - interval '7 days' THEN 'last_7d'
                WHEN li.at > now() - interval '30 days' THEN '8_30d'
                ELSE 'over_30d' END AS warmth
      FROM open_clients oc
      LEFT JOIN last_in li ON li.canon = oc.canon
     ORDER BY li.at DESC NULLS LAST, oc.id
  LOOP
    IF v_on_day >= v_quota THEN
      v_day := public.sales_campaign_next_workday(v_day + 1);
      v_on_day := 0;
    END IF;
    v_on_day := v_on_day + 1;
    v_rank := v_rank + 1;
    v_days := jsonb_set(v_days, ARRAY[v_day::text], to_jsonb(COALESCE((v_days->>v_day::text)::int, 0) + 1));
    IF p_dry_run THEN CONTINUE; END IF;

    v_due := public._iso_utc((v_day + v_calltime) AT TIME ZONE 'Asia/Riyadh');

    -- Keep the newest open booking call, cancel the rest (one call per lead).
    SELECT f.id INTO v_keep
      FROM public.records f
     WHERE f.model_id = v_fu AND public._followup_client_id_of(f.data) = r.id::text
       AND COALESCE(NULLIF(f.data->>'followup_status', ''), 'open') IN ('open', 'in_progress')
       AND COALESCE(f.data->'followup_type'->>0, f.data->>'followup_type') = 'appointment_booking_call'
     ORDER BY f.created_at DESC LIMIT 1;

    UPDATE public.records f
       SET data = f.data || jsonb_build_object(
             'followup_status', 'cancelled', 'cancel_reason', 'campaign_one_call_per_lead',
             'cancelled_at', public._iso_utc(now()), 'cancelled_by_system', true)
     WHERE f.model_id = v_fu AND public._followup_client_id_of(f.data) = r.id::text
       AND f.id IS DISTINCT FROM v_keep
       AND COALESCE(NULLIF(f.data->>'followup_status', ''), 'open') IN ('open', 'in_progress')
       AND COALESCE(f.data->'followup_type'->>0, f.data->>'followup_type') = 'appointment_booking_call';
    GET DIAGNOSTICS v_n = ROW_COUNT; v_dupes := v_dupes + v_n;

    IF v_keep IS NOT NULL THEN
      UPDATE public.records
         SET data = (data - 'fired_at' - 'escalation_reason' - 'priority') || jsonb_build_object(
               'campaign_day', v_day::text, 'scheduled_datetime', v_due,
               'sales_rep', p_agent::text, 'followup_status', 'open')
       WHERE id = v_keep;
      v_redated := v_redated + 1;
    ELSE
      v_keep := gen_random_uuid();
      INSERT INTO public.records (id, model_id, data, created_by_user_id)
      VALUES (v_keep, v_fu, jsonb_build_object(
                'client_id', r.id::text, 'sales_rep', p_agent::text,
                'followup_type', jsonb_build_array('appointment_booking_call'),
                'followup_status', 'open', 'followup_number', 1,
                'scheduled_datetime', v_due, 'campaign_day', v_day::text,
                'creation_source', 'old_lead_campaign'),
              p_agent);
      v_created := v_created + 1;
    END IF;

    -- Every other open task of the lead belongs to the agent too.
    UPDATE public.records f
       SET data = f.data || jsonb_build_object('sales_rep', p_agent::text)
     WHERE f.model_id = v_fu AND public._followup_client_id_of(f.data) = r.id::text
       AND f.id <> v_keep
       AND COALESCE(NULLIF(f.data->>'followup_status', ''), 'open') IN ('open', 'in_progress')
       AND COALESCE(f.data->'sales_rep'->>0, f.data->>'sales_rep', '') <> p_agent::text;
    GET DIAGNOSTICS v_n = ROW_COUNT; v_reassign := v_reassign + v_n;

    INSERT INTO public.sales_campaign_leads (client_id, campaign_day, rank, warmth, last_inbound_at, call_task_id)
    VALUES (r.id, v_day, v_rank, r.warmth, r.last_in, v_keep);
  END LOOP;

  IF NOT p_dry_run THEN
    UPDATE public.sales_call_campaign_settings
       SET enabled = true, agent_user_id = p_agent, start_date = v_start, updated_at = now()
     WHERE id = 1;
    -- New clients (and every task that would default to "nobody") go to the agent.
    UPDATE public.wassell_sales_config SET default_sales_rep = p_agent, updated_at = now() WHERE id;
    IF NOT FOUND THEN
      INSERT INTO public.wassell_sales_config (id, default_sales_rep) VALUES (true, p_agent);
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'dry_run', p_dry_run, 'agent', p_agent, 'start', v_start, 'leads', v_rank,
    'per_day', v_days, 'calls_created', v_created, 'calls_redated', v_redated,
    'duplicate_calls_cancelled', v_dupes, 'other_tasks_reassigned', v_reassign);
END;
$function$;
REVOKE ALL ON FUNCTION public."sales_campaign_activate"(p_agent uuid, p_start date, p_dry_run boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."sales_campaign_activate"(p_agent uuid, p_start date, p_dry_run boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.sales_campaign_next_workday(p_from date)
 RETURNS date
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_days int[];
  v_d date := p_from;
BEGIN
  SELECT working_days INTO v_days FROM public.sales_call_campaign_settings WHERE id = 1;
  v_days := COALESCE(v_days, '{0,1,2,3,4}');
  FOR i IN 0..13 LOOP
    IF extract(dow FROM v_d)::int = ANY (v_days) THEN RETURN v_d; END IF;
    v_d := v_d + 1;
  END LOOP;
  RETURN p_from;   -- misconfigured (no working days) — never loop forever
END;
$function$;
REVOKE ALL ON FUNCTION public."sales_campaign_next_workday"(p_from date) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."sales_campaign_next_workday"(p_from date) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.sales_campaign_tick()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  s        public.sales_call_campaign_settings%ROWTYPE;
  v_fu     uuid := public._sales_followups_model_id();
  v_local  timestamp := now() AT TIME ZONE 'Asia/Riyadh';
  v_today  date := (now() AT TIME ZONE 'Asia/Riyadh')::date;
  l        record;
  v_task   uuid;
  v_n      int := 0;
  v_sup    int := 0;
  v_k      int;
BEGIN
  SELECT * INTO s FROM public.sales_call_campaign_settings WHERE id = 1 FOR UPDATE;
  IF NOT FOUND OR NOT s.enabled OR s.agent_user_id IS NULL THEN RETURN jsonb_build_object('skipped', 'disabled'); END IF;
  IF NOT (extract(dow FROM v_today)::int = ANY (s.working_days)) THEN RETURN jsonb_build_object('skipped', 'not_a_working_day'); END IF;
  IF v_local::time < s.morning_from THEN RETURN jsonb_build_object('skipped', 'before_morning'); END IF;
  IF s.last_morning_run = v_today THEN RETURN jsonb_build_object('skipped', 'already_ran_today'); END IF;

  FOR l IN
    SELECT * FROM public.sales_campaign_leads
     WHERE campaign_day <= v_today AND status = 'planned'
     ORDER BY campaign_day, rank
     FOR UPDATE
  LOOP
    -- A lead that moved on since planning (lost, rent, booked…) is skipped.
    IF EXISTS (SELECT 1 FROM public.records c WHERE c.id = l.client_id
                AND (COALESCE(c.data->>'client_stage', '') IN ('غير مؤهل', 'خاسر', 'مغلق ناجح', 'يريد إيجار')
                     OR COALESCE(c.data->>'is_retired', 'false') = 'true')) THEN
      UPDATE public.sales_campaign_leads SET status = 'skipped', updated_at = now() WHERE client_id = l.client_id;
      CONTINUE;
    END IF;

    -- Older open WhatsApp tasks give way to today's message (one WhatsApp task per lead).
    UPDATE public.records f
       SET data = (f.data - 'whatsapp_state') || jsonb_build_object(
             'followup_status', 'cancelled', 'cancel_reason', 'superseded_by_campaign_message',
             'cancelled_at', public._iso_utc(now()), 'cancelled_by_system', true)
     WHERE f.model_id = v_fu AND public._followup_client_id_of(f.data) = l.client_id::text
       AND COALESCE(NULLIF(f.data->>'followup_status', ''), 'open') IN ('open', 'in_progress')
       AND COALESCE(f.data->'followup_type'->>0, f.data->>'followup_type') = 'whatsapp_follow_up';
    GET DIAGNOSTICS v_k = ROW_COUNT; v_sup := v_sup + v_k;

    v_task := gen_random_uuid();
    INSERT INTO public.records (id, model_id, data, created_by_user_id)
    VALUES (v_task, v_fu, jsonb_build_object(
              'client_id', l.client_id::text, 'sales_rep', s.agent_user_id::text,
              'followup_type', jsonb_build_array('whatsapp_follow_up'),
              'followup_status', 'open', 'followup_number', 1, 'whatsapp_attempt_number', 1,
              'scheduled_datetime', public._iso_utc(now()),
              'campaign_message', 'morning', 'campaign_day', l.campaign_day::text,
              'creation_source', 'old_lead_campaign'),
            s.agent_user_id);

    UPDATE public.sales_campaign_leads
       SET status = 'active', message_task_id = v_task, updated_at = now()
     WHERE client_id = l.client_id;
    v_n := v_n + 1;
  END LOOP;

  UPDATE public.sales_call_campaign_settings SET last_morning_run = v_today, updated_at = now() WHERE id = 1;
  RETURN jsonb_build_object('opened', v_n, 'whatsapp_superseded', v_sup, 'day', v_today);
END;
$function$;
REVOKE ALL ON FUNCTION public."sales_campaign_tick"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."sales_campaign_tick"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.sales_process_publish_version(p_version_id uuid)
 RETURNS sales_process_versions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_process UUID; v_row public.sales_process_versions;
BEGIN
  IF NOT public.wassell_is_admin(auth.uid()) THEN RAISE EXCEPTION 'not authorized'; END IF;
  SELECT sales_process_id INTO v_process FROM public.sales_process_versions WHERE id = p_version_id;
  IF v_process IS NULL THEN RAISE EXCEPTION 'version not found'; END IF;
  UPDATE public.sales_process_versions SET status = 'archived', updated_at = now()
   WHERE sales_process_id = v_process AND status = 'active' AND id <> p_version_id;
  UPDATE public.sales_process_versions SET status = 'active', published_at = now(), published_by = auth.uid(), updated_at = now()
   WHERE id = p_version_id RETURNING * INTO v_row;
  UPDATE public.sales_processes SET active_version_id = p_version_id,
         status = CASE WHEN status = 'archived' THEN status ELSE 'active' END, updated_at = now()
   WHERE id = v_process;
  RETURN v_row;
END;
$function$;
REVOKE ALL ON FUNCTION public."sales_process_publish_version"(p_version_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."sales_process_publish_version"(p_version_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.sales_process_set_default(p_process_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NOT public.wassell_is_admin(auth.uid()) THEN RAISE EXCEPTION 'not authorized'; END IF;
  UPDATE public.sales_processes SET is_default = false WHERE is_default = true AND id <> p_process_id;
  UPDATE public.sales_processes SET is_default = true, status = 'active', updated_at = now() WHERE id = p_process_id;
END;
$function$;
REVOKE ALL ON FUNCTION public."sales_process_set_default"(p_process_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."sales_process_set_default"(p_process_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.scheduled_report_claim_due(p_worker_id text, p_limit integer)
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$ SELECT NULL::jsonb WHERE false $function$;
REVOKE ALL ON FUNCTION public."scheduled_report_claim_due"(p_worker_id text, p_limit integer) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.scheduled_reports_watchdog()
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$ SELECT 0 $function$;
REVOKE ALL ON FUNCTION public."scheduled_reports_watchdog"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.scheduled_whatsapp_cancel(p_job_id uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  WITH updated AS (
    UPDATE public.scheduled_whatsapp_jobs
       SET status='cancelled', finished_at=now()
     WHERE id=p_job_id AND status='queued' RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM updated);
$function$;
REVOKE ALL ON FUNCTION public."scheduled_whatsapp_cancel"(p_job_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."scheduled_whatsapp_cancel"(p_job_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.scheduled_whatsapp_claim_due(p_worker_id text, p_limit integer DEFAULT 5)
 RETURNS TABLE(job_id uuid, device_id text, chat_wid text, phone text, body text, media jsonb, reference text, attempts integer, project_id uuid)
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  UPDATE public.scheduled_whatsapp_jobs
     SET status     = 'running',
         worker_id  = p_worker_id,
         started_at = now(),
         attempts   = scheduled_whatsapp_jobs.attempts + 1
   WHERE id IN (
     SELECT j.id
       FROM public.scheduled_whatsapp_jobs j
      WHERE j.status = 'queued'
        AND j.deliver_at <= now()
        AND (j.after_prefix IS NULL
             OR j.deliver_at < now() - interval '10 minutes'
             OR NOT EXISTS (
               SELECT 1 FROM public.scheduled_whatsapp_jobs x
                WHERE x.chat_wid = j.chat_wid
                  AND x.id <> j.id
                  AND x.status IN ('queued', 'running')
                  AND left(x.reference, length(j.after_prefix)) = j.after_prefix))
      ORDER BY j.deliver_at
      FOR UPDATE OF j SKIP LOCKED
      LIMIT GREATEST(p_limit, 1)
   )
   RETURNING id, device_id, chat_wid, phone, body, media, reference, attempts, project_id;
$function$;
REVOKE ALL ON FUNCTION public."scheduled_whatsapp_claim_due"(p_worker_id text, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."scheduled_whatsapp_claim_due"(p_worker_id text, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.scheduled_whatsapp_complete(p_job_id uuid, p_result jsonb DEFAULT NULL::jsonb)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  WITH updated AS (
    UPDATE public.scheduled_whatsapp_jobs
       SET status='sent', finished_at=now(), result=p_result, error_message=NULL
     WHERE id=p_job_id AND status='running' RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM updated);
$function$;
REVOKE ALL ON FUNCTION public."scheduled_whatsapp_complete"(p_job_id uuid, p_result jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."scheduled_whatsapp_complete"(p_job_id uuid, p_result jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.scheduled_whatsapp_enqueue(p_device_id text, p_chat_wid text, p_phone text, p_body text, p_media jsonb, p_reference text, p_deliver_at timestamp with time zone, p_user_id uuid, p_project_id uuid DEFAULT NULL::uuid, p_after_prefix text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.scheduled_whatsapp_jobs
    (device_id, chat_wid, phone, body, media, reference, deliver_at, created_by_user_id, project_id, after_prefix)
  VALUES
    (p_device_id, p_chat_wid, p_phone, p_body, COALESCE(p_media, '[]'::jsonb),
     p_reference, p_deliver_at, p_user_id, p_project_id, NULLIF(p_after_prefix, ''))
  RETURNING id INTO v_id;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."scheduled_whatsapp_enqueue"(p_device_id text, p_chat_wid text, p_phone text, p_body text, p_media jsonb, p_reference text, p_deliver_at timestamp with time zone, p_user_id uuid, p_project_id uuid, p_after_prefix text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."scheduled_whatsapp_enqueue"(p_device_id text, p_chat_wid text, p_phone text, p_body text, p_media jsonb, p_reference text, p_deliver_at timestamp with time zone, p_user_id uuid, p_project_id uuid, p_after_prefix text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.scheduled_whatsapp_fail(p_job_id uuid, p_error text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  WITH updated AS (
    UPDATE public.scheduled_whatsapp_jobs
       SET status='failed', finished_at=now(), error_message=p_error
     WHERE id=p_job_id AND status='running' RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM updated);
$function$;
REVOKE ALL ON FUNCTION public."scheduled_whatsapp_fail"(p_job_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."scheduled_whatsapp_fail"(p_job_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.scheduled_whatsapp_list_for_chat(p_device_id text, p_chat_wid text)
 RETURNS TABLE(id uuid, phone text, body text, deliver_at timestamp with time zone, created_at timestamp with time zone, has_media boolean)
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  SELECT id, phone, body, deliver_at, created_at,
         (jsonb_array_length(COALESCE(media,'[]'::jsonb)) > 0)
    FROM public.scheduled_whatsapp_jobs
   WHERE device_id=p_device_id AND chat_wid=p_chat_wid AND status='queued'
   ORDER BY deliver_at;
$function$;
REVOKE ALL ON FUNCTION public."scheduled_whatsapp_list_for_chat"(p_device_id text, p_chat_wid text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."scheduled_whatsapp_list_for_chat"(p_device_id text, p_chat_wid text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.scheduled_whatsapp_requeue(p_job_id uuid, p_error text, p_delay_s integer)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  WITH updated AS (
    UPDATE public.scheduled_whatsapp_jobs
       SET status        = 'queued',
           deliver_at    = now() + make_interval(secs => GREATEST(p_delay_s, 10)),
           error_message = p_error,
           worker_id     = NULL,
           started_at    = NULL
     WHERE id = p_job_id AND status = 'running'
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM updated);
$function$;
REVOKE ALL ON FUNCTION public."scheduled_whatsapp_requeue"(p_job_id uuid, p_error text, p_delay_s integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."scheduled_whatsapp_requeue"(p_job_id uuid, p_error text, p_delay_s integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.scheduled_whatsapp_watchdog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_count int := 0;
BEGIN
  -- 'unknown', not 'failed'. The worker may have handed the message to WhatsApp
  -- and died before recording it, so the only honest statement is that we do
  -- not know. Nothing auto-retries an unknown — resending a message that may
  -- already have arrived is the worse error.
  WITH swept AS (
    UPDATE public.scheduled_whatsapp_jobs
       SET status = 'unknown', finished_at = now(),
           error_message = 'Send worker did not finish within 15 minutes. The message MAY have been delivered — reconcile against the gateway before resending.'
     WHERE status = 'running' AND started_at < now() - interval '15 minutes'
     RETURNING 1)
  SELECT COUNT(*) INTO v_count FROM swept;
  RETURN v_count;
END $function$;
REVOKE ALL ON FUNCTION public."scheduled_whatsapp_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."scheduled_whatsapp_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.search_all_projects(p_model_id uuid, p_min_price numeric DEFAULT NULL::numeric, p_max_price numeric DEFAULT NULL::numeric, p_city text DEFAULT NULL::text, p_district text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_unit_type text DEFAULT NULL::text, p_min_size numeric DEFAULT NULL::numeric, p_max_size numeric DEFAULT NULL::numeric, p_text_query text DEFAULT NULL::text, p_limit integer DEFAULT 5)
 RETURNS TABLE(id uuid, data jsonb, score integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT r.id, r.data,
    ( (p_city       IS NULL OR r.data->>'city'           = p_city)::int
    + (p_district   IS NULL OR r.data->>'district'       = p_district)::int
    + (p_status     IS NULL OR r.data->>'project_status' = p_status)::int
    + (p_unit_type  IS NULL OR r.data->>'item_mo4kz61h'  = p_unit_type)::int
    + (p_min_price  IS NULL OR NULLIF(r.data->>'max_price','')::numeric >= p_min_price)::int
    + (p_max_price  IS NULL OR NULLIF(r.data->>'min_price','')::numeric <= p_max_price)::int
    + (p_text_query IS NULL OR r.data::text ILIKE '%'||p_text_query||'%')::int
    ) AS score
  FROM records r
  WHERE r.model_id = p_model_id
    AND (p_city       IS NULL OR r.data->>'city'           = p_city)
    AND (p_district   IS NULL OR r.data->>'district'       = p_district)
    AND (p_status     IS NULL OR r.data->>'project_status' = p_status)
    AND (p_unit_type  IS NULL OR r.data->>'item_mo4kz61h'  = p_unit_type)
    AND (p_max_price  IS NULL OR NULLIF(r.data->>'min_price','')::numeric <= p_max_price)
    AND (p_min_price  IS NULL OR NULLIF(r.data->>'max_price','')::numeric >= p_min_price)
    AND (p_text_query IS NULL OR r.data::text ILIKE '%'||p_text_query||'%')
  ORDER BY score DESC, r.updated_at DESC
  LIMIT p_limit;
$function$;
REVOKE ALL ON FUNCTION public."search_all_projects"(p_model_id uuid, p_min_price numeric, p_max_price numeric, p_city text, p_district text, p_status text, p_unit_type text, p_min_size numeric, p_max_size numeric, p_text_query text, p_limit integer) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.search_document_rebuild_record(p_record_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_model uuid; v_src text; v_ar text; v_en text;
BEGIN
  SELECT ur.model_id,
    (SELECT string_agg(btrim(ur.data->>p.field_path), ' ')
     FROM translation_field_policies p
     WHERE p.resource_kind='record' AND p.scope_id = ur.model_id
       AND p.classification_status='confirmed' AND p.treatment IN ('translate','transliterate')
       AND p.field_path !~ '\[' AND p.field_path NOT LIKE 'pair:%'
       AND COALESCE(btrim(ur.data->>p.field_path),'') <> '')
  INTO v_model, v_src
  FROM unified_records ur WHERE ur.id = p_record_id;
  IF v_model IS NULL THEN
    DELETE FROM search_documents WHERE resource_kind='record' AND entity_id = p_record_id;
    RETURN;
  END IF;
  SELECT string_agg(v.display_text, ' ') FILTER (WHERE v.lang='ar'),
         string_agg(v.display_text, ' ') FILTER (WHERE v.lang='en')
  INTO v_ar, v_en
  FROM translation_variants v
  JOIN translation_units u USING (resource_kind, entity_id, field_path)
  WHERE v.resource_kind='record' AND v.entity_id = p_record_id AND v.role='target'
    AND v.state IN ('translated','approved') AND v.generation = u.generation
    AND v.display_text IS NOT NULL;
  INSERT INTO search_documents (resource_kind, entity_id, model_id, text_src, text_ar, text_en, dirty, updated_at)
  VALUES ('record', p_record_id, v_model, v_src, v_ar, v_en, false, now())
  ON CONFLICT (resource_kind, entity_id) DO UPDATE SET
    model_id = EXCLUDED.model_id, text_src = EXCLUDED.text_src,
    text_ar = EXCLUDED.text_ar, text_en = EXCLUDED.text_en,
    dirty = false, updated_at = now();
END $function$;
REVOKE ALL ON FUNCTION public."search_document_rebuild_record"(p_record_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."search_document_rebuild_record"(p_record_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.search_documents_rebuild_dirty(p_limit integer DEFAULT 200)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_n int := 0; r record;
BEGIN
  FOR r IN SELECT entity_id FROM search_documents
           WHERE resource_kind='record' AND dirty LIMIT p_limit
  LOOP
    PERFORM search_document_rebuild_record(r.entity_id);
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END $function$;
REVOKE ALL ON FUNCTION public."search_documents_rebuild_dirty"(p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."search_documents_rebuild_dirty"(p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.search_public_geo_elements(p_q text, p_lang text DEFAULT 'ar'::text, p_limit integer DEFAULT 12)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'id',        e.external_id,
    'name',      CASE WHEN lower(COALESCE(p_lang,'ar'))='en'
                      THEN COALESCE(NULLIF(e.name_en,''), e.name_ar, e.display_name)
                      ELSE COALESCE(NULLIF(e.name_ar,''), e.display_name, e.name_en) END,
    'name_ar',   e.name_ar,
    'name_en',   e.name_en,
    'category',  e.category,
    'type',      e.type,
    'geom_kind', e.geom_kind,
    'city',      e.city,
    'lat',       e.latitude,
    'lng',       e.longitude,
    'is_verified', e.is_verified
  ))), '[]'::jsonb)
  FROM public.wassell_search_geo_elements(
         NULLIF(btrim(p_q),''), NULL, NULL, NULL,
         LEAST(GREATEST(COALESCE(p_limit,12),1),30), false, NULL) e;
$function$;
REVOKE ALL ON FUNCTION public."search_public_geo_elements"(p_q text, p_lang text, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."search_public_geo_elements"(p_q text, p_lang text, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.search_public_projects(p_lang text DEFAULT 'ar'::text, p_filters jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '20s'
AS $function$
DECLARE
  v_ap     uuid := public._pub_model_id('all_projects');
  v_units  uuid := public._pub_model_id('units');
  v_dev    uuid := public._pub_model_id('developers');
  v_lang   text := CASE WHEN lower(COALESCE(p_lang,'ar'))='en' THEN 'en' ELSE 'ar' END;
  v_f      jsonb := COALESCE(p_filters, '{}'::jsonb);

  v_districts text[];
  v_cities    text[];
  v_amen      text[];
  v_bed_in    numeric[];
  v_bed_min   numeric;
  v_bath_in   numeric[];
  v_bath_min  numeric;
  v_bmin      numeric;
  v_bmax      numeric;
  v_has_unit_filter boolean;

  v_geo       jsonb := v_f->'geo_items';
  v_tmp       uuid := gen_random_uuid();
  v_geo_ids   uuid[] := NULL;          -- NULL = no geo gate at all
  v_geo_meta  jsonb := NULL;

  v_projects  jsonb;
  v_facets    jsonb;
  v_total     int;
BEGIN
  -- ── Parse filters (tolerant: junk values are simply ignored) ─────────────
  --    cities[] + districts[] are OR-ed with each other (a whole city, or
  --    specific districts); everything else is AND-ed.
  IF jsonb_typeof(v_f->'districts')='array' THEN
    SELECT array_agg(x) INTO v_districts
    FROM jsonb_array_elements_text(v_f->'districts') x
    WHERE public._pub_try_uuid(x) IS NOT NULL;
  END IF;
  IF jsonb_typeof(v_f->'cities')='array' THEN
    SELECT array_agg(x) INTO v_cities
    FROM jsonb_array_elements_text(v_f->'cities') x
    WHERE public._pub_try_uuid(x) IS NOT NULL;
  END IF;
  IF jsonb_typeof(v_f->'amenities')='array' THEN
    SELECT array_agg(btrim(x)) INTO v_amen
    FROM jsonb_array_elements_text(v_f->'amenities') x WHERE btrim(x) <> '';
  END IF;
  IF jsonb_typeof(v_f->'bedrooms')='array' THEN
    SELECT array_agg(public.try_numeric(x)) INTO v_bed_in
    FROM jsonb_array_elements_text(v_f->'bedrooms') x WHERE public.try_numeric(x) IS NOT NULL;
  END IF;
  IF jsonb_typeof(v_f->'bathrooms')='array' THEN
    SELECT array_agg(public.try_numeric(x)) INTO v_bath_in
    FROM jsonb_array_elements_text(v_f->'bathrooms') x WHERE public.try_numeric(x) IS NOT NULL;
  END IF;
  v_bed_min  := public.try_numeric(v_f->>'bedrooms_min');
  v_bath_min := public.try_numeric(v_f->>'bathrooms_min');
  v_bmin     := public.try_numeric(v_f->>'budget_min');
  v_bmax     := public.try_numeric(v_f->>'budget_max');
  IF v_bed_in  IS NOT NULL AND cardinality(v_bed_in)=0  THEN v_bed_in  := NULL; END IF;
  IF v_bath_in IS NOT NULL AND cardinality(v_bath_in)=0 THEN v_bath_in := NULL; END IF;
  IF v_districts IS NOT NULL AND cardinality(v_districts)=0 THEN v_districts := NULL; END IF;
  IF v_cities IS NOT NULL AND cardinality(v_cities)=0 THEN v_cities := NULL; END IF;
  IF v_amen IS NOT NULL AND cardinality(v_amen)=0 THEN v_amen := NULL; END IF;
  v_has_unit_filter := v_bed_in IS NOT NULL OR v_bed_min IS NOT NULL
                    OR v_bath_in IS NOT NULL OR v_bath_min IS NOT NULL
                    OR v_bmin IS NOT NULL OR v_bmax IS NOT NULL;

  -- ── Geo gate: compile the visitor's items with a throwaway id, match, clean up
  IF jsonb_typeof(v_geo)='array' AND jsonb_array_length(v_geo) > 0 THEN
    BEGIN
      v_geo_meta := public.wassell_compile_geo_items(v_tmp, v_geo);

      WITH inc AS (
        SELECT item_id, geom, ref_geom, direction, district_ids
        FROM public.client_pref_geometry
        WHERE client_id = v_tmp AND polarity='include' AND validation_status='ok'
      ),
      exc AS (
        SELECT geom, ref_geom, direction, district_ids
        FROM public.client_pref_geometry
        WHERE client_id = v_tmp AND polarity='exclude' AND validation_status='ok'
      ),
      pub AS (
        SELECT r.id,
               public._pub_try_uuid(r.data->'location'->>'district') AS district_id,
               pp.geom AS pt
        FROM public.records r
        LEFT JOIN public.project_points pp ON pp.record_id = r.id AND pp.is_active
        WHERE r.model_id = v_ap AND COALESCE((r.data->>'is_public')::boolean,false)
      ),
      hits AS (
        SELECT p.id
        FROM pub p
        WHERE (
                NOT EXISTS (SELECT 1 FROM inc)      -- exclude-only filters: everything passes the include step
             OR EXISTS (
                  SELECT 1 FROM inc i
                  WHERE (i.geom IS NOT NULL AND p.pt IS NOT NULL
                         AND ST_Contains(i.geom, p.pt)
                         AND (i.direction IS NULL OR public.wassell_geo_dir_match(i.ref_geom, p.pt, i.direction)))
                     OR (p.district_id IS NOT NULL AND p.district_id = ANY(i.district_ids))
                )
              )
          AND NOT EXISTS (
                SELECT 1 FROM exc e
                WHERE public.wassell_geo_exclude_match(e.geom, e.ref_geom, e.direction, e.district_ids, p.pt, p.district_id)
              )
      )
      SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_geo_ids FROM hits;

      DELETE FROM public.client_pref_geometry WHERE client_id = v_tmp;
    EXCEPTION WHEN OTHERS THEN
      DELETE FROM public.client_pref_geometry WHERE client_id = v_tmp;
      RAISE;
    END;
    v_geo_meta := COALESCE(v_geo_meta, '{}'::jsonb) || jsonb_build_object('matched', cardinality(v_geo_ids));
  END IF;

  -- ── One statement: public set + their units are materialized ONCE and
  --    feed both the filtered cards and the (unfiltered) facets.
  --    Units join on the (model_id, data->>'project_id') expression index —
  --    no unit stores project_id as an array (verified 2026-09-08), and an OR
  --    on the jsonb shape forced a 96×8,873 nested loop (2 s per pass).
  WITH pub_all AS MATERIALIZED (
    SELECT r.id, r.data FROM public.records r
    WHERE r.model_id = v_ap AND COALESCE((r.data->>'is_public')::boolean,false)
  ),
  units_all AS MATERIALIZED (
    SELECT u.id, u.data, p.id AS pid,
           public.try_numeric(u.data->>'bedrooms')    AS beds,
           public.try_numeric(u.data->>'bathrooms')   AS baths,
           public.try_numeric(u.data->>'total_price') AS price,
           CASE
             WHEN public._rollup_status_is(u.data->>'unit_status','available') THEN 0
             WHEN lower(COALESCE(u.data->>'unit_status','')) LIKE '%construction%'
               OR COALESCE(u.data->>'unit_status','') LIKE '%إنشاء%' THEN 1
             WHEN public._rollup_status_is(u.data->>'unit_status','reserved')  THEN 2
             WHEN public._rollup_status_is(u.data->>'unit_status','sold')      THEN 9
             ELSE 3
           END AS status_rank
    FROM pub_all p
    JOIN public.records u
      ON u.model_id = v_units AND (u.data->>'project_id') = p.id::text
  ),
  pub AS (
    SELECT p.id, p.data
    FROM pub_all p
    WHERE (   (v_districts IS NULL AND v_cities IS NULL)
           OR (v_districts IS NOT NULL AND NULLIF(p.data->'location'->>'district','') = ANY(v_districts))
           OR (v_cities    IS NOT NULL AND NULLIF(p.data->'location'->>'city','')     = ANY(v_cities)))
      AND (v_amen IS NULL OR (jsonb_typeof(p.data->'preferred_amenities')='array'
                              AND p.data->'preferred_amenities' ?& v_amen))
      AND (v_geo_ids IS NULL OR p.id = ANY(v_geo_ids))
  ),
  matched AS (
    SELECT u.*
    FROM units_all u
    JOIN pub p ON p.id = u.pid
    WHERE u.status_rank < 9                                      -- never a sold unit
      AND ((v_bed_in IS NULL AND v_bed_min IS NULL)
           OR (v_bed_in IS NOT NULL AND u.beds = ANY(v_bed_in))
           OR (v_bed_min IS NOT NULL AND u.beds >= v_bed_min))
      AND ((v_bath_in IS NULL AND v_bath_min IS NULL)
           OR (v_bath_in IS NOT NULL AND u.baths = ANY(v_bath_in))
           OR (v_bath_min IS NOT NULL AND u.baths >= v_bath_min))
      AND (v_bmin IS NULL OR u.price >= v_bmin)
      AND (v_bmax IS NULL OR u.price <= v_bmax)
  ),
  ranked AS (
    SELECT m.*,
           count(*) OVER (PARTITION BY pid) AS matched_count,
           count(*) FILTER (WHERE status_rank = 0) OVER (PARTITION BY pid) AS matched_available,
           row_number() OVER (
             PARTITION BY pid
             ORDER BY status_rank,
                      price NULLS LAST,
                      (NULLIF(btrim(data->>'unit_plan'),'') IS NULL),   -- plan first
                      id
           ) AS rn
    FROM matched m
  ),
  best AS (SELECT * FROM ranked WHERE rn = 1),
  cards AS (
    SELECT
      p.id,
      b.id AS best_id,
      (b.status_rank = 0) AS best_available,
      public._pub_localized_text(p.id,'project_name',v_lang, p.data->>'project_name') AS name,
      jsonb_strip_nulls(jsonb_build_object(
        'id', p.id,
        'name', public._pub_localized_text(p.id,'project_name',v_lang, p.data->>'project_name'),
        'developer', (SELECT public._pub_localized_text(dv.id,'name',v_lang, dv.data->>'name')
                      FROM public.records dv
                      WHERE dv.id = public._pub_try_uuid(p.data->>'developer') AND dv.model_id = v_dev),
        'location', public._pub_geo(p.data->'location', v_lang),
        'district_id', NULLIF(p.data->'location'->>'district',''),
        'project_status', public._pub_opt('all_projects','project_status', public._pub_effective_project_status(p.data), v_lang),
        'hero', COALESCE(NULLIF(btrim(p.data->>'main_image'),''), (p.data->'project_images'->>0)),
        'available_price_range', public._pub_range(p.data->'available_price_range'),
        'available_units', public.try_numeric(p.data->>'available_units'),
        'unit_count', public.try_numeric(p.data->>'unit_count'),
        'bedroom_range', public._pub_range(p.data->'bedroom_range'),
        'bathroom_range', public._pub_range(p.data->'bathroom_range'),
        'unit_types', public._pub_opt_labels('all_projects','unit_types', p.data->'unit_types', v_lang),
        'amenities', (SELECT jsonb_agg(jsonb_build_object(
                          'value', a,
                          'label', (public._pub_opt('all_projects','preferred_amenities', a, v_lang))->>'label'))
                      FROM jsonb_array_elements_text(
                        CASE WHEN jsonb_typeof(p.data->'preferred_amenities')='array'
                             THEN p.data->'preferred_amenities' ELSE '[]'::jsonb END) a
                      WHERE btrim(a) <> ''),
        'lat', public.try_numeric(p.data->>'latitude'),
        'lng', public.try_numeric(p.data->>'longitude'),
        'matched_units', b.matched_count,
        'matched_available', b.matched_available,
        'best_unit', CASE WHEN b.id IS NULL THEN NULL ELSE jsonb_strip_nulls(jsonb_build_object(
          'id', b.id,
          'unit_code', NULLIF(btrim(b.data->>'unit_code'),''),
          'unit_type', public._pub_opt('units','unit_type', b.data->>'unit_type', v_lang),
          'unit_status', public._pub_opt('units','unit_status', b.data->>'unit_status', v_lang),
          'floor', (public._pub_opt('units','floor', b.data->>'floor', v_lang))->>'label',
          'bedrooms', b.beds,
          'bathrooms', b.baths,
          'unit_area', public.try_numeric(b.data->>'unit_area'),
          'total_area', public.try_numeric(b.data->>'total_area'),
          'view', NULLIF(btrim(b.data->>'view'),''),
          'components', public._pub_opt_labels('units','unit_components', b.data->'unit_components', v_lang),
          'price', b.price,
          'native_price', public.try_numeric(b.data->>'source_price'),
          'native_currency', CASE WHEN public.try_numeric(b.data->>'source_price') IS NOT NULL
                                  THEN NULLIF(b.data->>'source_currency','') END,
          'plan_file', NULLIF(btrim(b.data->>'unit_plan'),'')
        )) END
      )) AS card
    FROM pub p
    LEFT JOIN best b ON b.pid = p.id
    WHERE (NOT v_has_unit_filter) OR b.id IS NOT NULL
  ),
  -- Facets over the WHOLE public set so chips never vanish when picked.
  d AS (
    SELECT p.data->'location'->>'district' AS did, count(*) AS n
    FROM pub_all p WHERE NULLIF(p.data->'location'->>'district','') IS NOT NULL
    GROUP BY 1
  ),
  f_districts AS (
    SELECT COALESCE(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'id', d.did,
             'city_id', ds.city_lookup,
             'name', CASE WHEN v_lang='en' THEN COALESCE(NULLIF(ds.name_en,''), ds.name_ar) ELSE COALESCE(NULLIF(ds.name_ar,''), ds.name_en) END,
             'city', CASE WHEN v_lang='en' THEN COALESCE(NULLIF(ds.city_name_en,''), ds.city_name_ar) ELSE COALESCE(NULLIF(ds.city_name_ar,''), ds.city_name_en) END,
             'lat', ds.centroid_lat, 'lng', ds.centroid_lng,
             'count', d.n
           )) ORDER BY d.n DESC, ds.name_ar), '[]'::jsonb) AS j
    FROM d LEFT JOIN public.districts ds ON ds.id::text = d.did
  ),
  c AS (
    SELECT p.data->'location'->>'city' AS cid, count(*) AS n
    FROM pub_all p WHERE NULLIF(p.data->'location'->>'city','') IS NOT NULL
    GROUP BY 1
  ),
  f_cities AS (
    SELECT COALESCE(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'id', c.cid,
             'name', CASE WHEN v_lang='en' THEN COALESCE(NULLIF(cs.name_en,''), cs.name_ar) ELSE COALESCE(NULLIF(cs.name_ar,''), cs.name_en) END,
             'country_code', cs.country_code,
             'count', c.n
           )) ORDER BY c.n DESC, cs.name_ar), '[]'::jsonb) AS j
    FROM c LEFT JOIN public.cities cs ON cs.id::text = c.cid
  ),
  f_beds AS (
    SELECT COALESCE(jsonb_agg(jsonb_build_object('value', beds, 'count', n, 'projects', np) ORDER BY beds), '[]'::jsonb) AS j
    FROM (SELECT beds, count(*) AS n, count(DISTINCT pid) AS np
          FROM units_all WHERE beds IS NOT NULL AND status_rank < 9 GROUP BY beds) x
  ),
  f_baths AS (
    SELECT COALESCE(jsonb_agg(jsonb_build_object('value', baths, 'count', n, 'projects', np) ORDER BY baths), '[]'::jsonb) AS j
    FROM (SELECT baths, count(*) AS n, count(DISTINCT pid) AS np
          FROM units_all WHERE baths IS NOT NULL AND status_rank < 9 GROUP BY baths) x
  ),
  f_amen AS (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'value', a, 'label', (public._pub_opt('all_projects','preferred_amenities', a, v_lang))->>'label', 'count', n
           ) ORDER BY n DESC, a), '[]'::jsonb) AS j
    FROM (SELECT a, count(*) AS n
          FROM pub_all p, jsonb_array_elements_text(
                 CASE WHEN jsonb_typeof(p.data->'preferred_amenities')='array'
                      THEN p.data->'preferred_amenities' ELSE '[]'::jsonb END) a
          WHERE btrim(a) <> ''
          GROUP BY a) x
  )
  SELECT
    (SELECT COALESCE(jsonb_agg(card ORDER BY (best_id IS NULL), (NOT COALESCE(best_available,false)), name), '[]'::jsonb) FROM cards),
    (SELECT count(*)::int FROM cards),
    jsonb_build_object(
      'cities',    (SELECT j FROM f_cities),
      'districts', (SELECT j FROM f_districts),
      'bedrooms',  (SELECT j FROM f_beds),
      'bathrooms', (SELECT j FROM f_baths),
      'amenities', (SELECT j FROM f_amen),
      'public_total', (SELECT count(*) FROM pub_all)
    )
  INTO v_projects, v_total, v_facets;

  RETURN jsonb_build_object(
    'projects', v_projects,
    'total', v_total,
    'facets', v_facets,
    'geo', v_geo_meta,
    'lang', v_lang
  );
END;
$function$;
REVOKE ALL ON FUNCTION public."search_public_projects"(p_lang text, p_filters jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."search_public_projects"(p_lang text, p_filters jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.set_shared_link_password(p_link_id uuid, p_pw text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_pw IS NULL OR length(p_pw) = 0 THEN
    UPDATE public.shared_links SET password_hash = NULL WHERE id = p_link_id;
  ELSE
    UPDATE public.shared_links
       SET password_hash = crypt(p_pw, gen_salt('bf'))
     WHERE id = p_link_id;
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public."set_shared_link_password"(p_link_id uuid, p_pw text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."set_shared_link_password"(p_link_id uuid, p_pw text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."set_updated_at"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.slow_query_log(p_threshold_ms numeric DEFAULT 1000, p_limit integer DEFAULT 50)
 RETURNS TABLE(query text, calls bigint, total_ms numeric, mean_ms numeric, max_ms numeric, rows_returned bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF NOT public.wassell_is_admin((SELECT auth.uid())) THEN
    RAISE EXCEPTION 'admin access required' USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN QUERY
  SELECT
    s.query,
    s.calls,
    round(s.total_exec_time::numeric, 2) AS total_ms,
    round(s.mean_exec_time::numeric, 2)  AS mean_ms,
    round(s.max_exec_time::numeric, 2)   AS max_ms,
    s.rows AS rows_returned
  FROM pg_stat_statements s
  WHERE s.mean_exec_time > p_threshold_ms
  ORDER BY s.total_exec_time DESC
  LIMIT GREATEST(1, LEAST(p_limit, 500));
END;
$function$;
REVOKE ALL ON FUNCTION public."slow_query_log"(p_threshold_ms numeric, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."slow_query_log"(p_threshold_ms numeric, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.snapshot_slow_queries(p_threshold_ms numeric DEFAULT 1000)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_id bigint;
  v_rows jsonb;
BEGIN
  IF NOT public.wassell_is_admin((SELECT auth.uid())) THEN
    RAISE EXCEPTION 'admin access required' USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'query', query,
    'calls', calls,
    'total_ms', total_ms,
    'mean_ms', mean_ms,
    'max_ms', max_ms,
    'rows', rows_returned
  )), '[]'::jsonb)
  INTO v_rows
  FROM public.slow_query_log(p_threshold_ms, 100);

  INSERT INTO public.query_perf_snapshot (threshold_ms, rows)
  VALUES (p_threshold_ms, v_rows)
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;
REVOKE ALL ON FUNCTION public."snapshot_slow_queries"(p_threshold_ms numeric) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."snapshot_slow_queries"(p_threshold_ms numeric) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.social_file_backfill(p_limit integer DEFAULT 50)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r record; n int := 0; j uuid;
BEGIN
  FOR r IN
    SELECT DISTINCT p.id, p.published_at
      FROM public.mkt_content_posts p
      JOIN public.mkt_content_enrichment e ON e.content_post_id = p.id AND e.status = 'done' AND e.primary_project_id IS NOT NULL
      JOIN public.mkt_content_media m ON m.content_post_id = p.id AND m.download_status = 'stored'
       AND m.stored_path IS NOT NULL AND m.media_kind IN ('image','video') AND m.file_id IS NULL
     WHERE NOT EXISTS (SELECT 1 FROM public.generation_jobs g WHERE g.record_id = p.id AND g.kind = 'social-file' AND g.status IN ('queued','running'))
     ORDER BY p.published_at DESC NULLS LAST
     LIMIT GREATEST(0, p_limit)
  LOOP
    j := public.social_file_enqueue(r.id, 'backfill');
    IF j IS NOT NULL THEN n := n + 1; ELSE EXIT; END IF;
  END LOOP;
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public."social_file_backfill"(p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."social_file_backfill"(p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.social_file_enqueue(p_post uuid, p_reason text DEFAULT 'manual'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_job uuid; v_enabled boolean; v_cap int; v_depth int; v_missing int;
BEGIN
  SELECT is_enabled, max_queue_depth INTO v_enabled, v_cap FROM public.social_file_settings WHERE id;
  IF NOT COALESCE(v_enabled, false) THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mkt_content_enrichment e
                  WHERE e.content_post_id = p_post AND e.status = 'done' AND e.primary_project_id IS NOT NULL) THEN
    RETURN NULL;
  END IF;
  SELECT count(*) INTO v_missing FROM public.mkt_content_media m
   WHERE m.content_post_id = p_post AND m.download_status = 'stored' AND m.stored_path IS NOT NULL
     AND m.media_kind IN ('image','video') AND m.file_id IS NULL;
  IF v_missing = 0 THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.generation_jobs WHERE record_id = p_post AND kind = 'social-file' AND status IN ('queued','running')) THEN
    RETURN NULL;
  END IF;
  IF COALESCE(v_cap, 0) > 0 THEN
    SELECT count(*) INTO v_depth FROM public.generation_jobs WHERE kind = 'social-file' AND status = 'queued';
    IF v_depth >= v_cap THEN RETURN NULL; END IF;
  END IF;
  v_job := gen_random_uuid();
  INSERT INTO public.generation_jobs (id, record_id, message_id, user_id, kind, status, prompt, params)
  VALUES (v_job, p_post, NULL, NULL, 'social-file', 'queued', NULL,
          jsonb_build_object('post_id', p_post, 'reason', p_reason, 'missing_at_enqueue', v_missing));
  RETURN v_job;
END $function$;
REVOKE ALL ON FUNCTION public."social_file_enqueue"(p_post uuid, p_reason text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."social_file_enqueue"(p_post uuid, p_reason text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.source_field_catalog_observe(p_platform text, p_observations jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_n int := 0; v_obs jsonb; v_path text;
BEGIN
  FOR v_obs IN SELECT value FROM jsonb_array_elements(p_observations) LOOP
    v_path := v_obs->>'source_path';
    CONTINUE WHEN v_path IS NULL OR v_path = '';
    INSERT INTO public.source_field_catalog AS c
      (id, platform, adapter_id, contract_version, source_path, raw_data_type,
       example_values, occurrence_count, first_seen, last_seen)
    VALUES (gen_random_uuid(), p_platform, 'market-ingest/adapters/'||p_platform, 'v001', v_path,
            nullif(v_obs->>'raw_data_type',''),
            (SELECT coalesce(jsonb_agg(e), '[]'::jsonb) FROM (
               SELECT e FROM jsonb_array_elements(coalesce(v_obs->'examples','[]'::jsonb)) AS e LIMIT 10
             ) capped0),
            coalesce((v_obs->>'count')::bigint, 1), now(), now())
    ON CONFLICT (platform, source_path, contract_version) DO UPDATE SET
      raw_data_type = coalesce(nullif(EXCLUDED.raw_data_type,''), c.raw_data_type),
      example_values = (
        SELECT coalesce(jsonb_agg(e), '[]'::jsonb) FROM (
          SELECT e FROM (
            SELECT jsonb_array_elements(coalesce(c.example_values, '[]'::jsonb)) AS e
            UNION
            SELECT jsonb_array_elements(coalesce(EXCLUDED.example_values, '[]'::jsonb)) AS e
          ) u LIMIT 10
        ) capped
      ),
      occurrence_count = coalesce(c.occurrence_count, 0) + coalesce(EXCLUDED.occurrence_count, 1),
      last_seen = now();
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END $function$;
REVOKE ALL ON FUNCTION public."source_field_catalog_observe"(p_platform text, p_observations jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."source_field_catalog_observe"(p_platform text, p_observations jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.source_field_decide(p_platform text, p_source_path text, p_status text, p_canonical_field text DEFAULT NULL::text, p_transformation text DEFAULT NULL::text, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_contract text := 'v001';
  v_reviewer text := coalesce(nullif(auth.jwt() ->> 'email', ''), auth.uid()::text, 'operator');
  v_canon text := CASE WHEN p_status = 'mapped_existing_field' THEN nullif(p_canonical_field, '') END;
BEGIN
  IF p_status NOT IN ('mapped_existing_field','candidate_new_field','review_required',
                      'reviewed_source_specific','intentionally_ignored','technical_excluded') THEN
    RAISE EXCEPTION 'invalid status: %', p_status;
  END IF;
  IF p_status = 'mapped_existing_field' AND v_canon IS NULL THEN
    RAISE EXCEPTION 'a target column is required to map to an existing field';
  END IF;
  IF p_status IN ('mapped_existing_field','candidate_new_field','review_required')
     AND nullif(p_reason, '') IS NULL THEN
    RAISE EXCEPTION 'a reason is required for this decision';
  END IF;

  INSERT INTO public.source_field_mappings AS m
    (platform, source_path, contract_version, status, canonical_field, transformation,
     is_equivalent_to_existing, reviewer, reason, decided_at, created_at)
  VALUES
    (p_platform, p_source_path, v_contract, p_status, v_canon, nullif(p_transformation, ''),
     (p_status = 'mapped_existing_field'), v_reviewer, nullif(p_reason, ''), now(), now())
  ON CONFLICT (platform, source_path, contract_version) DO UPDATE
    SET status = EXCLUDED.status,
        canonical_field = EXCLUDED.canonical_field,
        transformation = EXCLUDED.transformation,
        is_equivalent_to_existing = EXCLUDED.is_equivalent_to_existing,
        reviewer = EXCLUDED.reviewer,
        reason = EXCLUDED.reason,
        decided_at = EXCLUDED.decided_at;

  UPDATE public.schema_gap_events
    SET status = 'resolved', resolved_at = now()
  WHERE platform = p_platform AND source_path = p_source_path
    AND contract_version = v_contract AND status = 'open';
END $function$;
REVOKE ALL ON FUNCTION public."source_field_decide"(p_platform text, p_source_path text, p_status text, p_canonical_field text, p_transformation text, p_reason text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."source_field_decide"(p_platform text, p_source_path text, p_status text, p_canonical_field text, p_transformation text, p_reason text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.submit_visit_rating(p_token text, p_rating integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid; v_client text; v_visits uuid;
BEGIN
  IF p_rating IS NULL OR p_rating < 1 OR p_rating > 5 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_rating');
  END IF;
  SELECT id INTO v_visits FROM public.models WHERE name='visits' LIMIT 1;
  SELECT id INTO v_id FROM public.records
   WHERE model_id = v_visits AND NULLIF(data->>'rating_token','') = p_token
   LIMIT 1;
  IF v_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  UPDATE public.records
     SET data = data || jsonb_build_object('visit_rating', p_rating, 'rated_at', now()),
         updated_at = now()
   WHERE id = v_id
   RETURNING COALESCE(NULLIF(data->'client_id'->>0,''), NULLIF(data->>'client_id','')) INTO v_client;
  IF v_client IS NOT NULL AND v_client <> '' THEN
    UPDATE public.records
       SET data = data || jsonb_build_object('latest_visit_rating', p_rating, 'latest_visit_rated_at', now()),
           updated_at = now()
     WHERE id = v_client::uuid;
  END IF;
  RETURN jsonb_build_object('ok', true);
END;
$function$;
REVOKE ALL ON FUNCTION public."submit_visit_rating"(p_token text, p_rating integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."submit_visit_rating"(p_token text, p_rating integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_ai_actions_job_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_id uuid; v_kind text; v_followup uuid; v_status text;
  v_at timestamptz := COALESCE(NEW.finished_at, now());
BEGIN
  BEGIN
    SELECT id, kind, followup_id, status INTO v_id, v_kind, v_followup, v_status
      FROM public.ai_actions WHERE reference = NEW.reference FOR UPDATE;
    IF v_id IS NULL OR v_status <> 'sending' THEN RETURN NEW; END IF;

    IF NEW.status = 'sent' THEN
      UPDATE public.ai_actions SET status = 'sent', sent_at = v_at, error = NULL, updated_at = now() WHERE id = v_id;
      IF v_kind = 'followup_message' AND v_followup IS NOT NULL
         AND NOT public.ai_followup_arm(v_followup, v_at, v_id) THEN
        UPDATE public.ai_actions
           SET context = context || jsonb_build_object('arm', 'task_already_moved'), updated_at = now()
         WHERE id = v_id;
      END IF;
    ELSIF NEW.status IN ('failed', 'cancelled', 'unknown') THEN
      UPDATE public.ai_actions
         SET status = 'failed',
             error = CASE WHEN NEW.status = 'unknown'
                          THEN 'delivery status unknown — check the chat before sending again'
                          ELSE COALESCE(NEW.error_message, NEW.status) END,
             updated_at = now()
       WHERE id = v_id;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'tg_ai_actions_job_sync: job % (%): %', NEW.id, NEW.reference, SQLERRM;
  END;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_ai_actions_job_sync"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_ai_actions_job_sync"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_ai_usage_cost()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  c numeric;
BEGIN
  IF NEW.cost_usd IS NOT NULL AND NEW.cost_known THEN
    RETURN NEW;
  END IF;
  c := public.ai_usage_cost(NEW);
  NEW.cost_usd  := c;
  NEW.cost_known := (c IS NOT NULL);
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_ai_usage_cost"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.tg_chat_message_projects_ai_option()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_src text; v_ref text; v_conv uuid; v_link text; v_client uuid;
BEGIN
  BEGIN
    SELECT send_source, reference, conversation_record_id INTO v_src, v_ref, v_conv
      FROM public.chat_messages WHERE id = NEW.message_wid;
    IF COALESCE(v_src, '') <> 'ai' AND COALESCE(v_ref, '') NOT LIKE 'ai%' THEN RETURN NEW; END IF;
    SELECT data->>'client_link' INTO v_link FROM public.records WHERE id = v_conv;
    IF v_link ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN v_client := v_link::uuid;
    ELSE v_client := public.find_client_id_by_phone('+' || split_part(NEW.chat_wid, '@', 1));
    END IF;
    IF v_client IS NOT NULL THEN PERFORM public.client_option_mark(v_client, NEW.project_id, 'presented', 'ai_send'); END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'tg_chat_message_projects_ai_option: % → %', NEW.message_wid, SQLERRM;
  END;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_chat_message_projects_ai_option"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_chat_message_projects_ai_option"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_chat_messages_campaign_reply()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_client  text;
  v_digits  text;
  v_lead    public.sales_campaign_leads%ROWTYPE;
  v_sent    timestamptz;
  v_agent   uuid;
  v_name    text;
BEGIN
  IF NEW.flow IS DISTINCT FROM 'in' THEN RETURN NULL; END IF;
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.sales_campaign_leads WHERE status = 'active' AND replied_at IS NULL) THEN
      RETURN NULL;   -- cheap exit for the common case
    END IF;
    IF NEW.conversation_record_id IS NOT NULL THEN
      SELECT data->>'client_link' INTO v_client FROM public.records WHERE id = NEW.conversation_record_id;
    END IF;
    IF NULLIF(v_client, '') IS NULL THEN
      v_digits := substring(COALESCE(NEW.chat_wid, '') FROM '^(\d{8,15})@');
      IF v_digits IS NOT NULL THEN v_client := public.find_client_id_by_phone('+' || v_digits)::text; END IF;
    END IF;
    IF v_client IS NULL OR v_client !~* '^[0-9a-f-]{36}$' THEN RETURN NULL; END IF;

    SELECT * INTO v_lead FROM public.sales_campaign_leads
     WHERE client_id = v_client::uuid AND status = 'active' AND replied_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;

    -- Only a reply AFTER this morning's message went out.
    SELECT public.try_timestamptz(NULLIF(data->>'sent_at', '')) INTO v_sent FROM public.records WHERE id = v_lead.message_task_id;
    IF v_sent IS NULL OR NEW.date < v_sent THEN RETURN NULL; END IF;

    UPDATE public.sales_campaign_leads SET replied_at = NEW.date, updated_at = now() WHERE client_id = v_lead.client_id;

    UPDATE public.records
       SET data = (data - 'fired_at') || jsonb_build_object(
             'priority', 'high', 'campaign_replied_at', public._iso_utc(NEW.date),
             'scheduled_datetime', public._iso_utc(now()))
     WHERE id = v_lead.call_task_id
       AND COALESCE(NULLIF(data->>'followup_status', ''), 'open') IN ('open', 'in_progress');
    IF NOT FOUND THEN RETURN NULL; END IF;   -- already called

    SELECT agent_user_id INTO v_agent FROM public.sales_call_campaign_settings WHERE id = 1;
    SELECT COALESCE(NULLIF(data->>'client_name', ''), 'عميل') INTO v_name FROM public.records WHERE id = v_lead.client_id;
    IF v_agent IS NOT NULL THEN
      INSERT INTO public.ai_notifications (source, severity, title, body, chat_wid, chat_record_id, client_record_id, target_user_id, meta)
      VALUES ('sales', 'action', 'عميل قديم رد — اتصل الآن', v_name || ' رد على رسالة اليوم ولم نتصل به بعد.',
              NEW.chat_wid, NEW.conversation_record_id, v_lead.client_id, v_agent,
              jsonb_build_object('kind', 'campaign_replied', 'call_task_id', v_lead.call_task_id));
      INSERT INTO public.push_outbox (user_id, kind, title, body, url, tag, dedupe_key)
      VALUES (v_agent, 'campaign_replied', '📞 عميل قديم رد — اتصل الآن', v_name,
              '/model/followups/' || v_lead.call_task_id || '?returnTo=%2Fsales%2Fmy-tasks',
              'followup-' || v_lead.call_task_id, 'campaign_replied:' || v_lead.call_task_id)
      ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'tg_chat_messages_campaign_reply % (%): %', NEW.id, SQLSTATE, SQLERRM;
  END;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_chat_messages_campaign_reply"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_chat_messages_campaign_reply"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_chat_messages_enqueue_outcome()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_client text;
  v_digits text;
BEGIN
  IF NEW.flow IS DISTINCT FROM 'in' THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT'
     AND COALESCE(NULLIF(btrim(NEW.body), ''), NULLIF(btrim(NEW.media_caption), ''), NULLIF(btrim(NEW.transcript), '')) IS NULL
     AND COALESCE(NEW.media_mime, '') NOT LIKE 'audio/%' THEN
    RETURN NEW;
  END IF;

  BEGIN
    IF EXISTS (SELECT 1 FROM public.whatsapp_numbers w
               WHERE w.device_id = NEW.device_id AND w.is_operations IS TRUE) THEN
      RETURN NEW;
    END IF;

    IF NEW.conversation_record_id IS NOT NULL THEN
      SELECT data->>'client_link' INTO v_client FROM public.records WHERE id = NEW.conversation_record_id;
    END IF;
    IF NULLIF(v_client, '') IS NULL THEN
      v_digits := substring(COALESCE(NEW.chat_wid, '') FROM '^(\d{8,15})@');
      IF v_digits IS NOT NULL THEN
        v_client := public.find_client_id_by_phone('+' || v_digits)::text;
      END IF;
    END IF;
    IF v_client IS NULL OR v_client !~* '^[0-9a-f-]{36}$' THEN RETURN NEW; END IF;

    PERFORM public.chat_outcome_suggestion_enqueue(v_client::uuid, NEW.conversation_record_id, NEW.chat_wid);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'chat_outcome enqueue failed for message % (%): %', NEW.id, SQLSTATE, SQLERRM;
  END;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_chat_messages_enqueue_outcome"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_chat_messages_enqueue_outcome"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_chat_messages_enqueue_push()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_on          boolean;
  v_replied_on  boolean;
  v_conv        jsonb;
  v_conv_found  boolean := false;
  v_owner       text;
  v_client      uuid;
  v_client_txt  text;
  v_rep         uuid;
  v_name        text;
  v_preview     text;
  v_digits      text;
  v_followups   uuid;
  v_is_fallback boolean := false;
BEGIN
  IF TG_OP <> 'INSERT' THEN RETURN NULL; END IF;
  IF NEW.flow <> 'in' THEN RETURN NULL; END IF;

  IF NEW.kind IN ('reaction', 'notification_template', 'e2e_notification', 'protocol', 'revoked') THEN
    RETURN NULL;
  END IF;

  IF NEW.date < now() - interval '15 minutes' THEN RETURN NULL; END IF;

  BEGIN

  SELECT COALESCE(s.whatsapp_inbound_enabled, true), COALESCE(s.customer_replied_enabled, true)
    INTO v_on, v_replied_on
    FROM push_builtin_settings s WHERE s.id = 1;
  v_on         := COALESCE(v_on, true);
  v_replied_on := COALESCE(v_replied_on, true);
  IF NOT v_on THEN RETURN NULL; END IF;

  SELECT ch.data INTO v_conv FROM records ch WHERE ch.id = NEW.conversation_record_id;
  v_conv_found := FOUND;

  v_owner := CASE jsonb_typeof(v_conv->'client_owner')
               WHEN 'array'  THEN nullif(v_conv->'client_owner'->>0, '')
               WHEN 'string' THEN nullif(v_conv->>'client_owner', '')
             END;

  v_client_txt := public._link_client_id_of(v_conv);
  IF v_client_txt IS NOT NULL THEN
    BEGIN
      v_client := v_client_txt::uuid;
    EXCEPTION WHEN others THEN
      v_client := NULL;
    END;
  END IF;

  IF v_owner IS NULL AND v_client IS NOT NULL THEN
    SELECT CASE jsonb_typeof(cl.data->'client_owner')
             WHEN 'array'  THEN nullif(cl.data->'client_owner'->>0, '')
             WHEN 'string' THEN nullif(cl.data->>'client_owner', '')
           END
      INTO v_owner
      FROM records cl
     WHERE cl.id = v_client AND cl.model_id = public._sales_clients_model_id();
  END IF;

  IF v_owner IS NULL AND NOT v_conv_found THEN
    v_digits := split_part(NEW.chat_wid, '@', 1);
    IF v_digits ~ '^[0-9]{8,15}$' THEN
      v_client := public.find_client_id_by_phone('+' || v_digits);
      IF v_client IS NOT NULL THEN
        SELECT CASE jsonb_typeof(cl.data->'client_owner')
                 WHEN 'array'  THEN nullif(cl.data->'client_owner'->>0, '')
                 WHEN 'string' THEN nullif(cl.data->>'client_owner', '')
               END
          INTO v_owner
          FROM records cl WHERE cl.id = v_client;
      END IF;
    END IF;
  END IF;

  IF v_owner IS NULL THEN
    v_owner := CASE jsonb_typeof(v_conv->'owner')
                 WHEN 'array'  THEN nullif(v_conv->'owner'->>0, '')
                 WHEN 'string' THEN nullif(v_conv->>'owner', '')
               END;
  END IF;

  -- 5. NEW: designated inbox user, only when nothing above assigned a rep.
  IF v_owner IS NULL THEN
    SELECT nullif(s.whatsapp_inbox_user_id::text, '')
      INTO v_owner
      FROM push_builtin_settings s WHERE s.id = 1;
    IF v_owner IS NOT NULL THEN
      v_is_fallback := true;
    END IF;
  END IF;

  IF v_owner IS NULL THEN
    RETURN NULL;
  END IF;

  IF v_owner !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE WARNING 'tg_chat_messages_enqueue_push: unusable owner "%" on conversation %',
      v_owner, NEW.conversation_record_id;
    RETURN NULL;
  END IF;
  v_rep := v_owner::uuid;

  IF NOT EXISTS (SELECT 1 FROM users u WHERE u.id = v_rep AND u.is_active) THEN
    RETURN NULL;
  END IF;

  IF NOT v_is_fallback AND v_replied_on AND v_client IS NOT NULL THEN
    SELECT id INTO v_followups FROM models WHERE name = 'followups';
    IF v_followups IS NOT NULL AND EXISTS (
      SELECT 1 FROM records f
       WHERE f.model_id = v_followups
         AND (CASE jsonb_typeof(f.data->'client_id')
                WHEN 'array'  THEN f.data->'client_id'->>0
                WHEN 'string' THEN f.data->>'client_id'
              END) = v_client::text
         AND COALESCE(NULLIF(f.data->>'followup_status', ''), 'open') IN ('open', 'in_progress')
         AND jsonb_typeof(f.data->'followup_type') = 'array'
         AND f.data->'followup_type' ? 'whatsapp_follow_up'
         AND (CASE jsonb_typeof(f.data->'sales_rep')
                WHEN 'array'  THEN f.data->'sales_rep'->>0
                WHEN 'string' THEN f.data->>'sales_rep'
              END) = v_rep::text
         AND (
              (f.data->>'whatsapp_state' = 'message_sent_waiting_response'
               AND NEW.date >= COALESCE(public.try_timestamptz(f.data->>'sent_at'), '-infinity'::timestamptz))
           OR
              (COALESCE(f.data->>'whatsapp_state', '') = ''
               AND COALESCE(public.try_timestamptz(f.data->>'client_messaged_at'), '-infinity'::timestamptz) < NEW.date)
         )
    ) THEN
      RETURN NULL;
    END IF;
  END IF;

  IF v_client IS NOT NULL THEN
    SELECT NULLIF(btrim(cl.data->>'client_name'), '') INTO v_name FROM records cl WHERE cl.id = v_client;
  END IF;
  v_name := COALESCE(v_name, NULLIF(btrim(v_conv->>'name'), ''), NULLIF(btrim(NEW.from_phone), ''),
                     NULLIF(split_part(NEW.chat_wid, '@', 1), ''), 'عميل');

  v_preview := NULLIF(btrim(COALESCE(NEW.body, NEW.media_caption, '')), '');
  IF v_preview IS NULL THEN
    v_preview := CASE NEW.kind
                   WHEN 'image'    THEN 'صورة'
                   WHEN 'video'    THEN 'مقطع فيديو'
                   WHEN 'audio'    THEN 'رسالة صوتية'
                   WHEN 'ptt'      THEN 'رسالة صوتية'
                   WHEN 'document' THEN 'مستند'
                   WHEN 'location' THEN 'موقع'
                   WHEN 'sticker'  THEN 'ملصق'
                   WHEN 'contact'  THEN 'جهة اتصال'
                   ELSE NULL
                 END;
  ELSIF length(v_preview) > 120 THEN
    v_preview := left(v_preview, 119) || '…';
  END IF;

  INSERT INTO push_outbox (user_id, kind, title, body, url, tag, dedupe_key)
  VALUES (
    v_rep,
    'whatsapp_inbound',
    '💬 رسالة واتساب جديدة',
    v_name || COALESCE(': ' || v_preview, ''),
    '/model/chats/' || NEW.conversation_record_id,
    'chat-' || NEW.conversation_record_id,
    'wa_in:' || NEW.id
  )
  ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;

  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'tg_chat_messages_enqueue_push failed for message % : % (%)',
      NEW.id, SQLERRM, SQLSTATE;
  END;

  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_chat_messages_enqueue_push"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_chat_messages_enqueue_push"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_chat_messages_project_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  s public.project_update_settings%ROWTYPE;
  v_key text;
BEGIN
  BEGIN
    IF NEW.flow IS DISTINCT FROM 'in' OR NEW.chat_wid NOT LIKE '%@g.us' THEN RETURN NULL; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.project_update_groups g WHERE g.chat_wid = NEW.chat_wid AND g.is_enabled) THEN
      RETURN NULL;
    END IF;
    SELECT * INTO s FROM public.project_update_settings WHERE id = 1;
    IF NOT FOUND OR NOT s.is_enabled OR NOT s.whatsapp_enabled THEN RETURN NULL; END IF;
    v_key := 'wa:' || NEW.chat_wid;
    UPDATE public.project_update_runs r
       SET not_before = LEAST(now() + make_interval(secs => s.whatsapp_debounce_seconds),
                              r.created_at + make_interval(secs => s.whatsapp_max_wait_seconds))
     WHERE r.run_key = v_key AND r.status = 'queued';
    IF NOT FOUND THEN
      INSERT INTO public.project_update_runs (run_key, source_type, trigger, params, not_before)
      VALUES (v_key, 'whatsapp_group', 'whatsapp', jsonb_build_object('chat_wid', NEW.chat_wid),
              now() + make_interval(secs => s.whatsapp_debounce_seconds))
      ON CONFLICT (run_key) WHERE status IN ('queued','running') DO NOTHING;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'tg_chat_messages_project_update: % (%)', SQLERRM, SQLSTATE;
  END;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public."tg_chat_messages_project_update"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_chat_messages_project_update"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_client_pref_proposals_bump_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  NEW.version := coalesce(OLD.version, 0) + 1;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION public."tg_client_pref_proposals_bump_version"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.tg_document_links_role_only_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.file_id   IS DISTINCT FROM OLD.file_id
     OR NEW.model_id  IS DISTINCT FROM OLD.model_id
     OR NEW.record_id IS DISTINCT FROM OLD.record_id THEN
    RAISE EXCEPTION 'document_links: a link may not be retargeted in place'
      USING HINT = 'Delete the link and create a new one. Phase 2 converges the old target only on delete.',
            ERRCODE = 'check_violation';
  END IF;
  -- Who made the link is history, like files.uploaded_by_user_id.
  NEW.created_by_user_id := OLD.created_by_user_id;
  NEW.created_at         := OLD.created_at;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_document_links_role_only_update"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.tg_document_links_sync_file_links()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET jit TO 'off'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.file_links_mark_dirty(OLD.model_id, OLD.record_id);
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.model_id  IS NOT DISTINCT FROM NEW.model_id
       AND OLD.record_id IS NOT DISTINCT FROM NEW.record_id
       AND OLD.file_id   IS NOT DISTINCT FROM NEW.file_id THEN
      RETURN NULL;
    END IF;
    PERFORM public.file_links_mark_dirty(OLD.model_id, OLD.record_id);
  END IF;
  PERFORM public.file_links_mark_dirty(NEW.model_id, NEW.record_id);
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_document_links_sync_file_links"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_document_links_sync_file_links"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_file_links_drain()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET jit TO 'off'
AS $function$
BEGIN
  PERFORM public.file_links_drain_dirty();
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_file_links_drain"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_file_links_drain"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_file_links_fill_authz()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET jit TO 'off'
AS $function$
BEGIN
  SELECT f.uploaded_by_user_id, f.folder_id, f.confidentiality
    INTO NEW.uploaded_by_user_id, NEW.folder_id, NEW.confidentiality
    FROM public.files f
   WHERE f.id = NEW.file_id;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_file_links_fill_authz"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_file_links_fill_authz"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_file_links_refresh_search()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE public.files SET linked_search_text = public.wassell_file_linked_search(OLD.file_id)
     WHERE id = OLD.file_id;
    RETURN OLD;
  END IF;
  UPDATE public.files SET linked_search_text = public.wassell_file_linked_search(NEW.file_id)
   WHERE id = NEW.file_id;
  IF TG_OP = 'UPDATE' AND NEW.file_id IS DISTINCT FROM OLD.file_id THEN
    UPDATE public.files SET linked_search_text = public.wassell_file_linked_search(OLD.file_id)
     WHERE id = OLD.file_id;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."tg_file_links_refresh_search"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_file_links_refresh_search"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_file_views_touch()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_file_views_touch"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.tg_files_autoregister_library()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  PERFORM public.mos_register_record_file(NEW.id);
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_files_autoregister_library"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_files_autoregister_library"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_files_enqueue_enrichment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.origin = 'social_intake' THEN RETURN NEW; END IF;
  PERFORM public.file_enrichment_enqueue(NEW.id, 'upload');
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."tg_files_enqueue_enrichment"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_files_enqueue_enrichment"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_files_fill_business_metadata()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_conf text;
BEGIN
  IF NEW.title IS NULL OR btrim(NEW.title) = '' THEN
    NEW.title := COALESCE(
      NULLIF(btrim(regexp_replace(COALESCE(NEW.original_name,''), '\.[A-Za-z0-9]{1,8}$', '')), ''),
      NULLIF(btrim(COALESCE(NEW.original_name,'')), ''),
      'file-' || left(NEW.id::text, 8));
  END IF;

  IF NEW.owner_user_id IS NULL THEN
    NEW.owner_user_id := NEW.uploaded_by_user_id;
  END IF;

  IF NEW.document_type IS NULL THEN
    NEW.document_type := CASE NEW.kind
                           WHEN 'image' THEN 'gallery_image'
                           WHEN 'video' THEN 'video'
                           ELSE 'other'
                         END;
  END IF;

  IF TG_OP = 'INSERT' AND NEW.confidentiality = 'internal' THEN
    SELECT t.default_confidentiality INTO v_conf
      FROM public.file_document_types t WHERE t.value = NEW.document_type;
    IF v_conf IS NOT NULL AND v_conf <> 'internal' THEN
      NEW.confidentiality := v_conf;
    END IF;
  END IF;

  IF NEW.status = 'archived' AND NEW.archived_at IS NULL THEN
    NEW.archived_at := now();
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_files_fill_business_metadata"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_files_fill_business_metadata"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_files_push_authz()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET jit TO 'off'
AS $function$
BEGIN
  IF OLD.uploaded_by_user_id IS NOT DISTINCT FROM NEW.uploaded_by_user_id
     AND OLD.folder_id       IS NOT DISTINCT FROM NEW.folder_id
     AND OLD.confidentiality IS NOT DISTINCT FROM NEW.confidentiality THEN
    RETURN NULL;
  END IF;

  UPDATE public.file_links l
     SET uploaded_by_user_id = NEW.uploaded_by_user_id,
         folder_id           = NEW.folder_id,
         confidentiality     = NEW.confidentiality
   WHERE l.file_id = NEW.id
     AND (l.uploaded_by_user_id IS DISTINCT FROM NEW.uploaded_by_user_id
       OR l.folder_id           IS DISTINCT FROM NEW.folder_id
       OR l.confidentiality     IS DISTINCT FROM NEW.confidentiality);
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_files_push_authz"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_files_push_authz"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_files_sync_file_links()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET jit TO 'off'
AS $function$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD.model_id  IS NOT DISTINCT FROM NEW.model_id
     AND OLD.record_id IS NOT DISTINCT FROM NEW.record_id THEN
    RETURN NULL;                                   -- cheapest exit
  END IF;

  IF TG_OP <> 'INSERT' THEN
    PERFORM public.file_links_mark_dirty(OLD.model_id, OLD.record_id);
  END IF;
  PERFORM public.file_links_mark_dirty(NEW.model_id, NEW.record_id);
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_files_sync_file_links"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_files_sync_file_links"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_files_sync_primary_subject()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.document_type IS NOT NULL THEN
    INSERT INTO public.file_subjects (file_id, subject)
    VALUES (NEW.id, NEW.document_type)
    ON CONFLICT (file_id, subject) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_files_sync_primary_subject"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_files_sync_primary_subject"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_followups_after_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_type    text;
  v_client  text;
  v_status  text;
  v_old_st  text;
  v_result  text;
  v_due     text;
  v_lead    public.sales_campaign_leads%ROWTYPE;
BEGIN
  IF NEW.model_id IS DISTINCT FROM public._sales_followups_model_id() THEN RETURN NULL; END IF;
  BEGIN
    v_type   := COALESCE(NEW.data->'followup_type'->>0, NEW.data->>'followup_type');
    v_client := public._followup_client_id_of(NEW.data);
    v_status := COALESCE(NULLIF(NEW.data->>'followup_status', ''), 'open');

    -- One open WhatsApp task per client: a NEW one supersedes the older ones
    -- (e.g. «interested» on a call used to add a second WhatsApp task).
    IF TG_OP = 'INSERT' AND v_type = 'whatsapp_follow_up' AND v_status IN ('open', 'in_progress') AND v_client IS NOT NULL THEN
      UPDATE public.records f
         SET data = (f.data - 'whatsapp_state') || jsonb_build_object(
               'followup_status', 'cancelled', 'cancel_reason', 'superseded_by_newer_whatsapp_task',
               'cancelled_at', public._iso_utc(now()), 'cancelled_by_system', true,
               'superseded_by_followup_id', NEW.id::text)
       WHERE f.model_id = NEW.model_id AND f.id <> NEW.id
         AND public._followup_client_id_of(f.data) = v_client
         AND f.created_at <= NEW.created_at
         AND COALESCE(NULLIF(f.data->>'followup_status', ''), 'open') IN ('open', 'in_progress')
         AND COALESCE(f.data->'followup_type'->>0, f.data->>'followup_type') = 'whatsapp_follow_up';
    END IF;

    -- The campaign call was closed.
    IF TG_OP = 'UPDATE' AND v_type = 'appointment_booking_call' AND COALESCE(NEW.data->>'campaign_day', '') <> '' THEN
      v_old_st := COALESCE(NULLIF(OLD.data->>'followup_status', ''), 'open');
      IF v_old_st IN ('open', 'in_progress') AND v_status IN ('completed', 'cancelled', 'skipped') THEN
        SELECT * INTO v_lead FROM public.sales_campaign_leads WHERE call_task_id = NEW.id FOR UPDATE;
        IF FOUND THEN
          v_result := NULLIF(NEW.data->>'call_result', '');
          UPDATE public.sales_campaign_leads
             SET status = CASE WHEN v_status <> 'completed' THEN 'done'
                               WHEN v_result = 'no_answer' THEN 'no_answer' ELSE 'called' END,
                 called_at = CASE WHEN v_status = 'completed' THEN now() ELSE called_at END,
                 call_result = v_result, updated_at = now()
           WHERE client_id = v_lead.client_id;

          -- What the booking-call workflow's no-answer branch did (that branch
          -- now skips campaign calls so it does not book a second call).
          IF v_status = 'completed' AND v_result = 'no_answer' THEN
            UPDATE public.records
               SET data = data || jsonb_build_object('client_stage', 'الاتصال لحجز موعد', 'client_status', 'لا يوجد رد')
             WHERE id = v_lead.client_id;
          END IF;

          -- No answer: no second call. WhatsApp the next working day, unless a
          -- WhatsApp task is already open (this morning's message keeps going).
          IF v_status = 'completed' AND v_result = 'no_answer'
             AND NOT EXISTS (SELECT 1 FROM public.records f
                              WHERE f.model_id = NEW.model_id AND public._followup_client_id_of(f.data) = v_client
                                AND COALESCE(NULLIF(f.data->>'followup_status', ''), 'open') IN ('open', 'in_progress')
                                AND COALESCE(f.data->'followup_type'->>0, f.data->>'followup_type') = 'whatsapp_follow_up') THEN
            v_due := public._iso_utc((public.sales_campaign_next_workday(((now() AT TIME ZONE 'Asia/Riyadh')::date) + 1)
                                      + time '10:00') AT TIME ZONE 'Asia/Riyadh');
            INSERT INTO public.records (id, model_id, data, created_by_user_id)
            VALUES (gen_random_uuid(), NEW.model_id, jsonb_build_object(
                      'client_id', v_client,
                      'sales_rep', COALESCE(NEW.data->'sales_rep'->>0, NEW.data->>'sales_rep'),
                      'followup_type', jsonb_build_array('whatsapp_follow_up'),
                      'followup_status', 'open', 'followup_number', 1, 'whatsapp_attempt_number', 1,
                      'scheduled_datetime', v_due, 'campaign_message', 'no_answer',
                      'previous_followup_id', NEW.id::text, 'creation_source', 'old_lead_no_answer'),
                    NULL);
          END IF;
        END IF;
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'tg_followups_after_write % (%): %', NEW.id, SQLSTATE, SQLERRM;
  END;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_followups_after_write"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_followups_after_write"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_followups_campaign_no_second_call()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.model_id IS DISTINCT FROM public._sales_followups_model_id() THEN RETURN NEW; END IF;
  BEGIN
    IF COALESCE(NEW.data->'followup_type'->>0, NEW.data->>'followup_type') = 'appointment_booking_call'
       AND COALESCE(NEW.data->>'campaign_day', '') = ''
       AND EXISTS (SELECT 1 FROM public.sales_campaign_leads l
                    WHERE l.client_id::text = public._followup_client_id_of(NEW.data)
                      AND l.status = 'no_answer') THEN
      NEW.data := NEW.data || jsonb_build_object(
        'followup_status', 'cancelled', 'cancel_reason', 'old_lead_no_second_call',
        'cancelled_at', public._iso_utc(now()), 'cancelled_by_system', true);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'tg_followups_campaign_no_second_call: %', SQLERRM;
  END;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_followups_campaign_no_second_call"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_followups_campaign_no_second_call"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_followups_sales_rep_heal()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_rep text;
BEGIN
  IF NEW.model_id IS DISTINCT FROM public._sales_followups_model_id() THEN RETURN NEW; END IF;
  BEGIN
    v_rep := NULLIF(COALESCE(NEW.data->'sales_rep'->>0, NEW.data->>'sales_rep'), '');
    IF v_rep IS NULL OR v_rep !~* '^[0-9a-f-]{36}$'
       OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = v_rep::uuid AND u.is_active) THEN
      NEW.data := NEW.data || jsonb_build_object('sales_rep', public.wassell_default_sales_rep()::text);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'tg_followups_sales_rep_heal: %', SQLERRM;
  END;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_followups_sales_rep_heal"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_followups_sales_rep_heal"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_listing_sources_touch()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN NEW.updated_at := now(); RETURN NEW; END $function$;
REVOKE ALL ON FUNCTION public."tg_listing_sources_touch"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.tg_log_chat_status_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_chats  uuid;
  v_claims json;
BEGIN
  SELECT id INTO v_chats FROM public.models WHERE name = 'chats' LIMIT 1;
  IF NEW.model_id IS DISTINCT FROM v_chats THEN RETURN NEW; END IF;

  BEGIN
    v_claims := current_setting('request.jwt.claims', true)::json;
  EXCEPTION WHEN OTHERS THEN
    v_claims := NULL;
  END;

  INSERT INTO public.chat_status_log (
    chat_record_id, chat_wid, old_status, new_status, last_flow, last_msg_at,
    db_role, jwt_email, jwt_sub, jwt_role, txid)
  VALUES (
    NEW.id,
    NEW.data->>'wid',
    OLD.data->>'status',
    NEW.data->>'status',
    NEW.data->>'last_message_flow',
    NEW.data->>'last_message_at',
    current_user,
    v_claims->>'email',
    v_claims->>'sub',
    v_claims->>'role',
    txid_current());

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_log_chat_status_change"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_log_chat_status_change"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_mirror_outbox_touch()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN NEW.updated_at := now(); RETURN NEW; END $function$;
REVOKE ALL ON FUNCTION public."tg_mirror_outbox_touch"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.tg_mkt_content_enrichment_sync_file_links()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET jit TO 'off'
AS $function$
DECLARE v_ap uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.primary_project_id IS NOT DISTINCT FROM NEW.primary_project_id
     AND OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mkt_content_media m WHERE m.content_post_id = NEW.content_post_id AND m.file_id IS NOT NULL) THEN
    RETURN NULL;
  END IF;
  SELECT id INTO v_ap FROM public.models WHERE name = 'all_projects';
  IF v_ap IS NULL THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND OLD.primary_project_id IS NOT NULL THEN
    PERFORM public.file_links_mark_dirty(v_ap, OLD.primary_project_id);
  END IF;
  IF NEW.primary_project_id IS NOT NULL THEN
    PERFORM public.file_links_mark_dirty(v_ap, NEW.primary_project_id);
  END IF;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public."tg_mkt_content_enrichment_sync_file_links"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_mkt_content_enrichment_sync_file_links"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_mkt_content_media_sync_file_links()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET jit TO 'off'
AS $function$
DECLARE v_ap uuid; v_project uuid; v_post uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.file_id IS NOT DISTINCT FROM NEW.file_id THEN RETURN NULL; END IF;
  v_post := CASE WHEN TG_OP = 'DELETE' THEN OLD.content_post_id ELSE NEW.content_post_id END;
  IF (TG_OP = 'DELETE' AND OLD.file_id IS NULL) THEN RETURN NULL; END IF;
  SELECT id INTO v_ap FROM public.models WHERE name = 'all_projects';
  SELECT e.primary_project_id INTO v_project FROM public.mkt_content_enrichment e WHERE e.content_post_id = v_post;
  IF v_ap IS NULL OR v_project IS NULL THEN RETURN NULL; END IF;
  PERFORM public.file_links_mark_dirty(v_ap, v_project);
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public."tg_mkt_content_media_sync_file_links"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_mkt_content_media_sync_file_links"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_mkt_enrichment_enqueue_social_file()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.status = 'done' AND NEW.primary_project_id IS NOT NULL THEN
    PERFORM public.social_file_enqueue(NEW.content_post_id, 'attribution');
  END IF;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public."tg_mkt_enrichment_enqueue_social_file"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_mkt_enrichment_enqueue_social_file"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_mkt_media_enqueue_social_file()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.download_status = 'stored' AND NEW.file_id IS NULL AND NEW.media_kind IN ('image','video') THEN
    PERFORM public.social_file_enqueue(NEW.content_post_id, 'media_stored');
  END IF;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public."tg_mkt_media_enqueue_social_file"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_mkt_media_enqueue_social_file"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_models_refresh_translation_policies()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM refresh_model_translation_policies(OLD.id);
    RETURN OLD;
  END IF;
  PERFORM refresh_model_translation_policies(NEW.id);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'translation policy refresh failed for model %: %', COALESCE(NEW.id, OLD.id), SQLERRM;
  RETURN COALESCE(NEW, OLD);
END $function$;
REVOKE ALL ON FUNCTION public."tg_models_refresh_translation_policies"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_models_refresh_translation_policies"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_mos_assets_sync_file_links()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET jit TO 'off'
AS $function$
DECLARE v_ap uuid;
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD.file_id    IS NOT DISTINCT FROM NEW.file_id
     AND OLD.project_id IS NOT DISTINCT FROM NEW.project_id THEN
    RETURN NULL;                                   -- cheapest exit
  END IF;

  SELECT id INTO v_ap FROM public.models WHERE name = 'all_projects';
  IF v_ap IS NULL THEN RETURN NULL; END IF;

  IF TG_OP <> 'INSERT' THEN
    PERFORM public.file_links_mark_dirty(v_ap, OLD.project_id);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM public.file_links_mark_dirty(v_ap, NEW.project_id);
  END IF;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_mos_assets_sync_file_links"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_mos_assets_sync_file_links"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_office_outreach_job_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_oo uuid;
BEGIN
  IF NEW.reference IS NULL OR NEW.reference NOT LIKE 'office_outreach:%' THEN RETURN NEW; END IF;
  v_oo := substring(NEW.reference FROM 17)::uuid;

  IF NEW.status = 'sent' AND OLD.status IS DISTINCT FROM 'sent' THEN
    UPDATE office_outreach SET status = 'sent', sent_at = COALESCE(NEW.finished_at, now()), error = NULL WHERE id = v_oo;
  ELSIF NEW.status = 'failed' AND OLD.status IS DISTINCT FROM 'failed' THEN
    UPDATE office_outreach SET status = 'failed', error = left(NEW.error_message, 500) WHERE id = v_oo;
  ELSIF NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' THEN
    UPDATE office_outreach SET status = 'cancelled', error = COALESCE(error, left(NEW.error_message, 500))
     WHERE id = v_oo AND status = 'queued';
  END IF;

  IF NEW.error_message IS NOT NULL
     AND NEW.error_message IS DISTINCT FROM OLD.error_message
     AND NEW.error_message ~ '(error 46[3]|error 475|cold_outreach_locked)' THEN
    UPDATE office_outreach_settings
       SET paused_until = now() + interval '24 hours',
           pause_reason = CASE WHEN NEW.error_message ~ 'error 475' THEN 'whatsapp_475_cap' ELSE 'whatsapp_463_lock' END,
           half_cap_until = office_outreach_riyadh_today() + 1,
           updated_at = now()
     WHERE id = 1;
    UPDATE scheduled_whatsapp_jobs
       SET status = 'cancelled', error_message = 'paused: WhatsApp restricted the outreach line', finished_at = now()
     WHERE device_id = NEW.device_id AND status = 'queued'
       AND reference LIKE 'office_outreach:%';
    UPDATE office_outreach SET status = 'cancelled', error = 'paused: WhatsApp restricted the outreach line'
     WHERE device_id = NEW.device_id AND status = 'queued';
    RAISE WARNING 'office outreach PAUSED on % for 24h: %', NEW.device_id, left(NEW.error_message, 200);
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."tg_office_outreach_job_sync"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_office_outreach_job_sync"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_office_outreach_reply()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_ph text; v_body text;
BEGIN
  v_ph := ksa_phone_canon(NEW.from_phone);
  IF v_ph IS NULL OR v_ph = '' THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM office_outreach WHERE office_phone = v_ph AND status = 'sent') THEN RETURN NEW; END IF;
  v_body := COALESCE(NULLIF(btrim(NEW.body), ''), NULLIF(btrim(NEW.transcript), ''), '[' || COALESCE(NEW.kind, 'media') || ']');
  UPDATE office_outreach SET replied_at = COALESCE(NEW.date, now()), reply_preview = left(v_body, 300)
   WHERE office_phone = v_ph AND status = 'sent' AND replied_at IS NULL;
  IF v_body ~* '(^|\s)(إيقاف|ايقاف|stop|لا ترسل|لا تراسل|لا تتواصل|الغاء الاشتراك|إلغاء الاشتراك)(\s|$|[.!،])' THEN
    INSERT INTO office_do_not_contact (phone, reason, source) VALUES (v_ph, left(v_body, 200), 'reply')
    ON CONFLICT (phone) DO NOTHING;
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'office outreach reply match failed for message %: %', NEW.id, SQLERRM;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."tg_office_outreach_reply"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_office_outreach_reply"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_officer_upgrade_marketer_projects()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.records p
     SET data = jsonb_set(p.data, '{project_classification}', '"our_projects"')
   WHERE p.model_id = '220c49b9-de57-492d-9eca-c0d9f54fd40f'::uuid
     AND p.data->>'developer' = NEW.data->>'developer'
     AND p.data->>'project_classification' = 'riva_projects';
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."tg_officer_upgrade_marketer_projects"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_officer_upgrade_marketer_projects"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_portal_jobs_sync_registration()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_reg      public.client_portal_registrations;
  v_new      text;
  v_proj     text := NULLIF(NEW.lead_data->>'project_name', '');
  v_as       text := NULLIF(NEW.lead_data->>'project', '');
  v_via      text := CASE WHEN NEW.origin = 'auto' THEN 'auto' ELSE 'manual_run' END;
  v_ar       text;
  v_en       text;
  v_err      text := split_part(COALESCE(NEW.error_message, ''), E'\n', 1);
BEGIN
  IF NEW.kind <> 'register' OR NEW.client_record_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;

  INSERT INTO public.client_portal_registrations (client_record_id, portal_record_id)
  VALUES (NEW.client_record_id, NEW.portal_record_id)
  ON CONFLICT (client_record_id, portal_record_id) DO NOTHING;
  SELECT * INTO v_reg FROM public.client_portal_registrations
   WHERE client_record_id = NEW.client_record_id AND portal_record_id = NEW.portal_record_id
   FOR UPDATE;

  v_new := v_reg.our_status;
  IF NEW.status IN ('queued','running','awaiting_input') THEN
    IF v_reg.our_status NOT IN ('registered','already_registered') THEN v_new := 'registering'; END IF;
  ELSIF NEW.status = 'done' THEN
    v_new := 'registered';
    v_ar := 'سُجّل العميل في البوابة' || COALESCE(' — ' || v_proj, '');
    v_en := 'Registered in the portal' || COALESCE(' — ' || v_proj, '');
  ELSIF NEW.status = 'already_registered' THEN
    IF v_reg.our_status <> 'registered' THEN v_new := 'already_registered'; END IF;
    v_ar := 'البوابة أفادت أن العميل مسجّل لدى وسيط آخر';
    v_en := 'The portal says the client is already another broker''s';
  ELSIF NEW.status = 'failed' THEN
    IF v_reg.our_status NOT IN ('registered','already_registered') THEN
      v_new := CASE WHEN NEW.result->>'skip_reason' = 'no_owner' THEN 'not_registered' ELSE 'failed' END;
    END IF;
    v_ar := 'فشلت محاولة التسجيل' || CASE WHEN v_err <> '' THEN ': ' || v_err ELSE '' END;
    v_en := 'Registration attempt failed' || CASE WHEN split_part(COALESCE(NEW.error_message,''), E'\n', 2) <> ''
                                                 THEN ': ' || split_part(NEW.error_message, E'\n', 2) ELSE '' END;
  ELSIF NEW.status = 'cancelled' THEN
    IF v_reg.our_status = 'registering' THEN
      v_new := CASE WHEN v_reg.registered_at IS NOT NULL THEN 'registered' ELSE 'not_registered' END;
    END IF;
    IF NEW.result->>'skip_reason' = 'already_registered_by_us' THEN
      v_ar := 'تُخطّيت محاولة التسجيل — العميل مسجّل لدينا في هذه البوابة مسبقاً';
      v_en := 'Registration attempt skipped — the client is already registered by us in this portal';
    ELSE
      v_ar := 'أُلغيت محاولة التسجيل';
      v_en := 'Registration attempt cancelled';
    END IF;
  END IF;

  UPDATE public.client_portal_registrations r
     SET our_status            = v_new,
         project_names         = CASE WHEN v_proj IS NOT NULL AND NOT (v_proj = ANY(r.project_names))
                                      THEN r.project_names || v_proj ELSE r.project_names END,
         registered_as         = CASE WHEN NEW.status = 'done' AND v_as IS NOT NULL AND NOT (v_as = ANY(r.registered_as))
                                      THEN r.registered_as || v_as ELSE r.registered_as END,
         registered_at         = CASE WHEN NEW.status = 'done' THEN COALESCE(r.registered_at, NEW.finished_at, now()) ELSE r.registered_at END,
         registered_via        = CASE WHEN NEW.status = 'done' AND r.registered_via IS NULL THEN v_via ELSE r.registered_via END,
         registered_by_user_id = CASE WHEN NEW.status = 'done' AND r.registered_by_user_id IS NULL THEN NEW.user_id ELSE r.registered_by_user_id END,
         last_job_id           = NEW.id,
         updated_at            = now()
   WHERE r.id = v_reg.id;

  IF v_ar IS NOT NULL THEN
    INSERT INTO public.client_portal_registration_events
      (registration_id, kind, our_status, summary_ar, summary_en, job_id, actor_user_id)
    VALUES (v_reg.id, 'run', v_new, v_ar, v_en, NEW.id, NEW.user_id);
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."tg_portal_jobs_sync_registration"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_portal_jobs_sync_registration"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_project_public_content_touch()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_project_public_content_touch"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.tg_project_upgrade_if_developer_has_officer()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.data->>'developer' IS NOT NULL AND NEW.data->>'developer' <> '' AND EXISTS (
      SELECT 1 FROM public.records o
       WHERE o.model_id = '026855a4-02cb-41de-b9b5-91c0eee331a9'::uuid
         AND o.data->>'developer' = NEW.data->>'developer'
         AND COALESCE((o.data->>'is_active'), 'true') <> 'false'
  ) THEN
    NEW.data := jsonb_set(NEW.data, '{project_classification}', '"our_projects"');
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."tg_project_upgrade_if_developer_has_officer"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_project_upgrade_if_developer_has_officer"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_records_capture_workflow_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_model    uuid;
  v_event    text;
  v_old      jsonb;
  v_new      jsonb;
  v_changed  text[];
  v_depth    int;
  v_origin   uuid;
  v_parent   uuid;
  v_max      int := 5;
BEGIN
  IF COALESCE(current_setting('wassell.system_write', true), '') <> '' THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'DELETE' THEN
    v_model := OLD.model_id; v_event := 'delete'; v_old := OLD.data; v_new := NULL;
  ELSIF TG_OP = 'INSERT' THEN
    v_model := NEW.model_id; v_event := 'create'; v_old := NULL; v_new := NEW.data;
  ELSE
    v_model := NEW.model_id; v_event := 'update'; v_old := OLD.data; v_new := NEW.data;
  END IF;

  PERFORM 1 FROM public.workflow_capture_models WHERE model_id = v_model AND enabled = true;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF v_event = 'update' AND v_old IS NOT DISTINCT FROM v_new THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(array_agg(k), '{}') INTO v_changed
    FROM (
      SELECT DISTINCT k FROM (
        SELECT jsonb_object_keys(COALESCE(v_old, '{}'::jsonb)) AS k
        UNION
        SELECT jsonb_object_keys(COALESCE(v_new, '{}'::jsonb))
      ) ks
      WHERE (v_old -> k) IS DISTINCT FROM (v_new -> k)
    ) d;

  v_depth  := COALESCE(NULLIF(current_setting('wassell.workflow_depth', true), '')::int, 0);
  v_origin := NULLIF(current_setting('wassell.workflow_origin_run', true), '')::uuid;
  v_parent := NULLIF(current_setting('wassell.workflow_parent_job', true), '')::uuid;

  IF v_depth > v_max THEN
    INSERT INTO public.workflow_jobs
      (model_id, record_id, trigger_event, previous_data, new_data, changed_fields,
       actor_user_id, depth, parent_job_id, origin_run_id, status, skip_reason)
    VALUES
      (v_model, COALESCE(NEW.id, OLD.id), v_event, v_old, v_new, v_changed,
       auth.uid(), v_depth, v_parent, v_origin, 'skipped',
       'max_workflow_depth_exceeded (' || v_depth || ' > ' || v_max || ')');
    RETURN NULL;
  END IF;

  INSERT INTO public.workflow_jobs
    (model_id, record_id, trigger_event, previous_data, new_data, changed_fields,
     actor_user_id, depth, parent_job_id, origin_run_id, idempotency_key)
  VALUES
    (v_model, COALESCE(NEW.id, OLD.id), v_event, v_old, v_new, v_changed,
     auth.uid(), v_depth, v_parent, v_origin,
     md5(COALESCE(NEW.id, OLD.id)::text || ':' || v_event || ':' || v_depth::text || ':' ||
         md5(COALESCE(v_new, v_old, '{}'::jsonb)::text)));

  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public."tg_records_capture_workflow_event"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_records_capture_workflow_event"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_records_converge_wa_tasks()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_followups uuid;
  v_client text;
BEGIN
  SELECT id INTO v_followups FROM models WHERE name = 'followups' LIMIT 1;
  IF NEW.model_id IS DISTINCT FROM v_followups THEN RETURN NEW; END IF;

  IF NOT ( (jsonb_typeof(NEW.data->'followup_type') = 'array' AND NEW.data->'followup_type' ? 'whatsapp_follow_up')
        OR NEW.data->>'followup_type' = 'whatsapp_follow_up' ) THEN
    RETURN NEW;
  END IF;

  v_client := NULLIF(NEW.data->>'client_id', '');
  IF v_client IS NULL THEN RETURN NEW; END IF;

  UPDATE records r
  SET data = (r.data - 'whatsapp_state')
    || jsonb_build_object(
         'followup_status',     'cancelled',
         'cancel_reason',       'superseded_by_newer_whatsapp_task',
         'cancelled_at',        to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
         'cancelled_by_system', true)
  WHERE r.model_id = v_followups
    AND r.id <> NEW.id
    AND r.data->>'client_id' = v_client
    AND COALESCE(NULLIF(r.data->>'followup_status', ''), 'open') IN ('open', 'in_progress')
    AND ( (jsonb_typeof(r.data->'followup_type') = 'array' AND r.data->'followup_type' ? 'whatsapp_follow_up')
       OR r.data->>'followup_type' = 'whatsapp_follow_up' );

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_records_converge_wa_tasks"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_records_converge_wa_tasks"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_records_dedup_noshow_recovery()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_followups uuid;
  v_appt text;
BEGIN
  SELECT id INTO v_followups FROM models WHERE name = 'followups' LIMIT 1;
  IF NEW.model_id IS DISTINCT FROM v_followups THEN RETURN NEW; END IF;

  IF NOT ( (jsonb_typeof(NEW.data->'followup_type') = 'array' AND NEW.data->'followup_type' ? 'no_show_recovery_call')
        OR NEW.data->>'followup_type' = 'no_show_recovery_call' ) THEN
    RETURN NEW;
  END IF;

  v_appt := NULLIF(NEW.data->>'appointment_id', '');
  IF v_appt IS NULL THEN RETURN NEW; END IF;

  IF EXISTS (
    SELECT 1 FROM records r
    WHERE r.model_id = v_followups
      AND r.data->>'appointment_id' = v_appt
      AND ( (jsonb_typeof(r.data->'followup_type') = 'array' AND r.data->'followup_type' ? 'no_show_recovery_call')
         OR r.data->>'followup_type' = 'no_show_recovery_call' )
  ) THEN
    RETURN NULL;
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_records_dedup_noshow_recovery"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_records_dedup_noshow_recovery"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_records_enqueue_call_analysis()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_terminal CONSTANT text[] := ARRAY['completed','no_answer','missed','rejected_by_callee','rejected_by_caller','failed','cancelled'];
BEGIN
  IF NEW.model_id IS DISTINCT FROM public._sales_phone_calls_model_id() THEN RETURN NEW; END IF;
  -- Operator 2026-10-05: call results are always set by a human.
  IF NOT COALESCE((SELECT call_result_ai FROM public.ai_automation_settings WHERE id = 1), false) THEN RETURN NEW; END IF;
  IF NEW.data->>'direction' IS DISTINCT FROM 'outbound' THEN RETURN NEW; END IF;
  IF NOT (COALESCE(NEW.data->>'status','') = ANY (v_terminal)) THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE'
     AND OLD.data->>'status' IS NOT DISTINCT FROM NEW.data->>'status'
     AND OLD.data->>'transcription_text' IS NOT DISTINCT FROM NEW.data->>'transcription_text'
     AND OLD.data->>'client_link' IS NOT DISTINCT FROM NEW.data->>'client_link'
  THEN RETURN NEW; END IF;

  PERFORM public.call_result_suggestion_enqueue(NEW.id);
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_records_enqueue_call_analysis"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_records_enqueue_call_analysis"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_records_enqueue_push()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_followups_model uuid;
  v_rep             uuid;
  v_type            text;
  v_stage           text;
  v_client          uuid;
  v_name            text;
  v_old_state       text;
  v_new_state       text;
  v_status          text;
  v_hot_on          boolean;
  v_replied_on      boolean;
BEGIN
  SELECT id INTO v_followups_model FROM models WHERE name = 'followups';
  IF v_followups_model IS NULL OR NEW.model_id <> v_followups_model THEN
    RETURN NULL;
  END IF;

  BEGIN

  -- Read the switch once. Missing row ⇒ treat both as ON, so a deleted settings
  -- row degrades to today's behaviour rather than silently muting every alert.
  SELECT COALESCE(s.hot_lead_enabled, true), COALESCE(s.customer_replied_enabled, true)
    INTO v_hot_on, v_replied_on
    FROM push_builtin_settings s WHERE s.id = 1;
  v_hot_on     := COALESCE(v_hot_on, true);
  v_replied_on := COALESCE(v_replied_on, true);

  IF NOT v_hot_on AND NOT v_replied_on THEN
    RETURN NULL;   -- both built-ins off; nothing to do
  END IF;

  v_rep := NULLIF(
    CASE jsonb_typeof(NEW.data->'sales_rep')
      WHEN 'array'  THEN NEW.data->'sales_rep'->>0
      WHEN 'string' THEN NEW.data->>'sales_rep'
    END, '')::uuid;
  IF v_rep IS NULL THEN RETURN NULL; END IF;

  v_status := COALESCE(NULLIF(NEW.data->>'followup_status', ''), 'open');
  IF v_status IN ('completed', 'cancelled', 'skipped') THEN RETURN NULL; END IF;

  v_client := NULLIF(
    CASE jsonb_typeof(NEW.data->'client_id')
      WHEN 'array'  THEN NEW.data->'client_id'->>0
      WHEN 'string' THEN NEW.data->>'client_id'
    END, '')::uuid;

  v_name := NULLIF(NEW.data->>'client_name', '');
  IF v_name IS NULL AND v_client IS NOT NULL THEN
    SELECT NULLIF(r.data->>'client_name', '') INTO v_name FROM records r WHERE r.id = v_client;
  END IF;
  v_name := COALESCE(v_name, 'عميل');

  IF TG_OP = 'INSERT' THEN
    IF NOT v_hot_on THEN RETURN NULL; END IF;

    v_type := CASE jsonb_typeof(NEW.data->'followup_type')
                WHEN 'array'  THEN NEW.data->'followup_type'->>0
                WHEN 'string' THEN NEW.data->>'followup_type'
              END;

    IF v_type = 'appointment_booking_call'
       AND COALESCE(NULLIF(NEW.data->>'escalation_reason', ''), '') = ''
       AND COALESCE(NULLIF(NEW.data->>'previous_followup_id', ''), '') = ''
    THEN
      SELECT r.data->>'client_stage' INTO v_stage FROM records r WHERE r.id = v_client;

      IF (v_stage IS NULL OR v_stage = 'جديد')
         AND NOT EXISTS (
           SELECT 1 FROM records o
            WHERE o.model_id = v_followups_model
              AND o.id <> NEW.id
              AND o.created_at <= NEW.created_at
              AND (CASE jsonb_typeof(o.data->'client_id')
                     WHEN 'array'  THEN o.data->'client_id'->>0
                     WHEN 'string' THEN o.data->>'client_id'
                   END)::uuid = v_client
              AND (CASE jsonb_typeof(o.data->'followup_type')
                     WHEN 'array'  THEN o.data->'followup_type'->>0
                     WHEN 'string' THEN o.data->>'followup_type'
                   END) = 'appointment_booking_call'
         )
      THEN
        INSERT INTO push_outbox (user_id, kind, title, body, url, tag, dedupe_key)
        VALUES (v_rep, 'hot_lead', '🔥 عميل جديد — اتصل خلال ٥ دقائق', v_name,
                '/model/followups/' || NEW.id || '?returnTo=%2Fsales%2Fmy-tasks',
                'followup-' || NEW.id, 'hot_lead:' || NEW.id)
        ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
      END IF;
    END IF;

    RETURN NULL;
  END IF;

  IF NOT v_replied_on THEN RETURN NULL; END IF;

  v_old_state := CASE
    WHEN COALESCE(OLD.data->>'whatsapp_state', '') <> '' THEN OLD.data->>'whatsapp_state'
    WHEN COALESCE(OLD.data->>'client_messaged_at', '') <> '' THEN 'replied'
    ELSE '' END;
  v_new_state := CASE
    WHEN COALESCE(NEW.data->>'whatsapp_state', '') <> '' THEN NEW.data->>'whatsapp_state'
    WHEN COALESCE(NEW.data->>'client_messaged_at', '') <> '' THEN 'replied'
    ELSE '' END;

  IF v_new_state = 'replied' AND v_old_state <> 'replied' THEN
    INSERT INTO push_outbox (user_id, kind, title, body, url, tag, dedupe_key)
    VALUES (v_rep, 'customer_replied', '💬 العميل رد — دورك الآن', v_name,
            '/model/followups/' || NEW.id || '?returnTo=%2Fsales%2Fmy-tasks',
            'followup-' || NEW.id,
            'replied:' || NEW.id || ':' || COALESCE(NEW.data->>'client_messaged_at', NEW.updated_at::text))
    ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
  END IF;

  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'tg_records_enqueue_push failed for record % : % (%)',
      NEW.id, SQLERRM, SQLSTATE;
  END;

  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_records_enqueue_push"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_records_enqueue_push"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_records_enqueue_translation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_enabled boolean; v_res_enabled boolean; v_debounce int; v_depth int; v_changed text[];
BEGIN
  SELECT s.is_enabled, s.debounce_seconds INTO v_enabled, v_debounce
  FROM translation_settings s WHERE s.id;
  IF NOT COALESCE(v_enabled, false) THEN RETURN NEW; END IF;
  IF COALESCE(current_setting('wassell.system_write', true), '') <> '' THEN RETURN NEW; END IF;
  SELECT r.enabled INTO v_res_enabled FROM translation_resources r WHERE r.resource_kind = 'record';
  IF NOT COALESCE(v_res_enabled, false) THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM translation_field_policies p
                 WHERE p.resource_kind = 'record' AND p.scope_id = NEW.model_id
                   AND p.classification_status = 'confirmed' AND p.treatment <> 'skip') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.data IS NOT DISTINCT FROM NEW.data THEN RETURN NEW; END IF;

  SELECT COALESCE(array_agg(k), '{}') INTO v_changed
  FROM (
    SELECT k FROM jsonb_object_keys(NEW.data) k
    WHERE TG_OP = 'INSERT' OR (OLD.data->k) IS DISTINCT FROM (NEW.data->k)
  ) keys(k)
  WHERE EXISTS (SELECT 1 FROM translation_field_policies p
                WHERE p.resource_kind='record' AND p.scope_id = NEW.model_id
                  AND ( split_part(p.field_path,'[',1) = keys.k
                     OR keys.k = split_part(p.twin_counterpart_path,'|',1)
                     OR keys.k = split_part(p.twin_counterpart_path,'|',2) )
                  AND p.classification_status='confirmed' AND p.treatment <> 'skip');
  IF v_changed = '{}' THEN RETURN NEW; END IF;

  SELECT count(*)::int INTO v_depth FROM translation_jobs WHERE status = 'queued';
  IF v_depth < (SELECT max_queue_depth FROM translation_settings WHERE id) THEN
    INSERT INTO translation_jobs (resource_kind, entity_id, model_id, changed_paths, run_after)
    VALUES ('record', NEW.id, NEW.model_id, v_changed,
            now() + make_interval(secs => COALESCE(v_debounce, 20)))
    ON CONFLICT (resource_kind, entity_id) WHERE status = 'queued'
    DO UPDATE SET
      changed_paths = (SELECT array_agg(DISTINCT x)
                       FROM unnest(translation_jobs.changed_paths || EXCLUDED.changed_paths) x),
      run_after = LEAST(translation_jobs.first_enqueued_at + interval '60 seconds', EXCLUDED.run_after),
      updated_at = now();
  END IF;

  INSERT INTO translation_units (resource_kind, entity_id, field_path, org_id, model_id,
    source_lang, source_rev, generation, dirty, next_retry_at)
  SELECT 'record', NEW.id, p.field_path, '00000000-0000-0000-0000-000000000001', NEW.model_id,
    'und', 'stub', 1, true, now()
  FROM translation_field_policies p
  WHERE p.resource_kind='record' AND p.scope_id = NEW.model_id
    AND p.classification_status='confirmed' AND p.treatment <> 'skip'
    AND p.field_path !~ '\[' AND p.field_path NOT LIKE 'pair:%'
    AND p.field_path = ANY (v_changed)
    AND COALESCE(btrim(NEW.data->>p.field_path),'') <> ''
  ON CONFLICT (resource_kind, entity_id, field_path) DO UPDATE SET
    generation = translation_units.generation + 1, dirty = true,
    next_retry_at = now(), updated_at = now();

  UPDATE translation_units u SET
    generation = u.generation + 1, dirty = true, next_retry_at = now(), updated_at = now()
  WHERE u.resource_kind = 'record' AND u.entity_id = NEW.id
    AND u.field_path ~ '\[' AND split_part(u.field_path,'[',1) = ANY (v_changed);

  UPDATE translation_variants v SET display_text = NULL, display_json = NULL,
    active_revision_id = NULL, state = 'pending'
  WHERE v.resource_kind = 'record' AND v.entity_id = NEW.id
    AND split_part(v.field_path,'[',1) = ANY (v_changed) AND v.role = 'target'
    AND v.machine_owned;
  UPDATE search_documents SET text_ar = NULL, text_en = NULL, dirty = true, updated_at = now()
  WHERE resource_kind = 'record' AND entity_id = NEW.id;

  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."tg_records_enqueue_translation"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_records_enqueue_translation"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_records_fill_chat_client_owner()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_chats   uuid := (SELECT id FROM public.models WHERE name = 'chats' LIMIT 1);
  v_clients uuid := public._sales_clients_model_id();
  v_cid   text;
  v_uuid  uuid;
  v_owner text;
BEGIN
  IF NEW.model_id IS DISTINCT FROM v_chats THEN
    RETURN NEW;
  END IF;

  v_cid := public._link_client_id_of(NEW.data);
  IF v_cid IS NOT NULL THEN
    BEGIN
      v_uuid := v_cid::uuid;
    EXCEPTION WHEN others THEN
      v_uuid := NULL;
    END;
    IF v_uuid IS NOT NULL THEN
      SELECT CASE
               WHEN jsonb_typeof(c.data->'client_owner') = 'array'
                 THEN nullif(c.data->'client_owner'->>0, '')
               ELSE nullif(c.data->>'client_owner', '')
             END
      INTO v_owner
      FROM public.records c
      WHERE c.id = v_uuid AND c.model_id = v_clients;
    END IF;
  END IF;

  IF v_owner IS NOT NULL THEN
    NEW.data := COALESCE(NEW.data, '{}'::jsonb) || jsonb_build_object('client_owner', v_owner);
  ELSE
    NEW.data := COALESCE(NEW.data, '{}'::jsonb) - 'client_owner';
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_records_fill_chat_client_owner"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_records_fill_chat_client_owner"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_records_fill_client_next_action()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.model_id = public._sales_clients_model_id() THEN
    NEW.data := COALESCE(NEW.data, '{}'::jsonb)
                || public.recalc_client_derived_data(NEW.id, NEW.data->>'client_stage');
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_records_fill_client_next_action"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_records_fill_client_next_action"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_records_fill_project_rollups()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.model_id = public._rollups_all_projects_model_id() THEN
    NEW.data := COALESCE(NEW.data, '{}'::jsonb)
             || public.recalc_project_rollups_data(NEW.id)
             || public.recalc_project_payment_plans_data(NEW.id);
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_records_fill_project_rollups"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_records_fill_project_rollups"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_records_link_call_to_followup()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_calls     uuid := public._sales_phone_calls_model_id();
  v_followups uuid := public._sales_followups_model_id();
  -- Half-width of the evidence window, in seconds. 15 min — see
  -- supabase/migrations/2026-07-30_tighten_call_followup_link_window.sql for the
  -- production measurement behind this number.
  v_window    int  := 900;
  v_client    text;
  v_calltime  timestamptz;
  v_match     uuid;
BEGIN
  IF NEW.model_id IS DISTINCT FROM v_calls THEN RETURN NEW; END IF;
  IF NEW.data->>'direction' IS DISTINCT FROM 'outbound' THEN RETURN NEW; END IF;
  IF nullif(NEW.data->>'linked_followup_id', '') IS NOT NULL THEN RETURN NEW; END IF;

  v_client := nullif(NEW.data->>'client_link', '');
  IF v_client IS NULL OR v_client !~* '^[0-9a-f-]{36}$' THEN RETURN NEW; END IF;

  v_calltime := COALESCE(public.try_timestamptz(NEW.data->>'call_time'), now());

  SELECT f.id INTO v_match
  FROM public.records f
  WHERE f.model_id = v_followups
    AND public._followup_client_id_of(f.data) = v_client
    AND f.data->>'followup_status' = 'completed'
    AND nullif(f.data->>'completed_by_call_id', '') IS NULL
    AND COALESCE(f.data->'followup_type'->>0, f.data->>'followup_type') IS DISTINCT FROM 'whatsapp_follow_up'
    AND public.try_timestamptz(f.data->>'actual_datetime') IS NOT NULL
    AND abs(extract(epoch FROM (public.try_timestamptz(f.data->>'actual_datetime') - v_calltime))) <= v_window
  ORDER BY abs(extract(epoch FROM (public.try_timestamptz(f.data->>'actual_datetime') - v_calltime))) ASC
  LIMIT 1;

  IF v_match IS NULL THEN RETURN NEW; END IF;

  NEW.data := NEW.data || jsonb_build_object('linked_followup_id', v_match::text);

  UPDATE public.records
  SET data = data || jsonb_build_object('completed_by_call_id', NEW.id::text)
  WHERE id = v_match AND model_id = v_followups;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_records_link_call_to_followup"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_records_link_call_to_followup"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_records_missed_call_task()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.model_id IS DISTINCT FROM public._sales_phone_calls_model_id() THEN RETURN NEW; END IF;
  IF NEW.data->>'direction' IS DISTINCT FROM 'inbound' THEN RETURN NEW; END IF;
  IF COALESCE(NEW.data->>'status', '') NOT IN ('missed', 'no_answer') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE'
     AND OLD.data->>'status' IS NOT DISTINCT FROM NEW.data->>'status'
     AND OLD.data->>'client_link' IS NOT DISTINCT FROM NEW.data->>'client_link' THEN
    RETURN NEW;
  END IF;
  BEGIN
    PERFORM public.missed_call_create_task(NEW.id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'missed_call_create_task failed for call % (%): %', NEW.id, SQLSTATE, SQLERRM;
  END;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_records_missed_call_task"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_records_missed_call_task"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_records_purge_translations()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  DELETE FROM translation_units WHERE resource_kind = 'record' AND entity_id = OLD.id;
  DELETE FROM search_documents WHERE resource_kind = 'record' AND entity_id = OLD.id;
  RETURN OLD;
END $function$;
REVOKE ALL ON FUNCTION public."tg_records_purge_translations"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_records_purge_translations"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_records_refresh_linked_search()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  UPDATE public.files f
     SET linked_search_text = public.wassell_file_linked_search(f.id)
   WHERE f.id IN (SELECT l.file_id FROM public.file_links l WHERE l.record_id = NEW.id);
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."tg_records_refresh_linked_search"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_records_refresh_linked_search"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_records_supersede_followups()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_name    text;
  v_event   text;
  v_client  uuid;
  v_terminal text[] := ARRAY['مغلق ناجح','خاسر','غير مؤهل','يريد إيجار','طلب غير مجاب'];
BEGIN
  SELECT name INTO v_name FROM models WHERE id = NEW.model_id;
  IF v_name IS NULL THEN RETURN NEW; END IF;

  IF v_name = 'appointments' THEN
    IF TG_OP <> 'INSERT' THEN RETURN NEW; END IF;
    v_event := 'appointment_created';
    v_client := NULLIF(NEW.data->>'client_id','')::uuid;

  ELSIF v_name = 'visits' THEN
    IF TG_OP <> 'INSERT' THEN RETURN NEW; END IF;
    v_event := 'visit_created';
    v_client := NULLIF(NEW.data->>'client_id','')::uuid;

  ELSIF v_name = 'offer_prices' THEN
    IF TG_OP <> 'INSERT' THEN RETURN NEW; END IF;
    v_event := 'offer_created';
    v_client := NULLIF(NEW.data->>'client_id','')::uuid;

  ELSIF v_name = 'reservations' THEN
    IF TG_OP <> 'INSERT' THEN RETURN NEW; END IF;
    v_event := 'reservation_created';
    v_client := NULLIF(NEW.data->>'client_id','')::uuid;

  ELSIF v_name = 'financing' THEN
    IF TG_OP = 'INSERT' THEN
      NULL;
    ELSIF TG_OP = 'UPDATE' AND (OLD.data->>'financing_status') IS DISTINCT FROM (NEW.data->>'financing_status') THEN
      NULL;
    ELSE
      RETURN NEW;
    END IF;
    IF NEW.data->>'financing_status' = 'completed' THEN
      v_event := 'transfer_started';
    ELSE
      v_event := 'financing_advanced';
    END IF;
    v_client := NULLIF(NEW.data->>'client_id','')::uuid;

  ELSIF v_name = 'ownership_transfer' THEN
    IF TG_OP = 'INSERT' THEN
      v_event := 'transfer_started';
      v_client := NULLIF(NEW.data->>'client_id','')::uuid;
    ELSIF TG_OP = 'UPDATE'
          AND (OLD.data->>'transfer_status') IS DISTINCT FROM (NEW.data->>'transfer_status')
          AND NEW.data->>'transfer_status' = 'completed' THEN
      v_event := 'transfer_completed';
      v_client := NULLIF(NEW.data->>'client_id','')::uuid;
    ELSE
      RETURN NEW;
    END IF;

  ELSIF v_name = 'clients' THEN
    IF TG_OP = 'UPDATE'
       AND (NEW.data->>'client_stage') = ANY(v_terminal)
       AND (OLD.data->>'client_stage') IS DISTINCT FROM (NEW.data->>'client_stage') THEN
      v_event := CASE WHEN NEW.data->>'client_stage' = 'مغلق ناجح' THEN 'client_closed_won' ELSE 'client_lost' END;
      v_client := NEW.id;
    ELSE
      RETURN NEW;
    END IF;

  ELSE
    RETURN NEW;
  END IF;

  IF v_client IS NOT NULL THEN
    PERFORM public.reconcile_superseded_followups(v_client, v_event, NEW.id);
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_records_supersede_followups"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_records_supersede_followups"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_records_sync_chats_on_client_owner()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_chats   uuid := (SELECT id FROM public.models WHERE name = 'chats' LIMIT 1);
  v_clients uuid := public._sales_clients_model_id();
  v_cid text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.model_id IS DISTINCT FROM v_clients THEN RETURN OLD; END IF;
    v_cid := OLD.id::text;
  ELSE
    IF NEW.model_id IS DISTINCT FROM v_clients THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE'
       AND (OLD.data->'client_owner') IS NOT DISTINCT FROM (NEW.data->'client_owner') THEN
      RETURN NEW;
    END IF;
    v_cid := NEW.id::text;
  END IF;

  IF v_chats IS NOT NULL AND v_cid IS NOT NULL THEN
    UPDATE public.records ch
    SET data = ch.data
    WHERE ch.model_id = v_chats
      AND public._link_client_id_of(ch.data) = v_cid;
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_records_sync_chats_on_client_owner"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_records_sync_chats_on_client_owner"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_records_sync_file_links()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET jit TO 'off'
AS $function$
DECLARE v_relevant boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.file_links_mark_dirty(OLD.model_id, OLD.id);
    RETURN NULL;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.data IS NOT DISTINCT FROM NEW.data THEN
    RETURN NULL;                                   -- cheapest exit
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM public.models m,
           LATERAL jsonb_array_elements(m.schema->'sections') sec,
           LATERAL jsonb_array_elements(sec->'fields') fld
     WHERE m.id = NEW.model_id
       AND m.is_hardcoded IS NOT TRUE
       AND fld->>'type' = ANY (public.file_link_candidate_types())
       AND (TG_OP = 'INSERT'
            OR (OLD.data->(fld->>'name')) IS DISTINCT FROM (NEW.data->(fld->>'name')))
  ) INTO v_relevant;

  IF NOT v_relevant THEN RETURN NULL; END IF;

  PERFORM public.file_links_mark_dirty(NEW.model_id, NEW.id);
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_records_sync_file_links"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_records_sync_file_links"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_records_touch_client_on_activity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_followups uuid := public._sales_followups_model_id();
  v_calls uuid := (SELECT id FROM public.models WHERE name = 'phone_calls' LIMIT 1);
  v_chats uuid := (SELECT id FROM public.models WHERE name = 'chats' LIMIT 1);
  v_mid uuid;
  v_old text; v_new text;
BEGIN
  v_mid := CASE WHEN TG_OP = 'DELETE' THEN OLD.model_id ELSE NEW.model_id END;
  IF v_mid IS DISTINCT FROM v_followups
     AND v_mid IS DISTINCT FROM v_calls
     AND v_mid IS DISTINCT FROM v_chats THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF TG_OP = 'UPDATE' AND v_mid = v_chats
     AND (OLD.data->>'last_message_at') IS NOT DISTINCT FROM (NEW.data->>'last_message_at') THEN
    RETURN NEW;
  END IF;

  IF TG_OP <> 'INSERT' THEN
    v_old := CASE WHEN OLD.model_id = v_followups THEN public._followup_client_id_of(OLD.data)
                  ELSE public._link_client_id_of(OLD.data) END;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    v_new := CASE WHEN NEW.model_id = v_followups THEN public._followup_client_id_of(NEW.data)
                  ELSE public._link_client_id_of(NEW.data) END;
  END IF;

  IF v_new IS NOT NULL THEN PERFORM public._touch_client(v_new); END IF;
  IF v_old IS NOT NULL AND v_old IS DISTINCT FROM v_new THEN PERFORM public._touch_client(v_old); END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_records_touch_client_on_activity"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_records_touch_client_on_activity"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_records_touch_client_on_followup_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_followups uuid := public._sales_followups_model_id();
  v_old text;
  v_new text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.model_id <> v_followups THEN RETURN OLD; END IF;
    v_old := public._followup_client_id_of(OLD.data);
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.model_id <> v_followups THEN RETURN NEW; END IF;
    v_new := public._followup_client_id_of(NEW.data);
  ELSE
    IF NEW.model_id <> v_followups THEN RETURN NEW; END IF;
    v_old := public._followup_client_id_of(OLD.data);
    v_new := public._followup_client_id_of(NEW.data);
  END IF;
  IF v_new IS NOT NULL THEN PERFORM public._touch_client(v_new); END IF;
  IF v_old IS NOT NULL AND v_old IS DISTINCT FROM v_new THEN PERFORM public._touch_client(v_old); END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_records_touch_client_on_followup_change"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_records_touch_client_on_followup_change"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_records_touch_project_on_unit_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_units uuid := public._rollups_units_model_id();
  v_proj  uuid := public._rollups_all_projects_model_id();
  v_old   text;
  v_new   text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.model_id <> v_units THEN RETURN OLD; END IF;
    v_old := public._rollup_project_id_of(OLD.data);
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.model_id <> v_units THEN RETURN NEW; END IF;
    v_new := public._rollup_project_id_of(NEW.data);
  ELSE
    IF NEW.model_id <> v_units THEN RETURN NEW; END IF;
    v_old := public._rollup_project_id_of(OLD.data);
    v_new := public._rollup_project_id_of(NEW.data);
  END IF;

  IF v_new IS NOT NULL THEN
    PERFORM public._touch_project(v_new, v_proj);
  END IF;
  IF v_old IS NOT NULL AND v_old IS DISTINCT FROM v_new THEN
    PERFORM public._touch_project(v_old, v_proj);
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_records_touch_project_on_unit_change"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_records_touch_project_on_unit_change"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_records_visit_completes_appointment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_visits uuid;
  v_appts  uuid;
  v_client text;
  v_visit_at timestamptz;
  v_match uuid;
  v_visit_project text;
BEGIN
  SELECT id INTO v_visits FROM models WHERE name = 'visits' LIMIT 1;
  IF NEW.model_id IS DISTINCT FROM v_visits THEN RETURN NEW; END IF;

  v_client := NULLIF(NEW.data->>'client_id', '');
  IF v_client IS NULL OR v_client !~* '^[0-9a-f-]{36}$' THEN RETURN NEW; END IF;

  SELECT id INTO v_appts FROM models WHERE name = 'appointments' LIMIT 1;
  IF v_appts IS NULL THEN RETURN NEW; END IF;

  v_visit_at := COALESCE(
    public.try_timestamptz(NEW.data->>'scheduled_datetime'),
    now());

  IF NULLIF(NEW.data->>'project_id', '') ~* '^[0-9a-f-]{36}$' THEN
    SELECT NULLIF(o.data->>'project', '') INTO v_visit_project
      FROM records o WHERE o.id = (NEW.data->>'project_id')::uuid;
  END IF;

  SELECT a.id INTO v_match
  FROM records a
  WHERE a.model_id = v_appts
    AND a.data->>'client_id' = v_client
    AND COALESCE(NULLIF(a.data->>'appointment_status', ''), 'scheduled')
        IN ('scheduled', 'confirmed', 'rescheduled')
    AND public.try_timestamptz(a.data->>'appointment_date') IS NOT NULL
    AND abs(extract(epoch FROM (public.try_timestamptz(a.data->>'appointment_date') - v_visit_at))) <= 259200
    AND public.try_timestamptz(a.data->>'appointment_date') <= v_visit_at + interval '24 hours'
    AND (v_visit_project IS NULL
         OR NULLIF(a.data->>'project_id', '') IS NULL
         OR a.data->>'project_id' = v_visit_project)
  ORDER BY abs(extract(epoch FROM (public.try_timestamptz(a.data->>'appointment_date') - v_visit_at))) ASC
  LIMIT 1;

  IF v_match IS NULL THEN RETURN NEW; END IF;

  UPDATE records
  SET data = data || jsonb_build_object(
        'appointment_status', 'completed',
        'completed_by_visit_id', NEW.id::text)
  WHERE id = v_match;

  NEW.data := NEW.data || jsonb_build_object('appointment_id', v_match::text);

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_records_visit_completes_appointment"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_records_visit_completes_appointment"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_schema_gap_requires_decision()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_status text;
BEGIN
  IF NEW.status IN ('resolved','wont_map') THEN
    SELECT status INTO v_status FROM public.source_field_mappings
      WHERE platform = NEW.platform AND source_path = NEW.source_path AND contract_version = NEW.contract_version;
    IF v_status IS NULL OR v_status IN ('review_required','unresolved') THEN
      RAISE EXCEPTION 'schema_gap_events(%, %) cannot be %: no terminal source_field_mappings decision exists',
        NEW.platform, NEW.source_path, NEW.status USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."tg_schema_gap_requires_decision"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.tg_source_field_catalog_touch()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN NEW.last_seen := now(); RETURN NEW; END $function$;
REVOKE ALL ON FUNCTION public."tg_source_field_catalog_touch"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.tg_translation_glossary_bump()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  UPDATE translation_settings SET glossary_version = glossary_version + 1 WHERE id;
  RETURN COALESCE(NEW, OLD);
END $function$;
REVOKE ALL ON FUNCTION public."tg_translation_glossary_bump"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_translation_glossary_bump"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_translation_unit_reset_retries()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  NEW.retry_count  := 0;
  NEW.blocked_at   := NULL;
  NEW.block_reason := NULL;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."tg_translation_unit_reset_retries"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.tg_translation_variants_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF (NEW.display_text IS NOT NULL OR NEW.display_json IS NOT NULL)
     AND NEW.active_revision_id IS NULL AND NEW.role = 'target' THEN
    RAISE EXCEPTION 'translation_variants: display without active_revision_id (%.% % %)',
      NEW.resource_kind, NEW.entity_id, NEW.field_path, NEW.lang;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."tg_translation_variants_guard"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.tg_unanswered_request_merge_open()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_open  uuid;
  v_notes text;
  v_old   text;
BEGIN
  IF NEW.model_id IS DISTINCT FROM (SELECT id FROM public.models WHERE name = 'unanswered_requests' LIMIT 1) THEN
    RETURN NEW;
  END IF;
  BEGIN
    IF COALESCE(NEW.data->>'client_id', '') !~* '^[0-9a-f-]{36}$' THEN RETURN NEW; END IF;

    SELECT r.id, r.data->>'request_notes' INTO v_open, v_old
      FROM public.records r
     WHERE r.model_id = NEW.model_id
       AND r.id <> NEW.id
       AND r.data->>'client_id' = NEW.data->>'client_id'
       AND COALESCE(r.data->>'request_status', 'received') NOT IN ('fulfilled', 'client_dropped')
     ORDER BY r.created_at DESC
     LIMIT 1
     FOR UPDATE;
    IF v_open IS NULL THEN RETURN NEW; END IF;

    v_notes := NULLIF(btrim(COALESCE(NEW.data->>'request_notes', '')), '');
    IF v_notes IS NOT NULL AND position(v_notes IN COALESCE(v_old, '')) = 0 THEN
      UPDATE public.records
         SET data = jsonb_set(data, '{request_notes}', to_jsonb(
               CASE WHEN NULLIF(btrim(COALESCE(v_old, '')), '') IS NULL THEN v_notes
                    ELSE v_old || E'\n\n— تحديث ' || to_char(now() AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD') || ': ' || v_notes
               END)),
             updated_at = now()
       WHERE id = v_open;
    END IF;
    RETURN NULL;   -- the open request was updated; no duplicate
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'unanswered_request merge failed for % (%): % — creating it instead', NEW.id, SQLSTATE, SQLERRM;
    RETURN NEW;
  END;
END;
$function$;
REVOKE ALL ON FUNCTION public."tg_unanswered_request_merge_open"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_unanswered_request_merge_open"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_wa_agent_questions_close_on_rep_reply()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  UPDATE public.wa_agent_questions
     SET status = 'answered_directly', answered_at = COALESCE(NEW.date, now())
   WHERE chat_wid = NEW.chat_wid AND status = 'open' AND created_at <= COALESCE(NEW.date, now());
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'wa_agent_questions close failed for message %: %', NEW.id, SQLERRM;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."tg_wa_agent_questions_close_on_rep_reply"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_wa_agent_questions_close_on_rep_reply"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tg_wa_followup_suggestions_touch()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN NEW.updated_at := now(); RETURN NEW; END $function$;
REVOKE ALL ON FUNCTION public."tg_wa_followup_suggestions_touch"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.tg_workflow_capture_models_gate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_bad  int;
  v_list text;
BEGIN
  SELECT count(*), string_agg(DISTINCT s.workflow_name || ' (' || s.workflow_id || ' / ' || s.action_type || ')', ', ')
    INTO v_bad, v_list
    FROM public.workflow_runner_action_support s
   WHERE s.model_id = NEW.model_id
     AND s.is_active
     AND s.trigger_event IN ('create', 'update', 'delete')
     AND s.runner_support_status = 'unsupported_in_runner_v1';

  IF COALESCE(v_bad, 0) > 0 THEN
    RAISE EXCEPTION
      'Cannot enroll model % for server-authoritative workflows: % unsupported runner action(s) in active create/update/delete workflows: %. Add runner support or handle those workflows before enrolling.',
      NEW.model_id, v_bad, v_list
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."tg_workflow_capture_models_gate"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."tg_workflow_capture_models_gate"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.tracked_interest_score(p_sessions integer, p_photos integer, p_videos integer, p_max_video_pct numeric, p_brochure_seconds numeric, p_brochure_pages integer, p_map boolean, p_open_days integer, p_media_seconds numeric, p_units integer, p_units_seconds numeric)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT LEAST(100,
      (CASE WHEN coalesce(p_sessions, 0) > 0 THEN 10 ELSE 0 END)
    + LEAST(coalesce(p_photos, 0), 7) * 2
    + LEAST(coalesce(p_videos, 0), 2) * 5 + (CASE WHEN coalesce(p_max_video_pct, 0) >= 75 THEN 10 ELSE 0 END)
    + LEAST(floor(coalesce(p_brochure_seconds, 0) / 6), 10)::int + LEAST(coalesce(p_brochure_pages, 0), 5)
    + LEAST(coalesce(p_units, 0), 4) * 4 + LEAST(floor(coalesce(p_units_seconds, 0) / 20), 5)::int
    + (CASE WHEN coalesce(p_map, false) THEN 10 ELSE 0 END)
    + LEAST(GREATEST(coalesce(p_open_days, 0) - 1, 0), 2) * 5
    + LEAST(floor(coalesce(p_media_seconds, 0) / 30), 5)::int
  )::int
$function$;
REVOKE ALL ON FUNCTION public."tracked_interest_score"(p_sessions integer, p_photos integer, p_videos integer, p_max_video_pct numeric, p_brochure_seconds numeric, p_brochure_pages integer, p_map boolean, p_open_days integer, p_media_seconds numeric, p_units integer, p_units_seconds numeric) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.tracked_interest_timeline(p_chat_wid text, p_project_id uuid)
 RETURNS TABLE(at timestamp with time zone, link_id uuid, focus text, sent_via text, session_id text, kind text, section text, item text, value numeric, points integer, running integer)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r record;
  v_sessions text[] := '{}';
  v_days     date[] := '{}';
  v_photos   text[] := '{}';
  v_videos   text[] := '{}';
  v_pages    text[] := '{}';
  v_units    text[] := '{}';
  v_max_pct  numeric := 0;
  v_brochure numeric := 0;
  v_media    numeric := 0;
  v_units_s  numeric := 0;
  v_map      boolean := false;
  v_prev     integer := 0;
  v_now      integer;
BEGIN
  FOR r IN
    SELECT x.at, x.link_id, x.focus, x.sent_via, x.session_id, x.kind, x.section, x.item, x.value
    FROM (
      SELECT l.created_at AS at, l.id AS link_id, l.focus, l.sent_via, NULL::text AS session_id,
             'sent'::text AS kind, NULL::text AS section, l.unit_id::text AS item, NULL::numeric AS value, 0 AS ord, NULL::bigint AS eid
        FROM tracked_links l
       WHERE l.chat_wid = p_chat_wid AND l.project_id = p_project_id
      UNION ALL
      SELECT e.created_at, l.id, l.focus, l.sent_via, e.session_id, e.kind, e.section, e.item, e.value, 1, e.id
        FROM tracked_links l
        JOIN tracked_link_events e ON e.link_id = l.id
       WHERE l.chat_wid = p_chat_wid AND l.project_id = p_project_id
    ) x
    ORDER BY x.at, x.ord, x.eid
  LOOP
    IF r.kind = 'view' THEN
      IF NOT (r.session_id = ANY (v_sessions)) THEN v_sessions := v_sessions || r.session_id; END IF;
      IF NOT ((r.at AT TIME ZONE 'Asia/Riyadh')::date = ANY (v_days)) THEN v_days := v_days || (r.at AT TIME ZONE 'Asia/Riyadh')::date; END IF;
    ELSIF r.kind = 'photo_open' THEN
      IF r.item IS NOT NULL AND NOT (r.item = ANY (v_photos)) THEN v_photos := v_photos || r.item; END IF;
    ELSIF r.kind IN ('video_play', 'video_progress') THEN
      IF r.item IS NOT NULL AND NOT (r.item = ANY (v_videos)) THEN v_videos := v_videos || r.item; END IF;
      IF r.kind = 'video_progress' THEN v_max_pct := GREATEST(v_max_pct, coalesce(r.value, 0)); END IF;
    ELSIF r.kind = 'brochure_page' THEN
      IF r.item IS NOT NULL AND NOT (r.item = ANY (v_pages)) THEN v_pages := v_pages || r.item; END IF;
    ELSIF r.kind = 'unit_open' THEN
      IF r.item IS NOT NULL AND NOT (r.item = ANY (v_units)) THEN v_units := v_units || r.item; END IF;
    ELSIF r.kind = 'map_open' THEN
      v_map := true;
    ELSIF r.kind = 'time' THEN
      IF r.section = 'brochure' THEN v_brochure := v_brochure + coalesce(r.value, 0);
      ELSIF r.section IN ('photos', 'videos') THEN v_media := v_media + coalesce(r.value, 0);
      ELSIF r.section IN ('units', 'unit') THEN v_units_s := v_units_s + coalesce(r.value, 0);
      END IF;
    END IF;

    v_now := public.tracked_interest_score(
      coalesce(cardinality(v_sessions), 0), coalesce(cardinality(v_photos), 0), coalesce(cardinality(v_videos), 0), v_max_pct,
      v_brochure, coalesce(cardinality(v_pages), 0), v_map, coalesce(cardinality(v_days), 0), v_media,
      coalesce(cardinality(v_units), 0), v_units_s);

    at := r.at; link_id := r.link_id; focus := r.focus; sent_via := r.sent_via; session_id := r.session_id;
    kind := r.kind; section := r.section; item := r.item; value := r.value;
    points := v_now - v_prev; running := v_now;
    v_prev := v_now;
    RETURN NEXT;
  END LOOP;
END
$function$;
REVOKE ALL ON FUNCTION public."tracked_interest_timeline"(p_chat_wid text, p_project_id uuid) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.translation_assign_row_ids(p_model_id uuid, p_limit integer DEFAULT 200)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_slugs text[];
  v_count int := 0;
  r record;
  v_new jsonb;
  v_slug text;
  v_changed boolean;
BEGIN
  SELECT COALESCE(array_agg(f->>'name'), '{}') INTO v_slugs
  FROM models m,
       jsonb_array_elements(m.schema->'sections') s,
       jsonb_array_elements(s->'fields') f
  WHERE m.id = p_model_id AND f->>'type' = 'table';
  IF v_slugs = '{}' THEN RETURN 0; END IF;

  PERFORM set_config('wassell.system_write', 'element_id_backfill', true);

  FOR r IN
    SELECT rec.id, rec.data FROM records rec
    WHERE rec.model_id = p_model_id
      AND EXISTS (
        SELECT 1 FROM unnest(v_slugs) sl
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(rec.data->sl) = 'array' THEN rec.data->sl ELSE '[]'::jsonb END) e(el)
        WHERE jsonb_typeof(e.el) = 'object' AND NOT (e.el ? '_row_id'))
    LIMIT p_limit
  LOOP
    v_new := r.data;
    v_changed := false;
    FOREACH v_slug IN ARRAY v_slugs LOOP
      IF jsonb_typeof(v_new->v_slug) = 'array'
         AND EXISTS (SELECT 1 FROM jsonb_array_elements(v_new->v_slug) e(el)
                     WHERE jsonb_typeof(e.el) = 'object' AND NOT (e.el ? '_row_id')) THEN
        DECLARE v_arr jsonb;
        BEGIN
          SELECT jsonb_agg(
            CASE WHEN jsonb_typeof(e.el) = 'object' AND NOT (e.el ? '_row_id')
                 THEN e.el || jsonb_build_object('_row_id', gen_random_uuid()::text)
                 ELSE e.el END
            ORDER BY e.ord)
          INTO v_arr
          FROM jsonb_array_elements(v_new->v_slug) WITH ORDINALITY e(el, ord);
          v_new := jsonb_set(v_new, ARRAY[v_slug], COALESCE(v_arr, '[]'::jsonb));
          v_changed := true;
        END;
      END IF;
    END LOOP;
    IF v_changed THEN
      UPDATE records SET data = v_new WHERE id = r.id;
      v_count := v_count + 1;
    END IF;
  END LOOP;

  PERFORM set_config('wassell.system_write', '', true);
  RETURN v_count;
END $function$;
REVOKE ALL ON FUNCTION public."translation_assign_row_ids"(p_model_id uuid, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."translation_assign_row_ids"(p_model_id uuid, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.translation_can_approve(p_uid uuid, p_kind text, p_entity uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_model uuid;
BEGIN
  IF p_uid IS NULL THEN RETURN false; END IF;
  IF wassell_is_admin(p_uid) THEN RETURN true; END IF;
  IF p_kind = 'record' THEN
    SELECT model_id INTO v_model FROM translation_units
    WHERE resource_kind = 'record' AND entity_id = p_entity LIMIT 1;
    IF v_model IS NOT NULL THEN
      RETURN wassell_user_has_action(p_uid, v_model, 'approve_translations');
    END IF;
  END IF;
  RETURN false;
END $function$;
REVOKE ALL ON FUNCTION public."translation_can_approve"(p_uid uuid, p_kind text, p_entity uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."translation_can_approve"(p_uid uuid, p_kind text, p_entity uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.translation_can_edit(p_uid uuid, p_kind text, p_entity uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r record;
BEGIN
  IF p_uid IS NULL THEN RETURN false; END IF;
  IF p_kind = 'record' THEN
    SELECT ur.model_id, ur.created_by_user_id, ur.data INTO r
    FROM unified_records ur WHERE ur.id = p_entity;
    IF NOT FOUND THEN RETURN false; END IF;
    RETURN wassell_can_edit_jsonb(p_uid, r.model_id, p_entity, r.created_by_user_id, r.data);
  END IF;
  RETURN wassell_is_admin(p_uid);
END $function$;
REVOKE ALL ON FUNCTION public."translation_can_edit"(p_uid uuid, p_kind text, p_entity uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."translation_can_edit"(p_uid uuid, p_kind text, p_entity uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.translation_gc()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_ret int; v_orphans int; v_jobs int; v_tm int;
BEGIN
  SELECT retention_days INTO v_ret FROM translation_settings WHERE id;
  WITH del AS (
    DELETE FROM translation_units u
    WHERE (u.resource_kind = 'record'
           AND NOT EXISTS (SELECT 1 FROM unified_records ur WHERE ur.id = u.entity_id))
       OR (u.resource_kind = 'wassel_doc'
           AND NOT EXISTS (SELECT 1 FROM wassel_documents d WHERE d.file_id = u.entity_id))
    RETURNING 1
  ) SELECT count(*) INTO v_orphans FROM del;
  DELETE FROM translation_revisions r
  WHERE r.status IN ('candidate','superseded','rejected','failed')
    AND r.origin NOT IN ('human','official','source_snapshot')
    AND r.created_at < now() - make_interval(days => COALESCE(v_ret,180))
    AND r.id NOT IN (
      SELECT active_revision_id FROM translation_variants WHERE active_revision_id IS NOT NULL
      UNION SELECT last_approved_revision_id FROM translation_variants WHERE last_approved_revision_id IS NOT NULL);
  WITH del AS (
    DELETE FROM translation_jobs WHERE status IN ('done','dead')
      AND updated_at < now() - interval '30 days' RETURNING 1
  ) SELECT count(*) INTO v_jobs FROM del;
  WITH del AS (
    DELETE FROM translation_memory
    WHERE sensitivity IN ('pii','financial','restricted')
      AND created_at < now() - interval '90 days' RETURNING 1
  ) SELECT count(*) INTO v_tm FROM del;
  RETURN jsonb_build_object('orphan_units', v_orphans, 'jobs_pruned', v_jobs, 'tm_purged', v_tm);
END $function$;
REVOKE ALL ON FUNCTION public."translation_gc"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."translation_gc"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.translation_job_claim_next(p_worker text)
 RETURNS TABLE(job_id uuid, resource_kind text, entity_id uuid, model_id uuid, changed_paths text[], attempts integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NOT COALESCE((SELECT is_enabled FROM translation_settings WHERE id), false) THEN
    RETURN;
  END IF;
  RETURN QUERY
  UPDATE translation_jobs j SET status = 'running', claimed_at = now(),
    claimed_by = p_worker, attempts = j.attempts + 1, updated_at = now()
  WHERE j.id = (
    SELECT id FROM translation_jobs
    WHERE status = 'queued' AND run_after <= now()
    ORDER BY run_after
    FOR UPDATE SKIP LOCKED LIMIT 1
  )
  RETURNING j.id, j.resource_kind, j.entity_id, j.model_id, j.changed_paths, j.attempts;
END $function$;
REVOKE ALL ON FUNCTION public."translation_job_claim_next"(p_worker text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."translation_job_claim_next"(p_worker text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.translation_job_complete(p_job uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  UPDATE translation_jobs SET status = 'done', updated_at = now()
  WHERE id = p_job AND status = 'running'
  RETURNING true;
$function$;
REVOKE ALL ON FUNCTION public."translation_job_complete"(p_job uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."translation_job_complete"(p_job uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.translation_job_fail(p_job uuid, p_error text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_attempts int;
BEGIN
  UPDATE translation_jobs SET
    status = CASE WHEN attempts >= 5 THEN 'dead' ELSE 'failed' END,
    error = left(COALESCE(p_error,''), 500), updated_at = now()
  WHERE id = p_job AND status = 'running'
  RETURNING attempts INTO v_attempts;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE translation_jobs SET status = 'queued',
    run_after = now() + make_interval(mins => LEAST(60, 2 ^ v_attempts)::int)
  WHERE id = p_job AND status = 'failed';
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION public."translation_job_fail"(p_job uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."translation_job_fail"(p_job uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.translation_jobs_watchdog()
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH swept AS (
    UPDATE translation_jobs SET status = 'queued', run_after = now(), updated_at = now()
    WHERE status = 'running' AND claimed_at < now() - interval '10 minutes'
    RETURNING 1
  ) SELECT count(*)::int FROM swept;
$function$;
REVOKE ALL ON FUNCTION public."translation_jobs_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."translation_jobs_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.translation_memory_purge(p_context_scope text)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH del AS (DELETE FROM translation_memory WHERE context_scope = p_context_scope RETURNING 1)
  SELECT count(*)::int FROM del;
$function$;
REVOKE ALL ON FUNCTION public."translation_memory_purge"(p_context_scope text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."translation_memory_purge"(p_context_scope text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.translation_reconcile(p_limit integer DEFAULT 200)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_count int := 0; r record;
BEGIN
  IF NOT COALESCE((SELECT is_enabled FROM translation_settings WHERE id), false) THEN
    RETURN 0;
  END IF;
  FOR r IN
    SELECT DISTINCT u.resource_kind, u.entity_id, u.model_id
    FROM translation_units u
    JOIN translation_resources tr ON tr.resource_kind = u.resource_kind AND tr.enabled
    WHERE u.dirty AND u.blocked_at IS NULL AND COALESCE(u.next_retry_at, now()) <= now()
      AND NOT EXISTS (SELECT 1 FROM translation_jobs j
                      WHERE j.resource_kind = u.resource_kind AND j.entity_id = u.entity_id
                        AND j.status IN ('queued','running'))
    LIMIT p_limit
  LOOP
    INSERT INTO translation_jobs (resource_kind, entity_id, model_id, changed_paths, run_after)
    VALUES (r.resource_kind, r.entity_id, r.model_id, '{}', now())
    ON CONFLICT (resource_kind, entity_id) WHERE status = 'queued' DO NOTHING;
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END $function$;
REVOKE ALL ON FUNCTION public."translation_reconcile"(p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."translation_reconcile"(p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.translation_review_overview()
 RETURNS TABLE(model_id uuid, model_name text, units bigint, dirty bigint, pending bigint, translated bigint, approved bigint, failed bigint, seeds_awaiting bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT u.model_id, m.name,
    count(DISTINCT (u.entity_id, u.field_path)),
    count(DISTINCT (u.entity_id, u.field_path)) FILTER (WHERE u.dirty),
    count(*) FILTER (WHERE v.state = 'pending'),
    count(*) FILTER (WHERE v.state = 'translated'),
    count(*) FILTER (WHERE v.state = 'approved'),
    count(*) FILTER (WHERE v.state = 'failed'),
    (SELECT count(*) FROM translation_revisions r
     WHERE r.origin='seed' AND r.status='candidate'
       AND r.entity_id IN (SELECT entity_id FROM translation_units u2 WHERE u2.model_id = u.model_id))
  FROM translation_units u
  JOIN models m ON m.id = u.model_id
  LEFT JOIN translation_variants v
    ON v.resource_kind = u.resource_kind AND v.entity_id = u.entity_id
   AND v.field_path = u.field_path AND v.role = 'target'
  WHERE u.resource_kind = 'record' AND u.model_id IS NOT NULL
  GROUP BY u.model_id, m.name
  ORDER BY m.name;
$function$;
REVOKE ALL ON FUNCTION public."translation_review_overview"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."translation_review_overview"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.translation_seed_accept(p_model_id uuid, p_field_path text, p_accept boolean)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_n int := 0;
BEGIN
  IF NOT wassell_is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;

  IF p_accept THEN
    WITH act AS (
      UPDATE translation_variants v SET
        state = 'translated', generation = u.generation,
        display_text = r.translated_text, display_json = NULL,
        active_revision_id = r.id
      FROM translation_units u, translation_revisions r
      WHERE u.resource_kind = 'record' AND u.model_id = p_model_id
        AND u.field_path = p_field_path
        AND v.resource_kind = u.resource_kind AND v.entity_id = u.entity_id
        AND v.field_path = u.field_path AND v.lang = 'en' AND v.role = 'target'
        AND v.machine_owned AND v.active_revision_id IS NULL
        AND r.resource_kind = u.resource_kind AND r.entity_id = u.entity_id
        AND r.field_path = u.field_path AND r.lang = 'en'
        AND r.origin = 'seed' AND r.status = 'candidate'
        AND r.generation = u.generation AND r.source_rev = u.source_rev
      RETURNING r.id
    )
    UPDATE translation_revisions SET status = 'active'
    WHERE id IN (SELECT id FROM act);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    UPDATE translation_units u SET dirty = false, next_retry_at = NULL
    WHERE u.resource_kind='record' AND u.model_id = p_model_id AND u.field_path = p_field_path
      AND NOT EXISTS (SELECT 1 FROM translation_variants v
        WHERE v.resource_kind=u.resource_kind AND v.entity_id=u.entity_id
          AND v.field_path=u.field_path AND v.role='target' AND v.machine_owned
          AND v.state IN ('pending','failed'));
    INSERT INTO translation_history (resource_kind, entity_id, field_path, lang, reason, actor_user_id)
    VALUES ('record', p_model_id, p_field_path, 'en', 'seed_accept', auth.uid());
  ELSE
    WITH rej AS (
      UPDATE translation_revisions r SET status = 'rejected'
      FROM translation_units u
      WHERE u.resource_kind='record' AND u.model_id = p_model_id AND u.field_path = p_field_path
        AND r.resource_kind = u.resource_kind AND r.entity_id = u.entity_id
        AND r.field_path = u.field_path AND r.origin = 'seed' AND r.status = 'candidate'
      RETURNING 1
    ) SELECT count(*) INTO v_n FROM rej;
    INSERT INTO translation_history (resource_kind, entity_id, field_path, lang, reason, actor_user_id)
    VALUES ('record', p_model_id, p_field_path, 'en', 'seed_reject', auth.uid());
  END IF;
  RETURN v_n;
END $function$;
REVOKE ALL ON FUNCTION public."translation_seed_accept"(p_model_id uuid, p_field_path text, p_accept boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."translation_seed_accept"(p_model_id uuid, p_field_path text, p_accept boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.translation_seed_field_summary(p_model_id uuid)
 RETURNS TABLE(field_path text, seed_count bigint, accepted_count bigint, samples jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT r.field_path,
         count(*) FILTER (WHERE r.status = 'candidate') AS seed_count,
         count(*) FILTER (WHERE r.status = 'active') AS accepted_count,
         (SELECT jsonb_agg(jsonb_build_object('src', s.source_text, 'en', s.translated_text))
          FROM (SELECT source_text, translated_text FROM translation_revisions s2
                WHERE s2.resource_kind='record' AND s2.origin='seed'
                  AND s2.field_path = r.field_path
                  AND s2.entity_id IN (SELECT entity_id FROM translation_units
                                       WHERE model_id = p_model_id AND field_path = r.field_path)
                ORDER BY random() LIMIT 10) s(source_text, translated_text)) AS samples
  FROM translation_revisions r
  JOIN translation_units u ON u.resource_kind = r.resource_kind
   AND u.entity_id = r.entity_id AND u.field_path = r.field_path
  WHERE r.resource_kind = 'record' AND r.origin = 'seed' AND u.model_id = p_model_id
  GROUP BY r.field_path
  ORDER BY r.field_path;
$function$;
REVOKE ALL ON FUNCTION public."translation_seed_field_summary"(p_model_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."translation_seed_field_summary"(p_model_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.translation_stats()
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '60s'
AS $function$
  SELECT jsonb_build_object(
    'jobs', (SELECT jsonb_object_agg(status, n) FROM
             (SELECT status, count(*) n FROM translation_jobs GROUP BY status) j),
    'units_dirty', (SELECT count(*) FROM translation_units WHERE dirty),
    'variants', (SELECT jsonb_object_agg(state, n) FROM
                 (SELECT state, count(*) n FROM translation_variants WHERE role='target' GROUP BY state) v),
    'seeds_awaiting', (SELECT count(*) FROM translation_revisions
                       WHERE origin='seed' AND status='candidate'),
    'stale_approved', (SELECT count(*) FROM translation_variants v
                       JOIN translation_units u USING (resource_kind, entity_id, field_path)
                       WHERE v.state='approved' AND v.generation IS DISTINCT FROM u.generation),
    'invariant_violations', (SELECT count(*) FROM translation_variants v
                             JOIN translation_units u USING (resource_kind, entity_id, field_path)
                             WHERE v.display_text IS NOT NULL AND v.role='target'
                               AND v.generation IS DISTINCT FROM u.generation)
  );
$function$;
REVOKE ALL ON FUNCTION public."translation_stats"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."translation_stats"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.translation_twin_backfill(p_model_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_total int := 0; v_n int; v_pol record; v_ar text; v_en text;
BEGIN
  FOR v_pol IN
    SELECT field_path, twin_counterpart_path FROM translation_field_policies
    WHERE resource_kind = 'record' AND scope_id = p_model_id
      AND classification_status = 'confirmed' AND field_path LIKE 'pair:%'
      AND twin_counterpart_path IS NOT NULL
  LOOP
    v_ar := split_part(v_pol.twin_counterpart_path, '|', 1);
    v_en := split_part(v_pol.twin_counterpart_path, '|', 2);
    IF v_ar = '' OR v_en = '' THEN CONTINUE; END IF;

    INSERT INTO translation_jobs (resource_kind, entity_id, model_id, changed_paths, run_after)
    SELECT 'record', r.id, p_model_id, ARRAY[v_ar, v_en], now()
    FROM records r
    WHERE r.model_id = p_model_id
      AND ((COALESCE(btrim(r.data->>v_ar), '') = '') <> (COALESCE(btrim(r.data->>v_en), '') = ''))
    ON CONFLICT (resource_kind, entity_id) WHERE status = 'queued'
    DO UPDATE SET
      changed_paths = (SELECT array_agg(DISTINCT x)
                       FROM unnest(translation_jobs.changed_paths || EXCLUDED.changed_paths) x),
      updated_at = now();
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_total := v_total + v_n;
  END LOOP;
  RETURN v_total;
END $function$;
REVOKE ALL ON FUNCTION public."translation_twin_backfill"(p_model_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."translation_twin_backfill"(p_model_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.translation_unit_finalize(p_kind text, p_entity uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_cleared int := 0;
  v_cap     int;
BEGIN
  SELECT COALESCE(max_unit_retries, 6) INTO v_cap FROM translation_settings WHERE id;
  v_cap := GREATEST(COALESCE(v_cap, 6), 1);

  WITH cleared AS (
    UPDATE translation_units u
       SET dirty = false, next_retry_at = NULL, updated_at = now(),
           retry_count = 0, blocked_at = NULL, block_reason = NULL
     WHERE u.resource_kind = p_kind AND u.entity_id = p_entity AND u.dirty
       AND NOT EXISTS (
         SELECT 1 FROM translation_variants v
          WHERE v.resource_kind = u.resource_kind AND v.entity_id = u.entity_id
            AND v.field_path = u.field_path AND v.role = 'target' AND v.machine_owned
            AND v.state IN ('pending','failed'))
    RETURNING 1
  )
  SELECT count(*) INTO v_cleared FROM cleared;

  UPDATE translation_units u
     SET retry_count = u.retry_count + 1,
         dirty         = (u.retry_count + 1) < v_cap,
         next_retry_at = CASE WHEN (u.retry_count + 1) < v_cap
                              THEN now() + interval '15 minutes' END,
         blocked_at    = CASE WHEN (u.retry_count + 1) >= v_cap THEN now() END,
         block_reason  = CASE WHEN (u.retry_count + 1) >= v_cap THEN COALESCE(
                           (SELECT v.last_error FROM translation_variants v
                             WHERE v.resource_kind = u.resource_kind AND v.entity_id = u.entity_id
                               AND v.field_path = u.field_path AND v.role = 'target'
                               AND v.last_error IS NOT NULL
                             ORDER BY v.updated_at DESC LIMIT 1),
                           'stopped after ' || (u.retry_count + 1) || ' rounds with no variant resolved') END,
         updated_at = now()
   WHERE u.resource_kind = p_kind AND u.entity_id = p_entity AND u.dirty;

  RETURN v_cleared;
END $function$;
REVOKE ALL ON FUNCTION public."translation_unit_finalize"(p_kind text, p_entity uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."translation_unit_finalize"(p_kind text, p_entity uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.translation_unit_unblock(p_kind text, p_entity uuid, p_path text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_n int;
BEGIN
  IF NOT (current_user IN ('postgres', 'service_role')
          OR public.wassell_is_admin(auth.uid())) THEN
    RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
  END IF;
  UPDATE translation_units u
     SET blocked_at = NULL, block_reason = NULL, retry_count = 0,
         dirty = true, next_retry_at = now(), updated_at = now()
   WHERE u.resource_kind = p_kind AND u.entity_id = p_entity
     AND (p_path IS NULL OR u.field_path = p_path)
     AND u.blocked_at IS NOT NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $function$;
REVOKE ALL ON FUNCTION public."translation_unit_unblock"(p_kind text, p_entity uuid, p_path text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."translation_unit_unblock"(p_kind text, p_entity uuid, p_path text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.translation_variant_activate(p_kind text, p_entity uuid, p_path text, p_lang text, p_revision_id uuid, p_claimed_generation bigint, p_text text, p_json jsonb DEFAULT NULL::jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_hit boolean;
BEGIN
  UPDATE translation_variants v SET
    state = 'translated', generation = u.generation,
    display_text = p_text, display_json = p_json,
    active_revision_id = p_revision_id, last_error = NULL, attempts = 0
  FROM translation_units u
  WHERE u.resource_kind = v.resource_kind AND u.entity_id = v.entity_id
    AND u.field_path = v.field_path
    AND v.resource_kind = p_kind AND v.entity_id = p_entity
    AND v.field_path = p_path AND v.lang = p_lang
    AND v.role = 'target' AND v.machine_owned
    AND u.generation = p_claimed_generation
  RETURNING true INTO v_hit;
  IF NOT COALESCE(v_hit, false) THEN RETURN false; END IF;
  UPDATE translation_revisions SET status = 'active' WHERE id = p_revision_id AND status = 'candidate';
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION public."translation_variant_activate"(p_kind text, p_entity uuid, p_path text, p_lang text, p_revision_id uuid, p_claimed_generation bigint, p_text text, p_json jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."translation_variant_activate"(p_kind text, p_entity uuid, p_path text, p_lang text, p_revision_id uuid, p_claimed_generation bigint, p_text text, p_json jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.translation_variant_repair_roles(p_kind text, p_entity uuid, p_path text, p_source_lang text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_fixed int;
BEGIN
  WITH fixed AS (
    UPDATE translation_variants v SET
      role  = CASE WHEN p_source_lang IS NOT NULL AND v.lang = p_source_lang
                   THEN 'source' ELSE 'target' END,
      state = CASE WHEN p_source_lang IS NOT NULL AND v.lang = p_source_lang
                   THEN 'source' ELSE 'pending' END,
      display_text = NULL, display_json = NULL, active_revision_id = NULL,
      generation = NULL, attempts = 0, last_error = NULL, updated_at = now()
    WHERE v.resource_kind = p_kind AND v.entity_id = p_entity AND v.field_path = p_path
      AND v.machine_owned
      AND v.role <> CASE WHEN p_source_lang IS NOT NULL AND v.lang = p_source_lang
                         THEN 'source' ELSE 'target' END
    RETURNING 1
  )
  SELECT COALESCE(count(*), 0)::int INTO v_fixed FROM fixed;

  IF v_fixed > 0 THEN
    UPDATE translation_units u
       SET dirty = true, next_retry_at = now(), updated_at = now()
     WHERE u.resource_kind = p_kind AND u.entity_id = p_entity AND u.field_path = p_path
       AND u.blocked_at IS NULL     -- a blocked unit stays blocked; unblock is explicit
       AND NOT u.dirty;
  END IF;

  RETURN v_fixed;
END $function$;
REVOKE ALL ON FUNCTION public."translation_variant_repair_roles"(p_kind text, p_entity uuid, p_path text, p_source_lang text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."translation_variant_repair_roles"(p_kind text, p_entity uuid, p_path text, p_source_lang text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.translation_visible(p_kind text, p_entity uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$
  SELECT CASE p_kind
    WHEN 'record' THEN EXISTS (SELECT 1 FROM public.unified_records ur WHERE ur.id = p_entity)
    WHEN 'wassel_doc' THEN EXISTS (SELECT 1 FROM public.wassel_documents d WHERE d.file_id = p_entity)
    ELSE false
  END;
$function$;
REVOKE ALL ON FUNCTION public."translation_visible"(p_kind text, p_entity uuid) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.try_boolean(t text)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF t IS NULL OR t = '' THEN RETURN NULL; END IF;
  RETURN t::boolean;
EXCEPTION WHEN others THEN RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public."try_boolean"(t text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.try_jsonb(p text)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE
AS $function$
BEGIN
  IF p IS NULL OR btrim(p) = '' THEN RETURN NULL; END IF;
  RETURN p::jsonb;
EXCEPTION WHEN others THEN
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public."try_jsonb"(p text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.try_numeric(t text)
 RETURNS numeric
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF t IS NULL OR t = '' THEN RETURN NULL; END IF;
  RETURN t::numeric;
EXCEPTION WHEN others THEN RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public."try_numeric"(t text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.try_timestamptz(t text)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF t IS NULL OR t = '' THEN RETURN NULL; END IF;
  RETURN t::timestamptz;
EXCEPTION WHEN others THEN RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public."try_timestamptz"(t text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.unblock_conflict_storm_record(p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
  DELETE FROM public.record_save_blocks WHERE record_id = p_id;
  SELECT jsonb_build_object('unblocked', true, 'record_id', p_id);
$function$;
REVOKE ALL ON FUNCTION public."unblock_conflict_storm_record"(p_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."unblock_conflict_storm_record"(p_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.unit_pdf_job_claim_next(p_worker_id text)
 RETURNS SETOF unit_pdf_jobs
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  RETURN QUERY
  UPDATE public.unit_pdf_jobs j
     SET status = 'running', attempts = j.attempts + 1,
         worker_id = p_worker_id, started_at = now()
   WHERE j.id = (
     SELECT id FROM public.unit_pdf_jobs
      WHERE status = 'queued'
      ORDER BY created_at
      FOR UPDATE SKIP LOCKED
      LIMIT 1
   )
  RETURNING j.*;
END $function$;
REVOKE ALL ON FUNCTION public."unit_pdf_job_claim_next"(p_worker_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."unit_pdf_job_claim_next"(p_worker_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.unit_pdf_job_complete(p_job_id uuid, p_result jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.unit_pdf_jobs
     SET status = 'completed', result = p_result, finished_at = now()
   WHERE id = p_job_id AND status = 'running';
END $function$;
REVOKE ALL ON FUNCTION public."unit_pdf_job_complete"(p_job_id uuid, p_result jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."unit_pdf_job_complete"(p_job_id uuid, p_result jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.unit_pdf_job_enqueue(p_unit_id uuid, p_unit_code text, p_chat_wid text, p_phone text, p_device_id text, p_lang text DEFAULT 'ar'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.unit_pdf_jobs (unit_id, unit_code, chat_wid, phone, device_id, lang)
  VALUES (p_unit_id, p_unit_code, p_chat_wid, p_phone, p_device_id,
          CASE WHEN p_lang = 'en' THEN 'en' ELSE 'ar' END)
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_id;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."unit_pdf_job_enqueue"(p_unit_id uuid, p_unit_code text, p_chat_wid text, p_phone text, p_device_id text, p_lang text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."unit_pdf_job_enqueue"(p_unit_id uuid, p_unit_code text, p_chat_wid text, p_phone text, p_device_id text, p_lang text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.unit_pdf_job_fail(p_job_id uuid, p_error text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.unit_pdf_jobs
     SET status = 'failed', error = p_error, finished_at = now()
   WHERE id = p_job_id AND status = 'running';
END $function$;
REVOKE ALL ON FUNCTION public."unit_pdf_job_fail"(p_job_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."unit_pdf_job_fail"(p_job_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.unit_pdf_jobs_watchdog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_n int;
BEGIN
  UPDATE public.unit_pdf_jobs
     SET status = 'failed', error = 'watchdog: stuck running > 10 min', finished_at = now()
   WHERE status = 'running' AND started_at < now() - interval '10 minutes';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $function$;
REVOKE ALL ON FUNCTION public."unit_pdf_jobs_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."unit_pdf_jobs_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."update_updated_at_column"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.value_translation_candidates(p_limit integer DEFAULT 500)
 RETURNS TABLE(source_text text, kind text, model_hint text, field_hint text)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
  WITH excluded AS (
    SELECT unnest(ARRAY[
      'chats','ai_chats','image_chats','copywriter_chats','matching_chats',
      'data_migration','decks','market_listings','real_estate_offices',
      'posts_content','project_details','chat_templates','site_settings',
      'districts','cities','regions','countries','developer_knowledge',
      'prompt_snippets','design_templates','image_presets','reel_scripts'
    ]) AS name
  ),
  flds AS (
    SELECT m.id AS model_id, m.name AS model, f->>'name' AS slug, f->>'type' AS ftype
    FROM models m,
         jsonb_array_elements(m.schema->'sections') s,
         jsonb_array_elements(s->'fields') f
    WHERE f->>'type' IN ('text','textarea')
      AND f->>'name' !~ '_(ar|en)$'
      AND m.name NOT IN (SELECT name FROM excluded)
  ),
  vals AS (
    SELECT DISTINCT ON (ur.data->>fl.slug)
      ur.data->>fl.slug AS source_text,
      CASE
        WHEN fl.ftype = 'textarea' THEN 'text'
        WHEN fl.slug ~ '(^|_)(name|title|block|model|project|developer|client)' THEN 'name'
        ELSE 'text'
      END AS kind,
      fl.model AS model_hint,
      fl.slug AS field_hint
    FROM flds fl
    JOIN unified_records ur ON ur.model_id = fl.model_id
    WHERE ur.data->>fl.slug ~ '[؀-ۿ]'
      AND char_length(ur.data->>fl.slug) BETWEEN 1 AND 4000
  )
  SELECT v.source_text, v.kind, v.model_hint, v.field_hint
  FROM vals v
  WHERE NOT EXISTS (
    SELECT 1 FROM value_translations t
    WHERE t.target_lang = 'en'
      AND t.source_hash = encode(digest(v.source_text, 'sha256'::text), 'hex')
  )
  ORDER BY v.source_text
  LIMIT p_limit;
$function$;
REVOKE ALL ON FUNCTION public."value_translation_candidates"(p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."value_translation_candidates"(p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.visual_design_read_upsert(p_subject_kind text, p_subject_id uuid, p_level text, p_post_id uuid, p_slide_index integer, p_organization_id uuid, p_model_task text, p_model_used text, p_rule_version text, p_read jsonb, p_confidence numeric, p_cost_usd numeric, p_raw jsonb, p_status text, p_failure text, p_embedding vector DEFAULT NULL::vector)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.visual_design_reads AS t (
    subject_kind, subject_id, level, post_id, slide_index, organization_id,
    model_task, model_used, rule_version, read, confidence, cost_usd, raw, embedding, status, failure_reason)
  VALUES (
    p_subject_kind, p_subject_id, p_level, p_post_id, p_slide_index, p_organization_id,
    p_model_task, p_model_used, p_rule_version, COALESCE(p_read, '{}'::jsonb),
    p_confidence, p_cost_usd, p_raw, p_embedding, COALESCE(p_status, 'done'), p_failure)
  ON CONFLICT (subject_kind, subject_id, level, model_used, rule_version) DO UPDATE SET
    read = EXCLUDED.read, confidence = EXCLUDED.confidence, cost_usd = EXCLUDED.cost_usd,
    raw = EXCLUDED.raw, embedding = EXCLUDED.embedding, status = EXCLUDED.status, failure_reason = EXCLUDED.failure_reason
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;
REVOKE ALL ON FUNCTION public."visual_design_read_upsert"(p_subject_kind text, p_subject_id uuid, p_level text, p_post_id uuid, p_slide_index integer, p_organization_id uuid, p_model_task text, p_model_used text, p_rule_version text, p_read jsonb, p_confidence numeric, p_cost_usd numeric, p_raw jsonb, p_status text, p_failure text, p_embedding vector) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."visual_design_read_upsert"(p_subject_kind text, p_subject_id uuid, p_level text, p_post_id uuid, p_slide_index integer, p_organization_id uuid, p_model_task text, p_model_used text, p_rule_version text, p_read jsonb, p_confidence numeric, p_cost_usd numeric, p_raw jsonb, p_status text, p_failure text, p_embedding vector) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wa_agent_turn_claim_next(p_worker text)
 RETURNS TABLE(id uuid, chat_wid text, attempts integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r public.wa_agent_turn_jobs;
BEGIN
  SELECT * INTO r FROM public.wa_agent_turn_jobs j
   WHERE j.status = 'queued' AND j.run_after <= now()
     AND NOT EXISTS (SELECT 1 FROM public.wa_agent_turn_jobs x
                      WHERE x.chat_wid = j.chat_wid AND x.status = 'running')
   ORDER BY j.run_after
   FOR UPDATE SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.wa_agent_turn_jobs
     SET status = 'running', worker_id = p_worker, attempts = r.attempts + 1,
         started_at = now(), heartbeat_at = now()
   WHERE wa_agent_turn_jobs.id = r.id;
  RETURN QUERY SELECT r.id, r.chat_wid, r.attempts + 1;
END $function$;
REVOKE ALL ON FUNCTION public."wa_agent_turn_claim_next"(p_worker text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wa_agent_turn_claim_next"(p_worker text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wa_agent_turn_complete(p_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  UPDATE public.wa_agent_turn_jobs SET status = 'done', finished_at = now(), error = NULL
   WHERE id = p_id AND status = 'running';
$function$;
REVOKE ALL ON FUNCTION public."wa_agent_turn_complete"(p_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wa_agent_turn_complete"(p_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wa_agent_turn_enqueue(p_chat_wid text, p_delay_s integer DEFAULT 8)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_id uuid;
BEGIN
  IF coalesce(p_chat_wid, '') = '' THEN RETURN NULL; END IF;
  UPDATE public.wa_agent_turn_jobs
     SET run_after = least(now() + make_interval(secs => p_delay_s), first_queued + interval '60 seconds')
   WHERE chat_wid = p_chat_wid AND status = 'queued'
  RETURNING id INTO v_id;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  INSERT INTO public.wa_agent_turn_jobs (chat_wid, run_after)
  VALUES (p_chat_wid, now() + make_interval(secs => p_delay_s))
  ON CONFLICT (chat_wid) WHERE status = 'queued' DO NOTHING
  RETURNING id INTO v_id;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."wa_agent_turn_enqueue"(p_chat_wid text, p_delay_s integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wa_agent_turn_enqueue"(p_chat_wid text, p_delay_s integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wa_agent_turn_fail(p_id uuid, p_error text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_attempts int; v_chat text;
BEGIN
  SELECT attempts, chat_wid INTO v_attempts, v_chat
    FROM public.wa_agent_turn_jobs WHERE id = p_id AND status = 'running';
  IF NOT FOUND THEN RETURN; END IF;
  IF v_attempts < 3 AND NOT EXISTS (SELECT 1 FROM public.wa_agent_turn_jobs
                                      WHERE chat_wid = v_chat AND status = 'queued') THEN
    UPDATE public.wa_agent_turn_jobs
       SET status = 'queued', error = left(p_error, 500),
           run_after = now() + make_interval(secs => 15 * v_attempts),
           worker_id = NULL, heartbeat_at = NULL
     WHERE id = p_id;
  ELSE
    UPDATE public.wa_agent_turn_jobs
       SET status = 'failed', error = left(p_error, 500), finished_at = now()
     WHERE id = p_id;
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public."wa_agent_turn_fail"(p_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wa_agent_turn_fail"(p_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wa_agent_turn_watchdog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_n int;
BEGIN
  WITH stale AS (
    UPDATE public.wa_agent_turn_jobs
       SET status = 'failed', error = coalesce(error, '') || ' [watchdog]', finished_at = now()
     WHERE status = 'running' AND coalesce(heartbeat_at, started_at) < now() - interval '3 minutes'
    RETURNING 1)
  SELECT count(*) INTO v_n FROM stale;
  RETURN v_n;
END $function$;
REVOKE ALL ON FUNCTION public."wa_agent_turn_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wa_agent_turn_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.waha_remediation_record_outcome(p_session text, p_recovered boolean, p_outcome text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_attempts integer;
BEGIN
  INSERT INTO public.waha_session_remediation (session, last_attempt_at, attempts, last_outcome)
  VALUES (p_session, now(), 0, p_outcome)
  ON CONFLICT (session) DO UPDATE
    SET last_outcome      = p_outcome,
        attempts          = CASE WHEN p_recovered THEN 0 ELSE public.waha_session_remediation.attempts END,
        last_recovered_at = CASE WHEN p_recovered THEN now() ELSE public.waha_session_remediation.last_recovered_at END,
        alerted_at        = CASE WHEN p_recovered THEN NULL ELSE public.waha_session_remediation.alerted_at END
  RETURNING attempts INTO v_attempts;
  RETURN coalesce(v_attempts, 0);
END $function$;
REVOKE ALL ON FUNCTION public."waha_remediation_record_outcome"(p_session text, p_recovered boolean, p_outcome text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."waha_remediation_record_outcome"(p_session text, p_recovered boolean, p_outcome text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.waha_should_alert_unrecoverable(p_session text, p_min_attempts integer DEFAULT 3)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_attempts integer;
  v_alerted  timestamptz;
BEGIN
  SELECT attempts, alerted_at INTO v_attempts, v_alerted
  FROM public.waha_session_remediation WHERE session = p_session;

  IF coalesce(v_attempts, 0) < p_min_attempts OR v_alerted IS NOT NULL THEN
    RETURN false;
  END IF;

  UPDATE public.waha_session_remediation
    SET alerted_at = now() WHERE session = p_session AND alerted_at IS NULL;
  RETURN FOUND;
END $function$;
REVOKE ALL ON FUNCTION public."waha_should_alert_unrecoverable"(p_session text, p_min_attempts integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."waha_should_alert_unrecoverable"(p_session text, p_min_attempts integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.waha_try_remediation_lock(p_session text, p_min_interval_seconds integer DEFAULT 600)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_key      bigint := hashtextextended(coalesce(p_session,''), 42);
  v_last     timestamptz;
  v_attempts integer := 0;
  v_wait     integer;
BEGIN
  IF NOT pg_try_advisory_xact_lock(v_key) THEN
    RETURN false;
  END IF;

  SELECT last_attempt_at, attempts INTO v_last, v_attempts
  FROM public.waha_session_remediation WHERE session = p_session;

  v_wait := least(
    greatest(p_min_interval_seconds, 60) * power(2, least(coalesce(v_attempts, 0), 6))::integer,
    21600
  );

  IF v_last IS NOT NULL AND v_last > now() - make_interval(secs => v_wait) THEN
    RETURN false;
  END IF;

  INSERT INTO public.waha_session_remediation (session, last_attempt_at, attempts)
  VALUES (p_session, now(), 1)
  ON CONFLICT (session) DO UPDATE
    SET last_attempt_at = now(),
        attempts = public.waha_session_remediation.attempts + 1;
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION public."waha_try_remediation_lock"(p_session text, p_min_interval_seconds integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."waha_try_remediation_lock"(p_session text, p_min_interval_seconds integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_admin_add_geo_alias(p_external_id text, p_alias text, p_lang text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_eid uuid; v_alias text := nullif(btrim(coalesce(p_alias,'')),'');
BEGIN
  IF v_alias IS NULL THEN RAISE EXCEPTION 'alias is required'; END IF;
  SELECT id INTO v_eid FROM public.geo_elements WHERE external_id = p_external_id LIMIT 1;
  IF v_eid IS NULL THEN RAISE EXCEPTION 'geo_element not found: %', p_external_id; END IF;
  INSERT INTO public.geo_element_aliases (element_id, external_id, alias, alias_norm, lang, source)
  VALUES (v_eid, p_external_id, v_alias, lower(v_alias), nullif(btrim(coalesce(p_lang,'')),''), 'admin')
  ON CONFLICT (element_id, alias_norm, coalesce(lang,'')) DO NOTHING;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'alias', a.alias, 'lang', a.lang) ORDER BY a.lang, a.alias), '[]')
          FROM public.geo_element_aliases a WHERE a.element_id = v_eid);
END;$function$;
REVOKE ALL ON FUNCTION public."wassell_admin_add_geo_alias"(p_external_id text, p_alias text, p_lang text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_admin_add_geo_alias"(p_external_id text, p_alias text, p_lang text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_admin_geo_facets()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'categories',     (SELECT coalesce(jsonb_agg(DISTINCT category ORDER BY category) FILTER (WHERE category IS NOT NULL), '[]') FROM public.geo_elements WHERE external_id IS NOT NULL),
    'types',          (SELECT coalesce(jsonb_agg(DISTINCT type ORDER BY type) FILTER (WHERE type IS NOT NULL), '[]') FROM public.geo_elements WHERE external_id IS NOT NULL),
    'cities',         (SELECT coalesce(jsonb_agg(DISTINCT city ORDER BY city) FILTER (WHERE city IS NOT NULL), '[]') FROM public.geo_elements WHERE external_id IS NOT NULL),
    'geometry_types', (SELECT coalesce(jsonb_agg(DISTINCT geom_kind ORDER BY geom_kind) FILTER (WHERE geom_kind IS NOT NULL), '[]') FROM public.geo_elements WHERE external_id IS NOT NULL),
    'review_statuses',(SELECT coalesce(jsonb_agg(DISTINCT review_status ORDER BY review_status) FILTER (WHERE review_status IS NOT NULL), '[]') FROM public.geo_elements WHERE external_id IS NOT NULL),
    'source_types',   (SELECT coalesce(jsonb_agg(DISTINCT source_type ORDER BY source_type) FILTER (WHERE source_type IS NOT NULL), '[]') FROM public.geo_elements WHERE external_id IS NOT NULL),
    'total',          (SELECT count(*) FROM public.geo_elements WHERE external_id IS NOT NULL));
$function$;
REVOKE ALL ON FUNCTION public."wassell_admin_geo_facets"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_admin_geo_facets"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_admin_geo_geojson(p_q text DEFAULT NULL::text, p_category text DEFAULT NULL::text, p_type text DEFAULT NULL::text, p_city text DEFAULT NULL::text, p_geom_kind text DEFAULT NULL::text, p_review_status text DEFAULT NULL::text, p_is_verified boolean DEFAULT NULL::boolean, p_is_approximate boolean DEFAULT NULL::boolean, p_is_active boolean DEFAULT NULL::boolean, p_is_searchable boolean DEFAULT NULL::boolean, p_conf_min numeric DEFAULT NULL::numeric, p_conf_max numeric DEFAULT NULL::numeric, p_low_confidence boolean DEFAULT NULL::boolean, p_limit integer DEFAULT 3000)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH f AS (
    SELECT e.* FROM public.geo_elements e
    WHERE e.external_id IS NOT NULL AND e.geom IS NOT NULL
      AND (p_category IS NULL OR e.category = p_category)
      AND (p_type IS NULL OR e.type = p_type)
      AND (p_city IS NULL OR e.city ILIKE p_city)
      AND (p_geom_kind IS NULL OR e.geom_kind = p_geom_kind)
      AND (p_review_status IS NULL OR e.review_status = p_review_status)
      AND (p_is_verified IS NULL OR e.is_verified = p_is_verified)
      AND (p_is_approximate IS NULL OR e.is_approximate = p_is_approximate)
      AND (p_is_active IS NULL OR e.is_active = p_is_active)
      AND (p_is_searchable IS NULL OR e.is_searchable = p_is_searchable)
      AND (p_conf_min IS NULL OR e.confidence_score >= p_conf_min)
      AND (p_conf_max IS NULL OR e.confidence_score <= p_conf_max)
      AND (NOT coalesce(p_low_confidence, false) OR (e.confidence_score IS NOT NULL AND e.confidence_score < 0.5))
      AND (
        nullif(btrim(coalesce(p_q,'')),'') IS NULL
        OR e.name_ar ILIKE '%'||btrim(p_q)||'%' OR e.name_en ILIKE '%'||btrim(p_q)||'%'
        OR e.display_name ILIKE '%'||btrim(p_q)||'%' OR e.external_id ILIKE '%'||btrim(p_q)||'%'
        OR EXISTS (SELECT 1 FROM public.geo_element_aliases a WHERE a.element_id = e.id AND a.alias_norm ILIKE '%'||lower(btrim(p_q))||'%')
      )
    ORDER BY e.category, e.external_id
    LIMIT greatest(1, least(coalesce(p_limit, 3000), 5000))
  )
  SELECT jsonb_build_object(
    'type', 'FeatureCollection',
    'count', (SELECT count(*) FROM f),
    'features', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'type', 'Feature',
        'geometry', ST_AsGeoJSON(ST_SimplifyPreserveTopology(f.geom, 0.0001), 6)::jsonb,
        'properties', jsonb_build_object(
          'external_id', f.external_id, 'name_ar', f.name_ar, 'name_en', f.name_en,
          'category', f.category, 'type', f.type, 'geometry_type', f.geom_kind,
          'review_status', f.review_status, 'is_active', f.is_active, 'is_searchable', f.is_searchable,
          'is_verified', f.is_verified, 'confidence_score', f.confidence_score,
          'lat', f.latitude, 'lng', f.longitude)
      )) FROM f), '[]'::jsonb)
  );
$function$;
REVOKE ALL ON FUNCTION public."wassell_admin_geo_geojson"(p_q text, p_category text, p_type text, p_city text, p_geom_kind text, p_review_status text, p_is_verified boolean, p_is_approximate boolean, p_is_active boolean, p_is_searchable boolean, p_conf_min numeric, p_conf_max numeric, p_low_confidence boolean, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_admin_geo_geojson"(p_q text, p_category text, p_type text, p_city text, p_geom_kind text, p_review_status text, p_is_verified boolean, p_is_approximate boolean, p_is_active boolean, p_is_searchable boolean, p_conf_min numeric, p_conf_max numeric, p_low_confidence boolean, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_admin_get_geo_element(p_external_id text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'external_id', e.external_id, 'name_ar', e.name_ar, 'name_en', e.name_en, 'display_name', e.display_name,
    'category', e.category, 'type', e.type, 'city', e.city, 'region_id', e.region_id,
    'geometry_type', e.geom_kind, 'latitude', e.latitude, 'longitude', e.longitude,
    'confidence_score', e.confidence_score, 'is_verified', e.is_verified, 'is_approximate', e.is_approximate,
    'review_status', e.review_status, 'is_active', e.is_active, 'is_searchable', e.is_searchable,
    'source_type', e.source_type, 'source_url', e.source_url, 'notes', e.notes,
    'created_at', e.created_at, 'updated_at', e.updated_at,
    'geometry_summary', jsonb_build_object('postgis_type', ST_GeometryType(e.geom), 'n_points', ST_NPoints(e.geom),
       'n_geometries', ST_NumGeometries(e.geom), 'bbox', ST_AsText(ST_Envelope(e.geom))),
    'geojson', ST_AsGeoJSON(e.geom)::jsonb, 'raw', e.raw,
    'aliases', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'alias', a.alias, 'lang', a.lang) ORDER BY a.lang, a.alias), '[]')
                FROM public.geo_element_aliases a WHERE a.element_id = e.id))
  FROM public.geo_elements e WHERE e.external_id = p_external_id LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public."wassell_admin_get_geo_element"(p_external_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_admin_get_geo_element"(p_external_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_admin_list_geo_elements(p_q text DEFAULT NULL::text, p_category text DEFAULT NULL::text, p_type text DEFAULT NULL::text, p_city text DEFAULT NULL::text, p_geom_kind text DEFAULT NULL::text, p_review_status text DEFAULT NULL::text, p_is_verified boolean DEFAULT NULL::boolean, p_is_approximate boolean DEFAULT NULL::boolean, p_is_active boolean DEFAULT NULL::boolean, p_is_searchable boolean DEFAULT NULL::boolean, p_conf_min numeric DEFAULT NULL::numeric, p_conf_max numeric DEFAULT NULL::numeric, p_low_confidence boolean DEFAULT NULL::boolean, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH f AS (
    SELECT e.* FROM public.geo_elements e
    WHERE e.external_id IS NOT NULL
      AND (p_category IS NULL OR e.category = p_category)
      AND (p_type IS NULL OR e.type = p_type)
      AND (p_city IS NULL OR e.city ILIKE p_city)
      AND (p_geom_kind IS NULL OR e.geom_kind = p_geom_kind)
      AND (p_review_status IS NULL OR e.review_status = p_review_status)
      AND (p_is_verified IS NULL OR e.is_verified = p_is_verified)
      AND (p_is_approximate IS NULL OR e.is_approximate = p_is_approximate)
      AND (p_is_active IS NULL OR e.is_active = p_is_active)
      AND (p_is_searchable IS NULL OR e.is_searchable = p_is_searchable)
      AND (p_conf_min IS NULL OR e.confidence_score >= p_conf_min)
      AND (p_conf_max IS NULL OR e.confidence_score <= p_conf_max)
      AND (NOT coalesce(p_low_confidence, false) OR (e.confidence_score IS NOT NULL AND e.confidence_score < 0.5))
      AND (
        nullif(btrim(coalesce(p_q,'')),'') IS NULL
        OR e.name_ar ILIKE '%'||btrim(p_q)||'%' OR e.name_en ILIKE '%'||btrim(p_q)||'%'
        OR e.display_name ILIKE '%'||btrim(p_q)||'%' OR e.external_id ILIKE '%'||btrim(p_q)||'%'
        OR EXISTS (SELECT 1 FROM public.geo_element_aliases a WHERE a.element_id = e.id AND a.alias_norm ILIKE '%'||lower(btrim(p_q))||'%')
      )
  ),
  page AS (
    SELECT jsonb_build_object(
      'external_id', f.external_id, 'name_ar', f.name_ar, 'name_en', f.name_en, 'display_name', f.display_name,
      'category', f.category, 'type', f.type, 'city', f.city, 'geometry_type', f.geom_kind,
      'confidence_score', f.confidence_score, 'is_verified', f.is_verified, 'is_approximate', f.is_approximate,
      'review_status', f.review_status, 'is_active', f.is_active, 'is_searchable', f.is_searchable,
      'source_type', f.source_type, 'updated_at', f.updated_at, 'created_at', f.created_at) AS r
    FROM f ORDER BY f.category, f.name_en NULLS LAST, f.external_id
    LIMIT greatest(1, least(coalesce(p_limit, 50), 200)) OFFSET greatest(0, coalesce(p_offset, 0))
  )
  SELECT jsonb_build_object('total', (SELECT count(*) FROM f), 'rows', (SELECT coalesce(jsonb_agg(r), '[]'::jsonb) FROM page));
$function$;
REVOKE ALL ON FUNCTION public."wassell_admin_list_geo_elements"(p_q text, p_category text, p_type text, p_city text, p_geom_kind text, p_review_status text, p_is_verified boolean, p_is_approximate boolean, p_is_active boolean, p_is_searchable boolean, p_conf_min numeric, p_conf_max numeric, p_low_confidence boolean, p_limit integer, p_offset integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_admin_list_geo_elements"(p_q text, p_category text, p_type text, p_city text, p_geom_kind text, p_review_status text, p_is_verified boolean, p_is_approximate boolean, p_is_active boolean, p_is_searchable boolean, p_conf_min numeric, p_conf_max numeric, p_low_confidence boolean, p_limit integer, p_offset integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_admin_remove_geo_alias(p_alias_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_eid uuid;
BEGIN
  SELECT element_id INTO v_eid FROM public.geo_element_aliases WHERE id = p_alias_id;
  IF v_eid IS NULL THEN RETURN '[]'::jsonb; END IF;
  DELETE FROM public.geo_element_aliases WHERE id = p_alias_id;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'alias', a.alias, 'lang', a.lang) ORDER BY a.lang, a.alias), '[]')
          FROM public.geo_element_aliases a WHERE a.element_id = v_eid);
END;$function$;
REVOKE ALL ON FUNCTION public."wassell_admin_remove_geo_alias"(p_alias_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_admin_remove_geo_alias"(p_alias_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_admin_update_geo_element(p_external_id text, p_patch jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_rs text;
BEGIN
  IF p_patch ? 'review_status' THEN
    v_rs := p_patch->>'review_status';
    IF v_rs NOT IN ('approved','needs_review','rejected') THEN RAISE EXCEPTION 'invalid review_status: %', v_rs; END IF;
  END IF;
  UPDATE public.geo_elements e SET
    review_status = CASE WHEN p_patch ? 'review_status' THEN p_patch->>'review_status' ELSE e.review_status END,
    is_active     = CASE WHEN p_patch ? 'is_active'     THEN (p_patch->>'is_active')::boolean ELSE e.is_active END,
    is_searchable = CASE WHEN p_patch ? 'is_searchable' THEN (p_patch->>'is_searchable')::boolean ELSE e.is_searchable END,
    name_ar       = CASE WHEN p_patch ? 'name_ar'       THEN nullif(btrim(p_patch->>'name_ar'),'') ELSE e.name_ar END,
    name_en       = CASE WHEN p_patch ? 'name_en'       THEN nullif(btrim(p_patch->>'name_en'),'') ELSE e.name_en END,
    notes         = CASE WHEN p_patch ? 'notes'         THEN nullif(btrim(p_patch->>'notes'),'') ELSE e.notes END,
    display_name  = CASE WHEN (p_patch ? 'name_en') OR (p_patch ? 'name_ar')
                         THEN coalesce(nullif(btrim(coalesce(p_patch->>'name_en', e.name_en)),''),
                                       nullif(btrim(coalesce(p_patch->>'name_ar', e.name_ar)),''), e.external_id)
                         ELSE e.display_name END,
    updated_at    = now()
  WHERE e.external_id = p_external_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'geo_element not found: %', p_external_id; END IF;
  RETURN public.wassell_admin_get_geo_element(p_external_id);
END;$function$;
REVOKE ALL ON FUNCTION public."wassell_admin_update_geo_element"(p_external_id text, p_patch jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_admin_update_geo_element"(p_external_id text, p_patch jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_app_user_id(auth_user_id uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT id FROM users WHERE auth_uid = auth_user_id AND is_active = true LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public."wassell_app_user_id"(auth_user_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_app_user_id"(auth_user_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_area_point_distances(p_points jsonb, p_pieces jsonb)
 RETURNS TABLE(id text, distance_km double precision, nearest_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
  with points as (
    select
      (p->>'id')::text as id,
      ST_SetSRID(
        ST_MakePoint(
          public.try_numeric(p->>'lng')::double precision,
          public.try_numeric(p->>'lat')::double precision
        ), 4326
      )::geography as g
    from jsonb_array_elements(coalesce(p_points, '[]'::jsonb)) as p
    where public.try_numeric(p->>'lat') is not null
      and public.try_numeric(p->>'lng') is not null
  ),
  pieces as (
    select nullif(pc->>'name','') as name, b.geom::geography as g
    from jsonb_array_elements(coalesce(p_pieces, '[]'::jsonb)) as pc
    join public.district_boundaries b
      on pc->>'kind' = 'district'
     and b.district_record_id = (pc->>'district_id')::uuid
    union all
    select nullif(pc->>'name','') as name,
           ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(pc->'geojson'), 4326))::geography as g
    from jsonb_array_elements(coalesce(p_pieces, '[]'::jsonb)) as pc
    where pc->>'kind' = 'polygon' and pc ? 'geojson'
    union all
    select nullif(pc->>'name','') as name,
           case
             when coalesce(public.try_numeric(pc->>'buffer_m'), 0) > 0
               then ST_Buffer(e.geom::geography, public.try_numeric(pc->>'buffer_m')::double precision)
             else e.geom::geography
           end as g
    from jsonb_array_elements(coalesce(p_pieces, '[]'::jsonb)) as pc
    join public.geo_elements e
      on pc->>'kind' = 'element'
     and e.external_id = pc->>'external_id'
  )
  select
    pt.id,
    (min(ST_Distance(pc.g, pt.g)) / 1000.0)::double precision as distance_km,
    (array_agg(pc.name order by ST_Distance(pc.g, pt.g) asc))[1] as nearest_name
  from points pt
  cross join pieces pc
  where pc.g is not null and not ST_IsEmpty(pc.g::geometry)
  group by pt.id;
$function$;
REVOKE ALL ON FUNCTION public."wassell_area_point_distances"(p_points jsonb, p_pieces jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_area_point_distances"(p_points jsonb, p_pieces jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_bedrooms_bucket(p_bedrooms numeric)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE
    WHEN p_bedrooms IS NULL THEN 'all'
    WHEN p_bedrooms <= 2 THEN '1-2'
    WHEN p_bedrooms = 3 THEN '3'
    WHEN p_bedrooms = 4 THEN '4'
    ELSE '5+' END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_bedrooms_bucket"(p_bedrooms numeric) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.wassell_benchmark_confidence(p_deduped integer, p_dupe_ratio numeric, p_source text, p_has_txn boolean)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE
    WHEN p_deduped >= 30 AND p_dupe_ratio <= 0.25 THEN 'high'
    WHEN p_deduped >= 12 AND p_dupe_ratio <= 0.45 THEN 'medium'
    ELSE 'low'
  END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_benchmark_confidence"(p_deduped integer, p_dupe_ratio numeric, p_source text, p_has_txn boolean) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.wassell_budget_bucket(p_val numeric)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE
    WHEN p_val IS NULL OR p_val <= 0 THEN 'all'
    WHEN p_val < 1000000 THEN '<1M'
    WHEN p_val < 2000000 THEN '1-2M'
    WHEN p_val < 3000000 THEN '2-3M'
    WHEN p_val < 5000000 THEN '3-5M'
    ELSE '5M+'
  END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_budget_bucket"(p_val numeric) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.wassell_can_access_file(p_file_id uuid, p_kind text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(
    (SELECT public.wassell_can_access_file_row(
              p_file_id, p_kind, f.uploaded_by_user_id, f.folder_id,
              public.wassell_app_user_id((SELECT auth.uid())),
              public.wassell_is_admin((SELECT auth.uid())),
              NULL, NULL, NULL)
       FROM public.files f WHERE f.id = p_file_id),
    public.wassell_is_admin((SELECT auth.uid())) AND p_file_id IS NOT NULL)
  -- B4 parity: record-derived VIEW access. Mirrors the files_select branch so
  -- the signing endpoints agree with what the caller can already SELECT.
  OR (
    p_kind = 'view'
    AND p_file_id IS NOT NULL
    AND (SELECT public.wassell_file_derived_access_enabled())
    AND EXISTS (
      SELECT 1 FROM public.files f
       WHERE f.id = p_file_id
         AND f.confidentiality IS DISTINCT FROM 'restricted')
    AND p_file_id IN (SELECT d.file_id FROM public.wassell_my_record_derived_file_ids() d)
  )
$function$;
REVOKE ALL ON FUNCTION public."wassell_can_access_file"(p_file_id uuid, p_kind text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_can_access_file"(p_file_id uuid, p_kind text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_can_access_file_row(p_file_id uuid, p_kind text, p_uploader uuid, p_folder uuid, p_app_uid uuid, p_is_admin boolean, p_mos_ok boolean DEFAULT NULL::boolean, p_has_file_grants boolean DEFAULT NULL::boolean, p_has_folder_grants boolean DEFAULT NULL::boolean)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN COALESCE(p_is_admin, false) THEN true
    WHEN p_app_uid IS NULL OR p_file_id IS NULL OR p_uploader IS NULL THEN false
    WHEN p_uploader = p_app_uid THEN true
    WHEN COALESCE(p_has_file_grants, true)
         AND COALESCE(public.wassell_role_satisfies(
               (SELECT fp.role FROM public.file_permissions fp
                 WHERE fp.file_id = p_file_id AND fp.user_id = p_app_uid), p_kind), false)
      THEN true
    WHEN p_kind = 'view'
         AND COALESCE(p_mos_ok, public.wassell_mos_can('read'))
         AND EXISTS (SELECT 1 FROM public.mos_assets ma WHERE ma.file_id = p_file_id)
      THEN true
    WHEN p_folder IS NOT NULL THEN
      public.wassell_role_satisfies(
        CASE WHEN COALESCE(p_has_folder_grants, true)
             THEN public.wassell_folder_cascade_role(p_folder, p_app_uid)
             ELSE NULL END,
        p_kind)
    ELSE false
  END
$function$;
REVOKE ALL ON FUNCTION public."wassell_can_access_file_row"(p_file_id uuid, p_kind text, p_uploader uuid, p_folder uuid, p_app_uid uuid, p_is_admin boolean, p_mos_ok boolean, p_has_file_grants boolean, p_has_folder_grants boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_can_access_file_row"(p_file_id uuid, p_kind text, p_uploader uuid, p_folder uuid, p_app_uid uuid, p_is_admin boolean, p_mos_ok boolean, p_has_file_grants boolean, p_has_folder_grants boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_can_access_folder(p_folder_id uuid, p_kind text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  app_uid uuid := wassell_app_user_id((SELECT auth.uid()));
  creator uuid;
  cascade_role text;
BEGIN
  IF wassell_is_admin((SELECT auth.uid())) THEN RETURN true; END IF;
  IF app_uid IS NULL OR p_folder_id IS NULL THEN RETURN false; END IF;
  SELECT created_by_user_id INTO creator FROM public.folders WHERE id = p_folder_id;
  IF creator IS NULL THEN RETURN false; END IF;
  IF creator = app_uid THEN RETURN true; END IF;
  cascade_role := wassell_folder_cascade_role(p_folder_id, app_uid);
  RETURN wassell_role_satisfies(cascade_role, p_kind);
END $function$;
REVOKE ALL ON FUNCTION public."wassell_can_access_folder"(p_folder_id uuid, p_kind text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_can_access_folder"(p_folder_id uuid, p_kind text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_can_create_record(auth_user_id uuid, rec records)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT wassell_user_has_action(auth_user_id, rec.model_id, 'create');
$function$;
REVOKE ALL ON FUNCTION public."wassell_can_create_record"(auth_user_id uuid, rec records) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_can_create_record"(auth_user_id uuid, rec records) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_can_delete_record(auth_user_id uuid, rec records)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT wassell_user_has_action(auth_user_id, rec.model_id, 'delete')
    AND wassell_record_passes_scope(rec, auth_user_id, 'view')
    AND wassell_record_passes_scope(rec, auth_user_id, 'edit');
$function$;
REVOKE ALL ON FUNCTION public."wassell_can_delete_record"(auth_user_id uuid, rec records) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_can_delete_record"(auth_user_id uuid, rec records) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_can_edit_jsonb(auth_user_id uuid, the_model_id uuid, the_id uuid, the_created_by uuid, the_data jsonb)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT public.wassell_user_has_action(auth_user_id, the_model_id, 'edit')
    AND public.wassell_record_passes_scope(
          jsonb_populate_record(NULL::records, jsonb_build_object(
            'id',                 the_id,
            'model_id',           the_model_id,
            'data',               the_data,
            'created_by_user_id', the_created_by
          )),
          auth_user_id, 'view'
        )
    AND public.wassell_record_passes_scope(
          jsonb_populate_record(NULL::records, jsonb_build_object(
            'id',                 the_id,
            'model_id',           the_model_id,
            'data',               the_data,
            'created_by_user_id', the_created_by
          )),
          auth_user_id, 'edit'
        );
$function$;
REVOKE ALL ON FUNCTION public."wassell_can_edit_jsonb"(auth_user_id uuid, the_model_id uuid, the_id uuid, the_created_by uuid, the_data jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_can_edit_jsonb"(auth_user_id uuid, the_model_id uuid, the_id uuid, the_created_by uuid, the_data jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_can_edit_record(auth_user_id uuid, rec records)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT wassell_user_has_action(auth_user_id, rec.model_id, 'edit')
    AND wassell_record_passes_scope(rec, auth_user_id, 'view')
    AND wassell_record_passes_scope(rec, auth_user_id, 'edit');
$function$;
REVOKE ALL ON FUNCTION public."wassell_can_edit_record"(auth_user_id uuid, rec records) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_can_edit_record"(auth_user_id uuid, rec records) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_can_view_jsonb(auth_user_id uuid, the_model_id uuid, the_id uuid, the_created_by uuid, the_data jsonb)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT public.wassell_user_has_action(auth_user_id, the_model_id, 'view')
    AND public.wassell_record_passes_scope(
          jsonb_populate_record(NULL::records, jsonb_build_object(
            'id',                 the_id,
            'model_id',           the_model_id,
            'data',               the_data,
            'created_by_user_id', the_created_by
          )),
          auth_user_id, 'view'
        );
$function$;
REVOKE ALL ON FUNCTION public."wassell_can_view_jsonb"(auth_user_id uuid, the_model_id uuid, the_id uuid, the_created_by uuid, the_data jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_can_view_jsonb"(auth_user_id uuid, the_model_id uuid, the_id uuid, the_created_by uuid, the_data jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_can_view_record(auth_user_id uuid, rec records)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT wassell_user_has_action(auth_user_id, rec.model_id, 'view')
    AND wassell_record_passes_scope(rec, auth_user_id, 'view');
$function$;
REVOKE ALL ON FUNCTION public."wassell_can_view_record"(auth_user_id uuid, rec records) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_can_view_record"(auth_user_id uuid, rec records) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_can_view_workflows(auth_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE((
    SELECT p.is_admin OR COALESCE(p.can_view_workflows, false) FROM profiles p
      JOIN users u ON u.profile_id = p.id
     WHERE u.auth_uid = auth_user_id AND u.is_active = true LIMIT 1
  ), false);
$function$;
REVOKE ALL ON FUNCTION public."wassell_can_view_workflows"(auth_user_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_can_view_workflows"(auth_user_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_canon_property_type(p_raw text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE
    WHEN p_raw IS NULL OR btrim(p_raw) = '' THEN 'أخرى'
    WHEN p_raw ILIKE '%فيلا%' OR p_raw ILIKE '%دوبلكس%' OR p_raw ILIKE '%دبلكس%' OR p_raw ILIKE '%فلل%' THEN 'فيلا'
    WHEN p_raw ILIKE '%تاون%' THEN 'تاون هاوس'
    WHEN p_raw ILIKE '%شقة%' OR p_raw ILIKE '%شقه%' OR p_raw ILIKE '%شقق%' THEN 'شقة'
    WHEN p_raw ILIKE '%عمارة%' OR p_raw ILIKE '%عماره%' OR p_raw ILIKE '%عمائر%' THEN 'عمارة'
    WHEN p_raw ILIKE '%استراح%' THEN 'استراحة'
    WHEN p_raw ILIKE '%دور%' THEN 'دور'
    WHEN p_raw ILIKE '%أرض%' OR p_raw ILIKE '%ارض%' OR p_raw ILIKE '%اراض%' OR p_raw ILIKE '%أراض%' THEN 'أرض'
    WHEN p_raw ILIKE '%تجاري%' OR p_raw ILIKE '%تجاره%' OR p_raw ILIKE '%مكتب%' OR p_raw ILIKE '%محل%' OR p_raw ILIKE '%معرض%' THEN 'تجاري'
    WHEN p_raw ILIKE '%سكني%' OR p_raw ILIKE '%سكنيه%' THEN 'سكني'
    ELSE 'أخرى'
  END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_canon_property_type"(p_raw text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.wassell_chat_scope_class()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT public.wassell_view_scope_class(
           (SELECT auth.uid()),
           (SELECT id FROM public.models WHERE name = 'chats' LIMIT 1))
$function$;
REVOKE ALL ON FUNCTION public."wassell_chat_scope_class"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_chat_scope_class"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_city_district_shapes(p_city_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '15s'
AS $function$
  with member_cities as (
    select p_city_id::text as cid
    union
    select member_city_id::text from public.city_metro_groups where parent_city_id = p_city_id
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'district_id', b.district_record_id,
      'name',
        coalesce(d.data->>'display_name', d.data->>'name_ar', d.data->>'name_en')
        || case when d.data->>'city_lookup' <> p_city_id::text
                then ' — ' || coalesce(d.data->>'city_name_ar', d.data->>'city_name_en', '')
                else '' end,
      'name_en',
        coalesce(d.data->>'name_en', d.data->>'name_ar', d.data->>'display_name')
        || case when d.data->>'city_lookup' <> p_city_id::text
                then ' — ' || coalesce(d.data->>'city_name_en', d.data->>'city_name_ar', '')
                else '' end,
      'geojson', ST_AsGeoJSON(ST_SimplifyPreserveTopology(b.geom, 0.0002), 5)::jsonb
    )
    order by coalesce(d.data->>'display_name', d.data->>'name_ar')
  ), '[]'::jsonb)
  from public.district_boundaries b
  join public.unified_records d on d.id = b.district_record_id
  where b.is_active
    and d.data->>'city_lookup' in (select cid from member_cities)
$function$;
REVOKE ALL ON FUNCTION public."wassell_city_district_shapes"(p_city_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_city_district_shapes"(p_city_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_city_zone_districts(p_city text, p_zone text)
 RETURNS TABLE(district_id uuid, district_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_zone text := lower(btrim(coalesce(p_zone,'')));
  v_city_id text;
BEGIN
  -- Resolve the city's id (all districts of a city share one city_id).
  SELECT d.city_id INTO v_city_id
  FROM public.districts d
  WHERE (d.city_name_ar = p_city OR d.city_id = p_city)
  LIMIT 1;
  IF v_city_id IS NULL THEN RETURN; END IF;

  -- 1) Curated override wins.
  IF EXISTS (SELECT 1 FROM public.geo_zone_overrides o WHERE o.city_id = v_city_id AND o.zone = v_zone) THEN
    RETURN QUERY
      SELECT d.id, coalesce(d.name_ar, d.display_name)
      FROM public.geo_zone_overrides o
      JOIN public.districts d ON d.id::text = o.district_id
      WHERE o.city_id = v_city_id AND o.zone = v_zone;
    RETURN;
  END IF;

  -- 2) Coordinate default.
  RETURN QUERY SELECT g.district_id, g.district_name
  FROM public.wassell_city_zone_geometric(v_city_id, v_zone) g;
END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_city_zone_districts"(p_city text, p_zone text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_city_zone_districts"(p_city text, p_zone text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_city_zone_geometric(p_city_id text, p_zone text)
 RETURNS TABLE(district_id uuid, district_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH city_d AS (
    SELECT d.id, coalesce(d.name_ar, d.display_name) AS nm, d.centroid_lat AS lat, d.centroid_lng AS lng
    FROM public.districts d
    WHERE d.city_id = p_city_id AND d.centroid_lat IS NOT NULL AND d.centroid_lng IS NOT NULL
  ), s AS (
    SELECT min(lat) lat0, max(lat) lat1, min(lng) lng0, max(lng) lng1 FROM city_d
  ), rel AS (
    SELECT c.id, c.nm,
      CASE WHEN s.lat1 = s.lat0 THEN 0.5 ELSE (c.lat - s.lat0) / (s.lat1 - s.lat0) END AS rlat,
      CASE WHEN s.lng1 = s.lng0 THEN 0.5 ELSE (c.lng - s.lng0) / (s.lng1 - s.lng0) END AS rlng
    FROM city_d c CROSS JOIN s
  )
  SELECT r.id, r.nm FROM rel r
  WHERE CASE lower(btrim(coalesce(p_zone, '')))
    WHEN 'north'     THEN r.rlat >= 0.60
    WHEN 'south'     THEN r.rlat <= 0.40
    WHEN 'east'      THEN r.rlng >= 0.60
    WHEN 'west'      THEN r.rlng <= 0.40
    WHEN 'center'    THEN r.rlat BETWEEN 0.35 AND 0.65 AND r.rlng BETWEEN 0.35 AND 0.65
    WHEN 'northeast' THEN r.rlat >= 0.55 AND r.rlng >= 0.55
    WHEN 'northwest' THEN r.rlat >= 0.55 AND r.rlng <= 0.45
    WHEN 'southeast' THEN r.rlat <= 0.45 AND r.rlng >= 0.55
    WHEN 'southwest' THEN r.rlat <= 0.45 AND r.rlng <= 0.45
    ELSE false END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_city_zone_geometric"(p_city_id text, p_zone text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_city_zone_geometric"(p_city_id text, p_zone text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_compile_client_geo(p_client_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_items jsonb;
BEGIN
  SELECT r.data->'location_items' INTO v_items
  FROM public.records r JOIN public.models m ON m.id = r.model_id
  WHERE m.name = 'clients' AND r.id = p_client_id LIMIT 1;
  RETURN public.wassell_compile_geo_items(p_client_id, v_items);
END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_compile_client_geo"(p_client_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_compile_client_geo"(p_client_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_compile_geo_items(p_client_id uuid, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_items jsonb := p_items; v_item jsonb; v_cond jsonb;
  v_kind text; v_polarity text; v_item_id text; v_rule text;
  v_district uuid; v_geom geometry; v_ref_geom geometry; v_direction text;
  v_vstatus text; v_dids uuid[];
  v_el_geom geometry; v_el_geog geography; v_el_kind text; v_el_clean geometry;
  v_el_active boolean; v_el_status text; v_el_conf numeric;
  v_usable boolean; v_buf geometry; v_dist double precision;
  v_line geometry;
  v_includes int := 0; v_excludes int := 0; v_review int := 0; v_n int := 0;
  CONFIDENCE_FLOOR constant numeric := 0.5;
  DIRECTION_DEFAULT_M constant double precision := 5000;
BEGIN
  DELETE FROM public.client_pref_geometry WHERE client_id = p_client_id;

  IF v_items IS NULL OR jsonb_typeof(v_items) <> 'array' THEN
    RETURN jsonb_build_object('compiled', 0, 'includes', 0, 'excludes', 0, 'needs_review', 0);
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_items) LOOP
    v_kind := coalesce(v_item->>'kind', '');
    v_polarity := lower(coalesce(v_item->>'polarity', 'include'));
    IF v_polarity NOT IN ('include', 'exclude') THEN v_polarity := 'include'; END IF;
    v_item_id := coalesce(v_item->>'id', 'item_' || v_n::text);
    v_geom := NULL; v_ref_geom := NULL; v_direction := NULL; v_dids := '{}'; v_vstatus := 'ok';

    IF v_kind = 'district' THEN
      v_district := NULL;
      BEGIN v_district := (v_item->>'district_id')::uuid;
      EXCEPTION WHEN others THEN v_district := NULL; END;
      IF v_district IS NULL THEN
        v_vstatus := 'needs_review';
      ELSE
        SELECT ST_Multi(b.geom) INTO v_geom FROM public.district_boundaries b
        WHERE b.district_record_id = v_district AND b.is_active LIMIT 1;
        v_dids := ARRAY[v_district];
      END IF;

    ELSIF v_kind = 'drawn_area' THEN
      BEGIN
        v_geom := ST_SetSRID(
          ST_GeomFromGeoJSON(jsonb_build_object('type', 'Polygon', 'coordinates', jsonb_build_array(v_item->'coordinates'))::text),
          4326);
        IF v_geom IS NULL OR ST_NPoints(v_geom) < 4 THEN
          v_vstatus := 'needs_review'; v_geom := NULL;
        ELSE
          v_geom := ST_CollectionExtract(ST_MakeValid(v_geom), 3);
          IF v_geom IS NULL OR ST_IsEmpty(v_geom) THEN
            v_vstatus := 'needs_review'; v_geom := NULL;
          END IF;
        END IF;
      EXCEPTION WHEN others THEN
        v_vstatus := 'needs_review'; v_geom := NULL;
      END;

    ELSIF v_kind = 'element_rule' THEN
      IF jsonb_typeof(v_item->'conditions') = 'array' THEN
        FOR v_cond IN SELECT * FROM jsonb_array_elements(v_item->'conditions') LOOP
          v_rule := coalesce(v_cond->>'rule', '');
          v_el_geom := NULL; v_el_geog := NULL; v_el_kind := NULL;
          v_el_active := NULL; v_el_status := NULL; v_el_conf := NULL;
          SELECT e.geom, e.centroid_geog, e.geom_kind, e.is_active, e.review_status, e.confidence_score
            INTO v_el_geom, v_el_geog, v_el_kind, v_el_active, v_el_status, v_el_conf
          FROM public.geo_elements e
          WHERE e.external_id = (v_cond->>'element_id') LIMIT 1;

          v_usable := v_el_active IS NOT NULL
            AND coalesce(v_el_active, false)
            AND coalesce(v_el_status, 'approved') <> 'rejected'
            AND (v_el_conf IS NULL OR v_el_conf >= CONFIDENCE_FLOOR);

          v_el_clean := v_el_geom;
          IF v_el_geom IS NOT NULL AND GeometryType(v_el_geom) = 'GEOMETRYCOLLECTION' THEN
            v_el_clean := ST_CollectionExtract(v_el_geom,
              CASE v_el_kind WHEN 'polygon' THEN 3 WHEN 'linestring' THEN 2 ELSE 1 END);
          END IF;

          IF NOT v_usable THEN
            v_vstatus := 'needs_review';
          ELSIF v_rule = 'within_radius' THEN
            v_dist := public.try_numeric(v_cond->>'distance_m');
            IF v_dist IS NULL OR v_dist <= 0 OR v_el_geog IS NULL THEN
              v_vstatus := 'needs_review';
            ELSE
              v_buf := ST_Buffer(v_el_geog, v_dist, 'quad_segs=16')::geometry;
              v_geom := CASE WHEN v_geom IS NULL THEN v_buf ELSE ST_Intersection(v_geom, v_buf) END;
            END IF;
          ELSIF v_rule = 'within_distance' THEN
            v_dist := public.try_numeric(v_cond->>'distance_m');
            IF v_dist IS NULL OR v_dist <= 0 OR v_el_clean IS NULL THEN
              v_vstatus := 'needs_review';
            ELSE
              v_buf := ST_Buffer(v_el_clean::geography, v_dist, 'quad_segs=16')::geometry;
              v_geom := CASE WHEN v_geom IS NULL THEN v_buf ELSE ST_Intersection(v_geom, v_buf) END;
            END IF;
          ELSIF v_rule = 'inside_area' THEN
            IF v_el_clean IS NULL OR v_el_kind <> 'polygon' THEN
              v_vstatus := 'needs_review';
            ELSE
              v_geom := CASE WHEN v_geom IS NULL THEN v_el_clean ELSE ST_Intersection(v_geom, v_el_clean) END;
            END IF;
          ELSIF v_rule IN ('north_of', 'south_of', 'east_of', 'west_of') THEN
            IF v_el_clean IS NULL OR v_el_kind <> 'linestring' OR v_direction IS NOT NULL THEN
              v_vstatus := 'needs_review';
            ELSE
              v_dist := coalesce(public.try_numeric(v_cond->>'distance_m'), DIRECTION_DEFAULT_M);
              IF v_dist <= 0 THEN v_dist := DIRECTION_DEFAULT_M; END IF;
              v_line := coalesce(ST_SimplifyPreserveTopology(v_el_clean, 0.001), v_el_clean);
              v_buf := ST_Buffer(v_line::geography, v_dist, 'quad_segs=8')::geometry;
              v_geom := CASE WHEN v_geom IS NULL THEN v_buf ELSE ST_Intersection(v_geom, v_buf) END;
              v_ref_geom := v_line;
              v_direction := split_part(v_rule, '_', 1);
            END IF;
          ELSE
            v_vstatus := 'needs_review';
          END IF;
        END LOOP;
      ELSE
        v_vstatus := 'needs_review';
      END IF;

      IF v_vstatus = 'ok' AND v_geom IS NULL AND v_direction IS NULL THEN
        v_vstatus := 'needs_review';
      END IF;

    ELSE
      v_vstatus := 'needs_review';
    END IF;

    IF v_geom IS NOT NULL THEN v_geom := ST_Multi(v_geom); END IF;

    INSERT INTO public.client_pref_geometry
      (client_id, item_id, polarity, kind, geom, ref_geom, direction, district_ids, validation_status, compiled_at)
    VALUES (p_client_id, v_item_id, v_polarity, coalesce(nullif(v_kind,''),'unknown'),
            v_geom, v_ref_geom, v_direction, v_dids, v_vstatus, now())
    ON CONFLICT (client_id, item_id) DO UPDATE
      SET polarity = EXCLUDED.polarity, kind = EXCLUDED.kind, geom = EXCLUDED.geom,
          ref_geom = EXCLUDED.ref_geom, direction = EXCLUDED.direction,
          district_ids = EXCLUDED.district_ids, validation_status = EXCLUDED.validation_status,
          compiled_at = now();

    v_n := v_n + 1;
    IF v_vstatus = 'needs_review' THEN v_review := v_review + 1;
    ELSIF v_polarity = 'include' THEN v_includes := v_includes + 1;
    ELSE v_excludes := v_excludes + 1; END IF;
  END LOOP;

  RETURN jsonb_build_object('compiled', v_n, 'includes', v_includes, 'excludes', v_excludes, 'needs_review', v_review);
END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_compile_geo_items"(p_client_id uuid, p_items jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_compile_geo_items"(p_client_id uuid, p_items jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_debug_ctx()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  SELECT jsonb_build_object(
    'current_user', current_user,
    'session_user', session_user,
    'role_guc', current_setting('role', true),
    'jwt_claims', NULLIF(current_setting('request.jwt.claims', true), '')
  );
$function$;
REVOKE ALL ON FUNCTION public."wassell_debug_ctx"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.wassell_default_sales_rep()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(
    (SELECT sc.default_sales_rep
       FROM public.wassell_sales_config sc
       JOIN public.users u ON u.id = sc.default_sales_rep AND u.is_active
      WHERE sc.id
      LIMIT 1),
    (SELECT u.id
       FROM public.users u
       JOIN public.profiles pr ON pr.id = u.profile_id
      WHERE pr.is_admin AND u.is_active
      ORDER BY (u.email = 'r.abanumay@wassel.re') DESC, u.created_at ASC
      LIMIT 1)
  );
$function$;
REVOKE ALL ON FUNCTION public."wassell_default_sales_rep"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_default_sales_rep"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_district_shapes_by_ids(p_ids uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '15s'
AS $function$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'district_id', b.district_record_id,
      'name', coalesce(d.data->>'display_name', d.data->>'name_ar', d.data->>'name_en'),
      'name_en', coalesce(d.data->>'name_en', d.data->>'name_ar', d.data->>'display_name'),
      'city', coalesce(d.data->>'city_name_ar', d.data->>'city_name_en', ''),
      'city_en', coalesce(d.data->>'city_name_en', d.data->>'city_name_ar', ''),
      'geojson', ST_AsGeoJSON(ST_SimplifyPreserveTopology(b.geom, 0.0002), 5)::jsonb
    )
    order by coalesce(d.data->>'display_name', d.data->>'name_ar')
  ), '[]'::jsonb)
  from public.district_boundaries b
  join public.unified_records d on d.id = b.district_record_id
  where b.is_active
    and b.district_record_id = any(p_ids)
$function$;
REVOKE ALL ON FUNCTION public."wassell_district_shapes_by_ids"(p_ids uuid[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_district_shapes_by_ids"(p_ids uuid[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_districts_side_of_road(p_district_ids uuid[], p_road_external_id text, p_side text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '20s'
AS $function$
  with road as (
    select ST_LineMerge(ST_Force2D(g.geom)) as geom
    from public.geo_elements g
    where g.external_id = p_road_external_id and g.is_active
    limit 1
  ),
  d as (
    select b.district_record_id as district_id,
           coalesce(u.data->>'display_name', u.data->>'name_ar', u.data->>'name_en') as name,
           coalesce(u.data->>'name_en', u.data->>'name_ar', u.data->>'display_name') as name_en,
           ST_MakeValid(ST_Force2D(b.geom)) as geom
    from public.district_boundaries b
    join public.unified_records u on u.id = b.district_record_id
    where b.is_active and b.district_record_id = any(p_district_ids)
  ),
  pieces as (
    select d.district_id, d.name, d.name_en, d.geom as whole,
           ST_Intersects(d.geom, road.geom) as crossed,
           (ST_Dump(case when ST_Intersects(d.geom, road.geom) then ST_Split(d.geom, road.geom) else d.geom end)).geom as piece
    from d, road
  ),
  sided as (
    select p.*,
      case p_side
        when 'west'  then ST_X(ST_Centroid(p.piece)) < ST_X(ST_ClosestPoint(road.geom, ST_Centroid(p.piece)))
        when 'east'  then ST_X(ST_Centroid(p.piece)) > ST_X(ST_ClosestPoint(road.geom, ST_Centroid(p.piece)))
        when 'north' then ST_Y(ST_Centroid(p.piece)) > ST_Y(ST_ClosestPoint(road.geom, ST_Centroid(p.piece)))
        when 'south' then ST_Y(ST_Centroid(p.piece)) < ST_Y(ST_ClosestPoint(road.geom, ST_Centroid(p.piece)))
        else null
      end as on_side
    from pieces p, road
  ),
  per_district as (
    select district_id, name, name_en, bool_or(crossed) as crossed,
           ST_Multi(ST_Union(piece) filter (where on_side)) as kept_geom,
           round((ST_Area(ST_Union(piece) filter (where on_side)::geography) / 1e6)::numeric, 2) as kept_km2,
           round((ST_Area(min(whole)::geography) / 1e6)::numeric, 2) as total_km2
    from sided
    group by district_id, name, name_en
  )
  select case when (select count(*) from road) = 0 or p_side not in ('west','east','north','south') then null
         else coalesce(jsonb_agg(jsonb_build_object(
           'district_id', district_id,
           'name', name,
           'name_en', name_en,
           'crossed', crossed,
           'kept', kept_geom is not null,
           'kept_km2', kept_km2,
           'total_km2', total_km2,
           'geojson', case when kept_geom is not null
                           then ST_AsGeoJSON(ST_SimplifyPreserveTopology(kept_geom, 0.0002), 5)::jsonb end
         ) order by name), '[]'::jsonb) end
  from per_district
$function$;
REVOKE ALL ON FUNCTION public."wassell_districts_side_of_road"(p_district_ids uuid[], p_road_external_id text, p_side text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_districts_side_of_road"(p_district_ids uuid[], p_road_external_id text, p_side text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_effective_file_roles(p_file_ids uuid[])
 RETURNS TABLE(file_id uuid, role text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  app_uid  uuid    := wassell_app_user_id((SELECT auth.uid()));
  is_admin boolean := wassell_is_admin((SELECT auth.uid()));
  fid uuid;
  uploader uuid;
  fld uuid;
  direct_role text;
  cascade_role text;
  r int;
BEGIN
  IF app_uid IS NULL OR p_file_ids IS NULL THEN RETURN; END IF;
  FOREACH fid IN ARRAY p_file_ids LOOP
    SELECT uploaded_by_user_id, folder_id INTO uploader, fld FROM public.files WHERE id = fid;
    IF uploader IS NULL THEN CONTINUE; END IF;
    IF is_admin OR uploader = app_uid THEN
      file_id := fid; role := 'owner'; RETURN NEXT; CONTINUE;
    END IF;
    SELECT fp.role INTO direct_role
      FROM public.file_permissions fp
     WHERE fp.file_id = fid AND fp.user_id = app_uid;
    cascade_role := CASE WHEN fld IS NOT NULL
                        THEN wassell_folder_cascade_role(fld, app_uid)
                        ELSE NULL END;
    r := GREATEST(wassell_role_rank(direct_role), wassell_role_rank(cascade_role));
    IF r > 0 THEN
      file_id := fid;
      role := CASE r WHEN 3 THEN 'owner' WHEN 2 THEN 'editor' ELSE 'viewer' END;
      RETURN NEXT;
    END IF;
  END LOOP;
END $function$;
REVOKE ALL ON FUNCTION public."wassell_effective_file_roles"(p_file_ids uuid[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_effective_file_roles"(p_file_ids uuid[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_effective_folder_roles(p_folder_ids uuid[])
 RETURNS TABLE(folder_id uuid, role text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  app_uid  uuid    := wassell_app_user_id((SELECT auth.uid()));
  is_admin boolean := wassell_is_admin((SELECT auth.uid()));
  fid uuid;
  creator uuid;
  cascade_role text;
BEGIN
  IF app_uid IS NULL OR p_folder_ids IS NULL THEN RETURN; END IF;
  FOREACH fid IN ARRAY p_folder_ids LOOP
    SELECT created_by_user_id INTO creator FROM public.folders WHERE id = fid;
    IF creator IS NULL THEN CONTINUE; END IF;
    IF is_admin OR creator = app_uid THEN
      folder_id := fid; role := 'owner'; RETURN NEXT; CONTINUE;
    END IF;
    cascade_role := wassell_folder_cascade_role(fid, app_uid);
    IF cascade_role IS NOT NULL THEN
      folder_id := fid; role := cascade_role; RETURN NEXT;
    END IF;
  END LOOP;
END $function$;
REVOKE ALL ON FUNCTION public."wassell_effective_folder_roles"(p_folder_ids uuid[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_effective_folder_roles"(p_folder_ids uuid[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_file_derived_access_enabled()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT coalesce((SELECT s.derived_view_enabled
                     FROM public.file_access_settings s WHERE s.id), false)
$function$;
REVOKE ALL ON FUNCTION public."wassell_file_derived_access_enabled"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_file_derived_access_enabled"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_file_is_public_marketing(p_file_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH ap AS (SELECT id FROM public.models WHERE name = 'all_projects' LIMIT 1),
       un AS (SELECT id FROM public.models WHERE name = 'units' LIMIT 1),
       pd AS (SELECT id FROM public.models WHERE name = 'project_details' LIMIT 1)
  SELECT
    EXISTS (
      SELECT 1
      FROM public.records pr
      WHERE pr.model_id = (SELECT id FROM ap)
        AND COALESCE((pr.data->>'is_public')::boolean, false) = true
        AND (   pr.data @> jsonb_build_object('main_image', p_file_id::text)
             OR pr.data @> jsonb_build_object('image_url',  p_file_id::text)
             OR pr.data @> jsonb_build_object('project_images', jsonb_build_array(p_file_id::text)))
    )
    OR EXISTS (
      SELECT 1
      FROM public.records pdr
      JOIN public.records pr ON pr.id = public._pub_try_uuid(pdr.data->>'project_id')
                            AND pr.model_id = (SELECT id FROM ap)
      WHERE pdr.model_id = (SELECT id FROM pd)
        AND COALESCE((pr.data->>'is_public')::boolean, false) = true
        AND p_file_id::text IN (
          pdr.data->>'hero_image_url', pdr.data->>'agent_image_url',
          pdr.data->>'gallery_image_1', pdr.data->>'gallery_image_2',
          pdr.data->>'gallery_image_3', pdr.data->>'gallery_image_4',
          pdr.data->>'gallery_image_5', pdr.data->>'gallery_image_6',
          pdr.data->>'gallery_image_7', pdr.data->>'gallery_image_8'
        )
    )
    OR EXISTS (
      SELECT 1
      FROM public.records u
      WHERE u.model_id = (SELECT id FROM un)
        AND u.data @> jsonb_build_object('unit_plan', p_file_id::text)
        AND EXISTS (
          SELECT 1 FROM public.records pr
          WHERE pr.model_id = (SELECT id FROM ap)
            AND pr.id = public._pub_try_uuid(
                  CASE WHEN jsonb_typeof(u.data->'project_id') = 'array'
                       THEN u.data->'project_id'->>0 ELSE u.data->>'project_id' END)
            AND COALESCE((pr.data->>'is_public')::boolean, false) = true
        )
    );
$function$;
REVOKE ALL ON FUNCTION public."wassell_file_is_public_marketing"(p_file_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_file_is_public_marketing"(p_file_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_file_linked_search(p_file_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT nullif(public.wassell_search_norm(string_agg(nm, ' ')), '')
    FROM (
      SELECT DISTINCT coalesce(
               ur.data->>'project_name', ur.data->>'name', ur.data->>'full_name',
               ur.data->>'client_name', ur.data->>'title', ur.data->>'label',
               ur.data->>'developer', ur.data->>'unit_number') AS nm
        FROM public.file_links l
        JOIN public.unified_records ur ON ur.id = l.record_id
       WHERE l.file_id = p_file_id
    ) s
   WHERE nullif(btrim(nm), '') IS NOT NULL;
$function$;
REVOKE ALL ON FUNCTION public."wassell_file_linked_search"(p_file_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_file_linked_search"(p_file_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_folder_cascade_role(p_folder_id uuid, p_user_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  best_role text;
BEGIN
  IF p_folder_id IS NULL OR p_user_id IS NULL THEN RETURN NULL; END IF;
  WITH RECURSIVE ancestors AS (
    SELECT id, parent_folder_id FROM public.folders WHERE id = p_folder_id
    UNION ALL
    SELECT f.id, f.parent_folder_id
      FROM public.folders f
      JOIN ancestors a ON f.id = a.parent_folder_id
  )
  SELECT CASE
           WHEN MAX(CASE role WHEN 'owner' THEN 3 WHEN 'editor' THEN 2 WHEN 'viewer' THEN 1 ELSE 0 END) = 3 THEN 'owner'
           WHEN MAX(CASE role WHEN 'owner' THEN 3 WHEN 'editor' THEN 2 WHEN 'viewer' THEN 1 ELSE 0 END) = 2 THEN 'editor'
           WHEN MAX(CASE role WHEN 'owner' THEN 3 WHEN 'editor' THEN 2 WHEN 'viewer' THEN 1 ELSE 0 END) = 1 THEN 'viewer'
           ELSE NULL
         END
    INTO best_role
    FROM public.folder_permissions
   WHERE folder_id IN (SELECT id FROM ancestors)
     AND user_id = p_user_id;
  RETURN best_role;
END $function$;
REVOKE ALL ON FUNCTION public."wassell_folder_cascade_role"(p_folder_id uuid, p_user_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_folder_cascade_role"(p_folder_id uuid, p_user_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_geo_choropleth_shapes(p_tier text, p_parent_external_id text DEFAULT NULL::text, p_country text DEFAULT 'SA'::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '20s'
AS $function$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'tier', tier,
      'record_id', record_id,
      'external_id', external_id,
      'parent_external_id', parent_external_id,
      'name_ar', name_ar,
      'name_en', name_en,
      'geojson', ST_AsGeoJSON(
        ST_SimplifyPreserveTopology(
          geom,
          case p_tier when 'region' then 0.002 when 'city' then 0.0008 else 0.0002 end
        ), 5
      )::jsonb
    )
    order by coalesce(name_ar, name_en)
  ), '[]'::jsonb)
  from public.geo_boundaries
  where country_code = p_country
    and tier = p_tier
    and (p_parent_external_id is null or parent_external_id = p_parent_external_id)
$function$;
REVOKE ALL ON FUNCTION public."wassell_geo_choropleth_shapes"(p_tier text, p_parent_external_id text, p_country text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_geo_choropleth_shapes"(p_tier text, p_parent_external_id text, p_country text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_geo_choropleth_tree(p_country text DEFAULT 'SA'::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '15s'
AS $function$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'tier', tier,
      'record_id', record_id,
      'external_id', external_id,
      'parent_external_id', parent_external_id,
      'name_ar', name_ar,
      'name_en', name_en
    )
    order by tier, coalesce(name_ar, name_en)
  ), '[]'::jsonb)
  from public.geo_boundaries
  where country_code = p_country
    and tier in ('region', 'city', 'district')
$function$;
REVOKE ALL ON FUNCTION public."wassell_geo_choropleth_tree"(p_country text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_geo_choropleth_tree"(p_country text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_geo_dir_match(p_ref geometry, p_pt geometry, p_dir text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN p_ref IS NULL OR p_pt IS NULL THEN false
    WHEN p_dir = 'north' THEN ST_Y(p_pt) > ST_Y(ST_ClosestPoint(p_ref, p_pt))
    WHEN p_dir = 'south' THEN ST_Y(p_pt) < ST_Y(ST_ClosestPoint(p_ref, p_pt))
    WHEN p_dir = 'east'  THEN ST_X(p_pt) > ST_X(ST_ClosestPoint(p_ref, p_pt))
    WHEN p_dir = 'west'  THEN ST_X(p_pt) < ST_X(ST_ClosestPoint(p_ref, p_pt))
    ELSE false
  END
$function$;
REVOKE ALL ON FUNCTION public."wassell_geo_dir_match"(p_ref geometry, p_pt geometry, p_dir text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.wassell_geo_element_shapes(p_external_ids text[])
 RETURNS TABLE(external_id text, name_ar text, name_en text, display_name text, element_type text, geojson jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    e.external_id,
    e.name_ar,
    e.name_en,
    e.display_name,
    e.element_type,
    ST_AsGeoJSON(ST_SimplifyPreserveTopology(e.geom, 0.0001), 6)::jsonb
  FROM public.geo_elements e
  WHERE e.external_id = ANY (p_external_ids)
    AND e.geom IS NOT NULL
    AND e.is_active
    AND e.is_searchable
    AND coalesce(e.review_status, '') <> 'rejected'
  LIMIT 50;
$function$;
REVOKE ALL ON FUNCTION public."wassell_geo_element_shapes"(p_external_ids text[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_geo_element_shapes"(p_external_ids text[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_geo_elements_set_country()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.country_code IS NULL THEN
    NEW.country_code := CASE NEW.raw->>'country'
      WHEN 'Saudi Arabia'         THEN 'SA'
      WHEN 'United Arab Emirates' THEN 'AE'
      ELSE NULL
    END;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_geo_elements_set_country"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.wassell_geo_exclude_match(p_geom geometry, p_ref geometry, p_dir text, p_dids uuid[], p_pt geometry, p_district uuid)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'public'
AS $function$
  SELECT (p_pt IS NOT NULL AND public.wassell_geo_region_contains(p_geom, p_ref, p_dir, p_pt))
      OR (p_district IS NOT NULL AND p_district = ANY(p_dids))
$function$;
REVOKE ALL ON FUNCTION public."wassell_geo_exclude_match"(p_geom geometry, p_ref geometry, p_dir text, p_dids uuid[], p_pt geometry, p_district uuid) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.wassell_geo_item_match(p_geom geometry, p_ref geometry, p_dir text, p_dids uuid[], p_pt geometry, p_district uuid)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN p_pt IS NOT NULL THEN public.wassell_geo_region_contains(p_geom, p_ref, p_dir, p_pt)
    ELSE (p_district IS NOT NULL AND p_district = ANY(p_dids))
  END
$function$;
REVOKE ALL ON FUNCTION public."wassell_geo_item_match"(p_geom geometry, p_ref geometry, p_dir text, p_dids uuid[], p_pt geometry, p_district uuid) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.wassell_geo_match(p_client_id uuid)
 RETURNS TABLE(record_id uuid, matched_item_ids text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '20s'
AS $function$
  with inc as (
    select item_id, geom, ref_geom, direction, district_ids
    from public.client_pref_geometry
    where client_id = p_client_id and polarity = 'include' and validation_status = 'ok'
  ),
  exc as (
    select geom, ref_geom, direction, district_ids
    from public.client_pref_geometry
    where client_id = p_client_id and polarity = 'exclude' and validation_status = 'ok'
  ),
  cand as (
    select record_id, geom as pt, district_id from public.project_points where is_active
    union all
    select record_id, geom, district_id from public.listing_points where is_active
  ),
  inc_hits as (
    -- Polygon-area rules: LATERAL per-table probes so each points table's GiST
    -- index drives the containment (a UNION ALL candidate subquery was being
    -- seq-scanned with per-row ST_Contains — ~5s for a city-scale buffer).
    select c.record_id, i.item_id, c.pt, c.district_id
    from inc i
    cross join lateral (
      select pp.record_id, pp.geom as pt, pp.district_id
      from public.project_points pp
      where pp.is_active and ST_Contains(i.geom, pp.geom)
      union all
      select lp.record_id, lp.geom, lp.district_id
      from public.listing_points lp
      where lp.is_active and ST_Contains(i.geom, lp.geom)
    ) c
    where i.geom is not null
      and (i.direction is null or public.wassell_geo_dir_match(i.ref_geom, c.pt, i.direction))
    union all
    -- Legacy geom-less direction rows (pre-2026-07-18 compiles): bbox reject +
    -- exact-side shortcut + closest-point refine. Kept for safety; new compiles
    -- always emit a bounded buffer geom.
    select c.record_id, i.item_id, c.pt, c.district_id
    from inc i
    join cand c on i.geom is null and i.direction is not null
      and c.pt && case i.direction
        when 'north' then ST_MakeEnvelope(-180, ST_YMin(i.ref_geom), 180, 90, 4326)
        when 'south' then ST_MakeEnvelope(-180, -90, 180, ST_YMax(i.ref_geom), 4326)
        when 'east'  then ST_MakeEnvelope(ST_XMin(i.ref_geom), -90, 180, 90, 4326)
        when 'west'  then ST_MakeEnvelope(-180, -90, ST_XMax(i.ref_geom), 90, 4326)
        else ST_MakeEnvelope(-180, -90, 180, 90, 4326)
      end
    where (case i.direction
             when 'north' then ST_Y(c.pt) > ST_YMax(i.ref_geom)
             when 'south' then ST_Y(c.pt) < ST_YMin(i.ref_geom)
             when 'east'  then ST_X(c.pt) > ST_XMax(i.ref_geom)
             when 'west'  then ST_X(c.pt) < ST_XMin(i.ref_geom)
             else false
           end)
       or public.wassell_geo_dir_match(i.ref_geom, c.pt, i.direction)
  )
  select h.record_id, array_agg(distinct h.item_id) as matched_item_ids
  from inc_hits h
  where not exists (
    select 1 from exc e
    where public.wassell_geo_exclude_match(e.geom, e.ref_geom, e.direction, e.district_ids, h.pt, h.district_id)
  )
  group by h.record_id
  order by h.record_id
$function$;
REVOKE ALL ON FUNCTION public."wassell_geo_match"(p_client_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_geo_match"(p_client_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_geo_match_ids(p_client_id uuid)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '25s'
AS $function$
  select coalesce(array_agg(record_id), '{}'::uuid[])
  from public.wassell_geo_match(p_client_id)
$function$;
REVOKE ALL ON FUNCTION public."wassell_geo_match_ids"(p_client_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_geo_match_ids"(p_client_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_geo_match_our_projects(p_client_id uuid)
 RETURNS TABLE(record_id uuid, matched_item_ids text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '20s'
AS $function$
  with ours as (
    select distinct (r.data->>'project')::uuid as master_id
    from public.records r
    join public.models m on m.id = r.model_id and m.name = 'our_projects'
    where r.data->>'project' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ),
  cand as (
    select pp.record_id, pp.geom as pt, pp.district_id
    from public.project_points pp
    join ours o on o.master_id = pp.record_id
    where pp.is_active
  ),
  inc as (
    select item_id, geom, ref_geom, direction, district_ids
    from public.client_pref_geometry
    where client_id = p_client_id and polarity = 'include' and validation_status = 'ok'
  ),
  exc as (
    select geom, ref_geom, direction, district_ids
    from public.client_pref_geometry
    where client_id = p_client_id and polarity = 'exclude' and validation_status = 'ok'
  ),
  inc_hits as (
    select c.record_id, i.item_id, c.pt, c.district_id
    from inc i
    join cand c on ST_Contains(i.geom, c.pt)
    where i.geom is not null
      and (i.direction is null or public.wassell_geo_dir_match(i.ref_geom, c.pt, i.direction))
    union all
    select c.record_id, i.item_id, c.pt, c.district_id
    from inc i
    join cand c on i.geom is null and i.direction is not null
      and c.pt && case i.direction
        when 'north' then ST_MakeEnvelope(-180, ST_YMin(i.ref_geom), 180, 90, 4326)
        when 'south' then ST_MakeEnvelope(-180, -90, 180, ST_YMax(i.ref_geom), 4326)
        when 'east'  then ST_MakeEnvelope(ST_XMin(i.ref_geom), -90, 180, 90, 4326)
        when 'west'  then ST_MakeEnvelope(-180, -90, ST_XMax(i.ref_geom), 90, 4326)
        else ST_MakeEnvelope(-180, -90, 180, 90, 4326)
      end
    where (case i.direction
             when 'north' then ST_Y(c.pt) > ST_YMax(i.ref_geom)
             when 'south' then ST_Y(c.pt) < ST_YMin(i.ref_geom)
             when 'east'  then ST_X(c.pt) > ST_XMax(i.ref_geom)
             when 'west'  then ST_X(c.pt) < ST_XMin(i.ref_geom)
             else false
           end)
       or public.wassell_geo_dir_match(i.ref_geom, c.pt, i.direction)
  )
  select h.record_id, array_agg(distinct h.item_id) as matched_item_ids
  from inc_hits h
  where not exists (
    select 1 from exc e
    where public.wassell_geo_exclude_match(e.geom, e.ref_geom, e.direction, e.district_ids, h.pt, h.district_id)
  )
  group by h.record_id
  order by h.record_id
$function$;
REVOKE ALL ON FUNCTION public."wassell_geo_match_our_projects"(p_client_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_geo_match_our_projects"(p_client_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_geo_names_in_text(p_text text)
 RETURNS TABLE(external_id text, name text, category text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '5s'
AS $function$
  WITH t AS MATERIALIZED (
    SELECT ' ' || regexp_replace(regexp_replace(public.wassell_search_norm(p_text), '[ً-ٰٟ]', '', 'g'),
                                 '[^0-9a-zء-يٱ]+', ' ', 'g') || ' ' AS txt
  ),
  names AS (
    SELECT e.external_id, n.name, e.category
      FROM public.geo_elements e
      CROSS JOIN LATERAL (VALUES (e.name_ar), (e.name_en), (e.display_name)) AS n(name)
     WHERE e.is_active AND e.is_searchable AND e.review_status = 'approved' AND coalesce(n.name, '') <> ''
    UNION
    SELECT e.external_id, a.alias, e.category
      FROM public.geo_element_aliases a JOIN public.geo_elements e ON e.id = a.element_id
     WHERE e.is_active AND e.is_searchable AND e.review_status = 'approved'
  ),
  norm AS (
    SELECT external_id, name, category,
           btrim(regexp_replace(regexp_replace(public.wassell_search_norm(name), '[ً-ٰٟ]', '', 'g'),
                                '[^0-9a-zء-يٱ]+', ' ', 'g')) AS nn
      FROM names
  )
  SELECT n.external_id, n.name, n.category
    FROM norm n, t
   WHERE n.nn LIKE '% %'
     -- no leading-space anchor on purpose: «بالرياض بارك» must still generate
     -- «الرياض بارك»; the caller's clitic-aware whole-word check decides.
     AND position(n.nn || ' ' IN t.txt) > 0
   LIMIT 300
$function$;
REVOKE ALL ON FUNCTION public."wassell_geo_names_in_text"(p_text text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_geo_names_in_text"(p_text text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_geo_region_contains(p_geom geometry, p_ref geometry, p_dir text, p_pt geometry)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'public'
AS $function$
  SELECT p_pt IS NOT NULL
     AND (p_geom IS NOT NULL OR p_dir IS NOT NULL)
     AND (p_geom IS NULL OR (p_pt && p_geom AND ST_Contains(p_geom, p_pt)))
     AND (p_dir  IS NULL OR public.wassell_geo_dir_match(p_ref, p_pt, p_dir))
$function$;
REVOKE ALL ON FUNCTION public."wassell_geo_region_contains"(p_geom geometry, p_ref geometry, p_dir text, p_pt geometry) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.wassell_geo_road_axis(p_road_external_id text, p_district_ids uuid[] DEFAULT NULL::uuid[], p_window_deg double precision DEFAULT 0.03, p_min_len_m double precision DEFAULT 300)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '5s'
AS $function$
DECLARE
  v_road geometry; v_area geometry; v_part geometry; v_scope text := 'road'; v jsonb;
BEGIN
  SELECT ST_Force2D(g.geom) INTO v_road FROM public.geo_elements g
   WHERE g.external_id = p_road_external_id AND g.is_active LIMIT 1;
  IF v_road IS NULL THEN RETURN jsonb_build_object('found', false); END IF;
  IF p_district_ids IS NOT NULL AND cardinality(p_district_ids) > 0 THEN
    SELECT ST_CollectionExtract(ST_Union(ST_MakeValid(ST_Force2D(b.geom))), 3) INTO v_area
      FROM public.district_boundaries b
     WHERE b.is_active AND b.district_record_id = ANY(p_district_ids);
  END IF;
  IF v_area IS NOT NULL AND NOT ST_IsEmpty(v_area) THEN
    v_part := ST_CollectionExtract(ST_Intersection(v_road, v_area), 2);
    IF v_part IS NOT NULL AND NOT ST_IsEmpty(v_part) AND ST_Length(v_part::geography) >= p_min_len_m THEN
      v_scope := 'district';
    ELSE
      v_part := ST_CollectionExtract(ST_Intersection(v_road, ST_Expand(ST_Envelope(v_area), p_window_deg)), 2);
      IF v_part IS NOT NULL AND NOT ST_IsEmpty(v_part) AND ST_Length(v_part::geography) >= p_min_len_m THEN
        v_scope := 'window';
      ELSE
        v_part := NULL;
      END IF;
    END IF;
  END IF;
  IF v_part IS NULL THEN v_part := ST_CollectionExtract(v_road, 2); v_scope := 'road'; END IF;
  SELECT jsonb_build_object(
           'found', true, 'scope', v_scope,
           'ew_m', round(coalesce(sum(abs(ST_X(s.p2) - ST_X(s.p1)) * cos(radians((ST_Y(s.p1) + ST_Y(s.p2)) / 2))), 0) * 111320.0),
           'ns_m', round(coalesce(sum(abs(ST_Y(s.p2) - ST_Y(s.p1))), 0) * 110574.0))
    INTO v
    FROM (SELECT ST_PointN(d.geom, i) AS p1, ST_PointN(d.geom, i + 1) AS p2
            FROM ST_Dump(v_part) d, generate_series(1, ST_NPoints(d.geom) - 1) AS i) s;
  RETURN v;
END
$function$;
REVOKE ALL ON FUNCTION public."wassell_geo_road_axis"(p_road_external_id text, p_district_ids uuid[], p_window_deg double precision, p_min_len_m double precision) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_geo_road_axis"(p_road_external_id text, p_district_ids uuid[], p_window_deg double precision, p_min_len_m double precision) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_import_geo_elements(p_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_count int;
BEGIN
  INSERT INTO public.geo_elements
    (external_id, element_type, category, type, geom_kind, name_ar, name_en, display_name,
     city, latitude, longitude, geom, centroid_geog, source_url, source_type,
     confidence_score, is_verified, is_approximate, review_status, is_searchable, notes, raw)
  SELECT
    r->>'id', r->>'category', r->>'category', r->>'type',
    coalesce(nullif(r->>'geometry_type',''), 'point'),
    nullif(r->>'name_ar',''), nullif(r->>'name_en',''),
    coalesce(nullif(r->>'name_en',''), nullif(r->>'name_ar',''), r->>'id'),
    nullif(r->>'city',''),
    nullif(r->>'latitude','')::double precision, nullif(r->>'longitude','')::double precision,
    CASE WHEN jsonb_typeof(r->'geometry_geojson') = 'object'
         THEN ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(r->>'geometry_geojson'), 4326)) END,
    CASE WHEN nullif(r->>'latitude','') IS NOT NULL AND nullif(r->>'longitude','') IS NOT NULL
         THEN ST_SetSRID(ST_MakePoint((r->>'longitude')::double precision,(r->>'latitude')::double precision),4326)::geography END,
    nullif(r->>'source_url',''), nullif(r->>'source_type',''),
    nullif(r->>'confidence_score','')::numeric,
    coalesce((r->>'is_verified')::boolean, false), coalesce((r->>'is_approximate')::boolean, false),
    'approved', true, nullif(r->>'notes',''), r
  FROM jsonb_array_elements(p_rows) AS r
  WHERE coalesce(r->>'id','') <> ''
  ON CONFLICT (external_id) WHERE external_id IS NOT NULL DO UPDATE SET
    element_type=excluded.element_type, category=excluded.category, type=excluded.type,
    geom_kind=excluded.geom_kind, name_ar=excluded.name_ar, name_en=excluded.name_en,
    display_name=excluded.display_name, city=excluded.city,
    latitude=excluded.latitude, longitude=excluded.longitude,
    geom=excluded.geom, centroid_geog=excluded.centroid_geog,
    source_url=excluded.source_url, source_type=excluded.source_type,
    confidence_score=excluded.confidence_score, is_verified=excluded.is_verified,
    is_approximate=excluded.is_approximate, notes=excluded.notes, raw=excluded.raw, updated_at=now();
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN jsonb_build_object('upserted', v_count);
END;$function$;
REVOKE ALL ON FUNCTION public."wassell_import_geo_elements"(p_rows jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_import_geo_elements"(p_rows jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_is_admin(auth_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE((
    SELECT p.is_admin FROM profiles p
      JOIN users u ON u.profile_id = p.id
     WHERE u.auth_uid = auth_user_id AND u.is_active = true LIMIT 1
  ), false);
$function$;
REVOKE ALL ON FUNCTION public."wassell_is_admin"(auth_user_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_is_admin"(auth_user_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_is_public_lookup_target(target_record_id uuid, target_model_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.records project_rec
    JOIN public.models all_projects_model
      ON all_projects_model.id = project_rec.model_id
      AND all_projects_model.name = 'all_projects'
    , jsonb_array_elements(all_projects_model.schema->'sections') sec
    , jsonb_array_elements(sec->'fields') f
    WHERE COALESCE((project_rec.data->>'is_public')::boolean, false) = true
      AND f->>'type' = 'lookup'
      AND f->>'lookup_model_id' IS NOT NULL
      AND (f->>'lookup_model_id')::uuid = target_model_id
      AND (
        project_rec.data->>(f->>'name') = target_record_id::text
        OR
        (
          jsonb_typeof(project_rec.data->(f->>'name')) = 'array'
          AND project_rec.data->(f->>'name') ? target_record_id::text
        )
      )
  );
$function$;
REVOKE ALL ON FUNCTION public."wassell_is_public_lookup_target"(target_record_id uuid, target_model_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_is_public_lookup_target"(target_record_id uuid, target_model_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_link_geo_elements_geography(p_only_null boolean DEFAULT true, p_fallback_km numeric DEFAULT 25, p_sync_label boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_contained int := 0;
  v_nearest   int := 0;
  v_unmatched int := 0;
  v_relabel   int := 0;
BEGIN
  WITH tgt AS (
    SELECT e.id, e.centroid_geog
    FROM public.geo_elements e
    WHERE e.centroid_geog IS NOT NULL
      AND (NOT p_only_null OR e.city_id IS NULL)
  ), hit AS (
    SELECT DISTINCT ON (t.id)
           t.id, b.city_id, b.region_id
    FROM tgt t
    JOIN public.district_boundaries b
      ON b.is_active
     AND ST_Intersects(b.geom, t.centroid_geog::geometry)
    ORDER BY t.id, b.spl_district_id
  )
  UPDATE public.geo_elements e
     SET city_id = h.city_id, region_id = h.region_id
    FROM hit h
   WHERE h.id = e.id;
  GET DIAGNOSTICS v_contained = ROW_COUNT;

  WITH tgt AS (
    SELECT e.id, e.centroid_geog
    FROM public.geo_elements e
    WHERE e.centroid_geog IS NOT NULL
      AND e.city_id IS NULL
  ), near AS (
    SELECT t.id, k.city_id, k.region_id
    FROM tgt t
    CROSS JOIN LATERAL (
      SELECT b.city_id, b.region_id, b.geom
      FROM public.district_boundaries b
      WHERE b.is_active
      ORDER BY b.geom <-> t.centroid_geog::geometry
      LIMIT 1
    ) k
    WHERE ST_DWithin(k.geom::geography, t.centroid_geog, p_fallback_km * 1000)
  )
  UPDATE public.geo_elements e
     SET city_id = n.city_id, region_id = n.region_id
    FROM near n
   WHERE n.id = e.id;
  GET DIAGNOSTICS v_nearest = ROW_COUNT;

  IF p_sync_label THEN
    WITH city AS (
      SELECT r.data->>'spl_city_id' AS spl, r.data->>'name_en' AS name_en
      FROM public.unified_records r
      JOIN public.models m ON m.id = r.model_id
      WHERE m.name = 'cities' AND coalesce(r.data->>'name_en', '') <> ''
    )
    UPDATE public.geo_elements e
       SET city = c.name_en
      FROM city c
     WHERE c.spl = e.city_id
       AND e.city IS DISTINCT FROM c.name_en;
    GET DIAGNOSTICS v_relabel = ROW_COUNT;
  END IF;

  SELECT count(*) INTO v_unmatched
    FROM public.geo_elements
   WHERE centroid_geog IS NOT NULL AND city_id IS NULL;

  RETURN jsonb_build_object(
    'linked_by_containment', v_contained,
    'linked_by_nearest',     v_nearest,
    'relabelled',            v_relabel,
    'still_unlinked',        v_unmatched,
    'fallback_km',           p_fallback_km
  );
END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_link_geo_elements_geography"(p_only_null boolean, p_fallback_km numeric, p_sync_label boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_link_geo_elements_geography"(p_only_null boolean, p_fallback_km numeric, p_sync_label boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_market_area_stats(p_items jsonb DEFAULT '[]'::jsonb, p_filters jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '30s'
AS $function$
DECLARE
  v_market_model_id uuid := '8f06bc39-4bee-42e9-9fab-77023fb89ede';
  v_units_model_id  uuid := '7ca3014d-f658-418e-9c53-2d279c97f009';
  v_our_model_id    uuid := '6609286a-f95a-45db-94e6-48cfa915ccbd';
  v_all_proj_model_id uuid := '220c49b9-de57-492d-9eca-c0d9f54fd40f';
  v_clients_model_id  uuid := '2e86f197-385f-4853-908f-b4cb7237f7d8';
  v_tmp uuid;
  v_has_geo boolean := jsonb_typeof(p_items) = 'array' AND jsonb_array_length(p_items) > 0;
  v_active_only boolean := coalesce((p_filters->>'active_only')::boolean, true);
  v_ptype text := nullif(p_filters->>'property_type','');
  v_bbucket text := nullif(p_filters->>'bedrooms_bucket','');
  v_city text := nullif(p_filters->>'city_id','');
  v_dids text[] := CASE WHEN p_filters ? 'district_ids'
                        THEN ARRAY(SELECT jsonb_array_elements_text(p_filters->'district_ids'))
                        END;
  v_geo_status jsonb;
  v_raw int := 0;
  v_ded int := 0;
  v_dupe numeric := 0;
  v_out jsonb;
  v_price jsonb; v_ppm2 jsonb; v_median_area numeric;
  v_by_type jsonb; v_by_bed jsonb; v_districts jsonb;
  v_our jsonb; v_demand jsonb;
BEGIN
  DROP TABLE IF EXISTS _area_ids;
  DROP TABLE IF EXISTS _area_norm;
  DROP TABLE IF EXISTS _area_dedup;

  CREATE TEMP TABLE _area_ids (record_id uuid PRIMARY KEY) ON COMMIT DROP;

  IF v_has_geo THEN
    v_tmp := gen_random_uuid();
    PERFORM public.wassell_compile_geo_items(v_tmp, p_items);

    SELECT jsonb_agg(jsonb_build_object(
             'item_id', item_id, 'kind', kind, 'polarity', polarity,
             'validation_status', validation_status))
      INTO v_geo_status
      FROM public.client_pref_geometry WHERE client_id = v_tmp;

    INSERT INTO _area_ids (record_id)
    SELECT m.record_id FROM public.wassell_geo_match(v_tmp) m
    ON CONFLICT DO NOTHING;

    DELETE FROM public.client_pref_geometry WHERE client_id = v_tmp;
  ELSE
    INSERT INTO _area_ids (record_id)
    SELECT lp.record_id FROM public.listing_points lp
    WHERE lp.geom IS NOT NULL
      AND (NOT v_active_only OR lp.is_active)
      AND (v_dids IS NULL OR lp.district_id::text = ANY(v_dids))
    ON CONFLICT DO NOTHING;

    INSERT INTO _area_ids (record_id)
    SELECT pp.record_id FROM public.project_points pp
    WHERE pp.geom IS NOT NULL
      AND (v_dids IS NULL OR pp.district_id::text = ANY(v_dids))
    ON CONFLICT DO NOTHING;
  END IF;

  CREATE TEMP TABLE _area_norm ON COMMIT DROP AS
  SELECT
    m.id,
    (loc.j->>'city')     AS city_id,
    (loc.j->>'district') AS district_id,
    public.wassell_canon_property_type(m.property_type) AS canon_type,
    m.price         AS price,
    m.area          AS area,
    m.price_per_m2  AS ppm2,
    m.bedrooms      AS bedrooms,
    public.wassell_bedrooms_bucket(m.bedrooms) AS bbucket,
    md5(coalesce(loc.j->>'district','') || '|' ||
        public.wassell_canon_property_type(m.property_type) || '|' ||
        coalesce(round(m.price)::text,'') || '|' ||
        coalesce(round(m.area)::text,'') || '|' ||
        coalesce(m.bedrooms::text,'') || '|' ||
        coalesce(round(m.latitude, 4)::text,'') || '|' ||
        coalesce(round(m.longitude, 4)::text,'')
    ) AS fingerprint
  FROM _area_ids a
  JOIN public.market_listings m ON m.id = a.record_id
  CROSS JOIN LATERAL (SELECT public.try_jsonb(m.location) AS j) loc
  WHERE coalesce(m.listing_type, 'sale') = 'sale'
    AND (NOT v_active_only OR coalesce(m.is_active, true))
    AND m.price > 0
    AND m.area > 0
    AND m.price_per_m2 > 0;

  IF v_ptype IS NOT NULL THEN
    DELETE FROM _area_norm WHERE canon_type <> v_ptype;
  END IF;
  IF v_bbucket IS NOT NULL AND v_bbucket <> 'all' THEN
    DELETE FROM _area_norm WHERE bbucket <> v_bbucket;
  END IF;
  IF v_city IS NOT NULL THEN
    DELETE FROM _area_norm WHERE city_id IS DISTINCT FROM v_city;
  END IF;

  CREATE TEMP TABLE _area_dedup ON COMMIT DROP AS
  SELECT DISTINCT ON (fingerprint) * FROM _area_norm ORDER BY fingerprint;

  SELECT count(*) INTO v_raw FROM _area_norm;
  SELECT count(*) INTO v_ded FROM _area_dedup;
  v_dupe := CASE WHEN v_raw = 0 THEN 0
                 ELSE round(1 - (v_ded::numeric / v_raw), 4) END;

  SELECT jsonb_build_object(
           'median', percentile_cont(0.5) WITHIN GROUP (ORDER BY price),
           'p10',    percentile_cont(0.1) WITHIN GROUP (ORDER BY price),
           'p25',    percentile_cont(0.25) WITHIN GROUP (ORDER BY price),
           'p75',    percentile_cont(0.75) WITHIN GROUP (ORDER BY price),
           'p90',    percentile_cont(0.9) WITHIN GROUP (ORDER BY price)),
         jsonb_build_object(
           'median', percentile_cont(0.5) WITHIN GROUP (ORDER BY ppm2),
           'p10',    percentile_cont(0.1) WITHIN GROUP (ORDER BY ppm2),
           'p25',    percentile_cont(0.25) WITHIN GROUP (ORDER BY ppm2),
           'p75',    percentile_cont(0.75) WITHIN GROUP (ORDER BY ppm2),
           'p90',    percentile_cont(0.9) WITHIN GROUP (ORDER BY ppm2),
           'min',    min(ppm2), 'max', max(ppm2)),
         percentile_cont(0.5) WITHIN GROUP (ORDER BY area)
    INTO v_price, v_ppm2, v_median_area
    FROM _area_dedup;

  SELECT coalesce(jsonb_agg(x ORDER BY (x->>'count')::int DESC), '[]'::jsonb) INTO v_by_type
  FROM (
    SELECT jsonb_build_object(
             'property_type', canon_type,
             'count', count(*)::int,
             'median_price', percentile_cont(0.5) WITHIN GROUP (ORDER BY price),
             'median_price_per_sqm', percentile_cont(0.5) WITHIN GROUP (ORDER BY ppm2),
             'p25_price_per_sqm', percentile_cont(0.25) WITHIN GROUP (ORDER BY ppm2),
             'p75_price_per_sqm', percentile_cont(0.75) WITHIN GROUP (ORDER BY ppm2),
             'median_area', percentile_cont(0.5) WITHIN GROUP (ORDER BY area)) AS x
    FROM _area_dedup GROUP BY canon_type
  ) s;

  SELECT coalesce(jsonb_agg(x ORDER BY x->>'bedrooms_bucket'), '[]'::jsonb) INTO v_by_bed
  FROM (
    SELECT jsonb_build_object(
             'bedrooms_bucket', bbucket,
             'count', count(*)::int,
             'median_price', percentile_cont(0.5) WITHIN GROUP (ORDER BY price),
             'median_price_per_sqm', percentile_cont(0.5) WITHIN GROUP (ORDER BY ppm2)) AS x
    FROM _area_dedup WHERE bbucket <> 'all' GROUP BY bbucket
  ) s;

  SELECT coalesce(jsonb_agg(x ORDER BY (x->>'count')::int DESC), '[]'::jsonb) INTO v_districts
  FROM (
    SELECT jsonb_build_object(
             'district_id', d.district_id,
             'district_name', max(coalesce(dr.name_ar, dr.display_name)),
             'district_name_en', max(dr.name_en),
             'city_name', max(dr.city_name_ar),
             'count', count(*)::int,
             'median_price_per_sqm', percentile_cont(0.5) WITHIN GROUP (ORDER BY d.ppm2)) AS x
    FROM _area_dedup d
    LEFT JOIN public.districts dr ON dr.id = d.district_id::uuid
    WHERE d.district_id IS NOT NULL
    GROUP BY d.district_id
  ) s;

  WITH ours AS (
    SELECT DISTINCT (data->>'project') AS project_id
    FROM public.records WHERE model_id = v_our_model_id
  ),
  proj AS (
    SELECT pr.id
    FROM public.records pr
    JOIN _area_ids a ON a.record_id = pr.id
    JOIN ours o ON o.project_id = pr.id::text
    WHERE pr.model_id = v_all_proj_model_id
  ),
  un AS (
    SELECT u.id, u.data
    FROM public.records u
    JOIN proj p ON u.data->>'project_id' = p.id::text
    WHERE u.model_id = v_units_model_id
  )
  SELECT jsonb_build_object(
           'project_count', (SELECT count(*) FROM proj),
           'unit_count', (SELECT count(*) FROM un),
           'available_units', (SELECT count(*) FROM un
             WHERE coalesce(un.data->>'unit_status','') ILIKE '%متاح%'
                OR coalesce(un.data->>'unit_status','') ILIKE '%available%'),
           'median_price_per_sqm', (
             SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY ppm2) FROM (
               SELECT nullif(un.data->>'total_price','')::numeric
                      / nullif(un.data->>'unit_area','')::numeric AS ppm2
               FROM un
               WHERE nullif(un.data->>'total_price','')::numeric > 0
                 AND nullif(un.data->>'unit_area','')::numeric > 0) q),
           'median_price', (
             SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY p) FROM (
               SELECT nullif(un.data->>'total_price','')::numeric AS p FROM un
               WHERE nullif(un.data->>'total_price','')::numeric > 0) q))
    INTO v_our;

  SELECT jsonb_build_object(
           'active_clients', count(DISTINCT c.id),
           'basis', 'district_preferences_only')
    INTO v_demand
    FROM public.records c
    WHERE c.model_id = v_clients_model_id
      AND EXISTS (
        SELECT 1
        FROM jsonb_array_elements(
               CASE WHEN jsonb_typeof(c.data->'location_items') = 'array'
                    THEN c.data->'location_items' ELSE '[]'::jsonb END) li
        WHERE li->>'kind' = 'district'
          AND coalesce(li->>'polarity','include') = 'include'
          AND li->>'district_id' IN (
            SELECT jsonb_array_elements(v_districts)->>'district_id'));

  v_out := jsonb_build_object(
    'raw_count', v_raw,
    'deduped_count', v_ded,
    'duplicate_ratio', v_dupe,
    'confidence_grade', public.wassell_benchmark_confidence(v_ded, v_dupe, 'asking', false),
    'confidence_reason', v_ded::text || ' deduped of ' || v_raw::text || ' asking ads in this area',
    'active_only', v_active_only,
    'has_geometry', v_has_geo,
    'geo_items', coalesce(v_geo_status, '[]'::jsonb),
    'price', coalesce(v_price, '{}'::jsonb),
    'price_per_sqm', coalesce(v_ppm2, '{}'::jsonb),
    'median_area', v_median_area,
    'by_type', v_by_type,
    'by_bedrooms', v_by_bed,
    'districts', v_districts,
    'our_inventory', coalesce(v_our, '{}'::jsonb),
    'demand', coalesce(v_demand, '{}'::jsonb),
    'snapshot_date', CURRENT_DATE
  );

  DROP TABLE IF EXISTS _area_ids;
  DROP TABLE IF EXISTS _area_norm;
  DROP TABLE IF EXISTS _area_dedup;

  RETURN v_out;
END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_market_area_stats"(p_items jsonb, p_filters jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_market_area_stats"(p_items jsonb, p_filters jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_market_candidate_count(p_model_id uuid, p_district_ids text[], p_budget_min numeric DEFAULT NULL::numeric, p_budget_max numeric DEFAULT NULL::numeric, p_bedrooms numeric DEFAULT NULL::numeric, p_type_terms text[] DEFAULT NULL::text[], p_record_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_count bigint;
BEGIN
  IF public.wassell_view_scope_class(auth.uid(), p_model_id) = 'none' THEN
    RETURN 0;
  END IF;
  IF p_record_ids IS NULL AND p_district_ids IS NULL THEN
    RETURN 0;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.listing_points lp
  WHERE (
      (p_record_ids IS NOT NULL AND lp.record_id = ANY(p_record_ids))
      OR (p_record_ids IS NULL AND p_district_ids IS NOT NULL
          AND lp.district_id = ANY(p_district_ids::uuid[]))
    )
    AND (
      p_budget_max IS NULL OR lp.price IS NULL
      OR (lp.price <= p_budget_max AND (p_budget_min IS NULL OR lp.price >= p_budget_min))
    )
    AND (p_bedrooms IS NULL OR lp.bedrooms IS NULL OR lp.bedrooms = p_bedrooms)
    AND (
      p_type_terms IS NULL OR coalesce(lp.type_text, '') = ''
      OR EXISTS (SELECT 1 FROM unnest(p_type_terms) t WHERE lp.type_text ILIKE '%' || t || '%')
    );

  RETURN coalesce(v_count, 0);
END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_market_candidate_count"(p_model_id uuid, p_district_ids text[], p_budget_min numeric, p_budget_max numeric, p_bedrooms numeric, p_type_terms text[], p_record_ids uuid[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_market_candidate_count"(p_model_id uuid, p_district_ids text[], p_budget_min numeric, p_budget_max numeric, p_bedrooms numeric, p_type_terms text[], p_record_ids uuid[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_market_candidates(p_model_id uuid, p_district_ids text[], p_budget_min numeric DEFAULT NULL::numeric, p_budget_max numeric DEFAULT NULL::numeric, p_bedrooms numeric DEFAULT NULL::numeric, p_type_terms text[] DEFAULT NULL::text[], p_limit integer DEFAULT 4001, p_record_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS TABLE(id uuid, data jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF public.wassell_view_scope_class(auth.uid(), p_model_id) = 'none' THEN
    RETURN;
  END IF;
  IF p_record_ids IS NULL AND p_district_ids IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
    WITH filtered AS (
      SELECT lp.record_id AS rid
      FROM public.listing_points lp
      WHERE (
          (p_record_ids IS NOT NULL AND lp.record_id = ANY(p_record_ids))
          OR (p_record_ids IS NULL AND p_district_ids IS NOT NULL
              AND lp.district_id = ANY(p_district_ids::uuid[]))
        )
        AND (
          p_budget_max IS NULL OR lp.price IS NULL
          OR (lp.price <= p_budget_max AND (p_budget_min IS NULL OR lp.price >= p_budget_min))
        )
        AND (p_bedrooms IS NULL OR lp.bedrooms IS NULL OR lp.bedrooms = p_bedrooms)
        AND (
          p_type_terms IS NULL OR coalesce(lp.type_text, '') = ''
          OR EXISTS (SELECT 1 FROM unnest(p_type_terms) t WHERE lp.type_text ILIKE '%' || t || '%')
        )
      ORDER BY lp.record_id
      LIMIT p_limit
    )
    SELECT r.id, public._market_normalize_location(r.data)
    FROM public.market_listings_v r
    JOIN filtered f ON f.rid = r.id
    ORDER BY r.id;
END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_market_candidates"(p_model_id uuid, p_district_ids text[], p_budget_min numeric, p_budget_max numeric, p_bedrooms numeric, p_type_terms text[], p_limit integer, p_record_ids uuid[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_market_candidates"(p_model_id uuid, p_district_ids text[], p_budget_min numeric, p_budget_max numeric, p_bedrooms numeric, p_type_terms text[], p_limit integer, p_record_ids uuid[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_market_candidates_json(p_model_id uuid, p_district_ids text[], p_budget_min numeric DEFAULT NULL::numeric, p_budget_max numeric DEFAULT NULL::numeric, p_bedrooms numeric DEFAULT NULL::numeric, p_type_terms text[] DEFAULT NULL::text[], p_limit integer DEFAULT 4000, p_record_ids uuid[] DEFAULT NULL::uuid[], p_fields text[] DEFAULT NULL::text[], p_max_age numeric DEFAULT NULL::numeric, p_area_min numeric DEFAULT NULL::numeric, p_area_max numeric DEFAULT NULL::numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '25s'
AS $function$
DECLARE
  v_klass text := public.wassell_view_scope_class(auth.uid(), p_model_id);
  v_out jsonb;
BEGIN
  IF v_klass = 'none' THEN
    RETURN jsonb_build_object('total', 0, 'rows', '[]'::jsonb);
  END IF;
  IF p_record_ids IS NULL AND p_district_ids IS NULL THEN
    RETURN jsonb_build_object('total', 0, 'rows', '[]'::jsonb);
  END IF;

  WITH filtered AS MATERIALIZED (
    SELECT lp.record_id AS id
    FROM public.listing_points lp
    WHERE (
        (p_record_ids IS NOT NULL AND lp.record_id = ANY(p_record_ids))
        OR (p_record_ids IS NULL AND p_district_ids IS NOT NULL
            AND lp.district_id = ANY(p_district_ids::uuid[]))
      )
      AND (
        p_budget_max IS NULL OR lp.price IS NULL
        OR (lp.price <= p_budget_max AND (p_budget_min IS NULL OR lp.price >= p_budget_min))
      )
      AND (p_bedrooms IS NULL OR lp.bedrooms IS NULL OR lp.bedrooms >= p_bedrooms)
      AND (
        lp.area IS NULL
        OR ((p_area_min IS NULL OR lp.area >= p_area_min)
            AND (p_area_max IS NULL OR lp.area <= p_area_max))
      )
      AND (
        p_type_terms IS NULL OR coalesce(lp.type_text, '') = ''
        OR EXISTS (SELECT 1 FROM unnest(p_type_terms) t WHERE lp.type_text ILIKE '%' || t || '%')
      )
      AND (p_max_age IS NULL OR lp.unit_age IS NULL OR lp.unit_age <= p_max_age)
  ),
  tot AS (SELECT count(*) AS n FROM filtered),
  sel AS (SELECT id FROM filtered ORDER BY id LIMIT p_limit)
  SELECT jsonb_build_object(
    'total', (SELECT n FROM tot),
    'rows', CASE
      WHEN (SELECT n FROM tot) > p_limit THEN '[]'::jsonb
      ELSE coalesce(
        (SELECT jsonb_agg(jsonb_build_object(
                  'id', r.id,
                  'data', public._market_normalize_location(
                    CASE
                      WHEN p_fields IS NULL THEN r.data
                      ELSE coalesce(
                        (SELECT jsonb_object_agg(key, value)
                           FROM jsonb_each(r.data) WHERE key = ANY(p_fields)),
                        '{}'::jsonb)
                    END)
                ) ORDER BY r.id)
           FROM public.market_listings_v r
           JOIN sel s ON s.id = r.id),
        '[]'::jsonb)
    END)
  INTO v_out;
  RETURN v_out;
END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_market_candidates_json"(p_model_id uuid, p_district_ids text[], p_budget_min numeric, p_budget_max numeric, p_bedrooms numeric, p_type_terms text[], p_limit integer, p_record_ids uuid[], p_fields text[], p_max_age numeric, p_area_min numeric, p_area_max numeric) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_market_candidates_json"(p_model_id uuid, p_district_ids text[], p_budget_min numeric, p_budget_max numeric, p_bedrooms numeric, p_type_terms text[], p_limit integer, p_record_ids uuid[], p_fields text[], p_max_age numeric, p_area_min numeric, p_area_max numeric) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_market_geo_coverage()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'in_scope',            count(*),
    'with_coordinates',    count(*) FILTER (WHERE lp.geom IS NOT NULL),
    'without_coordinates', count(*) FILTER (WHERE lp.geom IS NULL),
    'pct_without_coordinates',
      round(100.0 * count(*) FILTER (WHERE lp.geom IS NULL) / nullif(count(*), 0), 1))
  FROM public.market_listings r
  LEFT JOIN public.listing_points lp ON lp.record_id = r.id
  WHERE coalesce(r.listing_type, 'sale') = 'sale'
    AND r.price > 0
    AND r.area > 0
    AND r.price_per_m2 > 0;
$function$;
REVOKE ALL ON FUNCTION public."wassell_market_geo_coverage"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_market_geo_coverage"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_market_map_districts(p_filters jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '30s'
AS $function$
DECLARE
  v_units_model_id uuid := '7ca3014d-f658-418e-9c53-2d279c97f009';
  v_clients_model_id uuid := '2e86f197-385f-4853-908f-b4cb7237f7d8';
  v_ptype   text := coalesce(nullif(p_filters->>'property_type',''), 'شقة');
  v_bbucket text := coalesce(nullif(p_filters->>'bedrooms_bucket',''), 'all');
  v_city    text := nullif(p_filters->>'city_id','');
  v_out jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'district_id', b.district_id,
           'district_name', b.district_name,
           'district_name_en', b.district_name_en,
           'city_id', b.city_id,
           'city_name', b.city_name,
           'listing_count', b.deduped_count,
           'duplicate_ratio', b.duplicate_ratio,
           'confidence_grade', b.confidence_grade,
           'median_price', b.median_price,
           'median_price_per_sqm', b.median_price_per_sqm,
           'p25_price_per_sqm', b.p25_price_per_sqm,
           'p75_price_per_sqm', b.p75_price_per_sqm,
           'median_area', b.median_area,
           'our_units', coalesce(o.unit_count, 0),
           'demand_clients', coalesce(dm.client_count, 0),
           'centroid', CASE WHEN dr.centroid_lat IS NULL OR dr.centroid_lng IS NULL THEN NULL
                       ELSE jsonb_build_array(dr.centroid_lng, dr.centroid_lat) END,
           'outline', CASE WHEN db.geom IS NULL THEN NULL
                      ELSE ST_AsGeoJSON(ST_SimplifyPreserveTopology(db.geom, 0.0005), 5)::jsonb END
         )), '[]'::jsonb)
    INTO v_out
    FROM public.market_benchmarks b
    LEFT JOIN public.districts dr ON dr.id = b.district_id::uuid
    LEFT JOIN public.district_boundaries db
      ON db.district_record_id = b.district_id::uuid AND db.is_active
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS unit_count
      FROM public.records u
      JOIN public.project_points pp ON pp.record_id::text = u.data->>'project_id'
      WHERE u.model_id = v_units_model_id
        AND pp.district_id = b.district_id::uuid
    ) o ON true
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS client_count
      FROM public.records c
      WHERE c.model_id = v_clients_model_id
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(
                 CASE WHEN jsonb_typeof(c.data->'location_items') = 'array'
                      THEN c.data->'location_items' ELSE '[]'::jsonb END) li
          WHERE li->>'kind' = 'district'
            AND coalesce(li->>'polarity','include') = 'include'
            AND li->>'district_id' = b.district_id)
    ) dm ON true
   WHERE b.snapshot_date = (SELECT max(snapshot_date) FROM public.market_benchmarks)
     AND b.source_type = 'asking'
     AND b.property_type = v_ptype
     AND b.bedrooms_bucket = v_bbucket
     AND (v_city IS NULL OR b.city_id = v_city)
     AND b.district_id IS NOT NULL;

  RETURN v_out;
END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_market_map_districts"(p_filters jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_market_map_districts"(p_filters jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_mkt_can(p_capability text, p_auth_uid uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE public.wassell_mkt_role(p_auth_uid)
    WHEN 'administrator'     THEN true
    WHEN 'marketing_manager' THEN true
    WHEN 'content_manager'   THEN p_capability IN (
        'read','write_content','write_campaign','comment','assign','schedule','approve_content',
        'read_strategy','read_plan','manage_goals','manage_initiatives','manage_programs',
        'manage_campaigns','manage_capacity','review_performance')
    WHEN 'writer'            THEN p_capability IN ('read','write_content','comment','read_strategy','read_plan')
    WHEN 'designer'          THEN p_capability IN ('read','write_content','comment','read_strategy','read_plan')
    WHEN 'video_editor'      THEN p_capability IN ('read','write_content','comment','read_strategy','read_plan')
    WHEN 'publisher'         THEN p_capability IN ('read','comment','schedule','publish','read_strategy','read_plan')
    WHEN 'reviewer'          THEN p_capability IN ('read','comment','approve_content','read_strategy','read_plan','review_performance')
    WHEN 'sales'             THEN p_capability IN ('read','comment','read_strategy','read_plan')
    WHEN 'viewer'            THEN p_capability IN ('read','read_strategy','read_plan')
    ELSE false
  END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_mkt_can"(p_capability text, p_auth_uid uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_mkt_can"(p_capability text, p_auth_uid uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_mkt_role(p_auth_uid uuid DEFAULT auth.uid())
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN p_auth_uid IS NULL THEN 'none'
    WHEN public.wassell_is_admin(p_auth_uid) THEN 'administrator'
    ELSE COALESCE((SELECT g.mkt_role FROM public.mkt_role_grants g
                    WHERE g.user_id = public.wassell_app_user_id(p_auth_uid)), 'viewer')
  END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_mkt_role"(p_auth_uid uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_mkt_role"(p_auth_uid uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_model_records_json(p_model_id uuid, p_fields text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '25s'
AS $function$
  with access as materialized (
    select public.wassell_view_scope_class(auth.uid(), p_model_id) as klass
  ),
  rows_src as materialized (
    select u.id, u.data
    from public.unified_records u
    cross join access a
    where a.klass <> 'none'
      and u.model_id = p_model_id
      and (case when a.klass = 'all' then true
                else public.wassell_can_view_jsonb(auth.uid(), p_model_id, u.id, u.created_by_user_id, u.data) end)
  )
  select coalesce(
    (select jsonb_agg(jsonb_build_object(
              'id', r.id,
              'data', case
                when p_fields is null then r.data
                else coalesce(
                  (select jsonb_object_agg(key, value)
                     from jsonb_each(r.data) where key = any(p_fields)),
                  '{}'::jsonb)
              end
            ) order by r.id)
       from rows_src r),
    '[]'::jsonb
  );
$function$;
REVOKE ALL ON FUNCTION public."wassell_model_records_json"(p_model_id uuid, p_fields text[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_model_records_json"(p_model_id uuid, p_fields text[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_mos_can(p_capability text, p_auth_uid uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    public.wassell_is_admin(p_auth_uid)
    OR EXISTS (
      SELECT 1
      FROM unnest(public.wassell_mos_roles(p_auth_uid)) AS h(role_key)
      JOIN public.roles r ON r.key = 'mos_' || h.role_key
      JOIN public.role_capabilities rc
        ON rc.role_id = r.id AND rc.capability = p_capability
    )
    OR (p_capability = 'read'
        AND 'viewer' = ANY (public.wassell_mos_roles(p_auth_uid)));
$function$;
REVOKE ALL ON FUNCTION public."wassell_mos_can"(p_capability text, p_auth_uid uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_mos_can"(p_capability text, p_auth_uid uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_mos_capabilities(p_auth_uid uuid DEFAULT auth.uid())
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN p_auth_uid IS NULL THEN ARRAY[]::text[]
    WHEN public.wassell_is_admin(p_auth_uid)
      THEN COALESCE((SELECT array_agg(DISTINCT capability) FROM public.role_capabilities), ARRAY[]::text[])
    ELSE COALESCE(
      (SELECT array_agg(DISTINCT rc.capability)
         FROM unnest(public.wassell_mos_roles(p_auth_uid)) AS h(role_key)
         JOIN public.roles r ON r.key = 'mos_' || h.role_key
         JOIN public.role_capabilities rc ON rc.role_id = r.id),
      CASE WHEN 'viewer' = ANY (public.wassell_mos_roles(p_auth_uid))
           THEN ARRAY['read'] ELSE ARRAY[]::text[] END
    )
  END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_mos_capabilities"(p_auth_uid uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_mos_capabilities"(p_auth_uid uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_mos_role(p_auth_uid uuid DEFAULT auth.uid())
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN 'administrator'     = ANY(held) THEN 'administrator'
    WHEN 'marketing_manager' = ANY(held) THEN 'marketing_manager'
    WHEN 'ops_supervisor'    = ANY(held) THEN 'ops_supervisor'
    WHEN 'ceo'               = ANY(held) THEN 'ceo'
    WHEN 'writer'            = ANY(held) THEN 'writer'
    WHEN 'montage'           = ANY(held) THEN 'montage'
    WHEN 'viewer'            = ANY(held) THEN 'viewer'
    ELSE 'none'
  END
  FROM (SELECT public.wassell_mos_roles(p_auth_uid) AS held) AS r;
$function$;
REVOKE ALL ON FUNCTION public."wassell_mos_role"(p_auth_uid uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_mos_role"(p_auth_uid uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_mos_roles(p_auth_uid uuid DEFAULT auth.uid())
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN p_auth_uid IS NULL THEN '{}'::text[]
    WHEN public.wassell_is_admin(p_auth_uid) THEN ARRAY['administrator']
    ELSE COALESCE(
      (SELECT array_agg(substring(r.key from 5))
         FROM public.users u
         JOIN public.roles r
           ON r.key LIKE 'mos\_%' ESCAPE '\'
          AND r.id::text IN (
                SELECT elem->>'role_id'
                  FROM jsonb_array_elements(COALESCE(u.role_assignments, '[]'::jsonb)) elem)
        WHERE u.auth_uid = p_auth_uid),
      ARRAY['viewer'])
  END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_mos_roles"(p_auth_uid uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_mos_roles"(p_auth_uid uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_mos_surface_level(p_surface_key text, p_auth_uid uuid DEFAULT auth.uid())
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH held AS (
    SELECT unnest(public.wassell_mos_roles(p_auth_uid)) AS role_key
  ),
  levels AS (
    SELECT sa.level
      FROM held h
      JOIN public.roles r ON r.key = 'mos_' || h.role_key
      JOIN public.surface_access sa
        ON sa.role_id = r.id AND sa.surface_key = p_surface_key
  )
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM held WHERE role_key IN ('administrator','marketing_manager'))
      THEN 'full'
    WHEN EXISTS (SELECT 1 FROM levels WHERE level = 'full') THEN 'full'
    WHEN EXISTS (SELECT 1 FROM levels WHERE level = 'read') THEN 'read'
    WHEN EXISTS (SELECT 1 FROM held WHERE role_key = 'viewer') AND p_surface_key = 'overview'
      THEN 'read'
    ELSE 'hidden'
  END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_mos_surface_level"(p_surface_key text, p_auth_uid uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_mos_surface_level"(p_surface_key text, p_auth_uid uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_my_cascade_folder_ids(p_kind text)
 RETURNS TABLE(folder_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH RECURSIVE seed AS (
    SELECT fp.folder_id AS id
      FROM public.folder_permissions fp
     WHERE fp.user_id = public.wassell_app_user_id((SELECT auth.uid()))
       AND public.wassell_app_user_id((SELECT auth.uid())) IS NOT NULL
       AND public.wassell_role_satisfies(fp.role, p_kind)
  ), tree AS (
    SELECT id FROM seed
    UNION
    SELECT f.id
      FROM public.folders f
      JOIN tree t ON f.parent_folder_id = t.id
  )
  SELECT id FROM tree
$function$;
REVOKE ALL ON FUNCTION public."wassell_my_cascade_folder_ids"(p_kind text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_my_cascade_folder_ids"(p_kind text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_my_granted_file_ids(p_kind text)
 RETURNS TABLE(file_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT fp.file_id
    FROM public.file_permissions fp
   WHERE fp.user_id = public.wassell_app_user_id((SELECT auth.uid()))
     AND public.wassell_app_user_id((SELECT auth.uid())) IS NOT NULL
     AND public.wassell_role_satisfies(fp.role, p_kind)
$function$;
REVOKE ALL ON FUNCTION public."wassell_my_granted_file_ids"(p_kind text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_my_granted_file_ids"(p_kind text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_my_marketing_file_ids()
 RETURNS TABLE(file_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT ma.file_id
    FROM public.mos_assets ma
   WHERE ma.file_id IS NOT NULL
     AND public.wassell_app_user_id((SELECT auth.uid())) IS NOT NULL
     AND public.wassell_mos_can('read')
$function$;
REVOKE ALL ON FUNCTION public."wassell_my_marketing_file_ids"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_my_marketing_file_ids"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_my_record_derived_file_ids()
 RETURNS TABLE(file_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_auth        uuid := (SELECT auth.uid());
  v_link_models uuid[];
BEGIN
  -- B4's kill switch and the identity invariant, unchanged in meaning.
  IF NOT public.wassell_file_derived_access_enabled() THEN RETURN; END IF;
  IF public.wassell_app_user_id(v_auth) IS NULL THEN RETURN; END IF;

  -- Zero-permission guard. TWO statements on purpose: as a single query the
  -- planner pushes the filter below the DISTINCT and evaluates
  -- wassell_user_has_action on all 9,856 links instead of the 10 distinct
  -- models (389 ms vs 2 ms, confirmed by EXPLAIN).
  SELECT array_agg(DISTINCT l.model_id) INTO v_link_models FROM public.file_links l;
  IF v_link_models IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM unnest(v_link_models) m(mid)
                  WHERE public.wassell_user_has_action(v_auth, m.mid, 'view')) THEN
    RETURN;
  END IF;

  -- Partition by model rather than ORing per row: pasting B2A.5's disjunct in
  -- here measured 2.3x SLOWER, because it costs the Memoize-backed nested loop
  -- and buys a Seq Scan over all 39,975 records.
  RETURN QUERY
  WITH allm AS MATERIALIZED (
    SELECT s.model_id
      FROM public.wassell_my_view_scope_all_models() s
     WHERE s.model_id IS NOT NULL          -- a NULL here would make NOT IN below
  )                                        -- NULL for every row: silent narrowing
  SELECT l.file_id
    FROM public.file_links l
    JOIN public.records r ON r.id = l.record_id AND r.model_id = l.model_id
   WHERE l.model_id IN (SELECT model_id FROM allm)
  UNION
  SELECT l.file_id
    FROM public.file_links l
    JOIN public.records r ON r.id = l.record_id AND r.model_id = l.model_id
   WHERE l.model_id NOT IN (SELECT model_id FROM allm)
     AND public.wassell_can_view_record(v_auth, r.*);
END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_my_record_derived_file_ids"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_my_record_derived_file_ids"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_my_view_scope_all_models()
 RETURNS TABLE(model_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_auth uuid := (SELECT auth.uid());
  prof   profiles%ROWTYPE;
BEGIN
  IF v_auth IS NULL THEN RETURN; END IF;

  SELECT p.* INTO prof
    FROM profiles p
    JOIN users u ON u.profile_id = p.id
   WHERE u.auth_uid = v_auth AND u.is_active = true
   LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;

  IF prof.is_admin THEN
    RETURN QUERY SELECT m.id FROM models m;
    RETURN;
  END IF;

  RETURN QUERY
  WITH first_entry AS (
    SELECT DISTINCT ON ((e.v->>'model_id')::uuid)
           (e.v->>'model_id')::uuid AS mid,
           e.v                      AS perm
      FROM jsonb_array_elements(COALESCE(prof.model_permissions, '[]'::jsonb))
           WITH ORDINALITY e(v, ord)
     WHERE (e.v->>'model_id') IS NOT NULL
     ORDER BY (e.v->>'model_id')::uuid, e.ord
  )
  SELECT fe.mid
    FROM first_entry fe
   WHERE (fe.perm->'permissions') @> to_jsonb('view'::text)
     AND (
             fe.perm->'view_scope' IS NULL
          OR fe.perm->'view_scope'->>'mode' IS DISTINCT FROM 'filtered'
          OR jsonb_array_length(COALESCE(fe.perm->'view_scope'->'conditions', '[]'::jsonb)) = 0
         );
END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_my_view_scope_all_models"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_my_view_scope_all_models"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_object_is_public_marketing(p_bucket text, p_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.files f
    WHERE f.storage_bucket = p_bucket
      AND f.storage_path = p_name
      AND public.wassell_file_is_public_marketing(f.id)
  );
$function$;
REVOKE ALL ON FUNCTION public."wassell_object_is_public_marketing"(p_bucket text, p_name text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_object_is_public_marketing"(p_bucket text, p_name text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_parse_unit_age(p_age text)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$
  SELECT CASE
    WHEN p_age IS NULL OR btrim(p_age) = '' THEN NULL
    WHEN p_age LIKE '%جديد%' THEN 0
    WHEN p_age LIKE '%سنتين%' OR p_age LIKE '%سنتان%' THEN 2
    WHEN translate(p_age, '٠١٢٣٤٥٦٧٨٩', '0123456789') ~ '[0-9]' THEN
      CASE WHEN p_age LIKE '%أكثر%'
        THEN public.try_numeric(regexp_replace(translate(p_age, '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g')) + 1
        ELSE public.try_numeric(regexp_replace(translate(p_age, '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g'))
      END
    WHEN p_age LIKE '%سنة%' THEN 1
    ELSE NULL
  END
$function$;
REVOKE ALL ON FUNCTION public."wassell_parse_unit_age"(p_age text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.wassell_preview_geo_items(p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tmp uuid := gen_random_uuid();
  v_out jsonb;
BEGIN
  PERFORM public.wassell_compile_geo_items(v_tmp, p_items);

  SELECT jsonb_agg(jsonb_build_object(
    'item_id', g.item_id,
    'kind', g.kind,
    'polarity', g.polarity,
    'direction', g.direction,
    'validation_status', g.validation_status,
    'geojson', CASE
      WHEN g.geom IS NULL THEN NULL
      WHEN g.direction IS NOT NULL AND ln.line IS NOT NULL THEN
        ST_AsGeoJSON(ST_SimplifyPreserveTopology(coalesce(clip.side_geom, g.geom), 0.0002), 5)::jsonb
      ELSE ST_AsGeoJSON(ST_SimplifyPreserveTopology(g.geom, 0.0002), 5)::jsonb
    END,
    'ref_geojson', CASE WHEN g.ref_geom IS NOT NULL
      THEN ST_AsGeoJSON(ST_SimplifyPreserveTopology(g.ref_geom, 0.0002), 5)::jsonb END,
    'listing_count', CASE WHEN g.geom IS NULL THEN NULL ELSE (
      SELECT count(*) FROM public.listing_points lp
      WHERE lp.is_active AND lp.geom IS NOT NULL AND ST_Contains(g.geom, lp.geom)
        AND (g.direction IS NULL OR public.wassell_geo_dir_match(g.ref_geom, lp.geom, g.direction))
    ) END,
    'project_count', CASE WHEN g.geom IS NULL THEN NULL ELSE (
      SELECT count(*) FROM public.project_points pp
      WHERE pp.is_active AND pp.geom IS NOT NULL AND ST_Contains(g.geom, pp.geom)
        AND (g.direction IS NULL OR public.wassell_geo_dir_match(g.ref_geom, pp.geom, g.direction))
    ) END
  ) ORDER BY g.item_id)
  INTO v_out
  FROM public.client_pref_geometry g
  LEFT JOIN LATERAL (
    SELECT public._wassell_longest_line(g.ref_geom) AS line
  ) ln ON g.ref_geom IS NOT NULL
  LEFT JOIN LATERAL (
    SELECT (
      SELECT CASE WHEN c IS NULL OR ST_IsEmpty(c) THEN NULL ELSE c END FROM (
        SELECT ST_CollectionExtract(ST_Intersection(
          ST_MakeValid(g.geom),
          ST_MakeValid(ST_MakePolygon(ST_AddPoint(ST_MakeLine(
            ln.line,
            ST_Reverse(ST_Translate(ln.line,
              CASE g.direction WHEN 'east' THEN 1.0 WHEN 'west' THEN -1.0 ELSE 0 END,
              CASE g.direction WHEN 'north' THEN 1.0 WHEN 'south' THEN -1.0 ELSE 0 END))),
            ST_StartPoint(ln.line))))
        ), 3) AS c
      ) x
    ) AS side_geom
  ) clip ON g.direction IS NOT NULL AND ln.line IS NOT NULL
  WHERE g.client_id = v_tmp;

  DELETE FROM public.client_pref_geometry WHERE client_id = v_tmp;

  RETURN coalesce(v_out, '[]'::jsonb);
END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_preview_geo_items"(p_items jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_preview_geo_items"(p_items jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_project_in_our_projects(p_project_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.records r
    JOIN public.models m ON m.id = r.model_id AND m.name = 'our_projects'
    WHERE (CASE WHEN jsonb_typeof(r.data->'project') = 'array'
                THEN r.data->'project'->>0
                ELSE r.data->>'project' END) = p_project_id::text
  );
$function$;
REVOKE ALL ON FUNCTION public."wassell_project_in_our_projects"(p_project_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_project_in_our_projects"(p_project_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_project_is_public(project_id_str text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.records p
    WHERE p.model_id IN (SELECT id FROM public.models WHERE name = 'all_projects')
      AND p.id::text = project_id_str
      AND COALESCE((p.data->>'is_public')::boolean, false) = true
  );
$function$;
REVOKE ALL ON FUNCTION public."wassell_project_is_public"(project_id_str text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_project_is_public"(project_id_str text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_public_lookup_model_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT DISTINCT (f->>'lookup_model_id')::uuid
  FROM public.models m
  , jsonb_array_elements(m.schema->'sections') sec
  , jsonb_array_elements(sec->'fields') f
  WHERE m.name = 'all_projects'
    AND f->>'type' = 'lookup'
    AND f->>'lookup_model_id' IS NOT NULL;
$function$;
REVOKE ALL ON FUNCTION public."wassell_public_lookup_model_ids"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_public_lookup_model_ids"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_public_marketing_files(p_file_ids uuid[])
 RETURNS TABLE(file_id uuid, storage_bucket text, storage_path text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT f.id, f.storage_bucket, f.storage_path
  FROM public.files f
  WHERE f.id = ANY(p_file_ids)
    AND public.wassell_file_is_public_marketing(f.id);
$function$;
REVOKE ALL ON FUNCTION public."wassell_public_marketing_files"(p_file_ids uuid[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_public_marketing_files"(p_file_ids uuid[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_rebuild_geo_aliases()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_count int;
BEGIN
  INSERT INTO public.geo_element_aliases (element_id, external_id, alias, alias_norm, lang, source)
  SELECT e.id, e.external_id, v.alias, lower(btrim(v.alias)), v.lang, 'import'
  FROM public.geo_elements e
  CROSS JOIN LATERAL (VALUES (e.name_ar, 'ar'), (e.name_en, 'en')) AS v(alias, lang)
  WHERE e.external_id IS NOT NULL AND v.alias IS NOT NULL AND btrim(v.alias) <> ''
  ON CONFLICT (element_id, alias_norm, coalesce(lang,'')) DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN jsonb_build_object('aliases_added', v_count);
END;$function$;
REVOKE ALL ON FUNCTION public."wassell_rebuild_geo_aliases"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_rebuild_geo_aliases"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_record_passes_scope(rec records, auth_user_id uuid, scope_kind text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  prof profiles%ROWTYPE;
  app_uid UUID;
  user_assignments jsonb;
  user_assignment jsonb;
  model_perm jsonb;
  rule jsonb;
  cond jsonb;
  field_kind TEXT;
  field_slug TEXT;
  rec_value jsonb;
  rec_value_text TEXT;
  source_kind TEXT;
  rhs_text TEXT;
  operator TEXT;
  pass boolean;
BEGIN
  IF auth_user_id IS NULL THEN RETURN false; END IF;
  SELECT u.id, u.role_assignments INTO app_uid, user_assignments
    FROM users u WHERE u.auth_uid = auth_user_id AND u.is_active = true LIMIT 1;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT p.* INTO prof FROM profiles p
    JOIN users u ON u.profile_id = p.id WHERE u.id = app_uid LIMIT 1;
  IF NOT FOUND THEN RETURN false; END IF;
  IF prof.is_admin THEN RETURN true; END IF;

  SELECT mp INTO model_perm FROM jsonb_array_elements(prof.model_permissions) mp
    WHERE (mp->>'model_id')::uuid = rec.model_id LIMIT 1;
  IF model_perm IS NULL THEN RETURN false; END IF;

  rule := model_perm -> (scope_kind || '_scope');
  IF rule IS NULL THEN RETURN true; END IF;
  IF rule->>'mode' = 'all' THEN RETURN true; END IF;
  IF rule->>'mode' <> 'filtered' THEN RETURN true; END IF;
  IF jsonb_array_length(rule->'conditions') = 0 THEN RETURN true; END IF;

  FOR cond IN SELECT * FROM jsonb_array_elements(rule->'conditions')
  LOOP
    field_kind := cond->'field'->>'kind';
    operator := cond->>'operator';
    IF field_kind = 'created_by' THEN
      rec_value := to_jsonb(rec.created_by_user_id);
      rec_value_text := rec.created_by_user_id::text;
    ELSE
      field_slug := cond->'field'->>'field_slug';
      IF field_slug IS NULL THEN
        SELECT (f->>'name') INTO field_slug FROM models m,
          jsonb_array_elements(m.schema->'sections') s,
          jsonb_array_elements(s->'fields') f
         WHERE m.id = rec.model_id AND f->>'id' = cond->'field'->>'field_id' LIMIT 1;
      END IF;
      IF field_slug IS NULL THEN RETURN false; END IF;
      rec_value := rec.data -> field_slug;
      rec_value_text := rec.data ->> field_slug;
    END IF;

    IF operator = 'is_empty' THEN
      pass := rec_value IS NULL OR rec_value = 'null'::jsonb
              OR COALESCE(rec_value_text,'') = ''
              OR (jsonb_typeof(rec_value)='array' AND jsonb_array_length(rec_value)=0);
      IF NOT pass THEN RETURN false; END IF; CONTINUE;
    ELSIF operator = 'is_not_empty' THEN
      pass := rec_value IS NOT NULL AND rec_value <> 'null'::jsonb
              AND COALESCE(rec_value_text,'') <> ''
              AND (jsonb_typeof(rec_value)<>'array' OR jsonb_array_length(rec_value)>0);
      IF NOT pass THEN RETURN false; END IF; CONTINUE;
    END IF;

    source_kind := cond->'source'->>'kind';
    IF source_kind = 'literal' THEN
      rhs_text := cond->'source'->>'value';
    ELSIF source_kind = 'current_user' THEN
      rhs_text := app_uid::text;
    ELSIF source_kind = 'role_field' THEN
      SELECT a INTO user_assignment FROM jsonb_array_elements(COALESCE(user_assignments,'[]'::jsonb)) a
        WHERE a->>'role_id' = cond->'source'->>'role_id' LIMIT 1;
      IF user_assignment IS NULL THEN RETURN false; END IF;
      rhs_text := user_assignment->'field_values'->>(cond->'source'->>'field_slug');
      IF rhs_text IS NULL THEN RETURN false; END IF;
    ELSE RETURN false; END IF;

    IF operator = 'equals' THEN
      IF jsonb_typeof(rec_value)='array' THEN
        pass := EXISTS(SELECT 1 FROM jsonb_array_elements_text(rec_value) v WHERE v = rhs_text);
      ELSE pass := COALESCE(rec_value_text,'') = COALESCE(rhs_text,''); END IF;
    ELSIF operator = 'not_equals' THEN
      IF jsonb_typeof(rec_value)='array' THEN
        pass := NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(rec_value) v WHERE v = rhs_text);
      ELSE pass := rec_value_text IS DISTINCT FROM rhs_text; END IF;
    ELSIF operator = 'contains' THEN
      IF jsonb_typeof(rec_value)='array' THEN
        pass := EXISTS(SELECT 1 FROM jsonb_array_elements_text(rec_value) v
                        WHERE position(lower(rhs_text) IN lower(v)) > 0);
      ELSE pass := position(lower(COALESCE(rhs_text,'')) IN lower(COALESCE(rec_value_text,''))) > 0; END IF;
    ELSIF operator = 'greater_than' THEN
      BEGIN pass := rec_value_text::numeric > rhs_text::numeric; EXCEPTION WHEN OTHERS THEN pass := false; END;
    ELSIF operator = 'less_than' THEN
      BEGIN pass := rec_value_text::numeric < rhs_text::numeric; EXCEPTION WHEN OTHERS THEN pass := false; END;
    ELSE pass := false; END IF;
    IF NOT pass THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION public."wassell_record_passes_scope"(rec records, auth_user_id uuid, scope_kind text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_record_passes_scope"(rec records, auth_user_id uuid, scope_kind text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_refresh_demand_supply()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_clients_model uuid := '2e86f197-385f-4853-908f-b4cb7237f7d8';
  v_all_proj uuid := '220c49b9-de57-492d-9eca-c0d9f54fd40f';
  v_our_proj uuid := '6609286a-f95a-45db-94e6-48cfa915ccbd';
  v_today date := CURRENT_DATE;
  v_written int := 0;
BEGIN
  DELETE FROM public.market_demand_supply_benchmarks WHERE snapshot_date = v_today;

  CREATE TEMP TABLE _active ON COMMIT DROP AS
  SELECT id, data FROM public.records
  WHERE model_id = v_clients_model
    AND coalesce(data->>'client_status','') NOT IN ('غير مهتم','غير مؤهل','تم الإفراغ','تم البيع','مرفوض');

  CREATE TEMP TABLE _client_district ON COMMIT DROP AS
  SELECT DISTINCT client_id, district_id FROM (
    SELECT c.id AS client_id, jsonb_array_elements_text(c.data->'location'->'district') AS district_id
    FROM _active c WHERE jsonb_typeof(c.data->'location'->'district') = 'array'
    UNION
    SELECT c.id, (p.data->'location'->>'district')
    FROM _active c
    CROSS JOIN LATERAL jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(c.data->'preferred_projects')='array' THEN c.data->'preferred_projects' ELSE '[]'::jsonb END) pid
    JOIN public.records p ON p.id = pid::uuid AND p.model_id = v_all_proj
    WHERE p.data->'location'->>'district' IS NOT NULL
  ) s
  WHERE district_id IS NOT NULL AND district_id <> '';

  CREATE TEMP TABLE _client_type ON COMMIT DROP AS
  SELECT DISTINCT c.id AS client_id,
         public.wassell_canon_property_type(jsonb_array_elements_text(c.data->'preferred_unit_type')) AS canon_type
  FROM _active c WHERE jsonb_typeof(c.data->'preferred_unit_type') = 'array';

  CREATE TEMP TABLE _client_budget ON COMMIT DROP AS
  SELECT id AS client_id,
         public.wassell_budget_bucket(nullif(data->'budget'->>'max','')::numeric) AS budget_bucket
  FROM _active;

  CREATE TEMP TABLE _atoms ON COMMIT DROP AS
  SELECT cd.client_id, cd.district_id,
         coalesce(ct.canon_type, 'all') AS property_type,
         coalesce(cb.budget_bucket, 'all') AS budget_bucket
  FROM _client_district cd
  LEFT JOIN _client_type ct ON ct.client_id = cd.client_id
  LEFT JOIN _client_budget cb ON cb.client_id = cd.client_id;

  INSERT INTO public.market_demand_supply_benchmarks (
    snapshot_date, region_id, city_id, city_name, district_id, district_name, district_name_en,
    property_type, budget_bucket, active_client_count,
    matching_market_listing_count, matching_our_project_count, matching_all_project_count,
    undersupply_score, sales_priority_score, acquisition_priority_score, confidence_grade)
  SELECT
    v_today, max(dr.region_id), max(dr.city_id), max(dr.city_name_ar), a.district_id,
    max(coalesce(dr.name_ar, dr.display_name)), max(dr.name_en),
    a.property_type, a.budget_bucket,
    count(DISTINCT a.client_id) AS active_client_count,
    coalesce(mk.listing_count, 0),
    coalesce(op.our_count, 0),
    coalesce(ap.all_count, 0),
    round(count(DISTINCT a.client_id)::numeric / (coalesce(op.our_count,0) + 1), 2),
    (CASE WHEN coalesce(op.our_count,0) > 0 THEN count(DISTINCT a.client_id) ELSE 0 END)::numeric,
    (CASE WHEN coalesce(op.our_count,0) = 0 AND coalesce(mk.listing_count,0) >= 10
          THEN count(DISTINCT a.client_id) ELSE round(count(DISTINCT a.client_id) * 0.4, 1) END)::numeric,
    CASE WHEN count(DISTINCT a.client_id) >= 8 THEN 'high'
         WHEN count(DISTINCT a.client_id) >= 3 THEN 'medium' ELSE 'low' END
  FROM _atoms a
  LEFT JOIN public.districts dr ON dr.id = a.district_id::uuid
  LEFT JOIN LATERAL (
    SELECT sum(b.deduped_count)::int AS listing_count
    FROM public.market_benchmarks b
    WHERE b.snapshot_date = v_today AND b.source_type = 'asking' AND b.bedrooms_bucket = 'all'
      AND b.district_id = a.district_id
      AND (a.property_type = 'all' OR b.property_type = a.property_type)
  ) mk ON true
  LEFT JOIN LATERAL (
    SELECT count(DISTINCT o.id)::int AS our_count
    FROM public.records o
    JOIN public.records p ON (
      (jsonb_typeof(o.data->'project')='array' AND jsonb_exists(o.data->'project', p.id::text))
      OR o.data->>'project' = p.id::text)
    WHERE o.model_id = v_our_proj AND p.model_id = v_all_proj
      AND p.data->'location'->>'district' = a.district_id
  ) op ON true
  LEFT JOIN LATERAL (
    SELECT count(*)::int AS all_count
    FROM public.records p2
    WHERE p2.model_id = v_all_proj AND p2.data->'location'->>'district' = a.district_id
  ) ap ON true
  GROUP BY a.district_id, a.property_type, a.budget_bucket, mk.listing_count, op.our_count, ap.all_count;

  GET DIAGNOSTICS v_written = ROW_COUNT;
  RETURN v_written;
END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_refresh_demand_supply"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_refresh_demand_supply"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_refresh_market_benchmarks()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_market_model_id uuid := '8f06bc39-4bee-42e9-9fab-77023fb89ede';
  v_units_model_id  uuid := '7ca3014d-f658-418e-9c53-2d279c97f009';
  v_our_model_id    uuid := '6609286a-f95a-45db-94e6-48cfa915ccbd';
  v_today date := CURRENT_DATE;
  v_written int := 0;
BEGIN
  DELETE FROM public.market_benchmarks WHERE snapshot_date = v_today;

  CREATE TEMP TABLE _ml_norm ON COMMIT DROP AS
  SELECT
    (loc.j->>'region')   AS region_id,
    (loc.j->>'city')     AS city_id,
    (loc.j->>'district') AS district_id,
    public.wassell_canon_property_type(m.property_type) AS canon_type,
    m.price         AS price,
    m.area          AS area,
    m.price_per_m2  AS ppm2,
    m.bedrooms      AS bedrooms,
    md5(coalesce(loc.j->>'district','') || '|' ||
        public.wassell_canon_property_type(m.property_type) || '|' ||
        coalesce(round(m.price)::text,'') || '|' ||
        coalesce(round(m.area)::text,'') || '|' ||
        coalesce(m.bedrooms::text,'') || '|' ||
        coalesce(round(m.latitude, 4)::text,'') || '|' ||
        coalesce(round(m.longitude, 4)::text,'')
    ) AS fingerprint
  FROM public.market_listings m
  CROSS JOIN LATERAL (SELECT public.try_jsonb(m.location) AS j) loc
  WHERE coalesce(m.listing_type, 'sale') = 'sale'
    AND m.price > 0
    AND m.area > 0
    AND m.price_per_m2 > 0
    AND (loc.j->>'district') IS NOT NULL;

  ALTER TABLE _ml_norm ADD COLUMN bbucket text;
  UPDATE _ml_norm SET bbucket = CASE
    WHEN bedrooms IS NULL THEN 'all'
    WHEN bedrooms <= 2 THEN '1-2'
    WHEN bedrooms = 3 THEN '3'
    WHEN bedrooms = 4 THEN '4'
    ELSE '5+' END;

  CREATE TEMP TABLE _ml_dedup ON COMMIT DROP AS
  SELECT DISTINCT ON (fingerprint) * FROM _ml_norm ORDER BY fingerprint;

  CREATE TEMP TABLE _ml_raw_all ON COMMIT DROP AS
  SELECT district_id, canon_type, count(*) AS raw_count FROM _ml_norm GROUP BY 1,2;
  CREATE TEMP TABLE _ml_raw_bb ON COMMIT DROP AS
  SELECT district_id, canon_type, bbucket, count(*) AS raw_count FROM _ml_norm GROUP BY 1,2,3;

  INSERT INTO public.market_benchmarks (
    snapshot_date, region_id, city_id, district_id, district_name, district_name_en, city_name, property_type,
    bedrooms_bucket, area_bucket, source_type, raw_count, deduped_count, duplicate_ratio,
    median_price, p10_price, p25_price, p75_price, p90_price,
    median_price_per_sqm, p10_price_per_sqm, p25_price_per_sqm, p75_price_per_sqm, p90_price_per_sqm,
    min_price_per_sqm, max_price_per_sqm, median_area, confidence_grade, confidence_reason)
  SELECT
    v_today, max(d.region_id), max(d.city_id), d.district_id,
    max(coalesce(dr.name_ar, dr.display_name)), max(dr.name_en), max(dr.city_name_ar),
    d.canon_type, 'all', 'all', 'asking',
    r.raw_count, count(*)::int, round(1 - (count(*)::numeric / nullif(r.raw_count,0)), 4),
    percentile_cont(0.5) WITHIN GROUP (ORDER BY d.price),
    percentile_cont(0.1) WITHIN GROUP (ORDER BY d.price),
    percentile_cont(0.25) WITHIN GROUP (ORDER BY d.price),
    percentile_cont(0.75) WITHIN GROUP (ORDER BY d.price),
    percentile_cont(0.9) WITHIN GROUP (ORDER BY d.price),
    percentile_cont(0.5) WITHIN GROUP (ORDER BY d.ppm2),
    percentile_cont(0.1) WITHIN GROUP (ORDER BY d.ppm2),
    percentile_cont(0.25) WITHIN GROUP (ORDER BY d.ppm2),
    percentile_cont(0.75) WITHIN GROUP (ORDER BY d.ppm2),
    percentile_cont(0.9) WITHIN GROUP (ORDER BY d.ppm2),
    min(d.ppm2), max(d.ppm2),
    percentile_cont(0.5) WITHIN GROUP (ORDER BY d.area),
    public.wassell_benchmark_confidence(count(*)::int,
      round(1 - (count(*)::numeric / nullif(r.raw_count,0)), 4), 'asking', false),
    'asking-only; ' || count(*)::text || ' deduped of ' || r.raw_count::text || ' listings'
  FROM _ml_dedup d
  JOIN _ml_raw_all r ON r.district_id = d.district_id AND r.canon_type = d.canon_type
  LEFT JOIN public.districts dr ON dr.id = d.district_id::uuid
  GROUP BY d.district_id, d.canon_type, r.raw_count
  HAVING count(*) >= 3;

  GET DIAGNOSTICS v_written = ROW_COUNT;

  INSERT INTO public.market_benchmarks (
    snapshot_date, region_id, city_id, district_id, district_name, district_name_en, city_name, property_type,
    bedrooms_bucket, area_bucket, source_type, raw_count, deduped_count, duplicate_ratio,
    median_price, p10_price, p25_price, p75_price, p90_price,
    median_price_per_sqm, p10_price_per_sqm, p25_price_per_sqm, p75_price_per_sqm, p90_price_per_sqm,
    min_price_per_sqm, max_price_per_sqm, median_area, confidence_grade, confidence_reason)
  SELECT
    v_today, max(d.region_id), max(d.city_id), d.district_id,
    max(coalesce(dr.name_ar, dr.display_name)), max(dr.name_en), max(dr.city_name_ar),
    d.canon_type, d.bbucket, 'all', 'asking',
    r.raw_count, count(*)::int, round(1 - (count(*)::numeric / nullif(r.raw_count,0)), 4),
    percentile_cont(0.5) WITHIN GROUP (ORDER BY d.price),
    percentile_cont(0.1) WITHIN GROUP (ORDER BY d.price),
    percentile_cont(0.25) WITHIN GROUP (ORDER BY d.price),
    percentile_cont(0.75) WITHIN GROUP (ORDER BY d.price),
    percentile_cont(0.9) WITHIN GROUP (ORDER BY d.price),
    percentile_cont(0.5) WITHIN GROUP (ORDER BY d.ppm2),
    percentile_cont(0.1) WITHIN GROUP (ORDER BY d.ppm2),
    percentile_cont(0.25) WITHIN GROUP (ORDER BY d.ppm2),
    percentile_cont(0.75) WITHIN GROUP (ORDER BY d.ppm2),
    percentile_cont(0.9) WITHIN GROUP (ORDER BY d.ppm2),
    min(d.ppm2), max(d.ppm2),
    percentile_cont(0.5) WITHIN GROUP (ORDER BY d.area),
    public.wassell_benchmark_confidence(count(*)::int,
      round(1 - (count(*)::numeric / nullif(r.raw_count,0)), 4), 'asking', false),
    'asking-only; bedrooms ' || d.bbucket
  FROM _ml_dedup d
  JOIN _ml_raw_bb r ON r.district_id = d.district_id AND r.canon_type = d.canon_type AND r.bbucket = d.bbucket
  LEFT JOIN public.districts dr ON dr.id = d.district_id::uuid
  WHERE d.bbucket <> 'all'
  GROUP BY d.district_id, d.canon_type, d.bbucket, r.raw_count
  HAVING count(*) >= 5;

  INSERT INTO public.market_benchmarks (
    snapshot_date, region_id, city_id, district_id, district_name, district_name_en, city_name, property_type,
    bedrooms_bucket, area_bucket, source_type,
    raw_count, deduped_count, duplicate_ratio,
    median_price, p10_price, p25_price, p75_price, p90_price,
    median_price_per_sqm, p10_price_per_sqm, p25_price_per_sqm, p75_price_per_sqm, p90_price_per_sqm,
    min_price_per_sqm, max_price_per_sqm, median_area,
    confidence_grade, confidence_reason)
  SELECT
    v_today, max(u.region_id), max(u.city_id), u.district_id,
    max(coalesce(dr.name_ar, dr.display_name)), max(dr.name_en), max(dr.city_name_ar),
    u.canon_type, 'all', 'all', 'our_verified',
    count(*)::int, count(*)::int, 0,
    percentile_cont(0.5) WITHIN GROUP (ORDER BY u.price),
    percentile_cont(0.1) WITHIN GROUP (ORDER BY u.price),
    percentile_cont(0.25) WITHIN GROUP (ORDER BY u.price),
    percentile_cont(0.75) WITHIN GROUP (ORDER BY u.price),
    percentile_cont(0.9) WITHIN GROUP (ORDER BY u.price),
    percentile_cont(0.5) WITHIN GROUP (ORDER BY u.ppm2),
    percentile_cont(0.1) WITHIN GROUP (ORDER BY u.ppm2),
    percentile_cont(0.25) WITHIN GROUP (ORDER BY u.ppm2),
    percentile_cont(0.75) WITHIN GROUP (ORDER BY u.ppm2),
    percentile_cont(0.9) WITHIN GROUP (ORDER BY u.ppm2),
    min(u.ppm2), max(u.ppm2),
    percentile_cont(0.5) WITHIN GROUP (ORDER BY u.area),
    public.wassell_benchmark_confidence(count(*)::int, 0, 'our_verified', false),
    'verified Wassel units'
  FROM (
    SELECT
      (proj.data->'location'->>'region') AS region_id,
      (proj.data->'location'->>'city') AS city_id,
      (proj.data->'location'->>'district') AS district_id,
      public.wassell_canon_property_type(un.data->>'unit_type') AS canon_type,
      nullif(un.data->>'total_price','')::numeric AS price,
      nullif(un.data->>'unit_area','')::numeric AS area,
      CASE WHEN nullif(un.data->>'unit_area','')::numeric > 0
           THEN nullif(un.data->>'total_price','')::numeric / nullif(un.data->>'unit_area','')::numeric END AS ppm2
    FROM public.records un
    JOIN public.records proj
      ON proj.id = nullif(coalesce(un.data->>'project_id', un.data->'project_id'->>0),'')::uuid
    WHERE un.model_id = v_units_model_id
      AND EXISTS (
        SELECT 1 FROM public.records op
        WHERE op.model_id = v_our_model_id
          AND (
            (jsonb_typeof(op.data->'project') = 'array' AND jsonb_exists(op.data->'project', proj.id::text))
            OR op.data->>'project' = proj.id::text
          )
      )
      AND nullif(un.data->>'total_price','')::numeric > 0
      AND nullif(un.data->>'unit_area','')::numeric > 0
      AND (proj.data->'location'->>'district') IS NOT NULL
  ) u
  LEFT JOIN public.districts dr ON dr.id = u.district_id::uuid
  GROUP BY u.district_id, u.canon_type
  HAVING count(*) >= 1;

  UPDATE public.market_benchmarks a
  SET asking_transaction_gap_pct = round((a.median_price_per_sqm - t.median_price_per_sqm)
        / nullif(t.median_price_per_sqm,0) * 100, 1),
      transaction_count = t.deduped_count
  FROM public.market_benchmarks t
  WHERE a.snapshot_date = v_today AND a.source_type = 'asking'
    AND t.snapshot_date = v_today AND t.source_type = 'transaction'
    AND coalesce(a.district_id,'') = coalesce(t.district_id,'')
    AND a.property_type = t.property_type
    AND a.bedrooms_bucket = t.bedrooms_bucket;

  RETURN v_written;
END;
$function$;
REVOKE ALL ON FUNCTION public."wassell_refresh_market_benchmarks"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_refresh_market_benchmarks"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_rep_owns_any_phone(p_rep uuid, p_phones text[])
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM unnest(COALESCE(p_phones, ARRAY[]::text[])) AS ph
    JOIN LATERAL public.find_client_id_by_phone(ph) AS cid ON TRUE
    JOIN public.records c ON c.id = cid
    WHERE p_rep IS NOT NULL
      AND NULLIF(COALESCE(c.data->'client_owner'->>0, c.data->>'client_owner'), '') = p_rep::text
  );
$function$;
REVOKE ALL ON FUNCTION public."wassell_rep_owns_any_phone"(p_rep uuid, p_phones text[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."wassell_rep_owns_any_phone"(p_rep uuid, p_phones text[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.wassell_role_rank(p_role text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE p_role
    WHEN 'owner'  THEN 3
    WHEN 'editor' THEN 2
    WHEN 'viewer' THEN 1
    ELSE 0
  END
$function$;
REVOKE ALL ON FUNCTION public."wassell_role_rank"(p_role text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.wassell_role_satisfies(p_role text, p_kind text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE p_kind
    WHEN 'view'   THEN p_role IN ('viewer','editor','owner')
    WHEN 'edit'   THEN p_role IN ('editor','owner')
    WHEN 'delete' THEN p_role = 'owner'
    ELSE false
  END
$function$;
REVOKE ALL ON FUNCTION public."wassell_role_satisfies"(p_role text, p_kind text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.wassell_search_geo_elements(p_q text DEFAULT NULL::text, p_category text DEFAULT NULL::text, p_type text DEFAULT NULL::text, p_city text DEFAULT NULL::text, p_limit integer DEFAULT 30, p_include_unapproved boolean DEFAULT false, p_country text DEFAULT NULL::text)
 RETURNS TABLE(external_id text, name_ar text, name_en text, display_name text, category text, type text, geom_kind text, city text, latitude double precision, longitude double precision, confidence_score numeric, is_verified boolean, is_approximate boolean, review_status text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH q AS (SELECT lower(btrim(coalesce(p_q, ''))) AS term)
  SELECT
    e.external_id, e.name_ar, e.name_en, e.display_name,
    e.category, e.type, e.geom_kind, e.city,
    e.latitude, e.longitude, e.confidence_score, e.is_verified, e.is_approximate,
    e.review_status
  FROM public.geo_elements e, q
  WHERE e.external_id IS NOT NULL
    AND e.is_active
    AND (p_include_unapproved OR (e.is_searchable AND e.review_status = 'approved'))
    AND (p_category IS NULL OR e.category = p_category)
    AND (p_type     IS NULL OR e.type = p_type)
    AND (p_city     IS NULL OR e.city ILIKE p_city)
    AND (p_country  IS NULL OR e.country_code = p_country)
    AND (
      q.term = '' OR
      e.name_ar ILIKE '%' || q.term || '%' OR
      e.name_en ILIKE '%' || q.term || '%' OR
      e.display_name ILIKE '%' || q.term || '%' OR
      EXISTS (SELECT 1 FROM public.geo_element_aliases a
              WHERE a.element_id = e.id AND a.alias_norm ILIKE '%' || q.term || '%')
    )
  ORDER BY
    CASE
      WHEN q.term = '' THEN 2
      WHEN lower(coalesce(e.name_ar, '')) = q.term
        OR lower(coalesce(e.name_en, '')) = q.term
        OR lower(coalesce(e.display_name, '')) = q.term THEN 0
      WHEN lower(coalesce(e.name_ar, '')) LIKE q.term || '%'
        OR lower(coalesce(e.name_en, '')) LIKE q.term || '%'
        OR lower(coalesce(e.display_name, '')) LIKE q.term || '%' THEN 1
      ELSE 2
    END,
    e.is_verified DESC,
    e.confidence_score DESC NULLS LAST,
    length(coalesce(e.display_name, e.name_en, e.name_ar, '')),
    e.external_id
  LIMIT greatest(1, least(coalesce(p_limit, 30), 100))
$function$;
REVOKE ALL ON FUNCTION public."wassell_search_geo_elements"(p_q text, p_category text, p_type text, p_city text, p_limit integer, p_include_unapproved boolean, p_country text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.wassell_search_norm(t text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$
  SELECT lower(translate(regexp_replace(COALESCE(t,''),'[ـ]','','g'),
    'أإآةى٠١٢٣٤٥٦٧٨٩', 'اااهي0123456789'));
$function$;
REVOKE ALL ON FUNCTION public."wassell_search_norm"(t text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.wassell_tags_text(t text[])
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$
  SELECT coalesce(array_to_string(t, ' '), '')
$function$;
REVOKE ALL ON FUNCTION public."wassell_tags_text"(t text[]) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.wassell_tg_touch_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN NEW.updated_at := now(); RETURN NEW; END $function$;
REVOKE ALL ON FUNCTION public."wassell_tg_touch_updated_at"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.wassell_user_has_action(auth_user_id uuid, the_model_id uuid, action text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  prof profiles%ROWTYPE;
  model_perm jsonb;
BEGIN
  IF auth_user_id IS NULL THEN RETURN false; END IF;
  SELECT p.* INTO prof FROM profiles p
    JOIN users u ON u.profile_id = p.id
   WHERE u.auth_uid = auth_user_id AND u.is_active = true LIMIT 1;
  IF NOT FOUND THEN RETURN false; END IF;
  IF prof.is_admin THEN RETURN true; END IF;
  SELECT mp INTO model_perm FROM jsonb_array_elements(prof.model_permissions) mp
    WHERE (mp->>'model_id')::uuid = the_model_id LIMIT 1;
  IF model_perm IS NULL THEN RETURN false; END IF;
  RETURN (model_perm->'permissions') @> to_jsonb(action);
END $function$;

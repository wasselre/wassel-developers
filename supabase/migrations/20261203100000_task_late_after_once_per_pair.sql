-- app_task_late_after(): work out each task's "late after" time once per (sales rep, due time), not once per task.
--
-- The call took 4.4–5.1 s as a signed-in user on the test company (3 Dec 2026, 293 open tasks): it ran
-- app_private.task_late_after() for every task row, about 15 ms each (it reads the rep's working windows over 16 days).
-- task_late_after is STABLE, so within one statement the same (rep, due) always gives the same time. The tasks
-- held only 118 distinct pairs, so each pair is worked out once and every task takes its pair's answer.
--
-- The result is the same object, key for key: one entry per open, in-progress or scheduled follow-up with a due time,
-- its value task_late_after(rep, due) as before; a task with no rep matches the pair whose rep is NULL. Same
-- permission check (dashboard_user), same grants. No table, index or data change.
BEGIN;

CREATE OR REPLACE FUNCTION public.app_task_late_after() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE me uuid := app_private.dashboard_user(); m_f uuid := (SELECT id FROM public.models WHERE name = 'followups');
BEGIN
  RETURN coalesce((
    WITH t AS MATERIALIZED (
      SELECT t.id, app_private.as_uuid(app_private.sales_id(t.data->'sales_rep')) AS rep,
             app_private.ts_or(t.data->>'scheduled_datetime', NULL) AS due
        FROM public.records t
       WHERE t.model_id = m_f AND coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
         AND app_private.ts_or(t.data->>'scheduled_datetime', NULL) IS NOT NULL),
    pairs AS MATERIALIZED (
      SELECT p.rep, p.due, app_private.task_late_after(p.rep, p.due) AS late
        FROM (SELECT DISTINCT t.rep, t.due FROM t) p)
    SELECT jsonb_object_agg(t.id, pairs.late)
      FROM t JOIN pairs ON pairs.rep IS NOT DISTINCT FROM t.rep AND pairs.due = t.due), '{}'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.app_task_late_after() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_task_late_after() TO authenticated, service_role;

COMMIT;

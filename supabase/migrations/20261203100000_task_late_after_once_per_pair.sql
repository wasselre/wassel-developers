-- Work out a task's "late after" time once per (sales rep, due time), not once per task.
--
-- app_private.task_late_after(rep, due) reads the rep's working windows over 16 days, about 15 ms a call. Three
-- functions called it once per task row (twice in two places). On the test company (3 Dec 2026, about 290 open
-- tasks, only about 120 distinct (rep, due) pairs), as a signed-in user:
--   app_task_late_after()      4.4–5.1 s   (the sales board's late times)
--   app_home_now()             5.6 s       (Home, "now": the overdue list)
--   app_home_period(...)       6.6–9.4 s   (Home, today/week: the team's due and overdue counts)
-- task_late_after is STABLE, so within one statement the same (rep, due) always gives the same time. Each function
-- now works out each pair once (a MATERIALIZED step) and every task takes its pair's answer. A task with no rep
-- matches the pair whose rep is NULL (IS NOT DISTINCT FROM), as the direct call did.
--
-- Every result stays the same: same rows, same counts, same values. Same permission checks, same grants (CREATE OR
-- REPLACE keeps them). No table, index or data change. The two Home functions are patched in place, like
-- 20261101100000_remove_manychat.sql does: each old piece of text must be found exactly once, or the migration stops.
BEGIN;

-- 1. app_task_late_after(): the map of task id -> late-after time.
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

-- Replace one piece of a function's text; the old text must be there exactly once. If the new text is already there
-- (this file ran before), say so and leave the function as it is.
CREATE FUNCTION pg_temp.late_pair_patch(p_sig text, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; n int;
BEGIN
  IF to_regprocedure(p_sig) IS NULL THEN RETURN; END IF;
  def := pg_get_functiondef(p_sig::regprocedure);
  IF position(p_new IN def) > 0 THEN RAISE NOTICE '%: already patched, left as it is', p_sig; RETURN; END IF;
  n := (length(def) - length(replace(def, p_old, ''))) / length(p_old);
  IF n <> 1 THEN RAISE EXCEPTION '%: expected the old text once, found % times: %', p_sig, n, left(p_old, 140); END IF;
  EXECUTE replace(def, p_old, p_new);
END $$;

-- 2. app_home_now(): the overdue list. The late time was worked out twice per open task (in the list and in the test).
SELECT pg_temp.late_pair_patch('public.app_home_now()',
$old$  overdue AS (SELECT o.*, c.name, app_private.task_late_after(o.rep, o.due) AS late_at FROM open_tasks o JOIN clients c ON c.id = o.client_id
     WHERE o.due < now() AND app_private.task_late_after(o.rep, o.due) <= now()),$old$,
$new$  late AS MATERIALIZED (
    SELECT p.rep, p.due, app_private.task_late_after(p.rep, p.due) AS late_at
      FROM (SELECT DISTINCT o.rep, o.due FROM open_tasks o WHERE o.due < now()) p),
  overdue AS (SELECT o.*, c.name, (SELECT l.late_at FROM late l WHERE l.rep IS NOT DISTINCT FROM o.rep AND l.due = o.due) AS late_at
                FROM open_tasks o JOIN clients c ON c.id = o.client_id
     WHERE o.due < now() AND (SELECT l.late_at FROM late l WHERE l.rep IS NOT DISTINCT FROM o.rep AND l.due = o.due) <= now()),$new$);

-- 3. app_home_period(): each person's due and overdue counts. A task due from now on needs no late time; a task
--    already past its due time takes its pair's late time.
SELECT pg_temp.late_pair_patch('public.app_home_period(text)',
$old$  per AS (
$old$,
$new$  late AS MATERIALIZED (
    SELECT p.rep, p.due, app_private.task_late_after(p.rep, p.due) AS late_at
      FROM (SELECT DISTINCT rep, due FROM tasks WHERE status IN ('open', 'in_progress', 'scheduled') AND due < now()) p),
  per AS (
$new$);
SELECT pg_temp.late_pair_patch('public.app_home_period(text)',
$old$    UNION ALL SELECT rep, 'due' FROM tasks WHERE status IN ('open', 'in_progress', 'scheduled') AND due < day_end
                                     AND (due >= now() OR app_private.task_late_after(rep, due) > now())
    UNION ALL SELECT rep, 'overdue' FROM tasks WHERE status IN ('open', 'in_progress', 'scheduled') AND due < now()
                                     AND app_private.task_late_after(rep, due) <= now()$old$,
$new$    UNION ALL SELECT t.rep, 'due' FROM tasks t LEFT JOIN late l ON l.rep IS NOT DISTINCT FROM t.rep AND l.due = t.due
                WHERE t.status IN ('open', 'in_progress', 'scheduled') AND t.due < day_end AND (t.due >= now() OR l.late_at > now())
    UNION ALL SELECT t.rep, 'overdue' FROM tasks t JOIN late l ON l.rep IS NOT DISTINCT FROM t.rep AND l.due = t.due
                WHERE t.status IN ('open', 'in_progress', 'scheduled') AND t.due < now() AND l.late_at <= now()$new$);

DROP FUNCTION pg_temp.late_pair_patch(text, text, text);

COMMIT;

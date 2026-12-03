-- app_dashboard_card(): work out each task's "late after" time once per (sales rep, due time), not once per task.
--
-- Two kinds of dashboard card show overdue tasks: "tasks" by status (the default breakdown) and the "report" (what
-- clients tapped and what happened to them). Both called app_private.task_late_after() (about 15 ms) inside a CASE,
-- once for every open task past its due time. On the test company, 30 days, as a signed-in user: tasks by status
-- 1.4-2.6 s with 184-248 calls; the report 1.5-3.4 s with 184 calls; tasks by person (no such call) 0.3-0.5 s.
--
-- Now the statement that holds each CASE (INSERT INTO _dk for "tasks", INSERT INTO _dx for the report) starts with
-- a MATERIALIZED step, dl, that works out every distinct pair once, and the CASE looks the pair up in dl. It is the
-- same statement, so dl sees exactly the rows the CASE sees (one snapshot). dl is built from the same rows with the
-- same conditions in the same order as the CASE (behind OFFSET 0, so no condition moves), so it holds exactly the
-- pairs the CASE asks for: every result stays the same, and no row is cast or checked that wasn't before. dl runs
-- only when a CASE reads it, so cards that never show overdue tasks don't build it. No temporary table is added.
-- Same permission check, same grants (CREATE OR REPLACE keeps them). No table, index or data change.
-- Patched in place like 20261203100000: each old piece of text must be found the expected number of times, or the
-- migration stops; a second run leaves an already patched function as it is.
BEGIN;

CREATE FUNCTION pg_temp.card_late_patch(p_sig text, p_old text, p_new text, p_times int DEFAULT 1) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; n int;
BEGIN
  IF to_regprocedure(p_sig) IS NULL THEN RETURN; END IF;
  def := pg_get_functiondef(p_sig::regprocedure);
  IF position(p_new IN def) > 0 THEN RAISE NOTICE '%: already patched, left as it is', p_sig; RETURN; END IF;
  n := (length(def) - length(replace(def, p_old, ''))) / length(p_old);
  IF n <> p_times THEN RAISE EXCEPTION '%: expected the old text % time(s), found %: %', p_sig, p_times, n, left(p_old, 140); END IF;
  EXECUTE replace(def, p_old, p_new);
END $$;

-- 1. "tasks" by status: the pairs of open or in-progress tasks already past their due time (the CASE's own test).
SELECT pg_temp.card_late_patch('public.app_dashboard_card(jsonb,text,integer,integer)',
$old$  ELSIF measure = 'tasks' THEN
    INSERT INTO _dk SELECT$old$,
$new$  ELSIF measure = 'tasks' THEN
    INSERT INTO _dk WITH dl AS MATERIALIZED (
      SELECT p.rep, p.due, app_private.task_late_after(p.rep, p.due) AS late FROM (SELECT DISTINCT x.rep, x.due FROM (
          SELECT app_private.as_uuid(app_private.sales_id(t.data->'sales_rep')) AS rep,
                 CASE WHEN coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress')
                            AND t.data->>'scheduled_datetime' ~ '^\d{4}-\d{2}-\d{2}' AND (t.data->>'scheduled_datetime')::timestamptz < now()
                      THEN (t.data->>'scheduled_datetime')::timestamptz END AS due
            FROM _de e JOIN public.records t ON t.id = app_private.as_uuid(e.source_id)
           WHERE e.kind = 'task_created' OFFSET 0) x WHERE x.due IS NOT NULL) p)
    SELECT$new$);

-- 2. The report: the pairs of tasks neither completed nor cancelled, already past their due time (the CASE's own test).
SELECT pg_temp.card_late_patch('public.app_dashboard_card(jsonb,text,integer,integer)',
$old$    INSERT INTO _dx SELECT e.client_id, t.id, e.at,$old$,
$new$    INSERT INTO _dx WITH dl AS MATERIALIZED (
      SELECT p.rep, p.due, app_private.task_late_after(p.rep, p.due) AS late FROM (SELECT DISTINCT x.rep, x.due FROM (
          SELECT app_private.as_uuid(app_private.sales_id(t.data->'sales_rep')) AS rep,
                 CASE WHEN t.data->>'followup_status' = 'completed' THEN NULL
                      WHEN t.data->>'followup_status' = 'cancelled' THEN NULL
                      WHEN t.data->>'scheduled_datetime' ~ '^\d{4}-\d{2}-\d{2}' AND (t.data->>'scheduled_datetime')::timestamptz < now()
                      THEN (t.data->>'scheduled_datetime')::timestamptz END AS due
            FROM _de e JOIN public.records t ON t.id = app_private.as_uuid(e.source_id)
           WHERE e.kind = 'task_created' OFFSET 0) x WHERE x.due IS NOT NULL) p)
    SELECT e.client_id, t.id, e.at,$new$);

-- 3. Both CASEs look the pair up in dl instead of working it out per task.
SELECT pg_temp.card_late_patch('public.app_dashboard_card(jsonb,text,integer,integer)',
$old$app_private.task_late_after(app_private.as_uuid(app_private.sales_id(t.data->'sales_rep')), (t.data->>'scheduled_datetime')::timestamptz)$old$,
$new$(SELECT dl.late FROM dl WHERE dl.rep IS NOT DISTINCT FROM app_private.as_uuid(app_private.sales_id(t.data->'sales_rep')) AND dl.due = (t.data->>'scheduled_datetime')::timestamptz)$new$,
2);

DROP FUNCTION pg_temp.card_late_patch(text, text, text, int);

COMMIT;

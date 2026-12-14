-- The sales board's late times: read the working windows once per call, not once per (rep, due) pair.
--
-- app_task_late_after() (the sales board's map of task id -> "late after") called app_private.task_late_after(rep,
-- due) once per distinct (rep, due) pair (20261203100000). Each call reads app_private.sales_windows over that pair's
-- own 16 days, about 8-14 ms. On the test company (15 Dec 2026: 313 open tasks, 136 pairs, 4 reps) a signed-in call
-- took about 1 s on average and 6-7 s at its slowest, against the signed-in 8 s statement timeout, so the board
-- sometimes got a 500 (57014).
--
-- app_private.task_late_after_pairs(reps, dues) gives the same answer for many pairs at once:
--   * ws_duty (the whole workspace's hours) is read once over the merged spans of all pairs, and ws_roster once per
--     rep who keeps a roster, over that rep's merged spans. A span is the pair's own [due - 1 day, due + 15 days];
--     merged spans never read across empty weeks between far-apart tasks.
--   * Each pair still chooses its source as sales_windows does: no rep -> every coverage's windows; a rep with an
--     own_followups schedule whose roster has a window in the pair's span -> that roster; else the rep's own duty
--     rows (not role-only) in the span; else the windows of the rep's coverage kind. Only windows that overlap the
--     pair's span and end after its due time count, as before.
--   * The late time is the end of the first run of those windows that touch or overlap (task_late_after's loop).
--   * None of these functions cuts a window at the span's edge: each builds whole days and keeps those that overlap
--     it, so a wider read holds the same windows. The one difference is a run that goes on past the pair's span end
--     (16 days of work with no gap, where ws_roster joins days a narrow read does not see): those pairs, if any, take
--     task_late_after directly, as before.
-- Every answer stays the same: same keys, same times. Proven before release on the test company's data, read-only,
-- by comparing this text against task_late_after pair by pair (scripts/fleet/check-late-after-pairs.mjs).
--
-- task_late_after itself, app_home_now, app_home_period and app_dashboard_card are unchanged. No table, index, data,
-- permission or grant change beyond the new private function, which only definer functions call.
BEGIN;

CREATE OR REPLACE FUNCTION app_private.task_late_after_pairs(p_reps uuid[], p_dues timestamptz[])
RETURNS TABLE (rep uuid, due timestamptz, late_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $fn$
  WITH ws AS (SELECT app_private.workspace_of_kind('sales') AS id, app_private.sales_config() AS cfg),
  p AS (SELECT DISTINCT u.rep, u.due FROM unnest(p_reps, p_dues) AS u(rep, due) WHERE u.due IS NOT NULL),
  sp AS (SELECT p.rep, p.due, p.due - interval '1 day' AS f, p.due + interval '15 days' AS t FROM p),
  reps AS (SELECT DISTINCT sp.rep FROM sp WHERE sp.rep IS NOT NULL),
  -- sales_windows' first test: a rep with an own_followups schedule may take their roster.
  rostered AS (
    SELECT r.rep FROM reps r CROSS JOIN ws
     WHERE EXISTS (SELECT 1 FROM public.app_role_schedules s WHERE s.workspace_id = ws.id AND 'own_followups' = ANY (s.duties)
                     AND s.role_id IN (SELECT app_private.user_role_ids(ws.id, r.rep)))
        OR EXISTS (SELECT 1 FROM public.app_member_schedules s WHERE s.workspace_id = ws.id AND s.user_id = r.rep AND s.mode IN ('work', 'add')
                     AND 'own_followups' = ANY (coalesce(s.duties, '{}')))),
  -- sales_windows' last step: the rep's coverage kind, from their roles, else the sales policy.
  kinds AS (
    SELECT r.rep, coalesce(
      (SELECT c.coverage FROM public.app_role_coverage c
        WHERE c.role_id IN (SELECT app_private.user_role_ids(ws.id, r.rep)) AND c.coverage <> 'none'
        ORDER BY (c.coverage = 'sales') DESC LIMIT 1),
      (SELECT ws.cfg->'coverage_by_role'->>wr.key FROM public.app_workspace_roles wr
        WHERE wr.id IN (SELECT app_private.user_role_ids(ws.id, r.rep)) AND ws.cfg->'coverage_by_role' ? wr.key ORDER BY wr.key LIMIT 1),
      ws.cfg->>'default_coverage') AS kind
    FROM reps r CROSS JOIN ws),
  duty_spans AS (
    SELECT lower(x) AS f, upper(x) AS t FROM (SELECT range_agg(tstzrange(sp.f, sp.t, '[]')) AS m FROM sp) a CROSS JOIN LATERAL unnest(a.m) x),
  duty AS MATERIALIZED (
    SELECT d.user_id, d.source, d.coverage, d.starts_at, d.ends_at
      FROM duty_spans s CROSS JOIN ws CROSS JOIN LATERAL app_private.ws_duty(ws.id, s.f, s.t) d WHERE ws.id IS NOT NULL),
  roster_spans AS (
    SELECT r.rep, lower(x) AS f, upper(x) AS t
      FROM rostered r CROSS JOIN LATERAL (SELECT range_agg(tstzrange(sp.f, sp.t, '[]')) AS m FROM sp WHERE sp.rep = r.rep) a CROSS JOIN LATERAL unnest(a.m) x),
  roster AS MATERIALIZED (
    SELECT s.rep, x.starts_at, x.ends_at
      FROM roster_spans s CROSS JOIN ws CROSS JOIN LATERAL app_private.ws_roster(ws.id, s.f, s.t, s.rep) x
     WHERE ws.id IS NOT NULL AND x.duty = 'own_followups'),
  choice AS (
    SELECT sp.rep, sp.due, sp.f, sp.t, k.kind,
      CASE WHEN sp.rep IS NULL THEN 'all'
           WHEN sp.rep IN (SELECT rep FROM rostered)
                AND EXISTS (SELECT 1 FROM roster r WHERE r.rep = sp.rep AND r.ends_at > sp.f AND r.starts_at < sp.t) THEN 'roster'
           WHEN EXISTS (SELECT 1 FROM duty d WHERE d.user_id = sp.rep AND d.source <> 'role' AND d.ends_at > sp.f AND d.starts_at < sp.t) THEN 'duty'
           ELSE 'kind' END AS src
    FROM sp LEFT JOIN kinds k ON k.rep = sp.rep),
  win AS (
    SELECT c.rep, c.due, w.starts_at, w.ends_at
      FROM choice c CROSS JOIN LATERAL (
        SELECT r.starts_at, r.ends_at FROM roster r WHERE c.src = 'roster' AND r.rep = c.rep
        UNION ALL
        SELECT d.starts_at, d.ends_at FROM duty d WHERE c.src = 'duty' AND d.user_id = c.rep AND d.source <> 'role'
        UNION ALL
        SELECT d.starts_at, d.ends_at FROM duty d
         WHERE c.src IN ('all', 'kind') AND d.source IN ('role', 'personal', 'role_on_day') AND (c.kind IS NULL OR d.coverage = c.kind)) w
     WHERE w.ends_at > c.f AND w.starts_at < c.t AND w.ends_at > c.due),
  -- task_late_after's loop: in start order, a window that starts after everything before it has ended ends the run.
  ordered AS (
    SELECT win.*, max(win.ends_at) OVER (PARTITION BY win.rep, win.due ORDER BY win.starts_at, win.ends_at
                                          ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS before_end
      FROM win),
  runs AS (
    SELECT o.*, count(*) FILTER (WHERE o.before_end IS NOT NULL AND o.starts_at > o.before_end)
                  OVER (PARTITION BY o.rep, o.due ORDER BY o.starts_at, o.ends_at ROWS UNBOUNDED PRECEDING) AS gaps
      FROM ordered o),
  first_run AS (SELECT r.rep, r.due, max(r.ends_at) AS run_end FROM runs r WHERE r.gaps = 0 GROUP BY r.rep, r.due)
  SELECT sp.rep, sp.due,
    CASE WHEN (SELECT ws.id FROM ws) IS NULL THEN sp.due
         WHEN fr.run_end > sp.t THEN app_private.task_late_after(sp.rep, sp.due)
         ELSE coalesce(fr.run_end, sp.due) END AS late_at
    FROM sp LEFT JOIN first_run fr ON fr.rep IS NOT DISTINCT FROM sp.rep AND fr.due = sp.due
$fn$;
REVOKE ALL ON FUNCTION app_private.task_late_after_pairs(uuid[], timestamptz[]) FROM PUBLIC, anon, authenticated;

-- app_task_late_after(): the same map, every pair worked out in one go.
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
      SELECT x.rep, x.due, x.late_at AS late
        FROM (SELECT array_agg(d.rep) AS reps, array_agg(d.due) AS dues FROM (SELECT DISTINCT t.rep, t.due FROM t) d) a
        CROSS JOIN LATERAL app_private.task_late_after_pairs(a.reps, a.dues) x)
    SELECT jsonb_object_agg(t.id, pairs.late)
      FROM t JOIN pairs ON pairs.rep IS NOT DISTINCT FROM t.rep AND pairs.due = t.due), '{}'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.app_task_late_after() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_task_late_after() TO authenticated, service_role;

COMMIT;

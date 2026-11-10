-- Shared groundwork: the handoff list works out each type's scopes once per call, as 20261111140400 meant to
-- (review round 9, R11-B-1). Postgres inlines a CTE that is referenced once, so in 140400 the scope functions in
-- tr and tk ran again for every handoff row, several times each: measured live on the test company with 800
-- handoffs, the list took 4.8 s for a sender at 'all', 12.6 s for a receiver at 'own' (past the 8 s statement
-- timeout) and 9.8 s for a receiver at 'all'. Marking both CTEs MATERIALIZED makes them run once per call: the
-- same lists took 73, 67 and 60 ms in a rolled-back trial. Same result rows and flags; only the plan changes.
--
-- Replaces one function. No table, data or read rule changes.

SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.app_handoffs_list(p_kind text DEFAULT NULL, p_direction text DEFAULT NULL, p_status text[] DEFAULT NULL,
  p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $lf$
DECLARE me uuid := app_private.gw_signed_in(); is_owner boolean := app_private.is_system_owner();
BEGIN
  IF p_direction IS NOT NULL AND p_direction NOT IN ('in', 'out') THEN RAISE EXCEPTION 'invalid_direction: %', p_direction USING ERRCODE = 'WS422'; END IF;
  RETURN coalesce((
    WITH tr AS MATERIALIZED (
      SELECT t.key AS type, app_private.handoff_receiver_live(t.key) AS live,
             app_private.handoff_key_scope(t.from_kind, t.from_key) AS s_from,
             app_private.handoff_key_scope(t.to_kind, t.to_key) AS s_to,
             app_private.handoff_key_scope(t.from_kind, t.manual_key) AS s_manual, t.from_kind, t.to_kind
        FROM public.app_handoff_types t
       WHERE p_kind IS NULL OR (coalesce(p_direction, 'in') = 'in' AND t.to_kind = p_kind)
          OR (coalesce(p_direction, 'out') = 'out' AND t.from_kind = p_kind)),
    tk AS MATERIALIZED (
      SELECT tr.*, CASE WHEN 'team' IN (tr.s_from, tr.s_manual) THEN app_private.handoff_team(tr.from_kind) END AS team_from,
             CASE WHEN tr.s_to = 'team' THEN app_private.handoff_team(tr.to_kind) END AS team_to
        FROM tr WHERE is_owner OR tr.s_from <> 'none' OR tr.s_to <> 'none' OR tr.s_manual <> 'none'),
    picked AS (
      SELECT h, tk.live, is_owner OR app_private.handoff_reached(h, tk.s_to, me, tk.team_to) AS r_to,
             is_owner OR app_private.handoff_reached(h, tk.s_manual, me, tk.team_from) AS r_manual
        FROM public.app_handoffs h JOIN tk ON tk.type = h.type
       WHERE (p_status IS NULL OR h.status = ANY (p_status))
         AND (is_owner OR app_private.handoff_reached(h, tk.s_from, me, tk.team_from)
              OR app_private.handoff_reached(h, tk.s_to, me, tk.team_to)
              OR app_private.handoff_reached(h, tk.s_manual, me, tk.team_from))
       ORDER BY (h).opened_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500))
    SELECT jsonb_agg(app_private.handoff_json_base(p.h) || jsonb_build_object('receiver_on', p.live,
             'can', jsonb_build_object(
               'record_evidence', (p.h).status IN ('open', 'accepted') AND NOT p.live AND p.r_manual
                 AND (p.h).opened_by IS DISTINCT FROM me,
               'answer', ((p.h).status IN ('open', 'accepted') OR ((p.h).status = 'answered' AND (p.h).answered_mode = 'workspace'))
                 AND p.live AND p.r_to AND (is_owner OR (p.h).opened_by IS DISTINCT FROM me)))
           ORDER BY (p.h).opened_at DESC)
      FROM picked p), '[]'::jsonb);
END $lf$;

REVOKE ALL ON FUNCTION public.app_handoffs_list(text, text, text[], integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_handoffs_list(text, text, text[], integer) TO authenticated;

NOTIFY pgrst, 'reload schema';

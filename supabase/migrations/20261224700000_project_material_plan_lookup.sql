-- Project material («مواد المشاريع») timed out for everyone but system owners (TEST quick check RV-Q1, 15 Dec).
-- Its count of offered units without a plan became an anti-join over every file, row security included, run once per
-- project, because the match was on f.id::text, which no index serves. The lookup now goes by the file's id, one unit
-- at a time (OFFSET 0 keeps Postgres from turning it back into a scan of all files). The text match stays as well,
-- so exactly the same files count as a plan (a value that is not an id matches nothing, as before). On TEST, as the
-- inventory manager, the count over all projects took 255 s before and 0.11 s after, with the same counts.
SET LOCAL check_function_bodies = off;

DO $$
DECLARE def text; nd text;
BEGIN
  IF to_regprocedure('public.app_project_material()') IS NULL THEN
    RAISE NOTICE 'app_project_material: not present, left alone';
    RETURN;
  END IF;
  def := pg_get_functiondef('public.app_project_material()'::regprocedure);
  nd := replace(def,
    $p$WHERE f.id::text = u.data->>'unit_plan' AND app_private.file_may_leave(f, 'clients'))$p$,
    $p$WHERE f.id = (CASE WHEN u.data->>'unit_plan' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                                    THEN (u.data->>'unit_plan')::uuid END)
                     AND f.id::text = u.data->>'unit_plan' AND app_private.file_may_leave(f, 'clients') OFFSET 0)$p$);
  IF nd = def THEN RAISE EXCEPTION 'app_project_material: plan lookup text not found'; END IF;
  EXECUTE nd;
END $$;

-- WhatsApp assistant v2 (10 Dec 2026): a unit with no plan of its own uses its unit type's plan.
--
-- Projects & Inventory lets a team set ONE plan per unit type (app_project_type_plans, "A plan for
-- each model"), and the unit drawer already shows that plan for every unit of the type that has none
-- of its own. The assistant read only units.unit_plan, so on the live test (10 Dec) a customer asking
-- for the plan of a 3-bedroom in a project with a type plan was told there was none.
-- Now one helper answers "which plan file does this unit have": its own, else its type's. The
-- catalog's has_plan, the commit that stages the file, and the delivery check all use it, so the
-- file is still chosen by the server from the unit, never by the model.
-- In-place patches (pg_temp.fn_patch), so every earlier fix to these functions stays.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- The unit's own plan file, else the plan of its unit type in its project. NULL when neither.
CREATE OR REPLACE FUNCTION app_private.wa_agent_unit_plan(p_unit uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
  SELECT coalesce(
    CASE WHEN r.data->>'unit_plan' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN r.data->>'unit_plan' END,
    (SELECT t.file_id::text FROM public.app_project_type_plans t
      WHERE t.project_id::text = app_private.sales_id(r.data->'project_id')
        AND t.unit_model = btrim(r.data->>'unit_model')
        AND nullif(btrim(r.data->>'unit_model'), '') IS NOT NULL))
  FROM public.records r WHERE r.id = p_unit
$$;
REVOKE ALL ON FUNCTION app_private.wa_agent_unit_plan(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    IF position(p_pairs[i] IN substr(def, position(p_pairs[i] IN def) + 1)) > 0 THEN RAISE EXCEPTION '%: text found twice: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

-- The catalog: has_plan is true for a unit's own plan or its type's plan.
SELECT pg_temp.fn_patch('app_private.wa_agent_catalog()',
  $p$'has_plan',coalesce((r.data->>'unit_plan') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',false),$p$,
  $p$'has_plan',app_private.wa_agent_unit_plan(r.id) IS NOT NULL,$p$);

-- The commit stages the same file the catalog promised.
SELECT pg_temp.fn_patch('app_private.wa_agent_commit(uuid,uuid,jsonb)',
  $p$SELECT r.data->>'unit_plan' INTO asset FROM public.records r$p$,
  $p$SELECT app_private.wa_agent_unit_plan(r.id) INTO asset FROM public.records r$p$);

-- Delivery re-checks against the same answer.
SELECT pg_temp.fn_patch('app_private.wa_agent_media_ok(jsonb)',
  $p$ok := FOUND AND u.data->>'unit_plan' = f.id::text;$p$,
  $p$ok := FOUND AND app_private.wa_agent_unit_plan(u.id) = f.id::text;$p$);

COMMIT;

-- WhatsApp assistant v2 (9 Dec 2026): the assistant reads the app's own project features.
-- 1. wa_agent_catalog: each approved project carries its payment plans (app_project_payment_plans),
--    buildings with handover dates (app_project_buildings) and its approved customer message
--    (app_project_messages: text and file count). Read-only; same approved-project scope as before.
-- 2. wa_agent_commit: a staged project also sends the approved message's files, after the manager's
--    customer_asset_ids, without duplicates and at most 6 (the project message limit).
-- Everything else in both functions is unchanged from 20261006084410 / 20261102300000.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION app_private.wa_agent_catalog() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE projects jsonb; units jsonb; n integer;
BEGIN
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'name',r.data->>'project_name','city',coalesce(a.knowledge->>'city',app_private.wa_agent_label(app_private.sales_id(r.data->'city'))),'district',coalesce(a.knowledge->>'district',app_private.wa_agent_label(app_private.sales_id(r.data->'district'))),'readiness',a.knowledge->>'readiness','handover',a.knowledge->>'handover','knowledge',a.knowledge,'revision',r.version::text||':'||a.version::text,
  'payment_plans',coalesce((SELECT CASE WHEN jsonb_typeof(pp.plans)='array' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('plan',x->>'plan','down',app_private.wa_agent_number(x->'down'),'before_handover',app_private.wa_agent_number(x->'before_handover'),'on_handover',app_private.wa_agent_number(x->'on_handover'),'after_handover',app_private.wa_agent_number(x->'after_handover'),'schedule',left(x->>'schedule',600))),'[]') FROM (SELECT x FROM jsonb_array_elements(pp.plans) x LIMIT 12) y) END FROM public.app_project_payment_plans pp WHERE pp.project_id=r.id),'[]'),
  'buildings',coalesce((SELECT jsonb_agg(jsonb_build_object('name',b.name,'phase',b.phase,'floors',b.floors,'handover_date',b.handover_date) ORDER BY b.sort,b.name) FROM (SELECT * FROM public.app_project_buildings WHERE project_id=r.id ORDER BY sort,name LIMIT 30) b),'[]'),
  'approved_message',(SELECT jsonb_build_object('body_ar',left(coalesce(pm.body_ar,''),1500),'body_en',left(coalesce(pm.body_en,''),1500),'file_count',coalesce(cardinality(pm.file_ids),0)) FROM public.app_project_messages pm WHERE pm.project_id=r.id)
 )),'[]') INTO projects FROM public.app_wa_agent_projects a JOIN public.records r ON r.id=a.project_id JOIN public.models m ON m.id=r.model_id WHERE a.enabled AND m.name='all_projects';
 SELECT count(*) INTO n FROM public.records r JOIN public.models m ON m.id=r.model_id JOIN public.app_wa_agent_projects a ON a.project_id=app_private.wa_agent_project(app_private.sales_id(r.data->'project_id')) WHERE m.name='units' AND a.enabled AND r.data->>'unit_status' IN ('available','under_construction','متاح','متاحة');
 IF n>5000 THEN RAISE EXCEPTION 'Approved catalog exceeds safe context size; narrow project scope'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'project_id',a.project_id,'code',r.data->>'unit_code','type',r.data->>'unit_type','bedrooms',app_private.wa_agent_number(r.data->'bedrooms'),'area',app_private.wa_agent_number(r.data->'unit_area'),'price',app_private.wa_agent_number(r.data->'total_price'),'floor',r.data->>'floor','components',CASE WHEN jsonb_typeof(r.data->'unit_components')='array' THEN r.data->'unit_components' ELSE '[]' END,'component_counts',coalesce((SELECT jsonb_agg(jsonb_build_object('component',x->>'component','quantity',app_private.wa_agent_number(x->'quantity'))) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.data->'unit_component_counts')='array' THEN r.data->'unit_component_counts' ELSE '[]' END) x WHERE jsonb_typeof(x->'component')='string' AND app_private.wa_agent_number(x->'quantity')>0 AND floor(app_private.wa_agent_number(x->'quantity'))=app_private.wa_agent_number(x->'quantity')),'[]'),'revision',r.version::text)),'[]') INTO units FROM public.records r JOIN public.models m ON m.id=r.model_id JOIN public.app_wa_agent_projects a ON a.project_id=app_private.wa_agent_project(app_private.sales_id(r.data->'project_id')) WHERE m.name='units' AND a.enabled AND r.data->>'unit_status' IN ('available','under_construction','متاح','متاحة');
 RETURN jsonb_build_object('projects',projects,'units',units);
END $$;

-- wa_agent_commit is patched in place (later migrations patched it too; a full copy would undo them).
SET LOCAL check_function_bodies = off;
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

SELECT pg_temp.fn_patch('app_private.wa_agent_commit(uuid,uuid,jsonb)',
  $p$FOR asset IN SELECT jsonb_array_elements_text(coalesce((SELECT knowledge->'customer_asset_ids' FROM public.app_wa_agent_projects WHERE project_id=pid),'[]')) LOOP$p$,
  $p$FOR asset IN SELECT q.f FROM (SELECT z.f, min(z.o) AS o FROM (SELECT x AS f, 0 AS o FROM jsonb_array_elements_text(coalesce((SELECT knowledge->'customer_asset_ids' FROM public.app_wa_agent_projects WHERE project_id=pid),'[]')) x UNION ALL SELECT y::text, 1 FROM public.app_project_messages pm, unnest(pm.file_ids) y WHERE pm.project_id=pid) z GROUP BY z.f ORDER BY min(z.o), z.f LIMIT 6) q LOOP$p$);
COMMIT;

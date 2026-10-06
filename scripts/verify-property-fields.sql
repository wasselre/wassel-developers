-- Actual installed foundation/permissions verification; every fixture is rolled back.
BEGIN;
DO $verify$
DECLARE
  project_model uuid; unit_model uuid; administrator uuid; administrator_auth uuid;
  project_id uuid := gen_random_uuid(); unit_id uuid := gen_random_uuid();
  saved jsonb; schema_data jsonb; field_data jsonb; quantity jsonb; rejected boolean;
  prior_count integer; current_count integer; function_info record;
BEGIN
  SELECT id INTO project_model FROM public.models WHERE name='all_projects';
  SELECT id,schema INTO unit_model,schema_data FROM public.models WHERE name='units';
  SELECT u.id,u.auth_uid INTO administrator,administrator_auth FROM public.users u
    JOIN public.profiles p ON p.id=u.profile_id WHERE u.is_active AND p.is_admin AND u.auth_uid IS NOT NULL LIMIT 1;
  IF administrator IS NULL THEN RAISE EXCEPTION 'Missing active administrator'; END IF;
  PERFORM set_config('request.jwt.sub',administrator_auth::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',administrator_auth)::text,true);
  SELECT f INTO field_data FROM jsonb_array_elements(schema_data->'sections') s,LATERAL jsonb_array_elements(s->'fields') f WHERE f->>'name'='unit_component_counts';
  IF field_data->>'type' IS DISTINCT FROM 'table' THEN RAISE EXCEPTION 'Missing component quantity table'; END IF;
  SELECT count(*) INTO prior_count FROM public.records;
  INSERT INTO public.records(id,model_id,data,created_by_user_id) VALUES(project_id,project_model,
    jsonb_build_object('project_name','QA Legal Fields - rolled back','project_parcels',
      jsonb_build_array(jsonb_build_object('parcel_reference','QA','plan_number','001343','parcel_number','2/6/450','parent_title_number','5187616123900000'))),administrator);
  INSERT INTO public.records(id,model_id,data,created_by_user_id) VALUES(unit_id,unit_model,
    jsonb_build_object('project_id',project_id,'unit_status','available','unit_area',260,'registered_unit_area',237.65,
      'registered_exclusive_common_area',0,'farz_unit_id','0002007253152','unit_levels',jsonb_build_array('ارضي','اول'),
      'unit_components',jsonb_build_array('مطبخ'),'unit_component_counts',
      jsonb_build_array(jsonb_build_object('component','مغاسل','quantity',2),jsonb_build_object('component','درج','quantity',1))),administrator);
  SELECT data INTO saved FROM public.records WHERE id=unit_id;
  IF saved->>'farz_unit_id'<>'0002007253152' OR (saved->>'registered_exclusive_common_area')::numeric<>0
    OR (saved->>'unit_area')::numeric<>260 OR (saved->>'registered_unit_area')::numeric<>237.65
    OR saved->'unit_levels'<>jsonb_build_array('ارضي','اول')
    OR NOT saved->'unit_components' @> jsonb_build_array('مطبخ','مغاسل','درج') THEN
    RAISE EXCEPTION 'Legal identity, areas, levels or counted presence did not persist';
  END IF;
  FOREACH quantity IN ARRAY ARRAY['0'::jsonb,'-1'::jsonb,'1.5'::jsonb,'"2"'::jsonb] LOOP
    rejected := false;
    BEGIN
      UPDATE public.records SET data=jsonb_set(data,'{unit_component_counts}',
        jsonb_build_array(jsonb_build_object('component','درج','quantity',quantity))) WHERE id=unit_id;
    EXCEPTION WHEN SQLSTATE '22023' THEN rejected := true;
    END;
    IF NOT rejected THEN RAISE EXCEPTION 'Invalid count accepted: %',quantity; END IF;
  END LOOP;
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO current_count FROM public.records WHERE id=unit_id;
  IF current_count<>1 THEN RAISE EXCEPTION 'Administrator cannot read test unit'; END IF;
  PERFORM public.record_save(unit_model,unit_id,jsonb_set(saved,'{unit_component_counts}',
    jsonb_build_array(jsonb_build_object('component','مغاسل','quantity',3))),administrator,
    (SELECT version FROM public.records WHERE id=unit_id));
  SELECT data INTO saved FROM public.records WHERE id=unit_id;
  IF saved->'unit_component_counts'->0->>'quantity'<>'3' THEN RAISE EXCEPTION 'Authenticated component-count update failed'; END IF;
  EXECUTE 'SET LOCAL ROLE anon';
  BEGIN
    SELECT count(*) INTO current_count FROM public.records WHERE id=unit_id;
    IF current_count<>0 THEN RAISE EXCEPTION 'Anonymous access widened'; END IF;
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  EXECUTE 'RESET ROLE';
  SELECT p.prosecdef,p.proconfig,has_function_privilege('anon',p.oid,'EXECUTE') AS anon,
    has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated INTO function_info
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE p.proname='normalize_unit_component_quantities' AND n.nspname='alkhoyool_private';
  IF function_info.prosecdef OR function_info.anon OR function_info.authenticated THEN RAISE EXCEPTION 'Component trigger privileges widened'; END IF;
  IF EXISTS(SELECT 1 FROM public.model_view_sync_failures WHERE model_id IN(project_model,unit_model) AND created_at>=transaction_timestamp()) THEN
    RAISE EXCEPTION 'Current model-view synchronization failed';
  END IF;
END
$verify$;
SELECT 'PASS actual PostgreSQL foundation, legal data/count persistence, integer validation, administrator access, anonymous denial and private invoker trigger; fixtures rolled back' AS verification;
ROLLBACK;

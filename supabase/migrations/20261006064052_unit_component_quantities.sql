-- Source-backed missing components plus optional quantities. No existing records are backfilled.
DO $component_schema$
DECLARE
  target_id uuid; target_schema jsonb; original_schema jsonb; sections jsonb;
  section_index integer; field_index integer; section_data jsonb; fields jsonb;
  component_field jsonb; count_field jsonb; options jsonb; addition jsonb; count_options jsonb;
BEGIN
  IF (SELECT count(*) FROM public.models WHERE name='units') <> 1 THEN RAISE EXCEPTION 'Expected one units model'; END IF;
  SELECT id,schema INTO target_id,target_schema FROM public.models WHERE name='units' FOR UPDATE;
  original_schema := target_schema;
  sections := target_schema->'sections';
  SELECT (s.ordinality-1)::int,(f.ordinality-1)::int,f.value
    INTO section_index,field_index,component_field
    FROM jsonb_array_elements(sections) WITH ORDINALITY s,
      LATERAL jsonb_array_elements(s.value->'fields') WITH ORDINALITY f
    WHERE f.value->>'name'='unit_components';
  IF component_field->>'type' IS DISTINCT FROM 'multiselect' OR jsonb_typeof(component_field->'options') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Unit Components must be an existing multiselect';
  END IF;
  IF (SELECT count(*) FROM jsonb_array_elements(sections) s,LATERAL jsonb_array_elements(s->'fields') f WHERE f->>'name'='unit_components') <> 1 THEN
    RAISE EXCEPTION 'Duplicate Unit Components fields';
  END IF;
  options := component_field->'options';
  FOR addition IN SELECT value FROM jsonb_array_elements(
    '[{"value":"درج","label_ar":"درج","label_en":"Staircase"},{"value":"مغاسل","label_ar":"مغاسل","label_en":"Washbasins"}]'::jsonb
  ) LOOP
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(options) o WHERE o->>'value'=addition->>'value') THEN
      options := options || jsonb_build_array(addition || jsonb_build_object('id',gen_random_uuid()::text));
    END IF;
  END LOOP;
  component_field := jsonb_set(component_field,'{options}',options);
  section_data := sections->section_index;
  fields := jsonb_set(section_data->'fields',ARRAY[field_index::text],component_field);
  SELECT f INTO count_field FROM jsonb_array_elements(sections) s,LATERAL jsonb_array_elements(s->'fields') f WHERE f->>'name'='unit_component_counts';
  IF count_field IS NOT NULL THEN
    IF count_field->>'type' IS DISTINCT FROM 'table'
      OR (SELECT count(*) FROM jsonb_array_elements(count_field->'table_columns') c WHERE c->>'name'='component' AND c->>'type'='dropdown') <> 1
      OR (SELECT count(*) FROM jsonb_array_elements(count_field->'table_columns') c WHERE c->>'name'='quantity' AND c->>'type'='number') <> 1 THEN
      RAISE EXCEPTION 'Incompatible unit_component_counts field';
    END IF;
  ELSE
    SELECT jsonb_agg((o-'id') || jsonb_build_object('id',gen_random_uuid()::text)) INTO count_options FROM jsonb_array_elements(options) o;
    count_field := jsonb_build_object('id',gen_random_uuid()::text,'name','unit_component_counts',
      'type','table','width','full','required',false,'show_in_table',false,'order',jsonb_array_length(fields),
      'section_id',section_data->>'id','label_ar','كميات مكونات الوحدة','label_en','Unit component quantities',
      'table_columns',jsonb_build_array(
        jsonb_build_object('id',gen_random_uuid()::text,'name','component','type','dropdown','label_ar','المكون','label_en','Component','required',true,'options',count_options),
        jsonb_build_object('id',gen_random_uuid()::text,'name','quantity','type','number','label_ar','العدد','label_en','Quantity','required',true)
      ));
    fields := fields || jsonb_build_array(count_field);
  END IF;
  section_data := jsonb_set(section_data,'{fields}',fields);
  sections := jsonb_set(sections,ARRAY[section_index::text],section_data);
  target_schema := jsonb_set(target_schema,'{sections}',sections);
  IF target_schema IS DISTINCT FROM original_schema THEN UPDATE public.models SET schema=target_schema,updated_at=now() WHERE id=target_id; END IF;
END
$component_schema$;

-- SECURITY INVOKER; normal record authorization remains with existing RLS/record_save.
CREATE OR REPLACE FUNCTION alkhoyool_private.normalize_unit_component_quantities()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path TO pg_catalog,public,pg_temp AS $function$
DECLARE
  model_schema jsonb; allowed jsonb; counts jsonb; item jsonb; seen text[] := ARRAY[]::text[];
  component text; quantity numeric; presence jsonb;
BEGIN
  SELECT schema INTO model_schema FROM public.models WHERE id=NEW.model_id AND name='units';
  IF NOT FOUND THEN RETURN NEW; END IF;
  counts := NEW.data->'unit_component_counts';
  IF counts IS NULL OR counts='null'::jsonb THEN RETURN NEW; END IF;
  IF jsonb_typeof(counts) <> 'array' THEN RAISE EXCEPTION 'Component quantities must be a table' USING ERRCODE='22023'; END IF;
  SELECT f->'options' INTO allowed FROM jsonb_array_elements(model_schema->'sections') s,
    LATERAL jsonb_array_elements(s->'fields') f WHERE f->>'name'='unit_components';
  presence := NEW.data->'unit_components';
  IF presence IS NULL OR presence='null'::jsonb THEN presence := '[]'::jsonb;
  ELSIF jsonb_typeof(presence)='string' THEN presence := jsonb_build_array(presence);
  ELSIF jsonb_typeof(presence)<>'array' THEN RAISE EXCEPTION 'Unit Components must be a list' USING ERRCODE='22023'; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(counts) LOOP
    IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR jsonb_typeof(item->'component') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'Choose a valid component for every quantity row' USING ERRCODE='22023';
    END IF;
    component := item->>'component';
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(allowed) o WHERE o->>'value'=component) THEN
      RAISE EXCEPTION 'Unknown counted unit component: %',component USING ERRCODE='22023';
    END IF;
    IF component=ANY(seen) THEN RAISE EXCEPTION 'Use one quantity row per component' USING ERRCODE='22023'; END IF;
    seen := array_append(seen,component);
    IF jsonb_typeof(item->'quantity') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'Component quantity must be a positive whole number' USING ERRCODE='22023'; END IF;
    quantity := (item->>'quantity')::numeric;
    IF quantity<=0 OR trunc(quantity)<>quantity OR quantity>9007199254740991 THEN
      RAISE EXCEPTION 'Component quantity must be a positive whole number' USING ERRCODE='22023';
    END IF;
    IF NOT presence @> jsonb_build_array(component) THEN presence := presence || jsonb_build_array(component); END IF;
  END LOOP;
  IF jsonb_array_length(counts)>0 THEN NEW.data := jsonb_set(NEW.data,'{unit_components}',presence); END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION alkhoyool_private.normalize_unit_component_quantities() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS alk_unit_component_quantities ON public.records;
CREATE TRIGGER alk_unit_component_quantities BEFORE INSERT OR UPDATE OF data,model_id ON public.records
FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.normalize_unit_component_quantities();

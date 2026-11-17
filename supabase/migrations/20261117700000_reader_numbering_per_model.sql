-- Projects & Inventory reader: unit numbering can restart for each model (نموذج) (owner, 17 Nov).
-- Only the allowed numbering resets change; the function keeps its checks, owner and grants.

CREATE OR REPLACE FUNCTION public.app_project_reader_rules_save(p_project uuid, p_rules jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE v_rules jsonb := '{}'::jsonb; v_key text;
BEGIN
  IF NOT app_private.has('inventory', 'inventory.reader_settings') THEN
    RAISE EXCEPTION 'permission_required: inventory.reader_settings' USING ERRCODE = 'WS403';
  END IF;
  IF jsonb_typeof(p_rules) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'rules must be an object' USING ERRCODE = '22023'; END IF;
  -- Only known settings are kept, each checked; anything else is dropped.
  FOREACH v_key IN ARRAY ARRAY['codeMatch', 'codePattern', 'numberingTemplate', 'numberingReset', 'numberingStart', 'bathroomKinds', 'taxRate'] LOOP
    IF p_rules ? v_key THEN v_rules := v_rules || jsonb_build_object(v_key, p_rules->v_key); END IF;
  END LOOP;
  IF v_rules ? 'codeMatch' AND (v_rules->>'codeMatch') NOT IN ('exact', 'ignore_letters_zeros', 'last_number', 'pattern') THEN RAISE EXCEPTION 'unknown code rule' USING ERRCODE = '22023'; END IF;
  IF v_rules ? 'numberingReset' AND (v_rules->>'numberingReset') NOT IN ('project', 'building', 'floor', 'model') THEN RAISE EXCEPTION 'unknown numbering reset' USING ERRCODE = '22023'; END IF;
  IF v_rules ? 'taxRate' AND (jsonb_typeof(v_rules->'taxRate') <> 'number' OR (v_rules->>'taxRate')::numeric NOT BETWEEN 0 AND 50) THEN RAISE EXCEPTION 'tax rate must be 0 to 50' USING ERRCODE = '22023'; END IF;
  IF v_rules ? 'numberingStart' AND (jsonb_typeof(v_rules->'numberingStart') <> 'number' OR (v_rules->>'numberingStart')::numeric NOT BETWEEN 0 AND 100000) THEN RAISE EXCEPTION 'numbering start must be 0 to 100000' USING ERRCODE = '22023'; END IF;
  IF v_rules ? 'bathroomKinds' AND (jsonb_typeof(v_rules->'bathroomKinds') <> 'array'
    OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_rules->'bathroomKinds') k WHERE k NOT IN ('full', 'guest', 'maid'))) THEN RAISE EXCEPTION 'unknown bathroom kind' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.app_project_reader_rules(project_id, rules, updated_at, updated_by)
  VALUES (p_project, v_rules, now(), app_private.app_user_id())
  ON CONFLICT (project_id) DO UPDATE SET rules = EXCLUDED.rules, updated_at = now(), updated_by = EXCLUDED.updated_by;
  RETURN v_rules;
END
$$;

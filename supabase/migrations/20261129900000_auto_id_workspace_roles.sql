-- Automatic record codes follow workspace roles, like the save itself (2026-11-29).
--
-- A new unit gets its code (units.unit_code, "U-…") from
-- public.record_assign_auto_id before record_save writes it. That function
-- still allowed only the legacy model permission in profiles.model_permissions
-- (public.wassell_user_has_action), which only System administrators have
-- since access moved to workspace roles and the profile editor was archived.
-- So an Inventory Editor or Inventory Manager could open the project reader
-- and record_save would allow the unit (app_private.record_allowed, through
-- app_model_grants: units → inventory projects.edit), but the code step was
-- refused first: "record_assign_auto_id: caller lacks create permission on
-- model …". Found by the live reader test on the test company, 29 Nov.
--
-- record_assign_auto_id: as before, plus anyone record_save would let create
-- a record of that model (app_private.record_allowed 'create'). Nobody loses
-- access: the legacy permission and the Sales rule still pass. The counter
-- and the self-heal below are unchanged.
BEGIN;

CREATE OR REPLACE FUNCTION public.record_assign_auto_id(p_model_id uuid, p_field_id uuid, p_scope_key text, p_start integer DEFAULT 1)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_value        int;
  v_field_name   text;
  v_max_existing bigint;
  v_model_name   text;
BEGIN
  SELECT m.name INTO v_model_name FROM public.models m WHERE m.id = p_model_id;

  -- Gate: the same 'create' access that gates the record itself, so a
  -- low-privilege user can't inflate counters for a model they can't create
  -- on. Passes on any of:
  --   * the workspace-role grant record_save checks (2026-11-29);
  --   * the legacy model permission (unchanged);
  --   * a Sales member numbering Sales records (2026-10-13; the record itself
  --     is still checked by app_sales_record_save).
  IF NOT (
       (v_model_name IS NOT NULL
        AND app_private.record_allowed('create', v_model_name, NULL, '{}'::jsonb, app_private.app_user_id()))
    OR public.wassell_user_has_action((SELECT auth.uid()), p_model_id, 'create')
    OR (v_model_name IN ('clients','followups','appointments','visits',
                'offer_prices','reservations','financing','ownership_transfer','phone_calls','chats')
        AND app_private.sales_actor() IS NOT NULL AND app_private.sales_member())
  ) THEN
    RAISE EXCEPTION 'record_assign_auto_id: caller lacks create permission on model %', p_model_id
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Atomic increment (unchanged): Postgres serializes the row-level op so two
  -- concurrent callers can never read the same value.
  INSERT INTO public.auto_id_counters (model_id, field_id, scope_key, current_value)
  VALUES (p_model_id, p_field_id, COALESCE(p_scope_key, ''), GREATEST(p_start, 1))
  ON CONFLICT (model_id, field_id, scope_key)
  DO UPDATE SET current_value = public.auto_id_counters.current_value + 1,
                updated_at    = now()
  RETURNING current_value INTO v_value;

  -- 2026-06-01 SELF-HEAL (unchanged): for the GLOBAL scope, never return a
  -- value at or below the highest numeric id already present in the model's
  -- records, so imported or pre-filled ids are never issued again.
  IF COALESCE(p_scope_key, '') IN ('', '__global__') THEN
    SELECT (f->>'name') INTO v_field_name
    FROM public.models m
    CROSS JOIN LATERAL jsonb_array_elements(m.schema->'sections') s
    CROSS JOIN LATERAL jsonb_array_elements(s->'fields') f
    WHERE m.id = p_model_id AND (f->>'id') = p_field_id::text
    LIMIT 1;

    IF v_field_name IS NOT NULL THEN
      SELECT MAX(NULLIF(regexp_replace(ur.data->>v_field_name, '\D', '', 'g'), '')::bigint)
        INTO v_max_existing
      FROM public.unified_records ur
      WHERE ur.model_id = p_model_id;

      IF v_max_existing IS NOT NULL AND v_max_existing >= v_value THEN
        v_value := (v_max_existing + 1)::int;
        UPDATE public.auto_id_counters
           SET current_value = v_value, updated_at = now()
         WHERE model_id = p_model_id
           AND field_id = p_field_id
           AND scope_key = COALESCE(p_scope_key, '');
      END IF;
    END IF;
  END IF;

  RETURN v_value;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_assign_auto_id(uuid, uuid, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_assign_auto_id(uuid, uuid, text, integer) TO authenticated;

COMMIT;

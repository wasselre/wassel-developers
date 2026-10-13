-- Sales staff can book appointments and add clients again (owner, 2026-10-13).
--
-- The app numbers a new appointment (appointments.app_id) and a new client
-- (clients.client_code) with public.record_assign_auto_id before saving it.
-- That function was closed to app users (EXECUTE only for service_role) and
-- only allowed the legacy Wassel model permission, which Sales members do
-- not have. Every appointment booked from a task since go-live was refused
-- before it reached the database — the last appointment is from the
-- 2026-10-08 import — while the booking form still said «تم إنشاء الموعد»,
-- so the task result («تم حجز موعد») was then refused with "Outcome evidence
-- belongs to another client" and the task stayed open.
--
-- record_assign_auto_id: as before, plus a Sales member may number records
-- of the Sales models (the record itself is still checked by
-- alk_sales_record_save). EXECUTE is granted to authenticated; the function
-- keeps its own checks. The booking and visit forms now report a save that
-- did not reach the database as not saved.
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
BEGIN
  -- M13 (unchanged): gate behind the same model-level 'create' permission
  -- that gates record creation, so a low-privilege user can't inflate
  -- counters for a model they can't create on.
  -- Alkhoyool Sales (2026-10-13): a Sales member may number the Sales records
  -- they can create (appointments.app_id, clients.client_code); the record
  -- itself is still checked by alk_sales_record_save.
  IF NOT public.wassell_user_has_action((SELECT auth.uid()), p_model_id, 'create')
     AND NOT (EXISTS (SELECT 1 FROM public.models m WHERE m.id = p_model_id AND m.name IN ('clients','followups','appointments','visits',
                'offer_prices','reservations','financing','ownership_transfer','phone_calls','chats'))
              AND alkhoyool_private.sales_actor() IS NOT NULL AND alkhoyool_private.sales_member()) THEN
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

  -- 2026-06-01 SELF-HEAL. The atomic counter only stops two SIMULTANEOUS
  -- saves from colliding with each other. It does NOT stop the counter from
  -- drifting BELOW ids already in use — which happens whenever a record is
  -- imported, duplicated, or saved with its auto_id pre-filled (those paths
  -- set the value directly and never call this RPC, so the counter never
  -- learns about them). When that gap exists the next "fresh" assignment
  -- re-issues an in-use id (root cause of the duplicate ع218 / م ش… incident).
  --
  -- Fix: for the GLOBAL scope, never return a value at or below the highest
  -- numeric id already present in the model's records. Scoped counters
  -- (auto_id_scope_field_id set) are skipped — re-deriving each row's scope
  -- key in SQL would mean duplicating the client-side slugify, and every
  -- auto_id field in the app today is global scope. Revisit if that changes.
  IF COALESCE(p_scope_key, '') IN ('', '__global__') THEN
    SELECT (f->>'name') INTO v_field_name
    FROM public.models m
    CROSS JOIN LATERAL jsonb_array_elements(m.schema->'sections') s
    CROSS JOIN LATERAL jsonb_array_elements(s->'fields') f
    WHERE m.id = p_model_id AND (f->>'id') = p_field_id::text
    LIMIT 1;

    IF v_field_name IS NOT NULL THEN
      -- Highest numeric id across BOTH storage shapes via the unified view.
      -- Non-numeric / empty values parse to NULL and are ignored. Runs as the
      -- definer so RLS can't hide rows and make us under-count the max.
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

GRANT EXECUTE ON FUNCTION public.record_assign_auto_id(uuid, uuid, text, integer) TO authenticated;

COMMIT;

-- Read-only Alkhoyool function definitions inspected 2026-10-06.
-- Fixture includes record_save, unit rollups and follow-up supersession only.
CREATE OR REPLACE FUNCTION alkhoyool_private.record_save(p_model_id uuid, p_id uuid, p_data jsonb, p_created_by uuid DEFAULT NULL::uuid, p_expected_version integer DEFAULT NULL::integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE v_model record; v_table text; v_existing_version int; v_user uuid; v_headers jsonb; v_claims jsonb; v_session text; v_block_mode text;
BEGIN
  IF NOT alkhoyool_private.is_foundation_administrator() THEN
    RAISE EXCEPTION 'Approved administrator access required' USING ERRCODE='42501';
  END IF;

  BEGIN v_claims := nullif(current_setting('request.jwt.claims', true),'')::jsonb; EXCEPTION WHEN others THEN v_claims := NULL; END;
  v_session := v_claims->>'session_id';
  IF v_session IS NOT NULL THEN
    SELECT s.mode INTO v_block_mode FROM public.session_save_blocks s WHERE s.session_id = v_session AND s.blocked_until > now();
    IF FOUND THEN
      IF v_block_mode = 'noop' THEN RETURN p_id; END IF;
      RAISE EXCEPTION 'conflict_storm_blocked: this session is rate-limited after repeated version conflicts'
        USING ERRCODE='WS429', HINT='reload the page to continue';
    END IF;
  END IF;
  v_block_mode := NULL;
  SELECT b.mode INTO v_block_mode FROM public.record_save_blocks b WHERE b.record_id = p_id AND b.blocked_until > now();
  IF FOUND THEN
    IF v_block_mode = 'noop' THEN RETURN p_id; END IF;
    IF v_block_mode IS DISTINCT FROM 'noop_stale' THEN
      RAISE EXCEPTION 'conflict_storm_blocked: saves to record % are temporarily blocked after a retry storm', p_id
        USING ERRCODE='WS409', HINT='reload the record; the block clears automatically';
    END IF;
  END IF;
  SELECT id, name, is_hardcoded INTO v_model FROM models WHERE id = p_model_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'model % not found', p_model_id; END IF;
  IF v_model.is_hardcoded THEN
    v_table := public.freeze_safe_ident(v_model.name);
    EXECUTE format('INSERT INTO public.%I (id) VALUES ($1) ON CONFLICT (id) DO NOTHING', v_table) USING p_id;
    PERFORM public.freeze_apply_row(p_model_id, p_id, p_data, p_created_by, p_expected_version);
  ELSE
    IF p_expected_version IS NOT NULL THEN
      SELECT version INTO v_existing_version FROM records WHERE id = p_id FOR UPDATE;
      IF FOUND AND v_existing_version <> p_expected_version THEN
        IF v_block_mode = 'noop_stale' THEN
          RETURN p_id;
        END IF;
        v_user := auth.uid();
        BEGIN v_headers := nullif(current_setting('request.headers', true),'')::jsonb; EXCEPTION WHEN others THEN v_headers := NULL; END;
        RAISE LOG 'record_save_conflict v2 record=% model=% user=% session=% role=% tab=% build=% expected=% current=% ip=% client=% referer=% path=% ua=%',
          p_id, p_model_id, v_user, v_session, v_claims->>'role', v_headers->>'x-wassel-tab', v_headers->>'x-wassel-build',
          p_expected_version, v_existing_version, coalesce(v_headers->>'x-forwarded-for',v_headers->>'x-real-ip',v_headers->>'cf-connecting-ip'),
          v_headers->>'x-client-info', v_headers->>'referer', current_setting('request.path', true), v_headers->>'user-agent';
        RAISE EXCEPTION 'version_mismatch: record was edited by another user (loaded v%, current v%) [record=% model=% user=% session=% role=%]',
          p_expected_version, v_existing_version, p_id, p_model_id, v_user, v_session, v_claims->>'role'
          USING ERRCODE='WS409', HINT='reload the record to see latest changes';
      END IF;
    END IF;
    INSERT INTO records (id, model_id, data, created_by_user_id) VALUES (p_id, p_model_id, p_data, p_created_by)
    ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data,
      created_by_user_id = COALESCE(records.created_by_user_id, EXCLUDED.created_by_user_id), updated_at = now();
  END IF;
  RETURN p_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public._rollup_project_id_of(d jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN d IS NULL THEN NULL
    WHEN jsonb_typeof(d->'project_id') = 'array' THEN nullif(d->'project_id'->>0, '')
    ELSE nullif(d->>'project_id', '')
  END;
$function$;

CREATE OR REPLACE FUNCTION public._rollups_all_projects_model_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
  SELECT id FROM public.models WHERE name = 'all_projects' LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public._rollups_units_model_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
  SELECT id FROM public.models WHERE name = 'units' LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public._touch_project(p_pid text, p_proj uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE v_uuid uuid;
BEGIN
  BEGIN v_uuid := p_pid::uuid; EXCEPTION WHEN others THEN RETURN; END;
  UPDATE public.records SET data = data WHERE id = v_uuid AND model_id = p_proj;
END;
$function$;

CREATE OR REPLACE FUNCTION public.recalc_project_rollups_data(p_project_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_units uuid := public._rollups_units_model_id();
  v_proj  uuid := public._rollups_all_projects_model_id();
  v_pid   text := p_project_id::text;
  a       record;
  v_schema jsonb;
  f       jsonb;
  v_patch jsonb := '{}'::jsonb;
  v_ut_field jsonb;
  v_ut_slug  text;
  v_ut_opts  jsonb;
  v_ut_types jsonb;
BEGIN
  IF v_units IS NULL OR v_proj IS NULL THEN
    RETURN '{}'::jsonb;
  END IF;

  SELECT
    count(*)                                                                              AS n,
    count(*) FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available'))  AS n_avail,
    count(*) FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','sold'))        AS n_sold,
    count(*) FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','reserved'))    AS n_res,
    min(public.try_numeric(u.data->>'total_price'))                                        AS price_min,
    max(public.try_numeric(u.data->>'total_price'))                                        AS price_max,
    min(public.try_numeric(u.data->>'unit_area'))                                          AS area_min,
    max(public.try_numeric(u.data->>'unit_area'))                                          AS area_max,
    min(public.try_numeric(u.data->>'total_price'))
      FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available'))          AS avail_price_min,
    max(public.try_numeric(u.data->>'total_price'))
      FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available'))          AS avail_price_max,
    min(public.try_numeric(u.data->>'unit_area'))
      FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available'))          AS avail_area_min,
    max(public.try_numeric(u.data->>'unit_area'))
      FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available'))          AS avail_area_max,
    min(public.try_numeric(u.data->>'source_price'))
      FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available'))          AS avail_native_price_min,
    max(public.try_numeric(u.data->>'source_price'))
      FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available'))          AS avail_native_price_max,
    min(public.try_numeric(u.data->>'bedrooms'))                                           AS bed_min,
    max(public.try_numeric(u.data->>'bedrooms'))                                           AS bed_max,
    min(public.try_numeric(u.data->>'bathrooms'))                                          AS bath_min,
    max(public.try_numeric(u.data->>'bathrooms'))                                          AS bath_max,
    min(public.try_numeric(u.data->>'total_price') / nullif(public.try_numeric(u.data->>'unit_area'), 0))
      FILTER (WHERE public.try_numeric(u.data->>'unit_area') > 0
                AND public.try_numeric(u.data->>'total_price') IS NOT NULL)                AS ppm_min,
    max(public.try_numeric(u.data->>'total_price') / nullif(public.try_numeric(u.data->>'unit_area'), 0))
      FILTER (WHERE public.try_numeric(u.data->>'unit_area') > 0
                AND public.try_numeric(u.data->>'total_price') IS NOT NULL)                AS ppm_max,
    avg(public.try_numeric(u.data->>'total_price') / nullif(public.try_numeric(u.data->>'unit_area'), 0))
      FILTER (WHERE public.try_numeric(u.data->>'unit_area') > 0
                AND public.try_numeric(u.data->>'total_price') IS NOT NULL)                AS ppm_avg
  INTO a
  FROM public.records u
  WHERE u.model_id = v_units
    AND (
      u.data->>'project_id' = v_pid
      OR (jsonb_typeof(u.data->'project_id') = 'array' AND u.data->'project_id' ? v_pid)
    );

  SELECT schema INTO v_schema FROM public.models WHERE id = v_proj;

  FOR f IN
    SELECT fld
    FROM jsonb_array_elements(v_schema->'sections') sec,
         jsonb_array_elements(sec->'fields') fld
    WHERE (fld->>'is_rollup')::boolean IS TRUE
       OR (fld->>'is_computed')::boolean IS TRUE
  LOOP
    v_patch := v_patch || jsonb_build_object(
      f->>'name',
      CASE COALESCE(f->>'rollup_kind', f->>'computed_kind')
        WHEN 'units_count'                   THEN to_jsonb(COALESCE(a.n, 0))
        WHEN 'units_available_count'         THEN to_jsonb(COALESCE(a.n_avail, 0))
        WHEN 'units_sold_count'              THEN to_jsonb(COALESCE(a.n_sold, 0))
        WHEN 'units_reserved_count'          THEN to_jsonb(COALESCE(a.n_res, 0))
        WHEN 'price_range'                   THEN public._rollup_range(a.price_min, a.price_max)
        WHEN 'area_range'                    THEN public._rollup_range(a.area_min, a.area_max)
        WHEN 'available_price_range'         THEN public._rollup_range(a.avail_price_min, a.avail_price_max)
        WHEN 'available_area_range'          THEN public._rollup_range(a.avail_area_min, a.avail_area_max)
        WHEN 'available_native_price_range'  THEN public._rollup_range(a.avail_native_price_min, a.avail_native_price_max)
        WHEN 'bedroom_range'                 THEN public._rollup_range(a.bed_min, a.bed_max)
        WHEN 'bathroom_range'                THEN public._rollup_range(a.bath_min, a.bath_max)
        WHEN 'min_price_per_meter'           THEN CASE WHEN a.ppm_min IS NULL THEN 'null'::jsonb ELSE to_jsonb(round(a.ppm_min, 4)) END
        WHEN 'max_price_per_meter'           THEN CASE WHEN a.ppm_max IS NULL THEN 'null'::jsonb ELSE to_jsonb(round(a.ppm_max, 4)) END
        WHEN 'avg_price_per_meter'           THEN CASE WHEN a.ppm_avg IS NULL THEN 'null'::jsonb ELSE to_jsonb(round(a.ppm_avg, 4)) END
        ELSE 'null'::jsonb
      END
    );
  END LOOP;

  IF COALESCE(a.n, 0) > 0 THEN
    SELECT fld INTO v_ut_field
    FROM jsonb_array_elements(v_schema->'sections') sec,
         jsonb_array_elements(sec->'fields') fld
    WHERE (fld->>'auto_from_units')::boolean IS TRUE
    LIMIT 1;

    IF v_ut_field IS NOT NULL THEN
      v_ut_slug := v_ut_field->>'name';
      v_ut_opts := COALESCE(v_ut_field->'options', '[]'::jsonb);

      SELECT COALESCE(jsonb_agg(mapped ORDER BY mapped), '[]'::jsonb)
      INTO v_ut_types
      FROM (
        SELECT DISTINCT COALESCE(
          (SELECT o->>'value'
             FROM jsonb_array_elements(v_ut_opts) o
            WHERE lower(btrim(o->>'value'))    = lower(dr.raw)
               OR lower(btrim(o->>'label_en')) = lower(dr.raw)
               OR lower(btrim(o->>'label_ar')) = lower(dr.raw)
            LIMIT 1),
          dr.raw
        ) AS mapped
        FROM (
          SELECT DISTINCT btrim(u.data->>'unit_type') AS raw
          FROM public.records u
          WHERE u.model_id = v_units
            AND (
              u.data->>'project_id' = v_pid
              OR (jsonb_typeof(u.data->'project_id') = 'array' AND u.data->'project_id' ? v_pid)
            )
            AND btrim(COALESCE(u.data->>'unit_type', '')) <> ''
        ) dr
      ) m;

      v_patch := v_patch || jsonb_build_object(v_ut_slug, v_ut_types);
    END IF;
  END IF;

  RETURN v_patch;
END;
$function$;

CREATE OR REPLACE FUNCTION public.reconcile_superseded_followups(p_client_id uuid, p_event_type text, p_event_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_model_id uuid;
  v_types    text[];
  v_all      boolean := false;
  v_count    integer;
BEGIN
  IF p_client_id IS NULL THEN RETURN 0; END IF;
  SELECT id INTO v_model_id FROM models WHERE name = 'followups' LIMIT 1;
  IF v_model_id IS NULL THEN RETURN 0; END IF;

  CASE p_event_type
    WHEN 'appointment_created' THEN
      v_types := ARRAY['appointment_booking_call','whatsapp_follow_up','no_show_recovery_call'];
    WHEN 'visit_created' THEN
      v_types := ARRAY['appointment_booking_call','whatsapp_follow_up','no_show_recovery_call',
                       'appointment_confirmation_call','same_day_appointment_confirmation'];
    WHEN 'offer_created' THEN
      v_types := ARRAY['appointment_booking_call','whatsapp_follow_up','no_show_recovery_call',
                       'appointment_confirmation_call','same_day_appointment_confirmation',
                       'follow_up_call_after_visit'];
    WHEN 'reservation_created' THEN
      v_types := ARRAY['appointment_booking_call','whatsapp_follow_up','no_show_recovery_call',
                       'appointment_confirmation_call','same_day_appointment_confirmation',
                       'follow_up_call_after_visit','offer_follow_up'];
    WHEN 'financing_advanced' THEN
      v_types := ARRAY['appointment_booking_call','whatsapp_follow_up','no_show_recovery_call',
                       'appointment_confirmation_call','same_day_appointment_confirmation',
                       'follow_up_call_after_visit','offer_follow_up','reservation_payment_follow_up'];
    WHEN 'transfer_started' THEN
      v_types := ARRAY['appointment_booking_call','whatsapp_follow_up','no_show_recovery_call',
                       'appointment_confirmation_call','same_day_appointment_confirmation',
                       'follow_up_call_after_visit','offer_follow_up','reservation_payment_follow_up',
                       'financing_follow_up'];
    WHEN 'transfer_completed' THEN v_all := true;
    WHEN 'client_closed_won'  THEN v_all := true;
    WHEN 'client_lost'        THEN v_all := true;
    ELSE
      RETURN 0;
  END CASE;

  UPDATE records r
  SET data = (r.data - 'whatsapp_state')
    || jsonb_build_object(
         'followup_status',          'cancelled',
         'cancel_reason',            'superseded_by_' || p_event_type,
         'cancelled_at',             to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
         'cancelled_by_event_type',  p_event_type,
         'cancelled_by_event_id',    COALESCE(p_event_id::text, ''),
         'cancelled_by_system',      true)
  WHERE r.model_id = v_model_id
    AND r.data->>'client_id' = p_client_id::text
    AND COALESCE(NULLIF(r.data->>'followup_status', ''), 'open') IN ('open','in_progress')
    AND (
      v_all
      OR (jsonb_typeof(r.data->'followup_type') = 'array'  AND r.data->'followup_type' ?| v_types)
      OR (jsonb_typeof(r.data->'followup_type') = 'string' AND (r.data->>'followup_type') = ANY(v_types))
    );

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION public.records_block_frozen_writes()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_frozen boolean;
  v_name   text;
BEGIN
  SELECT is_hardcoded, name INTO v_frozen, v_name FROM models WHERE id = NEW.model_id;
  IF v_frozen THEN
    RAISE EXCEPTION 'model "%" is frozen — write via record_save() RPC, not records table directly', v_name
      USING HINT = 'Frozen models live in their own table. The dispatcher RPC handles routing.';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER records_block_frozen_writes BEFORE INSERT OR UPDATE ON public.records FOR EACH ROW EXECUTE FUNCTION records_block_frozen_writes();
CREATE OR REPLACE FUNCTION public.records_bump_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
  IF OLD.version = NEW.version THEN
    NEW.version := OLD.version + 1;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER records_bump_version_trigger BEFORE UPDATE ON public.records FOR EACH ROW EXECUTE FUNCTION records_bump_version();
CREATE OR REPLACE FUNCTION public.tg_records_fill_project_rollups()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
  IF NEW.model_id = public._rollups_all_projects_model_id() THEN
    NEW.data := COALESCE(NEW.data, '{}'::jsonb)
             || public.recalc_project_rollups_data(NEW.id)
             || public.recalc_project_payment_plans_data(NEW.id);
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER records_fill_project_rollups BEFORE INSERT OR UPDATE ON public.records FOR EACH ROW EXECUTE FUNCTION tg_records_fill_project_rollups();
CREATE OR REPLACE FUNCTION public.tg_records_supersede_followups()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_name    text;
  v_event   text;
  v_client  uuid;
  v_terminal text[] := ARRAY['مغلق ناجح','خاسر','غير مؤهل','يريد إيجار','طلب غير مجاب'];
BEGIN
  SELECT name INTO v_name FROM models WHERE id = NEW.model_id;
  IF v_name IS NULL THEN RETURN NEW; END IF;

  IF v_name = 'appointments' THEN
    IF TG_OP <> 'INSERT' THEN RETURN NEW; END IF;
    v_event := 'appointment_created';
    v_client := NULLIF(NEW.data->>'client_id','')::uuid;

  ELSIF v_name = 'visits' THEN
    IF TG_OP <> 'INSERT' THEN RETURN NEW; END IF;
    v_event := 'visit_created';
    v_client := NULLIF(NEW.data->>'client_id','')::uuid;

  ELSIF v_name = 'offer_prices' THEN
    IF TG_OP <> 'INSERT' THEN RETURN NEW; END IF;
    v_event := 'offer_created';
    v_client := NULLIF(NEW.data->>'client_id','')::uuid;

  ELSIF v_name = 'reservations' THEN
    IF TG_OP <> 'INSERT' THEN RETURN NEW; END IF;
    v_event := 'reservation_created';
    v_client := NULLIF(NEW.data->>'client_id','')::uuid;

  ELSIF v_name = 'financing' THEN
    IF TG_OP = 'INSERT' THEN
      NULL;
    ELSIF TG_OP = 'UPDATE' AND (OLD.data->>'financing_status') IS DISTINCT FROM (NEW.data->>'financing_status') THEN
      NULL;
    ELSE
      RETURN NEW;
    END IF;
    IF NEW.data->>'financing_status' = 'completed' THEN
      v_event := 'transfer_started';
    ELSE
      v_event := 'financing_advanced';
    END IF;
    v_client := NULLIF(NEW.data->>'client_id','')::uuid;

  ELSIF v_name = 'ownership_transfer' THEN
    IF TG_OP = 'INSERT' THEN
      v_event := 'transfer_started';
      v_client := NULLIF(NEW.data->>'client_id','')::uuid;
    ELSIF TG_OP = 'UPDATE'
          AND (OLD.data->>'transfer_status') IS DISTINCT FROM (NEW.data->>'transfer_status')
          AND NEW.data->>'transfer_status' = 'completed' THEN
      v_event := 'transfer_completed';
      v_client := NULLIF(NEW.data->>'client_id','')::uuid;
    ELSE
      RETURN NEW;
    END IF;

  ELSIF v_name = 'clients' THEN
    IF TG_OP = 'UPDATE'
       AND (NEW.data->>'client_stage') = ANY(v_terminal)
       AND (OLD.data->>'client_stage') IS DISTINCT FROM (NEW.data->>'client_stage') THEN
      v_event := CASE WHEN NEW.data->>'client_stage' = 'مغلق ناجح' THEN 'client_closed_won' ELSE 'client_lost' END;
      v_client := NEW.id;
    ELSE
      RETURN NEW;
    END IF;

  ELSE
    RETURN NEW;
  END IF;

  IF v_client IS NOT NULL THEN
    PERFORM public.reconcile_superseded_followups(v_client, v_event, NEW.id);
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER records_supersede_followups AFTER INSERT OR UPDATE ON public.records FOR EACH ROW EXECUTE FUNCTION tg_records_supersede_followups();
CREATE OR REPLACE FUNCTION public.tg_records_touch_project_on_unit_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_units uuid := public._rollups_units_model_id();
  v_proj  uuid := public._rollups_all_projects_model_id();
  v_old   text;
  v_new   text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.model_id <> v_units THEN RETURN OLD; END IF;
    v_old := public._rollup_project_id_of(OLD.data);
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.model_id <> v_units THEN RETURN NEW; END IF;
    v_new := public._rollup_project_id_of(NEW.data);
  ELSE
    IF NEW.model_id <> v_units THEN RETURN NEW; END IF;
    v_old := public._rollup_project_id_of(OLD.data);
    v_new := public._rollup_project_id_of(NEW.data);
  END IF;

  IF v_new IS NOT NULL THEN
    PERFORM public._touch_project(v_new, v_proj);
  END IF;
  IF v_old IS NOT NULL AND v_old IS DISTINCT FROM v_new THEN
    PERFORM public._touch_project(v_old, v_proj);
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;

CREATE TRIGGER records_touch_project_on_unit_change AFTER INSERT OR DELETE OR UPDATE ON public.records FOR EACH ROW EXECUTE FUNCTION tg_records_touch_project_on_unit_change();

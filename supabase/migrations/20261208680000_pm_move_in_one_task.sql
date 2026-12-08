-- Move-in in one task, «استلام الوحدة» (owner standard, 6 Dec 2026: "in one pop-up, you go through the full operation";
-- coordinator, 8 Dec 2026, after move-out). Two browser functions:
--   app_pm_move_in_options (read)  the lease's move-in state, the move-in checklist, what is still unpaid (read only, for
--                                  someone who may see the lease's rent) and the steps this person may do
--   app_pm_move_in                 one transaction that runs the existing actions in order:
--     start the lease (app_pm_leasing_action 'activate', pm.leases.approve; needs the Ejar number)
--     → move-in inspection start, photos, results and readings, completion (app_pm_inspection_action, pm.inspections.manage)
--     → keys to the tenant (app_pm_leasing_action 'move_in', pm.leasing.manage)
-- Every step keeps its own permission check and state errors, a failure part way leaves nothing half done, steps already done
-- are skipped, and the save stops without error at the first step whose part is absent, so offices that split the work each
-- save their own part (as move-out, BW-MO-3). The same request_key returns the first result. No money moves here: what is
-- still unpaid is shown with a way to Collections. One column is added (app_pm_leases.continued_by, a renewal's earlier lease)
-- and no permission: the access is the same as the actions it runs. Backward compatible: the existing actions and screens are unchanged.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- The lease that continued this one's stay: the same tenant moved in under it without leaving (a renewal). Such a lease owes no
-- move-out inspection (BW-MI-7).
ALTER TABLE public.app_pm_leases ADD COLUMN IF NOT EXISTS continued_by uuid REFERENCES public.app_pm_leases(id) ON DELETE SET NULL;

-- ---------------------------------------------------------------- who is in the unit
-- Whether lease z is one the new lease p_lease continues: the same tenant, and z has ended or its term ends before the new one
-- starts (a renewal, BW-MI-1 / RV-MI-1). Nothing ends a lease when its term runs out, so a renewal often meets the earlier
-- lease still active; it is a renewal all the same.
CREATE FUNCTION app_private.pm_move_in_same_stay(z public.app_pm_leases, p_lease uuid, p_tenant uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT p_tenant IS NOT NULL AND app_private.pm_tenant_of(z.id) = p_tenant
     AND (z.status IN ('ended', 'terminated')
          OR (z.status IN ('approved', 'active') AND z.ends_on IS NOT NULL
              AND z.ends_on < (SELECT n.starts_on FROM public.app_pm_leases n WHERE n.id = p_lease))) $$;

-- The other lease on the unit whose tenant is still in and who blocks a new move-in: any lease moved in and not moved out,
-- except one of the same tenant that the new lease continues (above).
CREATE FUNCTION app_private.pm_move_in_blocker(p_unit uuid, p_lease uuid) RETURNS public.app_pm_leases
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_pm_leases; tenant uuid := app_private.pm_tenant_of(p_lease);
BEGIN
  SELECT z.* INTO o FROM public.app_pm_leases z WHERE z.pm_unit_id = p_unit AND z.id <> p_lease
     AND z.moved_in_at IS NOT NULL AND z.moved_out_at IS NULL
     AND NOT app_private.pm_move_in_same_stay(z, p_lease, tenant)
   ORDER BY z.moved_in_at LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN o;
END $$;

-- The same tenant's lease on the unit, still in, that a new lease continues (NULL when none); the latest when there are several.
CREATE FUNCTION app_private.pm_move_in_continues(p_unit uuid, p_lease uuid) RETURNS public.app_pm_leases
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_pm_leases; tenant uuid := app_private.pm_tenant_of(p_lease);
BEGIN
  IF tenant IS NULL THEN RETURN NULL; END IF;
  SELECT z.* INTO o FROM public.app_pm_leases z WHERE z.pm_unit_id = p_unit AND z.id <> p_lease
     AND z.moved_in_at IS NOT NULL AND z.moved_out_at IS NULL AND app_private.pm_move_in_same_stay(z, p_lease, tenant)
   ORDER BY z.moved_in_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN o;
END $$;

-- The blocking lease as the browser sees it: its number and tenant, and its id only for someone who may open it.
CREATE FUNCTION app_private.pm_move_in_blocker_json(o public.app_pm_leases) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF o.id IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', CASE WHEN app_private.pm_lease_visible(o) THEN o.id END, 'number', o.number, 'status', o.status,
    'tenant', (SELECT app_private.pm_party_name(p) FROM public.app_pm_parties p WHERE p.id = app_private.pm_tenant_of(o.id)));
END $$;

-- ---------------------------------------------------------------- read
CREATE FUNCTION public.app_pm_move_in_options(p_lease uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); l public.app_pm_leases; v public.app_pm_lease_versions; i public.app_pm_inspections;
  t public.app_pm_inspection_templates; money_on boolean; money jsonb; blocker public.app_pm_leases; continues public.app_pm_leases;
BEGIN
  PERFORM app_private.pm_require('pm.leasing.view');
  SELECT * INTO l FROM public.app_pm_leases WHERE id = p_lease AND workspace_id = ws;
  IF l.id IS NULL OR NOT app_private.pm_lease_visible(l) THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO v FROM public.app_pm_lease_versions WHERE id = l.current_version_id;
  SELECT * INTO i FROM public.app_pm_inspections WHERE lease_id = l.id AND kind = 'move_in' AND status IN ('open', 'completed')
   ORDER BY (status = 'completed') DESC, started_at DESC LIMIT 1;
  IF i.id IS NULL THEN SELECT * INTO t FROM public.app_pm_inspection_templates WHERE workspace_id = ws AND kind = 'move_in' AND status = 'active'; END IF;
  blocker := app_private.pm_move_in_blocker(l.pm_unit_id, l.id);
  continues := app_private.pm_move_in_continues(l.pm_unit_id, l.id);
  -- The same switch as app_private.pm_money_on, read without raising; amounts only for someone who may see this lease's rent.
  money_on := coalesce((app_private.pm_settings()->>'rent_enabled')::boolean, false);
  IF money_on AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id) THEN
    money := jsonb_build_object(
      'due_now', coalesce((SELECT sum(d.amount - d.allocated) FROM public.app_pm_dues d WHERE d.lease_id = l.id AND d.cancelled_at IS NULL
        AND d.kind <> 'deposit' AND d.due_on <= app_private.pm_today()), 0),
      'deposit_unpaid', coalesce((SELECT sum(d.amount - d.allocated) FROM public.app_pm_dues d WHERE d.lease_id = l.id AND d.cancelled_at IS NULL
        AND d.kind = 'deposit'), 0),
      'has_schedule', EXISTS (SELECT 1 FROM public.app_pm_dues d WHERE d.lease_id = l.id AND d.cancelled_at IS NULL));
  END IF;
  RETURN jsonb_build_object(
    'lease', jsonb_build_object('id', l.id, 'number', l.number, 'status', l.status, 'pm_unit_id', l.pm_unit_id,
      'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = l.pm_unit_id),
      'starts_on', v.starts_on, 'ends_on', v.ends_on, 'ejar_number', l.ejar_number,
      'too_early', v.starts_on > app_private.pm_today() + 30, 'receivable_from', v.starts_on - 30,
      'moved_in_at', l.moved_in_at, 'unit_occupied', blocker.id IS NOT NULL,
      -- The lease whose tenant is still in (BW-MI-3), and the same tenant's lease this one continues (a renewal).
      'occupied_by', app_private.pm_move_in_blocker_json(blocker),
      'continues', CASE WHEN continues.id IS NULL THEN NULL ELSE jsonb_build_object('number', continues.number) END),
    'inspection', CASE WHEN i.id IS NULL THEN NULL ELSE jsonb_build_object('id', i.id, 'status', i.status, 'items', i.items, 'results', i.results,
      'keys_count', i.keys_count, 'notes', i.notes,
      'photos', (SELECT coalesce(jsonb_agg(jsonb_build_object('file_id', x.file_id, 'item_key', x.item_key) ORDER BY x.added_at), '[]'::jsonb)
        FROM public.app_pm_files x WHERE x.entity = 'inspection' AND x.entity_id = i.id AND x.removed_at IS NULL)) END,
    'items', CASE WHEN i.id IS NOT NULL THEN i.items ELSE t.items END,
    'template_missing', i.id IS NULL AND t.id IS NULL,
    'money', jsonb_build_object('money_on', money_on) || coalesce(money, '{}'::jsonb),
    'can', jsonb_build_object('start', app_private.pm_holds('pm.leases.approve'), 'inspect', app_private.pm_holds('pm.inspections.manage'),
      'keys', app_private.pm_holds('pm.leasing.manage'), 'collect', money IS NOT NULL AND app_private.pm_holds('pm.rent.record')));
END $$;

-- The task's result, recorded once under its key: what was done and the step it stopped at (NULL when all are done).
CREATE FUNCTION app_private.pm_move_in_done(p_lease uuid, p_key text, p_next text, p_inspection uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE out_ jsonb;
BEGIN
  SELECT jsonb_build_object('ok', true, 'lease_id', z.id, 'status', z.status, 'moved_in_at', z.moved_in_at,
      'inspection_id', coalesce(p_inspection, (SELECT i.id FROM public.app_pm_inspections i WHERE i.lease_id = z.id AND i.kind = 'move_in'
        AND i.status IN ('open', 'completed') ORDER BY (i.status = 'completed') DESC, i.started_at DESC LIMIT 1)),
      'next', p_next)
    INTO out_ FROM public.app_pm_leases z WHERE z.id = p_lease;
  -- A save that stopped before the keys says so in the history (RV-MI-2); its key still makes a repeat safe.
  PERFORM app_private.pm_log('lease', p_lease, CASE WHEN p_next IS NULL THEN 'move_in_task' ELSE 'move_in_task_part' END,
    (SELECT pm_unit_id FROM public.app_pm_leases WHERE id = p_lease), out_, NULL, 'app', p_key);
  RETURN out_ || jsonb_build_object('repeated', false);
END $$;

-- ---------------------------------------------------------------- the task
-- p_payload: lease_id, request_key, and the steps still to do:
--   start       {}                                                    while the lease is approved (its Ejar number typed)
--   inspection  {results: {item: {condition, note, reading}}, photos: [{item_key, file_id}], notes, keys_count}
--                                                                     while the move-in inspection is not completed
--   keys        {handed: true}                                        while the move-in is not recorded (count: older payloads)
CREATE FUNCTION public.app_pm_move_in(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); key_ text := app_private.pm_text(p->>'request_key', 80);
  l public.app_pm_leases; i public.app_pm_inspections; done jsonb; ins jsonb := p->'inspection'; x jsonb; rid uuid; blocker public.app_pm_leases;
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF key_ IS NULL THEN RAISE EXCEPTION 'request_key: The save has no key; open the task again' USING ERRCODE = 'WS422'; END IF;
  PERFORM app_private.pm_require('pm.leasing.view');
  SELECT * INTO l FROM public.app_pm_leases WHERE id = app_private.lz_uuid(p->>'lease_id') AND workspace_id = app_private.pm_ws() FOR UPDATE;
  IF l.id IS NULL OR NOT app_private.pm_lease_visible(l) THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT z.details INTO done FROM public.app_pm_log z
   WHERE z.entity = 'lease' AND z.entity_id = l.id AND z.action IN ('move_in_task', 'move_in_task_part') AND z.request_id = key_ ORDER BY z.id LIMIT 1;
  IF done IS NOT NULL THEN RETURN done || jsonb_build_object('repeated', true); END IF;
  IF jsonb_typeof(coalesce(ins, 'null'::jsonb)) NOT IN ('object', 'null') OR jsonb_typeof(coalesce(p->'start', 'null'::jsonb)) NOT IN ('object', 'null')
     OR jsonb_typeof(coalesce(p->'keys', 'null'::jsonb)) NOT IN ('object', 'null') THEN
    RAISE EXCEPTION 'move_in_fields: Unknown move-in step' USING ERRCODE = 'WS422';
  END IF;
  IF l.moved_in_at IS NOT NULL THEN RAISE EXCEPTION 'move_in_done: The move-in was already recorded' USING ERRCODE = 'WS409'; END IF;
  IF l.status NOT IN ('approved', 'active') THEN RAISE EXCEPTION 'lease_state: Approve the lease first' USING ERRCODE = 'WS409'; END IF;

  -- 1. The lease starts (pm.leases.approve): the Ejar number is typed and it starts within 30 days.
  IF l.status = 'approved' THEN
    IF p->'start' IS NULL THEN RETURN app_private.pm_move_in_done(l.id, key_, 'start', NULL); END IF;
    PERFORM public.app_pm_leasing_action('activate', jsonb_build_object('lease_id', l.id));
  END IF;

  -- While another tenant is still in, the new tenant's starting condition is not recorded and no keys go (BW-MI-4); starting
  -- the lease may go ahead.
  IF ins IS NOT NULL OR p->'keys' IS NOT NULL THEN
    blocker := app_private.pm_move_in_blocker(l.pm_unit_id, l.id);
    IF blocker.id IS NOT NULL THEN
      RAISE EXCEPTION 'unit_occupied: The tenant of lease % is still in this unit; record that move-out first', blocker.number USING ERRCODE = 'WS409';
    END IF;
  END IF;

  -- 2. The move-in inspection, unless one is already completed (pm.inspections.manage).
  SELECT * INTO i FROM public.app_pm_inspections WHERE lease_id = l.id AND kind = 'move_in' AND status IN ('open', 'completed')
   ORDER BY (status = 'completed') DESC, started_at DESC LIMIT 1;
  IF i.id IS NULL OR i.status = 'open' THEN
    IF ins IS NULL THEN RETURN app_private.pm_move_in_done(l.id, key_, 'inspection', i.id); END IF;
    IF i.id IS NULL THEN
      -- Started in its own statement, so the read after it sees the new row.
      rid := (public.app_pm_inspection_action('start', jsonb_build_object('pm_unit_id', l.pm_unit_id, 'kind', 'move_in', 'lease_id', l.id))->>'id')::uuid;
      SELECT * INTO i FROM public.app_pm_inspections WHERE id = rid;
    END IF;
    FOR x IN SELECT v FROM jsonb_array_elements(coalesce(ins->'photos', '[]'::jsonb)) v LOOP
      PERFORM public.app_pm_inspection_action('photo_link', jsonb_build_object('id', i.id, 'item_key', x->>'item_key', 'file_id', x->>'file_id'));
    END LOOP;
    PERFORM public.app_pm_inspection_action('save', jsonb_strip_nulls(jsonb_build_object('id', i.id, 'results', coalesce(ins->'results', '{}'::jsonb),
      'keys_count', coalesce(ins->>'keys_count', p->'keys'->>'count'), 'notes', ins->>'notes')));
    PERFORM public.app_pm_inspection_action('complete', jsonb_build_object('id', i.id));
  END IF;

  -- 3. The keys go to the tenant: the unit is occupied (pm.leasing.manage).
  IF jsonb_typeof(p->'keys') IS DISTINCT FROM 'object' OR NOT coalesce((p->'keys'->>'handed')::boolean, false) THEN
    RETURN app_private.pm_move_in_done(l.id, key_, 'keys', i.id);
  END IF;
  PERFORM public.app_pm_leasing_action('move_in', jsonb_build_object('lease_id', l.id));

  RETURN app_private.pm_move_in_done(l.id, key_, NULL, i.id);
END $$;

-- A move-in is recorded only while no other lease on the unit has its tenant in, whatever path records it: the single «record
-- the move-in» step, this task, or an import. Intended for imports too (coordinator, 8 Dec 2026): an import cannot put two
-- tenants in one unit. The import's apply step marks a running lease moved in with an UPDATE, so an import row whose unit still
-- has another tenant in (an older lease whose move-out was never recorded; overlapping dates are already refused as
-- lease_overlap) stops the import with this message naming that lease, and the office records that move-out first. An
-- imported past lease (moved out in the same row) is not blocked. The INSERT trigger covers any future path that inserts a
-- lease already moved in.
CREATE FUNCTION app_private.pm_lease_move_in_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o public.app_pm_leases := app_private.pm_move_in_blocker(NEW.pm_unit_id, NEW.id);
BEGIN
  IF o.id IS NOT NULL THEN
    RAISE EXCEPTION 'unit_occupied: The tenant of lease % is still in this unit; record that move-out first', o.number USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;
-- A renewal: the same tenant stays, so every earlier lease of theirs still in on the unit has its stay end when the new one's
-- begins, by the system and said so in its history, and is marked continued_by the new lease. No keys move, no move-out
-- inspection is owed for the stay (BW-MI-7), and the unit stays occupied (BW-MI-1 / RV-MI-1). An earlier lease still active
-- whose term is over is ended on its last day, as the office would have done; one whose term is still running keeps running
-- to its end.
CREATE FUNCTION app_private.pm_lease_move_in_continue() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_pm_leases; tenant uuid := app_private.pm_tenant_of(NEW.id); ended boolean;
BEGIN
  FOR o IN SELECT z.* FROM public.app_pm_leases z WHERE z.pm_unit_id = NEW.pm_unit_id AND z.id <> NEW.id
      AND z.moved_in_at IS NOT NULL AND z.moved_out_at IS NULL AND app_private.pm_move_in_same_stay(z, NEW.id, tenant)
      ORDER BY z.moved_in_at FOR UPDATE LOOP
    ended := o.status = 'active' AND o.ends_on < app_private.pm_today();
    UPDATE public.app_pm_leases SET moved_out_at = NEW.moved_in_at, keys_returned = false, continued_by = NEW.id,
      status = CASE WHEN ended THEN 'ended' ELSE status END, ended_on = CASE WHEN ended THEN o.ends_on ELSE ended_on END,
      end_reason = CASE WHEN ended THEN 'Renewed by lease ' || NEW.number ELSE end_reason END,
      ended_by = CASE WHEN ended THEN app_private.pm_actor() ELSE ended_by END,
      version = version + 1, updated_at = now() WHERE id = o.id;
    IF ended THEN
      PERFORM app_private.pm_log('lease', o.id, 'lease_ended', o.pm_unit_id, jsonb_build_object('renewal_lease_id', NEW.id), 'Renewed by lease ' || NEW.number, 'system');
    END IF;
    PERFORM app_private.pm_log('lease', o.id, 'continued_by_renewal', o.pm_unit_id,
      jsonb_build_object('renewal_lease_id', NEW.id, 'renewal_number', NEW.number), 'The same tenant continues under a new lease', 'system');
  END LOOP;
  RETURN NULL;
END $$;
CREATE TRIGGER app_pm_leases_move_in_continue AFTER UPDATE OF moved_in_at ON public.app_pm_leases
  FOR EACH ROW WHEN (OLD.moved_in_at IS NULL AND NEW.moved_in_at IS NOT NULL AND NEW.moved_out_at IS NULL)
  EXECUTE FUNCTION app_private.pm_lease_move_in_continue();
CREATE TRIGGER app_pm_leases_move_in_guard BEFORE UPDATE OF moved_in_at ON public.app_pm_leases
  FOR EACH ROW WHEN (OLD.moved_in_at IS NULL AND NEW.moved_in_at IS NOT NULL AND NEW.moved_out_at IS NULL)
  EXECUTE FUNCTION app_private.pm_lease_move_in_guard();
CREATE TRIGGER app_pm_leases_move_in_guard_insert BEFORE INSERT ON public.app_pm_leases
  FOR EACH ROW WHEN (NEW.moved_in_at IS NOT NULL AND NEW.moved_out_at IS NULL)
  EXECUTE FUNCTION app_private.pm_lease_move_in_guard();

-- ---------------------------------------------------------------- import preview
-- The import's row check (20261103100200), unchanged but for the occupied-unit row error and the lease it names.
CREATE OR REPLACE FUNCTION app_private.pm_import_row(r jsonb, p_index integer, p_seen jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); errs text[] := '{}'; warns text[] := '{}'; um uuid := (SELECT id FROM public.models WHERE name = 'units');
  ref text := app_private.pm_text(r->>'unit_ref', 80); lbl text := app_private.pm_text(r->>'unit_label', 80); key_ text; inv uuid; existing uuid;
  ophone text := public.ksa_phone_canon(r->>'owner_phone'); tphone text := public.ksa_phone_canon(r->>'tenant_phone'); oparty uuid; tparty uuid;
  share_ numeric := coalesce(app_private.pm_num(nullif(r->>'owner_share', '')), 100); ls date := app_private.pm_date(r->>'lease_start');
  le date := app_private.pm_date(r->>'lease_end'); rent numeric := app_private.pm_money(r->>'annual_rent'); cyc text := coalesce(nullif(r->>'payment_cycle', ''), 'annual');
  has_lease boolean := coalesce(nullif(r->>'tenant_name', ''), nullif(r->>'lease_start', ''), nullif(r->>'annual_rent', '')) IS NOT NULL; occupied_by text; same_ boolean; clash text;
BEGIN
  IF ref IS NULL AND lbl IS NULL THEN errs := array_append(errs, 'unit_missing'); END IF;
  key_ := coalesce(app_private.pm_text(r->>'key', 200), 'unit:' || lower(coalesce(ref, '') || '|' || coalesce(lbl, '') || '|' || coalesce(r->>'building', '')));
  IF p_seen ? key_ THEN errs := array_append(errs, 'duplicate_row'); END IF;
  IF ref IS NOT NULL THEN
    SELECT x.id INTO inv FROM public.records x WHERE x.model_id = um AND (lower(x.data->>'unit_code') = lower(ref)) ORDER BY x.id LIMIT 1;
    IF inv IS NULL THEN errs := array_append(errs, 'unit_ref_not_found'); END IF;
  END IF;
  SELECT entity_id INTO existing FROM public.app_pm_source_keys WHERE workspace_id = ws AND source = 'import' AND key = key_ AND entity = 'unit';
  IF existing IS NULL AND inv IS NOT NULL THEN SELECT id INTO existing FROM public.app_pm_units WHERE inventory_unit_id = inv AND status = 'active'; END IF;
  IF nullif(r->>'owner_name', '') IS NULL AND nullif(r->>'owner_phone', '') IS NOT NULL THEN errs := array_append(errs, 'owner_name_missing'); END IF;
  IF nullif(r->>'owner_phone', '') IS NOT NULL AND (ophone IS NULL OR ophone !~ '^[0-9]{8,16}$') THEN errs := array_append(errs, 'owner_phone_invalid'); END IF;
  IF share_ IS NULL OR share_ <= 0 OR share_ > 100 THEN errs := array_append(errs, 'owner_share_invalid'); END IF;
  IF nullif(r->>'owner_since', '') IS NOT NULL AND app_private.pm_date(r->>'owner_since') IS NULL THEN errs := array_append(errs, 'owner_since_invalid'); END IF;
  IF ophone IS NOT NULL THEN SELECT id INTO oparty FROM public.app_pm_parties WHERE workspace_id = ws AND phone = ophone AND status = 'active'; END IF;
  IF oparty IS NOT NULL AND lower(coalesce((SELECT app_private.pm_party_name(z) FROM public.app_pm_parties z WHERE z.id = oparty), '')) <> lower(btrim(coalesce(r->>'owner_name', ''))) THEN
    warns := array_append(warns, 'owner_name_differs');
  END IF;
  IF has_lease THEN
    IF nullif(r->>'tenant_name', '') IS NULL THEN errs := array_append(errs, 'tenant_name_missing'); END IF;
    IF nullif(r->>'tenant_phone', '') IS NOT NULL AND (tphone IS NULL OR tphone !~ '^[0-9]{8,16}$') THEN errs := array_append(errs, 'tenant_phone_invalid'); END IF;
    IF ls IS NULL OR le IS NULL OR le <= ls THEN errs := array_append(errs, 'lease_dates_invalid'); END IF;
    IF rent IS NULL OR rent <= 0 THEN errs := array_append(errs, 'annual_rent_invalid'); END IF;
    IF cyc NOT IN ('monthly', 'quarterly', 'semiannual', 'annual') THEN errs := array_append(errs, 'payment_cycle_invalid'); END IF;
    IF nullif(r->>'deposit', '') IS NOT NULL AND app_private.pm_money(r->>'deposit') IS NULL THEN errs := array_append(errs, 'deposit_invalid'); END IF;
    IF nullif(r->>'ejar_number', '') IS NOT NULL AND upper(btrim(r->>'ejar_number')) !~ '^[0-9A-Z-]{5,30}$' THEN errs := array_append(errs, 'ejar_number_invalid'); END IF;
    IF nullif(r->>'ejar_number', '') IS NULL THEN warns := array_append(warns, 'ejar_number_missing'); END IF;
    IF tphone IS NOT NULL THEN SELECT id INTO tparty FROM public.app_pm_parties WHERE workspace_id = ws AND phone = tphone AND status = 'active'; END IF;
    -- A running lease onto a unit where another tenant is still in is a row error in the preview (BW-MI-2), not a failure of
    -- the whole file at apply: the move-in guard would refuse it. A row whose lease an earlier import already made is skipped at
    -- apply, so it is not checked (BW-MI-6). The same tenant's lease does not block only where apply also allows it: ended or
    -- terminated, or its term over before the row starts (a renewal, as the move-in guard). The same tenant's lease still
    -- running over the row's days is the lease already on file, which apply refuses as lease_overlap: the preview says so for
    -- that row, naming it (BW-MI-8).
    IF existing IS NOT NULL AND ls IS NOT NULL AND le IS NOT NULL AND ls <= app_private.pm_today() AND le >= app_private.pm_today()
       AND NOT EXISTS (SELECT 1 FROM public.app_pm_source_keys z WHERE z.workspace_id = ws AND z.source = 'import' AND z.key = key_ || ':lease' AND z.entity = 'lease') THEN
      SELECT z.number, (tparty IS NOT NULL AND app_private.pm_tenant_of(z.id) = tparty) INTO occupied_by, same_
        FROM public.app_pm_leases z WHERE z.pm_unit_id = existing AND z.moved_in_at IS NOT NULL AND z.moved_out_at IS NULL
         AND NOT (tparty IS NOT NULL AND app_private.pm_tenant_of(z.id) = tparty
                  AND (z.status IN ('ended', 'terminated') OR (z.ends_on IS NOT NULL AND z.ends_on < ls)))
       ORDER BY z.moved_in_at LIMIT 1;
      IF occupied_by IS NOT NULL THEN errs := array_append(errs, CASE WHEN same_ THEN 'lease_on_file' ELSE 'unit_occupied' END); END IF;
    END IF;
    -- Any row, whatever its days: a lease on file for the unit over the row's days is refused by apply's overlap check
    -- (pm_lease_overlap), so the preview names it on the row with the same rule: the same tenant's lease as lease_on_file,
    -- another's as lease_overlap (BW-MI-8 recheck). A row whose lease an earlier import made is skipped at apply.
    IF existing IS NOT NULL AND occupied_by IS NULL AND ls IS NOT NULL AND le IS NOT NULL AND le > ls
       AND NOT EXISTS (SELECT 1 FROM public.app_pm_source_keys z WHERE z.workspace_id = ws AND z.source = 'import' AND z.key = key_ || ':lease' AND z.entity = 'lease') THEN
      clash := app_private.pm_lease_overlap(existing, '00000000-0000-0000-0000-000000000000'::uuid, ls, le);
      IF clash IS NOT NULL THEN
        occupied_by := clash;
        same_ := tparty IS NOT NULL AND EXISTS (SELECT 1 FROM public.app_pm_leases z WHERE z.pm_unit_id = existing AND z.number = clash AND app_private.pm_tenant_of(z.id) = tparty);
        errs := array_append(errs, CASE WHEN same_ THEN 'lease_on_file' ELSE 'lease_overlap' END);
      END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object('index', p_index, 'key', key_, 'errors', to_jsonb(errs), 'warnings', to_jsonb(warns),
    'unit', jsonb_build_object('action', CASE WHEN existing IS NOT NULL THEN 'existing' ELSE 'create' END, 'id', existing, 'inventory_unit_id', inv,
      'label', coalesce(lbl, ref), 'occupied_by', occupied_by),
    'owner', CASE WHEN nullif(r->>'owner_name', '') IS NULL THEN NULL ELSE jsonb_build_object('action', CASE WHEN oparty IS NOT NULL THEN 'existing' ELSE 'create' END,
      'id', oparty, 'name', r->>'owner_name', 'share', share_) END,
    'tenant', CASE WHEN NOT has_lease THEN NULL ELSE jsonb_build_object('action', CASE WHEN tparty IS NOT NULL THEN 'existing' ELSE 'create' END,
      'id', tparty, 'name', r->>'tenant_name') END,
    'lease', CASE WHEN NOT has_lease THEN NULL ELSE jsonb_build_object('starts_on', ls, 'ends_on', le, 'annual_rent', rent, 'payment_cycle', cyc,
      'state', CASE WHEN le < app_private.pm_today() THEN 'ended' WHEN ls > app_private.pm_today() THEN 'approved' ELSE 'active' END) END);
END $$;

REVOKE ALL ON FUNCTION public.app_pm_move_in_options(uuid), public.app_pm_move_in(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.pm_move_in_done(uuid, text, text, uuid), app_private.pm_lease_move_in_guard(), app_private.pm_lease_move_in_continue(),
  app_private.pm_move_in_blocker(uuid, uuid), app_private.pm_move_in_continues(uuid, uuid), app_private.pm_move_in_blocker_json(public.app_pm_leases),
  app_private.pm_move_in_same_stay(public.app_pm_leases, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_pm_move_in_options(uuid), public.app_pm_move_in(jsonb) TO authenticated;

-- ---------------------------------------------------------------- no move-out owed for a renewed stay (BW-MI-7)
-- As 20261208500000, but a lease whose stay a renewal continued (continued_by) owes no move-out inspection: the tenant never
-- left, so neither the unit's alert nor its readiness asks for one.
CREATE OR REPLACE FUNCTION app_private.pm_open_move_out(p_unit uuid) RETURNS public.app_pm_leases
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v public.app_pm_leases;
BEGIN
  SELECT l.* INTO v FROM public.app_pm_leases l
   WHERE l.pm_unit_id = p_unit AND l.status IN ('ended', 'terminated') AND l.moved_in_at IS NOT NULL AND l.continued_by IS NULL
     AND (l.moved_out_at IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_pm_inspections i
           WHERE i.lease_id = l.id AND i.kind = 'move_out' AND i.status = 'completed'))
   ORDER BY coalesce(l.ended_on, l.ends_on) DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN v;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;

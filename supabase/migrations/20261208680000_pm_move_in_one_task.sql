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
-- still unpaid is shown with a way to Collections. No table, column or permission is added: the access is the same as the
-- actions it runs. Backward compatible: the existing actions and screens are unchanged.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- read
CREATE FUNCTION public.app_pm_move_in_options(p_lease uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); l public.app_pm_leases; v public.app_pm_lease_versions; i public.app_pm_inspections;
  t public.app_pm_inspection_templates; money_on boolean; money jsonb; occupied boolean;
BEGIN
  PERFORM app_private.pm_require('pm.leasing.view');
  SELECT * INTO l FROM public.app_pm_leases WHERE id = p_lease AND workspace_id = ws;
  IF l.id IS NULL OR NOT app_private.pm_lease_visible(l) THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO v FROM public.app_pm_lease_versions WHERE id = l.current_version_id;
  SELECT * INTO i FROM public.app_pm_inspections WHERE lease_id = l.id AND kind = 'move_in' AND status IN ('open', 'completed')
   ORDER BY (status = 'completed') DESC, started_at DESC LIMIT 1;
  IF i.id IS NULL THEN SELECT * INTO t FROM public.app_pm_inspection_templates WHERE workspace_id = ws AND kind = 'move_in' AND status = 'active'; END IF;
  occupied := EXISTS (SELECT 1 FROM public.app_pm_leases o WHERE o.pm_unit_id = l.pm_unit_id AND o.id <> l.id
    AND o.moved_in_at IS NOT NULL AND o.moved_out_at IS NULL);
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
      'too_early', v.starts_on > app_private.pm_today() + 30,
      'moved_in_at', l.moved_in_at, 'unit_occupied', occupied),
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
  PERFORM app_private.pm_log('lease', p_lease, 'move_in_task', (SELECT pm_unit_id FROM public.app_pm_leases WHERE id = p_lease), out_, NULL, 'app', p_key);
  RETURN out_ || jsonb_build_object('repeated', false);
END $$;

-- ---------------------------------------------------------------- the task
-- p_payload: lease_id, request_key, and the steps still to do:
--   start       {}                                                    while the lease is approved (its Ejar number typed)
--   inspection  {results: {item: {condition, note, reading}}, photos: [{item_key, file_id}], notes}
--                                                                     while the move-in inspection is not completed
--   keys        {handed: true, count}                                 while the move-in is not recorded
CREATE FUNCTION public.app_pm_move_in(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); key_ text := app_private.pm_text(p->>'request_key', 80);
  l public.app_pm_leases; i public.app_pm_inspections; done jsonb; ins jsonb := p->'inspection'; x jsonb; rid uuid;
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF key_ IS NULL THEN RAISE EXCEPTION 'request_key: The save has no key; open the task again' USING ERRCODE = 'WS422'; END IF;
  PERFORM app_private.pm_require('pm.leasing.view');
  SELECT * INTO l FROM public.app_pm_leases WHERE id = app_private.lz_uuid(p->>'lease_id') AND workspace_id = app_private.pm_ws() FOR UPDATE;
  IF l.id IS NULL OR NOT app_private.pm_lease_visible(l) THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT z.details INTO done FROM public.app_pm_log z
   WHERE z.entity = 'lease' AND z.entity_id = l.id AND z.action = 'move_in_task' AND z.request_id = key_ ORDER BY z.id LIMIT 1;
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
      'keys_count', p->'keys'->>'count', 'notes', ins->>'notes')));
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
DECLARE other text;
BEGIN
  SELECT o.number INTO other FROM public.app_pm_leases o WHERE o.pm_unit_id = NEW.pm_unit_id AND o.id <> NEW.id
     AND o.moved_in_at IS NOT NULL AND o.moved_out_at IS NULL ORDER BY o.moved_in_at LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'unit_occupied: The tenant of lease % is still in this unit; record that move-out first', other USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_pm_leases_move_in_guard BEFORE UPDATE OF moved_in_at ON public.app_pm_leases
  FOR EACH ROW WHEN (OLD.moved_in_at IS NULL AND NEW.moved_in_at IS NOT NULL AND NEW.moved_out_at IS NULL)
  EXECUTE FUNCTION app_private.pm_lease_move_in_guard();
CREATE TRIGGER app_pm_leases_move_in_guard_insert BEFORE INSERT ON public.app_pm_leases
  FOR EACH ROW WHEN (NEW.moved_in_at IS NOT NULL AND NEW.moved_out_at IS NULL)
  EXECUTE FUNCTION app_private.pm_lease_move_in_guard();

REVOKE ALL ON FUNCTION public.app_pm_move_in_options(uuid), public.app_pm_move_in(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.pm_move_in_done(uuid, text, text, uuid), app_private.pm_lease_move_in_guard() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_pm_move_in_options(uuid), public.app_pm_move_in(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;

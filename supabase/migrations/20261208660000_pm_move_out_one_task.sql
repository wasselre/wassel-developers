-- Move-out in one task (owner standard, 6 Dec 2026: "in one pop-up, you go through the full operation"; coordinator,
-- 8 Dec 2026). Two browser functions:
--   app_pm_move_out_options (read)  the lease's move-out state, the move-out checklist, the deposit held and the steps
--                                   this person may do
--   app_pm_move_out                 one transaction that runs the existing actions in order:
--     end or terminate (app_pm_leasing_action, pm.leases.approve) → keys back (move_out, pm.leasing.manage)
--     → move-out inspection start, photos, results, a repair per item sent to maintenance, completion
--       (app_pm_inspection_action, pm.inspections.manage; app_private.pm_inspection_repair)
--     → deposit proposal (app_pm_deposit_action 'propose', pm.rent.record; approval and settlement stay with a
--       second person on Collections, four-eyes unchanged)
-- Every step keeps its own permission check and state errors, a failure part way leaves nothing half done, steps
-- already done are skipped, and the same request_key returns the first result. No table, column, permission or data
-- is added: the access really is the same as the actions it runs (AGENTS.md, "share a key only when the access really
-- is the same"). Backward compatible: the existing actions and screens are unchanged.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- read
CREATE FUNCTION public.app_pm_move_out_options(p_lease uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); l public.app_pm_leases; v public.app_pm_lease_versions; i public.app_pm_inspections;
  t public.app_pm_inspection_templates; money_on boolean := true; held numeric; settlement jsonb;
BEGIN
  PERFORM app_private.pm_require('pm.leasing.view');
  SELECT * INTO l FROM public.app_pm_leases WHERE id = p_lease AND workspace_id = ws;
  IF l.id IS NULL OR NOT app_private.pm_lease_visible(l) THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO v FROM public.app_pm_lease_versions WHERE id = l.current_version_id;
  SELECT * INTO i FROM public.app_pm_inspections WHERE lease_id = l.id AND kind = 'move_out' AND status IN ('open', 'completed')
   ORDER BY (status = 'completed') DESC, started_at DESC LIMIT 1;
  IF i.id IS NULL THEN SELECT * INTO t FROM public.app_pm_inspection_templates WHERE workspace_id = ws AND kind = 'move_out' AND status = 'active'; END IF;
  -- The same switch as app_private.pm_money_on, read without raising.
  money_on := coalesce((app_private.pm_settings()->>'rent_enabled')::boolean, false);
  -- Money is shown only to someone who may see this lease's rent, as the deposit proposal itself requires.
  IF money_on AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id) THEN
    held := app_private.pm_deposit_held(l.id);
    SELECT jsonb_build_object('id', s.id, 'status', s.status, 'refund', s.refund) INTO settlement FROM public.app_pm_deposit_settlements s
     WHERE s.lease_id = l.id AND s.status NOT IN ('cancelled') ORDER BY s.proposed_at DESC NULLS LAST LIMIT 1;
  END IF;
  RETURN jsonb_build_object(
    'lease', jsonb_build_object('id', l.id, 'number', l.number, 'status', l.status, 'pm_unit_id', l.pm_unit_id,
      'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = l.pm_unit_id),
      'starts_on', v.starts_on, 'ends_on', v.ends_on, 'ended_on', l.ended_on, 'end_reason', l.end_reason,
      'moved_in_at', l.moved_in_at, 'moved_out_at', l.moved_out_at, 'keys_returned', l.keys_returned),
    'inspection', CASE WHEN i.id IS NULL THEN NULL ELSE jsonb_build_object('id', i.id, 'status', i.status, 'items', i.items, 'results', i.results,
      'keys_count', i.keys_count, 'notes', i.notes, 'outcome', i.outcome,
      'photos', (SELECT coalesce(jsonb_agg(jsonb_build_object('file_id', x.file_id, 'item_key', x.item_key) ORDER BY x.added_at), '[]'::jsonb)
        FROM public.app_pm_files x WHERE x.entity = 'inspection' AND x.entity_id = i.id AND x.removed_at IS NULL)) END,
    'items', CASE WHEN i.id IS NOT NULL THEN i.items ELSE t.items END,
    'template_missing', i.id IS NULL AND t.id IS NULL,
    'deposit', jsonb_build_object('money_on', money_on, 'held', held, 'settlement', settlement),
    'can', jsonb_build_object('end', app_private.pm_holds('pm.leases.approve'), 'keys', l.moved_in_at IS NOT NULL AND app_private.pm_holds('pm.leasing.manage'),
      'inspect', app_private.pm_holds('pm.inspections.manage'), 'repair', app_private.pm_holds('pm.maintenance.manage'), 'deposit', held IS NOT NULL AND app_private.pm_holds('pm.rent.record')));
END $$;

-- The task's result, recorded once under its key: what was done and the step it stopped at (NULL when all are done).
CREATE FUNCTION app_private.pm_move_out_done(p_lease uuid, p_key text, p_next text, p_repairs jsonb, p_deposit jsonb, p_inspection uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE out_ jsonb;
BEGIN
  SELECT jsonb_build_object('ok', true, 'lease_id', z.id, 'status', z.status, 'moved_out_at', z.moved_out_at,
      'inspection_id', coalesce(p_inspection, (SELECT i.id FROM public.app_pm_inspections i WHERE i.lease_id = z.id AND i.kind = 'move_out'
        AND i.status IN ('open', 'completed') ORDER BY (i.status = 'completed') DESC, i.started_at DESC LIMIT 1)),
      'next', p_next, 'repairs', coalesce(p_repairs, '{}'::jsonb), 'deposit_id', p_deposit->>'id', 'held', p_deposit->'held', 'refund', p_deposit->'refund')
    INTO out_ FROM public.app_pm_leases z WHERE z.id = p_lease;
  PERFORM app_private.pm_log('lease', p_lease, 'move_out_task', (SELECT pm_unit_id FROM public.app_pm_leases WHERE id = p_lease), out_, NULL, 'app', p_key);
  RETURN out_ || jsonb_build_object('repeated', false);
END $$;

-- ---------------------------------------------------------------- the task
-- p_payload: lease_id, request_key, and the steps still to do:
--   end         {kind: 'end'|'terminate', ended_on, reason}          while the lease is approved or active
--   keys        {returned: true, count}                              while the move-out is not recorded
--   inspection  {results: {item: {condition, note, reading}}, photos: [{item_key, file_id}], notes, outcome,
--                repairs: [{item_key, title, description, category}]} while the move-out inspection is not completed
--   deposit     {deductions: [{reason, amount, evidence: [file ids], item_key}]}  (absent: no proposal now)
-- A deduction's item_key cites the repair this task made for that item, as the deposit's request_id.
-- Steps run in order and the save stops, without error, at the first step whose part is absent, so offices that split the
-- work (approver ends, leasing takes the keys, a technician inspects) each save their own part and the next person opens the
-- same task (BW-MO-3). A lease the tenant never moved into is cancelled or terminated, never handed back (BW-MO-1). Items
-- sent to maintenance also need pm.maintenance.manage, the key that opens a repair on the maintenance page (BW-MO-2).
CREATE FUNCTION public.app_pm_move_out(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); key_ text := app_private.pm_text(p->>'request_key', 80);
  l public.app_pm_leases; i public.app_pm_inspections; done jsonb; e jsonb := p->'end'; ins jsonb := p->'inspection'; x jsonb;
  repairs jsonb := '{}'::jsonb; rid uuid; deds jsonb := '[]'::jsonb; dep jsonb; out_ jsonb; kind_ text;
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF key_ IS NULL THEN RAISE EXCEPTION 'request_key: The save has no key; open the task again' USING ERRCODE = 'WS422'; END IF;
  PERFORM app_private.pm_require('pm.leasing.view');
  SELECT * INTO l FROM public.app_pm_leases WHERE id = app_private.lz_uuid(p->>'lease_id') AND workspace_id = app_private.pm_ws() FOR UPDATE;
  IF l.id IS NULL OR NOT app_private.pm_lease_visible(l) THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT z.details INTO done FROM public.app_pm_log z
   WHERE z.entity = 'lease' AND z.entity_id = l.id AND z.action = 'move_out_task' AND z.request_id = key_ ORDER BY z.id LIMIT 1;
  IF done IS NOT NULL THEN RETURN done || jsonb_build_object('repeated', true); END IF;
  IF jsonb_typeof(coalesce(ins, 'null'::jsonb)) NOT IN ('object', 'null') OR jsonb_typeof(coalesce(e, 'null'::jsonb)) NOT IN ('object', 'null')
     OR jsonb_typeof(coalesce(p->'deposit', 'null'::jsonb)) NOT IN ('object', 'null') THEN
    RAISE EXCEPTION 'move_out_fields: Unknown move-out step' USING ERRCODE = 'WS422';
  END IF;

  IF l.moved_in_at IS NULL THEN
    RAISE EXCEPTION 'not_moved_in: The tenant never moved in; cancel or terminate the lease instead' USING ERRCODE = 'WS409';
  END IF;

  -- 1. The lease ends: early (terminate) or at its end (end), each under pm.leases.approve, on a day from its start to today.
  IF l.status IN ('approved', 'active') THEN
    kind_ := e->>'kind';
    IF e IS NULL THEN RETURN app_private.pm_move_out_done(l.id, key_, 'end', repairs, dep, NULL); END IF;
    IF coalesce(kind_, '') NOT IN ('end', 'terminate') THEN RAISE EXCEPTION 'move_out_fields: Choose how the lease ends' USING ERRCODE = 'WS422'; END IF;
    IF app_private.pm_date(e->>'ended_on') IS NULL OR app_private.pm_date(e->>'ended_on') > app_private.pm_today()
       OR app_private.pm_date(e->>'ended_on') < (SELECT v.starts_on FROM public.app_pm_lease_versions v WHERE v.id = l.current_version_id) THEN
      RAISE EXCEPTION 'end_day: The end day is from the lease''s start to today' USING ERRCODE = 'WS422';
    END IF;
    PERFORM public.app_pm_leasing_action(kind_, jsonb_strip_nulls(jsonb_build_object('lease_id', l.id, 'reason', e->>'reason', 'ended_on', e->>'ended_on')));
  END IF;

  -- 2. The keys are back: the unit is vacant, keys with the office (pm.leasing.manage).
  SELECT * INTO l FROM public.app_pm_leases WHERE id = l.id;
  IF l.moved_out_at IS NULL THEN
    IF jsonb_typeof(p->'keys') IS DISTINCT FROM 'object' THEN RETURN app_private.pm_move_out_done(l.id, key_, 'keys', repairs, dep, NULL); END IF;
    PERFORM public.app_pm_leasing_action('move_out', jsonb_build_object('lease_id', l.id, 'keys_returned', coalesce((p->'keys'->>'returned')::boolean, false)));
  END IF;

  -- 3. The move-out inspection, unless one is already completed (pm.inspections.manage).
  SELECT * INTO i FROM public.app_pm_inspections WHERE lease_id = l.id AND kind = 'move_out' AND status IN ('open', 'completed')
   ORDER BY (status = 'completed') DESC, started_at DESC LIMIT 1;
  IF i.id IS NULL OR i.status = 'open' THEN
    IF ins IS NULL THEN RETURN app_private.pm_move_out_done(l.id, key_, 'inspection', repairs, dep, i.id); END IF;
    IF jsonb_array_length(coalesce(ins->'repairs', '[]'::jsonb)) > 0 THEN PERFORM app_private.pm_require('pm.maintenance.manage'); END IF;
    IF i.id IS NULL THEN
      -- Started in its own statement, so the read after it sees the new row.
      rid := (public.app_pm_inspection_action('start', jsonb_build_object('pm_unit_id', l.pm_unit_id, 'kind', 'move_out', 'lease_id', l.id))->>'id')::uuid;
      SELECT * INTO i FROM public.app_pm_inspections WHERE id = rid;
    END IF;
    FOR x IN SELECT v FROM jsonb_array_elements(coalesce(ins->'photos', '[]'::jsonb)) v LOOP
      PERFORM public.app_pm_inspection_action('photo_link', jsonb_build_object('id', i.id, 'item_key', x->>'item_key', 'file_id', x->>'file_id'));
    END LOOP;
    PERFORM public.app_pm_inspection_action('save', jsonb_strip_nulls(jsonb_build_object('id', i.id, 'results', coalesce(ins->'results', '{}'::jsonb),
      'keys_count', p->'keys'->>'count', 'notes', ins->>'notes')));
    -- A damaged or missing item sent to maintenance becomes one repair, whoever records it again.
    FOR x IN SELECT v FROM jsonb_array_elements(coalesce(ins->'repairs', '[]'::jsonb)) v LOOP
      IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(i.items) it WHERE it->>'key' = x->>'item_key')
         OR app_private.pm_text(x->>'title', 200) IS NULL THEN
        RAISE EXCEPTION 'request_fields: Say which inspection item needs the repair and what it is' USING ERRCODE = 'WS422';
      END IF;
      rid := app_private.pm_inspection_repair(l.pm_unit_id, l.id, i.id, x->>'item_key', app_private.pm_text(x->>'title', 200),
        app_private.pm_text(x->>'description', 2000), x->>'category');
      repairs := repairs || jsonb_build_object(x->>'item_key', rid);
    END LOOP;
    PERFORM public.app_pm_inspection_action('complete', jsonb_build_object('id', i.id, 'outcome', ins->>'outcome'));
  END IF;

  -- 4. The deposit proposal (pm.rent.record); approval and settlement stay with a second person.
  IF jsonb_typeof(p->'deposit') = 'object' THEN
    IF jsonb_typeof(coalesce(p->'deposit'->'deductions', '[]'::jsonb)) <> 'array' THEN RAISE EXCEPTION 'deposit_deductions: Unknown deductions' USING ERRCODE = 'WS422'; END IF;
    FOR x IN SELECT v FROM jsonb_array_elements(coalesce(p->'deposit'->'deductions', '[]'::jsonb)) v LOOP
      rid := NULL;
      IF x ? 'item_key' THEN
        rid := coalesce(app_private.lz_uuid(repairs->>(x->>'item_key')),
          (SELECT r.id FROM public.app_pm_requests r WHERE r.inspection_id = i.id AND r.workspace_id = l.workspace_id
            AND r.request_key = 'inspection:' || i.id || ':' || (x->>'item_key') LIMIT 1));
      END IF;
      deds := deds || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('reason', x->>'reason', 'amount', x->>'amount',
        'evidence', coalesce(x->'evidence', '[]'::jsonb), 'request_id', rid)));
    END LOOP;
    dep := public.app_pm_deposit_action('propose', jsonb_build_object('lease_id', l.id, 'deductions', deds));
  END IF;

  RETURN app_private.pm_move_out_done(l.id, key_, NULL, repairs, dep, i.id);
END $$;

REVOKE ALL ON FUNCTION public.app_pm_move_out_options(uuid), public.app_pm_move_out(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.pm_move_out_done(uuid, text, text, jsonb, jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_pm_move_out_options(uuid), public.app_pm_move_out(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';

-- RV-MO-1 / RV-MO-6 (recheck, 8 Dec 2026): a move-out is recorded only for a lease the tenant moved into, and never while another
-- lease on the unit is running with its tenant in, whatever path records it (the single «move out» step, this task, or a later
-- one). The single step sets the unit vacant with the keys at the office, so a lease nobody moved into would otherwise empty a
-- unit someone lives in.
CREATE OR REPLACE FUNCTION app_private.pm_lease_move_out_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.moved_in_at IS NULL THEN
    RAISE EXCEPTION 'not_moved_in: The tenant never moved in; cancel or terminate the lease instead' USING ERRCODE = 'WS409';
  END IF;
  -- Only a lease whose tenant moved in no later than this one's blocks it: importing an older, already-ended lease onto a unit
  -- with a running tenant stays possible (RV-MO-1 recheck note).
  IF EXISTS (SELECT 1 FROM public.app_pm_leases o WHERE o.pm_unit_id = NEW.pm_unit_id AND o.id <> NEW.id AND o.status = 'active'
      AND o.moved_in_at IS NOT NULL AND o.moved_out_at IS NULL AND o.moved_in_at <= NEW.moved_in_at) THEN
    RAISE EXCEPTION 'other_lease_in: Another lease on this unit is running with its tenant in' USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_private.pm_lease_move_out_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS app_pm_leases_move_out_guard ON public.app_pm_leases;
CREATE TRIGGER app_pm_leases_move_out_guard BEFORE UPDATE OF moved_out_at ON public.app_pm_leases
  FOR EACH ROW WHEN (OLD.moved_out_at IS NULL AND NEW.moved_out_at IS NOT NULL) EXECUTE FUNCTION app_private.pm_lease_move_out_guard();

COMMIT;

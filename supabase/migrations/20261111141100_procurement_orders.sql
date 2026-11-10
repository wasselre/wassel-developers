-- Procurement: requests, packages, quotes, awards and orders (docs/procurement.md).
--
-- * A request is raised, submitted and approved by someone other than who raised it; a repeated
--   submit with the same request key returns the same request.
-- * A package groups approved requests of one project and cost code under one scope; a new scope
--   version voids the awards made on earlier ones.
-- * A quote is kept exactly as received; a revised price is a new version, which voids an award
--   made on the earlier one. Comparison adjustments are separate rows with a reason.
-- * An award is tied to one scope version and one quote version; neither its recommender nor a
--   requester of the package approves it.
-- * An order goes out only through four gates (the build plan): the award is approved for the
--   current versions; Finance answered its funding handoff with a reservation, or a colleague
--   recorded dated evidence while Finance is off; Legal is satisfied by the automatic exemption
--   (Legal's current standard terms and a total within the limit), a clearance of this exact
--   version, or dated evidence while Legal is off; and the issued file is saved first. Whoever
--   recorded that outside evidence does not issue the order (owner ruling D-2).
-- * A priced change after issue is a variation approved by a second person; it makes a new order
--   version that goes through funding, Legal and issue again.
--
-- Every handoff is opened from these checked functions, never inside a records save.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- small readers
CREATE FUNCTION app_private.proc_project_json(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN p_id IS NULL THEN NULL ELSE coalesce(
    (SELECT jsonb_build_object('id', r.id, 'name', coalesce(r.data->>'project_name', r.data->>'name')) FROM public.records r WHERE r.id = p_id),
    jsonb_build_object('id', p_id, 'name', NULL)) END $$;

CREATE FUNCTION app_private.proc_trade_status(p_party uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN p.trade->>'status' IN ('approved', 'provisional', 'suspended') THEN p.trade->>'status' ELSE 'provisional' END
    FROM public.app_parties p WHERE p.id = p_party $$;

CREATE FUNCTION app_private.proc_supplier_json(p_party uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN p_party IS NULL THEN NULL ELSE
    coalesce(app_private.party_label(p_party), jsonb_build_object('id', p_party)) || jsonb_build_object('trade_status', app_private.proc_trade_status(p_party)) END $$;

-- A supplier an award or quote may name: on the list, active, not suspended.
CREATE FUNCTION app_private.proc_supplier_usable(p_party uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF p_party IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_parties p WHERE p.id = p_party) THEN
    RAISE EXCEPTION 'supplier_unknown: choose a supplier from the list' USING ERRCODE = 'WS422';
  END IF;
  IF NOT app_private.party_exists(p_party) THEN RAISE EXCEPTION 'supplier_archived: this supplier is archived' USING ERRCODE = 'WS409'; END IF;
  IF app_private.proc_trade_status(p_party) = 'suspended' THEN
    RAISE EXCEPTION 'supplier_suspended: this supplier is suspended in its trade details' USING ERRCODE = 'WS409';
  END IF;
END $$;

-- Delivered, accepted, held and rejected per order line, from final receipts.
CREATE FUNCTION app_private.proc_line_totals(p_order uuid)
RETURNS TABLE (order_line_id uuid, delivered numeric, accepted numeric, held numeric, rejected numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT l.id, coalesce(sum(rl.delivered), 0), coalesce(sum(rl.accepted), 0), coalesce(sum(rl.held), 0), coalesce(sum(rl.rejected), 0)
    FROM public.app_proc_order_lines l
    LEFT JOIN public.app_proc_receipt_lines rl ON rl.order_line_id = l.id
     AND EXISTS (SELECT 1 FROM public.app_proc_receipts r WHERE r.id = rl.receipt_id AND r.status = 'final')
   WHERE l.order_id = p_order GROUP BY l.id $$;

-- The live package a request sits in, and that package's live order.
CREATE FUNCTION app_private.proc_request_package(p_request uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT pr.package_id FROM public.app_proc_package_requests pr JOIN public.app_proc_packages p ON p.id = pr.package_id
   WHERE pr.request_id = p_request AND pr.removed_at IS NULL AND p.status <> 'cancelled' LIMIT 1 $$;

CREATE FUNCTION app_private.proc_package_order(p_package uuid) RETURNS public.app_proc_orders
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT o.* FROM public.app_proc_orders o WHERE o.package_id = p_package AND o.status <> 'cancelled' LIMIT 1 $$;

-- Everything a request needs to have been received: each of its lines on the issued order fully accepted.
CREATE FUNCTION app_private.proc_request_received(p_request uuid, p_order uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_proc_order_lines l JOIN public.app_proc_request_lines rl ON rl.id = l.request_line_id
                  WHERE l.order_id = p_order AND rl.request_id = p_request AND l.issued_qty > 0)
     AND NOT EXISTS (SELECT 1 FROM public.app_proc_order_lines l JOIN public.app_proc_request_lines rl ON rl.id = l.request_line_id
                       JOIN app_private.proc_line_totals(p_order) t ON t.order_line_id = l.id
                      WHERE l.order_id = p_order AND rl.request_id = p_request AND t.accepted < l.issued_qty) $$;

-- Where a request stands: its own status until approved, then packaged, ordered, received.
CREATE FUNCTION app_private.proc_request_stage(r public.app_proc_requests) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_pkg uuid; v_ord public.app_proc_orders; v_number text;
BEGIN
  IF r.status <> 'approved' THEN RETURN jsonb_build_object('stage', r.status); END IF;
  v_pkg := app_private.proc_request_package(r.id);
  IF v_pkg IS NULL THEN RETURN jsonb_build_object('stage', 'approved'); END IF;
  SELECT number INTO v_number FROM public.app_proc_packages WHERE id = v_pkg;
  v_ord := app_private.proc_package_order(v_pkg);
  IF v_ord.id IS NULL OR v_ord.status = 'draft' THEN
    RETURN jsonb_build_object('stage', 'packaged', 'package', jsonb_build_object('id', v_pkg, 'number', v_number),
      'order', CASE WHEN v_ord.id IS NULL THEN NULL ELSE jsonb_build_object('id', v_ord.id, 'number', v_ord.number, 'status', v_ord.status) END);
  END IF;
  RETURN jsonb_build_object('stage', CASE WHEN app_private.proc_request_received(r.id, v_ord.id) THEN 'received' ELSE 'ordered' END,
    'package', jsonb_build_object('id', v_pkg, 'number', v_number),
    'order', jsonb_build_object('id', v_ord.id, 'number', v_ord.number, 'status', v_ord.status));
END $$;

-- ---------------------------------------------------------------- repairs from Property management
-- What Property management should know about a repair it handed over: request created, then
-- ordered, then received (groundwork-api.md).
CREATE FUNCTION app_private.proc_repair_desired(r public.app_proc_requests) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_pkg uuid := app_private.proc_request_package(r.id); v_ord public.app_proc_orders;
BEGIN
  IF v_pkg IS NOT NULL THEN v_ord := app_private.proc_package_order(v_pkg); END IF;
  IF v_ord.id IS NOT NULL AND v_ord.status = 'issued' THEN
    IF app_private.proc_request_received(r.id, v_ord.id) THEN
      RETURN jsonb_build_object('outcome', 'received', 'answer', jsonb_build_object('order_number', v_ord.number, 'accepted', true));
    END IF;
    RETURN jsonb_build_object('outcome', 'ordered', 'answer', jsonb_build_object('order_id', v_ord.id, 'order_number', v_ord.number));
  END IF;
  RETURN jsonb_build_object('outcome', 'request_created', 'answer', jsonb_build_object('request_id', r.id, 'request_number', r.number));
END $$;

-- Brings Property management's handoff up to date with its request. Someone who cannot answer it
-- (no procurement.requests.view, or its own sender) leaves the update waiting: the request shows
-- it, and a colleague sends it with the request's sync action. Never stops the step that called it.
CREATE FUNCTION app_private.proc_repair_sync(p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_proc_requests; h public.app_handoffs; want jsonb;
BEGIN
  SELECT * INTO r FROM public.app_proc_requests WHERE id = p_request;
  IF r.id IS NULL OR r.pm_handoff_id IS NULL THEN RETURN jsonb_build_object('synced', false, 'pending', false); END IF;
  SELECT * INTO h FROM public.app_handoffs WHERE id = r.pm_handoff_id;
  IF h.status NOT IN ('accepted', 'answered') OR h.answered_mode = 'manual' THEN RETURN jsonb_build_object('synced', false, 'pending', false); END IF;
  want := app_private.proc_repair_desired(r);
  IF h.status = 'answered' AND h.outcome = want->>'outcome' AND h.answer = want->'answer' THEN
    RETURN jsonb_build_object('synced', true, 'pending', false, 'outcome', h.outcome);
  END IF;
  BEGIN
    PERFORM app_private.handoff_answer(h.id, want->>'outcome', want->'answer', 'app_proc_requests', r.id);
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('synced', false, 'pending', true, 'outcome', want->>'outcome', 'reason', split_part(SQLERRM, ':', 1));
  END;
  PERFORM app_private.proc_log('request', r.id, 'repair_updated', jsonb_build_object('outcome', want->>'outcome'));
  RETURN jsonb_build_object('synced', true, 'pending', false, 'outcome', want->>'outcome');
END $$;

CREATE FUNCTION app_private.proc_repair_json(r public.app_proc_requests) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs; want jsonb;
BEGIN
  IF r.pm_handoff_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO h FROM public.app_handoffs WHERE id = r.pm_handoff_id;
  want := app_private.proc_repair_desired(r);
  RETURN jsonb_build_object('repair_id', r.pm_repair_id, 'handoff_id', h.id, 'handoff_status', h.status, 'outcome', h.outcome,
    'wanted', want->>'outcome',
    'pending_update', h.status IN ('accepted', 'answered') AND h.answered_mode IS DISTINCT FROM 'manual'
      AND (h.outcome IS DISTINCT FROM want->>'outcome' OR h.answer IS DISTINCT FROM want->'answer'));
END $$;

-- ---------------------------------------------------------------- requests
CREATE FUNCTION app_private.proc_request_lines_json(p_request uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'line_no', l.line_no, 'description', l.description,
      'qty', app_private.proc_qty_text(l.qty), 'unit', l.unit, 'notes', l.notes) ORDER BY l.line_no), '[]'::jsonb)
    FROM public.app_proc_request_lines l WHERE l.request_id = p_request AND l.status = 'active' $$;

CREATE FUNCTION app_private.proc_request_json(r public.app_proc_requests, p_detail boolean DEFAULT false, p_ctx jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.proc_actor(); mine boolean; ever_packaged boolean; live_pkg uuid; j jsonb;
BEGIN
  mine := me IS NOT NULL AND me IN (r.requested_by, r.created_by);
  ever_packaged := EXISTS (SELECT 1 FROM public.app_proc_package_requests pr WHERE pr.request_id = r.id);
  live_pkg := app_private.proc_request_package(r.id);
  j := jsonb_build_object('id', r.id, 'number', r.number, 'title', r.title, 'origin', r.origin,
    'project', app_private.proc_project_json(r.project_id), 'building', r.building, 'unit_label', r.unit_label,
    'cost_code', r.cost_code, 'need_by', r.need_by, 'status', r.status, 'version', r.version,
    'requested_by', app_private.person_json(r.requested_by), 'created_by', app_private.person_json(r.created_by),
    'created_at', r.created_at, 'submitted_at', r.submitted_at, 'approved_by', app_private.person_json(r.approved_by),
    'approved_at', r.approved_at, 'approval_mode', r.approval_mode, 'decision_note', r.decision_note, 'cancel_reason', r.cancel_reason,
    'lines', app_private.proc_request_lines_json(r.id), 'repair', app_private.proc_repair_json(r))
    || app_private.proc_request_stage(r);
  IF p_detail THEN
    j := j || jsonb_build_object('notes', r.notes, 'files', app_private.proc_files_json('request', r.id),
      'can', jsonb_build_object(
        'edit', mine AND app_private.proc_has(p_ctx, 'procurement.requests.create') AND r.status IN ('draft', 'submitted') AND NOT ever_packaged,
        'set_cost', app_private.proc_has(p_ctx, 'procurement.packages.manage') AND r.status IN ('draft', 'submitted', 'approved') AND live_pkg IS NULL,
        'submit', mine AND app_private.proc_has(p_ctx, 'procurement.requests.create') AND r.status = 'draft',
        'approve', app_private.proc_has(p_ctx, 'procurement.requests.approve') AND r.status = 'submitted' AND NOT mine,
        'cancel', r.status NOT IN ('cancelled', 'rejected') AND live_pkg IS NULL
          AND ((mine AND app_private.proc_has(p_ctx, 'procurement.requests.create')) OR app_private.proc_has(p_ctx, 'procurement.packages.manage')),
        -- Answering Property management follows the receiving key's own reach on its handoff (20261111140400).
        'sync_repair', CASE WHEN r.pm_handoff_id IS NULL THEN false
          WHEN app_private.proc_scope_in(p_ctx, 'procurement.requests.view') = 'all' THEN true
          ELSE coalesce(app_private.handoff_side_reaches((SELECT h FROM public.app_handoffs h WHERE h.id = r.pm_handoff_id), 'to'), false) END,
        'history', app_private.proc_has(p_ctx, 'procurement.history.view')));
  END IF;
  RETURN j;
END $$;

-- Validates the lines of a request: 1 to 200 lines, each with a description, quantity and unit.
CREATE FUNCTION app_private.proc_request_lines_set(p_request uuid, p_lines jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l jsonb; n integer := 0; v_qty numeric;
BEGIN
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'lines_required: one to 200 lines' USING ERRCODE = 'WS422';
  END IF;
  DELETE FROM public.app_proc_request_lines WHERE request_id = p_request;
  FOR l IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
    n := n + 1;
    v_qty := app_private.proc_qty(l->>'qty');
    IF app_private.proc_text(l->>'description', 300) IS NULL THEN RAISE EXCEPTION 'line_description_required: line %', n USING ERRCODE = 'WS422'; END IF;
    IF v_qty IS NULL THEN RAISE EXCEPTION 'qty_invalid: line %', n USING ERRCODE = 'WS422'; END IF;
    IF app_private.proc_text(l->>'unit', 20) IS NULL THEN RAISE EXCEPTION 'unit_required: line %', n USING ERRCODE = 'WS422'; END IF;
    INSERT INTO public.app_proc_request_lines(request_id, line_no, description, qty, unit, notes)
    VALUES (p_request, n, app_private.proc_text(l->>'description', 300), v_qty, app_private.proc_text(l->>'unit', 20), app_private.proc_text(l->>'notes', 500));
  END LOOP;
END $$;

CREATE FUNCTION app_private.proc_cost_code(p text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE v text := nullif(btrim(coalesce(p, '')), '');
BEGIN
  IF v IS NULL THEN RETURN NULL; END IF;
  IF v !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$' THEN RAISE EXCEPTION 'cost_code_invalid: letters, digits and . _ / - only' USING ERRCODE = 'WS422'; END IF;
  RETURN v;
END $$;

-- A project is an All Projects record, as everywhere since 20261011120000 and in Finance's budgets.
CREATE FUNCTION app_private.proc_is_project(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_id AND m.name = 'all_projects') $$;

CREATE FUNCTION app_private.proc_project_id(p text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v uuid := app_private.proc_uuid(p);
BEGIN
  IF nullif(btrim(coalesce(p, '')), '') IS NULL THEN RETURN NULL; END IF;
  IF v IS NULL OR NOT app_private.proc_is_project(v) THEN RAISE EXCEPTION 'project_unknown: choose a project from the list' USING ERRCODE = 'WS422'; END IF;
  RETURN v;
END $$;

CREATE FUNCTION app_private.proc_request_save(p jsonb) RETURNS public.app_proc_requests
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid; r public.app_proc_requests; v_id uuid := app_private.proc_uuid(p->>'id'); rk text := app_private.proc_text(p->>'request_key', 120);
  v_title text := app_private.proc_text(p->>'title', 160); mine boolean; full_edit boolean;
BEGIN
  me := app_private.proc_actor();
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.proc_require_on();
  IF v_id IS NULL THEN
    PERFORM app_private.proc_require('procurement.requests.create');
    IF rk IS NOT NULL THEN
      SELECT * INTO r FROM public.app_proc_requests WHERE created_by = me AND request_key = rk;
      IF r.id IS NOT NULL THEN RETURN r; END IF;
    END IF;
    IF v_title IS NULL OR char_length(v_title) < 2 THEN RAISE EXCEPTION 'title_required: say what is needed' USING ERRCODE = 'WS422'; END IF;
    IF p ? 'need_by' AND nullif(p->>'need_by', '') IS NOT NULL AND app_private.proc_date(p->>'need_by') IS NULL THEN
      RAISE EXCEPTION 'date_invalid: need-by date' USING ERRCODE = 'WS422';
    END IF;
    INSERT INTO public.app_proc_requests(number, title, origin, project_id, building, unit_label, cost_code, need_by, notes,
      requested_by, request_key, created_by, updated_by)
    VALUES (app_private.proc_next_number('request'), v_title, 'site', app_private.proc_project_id(p->>'project_id'),
      app_private.proc_text(p->>'building', 80), app_private.proc_text(p->>'unit_label', 120), app_private.proc_cost_code(p->>'cost_code'),
      app_private.proc_date(p->>'need_by'), app_private.proc_text(p->>'notes', 2000), me, rk, me, me)
    RETURNING * INTO r;
    PERFORM app_private.proc_request_lines_set(r.id, p->'lines');
    PERFORM app_private.proc_log('request', r.id, 'created', jsonb_build_object('number', r.number, 'lines', jsonb_array_length(p->'lines')), NULL, rk);
    RETURN r;
  END IF;

  SELECT * INTO r FROM public.app_proc_requests WHERE id = v_id FOR UPDATE;
  IF r.id IS NULL OR NOT app_private.proc_entity_visible('request', r.id) THEN RAISE EXCEPTION 'not_found: request' USING ERRCODE = 'WS404'; END IF;
  IF (p->>'version')::integer IS DISTINCT FROM r.version THEN RAISE EXCEPTION 'stale_version: read it again' USING ERRCODE = 'WS409'; END IF;
  mine := me IN (r.requested_by, r.created_by);
  full_edit := mine AND app_private.proc_holds('procurement.requests.create') AND r.status IN ('draft', 'submitted');
  IF NOT full_edit THEN
    -- A buyer sets the project, building and cost code before packaging; nothing else.
    IF NOT app_private.proc_holds('procurement.packages.manage') THEN RAISE EXCEPTION 'permission_required: procurement.requests.create' USING ERRCODE = 'WS403'; END IF;
    IF r.status NOT IN ('draft', 'submitted', 'approved') OR app_private.proc_request_package(r.id) IS NOT NULL THEN
      RAISE EXCEPTION 'request_locked: this request can no longer change' USING ERRCODE = 'WS409';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_object_keys(p) k WHERE k NOT IN ('id', 'version', 'cost_code', 'project_id', 'building')) THEN
      RAISE EXCEPTION 'request_locked: only the project, building and cost code can change now' USING ERRCODE = 'WS409';
    END IF;
  ELSE
    IF p ? 'lines' AND EXISTS (SELECT 1 FROM public.app_proc_package_requests pr WHERE pr.request_id = r.id) THEN
      RAISE EXCEPTION 'request_locked: its lines were quoted on; raise a new request' USING ERRCODE = 'WS409';
    END IF;
    IF p ? 'title' AND (v_title IS NULL OR char_length(v_title) < 2) THEN RAISE EXCEPTION 'title_required: say what is needed' USING ERRCODE = 'WS422'; END IF;
    IF p ? 'need_by' AND nullif(p->>'need_by', '') IS NOT NULL AND app_private.proc_date(p->>'need_by') IS NULL THEN
      RAISE EXCEPTION 'date_invalid: need-by date' USING ERRCODE = 'WS422';
    END IF;
  END IF;
  UPDATE public.app_proc_requests SET
    title = CASE WHEN p ? 'title' THEN v_title ELSE title END,
    project_id = CASE WHEN p ? 'project_id' THEN app_private.proc_project_id(p->>'project_id') ELSE project_id END,
    building = CASE WHEN p ? 'building' THEN app_private.proc_text(p->>'building', 80) ELSE building END,
    unit_label = CASE WHEN p ? 'unit_label' THEN app_private.proc_text(p->>'unit_label', 120) ELSE unit_label END,
    cost_code = CASE WHEN p ? 'cost_code' THEN app_private.proc_cost_code(p->>'cost_code') ELSE cost_code END,
    need_by = CASE WHEN p ? 'need_by' THEN app_private.proc_date(p->>'need_by') ELSE need_by END,
    notes = CASE WHEN p ? 'notes' THEN app_private.proc_text(p->>'notes', 2000) ELSE notes END,
    version = version + 1, updated_by = me, updated_at = now()
   WHERE id = r.id RETURNING * INTO r;
  IF p ? 'lines' THEN PERFORM app_private.proc_request_lines_set(r.id, p->'lines'); END IF;
  PERFORM app_private.proc_log('request', r.id, 'updated', (p - 'id' - 'version' - 'lines' - 'notes')
    || CASE WHEN p ? 'lines' THEN jsonb_build_object('lines', jsonb_array_length(p->'lines')) ELSE '{}'::jsonb END);
  RETURN r;
END $$;

-- Submit, approve, reject or cancel a request.
CREATE FUNCTION app_private.proc_request_step(p_action text, p jsonb) RETURNS public.app_proc_requests
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.proc_actor(); r public.app_proc_requests; v_note text := app_private.proc_text(coalesce(p->>'note', p->>'reason'), 1000);
  mine boolean;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.proc_require_on();
  SELECT * INTO r FROM public.app_proc_requests WHERE id = app_private.proc_uuid(p->>'id') FOR UPDATE;
  IF r.id IS NULL OR NOT app_private.proc_entity_visible('request', r.id) THEN RAISE EXCEPTION 'not_found: request' USING ERRCODE = 'WS404'; END IF;
  mine := me IN (r.requested_by, r.created_by);
  CASE p_action
    WHEN 'submit' THEN
      PERFORM app_private.proc_require('procurement.requests.create');
      IF NOT mine THEN RAISE EXCEPTION 'permission_required: procurement.requests.create' USING ERRCODE = 'WS403'; END IF;
      IF r.status = 'submitted' THEN RETURN r; END IF;
      IF r.status <> 'draft' THEN RAISE EXCEPTION 'request_closed: %', r.status USING ERRCODE = 'WS409'; END IF;
      IF (p->>'version')::integer IS DISTINCT FROM r.version THEN RAISE EXCEPTION 'stale_version: read it again' USING ERRCODE = 'WS409'; END IF;
      UPDATE public.app_proc_requests SET status = 'submitted', submitted_at = now(), version = version + 1, updated_by = me, updated_at = now()
       WHERE id = r.id RETURNING * INTO r;
    WHEN 'approve', 'reject' THEN
      PERFORM app_private.proc_require('procurement.requests.approve');
      IF r.status = 'approved' AND p_action = 'approve' THEN RETURN r; END IF;
      IF r.status = 'rejected' AND p_action = 'reject' THEN RETURN r; END IF;
      IF r.status <> 'submitted' THEN RAISE EXCEPTION 'request_closed: %', r.status USING ERRCODE = 'WS409'; END IF;
      IF (p->>'version')::integer IS DISTINCT FROM r.version THEN RAISE EXCEPTION 'stale_version: read it again' USING ERRCODE = 'WS409'; END IF;
      IF mine THEN RAISE EXCEPTION 'own_request: someone other than its requester approves it' USING ERRCODE = 'WS403'; END IF;
      IF p_action = 'reject' AND v_note IS NULL THEN RAISE EXCEPTION 'reason_required: say why it is rejected' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_proc_requests SET status = CASE WHEN p_action = 'approve' THEN 'approved' ELSE 'rejected' END,
        approved_by = CASE WHEN p_action = 'approve' THEN me END, approved_at = CASE WHEN p_action = 'approve' THEN now() END,
        approval_mode = CASE WHEN p_action = 'approve' THEN 'procurement' END, decision_note = v_note,
        version = version + 1, updated_by = me, updated_at = now()
       WHERE id = r.id RETURNING * INTO r;
    WHEN 'cancel' THEN
      IF NOT ((mine AND app_private.proc_holds('procurement.requests.create')) OR app_private.proc_holds('procurement.packages.manage')) THEN
        RAISE EXCEPTION 'permission_required: procurement.requests.create' USING ERRCODE = 'WS403';
      END IF;
      IF r.status = 'cancelled' THEN RETURN r; END IF;
      IF r.status = 'rejected' THEN RAISE EXCEPTION 'request_closed: %', r.status USING ERRCODE = 'WS409'; END IF;
      IF app_private.proc_request_package(r.id) IS NOT NULL THEN RAISE EXCEPTION 'request_packaged: take it out of its package first' USING ERRCODE = 'WS409'; END IF;
      IF v_note IS NULL THEN RAISE EXCEPTION 'reason_required: say why it is cancelled' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_proc_requests SET status = 'cancelled', cancel_reason = v_note, version = version + 1, updated_by = me, updated_at = now()
       WHERE id = r.id RETURNING * INTO r;
      IF r.pm_handoff_id IS NOT NULL THEN
        BEGIN PERFORM app_private.handoff_refuse(r.pm_handoff_id, 'cancelled_by_procurement', v_note);
        EXCEPTION WHEN OTHERS THEN NULL; END;
      END IF;
    ELSE RAISE EXCEPTION 'unknown_action: %', p_action USING ERRCODE = 'WS422';
  END CASE;
  PERFORM app_private.proc_log('request', r.id, p_action, '{}'::jsonb, v_note);
  RETURN r;
END $$;

-- Takes on a company-paid repair from Property management: one request per repair. A repair the
-- company does not pay for is refused (not_company_paid), as is one already being bought.
CREATE FUNCTION app_private.proc_repair_take(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.proc_require('procurement.requests.view'); h public.app_handoffs; r public.app_proc_requests;
  v_repair uuid; v_bearer text; v_live text; v_scope text; v_unit text; v_building text; v_project uuid; v_cost text;
BEGIN
  -- The buyer takes repairs on: the person who will package and buy them, seeing every request
  -- (handoffs follow each role's scope, owner decision D-6).
  PERFORM app_private.proc_require('procurement.packages.manage');
  IF app_private.proc_scope('procurement.requests.view') <> 'all' THEN
    RAISE EXCEPTION 'permission_required: procurement.requests.view (all)' USING ERRCODE = 'WS403';
  END IF;
  PERFORM app_private.proc_require_on();
  h := app_private.handoff_lock(app_private.proc_uuid(p->>'handoff_id'));
  IF h.type <> 'pm_repair_buying' THEN RAISE EXCEPTION 'not_found: handoff' USING ERRCODE = 'WS404'; END IF;
  -- Acting follows the acting side's own key (20261111140400): the receiving key reaches this handoff.
  IF NOT app_private.handoff_side_reaches(h, 'to') THEN
    RAISE EXCEPTION 'permission_required: procurement.requests.view' USING ERRCODE = 'WS403';
  END IF;
  IF h.status IN ('accepted', 'answered') AND h.target_id IS NOT NULL THEN
    SELECT * INTO r FROM public.app_proc_requests WHERE id = h.target_id;
    RETURN jsonb_build_object('taken', true, 'repeated', true, 'request', app_private.proc_request_json(r, true));
  END IF;
  IF h.status = 'refused' THEN RETURN jsonb_build_object('taken', false, 'refused', true, 'code', h.refusal_code, 'repeated', true); END IF;
  IF h.status <> 'open' THEN RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409'; END IF;
  v_repair := coalesce(app_private.proc_uuid(h.payload->>'repair_id'), h.source_id);
  v_bearer := h.payload->>'cost_bearer';
  -- The repair as it stands now decides who pays (Property management's table, read by name).
  IF to_regclass('public.app_pm_requests') IS NOT NULL THEN
    EXECUTE 'SELECT to_jsonb(x)->>''cost_bearer'' FROM public.app_pm_requests x WHERE x.id = $1' INTO v_live USING v_repair;
  END IF;
  v_bearer := coalesce(v_live, v_bearer);
  IF v_bearer IS NULL OR v_bearer NOT IN ('office', 'company') THEN
    PERFORM app_private.handoff_refuse(h.id, 'not_company_paid',
      'Procurement buys company-paid repairs only; this repair is paid by ' || coalesce(v_bearer, 'nobody yet'));
    PERFORM app_private.proc_log('handoff', h.id, 'repair_refused', jsonb_build_object('code', 'not_company_paid', 'cost_bearer', v_bearer));
    RETURN jsonb_build_object('taken', false, 'refused', true, 'code', 'not_company_paid', 'repeated', false);
  END IF;
  v_scope := coalesce(app_private.proc_text(h.payload->>'scope', 2000), 'Repair');
  IF to_regclass('public.app_pm_units') IS NOT NULL AND app_private.proc_uuid(h.payload->>'unit_id') IS NOT NULL THEN
    EXECUTE 'SELECT coalesce(to_jsonb(u)->>''label'', to_jsonb(u)->>''unit_number'') FROM public.app_pm_units u WHERE u.id = $1'
      INTO v_unit USING app_private.proc_uuid(h.payload->>'unit_id');
  END IF;
  IF to_regclass('public.app_pm_buildings') IS NOT NULL AND app_private.proc_uuid(h.payload->>'building_id') IS NOT NULL THEN
    EXECUTE 'SELECT coalesce(to_jsonb(b)->>''building_number'', to_jsonb(b)->>''name_ar'', to_jsonb(b)->>''name_en'') FROM public.app_pm_buildings b WHERE b.id = $1'
      INTO v_building USING app_private.proc_uuid(h.payload->>'building_id');
  END IF;
  v_project := app_private.proc_uuid(h.payload->>'project_id');
  IF v_project IS NOT NULL AND NOT app_private.proc_is_project(v_project) THEN v_project := NULL; END IF;
  SELECT * INTO r FROM public.app_proc_requests WHERE pm_repair_id = v_repair AND status <> 'cancelled' FOR UPDATE;
  IF r.id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.app_proc_package_requests pr WHERE pr.request_id = r.id) THEN
      PERFORM app_private.handoff_refuse(h.id, 'repair_in_progress', 'Procurement is already buying this repair as ' || r.number || '; change it through the order');
      RETURN jsonb_build_object('taken', false, 'refused', true, 'code', 'repair_in_progress', 'repeated', false);
    END IF;
    -- A newer version of the same repair revises its request.
    UPDATE public.app_proc_requests SET title = left(v_scope, 160), pm_handoff_id = h.id, need_by = app_private.proc_date(h.payload->>'need_by'),
      unit_label = coalesce(v_unit, unit_label), building = coalesce(v_building, building), project_id = coalesce(v_project, project_id),
      version = version + 1, updated_by = me, updated_at = now()
     WHERE id = r.id RETURNING * INTO r;
    PERFORM app_private.proc_request_lines_set(r.id, jsonb_build_array(jsonb_build_object('description', left(v_scope, 300), 'qty', '1', 'unit', 'عمل · job')));
    PERFORM app_private.proc_log('request', r.id, 'repair_revised', jsonb_build_object('handoff_id', h.id, 'source_version', h.source_version));
  ELSE
    INSERT INTO public.app_proc_requests(number, title, origin, project_id, building, unit_label, pm_repair_id, pm_handoff_id, need_by, notes,
      status, requested_by, submitted_at, approved_by, approved_at, approval_mode, created_by, updated_by)
    VALUES (app_private.proc_next_number('request'), left(v_scope, 160), 'repair', v_project, v_building, v_unit, v_repair, h.id,
      app_private.proc_date(h.payload->>'need_by'),
      CASE WHEN h.payload->>'approved_cost' IS NOT NULL THEN 'Approved cost in Property management / التكلفة المعتمدة في إدارة الأملاك: ' || (h.payload->>'approved_cost') END,
      'approved', h.opened_by, now(), h.opened_by, now(), 'property', me, me)
    RETURNING * INTO r;
    PERFORM app_private.proc_request_lines_set(r.id, jsonb_build_array(jsonb_build_object('description', left(v_scope, 300), 'qty', '1', 'unit', 'عمل · job')));
    PERFORM app_private.proc_log('request', r.id, 'repair_taken', jsonb_build_object('handoff_id', h.id, 'repair_id', v_repair, 'number', r.number));
  END IF;
  PERFORM app_private.handoff_accept(h.id, 'app_proc_requests', r.id);
  PERFORM app_private.handoff_answer(h.id, 'request_created', jsonb_build_object('request_id', r.id, 'request_number', r.number), 'app_proc_requests', r.id);
  RETURN jsonb_build_object('taken', true, 'repeated', false, 'request', app_private.proc_request_json(r, true));
END $$;

-- Refuses a repair for another reason (a duplicate, not something to buy), with the reason.
CREATE FUNCTION app_private.proc_repair_refuse(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs; v_reason text := app_private.proc_text(p->>'reason', 500);
BEGIN
  PERFORM app_private.proc_require('procurement.requests.view');
  PERFORM app_private.proc_require('procurement.packages.manage');
  IF app_private.proc_scope('procurement.requests.view') <> 'all' THEN
    RAISE EXCEPTION 'permission_required: procurement.requests.view (all)' USING ERRCODE = 'WS403';
  END IF;
  PERFORM app_private.proc_require_on();
  IF v_reason IS NULL THEN RAISE EXCEPTION 'reason_required: say why it is refused' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO h FROM public.app_handoffs WHERE id = app_private.proc_uuid(p->>'handoff_id');
  IF h.id IS NULL OR h.type <> 'pm_repair_buying' THEN RAISE EXCEPTION 'not_found: handoff' USING ERRCODE = 'WS404'; END IF;
  IF NOT app_private.handoff_side_reaches(h, 'to') THEN
    RAISE EXCEPTION 'permission_required: procurement.requests.view' USING ERRCODE = 'WS403';
  END IF;
  h := app_private.handoff_refuse(h.id, 'refused_by_procurement', v_reason);
  PERFORM app_private.proc_log('handoff', h.id, 'repair_refused', jsonb_build_object('code', 'refused_by_procurement'), v_reason);
  RETURN jsonb_build_object('refused', true, 'code', 'refused_by_procurement');
END $$;

-- ---------------------------------------------------------------- packages
CREATE FUNCTION app_private.proc_void_awards(p_package uuid, p_quote uuid, p_reason text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE a public.app_proc_awards; n integer := 0;
BEGIN
  FOR a IN UPDATE public.app_proc_awards SET status = 'void', void_reason = p_reason, voided_at = now()
            WHERE package_id = p_package AND status IN ('recommended', 'approved') AND (p_quote IS NULL OR quote_id = p_quote)
            RETURNING * LOOP
    n := n + 1;
    PERFORM app_private.proc_log('award', a.id, 'voided', jsonb_build_object('package_id', p_package, 'quote_id', a.quote_id), p_reason);
  END LOOP;
  RETURN n;
END $$;

-- The lines suppliers quote on: the active lines of the package's live requests.
CREATE FUNCTION app_private.proc_package_lines(p_package uuid)
RETURNS TABLE (request_line_id uuid, request_id uuid, request_number text, line_no integer, description text, qty numeric, unit text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT l.id, r.id, r.number, l.line_no, l.description, l.qty, l.unit
    FROM public.app_proc_package_requests pr JOIN public.app_proc_requests r ON r.id = pr.request_id
    JOIN public.app_proc_request_lines l ON l.request_id = r.id AND l.status = 'active'
   WHERE pr.package_id = p_package AND pr.removed_at IS NULL
   ORDER BY r.number, l.line_no $$;

CREATE FUNCTION app_private.proc_package_save(p jsonb) RETURNS public.app_proc_packages
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.proc_require('procurement.packages.manage'); k public.app_proc_packages; v_id uuid := app_private.proc_uuid(p->>'id');
  rk text := app_private.proc_text(p->>'request_key', 120); v_title text := app_private.proc_text(p->>'title', 160);
  v_reqs uuid[]; v_old uuid[]; rq public.app_proc_requests; v_project uuid; v_cost text; v_first boolean := true;
  v_file uuid := app_private.proc_uuid(p->>'scope_file_id'); v_note text := app_private.proc_text(p->>'scope_note', 2000);
  scope_changed boolean := false; v_scope public.app_proc_package_scopes; x uuid;
BEGIN
  PERFORM app_private.proc_require_on();
  IF p ? 'request_ids' THEN
    IF jsonb_typeof(p->'request_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'request_ids') = 0 THEN
      RAISE EXCEPTION 'requests_required: choose at least one approved request' USING ERRCODE = 'WS422';
    END IF;
    SELECT array_agg(DISTINCT app_private.proc_uuid(e)) INTO v_reqs FROM jsonb_array_elements_text(p->'request_ids') e;
    IF EXISTS (SELECT 1 FROM unnest(v_reqs) z WHERE z IS NULL) THEN RAISE EXCEPTION 'requests_required: choose at least one approved request' USING ERRCODE = 'WS422'; END IF;
  END IF;
  IF v_id IS NULL THEN
    IF rk IS NOT NULL THEN
      SELECT * INTO k FROM public.app_proc_packages WHERE created_by = me AND request_key = rk;
      IF k.id IS NOT NULL THEN RETURN k; END IF;
    END IF;
    IF v_title IS NULL OR char_length(v_title) < 2 THEN RAISE EXCEPTION 'title_required: name the package' USING ERRCODE = 'WS422'; END IF;
    IF v_reqs IS NULL THEN RAISE EXCEPTION 'requests_required: choose at least one approved request' USING ERRCODE = 'WS422'; END IF;
  ELSE
    SELECT * INTO k FROM public.app_proc_packages WHERE id = v_id FOR UPDATE;
    IF k.id IS NULL THEN RAISE EXCEPTION 'not_found: package' USING ERRCODE = 'WS404'; END IF;
    IF (p->>'version')::integer IS DISTINCT FROM k.version THEN RAISE EXCEPTION 'stale_version: read it again' USING ERRCODE = 'WS409'; END IF;
    IF k.status <> 'open' THEN RAISE EXCEPTION 'package_closed: %', k.status USING ERRCODE = 'WS409'; END IF;
    IF p ? 'title' AND (v_title IS NULL OR char_length(v_title) < 2) THEN RAISE EXCEPTION 'title_required: name the package' USING ERRCODE = 'WS422'; END IF;
    SELECT coalesce(array_agg(request_id), '{}') INTO v_old FROM public.app_proc_package_requests WHERE package_id = k.id AND removed_at IS NULL;
  END IF;
  -- Every request: approved, in no other live package, and of one project and cost code.
  IF v_reqs IS NOT NULL THEN
    FOREACH x IN ARRAY v_reqs LOOP
      SELECT * INTO rq FROM public.app_proc_requests WHERE id = x FOR UPDATE;
      IF rq.id IS NULL THEN RAISE EXCEPTION 'not_found: request' USING ERRCODE = 'WS404'; END IF;
      IF rq.status <> 'approved' THEN RAISE EXCEPTION 'request_not_approved: %', rq.number USING ERRCODE = 'WS409'; END IF;
      IF EXISTS (SELECT 1 FROM public.app_proc_package_requests pr JOIN public.app_proc_packages pk ON pk.id = pr.package_id
                  WHERE pr.request_id = x AND pr.removed_at IS NULL AND pk.status <> 'cancelled' AND pk.id IS DISTINCT FROM v_id) THEN
        RAISE EXCEPTION 'request_packaged: %', rq.number USING ERRCODE = 'WS409';
      END IF;
      IF rq.cost_code IS NULL THEN RAISE EXCEPTION 'cost_code_required: %', rq.number USING ERRCODE = 'WS422'; END IF;
      IF v_first THEN v_project := rq.project_id; v_cost := rq.cost_code; v_first := false;
      ELSIF rq.project_id IS DISTINCT FROM v_project OR rq.cost_code IS DISTINCT FROM v_cost THEN
        RAISE EXCEPTION 'package_mixed: % has another project or cost code', rq.number USING ERRCODE = 'WS422';
      END IF;
    END LOOP;
  END IF;
  IF v_file IS NOT NULL AND NOT app_private.file_attachable(v_file) THEN
    RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded or can already open' USING ERRCODE = 'WS403';
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.app_proc_packages(number, title, project_id, cost_code, request_key, created_by, updated_by)
    VALUES (app_private.proc_next_number('package'), v_title, v_project, v_cost, rk, me, me) RETURNING * INTO k;
    FOREACH x IN ARRAY v_reqs LOOP
      INSERT INTO public.app_proc_package_requests(package_id, request_id, added_by) VALUES (k.id, x, me);
    END LOOP;
    INSERT INTO public.app_proc_package_scopes(package_id, version, file_id, note, request_ids, reason, created_by)
    VALUES (k.id, 1, v_file, v_note, v_reqs, NULL, me);
    PERFORM app_private.proc_attach('package', k.id, v_file, 'scope');
    PERFORM app_private.proc_log('package', k.id, 'created', jsonb_build_object('number', k.number, 'requests', to_jsonb(v_reqs)), NULL, rk);
    RETURN k;
  END IF;

  SELECT * INTO v_scope FROM public.app_proc_package_scopes WHERE package_id = k.id AND version = k.scope_version;
  IF v_reqs IS NOT NULL AND (SELECT array_agg(z ORDER BY z) FROM unnest(v_reqs) z) IS DISTINCT FROM (SELECT array_agg(z ORDER BY z) FROM unnest(v_old) z) THEN
    scope_changed := true;
    UPDATE public.app_proc_package_requests SET removed_at = now(), removed_by = me
     WHERE package_id = k.id AND removed_at IS NULL AND NOT (request_id = ANY (v_reqs));
    INSERT INTO public.app_proc_package_requests(package_id, request_id, added_by)
    SELECT k.id, z, me FROM unnest(v_reqs) z WHERE NOT (z = ANY (v_old));
  END IF;
  IF (p ? 'scope_file_id' AND v_file IS DISTINCT FROM v_scope.file_id) OR (p ? 'scope_note' AND v_note IS DISTINCT FROM v_scope.note) THEN
    scope_changed := true;
  END IF;
  UPDATE public.app_proc_packages SET title = CASE WHEN p ? 'title' THEN v_title ELSE title END,
    project_id = CASE WHEN v_reqs IS NOT NULL THEN v_project ELSE project_id END,
    cost_code = CASE WHEN v_reqs IS NOT NULL THEN v_cost ELSE cost_code END,
    scope_version = scope_version + CASE WHEN scope_changed THEN 1 ELSE 0 END,
    version = version + 1, updated_by = me, updated_at = now()
   WHERE id = k.id RETURNING * INTO k;
  IF scope_changed THEN
    INSERT INTO public.app_proc_package_scopes(package_id, version, file_id, note, request_ids, reason, created_by)
    VALUES (k.id, k.scope_version, CASE WHEN p ? 'scope_file_id' THEN v_file ELSE v_scope.file_id END,
      CASE WHEN p ? 'scope_note' THEN v_note ELSE v_scope.note END,
      coalesce(v_reqs, v_old), app_private.proc_text(p->>'reason', 500), me);
    IF p ? 'scope_file_id' THEN PERFORM app_private.proc_attach('package', k.id, v_file, 'scope'); END IF;
    PERFORM app_private.proc_void_awards(k.id, NULL, 'scope_changed');
    PERFORM app_private.proc_log('package', k.id, 'scope_changed', jsonb_build_object('scope_version', k.scope_version), app_private.proc_text(p->>'reason', 500));
  ELSE
    PERFORM app_private.proc_log('package', k.id, 'updated', jsonb_build_object('title', k.title));
  END IF;
  RETURN k;
END $$;

CREATE FUNCTION app_private.proc_package_cancel(p jsonb) RETURNS public.app_proc_packages
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.proc_require('procurement.packages.manage'); k public.app_proc_packages; v_reason text := app_private.proc_text(p->>'reason', 500);
BEGIN
  PERFORM app_private.proc_require_on();
  SELECT * INTO k FROM public.app_proc_packages WHERE id = app_private.proc_uuid(p->>'id') FOR UPDATE;
  IF k.id IS NULL THEN RAISE EXCEPTION 'not_found: package' USING ERRCODE = 'WS404'; END IF;
  IF k.status = 'cancelled' THEN RETURN k; END IF;
  IF (p->>'version')::integer IS DISTINCT FROM k.version THEN RAISE EXCEPTION 'stale_version: read it again' USING ERRCODE = 'WS409'; END IF;
  IF (app_private.proc_package_order(k.id)).id IS NOT NULL THEN RAISE EXCEPTION 'order_exists: cancel its order first' USING ERRCODE = 'WS409'; END IF;
  IF v_reason IS NULL THEN RAISE EXCEPTION 'reason_required: say why it is cancelled' USING ERRCODE = 'WS422'; END IF;
  UPDATE public.app_proc_packages SET status = 'cancelled', cancel_reason = v_reason, version = version + 1, updated_by = me, updated_at = now()
   WHERE id = k.id RETURNING * INTO k;
  -- Its requests go back to waiting for a package.
  UPDATE public.app_proc_package_requests SET removed_at = now(), removed_by = me WHERE package_id = k.id AND removed_at IS NULL;
  PERFORM app_private.proc_void_awards(k.id, NULL, 'package_cancelled');
  PERFORM app_private.proc_log('package', k.id, 'cancelled', '{}'::jsonb, v_reason);
  RETURN k;
END $$;

-- ---------------------------------------------------------------- quotes
CREATE FUNCTION app_private.proc_quote_save(p jsonb) RETURNS public.app_proc_quotes
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.proc_require('procurement.packages.manage'); k public.app_proc_packages; qt public.app_proc_quotes; cur public.app_proc_quotes;
  rk text := app_private.proc_text(p->>'request_key', 120); v_supplier uuid := app_private.proc_uuid(p->>'supplier_party_id');
  v_basis text := p->>'vat_basis'; v_rate numeric; v_received date; v_valid date; v_lead integer; v_file uuid := app_private.proc_uuid(p->>'original_file_id');
  l jsonb; pl record; v_price numeric; v_amount numeric; v_before numeric := 0; v_total_quoted numeric := 0; v_lines integer := 0; v_line uuid;
  v_rows jsonb := '{}'::jsonb;
BEGIN
  PERFORM app_private.proc_require_on();
  IF rk IS NOT NULL THEN
    SELECT * INTO qt FROM public.app_proc_quotes WHERE recorded_by = me AND request_key = rk;
    IF qt.id IS NOT NULL THEN RETURN qt; END IF;
  END IF;
  SELECT * INTO k FROM public.app_proc_packages WHERE id = app_private.proc_uuid(p->>'package_id') FOR UPDATE;
  IF k.id IS NULL THEN RAISE EXCEPTION 'not_found: package' USING ERRCODE = 'WS404'; END IF;
  IF k.status <> 'open' THEN RAISE EXCEPTION 'package_closed: %', k.status USING ERRCODE = 'WS409'; END IF;
  IF (app_private.proc_package_order(k.id)).status = 'issued' THEN RAISE EXCEPTION 'package_ordered: its order is issued' USING ERRCODE = 'WS409'; END IF;
  PERFORM app_private.proc_supplier_usable(v_supplier);
  IF v_basis IS NULL OR v_basis NOT IN ('exclusive', 'inclusive') THEN RAISE EXCEPTION 'vat_basis_required: say whether the prices include VAT' USING ERRCODE = 'WS422'; END IF;
  v_rate := coalesce(app_private.proc_num(p->>'vat_rate'), app_private.proc_num(app_private.proc_settings()->>'default_vat_rate'), 15);
  IF v_rate < 0 OR v_rate > 100 OR v_rate <> round(v_rate, 2) THEN RAISE EXCEPTION 'vat_rate_invalid: a rate from 0 to 100' USING ERRCODE = 'WS422'; END IF;
  v_received := coalesce(app_private.proc_date(p->>'received_on'), app_private.gw_today());
  IF v_received > app_private.gw_today() THEN RAISE EXCEPTION 'date_invalid: the quote cannot be received in the future' USING ERRCODE = 'WS422'; END IF;
  v_valid := app_private.proc_date(p->>'valid_until');
  v_lead := CASE WHEN nullif(p->>'lead_time_days', '') IS NULL THEN NULL ELSE app_private.proc_num(p->>'lead_time_days')::integer END;
  IF v_lead IS NOT NULL AND (v_lead < 0 OR v_lead > 730) THEN RAISE EXCEPTION 'lead_time_invalid: 0 to 730 days' USING ERRCODE = 'WS422'; END IF;
  IF v_file IS NOT NULL AND NOT app_private.file_attachable(v_file) THEN
    RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded or can already open' USING ERRCODE = 'WS403';
  END IF;
  IF jsonb_typeof(p->'lines') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'quote_empty: price at least one line' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO cur FROM public.app_proc_quotes WHERE package_id = k.id AND supplier_party_id = v_supplier AND status = 'current' FOR UPDATE;
  IF app_private.proc_uuid(p->>'replaces_quote_id') IS NOT NULL AND app_private.proc_uuid(p->>'replaces_quote_id') IS DISTINCT FROM cur.id THEN
    RAISE EXCEPTION 'stale_version: this supplier''s quote changed; read it again' USING ERRCODE = 'WS409';
  END IF;
  -- Read every line first, so the quote is written once with its totals and never edited.
  FOR l IN SELECT * FROM jsonb_array_elements(p->'lines') LOOP
    v_line := app_private.proc_uuid(l->>'request_line_id');
    SELECT * INTO pl FROM app_private.proc_package_lines(k.id) x WHERE x.request_line_id = v_line;
    IF pl.request_line_id IS NULL THEN RAISE EXCEPTION 'line_unknown: a quoted line is not in this package' USING ERRCODE = 'WS422'; END IF;
    IF v_rows ? v_line::text THEN RAISE EXCEPTION 'line_unknown: a line is quoted twice' USING ERRCODE = 'WS422'; END IF;
    IF nullif(btrim(coalesce(l->>'unit_price', '')), '') IS NULL THEN
      v_rows := v_rows || jsonb_build_object(v_line::text, jsonb_build_object('qty', pl.qty, 'note', app_private.proc_text(l->>'note', 500)));
      CONTINUE;
    END IF;
    v_price := app_private.proc_price(l->>'unit_price');
    IF v_price IS NULL THEN RAISE EXCEPTION 'price_invalid: line %', pl.line_no USING ERRCODE = 'WS422'; END IF;
    v_amount := CASE WHEN v_basis = 'exclusive' THEN round(pl.qty * v_price, 2) ELSE round(pl.qty * v_price / (1 + v_rate / 100), 2) END;
    v_rows := v_rows || jsonb_build_object(v_line::text, jsonb_build_object('qty', pl.qty, 'quoted', v_price,
      'unit_price', CASE WHEN v_basis = 'exclusive' THEN v_price ELSE round(v_price / (1 + v_rate / 100), 4) END,
      'amount', v_amount, 'note', app_private.proc_text(l->>'note', 500)));
    v_lines := v_lines + 1;
    v_before := v_before + v_amount;
    v_total_quoted := v_total_quoted + pl.qty * v_price;
  END LOOP;
  IF v_lines = 0 THEN RAISE EXCEPTION 'quote_empty: price at least one line' USING ERRCODE = 'WS422'; END IF;
  IF cur.id IS NOT NULL THEN
    UPDATE public.app_proc_quotes SET status = 'superseded' WHERE id = cur.id;
    PERFORM app_private.proc_void_awards(k.id, cur.id, 'quote_revised');
  END IF;
  -- Prices with VAT keep the supplier's own total; prices without VAT add it.
  INSERT INTO public.app_proc_quotes(package_id, supplier_party_id, version_no, scope_version, vat_basis, vat_rate, lead_time_days, valid_until,
    received_on, reference, exclusions, original_file_id, before_vat, vat, total, request_key, recorded_by)
  VALUES (k.id, v_supplier, coalesce((SELECT max(version_no) FROM public.app_proc_quotes WHERE package_id = k.id AND supplier_party_id = v_supplier), 0) + 1,
    k.scope_version, v_basis, v_rate, v_lead, v_valid, v_received, app_private.proc_text(p->>'reference', 80), app_private.proc_text(p->>'exclusions', 2000),
    v_file, v_before,
    CASE WHEN v_basis = 'exclusive' THEN app_private.proc_vat(v_before, v_rate) ELSE round(v_total_quoted, 2) - v_before END,
    CASE WHEN v_basis = 'exclusive' THEN v_before + app_private.proc_vat(v_before, v_rate) ELSE round(v_total_quoted, 2) END, rk, me)
  RETURNING * INTO qt;
  INSERT INTO public.app_proc_quote_lines(quote_id, request_line_id, qty, unit_price_quoted, unit_price, amount, note)
  SELECT qt.id, e.key::uuid, (e.value->>'qty')::numeric, (e.value->>'quoted')::numeric, (e.value->>'unit_price')::numeric,
         (e.value->>'amount')::numeric, e.value->>'note'
    FROM jsonb_each(v_rows) e;
  PERFORM app_private.proc_attach('quote', qt.id, v_file, 'quote');
  PERFORM app_private.proc_log('quote', qt.id, CASE WHEN cur.id IS NULL THEN 'recorded' ELSE 'revised' END,
    jsonb_build_object('package_id', k.id, 'supplier_party_id', v_supplier, 'version_no', qt.version_no, 'scope_version', qt.scope_version,
      'amount', app_private.proc_amount(qt.before_vat, qt.vat_rate, qt.vat, qt.total), 'replaces', cur.id), NULL, rk);
  RETURN qt;
END $$;

CREATE FUNCTION app_private.proc_quote_withdraw(p jsonb) RETURNS public.app_proc_quotes
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE qt public.app_proc_quotes; v_reason text := app_private.proc_text(p->>'reason', 500);
BEGIN
  PERFORM app_private.proc_require('procurement.packages.manage');
  PERFORM app_private.proc_require_on();
  SELECT * INTO qt FROM public.app_proc_quotes WHERE id = app_private.proc_uuid(p->>'quote_id') FOR UPDATE;
  IF qt.id IS NULL THEN RAISE EXCEPTION 'not_found: quote' USING ERRCODE = 'WS404'; END IF;
  IF qt.status = 'withdrawn' THEN RETURN qt; END IF;
  IF qt.status <> 'current' THEN RAISE EXCEPTION 'quote_not_current: a newer version exists' USING ERRCODE = 'WS409'; END IF;
  IF (app_private.proc_package_order(qt.package_id)).status = 'issued' THEN RAISE EXCEPTION 'package_ordered: its order is issued' USING ERRCODE = 'WS409'; END IF;
  IF v_reason IS NULL THEN RAISE EXCEPTION 'reason_required: say why it is withdrawn' USING ERRCODE = 'WS422'; END IF;
  UPDATE public.app_proc_quotes SET status = 'withdrawn', withdraw_reason = v_reason WHERE id = qt.id RETURNING * INTO qt;
  PERFORM app_private.proc_void_awards(qt.package_id, qt.id, 'quote_withdrawn');
  PERFORM app_private.proc_log('quote', qt.id, 'withdrawn', '{}'::jsonb, v_reason);
  RETURN qt;
END $$;

CREATE FUNCTION app_private.proc_quote_adjust(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.proc_require('procurement.packages.manage'); qt public.app_proc_quotes; a public.app_proc_quote_adjustments;
  v_amount numeric := app_private.proc_num(p->>'amount'); v_reason text := app_private.proc_text(p->>'reason', 500); v_line uuid := app_private.proc_uuid(p->>'request_line_id');
BEGIN
  PERFORM app_private.proc_require_on();
  IF app_private.proc_uuid(p->>'adjustment_id') IS NOT NULL THEN
    SELECT * INTO a FROM public.app_proc_quote_adjustments WHERE id = app_private.proc_uuid(p->>'adjustment_id') FOR UPDATE;
    IF a.id IS NULL THEN RAISE EXCEPTION 'not_found: adjustment' USING ERRCODE = 'WS404'; END IF;
    IF a.withdrawn_at IS NOT NULL THEN RETURN to_jsonb(a); END IF;
    IF v_reason IS NULL THEN RAISE EXCEPTION 'reason_required: say why it is withdrawn' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_proc_quote_adjustments SET withdrawn_by = me, withdrawn_at = now(), withdraw_reason = v_reason WHERE id = a.id RETURNING * INTO a;
    PERFORM app_private.proc_log('quote', a.quote_id, 'adjustment_withdrawn', jsonb_build_object('adjustment_id', a.id), v_reason);
    RETURN to_jsonb(a);
  END IF;
  SELECT * INTO qt FROM public.app_proc_quotes WHERE id = app_private.proc_uuid(p->>'quote_id');
  IF qt.id IS NULL THEN RAISE EXCEPTION 'not_found: quote' USING ERRCODE = 'WS404'; END IF;
  IF qt.status <> 'current' THEN RAISE EXCEPTION 'quote_not_current: a newer version exists' USING ERRCODE = 'WS409'; END IF;
  IF v_amount IS NULL OR v_amount = 0 OR v_amount <> round(v_amount, 2) THEN RAISE EXCEPTION 'amount_invalid: an amount before VAT, not zero' USING ERRCODE = 'WS422'; END IF;
  IF v_reason IS NULL OR char_length(v_reason) < 3 THEN RAISE EXCEPTION 'reason_required: say why the comparison is adjusted' USING ERRCODE = 'WS422'; END IF;
  IF v_line IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_proc_quote_lines x WHERE x.quote_id = qt.id AND x.request_line_id = v_line) THEN
    RAISE EXCEPTION 'line_unknown: the line is not on this quote' USING ERRCODE = 'WS422';
  END IF;
  INSERT INTO public.app_proc_quote_adjustments(quote_id, request_line_id, amount, reason, added_by) VALUES (qt.id, v_line, v_amount, v_reason, me) RETURNING * INTO a;
  PERFORM app_private.proc_log('quote', qt.id, 'adjusted', jsonb_build_object('adjustment_id', a.id, 'amount', a.amount, 'request_line_id', v_line), v_reason);
  RETURN to_jsonb(a);
END $$;

-- ---------------------------------------------------------------- awards
-- An award stands for the package's current scope and the supplier's current quote.
CREATE FUNCTION app_private.proc_award_current(a public.app_proc_awards) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT a.id IS NOT NULL AND EXISTS (SELECT 1 FROM public.app_proc_packages k JOIN public.app_proc_quotes q ON q.id = a.quote_id
    WHERE k.id = a.package_id AND k.scope_version = a.scope_version AND q.status = 'current' AND q.scope_version = a.scope_version
      AND q.version_no = a.quote_version) $$;

CREATE FUNCTION app_private.proc_award_recommend(p jsonb) RETURNS public.app_proc_awards
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.proc_require('procurement.packages.manage'); k public.app_proc_packages; qt public.app_proc_quotes; a public.app_proc_awards;
  v_reason text := app_private.proc_text(p->>'reason', 1000); v_single text := app_private.proc_text(p->>'single_source_reason', 1000); n integer;
BEGIN
  PERFORM app_private.proc_require_on();
  SELECT * INTO k FROM public.app_proc_packages WHERE id = app_private.proc_uuid(p->>'package_id') FOR UPDATE;
  IF k.id IS NULL THEN RAISE EXCEPTION 'not_found: package' USING ERRCODE = 'WS404'; END IF;
  IF k.status <> 'open' THEN RAISE EXCEPTION 'package_closed: %', k.status USING ERRCODE = 'WS409'; END IF;
  SELECT * INTO qt FROM public.app_proc_quotes WHERE id = app_private.proc_uuid(p->>'quote_id');
  IF qt.id IS NULL OR qt.package_id <> k.id THEN RAISE EXCEPTION 'not_found: quote' USING ERRCODE = 'WS404'; END IF;
  IF qt.status <> 'current' OR qt.scope_version <> k.scope_version THEN
    RAISE EXCEPTION 'quote_not_current: the quote is not on the package''s current scope' USING ERRCODE = 'WS409';
  END IF;
  PERFORM app_private.proc_supplier_usable(qt.supplier_party_id);
  SELECT * INTO a FROM public.app_proc_awards WHERE package_id = k.id AND status IN ('recommended', 'approved');
  IF a.id IS NOT NULL THEN
    IF a.status = 'recommended' AND a.quote_id = qt.id AND a.recommended_by = me THEN RETURN a; END IF;
    RAISE EXCEPTION '%', CASE WHEN a.status = 'approved' THEN 'award_exists: an award is already approved; withdraw it first'
      ELSE 'award_pending: a recommendation waits for approval; withdraw it first' END USING ERRCODE = 'WS409';
  END IF;
  IF v_reason IS NULL OR char_length(v_reason) < 3 THEN RAISE EXCEPTION 'reason_required: say why this supplier' USING ERRCODE = 'WS422'; END IF;
  SELECT count(*) INTO n FROM public.app_proc_quotes WHERE package_id = k.id AND status = 'current' AND scope_version = k.scope_version;
  IF n = 1 AND coalesce((app_private.proc_settings()->>'single_source_reason_required')::boolean, true) AND v_single IS NULL THEN
    RAISE EXCEPTION 'single_source_reason_required: only one quote; say why no other was sought' USING ERRCODE = 'WS422';
  END IF;
  INSERT INTO public.app_proc_awards(package_id, scope_version, quote_id, quote_version, supplier_party_id, reason, single_source, single_source_reason, recommended_by)
  VALUES (k.id, k.scope_version, qt.id, qt.version_no, qt.supplier_party_id, v_reason, n = 1, CASE WHEN n = 1 THEN v_single END, me)
  RETURNING * INTO a;
  PERFORM app_private.proc_log('award', a.id, 'recommended', jsonb_build_object('package_id', k.id, 'quote_id', qt.id, 'quote_version', qt.version_no,
    'scope_version', k.scope_version, 'single_source', n = 1), v_reason);
  RETURN a;
END $$;

CREATE FUNCTION app_private.proc_award_decide(p jsonb) RETURNS public.app_proc_awards
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.proc_require('procurement.awards.approve'); a public.app_proc_awards; v_ok boolean := coalesce((p->>'approve')::boolean, false);
  v_note text := app_private.proc_text(p->>'note', 1000);
BEGIN
  PERFORM app_private.proc_require_on();
  SELECT * INTO a FROM public.app_proc_awards WHERE id = app_private.proc_uuid(p->>'award_id') FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'not_found: award' USING ERRCODE = 'WS404'; END IF;
  IF (a.status = 'approved' AND v_ok) OR (a.status = 'rejected' AND NOT v_ok) THEN RETURN a; END IF;
  IF a.status <> 'recommended' THEN RAISE EXCEPTION 'award_closed: %', a.status USING ERRCODE = 'WS409'; END IF;
  IF NOT app_private.proc_award_current(a) THEN RAISE EXCEPTION 'award_not_current: the scope or the quote changed since it was recommended' USING ERRCODE = 'WS409'; END IF;
  IF a.recommended_by = me THEN RAISE EXCEPTION 'own_recommendation: someone other than who recommended it approves it' USING ERRCODE = 'WS403'; END IF;
  IF EXISTS (SELECT 1 FROM public.app_proc_package_requests pr JOIN public.app_proc_requests r ON r.id = pr.request_id
              WHERE pr.package_id = a.package_id AND pr.removed_at IS NULL AND me IN (r.requested_by, r.created_by)) THEN
    RAISE EXCEPTION 'own_request: you raised a request in this package, so someone else approves its award' USING ERRCODE = 'WS403';
  END IF;
  IF NOT v_ok AND v_note IS NULL THEN RAISE EXCEPTION 'reason_required: say why it is rejected' USING ERRCODE = 'WS422'; END IF;
  UPDATE public.app_proc_awards SET status = CASE WHEN v_ok THEN 'approved' ELSE 'rejected' END, decided_by = me, decided_at = now(), decision_note = v_note
   WHERE id = a.id RETURNING * INTO a;
  PERFORM app_private.proc_log('award', a.id, CASE WHEN v_ok THEN 'approved' ELSE 'rejected' END, jsonb_build_object('package_id', a.package_id), v_note);
  RETURN a;
END $$;

CREATE FUNCTION app_private.proc_award_withdraw(p jsonb) RETURNS public.app_proc_awards
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE a public.app_proc_awards; v_reason text := app_private.proc_text(p->>'reason', 500);
BEGIN
  PERFORM app_private.proc_require('procurement.packages.manage');
  PERFORM app_private.proc_require_on();
  SELECT * INTO a FROM public.app_proc_awards WHERE id = app_private.proc_uuid(p->>'award_id') FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'not_found: award' USING ERRCODE = 'WS404'; END IF;
  IF a.status = 'void' THEN RETURN a; END IF;
  IF a.status NOT IN ('recommended', 'approved') THEN RAISE EXCEPTION 'award_closed: %', a.status USING ERRCODE = 'WS409'; END IF;
  IF EXISTS (SELECT 1 FROM public.app_proc_orders o WHERE o.award_id = a.id AND o.status = 'issued') THEN
    RAISE EXCEPTION 'order_issued: its order is issued; change it through a variation' USING ERRCODE = 'WS409';
  END IF;
  IF v_reason IS NULL THEN RAISE EXCEPTION 'reason_required: say why it is withdrawn' USING ERRCODE = 'WS422'; END IF;
  UPDATE public.app_proc_awards SET status = 'void', void_reason = v_reason, voided_at = now() WHERE id = a.id RETURNING * INTO a;
  PERFORM app_private.proc_log('award', a.id, 'withdrawn', jsonb_build_object('package_id', a.package_id), v_reason);
  RETURN a;
END $$;

CREATE FUNCTION app_private.proc_award_json(a public.app_proc_awards) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN a.id IS NULL THEN NULL ELSE jsonb_build_object('id', a.id, 'package_id', a.package_id, 'scope_version', a.scope_version,
    'quote_id', a.quote_id, 'quote_version', a.quote_version, 'supplier', app_private.proc_supplier_json(a.supplier_party_id), 'status', a.status,
    'reason', a.reason, 'single_source', a.single_source, 'single_source_reason', a.single_source_reason,
    'recommended_by', app_private.person_json(a.recommended_by), 'recommended_at', a.recommended_at,
    'decided_by', app_private.person_json(a.decided_by), 'decided_at', a.decided_at, 'decision_note', a.decision_note,
    'void_reason', a.void_reason, 'current', app_private.proc_award_current(a)) END $$;

-- The comparison: each supplier's current quote line by line as received, beside the adjusted
-- total compared. The lowest complete quote on the current scope is marked.
CREATE FUNCTION app_private.proc_comparison(p_package uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE k public.app_proc_packages; v_lines jsonb; v_quotes jsonb; v_low numeric;
BEGIN
  SELECT * INTO k FROM public.app_proc_packages WHERE id = p_package;
  SELECT coalesce(jsonb_agg(jsonb_build_object('request_line_id', x.request_line_id, 'request_id', x.request_id, 'request_number', x.request_number,
      'line_no', x.line_no, 'description', x.description, 'qty', app_private.proc_qty_text(x.qty), 'unit', x.unit)), '[]'::jsonb)
    INTO v_lines FROM app_private.proc_package_lines(p_package) x;
  WITH q AS (
    SELECT q.*, coalesce((SELECT sum(a.amount) FROM public.app_proc_quote_adjustments a WHERE a.quote_id = q.id AND a.withdrawn_at IS NULL), 0) AS adj,
      (SELECT count(*) FROM app_private.proc_package_lines(p_package) pl
        WHERE NOT EXISTS (SELECT 1 FROM public.app_proc_quote_lines ql WHERE ql.quote_id = q.id AND ql.request_line_id = pl.request_line_id AND ql.amount IS NOT NULL)) AS missing
      FROM public.app_proc_quotes q WHERE q.package_id = p_package AND q.status = 'current')
  SELECT min(before_vat + adj) FILTER (WHERE missing = 0 AND scope_version = k.scope_version),
    coalesce(jsonb_agg(jsonb_build_object('quote_id', q.id, 'supplier', app_private.proc_supplier_json(q.supplier_party_id), 'version_no', q.version_no,
      'scope_version', q.scope_version, 'on_current_scope', q.scope_version = k.scope_version, 'vat_basis', q.vat_basis,
      'lead_time_days', q.lead_time_days, 'valid_until', q.valid_until, 'received_on', q.received_on, 'reference', q.reference,
      'exclusions', q.exclusions, 'original_file_id', q.original_file_id,
      'amount', app_private.proc_amount(q.before_vat, q.vat_rate, q.vat, q.total),
      'adjustments_total', to_char(q.adj, 'FM999999999990.00'),
      'compared_before_vat', to_char(q.before_vat + q.adj, 'FM999999999990.00'), 'missing_lines', q.missing,
      'adjustments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'request_line_id', a.request_line_id, 'amount', to_char(a.amount, 'FM999999999990.00'),
          'reason', a.reason, 'by', app_private.person_json(a.added_by), 'at', a.added_at, 'withdrawn_at', a.withdrawn_at, 'withdraw_reason', a.withdraw_reason) ORDER BY a.added_at)
        FROM public.app_proc_quote_adjustments a WHERE a.quote_id = q.id), '[]'::jsonb),
      'lines', coalesce((SELECT jsonb_object_agg(ql.request_line_id::text, jsonb_build_object('unit_price_quoted', app_private.proc_price_text(ql.unit_price_quoted),
          'unit_price', app_private.proc_price_text(ql.unit_price), 'amount', to_char(ql.amount, 'FM999999999990.00'), 'note', ql.note))
        FROM public.app_proc_quote_lines ql WHERE ql.quote_id = q.id), '{}'::jsonb)) ORDER BY q.before_vat + q.adj), '[]'::jsonb)
    INTO v_low, v_quotes FROM q;
  RETURN jsonb_build_object('lines', v_lines, 'quotes', (SELECT coalesce(jsonb_agg(e || jsonb_build_object('lowest',
      v_low IS NOT NULL AND (e->>'missing_lines')::integer = 0 AND (e->>'on_current_scope')::boolean AND (e->>'compared_before_vat')::numeric = v_low)), '[]'::jsonb)
    FROM jsonb_array_elements(v_quotes) e));
END $$;

-- ---------------------------------------------------------------- orders
CREATE FUNCTION app_private.proc_order_lines_json(p_order uuid, p_prices boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'line_no', l.line_no, 'request_line_id', l.request_line_id, 'description', l.description,
      'qty', app_private.proc_qty_text(l.qty), 'issued_qty', app_private.proc_qty_text(l.issued_qty), 'unit', l.unit,
      'unit_price', CASE WHEN p_prices THEN app_private.proc_price_text(l.unit_price) END,
      'amount', CASE WHEN p_prices THEN to_char(l.amount, 'FM999999999990.00') END,
      'delivered', app_private.proc_qty_text(t.delivered), 'accepted', app_private.proc_qty_text(t.accepted),
      'held', app_private.proc_qty_text(t.held), 'rejected', app_private.proc_qty_text(t.rejected),
      'open', app_private.proc_qty_text(greatest(l.issued_qty - t.accepted, 0))) ORDER BY l.line_no), '[]'::jsonb)
    FROM public.app_proc_order_lines l JOIN app_private.proc_line_totals(p_order) t ON t.order_line_id = l.id WHERE l.order_id = p_order $$;

-- The frozen copy of an order version that Finance and Legal work from.
CREATE FUNCTION app_private.proc_order_snapshot(o public.app_proc_orders) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('order_id', o.id, 'order_number', o.number, 'order_version', o.version, 'project_id', o.project_id,
    'cost_code', o.cost_code, 'supplier_party_id', o.supplier_party_id, 'terms_mode', o.terms_mode, 'standard_terms', o.standard_terms,
    'terms_file_id', o.terms_file_id, 'amount', app_private.proc_amount(o.before_vat, o.vat_rate, o.vat, o.total),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('line_id', l.id, 'description', l.description, 'qty', app_private.proc_qty_text(l.qty),
        'unit', l.unit, 'unit_price', app_private.proc_price_text(l.unit_price), 'amount', to_char(l.amount, 'FM999999999990.00')) ORDER BY l.line_no)
      FROM public.app_proc_order_lines l WHERE l.order_id = o.id AND l.qty > 0), '[]'::jsonb)) $$;

-- Totals from the lines; VAT on the total before VAT.
CREATE FUNCTION app_private.proc_order_totals(p_order uuid) RETURNS public.app_proc_orders
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_proc_orders; v_before numeric;
BEGIN
  SELECT coalesce(sum(amount), 0) INTO v_before FROM public.app_proc_order_lines WHERE order_id = p_order;
  UPDATE public.app_proc_orders SET before_vat = v_before, vat = app_private.proc_vat(v_before, vat_rate),
    total = v_before + app_private.proc_vat(v_before, vat_rate) WHERE id = p_order RETURNING * INTO o;
  RETURN o;
END $$;

-- A new version of an order: what was sent for the earlier one is withdrawn, so Finance and
-- Legal never answer a version that no longer exists.
-- Does the caller's sending key reach every handoff this order has waiting with Finance or Legal?
-- A new version or a cancellation withdraws them, and withdrawing follows the sending side's own
-- key (20261111140400): at 'own' the ones you sent or worked on, at 'team' your team's.
CREATE FUNCTION app_private.proc_order_sent_reached(p_order uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.app_handoffs h WHERE h.type IN ('proc_funding', 'proc_legal') AND h.source_id = p_order
                       AND h.status IN ('open', 'accepted') AND NOT app_private.handoff_side_reaches(h, 'from')) $$;

CREATE FUNCTION app_private.proc_order_require_sent_reached(p_order uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.proc_order_sent_reached(p_order) THEN
    RAISE EXCEPTION 'sent_out_of_reach: someone outside your reach sent this order to Finance or Legal' USING ERRCODE = 'WS403';
  END IF;
END $$;

CREATE FUNCTION app_private.proc_order_new_version(p_order uuid, p_reason text) RETURNS public.app_proc_orders
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_proc_orders; h public.app_handoffs;
BEGIN
  PERFORM app_private.proc_order_require_sent_reached(p_order);
  UPDATE public.app_proc_orders SET version = version + 1, updated_by = app_private.proc_actor(), updated_at = now() WHERE id = p_order;
  o := app_private.proc_order_totals(p_order);
  INSERT INTO public.app_proc_order_versions(order_id, version, snapshot, reason, created_by)
  VALUES (o.id, o.version, app_private.proc_order_snapshot(o), p_reason, app_private.proc_actor());
  FOR h IN SELECT * FROM public.app_handoffs WHERE source_id = o.id AND type IN ('proc_funding', 'proc_legal')
            AND source_version < o.version AND status IN ('open', 'accepted') LOOP
    PERFORM app_private.handoff_withdraw(h.id, 'Order changed to version ' || o.version || ': ' || coalesce(p_reason, ''));
  END LOOP;
  RETURN o;
END $$;

-- Is the order on Legal's current standard terms, at or under the exemption limit?
CREATE FUNCTION app_private.proc_order_exempt(o public.app_proc_orders, p_ctx jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cur jsonb := CASE WHEN p_ctx ? 'gates' THEN nullif(p_ctx->'gates'->'terms', 'null'::jsonb) ELSE app_private.proc_standard_terms() END;
  lim numeric := app_private.proc_num(CASE WHEN p_ctx ? 'gates' THEN p_ctx->'gates'->>'limit'
                                           ELSE app_private.proc_settings()->>'legal_exemption_limit' END);
BEGIN
  IF o.terms_mode <> 'standard' THEN RETURN jsonb_build_object('exempt', false, 'why', 'custom_terms'); END IF;
  IF cur IS NULL THEN RETURN jsonb_build_object('exempt', false, 'why', 'no_standard_terms'); END IF;
  IF o.standard_terms->>'version' IS DISTINCT FROM cur->>'version' OR o.standard_terms->>'sha256' IS DISTINCT FROM cur->>'sha256' THEN
    RETURN jsonb_build_object('exempt', false, 'why', 'standard_terms_outdated');
  END IF;
  IF lim IS NULL THEN RETURN jsonb_build_object('exempt', false, 'why', 'no_limit'); END IF;
  IF o.total > lim THEN RETURN jsonb_build_object('exempt', false, 'why', 'over_limit', 'limit', to_char(lim, 'FM999999999990.00')); END IF;
  RETURN jsonb_build_object('exempt', true, 'why', 'standard_terms_within_limit', 'limit', to_char(lim, 'FM999999999990.00'));
END $$;

-- What every order's gates read, worked out once for a list: Legal's current terms, the exemption
-- limit, and whether Finance and Legal answer in the app.
CREATE FUNCTION app_private.proc_gate_ctx() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('gates', jsonb_build_object('terms', app_private.proc_standard_terms(),
    'limit', app_private.proc_settings()->>'legal_exemption_limit',
    'funding_live', app_private.handoff_receiver_live('proc_funding'), 'legal_live', app_private.handoff_receiver_live('proc_legal'))) $$;

CREATE FUNCTION app_private.proc_order_handoff(p_order uuid, p_version integer, p_type text) RETURNS public.app_handoffs
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT h.* FROM public.app_handoffs h WHERE h.type = p_type AND h.source_id = p_order AND h.source_version = p_version $$;

-- What stands between an order version and its issue, with a code for each blocker.
CREATE FUNCTION app_private.proc_order_gates(o public.app_proc_orders, p_ctx jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE a public.app_proc_awards; hf public.app_handoffs; hl public.app_handoffs; ex jsonb; v_award text; v_fund text; v_legal text;
  blockers text[] := '{}'; pending boolean := o.status = 'draft' OR (o.status = 'issued' AND o.version > o.issued_version);
  fund_live boolean; legal_live boolean;
BEGIN
  SELECT * INTO a FROM public.app_proc_awards WHERE id = o.award_id;
  v_award := CASE WHEN a.status = 'approved' AND app_private.proc_award_current(a) THEN 'approved'
                  WHEN o.status = 'issued' AND a.status = 'approved' THEN 'approved' ELSE 'not_current' END;
  hf := app_private.proc_order_handoff(o.id, o.version, 'proc_funding');
  v_fund := CASE WHEN hf.id IS NULL THEN 'not_sent'
                 WHEN hf.status = 'answered' AND hf.answered_mode = 'manual' THEN 'manual'
                 WHEN hf.status = 'answered' AND hf.outcome = 'reserved' THEN 'reserved'
                 WHEN hf.status = 'answered' AND hf.outcome = 'held' THEN 'held'
                 WHEN hf.status IN ('open', 'accepted') THEN 'waiting'
                 ELSE hf.status END;
  ex := app_private.proc_order_exempt(o, p_ctx);
  IF (ex->>'exempt')::boolean THEN v_legal := 'exempt';
  ELSE
    hl := app_private.proc_order_handoff(o.id, o.version, 'proc_legal');
    v_legal := CASE WHEN hl.id IS NULL THEN 'not_sent'
                    WHEN hl.status = 'answered' AND hl.answered_mode = 'manual' THEN 'manual'
                    WHEN hl.status = 'answered' AND hl.outcome IN ('cleared', 'cleared_with_conditions') THEN 'cleared'
                    WHEN hl.status = 'answered' AND hl.outcome = 'changes_required' THEN 'changes_required'
                    WHEN hl.status IN ('open', 'accepted') THEN 'waiting'
                    ELSE hl.status END;
  END IF;
  IF pending THEN
    IF v_award <> 'approved' THEN blockers := array_append(blockers, 'award_not_current'::text); END IF;
    IF v_fund = 'not_sent' THEN blockers := array_append(blockers, 'funding_not_sent'::text);
    ELSIF v_fund = 'waiting' THEN blockers := array_append(blockers, 'awaiting_finance'::text);
    ELSIF v_fund = 'held' THEN blockers := array_append(blockers, 'finance_held'::text);
    ELSIF v_fund NOT IN ('reserved', 'manual') THEN blockers := array_append(blockers, 'funding_closed'::text); END IF;
    IF v_legal = 'not_sent' THEN blockers := array_append(blockers, 'legal_not_sent'::text);
    ELSIF v_legal = 'waiting' THEN blockers := array_append(blockers, 'awaiting_legal'::text);
    ELSIF v_legal = 'changes_required' THEN blockers := array_append(blockers, 'legal_changes_required'::text);
    ELSIF v_legal NOT IN ('exempt', 'cleared', 'manual') THEN blockers := array_append(blockers, 'legal_closed'::text); END IF;
    IF cardinality(blockers) = 0 THEN blockers := array_append(blockers, 'awaiting_file'::text); END IF;
  END IF;
  IF hf.id IS NOT NULL THEN
    fund_live := CASE WHEN p_ctx ? 'gates' THEN (p_ctx->'gates'->>'funding_live')::boolean ELSE app_private.handoff_receiver_live('proc_funding') END;
  END IF;
  IF hl.id IS NOT NULL THEN
    legal_live := CASE WHEN p_ctx ? 'gates' THEN (p_ctx->'gates'->>'legal_live')::boolean ELSE app_private.handoff_receiver_live('proc_legal') END;
  END IF;
  RETURN jsonb_build_object('award', v_award, 'funding', v_fund, 'legal', v_legal, 'exemption', ex, 'blockers', to_jsonb(blockers),
    'ready', pending AND blockers = ARRAY['awaiting_file'],
    'funding_handoff', CASE WHEN hf.id IS NULL THEN NULL ELSE jsonb_build_object('id', hf.id, 'status', hf.status, 'outcome', hf.outcome,
      'answer', hf.answer, 'answered_mode', hf.answered_mode, 'receiver_on', fund_live,
      'evidence_by', app_private.person_json(hf.evidence_by), 'evidence_date', hf.evidence_date, 'reason', hf.reason) END,
    'legal_handoff', CASE WHEN hl.id IS NULL THEN NULL ELSE jsonb_build_object('id', hl.id, 'status', hl.status, 'outcome', hl.outcome,
      'answer', hl.answer, 'answered_mode', hl.answered_mode, 'receiver_on', legal_live,
      'evidence_by', app_private.person_json(hl.evidence_by), 'evidence_date', hl.evidence_date, 'reason', hl.reason) END);
END $$;

CREATE FUNCTION app_private.proc_order_json(o public.app_proc_orders, p_detail boolean DEFAULT false, p_ctx jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE j jsonb; g jsonb := app_private.proc_order_gates(o, p_ctx); v_received text; issuer boolean; hi public.app_handoffs; reach boolean;
BEGIN
  SELECT CASE WHEN o.status <> 'issued' THEN NULL
              WHEN NOT EXISTS (SELECT 1 FROM public.app_proc_order_lines l JOIN app_private.proc_line_totals(o.id) t ON t.order_line_id = l.id WHERE t.delivered > 0) THEN 'not_delivered'
              WHEN EXISTS (SELECT 1 FROM public.app_proc_order_lines l JOIN app_private.proc_line_totals(o.id) t ON t.order_line_id = l.id WHERE t.accepted < l.issued_qty) THEN 'partly_received'
              ELSE 'received' END INTO v_received;
  j := jsonb_build_object('id', o.id, 'number', o.number, 'status', o.status, 'version', o.version, 'issued_version', o.issued_version,
    'reissue_needed', o.status = 'issued' AND o.version > o.issued_version, 'receiving', v_received,
    'package_id', o.package_id, 'award_id', o.award_id, 'supplier', app_private.proc_supplier_json(o.supplier_party_id),
    'project', app_private.proc_project_json(o.project_id), 'cost_code', o.cost_code,
    'amount', app_private.proc_amount(o.before_vat, o.vat_rate, o.vat, o.total), 'terms_mode', o.terms_mode, 'deliver_by', o.deliver_by,
    'gates', g, 'issued_at', o.issued_at, 'issued_by', app_private.person_json(o.issued_by), 'created_at', o.created_at,
    'created_by', app_private.person_json(o.created_by));
  IF p_detail THEN
    hi := app_private.proc_order_handoff(o.id, o.issued_version, 'proc_order_issued');
    issuer := app_private.proc_has(p_ctx, 'procurement.orders.issue') AND app_private.proc_has(p_ctx, 'procurement.orders.view');
    reach := app_private.proc_order_sent_reached(o.id);
    j := j || jsonb_build_object('standard_terms', o.standard_terms, 'current_standard_terms', app_private.proc_standard_terms(),
      'sent_reached', reach,
      'terms_file_id', o.terms_file_id, 'delivery_note', o.delivery_note, 'funding_mode', o.funding_mode, 'legal_mode', o.legal_mode,
      'issued_file_id', o.issued_file_id, 'cancel_reason', o.cancel_reason,
      'issued_handoff', CASE WHEN hi.id IS NULL THEN NULL ELSE jsonb_build_object('id', hi.id, 'status', hi.status, 'outcome', hi.outcome,
        'answered_mode', hi.answered_mode, 'version', hi.source_version) END,
      'lines', app_private.proc_order_lines_json(o.id, true),
      'versions', coalesce((SELECT jsonb_agg(jsonb_build_object('version', v.version, 'reason', v.reason, 'by', app_private.person_json(v.created_by),
          'at', v.created_at, 'amount', v.snapshot->'amount') ORDER BY v.version DESC) FROM public.app_proc_order_versions v WHERE v.order_id = o.id), '[]'::jsonb),
      'variations', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'base_version', x.base_version, 'changes', x.changes, 'reason', x.reason,
          'delta_before_vat', to_char(x.delta_before_vat, 'FM999999999990.00'), 'priced', x.priced, 'status', x.status,
          'proposed_by', app_private.person_json(x.proposed_by), 'proposed_at', x.proposed_at, 'decided_by', app_private.person_json(x.decided_by),
          'decided_at', x.decided_at, 'decision_note', x.decision_note, 'applied_version', x.applied_version) ORDER BY x.proposed_at DESC)
        FROM public.app_proc_variations x WHERE x.order_id = o.id), '[]'::jsonb),
      'receipts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'number', r.number, 'status', r.status, 'version', r.version,
          'delivered_on', r.delivered_on, 'finalised_at', r.finalised_at,
          'finance', (SELECT jsonb_build_object('status', h.status, 'outcome', h.outcome, 'answered_mode', h.answered_mode) FROM public.app_handoffs h WHERE h.id = r.handoff_id))
          ORDER BY r.created_at DESC) FROM public.app_proc_receipts r WHERE r.order_id = o.id AND r.status <> 'void'), '[]'::jsonb),
      'files', app_private.proc_files_json('order', o.id),
      'can', jsonb_build_object(
        'edit', issuer AND o.status = 'draft',
        'send', issuer AND (o.status = 'draft' OR (o.status = 'issued' AND o.version > o.issued_version)),
        'issue', issuer AND (g->>'ready')::boolean,
        'revise', issuer AND reach AND (o.status = 'draft' OR (o.status = 'issued' AND o.version > o.issued_version)),
        'cancel', issuer AND reach AND o.status = 'draft',
        'propose_variation', issuer AND o.status = 'issued' AND o.version = o.issued_version
          AND NOT EXISTS (SELECT 1 FROM public.app_proc_variations x WHERE x.order_id = o.id AND x.status = 'proposed'),
        'decide_variation', app_private.proc_has(p_ctx, 'procurement.awards.approve'),
        'history', app_private.proc_has(p_ctx, 'procurement.history.view')));
  END IF;
  RETURN j;
END $$;

-- Drafts the order from the package's approved award, or refreshes a draft whose award changed
-- (a new version: what was sent for the old one is withdrawn).
CREATE FUNCTION app_private.proc_order_draft(p jsonb) RETURNS public.app_proc_orders
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.proc_require('procurement.orders.issue'); k public.app_proc_packages; a public.app_proc_awards; qt public.app_proc_quotes;
  o public.app_proc_orders; st jsonb; n integer := 0; ql record;
BEGIN
  PERFORM app_private.proc_require('procurement.orders.view');
  PERFORM app_private.proc_require_on();
  SELECT * INTO k FROM public.app_proc_packages WHERE id = app_private.proc_uuid(p->>'package_id') FOR UPDATE;
  IF k.id IS NULL THEN RAISE EXCEPTION 'not_found: package' USING ERRCODE = 'WS404'; END IF;
  IF k.status = 'cancelled' THEN RAISE EXCEPTION 'package_closed: %', k.status USING ERRCODE = 'WS409'; END IF;
  SELECT * INTO a FROM public.app_proc_awards WHERE package_id = k.id AND status = 'approved';
  o := app_private.proc_package_order(k.id);
  IF o.id IS NOT NULL AND NOT app_private.proc_sees('procurement.orders.view', app_private.proc_order_people(o.id)) THEN
    RAISE EXCEPTION 'not_found: order' USING ERRCODE = 'WS404';
  END IF;
  IF o.id IS NOT NULL AND (o.status = 'issued' OR o.award_id = a.id) THEN RETURN o; END IF;
  IF a.id IS NULL OR NOT app_private.proc_award_current(a) THEN RAISE EXCEPTION 'award_not_current: approve an award on the current scope and quote first' USING ERRCODE = 'WS409'; END IF;
  PERFORM app_private.proc_supplier_usable(a.supplier_party_id);
  SELECT * INTO qt FROM public.app_proc_quotes WHERE id = a.quote_id;
  st := app_private.proc_standard_terms();
  IF o.id IS NULL THEN
    INSERT INTO public.app_proc_orders(number, package_id, award_id, supplier_party_id, project_id, cost_code, vat_rate, before_vat, vat, total,
      terms_mode, standard_terms, request_key, created_by, updated_by)
    VALUES (app_private.proc_next_number('order'), k.id, a.id, a.supplier_party_id, k.project_id, k.cost_code, qt.vat_rate, 0, 0, 0,
      CASE WHEN st IS NULL THEN 'custom' ELSE 'standard' END, st, app_private.proc_text(p->>'request_key', 120), me, me)
    RETURNING * INTO o;
  ELSE
    UPDATE public.app_proc_orders SET award_id = a.id, supplier_party_id = a.supplier_party_id, vat_rate = qt.vat_rate,
      project_id = k.project_id, cost_code = k.cost_code WHERE id = o.id;
    DELETE FROM public.app_proc_order_lines WHERE order_id = o.id;
  END IF;
  FOR ql IN SELECT pl.request_line_id, pl.description, pl.qty, pl.unit, x.unit_price, x.amount
              FROM app_private.proc_package_lines(k.id) pl JOIN public.app_proc_quote_lines x ON x.quote_id = qt.id AND x.request_line_id = pl.request_line_id
             WHERE x.amount IS NOT NULL LOOP
    n := n + 1;
    INSERT INTO public.app_proc_order_lines(order_id, line_no, request_line_id, description, qty, unit, unit_price, amount)
    VALUES (o.id, n, ql.request_line_id, ql.description, ql.qty, ql.unit, ql.unit_price, ql.amount);
  END LOOP;
  IF o.version = 1 AND NOT EXISTS (SELECT 1 FROM public.app_proc_order_versions v WHERE v.order_id = o.id) THEN
    o := app_private.proc_order_totals(o.id);
    INSERT INTO public.app_proc_order_versions(order_id, version, snapshot, reason, created_by) VALUES (o.id, 1, app_private.proc_order_snapshot(o), 'drafted', me);
    PERFORM app_private.proc_log('order', o.id, 'drafted', jsonb_build_object('number', o.number, 'award_id', a.id, 'amount', app_private.proc_amount(o.before_vat, o.vat_rate, o.vat, o.total)));
  ELSE
    o := app_private.proc_order_new_version(o.id, 'new award');
    PERFORM app_private.proc_log('order', o.id, 'rebased', jsonb_build_object('version', o.version, 'award_id', a.id, 'amount', app_private.proc_amount(o.before_vat, o.vat_rate, o.vat, o.total)));
  END IF;
  RETURN o;
END $$;

CREATE FUNCTION app_private.proc_order_lock(p jsonb) RETURNS public.app_proc_orders
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_proc_orders;
BEGIN
  PERFORM app_private.proc_require('procurement.orders.issue');
  PERFORM app_private.proc_require('procurement.orders.view');
  PERFORM app_private.proc_require_on();
  SELECT * INTO o FROM public.app_proc_orders WHERE id = app_private.proc_uuid(p->>'order_id') FOR UPDATE;
  -- Acting on an order follows the caller's own scope on orders, as seeing it does.
  IF o.id IS NULL OR NOT app_private.proc_sees('procurement.orders.view', app_private.proc_order_people(o.id)) THEN
    RAISE EXCEPTION 'not_found: order' USING ERRCODE = 'WS404';
  END IF;
  IF (p->>'version')::integer IS DISTINCT FROM o.version THEN RAISE EXCEPTION 'stale_version: read it again' USING ERRCODE = 'WS409'; END IF;
  RETURN o;
END $$;

-- Terms and delivery of a draft. A change of terms is a new version.
CREATE FUNCTION app_private.proc_order_update(p jsonb) RETURNS public.app_proc_orders
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_proc_orders := app_private.proc_order_lock(p); v_mode text := coalesce(p->>'terms_mode', o.terms_mode);
  v_file uuid := CASE WHEN p ? 'terms_file_id' THEN app_private.proc_uuid(p->>'terms_file_id') ELSE o.terms_file_id END; st jsonb; material boolean;
BEGIN
  IF o.status <> 'draft' THEN RAISE EXCEPTION 'order_issued: change an issued order through a variation' USING ERRCODE = 'WS409'; END IF;
  IF v_mode NOT IN ('standard', 'custom') THEN RAISE EXCEPTION 'terms_mode_invalid: %', v_mode USING ERRCODE = 'WS422'; END IF;
  IF v_mode = 'standard' THEN
    st := app_private.proc_standard_terms();
    IF st IS NULL THEN RAISE EXCEPTION 'no_standard_terms: Legal has no approved standard purchase terms yet' USING ERRCODE = 'WS409'; END IF;
  END IF;
  IF p ? 'terms_file_id' AND v_file IS NOT NULL AND NOT app_private.file_attachable(v_file) THEN
    RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded or can already open' USING ERRCODE = 'WS403';
  END IF;
  IF p ? 'deliver_by' AND nullif(p->>'deliver_by', '') IS NOT NULL AND app_private.proc_date(p->>'deliver_by') IS NULL THEN
    RAISE EXCEPTION 'date_invalid: deliver-by date' USING ERRCODE = 'WS422';
  END IF;
  material := v_mode IS DISTINCT FROM o.terms_mode OR v_file IS DISTINCT FROM o.terms_file_id
    OR (v_mode = 'standard' AND st IS DISTINCT FROM o.standard_terms);
  UPDATE public.app_proc_orders SET terms_mode = v_mode, standard_terms = CASE WHEN v_mode = 'standard' THEN st END, terms_file_id = v_file,
    deliver_by = CASE WHEN p ? 'deliver_by' THEN app_private.proc_date(p->>'deliver_by') ELSE deliver_by END,
    delivery_note = CASE WHEN p ? 'delivery_note' THEN app_private.proc_text(p->>'delivery_note', 1000) ELSE delivery_note END,
    updated_by = app_private.proc_actor(), updated_at = now()
   WHERE id = o.id RETURNING * INTO o;
  IF p ? 'terms_file_id' THEN PERFORM app_private.proc_attach('order', o.id, v_file, 'terms'); END IF;
  IF material THEN o := app_private.proc_order_new_version(o.id, 'terms changed'); END IF;
  PERFORM app_private.proc_log('order', o.id, 'updated', jsonb_build_object('version', o.version, 'terms_mode', o.terms_mode, 'material', material));
  RETURN o;
END $$;

-- A new version with nothing else changed: to ask Finance or Legal again after a hold or
-- requested changes made outside the order.
CREATE FUNCTION app_private.proc_order_revise(p jsonb) RETURNS public.app_proc_orders
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_proc_orders := app_private.proc_order_lock(p); v_reason text := app_private.proc_text(p->>'reason', 500);
BEGIN
  IF NOT (o.status = 'draft' OR (o.status = 'issued' AND o.version > o.issued_version)) THEN
    RAISE EXCEPTION 'order_issued: change an issued order through a variation' USING ERRCODE = 'WS409';
  END IF;
  IF v_reason IS NULL THEN RAISE EXCEPTION 'reason_required: say why it is asked again' USING ERRCODE = 'WS422'; END IF;
  o := app_private.proc_order_new_version(o.id, v_reason);
  PERFORM app_private.proc_log('order', o.id, 'revised', jsonb_build_object('version', o.version), v_reason);
  RETURN o;
END $$;

-- Sends the current version to Finance for funding and, unless exempt, to Legal.
CREATE FUNCTION app_private.proc_order_send(p jsonb) RETURNS public.app_proc_orders
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_proc_orders := app_private.proc_order_lock(p); a public.app_proc_awards; snap jsonb; hf public.app_handoffs; hl public.app_handoffs;
BEGIN
  IF NOT (o.status = 'draft' OR (o.status = 'issued' AND o.version > o.issued_version)) THEN
    RAISE EXCEPTION 'order_issued: this version is already issued' USING ERRCODE = 'WS409';
  END IF;
  SELECT * INTO a FROM public.app_proc_awards WHERE id = o.award_id;
  IF a.status <> 'approved' OR (o.status = 'draft' AND NOT app_private.proc_award_current(a)) THEN
    RAISE EXCEPTION 'award_not_current: approve an award on the current scope and quote first' USING ERRCODE = 'WS409';
  END IF;
  PERFORM app_private.proc_supplier_usable(o.supplier_party_id);
  IF o.cost_code IS NULL THEN RAISE EXCEPTION 'cost_code_required: %', o.number USING ERRCODE = 'WS422'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_proc_order_lines WHERE order_id = o.id AND qty > 0) THEN RAISE EXCEPTION 'order_empty: the order has no lines' USING ERRCODE = 'WS422'; END IF;
  IF o.terms_mode = 'custom' AND o.terms_file_id IS NULL THEN RAISE EXCEPTION 'terms_file_required: attach the order''s terms' USING ERRCODE = 'WS422'; END IF;
  snap := app_private.proc_order_snapshot(o);
  hf := app_private.handoff_open('proc_funding', 'app_proc_orders', o.id, o.version,
    jsonb_build_object('order_id', o.id, 'order_number', o.number, 'order_version', o.version, 'project_id', o.project_id, 'cost_code', o.cost_code,
      'supplier_party_id', o.supplier_party_id, 'amount', snap->'amount', 'lines', snap->'lines'));
  IF NOT (app_private.proc_order_exempt(o)->>'exempt')::boolean THEN
    hl := app_private.handoff_open('proc_legal', 'app_proc_orders', o.id, o.version,
      jsonb_build_object('order_id', o.id, 'order_number', o.number, 'version', o.version, 'supplier_party_id', o.supplier_party_id,
        'total', snap->'amount'->>'total', 'amount', snap->'amount', 'terms_mode', o.terms_mode, 'terms_file_id', o.terms_file_id,
        'standard_terms_version', o.standard_terms->>'version'));
  END IF;
  UPDATE public.app_proc_orders SET funding_handoff_id = CASE WHEN o.status = 'draft' THEN hf.id ELSE funding_handoff_id END,
    legal_handoff_id = CASE WHEN o.status = 'draft' THEN hl.id ELSE legal_handoff_id END WHERE id = o.id RETURNING * INTO o;
  PERFORM app_private.proc_log('order', o.id, 'sent', jsonb_build_object('version', o.version, 'funding_handoff_id', hf.id, 'legal_handoff_id', hl.id));
  RETURN o;
END $$;

-- Issues the current version once every gate is met. The issued file is saved first.
CREATE FUNCTION app_private.proc_order_issue(p jsonb) RETURNS public.app_proc_orders
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.proc_actor(); o public.app_proc_orders; g jsonb; v_file uuid := app_private.proc_uuid(p->>'file_id');
  hf public.app_handoffs; hl public.app_handoffs; hi public.app_handoffs; snap jsonb; x uuid; was_draft boolean;
BEGIN
  SELECT * INTO o FROM public.app_proc_orders WHERE id = app_private.proc_uuid(p->>'order_id');
  -- A repeat of the issue that already went through returns the order.
  IF o.id IS NOT NULL AND o.status = 'issued' AND o.issued_version = (p->>'version')::integer AND o.issued_file_id = v_file THEN
    PERFORM app_private.proc_require('procurement.orders.issue');
    RETURN o;
  END IF;
  o := app_private.proc_order_lock(p);
  g := app_private.proc_order_gates(o);
  IF NOT (o.status = 'draft' OR (o.status = 'issued' AND o.version > o.issued_version)) THEN
    RAISE EXCEPTION 'order_issued: this version is already issued' USING ERRCODE = 'WS409';
  END IF;
  IF NOT (g->>'ready')::boolean THEN
    RAISE EXCEPTION 'order_blocked: %', (SELECT string_agg(b, ',') FROM jsonb_array_elements_text(g->'blockers') b WHERE b <> 'awaiting_file') USING ERRCODE = 'WS409';
  END IF;
  hf := app_private.proc_order_handoff(o.id, o.version, 'proc_funding');
  hl := app_private.proc_order_handoff(o.id, o.version, 'proc_legal');
  -- Whoever recorded the outside evidence for this order does not issue it (owner ruling D-2).
  IF (hf.answered_mode = 'manual' AND hf.evidence_by = me) OR (g->>'legal' = 'manual' AND hl.answered_mode = 'manual' AND hl.evidence_by = me) THEN
    RAISE EXCEPTION 'evidence_recorder_issues: you recorded the outside evidence for this order, so a colleague issues it' USING ERRCODE = 'WS403';
  END IF;
  IF v_file IS NULL OR NOT EXISTS (SELECT 1 FROM public.files f WHERE f.id = v_file) THEN
    RAISE EXCEPTION 'issued_file_required: save the issued order file first' USING ERRCODE = 'WS422';
  END IF;
  IF NOT app_private.file_attachable(v_file) THEN RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded or can already open' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.proc_attach('order', o.id, v_file, 'issued');
  was_draft := o.status = 'draft';
  UPDATE public.app_proc_order_lines SET issued_qty = qty WHERE order_id = o.id;
  UPDATE public.app_proc_orders SET status = 'issued', issued_version = version, issued_file_id = v_file, issued_by = me, issued_at = now(),
    funding_mode = CASE WHEN g->>'funding' = 'manual' THEN 'manual' ELSE 'reserved' END,
    legal_mode = CASE g->>'legal' WHEN 'exempt' THEN 'exempt' WHEN 'manual' THEN 'manual' ELSE 'cleared' END,
    funding_handoff_id = hf.id, legal_handoff_id = hl.id, updated_by = me, updated_at = now()
   WHERE id = o.id RETURNING * INTO o;
  snap := app_private.proc_order_snapshot(o);
  hi := app_private.handoff_open('proc_order_issued', 'app_proc_orders', o.id, o.version,
    jsonb_build_object('order_id', o.id, 'order_number', o.number, 'order_version', o.version, 'funding_handoff_id', hf.id,
      'issued_file_id', v_file, 'amount', snap->'amount', 'lines', snap->'lines'));
  UPDATE public.app_proc_orders SET issued_handoff_id = hi.id WHERE id = o.id RETURNING * INTO o;
  UPDATE public.app_proc_packages SET status = 'ordered', version = version + 1, updated_at = now() WHERE id = o.package_id AND status = 'open';
  PERFORM app_private.proc_log('order', o.id, CASE WHEN was_draft THEN 'issued' ELSE 'reissued' END,
    jsonb_build_object('version', o.version, 'file_id', v_file, 'funding_mode', o.funding_mode, 'legal_mode', o.legal_mode,
      'exemption', g->'exemption', 'issued_handoff_id', hi.id), NULL, app_private.proc_text(p->>'request_key', 120));
  FOR x IN SELECT pr.request_id FROM public.app_proc_package_requests pr JOIN public.app_proc_requests r ON r.id = pr.request_id
            WHERE pr.package_id = o.package_id AND pr.removed_at IS NULL AND r.pm_handoff_id IS NOT NULL LOOP
    PERFORM app_private.proc_repair_sync(x);
  END LOOP;
  RETURN o;
END $$;

CREATE FUNCTION app_private.proc_order_cancel(p jsonb) RETURNS public.app_proc_orders
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_proc_orders := app_private.proc_order_lock(p); v_reason text := app_private.proc_text(p->>'reason', 500); h public.app_handoffs;
BEGIN
  IF o.status <> 'draft' THEN RAISE EXCEPTION 'order_issued: an issued order is not cancelled here' USING ERRCODE = 'WS409'; END IF;
  IF v_reason IS NULL THEN RAISE EXCEPTION 'reason_required: say why it is cancelled' USING ERRCODE = 'WS422'; END IF;
  PERFORM app_private.proc_order_require_sent_reached(o.id);
  FOR h IN SELECT * FROM public.app_handoffs WHERE source_id = o.id AND type IN ('proc_funding', 'proc_legal') AND status IN ('open', 'accepted') LOOP
    PERFORM app_private.handoff_withdraw(h.id, 'Order cancelled: ' || v_reason);
  END LOOP;
  UPDATE public.app_proc_orders SET status = 'cancelled', cancel_reason = v_reason, cancelled_by = app_private.proc_actor(), cancelled_at = now(),
    updated_by = app_private.proc_actor(), updated_at = now() WHERE id = o.id RETURNING * INTO o;
  PERFORM app_private.proc_log('order', o.id, 'cancelled', '{}'::jsonb, v_reason);
  RETURN o;
END $$;

-- ---------------------------------------------------------------- variations
CREATE FUNCTION app_private.proc_variation_propose(p jsonb) RETURNS public.app_proc_variations
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.proc_actor(); o public.app_proc_orders; v public.app_proc_variations; c jsonb; l public.app_proc_order_lines;
  v_reason text := app_private.proc_text(p->>'reason', 1000); rk text := app_private.proc_text(p->>'request_key', 120);
  v_qty numeric; v_price numeric; v_delta numeric := 0; v_priced boolean := false; v_acc numeric; v_clean jsonb := '[]'::jsonb;
BEGIN
  IF rk IS NOT NULL THEN
    SELECT * INTO v FROM public.app_proc_variations WHERE proposed_by = me AND request_key = rk;
    IF v.id IS NOT NULL THEN RETURN v; END IF;
  END IF;
  o := app_private.proc_order_lock(p);
  IF o.status <> 'issued' OR o.version <> o.issued_version THEN RAISE EXCEPTION 'variation_not_open: the order must be issued with no change waiting' USING ERRCODE = 'WS409'; END IF;
  IF EXISTS (SELECT 1 FROM public.app_proc_variations x WHERE x.order_id = o.id AND x.status = 'proposed') THEN
    RAISE EXCEPTION 'variation_pending: a change already waits for approval' USING ERRCODE = 'WS409';
  END IF;
  IF v_reason IS NULL OR char_length(v_reason) < 3 THEN RAISE EXCEPTION 'reason_required: say why the order changes' USING ERRCODE = 'WS422'; END IF;
  IF jsonb_typeof(p->'changes') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'changes') = 0 THEN
    RAISE EXCEPTION 'changes_required: change at least one line' USING ERRCODE = 'WS422';
  END IF;
  FOR c IN SELECT * FROM jsonb_array_elements(p->'changes') LOOP
    IF c ? 'new' THEN
      v_qty := app_private.proc_qty(c->'new'->>'qty'); v_price := app_private.proc_price(c->'new'->>'unit_price');
      IF app_private.proc_text(c->'new'->>'description', 300) IS NULL OR app_private.proc_text(c->'new'->>'unit', 20) IS NULL OR v_qty IS NULL OR v_price IS NULL THEN
        RAISE EXCEPTION 'line_invalid: a new line needs a description, quantity, unit and price' USING ERRCODE = 'WS422';
      END IF;
      v_delta := v_delta + round(v_qty * v_price, 2); v_priced := true;
      v_clean := v_clean || jsonb_build_object('new', jsonb_build_object('description', app_private.proc_text(c->'new'->>'description', 300),
        'qty', app_private.proc_qty_text(v_qty), 'unit', app_private.proc_text(c->'new'->>'unit', 20), 'unit_price', app_private.proc_price_text(v_price)));
      CONTINUE;
    END IF;
    SELECT * INTO l FROM public.app_proc_order_lines WHERE id = app_private.proc_uuid(c->>'order_line_id') AND order_id = o.id;
    IF l.id IS NULL THEN RAISE EXCEPTION 'line_unknown: a changed line is not on this order' USING ERRCODE = 'WS422'; END IF;
    v_qty := CASE WHEN coalesce((c->>'remove')::boolean, false) THEN 0 WHEN c ? 'qty' THEN app_private.proc_num(c->>'qty') ELSE l.qty END;
    v_price := CASE WHEN c ? 'unit_price' THEN app_private.proc_price(c->>'unit_price') ELSE l.unit_price END;
    IF v_qty IS NULL OR v_qty < 0 OR v_qty <> round(v_qty, 3) THEN RAISE EXCEPTION 'qty_invalid: line %', l.line_no USING ERRCODE = 'WS422'; END IF;
    IF v_price IS NULL THEN RAISE EXCEPTION 'price_invalid: line %', l.line_no USING ERRCODE = 'WS422'; END IF;
    SELECT t.accepted INTO v_acc FROM app_private.proc_line_totals(o.id) t WHERE t.order_line_id = l.id;
    IF v_qty < v_acc THEN RAISE EXCEPTION 'below_accepted: line % already has % accepted', l.line_no, app_private.proc_qty_text(v_acc) USING ERRCODE = 'WS409'; END IF;
    IF v_qty = l.qty AND v_price = l.unit_price THEN CONTINUE; END IF;
    v_delta := v_delta + round(v_qty * v_price, 2) - l.amount;
    v_priced := true;
    v_clean := v_clean || jsonb_build_object('order_line_id', l.id, 'line_no', l.line_no, 'description', l.description,
      'from_qty', app_private.proc_qty_text(l.qty), 'qty', app_private.proc_qty_text(v_qty),
      'from_unit_price', app_private.proc_price_text(l.unit_price), 'unit_price', app_private.proc_price_text(v_price));
  END LOOP;
  IF jsonb_array_length(v_clean) = 0 THEN RAISE EXCEPTION 'changes_required: change at least one line' USING ERRCODE = 'WS422'; END IF;
  INSERT INTO public.app_proc_variations(order_id, base_version, changes, reason, delta_before_vat, priced, proposed_by, request_key)
  VALUES (o.id, o.version, v_clean, v_reason, v_delta, v_priced, me, rk) RETURNING * INTO v;
  PERFORM app_private.proc_log('variation', v.id, 'proposed', jsonb_build_object('order_id', o.id, 'base_version', o.version, 'delta_before_vat', v_delta), v_reason, rk);
  RETURN v;
END $$;

CREATE FUNCTION app_private.proc_variation_decide(p jsonb) RETURNS public.app_proc_variations
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.proc_actor(); v public.app_proc_variations; o public.app_proc_orders; c jsonb; v_note text := app_private.proc_text(p->>'note', 1000);
  v_action text := p->>'decision'; n integer;
BEGIN
  IF v_action = 'withdraw' THEN
    PERFORM app_private.proc_require('procurement.orders.issue');
  ELSE
    PERFORM app_private.proc_require('procurement.awards.approve');
  END IF;
  PERFORM app_private.proc_require_on();
  SELECT * INTO v FROM public.app_proc_variations WHERE id = app_private.proc_uuid(p->>'variation_id') FOR UPDATE;
  IF v.id IS NULL THEN RAISE EXCEPTION 'not_found: variation' USING ERRCODE = 'WS404'; END IF;
  IF (v.status = 'approved' AND v_action = 'approve') OR (v.status = 'rejected' AND v_action = 'reject') OR (v.status = 'withdrawn' AND v_action = 'withdraw') THEN RETURN v; END IF;
  IF v.status <> 'proposed' THEN RAISE EXCEPTION 'variation_closed: %', v.status USING ERRCODE = 'WS409'; END IF;
  SELECT * INTO o FROM public.app_proc_orders WHERE id = v.order_id FOR UPDATE;
  IF v_action = 'withdraw' THEN
    IF v_note IS NULL THEN RAISE EXCEPTION 'reason_required: say why it is withdrawn' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_proc_variations SET status = 'withdrawn', decision_note = v_note, decided_at = now() WHERE id = v.id RETURNING * INTO v;
    PERFORM app_private.proc_log('variation', v.id, 'withdrawn', jsonb_build_object('order_id', o.id), v_note);
    RETURN v;
  END IF;
  IF v_action NOT IN ('approve', 'reject') THEN RAISE EXCEPTION 'unknown_action: %', v_action USING ERRCODE = 'WS422'; END IF;
  IF v.proposed_by = me THEN RAISE EXCEPTION 'own_recommendation: someone other than who proposed the change approves it' USING ERRCODE = 'WS403'; END IF;
  IF o.version <> v.base_version THEN
    UPDATE public.app_proc_variations SET status = 'void', decision_note = 'order changed since', decided_at = now() WHERE id = v.id;
    RAISE EXCEPTION 'variation_stale: the order changed since this was proposed' USING ERRCODE = 'WS409';
  END IF;
  IF v_action = 'reject' THEN
    IF v_note IS NULL THEN RAISE EXCEPTION 'reason_required: say why it is rejected' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_proc_variations SET status = 'rejected', decided_by = me, decided_at = now(), decision_note = v_note WHERE id = v.id RETURNING * INTO v;
    PERFORM app_private.proc_log('variation', v.id, 'rejected', jsonb_build_object('order_id', o.id), v_note);
    RETURN v;
  END IF;
  SELECT coalesce(max(line_no), 0) INTO n FROM public.app_proc_order_lines WHERE order_id = o.id;
  FOR c IN SELECT * FROM jsonb_array_elements(v.changes) LOOP
    IF c ? 'new' THEN
      n := n + 1;
      INSERT INTO public.app_proc_order_lines(order_id, line_no, description, qty, unit, unit_price, amount)
      VALUES (o.id, n, c->'new'->>'description', (c->'new'->>'qty')::numeric, c->'new'->>'unit', (c->'new'->>'unit_price')::numeric,
        round((c->'new'->>'qty')::numeric * (c->'new'->>'unit_price')::numeric, 2));
    ELSE
      UPDATE public.app_proc_order_lines SET qty = (c->>'qty')::numeric, unit_price = (c->>'unit_price')::numeric,
        amount = round((c->>'qty')::numeric * (c->>'unit_price')::numeric, 2)
       WHERE id = (c->>'order_line_id')::uuid AND order_id = o.id;
    END IF;
  END LOOP;
  o := app_private.proc_order_new_version(o.id, 'variation approved');
  UPDATE public.app_proc_variations SET status = 'approved', decided_by = me, decided_at = now(), decision_note = v_note, applied_version = o.version
   WHERE id = v.id RETURNING * INTO v;
  PERFORM app_private.proc_log('variation', v.id, 'approved', jsonb_build_object('order_id', o.id, 'version', o.version,
    'amount', app_private.proc_amount(o.before_vat, o.vat_rate, o.vat, o.total)), v_note);
  RETURN v;
END $$;

REVOKE ALL ON FUNCTION app_private.proc_project_json(uuid), app_private.proc_trade_status(uuid), app_private.proc_supplier_json(uuid),
  app_private.proc_supplier_usable(uuid), app_private.proc_line_totals(uuid), app_private.proc_request_package(uuid),
  app_private.proc_package_order(uuid), app_private.proc_request_received(uuid, uuid), app_private.proc_request_stage(public.app_proc_requests),
  app_private.proc_repair_desired(public.app_proc_requests), app_private.proc_repair_sync(uuid), app_private.proc_repair_json(public.app_proc_requests),
  app_private.proc_request_lines_json(uuid), app_private.proc_request_json(public.app_proc_requests, boolean, jsonb),
  app_private.proc_request_lines_set(uuid, jsonb), app_private.proc_cost_code(text), app_private.proc_is_project(uuid), app_private.proc_project_id(text),
  app_private.proc_request_save(jsonb), app_private.proc_request_step(text, jsonb), app_private.proc_repair_take(jsonb),
  app_private.proc_repair_refuse(jsonb), app_private.proc_void_awards(uuid, uuid, text), app_private.proc_package_lines(uuid),
  app_private.proc_package_save(jsonb), app_private.proc_package_cancel(jsonb), app_private.proc_quote_save(jsonb),
  app_private.proc_quote_withdraw(jsonb), app_private.proc_quote_adjust(jsonb), app_private.proc_award_current(public.app_proc_awards),
  app_private.proc_award_recommend(jsonb), app_private.proc_award_decide(jsonb), app_private.proc_award_withdraw(jsonb),
  app_private.proc_award_json(public.app_proc_awards), app_private.proc_comparison(uuid), app_private.proc_order_lines_json(uuid, boolean),
  app_private.proc_order_snapshot(public.app_proc_orders), app_private.proc_order_totals(uuid), app_private.proc_order_sent_reached(uuid),
  app_private.proc_order_require_sent_reached(uuid), app_private.proc_order_new_version(uuid, text),
  app_private.proc_order_exempt(public.app_proc_orders, jsonb), app_private.proc_gate_ctx(), app_private.proc_order_handoff(uuid, integer, text),
  app_private.proc_order_gates(public.app_proc_orders, jsonb), app_private.proc_order_json(public.app_proc_orders, boolean, jsonb),
  app_private.proc_order_draft(jsonb), app_private.proc_order_lock(jsonb), app_private.proc_order_update(jsonb), app_private.proc_order_revise(jsonb),
  app_private.proc_order_send(jsonb), app_private.proc_order_issue(jsonb), app_private.proc_order_cancel(jsonb),
  app_private.proc_variation_propose(jsonb), app_private.proc_variation_decide(jsonb)
  FROM PUBLIC, anon, authenticated;

COMMIT;

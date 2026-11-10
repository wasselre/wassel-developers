-- Procurement: receiving, the screens' functions, settings and supplier trade details
-- (docs/procurement.md).
--
-- * A receipt records delivered, accepted, held and rejected quantities with evidence. A draft
--   moves nothing. On finalising, what would take accepted past the issued quantity is held
--   (deliver 13 against 12: 12 accepted, 1 held), and the accepted lines go to Finance
--   (proc_receipt, no prices: Finance prices them from the issued order's handoff). A
--   correction is a new receipt version with a reason, sent again.
-- * The receiving inspector sees quantities, never prices.
-- * Every screen reads and writes through the checked functions here; each checks its own key.
-- * Settings: the Legal exemption limit (empty: every order goes to Legal), whether a
--   single-source award needs a reason, numbering, the usual VAT rate, and the switch that turns
--   Procurement off or on.
-- * Supplier trade details: the shape Procurement keeps in app_parties.trade.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- receipts
CREATE FUNCTION app_private.proc_receipt_lines_json(p_receipt uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('order_line_id', rl.order_line_id, 'line_no', l.line_no, 'description', l.description, 'unit', l.unit,
      'issued_qty', app_private.proc_qty_text(l.issued_qty), 'delivered', app_private.proc_qty_text(rl.delivered),
      'accepted', app_private.proc_qty_text(rl.accepted), 'held', app_private.proc_qty_text(rl.held), 'rejected', app_private.proc_qty_text(rl.rejected),
      'reason', rl.reason) ORDER BY l.line_no), '[]'::jsonb)
    FROM public.app_proc_receipt_lines rl JOIN public.app_proc_order_lines l ON l.id = rl.order_line_id WHERE rl.receipt_id = p_receipt $$;

-- Accepted on an order line by final receipts other than this one.
CREATE FUNCTION app_private.proc_accepted_elsewhere(p_line uuid, p_receipt uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(sum(rl.accepted), 0) FROM public.app_proc_receipt_lines rl JOIN public.app_proc_receipts r ON r.id = rl.receipt_id
   WHERE rl.order_line_id = p_line AND r.status = 'final' AND r.id <> p_receipt $$;

CREATE FUNCTION app_private.proc_receipt_json(r public.app_proc_receipts, p_detail boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_proc_orders; h public.app_handoffs; j jsonb;
BEGIN
  SELECT * INTO o FROM public.app_proc_orders WHERE id = r.order_id;
  SELECT * INTO h FROM public.app_handoffs WHERE id = r.handoff_id;
  j := jsonb_build_object('id', r.id, 'number', r.number, 'order', jsonb_build_object('id', o.id, 'number', o.number,
      'supplier', app_private.proc_supplier_json(o.supplier_party_id), 'project', app_private.proc_project_json(o.project_id)),
    'order_version', r.order_version, 'status', r.status, 'version', r.version, 'delivered_on', r.delivered_on, 'delivery_ref', r.delivery_ref,
    'note', r.note, 'created_by', app_private.person_json(r.created_by), 'created_at', r.created_at,
    'finalised_by', app_private.person_json(r.finalised_by), 'finalised_at', r.finalised_at,
    'finance', CASE WHEN h.id IS NULL THEN NULL ELSE jsonb_build_object('handoff_id', h.id, 'status', h.status, 'outcome', h.outcome,
      'answered_mode', h.answered_mode, 'version', h.source_version, 'receiver_on', app_private.handoff_receiver_live('proc_receipt')) END,
    'lines', app_private.proc_receipt_lines_json(r.id));
  IF p_detail THEN
    j := j || jsonb_build_object('files', app_private.proc_files_json('receipt', r.id),
      'versions', coalesce((SELECT jsonb_agg(jsonb_build_object('version', v.version, 'reason', v.reason, 'by', app_private.person_json(v.created_by),
          'at', v.created_at, 'lines', v.lines) ORDER BY v.version DESC) FROM public.app_proc_receipt_versions v WHERE v.receipt_id = r.id), '[]'::jsonb),
      'can', jsonb_build_object(
        'edit', app_private.proc_holds('procurement.receiving.inspect') AND r.status = 'draft',
        'finalise', app_private.proc_holds('procurement.receiving.inspect') AND r.status = 'draft',
        'correct', app_private.proc_holds('procurement.receiving.correct') AND r.status = 'final',
        'history', app_private.proc_holds('procurement.history.view')));
  END IF;
  RETURN j;
END $$;

CREATE FUNCTION app_private.proc_receipt_save(p jsonb) RETURNS public.app_proc_receipts
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.proc_require('procurement.receiving.inspect'); r public.app_proc_receipts; o public.app_proc_orders;
  v_id uuid := app_private.proc_uuid(p->>'id'); rk text := app_private.proc_text(p->>'request_key', 120); v_on date; l jsonb; ol public.app_proc_order_lines;
  v_del numeric; v_acc numeric; v_held numeric; v_rej numeric; n integer := 0;
BEGIN
  PERFORM app_private.proc_require_on();
  IF v_id IS NULL THEN
    IF rk IS NOT NULL THEN
      SELECT * INTO r FROM public.app_proc_receipts WHERE created_by = me AND request_key = rk;
      IF r.id IS NOT NULL THEN RETURN r; END IF;
    END IF;
    SELECT * INTO o FROM public.app_proc_orders WHERE id = app_private.proc_uuid(p->>'order_id');
    IF o.id IS NULL THEN RAISE EXCEPTION 'not_found: order' USING ERRCODE = 'WS404'; END IF;
    IF o.status <> 'issued' THEN RAISE EXCEPTION 'order_not_issued: deliveries are received against an issued order' USING ERRCODE = 'WS409'; END IF;
  ELSE
    SELECT * INTO r FROM public.app_proc_receipts WHERE id = v_id FOR UPDATE;
    IF r.id IS NULL THEN RAISE EXCEPTION 'not_found: receipt' USING ERRCODE = 'WS404'; END IF;
    IF (p->>'version')::integer IS DISTINCT FROM r.version THEN RAISE EXCEPTION 'stale_version: read it again' USING ERRCODE = 'WS409'; END IF;
    IF r.status <> 'draft' THEN RAISE EXCEPTION 'receipt_final: correct a final receipt with a reason instead' USING ERRCODE = 'WS409'; END IF;
    SELECT * INTO o FROM public.app_proc_orders WHERE id = r.order_id;
  END IF;
  v_on := coalesce(app_private.proc_date(p->>'delivered_on'), r.delivered_on, app_private.gw_today());
  IF v_on > app_private.gw_today() THEN RAISE EXCEPTION 'date_invalid: a delivery cannot be in the future' USING ERRCODE = 'WS422'; END IF;
  IF jsonb_typeof(p->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'lines') = 0 THEN
    RAISE EXCEPTION 'lines_required: record at least one delivered line' USING ERRCODE = 'WS422';
  END IF;
  IF v_id IS NULL THEN
    INSERT INTO public.app_proc_receipts(number, order_id, order_version, delivered_on, delivery_ref, note, request_key, created_by, updated_by)
    VALUES (app_private.proc_next_number('receipt'), o.id, o.issued_version, v_on, app_private.proc_text(p->>'delivery_ref', 80),
      app_private.proc_text(p->>'note', 2000), rk, me, me) RETURNING * INTO r;
  ELSE
    UPDATE public.app_proc_receipts SET delivered_on = v_on,
      delivery_ref = CASE WHEN p ? 'delivery_ref' THEN app_private.proc_text(p->>'delivery_ref', 80) ELSE delivery_ref END,
      note = CASE WHEN p ? 'note' THEN app_private.proc_text(p->>'note', 2000) ELSE note END,
      version = version + 1, updated_by = me, updated_at = now() WHERE id = r.id RETURNING * INTO r;
    DELETE FROM public.app_proc_receipt_lines WHERE receipt_id = r.id;
  END IF;
  FOR l IN SELECT * FROM jsonb_array_elements(p->'lines') LOOP
    SELECT * INTO ol FROM public.app_proc_order_lines WHERE id = app_private.proc_uuid(l->>'order_line_id') AND order_id = o.id;
    IF ol.id IS NULL THEN RAISE EXCEPTION 'line_unknown: a delivered line is not on this order' USING ERRCODE = 'WS422'; END IF;
    v_del := app_private.proc_num(l->>'delivered');
    v_held := coalesce(app_private.proc_num(l->>'held'), 0);
    v_rej := coalesce(app_private.proc_num(l->>'rejected'), 0);
    v_acc := coalesce(app_private.proc_num(l->>'accepted'), v_del - v_held - v_rej);
    IF v_del IS NULL OR v_del < 0 OR v_acc < 0 OR v_held < 0 OR v_rej < 0
       OR v_del <> round(v_del, 3) OR v_acc <> round(v_acc, 3) OR v_held <> round(v_held, 3) OR v_rej <> round(v_rej, 3) THEN
      RAISE EXCEPTION 'qty_invalid: line %', ol.line_no USING ERRCODE = 'WS422';
    END IF;
    IF v_acc + v_held + v_rej <> v_del THEN RAISE EXCEPTION 'quantities_mismatch: line % accepted, held and rejected add up to delivered', ol.line_no USING ERRCODE = 'WS422'; END IF;
    INSERT INTO public.app_proc_receipt_lines(receipt_id, order_line_id, delivered, accepted, held, rejected, reason)
    VALUES (r.id, ol.id, v_del, v_acc, v_held, v_rej, app_private.proc_text(l->>'reason', 500))
    ON CONFLICT (receipt_id, order_line_id) DO UPDATE SET delivered = EXCLUDED.delivered, accepted = EXCLUDED.accepted,
      held = EXCLUDED.held, rejected = EXCLUDED.rejected, reason = EXCLUDED.reason;
    n := n + 1;
  END LOOP;
  PERFORM app_private.proc_log('receipt', r.id, CASE WHEN v_id IS NULL THEN 'drafted' ELSE 'updated' END,
    jsonb_build_object('order_id', o.id, 'number', r.number, 'lines', n), NULL, rk);
  RETURN r;
END $$;

-- Sends what a final receipt accepted to Finance: quantities only (no prices).
CREATE FUNCTION app_private.proc_receipt_send(r public.app_proc_receipts) RETURNS public.app_handoffs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_proc_orders; h public.app_handoffs;
BEGIN
  SELECT * INTO o FROM public.app_proc_orders WHERE id = r.order_id;
  h := app_private.handoff_open('proc_receipt', 'app_proc_receipts', r.id, r.version,
    jsonb_build_object('receipt_id', r.id, 'order_id', o.id, 'order_number', o.number, 'order_version', r.order_version,
      'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('order_line_id', rl.order_line_id, 'accepted_qty', app_private.proc_qty_text(rl.accepted))
          ORDER BY l.line_no) FROM public.app_proc_receipt_lines rl JOIN public.app_proc_order_lines l ON l.id = rl.order_line_id WHERE rl.receipt_id = r.id), '[]'::jsonb),
      'evidence_file_ids', coalesce((SELECT jsonb_agg(x.file_id ORDER BY x.added_at) FROM public.app_proc_files x
          WHERE x.entity = 'receipt' AND x.entity_id = r.id AND x.removed_at IS NULL), '[]'::jsonb)));
  UPDATE public.app_proc_receipts SET handoff_id = h.id WHERE id = r.id;
  RETURN h;
END $$;

CREATE FUNCTION app_private.proc_receipt_repairs(p_order uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE x uuid;
BEGIN
  FOR x IN SELECT pr.request_id FROM public.app_proc_orders o JOIN public.app_proc_package_requests pr ON pr.package_id = o.package_id AND pr.removed_at IS NULL
             JOIN public.app_proc_requests rq ON rq.id = pr.request_id WHERE o.id = p_order AND rq.pm_handoff_id IS NOT NULL LOOP
    PERFORM app_private.proc_repair_sync(x);
  END LOOP;
END $$;

CREATE FUNCTION app_private.proc_receipt_finalise(p jsonb) RETURNS public.app_proc_receipts
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.proc_require('procurement.receiving.inspect'); r public.app_proc_receipts; o public.app_proc_orders;
  rl record; v_open numeric; v_moved numeric; v_total_acc numeric;
BEGIN
  PERFORM app_private.proc_require_on();
  SELECT * INTO r FROM public.app_proc_receipts WHERE id = app_private.proc_uuid(p->>'id') FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'not_found: receipt' USING ERRCODE = 'WS404'; END IF;
  IF r.status = 'final' THEN RETURN r; END IF;
  IF r.status <> 'draft' THEN RAISE EXCEPTION 'receipt_closed: %', r.status USING ERRCODE = 'WS409'; END IF;
  IF (p->>'version')::integer IS DISTINCT FROM r.version THEN RAISE EXCEPTION 'stale_version: read it again' USING ERRCODE = 'WS409'; END IF;
  -- One order's acceptances are counted one at a time.
  SELECT * INTO o FROM public.app_proc_orders WHERE id = r.order_id FOR UPDATE;
  IF o.status <> 'issued' THEN RAISE EXCEPTION 'order_not_issued: deliveries are received against an issued order' USING ERRCODE = 'WS409'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_proc_files x WHERE x.entity = 'receipt' AND x.entity_id = r.id AND x.removed_at IS NULL) THEN
    RAISE EXCEPTION 'receipt_evidence_required: attach the delivery note or a photo first' USING ERRCODE = 'WS422';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_proc_receipt_lines x WHERE x.receipt_id = r.id AND x.delivered > 0) THEN
    RAISE EXCEPTION 'receipt_empty: nothing was delivered' USING ERRCODE = 'WS422';
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_proc_receipt_lines x WHERE x.receipt_id = r.id AND x.rejected > 0 AND x.reason IS NULL) THEN
    RAISE EXCEPTION 'reason_required: say why quantities are rejected' USING ERRCODE = 'WS422';
  END IF;
  -- Accepted never passes what was ordered (issued): the rest is held until a variation is issued.
  FOR rl IN SELECT x.*, l.issued_qty FROM public.app_proc_receipt_lines x JOIN public.app_proc_order_lines l ON l.id = x.order_line_id
             WHERE x.receipt_id = r.id FOR UPDATE OF x LOOP
    v_open := greatest(rl.issued_qty - app_private.proc_accepted_elsewhere(rl.order_line_id, r.id), 0);
    IF rl.accepted > v_open THEN
      v_moved := rl.accepted - v_open;
      UPDATE public.app_proc_receipt_lines SET accepted = v_open, held = held + v_moved,
        reason = left(coalesce(reason || '; ', '') || 'over_ordered: ' || app_private.proc_qty_text(v_moved) || ' held', 500)
       WHERE receipt_id = r.id AND order_line_id = rl.order_line_id;
    END IF;
  END LOOP;
  UPDATE public.app_proc_receipts SET status = 'final', order_version = o.issued_version, finalised_by = me, finalised_at = now(),
    updated_by = me, updated_at = now() WHERE id = r.id RETURNING * INTO r;
  INSERT INTO public.app_proc_receipt_versions(receipt_id, version, lines, reason, created_by)
  VALUES (r.id, r.version, app_private.proc_receipt_lines_json(r.id), 'finalised', me);
  SELECT coalesce(sum(accepted), 0) INTO v_total_acc FROM public.app_proc_receipt_lines WHERE receipt_id = r.id;
  IF v_total_acc > 0 THEN PERFORM app_private.proc_receipt_send(r); END IF;
  SELECT * INTO r FROM public.app_proc_receipts WHERE id = r.id;
  PERFORM app_private.proc_log('receipt', r.id, 'finalised', jsonb_build_object('order_id', o.id, 'order_version', r.order_version,
    'lines', app_private.proc_receipt_lines_json(r.id)));
  PERFORM app_private.proc_receipt_repairs(o.id);
  RETURN r;
END $$;

-- Reverses or changes accepted quantities on a final receipt, with a reason. The receipt takes a
-- new version and goes to Finance again.
CREATE FUNCTION app_private.proc_receipt_correct(p jsonb) RETURNS public.app_proc_receipts
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.proc_require('procurement.receiving.correct'); r public.app_proc_receipts; o public.app_proc_orders; l jsonb;
  x public.app_proc_receipt_lines; ol public.app_proc_order_lines; v_acc numeric; v_held numeric; v_rej numeric; v_reason text := app_private.proc_text(p->>'reason', 500);
BEGIN
  -- The corrected receipt goes to Finance again, which only a receiving inspector sends.
  PERFORM app_private.proc_require('procurement.receiving.inspect');
  PERFORM app_private.proc_require_on();
  SELECT * INTO r FROM public.app_proc_receipts WHERE id = app_private.proc_uuid(p->>'id') FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'not_found: receipt' USING ERRCODE = 'WS404'; END IF;
  IF r.status <> 'final' THEN RAISE EXCEPTION 'receipt_not_final: only a final receipt is corrected' USING ERRCODE = 'WS409'; END IF;
  IF (p->>'version')::integer IS DISTINCT FROM r.version THEN RAISE EXCEPTION 'stale_version: read it again' USING ERRCODE = 'WS409'; END IF;
  IF v_reason IS NULL OR char_length(v_reason) < 3 THEN RAISE EXCEPTION 'reason_required: say why the receipt is corrected' USING ERRCODE = 'WS422'; END IF;
  IF jsonb_typeof(p->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'lines') = 0 THEN
    RAISE EXCEPTION 'lines_required: change at least one line' USING ERRCODE = 'WS422';
  END IF;
  SELECT * INTO o FROM public.app_proc_orders WHERE id = r.order_id FOR UPDATE;
  FOR l IN SELECT * FROM jsonb_array_elements(p->'lines') LOOP
    SELECT * INTO x FROM public.app_proc_receipt_lines WHERE receipt_id = r.id AND order_line_id = app_private.proc_uuid(l->>'order_line_id') FOR UPDATE;
    IF x.receipt_id IS NULL THEN RAISE EXCEPTION 'line_unknown: the line is not on this receipt' USING ERRCODE = 'WS422'; END IF;
    SELECT * INTO ol FROM public.app_proc_order_lines WHERE id = x.order_line_id;
    v_acc := app_private.proc_num(l->>'accepted'); v_held := coalesce(app_private.proc_num(l->>'held'), 0); v_rej := coalesce(app_private.proc_num(l->>'rejected'), 0);
    IF v_acc IS NULL OR v_acc < 0 OR v_held < 0 OR v_rej < 0 OR v_acc <> round(v_acc, 3) OR v_held <> round(v_held, 3) OR v_rej <> round(v_rej, 3) THEN
      RAISE EXCEPTION 'qty_invalid: line %', ol.line_no USING ERRCODE = 'WS422';
    END IF;
    IF v_acc + v_held + v_rej <> x.delivered THEN
      RAISE EXCEPTION 'quantities_mismatch: line % accepted, held and rejected add up to delivered', ol.line_no USING ERRCODE = 'WS422';
    END IF;
    IF v_acc > ol.issued_qty - app_private.proc_accepted_elsewhere(ol.id, r.id) THEN
      RAISE EXCEPTION 'over_ordered: line % would accept more than was ordered; issue a variation first', ol.line_no USING ERRCODE = 'WS409';
    END IF;
    UPDATE public.app_proc_receipt_lines SET accepted = v_acc, held = v_held, rejected = v_rej,
      reason = coalesce(app_private.proc_text(l->>'reason', 500), reason)
     WHERE receipt_id = r.id AND order_line_id = x.order_line_id;
  END LOOP;
  -- What is accepted now is against the order as last issued (a variation may have raised it).
  UPDATE public.app_proc_receipts SET version = version + 1, order_version = o.issued_version, updated_by = me, updated_at = now()
   WHERE id = r.id RETURNING * INTO r;
  INSERT INTO public.app_proc_receipt_versions(receipt_id, version, lines, reason, created_by)
  VALUES (r.id, r.version, app_private.proc_receipt_lines_json(r.id), v_reason, me);
  -- Finance learns every change of what was accepted, a reversal to nothing included.
  IF r.handoff_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.app_proc_receipt_lines WHERE receipt_id = r.id AND accepted > 0) THEN
    PERFORM app_private.proc_receipt_send(r);
  END IF;
  SELECT * INTO r FROM public.app_proc_receipts WHERE id = r.id;
  PERFORM app_private.proc_log('receipt', r.id, 'corrected', jsonb_build_object('version', r.version, 'lines', app_private.proc_receipt_lines_json(r.id)), v_reason);
  PERFORM app_private.proc_receipt_repairs(o.id);
  RETURN r;
END $$;

CREATE FUNCTION app_private.proc_receipt_discard(p jsonb) RETURNS public.app_proc_receipts
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_proc_receipts;
BEGIN
  PERFORM app_private.proc_require('procurement.receiving.inspect');
  SELECT * INTO r FROM public.app_proc_receipts WHERE id = app_private.proc_uuid(p->>'id') FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'not_found: receipt' USING ERRCODE = 'WS404'; END IF;
  IF r.status = 'void' THEN RETURN r; END IF;
  IF r.status <> 'draft' THEN RAISE EXCEPTION 'receipt_final: correct a final receipt with a reason instead' USING ERRCODE = 'WS409'; END IF;
  UPDATE public.app_proc_receipts SET status = 'void', updated_by = app_private.proc_actor(), updated_at = now() WHERE id = r.id RETURNING * INTO r;
  PERFORM app_private.proc_log('receipt', r.id, 'discarded', '{}'::jsonb);
  RETURN r;
END $$;

-- ---------------------------------------------------------------- the screens' functions
CREATE FUNCTION public.app_proc_projects(p_query text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE needle text := lower(btrim(coalesce(p_query, '')));
BEGIN
  IF app_private.proc_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT (app_private.proc_holds('procurement.requests.create') OR app_private.proc_holds('procurement.packages.manage')) THEN
    RAISE EXCEPTION 'permission_required: procurement.requests.create' USING ERRCODE = 'WS403';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', z.id, 'name', z.name) ORDER BY z.name) FROM (
    SELECT r.id, coalesce(r.data->>'project_name', r.data->>'name') AS name FROM public.records r JOIN public.models m ON m.id = r.model_id
     WHERE m.name = 'all_projects' AND (needle = '' OR position(needle IN lower(coalesce(r.data->>'project_name', r.data->>'name', ''))) > 0)
     ORDER BY 2 LIMIT 50) z), '[]'::jsonb);
END $$;

CREATE FUNCTION public.app_proc_requests(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); me uuid := app_private.proc_actor(); wide boolean; q text := lower(nullif(btrim(f->>'search'), ''));
  c jsonb := app_private.proc_ctx(); intake boolean;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT (app_private.proc_has(c, 'procurement.requests.view') OR app_private.proc_has(c, 'procurement.packages.manage')
          OR app_private.proc_has(c, 'procurement.requests.approve')) THEN
    RAISE EXCEPTION 'permission_required: procurement.requests.view' USING ERRCODE = 'WS403';
  END IF;
  wide := app_private.proc_has(c, 'procurement.packages.manage') OR app_private.proc_has(c, 'procurement.requests.approve');
  -- Taking repairs on: the buyer who sees every request (D-6).
  intake := app_private.proc_scope_in(c, 'procurement.requests.view') = 'all' AND app_private.proc_has(c, 'procurement.packages.manage');
  RETURN jsonb_build_object(
    'requests', coalesce((SELECT jsonb_agg(app_private.proc_request_json(r) ORDER BY r.created_at DESC) FROM (
      SELECT r.* FROM public.app_proc_requests r
       WHERE (wide OR app_private.proc_reaches(c, 'procurement.requests.view', ARRAY[r.requested_by, r.created_by]))
         AND (coalesce(f->>'status', '') = '' OR r.status = f->>'status')
         AND (coalesce(f->>'origin', '') = '' OR r.origin = f->>'origin')
         AND (NOT coalesce((f->>'mine')::boolean, false) OR me IN (r.requested_by, r.created_by))
         AND (coalesce((f->>'closed')::boolean, false) OR r.status NOT IN ('cancelled', 'rejected'))
         AND (q IS NULL OR position(q IN lower(r.number || ' ' || r.title || ' ' || coalesce(r.cost_code, ''))) > 0)
       ORDER BY r.created_at DESC LIMIT 300) r), '[]'::jsonb),
    -- Company-paid repairs from Property management waiting to be taken on.
    -- Each handoff as the groundwork's list shows it (handoff_json), with the type's switch and evidence
    -- scope worked out once (20261111140450); the receiving key is at 'all' here, so it reaches every one.
    'incoming', CASE WHEN intake THEN coalesce((
      WITH t AS MATERIALIZED (
        SELECT app_private.handoff_receiver_live(ty.key) AS live, app_private.app_user_id() AS me, app_private.is_system_owner() AS owner,
               app_private.handoff_key_scope(ty.from_kind, ty.manual_key) AS s_manual, ty.from_kind
          FROM public.app_handoff_types ty WHERE ty.key = 'pm_repair_buying'),
      tm AS MATERIALIZED (SELECT t.*, CASE WHEN t.s_manual = 'team' THEN app_private.handoff_team(t.from_kind) END AS team FROM t)
      SELECT jsonb_agg(app_private.handoff_json_base(h) || jsonb_build_object('receiver_on', tm.live, 'can', jsonb_build_object(
          'record_evidence', NOT tm.live AND (tm.owner OR app_private.handoff_reached(h, tm.s_manual, tm.me, tm.team))
            AND h.opened_by IS DISTINCT FROM tm.me,
          'answer', tm.live AND (tm.owner OR h.opened_by IS DISTINCT FROM tm.me))) ORDER BY h.opened_at)
        FROM public.app_handoffs h CROSS JOIN tm WHERE h.type = 'pm_repair_buying' AND h.status = 'open'), '[]'::jsonb) ELSE '[]'::jsonb END,
    'can', jsonb_build_object('create', app_private.proc_has(c, 'procurement.requests.create'), 'take_repairs', intake,
      'on', app_private.workspace_on('procurement')));
END $$;

CREATE FUNCTION public.app_proc_request(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_proc_requests;
BEGIN
  IF app_private.proc_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO r FROM public.app_proc_requests WHERE id = p_id;
  IF r.id IS NULL OR NOT app_private.proc_entity_visible('request', r.id) THEN RAISE EXCEPTION 'not_found: request' USING ERRCODE = 'WS404'; END IF;
  RETURN app_private.proc_request_json(r, true);
END $$;

CREATE FUNCTION public.app_proc_request_action(p_action text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); r public.app_proc_requests; x jsonb;
BEGIN
  CASE p_action
    WHEN 'save' THEN r := app_private.proc_request_save(p);
    WHEN 'submit', 'approve', 'reject', 'cancel' THEN r := app_private.proc_request_step(p_action, p);
    WHEN 'take_repair' THEN RETURN app_private.proc_repair_take(p);
    WHEN 'refuse_repair' THEN RETURN app_private.proc_repair_refuse(p);
    WHEN 'sync_repair' THEN
      PERFORM app_private.proc_require('procurement.requests.view');
      SELECT * INTO r FROM public.app_proc_requests WHERE id = app_private.proc_uuid(p->>'id');
      IF r.id IS NULL OR NOT app_private.proc_entity_visible('request', r.id) THEN RAISE EXCEPTION 'not_found: request' USING ERRCODE = 'WS404'; END IF;
      IF r.pm_handoff_id IS NOT NULL
         AND NOT app_private.handoff_side_reaches((SELECT h FROM public.app_handoffs h WHERE h.id = r.pm_handoff_id), 'to') THEN
        RAISE EXCEPTION 'permission_required: procurement.requests.view' USING ERRCODE = 'WS403';
      END IF;
      x := app_private.proc_repair_sync(r.id);
      IF (x->>'pending')::boolean THEN RAISE EXCEPTION '%: Property management was not updated', x->>'reason' USING ERRCODE = 'WS403'; END IF;
      SELECT * INTO r FROM public.app_proc_requests WHERE id = r.id;
    ELSE RAISE EXCEPTION 'unknown_action: %', p_action USING ERRCODE = 'WS422';
  END CASE;
  RETURN app_private.proc_request_json(r, true);
END $$;

CREATE FUNCTION app_private.proc_package_json(k public.app_proc_packages, p_detail boolean DEFAULT false, p_ctx jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE a public.app_proc_awards; o public.app_proc_orders; j jsonb; mgr boolean := app_private.proc_has(p_ctx, 'procurement.packages.manage');
BEGIN
  SELECT * INTO a FROM public.app_proc_awards WHERE package_id = k.id AND status IN ('recommended', 'approved');
  o := app_private.proc_package_order(k.id);
  j := jsonb_build_object('id', k.id, 'number', k.number, 'title', k.title, 'project', app_private.proc_project_json(k.project_id),
    'cost_code', k.cost_code, 'scope_version', k.scope_version, 'status', k.status, 'version', k.version, 'cancel_reason', k.cancel_reason,
    'requests', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'number', r.number, 'title', r.title, 'origin', r.origin,
        'requested_by', app_private.person_json(r.requested_by)) ORDER BY r.number)
      FROM public.app_proc_package_requests pr JOIN public.app_proc_requests r ON r.id = pr.request_id
      WHERE pr.package_id = k.id AND pr.removed_at IS NULL), '[]'::jsonb),
    'quotes_count', (SELECT count(*) FROM public.app_proc_quotes q WHERE q.package_id = k.id AND q.status = 'current'),
    'award', app_private.proc_award_json(a),
    'order', CASE WHEN o.id IS NULL THEN NULL ELSE jsonb_build_object('id', o.id, 'number', o.number, 'status', o.status, 'version', o.version) END,
    'created_by', app_private.person_json(k.created_by), 'created_at', k.created_at);
  IF p_detail THEN
    j := j || jsonb_build_object(
      'scopes', coalesce((SELECT jsonb_agg(jsonb_build_object('version', s.version, 'file_id', s.file_id, 'note', s.note, 'reason', s.reason,
          'request_ids', to_jsonb(s.request_ids), 'by', app_private.person_json(s.created_by), 'at', s.created_at) ORDER BY s.version DESC)
        FROM public.app_proc_package_scopes s WHERE s.package_id = k.id), '[]'::jsonb),
      'comparison', app_private.proc_comparison(k.id),
      'quote_history', coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'supplier', app_private.proc_supplier_json(q.supplier_party_id),
          'version_no', q.version_no, 'scope_version', q.scope_version, 'status', q.status, 'received_on', q.received_on,
          'amount', app_private.proc_amount(q.before_vat, q.vat_rate, q.vat, q.total), 'withdraw_reason', q.withdraw_reason,
          'recorded_by', app_private.person_json(q.recorded_by), 'recorded_at', q.recorded_at) ORDER BY q.recorded_at DESC)
        FROM public.app_proc_quotes q WHERE q.package_id = k.id), '[]'::jsonb),
      'awards', coalesce((SELECT jsonb_agg(app_private.proc_award_json(x) ORDER BY x.recommended_at DESC) FROM public.app_proc_awards x WHERE x.package_id = k.id), '[]'::jsonb),
      'files', app_private.proc_files_json('package', k.id),
      'can', jsonb_build_object('edit', mgr AND k.status = 'open', 'quote', mgr AND k.status = 'open' AND o.status IS DISTINCT FROM 'issued',
        'recommend', mgr AND k.status = 'open' AND a.id IS NULL,
        'withdraw_award', mgr AND a.id IS NOT NULL AND o.status IS DISTINCT FROM 'issued',
        'decide_award', app_private.proc_has(p_ctx, 'procurement.awards.approve') AND a.status = 'recommended',
        'draft_order', app_private.proc_has(p_ctx, 'procurement.orders.issue') AND app_private.proc_has(p_ctx, 'procurement.orders.view')
          AND a.status = 'approved' AND (o.id IS NULL OR (o.status = 'draft' AND o.award_id IS DISTINCT FROM a.id
            AND app_private.proc_reaches(p_ctx, 'procurement.orders.view', app_private.proc_order_people(o.id)))),
        'cancel', mgr AND k.status = 'open' AND o.id IS NULL,
        'history', app_private.proc_has(p_ctx, 'procurement.history.view')));
  END IF;
  RETURN j;
END $$;

CREATE FUNCTION public.app_proc_packages(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); c jsonb := app_private.proc_ctx();
BEGIN
  IF app_private.proc_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT (app_private.proc_has(c, 'procurement.packages.manage') OR app_private.proc_has(c, 'procurement.awards.approve')) THEN
    RAISE EXCEPTION 'permission_required: procurement.packages.manage' USING ERRCODE = 'WS403';
  END IF;
  RETURN jsonb_build_object(
    'packages', coalesce((SELECT jsonb_agg(app_private.proc_package_json(k, false, c) ORDER BY k.created_at DESC) FROM (
      SELECT * FROM public.app_proc_packages k WHERE (coalesce((f->>'closed')::boolean, false) OR k.status = 'open')
       ORDER BY k.created_at DESC LIMIT 200) k), '[]'::jsonb),
    -- Approved requests no package holds yet, for the next package.
    'ready_requests', CASE WHEN app_private.proc_has(c, 'procurement.packages.manage') THEN coalesce((SELECT jsonb_agg(app_private.proc_request_json(r) ORDER BY r.created_at)
      FROM public.app_proc_requests r WHERE r.status = 'approved' AND app_private.proc_request_package(r.id) IS NULL), '[]'::jsonb) ELSE '[]'::jsonb END,
    'can', jsonb_build_object('create', app_private.proc_has(c, 'procurement.packages.manage'), 'on', app_private.workspace_on('procurement')));
END $$;

CREATE FUNCTION public.app_proc_package(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE k public.app_proc_packages;
BEGIN
  IF app_private.proc_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO k FROM public.app_proc_packages WHERE id = p_id;
  IF k.id IS NULL OR NOT app_private.proc_entity_visible('package', k.id) THEN RAISE EXCEPTION 'not_found: package' USING ERRCODE = 'WS404'; END IF;
  RETURN app_private.proc_package_json(k, true);
END $$;

CREATE FUNCTION public.app_proc_package_action(p_action text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); v_pkg uuid; x jsonb;
BEGIN
  CASE p_action
    WHEN 'save' THEN v_pkg := (app_private.proc_package_save(p)).id;
    WHEN 'cancel' THEN v_pkg := (app_private.proc_package_cancel(p)).id;
    WHEN 'quote_save' THEN v_pkg := (app_private.proc_quote_save(p)).package_id;
    WHEN 'quote_withdraw' THEN v_pkg := (app_private.proc_quote_withdraw(p)).package_id;
    WHEN 'adjust' THEN x := app_private.proc_quote_adjust(p); v_pkg := (SELECT package_id FROM public.app_proc_quotes WHERE id = (x->>'quote_id')::uuid);
    WHEN 'recommend' THEN v_pkg := (app_private.proc_award_recommend(p)).package_id;
    WHEN 'award_decide' THEN v_pkg := (app_private.proc_award_decide(p)).package_id;
    WHEN 'award_withdraw' THEN v_pkg := (app_private.proc_award_withdraw(p)).package_id;
    ELSE RAISE EXCEPTION 'unknown_action: %', p_action USING ERRCODE = 'WS422';
  END CASE;
  RETURN app_private.proc_package_json((SELECT k FROM public.app_proc_packages k WHERE k.id = v_pkg), true);
END $$;

CREATE FUNCTION public.app_proc_orders(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); wide boolean; c jsonb := app_private.proc_ctx() || app_private.proc_gate_ctx();
BEGIN
  IF app_private.proc_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT (app_private.proc_has(c, 'procurement.orders.view') OR app_private.proc_has(c, 'procurement.awards.approve')) THEN
    RAISE EXCEPTION 'permission_required: procurement.orders.view' USING ERRCODE = 'WS403';
  END IF;
  wide := app_private.proc_has(c, 'procurement.awards.approve');
  RETURN jsonb_build_object(
    'orders', coalesce((SELECT jsonb_agg(app_private.proc_order_json(o, false, c) ORDER BY o.created_at DESC) FROM (
      SELECT * FROM public.app_proc_orders o
       WHERE (wide OR app_private.proc_reaches(c, 'procurement.orders.view', app_private.proc_order_people(o.id)))
         AND (coalesce(f->>'status', '') = '' OR o.status = f->>'status')
         AND (coalesce((f->>'closed')::boolean, false) OR o.status <> 'cancelled')
       ORDER BY o.created_at DESC LIMIT 300) o), '[]'::jsonb),
    'can', jsonb_build_object('issue', app_private.proc_has(c, 'procurement.orders.issue'), 'on', app_private.workspace_on('procurement')));
END $$;

CREATE FUNCTION public.app_proc_order(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_proc_orders;
BEGIN
  IF app_private.proc_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO o FROM public.app_proc_orders WHERE id = p_id;
  IF o.id IS NULL OR NOT (app_private.proc_sees('procurement.orders.view', app_private.proc_order_people(o.id))
                          OR app_private.proc_holds('procurement.awards.approve')) THEN
    RAISE EXCEPTION 'not_found: order' USING ERRCODE = 'WS404';
  END IF;
  RETURN app_private.proc_order_json(o, true);
END $$;

CREATE FUNCTION public.app_proc_order_action(p_action text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); o public.app_proc_orders; v_order uuid;
BEGIN
  CASE p_action
    WHEN 'draft' THEN o := app_private.proc_order_draft(p);
    WHEN 'update' THEN o := app_private.proc_order_update(p);
    WHEN 'revise' THEN o := app_private.proc_order_revise(p);
    WHEN 'send' THEN o := app_private.proc_order_send(p);
    WHEN 'issue' THEN o := app_private.proc_order_issue(p);
    WHEN 'cancel' THEN o := app_private.proc_order_cancel(p);
    WHEN 'variation_propose' THEN v_order := (app_private.proc_variation_propose(p)).order_id;
    WHEN 'variation_decide' THEN v_order := (app_private.proc_variation_decide(p)).order_id;
    ELSE RAISE EXCEPTION 'unknown_action: %', p_action USING ERRCODE = 'WS422';
  END CASE;
  IF o.id IS NULL THEN SELECT * INTO o FROM public.app_proc_orders WHERE id = v_order; END IF;
  RETURN app_private.proc_order_json(o, true);
END $$;

-- Issued orders waiting for deliveries, for the receiving inspector: quantities only.
CREATE FUNCTION public.app_proc_deliveries(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); c jsonb := app_private.proc_ctx();
  inspector boolean := app_private.proc_has(c, 'procurement.receiving.inspect');
BEGIN
  IF app_private.proc_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT (inspector OR app_private.proc_has(c, 'procurement.orders.view')) THEN
    RAISE EXCEPTION 'permission_required: procurement.receiving.inspect' USING ERRCODE = 'WS403';
  END IF;
  RETURN jsonb_build_object('orders', coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'number', o.number, 'issued_version', o.issued_version,
      'supplier', app_private.proc_supplier_json(o.supplier_party_id), 'project', app_private.proc_project_json(o.project_id), 'deliver_by', o.deliver_by,
      'delivery_note', o.delivery_note, 'lines', app_private.proc_order_lines_json(o.id, false),
      'complete', NOT EXISTS (SELECT 1 FROM public.app_proc_order_lines l JOIN app_private.proc_line_totals(o.id) t ON t.order_line_id = l.id WHERE t.accepted < l.issued_qty),
      'receipts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'number', r.number, 'status', r.status, 'version', r.version,
          'delivered_on', r.delivered_on) ORDER BY r.created_at DESC) FROM public.app_proc_receipts r WHERE r.order_id = o.id AND r.status <> 'void'), '[]'::jsonb))
      ORDER BY o.deliver_by NULLS LAST, o.issued_at)
    FROM public.app_proc_orders o
   WHERE o.status = 'issued' AND (inspector OR app_private.proc_reaches(c, 'procurement.orders.view', app_private.proc_order_people(o.id)))
     AND (coalesce((f->>'complete')::boolean, false) OR EXISTS (SELECT 1 FROM public.app_proc_order_lines l JOIN app_private.proc_line_totals(o.id) t
          ON t.order_line_id = l.id WHERE t.accepted < l.issued_qty OR t.held > 0))), '[]'::jsonb),
    'can', jsonb_build_object('receive', inspector, 'correct', app_private.proc_has(c, 'procurement.receiving.correct'), 'on', app_private.workspace_on('procurement')));
END $$;

CREATE FUNCTION public.app_proc_receipt(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_proc_receipts;
BEGIN
  IF app_private.proc_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO r FROM public.app_proc_receipts WHERE id = p_id;
  IF r.id IS NULL OR NOT (app_private.proc_holds('procurement.receiving.inspect') OR app_private.proc_holds('procurement.receiving.correct')
                          OR app_private.proc_sees('procurement.orders.view', app_private.proc_order_people(r.order_id))) THEN
    RAISE EXCEPTION 'not_found: receipt' USING ERRCODE = 'WS404';
  END IF;
  RETURN app_private.proc_receipt_json(r, true);
END $$;

CREATE FUNCTION public.app_proc_receipt_action(p_action text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); r public.app_proc_receipts;
BEGIN
  CASE p_action
    WHEN 'save' THEN r := app_private.proc_receipt_save(p);
    WHEN 'finalise' THEN r := app_private.proc_receipt_finalise(p);
    WHEN 'correct' THEN r := app_private.proc_receipt_correct(p);
    WHEN 'discard' THEN r := app_private.proc_receipt_discard(p);
    ELSE RAISE EXCEPTION 'unknown_action: %', p_action USING ERRCODE = 'WS422';
  END CASE;
  RETURN app_private.proc_receipt_json(r, true);
END $$;

-- Attaching a file to a row, or removing one, by whoever may change that row.
CREATE FUNCTION public.app_proc_file_action(p_action text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); me uuid := app_private.proc_actor(); v_entity text; v_id uuid; v_kind text; x public.app_proc_files;
  ok boolean; locked boolean := false; rq public.app_proc_requests;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.proc_require_on();
  IF p_action = 'remove' THEN
    SELECT * INTO x FROM public.app_proc_files WHERE id = app_private.proc_uuid(p->>'link_id') FOR UPDATE;
    IF x.id IS NULL THEN RAISE EXCEPTION 'not_found: file' USING ERRCODE = 'WS404'; END IF;
    v_entity := x.entity; v_id := x.entity_id; v_kind := x.kind;
  ELSIF p_action = 'attach' THEN
    v_entity := p->>'entity'; v_id := app_private.proc_uuid(p->>'entity_id'); v_kind := coalesce(p->>'kind', 'document');
    IF v_kind NOT IN ('document', 'specification', 'delivery', 'evidence') THEN RAISE EXCEPTION 'file_kind_invalid: %', v_kind USING ERRCODE = 'WS422'; END IF;
  ELSE RAISE EXCEPTION 'unknown_action: %', p_action USING ERRCODE = 'WS422';
  END IF;
  IF v_entity IS NULL OR v_id IS NULL OR NOT app_private.proc_entity_visible(v_entity, v_id) THEN RAISE EXCEPTION 'not_found: %', coalesce(v_entity, 'row') USING ERRCODE = 'WS404'; END IF;
  CASE v_entity
    WHEN 'request' THEN
      SELECT * INTO rq FROM public.app_proc_requests WHERE id = v_id;
      ok := (me IN (rq.requested_by, rq.created_by) AND app_private.proc_holds('procurement.requests.create')) OR app_private.proc_holds('procurement.packages.manage');
      locked := rq.status IN ('cancelled', 'rejected');
    WHEN 'package', 'quote' THEN ok := app_private.proc_holds('procurement.packages.manage');
      locked := v_entity = 'quote' AND v_kind = 'quote';
    WHEN 'order', 'variation' THEN ok := app_private.proc_holds('procurement.orders.issue');
      locked := v_kind IN ('issued', 'terms');
    WHEN 'receipt' THEN ok := app_private.proc_holds('procurement.receiving.inspect');
      locked := (SELECT status FROM public.app_proc_receipts WHERE id = v_id) <> 'draft';
    ELSE ok := false;
  END CASE;
  IF NOT ok THEN RAISE EXCEPTION 'permission_required: %', CASE v_entity WHEN 'receipt' THEN 'procurement.receiving.inspect' WHEN 'order' THEN 'procurement.orders.issue'
    ELSE 'procurement.packages.manage' END USING ERRCODE = 'WS403'; END IF;
  IF locked THEN RAISE EXCEPTION 'file_locked: this file is part of what was sent or received' USING ERRCODE = 'WS409'; END IF;
  IF p_action = 'attach' THEN
    PERFORM app_private.proc_attach(v_entity, v_id, app_private.proc_uuid(p->>'file_id'), v_kind);
    PERFORM app_private.proc_log(v_entity, v_id, 'file_attached', jsonb_build_object('file_id', p->>'file_id', 'kind', v_kind));
  ELSE
    IF x.removed_at IS NULL THEN
      IF app_private.proc_text(p->>'reason', 500) IS NULL THEN RAISE EXCEPTION 'reason_required: say why it is removed' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_proc_files SET removed_by = me, removed_at = now(), remove_reason = app_private.proc_text(p->>'reason', 500) WHERE id = x.id;
      PERFORM app_private.proc_log(v_entity, v_id, 'file_removed', jsonb_build_object('file_id', x.file_id), app_private.proc_text(p->>'reason', 500));
    END IF;
  END IF;
  RETURN app_private.proc_files_json(v_entity, v_id);
END $$;

CREATE FUNCTION public.app_proc_history(p_entity text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.proc_require('procurement.history.view');
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'at', l.at, 'by', app_private.person_json(l.actor_id), 'entity', l.entity,
      'entity_id', l.entity_id, 'action', l.action, 'details', l.details, 'reason', l.reason) ORDER BY l.at DESC, l.id DESC)
    FROM (SELECT * FROM public.app_proc_log l
           WHERE (l.entity = p_entity AND l.entity_id = p_id)
              OR (p_entity IN ('package', 'order') AND l.details->>(p_entity || '_id') = p_id::text)
              OR (p_entity = 'package' AND l.entity = 'quote' AND l.entity_id IN (SELECT q.id FROM public.app_proc_quotes q WHERE q.package_id = p_id))
           ORDER BY l.at DESC, l.id DESC LIMIT 200) l), '[]'::jsonb);
END $$;

-- What waits for the caller's approval.
CREATE FUNCTION public.app_proc_approvals() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.proc_actor(); c jsonb := app_private.proc_ctx() || app_private.proc_gate_ctx();
  req boolean := app_private.proc_has(c, 'procurement.requests.approve'); aw boolean := app_private.proc_has(c, 'procurement.awards.approve');
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT (req OR aw) THEN RAISE EXCEPTION 'permission_required: procurement.awards.approve' USING ERRCODE = 'WS403'; END IF;
  RETURN jsonb_build_object(
    'requests', CASE WHEN req THEN coalesce((SELECT jsonb_agg(app_private.proc_request_json(r, true, c) ORDER BY r.submitted_at)
      FROM public.app_proc_requests r WHERE r.status = 'submitted'), '[]'::jsonb) ELSE '[]'::jsonb END,
    'awards', CASE WHEN aw THEN coalesce((SELECT jsonb_agg(app_private.proc_award_json(a) || jsonb_build_object('package',
        app_private.proc_package_json(k, false, c), 'comparison', app_private.proc_comparison(k.id),
        'mine', a.recommended_by = me OR EXISTS (SELECT 1 FROM public.app_proc_package_requests pr JOIN public.app_proc_requests r ON r.id = pr.request_id
          WHERE pr.package_id = k.id AND pr.removed_at IS NULL AND me IN (r.requested_by, r.created_by))) ORDER BY a.recommended_at)
      FROM public.app_proc_awards a JOIN public.app_proc_packages k ON k.id = a.package_id WHERE a.status = 'recommended'), '[]'::jsonb) ELSE '[]'::jsonb END,
    'variations', CASE WHEN aw THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'order', app_private.proc_order_json(o, false, c), 'base_version', v.base_version,
        'changes', v.changes, 'reason', v.reason, 'delta_before_vat', to_char(v.delta_before_vat, 'FM999999999990.00'),
        'delta_vat', to_char(app_private.proc_vat(v.delta_before_vat, o.vat_rate), 'FM999999999990.00'), 'priced', v.priced,
        'proposed_by', app_private.person_json(v.proposed_by), 'proposed_at', v.proposed_at, 'mine', v.proposed_by = me) ORDER BY v.proposed_at)
      FROM public.app_proc_variations v JOIN public.app_proc_orders o ON o.id = v.order_id WHERE v.status = 'proposed'), '[]'::jsonb) ELSE '[]'::jsonb END,
    'can', jsonb_build_object('requests', req, 'awards', aw, 'on', app_private.workspace_on('procurement')));
END $$;

CREATE FUNCTION public.app_proc_today() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.proc_require('procurement.today.view'); c jsonb := app_private.proc_ctx() || app_private.proc_gate_ctx();
  s text := app_private.proc_scope_in(c, 'procurement.today.view');
  orders_on boolean := app_private.proc_has(c, 'procurement.orders.view'); inspect boolean := app_private.proc_has(c, 'procurement.receiving.inspect');
  intake boolean := app_private.proc_scope_in(c, 'procurement.requests.view') = 'all';
BEGIN
  RETURN jsonb_build_object('scope', s,
    'workspaces', jsonb_build_object('procurement', app_private.workspace_on('procurement'),
      'finance', (c->'gates'->>'funding_live')::boolean, 'legal', (c->'gates'->>'legal_live')::boolean),
    'my_requests', (SELECT coalesce(jsonb_object_agg(x.stage, x.n), '{}'::jsonb) FROM (
      SELECT app_private.proc_request_stage(r)->>'stage' AS stage, count(*) AS n FROM public.app_proc_requests r
       WHERE me IN (r.requested_by, r.created_by) AND r.status NOT IN ('cancelled') GROUP BY 1) x),
    'to_approve', jsonb_build_object(
      'requests', CASE WHEN app_private.proc_has(c, 'procurement.requests.approve') THEN (SELECT count(*) FROM public.app_proc_requests r
        WHERE r.status = 'submitted' AND r.requested_by IS DISTINCT FROM me AND r.created_by IS DISTINCT FROM me) ELSE 0 END,
      'awards', CASE WHEN app_private.proc_has(c, 'procurement.awards.approve') THEN (SELECT count(*) FROM public.app_proc_awards a WHERE a.status = 'recommended' AND a.recommended_by <> me) ELSE 0 END,
      'variations', CASE WHEN app_private.proc_has(c, 'procurement.awards.approve') THEN (SELECT count(*) FROM public.app_proc_variations v WHERE v.status = 'proposed' AND v.proposed_by <> me) ELSE 0 END),
    'incoming_repairs', CASE WHEN intake AND app_private.proc_has(c, 'procurement.packages.manage') THEN (SELECT count(*) FROM public.app_handoffs h WHERE h.type = 'pm_repair_buying' AND h.status = 'open') ELSE 0 END,
    'repair_updates_waiting', CASE WHEN intake THEN (SELECT count(*) FROM public.app_proc_requests r
      WHERE r.pm_handoff_id IS NOT NULL AND r.status <> 'cancelled' AND (app_private.proc_repair_json(r)->>'pending_update')::boolean) ELSE 0 END,
    'ready_to_package', CASE WHEN app_private.proc_has(c, 'procurement.packages.manage') THEN (SELECT count(*) FROM public.app_proc_requests r
      WHERE r.status = 'approved' AND app_private.proc_request_package(r.id) IS NULL) ELSE 0 END,
    'orders_waiting', CASE WHEN orders_on THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'number', o.number, 'version', o.version,
        'supplier', app_private.proc_supplier_json(o.supplier_party_id), 'blockers', app_private.proc_order_gates(o, c)->'blockers') ORDER BY o.created_at)
      FROM public.app_proc_orders o WHERE (o.status = 'draft' OR (o.status = 'issued' AND o.version > o.issued_version))
        AND app_private.proc_reaches(c, 'procurement.today.view', app_private.proc_order_people(o.id))), '[]'::jsonb) ELSE '[]'::jsonb END,
    'deliveries_open', CASE WHEN orders_on OR inspect THEN (SELECT count(*) FROM public.app_proc_orders o WHERE o.status = 'issued'
      AND EXISTS (SELECT 1 FROM public.app_proc_order_lines l JOIN app_private.proc_line_totals(o.id) t ON t.order_line_id = l.id WHERE t.accepted < l.issued_qty)) ELSE 0 END,
    'held_lines', CASE WHEN orders_on OR inspect THEN (SELECT count(*) FROM public.app_proc_receipt_lines rl JOIN public.app_proc_receipts r ON r.id = rl.receipt_id
      WHERE r.status = 'final' AND rl.held > 0) ELSE 0 END,
    'draft_receipts', CASE WHEN inspect THEN (SELECT count(*) FROM public.app_proc_receipts r WHERE r.status = 'draft' AND (s = 'all' OR r.created_by = me)) ELSE 0 END);
END $$;

-- ---------------------------------------------------------------- settings
CREATE FUNCTION public.app_proc_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.proc_require('procurement.settings');
  RETURN app_private.proc_settings() || jsonb_build_object('enabled', app_private.workspace_on('procurement'),
    'switch', (SELECT jsonb_build_object('reason', s.reason, 'changed_at', s.changed_at, 'changed_by', app_private.person_json(s.changed_by))
      FROM public.app_workspace_switches s WHERE s.kind = 'procurement'),
    'standard_terms', app_private.proc_standard_terms(),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('at', l.at, 'by', app_private.person_json(l.actor_id), 'action', l.action, 'details', l.details, 'reason', l.reason)
      ORDER BY l.at DESC) FROM (SELECT * FROM public.app_proc_log l WHERE l.entity = 'settings' ORDER BY l.at DESC LIMIT 30) l), '[]'::jsonb));
END $$;

CREATE FUNCTION public.app_proc_settings_save(p_settings jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE s jsonb := coalesce(p_settings, '{}'::jsonb); cur jsonb := app_private.proc_settings(); nxt jsonb := '{}'::jsonb; k text; v_lim numeric;
  v_rate numeric; changed jsonb := '{}'::jsonb; sw jsonb;
BEGIN
  PERFORM app_private.proc_require('procurement.settings');
  FOR k IN SELECT jsonb_object_keys(s) LOOP
    IF k NOT IN ('legal_exemption_limit', 'single_source_reason_required', 'order_prefix', 'request_prefix', 'package_prefix', 'receipt_prefix',
                 'default_vat_rate', 'enabled', 'switch_reason') THEN
      RAISE EXCEPTION 'unknown_field: %', k USING ERRCODE = 'WS422';
    END IF;
  END LOOP;
  IF s ? 'legal_exemption_limit' THEN
    IF nullif(btrim(coalesce(s->>'legal_exemption_limit', '')), '') IS NULL THEN nxt := nxt || '{"legal_exemption_limit": null}'::jsonb;
    ELSE
      v_lim := app_private.proc_num(s->>'legal_exemption_limit');
      IF v_lim IS NULL OR v_lim < 0 OR v_lim <> round(v_lim, 2) THEN RAISE EXCEPTION 'amount_invalid: the limit is an amount in SAR' USING ERRCODE = 'WS422'; END IF;
      nxt := nxt || jsonb_build_object('legal_exemption_limit', to_char(v_lim, 'FM999999999990.00'));
    END IF;
  END IF;
  IF s ? 'single_source_reason_required' THEN
    IF jsonb_typeof(s->'single_source_reason_required') <> 'boolean' THEN RAISE EXCEPTION 'invalid_fields: yes or no' USING ERRCODE = 'WS422'; END IF;
    nxt := nxt || jsonb_build_object('single_source_reason_required', s->'single_source_reason_required');
  END IF;
  FOREACH k IN ARRAY ARRAY['order_prefix', 'request_prefix', 'package_prefix', 'receipt_prefix'] LOOP
    IF s ? k THEN
      IF coalesce(s->>k, '') !~ '^[A-Z]{1,6}$' THEN RAISE EXCEPTION 'prefix_invalid: one to six capital letters' USING ERRCODE = 'WS422'; END IF;
      nxt := nxt || jsonb_build_object(k, s->>k);
    END IF;
  END LOOP;
  IF s ? 'default_vat_rate' THEN
    v_rate := app_private.proc_num(s->>'default_vat_rate');
    IF v_rate IS NULL OR v_rate < 0 OR v_rate > 100 OR v_rate <> round(v_rate, 2) THEN RAISE EXCEPTION 'vat_rate_invalid: a rate from 0 to 100' USING ERRCODE = 'WS422'; END IF;
    nxt := nxt || jsonb_build_object('default_vat_rate', v_rate::text);
  END IF;
  SELECT coalesce(jsonb_object_agg(x.key, jsonb_build_object('from', cur->x.key, 'to', x.value)), '{}'::jsonb) INTO changed
    FROM jsonb_each(nxt) x WHERE cur->x.key IS DISTINCT FROM x.value;
  IF changed <> '{}'::jsonb THEN
    UPDATE public.app_workspaces SET settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{procurement}',
      coalesce(settings->'procurement', '{}'::jsonb) || nxt) WHERE kind = 'procurement';
    PERFORM app_private.proc_log('settings', NULL, 'changed', changed);
  END IF;
  IF s ? 'enabled' THEN
    IF jsonb_typeof(s->'enabled') <> 'boolean' THEN RAISE EXCEPTION 'invalid_fields: yes or no' USING ERRCODE = 'WS422'; END IF;
    sw := app_private.workspace_enabled_set('procurement', (s->>'enabled')::boolean, s->>'switch_reason');
    IF (sw->>'changed')::boolean THEN
      PERFORM app_private.proc_log('settings', NULL, CASE WHEN (s->>'enabled')::boolean THEN 'switched_on' ELSE 'switched_off' END, '{}'::jsonb, s->>'switch_reason');
    END IF;
  END IF;
  RETURN public.app_proc_settings();
END $$;

-- ---------------------------------------------------------------- supplier trade details
-- The shape of app_parties.trade (Procurement's; docs/procurement.md): status approved,
-- provisional or suspended (with a reason), categories, lead time, payment terms, a contact.
CREATE FUNCTION app_private.proc_trade_clean(p jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
DECLARE t jsonb := coalesce(p, '{}'::jsonb); v_status text := coalesce(t->>'status', 'provisional'); v_cats jsonb := '[]'::jsonb; c text;
  v_lead numeric; v_pay numeric; v_phone text; k text;
BEGIN
  IF jsonb_typeof(t) <> 'object' THEN RAISE EXCEPTION 'invalid_trade: an object is expected' USING ERRCODE = 'WS422'; END IF;
  FOR k IN SELECT jsonb_object_keys(t) LOOP
    IF k NOT IN ('status', 'status_reason', 'categories', 'lead_time_days', 'payment_terms_days', 'contact_name', 'contact_phone', 'notes') THEN
      RAISE EXCEPTION 'unknown_field: %', k USING ERRCODE = 'WS422';
    END IF;
  END LOOP;
  IF v_status NOT IN ('approved', 'provisional', 'suspended') THEN RAISE EXCEPTION 'invalid_trade: status' USING ERRCODE = 'WS422'; END IF;
  IF v_status = 'suspended' AND app_private.proc_text(t->>'status_reason', 500) IS NULL THEN
    RAISE EXCEPTION 'reason_required: say why the supplier is suspended' USING ERRCODE = 'WS422';
  END IF;
  IF t ? 'categories' THEN
    IF jsonb_typeof(t->'categories') <> 'array' OR jsonb_array_length(t->'categories') > 12 THEN RAISE EXCEPTION 'invalid_trade: up to 12 categories' USING ERRCODE = 'WS422'; END IF;
    FOR c IN SELECT DISTINCT btrim(e) FROM jsonb_array_elements_text(t->'categories') e WHERE btrim(e) <> '' LOOP
      IF char_length(c) > 40 THEN RAISE EXCEPTION 'invalid_trade: a category is at most 40 characters' USING ERRCODE = 'WS422'; END IF;
      v_cats := v_cats || to_jsonb(c);
    END LOOP;
  END IF;
  v_lead := CASE WHEN nullif(t->>'lead_time_days', '') IS NULL THEN NULL ELSE app_private.proc_num(t->>'lead_time_days') END;
  v_pay := CASE WHEN nullif(t->>'payment_terms_days', '') IS NULL THEN NULL ELSE app_private.proc_num(t->>'payment_terms_days') END;
  IF v_lead IS NOT NULL AND (v_lead < 0 OR v_lead > 730 OR v_lead <> trunc(v_lead)) THEN RAISE EXCEPTION 'lead_time_invalid: 0 to 730 days' USING ERRCODE = 'WS422'; END IF;
  IF v_pay IS NOT NULL AND (v_pay < 0 OR v_pay > 365 OR v_pay <> trunc(v_pay)) THEN RAISE EXCEPTION 'invalid_trade: payment terms 0 to 365 days' USING ERRCODE = 'WS422'; END IF;
  v_phone := nullif(regexp_replace(translate(coalesce(t->>'contact_phone', ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '\D', '', 'g'), '');
  IF v_phone IS NOT NULL AND v_phone !~ '^[0-9]{8,16}$' THEN RAISE EXCEPTION 'phone_invalid' USING ERRCODE = 'WS422'; END IF;
  RETURN jsonb_strip_nulls(jsonb_build_object('status', v_status,
    'status_reason', CASE WHEN v_status = 'suspended' THEN app_private.proc_text(t->>'status_reason', 500) END,
    'categories', v_cats, 'lead_time_days', v_lead::integer, 'payment_terms_days', v_pay::integer,
    'contact_name', app_private.proc_text(t->>'contact_name', 120), 'contact_phone', v_phone, 'notes', app_private.proc_text(t->>'notes', 1000)));
END $$;

CREATE FUNCTION public.app_proc_supplier_trade_save(p_party uuid, p_version integer, p_trade jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.proc_require('procurement.suppliers.manage');
  RETURN public.app_party_save(p_party, p_version, jsonb_build_object('trade', app_private.proc_trade_clean(p_trade)), NULL);
END $$;

REVOKE ALL ON FUNCTION app_private.proc_receipt_lines_json(uuid), app_private.proc_accepted_elsewhere(uuid, uuid),
  app_private.proc_receipt_json(public.app_proc_receipts, boolean), app_private.proc_receipt_save(jsonb), app_private.proc_receipt_send(public.app_proc_receipts),
  app_private.proc_receipt_repairs(uuid), app_private.proc_receipt_finalise(jsonb), app_private.proc_receipt_correct(jsonb),
  app_private.proc_receipt_discard(jsonb), app_private.proc_package_json(public.app_proc_packages, boolean, jsonb), app_private.proc_trade_clean(jsonb)
  FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.app_proc_projects(text), public.app_proc_requests(jsonb), public.app_proc_request(uuid),
  public.app_proc_request_action(text, jsonb), public.app_proc_packages(jsonb), public.app_proc_package(uuid), public.app_proc_package_action(text, jsonb),
  public.app_proc_orders(jsonb), public.app_proc_order(uuid), public.app_proc_order_action(text, jsonb), public.app_proc_deliveries(jsonb),
  public.app_proc_receipt(uuid), public.app_proc_receipt_action(text, jsonb), public.app_proc_file_action(text, jsonb), public.app_proc_history(text, uuid),
  public.app_proc_approvals(), public.app_proc_today(), public.app_proc_settings(), public.app_proc_settings_save(jsonb),
  public.app_proc_supplier_trade_save(uuid, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_proc_projects(text), public.app_proc_requests(jsonb), public.app_proc_request(uuid),
  public.app_proc_request_action(text, jsonb), public.app_proc_packages(jsonb), public.app_proc_package(uuid), public.app_proc_package_action(text, jsonb),
  public.app_proc_orders(jsonb), public.app_proc_order(uuid), public.app_proc_order_action(text, jsonb), public.app_proc_deliveries(jsonb),
  public.app_proc_receipt(uuid), public.app_proc_receipt_action(text, jsonb), public.app_proc_file_action(text, jsonb), public.app_proc_history(text, uuid),
  public.app_proc_approvals(), public.app_proc_today(), public.app_proc_settings(), public.app_proc_settings_save(jsonb),
  public.app_proc_supplier_trade_save(uuid, integer, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

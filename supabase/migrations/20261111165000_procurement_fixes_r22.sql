-- Procurement: corrections from the recheck of the joint R17 release (round R22; docs/procurement.md).
--
-- * R22-R-1 / R22-U-3: a repair's approved cost reads as two whole lines, one Arabic and one English, with
--   grouped figures, and is refreshed when Property management sends a newer version of the repair.
--   A newer version without a need-by date keeps the date the request already has (R24-B-2).
-- * R22-U-6: an order's lines carry `line_no` in the funding and issued-order handoffs (the order
--   snapshot), so Finance numbers lines as the order does after a priced change sets one to zero. Sending a
--   version that was already sent returns its existing requests instead of opening them again, so a version
--   sent before this migration is not refused because its payload gained the field.
--
-- Replaces four functions and adds one. No table, data or read rule changes.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- An amount as text with grouped figures and two decimals; a value that is not a number is kept as it came.
CREATE FUNCTION app_private.proc_money_text(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
  SELECT coalesce(to_char(app_private.proc_num(p), 'FM999,999,999,990.00'), nullif(btrim(coalesce(p, '')), ''), '—') $$;

-- Property management's approved cost as a request's note: an Arabic line, then an English line
-- (R22-U-3). An amount in four parts (since 20261111160000) or a plain figure.
CREATE OR REPLACE FUNCTION app_private.proc_cost_note(p jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
DECLARE t text; b text; v text; r text;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) = 'null' THEN RETURN NULL; END IF;
  IF jsonb_typeof(p) = 'object' THEN
    t := app_private.proc_money_text(p->>'total');
    b := app_private.proc_money_text(p->>'before_vat');
    v := app_private.proc_money_text(p->>'vat');
    r := coalesce(rtrim(rtrim(to_char(app_private.proc_num(p->>'vat_rate'), 'FM990.00'), '0'), '.'), '—');
    RETURN 'التكلفة المعتمدة في إدارة الأملاك: ' || t || ' ر.س شامل الضريبة (' || b || ' ر.س قبل الضريبة، والضريبة ' || v || ' ر.س بنسبة ' || r || '%)'
      || E'\n' || 'Approved cost in Property management: SAR ' || t || ' with VAT (SAR ' || b || ' before VAT, VAT SAR ' || v || ' at ' || r || '%)';
  END IF;
  t := app_private.proc_money_text(p #>> '{}');
  RETURN 'التكلفة المعتمدة في إدارة الأملاك: ' || t || ' ر.س' || E'\n' || 'Approved cost in Property management: SAR ' || t;
END $$;

-- R22-R-1: taking a newer version of a repair on refreshes its cost note.
CREATE OR REPLACE FUNCTION app_private.proc_repair_take(p jsonb) RETURNS jsonb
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
    -- The approved cost may have changed with the new version (R22-R-1). A repair request's note holds
    -- only the generated cost (an approved request's notes are not edited by hand), so it is refreshed
    -- while it still starts as generated, in this format or 20261111161000's.
    UPDATE public.app_proc_requests SET title = left(v_scope, 160), pm_handoff_id = h.id,
      need_by = coalesce(app_private.proc_date(h.payload->>'need_by'), need_by),
      notes = CASE WHEN notes IS NULL OR starts_with(notes, 'التكلفة المعتمدة في إدارة الأملاك: ')
                     OR starts_with(notes, 'Approved cost in Property management') THEN app_private.proc_cost_note(h.payload->'approved_cost')
                   ELSE notes END,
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
      app_private.proc_cost_note(h.payload->'approved_cost'),
      'approved', h.opened_by, now(), h.opened_by, now(), 'property', me, me)
    RETURNING * INTO r;
    PERFORM app_private.proc_request_lines_set(r.id, jsonb_build_array(jsonb_build_object('description', left(v_scope, 300), 'qty', '1', 'unit', 'عمل · job')));
    PERFORM app_private.proc_log('request', r.id, 'repair_taken', jsonb_build_object('handoff_id', h.id, 'repair_id', v_repair, 'number', r.number));
  END IF;
  PERFORM app_private.handoff_accept(h.id, 'app_proc_requests', r.id);
  PERFORM app_private.handoff_answer(h.id, 'request_created', jsonb_build_object('request_id', r.id, 'request_number', r.number), 'app_proc_requests', r.id);
  RETURN jsonb_build_object('taken', true, 'repeated', false, 'request', app_private.proc_request_json(r, true));
END $$;

-- R22-U-6: each line of an order version carries its line number.
CREATE OR REPLACE FUNCTION app_private.proc_order_snapshot(o public.app_proc_orders) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('order_id', o.id, 'order_number', o.number, 'order_version', o.version, 'project_id', o.project_id,
    'cost_code', o.cost_code, 'supplier_party_id', o.supplier_party_id, 'terms_mode', o.terms_mode, 'standard_terms', o.standard_terms,
    'terms_file_id', o.terms_file_id, 'amount', app_private.proc_amount(o.before_vat, o.vat_rate, o.vat, o.total),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('line_id', l.id, 'line_no', l.line_no, 'description', l.description, 'qty', app_private.proc_qty_text(l.qty),
        'unit', l.unit, 'unit_price', app_private.proc_price_text(l.unit_price), 'amount', to_char(l.amount, 'FM999999999990.00')) ORDER BY l.line_no)
      FROM public.app_proc_order_lines l WHERE l.order_id = o.id AND l.qty > 0), '[]'::jsonb)) $$;

-- R22-U-6: a version already sent keeps the requests it was sent with.
CREATE OR REPLACE FUNCTION app_private.proc_order_send(p jsonb) RETURNS public.app_proc_orders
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
  -- A version already sent keeps the requests it was sent with: sending it again returns them, even
  -- when the lines' shape has gained a field since (R22-U-6 added line_no), instead of a refusal that
  -- the payload changed without a new version.
  hf := app_private.proc_order_handoff(o.id, o.version, 'proc_funding');
  IF hf.id IS NULL THEN hf := app_private.handoff_open('proc_funding', 'app_proc_orders', o.id, o.version,
    jsonb_build_object('order_id', o.id, 'order_number', o.number, 'order_version', o.version, 'project_id', o.project_id, 'cost_code', o.cost_code,
      'supplier_party_id', o.supplier_party_id, 'amount', snap->'amount', 'lines', snap->'lines')); END IF;
  IF NOT (app_private.proc_order_exempt(o)->>'exempt')::boolean THEN
    hl := app_private.proc_order_handoff(o.id, o.version, 'proc_legal');
    IF hl.id IS NULL THEN hl := app_private.handoff_open('proc_legal', 'app_proc_orders', o.id, o.version,
      jsonb_build_object('order_id', o.id, 'order_number', o.number, 'version', o.version, 'supplier_party_id', o.supplier_party_id,
        'total', snap->'amount'->>'total', 'amount', snap->'amount', 'terms_mode', o.terms_mode, 'terms_file_id', o.terms_file_id,
        'standard_terms_version', o.standard_terms->>'version')); END IF;
  END IF;
  UPDATE public.app_proc_orders SET funding_handoff_id = CASE WHEN o.status = 'draft' THEN hf.id ELSE funding_handoff_id END,
    legal_handoff_id = CASE WHEN o.status = 'draft' THEN hl.id ELSE legal_handoff_id END WHERE id = o.id RETURNING * INTO o;
  PERFORM app_private.proc_log('order', o.id, 'sent', jsonb_build_object('version', o.version, 'funding_handoff_id', hf.id, 'legal_handoff_id', hl.id));
  RETURN o;
END $$;

REVOKE ALL ON FUNCTION app_private.proc_money_text(text) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

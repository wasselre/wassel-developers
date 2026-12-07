-- Repairs in one task each (owner standard, 6 Dec 2026: "in one pop-up, you go through the full operation").
-- Two browser functions, each one transaction that runs the existing repair and finance actions in order, so every
-- step keeps its own permission check and a failure part way leaves nothing half done:
--   app_pm_repair_report  report → assign/contractor/who pays → quote → office approval within the limit
--   app_pm_repair_limit   (read) the office's repair limit for a unit, shown before approving
--   app_pm_repair_finish  after photos → complete → close → supplier bill → post → pay → tenant charge
--   app_private.pm_inspection_repair  (internal) a move-out inspection outcome «صيانة» becomes a repair, called only
--                                    from the move-out function, which checks its own permission
-- Adds no table, column, permission or data. Backward compatible: the existing actions are unchanged.
-- No new permission keys, by decision (coordinator, 6 Dec 2026): these tasks run the same actions, each still checked
-- under its own key at every layer (request_save and close: pm.maintenance.manage; approval: pm.maintenance.approve;
-- completion: that key or the assignee; bill, post, pay, tenant charge: pm.finance.manage). The access really is the
-- same, so AGENTS.md's rule "share a key only when the access really is the same" applies; a second key for the same
-- action would let the two disagree.

-- ---------------------------------------------------------------- report a repair
-- p_payload: the request fields of request_save (pm_unit_id, title, description, category, urgency,
-- blocks_letting, assigned_to, request_key), plus optional photos [file ids, before], contractor_party_id,
-- cost_bearer, quote {amount, scope} and approve = 'office'.
-- The same request_key returns the repair already made, untouched. An office approval above the office's limit
-- is not an error: the quote waits for the owner, as it would on the repair page.
CREATE FUNCTION public.app_pm_repair_report(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); saved jsonb; id_ uuid; r public.app_pm_requests; f text;
  quote_ jsonb; amt numeric; lim numeric; approval text;
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF jsonb_typeof(coalesce(p->'quote', 'null'::jsonb)) NOT IN ('object', 'null') OR jsonb_typeof(coalesce(p->'photos', '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'request_fields: Choose the kind of repair and how urgent it is' USING ERRCODE = 'WS422';
  END IF;
  saved := public.app_pm_maintenance_action('request_save',
    p - 'id' - 'request_id' - 'contractor_party_id' - 'cost_bearer' - 'quote' - 'approve' - 'photos');
  id_ := (saved->>'id')::uuid;
  IF coalesce((saved->>'repeated')::boolean, false) THEN
    RETURN jsonb_build_object('ok', true, 'id', id_, 'repeated', true);
  END IF;

  FOR f IN SELECT jsonb_array_elements_text(coalesce(p->'photos', '[]'::jsonb)) LOOP
    PERFORM public.app_pm_maintenance_action('photo_link', jsonb_build_object('id', id_, 'file_id', f, 'item_key', 'before'));
  END LOOP;

  IF app_private.lz_uuid(p->>'contractor_party_id') IS NOT NULL OR nullif(p->>'cost_bearer', '') IS NOT NULL THEN
    PERFORM public.app_pm_maintenance_action('triage', jsonb_strip_nulls(jsonb_build_object('id', id_,
      'contractor_party_id', app_private.lz_uuid(p->>'contractor_party_id'), 'cost_bearer', nullif(p->>'cost_bearer', ''))));
  END IF;

  IF p->'quote' IS NOT NULL AND jsonb_typeof(p->'quote') = 'object' THEN
    quote_ := public.app_pm_maintenance_action('quote_add', jsonb_build_object('id', id_,
      'amount', p->'quote'->>'amount', 'scope', coalesce(nullif(p->'quote'->>'scope', ''), p->>'title'),
      'contractor_party_id', app_private.lz_uuid(p->>'contractor_party_id')));
    IF p->>'approve' = 'office' THEN
      -- Refuses without pm.maintenance.approve, as the repair page does; within the limit it approves in this save.
      PERFORM app_private.pm_require('pm.maintenance.approve');
      SELECT * INTO r FROM public.app_pm_requests WHERE id = id_;
      amt := app_private.pm_money(p->'quote'->>'amount');
      lim := app_private.pm_request_limit(r);
      IF amt <= lim THEN
        PERFORM public.app_pm_maintenance_action('quote_approve', jsonb_build_object('id', id_, 'route', 'office_limit'));
        approval := 'office';
      ELSE
        approval := 'owner_needed';
      END IF;
    END IF;
  ELSIF p->>'approve' = 'office' THEN
    RAISE EXCEPTION 'quote_state: There is no quote waiting for approval' USING ERRCODE = 'WS409';
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', id_, 'repeated', false, 'quote_id', quote_->>'id', 'approval', approval, 'office_limit', lim);
END $$;

-- ---------------------------------------------------------------- the office's repair limit for a unit
-- Read before saving, so «طلب صيانة» shows the limit beside the approval tick and greys the tick above it. Same
-- reader as the approval itself (pm.maintenance.approve) and only for a unit the person may see; changes nothing.
CREATE FUNCTION public.app_pm_repair_limit(p_unit uuid) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_pm_requests;
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_require('pm.maintenance.approve');
  IF p_unit IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_pm_units u WHERE u.id = p_unit AND u.workspace_id = app_private.pm_ws())
     OR NOT app_private.pm_sees('pm.properties.view', NULL, p_unit) THEN
    RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404';
  END IF;
  r.pm_unit_id := p_unit;
  RETURN app_private.pm_request_limit(r);
END $$;

-- ---------------------------------------------------------------- finish and bill
-- p_payload: id, request_key (required), photos [file ids, after], note, close (boolean), bill {amount, bill_date,
-- number, post (boolean), pay {amount, paid_on, reference}}, charge_tenant {amount, due_on}.
-- Each step runs only when asked and only under its own key (complete: maintenance key or the assignee; close:
-- maintenance key; bill, post, pay and tenant charge: pm.finance.manage). The same request_key returns the first
-- result and repeats nothing, so a retried save never pays twice.
CREATE FUNCTION public.app_pm_repair_finish(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); r public.app_pm_requests; key_ text := app_private.pm_text(p->>'request_key', 80);
  done jsonb; f text; bill_ jsonb; bill_id uuid; st text; charge_ jsonb; out_ jsonb;
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF key_ IS NULL THEN RAISE EXCEPTION 'request_key: The save has no key; open the task again' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO r FROM public.app_pm_requests WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = app_private.pm_ws() FOR UPDATE;
  IF r.id IS NULL OR NOT app_private.pm_request_visible(r) THEN
    PERFORM app_private.pm_require('pm.maintenance.view');
    RAISE EXCEPTION 'request_not_found: This request is not available' USING ERRCODE = 'WS404';
  END IF;
  SELECT l.details INTO done FROM public.app_pm_log l
   WHERE l.entity = 'request' AND l.entity_id = r.id AND l.action = 'repair_finished' AND l.request_id = key_ ORDER BY l.id LIMIT 1;
  IF done IS NOT NULL THEN RETURN done || jsonb_build_object('repeated', true); END IF;

  FOR f IN SELECT jsonb_array_elements_text(coalesce(p->'photos', '[]'::jsonb)) LOOP
    PERFORM public.app_pm_maintenance_action('photo_link', jsonb_build_object('id', r.id, 'file_id', f, 'item_key', 'after'));
  END LOOP;
  IF r.status NOT IN ('completed', 'closed') THEN
    PERFORM public.app_pm_maintenance_action('complete', jsonb_build_object('id', r.id, 'note', p->>'note'));
  END IF;
  IF coalesce((p->>'close')::boolean, false) THEN
    SELECT status INTO st FROM public.app_pm_requests WHERE id = r.id;
    IF st <> 'closed' THEN PERFORM public.app_pm_maintenance_action('close', jsonb_build_object('id', r.id)); END IF;
  END IF;

  IF jsonb_typeof(p->'bill') = 'object' THEN
    bill_ := public.app_pm_maintenance_action('bill_from_request', jsonb_strip_nulls(jsonb_build_object('id', r.id,
      'amount', p->'bill'->>'amount', 'bill_date', p->'bill'->>'bill_date', 'number', p->'bill'->>'number')));
    bill_id := (bill_->>'bill_id')::uuid;
    -- A bill someone else made meanwhile is used, never a second one, and it is neither posted nor paid on this
    -- save's older read: the result says so and the person decides on it in Property finance.
    IF coalesce((bill_->>'repeated')::boolean, false) THEN NULL;
    ELSIF coalesce((p->'bill'->>'post')::boolean, false) THEN
      SELECT status INTO st FROM public.app_pm_bills WHERE id = bill_id;
      IF st = 'draft' THEN PERFORM public.app_pm_finance_action('bill_post', jsonb_build_object('id', bill_id)); END IF;
    END IF;
    IF jsonb_typeof(p->'bill'->'pay') = 'object' AND NOT coalesce((bill_->>'repeated')::boolean, false) THEN
      PERFORM public.app_pm_finance_action('bill_pay', jsonb_strip_nulls(jsonb_build_object('id', bill_id,
        'amount', p->'bill'->'pay'->>'amount', 'paid_on', p->'bill'->'pay'->>'paid_on', 'reference', p->'bill'->'pay'->>'reference',
        'request_id', key_)));
    END IF;
  END IF;

  IF jsonb_typeof(p->'charge_tenant') = 'object' THEN
    charge_ := public.app_pm_maintenance_action('charge_tenant', jsonb_strip_nulls(jsonb_build_object('id', r.id,
      'amount', p->'charge_tenant'->>'amount', 'due_on', p->'charge_tenant'->>'due_on')));
  END IF;

  SELECT jsonb_build_object('ok', true, 'id', r.id, 'status', z.status, 'bill_id', bill_id,
      'bill_status', (SELECT b.status FROM public.app_pm_bills b WHERE b.id = bill_id),
      'bill_amount', (SELECT b.amount FROM public.app_pm_bills b WHERE b.id = bill_id),
      'bill_repeated', coalesce((bill_->>'repeated')::boolean, false), 'due_id', charge_->>'due_id')
    INTO out_ FROM public.app_pm_requests z WHERE z.id = r.id;
  PERFORM app_private.pm_log('request', r.id, 'repair_finished', r.pm_unit_id, out_, NULL, 'app', key_);
  RETURN out_ || jsonb_build_object('repeated', false);
END $$;

REVOKE ALL ON FUNCTION public.app_pm_repair_report(jsonb), public.app_pm_repair_finish(jsonb), public.app_pm_repair_limit(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_repair_report(jsonb), public.app_pm_repair_finish(jsonb), public.app_pm_repair_limit(uuid) TO authenticated;

-- ---------------------------------------------------------------- a move-out inspection's repair (internal)
-- Agreed with the lease work (pm-lease, 6 Dec 2026): its move-out function, SECURITY DEFINER and checked under its own
-- permission, calls this for each item whose outcome is «صيانة», so the person ending a tenancy does not need
-- pm.maintenance.manage. The repair is source 'inspection', blocks re-letting, and carries the lease and the inspection,
-- so a deposit deduction can cite it. One repair per inspection item, whoever records it again: the key is
-- 'inspection:<inspection>:<item>' (an over-long item key is shortened to its hash). Returns the repair id.
CREATE FUNCTION app_private.pm_inspection_repair(p_unit uuid, p_lease uuid, p_inspection uuid, p_item_key text, p_title text,
  p_description text, p_category text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); i public.app_pm_inspections; r public.app_pm_requests; rk text;
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO i FROM public.app_pm_inspections WHERE id = p_inspection AND workspace_id = ws;
  IF i.id IS NULL OR i.pm_unit_id IS DISTINCT FROM p_unit OR (p_lease IS NOT NULL AND i.lease_id IS DISTINCT FROM p_lease) THEN
    RAISE EXCEPTION 'inspection_not_found: This inspection is not available for that unit and lease' USING ERRCODE = 'WS404';
  END IF;
  IF nullif(btrim(coalesce(p_item_key, '')), '') IS NULL THEN RAISE EXCEPTION 'request_fields: Say which inspection item needs the repair' USING ERRCODE = 'WS422'; END IF;
  rk := 'inspection:' || p_inspection || ':' || btrim(p_item_key);
  IF char_length(rk) > 80 THEN rk := 'inspection:' || p_inspection || ':' || left(md5(btrim(p_item_key)), 16); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app-pm-request-key:' || rk, 0));
  SELECT * INTO r FROM public.app_pm_requests WHERE workspace_id = ws AND request_key = rk;
  IF r.id IS NOT NULL THEN RETURN r.id; END IF;
  r := app_private.pm_request_create(jsonb_build_object('pm_unit_id', p_unit, 'inspection_id', p_inspection, 'title', p_title,
    'description', p_description, 'urgency', 'normal', 'blocks_letting', true, 'request_key', rk,
    'category', CASE WHEN p_category IN ('plumbing', 'electrical', 'ac', 'carpentry', 'painting', 'cleaning', 'appliance', 'structural', 'pest', 'other') THEN p_category ELSE 'other' END),
    'inspection', NULL);
  -- The lease is the one inspected, which at move-out may no longer be the unit's active lease.
  IF r.lease_id IS DISTINCT FROM coalesce(p_lease, i.lease_id) THEN
    UPDATE public.app_pm_requests SET lease_id = coalesce(p_lease, i.lease_id) WHERE id = r.id;
  END IF;
  RETURN r.id;
END $$;

REVOKE ALL ON FUNCTION app_private.pm_inspection_repair(uuid, uuid, uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;

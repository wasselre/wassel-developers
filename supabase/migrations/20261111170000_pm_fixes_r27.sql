-- Property management fixes, part 2, the owner's last small round (2026-11-11, "Yes, fix them") on the
-- final recheck R26 of 372b869 (C:/Users/rayan/Claude/app-sessions/reviews/pm-fixes-4beb4c/round-r27-dispositions.md).
--
-- * R26-B-3: a repair whose Procurement request was cancelled is not "committed", even after it was ordered.
-- * R26-U-5: Finance's committed refusal names the bill (its number, read by name from Finance's bill).
-- * R26-B-2: withdrawing a handoff whose receiver already cancelled what it made answers "settled", not a raw refusal.
-- * R26-U-6: each line of the terms note for Legal ends with its direction mark (U+200F Arabic, U+200E English).
--
-- Additive and backward compatible: one new internal function; four replaced with the same arguments
-- (pm_route_committed, pm_route_acted, app_pm_route_action, pm_agreement_terms_note). No table, column, key or data.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- The receiver's own number for what it made: a Finance bill's number, read by name (Finance may not be installed).
CREATE FUNCTION app_private.pm_handoff_target_number(h public.app_handoffs) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s text;
BEGIN
  IF h.target_id IS NULL OR h.target_table IS DISTINCT FROM 'app_fin_bills' OR to_regclass('public.app_fin_bills') IS NULL THEN
    RETURN NULL;
  END IF;
  EXECUTE 'SELECT nullif(to_jsonb(x)->>''bill_number'', '''') FROM public.app_fin_bills x WHERE x.id = $1' INTO s USING h.target_id;
  RETURN s;
END $$;

CREATE OR REPLACE FUNCTION app_private.pm_route_committed(h public.app_handoffs, p_target_status text) RETURNS boolean
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT h.status = 'answered' AND h.answered_mode IS DISTINCT FROM 'manual' AND (
       (h.type = 'pm_repair_buying' AND h.outcome IN ('ordered', 'received') AND p_target_status IS DISTINCT FROM 'cancelled')
    OR (h.type = 'pm_repair_cost' AND p_target_status IN ('approved', 'exported', 'posted', 'part_paid', 'paid'))) $$;

CREATE OR REPLACE FUNCTION app_private.pm_route_acted(h public.app_handoffs) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF h.answered_mode = 'manual' THEN
    RAISE EXCEPTION 'route_outside: It was recorded as done outside the app, so it stays as it is' USING ERRCODE = 'WS409';
  ELSIF app_private.pm_route_committed(h, app_private.pm_handoff_target_status(h)) THEN
    IF h.type = 'pm_repair_buying' THEN
      RAISE EXCEPTION 'route_committed: Procurement has ordered it as %, so the repair stays as it is; complete it',
        coalesce(nullif(h.answer->>'order_number', ''), 'an order') USING ERRCODE = 'WS409';
    END IF;
    RAISE EXCEPTION 'route_committed: Finance has approved bill %, so the repair stays as it is; complete it',
      coalesce(app_private.pm_handoff_target_number(h), 'without a number') USING ERRCODE = 'WS409';
  ELSIF h.type = 'pm_repair_buying' THEN
    RAISE EXCEPTION 'route_acted_on: Procurement already acted on it as %; ask them to cancel it there, then come back here',
      coalesce(nullif(h.answer->>'request_number', ''), 'a request') USING ERRCODE = 'WS409';
  ELSE
    RAISE EXCEPTION 'route_acted_on: Finance already acted on it with a bill; ask them to cancel the bill there, then come back here' USING ERRCODE = 'WS409';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.app_pm_route_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  r public.app_pm_requests; qt public.app_pm_quotes; h public.app_handoffs; other public.app_handoffs; t text; v integer; payload jsonb; proj uuid; bld uuid;
  rate numeric := coalesce(app_private.pm_num(p->>'vat_rate'), 15); includes boolean := coalesce(p->>'includes_vat', '') = 'true';
  c public.app_pm_parties; files jsonb; need date; amount_ jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_require('pm.repairs.route');
  SELECT * INTO r FROM public.app_pm_requests WHERE id = app_private.lz_uuid(coalesce(p->>'request_id', p->>'id')) AND workspace_id = ws FOR UPDATE;
  IF r.id IS NULL OR NOT app_private.pm_request_visible(r) THEN RAISE EXCEPTION 'request_not_found: This request is not available' USING ERRCODE = 'WS404'; END IF;

  IF p_action = 'withdraw' THEN
    -- A refusal outside the app, or a mistake: the handoff is withdrawn with its reason.
    SELECT * INTO h FROM public.app_handoffs x WHERE x.id = app_private.lz_uuid(p->>'handoff_id') AND x.source_table = 'app_pm_requests'
       AND x.source_id = r.id AND x.type IN ('pm_repair_buying', 'pm_repair_cost');
    IF h.id IS NULL THEN RAISE EXCEPTION 'handoff_not_found: This handoff is not available' USING ERRCODE = 'WS404'; END IF;
    IF h.status = 'answered' AND app_private.pm_route_live(h) THEN PERFORM app_private.pm_route_acted(h); END IF;
    -- Answered, and the receiver cancelled what it made: it holds nothing, so there is nothing left to withdraw (R26-B-2).
    IF h.status = 'answered' THEN
      RETURN jsonb_build_object('ok', true, 'handoff_id', h.id, 'status', h.status, 'settled', true, 'repeated', true);
    END IF;
    h := app_private.handoff_withdraw(h.id, app_private.pm_text(p->>'reason', 500));
    PERFORM app_private.pm_log('request', r.id, 'route_withdrawn', r.pm_unit_id, jsonb_build_object('handoff_id', h.id, 'type', h.type), p->>'reason');
    RETURN jsonb_build_object('ok', true, 'handoff_id', h.id, 'status', h.status);
  END IF;
  IF p_action NOT IN ('send_buying', 'send_cost') THEN RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422'; END IF;

  IF r.cost_bearer IS DISTINCT FROM 'office' THEN
    RAISE EXCEPTION 'not_company_paid: Only a repair the company pays goes to Procurement or Finance' USING ERRCODE = 'WS409';
  END IF;
  IF r.status IN ('cancelled', 'closed') THEN RAISE EXCEPTION 'request_state: This request is closed' USING ERRCODE = 'WS409'; END IF;
  IF rate < 0 OR rate > 100 THEN RAISE EXCEPTION 'vat_rate: The VAT rate is 0 to 100 percent' USING ERRCODE = 'WS422'; END IF;
  t := CASE p_action WHEN 'send_buying' THEN 'pm_repair_buying' ELSE 'pm_repair_cost' END;
  -- One way only: bought through Procurement, or billed to Finance by its contractor.
  other := app_private.pm_request_routed(r.id);
  IF other.id IS NOT NULL AND other.type <> t THEN
    IF other.status = 'answered' THEN PERFORM app_private.pm_route_acted(other); END IF;
    RAISE EXCEPTION 'repair_routed: This repair already went the other way; withdraw that first' USING ERRCODE = 'WS409';
  END IF;
  SELECT * INTO qt FROM public.app_pm_quotes WHERE request_id = r.id AND status = 'approved';
  IF qt.id IS NULL THEN RAISE EXCEPTION 'quote_not_approved: Approve a quote first' USING ERRCODE = 'WS409'; END IF;
  amount_ := app_private.pm_amount(qt.amount, rate, includes);
  bld := coalesce(r.building_id, (SELECT u.building_id FROM public.app_pm_units u WHERE u.id = r.pm_unit_id));
  proj := coalesce((SELECT app_private.lz_uuid(app_private.pm_unit_facts(u)->'project'->>'id') FROM public.app_pm_units u WHERE u.id = r.pm_unit_id),
    (SELECT b.project_id FROM public.app_pm_buildings b WHERE b.id = bld));
  IF t = 'pm_repair_buying' THEN
    need := coalesce(app_private.pm_date(p->>'need_by'), (r.due_by AT TIME ZONE 'Asia/Riyadh')::date);
    payload := jsonb_build_object('repair_id', r.id, 'unit_id', r.pm_unit_id, 'project_id', proj, 'building_id', bld,
      'scope', coalesce(app_private.pm_text(p->>'scope', 2000), r.title || coalesce(': ' || r.description, '')), 'need_by', need,
      'approved_cost', amount_, 'quote_version', qt.version_no);
  ELSE
    SELECT * INTO c FROM public.app_pm_parties z WHERE z.id = coalesce(qt.contractor_party_id, r.contractor_party_id);
    IF c.id IS NULL THEN RAISE EXCEPTION 'contractor_not_found: The quote names no contractor' USING ERRCODE = 'WS409'; END IF;
    IF c.party_id IS NULL OR NOT app_private.party_exists(c.party_id) THEN
      RAISE EXCEPTION 'contractor_not_linked: Link the contractor to the shared supplier list first' USING ERRCODE = 'WS409';
    END IF;
    files := (SELECT coalesce(jsonb_agg(x.file_id ORDER BY x.added_at, x.id), '[]'::jsonb) FROM public.app_pm_files x
      WHERE x.entity = 'request' AND x.entity_id = r.id AND x.removed_at IS NULL);
    payload := jsonb_build_object('repair_id', r.id, 'unit_id', r.pm_unit_id, 'project_id', proj, 'contractor_party_id', c.party_id,
      'amount', amount_, 'evidence_file_ids', files, 'quote_version', qt.version_no);
  END IF;
  -- Sent already with exactly this content: the same handoff (R24-B-3: a corrected scope, need-by
  -- day, amount or file list is a new version).
  h := app_private.pm_request_routed(r.id, t);
  IF h.id IS NOT NULL AND h.payload = payload THEN
    RETURN jsonb_build_object('ok', true, 'handoff_id', h.id, 'status', h.status, 'repeated', true);
  END IF;
  -- Each send is a new version of the repair's handoff of that kind; a newer one replaces an
  -- older one still waiting.
  v := coalesce((SELECT max(x.source_version) FROM public.app_handoffs x WHERE x.source_id = r.id AND x.type = t), 0) + 1;
  h := app_private.handoff_open(t, 'app_pm_requests', r.id, v, payload);
  PERFORM app_private.pm_log('request', r.id, CASE t WHEN 'pm_repair_buying' THEN 'sent_for_buying' ELSE 'sent_to_finance' END, r.pm_unit_id,
    jsonb_build_object('handoff_id', h.id, 'version', v));
  RETURN jsonb_build_object('ok', true, 'handoff_id', h.id, 'status', h.status, 'repeated', false);
END $$;

CREATE OR REPLACE FUNCTION app_private.pm_agreement_terms_note(p_terms uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT
      'الشروط: ' || CASE t.fee_basis WHEN 'percent_of_collected' THEN 'رسوم ' || trim_scale(t.fee_percent)::text || '٪ من الإيجار المحصّل'
                                     WHEN 'fixed_monthly' THEN 'رسوم شهرية ثابتة ' || to_char(t.fee_fixed, 'FM999,999,990.00') || ' ر.س'
                                     ELSE 'بلا رسوم' END
      || '؛ تحصيل الإيجار: ' || CASE WHEN t.can_collect_rent THEN 'نعم' ELSE 'لا' END
      || '؛ توقيع عقود الإيجار: ' || CASE WHEN t.can_sign_leases THEN 'نعم' ELSE 'لا' END
      || '؛ حد اعتماد الصيانة: ' || to_char(t.repair_limit, 'FM999,999,990.00') || ' ر.س'
      || '؛ من ' || to_char(t.effective_from, 'YYYY-MM-DD') || '.' || chr(8207) || chr(10)
      || 'Terms: ' || CASE t.fee_basis WHEN 'percent_of_collected' THEN 'fee ' || trim_scale(t.fee_percent)::text || '% of rent collected'
                                       WHEN 'fixed_monthly' THEN 'fixed monthly fee ' || to_char(t.fee_fixed, 'FM999,999,990.00') || ' SAR'
                                       ELSE 'no fee' END
      || '; may collect rent: ' || CASE WHEN t.can_collect_rent THEN 'yes' ELSE 'no' END
      || '; may sign leases: ' || CASE WHEN t.can_sign_leases THEN 'yes' ELSE 'no' END
      || '; repair approval limit: ' || to_char(t.repair_limit, 'FM999,999,990.00') || ' SAR'
      || '; from ' || to_char(t.effective_from, 'YYYY-MM-DD') || '.' || chr(8206)
    FROM public.app_pm_agreement_terms t WHERE t.id = p_terms),
    'الشروط: لا شروط مسجّلة.' || chr(8207) || chr(10) || 'Terms: none recorded.' || chr(8206)) $$;

-- ---------------------------------------------------------------- grants
-- The replaced browser function keeps its grants; the new one is internal.
REVOKE ALL ON FUNCTION app_private.pm_handoff_target_number(public.app_handoffs) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

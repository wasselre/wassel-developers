-- Finance corrections from the rechecks of the R17 corrections (round R22, 2026-11-10; docs/finance.md):
-- * R22-B-1 / R22-U-2: Property management sends a new approved cost as a new version of the same repair. When the
--   repair's bill was approved before it, taking it on now answers it billed_earlier, with the bill and both totals,
--   so Property management hears back. The bill keeps Property's latest approved total, and screens flag the bill
--   when that total is below it (a credit note, or paying only up to it, is Finance's call). A version taken on
--   before this release and left unanswered is answered the next time it is taken on.
-- * R22-B-2: the funding list reads the caller's finance.reservations.decide once per call, not once per issued order.
--
-- New: 1 function, 1 column. Replaces 3 functions. Backward compatible; no data moves.

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- R22-B-1: a new cost after the bill's approval
-- The latest approved total Property management sent for the repair after its bill stopped moving with new costs.
ALTER TABLE public.app_fin_bills ADD COLUMN repair_cost_now numeric(14,2) CHECK (repair_cost_now >= 0);

-- What becomes of a repair version Finance has taken on while the repair already has a bill on another version:
-- a bill not yet approved moves onto it, is matched again against the new cost and the version is answered
-- bill_registered (R17); a bill approved before is not changed, the version is answered billed_earlier with the bill
-- and both totals, and the bill keeps the new approved total. Returns the bill moved, or NULL.
CREATE FUNCTION app_private.fin_repair_settle(p_handoff uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs; b public.app_fin_bills; me uuid := app_private.app_user_id(); v_total numeric; approved numeric[];
BEGIN
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_handoff;
  IF h.id IS NULL OR h.type <> 'pm_repair_cost' OR h.status <> 'accepted' THEN RETURN NULL; END IF;
  SELECT * INTO b FROM public.app_fin_bills x
   WHERE x.repair_id = coalesce(app_private.fin_uuid(h.payload->>'repair_id'), h.id) AND x.status <> 'cancelled'
     AND x.repair_handoff_id IS DISTINCT FROM h.id
   FOR UPDATE;
  IF b.id IS NULL THEN RETURN NULL; END IF;
  IF b.status IN ('registered', 'on_hold', 'ready') THEN
    UPDATE public.app_fin_bills SET repair_handoff_id = h.id, repair_cost_now = NULL, version = version + 1, updated_by = me, updated_at = now()
     WHERE id = b.id;
    PERFORM app_private.fin_log('bill', b.id, 'repair_version_moved', jsonb_build_object('from', b.repair_handoff_id, 'to', h.id,
      'repair_id', h.payload->>'repair_id'));
    PERFORM app_private.fin_match(b.id);
    PERFORM app_private.fin_bill_tell(b.id, 'registered');
    RETURN b.id;
  END IF;
  SELECT v.total INTO v_total FROM public.app_fin_bill_versions v WHERE v.id = b.current_version_id;
  approved := app_private.fin_amount_parts(h.payload->'amount');
  UPDATE public.app_fin_bills SET repair_cost_now = approved[4], version = version + 1, updated_by = me, updated_at = now() WHERE id = b.id;
  PERFORM app_private.fin_log('bill', b.id, CASE WHEN approved[4] < v_total THEN 'repair_cost_below_bill' ELSE 'repair_cost_after_approval' END,
    jsonb_build_object('handoff_id', h.id, 'approved_total', app_private.fin_m(approved[4]), 'bill_total', app_private.fin_m(v_total)));
  PERFORM app_private.fin_answer(h.id, 'billed_earlier', jsonb_build_object('bill_id', b.id, 'bill_ref', app_private.fin_bill_ref(b.ref_no),
    'bill_number', b.bill_number, 'bill_status', b.status, 'bill_total', app_private.fin_m(v_total),
    'approved_total', app_private.fin_m(approved[4]), 'below_bill', approved[4] < v_total), 'app_fin_bills', b.id);
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.app_fin_repair_take(p_handoff uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.bills.register'); h public.app_handoffs; moved uuid;
BEGIN
  PERFORM app_private.fin_require_on();
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_handoff;
  IF h.id IS NULL OR h.type <> 'pm_repair_cost' THEN RAISE EXCEPTION 'not_found: repair' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.fin_may_act(h, 'repair');
  IF h.status = 'answered' THEN RETURN app_private.handoff_json(h) || jsonb_build_object('repeated', true); END IF;
  IF h.status = 'accepted' THEN
    -- Taken on before: settle what an earlier release left unanswered.
    moved := app_private.fin_repair_settle(h.id);
    RETURN app_private.handoff_json((SELECT x FROM public.app_handoffs x WHERE x.id = h.id)) || jsonb_build_object('repeated', true, 'moved_bill', moved);
  END IF;
  PERFORM app_private.handoff_receiver_may_act(h);
  IF h.status <> 'open' THEN RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409'; END IF;
  IF app_private.fin_amount_parts(h.payload->'amount') IS NULL THEN
    h := app_private.handoff_refuse(h.id, 'repair_cost_invalid', 'Finance could not read the approved cost of this repair');
    RETURN app_private.handoff_json(h) || jsonb_build_object('repeated', false);
  END IF;
  h := app_private.handoff_accept(h.id, NULL, NULL);
  moved := app_private.fin_repair_settle(h.id);
  PERFORM app_private.fin_log('handoff', h.id, 'repair_taken', jsonb_build_object('repair_id', h.payload->>'repair_id', 'moved_bill', moved));
  RETURN app_private.handoff_json((SELECT x FROM public.app_handoffs x WHERE x.id = h.id)) || jsonb_build_object('repeated', false, 'moved_bill', moved);
END $$;

-- A bill for lists, with Property management's latest approved total for a repair bill approved before it, and
-- whether that total is below the bill.
CREATE OR REPLACE FUNCTION app_private.fin_bill_row(b public.app_fin_bills) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', b.id, 'ref', app_private.fin_bill_ref(b.ref_no), 'supplier', app_private.party_label(b.party_id),
    'bill_number', b.bill_number, 'bill_date', b.bill_date, 'due_date', b.due_date, 'project', app_private.fin_project_json(b.project_id),
    'cost_code', app_private.fin_code_json(b.cost_code_id), 'source', b.source, 'manual', b.manual, 'order_id', b.order_id,
    'order_number', b.order_number, 'status', b.status,
    'amount', (SELECT app_private.fin_amount_json(v.before_vat, v.vat_rate, v.vat, v.total) FROM public.app_fin_bill_versions v WHERE v.id = b.current_version_id),
    'version_no', (SELECT v.version_no FROM public.app_fin_bill_versions v WHERE v.id = b.current_version_id),
    'open_holds', (SELECT count(*)::integer FROM public.app_fin_holds h WHERE h.bill_id = b.id AND h.version_id = b.current_version_id AND h.status = 'open'),
    'hold_kinds', (SELECT coalesce(jsonb_agg(DISTINCT h.kind), '[]'::jsonb) FROM public.app_fin_holds h WHERE h.bill_id = b.id AND h.version_id = b.current_version_id AND h.status = 'open'),
    'paid', app_private.fin_m(app_private.fin_bill_paid(b.id)),
    'repair_cost_now', app_private.fin_m(b.repair_cost_now),
    'repair_cost_below', coalesce((SELECT b.repair_cost_now < v.total FROM public.app_fin_bill_versions v WHERE v.id = b.current_version_id), false),
    'registered_by', app_private.person_json(b.registered_by), 'registered_at', b.registered_at, 'version', b.version) $$;

-- ---------------------------------------------------------------- R22-B-2: the funding list
CREATE OR REPLACE FUNCTION public.app_fin_funding(p_open_only boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE can_decide boolean;
BEGIN
  PERFORM app_private.fin_require('finance.reservations.decide', 'finance.costs.view');
  can_decide := app_private.fin_holds('finance.reservations.decide');
  RETURN jsonb_build_object(
    'requests', coalesce((
      WITH rq AS MATERIALIZED (
        SELECT h, r, app_private.fin_uuid(h.payload->>'project_id') AS pid, app_private.fin_code_id(h.payload->>'cost_code') AS cid
          FROM public.app_handoffs h JOIN app_private.fin_reach_of(ARRAY['proc_funding']) r ON r.type = h.type
         WHERE h.type = 'proc_funding' AND app_private.fin_receives(h, r)
           AND (NOT coalesce(p_open_only, true) OR h.status IN ('open', 'accepted')
                OR EXISTS (SELECT 1 FROM public.app_fin_reservations fr WHERE fr.handoff_id = h.id AND fr.status IN ('held', 'reserved')))),
      av AS MATERIALIZED (
        SELECT p.pid, p.cid, app_private.fin_available(p.pid, p.cid) AS a, app_private.fin_basis(p.pid) AS basis
          FROM (SELECT DISTINCT rq.pid, rq.cid FROM rq WHERE rq.pid IS NOT NULL AND rq.cid IS NOT NULL) p)
      SELECT jsonb_agg(app_private.fin_handoff_row(rq.h, rq.r) || jsonb_build_object(
          'reservation', (SELECT app_private.fin_reservation_json(fr) FROM public.app_fin_reservations fr WHERE fr.handoff_id = (rq.h).id),
          'project', app_private.fin_project_json(rq.pid),
          'supplier', app_private.party_label(app_private.fin_uuid((rq.h).payload->>'supplier_party_id')),
          'cost_code_known', rq.cid IS NOT NULL,
          'available', CASE WHEN av.pid IS NULL THEN NULL
            ELSE jsonb_build_object('before_vat', app_private.fin_m(av.a[1]), 'total', app_private.fin_m(av.a[2]), 'basis', av.basis) END)
          ORDER BY (rq.h).opened_at DESC)
        FROM rq LEFT JOIN av ON av.pid = rq.pid AND av.cid = rq.cid), '[]'::jsonb),
    'orders', coalesce((SELECT jsonb_agg(app_private.fin_handoff_row(h, r) || jsonb_build_object(
        'files', app_private.fin_handoff_files(h.payload),
        'commitment', (SELECT app_private.fin_commitment_json(c) FROM public.app_fin_commitments c WHERE c.handoff_id = h.id),
        -- Commit it here: open, or settled by evidence while Finance was off and not committed since.
        'can_commit', NOT EXISTS (SELECT 1 FROM public.app_fin_commitments c WHERE c.handoff_id = h.id)
          AND (h.status IN ('open', 'accepted') OR (h.status = 'answered' AND h.answered_mode = 'manual'))
          AND can_decide AND r.live
          AND (r.is_owner OR app_private.handoff_reached(h, r.s_to, r.me, r.team_to))
          AND (r.is_owner OR h.opened_by IS DISTINCT FROM r.me)) ORDER BY h.opened_at DESC)
      FROM public.app_handoffs h JOIN app_private.fin_reach_of(ARRAY['proc_order_issued']) r ON r.type = h.type
      WHERE h.type = 'proc_order_issued' AND app_private.fin_receives(h, r)
       AND (NOT coalesce(p_open_only, true) OR h.status IN ('open', 'accepted')
            OR (h.status = 'answered' AND h.answered_mode = 'manual' AND NOT EXISTS (SELECT 1 FROM public.app_fin_commitments c WHERE c.handoff_id = h.id)))), '[]'::jsonb),
    'commitments', CASE WHEN coalesce(p_open_only, true) THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(app_private.fin_commitment_json(c) ORDER BY c.created_at DESC)
      FROM public.app_fin_commitments c), '[]'::jsonb) END,
    'can', jsonb_build_object('decide', can_decide AND app_private.handoff_receiver_live('proc_funding')));
END $$;

-- ---------------------------------------------------------------- access
REVOKE ALL ON FUNCTION app_private.fin_repair_settle(uuid) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Finance corrections from the joint purchase-to-pay release reviews (round R17, 2026-11-10; docs/finance.md):
-- * R17-B-1 (with Procurement): cancelling an order releases what Finance reserved for it. Procurement's cancel
--   calls app_private.fin_order_cancelled in the same transaction.
-- * R17-B-3: the bills, payments, reconcile, export, Today, inbox and funding lists work out the reader's scope of
--   finance.bills.view and team once per call (app_private.fin_bill_reach) instead of a permission call per row;
--   the inbox builds the issued orders once per call instead of searching every handoff for each delivery; the
--   funding list works out each project and cost code's available amount once.
-- * R17-U-1: deliveries and order lines carry each line's number and description, not only its id.
-- * R17-B-4: recording a payment re-checks the Legal hold and that the account is still verified.
-- * R17-B-5: finance.reservations.decide is scoped, so D-6 applies to funding requests and issued orders. Every
--   role that holds it holds it at 'all', so no one's access changes.
-- * R17-B-6: one repair has one live bill, whichever handoff version or source names it. Property sends a new
--   approved cost as a new version of the same repair (PM part 2, 20261111160000): taking it on moves a bill not
--   yet approved onto it (matched again against the new cost, the new version answered), and the inbox and Today
--   find a repair's bill by the repair, not by the handoff.
--
-- New: 2 types, 6 functions, 1 column, 1 index, 1 trigger. Replaces 12 functions. Backward compatible; the only
-- data written fills the new column.

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- R17-B-5: funding follows D-6
UPDATE public.app_permission_catalog SET scoped = true WHERE key = 'finance.reservations.decide' AND NOT scoped;

-- ---------------------------------------------------------------- R17-B-1: an order cancelled in Procurement
-- Procurement cancels a draft order after its own checks and calls this in the same transaction: every
-- reservation still reserved or held for the order, in any version, is released with the reason, so the budget
-- gets the money back. An order Finance has committed is not cancelled this way, so it is refused and the cancel
-- rolls back. Idempotent; works whether Finance is on or off; returns how many reservations were released.
CREATE FUNCTION app_private.fin_order_cancelled(p_order uuid, p_reason text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE why text := left('Order cancelled: ' || coalesce(nullif(btrim(p_reason), ''), '—'), 500); x public.app_fin_reservations;
  v_project uuid; n integer := 0;
BEGIN
  IF p_order IS NULL THEN RETURN 0; END IF;
  IF EXISTS (SELECT 1 FROM public.app_fin_commitments c WHERE c.order_id = p_order AND c.status = 'open') THEN
    RAISE EXCEPTION 'order_committed: Finance has committed this order, so it is not cancelled as a draft' USING ERRCODE = 'WS409';
  END IF;
  FOR v_project IN SELECT DISTINCT r.project_id FROM public.app_fin_reservations r
                    WHERE r.order_id = p_order AND r.status IN ('reserved', 'held') ORDER BY 1 LOOP
    PERFORM app_private.fin_lock_project(v_project);
  END LOOP;
  FOR x IN SELECT * FROM public.app_fin_reservations r WHERE r.order_id = p_order AND r.status IN ('reserved', 'held')
            ORDER BY r.order_version FOR UPDATE LOOP
    UPDATE public.app_fin_reservations SET status = 'released', release_reason = why, released_by = app_private.app_user_id(),
      released_at = now(), version = version + 1 WHERE id = x.id;
    PERFORM app_private.fin_log('reservation', x.id, 'released', jsonb_build_object('order_id', p_order, 'order_version', x.order_version,
      'cause', 'order_cancelled', 'before_vat', app_private.fin_m(x.before_vat), 'total', app_private.fin_m(x.total)), why);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- ---------------------------------------------------------------- R17-B-6: one live bill per repair
ALTER TABLE public.app_fin_bills ADD COLUMN repair_id uuid;
UPDATE public.app_fin_bills b SET repair_id = coalesce(app_private.fin_uuid(h.payload->>'repair_id'), h.id)
  FROM public.app_handoffs h WHERE h.id = b.repair_handoff_id AND b.repair_id IS NULL;
CREATE UNIQUE INDEX app_fin_bills_repair_once ON public.app_fin_bills(repair_id) WHERE repair_id IS NOT NULL AND status <> 'cancelled';

-- The repair a bill pays is the repair_id its handoff names (a new version, or another sender, can name the same
-- repair); a second live bill for it is refused, and the existing bill is corrected instead.
CREATE FUNCTION app_private.fin_bill_repair_once() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NEW.repair_handoff_id IS NULL THEN NEW.repair_id := NULL; RETURN NEW; END IF;
  NEW.repair_id := coalesce(app_private.fin_uuid((SELECT h.payload->>'repair_id' FROM public.app_handoffs h WHERE h.id = NEW.repair_handoff_id)),
    NEW.repair_handoff_id);
  IF NEW.status <> 'cancelled' AND EXISTS (SELECT 1 FROM public.app_fin_bills o
       WHERE o.repair_id = NEW.repair_id AND o.status <> 'cancelled' AND o.id <> NEW.id) THEN
    RAISE EXCEPTION 'repair_billed: this repair already has a bill; correct that bill instead' USING ERRCODE = 'WS422';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER a0_fin_bill_repair_once BEFORE INSERT OR UPDATE OF repair_handoff_id, status ON public.app_fin_bills
  FOR EACH ROW EXECUTE FUNCTION app_private.fin_bill_repair_once();

-- A company-paid repair taken on. A new approved cost comes as a new version of the same repair: a bill for the repair
-- that is not approved yet moves onto the new version, is matched again against the new cost (a price hold opens or
-- clears) and the new version is answered bill_registered. A bill already approved stays on the version it was
-- approved against; the inbox shows it next to the new version.
CREATE OR REPLACE FUNCTION public.app_fin_repair_take(p_handoff uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.bills.register'); h public.app_handoffs; b public.app_fin_bills; moved uuid;
BEGIN
  PERFORM app_private.fin_require_on();
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_handoff;
  IF h.id IS NULL OR h.type <> 'pm_repair_cost' THEN RAISE EXCEPTION 'not_found: repair' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.fin_may_act(h, 'repair');
  IF h.status IN ('accepted', 'answered') THEN RETURN app_private.handoff_json(h) || jsonb_build_object('repeated', true); END IF;
  PERFORM app_private.handoff_receiver_may_act(h);
  IF h.status <> 'open' THEN RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409'; END IF;
  IF app_private.fin_amount_parts(h.payload->'amount') IS NULL THEN
    h := app_private.handoff_refuse(h.id, 'repair_cost_invalid', 'Finance could not read the approved cost of this repair');
    RETURN app_private.handoff_json(h) || jsonb_build_object('repeated', false);
  END IF;
  h := app_private.handoff_accept(h.id, NULL, NULL);
  SELECT * INTO b FROM public.app_fin_bills x
   WHERE x.repair_id = coalesce(app_private.fin_uuid(h.payload->>'repair_id'), h.id) AND x.status <> 'cancelled'
     AND x.repair_handoff_id IS DISTINCT FROM h.id
   FOR UPDATE;
  IF b.id IS NOT NULL AND b.status IN ('registered', 'on_hold', 'ready') THEN
    UPDATE public.app_fin_bills SET repair_handoff_id = h.id, version = version + 1, updated_by = me, updated_at = now() WHERE id = b.id;
    PERFORM app_private.fin_log('bill', b.id, 'repair_version_moved', jsonb_build_object('from', b.repair_handoff_id, 'to', h.id,
      'repair_id', h.payload->>'repair_id'));
    PERFORM app_private.fin_match(b.id);
    PERFORM app_private.fin_bill_tell(b.id, 'registered');
    moved := b.id;
  END IF;
  PERFORM app_private.fin_log('handoff', h.id, 'repair_taken', jsonb_build_object('repair_id', h.payload->>'repair_id', 'moved_bill', moved));
  RETURN app_private.handoff_json((SELECT x FROM public.app_handoffs x WHERE x.id = h.id)) || jsonb_build_object('repeated', false, 'moved_bill', moved);
END $$;

-- ---------------------------------------------------------------- R17-B-3: the reader's bill scope, once per call
-- Bills are seen at the scope of finance.bills.view against whoever registered them (as app_private.sees decides).
-- A list works the scope and the team out once, in its declarations, and tests each row with fin_bill_reached.
CREATE TYPE app_private.fin_bill_reach AS (scope text, me uuid, team uuid[]);

CREATE FUNCTION app_private.fin_bill_reach() RETURNS app_private.fin_bill_reach
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE x app_private.fin_bill_reach;
BEGIN
  x.scope := app_private.can('finance', 'finance.bills.view');
  x.me := app_private.app_user_id();
  x.team := CASE WHEN x.scope = 'team' THEN ARRAY(SELECT app_private.team_user_ids(app_private.workspace_of_kind('finance'))) END;
  RETURN x;
END $$;

-- The same answer as app_private.sees('finance', 'finance.bills.view', p_owner), from a reach already worked out.
CREATE FUNCTION app_private.fin_bill_reached(p_owner uuid, r app_private.fin_bill_reach) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(r.scope = 'all' OR (r.scope IN ('own', 'team') AND p_owner IS NOT NULL
    AND (p_owner = r.me OR (r.scope = 'team' AND p_owner = ANY (coalesce(r.team, '{}'::uuid[]))))), false) $$;

-- ---------------------------------------------------------------- R17-U-1: line numbers and descriptions
-- A delivery's lines with each order line's number and description, from the issued order's lines (Procurement
-- sends them in line order; a line_no it adds later wins).
CREATE FUNCTION app_private.fin_receipt_lines(p_lines jsonb, p_order_lines jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('order_line_id', x.rl->>'order_line_id', 'accepted_qty', x.rl->>'accepted_qty',
      'line_no', ol.line_no, 'description', ol.l->>'description', 'unit', ol.l->>'unit') ORDER BY ol.line_no NULLS LAST, x.rn), '[]'::jsonb)
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_lines) = 'array' THEN p_lines ELSE '[]'::jsonb END) WITH ORDINALITY AS x(rl, rn)
    LEFT JOIN LATERAL (
      SELECT o.l, coalesce(CASE WHEN o.l->>'line_no' ~ '^[0-9]{1,6}$' THEN (o.l->>'line_no')::integer END, o.n::integer) AS line_no
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_order_lines) = 'array' THEN p_order_lines ELSE '[]'::jsonb END) WITH ORDINALITY AS o(l, n)
       WHERE o.l->>'line_id' = x.rl->>'order_line_id' LIMIT 1) ol ON true $$;

CREATE OR REPLACE FUNCTION app_private.fin_bill_order_lines(p_bill uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH b AS (SELECT * FROM public.app_fin_bills WHERE id = p_bill),
  ol AS (SELECT o.l, coalesce(CASE WHEN o.l->>'line_no' ~ '^[0-9]{1,6}$' THEN (o.l->>'line_no')::integer END, o.n::integer) AS line_no
           FROM b, jsonb_array_elements(app_private.fin_order_lines(b.order_id)) WITH ORDINALITY AS o(l, n))
  SELECT coalesce(jsonb_agg(jsonb_build_object('order_line_id', ol.l->>'line_id', 'line_no', ol.line_no, 'description', ol.l->>'description',
      'unit', ol.l->>'unit', 'ordered_qty', ol.l->>'qty', 'order_unit_price', ol.l->>'unit_price',
      'accepted_qty', app_private.fin_accepted_qty(b.order_id, ol.l->>'line_id'),
      'billed_qty', (SELECT coalesce(sum(bl.qty), 0) FROM public.app_fin_bill_lines bl WHERE bl.version_id = b.current_version_id AND bl.order_line_id = ol.l->>'line_id'),
      'billed_unit_price', (SELECT app_private.fin_m(max(bl.unit_price)) FROM public.app_fin_bill_lines bl WHERE bl.version_id = b.current_version_id AND bl.order_line_id = ol.l->>'line_id'),
      'billed_elsewhere', (SELECT coalesce(sum(bl.qty), 0) FROM public.app_fin_bills ob JOIN public.app_fin_bill_lines bl ON bl.version_id = ob.current_version_id
                            WHERE ob.order_id = b.order_id AND ob.id <> b.id AND ob.status <> 'cancelled' AND bl.order_line_id = ol.l->>'line_id'))
      ORDER BY ol.line_no), '[]'::jsonb)
    FROM b, ol $$;

-- ---------------------------------------------------------------- bills
CREATE OR REPLACE FUNCTION public.app_fin_bills(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); needle text := lower(btrim(coalesce(f->>'search', ''))); statuses text[];
  br app_private.fin_bill_reach;
BEGIN
  PERFORM app_private.fin_require('finance.bills.view');
  br := app_private.fin_bill_reach();
  statuses := CASE WHEN jsonb_typeof(f->'status') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(f->'status')) END;
  RETURN jsonb_build_object('bills', coalesce((SELECT jsonb_agg(app_private.fin_bill_row(b) ORDER BY b.registered_at DESC) FROM (
      SELECT b.* FROM public.app_fin_bills b
       WHERE app_private.fin_bill_reached(b.registered_by, br)
         AND (statuses IS NULL OR b.status = ANY (statuses))
         AND (f->>'party_id' IS NULL OR b.party_id = app_private.fin_uuid(f->>'party_id'))
         AND (f->>'order_id' IS NULL OR b.order_id = app_private.fin_uuid(f->>'order_id'))
         AND (needle = '' OR position(needle IN lower(b.bill_number)) > 0 OR position(needle IN lower(app_private.fin_bill_ref(b.ref_no))) > 0
              OR position(needle IN lower(coalesce(b.order_number, ''))) > 0
              OR EXISTS (SELECT 1 FROM public.app_parties p WHERE p.id = b.party_id
                          AND position(needle IN lower(coalesce(p.name_ar, '') || ' ' || coalesce(p.name_en, ''))) > 0))
       ORDER BY b.registered_at DESC LIMIT least(greatest(coalesce((f->>'limit')::integer, 200), 1), 500)) b), '[]'::jsonb),
    'can', jsonb_build_object('register', app_private.fin_holds('finance.bills.register') AND app_private.workspace_on('finance'),
      'resolve', app_private.fin_holds('finance.bills.resolve'), 'approve', app_private.fin_holds('finance.bills.approve'),
      'procurement_live', app_private.workspace_on('procurement')
        AND EXISTS (SELECT 1 FROM public.app_permission_catalog c WHERE c.key = 'procurement.orders.view'),
      'limit', app_private.fin_approval_limit()));
END $$;

-- What other workspaces sent to Finance for bills, with what Finance made of each. The issued orders are built once
-- per call (R17-B-3) and give each delivery line its number and description (R17-U-1).
CREATE OR REPLACE FUNCTION public.app_fin_bill_inbox() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.fin_require('finance.bills.view');
  RETURN jsonb_build_object(
    'receipts', coalesce((
      WITH io AS MATERIALIZED (
        SELECT DISTINCT ON (o.payload->>'order_id', o.payload->>'order_version') o.payload->>'order_id' AS order_id,
               o.payload->>'order_version' AS order_version,
               CASE WHEN jsonb_typeof(o.payload->'lines') = 'array' THEN o.payload->'lines' ELSE '[]'::jsonb END AS lines
          FROM public.app_handoffs o WHERE o.type = 'proc_order_issued' AND o.status NOT IN ('withdrawn', 'refused')
         ORDER BY o.payload->>'order_id', o.payload->>'order_version', o.opened_at DESC),
      rc AS MATERIALIZED (
        SELECT h, r, io.lines AS order_lines, io.order_id IS NOT NULL AS order_known
          FROM public.app_handoffs h JOIN app_private.fin_reach_of(ARRAY['proc_receipt']) r ON r.type = h.type
          LEFT JOIN io ON io.order_id = h.payload->>'order_id' AND io.order_version = h.payload->>'order_version'
         WHERE h.type = 'proc_receipt' AND h.status IN ('open', 'accepted', 'answered')
           AND h.opened_at > now() - interval '400 days' AND app_private.fin_receives(h, r))
      SELECT jsonb_agg(app_private.fin_handoff_row(rc.h, rc.r) || jsonb_build_object(
          'files', app_private.fin_handoff_files((rc.h).payload),
          'order_known', rc.order_known,
          'lines', app_private.fin_receipt_lines((rc.h).payload->'lines', rc.order_lines),
          'bills', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'ref', app_private.fin_bill_ref(b.ref_no), 'status', b.status))
            FROM public.app_fin_bills b WHERE b.order_id = app_private.fin_uuid((rc.h).payload->>'order_id') AND b.status <> 'cancelled'), '[]'::jsonb))
          ORDER BY (rc.h).opened_at DESC)
        FROM rc), '[]'::jsonb),
    'repairs', coalesce((SELECT jsonb_agg(app_private.fin_handoff_row(h, r) || jsonb_build_object(
        'files', app_private.fin_handoff_files(h.payload),
        'contractor', app_private.party_label(app_private.fin_uuid(h.payload->>'contractor_party_id')),
        'project', app_private.fin_project_json(app_private.fin_uuid(h.payload->>'project_id')),
        'bill', (SELECT jsonb_build_object('id', b.id, 'ref', app_private.fin_bill_ref(b.ref_no), 'status', b.status,
            'this_version', b.repair_handoff_id = h.id)
          FROM public.app_fin_bills b WHERE b.repair_id = coalesce(app_private.fin_uuid(h.payload->>'repair_id'), h.id)
           AND b.status <> 'cancelled')) ORDER BY h.opened_at DESC)
      FROM public.app_handoffs h JOIN app_private.fin_reach_of(ARRAY['pm_repair_cost']) r ON r.type = h.type
      WHERE h.type = 'pm_repair_cost' AND h.status IN ('open', 'accepted', 'answered')
        AND h.opened_at > now() - interval '400 days' AND app_private.fin_receives(h, r)), '[]'::jsonb),
    'legal_holds', coalesce((SELECT jsonb_agg(app_private.fin_handoff_row(h, r) || jsonb_build_object(
        'party', app_private.party_label(app_private.fin_uuid(h.payload->>'party_id')),
        'in_force', EXISTS (SELECT 1 FROM app_private.fin_legal_holds(app_private.fin_uuid(h.payload->>'party_id')) x WHERE x.id = h.id))
        ORDER BY h.opened_at DESC)
      FROM public.app_handoffs h JOIN app_private.fin_reach_of(ARRAY['legal_hold']) r ON r.type = h.type
      WHERE h.type = 'legal_hold' AND h.status IN ('open', 'accepted', 'answered')
        AND app_private.fin_receives(h, r)), '[]'::jsonb),
    'can', jsonb_build_object('take', app_private.fin_holds('finance.bills.register') AND app_private.handoff_receiver_live('proc_receipt'),
      'legal', (app_private.fin_holds('finance.bills.resolve') OR app_private.fin_holds('finance.bills.register')) AND app_private.handoff_receiver_live('legal_hold')));
END $$;

-- ---------------------------------------------------------------- funding
-- Funding requests and issued orders, with what Finance made of each: each project and cost code's available
-- amount is worked out once per call (R17-B-3), and the list follows the scope of finance.reservations.decide (R17-B-5).
CREATE OR REPLACE FUNCTION public.app_fin_funding(p_open_only boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.fin_require('finance.reservations.decide', 'finance.costs.view');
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
          AND app_private.fin_holds('finance.reservations.decide') AND r.live
          AND (r.is_owner OR app_private.handoff_reached(h, r.s_to, r.me, r.team_to))
          AND (r.is_owner OR h.opened_by IS DISTINCT FROM r.me)) ORDER BY h.opened_at DESC)
      FROM public.app_handoffs h JOIN app_private.fin_reach_of(ARRAY['proc_order_issued']) r ON r.type = h.type
      WHERE h.type = 'proc_order_issued' AND app_private.fin_receives(h, r)
       AND (NOT coalesce(p_open_only, true) OR h.status IN ('open', 'accepted')
            OR (h.status = 'answered' AND h.answered_mode = 'manual' AND NOT EXISTS (SELECT 1 FROM public.app_fin_commitments c WHERE c.handoff_id = h.id)))), '[]'::jsonb),
    'commitments', CASE WHEN coalesce(p_open_only, true) THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(app_private.fin_commitment_json(c) ORDER BY c.created_at DESC)
      FROM public.app_fin_commitments c), '[]'::jsonb) END,
    'can', jsonb_build_object('decide', app_private.fin_holds('finance.reservations.decide') AND app_private.handoff_receiver_live('proc_funding')));
END $$;

-- ---------------------------------------------------------------- exports
CREATE OR REPLACE FUNCTION app_private.fin_export_check(p_bills uuid[]) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE n integer := coalesce(cardinality(p_bills), 0); lv integer := coalesce((app_private.fin_settings()->'export_layout'->>'version')::integer, 1);
  v_set text; existing uuid; bad text; br app_private.fin_bill_reach := app_private.fin_bill_reach();
BEGIN
  IF n = 0 OR n > 2000 THEN RAISE EXCEPTION 'bills_required: 1 to 2000 approved bills' USING ERRCODE = 'WS422'; END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(p_bills) x) <> n THEN RAISE EXCEPTION 'bills_invalid: a bill appears twice' USING ERRCODE = 'WS422'; END IF;
  IF (SELECT count(*) FROM public.app_fin_bills b WHERE b.id = ANY (p_bills) AND app_private.fin_bill_reached(b.registered_by, br)) <> n THEN
    RAISE EXCEPTION 'not_found: bill' USING ERRCODE = 'WS404';
  END IF;
  v_set := encode(sha256(convert_to((SELECT string_agg(b.current_version_id::text, ',' ORDER BY b.current_version_id::text)
    FROM public.app_fin_bills b WHERE b.id = ANY (p_bills)) || ':' || lv, 'UTF8')), 'hex');
  SELECT e.id INTO existing FROM public.app_fin_exports e WHERE e.set_key = v_set;
  IF existing IS NOT NULL THEN RETURN ARRAY[v_set, existing::text]; END IF;
  SELECT string_agg(app_private.fin_bill_ref(b.ref_no), ', ') INTO bad FROM public.app_fin_bills b
   WHERE b.id = ANY (p_bills) AND EXISTS (SELECT 1 FROM public.app_fin_export_bills x WHERE x.bill_id = b.id);
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'bill_already_exported: %', bad USING ERRCODE = 'WS422'; END IF;
  SELECT string_agg(app_private.fin_bill_ref(b.ref_no), ', ') INTO bad FROM public.app_fin_bills b WHERE b.id = ANY (p_bills) AND b.status <> 'approved';
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'bill_not_approved: %', bad USING ERRCODE = 'WS422'; END IF;
  RETURN ARRAY[v_set, NULL];
END $$;

CREATE OR REPLACE FUNCTION public.app_fin_export_candidates() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE br app_private.fin_bill_reach;
BEGIN
  PERFORM app_private.fin_require('finance.exports.run');
  br := app_private.fin_bill_reach();
  RETURN jsonb_build_object('layout', app_private.fin_settings()->'export_layout',
    'bills', coalesce((SELECT jsonb_agg(app_private.fin_bill_row(b) ORDER BY b.ref_no) FROM public.app_fin_bills b
      WHERE b.status = 'approved' AND app_private.fin_bill_reached(b.registered_by, br)
        AND NOT EXISTS (SELECT 1 FROM public.app_fin_export_bills x WHERE x.bill_id = b.id)), '[]'::jsonb),
    'exports', coalesce((SELECT jsonb_agg(app_private.fin_export_json(e) ORDER BY e.created_at DESC)
      FROM (SELECT * FROM public.app_fin_exports ORDER BY created_at DESC LIMIT 50) e), '[]'::jsonb),
    'can', jsonb_build_object('run', app_private.workspace_on('finance'), 'post', app_private.fin_holds('finance.postings.record')));
END $$;

-- ---------------------------------------------------------------- payments
-- A payment request as screens show it, with whether the reader sees the full account number worked out by the
-- caller (once per list, R17-B-3); fin_request_json keeps answering single requests.
CREATE FUNCTION app_private.fin_request_row(r public.app_fin_payment_requests, p_full_bank boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', r.id, 'ref', 'PR-' || lpad(r.ref_no::text, 5, '0'), 'bill', app_private.fin_bill_row(b),
    'amount', app_private.fin_m(r.amount), 'status', r.status, 'note', r.note,
    'bank', (SELECT app_private.party_bank_json(k, coalesce(p_full_bank, false)) FROM public.app_party_bank k WHERE k.id = r.bank_id),
    'bank_still_verified', EXISTS (SELECT 1 FROM public.app_party_bank k WHERE k.id = r.bank_id AND k.status = 'verified'),
    'requested_by', app_private.person_json(r.requested_by), 'requested_at', r.requested_at,
    'decided_by', app_private.person_json(r.decided_by), 'decided_at', r.decided_at, 'decision_reason', r.decision_reason,
    'payment', (SELECT jsonb_build_object('id', p.id, 'amount', app_private.fin_m(p.amount), 'paid_on', p.paid_on, 'reference', p.reference,
        'evidence_file_id', p.evidence_file_id, 'recorded_by', app_private.person_json(p.recorded_by), 'recorded_at', p.recorded_at)
      FROM public.app_fin_payments p WHERE p.request_id = r.id),
    'legal_hold', EXISTS (SELECT 1 FROM app_private.fin_legal_holds(b.party_id)), 'version', r.version)
    FROM public.app_fin_bills b WHERE b.id = r.bill_id $$;

CREATE OR REPLACE FUNCTION app_private.fin_request_json(r public.app_fin_payment_requests) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.fin_request_row(r, app_private.has('finance', 'finance.payees.bank')) $$;

CREATE OR REPLACE FUNCTION public.app_fin_payments(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); statuses text[]; br app_private.fin_bill_reach; full_bank boolean;
BEGIN
  PERFORM app_private.fin_require('finance.payments.request', 'finance.payments.approve', 'finance.payments.record');
  br := app_private.fin_bill_reach();
  full_bank := app_private.has('finance', 'finance.payees.bank');
  statuses := CASE WHEN jsonb_typeof(f->'status') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(f->'status')) END;
  RETURN jsonb_build_object(
    'requests', coalesce((SELECT jsonb_agg(app_private.fin_request_row(r, full_bank) ORDER BY r.requested_at DESC) FROM (
      SELECT r.* FROM public.app_fin_payment_requests r JOIN public.app_fin_bills b ON b.id = r.bill_id
       WHERE app_private.fin_bill_reached(b.registered_by, br) AND (statuses IS NULL OR r.status = ANY (statuses))
       ORDER BY r.requested_at DESC LIMIT 300) r), '[]'::jsonb),
    'payable', CASE WHEN app_private.fin_holds('finance.payments.request') THEN coalesce((SELECT jsonb_agg(app_private.fin_bill_row(b)
        || jsonb_build_object('outstanding', app_private.fin_m(o.owed[1]), 'askable', app_private.fin_m(o.owed[2]),
             'has_verified_bank', app_private.party_verified_bank(b.party_id) IS NOT NULL,
             'legal_hold', EXISTS (SELECT 1 FROM app_private.fin_legal_holds(b.party_id))) ORDER BY b.due_date NULLS LAST, b.ref_no)
      FROM public.app_fin_bills b CROSS JOIN LATERAL (SELECT app_private.fin_bill_outstanding(b.id) AS owed) o
      WHERE b.status IN ('posted', 'part_paid') AND app_private.fin_bill_reached(b.registered_by, br)), '[]'::jsonb) ELSE '[]'::jsonb END,
    'can', jsonb_build_object('request', app_private.fin_holds('finance.payments.request'), 'approve', app_private.fin_holds('finance.payments.approve'),
      'record', app_private.fin_holds('finance.payments.record'), 'on', app_private.workspace_on('finance'), 'me', app_private.app_user_id()));
END $$;

-- The evidence that the approved payment left. Between approval and this step Legal may have put the supplier on
-- hold, or the account may have stopped being verified: both are checked again here (R17-B-4).
CREATE OR REPLACE FUNCTION public.app_fin_payment_record(p_request uuid, p_paid_on date, p_reference text, p_file_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.payments.record'); r public.app_fin_payment_requests; b public.app_fin_bills; p public.app_fin_payments;
  ref text := app_private.fin_text(p_reference, 80); owed numeric[];
BEGIN
  PERFORM app_private.fin_require_on();
  SELECT * INTO r FROM public.app_fin_payment_requests WHERE id = p_request FOR UPDATE;
  IF r.id IS NULL OR NOT app_private.fin_bill_visible(r.bill_id) THEN RAISE EXCEPTION 'not_found: payment request' USING ERRCODE = 'WS404'; END IF;
  IF r.status = 'paid' THEN RETURN app_private.fin_request_json(r) || jsonb_build_object('repeated', true); END IF;
  IF r.status <> 'approved' THEN RAISE EXCEPTION 'request_not_approved: %', r.status USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO b FROM public.app_fin_bills WHERE id = r.bill_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM app_private.fin_legal_holds(b.party_id)) THEN RAISE EXCEPTION 'legal_hold_active: Legal holds this supplier' USING ERRCODE = 'WS422'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_party_bank k WHERE k.id = r.bank_id AND k.status = 'verified') THEN
    RAISE EXCEPTION 'bank_changed: the account is no longer verified; ask again' USING ERRCODE = 'WS422';
  END IF;
  IF p_paid_on IS NULL OR p_paid_on > app_private.gw_today() OR p_paid_on < b.bill_date THEN
    RAISE EXCEPTION 'date_invalid: the payment date, between the bill date and today' USING ERRCODE = 'WS422';
  END IF;
  IF ref IS NULL OR char_length(ref) < 3 THEN RAISE EXCEPTION 'reference_required: the bank''s or the accounting system''s reference' USING ERRCODE = 'WS422'; END IF;
  owed := app_private.fin_bill_outstanding(b.id);
  IF r.amount > owed[1] THEN RAISE EXCEPTION 'amount_over_outstanding: % is outstanding', app_private.fin_m(owed[1]) USING ERRCODE = 'WS422'; END IF;
  INSERT INTO public.app_fin_payments(request_id, bill_id, amount, paid_on, reference, evidence_file_id, recorded_by)
  VALUES (r.id, b.id, r.amount, p_paid_on, ref, p_file_id, me) RETURNING * INTO p;
  PERFORM app_private.fin_attach('payment', p.id, p_file_id, 'evidence');
  UPDATE public.app_fin_payment_requests SET status = 'paid', version = version + 1 WHERE id = r.id RETURNING * INTO r;
  UPDATE public.app_fin_bills SET status = CASE WHEN (app_private.fin_bill_outstanding(b.id))[1] <= 0 THEN 'paid' ELSE 'part_paid' END,
    version = version + 1, updated_by = me, updated_at = now() WHERE id = b.id;
  PERFORM app_private.fin_log('payment', p.id, 'recorded', jsonb_build_object('bill_id', b.id, 'amount', app_private.fin_m(p.amount),
    'paid_on', p_paid_on, 'reference', ref, 'outstanding', app_private.fin_m((app_private.fin_bill_outstanding(b.id))[1])));
  PERFORM app_private.fin_bill_tell(b.id, 'paid');
  RETURN app_private.fin_request_json(r) || jsonb_build_object('repeated', false);
END $$;

-- ---------------------------------------------------------------- reconcile and today
CREATE OR REPLACE FUNCTION public.app_fin_reconcile() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE closed date := app_private.fin_date(app_private.fin_settings()->>'closed_until'); br app_private.fin_bill_reach;
BEGIN
  PERFORM app_private.fin_require('finance.exports.run', 'finance.postings.record');
  br := app_private.fin_bill_reach();
  RETURN jsonb_build_object('closed_until', closed,
    'approved_not_exported', coalesce((SELECT jsonb_agg(app_private.fin_bill_row(b) ORDER BY b.ref_no) FROM public.app_fin_bills b
      WHERE b.status = 'approved' AND app_private.fin_bill_reached(b.registered_by, br)), '[]'::jsonb),
    'exported_not_posted', coalesce((SELECT jsonb_agg(app_private.fin_bill_row(b) || jsonb_build_object('export', 'FX-' || lpad(e.ref_no::text, 5, '0'),
        'exported_at', e.created_at, 'days', (app_private.gw_today() - (e.created_at AT TIME ZONE 'Asia/Riyadh')::date)) ORDER BY e.created_at, b.ref_no)
      FROM public.app_fin_bills b JOIN public.app_fin_export_bills x ON x.bill_id = b.id JOIN public.app_fin_exports e ON e.id = x.export_id
      WHERE b.status = 'exported' AND app_private.fin_bill_reached(b.registered_by, br)), '[]'::jsonb),
    'posted_not_paid', coalesce((SELECT jsonb_agg(app_private.fin_bill_row(b) || jsonb_build_object('outstanding', app_private.fin_m((app_private.fin_bill_outstanding(b.id))[1]),
        'accounting_number', p.accounting_number, 'posting_date', p.posting_date) ORDER BY b.due_date NULLS LAST, b.ref_no)
      FROM public.app_fin_bills b JOIN public.app_fin_postings p ON p.bill_id = b.id
      WHERE b.status IN ('posted', 'part_paid') AND app_private.fin_bill_reached(b.registered_by, br)), '[]'::jsonb),
    'closed_period_postings', coalesce((SELECT jsonb_agg(jsonb_build_object('bill', app_private.fin_bill_row(b), 'accounting_number', p.accounting_number,
        'posting_date', p.posting_date, 'recorded_at', p.recorded_at, 'recorded_by', app_private.person_json(p.recorded_by)) ORDER BY p.posting_date)
      FROM public.app_fin_postings p JOIN public.app_fin_bills b ON b.id = p.bill_id
      WHERE p.in_closed_period AND app_private.fin_bill_reached(b.registered_by, br)), '[]'::jsonb),
    'payments_without_evidence', coalesce((SELECT jsonb_agg(jsonb_build_object('payment_id', p.id, 'bill', app_private.fin_bill_row(b), 'amount', app_private.fin_m(p.amount),
        'paid_on', p.paid_on, 'reference', p.reference) ORDER BY p.paid_on)
      FROM public.app_fin_payments p JOIN public.app_fin_bills b ON b.id = p.bill_id
      WHERE p.evidence_file_id IS NULL AND app_private.fin_bill_reached(b.registered_by, br)), '[]'::jsonb),
    'deliveries_not_billed', coalesce((SELECT jsonb_agg(jsonb_build_object('handoff_id', h.id, 'order_number', h.payload->>'order_number',
        'order_id', h.payload->>'order_id', 'opened_at', h.opened_at) ORDER BY h.opened_at)
      FROM public.app_handoffs h JOIN app_private.fin_reach_of(ARRAY['proc_receipt']) r ON r.type = h.type
      WHERE h.type = 'proc_receipt' AND h.status IN ('open', 'accepted')
        AND NOT EXISTS (SELECT 1 FROM public.app_fin_bills b WHERE b.order_id = app_private.fin_uuid(h.payload->>'order_id') AND b.status <> 'cancelled')
        AND app_private.fin_receives(h, r)), '[]'::jsonb),
    'can', jsonb_build_object('export', app_private.fin_holds('finance.exports.run'), 'post', app_private.fin_holds('finance.postings.record')));
END $$;

-- What needs a person now, in the caller's keys and scope (own: bills they registered); funding counts follow the
-- scope of finance.reservations.decide (R17-B-5).
CREATE OR REPLACE FUNCTION public.app_fin_today() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.today.view'); out jsonb; today date := app_private.gw_today();
  sees_all boolean := app_private.fin_scope('finance.today.view') = 'all'; br app_private.fin_bill_reach;
BEGIN
  out := jsonb_build_object('as_of', now(), 'enabled', app_private.workspace_on('finance'), 'scope', app_private.fin_scope('finance.today.view'));
  IF app_private.fin_holds('finance.reservations.decide') THEN
    out := out || jsonb_build_object(
      'funding_waiting', (SELECT count(*) FROM public.app_handoffs h JOIN app_private.fin_reach_of(ARRAY['proc_funding']) r ON r.type = h.type
                           WHERE h.type = 'proc_funding' AND h.status IN ('open', 'accepted') AND app_private.fin_receives(h, r)),
      'funding_held', (SELECT count(*) FROM public.app_fin_reservations x JOIN public.app_handoffs h ON h.id = x.handoff_id
                        JOIN app_private.fin_reach_of(ARRAY['proc_funding']) r ON r.type = h.type
                        WHERE x.status = 'held' AND h.status = 'answered' AND app_private.fin_receives(h, r)),
      'orders_to_commit', (SELECT count(*) FROM public.app_handoffs h JOIN app_private.fin_reach_of(ARRAY['proc_order_issued']) r ON r.type = h.type
                            WHERE h.type = 'proc_order_issued' AND h.status IN ('open', 'accepted') AND app_private.fin_receives(h, r)));
  END IF;
  IF app_private.fin_holds('finance.budgets.approve') THEN
    out := out || jsonb_build_object('budgets_to_approve', coalesce((SELECT jsonb_agg(jsonb_build_object('version_id', v.id, 'version_no', v.version_no,
        'project', app_private.fin_project_json(b.project_id), 'prepared_by', app_private.person_json(v.prepared_by)))
      FROM public.app_fin_budget_versions v JOIN public.app_fin_budgets b ON b.id = v.budget_id
      WHERE v.status = 'draft' AND v.prepared_by IS DISTINCT FROM me), '[]'::jsonb));
  END IF;
  IF app_private.fin_holds('finance.bills.view') THEN
    br := app_private.fin_bill_reach();
    out := out || jsonb_build_object(
      'deliveries_waiting', (SELECT count(*) FROM public.app_handoffs h JOIN app_private.fin_reach_of(ARRAY['proc_receipt']) r ON r.type = h.type
                              WHERE h.type = 'proc_receipt' AND h.status = 'open'
                              AND app_private.fin_receives(h, r)),
      'repairs_waiting', (SELECT count(*) FROM public.app_handoffs h JOIN app_private.fin_reach_of(ARRAY['pm_repair_cost']) r ON r.type = h.type
                           WHERE h.type = 'pm_repair_cost' AND h.status IN ('open', 'accepted')
                           AND (h.status = 'open' OR NOT EXISTS (SELECT 1 FROM public.app_fin_bills b
                                 WHERE b.repair_id = coalesce(app_private.fin_uuid(h.payload->>'repair_id'), h.id) AND b.status <> 'cancelled'))
                           AND app_private.fin_receives(h, r)),
      'legal_holds_waiting', (SELECT count(*) FROM public.app_handoffs h JOIN app_private.fin_reach_of(ARRAY['legal_hold']) r ON r.type = h.type
                               WHERE h.type = 'legal_hold' AND h.status IN ('open', 'accepted')
                               AND app_private.fin_receives(h, r)),
      'bills_on_hold', coalesce((SELECT jsonb_agg(app_private.fin_bill_row(b) ORDER BY b.registered_at) FROM (SELECT * FROM public.app_fin_bills b
          WHERE b.status = 'on_hold' AND (sees_all OR b.registered_by = me) AND app_private.fin_bill_reached(b.registered_by, br)
          ORDER BY b.registered_at LIMIT 20) b), '[]'::jsonb),
      'bills_overdue', (SELECT count(*) FROM public.app_fin_bills b WHERE b.due_date < today AND b.status NOT IN ('paid', 'cancelled')
                         AND (sees_all OR b.registered_by = me) AND app_private.fin_bill_reached(b.registered_by, br)));
  END IF;
  IF app_private.fin_holds('finance.bills.approve') THEN
    IF br.scope IS NULL THEN br := app_private.fin_bill_reach(); END IF;
    out := out || jsonb_build_object('bills_to_approve', coalesce((SELECT jsonb_agg(app_private.fin_bill_row(b) ORDER BY b.registered_at) FROM (
        SELECT * FROM public.app_fin_bills b WHERE b.status = 'ready' AND b.registered_by IS DISTINCT FROM me
           AND NOT EXISTS (SELECT 1 FROM public.app_fin_bill_versions v WHERE v.bill_id = b.id AND v.created_by = me)
           AND app_private.fin_bill_reached(b.registered_by, br) ORDER BY b.registered_at LIMIT 20) b), '[]'::jsonb),
      'limit', app_private.fin_approval_limit());
  END IF;
  IF app_private.fin_holds('finance.exports.run') THEN
    out := out || jsonb_build_object('approved_not_exported', (SELECT count(*) FROM public.app_fin_bills b WHERE b.status = 'approved'));
  END IF;
  IF app_private.fin_holds('finance.postings.record') THEN
    out := out || jsonb_build_object('exported_not_posted', (SELECT count(*) FROM public.app_fin_bills b WHERE b.status = 'exported'));
  END IF;
  IF app_private.fin_holds('finance.payments.approve') THEN
    out := out || jsonb_build_object('payments_to_approve', (SELECT count(*) FROM public.app_fin_payment_requests r
      WHERE r.status = 'requested' AND r.requested_by IS DISTINCT FROM me));
  END IF;
  IF app_private.fin_holds('finance.payments.record') THEN
    out := out || jsonb_build_object('payments_to_record', (SELECT count(*) FROM public.app_fin_payment_requests r WHERE r.status = 'approved'));
  END IF;
  IF app_private.fin_holds('finance.payments.request') THEN
    out := out || jsonb_build_object('bills_to_pay', (SELECT count(*) FROM public.app_fin_bills b WHERE b.status IN ('posted', 'part_paid')
      AND (app_private.fin_bill_outstanding(b.id))[2] > 0));
  END IF;
  RETURN out;
END $$;

-- ---------------------------------------------------------------- access
REVOKE ALL ON FUNCTION app_private.fin_order_cancelled(uuid, text), app_private.fin_bill_repair_once(), app_private.fin_bill_reach(),
  app_private.fin_bill_reached(uuid, app_private.fin_bill_reach), app_private.fin_receipt_lines(jsonb, jsonb),
  app_private.fin_request_row(public.app_fin_payment_requests, boolean) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

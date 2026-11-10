-- Procurement: corrections from the joint Procurement and Finance release's reviews (round R17;
-- docs/procurement.md).
--
-- * R17-B-1 (with Finance, 20261111152000): cancelling an order whose funding Finance answered in the app
--   tells Finance, so it releases what it still holds for the order. The order takes a new version and
--   Procurement opens proc_funding for it with `cancelled: true`, no lines and a zero amount; Finance
--   releases every reservation of the order and answers it. Requests still open are withdrawn, as before.
--   Funding settled by dated evidence while Finance was off held nothing in Finance, so nothing is sent.
-- * R17-B-2: changing or cancelling an order needs the sending key (procurement.orders.view) to reach the
--   current version's answered funding and legal handoffs too, not only the open ones. An 'own' editor no
--   longer cancels a colleague's order once Finance or Legal has answered it.
-- * R17-B-7: the requests and orders lists follow only their own key and its scope. Holding
--   procurement.packages.manage, procurement.requests.approve or procurement.awards.approve no longer
--   widens them (the seeded Buyer and Project approver hold both lists' keys at all).
--
-- Replaces four functions. No table, data or read rule changes.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- R17-B-2: open requests of any version, and the current version's answered ones.
CREATE OR REPLACE FUNCTION app_private.proc_order_sent_reached(p_order uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.app_handoffs h JOIN public.app_proc_orders o ON o.id = h.source_id
                      WHERE h.type IN ('proc_funding', 'proc_legal') AND h.source_id = p_order
                        AND (h.status IN ('open', 'accepted') OR (h.status = 'answered' AND h.source_version = o.version))
                        AND NOT app_private.handoff_side_reaches(h, 'from')) $$;

-- R17-B-1: a cancelled order tells Finance when Finance may still hold money for it.
CREATE OR REPLACE FUNCTION app_private.proc_order_cancel(p jsonb) RETURNS public.app_proc_orders
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_proc_orders := app_private.proc_order_lock(p); v_reason text := app_private.proc_text(p->>'reason', 500);
  h public.app_handoffs; hf public.app_handoffs; told boolean;
BEGIN
  IF o.status <> 'draft' THEN RAISE EXCEPTION 'order_issued: an issued order is not cancelled here' USING ERRCODE = 'WS409'; END IF;
  IF v_reason IS NULL THEN RAISE EXCEPTION 'reason_required: say why it is cancelled' USING ERRCODE = 'WS422'; END IF;
  PERFORM app_private.proc_order_require_sent_reached(o.id);
  FOR h IN SELECT * FROM public.app_handoffs WHERE source_id = o.id AND type IN ('proc_funding', 'proc_legal') AND status IN ('open', 'accepted') LOOP
    PERFORM app_private.handoff_withdraw(h.id, 'Order cancelled: ' || v_reason);
  END LOOP;
  -- Finance answered a version in the app: it may hold a reservation (or a hold) for any of them.
  told := EXISTS (SELECT 1 FROM public.app_handoffs x WHERE x.type = 'proc_funding' AND x.source_id = o.id
                    AND x.status = 'answered' AND x.answered_mode = 'workspace');
  IF told THEN o := app_private.proc_order_new_version(o.id, 'Cancelled: ' || v_reason); END IF;
  UPDATE public.app_proc_orders SET status = 'cancelled', cancel_reason = v_reason, cancelled_by = app_private.proc_actor(), cancelled_at = now(),
    updated_by = app_private.proc_actor(), updated_at = now() WHERE id = o.id RETURNING * INTO o;
  IF told THEN
    hf := app_private.handoff_open('proc_funding', 'app_proc_orders', o.id, o.version, jsonb_build_object(
      'order_id', o.id, 'order_number', o.number, 'order_version', o.version, 'cancelled', true, 'reason', v_reason,
      'project_id', o.project_id, 'cost_code', o.cost_code, 'supplier_party_id', o.supplier_party_id,
      'amount', app_private.proc_amount(0, o.vat_rate, 0, 0), 'lines', '[]'::jsonb));
    UPDATE public.app_proc_orders SET funding_handoff_id = hf.id WHERE id = o.id RETURNING * INTO o;
  END IF;
  PERFORM app_private.proc_log('order', o.id, 'cancelled', jsonb_build_object('version', o.version, 'finance_told', told,
    'funding_handoff_id', hf.id), v_reason);
  RETURN o;
END $$;

-- R17-B-7: requests by procurement.requests.view and its scope alone.
CREATE OR REPLACE FUNCTION public.app_proc_requests(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); me uuid := app_private.proc_actor(); q text := lower(nullif(btrim(f->>'search'), ''));
  c jsonb := app_private.proc_ctx(); intake boolean;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.proc_has(c, 'procurement.requests.view') THEN
    RAISE EXCEPTION 'permission_required: procurement.requests.view' USING ERRCODE = 'WS403';
  END IF;
  -- Taking repairs on: the buyer who sees every request (D-6).
  intake := app_private.proc_scope_in(c, 'procurement.requests.view') = 'all' AND app_private.proc_has(c, 'procurement.packages.manage');
  RETURN jsonb_build_object(
    'requests', coalesce((SELECT jsonb_agg(app_private.proc_request_json(r) ORDER BY r.created_at DESC) FROM (
      SELECT r.* FROM public.app_proc_requests r
       WHERE app_private.proc_reaches(c, 'procurement.requests.view', ARRAY[r.requested_by, r.created_by])
         AND (coalesce(f->>'status', '') = '' OR r.status = f->>'status')
         AND (coalesce(f->>'origin', '') = '' OR r.origin = f->>'origin')
         AND (NOT coalesce((f->>'mine')::boolean, false) OR me IN (r.requested_by, r.created_by))
         AND (coalesce((f->>'closed')::boolean, false) OR r.status NOT IN ('cancelled', 'rejected'))
         AND (q IS NULL OR position(q IN lower(r.number || ' ' || r.title || ' ' || coalesce(r.cost_code, ''))) > 0)
       ORDER BY r.created_at DESC LIMIT 300) r), '[]'::jsonb),
    -- Company-paid repairs from Property management waiting to be taken on, each as the groundwork's
    -- list shows it (handoff_json), with the type's switch and evidence scope worked out once
    -- (20261111140450); the receiving key is at 'all' here, so it reaches every one.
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

-- R17-B-7: orders by procurement.orders.view and its scope alone.
CREATE OR REPLACE FUNCTION public.app_proc_orders(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); c jsonb := app_private.proc_ctx() || app_private.proc_gate_ctx();
BEGIN
  IF app_private.proc_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.proc_has(c, 'procurement.orders.view') THEN
    RAISE EXCEPTION 'permission_required: procurement.orders.view' USING ERRCODE = 'WS403';
  END IF;
  RETURN jsonb_build_object(
    'orders', coalesce((SELECT jsonb_agg(app_private.proc_order_json(o, false, c) ORDER BY o.created_at DESC) FROM (
      SELECT * FROM public.app_proc_orders o
       WHERE app_private.proc_reaches(c, 'procurement.orders.view', app_private.proc_order_people(o.id))
         AND (coalesce(f->>'status', '') = '' OR o.status = f->>'status')
         AND (coalesce((f->>'closed')::boolean, false) OR o.status <> 'cancelled')
       ORDER BY o.created_at DESC LIMIT 300) o), '[]'::jsonb),
    'can', jsonb_build_object('issue', app_private.proc_has(c, 'procurement.orders.issue'), 'on', app_private.workspace_on('procurement')));
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;

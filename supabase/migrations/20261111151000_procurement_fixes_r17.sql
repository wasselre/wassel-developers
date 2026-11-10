-- Procurement: corrections from the joint Procurement and Finance release's reviews (round R17;
-- docs/procurement.md).
--
-- * R17-B-1 (with Finance, 20261111152000): cancelling an order releases what Finance still holds for it.
--   Requests still open are withdrawn, as before; then Procurement calls Finance's
--   app_private.fin_order_cancelled(order, reason), agreed with Finance: it releases every reservation of
--   the order in any version that is still reserved or held, logs it in Finance's history, and refuses
--   (order_committed) if Finance holds a commitment for it, which rolls the cancel back. The call is
--   resolved when it runs, so a database without Finance cancels as before. Finance's answer on the
--   funding handoff stays as it was given.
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

-- R17-B-1: a cancelled order releases what Finance still holds for it.
CREATE OR REPLACE FUNCTION app_private.proc_order_cancel(p jsonb) RETURNS public.app_proc_orders
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_proc_orders := app_private.proc_order_lock(p); v_reason text := app_private.proc_text(p->>'reason', 500);
  h public.app_handoffs; released integer;
BEGIN
  IF o.status <> 'draft' THEN RAISE EXCEPTION 'order_issued: an issued order is not cancelled here' USING ERRCODE = 'WS409'; END IF;
  IF v_reason IS NULL THEN RAISE EXCEPTION 'reason_required: say why it is cancelled' USING ERRCODE = 'WS422'; END IF;
  PERFORM app_private.proc_order_require_sent_reached(o.id);
  FOR h IN SELECT * FROM public.app_handoffs WHERE source_id = o.id AND type IN ('proc_funding', 'proc_legal') AND status IN ('open', 'accepted') LOOP
    PERFORM app_private.handoff_withdraw(h.id, 'Order cancelled: ' || v_reason);
  END LOOP;
  -- Finance releases every reservation it still holds for the order (its 20261111152000), and refuses
  -- (order_committed) if it holds a commitment, which rolls this cancel back.
  IF to_regprocedure('app_private.fin_order_cancelled(uuid,text)') IS NOT NULL THEN
    EXECUTE 'SELECT app_private.fin_order_cancelled($1, $2)' INTO released USING o.id, v_reason;
  END IF;
  UPDATE public.app_proc_orders SET status = 'cancelled', cancel_reason = v_reason, cancelled_by = app_private.proc_actor(), cancelled_at = now(),
    updated_by = app_private.proc_actor(), updated_at = now() WHERE id = o.id RETURNING * INTO o;
  PERFORM app_private.proc_log('order', o.id, 'cancelled', jsonb_build_object('finance_released', released), v_reason);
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

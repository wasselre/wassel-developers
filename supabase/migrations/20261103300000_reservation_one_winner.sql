-- From lead to keys, part 1 (wave 4, docs/sales/lead-to-keys.md; Nuzul audit I02, I03, D02):
-- one winner per unit, the unit and its reservations always agree, expiry is recorded as the
-- system's with its reason, and cancellations, withdrawn links and discounts keep a reason.
--
-- 1. Two confirmations for one unit. The unit row is locked first, so the second waits, then finds
--    the unit reserved and is refused with WS409 `unit_taken`, naming the reservation that holds the
--    unit. The winner's confirmation writes a `unit_taken` event on every other open request for the
--    unit, so the conflict is on the record of the people who own those requests. Such a request's
--    customer link stops taking signatures and receipts, and no new link can be sent for it.
-- 2. The unit's status follows its reservations: a reservation holds the unit until its expiry is
--    processed, and processing changes both in one transaction. inventory_reconcile no longer reads
--    the clock for reservations, so a unit never shows free while its reservation still says held.
-- 3. Expiry, as approved (docs/reservation-signing.md, 2026-10-19; docs/sales/deals.md, 2026-10-25):
--    a request without a receipt expires on its date; a request with a receipt never expires on its
--    own; a confirmed reservation whose hold ends waits for a manager, who extends it or cancels it
--    with a reason ("while the hold has ended, no step can be recorded until a manager extends it").
--    Before, a confirmed reservation past its date was expired by whoever next opened the inventory
--    page or wrote to the unit, which closed its instalment schedule and cancelled its commission;
--    it no longer expires by itself, and the unit stays reserved for the client meanwhile.
--    One function processes expiry, reservation_expire_due, as the system, with the reason and the
--    due time, whatever triggered it: a write on the unit, the inventory page's refresh, or the
--    minute tick's new step (reservation_expiry_tick). Adding the step switches nothing on:
--    app_ops_tick runs only where its schedule exists, and this migration does not touch the schedule.
-- 4. Reasons: cancelling a reservation, withdrawing a customer link and approving a price below the
--    list price (on a request or an offer) each need a reason, kept with who and when. Old screens
--    sent `notes` for some of these; `notes` is still read as the reason.
--
-- Function bodies are patched in place from their current text (pg_get_functiondef). A patch whose
-- text is not found exactly once stops the migration, so a company whose functions differ fails
-- loudly instead of half-applying.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION pg_temp.lk_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int; n int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    n := (length(def) - length(replace(def, p_pairs[i], ''))) / greatest(length(p_pairs[i]), 1);
    IF n <> 1 THEN RAISE EXCEPTION '%: expected this text once, found it % times: %', p_sig, n, left(p_pairs[i], 200); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

-- Replaces the text from p_from up to and including the first p_to after it.
CREATE OR REPLACE FUNCTION pg_temp.lk_patch_between(p_sig text, p_from text, p_to text, p_with text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; a int; b int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  a := position(p_from IN def);
  IF a = 0 OR position(p_from IN substr(def, a + 1)) > 0 THEN RAISE EXCEPTION '%: expected this text once: %', p_sig, left(p_from, 200); END IF;
  b := position(p_to IN substr(def, a));
  IF b = 0 THEN RAISE EXCEPTION '%: no end after: %', p_sig, left(p_from, 200); END IF;
  EXECUTE substr(def, 1, a - 1) || p_with || substr(def, a + b - 1 + length(p_to));
END $$;

-- ---------------------------------------------------------------- who holds a unit
-- The other reservation that holds this reservation's unit (confirmed or sold), or NULL.
CREATE FUNCTION app_private.reservation_unit_holder(p_tx uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', o.id, 'status', o.data->>'reservation_status',
      'number', coalesce((SELECT d.snapshot->>'reservation_number' FROM public.app_inventory_documents d WHERE d.transaction_id = o.id AND d.kind = 'reservation' LIMIT 1),
                         upper(left(replace(o.id::text, '-', ''), 8))),
      'at', coalesce(o.data->>'sold_at', o.data->>'confirmed_at'))
    FROM public.records t
    JOIN public.records o ON o.model_id = t.model_id AND o.id <> t.id
     AND app_private.inventory_id(o.data->'unit_id') = app_private.inventory_id(t.data->'unit_id')
   WHERE t.id = p_tx AND o.data->>'reservation_status' IN ('confirmed', 'sold')
   ORDER BY (o.data->>'reservation_status' = 'sold') DESC, o.updated_at DESC, o.id
   LIMIT 1 $$;

-- ---------------------------------------------------------------- expiry, as the system
-- Expires what is due on one unit: requests without a receipt whose date has passed, and lapsed
-- offers. A confirmed reservation never expires here: when its hold ends a manager extends or
-- cancels it. The unit is locked first (the commercial lock order) and reconciled in the same
-- transaction. p_via says what triggered it: 'write', 'refresh' or 'tick'.
CREATE FUNCTION app_private.reservation_expire_due(p_unit uuid, p_now timestamptz DEFAULT now(), p_via text DEFAULT 'write') RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE om uuid := (SELECT id FROM public.models WHERE name = 'offer_prices'); rm uuid := (SELECT id FROM public.models WHERE name = 'reservations');
  r record; before_status text; reason text; n integer := 0; prior text := current_setting('app.inventory_action', true);
BEGIN
  SELECT data->>'unit_status' INTO before_status FROM public.records WHERE id = p_unit FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;
  PERFORM set_config('app.inventory_action', 'on', true);
  FOR r IN SELECT * FROM public.records WHERE model_id IN (om, rm) AND app_private.inventory_id(data->'unit_id') = p_unit
    AND ((model_id = om AND data->>'offer_status' IN ('sent', 'accepted', 'signed') AND (data->>'valid_until')::timestamptz <= p_now)
      OR (model_id = rm AND data->>'reservation_status' = 'draft' AND (data->>'expires_at')::timestamptz <= p_now
        -- A request with a payment receipt waits for confirmation or cancellation.
        AND nullif(data->>'payment_evidence_file_id', '') IS NULL))
    ORDER BY id FOR UPDATE
  LOOP
    reason := CASE WHEN r.model_id = om THEN 'offer_expired' ELSE 'request_expired' END;
    UPDATE public.records SET data = data || jsonb_build_object(CASE WHEN r.model_id = om THEN 'offer_status' ELSE 'reservation_status' END, 'expired',
        'expired_at', p_now, 'expired_reason', reason),
      updated_at = now(), version = version + 1 WHERE id = r.id;
    INSERT INTO public.app_inventory_events(unit_id, transaction_id, action, actor_id, before_status, after_status, details)
    VALUES (p_unit, r.id, 'expired', NULL, before_status, app_private.inventory_reconcile(p_unit),
      jsonb_build_object('by', 'system', 'reason', reason, 'due_at', coalesce(r.data->>'expires_at', r.data->>'valid_until'), 'via', p_via));
    n := n + 1;
  END LOOP;
  IF n > 0 THEN PERFORM app_private.inventory_reconcile(p_unit); END IF;
  PERFORM set_config('app.inventory_action', coalesce(nullif(prior, ''), 'off'), true);
  RETURN n;
END $$;

-- The minute tick's step: every unit with something due, a bounded batch per tick. A unit that
-- fails raises an alert and the rest go on.
CREATE FUNCTION app_private.reservation_expiry_tick(p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE om uuid := (SELECT id FROM public.models WHERE name = 'offer_prices'); rm uuid := (SELECT id FROM public.models WHERE name = 'reservations');
  u uuid; n integer := 0; units integer := 0; failed integer := 0;
BEGIN
  FOR u IN SELECT DISTINCT app_private.inventory_id(r.data->'unit_id') FROM public.records r
            WHERE (r.model_id = rm AND r.data->>'reservation_status' = 'draft' AND (r.data->>'expires_at')::timestamptz <= p_now
                   AND nullif(r.data->>'payment_evidence_file_id', '') IS NULL)
               OR (r.model_id = om AND r.data->>'offer_status' IN ('sent', 'accepted', 'signed') AND (r.data->>'valid_until')::timestamptz <= p_now)
            ORDER BY 1 LIMIT 200 LOOP
    CONTINUE WHEN u IS NULL;
    BEGIN
      n := n + app_private.reservation_expire_due(u, p_now, 'tick');
      units := units + 1;
    EXCEPTION WHEN OTHERS THEN
      failed := failed + 1;
      PERFORM app_private.lz_alert('reservation_expiry_failed', 'error', jsonb_build_object('unit_id', u, 'error', SQLERRM));
    END;
  END LOOP;
  RETURN jsonb_build_object('expired', n, 'units', units, 'failed', failed);
END $$;

-- ---------------------------------------------------------------- the unit follows its reservations
SELECT pg_temp.lk_patch('app_private.inventory_reconcile(uuid)',
  $old$ AND data->>'reservation_status'='confirmed' AND (data->>'expires_at')::timestamptz>now()) THEN 'reserved'$old$,
  $new$ AND data->>'reservation_status'='confirmed') THEN 'reserved'$new$,
  $old$ AND data->>'reservation_status'='draft' AND ((data->>'expires_at')::timestamptz>now() OR nullif(data->>'payment_evidence_file_id','') IS NOT NULL)) THEN 'requested_reservation'$old$,
  $new$ AND data->>'reservation_status'='draft') THEN 'requested_reservation'$new$);

-- ---------------------------------------------------------------- inventory_action
SELECT pg_temp.lk_patch_between('app_private.inventory_action(text,uuid,uuid,jsonb)',
  $old$ FOR r IN SELECT * FROM public.records WHERE model_id IN (om,rm) AND app_private.inventory_id(data->'unit_id')=p_unit$old$,
  $old$ END LOOP;$old$,
  $new$ -- Expiry is the system's, with its reason (reservation_expire_due), before anything reads the status.
 PERFORM app_private.reservation_expire_due(p_unit, now(), CASE WHEN p_action = 'expire' THEN 'refresh' ELSE 'write' END);$new$);

SELECT pg_temp.lk_patch('app_private.inventory_action(text,uuid,uuid,jsonb)',
  $old$DECLARE u public.records%ROWTYPE; tx public.records%ROWTYPE; r record; actor uuid;$old$,
  $new$DECLARE u public.records%ROWTYPE; tx public.records%ROWTYPE; r record; actor uuid; why text; holder jsonb;$new$,

  -- A price below the list price on a request: who approved it, why and when.
  $old$     IF nullif(u.data->>'total_price','') IS NOT NULL AND price<(u.data->>'total_price')::numeric THEN
       d:=d||jsonb_build_object('list_price_at_request',(u.data->>'total_price')::numeric,'discount_approved_by',actor);
     END IF;$old$,
  $new$     IF nullif(u.data->>'total_price','') IS NOT NULL AND price<(u.data->>'total_price')::numeric THEN
       why:=nullif(left(btrim(coalesce(p_payload->>'discount_reason',p_payload->>'reason',p_payload->>'notes','')),500),'');
       IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write why the price is below the list price' USING ERRCODE='WS422'; END IF;
       d:=d||jsonb_build_object('list_price_at_request',(u.data->>'total_price')::numeric,'discount_approved_by',actor,'discount_approved_at',now(),'discount_reason',why);
     END IF;$new$,

  -- An offer's discount approval: why and when, beside who.
  $old$     ELSE d:=d||jsonb_build_object('offer_status','sent','issued_at',now(),'approved_by',CASE WHEN p_action='approve_offer' THEN actor ELSE NULL END); kind:='offer'; END IF;$old$,
  $new$     ELSE
       IF p_action='approve_offer' THEN
         why:=nullif(left(btrim(coalesce(p_payload->>'reason',p_payload->>'notes','')),500),'');
         IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write why the discount is approved' USING ERRCODE='WS422'; END IF;
       END IF;
       d:=d||jsonb_build_object('offer_status','sent','issued_at',now(),'approved_by',CASE WHEN p_action='approve_offer' THEN actor ELSE NULL END)
         ||CASE WHEN p_action='approve_offer' THEN jsonb_build_object('approved_at',now(),'approval_reason',why) ELSE '{}'::jsonb END; kind:='offer';
     END IF;$new$,

  -- One winner: a unit another reservation holds is a clear conflict, not a generic refusal.
  $old$     IF status NOT IN ('available','under_offer','requested_reservation') THEN RAISE EXCEPTION 'Unit is not open for sale'; END IF;
     IF (tx.data->>'expires_at')::timestamptz<=now() AND nullif(tx.data->>'payment_evidence_file_id','') IS NULL THEN RAISE EXCEPTION 'Reservation has expired'; END IF;$old$,
  $new$     IF status IN ('reserved','sold') THEN
       holder:=app_private.reservation_unit_holder(tx.id);
       RAISE EXCEPTION 'unit_taken: This unit is already % for another client (reservation %). This request cannot be confirmed: cancel it, or reserve another unit for the client.',
         CASE WHEN status='sold' THEN 'sold' ELSE 'reserved' END, coalesce(holder->>'number','with no reservation record') USING ERRCODE='WS409';
     END IF;
     IF status NOT IN ('available','under_offer','requested_reservation') THEN RAISE EXCEPTION 'Unit is not open for sale'; END IF;
     IF (tx.data->>'expires_at')::timestamptz<=now() AND nullif(tx.data->>'payment_evidence_file_id','') IS NULL THEN RAISE EXCEPTION 'Reservation has expired'; END IF;$new$,

  -- A cancellation keeps its reason.
  $old$     d:=tx.data||jsonb_build_object('reservation_status','cancelled','cancelled_at',now(),'cancelled_by',actor);$old$,
  $new$     why:=nullif(left(btrim(coalesce(p_payload->>'reason',p_payload->>'notes','')),500),'');
     IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write why the reservation is cancelled' USING ERRCODE='WS422'; END IF;
     d:=tx.data||jsonb_build_object('reservation_status','cancelled','cancelled_at',now(),'cancelled_by',actor,'cancel_reason',why);$new$,

  -- The winner's confirmation puts the conflict on the record of every other open request.
  $old$   new_tx_id:=tx.id; UPDATE public.records SET data=d,updated_at=now(),version=version+1 WHERE records.id=new_tx_id;
 ELSIF p_action IN ('mark_reservation_sent','attach_reservation_file','set_payment_method') THEN$old$,
  $new$   new_tx_id:=tx.id; UPDATE public.records SET data=d,updated_at=now(),version=version+1 WHERE records.id=new_tx_id;
   IF p_action='confirm_reservation' THEN
     INSERT INTO public.app_inventory_events(unit_id,transaction_id,action,before_status,after_status,actor_id,details)
     SELECT p_unit,o.id,'unit_taken',status,'reserved',actor,jsonb_build_object('reason','another_reservation_confirmed','by_reservation',tx.id)
       FROM public.records o WHERE o.model_id=rm AND o.id<>tx.id AND app_private.inventory_id(o.data->'unit_id')=p_unit AND o.data->>'reservation_status'='draft';
   END IF;
 ELSIF p_action IN ('mark_reservation_sent','attach_reservation_file','set_payment_method') THEN$new$,

  $old$   'payment_method',p_payload->>'payment_method','refund_amount',p_payload->>'refund_amount','channel',p_payload->>'channel')));$old$,
  $new$   'payment_method',p_payload->>'payment_method','refund_amount',p_payload->>'refund_amount','channel',p_payload->>'channel','reason',why)));$new$);

-- ---------------------------------------------------------------- the customer link
SELECT pg_temp.lk_patch('public.app_reservation_public(text,jsonb)',
  $old$  copy public.app_reservation_signed_copies; cf public.files;$old$,
  $new$  copy public.app_reservation_signed_copies; cf public.files; taken jsonb;$new$,
  $old$  SELECT * INTO copy FROM public.app_reservation_signed_copies WHERE transaction_id = tx.id;$old$,
  $new$  SELECT * INTO copy FROM public.app_reservation_signed_copies WHERE transaction_id = tx.id;
  -- Another reservation holds the unit: this request can no longer be signed or paid for.
  taken := CASE WHEN st = 'draft' THEN app_private.reservation_unit_holder(tx.id) END;$new$,
  $old$CASE WHEN st = 'cancelled' THEN 'cancelled' WHEN expired THEN 'expired' ELSE 'active' END,$old$,
  $new$CASE WHEN st = 'cancelled' THEN 'cancelled' WHEN expired THEN 'expired' WHEN taken IS NOT NULL THEN 'unit_taken' ELSE 'active' END,$new$,
  $old$  IF NOT active THEN RETURN jsonb_build_object('error', CASE WHEN st = 'cancelled' THEN 'cancelled' ELSE 'expired' END); END IF;$old$,
  $new$  IF NOT active THEN RETURN jsonb_build_object('error', CASE WHEN st = 'cancelled' THEN 'cancelled' ELSE 'expired' END); END IF;
  IF taken IS NOT NULL THEN RETURN jsonb_build_object('error', 'unit_taken'); END IF;$new$);

-- ---------------------------------------------------------------- staff actions on the link
SELECT pg_temp.lk_patch('public.app_reservation_staff(text,uuid,jsonb)',
  $old$  token text; phone text; link public.app_reservation_links; held boolean; f public.files; channel text; out jsonb;$old$,
  $new$  token text; phone text; link public.app_reservation_links; held boolean; f public.files; channel text; out jsonb; why text;$new$,
  $old$      'held', held,$old$,
  $new$      'held', held,
      'unit_taken', CASE WHEN tx.data->>'reservation_status' = 'draft' THEN app_private.reservation_unit_holder(p_tx) END,$new$,
  $old$    UPDATE public.app_reservation_links SET revoked_at = now() WHERE transaction_id = p_tx AND revoked_at IS NULL;
    IF p_action = 'revoke_link' THEN
      INSERT INTO public.app_reservation_link_events(transaction_id, link_id, event, details) VALUES (p_tx, link.id, 'link_revoked', jsonb_build_object('by', actor));$old$,
  $new$    why := nullif(left(btrim(coalesce(p_payload->>'reason', '')), 500), '');
    IF p_action = 'revoke_link' AND why IS NULL THEN RAISE EXCEPTION 'reason_required: Write why the link is withdrawn' USING ERRCODE = 'WS422'; END IF;
    IF p_action = 'create_link' AND tx.data->>'reservation_status' = 'draft' AND app_private.reservation_unit_holder(p_tx) IS NOT NULL THEN
      RAISE EXCEPTION 'unit_taken: Another reservation holds this unit, so this request cannot be sent to the client' USING ERRCODE = 'WS409';
    END IF;
    UPDATE public.app_reservation_links SET revoked_at = now() WHERE transaction_id = p_tx AND revoked_at IS NULL;
    -- A new link replaces the one before it: that withdrawal is on record too.
    IF p_action = 'create_link' AND link.id IS NOT NULL THEN
      INSERT INTO public.app_reservation_link_events(transaction_id, link_id, event, details)
      VALUES (p_tx, link.id, 'link_revoked', jsonb_build_object('by', actor, 'reason', 'replaced_by_new_link'));
    END IF;
    IF p_action = 'revoke_link' THEN
      INSERT INTO public.app_reservation_link_events(transaction_id, link_id, event, details) VALUES (p_tx, link.id, 'link_revoked', jsonb_build_object('by', actor, 'reason', why));$new$);

-- ---------------------------------------------------------------- the minute tick's new step
-- After the collections step; the latest body of app_ops_tick is kept.
DO $tick$
DECLARE d text; anchor text := 'PERFORM app_private.lz_alert(''level_zero_tick_failed'', ''error'', jsonb_build_object(''step'', ''collections'', ''error'', SQLERRM));
  END;';
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'app_ops_tick';
  IF d IS NULL OR position(anchor IN d) = 0 THEN RAISE EXCEPTION 'Collections step not found in app_ops_tick'; END IF;
  IF position('reservation_expiry_tick' IN d) > 0 THEN RETURN; END IF;
  EXECUTE replace(d, anchor, anchor || '
  BEGIN
    result := result || jsonb_build_object(''reservations'', app_private.reservation_expiry_tick(p_now));
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object(''reservations_error'', SQLERRM);
    PERFORM app_private.lz_alert(''level_zero_tick_failed'', ''error'', jsonb_build_object(''step'', ''reservations'', ''error'', SQLERRM));
  END;');
END $tick$;

REVOKE ALL ON FUNCTION app_private.reservation_unit_holder(uuid), app_private.reservation_expire_due(uuid, timestamptz, text),
  app_private.reservation_expiry_tick(timestamptz) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

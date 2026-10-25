-- Deals: every reservation from request to keys handover (owner, 2026-10-25), docs/sales/deals.md.
--
-- Additive. Nothing existing is replaced:
--   alk_deals()                         the Deals tab's list, one row per reservation, read in the
--                                       caller's scope (own clients; everyone with reservations.manage)
--   alk_deal_action(action, tx, payload) the steps after confirmation:
--     state            one deal with its financing, transfer, handover and timeline
--     set_method       cash or bank financing
--     financing_step   documents → bank → valuation → approval → cheques → contract → completed
--                      (or rejected / valuation below price), kept in the deal's `financing` record
--     transfer_step    form issued → scheduled → completed (الإفراغ), kept in the deal's
--                      `ownership_transfer` record; completed records the sale (reservation and unit sold)
--     handover         planned date, inspection notes, report file, keys handed (completes the deal)
--     extend_hold      a manager moves a confirmed reservation's end date (with a reason)
--     note             a line on the deal's timeline
-- Financing and transfer records carry reservation_id, client_id, project_id, unit_id and sales_rep,
-- so the existing sales automation (sales_effects: stages تمويل → الإفراغ → مغلق ناجح and their
-- follow-up tasks) runs unchanged. Every step is a row in alkhoyool_inventory_events ('deal_<action>').
-- Writes follow inventory_action's pattern: the alkhoyool.inventory_action flag around record updates.

BEGIN;

-- The newest financing or transfer record of a reservation.
CREATE FUNCTION alkhoyool_private.deal_record(p_model text, p_tx uuid) RETURNS public.records
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
  SELECT r.* FROM public.records r JOIN public.models m ON m.id = r.model_id
  WHERE m.name = p_model AND r.data->>'reservation_id' = p_tx::text
  ORDER BY r.created_at DESC, r.id DESC LIMIT 1 $$;

CREATE FUNCTION public.alk_deals() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
DECLARE rm uuid; mgr boolean; out jsonb;
BEGIN
  IF NOT alkhoyool_private.is_authorized_actor() THEN RAISE EXCEPTION 'Sign in to see deals' USING ERRCODE = '42501'; END IF;
  mgr := alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has('sales', 'reservations.manage');
  SELECT id INTO rm FROM public.models WHERE name = 'reservations';
  SELECT coalesce(jsonb_agg(row ORDER BY created_at DESC), '[]') INTO out FROM (
    SELECT r.created_at, jsonb_build_object(
      'id', r.id, 'created_at', r.created_at, 'updated_at', r.updated_at,
      'number', r.data->>'reservation_number', 'status', r.data->>'reservation_status',
      'reservation_date', r.data->>'reservation_date', 'expires_at', r.data->>'expires_at',
      'sent_at', r.data->>'sent_at', 'client_signed_at', coalesce(r.data->>'client_signed_at', r.data->>'signed_document_at'),
      'receipt_at', r.data->>'payment_evidence_at', 'confirmed_at', r.data->>'confirmed_at', 'sold_at', r.data->>'sold_at',
      'cancelled_at', r.data->>'cancelled_at', 'payment_method', r.data->>'payment_method',
      'agreed_price', r.data->'agreed_price', 'reservation_amount', r.data->'reservation_amount',
      'refund_status', r.data->>'refund_status', 'refund_amount', r.data->'refund_amount',
      'hold_extended_at', r.data->>'hold_extended_at',
      'handover', jsonb_strip_nulls(jsonb_build_object('planned_date', r.data->>'handover_planned_date',
        'completed_at', r.data->>'handover_completed_at', 'report_file_id', r.data->>'handover_report_file_id')),
      'client', jsonb_build_object('id', c.id, 'name', coalesce(c.data->>'client_name', c.data->>'name', c.data->>'name_en'),
        'phone', coalesce(c.data->>'phone_number', c.data->>'client_phone', c.data->>'phone', c.data->>'mobile')),
      'unit', jsonb_build_object('id', u.id, 'number', u.data->>'unit_number', 'status', u.data->>'unit_status'),
      'project', jsonb_build_object('id', p.id, 'name', p.data->>'project_name'),
      'sales_rep', jsonb_build_object('id', rep.id, 'name_ar', rep.name_ar, 'name_en', rep.name_en),
      'financing', CASE WHEN f.id IS NOT NULL THEN jsonb_build_object('id', f.id, 'status', f.data->>'financing_status',
        'bank_name', f.data->>'bank_name', 'last_step_at', coalesce(f.data->>'last_step_at', f.updated_at::text)) END,
      'transfer', CASE WHEN t.id IS NOT NULL THEN jsonb_build_object('id', t.id, 'status', t.data->>'transfer_status',
        'transfer_date', t.data->>'transfer_date', 'last_step_at', coalesce(t.data->>'last_step_at', t.updated_at::text)) END
    ) AS row
    FROM public.records r
    LEFT JOIN public.records c ON c.id = alkhoyool_private.inventory_id(r.data->'client_id')
    LEFT JOIN public.records u ON u.id = alkhoyool_private.inventory_id(r.data->'unit_id')
    LEFT JOIN public.records p ON p.id = alkhoyool_private.inventory_id(coalesce(r.data->'project_master_id', r.data->'project_id', u.data->'project_id'))
    LEFT JOIN public.users rep ON rep.id = alkhoyool_private.inventory_id(r.data->'sales_rep')
    LEFT JOIN LATERAL alkhoyool_private.deal_record('financing', r.id) f ON true
    LEFT JOIN LATERAL alkhoyool_private.deal_record('ownership_transfer', r.id) t ON true
    WHERE r.model_id = rm
      AND (mgr OR alkhoyool_private.inventory_own_client(alkhoyool_private.inventory_id(r.data->'client_id')))
      -- Open deals always; closed ones for 180 days, or while a refund is owed.
      AND (r.data->>'reservation_status' IN ('draft', 'confirmed', 'sold') OR r.updated_at > now() - interval '180 days'
        OR r.data->>'refund_status' IN ('requested', 'approved'))
  ) z;
  RETURN jsonb_build_object('can_manage', mgr,
    'can_extend', alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has('sales', 'reservations.confirm'),
    'deals', out);
END $$;

CREATE FUNCTION public.alk_deal_action(p_action text, p_tx uuid, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
DECLARE rm uuid; fm uuid; om uuid; tx public.records; fin public.records; tr public.records; actor uuid; unit uuid; st text;
  method text; s text; dt date; d jsonb; details jsonb := '{}'; before_status text; after_status text; note text;
  can_extend boolean; file uuid; amount numeric; until timestamptz; step jsonb;
BEGIN
  SELECT id INTO rm FROM public.models WHERE name = 'reservations';
  SELECT id INTO fm FROM public.models WHERE name = 'financing';
  SELECT id INTO om FROM public.models WHERE name = 'ownership_transfer';
  IF p_action = 'state' THEN
    SELECT * INTO tx FROM public.records WHERE id = p_tx AND model_id = rm;
  ELSE
    SELECT * INTO tx FROM public.records WHERE id = p_tx AND model_id = rm FOR UPDATE;
  END IF;
  -- Reading needs the client in the caller's scope; changing it, the client's agent or a manager.
  IF tx.id IS NULL OR NOT alkhoyool_private.reservation_actor_can(tx, p_action <> 'state') THEN
    RAISE EXCEPTION 'Deal not found' USING ERRCODE = '42501';
  END IF;
  actor := (SELECT id FROM public.users WHERE id = alkhoyool_private.sales_actor());
  unit := alkhoyool_private.inventory_id(tx.data->'unit_id');
  st := tx.data->>'reservation_status';
  method := nullif(tx.data->>'payment_method', '');
  fin := alkhoyool_private.deal_record('financing', tx.id);
  tr := alkhoyool_private.deal_record('ownership_transfer', tx.id);
  can_extend := alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has('sales', 'reservations.confirm');
  note := nullif(left(btrim(coalesce(p_payload->>'note', '')), 1000), '');
  BEGIN dt := nullif(p_payload->>'date', '')::date; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'Choose a valid date'; END;
  dt := coalesce(dt, (now() AT TIME ZONE 'Asia/Riyadh')::date);

  IF p_action = 'state' THEN
    RETURN jsonb_build_object(
      'reservation', tx.data || jsonb_build_object('id', tx.id),
      'financing', CASE WHEN fin.id IS NOT NULL THEN fin.data || jsonb_build_object('id', fin.id) END,
      'transfer', CASE WHEN tr.id IS NOT NULL THEN tr.data || jsonb_build_object('id', tr.id) END,
      'unit_status', (SELECT data->>'unit_status' FROM public.records WHERE id = unit),
      'can_write', alkhoyool_private.reservation_actor_can(tx, true), 'can_extend', can_extend,
      'events', coalesce((SELECT jsonb_agg(jsonb_build_object('at', e.created_at, 'action', e.action, 'details', e.details,
          'by_ar', usr.name_ar, 'by_en', usr.name_en) ORDER BY e.created_at, e.id)
        FROM public.alkhoyool_inventory_events e LEFT JOIN public.users usr ON usr.id = e.actor_id WHERE e.transaction_id = tx.id), '[]'));
  END IF;

  -- A note goes on any deal's timeline; the steps need a confirmed (or sold) reservation.
  IF p_action <> 'note' AND st NOT IN ('confirmed', 'sold') THEN RAISE EXCEPTION 'Confirm the reservation first'; END IF;
  IF st = 'confirmed' AND (tx.data->>'expires_at')::timestamptz <= now() AND p_action NOT IN ('note', 'extend_hold') THEN
    RAISE EXCEPTION 'The reservation hold has ended; a sales manager extends it first';
  END IF;
  before_status := (SELECT data->>'unit_status' FROM public.records WHERE id = unit);
  PERFORM set_config('alkhoyool.inventory_action', 'on', true);

  IF p_action = 'set_method' THEN
    s := p_payload->>'payment_method';
    IF s IS NULL OR s NOT IN ('cash', 'financing') THEN RAISE EXCEPTION 'Payment method must be cash or financing'; END IF;
    IF tr.data->>'transfer_status' = 'completed' THEN RAISE EXCEPTION 'The ownership transfer is done; the payment method no longer changes'; END IF;
    IF s IS DISTINCT FROM method THEN
      UPDATE public.records SET data = data || jsonb_build_object('payment_method', s, 'payment_method_previous', tx.data->'payment_method',
        'payment_method_changed_at', now()), updated_at = now(), version = version + 1 WHERE id = tx.id;
    END IF;
    details := jsonb_build_object('payment_method', s, 'previous', method);

  ELSIF p_action = 'financing_step' THEN
    IF method IS DISTINCT FROM 'financing' THEN RAISE EXCEPTION 'Choose bank financing as the payment method first'; END IF;
    s := p_payload->>'status';
    IF s IS NULL OR s NOT IN ('documents_required','bank_submitted','valuation','approval','checks','contract','completed','rejected','valuation_below_price') THEN
      RAISE EXCEPTION 'Choose a financing step';
    END IF;
    IF tr.data->>'transfer_status' = 'completed' THEN RAISE EXCEPTION 'The ownership transfer is done; financing no longer changes'; END IF;
    BEGIN amount := nullif(p_payload->>'requested_amount', '')::numeric; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'The financing amount must be a number'; END;
    IF amount IS NOT NULL AND amount <= 0 THEN RAISE EXCEPTION 'The financing amount must be more than 0'; END IF;
    step := jsonb_build_object('status', s, 'date', dt, 'at', now(), 'by', actor, 'note', note);
    d := jsonb_build_object('financing_status', s, 'last_step_at', now(), 'last_step_date', dt,
        'steps', coalesce(fin.data->'steps', '[]') || jsonb_build_array(jsonb_strip_nulls(step)))
      || CASE WHEN nullif(btrim(p_payload->>'bank_name'), '') IS NOT NULL THEN jsonb_build_object('bank_name', left(btrim(p_payload->>'bank_name'), 120)) ELSE '{}' END
      || CASE WHEN amount IS NOT NULL THEN jsonb_build_object('requested_amount', amount) ELSE '{}' END
      || CASE s WHEN 'bank_submitted' THEN jsonb_build_object('submitted_date', dt) WHEN 'approval' THEN jsonb_build_object('approval_date', dt) ELSE '{}' END;
    IF fin.id IS NULL THEN
      INSERT INTO public.records(id, model_id, data, created_by_user_id) VALUES (gen_random_uuid(), fm,
        jsonb_strip_nulls(jsonb_build_object('client_id', tx.data->'client_id', 'project_id', coalesce(tx.data->'project_master_id', tx.data->'project_id'),
          'unit_id', tx.data->'unit_id', 'sales_rep', tx.data->'sales_rep', 'reservation_id', tx.id::text)) || d, actor);
    ELSE
      UPDATE public.records SET data = data || d, updated_at = now(), version = version + 1 WHERE id = fin.id;
    END IF;
    details := jsonb_strip_nulls(jsonb_build_object('status', s, 'date', dt, 'bank_name', d->>'bank_name', 'note', note));

  ELSIF p_action = 'transfer_step' THEN
    IF method IS NULL THEN RAISE EXCEPTION 'Choose the payment method first'; END IF;
    IF method = 'financing' AND fin.data->>'financing_status' IS DISTINCT FROM 'completed' THEN
      RAISE EXCEPTION 'Finish the bank financing first (financing completed)';
    END IF;
    s := p_payload->>'status';
    IF s IS NULL OR s NOT IN ('form_issued', 'scheduled', 'completed') THEN RAISE EXCEPTION 'Choose a transfer step'; END IF;
    IF tr.data->>'transfer_status' = 'completed' THEN RAISE EXCEPTION 'The ownership transfer is already done'; END IF;
    step := jsonb_build_object('status', s, 'date', dt, 'at', now(), 'by', actor, 'note', note);
    d := jsonb_build_object('transfer_status', s, 'last_step_at', now(),
        'steps', coalesce(tr.data->'steps', '[]') || jsonb_build_array(jsonb_strip_nulls(step)))
      || CASE WHEN s IN ('scheduled', 'completed') THEN jsonb_build_object('transfer_date', dt) ELSE '{}' END
      || CASE WHEN nullif(btrim(p_payload->>'deed_number'), '') IS NOT NULL THEN jsonb_build_object('deed_number', left(btrim(p_payload->>'deed_number'), 60)) ELSE '{}' END;
    IF tr.id IS NULL THEN
      INSERT INTO public.records(id, model_id, data, created_by_user_id) VALUES (gen_random_uuid(), om,
        jsonb_strip_nulls(jsonb_build_object('client_id', tx.data->'client_id', 'project_id', coalesce(tx.data->'project_master_id', tx.data->'project_id'),
          'unit_id', tx.data->'unit_id', 'sales_rep', tx.data->'sales_rep', 'reservation_id', tx.id::text)) || d, actor);
    ELSE
      UPDATE public.records SET data = data || d, updated_at = now(), version = version + 1 WHERE id = tr.id;
    END IF;
    -- The transfer records the sale: the reservation and the unit are sold (as inventory_action 'sell').
    IF s = 'completed' AND st = 'confirmed' THEN
      UPDATE public.records SET data = data || jsonb_build_object('reservation_status', 'sold', 'sold_at', now()), updated_at = now(), version = version + 1 WHERE id = tx.id;
      UPDATE public.records SET data = data || '{"unit_status":"sold"}', updated_at = now(), version = version + 1 WHERE id = unit;
    END IF;
    details := jsonb_strip_nulls(jsonb_build_object('status', s, 'date', dt, 'deed_number', d->>'deed_number', 'note', note));

  ELSIF p_action = 'handover' THEN
    IF tr.data->>'transfer_status' IS DISTINCT FROM 'completed' THEN RAISE EXCEPTION 'Record the ownership transfer (الإفراغ) first'; END IF;
    IF nullif(tx.data->>'handover_completed_at', '') IS NOT NULL THEN RAISE EXCEPTION 'The handover is already complete'; END IF;
    d := '{}';
    IF nullif(p_payload->>'planned_date', '') IS NOT NULL THEN
      BEGIN d := d || jsonb_build_object('handover_planned_date', (p_payload->>'planned_date')::date); EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'Choose a valid handover date'; END;
    END IF;
    IF p_payload ? 'inspection_notes' THEN d := d || jsonb_build_object('handover_inspection_notes', left(btrim(coalesce(p_payload->>'inspection_notes', '')), 2000)); END IF;
    IF nullif(p_payload->>'report_file_id', '') IS NOT NULL THEN
      BEGIN file := (p_payload->>'report_file_id')::uuid; EXCEPTION WHEN OTHERS THEN file := NULL; END;
      IF file IS NULL OR NOT EXISTS (SELECT 1 FROM public.files WHERE id = file) THEN RAISE EXCEPTION 'Upload the handover report to this deal first'; END IF;
      d := d || jsonb_build_object('handover_report_file_id', file);
    END IF;
    IF coalesce((p_payload->>'keys_handed')::boolean, false) THEN
      IF nullif(btrim(p_payload->>'received_by'), '') IS NULL THEN RAISE EXCEPTION 'Write who received the keys'; END IF;
      d := d || jsonb_build_object('handover_date', dt, 'handover_received_by', left(btrim(p_payload->>'received_by'), 120),
        'handover_completed_at', now(), 'handover_completed_by', actor);
    END IF;
    IF d = '{}' AND note IS NULL THEN RAISE EXCEPTION 'Nothing to record'; END IF;
    IF d <> '{}' THEN UPDATE public.records SET data = data || d, updated_at = now(), version = version + 1 WHERE id = tx.id; END IF;
    details := jsonb_strip_nulls(jsonb_build_object('planned_date', d->>'handover_planned_date', 'keys_handed', CASE WHEN d ? 'handover_completed_at' THEN true END,
      'received_by', d->>'handover_received_by', 'report_file_id', d->>'handover_report_file_id', 'inspection', CASE WHEN d ? 'handover_inspection_notes' THEN true END, 'note', note));

  ELSIF p_action = 'extend_hold' THEN
    IF NOT can_extend THEN RAISE EXCEPTION 'A sales manager extends the reservation' USING ERRCODE = '42501'; END IF;
    IF st <> 'confirmed' THEN RAISE EXCEPTION 'Only a confirmed reservation is held'; END IF;
    IF note IS NULL THEN RAISE EXCEPTION 'Write why the reservation is extended'; END IF;
    IF dt <= (now() AT TIME ZONE 'Asia/Riyadh')::date OR dt > (now() AT TIME ZONE 'Asia/Riyadh')::date + 365 THEN
      RAISE EXCEPTION 'Choose a date after today and within a year';
    END IF;
    until := ((dt + 1)::timestamp AT TIME ZONE 'Asia/Riyadh');
    UPDATE public.records SET data = data || jsonb_build_object('expires_at', until, 'hold_extended_at', now(), 'hold_extended_by', actor,
      'hold_extended_from', tx.data->'expires_at', 'hold_extension_reason', note), updated_at = now(), version = version + 1 WHERE id = tx.id;
    details := jsonb_build_object('from', tx.data->>'expires_at', 'until', until, 'note', note);

  ELSIF p_action = 'note' THEN
    IF note IS NULL THEN RAISE EXCEPTION 'Write the note'; END IF;
    details := jsonb_build_object('note', note);

  ELSE
    RAISE EXCEPTION 'Unknown deal action';
  END IF;

  after_status := CASE WHEN unit IS NOT NULL THEN alkhoyool_private.inventory_reconcile(unit) END;
  PERFORM set_config('alkhoyool.inventory_action', 'off', true);
  IF unit IS NOT NULL THEN
    INSERT INTO public.alkhoyool_inventory_events(unit_id, transaction_id, action, before_status, after_status, actor_id, details)
    VALUES (unit, tx.id, 'deal_' || p_action, before_status, after_status, actor, details);
  END IF;
  RETURN jsonb_build_object('ok', true, 'unit_status', after_status);
END $$;

REVOKE ALL ON FUNCTION alkhoyool_private.deal_record(text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.alk_deals(), public.alk_deal_action(text, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.alk_deals(), public.alk_deal_action(text, uuid, jsonb) TO authenticated;

COMMIT;

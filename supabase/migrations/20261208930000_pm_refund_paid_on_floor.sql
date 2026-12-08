-- A refund is dated on or after the day its money came in and the day the lease was cancelled (RV-T20-1, train 20 TEST
-- check: a refund dated 7 Dec for a receipt of 8 Dec was posted before the money and the fee it reverses). The floor is the
-- later of the latest receipt day allocated to the due and the due's refund_review_at (the cancellation) in Riyadh; an
-- earlier paid_on is refused with refund_paid_on, which the decision shows on its date field. Otherwise app_pm_due_refund_decide
-- is as 20261208910000. Additive: CREATE OR REPLACE with the same signature and grants.

CREATE OR REPLACE FUNCTION public.app_pm_due_refund_decide(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); d public.app_pm_dues; l public.app_pm_leases; note_ text := app_private.pm_text(p->>'note', 500);
  amt numeric; paid_on_ date; floor_ date; ref_ text := app_private.pm_text(p->>'reference', 80); cn text := app_private.pm_text(p->>'credit_note', 80);
  parts jsonb; share jsonb; lines jsonb := '[]'::jsonb; fl jsonb := '[]'::jsonb; o jsonb; x numeric; sum_ numeric := 0; big int; i int := 0;
  ratio numeric; fr numeric; fee_vat numeric := 0; fee_total numeric := 0; rent_vat numeric := 0; back jsonb := NULL; label_ text;
BEGIN
  PERFORM app_private.pm_require('pm.finance.manage');
  PERFORM app_private.pm_money_on();
  SELECT * INTO d FROM public.app_pm_dues WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = app_private.pm_ws() FOR UPDATE;
  SELECT * INTO l FROM public.app_pm_leases WHERE id = d.lease_id;
  IF d.id IS NULL OR NOT app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id) THEN RAISE EXCEPTION 'due_not_found: This due is not available' USING ERRCODE = 'WS404'; END IF;
  IF d.refund_review_at IS NULL THEN RAISE EXCEPTION 'refund_not_flagged: This due is not waiting for a refund decision' USING ERRCODE = 'WS409'; END IF;
  IF d.refund_decided_at IS NOT NULL THEN
    IF d.refund_decision = p->>'decision' THEN
      RETURN jsonb_build_object('ok', true, 'id', d.id, 'decision', d.refund_decision, 'repeated', true, 'refunded', d.refund_amount,
        'fee_returned', (SELECT z.details->'fee_returned' FROM public.app_pm_log z WHERE z.entity = 'due' AND z.entity_id = d.id AND z.action = 'due_fee_returned' ORDER BY z.id DESC LIMIT 1));
    END IF;
    RAISE EXCEPTION 'refund_decided: The refund was already decided' USING ERRCODE = 'WS409';
  END IF;
  IF coalesce(p->>'decision', '') NOT IN ('refunded', 'kept') THEN RAISE EXCEPTION 'refund_decision: Choose refunded or kept' USING ERRCODE = 'WS422'; END IF;
  IF note_ IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
  IF p->>'decision' = 'kept' THEN
    UPDATE public.app_pm_dues SET refund_decision = 'kept', refund_decided_at = now(), refund_decided_by = app_private.pm_actor(), refund_note = note_ WHERE id = d.id;
    PERFORM app_private.pm_log('due', d.id, 'due_refund_decided', l.pm_unit_id, jsonb_build_object('lease_id', l.id, 'decision', 'kept', 'paid', d.allocated), note_);
    RETURN jsonb_build_object('ok', true, 'id', d.id, 'decision', 'kept', 'repeated', false, 'refunded', NULL, 'fee_returned', NULL);
  END IF;

  -- «refunded»: what, when and how.
  amt := CASE WHEN nullif(p->>'amount', '') IS NULL THEN d.allocated ELSE app_private.pm_money(p->>'amount') END;
  IF amt IS NULL OR amt <= 0 OR amt > d.allocated THEN
    RAISE EXCEPTION 'refund_amount: The refund must be more than 0 and at most the % paid', d.allocated USING ERRCODE = 'WS422';
  END IF;
  paid_on_ := app_private.pm_date(p->>'paid_on');
  IF paid_on_ IS NULL OR paid_on_ > app_private.pm_today() THEN RAISE EXCEPTION 'refund_paid_on: Write the day the tenant was paid, not after today' USING ERRCODE = 'WS422'; END IF;
  -- RV-T20-1: the tenant is paid back after the money came in and after the lease was cancelled, never before.
  floor_ := greatest((d.refund_review_at AT TIME ZONE 'Asia/Riyadh')::date,
    (SELECT max(r.received_on) FROM public.app_pm_allocations a JOIN public.app_pm_receipts r ON r.id = a.receipt_id WHERE a.due_id = d.id AND a.reversed_at IS NULL));
  IF paid_on_ < floor_ THEN
    RAISE EXCEPTION 'refund_paid_on: The tenant cannot be paid back before % (the day the money came in or the lease was cancelled)', floor_ USING ERRCODE = 'WS422';
  END IF;
  IF ref_ IS NULL THEN RAISE EXCEPTION 'refund_reference: Write the refund transfer''s reference' USING ERRCODE = 'WS422'; END IF;
  parts := app_private.pm_due_paid_parts(d.id);
  IF d.posted_journal_id IS NULL OR coalesce((parts->>'owed')::numeric, 0) <= 0 THEN
    RAISE EXCEPTION 'refund_not_posted: This due''s money is not in the books; correct it in Property finance first' USING ERRCODE = 'WS409';
  END IF;
  ratio := amt / (parts->>'owed')::numeric;
  fr := amt / d.allocated;
  share := app_private.pm_due_fee_share(d.id);
  rent_vat := round(coalesce((parts->>'vat')::numeric, 0) * ratio, 2);
  fee_vat := round((share->>'vat')::numeric * fr, 2);
  IF (rent_vat > 0 OR fee_vat > 0) AND cn IS NULL THEN
    RAISE EXCEPTION 'credit_note_required: VAT goes back with this refund; write the number of the credit note you issued' USING ERRCODE = 'WS422';
  END IF;
  label_ := l.number || ' ' || d.kind || ' ' || to_char(coalesce(d.period_from, d.due_on), 'YYYY-MM-DD');

  -- The refunded money out of what the due credited, against the office's cash.
  FOR o IN SELECT x_ FROM jsonb_array_elements(parts->'lines') x_ LOOP
    i := i + 1;
    x := round((o->>'net')::numeric * ratio, 2);
    IF x = 0 THEN CONTINUE; END IF;
    lines := lines || jsonb_build_array(jsonb_build_object('account', o->>'account', 'party_id', o->>'party_id', 'pm_unit_id', o->>'pm_unit_id',
      'lease_id', o->>'lease_id', CASE WHEN x > 0 THEN 'debit' ELSE 'credit' END, abs(x), 'basis', jsonb_build_object('due_id', d.id, 'refund', true)));
    sum_ := sum_ + x;
  END LOOP;
  IF sum_ <> amt THEN
    -- The rounding halala goes to the largest owner line (or the largest line when there is no owner line).
    SELECT k - 1 INTO big FROM jsonb_array_elements(lines) WITH ORDINALITY z(v, k)
     ORDER BY (v->>'account' = 'owner_payable') DESC, coalesce((v->>'debit')::numeric, 0) DESC LIMIT 1;
    lines := jsonb_set(lines, ARRAY[big::text, 'debit'], to_jsonb(round(coalesce((lines->big->>'debit')::numeric, 0) + amt - sum_, 2)));
  END IF;
  lines := lines || jsonb_build_array(jsonb_build_object('account', 'office_cash', 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'credit', amt,
    'basis', jsonb_build_object('due_id', d.id, 'refund', true, 'reference', ref_)));
  PERFORM app_private.pm_post('reversal', d.id, paid_on_, 'استرداد للمستأجر / Refund to the tenant: ' || label_ || ' (' || ref_ || ')', lines, d.posted_journal_id);

  -- The fee on that money back to the owners who paid it.
  FOR o IN SELECT x_ FROM jsonb_array_elements(share->'owners') x_ LOOP
    x := round((o->>'amount')::numeric * fr, 2);
    IF x <= 0 THEN CONTINUE; END IF;
    fl := fl || jsonb_build_array(jsonb_build_object('account', 'owner_payable', 'party_id', o->>'party_id', 'pm_unit_id', o->>'pm_unit_id',
      'lease_id', o->>'lease_id', 'credit', x, 'basis', jsonb_build_object('due_id', d.id, 'fee_returned', true)));
    fee_total := fee_total + x;
  END LOOP;
  fee_vat := least(fee_vat, fee_total);
  IF fee_total > 0 THEN
    IF fee_total - fee_vat > 0 THEN fl := fl || jsonb_build_array(jsonb_build_object('account', 'fee_income', 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'debit', fee_total - fee_vat)); END IF;
    IF fee_vat > 0 THEN fl := fl || jsonb_build_array(jsonb_build_object('account', 'vat_payable', 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'debit', fee_vat)); END IF;
    PERFORM app_private.pm_post('fee', d.id, paid_on_, 'أتعاب أُعيدت للمالك / Management fee returned to the owner: ' || label_
      || coalesce(' (' || cn || ')', ''), fl);
    UPDATE public.app_pm_fees SET refund_returned = true WHERE id IN (SELECT (z #>> '{}')::uuid FROM jsonb_array_elements(share->'fees') z);
  END IF;
  back := jsonb_build_object('fee', fee_total - fee_vat, 'vat', fee_vat, 'total', fee_total, 'fees', share->'fees',
    'owners', (SELECT coalesce(jsonb_agg(jsonb_build_object('party_id', z->>'party_id', 'amount', (z->>'credit')::numeric,
        'name', (SELECT app_private.pm_party_name(pp) FROM public.app_pm_parties pp WHERE pp.id = (z->>'party_id')::uuid))), '[]'::jsonb)
      FROM jsonb_array_elements(fl) z WHERE z->>'account' = 'owner_payable'));

  UPDATE public.app_pm_dues SET refund_decision = 'refunded', refund_decided_at = now(), refund_decided_by = app_private.pm_actor(), refund_note = note_,
    refund_amount = amt, refund_paid_on = paid_on_, refund_reference = ref_, refund_credit_note = cn WHERE id = d.id;
  PERFORM app_private.pm_log('due', d.id, 'due_refund_decided', l.pm_unit_id, jsonb_build_object('lease_id', l.id, 'decision', 'refunded', 'paid', d.allocated,
    'refunded', amt, 'kept', d.allocated - amt, 'paid_on', paid_on_, 'reference', ref_, 'credit_note', cn, 'vat_back', rent_vat + fee_vat), note_);
  PERFORM app_private.pm_log('due', d.id, 'due_fee_returned', l.pm_unit_id, jsonb_build_object('lease_id', l.id, 'fee_returned', back), NULL, 'system');
  RETURN jsonb_build_object('ok', true, 'id', d.id, 'decision', 'refunded', 'repeated', false, 'refunded', amt, 'fee_returned', back);
END $$;
REVOKE ALL ON FUNCTION public.app_pm_due_refund_decide(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_due_refund_decide(jsonb) TO authenticated;
